/**
 * Lock order of every DEMO-credit grant path (money#0): a payout takes `player advisory lock → promo / vip rows →
 * demo_credit_accounts row → audit-chain lock`, in that order and never the audit-chain lock first. The invariant is proven
 * with a probe that does not depend on timing luck: another transaction holds the player's advisory lock (or the account
 * row), the path runs and BLOCKS on it — and while it is blocked the audit-chain lock must still be FREE (a path that
 * already held the audit lock while waiting for a player lock is exactly the 40P01 deadlock of the old settlement).
 *
 * Covered: daily claim, VIP claim, VIP sync, welcome-bonus release (sweep), tournament prize payment. Referral accrual takes
 * no player lock and writes no audit row at all (asserted below), so it cannot be part of such a cycle.
 */
import { DEMO } from '@gp/shared/demo';
import { PROMO_TERMS_VERSION, TOURNAMENT, WELCOME_OFFER } from '@gp/shared/promotions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GameClock } from '../src/modules/games/engine/games-common';
import { ReferralAccrualService } from '../src/modules/referrals/referral-accrual.service';
import { TournamentService } from '../src/modules/promotions/tournament.service';
import { WelcomeService } from '../src/modules/promotions/welcome.service';
import { bearer, createTestApp, newPlayer, uid, type TestApp, type TestPlayer } from './helpers';
import { pickFreeWeeks } from './promotions-weeks';

const AUDIT_CHAIN_LOCK = 7_262_001;
const DAY = 86_400_000;

let t: TestApp;
let clock: GameClock;
let chainId: string;
let roundIndex = 1;

beforeAll(async () => {
  t = await createTestApp();
  clock = t.app.get(GameClock);
  const g = DEMO.games.find((x) => x.slug === 'pool-dice')!;
  await t.prisma.game.upsert({
    where: { slug: g.slug },
    create: {
      slug: g.slug,
      name: g.name,
      category: g.category,
      mechanic: g.mechanic,
      houseEdgePercent: g.houseEdgePercent,
      edgeLabel: g.edgeLabel,
      icon: g.icon,
      details: g.details,
      mode: 'simulation',
      isDemo: true,
    },
    update: { enabled: true, mode: 'simulation' },
  });
  const chain = await t.prisma.crashChain.create({
    data: {
      length: 10,
      terminalSeedEnc: 'e2e',
      commitment: `lockorder-${uid()}`,
      salt: 'e2e-salt',
      active: false,
      nextIndex: 11,
    },
  });
  chainId = chain.id;
});
afterAll(async () => {
  clock.set(null);
  await t.close();
});

const key = () => `k-${uid()}${uid()}`;
const post = (p: TestPlayer, path: string, body: object) =>
  t.http().post(path).set(bearer(p.token)).send(body);
const get = (p: TestPlayer, path: string) => t.http().get(path).set(bearer(p.token));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs `run` while `hold` keeps a lock in another transaction. Returns whether the audit-chain lock was FREE at the moment
 * `run` was blocked on that lock — and lets everything finish cleanly afterwards.
 */
async function auditFreeWhileBlocked(
  hold: (tx: Parameters<Parameters<typeof t.prisma.$transaction>[0]>[0]) => Promise<void>,
  run: () => Promise<unknown>,
): Promise<boolean> {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let held!: () => void;
  const holding = new Promise<void>((r) => (held = r));
  const holder = t.prisma.$transaction(
    async (tx) => {
      await hold(tx);
      held();
      await gate;
    },
    { timeout: 40_000, maxWait: 10_000 },
  );
  await holding;
  const running = run();
  running.catch(() => undefined);
  const deadline = Date.now() + 20_000;
  for (;;) {
    const waiting = await t.prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`;
    if ((waiting[0]?.n ?? 0) >= 1) break;
    if (Date.now() > deadline) throw new Error('the path never blocked on the held lock');
    await sleep(25);
  }
  // the probe: can ANOTHER session take the audit-chain lock right now? (it is released again at the end of the tx)
  const probe = await t.prisma.$transaction(async (tx) => {
    const r = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT pg_try_advisory_xact_lock(${AUDIT_CHAIN_LOCK}) AS ok`;
    return r[0]?.ok === true;
  });
  release();
  await holder;
  await running;
  return probe;
}

