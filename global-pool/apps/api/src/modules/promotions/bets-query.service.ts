import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { utcTs } from '../../infra/prisma/utc';

type Db = PrismaService | Tx;

export interface SettledRow {
  slug: string;
  rounds: number;
  staked: string;
  returned: string;
  lastAt: Date | null;
}

export interface SettledRange {
  /** Settled-at ≥ from (inclusive). */
  from: Date;
  /** Settled-at < to (exclusive). */
  to: Date;
  /** Only bets PLACED at or after this moment (the welcome offer counts bets placed while it is active). */
  placedFrom?: Date;
}

export interface UserSettledRow extends SettledRow {
  userId: string;
  /** When the player's FIRST counted round ended (tournament tie-break). */
  firstAt: Date | null;
  /** When the account was registered (tournament tie-break). */
  registeredAt: Date | null;
}

/** Settled DEMO stakes and returns of one UTC week (Monday 00:00), across every game. */
export interface WeekNetRow {
  /** Monday, 'YYYY-MM-DD'. */
  week: string;
  staked: string;
  returned: string;
}

/**
 * Read-only aggregates over the REAL settled DEMO bets of the games engine (`game_results` + `crash_bets`): the
 * single source every promotion computes from — missions, rakeback, cashback, the welcome-offer wagering and the
 * tournament ranking. Nothing here is stored or editable: progress is always re-derived from the bets.
 *
 * A bet is "settled" at `game_results.settled_at`, or for Orbit Rush when it was cashed out / its round crashed.
 */
@Injectable()
export class BetsQueryService {
  /** Per game: settled bets, staked and returned DEMO credits of one player. */
  async settledBySlug(db: Db, userId: string, range: SettledRange): Promise<SettledRow[]> {
    const placedGr = range.placedFrom
      ? Prisma.sql`AND r.created_at >= ${utcTs(range.placedFrom)}`
      : Prisma.empty;
    const placedCb = range.placedFrom
      ? Prisma.sql`AND b.created_at >= ${utcTs(range.placedFrom)}`
      : Prisma.empty;
    const rows = await db.$queryRaw<
      { slug: string; rounds: number; staked: string; returned: string; last_at: Date | null }[]
    >(Prisma.sql`
      SELECT g.slug AS slug, count(*)::int AS rounds,
             COALESCE(sum(r.stake), 0)::text AS staked, COALESCE(sum(r.payout), 0)::text AS returned,
             max(COALESCE(r.settled_at, r.created_at)) AS last_at
      FROM game_results r
      JOIN game_sessions gs ON gs.id = r.session_id
      JOIN games g ON g.id = gs.game_id
      WHERE r.user_id = ${userId}::uuid AND r.status = 'settled' AND r.currency = 'DEMO'
        AND COALESCE(r.settled_at, r.created_at) >= ${utcTs(range.from)}
        AND COALESCE(r.settled_at, r.created_at) < ${utcTs(range.to)}
        ${placedGr}
      GROUP BY g.slug
      UNION ALL
      SELECT 'orbit-rush'::text AS slug, count(*)::int AS rounds,
             COALESCE(sum(b.stake), 0)::text AS staked, COALESCE(sum(b.payout), 0)::text AS returned,
             max(COALESCE(b.cashed_out_at, cr.crashed_at)) AS last_at
      FROM crash_bets b
      JOIN crash_rounds cr ON cr.id = b.round_id
      WHERE b.user_id = ${userId}::uuid AND b.status IN ('cashed_out', 'lost') AND b.currency = 'DEMO'
        AND COALESCE(b.cashed_out_at, cr.crashed_at) >= ${utcTs(range.from)}
        AND COALESCE(b.cashed_out_at, cr.crashed_at) < ${utcTs(range.to)}
        ${placedCb}
      HAVING count(*) > 0`);
    return rows.map((r) => ({
      slug: r.slug,
      rounds: r.rounds,
      staked: r.staked,
      returned: r.returned,
      lastAt: r.last_at,
    }));
  }

  /**
   * Orbit Rush: per player settled rounds and staked DEMO credits in a window (the tournament metric), with the first
   * and the last round time and the registration time the published tie-break needs.
   */
  async crashByUser(db: Db, range: SettledRange): Promise<UserSettledRow[]> {
    const rows = await db.$queryRaw<
      {
        user_id: string;
        rounds: number;
        staked: string;
        returned: string;
        first_at: Date | null;
        last_at: Date | null;
        registered_at: Date | null;
      }[]
    >(Prisma.sql`
      SELECT b.user_id::text AS user_id, count(*)::int AS rounds,
             COALESCE(sum(b.stake), 0)::text AS staked, COALESCE(sum(b.payout), 0)::text AS returned,
             min(COALESCE(b.cashed_out_at, cr.crashed_at)) AS first_at,
             max(COALESCE(b.cashed_out_at, cr.crashed_at)) AS last_at,
             max(u.created_at) AS registered_at
      FROM crash_bets b
      JOIN crash_rounds cr ON cr.id = b.round_id
      JOIN users u ON u.id = b.user_id
      WHERE b.status IN ('cashed_out', 'lost') AND b.currency = 'DEMO'
        AND COALESCE(b.cashed_out_at, cr.crashed_at) >= ${utcTs(range.from)}
        AND COALESCE(b.cashed_out_at, cr.crashed_at) < ${utcTs(range.to)}
      GROUP BY b.user_id`);
    return rows.map((r) => ({
      userId: r.user_id,
      slug: 'orbit-rush',
      rounds: r.rounds,
      staked: r.staked,
      returned: r.returned,
      lastAt: r.last_at,
      firstAt: r.first_at,
      registeredAt: r.registered_at,
    }));
  }

