import { Injectable } from '@nestjs/common';
import { FAIR_GAMES } from '@gp/shared/fair';
import { money } from '@gp/shared/money';
import type { GameStatsPeriod } from '@gp/shared/schemas';

import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  DECISION_DEPENDENT,
  EMPTY_AGGREGATE,
  MIN_BETS_FOR_CHECK,
  Z_LIMIT,
  addAggregates,
  changePercent,
  deviationPp,
  ggr,
  proportionCheck,
  realisedEdgePercent,
  toleranceCheck,
  uniformityCheck,
  type Aggregate,
} from './stats-math';
import { CATEGORY_LABEL, ENGINE_SLUGS, toTitle } from './titles';

const PERIOD_MS: Record<GameStatsPeriod, number> = {
  '24h': 86_400_000,
  '7d': 7 * 86_400_000,
  '30d': 30 * 86_400_000,
};

type Row = {
  slug: string;
  n: number;
  stake: string;
  payout: string;
  p2: string;
  ps: string;
  s2: string;
};
const toAggregate = (r: Row | undefined): Aggregate =>
  r
    ? {
        bets: r.n,
        stake: r.stake,
        payout: r.payout,
        payout2: r.p2,
        payoutStake: r.ps,
        stake2: r.s2,
      }
    : EMPTY_AGGREGATE;

/**
 * ADM-G4 Game statistics: wagered, GGR and realised edge per title next to the certified edge, with honest statistical
 * checks. Everything is an aggregate of settled bets (DEMO credits). Statistics are for monitoring and reporting only —
 * they never feed back into odds, seeds or results.
 */
