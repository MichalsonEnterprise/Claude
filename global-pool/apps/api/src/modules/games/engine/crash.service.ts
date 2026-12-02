import { randomBytes, randomUUID } from 'node:crypto';

import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { FAIR_GAMES, crash, creditString, parseStake } from '@gp/shared/fair';
import { money } from '@gp/shared/money';
import type { CrashBet, CrashRound, Prisma } from '@prisma/client';
import type { Request } from 'express';
import type Redis from 'ioredis';
import { Subject } from 'rxjs';

import { decryptSecret, encryptSecret } from '../../../common/crypto';
import { AppError, notFound } from '../../../common/errors';
import type { AuthUser } from '../../../common/request';
import { AppConfig } from '../../../config/app-config';
import { PrismaService, type Tx } from '../../../infra/prisma/prisma.service';
import { utcTs } from '../../../infra/prisma/utc';
import { REDIS } from '../../../infra/redis/redis.module';
import { GameConfigService } from '../../admin-games/game-config.service';
import { PreferencesService } from '../../community/preferences.service';
import { HIDDEN_ORBIT, orbitIdentity, type OrbitIdentity } from '../../community/public-identity';
import { IdempotencyService } from '../../idempotency/idempotency.service';
import { CreditsService } from './credits.service';
import { DEMO, GameClock, assertDemoOnly, credits, rules } from './games-common';
import { GamesPolicyService } from './policy.service';

/** CR-05 statistics windows. */
export type CrashStatsPeriod = '24h' | '7d' | '30d';
export const CRASH_STATS_PERIOD_MS: Record<CrashStatsPeriod, number> = {
  '24h': 24 * 3_600_000,
  '7d': 7 * 24 * 3_600_000,
  '30d': 30 * 24 * 3_600_000,
};
/**
 * Crash-point buckets with the published expectation: P(a ≤ crash < b) = 0.99/a − 0.99/b for a ≥ 1.01 and
 * 1 − 0.99/1.5 for the first bucket (which includes the 1 % instant crashes). Percent strings.
 */
export const CRASH_STATS_BUCKETS = [
  { label: '1.00–1.49×', min: '1.00', max: '1.50', expected: '34.00' },
  { label: '1.50–1.99×', min: '1.50', max: '2.00', expected: '16.50' },
  { label: '2.00–4.99×', min: '2.00', max: '5.00', expected: '29.70' },
  { label: '5.00–9.99×', min: '5.00', max: '10.00', expected: '9.90' },
  { label: '10.00–99.99×', min: '10.00', max: '100.00', expected: '8.91' },
  { label: '100.00× +', min: '100.00', max: null, expected: '0.99' },
] as const;

/** Rounds per hash chain (a new chain is committed when one is used up). */
export const CRASH_CHAIN_LENGTH = 10_000;
const SLUG = 'orbit-rush';
const OPEN_LOCK = 47_110_042n;
const LEADER_KEY = 'gp:crash:leader';

export type CrashEvent =
  | { type: 'phase'; round: Record<string, unknown> }
  | { type: 'tick'; roundId: string; number: number; multiplier: string; elapsedMs: number }
  | { type: 'bet'; roundId: string; bet: Record<string, unknown> }
  | { type: 'cashout'; roundId: string; bet: Record<string, unknown> }
  | { type: 'crashed'; round: Record<string, unknown> };

interface RoundSecret {
  seed: string;
  crashPoint: string;
  instant: boolean;
  crashAtMs: number;
}

/**
 * What the state machine collects inside a DB transaction: bet / cash-out events still carry the RAW bet row (a user id,
 * never a name). They are named only after the commit, by `flush()` — through `PreferencesService.playersOf`, so a bettor
 * who did not opt in to the public boards is never named on the live socket, and an opt-out applies to the next event.
 */
type PendingEvent =
  | Exclude<CrashEvent, { type: 'bet' | 'cashout' }>
  | { type: 'bet' | 'cashout'; roundId: string; raw: CrashBet };

/**
 * Orbit Rush — server-authoritative crash rounds (DEMO credits only).
 *
 * Phases: betting (10 s) → running (multiplier m(t) = e^(0.1117 t) in 100 ms frames) → crashed (4 s pause) → next.
 * Every crash point comes from a SHA-256 hash chain committed before the round (see @gp/shared/fair crash.ts); the
 * round seed is revealed when the round crashes. Auto cash-outs run here, on the server, so they still work when a
 * player's connection drops. `tick(now)` is the single state transition (the loop calls it every 100 ms when
 * JOBS_ENABLED=true; tests call it directly with a pinned clock). Nothing can choose or change a crash point.
 */
