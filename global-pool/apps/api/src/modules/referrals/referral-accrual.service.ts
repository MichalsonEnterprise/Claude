import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { REFERRAL_PROGRAM, commissionFor } from '@gp/shared/referrals';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { utcNow, utcTs } from '../../infra/prisma/utc';
import { wasExcludedAt, type ExclusionWindow } from './referrals-common';

export interface AccrualResult {
  qualified: number;
  accrued: number;
  skipped: number;
}

interface Candidate {
  referral_id: string;
  referrer_user_id: string;
  referred_user_id: string;
  round_id: string;
  round_number: number;
  settled_at: Date;
  entries: number;
  fees: string;
  is_demo: boolean;
  /** Admin state of the referrer (ADM-A1): active | suspended (under_review affiliates are not candidates at all). */
  admin_status: string;
}

/**
 * Commission accrual. Only SETTLED rounds earn commission (a cancelled round refunds the stakes but KEEPS its platform fee, which is what
 * the commission is a share of, so it earns nothing; open rounds are pending),
 * only for ACTIVE referrals whose invitee completed KYC (fee rows from before that do not count) and only inside the
 * invitee's 12-month window. One append-only `referral_commissions` row per referral + round (unique), so running this
 * twice, in parallel or from a job and a page read is a no-op the second time. The fee ledger is only READ. A referrer who
 * was on a break / self-excluded when the round settled accrues nothing for it (a `skipped` row records why).
 * Everything is DEMO credits: no balance, wallet, pool or fee row is touched.
 */
@Injectable()
export class ReferralAccrualService {
  private readonly logger = new Logger(ReferralAccrualService.name);
  constructor(private readonly prisma: PrismaService) {}

  /** KYC qualification: the invitee reached the required KYC level → commission can start (idempotent). */
  async qualify(referrerUserId?: string): Promise<number> {
    const filter = referrerUserId
      ? Prisma.sql`AND r.referrer_user_id = ${referrerUserId}::uuid`
      : Prisma.empty;
    return this.prisma.$executeRaw(Prisma.sql`
      UPDATE referrals r
         SET qualified_at = COALESCE(
               (SELECT max(k.reviewed_at) FROM kyc_records k WHERE k.user_id = r.referred_user_id AND k.status = 'verified'),
               ${utcNow}),
             updated_at = ${utcNow}
        FROM user_profiles p
       WHERE p.user_id = r.referred_user_id AND p.kyc_level::text <> 'none'
         AND r.qualified_at IS NULL AND r.status = 'active' ${filter}`);
  }

  async accrue(referrerUserId?: string, limit = 500): Promise<AccrualResult> {
    const qualified = await this.qualify(referrerUserId);
    const filter = referrerUserId
      ? Prisma.sql`AND r.referrer_user_id = ${referrerUserId}::uuid`
      : Prisma.empty;
    const candidates = await this.prisma.$queryRaw<Candidate[]>(Prisma.sql`
      SELECT r.id::text AS referral_id, r.referrer_user_id::text AS referrer_user_id, r.referred_user_id::text AS referred_user_id,
             f.round_id::text AS round_id, rd.number AS round_number,
             COALESCE(rd.settled_at, rd.closed_at, ${utcNow}) AS settled_at,
             SUM(f.entry_count)::int AS entries, SUM(f.amount)::text AS fees, r.is_demo,
             COALESCE(s.status, 'active') AS admin_status
        FROM referrals r
        LEFT JOIN affiliate_admin_states s ON s.user_id = r.referrer_user_id
        JOIN fee_ledger f ON f.user_id = r.referred_user_id AND f.round_id IS NOT NULL AND f.kind = 'platform_entry_fee'
         AND f.created_at >= r.qualified_at AND f.created_at < r.created_at + interval '12 months'
        JOIN rounds rd ON rd.id = f.round_id AND rd.status::text = 'settled'
       WHERE r.status = 'active' AND r.qualified_at IS NOT NULL ${filter}
         AND COALESCE(s.status, 'active') <> 'under_review'
         AND NOT EXISTS (SELECT 1 FROM referral_commissions c WHERE c.referral_id = r.id AND c.round_id = f.round_id)
       GROUP BY r.id, r.referrer_user_id, r.referred_user_id, f.round_id, rd.number, rd.settled_at, rd.closed_at, r.is_demo, s.status
       ORDER BY rd.number ASC
       LIMIT ${limit}`);
    const exclusions = new Map<string, ExclusionWindow[]>();
    let accrued = 0;
    let skipped = 0;
    for (const c of candidates) {
      let windows = exclusions.get(c.referrer_user_id);
      if (!windows) {
        windows = await this.prisma.rgSelfExclusion.findMany({
          where: { userId: c.referrer_user_id },
          select: { duration: true, startsAt: true, endsAt: true, reopenedAt: true },
        });
        exclusions.set(c.referrer_user_id, windows);
      }
      const onBreak = wasExcludedAt(windows, c.settled_at);
      // a SUSPENDED affiliate (admin decision, ADM-A1) accrues nothing: the row says why (append-only, never edited)
      const suspended = c.admin_status === 'suspended';
      const excluded = onBreak || suspended;
      const skipReason = onBreak ? 'referrer_on_break' : 'affiliate_suspended';
      const amount = excluded ? '0' : commissionFor(c.fees);
      const inserted = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
        INSERT INTO referral_commissions
          (id, referral_id, referrer_user_id, referred_user_id, round_id, round_number, entry_count, fee_amount, rate_bps,
           amount, status, skip_reason, round_settled_at, is_demo, created_at)
        VALUES (gen_random_uuid(), ${c.referral_id}::uuid, ${c.referrer_user_id}::uuid, ${c.referred_user_id}::uuid,
                ${c.round_id}::uuid, ${c.round_number}, ${c.entries}, ${c.fees}::numeric, ${REFERRAL_PROGRAM.rateBps},
                ${amount}::numeric, ${excluded ? 'skipped' : 'accrued'}, ${excluded ? skipReason : null},
                ${utcTs(c.settled_at)}, ${c.is_demo}, ${utcNow})
        ON CONFLICT (referral_id, round_id) DO NOTHING
        RETURNING id::text AS id`);
      if (inserted.length > 0) {
        if (excluded) skipped++;
        else accrued++;
      }
    }
    if (accrued || skipped || qualified) {
      this.logger.log(
        `Referral accrual: ${qualified} qualified, ${accrued} accrued, ${skipped} skipped`,
      );
    }
    return { qualified, accrued, skipped };
  }
}
