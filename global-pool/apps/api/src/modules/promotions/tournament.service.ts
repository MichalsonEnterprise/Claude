import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { money } from '@gp/shared/money';
import {
  PROMO_CREDITS_LABEL,
  PROMO_TERMS_VERSION,
  TOURNAMENT,
  rankStandings,
  tournamentPoints,
  tournamentPrizeOf,
  tournamentWindow,
  utcDay,
  weekStartUtc,
  type PrizeTier,
  type PromoClaimResult,
  type PromoPreferencesView,
  type Standing,
  type TournamentMeView,
  type TournamentRowView,
  type TournamentView,
} from '@gp/shared/promotions';
import type { BoardPlayer } from '@gp/shared/community';

import { AppError } from '../../common/errors';
import type { AuthUser, GpRequest, RequestMeta } from '../../common/request';
import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { utcNow, utcTs } from '../../infra/prisma/utc';
import { AuditService } from '../audit/audit.service';
import { PreferencesService } from '../community/preferences.service';
import { ResponsibleGamingService } from '../compliance/responsible-gaming.service';
import { CreditsService } from '../games/engine/credits.service';
import { GameClock } from '../games/engine/games-common';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { BetsQueryService } from './bets-query.service';
import { PromoEligibilityService } from './eligibility.service';
import { PromoPayoutService } from './payout.service';
import { amountOf, baseView, claimView, toJson } from './promotions-common';

type Db = PrismaService | Tx;

interface TournamentRow {
  id: string;
  slug: string;
  gameSlug: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  prizePool: { toFixed(): string };
  tiers: unknown;
  topPaid: number;
  status: string;
  settledAt: Date | null;
}

interface RankedPlayer extends Standing {
  /** Final results only: whether the prize was already credited. */
  paid?: boolean;
}

const LEADERBOARD_ROWS = TOURNAMENT.topPaid;
const DAY_MS = 86_400_000;
/** Rows per bulk insert when the ranking is frozen (the whole ranking, not just the paid ranks, is stored). */
const RESULT_CHUNK = 1000;
/** A worker that was down for longer than this loses nothing it could still settle: older missed weeks are not created. */
const MAX_CATCH_UP_WEEKS = 104;
/** Most unfinished distributions the job retries per tick. */
const RETRY_DISTRIBUTIONS = 20;

interface BoardName {
  player: BoardPlayer;
  handle: string | null;
  isDemo: boolean;
}

/**
 * Weekly tournament (Orbit Rush Sprint). The window is Monday 00:00 – Sunday 23:59:59 UTC; the ranking is the
 * published metric (1 point per 1.00 DEMO credit wagered on Orbit Rush, settled rounds only) computed from the REAL
 * settled bets in the PUBLISHED order (`TOURNAMENT.tieBreak`); prizes (DEMO credits) are credited ONCE by the job from
 * that ranking. There is no path that edits a ranking, a result or a prize — the result rows are immutable at database
 * level — and a player is NAMED only through the community opt-in (`PreferencesService.playersOf`: masked by default,
 * active accounts only), never through a separate tournament flag.
 *
 * LOCK ORDER (the invariant of this file): a payout is `player advisory lock → promo rows → demo_credit_accounts row →
 * audit-chain lock` — the order of EVERY claim. The settlement therefore never holds the audit-chain lock while it takes
 * a per-player lock: it freezes the ranking in one short transaction that takes no per-player lock at all, then credits
 * each prize in its OWN short per-player transaction (idempotent by claim key / grant key).
 */
@Injectable()
export class TournamentService {
  private readonly logger = new Logger(TournamentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: GameClock,
    private readonly credits: CreditsService,
    private readonly bets: BetsQueryService,
    private readonly eligibility: PromoEligibilityService,
    private readonly payout: PromoPayoutService,
    private readonly idempotency: IdempotencyService,
    private readonly rg: ResponsibleGamingService,
    private readonly audit: AuditService,
    private readonly community: PreferencesService,
  ) {}

  // ── windows ───────────────────────────────────────────────────────────────────────────────────

