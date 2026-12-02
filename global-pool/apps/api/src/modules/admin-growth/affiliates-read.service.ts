import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  FRAUD_RULE_INFO,
  REFERRAL_PROGRAM,
  REFERRAL_CHANNEL_LABEL,
  commissionFor,
  type FraudRule,
  type ReferralChannel,
} from '@gp/shared/referrals';
import { money } from '@gp/shared/money';
import type { AffiliateAdminStatus, AffiliatesListQuery } from '@gp/shared/schemas';

import { notFound } from '../../common/errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { utcTs } from '../../infra/prisma/utc';
import {
  REFERRAL_ADMIN_PLAN,
  credits,
  deltaPct,
  denseDays,
  maskHandle,
  monthName,
  sharePct,
  utcMonthRange,
} from './growth-common';

/** A daily series; `value` is a decimal string (drawn by the chart only, never added up in the browser). */
export interface Series {
  points: { day: string; value: string }[];
}
export interface Kpi {
  value: string;
  unit: string | null;
  deltaPct: string | null;
  versus: string;
  spark: Series | null;
  note: string;
}

type Dtext = { toString(): string } | null;

/**
 * Read side of Affiliates (ADM-A1 list, A2 statistics, A3 commissions). Everything is computed from the append-only
 * referral tables (`referrals`, `referral_clicks`, `referral_commissions`, `referral_fraud_flags`) and the fee ledger is never
 * touched. Amounts are DEMO credits. No query here writes.
 */
@Injectable()
export class AffiliatesReadService {
  constructor(private readonly prisma: PrismaService) {}

  // ── A1 ───────────────────────────────────────────────────────────────────────────────────────

  async list(query: AffiliatesListQuery, now = new Date()) {
    const month = utcMonthRange(undefined, now);
    const monthWhere = Prisma.sql`c.status = 'accrued' AND c.round_settled_at >= ${utcTs(month.start)} AND c.round_settled_at < ${utcTs(month.end)}`;
    const q = query.q?.trim();
    const where: Prisma.Sql[] = [];
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      where.push(
        Prisma.sql`(u.handle ILIKE ${like} OR u.public_id ILIKE ${like} OR rc.code ILIKE ${like})`,
      );
    }
    if (query.status) where.push(Prisma.sql`COALESCE(s.status, 'active') = ${query.status}`);
    const whereSql = where.length ? Prisma.sql`WHERE ${Prisma.join(where, ' AND ')}` : Prisma.empty;
    const order =
      query.sort === 'signups'
        ? Prisma.sql`players DESC, commission_month DESC`
        : query.sort === 'joined'
          ? Prisma.sql`rc.created_at DESC`
          : Prisma.sql`commission_month DESC, players DESC`;
    const since30 = new Date(now.getTime() - 30 * 86_400_000);

    const [rows, totals, kpis] = await Promise.all([
      this.prisma.$queryRaw<
        {
          user_id: string;
          handle: string | null;
          public_id: string;
          code: string;
          joined: Date;
          status: string;
          reason: string | null;
          decided_by_name: string | null;
          decided_at: Date | null;
          players: number;
          qualified30: number;
          fees_month: Dtext;
          commission_month: Dtext;
          commission_total: Dtext;
          held: number;
          open_cases: number;
          is_demo: boolean;
        }[]
      >(Prisma.sql`
        SELECT rc.user_id::text AS user_id, u.handle, u.public_id, rc.code, rc.created_at AS joined,
               COALESCE(s.status, 'active') AS status, s.reason, s.decided_by_name, s.decided_at, rc.is_demo,
               (SELECT count(*)::int FROM referrals r WHERE r.referrer_user_id = rc.user_id AND r.status <> 'void') AS players,
               (SELECT count(*)::int FROM referrals r WHERE r.referrer_user_id = rc.user_id AND r.qualified_at >= ${utcTs(since30)}) AS qualified30,
               COALESCE((SELECT sum(c.fee_amount) FROM referral_commissions c WHERE c.referrer_user_id = rc.user_id AND ${monthWhere}), 0) AS fees_month,
               COALESCE((SELECT sum(c.amount) FROM referral_commissions c WHERE c.referrer_user_id = rc.user_id AND ${monthWhere}), 0) AS commission_month,
               COALESCE((SELECT sum(c.amount) FROM referral_commissions c WHERE c.referrer_user_id = rc.user_id AND c.status = 'accrued'), 0) AS commission_total,
               (SELECT count(*)::int FROM referrals r WHERE r.referrer_user_id = rc.user_id AND r.status = 'under_review') AS held,
               (SELECT count(*)::int FROM referral_fraud_flags f JOIN affiliate_fraud_cases fc ON fc.flag_id = f.id
                 WHERE f.referrer_user_id = rc.user_id AND fc.status IN ('open', 'monitoring', 'escalated')) AS open_cases
          FROM referral_codes rc
          JOIN users u ON u.id = rc.user_id
          LEFT JOIN affiliate_admin_states s ON s.user_id = rc.user_id
          ${whereSql}
         ORDER BY ${order}, rc.user_id
         LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`),
      this.prisma.$queryRaw<{ total: number; all_total: number; by_status: unknown }[]>(Prisma.sql`
        SELECT (SELECT count(*)::int FROM referral_codes rc JOIN users u ON u.id = rc.user_id
                 LEFT JOIN affiliate_admin_states s ON s.user_id = rc.user_id ${whereSql}) AS total,
               (SELECT count(*)::int FROM referral_codes) AS all_total,
               (SELECT COALESCE(jsonb_object_agg(st, n), '{}'::jsonb) FROM (
                  SELECT COALESCE(s.status, 'active') AS st, count(*)::int AS n
                    FROM referral_codes rc LEFT JOIN affiliate_admin_states s ON s.user_id = rc.user_id GROUP BY 1) x) AS by_status`),
      this.kpis(now),
    ]);