@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Σ over settled bets in [from, to) per game (instant + stateful games from game_results, Orbit Rush from crash_bets). */
  async aggregates(from: Date, to: Date): Promise<Map<string, Aggregate>> {
    const rows = await this.prisma.$queryRaw<Row[]>`
      SELECT g.slug AS slug, COUNT(*)::int AS n,
             COALESCE(SUM(r.stake), 0)::text AS stake, COALESCE(SUM(r.payout), 0)::text AS payout,
             COALESCE(SUM(r.payout * r.payout), 0)::text AS p2, COALESCE(SUM(r.payout * r.stake), 0)::text AS ps,
             COALESCE(SUM(r.stake * r.stake), 0)::text AS s2
      FROM game_results r JOIN games g ON g.id = r.game_id
      WHERE r.status = 'settled' AND r.created_at >= ${from} AND r.created_at < ${to}
      GROUP BY g.slug
      UNION ALL
      SELECT 'orbit-rush' AS slug, COUNT(*)::int AS n,
             COALESCE(SUM(b.stake), 0)::text, COALESCE(SUM(b.payout), 0)::text,
             COALESCE(SUM(b.payout * b.payout), 0)::text, COALESCE(SUM(b.payout * b.stake), 0)::text,
             COALESCE(SUM(b.stake * b.stake), 0)::text
      FROM crash_bets b
      WHERE b.status <> 'active' AND b.created_at >= ${from} AND b.created_at < ${to}`;
    return new Map(rows.filter((r) => r.n > 0).map((r) => [r.slug, toAggregate(r)]));
  }

  private async playersWho(from: Date, to: Date): Promise<number> {
    const [row] = await this.prisma.$queryRaw<{ n: number }[]>`
      SELECT COUNT(DISTINCT uid)::int AS n FROM (
        SELECT user_id AS uid FROM game_results WHERE status = 'settled' AND user_id IS NOT NULL AND created_at >= ${from} AND created_at < ${to}
        UNION ALL
        SELECT user_id FROM crash_bets WHERE status <> 'active' AND created_at >= ${from} AND created_at < ${to}
      ) x`;
    return row?.n ?? 0;
  }

  /** Bucketed GGR per game for the sparklines (hourly for 24 h, daily otherwise), oldest first. */
  private async trend(from: Date, to: Date, period: GameStatsPeriod) {
    const unit = period === '24h' ? 'hour' : 'day';
    const rows = await this.prisma.$queryRaw<
      { slug: string; bucket: Date; ggr: string; stake: string }[]
    >`
      SELECT g.slug AS slug, date_trunc(${unit}, r.created_at) AS bucket,
             (COALESCE(SUM(r.stake), 0) - COALESCE(SUM(r.payout), 0))::text AS ggr, COALESCE(SUM(r.stake), 0)::text AS stake
      FROM game_results r JOIN games g ON g.id = r.game_id
      WHERE r.status = 'settled' AND r.created_at >= ${from} AND r.created_at < ${to}
      GROUP BY g.slug, bucket
      UNION ALL
      SELECT 'orbit-rush', date_trunc(${unit}, b.created_at),
             (COALESCE(SUM(b.stake), 0) - COALESCE(SUM(b.payout), 0))::text, COALESCE(SUM(b.stake), 0)::text
      FROM crash_bets b
      WHERE b.status <> 'active' AND b.created_at >= ${from} AND b.created_at < ${to}
      GROUP BY 2
      ORDER BY 2`;
    const out = new Map<string, { at: string; ggr: string; wagered: string }[]>();
    for (const r of rows) {
      const list = out.get(r.slug) ?? [];
      list.push({ at: r.bucket.toISOString(), ggr: r.ggr, wagered: r.stake });
      out.set(r.slug, list);
    }
    return out;
  }

  private async diceDistribution() {
    const rows = await this.prisma.$queryRaw<{ bin: number; n: number }[]>`
      SELECT floor((t.roll)::numeric / 5)::int AS bin, COUNT(*)::int AS n FROM (
        SELECT (r.outcome ->> 'roll') AS roll
        FROM game_results r JOIN games g ON g.id = r.game_id
        WHERE g.slug = 'pool-dice' AND r.status = 'settled' AND r.outcome ->> 'roll' IS NOT NULL
        ORDER BY r.created_at DESC LIMIT 1000
      ) t GROUP BY bin`;
    const counts = Array.from({ length: 20 }, () => 0);
    for (const r of rows) counts[Math.min(19, Math.max(0, r.bin))] = r.n;
    const result = uniformityCheck(counts);
    return {
      game: 'pool-dice',
      ...result,
      bins: result.bins,
      histogram: counts.map((n, i) => ({
        from: (i * 5).toFixed(2),
        to: (i * 5 + 4.99).toFixed(2),
        count: n,
      })),
    };
  }

  private async crashCheck(from: Date, to: Date) {
    const [row] = await this.prisma.$queryRaw<{ n: number; hits: number; median: string | null }[]>`
      SELECT COUNT(*)::int AS n,
             COUNT(*) FILTER (WHERE crash_point >= 2)::int AS hits,
             (percentile_cont(0.5) WITHIN GROUP (ORDER BY crash_point))::numeric(10,2)::text AS median
      FROM crash_rounds WHERE status = 'crashed' AND crashed_at >= ${from} AND crashed_at < ${to}`;
    const check = proportionCheck(row?.hits ?? 0, row?.n ?? 0, '49.50');
    return {
      rounds: row?.n ?? 0,
      reached2x: row?.hits ?? 0,
      median: row?.median ?? null,
      expectedMedian: '1.98',
      ...check,
    };
  }

  private async commitChecks() {
    const [pairs, crash] = await Promise.all([
      this.prisma.$queryRaw<{ total: number; bad: number }[]>`
        SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE r.created_at < s.created_at)::int AS bad
        FROM game_results r JOIN game_sessions s ON s.id = r.session_id`,
      this.prisma.$queryRaw<{ total: number; bad: number }[]>`
        SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE b.created_at < r.betting_opens_at)::int AS bad
        FROM crash_bets b JOIN crash_rounds r ON r.id = b.round_id`,
    ]);
    const total = (pairs[0]?.total ?? 0) + (crash[0]?.total ?? 0);
    const bad = (pairs[0]?.bad ?? 0) + (crash[0]?.bad ?? 0);
    return { total, bad };
  }

  async stats(period: GameStatsPeriod, now = new Date()) {
    const span = PERIOD_MS[period];
    const to = now;
    const from = new Date(now.getTime() - span);
    const prevFrom = new Date(from.getTime() - span);
    const [
      cur,
      prev,
      players,
      playersPrev,
      trend,
      dice,
      crash,
      commits,
      games,
      flags,
      activeUsers,
    ] = await Promise.all([
      this.aggregates(from, to),
      this.aggregates(prevFrom, from),
      this.playersWho(from, to),
      this.playersWho(prevFrom, from),
      this.trend(from, to, period),
      this.diceDistribution(),
      this.crashCheck(from, to),
      this.commitChecks(),
      this.prisma.game.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.auditLog.count({
        where: {
          action: 'games.round.flagged',
          createdAt: { gte: new Date(now.getTime() - 30 * 86_400_000) },
        },
      }),
      this.prisma.user.count({ where: { status: 'active' } }),
    ]);

    const titles = games.map(toTitle).filter((t) => t.engine);
    const sum = (m: Map<string, Aggregate>) =>
      [...m.values()].reduce(addAggregates, EMPTY_AGGREGATE);
    const total = sum(cur);
    const totalPrev = sum(prev);

    const perTitle = titles
      .map((t) => {
        const a = cur.get(t.slug) ?? EMPTY_AGGREGATE;
        const info = FAIR_GAMES[t.slug as keyof typeof FAIR_GAMES];
        const realised = realisedEdgePercent(a);
        const check = DECISION_DEPENDENT.has(t.slug)
          ? { state: 'not_compared' as const, z: null }
          : toleranceCheck(a, info.rtpPercent);
        return {
          slug: t.slug,
          name: t.name,
          category: CATEGORY_LABEL[t.category] ?? t.category,
          mechanic: t.mechanic,
          wagered: a.stake,
          ggr: ggr(a),
          certifiedEdge: info.houseEdgePercent,
          certifiedApprox: DECISION_DEPENDENT.has(t.slug),
          realisedEdge: realised,
          deviationPp: deviationPp(realised, info.houseEdgePercent),
          bets: a.bets,
          check: check.state,
          z: check.z,
          trend: trend.get(t.slug) ?? [],
        };
      })
      .sort(
        (a, b) => money(b.wagered).comparedTo(money(a.wagered)) || a.name.localeCompare(b.name),
      );

    const withBets = perTitle.filter((p) => p.bets > 0);
    const certifiedTotal = withBets.length
      ? withBets
          .reduce((acc, p) => acc.plus(money(p.wagered).times(money(p.certifiedEdge))), money(0))
          .div(money(total.stake))
          .toFixed(2)
      : null;
    const realisedTotal = realisedEdgePercent(total);
    const compared = perTitle.filter((p) => p.check === 'in_tolerance' || p.check === 'review');
    const bars = [...withBets].sort((a, b) => money(b.ggr).comparedTo(money(a.ggr)));
    const top = bars.slice(0, 8);
    const rest = bars.slice(8);
    const trendTotal = new Map<string, { ggr: string; wagered: string }>();
    for (const list of trend.values()) {
      for (const p of list) {
        const t = trendTotal.get(p.at) ?? { ggr: '0', wagered: '0' };
        trendTotal.set(p.at, {
          ggr: money(t.ggr).plus(money(p.ggr)).toFixed(),
          wagered: money(t.wagered).plus(money(p.wagered)).toFixed(),
        });
      }
    }
    const series = [...trendTotal.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([at, v]) => ({ at, ...v }));

    return {
      period,
      range: { from: from.toISOString(), to: to.toISOString() },
      generatedAt: now.toISOString(),
      kpis: {
        wagered: {
          value: total.stake,
          change: changePercent(total.stake, totalPrev.stake),
          series: series.map((s) => ({ at: s.at, value: s.wagered })),
        },
        ggr: {
          value: ggr(total),
          change: changePercent(ggr(total), ggr(totalPrev)),
          series: series.map((s) => ({ at: s.at, value: s.ggr })),
        },
        realisedEdge: {
          value: realisedTotal,
          certified: certifiedTotal,
          deviationPp: deviationPp(realisedTotal, certifiedTotal),
        },
        players: {
          value: players,
          change: changePercent(String(players), String(playersPrev)),
          ofActive: activeUsers,
        },
        bets: total.bets,
      },
      ggrByTitle: {
        items: top.map((p) => ({ slug: p.slug, name: p.name, ggr: p.ggr, wagered: p.wagered })),
        other: rest.length
          ? {
              count: rest.length,
              ggr: rest.reduce((acc, p) => acc.plus(money(p.ggr)), money(0)).toFixed(),
              wagered: rest.reduce((acc, p) => acc.plus(money(p.wagered)), money(0)).toFixed(),
            }
          : null,
      },
      perTitle,
      totals: {
        wagered: total.stake,
        ggr: ggr(total),
        certifiedEdge: certifiedTotal,
        realisedEdge: realisedTotal,
        deviationPp: deviationPp(realisedTotal, certifiedTotal),
        bets: total.bets,
      },
      distribution: dice,
      checks: [
        {
          key: 'realised_edge',
          label: 'Realised edge within statistical tolerance',
          state:
            compared.length === 0
              ? 'insufficient'
              : compared.every((c) => c.check === 'in_tolerance')
                ? 'in_tolerance'
                : 'review',
          detail: `${compared.filter((c) => c.check === 'in_tolerance').length} of ${compared.length} compared titles (|z| ≤ ${Z_LIMIT}; titles under ${MIN_BETS_FOR_CHECK} bets and decision-dependent games are not compared)`,
        },
        {
          key: 'dice_uniform',
          label: 'Pool Dice roll distribution',
          state: dice.state,
          detail:
            dice.state === 'insufficient'
              ? `Not enough rolls yet (${dice.n} of 200 needed)`
              : `χ² ${dice.chi2} over ${dice.bins} bins, ${dice.n.toLocaleString('en-US')} rolls (5 % critical value ${dice.critical}, df ${dice.df})`,
        },
        {
          key: 'crash_distribution',
          label: 'Orbit Rush rounds reaching 2.00×',
          state: crash.state,
          detail:
            crash.state === 'insufficient'
              ? `Not enough rounds yet (${crash.rounds} of 200 needed)`
              : `${crash.reached2x.toLocaleString('en-US')} of ${crash.rounds.toLocaleString('en-US')} rounds (49.50 % expected) · median ${crash.median ?? '—'}× vs ${crash.expectedMedian}× expected`,
        },
        {
          key: 'commits',
          label: 'Seed commitments before betting',
          state:
            commits.total === 0 ? 'insufficient' : commits.bad === 0 ? 'in_tolerance' : 'review',
          detail:
            commits.total === 0
              ? 'No bets yet'
              : commits.bad === 0
                ? `All ${commits.total.toLocaleString('en-US')} bets were placed after their seed commitment existed`
                : `${commits.bad.toLocaleString('en-US')} of ${commits.total.toLocaleString('en-US')} bets were placed BEFORE their seed commitment existed`,
        },
        {
          key: 'flags',
          label: 'Flags sent to Compliance review',
          state: flags === 0 ? 'in_tolerance' : 'review',
          detail:
            flags === 0
              ? 'None in the last 30 days'
              : `${flags} in the last 30 days (Round management → Flag for review)`,
        },
      ],
      method:
        'Realised edge = (stakes − payouts) ÷ stakes. A title is compared with its published RTP by a z-test on the exact sums (decimal arithmetic); results only describe what already happened. No external certificate is on record for these rules.',
      currency: 'DEMO',
      isDemo: true,
      engineSlugs: ENGINE_SLUGS,
    };
  }

  /** CSV rows of the per-title table (for the audited export). */
  async csv(period: GameStatsPeriod) {
    const s = await this.stats(period);
    const header = [
      'game',
      'wagered_demo_credits',
      'ggr_demo_credits',
      'published_edge_percent',
      'realised_edge_percent',
      'deviation_pp',
      'bets',
      'check',
      'z',
    ];
    const rows = s.perTitle.map((p) => [
      p.slug,
      p.wagered,
      p.ggr,
      p.certifiedEdge,
      p.realisedEdge ?? '',
      p.deviationPp ?? '',
      p.bets,
      p.check,
      p.z ?? '',
    ]);
    return { header, rows, range: s.range };
  }
}
