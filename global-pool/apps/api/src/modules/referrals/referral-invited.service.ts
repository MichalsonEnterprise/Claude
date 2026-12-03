import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { money } from '@gp/shared/money';
import {
  REFERRAL_PROGRAM,
  commissionFor,
  earningUntil,
  initialsOf,
  invitedStatus,
  maskHandle,
  monthKey,
  sumAmounts,
  type EarningsView,
  type InvitedFilter,
  type InvitedRow,
  type InvitedView,
  type KycLevelKey,
  type RoundEarning,
} from '@gp/shared/referrals';

import type { AuthUser, GpRequest } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ReferralAccrualService } from './referral-accrual.service';
import { ReferralEligibilityService } from './referral-eligibility.service';
import { ReferralLedgerService } from './referral-ledger.service';
import {
  CANCELLED_ROUND_NO_COMMISSION_NOTE,
  amountOf,
  baseView,
  iso,
  matchesMasked,
} from './referrals-common';

interface InvitedSql {
  referral_id: string;
  handle: string | null;
  joined_at: Date;
  qualified_at: Date | null;
  status: string;
  kyc: string | null;
  is_demo: boolean;
  entries: number;
  fees: string;
  commission: string;
  last_entry_at: Date | null;
}

/** Invited users (USR-R3) and earnings by round / month (USR-R4). Handles are masked server-side. */
@Injectable()
export class ReferralInvitedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accrual: ReferralAccrualService,
    private readonly ledger: ReferralLedgerService,
    private readonly eligibility: ReferralEligibilityService,
  ) {}

  async invited(
    user: AuthUser,
    query: { filter: InvitedFilter; q?: string; page: number; pageSize: number },
    req?: GpRequest,
    now = new Date(),
  ): Promise<InvitedView> {
    await this.accrual.accrue(user.id);
    const rows = await this.prisma.$queryRaw<InvitedSql[]>(Prisma.sql`
      SELECT r.id::text AS referral_id, u.handle, r.created_at AS joined_at, r.qualified_at, r.status,
             p.kyc_level::text AS kyc, r.is_demo,
             COALESCE(c.entries, 0)::int AS entries, COALESCE(c.fees, 0)::text AS fees, COALESCE(c.commission, 0)::text AS commission,
             (SELECT max(f.created_at) FROM fee_ledger f JOIN rounds rd ON rd.id = f.round_id
               WHERE f.user_id = r.referred_user_id AND f.kind = 'platform_entry_fee' AND r.qualified_at IS NOT NULL
                 AND f.created_at >= r.qualified_at AND f.created_at < r.created_at + interval '12 months'
                 AND rd.status::text <> 'cancelled') AS last_entry_at
        FROM referrals r
        JOIN users u ON u.id = r.referred_user_id
        LEFT JOIN user_profiles p ON p.user_id = r.referred_user_id
        LEFT JOIN (
          SELECT referral_id, sum(entry_count) AS entries, sum(fee_amount) AS fees, sum(amount) AS commission
            FROM referral_commissions WHERE status = 'accrued' GROUP BY referral_id
        ) c ON c.referral_id = r.id
       WHERE r.referrer_user_id = ${user.id}::uuid AND r.status <> 'void'
       LIMIT 5000`);
    const pending = await this.ledger.pendingRows(user.id);
    const pendingBy = new Map<string, string[]>();
    for (const p of pending)
      pendingBy.set(p.referralId, [...(pendingBy.get(p.referralId) ?? []), p.commission]);

    const all: (InvitedRow & { sort: string })[] = rows.map((r) => {
      const joined = r.joined_at;
      const status = invitedStatus({
        referralStatus: r.status as 'active' | 'under_review' | 'void',
        qualified: r.qualified_at !== null,
        lastEntryAt: r.last_entry_at,
        now,
      });
      const kyc = (r.kyc ?? 'none') as KycLevelKey;
      return {
        id: r.referral_id,
        initials: initialsOf(r.handle),
        handleMasked: `@${maskHandle(r.handle)}`,
        joinedAt: joined.toISOString(),
        kyc,
        status,
        entries: r.entries,
        fees: amountOf(r.fees),
        commission: amountOf(r.commission),
        earningUntil: r.qualified_at ? earningUntil(joined).toISOString() : null,
        startsAfterKyc: r.qualified_at === null,
        isDemo: r.is_demo,
        sort: money(r.commission).toFixed(6).padStart(24, '0'),
      };
    });
    const counts: Record<InvitedFilter, number> = {
      all: all.length,
      active: all.filter((r) => r.status === 'active').length,
      inactive: all.filter((r) => r.status === 'inactive').length,
      unverified: all.filter((r) => r.status === 'unverified').length,
    };
    const filtered = all
      .filter((r) => query.filter === 'all' || r.status === query.filter)
      .filter((r) => matchesMasked(r.handleMasked, query.q))
      .sort((a, b) => b.sort.localeCompare(a.sort) || b.joinedAt.localeCompare(a.joinedAt));
    const start = (query.page - 1) * query.pageSize;
    const items = filtered
      .slice(start, start + query.pageSize)
      .map(({ sort: _sort, ...row }) => row);
    return {
      ...baseView(now, await this.eligibility.forUser(user, req)),
      filter: query.filter,
      counts,
      items,
      total: filtered.length,
      page: query.page,
      pageSize: query.pageSize,
      totals: {
        players: all.length,
        entries: all.reduce((n, r) => n + r.entries, 0),
        fees: amountOf(sumAmounts(all.map((r) => r.fees))),
        commission: amountOf(sumAmounts(all.map((r) => r.commission))),
      },
    };
  }

  // ── earnings ──────────────────────────────────────────────────────────────────────────────────

  async earnings(
    user: AuthUser,
    query: { page: number; pageSize: number },
    req?: GpRequest,
    now = new Date(),
  ): Promise<EarningsView> {
    await this.accrual.accrue(user.id);
    const [summary, eligibility, accrued, pending, cancelled] = await Promise.all([
      this.ledger.summary(user.id),
      this.eligibility.forUser(user, req),
      this.prisma.referralCommission.findMany({
        where: { referrerUserId: user.id },
        select: {
          roundNumber: true,
          entryCount: true,
          feeAmount: true,
          amount: true,
          status: true,
          roundSettledAt: true,
          isDemo: true,
        },
      }),
      this.ledger.pendingRows(user.id),
      this.ledger.feeRows(user.id, ['cancelled']),
    ]);

    // by round: accrued / skipped rows, pending rounds and cancelled rounds, newest first
    const rounds = new Map<number, RoundEarning & { _fees: string[]; _commission: string[] }>();
    const slot = (
      n: number,
      init: Omit<RoundEarning, 'roundNumber' | 'entries' | 'fees' | 'commission'>,
    ) => {
      let r = rounds.get(n);
      if (!r) {
        r = {
          roundNumber: n,
          entries: 0,
          fees: '0.00',
          commission: '0.00',
          ...init,
          _fees: [],
          _commission: [],
        };
        rounds.set(n, r);
      }
      return r;
    };
    for (const a of accrued) {
      const r = slot(a.roundNumber, {
        roundStatus: 'settled',
        state: a.status === 'skipped' ? 'skipped' : 'available',
        settledAt: iso(a.roundSettledAt),
        note: '',
        isDemo: a.isDemo,
      });
      r.entries += a.entryCount;
      r._fees.push(a.feeAmount.toFixed());
      r._commission.push(a.amount.toFixed());
      if (a.status === 'skipped') r.state = 'skipped';
    }
    for (const p of pending) {
      const r = slot(p.roundNumber, {
        roundStatus: p.roundStatus,
        state: 'pending',
        settledAt: null,
        note: '',
        isDemo: false,
      });
      r.entries += p.entries;
      r._fees.push(p.fees);
      r._commission.push(p.commission);
    }
    for (const c of cancelled) {
      const r = slot(c.roundNumber, {
        roundStatus: 'cancelled',
        state: 'cancelled',
        settledAt: null,
        note: '',
        isDemo: false,
      });
      r.entries += c.entries;
      r._fees.push(c.fees);
    }
    const list: RoundEarning[] = [...rounds.values()]
      .sort((a, b) => b.roundNumber - a.roundNumber)
      .map(({ _fees, _commission, ...r }) => {
        const fees = amountOf(sumAmounts(_fees));
        const commission = r.state === 'cancelled' ? '0.00' : amountOf(sumAmounts(_commission));
        const note =
          r.state === 'pending'
            ? 'Pending — settles after the draw'
            : r.state === 'cancelled'
              ? CANCELLED_ROUND_NO_COMMISSION_NOTE(fees)
              : r.state === 'skipped'
                ? 'No commission — you were on a break or self-excluded when the round settled'
                : `Available${r.settledAt ? ` · ${r.settledAt.slice(0, 10)}` : ''}`;
        return { ...r, fees, commission, note };
      });

    // monthly chart: settled commission per UTC month (last 9 months, the current one is partial)
    const months: string[] = [];
    for (let i = 8; i >= 0; i--) {
      months.push(monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
    }
    const perMonth = new Map(months.map((m) => [m, [] as string[]]));
    for (const a of accrued) {
      if (a.status === 'accrued')
        perMonth.get(monthKey(a.roundSettledAt))?.push(a.amount.toFixed());
    }
    const thisMonth = monthKey(now);
    const monthRows = accrued.filter(
      (a) => a.status === 'accrued' && monthKey(a.roundSettledAt) === thisMonth,
    );
    const mEntries = monthRows.reduce((n, a) => n + a.entryCount, 0);
    const mFees = sumAmounts(monthRows.map((a) => a.feeAmount.toFixed()));
    return {
      ...baseView(now, eligibility),
      summary,
      monthly: months.map((month) => ({
        month,
        amount: amountOf(sumAmounts(perMonth.get(month) ?? [])),
        partial: month === thisMonth,
      })),
      worked: {
        month: thisMonth,
        entries: mEntries,
        feePerEntry: REFERRAL_PROGRAM.platformFeePerEntry,
        fees: amountOf(mFees),
        ratePercent: REFERRAL_PROGRAM.ratePercent,
        commission: amountOf(commissionFor(mFees)),
      },
      rounds: {
        items: list.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
        total: list.length,
        page: query.page,
        pageSize: query.pageSize,
      },
    };
  }
}