  /**
   * The Mondays (UTC) of the weeks in [from, to) that have at least one settled Orbit Rush DEMO bet — the weeks a
   * tournament window is needed for (catch-up after the job was down). Oldest first.
   */
  async crashWeeks(db: Db, from: Date, to: Date): Promise<Date[]> {
    const rows = await db.$queryRaw<{ week: string }[]>(Prisma.sql`
      SELECT DISTINCT to_char(date_trunc('week', x.at), 'YYYY-MM-DD') AS week FROM (
        SELECT COALESCE(b.cashed_out_at, cr.crashed_at) AS at
        FROM crash_bets b JOIN crash_rounds cr ON cr.id = b.round_id
        WHERE b.status IN ('cashed_out', 'lost') AND b.currency = 'DEMO'
      ) x
      WHERE x.at >= ${utcTs(from)} AND x.at < ${utcTs(to)}
      ORDER BY 1`);
    return rows.map((r) => new Date(`${r.week}T00:00:00.000Z`));
  }

  /**
   * Net DEMO result of EVERY UTC week before `before` (a Monday 00:00 UTC), one pass over the player's settled bets —
   * the cashback read model uses it so no week with a loss can be hidden (the terms say cashback never expires).
   * Weeks without a settled bet are absent. Newest first.
   */
  async netByWeek(db: Db, userId: string, before: Date): Promise<WeekNetRow[]> {
    const rows = await db.$queryRaw<
      { week: string; staked: string; returned: string }[]
    >(Prisma.sql`
      SELECT to_char(date_trunc('week', x.at), 'YYYY-MM-DD') AS week,
             COALESCE(sum(x.stake), 0)::text AS staked, COALESCE(sum(x.payout), 0)::text AS returned
      FROM (
        SELECT COALESCE(r.settled_at, r.created_at) AS at, r.stake AS stake, r.payout AS payout
        FROM game_results r
        WHERE r.user_id = ${userId}::uuid AND r.status = 'settled' AND r.currency = 'DEMO'
          AND COALESCE(r.settled_at, r.created_at) < ${utcTs(before)}
        UNION ALL
        SELECT COALESCE(b.cashed_out_at, cr.crashed_at) AS at, b.stake AS stake, b.payout AS payout
        FROM crash_bets b
        JOIN crash_rounds cr ON cr.id = b.round_id
        WHERE b.user_id = ${userId}::uuid AND b.status IN ('cashed_out', 'lost') AND b.currency = 'DEMO'
          AND COALESCE(b.cashed_out_at, cr.crashed_at) < ${utcTs(before)}
      ) x
      WHERE x.at IS NOT NULL
      GROUP BY 1
      ORDER BY 1 DESC`);
    return rows;
  }

  /** Newest settled bets placed since `placedFrom` (the welcome-offer "wagering activity" list). */
  async latestSettled(
    db: Db,
    userId: string,
    placedFrom: Date,
    to: Date,
    limit: number,
  ): Promise<{ slug: string; stake: string; at: Date }[]> {
    const rows = await db.$queryRaw<{ slug: string; stake: string; at: Date }[]>(Prisma.sql`
      SELECT slug, stake, at FROM (
        SELECT g.slug AS slug, r.stake::text AS stake, COALESCE(r.settled_at, r.created_at) AS at
        FROM game_results r
        JOIN game_sessions gs ON gs.id = r.session_id
        JOIN games g ON g.id = gs.game_id
        WHERE r.user_id = ${userId}::uuid AND r.status = 'settled' AND r.currency = 'DEMO'
          AND r.created_at >= ${utcTs(placedFrom)} AND COALESCE(r.settled_at, r.created_at) < ${utcTs(to)}
        UNION ALL
        SELECT 'orbit-rush'::text AS slug, b.stake::text AS stake, COALESCE(b.cashed_out_at, cr.crashed_at) AS at
        FROM crash_bets b JOIN crash_rounds cr ON cr.id = b.round_id
        WHERE b.user_id = ${userId}::uuid AND b.status IN ('cashed_out', 'lost') AND b.currency = 'DEMO'
          AND b.created_at >= ${utcTs(placedFrom)} AND COALESCE(b.cashed_out_at, cr.crashed_at) < ${utcTs(to)}
      ) x ORDER BY at DESC LIMIT ${limit}`);
    return rows;
  }
}