    const t = totals[0]!;
    return {
      currency: 'DEMO' as const,
      label: 'DEMO credits · no cash value',
      generatedAt: now.toISOString(),
      month: { label: month.label, name: monthName(month.start) },
      plan: REFERRAL_ADMIN_PLAN,
      kpis,
      total: t.total,
      allTotal: t.all_total,
      byStatus: (t.by_status ?? {}) as Partial<Record<AffiliateAdminStatus, number>>,
      page: query.page,
      pageSize: query.pageSize,
      items: rows.map((r) => ({
        userId: r.user_id,
        handle: r.handle,
        publicId: r.public_id,
        code: r.code,
        joinedAt: r.joined.toISOString(),
        status: r.status as AffiliateAdminStatus,
        statusReason: r.reason,
        statusBy: r.decided_by_name,
        statusAt: r.decided_at?.toISOString() ?? null,
        players: r.players,
        qualified30: r.qualified30,
        feesMonth: credits(r.fees_month),
        commissionMonth: credits(r.commission_month),
        commissionTotal: credits(r.commission_total),
        heldReferrals: r.held,
        openCases: r.open_cases,
        isDemo: r.is_demo,
      })),
    };
  }

  /** The four tiles of ADM-A1 (and the shared payout counter). */
  private async kpis(now: Date) {
    const d30 = new Date(now.getTime() - 30 * 86_400_000);
    const d60 = new Date(now.getTime() - 60 * 86_400_000);
    const month = utcMonthRange(undefined, now);
    const prevMonth = utcMonthRange(
      `${month.start.getUTCMonth() === 0 ? month.start.getUTCFullYear() - 1 : month.start.getUTCFullYear()}-${String(month.start.getUTCMonth() === 0 ? 12 : month.start.getUTCMonth()).padStart(2, '0')}`,
      now,
    );
    // like for like: the month so far against the same elapsed time of the previous month (never a full month)
    const prevCompareEnd = new Date(
      Math.min(prevMonth.end.getTime(), prevMonth.start.getTime() + (now.getTime() - month.start.getTime())),
    );
    const [active, qualified, commission, payouts, spark] = await Promise.all([
      this.prisma.$queryRaw<{ cur: number; prev: number; total: number }[]>(Prisma.sql`
        SELECT (SELECT count(DISTINCT x.u)::int FROM (
                  SELECT referrer_user_id AS u FROM referral_clicks WHERE created_at >= ${utcTs(d30)} AND created_at < ${utcTs(now)}
                  UNION SELECT referrer_user_id FROM referrals WHERE created_at >= ${utcTs(d30)} AND created_at < ${utcTs(now)}) x) AS cur,
               (SELECT count(DISTINCT x.u)::int FROM (
                  SELECT referrer_user_id AS u FROM referral_clicks WHERE created_at >= ${utcTs(d60)} AND created_at < ${utcTs(d30)}
                  UNION SELECT referrer_user_id FROM referrals WHERE created_at >= ${utcTs(d60)} AND created_at < ${utcTs(d30)}) x) AS prev,
               (SELECT count(*)::int FROM referral_codes) AS total`),
      this.prisma.$queryRaw<{ cur: number; prev: number }[]>(Prisma.sql`
        SELECT count(*) FILTER (WHERE qualified_at >= ${utcTs(d30)} AND qualified_at < ${utcTs(now)})::int AS cur,
               count(*) FILTER (WHERE qualified_at >= ${utcTs(d60)} AND qualified_at < ${utcTs(d30)})::int AS prev
          FROM referrals WHERE qualified_at IS NOT NULL`),
      this.prisma.$queryRaw<{ cur: Dtext; prev: Dtext; locks: Date }[]>(Prisma.sql`
        SELECT COALESCE(sum(amount) FILTER (WHERE round_settled_at >= ${utcTs(month.start)} AND round_settled_at < ${utcTs(month.end)}), 0) AS cur,
               COALESCE(sum(amount) FILTER (WHERE round_settled_at >= ${utcTs(prevMonth.start)} AND round_settled_at < ${utcTs(prevCompareEnd)}), 0) AS prev,
               ${utcTs(month.end)} AS locks
          FROM referral_commissions WHERE status = 'accrued'`),
      this.prisma.$queryRaw<{ n: number; total: Dtext; proposals: number }[]>(Prisma.sql`
        SELECT count(*)::int AS n, COALESCE(sum(amount), 0) AS total,
               (SELECT count(*)::int FROM admin_approvals WHERE status = 'pending' AND target_type = 'referral_payout') AS proposals
          FROM referral_payout_requests WHERE status = 'requested'`),
      this.sparks(now),
    ]);
    const a = active[0]!;
    const q = qualified[0]!;
    const c = commission[0]!;
    const p = payouts[0]!;
    const accrued = credits(c.cur);
    return {
      active: {
        value: String(a.cur),
        unit: 'affiliates',
        deltaPct: deltaPct(a.cur, a.prev),
        versus: 'vs previous 30 d',
        spark: spark.signups,
        note: `of ${a.total} affiliates · a click or a sign-up in 30 days`,
      } satisfies Kpi,
      qualified: {
        value: String(q.cur),
        unit: 'KYC-verified',
        deltaPct: deltaPct(q.cur, q.prev),
        versus: 'vs previous 30 d',
        spark: spark.qualified,
        note: 'invited players who reached KYC level 1 in 30 days',
      } satisfies Kpi,
      commission: {
        value: accrued,
        unit: 'DEMO credits',
        deltaPct: deltaPct(c.cur?.toString() ?? '0', c.prev?.toString() ?? '0'),
        versus: `vs ${monthName(prevMonth.start)}, same elapsed time`,
        spark: spark.commission,
        note: `${monthName(month.start)} · accrues until ${month.end.toISOString().slice(0, 10)} 00:00 UTC`,
      } satisfies Kpi,
      payouts: {
        value: credits(p.total),
        unit: 'DEMO credits',
        deltaPct: null,
        versus: `${p.n} request${p.n === 1 ? '' : 's'}`,
        spark: null,
        note: `${p.proposals} waiting for a second admin · execution disabled`,
      } satisfies Kpi,
    };
  }

  private async sparks(now: Date) {
    const days = 30;
    const since = new Date(now.getTime() - (days - 1) * 86_400_000);
    const from = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate()));
    const [signups, qualified, commission] = await Promise.all([
      this.prisma.$queryRaw<{ day: string; n: number }[]>(Prisma.sql`
        SELECT to_char(created_at, 'YYYY-MM-DD') AS day, count(*)::int AS n FROM referrals
         WHERE created_at >= ${utcTs(from)} GROUP BY 1`),
      this.prisma.$queryRaw<{ day: string; n: number }[]>(Prisma.sql`
        SELECT to_char(qualified_at, 'YYYY-MM-DD') AS day, count(*)::int AS n FROM referrals
         WHERE qualified_at >= ${utcTs(from)} GROUP BY 1`),
      this.prisma.$queryRaw<{ day: string; n: Dtext }[]>(Prisma.sql`
        SELECT to_char(round_settled_at, 'YYYY-MM-DD') AS day, sum(amount) AS n FROM referral_commissions
         WHERE status = 'accrued' AND round_settled_at >= ${utcTs(from)} GROUP BY 1`),
    ]);
    const toSeries = (rows: { day: string; n: number | Dtext }[]): Series => ({
      points: denseDays(
        rows.map((r) => ({ day: r.day, n: Number(r.n?.toString() ?? 0) })),
        days,
        now,
      ).map((p) => ({ day: p.day, value: String(p.n) })),
    });
    return { signups: toSeries(signups), qualified: toSeries(qualified), commission: toSeries(commission) };
  }

  // ── A2 ───────────────────────────────────────────────────────────────────────────────────────

  async stats(range: '7d' | '30d' | '90d', now = new Date()) {
    const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
    const to = now;
    const from = new Date(now.getTime() - days * 86_400_000);
    const prevFrom = new Date(from.getTime() - days * 86_400_000);
    const win = (col: string) =>
      Prisma.sql`${Prisma.raw(col)} >= ${utcTs(from)} AND ${Prisma.raw(col)} < ${utcTs(to)}`;
    const prevWin = (col: string) =>
      Prisma.sql`${Prisma.raw(col)} >= ${utcTs(prevFrom)} AND ${Prisma.raw(col)} < ${utcTs(from)}`;
    const since30 = new Date(now.getTime() - 30 * 86_400_000);

    const [clicks, funnel, channels, excluded, daily, top] = await Promise.all([
      this.prisma.$queryRaw<{ cur: number; prev: number }[]>(Prisma.sql`
        SELECT count(*) FILTER (WHERE ${win('created_at')})::int AS cur,
               count(*) FILTER (WHERE ${prevWin('created_at')})::int AS prev
          FROM referral_clicks WHERE created_at >= ${utcTs(prevFrom)}`),
      this.prisma.$queryRaw<
        { signups: number; prev_signups: number; verified: number; first_entry: number; active30: number }[]
      >(Prisma.sql`
        SELECT count(*) FILTER (WHERE ${win('r.created_at')})::int AS signups,
               count(*) FILTER (WHERE ${prevWin('r.created_at')})::int AS prev_signups,
               count(*) FILTER (WHERE ${win('r.created_at')} AND r.qualified_at IS NOT NULL)::int AS verified,
               -- a QUALIFYING entry is a verified player's entry, so each step is a subset of the previous one
               count(*) FILTER (WHERE ${win('r.created_at')} AND r.qualified_at IS NOT NULL AND EXISTS (
                  SELECT 1 FROM fee_ledger f WHERE f.user_id = r.referred_user_id AND f.kind = 'platform_entry_fee' AND f.round_id IS NOT NULL))::int AS first_entry,
               count(*) FILTER (WHERE ${win('r.created_at')} AND r.qualified_at IS NOT NULL AND EXISTS (
                  SELECT 1 FROM fee_ledger f WHERE f.user_id = r.referred_user_id AND f.kind = 'platform_entry_fee' AND f.round_id IS NOT NULL
                   AND f.created_at >= ${utcTs(since30)}))::int AS active30
          FROM referrals r WHERE r.created_at >= ${utcTs(prevFrom)}`),
      this.prisma.$queryRaw<{ channel: string; n: number }[]>(Prisma.sql`
        SELECT channel, count(*)::int AS n FROM referrals WHERE ${win('created_at')} GROUP BY channel ORDER BY n DESC`),
      this.prisma.$queryRaw<{ voided: number; held: number }[]>(Prisma.sql`
        SELECT count(*) FILTER (WHERE status = 'void')::int AS voided,
               count(*) FILTER (WHERE status = 'under_review')::int AS held
          FROM referrals WHERE ${win('created_at')}`),
      this.dailySeries(from, to, days),
      this.prisma.$queryRaw<
        {
          user_id: string;
          handle: string | null;
          public_id: string;
          code: string;
          status: string;
          signups: number;
          qualified: number;
          clicks: number;
        }[]
      >(Prisma.sql`
        SELECT r.referrer_user_id::text AS user_id, u.handle, u.public_id, rc.code,
               COALESCE(s.status, 'active') AS status,
               count(*)::int AS signups, count(*) FILTER (WHERE r.qualified_at IS NOT NULL)::int AS qualified,
               (SELECT count(*)::int FROM referral_clicks c WHERE c.referrer_user_id = r.referrer_user_id AND ${win('c.created_at')}) AS clicks
          FROM referrals r
          JOIN users u ON u.id = r.referrer_user_id
          JOIN referral_codes rc ON rc.user_id = r.referrer_user_id
          LEFT JOIN affiliate_admin_states s ON s.user_id = r.referrer_user_id
         WHERE ${win('r.created_at')}
         GROUP BY r.referrer_user_id, u.handle, u.public_id, rc.code, s.status
         ORDER BY signups DESC, qualified DESC, u.public_id
         LIMIT 6`),
    ]);

    const c = clicks[0]!;
    const f = funnel[0]!;
    const step = (key: string, label: string, n: number, base: number, prev: number | null) => ({
      key,
      label,
      count: n,
      shareOfSignups: sharePct(n, f.signups),
      shareOfPrevious: prev === null ? null : sharePct(n, prev),
      barPct: base > 0 ? Math.max(1, Math.round((n * 100) / base)) : 0,
    });
    const funnelBase = Math.max(c.cur, f.signups, 1);
    const totalSignups = channels.reduce((a, r) => a + r.n, 0);
    const maxChannel = Math.max(1, ...channels.map((r) => r.n));
    return {
      currency: 'DEMO' as const,
      label: 'DEMO credits · no cash value',
      generatedAt: now.toISOString(),
      range,
      days,
      from: from.toISOString(),
      to: to.toISOString(),
      kpis: {
        clicks: {
          value: String(c.cur),
          deltaPct: deltaPct(c.cur, c.prev),
          note: 'one counted visit per network address, code and UTC day',
          spark: { points: daily.map((d) => ({ day: d.day, value: String(d.clicks) })) },
        },
        signups: {
          value: String(f.signups),
          deltaPct: deltaPct(f.signups, f.prev_signups),
          note: `${sharePct(f.signups, c.cur)}% of referral clicks`,
          spark: { points: daily.map((d) => ({ day: d.day, value: String(d.signups) })) },
        },
        verified: {
          value: String(f.verified),
          deltaPct: null,
          note: `${sharePct(f.verified, f.signups)}% of sign-ups reached KYC level 1`,
          spark: null,
        },
        firstEntry: {
          value: String(f.first_entry),
          deltaPct: null,
          note: `${sharePct(f.first_entry, f.verified)}% of verified players`,
          spark: null,
        },
      },
      funnel: [
        step('clicks', 'Referral clicks', c.cur, funnelBase, null),
        step('signups', 'Sign-ups', f.signups, funnelBase, c.cur),
        step('verified', 'KYC level 1 verified', f.verified, funnelBase, f.signups),
        step('firstEntry', 'First qualifying entry', f.first_entry, funnelBase, f.verified),
        step('active30', 'Active in the last 30 days', f.active30, funnelBase, f.first_entry),
      ],
      channels: channels.map((r) => ({
        channel: r.channel,
        label: REFERRAL_CHANNEL_LABEL[r.channel as ReferralChannel] ?? r.channel,
        count: r.n,
        share: sharePct(r.n, totalSignups),
        barPct: Math.round((r.n * 100) / maxChannel),
      })),
      totalSignups,
      excluded: {
        voided: excluded[0]!.voided,
        held: excluded[0]!.held,
        note: 'Clicks from restricted regions, repeat clicks and clicks without an 18+ confirmation record nothing, so they cannot be counted here.',
      },
      daily,
      top: top.map((r, i) => ({
        rank: i + 1,
        userId: r.user_id,
        handle: r.handle,
        publicId: r.public_id,
        code: r.code,
        status: r.status as AffiliateAdminStatus,
        clicks: r.clicks,
        signups: r.signups,
        qualified: r.qualified,
        conversion: sharePct(r.qualified, r.clicks),
      })),
      rules: {
        rate: `${REFERRAL_PROGRAM.ratePercent}% of the platform fee`,
        months: REFERRAL_PROGRAM.earningMonths,
        minKycToEarn: REFERRAL_PROGRAM.minKycToEarn,
      },
    };
  }

  private async dailySeries(from: Date, to: Date, days: number) {
    const [clicks, signups] = await Promise.all([
      this.prisma.$queryRaw<{ day: string; n: number }[]>(Prisma.sql`
        SELECT to_char(created_at, 'YYYY-MM-DD') AS day, count(*)::int AS n FROM referral_clicks
         WHERE created_at >= ${utcTs(from)} AND created_at < ${utcTs(to)} GROUP BY 1`),
      this.prisma.$queryRaw<{ day: string; n: number }[]>(Prisma.sql`
        SELECT to_char(created_at, 'YYYY-MM-DD') AS day, count(*)::int AS n FROM referrals
         WHERE created_at >= ${utcTs(from)} AND created_at < ${utcTs(to)} GROUP BY 1`),
    ]);
    const dc = denseDays(clicks, days, to);
    const ds = denseDays(signups, days, to);
    return dc.map((d, i) => ({ day: d.day, clicks: d.n, signups: ds[i]!.n }));
  }

  // ── A3 ───────────────────────────────────────────────────────────────────────────────────────

  async commissions(query: { month?: string; page: number; pageSize: number }, now = new Date()) {
    const month = utcMonthRange(query.month, now);
    const inMonth = Prisma.sql`c.round_settled_at >= ${utcTs(month.start)} AND c.round_settled_at < ${utcTs(month.end)}`;
    const [rows, summary, held, months] = await Promise.all([
      this.prisma.$queryRaw<
        {
          user_id: string;
          handle: string | null;
          public_id: string;
          code: string;
          status: string;
          referrals: number;
          entries: number;
          fees: Dtext;
          amount: Dtext;
          skipped: number;
          total_rows: number;
        }[]
      >(Prisma.sql`
        SELECT c.referrer_user_id::text AS user_id, u.handle, u.public_id, rc.code,
               COALESCE(s.status, 'active') AS status,
               count(DISTINCT c.referral_id) FILTER (WHERE c.status = 'accrued')::int AS referrals,
               COALESCE(sum(c.entry_count) FILTER (WHERE c.status = 'accrued'), 0)::int AS entries,
               COALESCE(sum(c.fee_amount) FILTER (WHERE c.status = 'accrued'), 0) AS fees,
               COALESCE(sum(c.amount) FILTER (WHERE c.status = 'accrued'), 0) AS amount,
               count(*) FILTER (WHERE c.status = 'skipped')::int AS skipped,
               count(*) OVER ()::int AS total_rows
          FROM referral_commissions c
          JOIN users u ON u.id = c.referrer_user_id
          JOIN referral_codes rc ON rc.user_id = c.referrer_user_id
          LEFT JOIN affiliate_admin_states s ON s.user_id = c.referrer_user_id
         WHERE ${inMonth}
         GROUP BY c.referrer_user_id, u.handle, u.public_id, rc.code, s.status
         ORDER BY amount DESC, u.public_id
         LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`),
      this.prisma.$queryRaw<
        { accrued: Dtext; fees: Dtext; affiliates: number; rows: number; skipped: number; last: Date | null }[]
      >(Prisma.sql`
        SELECT COALESCE(sum(c.amount) FILTER (WHERE c.status = 'accrued'), 0) AS accrued,
               COALESCE(sum(c.fee_amount) FILTER (WHERE c.status = 'accrued'), 0) AS fees,
               count(DISTINCT c.referrer_user_id) FILTER (WHERE c.status = 'accrued')::int AS affiliates,
               count(*)::int AS rows, count(*) FILTER (WHERE c.status = 'skipped')::int AS skipped,
               max(c.round_settled_at) AS last
          FROM referral_commissions c WHERE ${inMonth}`),
      this.prisma.$queryRaw<{ held: number; suspended: number; review: number }[]>(Prisma.sql`
        SELECT (SELECT count(*)::int FROM referrals WHERE status = 'under_review') AS held,
               (SELECT count(*)::int FROM affiliate_admin_states WHERE status = 'suspended') AS suspended,
               (SELECT count(*)::int FROM affiliate_admin_states WHERE status = 'under_review') AS review`),
      this.prisma.$queryRaw<{ m: string }[]>(Prisma.sql`
        SELECT DISTINCT to_char(round_settled_at, 'YYYY-MM') AS m FROM referral_commissions ORDER BY m DESC LIMIT 12`),
    ]);
    const s = summary[0]!;
    return {
      currency: 'DEMO' as const,
      label: 'DEMO credits · no cash value',
      generatedAt: now.toISOString(),
      period: {
        month: month.label,
        name: monthName(month.start),
        isCurrent: month.isCurrent,
        startsAt: month.start.toISOString(),
        locksAt: month.end.toISOString(),
        months: months.map((m) => m.m),
      },
      summary: {
        accrued: credits(s.accrued),
        feeBasis: credits(s.fees),
        affiliates: s.affiliates,
        rows: s.rows,
        skipped: s.skipped,
        lastSettledAt: s.last?.toISOString() ?? null,
        heldReferrals: held[0]!.held,
        suspendedAffiliates: held[0]!.suspended,
        underReviewAffiliates: held[0]!.review,
      },
      rate: {
        bps: REFERRAL_PROGRAM.rateBps,
        percent: REFERRAL_PROGRAM.ratePercent,
        months: REFERRAL_PROGRAM.earningMonths,
        rule: 'Commission = Σ platform-fee rows of the invited player’s entries in a SETTLED round × 20%, rounded down to 6 decimals. Fixed, published, identical for every affiliate.',
      },
      total: rows[0]?.total_rows ?? 0,
      page: query.page,
      pageSize: query.pageSize,
      items: rows.map((r) => ({
        userId: r.user_id,
        handle: r.handle,
        publicId: r.public_id,
        code: r.code,
        status: r.status as AffiliateAdminStatus,
        referrals: r.referrals,
        entries: r.entries,
        feeBasis: credits(r.fees),
        commission: credits(r.amount),
        skipped: r.skipped,
      })),
    };
  }

  /** The accrual lines of one affiliate in a month (read-only ledger rows) and a worked recomputation of the newest one. */
  async accruals(userId: string, month: string | undefined, now = new Date()) {
    // verify3 security#5: only an AFFILIATE (a user with a referral code) can be looked up here, exactly like `history()` — any other
    // user id (a player who never referred anybody, a random uuid) is a 404, never a handle
    const affiliate = await this.prisma.referralCode.findUnique({
      where: { userId },
      select: { user: { select: { handle: true, publicId: true } } },
    });
    if (!affiliate) throw notFound('Affiliate');
    const m = utcMonthRange(month, now);
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        round_number: number;
        entry_count: number;
        fee_amount: Dtext;
        rate_bps: number;
        amount: Dtext;
        status: string;
        skip_reason: string | null;
        settled: Date;
        handle: string | null;
        public_id: string;
        is_demo: boolean;
      }[]
    >(Prisma.sql`
      SELECT c.id::text AS id, c.round_number, c.entry_count, c.fee_amount, c.rate_bps, c.amount, c.status, c.skip_reason,
             c.round_settled_at AS settled, ru.handle, ru.public_id, c.is_demo
        FROM referral_commissions c JOIN users ru ON ru.id = c.referred_user_id
       WHERE c.referrer_user_id = ${userId}::uuid
         AND c.round_settled_at >= ${utcTs(m.start)} AND c.round_settled_at < ${utcTs(m.end)}
       ORDER BY c.round_settled_at DESC, c.round_number DESC
       LIMIT 100`);
    const user = affiliate.user;
    const items = rows.map((r) => {
      const fee = r.fee_amount?.toString() ?? '0';
      const stored = r.amount?.toString() ?? '0';
      const recomputed = r.status === 'accrued' ? commissionFor(fee) : '0';
      return {
        id: r.id,
        roundNumber: r.round_number,
        invitee: maskHandle(r.handle, r.public_id),
        entries: r.entry_count,
        feeAmount: credits(fee),
        ratePercent: String(r.rate_bps / 100),
        amount: credits(stored),
        status: r.status as 'accrued' | 'skipped',
        skipReason: r.skip_reason,
        settledAt: r.settled.toISOString(),
        /** The stored amount equals fee × rate rounded down — a check an auditor can repeat. */
        matches: r.status === 'accrued' ? recomputed === stored || credits(recomputed) === credits(stored) : true,
        isDemo: r.is_demo,
      };
    });
    const first = rows.find((r) => r.status === 'accrued');
    return {
      affiliate: { userId, handle: user.handle ?? null, publicId: user.publicId ?? '—' },
      month: m.label,
      items,
      example: first
        ? {
            roundNumber: first.round_number,
            feeAmount: money((first.fee_amount ?? '0').toString()).toFixed(6),
            ratePercent: String(first.rate_bps / 100),
            recomputed: money(commissionFor((first.fee_amount ?? '0').toString())).toFixed(6),
            stored: money((first.amount ?? '0').toString()).toFixed(6),
          }
        : null,
      note: 'Read-only: accrual rows are append-only — the database rejects any edit or delete, and no admin route can change an amount.',
    };
  }

  /** Short description of a fraud rule for the lists that name it. */
  static ruleLabel(rule: string): string {
    return FRAUD_RULE_INFO[rule as FraudRule]?.label ?? rule;
  }
}
