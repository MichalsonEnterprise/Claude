import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  COMMUNITY_CREDITS_LABEL,
  boardWindow,
  fixedDown,
  multiplierText,
  publicName,
  type BoardMetric,
  type BoardRowView,
  type BoardWindow,
  type LeaderboardMeQuery,
  type LeaderboardMeView,
  type LeaderboardQuery,
  type LeaderboardView,
  type NameStyle,
} from '@gp/shared/community';

import type { AuthUser } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { utcTs } from '../../infra/prisma/utc';
import { COMMUNITY_CACHE_TTL_MS, TtlCache } from './community-common';
import { PreferencesService } from './preferences.service';

interface RawRow {
  user_id: string;
  rank: number;
  handle: string | null;
  name_style: string | null;
  is_demo: boolean;
  bets: number;
  wagered: string;
  best_mult: string;
  best_win: string;
}

const METRIC_COLUMN: Record<BoardMetric, Prisma.Sql> = {
  wagered: Prisma.sql`a.wagered`,
  multiplier: Prisma.sql`a.best_mult`,
  win: Prisma.sql`a.best_win`,
};

/**
 * Leaderboards (PUB-06): real aggregates over SETTLED DEMO-credit bets (`game_results` + Orbit Rush `crash_bets`) —
 * wagered, biggest multiplier, biggest win — for the day / week / month (UTC windows that really reset) and all time.
 * Only players who opted in are ranked (rank is among them), so a player who switches the board off is gone from every
 * board on the next request. No ids, no PII; DEMO credits only, never the USDT ledger.
 */
@Injectable()
export class LeaderboardService {
  private readonly cache = new TtlCache<unknown>(COMMUNITY_CACHE_TTL_MS);

  constructor(
    private readonly prisma: PrismaService,
    private readonly prefs: PreferencesService,
  ) {}

  invalidate(): void {
    this.cache.clear();
  }

  /** CTEs shared by the public board and "my standing": `listed` (opted in) → `bets` → `agg` → `ranked`. */
  private ctes(window: BoardWindow, metric: BoardMetric, onlyUser: string | null) {
    const from = window.from ? new Date(window.from) : null;
    const to = window.resetsAt ? new Date(window.resetsAt) : null;
    const win = (col: Prisma.Sql) =>
      Prisma.sql`${from ? Prisma.sql`AND ${col} >= ${utcTs(from)}` : Prisma.empty}
                 ${to ? Prisma.sql`AND ${col} < ${utcTs(to)}` : Prisma.empty}`;
    // The public board only ever reads opted-in players; "my standing" reads the caller's own bets whoever they are.
    const userFilter = (col: Prisma.Sql) =>
      onlyUser
        ? Prisma.sql`AND ${col} = ${onlyUser}::uuid`
        : Prisma.sql`AND ${col} IN (SELECT user_id FROM listed)`;
    return Prisma.sql`
      WITH listed AS (
        SELECT u.id AS user_id, u.handle, cp.name_style, u.is_demo
        FROM community_preferences cp JOIN users u ON u.id = cp.user_id
        WHERE cp.show_on_public_boards AND u.status = 'active' AND u.handle IS NOT NULL
      ),
      bets AS (
        SELECT r.user_id, r.stake, r.payout,
               COALESCE(r.multiplier, CASE WHEN r.stake > 0 THEN r.payout / r.stake ELSE 0 END) AS mult,
               COALESCE(r.settled_at, r.created_at) AS at
        FROM game_results r
        WHERE r.status = 'settled' AND r.currency = 'DEMO'
          ${userFilter(Prisma.sql`r.user_id`)}
          ${win(Prisma.sql`COALESCE(r.settled_at, r.created_at)`)}
        UNION ALL
        SELECT b.user_id, b.stake, b.payout,
               CASE WHEN b.status = 'cashed_out' THEN COALESCE(b.cash_out_multiplier, 0) ELSE 0 END,
               COALESCE(b.cashed_out_at, cr.crashed_at)
        FROM crash_bets b JOIN crash_rounds cr ON cr.id = b.round_id
        WHERE b.status IN ('cashed_out', 'lost') AND b.currency = 'DEMO'
          ${userFilter(Prisma.sql`b.user_id`)}
          ${win(Prisma.sql`COALESCE(b.cashed_out_at, cr.crashed_at)`)}
      ),
      agg AS (
        SELECT user_id, count(*)::int AS bets, sum(stake) AS wagered,
               COALESCE(max(mult) FILTER (WHERE payout > stake), 0) AS best_mult,
               COALESCE(max(payout) FILTER (WHERE payout > stake), 0) AS best_win,
               min(at) AS first_at
        FROM bets GROUP BY user_id
      ),
      ranked AS (
        SELECT a.user_id, a.bets, a.wagered, a.best_mult, a.best_win, l.handle, l.name_style, l.is_demo,
               row_number() OVER (
                 ORDER BY ${METRIC_COLUMN[metric]} DESC, a.wagered DESC, a.first_at ASC, a.user_id ASC
               )::int AS rank
        FROM agg a JOIN listed l ON l.user_id = a.user_id
        WHERE ${METRIC_COLUMN[metric]} > 0
      )`;
  }