  /** Creates the tournament of the window containing `at` (idempotent; the prize table is copied from the config). */
  async ensureWindow(db: Db, at: Date): Promise<TournamentRow> {
    const { startsAt, endsAt } = tournamentWindow(at);
    await db.$executeRaw(Prisma.sql`
      INSERT INTO promo_tournaments (id, slug, game_slug, title, starts_at, ends_at, prize_pool, tiers, top_paid, terms_version, status, created_at)
      VALUES (gen_random_uuid(), ${TOURNAMENT.slug}, ${TOURNAMENT.gameSlug}, ${TOURNAMENT.title}, ${utcTs(startsAt)}, ${utcTs(endsAt)},
              ${TOURNAMENT.prizePool}::numeric, ${JSON.stringify(TOURNAMENT.prizeTiers)}::jsonb, ${TOURNAMENT.topPaid},
              ${PROMO_TERMS_VERSION}, 'scheduled', ${utcNow})
      ON CONFLICT (slug, starts_at) DO NOTHING`);
    return db.promoTournament.findUniqueOrThrow({
      where: { slug_startsAt: { slug: TOURNAMENT.slug, startsAt } },
    });
  }

  private statusOf(t: TournamentRow, now: Date): 'live' | 'ended' | 'settled' {
    if (t.status === 'settled') return 'settled';
    return now < t.endsAt ? 'live' : 'ended';
  }

  /** Live standings from the real settled bets (`now` caps a running window). */
  private async liveStandings(db: Db, t: TournamentRow, now: Date): Promise<RankedPlayer[]> {
    // A running window counts every round settled up to and including `now`; a finished one is cut at its end.
    const to = new Date(Math.min(now.getTime() + 1, t.endsAt.getTime()));
    const rows = await this.bets.crashByUser(db, { from: t.startsAt, to });
    return rankStandings(
      rows.map((r) => ({
        userId: r.userId,
        points: tournamentPoints(r.staked),
        reachedAt: r.lastAt?.getTime() ?? 0,
        firstAt: r.firstAt?.getTime() ?? 0,
        registeredAt: r.registeredAt?.getTime() ?? 0,
      })),
    );
  }

  private resultStanding(r: {
    userId: string;
    points: number;
    reachedAt: Date;
    rank: number;
    prize: { toFixed(): string };
    paidAt: Date | null;
  }): RankedPlayer {
    return {
      userId: r.userId,
      points: r.points,
      reachedAt: r.reachedAt.getTime(),
      rank: r.rank,
      prize: amountOf(r.prize),
      paid: r.paidAt !== null,
    };
  }

  // The ranking of a window is computed live while it runs (`liveStandings`); once it is settled only what a request needs is
  // read from the immutable result rows (`settledTop`: the top of the board + the participant count; the player's own row) —
  // never the whole ranking.
  private async settledTop(
    db: Db,
    t: TournamentRow,
    n: number,
  ): Promise<{ top: RankedPlayer[]; participants: number }> {
    const [rows, participants] = await Promise.all([
      db.promoTournamentResult.findMany({
        where: { tournamentId: t.id },
        orderBy: { rank: 'asc' },
        take: n,
      }),
      db.promoTournamentResult.count({ where: { tournamentId: t.id } }),
    ]);
    return { top: rows.map((r) => this.resultStanding(r)), participants };
  }

