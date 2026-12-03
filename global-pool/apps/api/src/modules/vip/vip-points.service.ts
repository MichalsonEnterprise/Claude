import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  VIP_TERMS_VERSION,
  crossedLevels,
  levelByNumber,
  pointsForStake,
  rewardExpiry,
  vipProgress,
  windowStart,
  type PointEntryLike,
} from '@gp/shared/vip';

import { PrismaService, type Db, type Tx } from '../../infra/prisma/prisma.service';
import { utcTs } from '../../infra/prisma/utc';
import { GameClock } from '../games/engine/games-common';
import { vipLockKey } from './vip-common';
import { VipEligibilityService } from './vip-eligibility.service';
import { materializePeriodRewards } from './vip-materialize';

const HOUR_MS = 3_600_000;
/** Most settled bets turned into points by one sync (the next sync continues where this one stopped). */
export const VIP_SYNC_BATCH = 5000;

export interface VipSyncResult {
  /** False while a break / self-exclusion / suspension / gaming hold is active: nothing accrues. */
  accruing: boolean;
  /** Point entries written by this sync (bets that had no entry yet). */
  entries: number;
  /** Points added to the rolling total. */
  points: number;
  levelUps: number;
}

interface BetRow {
  kind: 'game_bet' | 'crash_bet';
  id: string;
  slug: string;
  stake: string;
  at: Date;
}

/**
 * The status-point LEDGER: every REAL settled DEMO game bet (`game_results` + `crash_bets`, DEMO credits only) becomes
 * exactly one append-only `vip_point_entries` row — 1 point per 1.00 DEMO credit wagered, rounded down, the same
 * published rate for everyone. A player's level is always DERIVED from these rows (rolling 365 days); level-ups are
 * recorded the first time a level is reached. Nothing here can be edited by an admin and nothing reads or writes the USDT
 * ledger, wallet, pool or fee tables.
 *
 * The sync is idempotent (the `(source_kind, source_id)` key makes a second run a no-op), runs under a per-player advisory
 * lock, and is skipped while the player is on a break / self-excluded: nothing accrues then, and bets that settled
 * during such a period are recorded afterwards with 0 points.
 */
