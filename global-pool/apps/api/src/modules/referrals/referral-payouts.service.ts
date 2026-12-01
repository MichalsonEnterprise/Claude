import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { money } from '@gp/shared/money';
import {
  PAYOUT_EXECUTION_DISABLED,
  PAYOUT_EXECUTION_DISABLED_DETAIL,
  REFERRAL_PROGRAM,
  REFERRAL_TERMS_VERSION,
  checkPayoutAmount,
  isOpenPayout,
  kycAtLeast,
  maxPayout,
  type EarningsSummary,
  type PayoutCancelResult,
  type PayoutRequestResult,
  type PayoutRow,
  type PayoutStatus,
  type PayoutsView,
} from '@gp/shared/referrals';

import { AppError } from '../../common/errors';
import type { AuthUser, GpRequest, RequestMeta } from '../../common/request';
import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ResponsibleGamingService } from '../compliance/responsible-gaming.service';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { StepUpService } from '../security/step-up.service';
import { TotpService } from '../security/totp.service';
import { ReferralAccrualService } from './referral-accrual.service';
import { ReferralEligibilityService } from './referral-eligibility.service';
import { ReferralLedgerService } from './referral-ledger.service';
import { amountOf, baseView, buildRequirements, iso, openRequestText } from './referrals-common';

type PayoutRecord = {
  id: string;
  reference: string;
  amount: { toFixed(): string };
  status: string;
  createdAt: Date;
  decidedAt: Date | null;
  reason: string | null;
  isDemo: boolean;
};

export const payoutRow = (r: PayoutRecord): PayoutRow => ({
  id: r.id,
  reference: r.reference,
  amount: amountOf(r.amount),
  status: r.status as PayoutStatus,
  requestedAt: r.createdAt.toISOString(),
  decidedAt: iso(r.decidedAt),
  reason: r.reason,
  isDemo: r.isDemo,
});

/** The request body after zod parsing (terms version defaulted). */
export interface PayoutRequestParsed {
  amount: string;
  confirmTerms: true;
  termsVersion: string;
  totpCode?: string;
  idempotencyKey: string;
}

const toJson = <T>(value: T): Prisma.InputJsonValue => value as unknown as Prisma.InputJsonValue;

/**
 * Payout REQUESTS. A request is a record, never a transfer: it reserves the requested DEMO credits of commission, an
 * admin decision (two admins, built in the admin wave) approves or rejects it, and EXECUTION is disabled in this build —
 * nothing is credited, withdrawn or converted, and there is no code path that moves a request to `paid`. The player can
 * request (idempotent, 2FA step-up, KYC level 2, published minimum, RG / region / hold checks) and cancel an open request.
 */
