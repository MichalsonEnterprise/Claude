import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';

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
      ? Prisma.sql`AND r.created_at >= ${range.placedFrom}`
      : Prisma.empty;
    const placedCb = range.placedFrom
      ? Prisma.sql`AND b.created_at >= ${range.placedFrom}`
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
        AND COALESCE(r.settled_at, r.created_at) >= ${range.from}
        AND COALESCE(r.settled_at, r.created_at) < ${range.to}
        ${placedGr}
      GROUP BY g.slug
      UNION ALL
      SELECT 'orbit-rush'::text AS slug, count(*)::int AS rounds,
             COALESCE(sum(b.stake), 0)::text AS staked, COALESCE(sum(b.payout), 0)::text AS returned,
             max(COALESCE(b.cashed_out_at, cr.crashed_at)) AS last_at
      FROM crash_bets b
      JOIN crash_rounds cr ON cr.id = b.round_id
      WHERE b.user_id = ${userId}::uuid AND b.status IN ('cashed_out', 'lost') AND b.currency = 'DEMO'
        AND COALESCE(b.cashed_out_at, cr.crashed_at) >= ${range.from}
        AND COALESCE(b.cashed_out_at, cr.crashed_at) < ${range.to}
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

  /** Orbit Rush: per player settled rounds and staked DEMO credits in a window (the tournament metric). */
  async crashByUser(db: Db, range: SettledRange): Promise<UserSettledRow[]> {
    const rows = await db.$queryRaw<
      { user_id: string; rounds: number; staked: string; returned: string; last_at: Date | null }[]
    >(Prisma.sql`
      SELECT b.user_id::text AS user_id, count(*)::int AS rounds,
             COALESCE(sum(b.stake), 0)::text AS staked, COALESCE(sum(b.payout), 0)::text AS returned,
             max(COALESCE(b.cashed_out_at, cr.crashed_at)) AS last_at
      FROM crash_bets b
      JOIN crash_rounds cr ON cr.id = b.round_id
      WHERE b.status IN ('cashed_out', 'lost') AND b.currency = 'DEMO'
        AND COALESCE(b.cashed_out_at, cr.crashed_at) >= ${range.from}
        AND COALESCE(b.cashed_out_at, cr.crashed_at) < ${range.to}
      GROUP BY b.user_id`);
    return rows.map((r) => ({
      userId: r.user_id,
      slug: 'orbit-rush',
      rounds: r.rounds,
      staked: r.staked,
      returned: r.returned,
      lastAt: r.last_at,
    }));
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
          AND r.created_at >= ${placedFrom} AND COALESCE(r.settled_at, r.created_at) < ${to}
        UNION ALL
        SELECT 'orbit-rush'::text AS slug, b.stake::text AS stake, COALESCE(b.cashed_out_at, cr.crashed_at) AS at
        FROM crash_bets b JOIN crash_rounds cr ON cr.id = b.round_id
        WHERE b.user_id = ${userId}::uuid AND b.status IN ('cashed_out', 'lost') AND b.currency = 'DEMO'
          AND b.created_at >= ${placedFrom} AND COALESCE(b.cashed_out_at, cr.crashed_at) < ${to}
      ) x ORDER BY at DESC LIMIT ${limit}`);
    return rows;
  }
}
