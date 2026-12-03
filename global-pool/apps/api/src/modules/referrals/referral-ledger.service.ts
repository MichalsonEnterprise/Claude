import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { money } from '@gp/shared/money';
import { commissionFor, sumAmounts, type EarningsSummary } from '@gp/shared/referrals';

import { PrismaService, type Db } from '../../infra/prisma/prisma.service';
import { amountOf } from './referrals-common';

/** Fee rows of invited, qualified players grouped per referral and round (read-only view of `fee_ledger`). */
export interface RoundFeeRow {
  referralId: string;
  referredUserId: string;
  roundId: string;
  roundNumber: number;
  roundStatus: string;
  closesAt: Date;
  cancelledAt: Date | null;
  entries: number;
  fees: string;
  /** Commission at the published rate (what an accrual would book), rounded down per referral + round. */
  commission: string;
}

/**
 * Balances of the referral programme, all COMPUTED (never stored): accrued commission minus the amounts reserved by
 * payout requests, plus the pending commission of rounds that have not settled. DEMO credits only.
 */
@Injectable()
export class ReferralLedgerService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Fee rows of the referrer's ACTIVE, KYC-qualified invitees inside each one's 12-month window, per referral + round,
   * for rounds in `statuses`. Only reads `fee_ledger` / `rounds`.
   */
  async feeRows(
    referrerUserId: string,
    statuses: readonly string[],
    db: Db = this.prisma,
  ): Promise<RoundFeeRow[]> {
    const rows = await db.$queryRaw<
      {
        referral_id: string;
        referred_user_id: string;
        round_id: string;
        round_number: number;
        round_status: string;
        closes_at: Date;
        cancelled_at: Date | null;
        entries: number;
        fees: string;
      }[]
    >(Prisma.sql`
      SELECT r.id::text AS referral_id, r.referred_user_id::text AS referred_user_id, f.round_id::text AS round_id,
             rd.number AS round_number, rd.status::text AS round_status, rd.closes_at, rd.cancelled_at,
             SUM(f.entry_count)::int AS entries, SUM(f.amount)::text AS fees
        FROM referrals r
        JOIN fee_ledger f ON f.user_id = r.referred_user_id AND f.round_id IS NOT NULL AND f.kind = 'platform_entry_fee'
         AND f.created_at >= r.qualified_at AND f.created_at < r.created_at + interval '12 months'
        JOIN rounds rd ON rd.id = f.round_id
       WHERE r.referrer_user_id = ${referrerUserId}::uuid AND r.status = 'active' AND r.qualified_at IS NOT NULL
         AND rd.status::text = ANY(${[...statuses]}::text[])
       GROUP BY r.id, r.referred_user_id, f.round_id, rd.number, rd.status, rd.closes_at, rd.cancelled_at
       ORDER BY rd.number DESC`);
    return rows.map((r) => ({
      referralId: r.referral_id,
      referredUserId: r.referred_user_id,
      roundId: r.round_id,
      roundNumber: r.round_number,
      roundStatus: r.round_status,
      closesAt: r.closes_at,
      cancelledAt: r.cancelled_at,
      entries: r.entries,
      fees: r.fees,
      commission: commissionFor(r.fees),
    }));
  }

  /** Pending = commission of rounds that are open / closed / drawing (not settled, not cancelled). */
  pendingRows(referrerUserId: string, db: Db = this.prisma): Promise<RoundFeeRow[]> {
    return this.feeRows(referrerUserId, ['open', 'closed', 'drawing'], db);
  }

  async summary(referrerUserId: string, db: Db = this.prisma): Promise<EarningsSummary> {
    const [accrued, reserved, pending] = await Promise.all([
      db.referralCommission.aggregate({
        where: { referrerUserId, status: 'accrued' },
        _sum: { amount: true },
      }),
      db.referralPayoutRequest.groupBy({
        by: ['status'],
        where: { userId: referrerUserId, status: { in: ['requested', 'approved', 'paid'] } },
        _sum: { amount: true },
      }),
      this.pendingRows(referrerUserId, db),
    ]);
    const sumOf = (...statuses: string[]) =>
      sumAmounts(
        reserved
          .filter((r) => statuses.includes(r.status))
          .map((r) => r._sum.amount?.toFixed() ?? '0'),
      );
    const accruedTotal = money(accrued._sum.amount?.toFixed() ?? '0');
    const inReview = sumOf('requested', 'approved');
    const paidOut = sumOf('paid');
    const pendingTotal = sumAmounts(pending.map((p) => p.commission));
    const available = accruedTotal.minus(inReview).minus(paidOut);
    // Rounds with pending commission, newest first (at most 5), summed over the invitees.
    const byRound = new Map<number, { number: number; status: string; commission: string[] }>();
    for (const p of pending) {
      const cur = byRound.get(p.roundNumber) ?? {
        number: p.roundNumber,
        status: p.roundStatus,
        commission: [],
      };
      cur.commission.push(p.commission);
      byRound.set(p.roundNumber, cur);
    }
    return {
      lifetime: amountOf(accruedTotal.plus(money(pendingTotal)).toFixed()),
      available: amountOf(available.toFixed()),
      pending: amountOf(pendingTotal),
      inReview: amountOf(inReview),
      paidOut: amountOf(paidOut),
      pendingRounds: [...byRound.values()]
        .sort((a, b) => b.number - a.number)
        .slice(0, 5)
        .map((r) => ({
          number: r.number,
          status: r.status,
          commission: amountOf(sumAmounts(r.commission)),
        })),
    };
  }
}
