import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { MoneyInput } from '@gp/shared/money';
import { money } from '@gp/shared/money';
import type { PromoClaimKind } from '@gp/shared/promotions';

import { AppError } from '../../common/errors';
import type { RequestMeta } from '../../common/request';
import type { Tx } from '../../infra/prisma/prisma.service';
import { utcTs } from '../../infra/prisma/utc';
import { CreditsService } from '../games/engine/credits.service';
import { amountOf, type ClaimRow } from './promotions-common';

export interface PayInput {
  userId: string;
  kind: PromoClaimKind;
  /** Natural key of the payout (one per period / window) — a second payout for it is impossible. */
  claimKey: string;
  amount: MoneyInput;
  periodKey?: string | null;
  details?: Record<string, unknown>;
  /** Stored as `<scope>:<key>` so a key can never collide across claim kinds. */
  idempotencyKey: string;
  now: Date;
  actor?: 'user' | 'system';
  request?: Partial<RequestMeta> | null;
}

/**
 * The ONLY way a promotion pays: one `promo_claims` row (append-only, unique natural key) and one DEMO credit grant
 * (`CreditsService.grantCredits`, unique grant key, audited) in the caller's DB transaction. Nothing here can reach the
 * USDT ledger, wallet, pool or fee tables — DEMO credits have no cash value and are never withdrawn or converted.
 */
@Injectable()
export class PromoPayoutService {
  constructor(private readonly credits: CreditsService) {}

  /**
   * Serialises every promotion claim of one player inside the transaction, so two parallel requests (different
   * idempotency keys) cannot both read the same unclaimed window.
   */
  async lockPlayer(tx: Tx, userId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`promotions:${userId}`}))`;
  }

  async pay(tx: Tx, input: PayInput): Promise<{ claim: ClaimRow; balance: string }> {
    const amount = money(input.amount);
    if (amount.lte(0)) throw new AppError('BAD_REQUEST', 'Nothing to claim');
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      INSERT INTO promo_claims (id, user_id, kind, claim_key, amount, currency, period_key, details, idempotency_key, created_at)
      VALUES (gen_random_uuid(), ${input.userId}::uuid, ${input.kind}, ${input.claimKey}, ${amount.toFixed()}::numeric, 'DEMO',
              ${input.periodKey ?? null}, ${JSON.stringify(input.details ?? {})}::jsonb, ${input.idempotencyKey}, ${utcTs(input.now)})
      ON CONFLICT (claim_key) DO NOTHING
      RETURNING id::text AS id`);
    const row = rows[0];
    if (!row) {
      throw new AppError('CONFLICT', 'Already claimed', {
        reason: 'ALREADY_CLAIMED',
        claimKey: input.claimKey,
      });
    }
    const grant = await this.credits.grantCredits(
      tx,
      input.userId,
      amount.toFixed(),
      input.kind,
      input.claimKey.length >= 8 ? input.claimKey : `${input.claimKey}:grant`,
      {
        actor: input.actor ?? 'user',
        request: input.request ?? null,
        details: { claimId: row.id, kind: input.kind, periodKey: input.periodKey ?? null },
      },
    );
    return {
      balance: grant.balance,
      claim: {
        id: row.id,
        userId: input.userId,
        kind: input.kind,
        claimKey: input.claimKey,
        amount: amountOf(amount.toFixed()),
        periodKey: input.periodKey ?? null,
        details: input.details ?? {},
        createdAt: input.now,
      },
    };
  }
}