@Injectable()
export class ReferralPayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly idempotency: IdempotencyService,
    private readonly stepUp: StepUpService,
    private readonly totp: TotpService,
    private readonly rg: ResponsibleGamingService,
    private readonly audit: AuditService,
    private readonly accrual: ReferralAccrualService,
    private readonly ledger: ReferralLedgerService,
    private readonly eligibility: ReferralEligibilityService,
  ) {}

  private async kyc(userId: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const p = await db.userProfile.findUnique({ where: { userId }, select: { kycLevel: true } });
    return p?.kycLevel ?? 'none';
  }

  async view(user: AuthUser, req?: GpRequest, now = new Date()): Promise<PayoutsView> {
    await this.accrual.accrue(user.id);
    const [summary, eligibility, kyc, twoFactor, items, total] = await Promise.all([
      this.ledger.summary(user.id),
      this.eligibility.forUser(user, req),
      this.kyc(user.id),
      this.totp.status({ userId: user.id }),
      this.prisma.referralPayoutRequest.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.prisma.referralPayoutRequest.count({ where: { userId: user.id } }),
    ]);
    const rows = items.map(payoutRow);
    const open = rows.find((r) => isOpenPayout(r.status)) ?? null;
    const requirements = buildRequirements({
      available: summary.available,
      kyc,
      twoFactorEnabled: twoFactor.enabled,
      openRequest: open !== null,
      openStatus: open?.status ?? null,
      eligibility,
    });
    return {
      ...baseView(now, eligibility),
      summary,
      requirements,
      rules: {
        minimum: REFERRAL_PROGRAM.minimumPayout,
        fee: REFERRAL_PROGRAM.payoutFee,
        kycLevel: REFERRAL_PROGRAM.minKycToPayout,
        currentKyc: kyc,
        twoFactorEnabled: twoFactor.enabled,
        stepUpPurpose: 'referral_payout',
      },
      maxRequest: maxPayout(summary.available),
      openRequest: open,
      items: rows,
      total,
      executionDisabled: true,
      notice: `${PAYOUT_EXECUTION_DISABLED} ${PAYOUT_EXECUTION_DISABLED_DETAIL}`,
    };
  }

  /** What a request would leave: accrued − reserved, from the rows, inside the caller's transaction. */
  private async availableIn(tx: Tx, userId: string): Promise<EarningsSummary['available']> {
    const [accrued, reserved] = await Promise.all([
      tx.referralCommission.aggregate({
        where: { referrerUserId: userId, status: 'accrued' },
        _sum: { amount: true },
      }),
      tx.referralPayoutRequest.aggregate({
        where: { userId, status: { in: ['requested', 'approved', 'paid'] } },
        _sum: { amount: true },
      }),
    ]);
    return money(accrued._sum.amount?.toFixed() ?? '0')
      .minus(money(reserved._sum.amount?.toFixed() ?? '0'))
      .toFixed();
  }

  async request(
    user: AuthUser,
    input: PayoutRequestParsed,
    stepUpToken: string | null,
    meta: RequestMeta,
  ): Promise<PayoutRequestResult> {
    const req = { amount: input.amount };
    const existing = await this.prisma.referralPayoutRequest.findUnique({
      where: { userId_idempotencyKey: { userId: user.id, idempotencyKey: input.idempotencyKey } },
    });
    let method: 'totp' | 'backup_code' | 'step_up_token' = 'step_up_token';
    if (!existing) {
      // Cheap checks first, so no 2FA code is consumed for a request that cannot proceed.
      if (input.termsVersion !== REFERRAL_TERMS_VERSION) {
        throw new AppError(
          'CONFLICT',
          'The affiliate terms changed — read and confirm the current version',
          {
            reason: 'TERMS_CHANGED',
            termsVersion: REFERRAL_TERMS_VERSION,
          },
        );
      }
      await this.accrual.accrue(user.id);
      await this.rg.assertNotSelfExcluded(user.id);
      const kyc = await this.kyc(user.id);
      if (!kycAtLeast(kyc, REFERRAL_PROGRAM.minKycToPayout)) {
        throw new AppError(
          'KYC_REQUIRED',
          'Verify your identity (KYC Level 2) to request a payout',
          {
            required: REFERRAL_PROGRAM.minKycToPayout,
            kycLevel: kyc,
          },
        );
      }
      const summary = await this.ledger.summary(user.id);
      const check = checkPayoutAmount(input.amount, summary.available);
      if (check.error === 'below_minimum') {
        throw new AppError(
          'VALIDATION_FAILED',
          `The minimum payout request is ${REFERRAL_PROGRAM.minimumPayout} DEMO credits`,
          {
            reason: 'BELOW_MINIMUM',
            minimum: REFERRAL_PROGRAM.minimumPayout,
          },
        );
      }
      if (check.error === 'above_available') {
        throw new AppError('VALIDATION_FAILED', 'This is more than your available commission', {
          reason: 'ABOVE_AVAILABLE',
          available: summary.available,
        });
      }
      if (check.error)
        throw new AppError('VALIDATION_FAILED', 'Enter an amount like 48.60', {
          reason: 'INVALID_AMOUNT',
        });
      const open = await this.prisma.referralPayoutRequest.findFirst({
        where: { userId: user.id, status: { in: ['requested', 'approved'] } },
        select: { status: true },
      });
      if (open) {
        throw new AppError('CONFLICT', openRequestText(open.status), {
          reason: 'OPEN_REQUEST',
          status: open.status,
        });
      }
      method = (
        await this.stepUp.assert(user, 'referral_payout', { totpCode: input.totpCode, stepUpToken })
      ).method;
    }

    const { value, replayed } = await this.idempotency.run(
      { scope: 'referrals.payout', ownerId: user.id, key: input.idempotencyKey, request: req },
      async (tx) => {
        // Serialise this player's payout writes: two parallel requests (different keys) must not both see the same balance.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`referrals-payout:${user.id}`}, 0))`;
        await this.rg.assertNotSelfExcluded(user.id, tx);
        const kyc = await this.kyc(user.id, tx);
        if (!kycAtLeast(kyc, REFERRAL_PROGRAM.minKycToPayout)) {
          throw new AppError(
            'KYC_REQUIRED',
            'Verify your identity (KYC Level 2) to request a payout',
            {
              required: REFERRAL_PROGRAM.minKycToPayout,
              kycLevel: kyc,
            },
          );
        }
        const available = await this.availableIn(tx, user.id);
        const check = checkPayoutAmount(input.amount, available);
        if (check.error === 'above_available') {
          throw new AppError('VALIDATION_FAILED', 'This is more than your available commission', {
            reason: 'ABOVE_AVAILABLE',
            available,
          });
        }
        if (check.error === 'below_minimum') {
          throw new AppError(
            'VALIDATION_FAILED',
            `The minimum payout request is ${REFERRAL_PROGRAM.minimumPayout} DEMO credits`,
            {
              reason: 'BELOW_MINIMUM',
              minimum: REFERRAL_PROGRAM.minimumPayout,
            },
          );
        }
        if (check.error || !check.amount)
          throw new AppError('VALIDATION_FAILED', 'Enter an amount like 48.60', {
            reason: 'INVALID_AMOUNT',
          });
        const open = await tx.referralPayoutRequest.findFirst({
          where: { userId: user.id, status: { in: ['requested', 'approved'] } },
          select: { status: true },
        });
        if (open) {
          throw new AppError('CONFLICT', openRequestText(open.status), {
            reason: 'OPEN_REQUEST',
            status: open.status,
          });
        }
        const seq = await tx.$queryRaw<
          { n: bigint }[]
        >`SELECT nextval('referral_payout_ref_seq') AS n`;
        const reference = `PO-${String(seq[0]!.n).padStart(4, '0')}`;
        const row = await tx.referralPayoutRequest.create({
          data: {
            reference,
            userId: user.id,
            amount: check.amount,
            status: 'requested',
            kycLevelAtRequest: kyc,
            twoFactorMethod: method,
            termsVersion: input.termsVersion,
            idempotencyKey: input.idempotencyKey,
            isDemo: user.isDemo,
          },
        });
        await this.audit.record(
          {
            actorType: 'user',
            actorId: user.id,
            actorLabel: user.handle ?? user.publicId,
            action: 'user.referrals.payout_requested',
            targetType: 'referral_payout_request',
            targetId: row.id,
            ip: meta.ip,
            metadata: {
              reference,
              amount: check.amount,
              currency: 'DEMO',
              kycLevel: kyc,
              method,
              termsVersion: input.termsVersion,
              executionDisabled: true,
            },
          },
          tx,
        );
        return toJson({ payout: payoutRow(row), summary: await this.ledger.summary(user.id, tx) });
      },
    );
    return { ...(value as unknown as Omit<PayoutRequestResult, 'replayed'>), replayed };
  }

  /** Cancels the player's own OPEN request (requested only): the amount becomes available again. Idempotent. */
  async cancel(user: AuthUser, id: string, meta: RequestMeta): Promise<PayoutCancelResult> {
    return this.prisma.tx(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`referrals-payout:${user.id}`}, 0))`;
      const row = await tx.referralPayoutRequest.findFirst({ where: { id, userId: user.id } });
      if (!row) throw new AppError('NOT_FOUND', 'Payout request not found');
      if (row.status === 'cancelled') {
        return { payout: payoutRow(row), summary: await this.ledger.summary(user.id, tx) };
      }
      if (row.status !== 'requested') {
        throw new AppError('CONFLICT', 'This request can no longer be cancelled', {
          reason: 'NOT_CANCELLABLE',
          status: row.status,
        });
      }
      const updated = await tx.referralPayoutRequest.update({
        where: { id },
        data: { status: 'cancelled', decidedAt: new Date(), reason: 'Cancelled by you' },
      });
      await this.audit.record(
        {
          actorType: 'user',
          actorId: user.id,
          actorLabel: user.handle ?? user.publicId,
          action: 'user.referrals.payout_cancelled',
          targetType: 'referral_payout_request',
          targetId: id,
          ip: meta.ip,
          metadata: { reference: row.reference, amount: amountOf(row.amount), currency: 'DEMO' },
        },
        tx,
      );
      return { payout: payoutRow(updated), summary: await this.ledger.summary(user.id, tx) };
    });
  }
}