@Injectable()
export class VipPointsService {
  /**
   * Most settled bets one sync turns into points (default `VIP_SYNC_BATCH`). A seam for tests only: nothing in the product
   * changes it. Weekly / monthly rewards are materialised ONLY by a sync that drained the backlog (money#1, below).
   */
  batchSize = VIP_SYNC_BATCH;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: GameClock,
    private readonly eligibility: VipEligibilityService,
  ) {}

  /** Rolling status points at `at` (entries earned in the 365 days up to it). */
  async statusPoints(db: Db, userId: string, at: Date): Promise<number> {
    const agg = await db.vipPointEntry.aggregate({
      where: { userId, earnedAt: { gt: windowStart(at), lte: at } },
      _sum: { points: true },
    });
    return agg._sum.points ?? 0;
  }

  /** Entries of the rolling window (for the roll-off schedule). */
  async windowEntries(db: Db, userId: string, now: Date): Promise<PointEntryLike[]> {
    return db.vipPointEntry.findMany({
      where: { userId, points: { gt: 0 }, earnedAt: { gt: windowStart(now), lte: now } },
      select: { earnedAt: true, points: true },
      orderBy: { earnedAt: 'asc' },
    });
  }

  /** Points earned since `from` (a week / month start) — Σ of the ledger, never a stored counter. */
  async pointsSince(db: Db, userId: string, from: Date, now: Date): Promise<number> {
    const agg = await db.vipPointEntry.aggregate({
      where: { userId, earnedAt: { gte: from, lte: now } },
      _sum: { points: true },
    });
    return agg._sum.points ?? 0;
  }

  /** Settled DEMO bets that have no point entry yet (oldest first). */
  private async unsyncedBets(
    tx: Tx,
    userId: string,
    since: Date,
    now: Date,
    limit: number,
  ): Promise<BetRow[]> {
    const rows = await tx.$queryRaw<
      { kind: 'game_bet' | 'crash_bet'; id: string; slug: string; stake: string; at: Date }[]
    >(Prisma.sql`
      SELECT * FROM (
        SELECT 'game_bet'::text AS kind, r.id::text AS id, g.slug AS slug, r.stake::text AS stake,
               COALESCE(r.settled_at, r.created_at) AS at
        FROM game_results r
        JOIN game_sessions gs ON gs.id = r.session_id
        JOIN games g ON g.id = gs.game_id
        WHERE r.user_id = ${userId}::uuid AND r.status = 'settled' AND r.currency = 'DEMO'
          AND COALESCE(r.settled_at, r.created_at) >= ${utcTs(since)}
          AND COALESCE(r.settled_at, r.created_at) <= ${utcTs(now)}
          AND NOT EXISTS (SELECT 1 FROM vip_point_entries e
                           WHERE e.source_kind = 'game_bet' AND e.source_id = r.id::text)
        UNION ALL
        SELECT 'crash_bet'::text AS kind, b.id::text AS id, 'orbit-rush'::text AS slug, b.stake::text AS stake,
               COALESCE(b.cashed_out_at, cr.crashed_at) AS at
        FROM crash_bets b
        JOIN crash_rounds cr ON cr.id = b.round_id
        WHERE b.user_id = ${userId}::uuid AND b.status IN ('cashed_out', 'lost') AND b.currency = 'DEMO'
          AND COALESCE(b.cashed_out_at, cr.crashed_at) >= ${utcTs(since)}
          AND COALESCE(b.cashed_out_at, cr.crashed_at) <= ${utcTs(now)}
          AND NOT EXISTS (SELECT 1 FROM vip_point_entries e
                           WHERE e.source_kind = 'crash_bet' AND e.source_id = b.id::text)
      ) x
      ORDER BY at ASC, id ASC
      LIMIT ${limit}`);
    return rows;
  }

  /**
   * Turns new settled bets into point entries, records first-time levels (+ their level-up rewards), creates the weekly /
   * monthly rewards that are due and refreshes the `/me` projection (`user_profiles.vip_*`, a cache of the ledger).
   */
  async sync(userId: string): Promise<VipSyncResult> {
    if (!(await this.eligibility.canAccrue(userId))) {
      return { accruing: false, entries: 0, points: 0, levelUps: 0 };
    }
    const now = this.clock.now();
    return this.prisma.tx(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${vipLockKey(userId)}))`;
      // Re-check inside the lock: a break that started a moment ago must not accrue.
      if (!(await this.eligibility.canAccrue(userId, tx))) {
        return { accruing: false, entries: 0, points: 0, levelUps: 0 };
      }
      const last = await tx.vipPointEntry.findFirst({
        where: { userId },
        orderBy: { earnedAt: 'desc' },
        select: { earnedAt: true },
      });
      // A bet's `settled_at` can commit slightly after a newer one: look back an hour (the anti-join makes it exact).
      const since = last ? new Date(last.earnedAt.getTime() - HOUR_MS) : new Date(0);
      const bets = await this.unsyncedBets(tx, userId, since, now, this.batchSize);
      let written = 0;
      let added = 0;
      let levelUps = 0;
      if (bets.length > 0) {
        const windows = await tx.rgSelfExclusion.findMany({
          where: { userId },
          select: { startsAt: true, endsAt: true },
        });
        const excluded = (at: Date) =>
          windows.some((w) => w.startsAt <= at && (w.endsAt === null || at < w.endsAt));
        const before = await this.statusPoints(tx, userId, now);
        const from = windowStart(now);
        const data: Prisma.VipPointEntryCreateManyInput[] = bets.map((b) => {
          const skip = excluded(b.at);
          return {
            userId,
            sourceKind: b.kind,
            sourceId: b.id,
            gameSlug: b.slug,
            wagered: b.stake,
            points: skip ? 0 : pointsForStake(b.stake),
            note: skip ? 'excluded' : null,
            termsVersion: VIP_TERMS_VERSION,
            earnedAt: b.at,
          };
        });
        const res = await tx.vipPointEntry.createMany({ data, skipDuplicates: true });
        written = res.count;
        const counted = data.filter((d) => (d.points ?? 0) > 0 && (d.earnedAt as Date) > from);
        added = counted.reduce((s, d) => s + (d.points ?? 0), 0);
        const highest = await tx.vipLevelUp.aggregate({ where: { userId }, _max: { level: true } });
        const crossings = crossedLevels(
          before,
          highest._max.level ?? 1,
          counted.map((d) => ({ at: d.earnedAt as Date, points: d.points ?? 0 })),
        );
        for (const c of crossings) {
          const def = levelByNumber(c.level)!;
          await tx.vipLevelUp.create({
            data: {
              userId,
              level: c.level,
              tier: def.tier,
              pointsAtReach: c.pointsAtReach,
              reachedAt: c.at,
            },
          });
          if (def.reward !== null) {
            await tx.vipReward.create({
              data: {
                userId,
                kind: 'level_up',
                periodKey: `level:${c.level}`,
                tier: def.tier,
                level: c.level,
                amount: def.reward,
                availableAt: c.at,
                expiresAt: rewardExpiry(c.at),
                source: 'earned',
                termsVersion: VIP_TERMS_VERSION,
              },
            });
          }
          levelUps += 1;
        }
      }
      // money#1: a weekly / monthly reward is a pure function of the point ledger and is NEVER recalculated (the row is unique
      // per user, kind and period). A FULL batch means more settled bets are still waiting, so the period this batch ends in
      // would be rewarded from partial points — permanently under-paid. Materialise only when the batch was NOT full (every
      // unsynced bet is in the ledger); a backlog drains over the next syncs (page reads, the minute job), page by page.
      if (bets.length < this.batchSize) await materializePeriodRewards(tx, userId, now);
      await this.refreshProjection(tx, userId, now);
      return { accruing: true, entries: written, points: added, levelUps };
    });
  }

  /** `user_profiles.vip_*` mirrors the ledger so `/me`, the dashboard strip and admin views read one consistent level. */
  async refreshProjection(db: Db, userId: string, now: Date): Promise<number> {
    const status = await this.statusPoints(db, userId, now);
    const p = vipProgress(status);
    await db.userProfile.updateMany({
      where: {
        userId,
        OR: [{ vipPoints: { not: status } }, { vipLevel: { not: p.level } }, { vipTier: { not: p.tier } }],
      },
      data: { vipPoints: status, vipLevel: p.level, vipTier: p.tier },
    });
    return status;
  }

  /**
   * Background tick (BullMQ, every minute when JOBS_ENABLED=true): syncs the players who had a bet settle recently, so
   * `/me` and the dashboard are fresh within a minute. Every VIP page also syncs on read, so the job is an optimisation,
   * never the only path.
   */
  async syncRecentPlayers(windowMinutes = 30, limit = 200): Promise<number> {
    const now = this.clock.now();
    const since = new Date(now.getTime() - windowMinutes * 60_000);
    const rows = await this.prisma.$queryRaw<{ user_id: string }[]>(Prisma.sql`
      SELECT user_id::text AS user_id FROM (
        SELECT r.user_id, max(COALESCE(r.settled_at, r.created_at)) AS at FROM game_results r
        WHERE r.status = 'settled' AND r.currency = 'DEMO' AND COALESCE(r.settled_at, r.created_at) >= ${utcTs(since)}
        GROUP BY r.user_id
        UNION ALL
        SELECT b.user_id, max(COALESCE(b.cashed_out_at, cr.crashed_at)) AS at FROM crash_bets b
        JOIN crash_rounds cr ON cr.id = b.round_id
        WHERE b.status IN ('cashed_out', 'lost') AND b.currency = 'DEMO'
          AND COALESCE(b.cashed_out_at, cr.crashed_at) >= ${utcTs(since)}
        GROUP BY b.user_id
      ) x GROUP BY user_id ORDER BY max(at) DESC LIMIT ${limit}`);
    let synced = 0;
    for (const r of rows) {
      await this.sync(r.user_id);
      synced += 1;
    }
    return synced;
  }
}