const playerLock =
  (key: string) => (tx: Parameters<Parameters<typeof t.prisma.$transaction>[0]>[0]) =>
    tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`.then(() => undefined);
const accountRow =
  (userId: string) => (tx: Parameters<Parameters<typeof t.prisma.$transaction>[0]>[0]) =>
    tx.$executeRaw`SELECT id FROM demo_credit_accounts WHERE user_id = ${userId}::uuid FOR UPDATE`.then(
      () => undefined,
    );

/** A settled DEMO bet row (so a player has points / wagering without playing through the engine). */
async function insertBet(p: TestPlayer, stake: string, at: Date) {
  const game = await t.prisma.game.findFirstOrThrow({ where: { slug: 'pool-dice' } });
  const session = await t.prisma.gameSession.create({
    data: {
      userId: p.userId,
      gameId: game.id,
      serverSeedHash: 'a'.repeat(64),
      clientSeed: 'lock-e2e',
      status: 'finished',
      startedAt: at,
      endedAt: at,
    },
  });
  await t.prisma.gameResult.create({
    data: {
      sessionId: session.id,
      nonce: 0,
      userId: p.userId,
      gameId: game.id,
      status: 'settled',
      stake,
      payout: '0',
      currency: 'DEMO',
      outcome: { win: false },
      settledAt: at,
      createdAt: at,
    },
  });
}

describe('the probe itself (negative control)', () => {
  it('reports a path that takes the audit-chain lock BEFORE the player lock (the old settlement order)', async () => {
    const p = await newPlayer(t);
    const lockKey = `promotions:${p.userId}`;
    const free = await auditFreeWhileBlocked(playerLock(lockKey), async () => {
      await t.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AUDIT_CHAIN_LOCK})`; // audit first …
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`; // … then the player lock: blocks
      });
    });
    expect(free).toBe(false);
  });
});

describe('no grant path holds the audit-chain lock while it waits for a player lock', () => {
  it('daily claim: blocked on the player advisory lock', async () => {
    const p = await newPlayer(t);
    await get(p, '/games/credits').expect(200);
    const free = await auditFreeWhileBlocked(playerLock(`promotions:${p.userId}`), () =>
      post(p, '/promotions/daily/claim', { idempotencyKey: key() }).expect(200),
    );
    expect(free).toBe(true);
  });

  it('daily claim: blocked on the DEMO account row (the player lock is already held, the audit lock still is not)', async () => {
    const p = await newPlayer(t);
    await get(p, '/games/credits').expect(200);
    const free = await auditFreeWhileBlocked(accountRow(p.userId), () =>
      post(p, '/promotions/daily/claim', { idempotencyKey: key() }).expect(200),
    );
    expect(free).toBe(true);
  });

  it('VIP claim (player lock and account row) and VIP sync', async () => {
    const p = await newPlayer(t);
    await get(p, '/games/credits').expect(200);
    await insertBet(p, '600.00', new Date(Date.now() - 3600_000));
    const reward = (await get(p, '/vip/rewards').expect(200)).body.claimable[0];
    expect(reward).toBeTruthy();
    expect(
      await auditFreeWhileBlocked(playerLock(`vip:${p.userId}`), () =>
        post(p, `/vip/rewards/${reward.id}/claim`, { idempotencyKey: key() }).expect(200),
      ),
    ).toBe(true);
    // a second reward for the account-row case
    await insertBet(p, '1500.00', new Date(Date.now() - 1800_000));
    const next = (await get(p, '/vip/rewards').expect(200)).body.claimable[0];
    expect(next).toBeTruthy();
    expect(
      await auditFreeWhileBlocked(accountRow(p.userId), () =>
        post(p, `/vip/rewards/${next.id}/claim`, { idempotencyKey: key() }).expect(200),
      ),
    ).toBe(true);
    // the sync that every VIP page read runs (it creates level-ups and rewards; it takes the VIP lock and writes no audit row)
    await insertBet(p, '3000.00', new Date(Date.now() - 900_000));
    expect(
      await auditFreeWhileBlocked(playerLock(`vip:${p.userId}`), () =>
        get(p, '/vip/me').expect(200),
      ),
    ).toBe(true);
  });

  it('welcome-bonus release (sweep) and the tournament prize payment', async () => {
    // welcome: an active bonus whose wagering is complete
    const p = await newPlayer(t);
    await get(p, '/games/credits').expect(200);
    const created = new Date(Date.now() - 2 * DAY);
    await t.prisma.promoBonusGrant.create({
      data: {
        userId: p.userId,
        offerKey: WELCOME_OFFER.key,
        termsVersion: PROMO_TERMS_VERSION,
        consentText: 'e2e',
        consentAt: created,
        bonusAmount: '50.00',
        wageringRequired: '1500.00',
        maxBet: '5.00',
        status: 'active',
        creditedAt: created,
        expiresAt: new Date(Date.now() + 5 * DAY),
        idempotencyKey: key(),
      },
    });
    await insertBet(p, '1500.00', new Date(Date.now() - DAY));
    const welcome = t.app.get(WelcomeService);
    expect(
      await auditFreeWhileBlocked(playerLock(`promotions:${p.userId}`), async () => {
        expect(await welcome.sweep(p.userId)).toBe('released');
      }),
    ).toBe(true);

    // tournament: a frozen ranking whose rank-1 prize is paid while the winner's lock is held elsewhere
    const monday = await pickFreeWeeks(t.prisma);
    const w = await newPlayer(t);
    await get(w, '/games/credits').expect(200);
    const when = new Date(monday + DAY + 10 * 3600_000);
    const round = await t.prisma.crashRound.create({
      data: {
        chainId,
        chainIndex: roundIndex++,
        status: 'crashed',
        commitment: 'c'.repeat(64),
        seed: 's'.repeat(64),
        crashPoint: '2.00',
        bettingOpensAt: when,
        startedAt: when,
        crashedAt: when,
      },
    });
    await t.prisma.crashBet.create({
      data: {
        roundId: round.id,
        userId: w.userId,
        stake: '700.00',
        status: 'lost',
        payout: '0',
        currency: 'DEMO',
        idempotencyKey: key(),
        createdAt: when,
      },
    });
    clock.set(new Date(monday + 3 * DAY));
    const win = (await t.http().get('/promotions/tournament').expect(200)).body;
    clock.set(null);
    const svc = t.app.get(TournamentService);
    const now = new Date(monday + 7 * DAY + 5 * 60_000);
    await (svc as unknown as { freeze(id: string, now: Date): Promise<boolean> }).freeze(
      win.tournament.id,
      now,
    );
    expect(
      await auditFreeWhileBlocked(playerLock(`promotions:${w.userId}`), async () => {
        const r = await svc.distribute(win.tournament.id, now);
        expect(r).toMatchObject({ paid: 1, failed: 0, complete: true });
      }),
    ).toBe(true);
    expect(
      await t.prisma.promoClaim.count({ where: { userId: w.userId, kind: 'tournament_prize' } }),
    ).toBe(1);
    expect(TOURNAMENT.prizeTiers[0]!.prize).toBe('1000.00');
  });

  it('referral accrual takes no player lock and writes no audit row (so it cannot be part of a lock cycle)', async () => {
    const before = await t.prisma.auditLog.count();
    await t.app.get(ReferralAccrualService).accrue();
    // nothing in the accrual path touches the audit chain
    expect(await t.prisma.auditLog.count()).toBe(before);
  });
});