  /**
   * Board names through the ONE opt-in (`PreferencesService.playersOf`): '@handle' / 'n****k' for a player who opted in to
   * public boards and has an active account, 'Hidden player' for everyone else. The deprecated `handle` is the raw handle
   * only for the name style 'handle'. `isDemo` marks the seeded fictional personas.
   */
  private async names(db: Db, userIds: string[]): Promise<Map<string, BoardName>> {
    if (userIds.length === 0) return new Map();
    const [players, users] = await Promise.all([
      this.community.playersOf(userIds.map((userId) => ({ userId }))),
      db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, isDemo: true } }),
    ]);
    const demo = new Map(users.map((u) => [u.id, u.isDemo]));
    return new Map(
      userIds.map((id, i) => {
        const player = players[i]!;
        const handle = !player.hidden && player.name.startsWith('@') ? player.name.slice(1) : null;
        return [id, { player, handle, isDemo: demo.get(id) ?? false }] as const;
      }),
    );
  }

  // ── reads ─────────────────────────────────────────────────────────────────────────────────────

  private async resolveWindow(db: Db, week: string | undefined, now: Date): Promise<TournamentRow> {
    if (!week) return this.ensureWindow(db, now);
    const start = new Date(`${week}T00:00:00.000Z`);
    if (Number.isNaN(start.getTime()) || utcDay(weekStartUtc(start)) !== week) {
      throw new AppError('BAD_REQUEST', 'The week must be a Monday (UTC), YYYY-MM-DD');
    }
    // The current window is created on demand; past windows exist only if they were ever opened.
    if (weekStartUtc(now).getTime() === start.getTime()) return this.ensureWindow(db, now);
    if (start > now) throw new AppError('NOT_FOUND', 'That tournament has not started', { week });
    const t = await db.promoTournament.findUnique({
      where: { slug_startsAt: { slug: TOURNAMENT.slug, startsAt: start } },
    });
    if (!t) throw new AppError('NOT_FOUND', 'No tournament ran that week', { week });
    return t;
  }

  /** GET /promotions/tournament (public) — window, prize tiers and the top of the leaderboard. */
  async view(week?: string): Promise<TournamentView> {
    const now = this.clock.now();
    const t = await this.resolveWindow(this.prisma, week, now);
    let top: RankedPlayer[];
    let participants: number;
    if (t.status === 'settled') {
      ({ top, participants } = await this.settledTop(this.prisma, t, LEADERBOARD_ROWS));
    } else {
      const standings = await this.liveStandings(this.prisma, t, now);
      top = standings.slice(0, LEADERBOARD_ROWS);
      participants = standings.length;
    }
    const names = await this.names(
      this.prisma,
      top.map((s) => s.userId),
    );
    const leaderboard: TournamentRowView[] = top.map((s) => {
      const n = names.get(s.userId)!;
      return {
        rank: s.rank,
        player: n.player,
        handle: n.handle,
        points: s.points,
        prize: s.prize,
        isDemo: n.isDemo,
      };
    });
    return {
      serverTime: now.toISOString(),
      currency: 'DEMO',
      label: PROMO_CREDITS_LABEL,
      termsVersion: PROMO_TERMS_VERSION,
      tournament: {
        id: t.id,
        title: t.title,
        gameSlug: t.gameSlug,
        gameName: TOURNAMENT.gameName,
        week: utcDay(t.startsAt),
        startsAt: t.startsAt.toISOString(),
        endsAt: t.endsAt.toISOString(),
        status: this.statusOf(t, now),
        prizePool: amountOf(t.prizePool),
        topPaid: t.topPaid,
        tiers: t.tiers as PrizeTier[],
        pointsRule: `1 point per 1.00 DEMO credit wagered on ${TOURNAMENT.gameName} — settled rounds only, rounded down`,
        tieBreak: [...TOURNAMENT.tieBreak],
        settledAt: t.settledAt?.toISOString() ?? null,
        nextStartsAt: t.endsAt.toISOString(),
        previousWeek: utcDay(new Date(t.startsAt.getTime() - 7 * 86_400_000)),
      },
      leaderboard,
      participants,
      updatedAt: now.toISOString(),
    };
  }

  /** GET /promotions/tournament/me — the player's own standing (always shown to the player themselves). */
  async me(user: AuthUser, week: string | undefined, req?: GpRequest): Promise<TournamentMeView> {
    const now = this.clock.now();
    const t = await this.resolveWindow(this.prisma, week, now);
    // live: the whole ranking is needed (the player above, the next prize tier); settled: only the player's own frozen row
    const settled = t.status === 'settled';
    const standings = settled ? [] : await this.liveStandings(this.prisma, t, now);
    const own = settled
      ? await this.prisma.promoTournamentResult.findUnique({
          where: { tournamentId_userId: { tournamentId: t.id, userId: user.id } },
        })
      : null;
    const mine = settled
      ? own
        ? this.resultStanding(own)
        : null
      : (standings.find((s) => s.userId === user.id) ?? null);
    const [balance, eligibility, pref, held] = await Promise.all([
      this.credits.balance(user.id),
      this.eligibility.forUser(user, req),
      this.prisma.communityPreference.findUnique({ where: { userId: user.id } }),
      this.heldPrizes(this.prisma, user.id),
    ]);
    let toPass: TournamentMeView['toPass'] = null;
    let toReachTier: TournamentMeView['toReachTier'] = null;
    if (mine && mine.rank > 1 && t.status !== 'settled') {
      const above = standings[mine.rank - 2]!;
      const names = await this.names(this.prisma, [above.userId]);
      const n = names.get(above.userId)!;
      toPass = {
        rank: above.rank,
        player: n.player,
        handle: n.handle,
        points: above.points,
        gap: above.points - mine.points + 1,
      };
    }
    if (t.status !== 'settled') {
      const tiers = [...(t.tiers as PrizeTier[])].sort((x, y) => x.from - y.from);
      const myRank = mine?.rank ?? standings.length + 1;
      const myTier = tiers.find((x) => myRank >= x.from && myRank <= x.to);
      const idx = myTier ? tiers.indexOf(myTier) : tiers.length;
      const better = idx > 0 ? tiers[idx - 1]! : null;
      const target = better ? standings[better.to - 1] : undefined;
      if (better && target) {
        toReachTier = {
          topRank: better.to,
          prize: amountOf(better.prize),
          gap: Math.max(1, target.points - (mine?.points ?? 0) + 1),
        };
      }
    }
    return {
      ...baseView(now, balance, eligibility),
      week: utcDay(t.startsAt),
      rank: mine?.rank ?? null,
      points: mine?.points ?? 0,
      prizeNow: mine ? tournamentPrizeOf(mine.rank) : '0.00',
      publicDisplay: pref?.showOnPublicBoards ?? false,
      toPass,
      toReachTier,
      heldPrizes: held,
      final:
        t.status === 'settled' && mine
          ? { rank: mine.rank, points: mine.points, prize: mine.prize, paid: Boolean(mine.paid) }
          : null,
    };
  }

  private async heldPrizes(db: Db, userId: string) {
    const rows = await db.promoTournamentResult.findMany({
      where: { userId, paidAt: null, prize: { gt: 0 } },
      select: { prize: true },
    });
    const total = rows.reduce((a, r) => a.plus(money(r.prize.toFixed())), money(0));
    return { amount: total.toFixed(2), count: rows.length };
  }

  // ── preferences: a MIRROR of the one community opt-in (default OFF) ───────────────────────────────

  private prefView(
    row: { showOnPublicBoards: boolean; nameStyle: string; updatedAt: Date } | null,
  ): PromoPreferencesView {
    return {
      leaderboardPublic: row?.showOnPublicBoards ?? false,
      nameStyle: row?.nameStyle === 'handle' ? 'handle' : 'masked',
      managedAt: '/account/notifications',
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  /** GET /promotions/preferences — mirrors `community_preferences` (the old tournament-only flag is no longer read). */
  async preferences(userId: string): Promise<PromoPreferencesView> {
    return this.prefView(await this.prisma.communityPreference.findUnique({ where: { userId } }));
  }

  /**
   * PUT /promotions/preferences — kept as an ALIAS of the one setting: it writes the community opt-in 'Show me on public
   * boards' (audited as `user.community.boards_display_changed`, never blocked by a break), so there is no second
   * switch that could silently disagree with the Winners Hall / leaderboard one. It names no style: ON -> ON keeps the stored
   * one, but switching OFF -> ON starts MASKED (`PreferencesService.set`), never a handle chosen before the player hid.
   */
  async setPreferences(
    user: AuthUser,
    leaderboardPublic: boolean,
    meta: RequestMeta,
  ): Promise<PromoPreferencesView> {
    const saved = await this.community.set(user, { showOnPublicBoards: leaderboardPublic }, meta);
    return {
      leaderboardPublic: saved.showOnPublicBoards,
      nameStyle: saved.nameStyle,
      managedAt: '/account/notifications',
      updatedAt: saved.updatedAt,
    };
  }

  // ── settlement (idempotent; from the ranking only) ─────────────────────────────────────────────

  /**
   * Creates the windows of the MISSED weeks: every week after the latest earlier window (and before the current one)
   * that has at least one settled Orbit Rush bet. A worker that was down for weeks — with nobody opening the tournament
   * page — still gets each of those weeks settled and its prizes paid; a week nobody played needs no window. The look-back
   * is bounded (`MAX_CATCH_UP_WEEKS`) and there is no catch-up at all before the first window ever created (bets of
   * weeks before the tournament existed never had a tournament).
   */
  async ensureMissedWindows(now: Date): Promise<number> {
    const current = tournamentWindow(now).startsAt;
    const last = await this.prisma.promoTournament.findFirst({
      where: { slug: TOURNAMENT.slug, startsAt: { lt: current } },
      orderBy: { startsAt: 'desc' },
      select: { startsAt: true },
    });
    await this.ensureWindow(this.prisma, now);
    if (!last) return 0;
    const earliest = current.getTime() - MAX_CATCH_UP_WEEKS * 7 * DAY_MS;
    const from = new Date(Math.max(last.startsAt.getTime() + 7 * DAY_MS, earliest));
    if (from >= current) return 0;
    const weeks = await this.bets.crashWeeks(this.prisma, from, current);
    for (const w of weeks) await this.ensureWindow(this.prisma, w);
    return weeks.length;
  }

  /**
   * Settles every ended window (creating every missed week first) and finishes every distribution that was left
   * incomplete. Run by the promotions job; safe to call any number of times, from any number of workers.
   *
   * Failures are ISOLATED per tournament (money#7): a window whose freeze or distribution throws is logged, listed in
   * `failed` and retried by the next run, and the other due windows are still settled — one bad week never blocks the
   * rest, and never stops the job from reaching the welcome-bonus sweep after it.
   */
  async settleDue(
    now: Date = this.clock.now(),
  ): Promise<{ settled: string[]; distributed: string[]; failed: string[] }> {
    const failed: string[] = [];
    const fail = (id: string, step: string, err: unknown) => {
      if (!failed.includes(id)) failed.push(id);
      this.logger.error(`Tournament ${id}: ${step} failed (retried by the next job run): ${String(err)}`);
    };
    try {
      await this.ensureMissedWindows(now);
    } catch (err) {
      // creating the missed weeks is not a precondition of settling the weeks that already exist
      this.logger.error(`Tournament catch-up of missed weeks failed (retried next run): ${String(err)}`);
    }
    const cutoff = new Date(now.getTime() - TOURNAMENT.settlementDelayMinutes * 60_000);
    const due = await this.prisma.promoTournament.findMany({
      where: { status: 'scheduled', endsAt: { lte: cutoff } },
      orderBy: { endsAt: 'asc' },
      select: { id: true },
    });
    const settled: string[] = [];
    for (const t of due) {
      let frozen = false;
      try {
        frozen = await this.freeze(t.id, now);
      } catch (err) {
        fail(t.id, 'freeze', err);
        continue;
      }
      if (!frozen) continue;
      settled.push(t.id);
      try {
        await this.distribute(t.id, now);
      } catch (err) {
        fail(t.id, 'distribution', err); // the ranking IS frozen: the retry loop below finishes it
      }
    }
    // a distribution that stopped half-way (crash, transient error) is finished here; held prizes stay held
    const distributed: string[] = [];
    const pending = await this.prisma.promoTournament.findMany({
      where: { status: 'settled', payoutsCompletedAt: null, id: { notIn: settled } },
      orderBy: { endsAt: 'asc' },
      select: { id: true },
      take: RETRY_DISTRIBUTIONS,
    });
    for (const t of pending) {
      try {
        const r = await this.distribute(t.id, now);
        if (r.complete) distributed.push(t.id);
      } catch (err) {
        fail(t.id, 'distribution', err);
      }
    }
    return { settled, distributed, failed };
  }

  /**
   * Freezes the ranking, then credits the prizes. Step 1 is one SHORT transaction with NO per-player lock (a
   * compare-and-set on the status makes a second run a no-op; the whole ranking is stored with bulk inserts; one audit
   * row is written last). Step 2 (`distribute`) credits each prize in its own per-player transaction. Returns true when
   * THIS call froze the ranking.
   */
  async settle(tournamentId: string, now: Date = this.clock.now()): Promise<boolean> {
    const frozen = await this.freeze(tournamentId, now);
    if (frozen) await this.distribute(tournamentId, now);
    return frozen;
  }

  private async freeze(tournamentId: string, now: Date): Promise<boolean> {
    return this.prisma.tx(
      async (tx) => {
        const claimed = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
          UPDATE promo_tournaments SET status = 'settled', settled_at = ${utcTs(now)}
          WHERE id = ${tournamentId}::uuid AND status = 'scheduled' AND ends_at <= ${utcTs(now)}
          RETURNING id::text AS id`);
        if (claimed.length === 0) return false;
        const t = await tx.promoTournament.findUniqueOrThrow({ where: { id: tournamentId } });
        const standings = await this.liveStandings(tx, t, t.endsAt);
        for (let i = 0; i < standings.length; i += RESULT_CHUNK) {
          await tx.promoTournamentResult.createMany({
            data: standings.slice(i, i + RESULT_CHUNK).map((s) => ({
              tournamentId: t.id,
              userId: s.userId,
              rank: s.rank,
              points: s.points,
              reachedAt: new Date(s.reachedAt),
              prize: s.prize,
            })),
          });
        }
        // the audit-chain lock is taken LAST (and only for this one row), never before a per-player lock
        await this.audit.record(
          {
            actorType: 'system',
            actorLabel: 'promotions',
            action: 'promotions.tournament.settled',
            targetType: 'promo_tournament',
            targetId: t.id,
            metadata: {
              title: t.title,
              startsAt: t.startsAt.toISOString(),
              endsAt: t.endsAt.toISOString(),
              ranked: standings.length,
              prizesToDistribute: standings.filter((s) => money(s.prize).gt(0)).length,
              prizePool: amountOf(t.prizePool),
              currency: 'DEMO',
              cashValue: false,
            },
          },
          tx,
        );
        this.logger.log(
          `Tournament ${t.title} ${utcDay(t.startsAt)} frozen: ${standings.length} ranked`,
        );
        return true;
      },
      { timeoutMs: 120_000 },
    );
  }

  /**
   * Credits every unpaid prize of a frozen ranking, one short transaction per prize (same lock order as a claim). A
   * prize of a player who cannot receive it right now (break, self-exclusion, suspension, gaming hold, restricted
   * region) is HELD — credited later through `claimHeld`. Idempotent: a paid prize is skipped, the claim key and the
   * grant key make a double payment impossible. When no prize failed, the tournament is marked distributed.
   */
  async distribute(
    tournamentId: string,
    now: Date = this.clock.now(),
  ): Promise<{ paid: number; held: number; failed: number; complete: boolean }> {
    const rows = await this.prisma.promoTournamentResult.findMany({
      where: { tournamentId, paidAt: null, prize: { gt: 0 } },
      orderBy: { rank: 'asc' },
      select: { id: true, userId: true },
    });
    let paid = 0;
    let held = 0;
    let failed = 0;
    for (const r of rows) {
      try {
        const outcome = await this.payResult(r.id, r.userId, now);
        if (outcome === 'paid') paid++;
        else if (outcome === 'held') held++;
      } catch (err) {
        failed++;
        this.logger.error(
          `Tournament prize ${r.id} could not be credited (retried by the next job run): ${String(err)}`,
        );
      }
    }
    const complete = failed === 0;
    if (complete) await this.markDistributed(tournamentId, now);
    return { paid, held, failed, complete };
  }

  /** One prize in its OWN transaction: player lock FIRST (as every claim), then the checks, then the credit. */
  private async payResult(
    resultId: string,
    userId: string,
    now: Date,
  ): Promise<'paid' | 'held' | 'already_paid'> {
    return this.prisma.tx(async (tx) => {
      await this.payout.lockPlayer(tx, userId);
      const row = await tx.promoTournamentResult.findUniqueOrThrow({
        where: { id: resultId },
        include: { tournament: true },
      });
      if (row.paidAt !== null) return 'already_paid';
      const eligibility = await this.eligibility.forUserId(userId, tx, now);
      if (!eligibility.canClaim) return 'held';
      const standing: Standing = {
        userId,
        rank: row.rank,
        points: row.points,
        reachedAt: row.reachedAt.getTime(),
        prize: amountOf(row.prize),
      };
      await this.payTournamentPrize(tx, row.tournament, row.id, standing, now, 'system');
      return 'paid';
    });
  }

  private async markDistributed(tournamentId: string, now: Date): Promise<void> {
    await this.prisma.tx(async (tx) => {
      const done = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        UPDATE promo_tournaments SET payouts_completed_at = ${utcTs(now)}
        WHERE id = ${tournamentId}::uuid AND status = 'settled' AND payouts_completed_at IS NULL
        RETURNING id::text AS id`);
      if (done.length === 0) return;
      const [paid, held] = await Promise.all([
        tx.promoTournamentResult.count({
          where: { tournamentId, prize: { gt: 0 }, paidAt: { not: null } },
        }),
        tx.promoTournamentResult.count({
          where: { tournamentId, prize: { gt: 0 }, paidAt: null },
        }),
      ]);
      await this.audit.record(
        {
          actorType: 'system',
          actorLabel: 'promotions',
          action: 'promotions.tournament.prizes_distributed',
          targetType: 'promo_tournament',
          targetId: tournamentId,
          metadata: { prizesPaid: paid, prizesHeld: held, currency: 'DEMO', cashValue: false },
        },
        tx,
      );
      this.logger.log(`Tournament ${tournamentId} distributed: ${paid} prizes paid, ${held} held`);
    });
  }

  private async payTournamentPrize(
    tx: Tx,
    t: { id: string; title: string; startsAt: Date },
    resultId: string,
    s: Standing,
    now: Date,
    actor: 'user' | 'system',
    request?: RequestMeta,
  ) {
    const paid = await this.payout.pay(tx, {
      userId: s.userId,
      kind: 'tournament_prize',
      claimKey: `tournament:${t.id}:${s.userId}`,
      amount: s.prize,
      periodKey: utcDay(t.startsAt),
      details: { title: t.title, rank: s.rank, points: s.points, tournamentId: t.id },
      idempotencyKey: `settle:${t.id}:${s.userId}`,
      now,
      actor,
      request,
    });
    await tx.promoTournamentResult.update({
      where: { id: resultId },
      data: { paidAt: now, claimId: paid.claim.id },
    });
    return paid;
  }

  /** POST /promotions/tournament/claim — credits the player's HELD prizes (e.g. after a break). Idempotent. */
  async claimHeld(
    user: AuthUser,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<PromoClaimResult & { count: number }> {
    const { value, replayed } = await this.idempotency.run(
      { scope: 'promotions.tournament-prize', ownerId: user.id, key: idempotencyKey, request: {} },
      async (tx) => {
        const now = this.clock.now();
        await this.payout.lockPlayer(tx, user.id);
        await this.rg.assertNotSelfExcluded(user.id, tx);
        const rows = await tx.promoTournamentResult.findMany({
          where: { userId: user.id, paidAt: null, prize: { gt: 0 } },
          include: { tournament: true },
          orderBy: { createdAt: 'asc' },
        });
        if (rows.length === 0) {
          throw new AppError('CONFLICT', 'There is no tournament prize waiting for you', {
            reason: 'NOTHING_TO_CLAIM',
          });
        }
        let total = money(0);
        let balance = '';
        let lastClaim: ReturnType<typeof claimView> | null = null;
        for (const r of rows) {
          const std: Standing = {
            userId: user.id,
            rank: r.rank,
            points: r.points,
            reachedAt: r.reachedAt.getTime(),
            prize: amountOf(r.prize),
          };
          const paid = await this.payTournamentPrize(
            tx,
            r.tournament,
            r.id,
            std,
            now,
            'user',
            meta,
          );
          total = total.plus(money(std.prize));
          balance = paid.balance;
          lastClaim = claimView(paid.claim);
        }
        return toJson({
          claim: { ...lastClaim!, amount: total.toFixed(2) },
          playBalance: balance,
          count: rows.length,
        });
      },
    );
    return { ...(value as unknown as PromoClaimResult & { count: number }), replayed };
  }
}