@Injectable()
export class CrashEngineService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CrashEngineService.name);
  readonly events$ = new Subject<CrashEvent>();
  private readonly secrets = new Map<string, RoundSecret>();
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private readonly instanceId = randomUUID();
  private leaderUntil = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly idempotency: IdempotencyService,
    private readonly credits: CreditsService,
    private readonly policy: GamesPolicyService,
    private readonly clock: GameClock,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly prefs: PreferencesService,
    private readonly gameConfig: GameConfigService,
  ) {}

  onApplicationBootstrap(): void {
    if (!(this.config.env.CRASH_LOOP_ENABLED ?? this.config.env.JOBS_ENABLED)) return;
    this.timer = setInterval(() => void this.loop(), crash.CRASH_RULES.frameMs);
    this.logger.log('Orbit Rush loop started (100 ms frames)');
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.events$.complete();
  }

  /** One replica runs the loop: a 3 s Redis lease renewed every second. */
  private async isLeader(): Promise<boolean> {
    const nowMs = Date.now();
    if (nowMs < this.leaderUntil - 2_000) return true;
    try {
      const got = await this.redis.set(LEADER_KEY, this.instanceId, 'PX', 3_000, 'NX');
      if (got === 'OK') {
        this.leaderUntil = nowMs + 3_000;
        return true;
      }
      if ((await this.redis.get(LEADER_KEY)) === this.instanceId) {
        await this.redis.pexpire(LEADER_KEY, 3_000);
        this.leaderUntil = nowMs + 3_000;
        return true;
      }
    } catch (err) {
      this.logger.warn(`leader lease failed: ${String(err)}`);
    }
    return false;
  }

  private async loop(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      if (await this.isLeader()) await this.tick();
    } catch (err) {
      this.logger.error(`crash tick failed: ${String(err)}`);
    } finally {
      this.ticking = false;
    }
  }

  // ── chain & secrets ───────────────────────────────────────────────────────────────────────────

  private async activeChain(tx: Tx) {
    const chain = await tx.crashChain.findFirst({
      where: { active: true },
      orderBy: { createdAt: 'desc' },
    });
    if (chain && chain.nextIndex <= chain.length) return chain;
    if (chain) await tx.crashChain.update({ where: { id: chain.id }, data: { active: false } });
    const terminal = randomBytes(32).toString('hex');
    const commitment = crash.chainSeedAt(terminal, CRASH_CHAIN_LENGTH, 1);
    return tx.crashChain.create({
      data: {
        length: CRASH_CHAIN_LENGTH,
        terminalSeedEnc: encryptSecret(terminal, this.config.totpKey),
        // public chain commitment = seeds[0] = sha256(seeds[1])
        commitment: crash.crashCommitment(commitment),
        salt: randomBytes(16).toString('hex'),
      },
    });
  }

  private async secretOf(db: Tx, round: CrashRound): Promise<RoundSecret> {
    const cached = this.secrets.get(round.id);
    if (cached) return cached;
    const chain = await db.crashChain.findUniqueOrThrow({ where: { id: round.chainId } });
    const terminal = decryptSecret(chain.terminalSeedEnc, this.config.totpKey);
    const seed = crash.chainSeedAt(terminal, chain.length, round.chainIndex);
    if (crash.crashCommitment(seed) !== round.commitment) {
      throw new AppError('INTERNAL_ERROR', 'Crash round commitment mismatch');
    }
    const cp = crash.crashPointOf(seed, chain.salt);
    const secret: RoundSecret = {
      seed,
      crashPoint: cp.crashPoint,
      instant: cp.instant,
      crashAtMs: cp.instant ? 0 : crash.timeToReachMs(cp.crashPoint),
    };
    this.secrets.set(round.id, secret);
    if (this.secrets.size > 50) this.secrets.delete(this.secrets.keys().next().value!);
    return secret;
  }

  // ── state machine ─────────────────────────────────────────────────────────────────────────────

  private async lockLive(tx: Tx): Promise<CrashRound | null> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM crash_rounds WHERE status <> 'crashed' FOR UPDATE`;
    return rows[0] ? tx.crashRound.findUnique({ where: { id: rows[0].id } }) : null;
  }

  /** Advance the live round to `now` (open, start, auto cash-outs, crash). Returns the public snapshot. */
  async tick(now: Date = this.clock.now()) {
    const emitted: PendingEvent[] = [];
    await this.prisma.tx(async (tx) => {
      let live = await this.lockLive(tx);
      if (!live) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${OPEN_LOCK})`;
        live = await this.lockLive(tx);
        if (!live) {
          const last = await tx.crashRound.findFirst({ orderBy: { number: 'desc' } });
          if (last?.nextRoundAt && last.nextRoundAt > now) return;
          live = await this.openRound(tx, now);
          emitted.push({ type: 'phase', round: this.publicRound(live, null) });
        }
      }
      await this.advance(tx, live, now, emitted);
    });
    await this.flush(emitted);
    return this.snapshot(now);
  }

  private async openRound(tx: Tx, now: Date): Promise<CrashRound> {
    const chain = await this.activeChain(tx);
    const index = chain.nextIndex;
    await tx.crashChain.update({ where: { id: chain.id }, data: { nextIndex: index + 1 } });
    const terminal = decryptSecret(chain.terminalSeedEnc, this.config.totpKey);
    const seed = crash.chainSeedAt(terminal, chain.length, index);
    return tx.crashRound.create({
      data: {
        chainId: chain.id,
        chainIndex: index,
        status: 'betting',
        commitment: crash.crashCommitment(seed),
        bettingOpensAt: now,
        startedAt: new Date(now.getTime() + crash.CRASH_RULES.bettingMs),
      },
    });
  }

  /** Moves a locked live round forward to `now`. Mutates nothing outside this round and its bets. */
  private async advance(
    tx: Tx,
    round: CrashRound,
    now: Date,
    emitted: PendingEvent[],
  ): Promise<CrashRound> {
    let r = round;
    if (r.status === 'betting') {
      if (now < r.startedAt) return r;
      r = await tx.crashRound.update({ where: { id: r.id }, data: { status: 'running' } });
      emitted.push({ type: 'phase', round: this.publicRound(r, null) });
    }
    if (r.status !== 'running') return r;
    const secret = await this.secretOf(tx, r);
    const elapsed = Math.max(0, now.getTime() - r.startedAt.getTime());
    const crashed = elapsed >= secret.crashAtMs;
    const reach = crashed ? secret.crashPoint : crash.multiplierAt(elapsed);
    // auto cash-outs at exactly their target, in target order, for every target the curve has reached
    const autos = await tx.crashBet.findMany({
      where: { roundId: r.id, status: 'active', autoCashOut: { lte: reach } },
      orderBy: { autoCashOut: 'asc' },
    });
    for (const b of autos) {
      const target = money(b.autoCashOut!.toFixed()).toFixed(2);
      const at = new Date(r.startedAt.getTime() + crash.timeToReachMs(target));
      emitted.push({
        type: 'cashout',
        roundId: r.id,
        raw: await this.cashOutBet(tx, b, target, 'auto', at),
      });
    }
    if (!crashed) {
      emitted.push({
        type: 'tick',
        roundId: r.id,
        number: r.number,
        multiplier: reach,
        elapsedMs: elapsed,
      });
      return r;
    }
    const crashedAt = new Date(r.startedAt.getTime() + secret.crashAtMs);
    const open = await tx.crashBet.findMany({
      where: { roundId: r.id, status: 'active' },
    });
    const capped = money(secret.crashPoint).gte(crash.CRASH_RULES.maxMultiplier);
    for (const b of open) {
      if (capped) {
        emitted.push({
          type: 'cashout',
          roundId: r.id,
          raw: await this.cashOutBet(tx, b, secret.crashPoint, 'cap', crashedAt),
        });
      } else {
        await tx.crashBet.update({ where: { id: b.id }, data: { status: 'lost', payout: '0' } });
      }
    }
    r = await tx.crashRound.update({
      where: { id: r.id },
      data: {
        status: 'crashed',
        seed: secret.seed,
        crashPoint: secret.crashPoint,
        crashedAt,
        nextRoundAt: new Date(crashedAt.getTime() + crash.CRASH_RULES.crashedPauseMs),
      },
    });
    emitted.push({ type: 'crashed', round: this.publicRound(r, secret) });
    return r;
  }

  private async cashOutBet(
    tx: Tx,
    b: CrashBet,
    multiplier: string,
    kind: 'manual' | 'auto' | 'cap',
    at: Date,
  ): Promise<CrashBet> {
    const payout = crash.crashPayout(credits(b.stake), multiplier);
    const updated = await tx.crashBet.update({
      where: { id: b.id },
      data: {
        status: 'cashed_out',
        cashOutMultiplier: multiplier,
        payout,
        cashOutKind: kind,
        cashedOutAt: at,
      },
    });
    await this.credits.credit(tx, b.userId, payout, { gameSlug: SLUG, betId: b.id });
    return updated;
  }

  /** The display names (public identity contract) of a set of players. A failure hides everyone — never leaks a handle. */
  private async identities(userIds: readonly string[]): Promise<Map<string, OrbitIdentity>> {
    const ids = [...new Set(userIds)];
    try {
      const players = await this.prefs.playersOf(ids.map((userId) => ({ userId })));
      return new Map(ids.map((id, i) => [id, orbitIdentity(players[i])]));
    } catch (err) {
      this.logger.warn(`could not resolve public names (bettors shown as hidden): ${String(err)}`);
      return new Map(ids.map((id) => [id, HIDDEN_ORBIT]));
    }
  }

  /**
   * Names the events and publishes them AFTER the transaction committed. Broadcast events carry no per-viewer data
   * (no `mine`); an event without a bet needs no lookup.
   */
  private async flush(pending: readonly PendingEvent[]): Promise<void> {
    const bets = pending.flatMap((e) => ('raw' in e ? [e.raw] : []));
    const who = bets.length
      ? await this.identities(bets.map((b) => b.userId))
      : new Map<string, OrbitIdentity>();
    for (const e of pending) {
      if ('raw' in e) {
        this.events$.next({
          type: e.type,
          roundId: e.roundId,
          bet: this.publicBet(e.raw, who.get(e.raw.userId) ?? HIDDEN_ORBIT),
        });
      } else {
        this.events$.next(e);
      }
    }
  }

  // ── player actions ────────────────────────────────────────────────────────────────────────────

  /** Place a bet in the betting window of the live round (one bet per player per round). */
  async placeBet(
    user: AuthUser,
    body: { stake: string; autoCashOut?: string | null; currency?: string; idempotencyKey: string },
    request: Request,
  ) {
    const info = FAIR_GAMES[SLUG];
    const game = await this.prisma.game.findUnique({ where: { slug: SLUG } });
    if (!game || !game.enabled) throw notFound('Game');
    assertDemoOnly(body.currency, game);
    const stake = rules(() => creditString(parseStake(body.stake, info.minBet, info.maxBet)));
    const autoCashOut = rules(() => crash.validateCrashTarget(body.autoCashOut ?? null));
    const emitted: PendingEvent[] = [];
    const { value, replayed } = await this.idempotency.run(
      { scope: 'games.crash.bet', ownerId: user.id, key: body.idempotencyKey, request: body },
      async (tx) => {
        const now = this.clock.now();
        // adm-games: paused / maintenance / disabled / region-blocked titles refuse NEW bets; limits in force apply to the stake.
        await this.gameConfig.assertAcceptsNewBets(
          SLUG,
          { declaredCountry: user.country, request },
          undefined,
          tx,
        );
        await this.gameConfig.assertStake(SLUG, stake, undefined, undefined, tx);
        await this.policy.lockPlayer(tx, user.id); // lock order: RG lock first (see GamesPolicyService)
        const live = await this.lockLive(tx);
        if (!live || live.status !== 'betting' || now >= live.startedAt) {
          throw new AppError(
            'ROUND_NOT_OPEN',
            'Bets are closed for this round — wait for the next betting window',
            {
              roundNumber: live?.number ?? null,
              status: live?.status ?? null,
            },
          );
        }
        await this.policy.assertCanPlay(tx, user.id, stake, now);
        const existing = await tx.crashBet.findUnique({
          where: { roundId_userId: { roundId: live.id, userId: user.id } },
        });
        if (existing) {
          throw new AppError('CONFLICT', 'You already have a bet in this round', {
            reason: 'ALREADY_BET',
          });
        }
        const id = randomUUID();
        const balance = await this.credits.debit(tx, user.id, stake, { gameSlug: SLUG, betId: id });
        const bet = await tx.crashBet.create({
          data: {
            id,
            roundId: live.id,
            userId: user.id,
            stake,
            autoCashOut,
            idempotencyKey: body.idempotencyKey,
          },
        });
        emitted.push({ type: 'bet', roundId: live.id, raw: bet });
        return { ...this.myBet(bet, live), balance };
      },
    );
    await this.flush(emitted);
    return { ...(value as Record<string, unknown>), replayed };
  }

  /** Manual cash-out at the current server multiplier (refused once the round has crashed). */
  async cashOut(user: AuthUser, betId: string, body: { idempotencyKey: string }) {
    const emitted: PendingEvent[] = [];
    const { value, replayed } = await this.idempotency.run(
      {
        scope: `games.crash.cashout:${betId}`,
        ownerId: user.id,
        key: body.idempotencyKey,
        request: body,
      },
      async (tx) => {
        const now = this.clock.now();
        const bet = await tx.crashBet.findUnique({ where: { id: betId } });
        if (!bet || bet.userId !== user.id) throw notFound('Bet');
        const locked = await this.lockLive(tx);
        let round = await tx.crashRound.findUniqueOrThrow({ where: { id: bet.roundId } });
        if (locked && locked.id === round.id) round = await this.advance(tx, round, now, emitted);
        const fresh = await tx.crashBet.findUniqueOrThrow({ where: { id: betId } });
        if (fresh.status === 'active' && round.status === 'running') {
          const m = crash.multiplierAt(Math.max(0, now.getTime() - round.startedAt.getTime()));
          const cashed = await this.cashOutBet(tx, fresh, m, 'manual', now);
          emitted.push({ type: 'cashout', roundId: round.id, raw: cashed });
        } else if (fresh.status === 'active') {
          throw new AppError('CONFLICT', 'The round has not started yet', {
            reason: 'NOT_RUNNING',
          });
        }
        const final = await tx.crashBet.findUniqueOrThrow({ where: { id: betId } });
        const balance = (await tx.demoCreditAccount.findUnique({ where: { userId: user.id } }))
          ?.balance;
        return {
          ...this.myBet(final, round),
          balance: credits(balance),
        };
      },
    );
    await this.flush(emitted);
    return { ...(value as Record<string, unknown>), replayed };
  }

  // ── views ─────────────────────────────────────────────────────────────────────────────────────

  publicRound(r: CrashRound, secret: RoundSecret | null) {
    const crashed = r.status === 'crashed';
    return {
      id: r.id,
      number: r.number,
      ref: `CR-${r.number}`,
      status: r.status,
      commitment: r.commitment,
      chainIndex: r.chainIndex,
      bettingOpensAt: r.bettingOpensAt.toISOString(),
      startedAt: r.startedAt.toISOString(),
      crashedAt: r.crashedAt?.toISOString() ?? null,
      nextRoundAt: r.nextRoundAt?.toISOString() ?? null,
      crashPoint: crashed
        ? money((r.crashPoint ?? secret?.crashPoint ?? '0').toString()).toFixed(2)
        : null,
      instant: crashed ? money((r.crashPoint ?? '0').toString()).eq(1) : null,
      seed: crashed ? (r.seed ?? secret?.seed ?? null) : null,
      isDemo: true,
    };
  }

  /**
   * A bet as everyone sees it. `who` is the bettor's public identity (see community/public-identity.ts: the name only when
   * they opted in to the public boards, "Hidden player" + `hidden: true` otherwise — never the account handle or the
   * internal public id). `viewerId` (a signed-in viewer, or null for an anonymous request) adds `mine`; leave it
   * `undefined` for anything that is broadcast to every client.
   */
  publicBet(b: CrashBet, who: OrbitIdentity, viewerId?: string | null) {
    return {
      id: b.id,
      ref: `CRB-${b.refNumber}`,
      player: who.player,
      hidden: who.hidden,
      ...(viewerId !== undefined ? { mine: viewerId !== null && b.userId === viewerId } : {}),
      stake: credits(b.stake),
      autoCashOut: b.autoCashOut ? money(b.autoCashOut.toFixed()).toFixed(2) : null,
      status: b.status,
      cashOutMultiplier: b.cashOutMultiplier
        ? money(b.cashOutMultiplier.toFixed()).toFixed(2)
        : null,
      payout: credits(b.payout),
      cashOutKind: b.cashOutKind,
      currency: DEMO.currency,
    };
  }

  myBet(b: CrashBet, round: CrashRound) {
    return {
      id: b.id,
      ref: `CRB-${b.refNumber}`,
      round: { id: round.id, number: round.number, status: round.status },
      stake: credits(b.stake),
      autoCashOut: b.autoCashOut ? money(b.autoCashOut.toFixed()).toFixed(2) : null,
      status: b.status,
      cashOutMultiplier: b.cashOutMultiplier
        ? money(b.cashOutMultiplier.toFixed()).toFixed(2)
        : null,
      payout: credits(b.payout),
      net: credits(
        money(credits(b.payout))
          .minus(money(credits(b.stake)))
          .toFixed(),
      ),
      /**
       * The result by NET (verify5 games#1), whatever the status says: `win` = cashed out above the stake, `bet_back` = cashed out at
       * exactly the stake (1.00x, net 0.00 — never "won"), `lose` = crashed, `open` = not settled yet.
       */
      result:
        b.status === 'active'
          ? ('open' as const)
          : b.status === 'lost'
            ? ('lose' as const)
            : money(b.payout.toFixed()).gt(money(b.stake.toFixed()))
              ? ('win' as const)
              : ('bet_back' as const),
      cashOutKind: b.cashOutKind,
      cashedOutAt: b.cashedOutAt?.toISOString() ?? null,
      currency: DEMO.currency,
      createdAt: b.createdAt.toISOString(),
      isDemo: true,
    };
  }

  /** Public snapshot: live round (no crash point before the crash), current multiplier, live bets, last 20 points. */
  async snapshot(now: Date = this.clock.now(), viewerId?: string | null) {
    const live =
      (await this.prisma.crashRound.findFirst({ where: { status: { not: 'crashed' } } })) ??
      (await this.prisma.crashRound.findFirst({ orderBy: { number: 'desc' } }));
    const history = await this.prisma.crashRound.findMany({
      where: { status: 'crashed' },
      orderBy: { number: 'desc' },
      take: 20,
      select: { number: true, crashPoint: true },
    });
    const bets = live
      ? await this.prisma.crashBet.findMany({
          where: { roundId: live.id },
          orderBy: { createdAt: 'asc' },
          take: 100,
        })
      : [];
    const who = await this.identities(bets.map((b) => b.userId));
    const elapsed =
      live && live.status === 'running' ? Math.max(0, now.getTime() - live.startedAt.getTime()) : 0;
    return {
      round: live ? this.publicRound(live, null) : null,
      multiplier:
        live?.status === 'running'
          ? crash.multiplierAt(elapsed)
          : live?.status === 'crashed'
            ? money(live.crashPoint!.toFixed()).toFixed(2)
            : '1.00',
      elapsedMs: elapsed,
      bets: bets.map((b) => this.publicBet(b, who.get(b.userId) ?? HIDDEN_ORBIT, viewerId)),
      history: history.map((h) => ({
        number: h.number,
        crashPoint: money(h.crashPoint!.toFixed()).toFixed(2),
      })),
      rules: { ...crash.CRASH_RULES, houseEdgePercent: FAIR_GAMES[SLUG].houseEdgePercent },
      serverTime: now.toISOString(),
      currency: DEMO.currency,
      isDemo: true,
    };
  }

  /**
   * Crashed rounds, newest first, with players / wagered / paid out per round (DEMO credits). Optional filters
   * (additive, CR-05 round history): `from` = crashed at / after, `number` = one round ("CR-55102" search).
   */
  async rounds(page: number, pageSize: number, filters: { from?: Date; number?: number } = {}) {
    const where: Prisma.CrashRoundWhereInput = {
      status: 'crashed',
      ...(filters.from ? { crashedAt: { gte: filters.from } } : {}),
      ...(filters.number !== undefined ? { number: filters.number } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.crashRound.findMany({
        where,
        orderBy: { number: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { _count: { select: { bets: true } } },
      }),
      this.prisma.crashRound.count({ where }),
    ]);
    const sums = rows.length
      ? await this.prisma.crashBet.groupBy({
          by: ['roundId'],
          where: { roundId: { in: rows.map((r) => r.id) } },
          _sum: { stake: true, payout: true },
        })
      : [];
    const byRound = new Map(sums.map((x) => [x.roundId, x._sum]));
    return {
      items: rows.map((r) => ({
        ...this.publicRound(r, null),
        bets: r._count.bets,
        players: r._count.bets,
        wagered: credits(byRound.get(r.id)?.stake),
        paidOut: credits(byRound.get(r.id)?.payout),
      })),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      currency: DEMO.currency,
      isDemo: true,
    };
  }

  /**
   * Public statistics of crashed rounds in the last 24 h / 7 d / 30 d (CR-05): count, median, share reaching 2.00×,
   * highest crash and the crash-point distribution next to the published expectation P(crash ≥ m) = 0.99 ÷ m.
   * Read-only aggregates — nothing here can influence a round.
   */
  async stats(period: CrashStatsPeriod, now: Date = this.clock.now()) {
    const from = new Date(now.getTime() - CRASH_STATS_PERIOD_MS[period]);
    const [agg] = await this.prisma.$queryRaw<
      {
        rounds: bigint;
        median: Prisma.Decimal | null;
        reach2: bigint;
        b1: bigint;
        b2: bigint;
        b3: bigint;
        b4: bigint;
        b5: bigint;
        b6: bigint;
      }[]
    >`
      SELECT count(*)::bigint AS rounds,
             percentile_disc(0.5) WITHIN GROUP (ORDER BY crash_point) AS median,
             count(*) FILTER (WHERE crash_point >= 2)::bigint AS reach2,
             count(*) FILTER (WHERE crash_point < 1.5)::bigint AS b1,
             count(*) FILTER (WHERE crash_point >= 1.5 AND crash_point < 2)::bigint AS b2,
             count(*) FILTER (WHERE crash_point >= 2 AND crash_point < 5)::bigint AS b3,
             count(*) FILTER (WHERE crash_point >= 5 AND crash_point < 10)::bigint AS b4,
             count(*) FILTER (WHERE crash_point >= 10 AND crash_point < 100)::bigint AS b5,
             count(*) FILTER (WHERE crash_point >= 100)::bigint AS b6
        FROM crash_rounds
       WHERE status = 'crashed' AND crashed_at >= ${utcTs(from)}`;
    const top = await this.prisma.crashRound.findFirst({
      where: { status: 'crashed', crashedAt: { gte: from } },
      orderBy: [{ crashPoint: 'desc' }, { number: 'desc' }],
      select: { number: true, crashPoint: true },
    });
    const rounds = Number(agg?.rounds ?? 0n);
    const share = (n: bigint | undefined) =>
      rounds ? money(Number(n ?? 0n)).div(rounds).times(100).toFixed(2) : '0.00';
    const counts = [agg?.b1, agg?.b2, agg?.b3, agg?.b4, agg?.b5, agg?.b6];
    return {
      period,
      from: from.toISOString(),
      to: now.toISOString(),
      rounds,
      median: agg?.median ? money(agg.median.toFixed()).toFixed(2) : null,
      expectedMedian: '1.98',
      reach2: { share: share(agg?.reach2), expected: '49.50' },
      highest: top?.crashPoint
        ? { crashPoint: money(top.crashPoint.toFixed()).toFixed(2), number: top.number, ref: `CR-${top.number}` }
        : null,
      buckets: CRASH_STATS_BUCKETS.map((b, i) => ({
        ...b,
        count: Number(counts[i] ?? 0n),
        share: share(counts[i]),
      })),
      houseEdgePercent: crash.CRASH_RULES.houseEdgePercent,
      isDemo: true,
    };
  }

  async roundByNumber(number: number) {
    const r = await this.prisma.crashRound.findUnique({ where: { number } });
    if (!r) throw notFound('Round');
    return r;
  }

  /** Public verification of a crashed round: seed → commitment → chain commitment, and the crash point. */
  async verify(number: number) {
    const r = await this.roundByNumber(number);
    const chain = await this.prisma.crashChain.findUniqueOrThrow({ where: { id: r.chainId } });
    const base = {
      round: this.publicRound(r, null),
      chain: {
        commitment: chain.commitment,
        salt: chain.salt,
        length: chain.length,
        index: r.chainIndex,
      },
      formula:
        'stream = HMAC-SHA256(key = round seed, message = `${salt}:0:${cursor}`); instant crash when uniformInt(0, 99) = 0; otherwise crash = floor(100·2^52 / (2^52 − H)) / 100 with H = next 52 bits, capped at 1,000.00×',
      library: '@gp/shared/fair → crash.crashPointOf(seed, salt)',
      isDemo: true,
    };
    if (r.status !== 'crashed' || !r.seed) {
      return { ...base, revealed: false, message: 'The seed is revealed when the round crashes.' };
    }
    const recomputed = crash.crashPointOf(r.seed, chain.salt);
    return {
      ...base,
      revealed: true,
      seed: r.seed,
      commitmentValid: crash.crashCommitment(r.seed) === r.commitment,
      chainValid: crash.verifyChainSeed(r.seed, r.chainIndex, chain.commitment),
      recomputed,
      matches: recomputed.crashPoint === money(r.crashPoint!.toFixed()).toFixed(2),
    };
  }

  /**
   * My crash bets (newest first) + a summary over the same filters (additive: `from`, `result`, `outcome`): bets, wagered, returned, net,
   * wins, losses, `outcomes` and the best cash-out multiplier. DEMO credits only.
   *
   * A result is classified by NET, like every other game (verify5 games#1): a cash-out at 1.00x pays exactly the stake — "Bet back", net
   * 0.00 — and is NOT a win; `wins` counts cash-outs that paid MORE than the stake, `losses` the bets that crashed, and `outcomes` splits
   * every settled bet into win · lose · push. (The engine's multiplier and payouts are unchanged.)
   */
  async myBets(
    userId: string,
    page: number,
    pageSize: number,
    filters: { from?: Date; result?: 'win' | 'lose'; outcome?: string } = {},
  ) {
    const stakeCol = this.prisma.crashBet.fields.stake;
    const winWhere: Prisma.CrashBetWhereInput = { status: 'cashed_out', payout: { gt: stakeCol } };
    const pushWhere: Prisma.CrashBetWhereInput = { status: 'cashed_out', payout: { equals: stakeCol } };
    const loseWhere: Prisma.CrashBetWhereInput = { status: 'lost' };
    const wanted = filters.outcome === 'win' || filters.outcome === 'lose' || filters.outcome === 'push' ? filters.outcome : filters.result;
    const where: Prisma.CrashBetWhereInput = {
      userId,
      ...(filters.from ? { createdAt: { gte: filters.from } } : {}),
      ...(wanted === 'win' ? winWhere : wanted === 'lose' ? loseWhere : wanted === 'push' ? pushWhere : {}),
    };
    const [rows, total, sums, wins, losses, pushes, best] = await Promise.all([
      this.prisma.crashBet.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { round: true },
      }),
      this.prisma.crashBet.count({ where }),
      this.prisma.crashBet.aggregate({ where, _sum: { stake: true, payout: true } }),
      this.prisma.crashBet.count({ where: { AND: [where, winWhere] } }),
      this.prisma.crashBet.count({ where: { AND: [where, loseWhere] } }),
      this.prisma.crashBet.count({ where: { AND: [where, pushWhere] } }),
      this.prisma.crashBet.aggregate({ where, _max: { cashOutMultiplier: true } }),
    ]);
    const wagered = credits(sums._sum.stake);
    const returned = credits(sums._sum.payout);
    return {
      items: rows.map((b) => this.myBet(b, b.round)),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      summary: {
        bets: total,
        wagered,
        returned,
        net: credits(money(returned).minus(money(wagered)).toFixed()),
        wins,
        losses,
        /** Settled bets by net result: cashed out above the stake · crashed · cashed out at exactly the stake (a bet back). */
        outcomes: { win: wins, lose: losses, push: pushes },
        bestCashOut: best._max.cashOutMultiplier
          ? money(best._max.cashOutMultiplier.toFixed()).toFixed(2)
          : null,
      },
      currency: DEMO.currency,
      isDemo: true,
    };
  }

  /** My bet in the live round (reconnect). */
  async myCurrentBet(userId: string) {
    const live = await this.prisma.crashRound.findFirst({ where: { status: { not: 'crashed' } } });
    if (!live) return { bet: null };
    const bet = await this.prisma.crashBet.findUnique({
      where: { roundId_userId: { roundId: live.id, userId } },
    });
    return { bet: bet ? this.myBet(bet, live) : null };
  }
}
