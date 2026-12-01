import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import {
  FRAUD_RULE_INFO,
  REFERRAL_PROGRAM,
  initialsOf,
  maskHandle,
  normalizeReferralCode,
  type AttributionView,
  type ReferralChannel,
} from '@gp/shared/referrals';

import { AppError } from '../../common/errors';
import type { AuthUser } from '../../common/request';
import { AppConfig } from '../../config/app-config';
import { PrismaService, type Db, type Tx } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ReferralCodesService } from './referral-codes.service';
import { evaluateFraudRules } from './fraud-rules';
import { Hasher } from './referrals-common';

const DAY_MS = 86_400_000;

export interface AttributionInput {
  /** Code the player saw on the onboarding screen (already validated by the request schema). */
  code: string;
  /** Share channel of the invite link; `null` = typed in by hand. */
  channel: ReferralChannel | null;
}

export interface AttributionOutcome {
  referralId: string;
  status: 'active' | 'under_review' | 'void';
  flags: string[];
}

/**
 * Sign-up attribution. It happens exactly once, in the onboarding transaction, from a code the player SAW and kept on
 * the onboarding screen: there is no endpoint that changes or re-assigns an attribution later (the database also rejects
 * any change of referrer / referred / code). Rule-based fraud checks run here; a hit is recorded as a fraud flag for
 * admin review and, depending on its severity, holds (`under_review`) or voids the referral so it earns nothing.
 */
@Injectable()
export class ReferralAttributionService {
  private readonly hasher: Hasher;
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: ReferralCodesService,
    private readonly audit: AuditService,
    config: AppConfig,
  ) {
    this.hasher = new Hasher(config.env.JWT_ACCESS_SECRET);
  }

  /** Called by `AuthService.onboard` inside its transaction. An unknown code refuses the onboarding with a field error. */
  async attributeAtOnboarding(
    tx: Tx,
    user: AuthUser,
    handle: string,
    input: AttributionInput,
    req: Request,
    now = new Date(),
  ): Promise<AttributionOutcome> {
    const code = normalizeReferralCode(input.code);
    const owner = code ? await this.codes.find(code, tx) : null;
    if (!code || !owner) {
      throw new AppError('VALIDATION_FAILED', 'This referral code is not valid', {
        field: 'referralCode',
      });
    }
    const existing = await tx.referral.findUnique({ where: { referredUserId: user.id } });
    if (existing) {
      // Never re-assigned: a player who already has an attribution keeps it.
      return {
        referralId: existing.id,
        status: existing.status as AttributionOutcome['status'],
        flags: [],
      };
    }

    const ip = req.ip ?? null;
    const ua = req.get('user-agent') ?? null;
    const signupIpHash = this.hasher.ip(ip);
    const deviceHash = this.hasher.device(ip, ua);

    const since = new Date(now.getTime() - 30 * DAY_MS);
    const clusterSince = new Date(now.getTime() - REFERRAL_PROGRAM.ipClusterWindowDays * DAY_MS);
    const [referrerWallets, referredWallets, referrerSessions, siblings] = await Promise.all([
      tx.userWallet.findMany({
        where: { userId: owner.userId, removedAt: null },
        select: { address: true },
      }),
      tx.userWallet.findMany({
        where: { userId: user.id, removedAt: null },
        select: { address: true },
      }),
      tx.session.findMany({
        where: { userId: owner.userId, subject: 'user', lastSeenAt: { gte: since } },
        select: { ip: true, userAgent: true },
        take: 200,
      }),
      tx.referral.findMany({
        where: { referrerUserId: owner.userId, createdAt: { gte: clusterSince } },
        select: { referredUserId: true, signupIpHash: true, deviceHash: true },
      }),
    ]);

    const evaluation = evaluateFraudRules({
      referrerUserId: owner.userId,
      referredUserId: user.id,
      referrerWallets: referrerWallets.map((w) => w.address),
      referredWallets: referredWallets.map((w) => w.address),
      referrerIpHashes: referrerSessions
        .map((s) => this.hasher.ip(s.ip))
        .filter((h): h is string => !!h),
      referrerDeviceHashes: referrerSessions
        .map((s) => this.hasher.device(s.ip, s.userAgent))
        .filter((h): h is string => !!h),
      signupIpHash,
      deviceHash,
      siblings: siblings.map((s) => ({
        userId: s.referredUserId,
        signupIpHash: s.signupIpHash,
        deviceHash: s.deviceHash,
      })),
    });

    const referral = await tx.referral.create({
      data: {
        referrerUserId: owner.userId,
        referredUserId: user.id,
        code,
        status: evaluation.status,
        source: input.channel ? 'link' : 'code',
        channel: input.channel ?? 'link',
        signupIpHash,
        deviceHash,
        isDemo: user.isDemo,
        createdAt: now,
      },
    });
    if (evaluation.flags.length > 0) {
      await tx.referralFraudFlag.createMany({
        data: evaluation.flags.map((f) => ({
          referralId: referral.id,
          referrerUserId: owner.userId,
          referredUserId: user.id,
          rule: f.rule,
          severity: FRAUD_RULE_INFO[f.rule].severity,
          details: f.details as Prisma.InputJsonObject,
        })),
        skipDuplicates: true,
      });
    }
    if (evaluation.clusterMembers.length > 0) {
      // The whole cluster is held for review, not just its newest member.
      const members = await tx.referral.findMany({
        where: { referredUserId: { in: evaluation.clusterMembers }, referrerUserId: owner.userId },
        select: { id: true, referredUserId: true },
      });
      await tx.referralFraudFlag.createMany({
        data: members.map((m) => ({
          referralId: m.id,
          referrerUserId: owner.userId,
          referredUserId: m.referredUserId,
          rule: 'ip_cluster',
          severity: 'review',
          details: {
            size: evaluation.clusterMembers.length + 1,
            windowDays: REFERRAL_PROGRAM.ipClusterWindowDays,
          },
        })),
        skipDuplicates: true,
      });
      await tx.referral.updateMany({
        where: { id: { in: members.map((m) => m.id) }, status: 'active' },
        data: { status: 'under_review' },
      });
    }
    await this.audit.record(
      {
        actorType: 'user',
        actorId: user.id,
        actorLabel: handle,
        action: 'user.referral.attributed',
        targetType: 'user',
        targetId: owner.userId,
        ip,
        metadata: {
          code,
          source: input.channel ? 'link' : 'code',
          channel: input.channel ?? 'link',
          status: evaluation.status,
          flags: evaluation.flags.map((f) => f.rule),
        },
      },
      tx,
    );
    return {
      referralId: referral.id,
      status: evaluation.status,
      flags: evaluation.flags.map((f) => f.rule),
    };
  }

  /** "You joined with code X, invited by …" — never shows review / fraud information. */
  async mine(userId: string, db: Db = this.prisma): Promise<AttributionView | null> {
    const row = await db.referral.findUnique({
      where: { referredUserId: userId },
      include: { referrer: { select: { handle: true } } },
    });
    if (!row) return null;
    return {
      code: row.code,
      inviterMasked: `@${maskHandle(row.referrer.handle)}`,
      inviterInitials: initialsOf(row.referrer.handle),
      since: row.createdAt.toISOString(),
      channel: row.channel as ReferralChannel,
    };
  }
}
