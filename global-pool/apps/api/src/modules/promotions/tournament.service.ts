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

import { AppError } from '../../common/errors';
import type { AuthUser, GpRequest, RequestMeta } from '../../common/request';
import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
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

/**
 * Weekly tournament (Orbit Rush Sprint). The window is Monday 00:00 – Sunday 23:59:59 UTC; the ranking is the
 * published metric (1 point per 1.00 DEMO credit wagered on Orbit Rush, settled rounds only) computed from the REAL
 * settled bets; prizes (DEMO credits) are credited ONCE by the settlement job from that ranking. There is no path that
 * edits a ranking, a result or a prize — the result rows are immutable at database level — and players appear on the
 * public leaderboard only if they opted in (default off).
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
  ) {}

  // ── windows ───────────────────────────────────────────────────────────────────────────────────

  /** Creates the tournament of the window containing `at` (idempotent; the prize table is copied from the config). */
  async ensureWindow(db: Db, at: Date): Promise<TournamentRow> {
    const { startsAt, endsAt } = tournamentWindow(at);
    await db.$executeRaw(Prisma.sql`
      INSERT INTO promo_tournaments (id, slug, game_slug, title, starts_at, ends_at, prize_pool, tiers, top_paid, terms_version, status, created_at)
      VALUES (gen_random_uuid(), ${TOURNAMENT.slug}, ${TOURNAMENT.gameSlug}, ${TOURNAMENT.title}, ${startsAt}, ${endsAt},
              ${TOURNAMENT.prizePool}::numeric, ${JSON.stringify(TOURNAMENT.prizeTiers)}::jsonb, ${TOURNAMENT.topPaid},
              ${PROMO_TERMS_VERSION}, 'scheduled', now())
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
      })),
    );
  }

  /** The ranking of a window: the immutable result rows once settled, else computed live. */
  private async standingsOf(db: Db, t: TournamentRow, now: Date): Promise<RankedPlayer[]> {
    if (t.status !== 'settled') return this.liveStandings(db, t, now);
    const rows = await db.promoTournamentResult.findMany({
      where: { tournamentId: t.id },
      orderBy: { rank: 'asc' },
    });
    return rows.map((r) => ({
      userId: r.userId,
      points: r.points,
      reachedAt: r.reachedAt.getTime(),
      rank: r.rank,
      prize: amountOf(r.prize),
      paid: r.paidAt !== null,
    }));
  }

  private async names(db: Db, userIds: string[]): Promise<Map<string, string | null>> {
    if (userIds.length === 0) return new Map();
    const users = await db.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, handle: true, promoPreference: { select: { leaderboardPublic: true } } },
    });
    return new Map(
      users.map((u) => [u.id, u.promoPreference?.leaderboardPublic && u.handle ? u.handle : null]),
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
    const standings = await this.standingsOf(this.prisma, t, now);
    const top = standings.slice(0, LEADERBOARD_ROWS);
    const names = await this.names(
      this.prisma,
      top.map((s) => s.userId),
    );
    const leaderboard: TournamentRowView[] = top.map((s) => ({
      rank: s.rank,
      handle: names.get(s.userId) ?? null,
      points: s.points,
      prize: s.prize,
    }));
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
        settledAt: t.settledAt?.toISOString() ?? null,
        nextStartsAt: t.endsAt.toISOString(),
        previousWeek: utcDay(new Date(t.startsAt.getTime() - 7 * 86_400_000)),
      },
      leaderboard,
      participants: standings.length,
      updatedAt: now.toISOString(),
    };
  }

  /** GET /promotions/tournament/me — the player's own standing (always shown to the player themselves). */
  async me(user: AuthUser, week: string | undefined, req?: GpRequest): Promise<TournamentMeView> {
    const now = this.clock.now();
    const t = await this.resolveWindow(this.prisma, week, now);
    const standings = await this.standingsOf(this.prisma, t, now);
    const mine = standings.find((s) => s.userId === user.id) ?? null;
    const [balance, eligibility, pref, held] = await Promise.all([
      this.credits.balance(user.id),
      this.eligibility.forUser(user, req),
      this.prisma.promoPreference.findUnique({ where: { userId: user.id } }),
      this.heldPrizes(this.prisma, user.id),
    ]);
    let toPass: TournamentMeView['toPass'] = null;
    let toReachTier: TournamentMeView['toReachTier'] = null;
    if (mine && mine.rank > 1 && t.status !== 'settled') {
      const above = standings[mine.rank - 2]!;
      const names = await this.names(this.prisma, [above.userId]);
      toPass = {
        rank: above.rank,
        handle: names.get(above.userId) ?? null,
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
      publicDisplay: pref?.leaderboardPublic ?? false,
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

  // ── preferences (public display, default OFF) ──────────────────────────────────────────────────

  async preferences(userId: string): Promise<PromoPreferencesView> {
    const pref = await this.prisma.promoPreference.findUnique({ where: { userId } });
    return {
      leaderboardPublic: pref?.leaderboardPublic ?? false,
      updatedAt: pref?.updatedAt.toISOString() ?? null,
    };
  }

  async setPreferences(
    user: AuthUser,
    leaderboardPublic: boolean,
    meta: RequestMeta,
  ): Promise<PromoPreferencesView> {
    const row = await this.prisma.tx(async (tx) => {
      const before = await tx.promoPreference.findUnique({ where: { userId: user.id } });
      const saved = await tx.promoPreference.upsert({
        where: { userId: user.id },
        create: { userId: user.id, leaderboardPublic },
        update: { leaderboardPublic },
      });
      if ((before?.leaderboardPublic ?? false) !== leaderboardPublic) {
        await this.audit.record(
          {
            actorType: 'user',
            actorId: user.id,
            action: 'user.promotions.leaderboard_display_changed',
            targetType: 'promo_preference',
            targetId: user.id,
            metadata: { leaderboardPublic, previous: before?.leaderboardPublic ?? false },
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
          },
          tx,
        );
      }
      return saved;
    });
    return { leaderboardPublic: row.leaderboardPublic, updatedAt: row.updatedAt.toISOString() };
  }

  // ── settlement (idempotent; from the ranking only) ─────────────────────────────────────────────

  /** Settles every ended, unsettled window. Run by the promotions job; safe to call any number of times. */
  async settleDue(now: Date = this.clock.now()): Promise<{ settled: string[] }> {
    await this.ensureWindow(this.prisma, now);
    const cutoff = new Date(now.getTime() - TOURNAMENT.settlementDelayMinutes * 60_000);
    const due = await this.prisma.promoTournament.findMany({
      where: { status: 'scheduled', endsAt: { lte: cutoff } },
      orderBy: { endsAt: 'asc' },
      select: { id: true },
    });
    const settled: string[] = [];
    for (const t of due) {
      if (await this.settle(t.id, now)) settled.push(t.id);
    }
    return { settled };
  }

  /**
   * Freezes the ranking and credits the prizes in ONE transaction. A compare-and-set on the status makes a second run
   * a no-op, and every prize has its own natural claim key + grant key, so nothing can be paid twice. A prize of a
   * player who is on a break / self-excluded at that moment is HELD (credited when they claim it after the break).
   */
  async settle(tournamentId: string, now: Date = this.clock.now()): Promise<boolean> {
    return this.prisma.tx(async (tx) => {
      const claimed = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        UPDATE promo_tournaments SET status = 'settled', settled_at = ${now}
        WHERE id = ${tournamentId}::uuid AND status = 'scheduled' AND ends_at <= ${now}
        RETURNING id::text AS id`);
      if (claimed.length === 0) return false;
      const t = await tx.promoTournament.findUniqueOrThrow({ where: { id: tournamentId } });
      const standings = await this.liveStandings(tx, t, t.endsAt);
      let paidCount = 0;
      for (const s of standings) {
        const prize = s.prize;
        const result = await tx.promoTournamentResult.create({
          data: {
            tournamentId: t.id,
            userId: s.userId,
            rank: s.rank,
            points: s.points,
            reachedAt: new Date(s.reachedAt),
            prize,
          },
        });
        if (money(prize).lte(0)) continue;
        const ex = await this.rg.exclusion(s.userId, tx, now);
        if (ex.active) continue; // held — claimable after the break
        await this.payout.lockPlayer(tx, s.userId);
        await this.payTournamentPrize(tx, t, result.id, s, now, 'system');
        paidCount++;
      }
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
            prizesPaid: paidCount,
            prizePool: amountOf(t.prizePool),
            currency: 'DEMO',
            cashValue: false,
          },
        },
        tx,
      );
      this.logger.log(
        `Tournament ${t.title} ${utcDay(t.startsAt)} settled: ${standings.length} ranked, ${paidCount} prizes paid`,
      );
      return true;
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