  async board(q: LeaderboardQuery): Promise<LeaderboardView> {
    const now = new Date();
    const key = `board|${await this.prefs.fingerprint()}|${q.period}|${q.metric}|${q.page}|${q.pageSize}`;
    const hit = this.cache.get(key) as LeaderboardView | undefined;
    if (hit) return hit;

    const window = boardWindow(q.period, now);
    const ctes = this.ctes(window, q.metric, null);
    const [totals] = await this.prisma.$queryRaw<{ n: number; wagered: string; bets: number }[]>(
      Prisma.sql`${ctes} SELECT count(*)::int AS n, COALESCE(sum(wagered), 0)::text AS wagered,
                 COALESCE(sum(bets), 0)::int AS bets FROM ranked`,
    );
    const offset = (q.page - 1) * q.pageSize;
    const rows = await this.prisma.$queryRaw<RawRow[]>(Prisma.sql`${ctes}
      SELECT user_id::text AS user_id, rank, handle, name_style, is_demo, bets, wagered::text AS wagered,
             best_mult::text AS best_mult, best_win::text AS best_win
      FROM ranked WHERE rank > ${offset} AND rank <= ${offset + q.pageSize} ORDER BY rank`);

    const out: BoardRowView[] = rows.map((r) => ({
      rank: r.rank,
      player: {
        name: publicName(r.handle, r.name_style === 'handle' ? 'handle' : 'masked'),
        hidden: false,
      },
      isDemo: r.is_demo,
      bets: r.bets,
      wagered: fixedDown(r.wagered),
      bestMultiplier: multiplierText(r.best_mult),
      bestWin: fixedDown(r.best_win),
    }));
    const view: LeaderboardView = {
      serverTime: now.toISOString(),
      currency: 'DEMO',
      label: COMMUNITY_CREDITS_LABEL,
      period: q.period,
      metric: q.metric,
      window,
      listedPlayers: totals?.n ?? 0,
      totals: { wagered: fixedDown(totals?.wagered ?? '0'), bets: totals?.bets ?? 0 },
      page: q.page,
      pageSize: q.pageSize,
      rows: out,
    };
    return this.cache.set(key, view) as LeaderboardView;
  }

  /** The caller's own numbers (never cached, never public) and their rank when they are on the public board. */
  async me(user: AuthUser, q: LeaderboardMeQuery): Promise<LeaderboardMeView> {
    const now = new Date();
    const window = boardWindow(q.period, now);
    const pref = await this.prisma.communityPreference.findUnique({ where: { userId: user.id } });

    // own aggregates over the same window, whether or not the player is listed
    const own = this.ctes(window, q.metric, user.id);
    const [mine] = await this.prisma.$queryRaw<
      { bets: number; wagered: string; best_mult: string; best_win: string }[]
    >(Prisma.sql`${own}
      SELECT bets, wagered::text AS wagered, best_mult::text AS best_mult, best_win::text AS best_win FROM agg`);

    // rank among the opted-in players (null when the player is not listed)
    const listedCtes = this.ctes(window, q.metric, null);
    const [rankRow] = await this.prisma.$queryRaw<{ rank: number | null; n: number }[]>(
      Prisma.sql`${listedCtes}
        SELECT (SELECT rank FROM ranked WHERE user_id = ${user.id}::uuid) AS rank,
               (SELECT count(*)::int FROM ranked) AS n`,
    );
    const enabled = pref?.showOnPublicBoards ?? false;
    const nameStyle: NameStyle = pref?.nameStyle === 'handle' ? 'handle' : 'masked';
    return {
      serverTime: now.toISOString(),
      period: q.period,
      metric: q.metric,
      window,
      stats: {
        bets: mine?.bets ?? 0,
        wagered: fixedDown(mine?.wagered ?? '0'),
        bestMultiplier: multiplierText(mine?.best_mult ?? '0'),
        bestWin: fixedDown(mine?.best_win ?? '0'),
      },
      rank: enabled ? (rankRow?.rank ?? null) : null,
      listedPlayers: rankRow?.n ?? 0,
      publicDisplay: { enabled, nameStyle },
    };
  }
}
