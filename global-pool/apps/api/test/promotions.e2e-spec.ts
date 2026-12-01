/**
 * promotions (PROMO-01…05): daily rewards + missions, rakeback + cashback, weekly tournament and the welcome-offer
 * bonus balance — all paid in DEMO credits (no cash value). Proves: the idempotent grant, one claim per UTC day,
 * claims refused during a break / in a restricted region, progress computed from REAL settled bets, one published
 * rate for everyone, the tournament settlement paying once from the ranking, the immutable result rows, explicit
 * (unticked) welcome consent with max bet / wagering / release / forfeit / expiry — and that none of it ever touches
 * the USDT ledger or exposes an admin path that edits a result, prize or balance.
 */
import { publicName } from '@gp/shared/community';
import { DEMO } from '@gp/shared/demo';
import { FAIR_GAME_SLUGS } from '@gp/shared/fair';
import {
  PROMO_TERMS_VERSION,
  TOURNAMENT,
  WELCOME_OFFER,
  rakebackOf,
  welcomeConsent,
} from '@gp/shared/promotions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GameClock } from '../src/modules/games/engine/games-common';
import { TournamentService } from '../src/modules/promotions/tournament.service';
import { WelcomeService } from '../src/modules/promotions/welcome.service';
import {
  bearer,
  createAdmin,
  createTestApp,
  newPlayer,
  uid,
  type TestApp,
  type TestPlayer,
} from './helpers';
import { pickFreeWeeks } from './promotions-weeks';

let t: TestApp;
let clock: GameClock;
let chainId: string;
let roundIndex = 1;

async function ensureGames() {
  for (const g of DEMO.games.filter((x) => (FAIR_GAME_SLUGS as string[]).includes(x.slug))) {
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
  }
}

beforeAll(async () => {
  t = await createTestApp();
  clock = t.app.get(GameClock);
  await ensureGames();
  const chain = await t.prisma.crashChain.create({
    // INACTIVE and exhausted: the live Orbit Rush engine (and the other e2e files sharing this database) never use it
    data: {
      length: 10,
      terminalSeedEnc: 'e2e',
      commitment: `promo-${uid()}`,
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
const put = (p: TestPlayer, path: string, body: object) =>
  t.http().put(path).set(bearer(p.token)).send(body);
const balanceOf = async (p: TestPlayer) =>
  (await get(p, '/games/credits').expect(200)).body.balance as string;
const usdtFootprint = async (p: TestPlayer) => ({
  ledgerAccounts: await t.prisma.ledgerAccount.count({ where: { userId: p.userId } }),
  ledgerEntries: await t.prisma.ledgerEntry.count({ where: { userId: p.userId } }),
  transactions: await t.prisma.transaction.count({ where: { userId: p.userId } }),
});

/** A settled DEMO bet row exactly as the engine writes it (used to time-travel; the engine itself places the rest). */
async function insertBet(p: TestPlayer, slug: string, stake: string, payout: string, at: Date) {
  const game = await t.prisma.game.findUniqueOrThrow({ where: { slug } });
  const session = await t.prisma.gameSession.create({
    data: {
      userId: p.userId,
      gameId: game.id,
      serverSeedHash: 'a'.repeat(64),
      clientSeed: 'promo-e2e',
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
      payout,
      currency: 'DEMO',
      outcome: { win: Number(payout) > Number(stake) },
      settledAt: at,
      createdAt: at,
    },
  });
}

/** A settled Orbit Rush bet in its own crashed round. */
async function insertCrashBet(
  p: TestPlayer,
  stake: string,
  at: Date,
  status: 'lost' | 'cashed_out' | 'active' = 'lost',
) {
  const round = await t.prisma.crashRound.create({
    data: {
      chainId,
      chainIndex: roundIndex++,
      status: 'crashed',
      commitment: 'c'.repeat(64),
      seed: 's'.repeat(64),
      crashPoint: '2.00',
      bettingOpensAt: at,
      startedAt: at,
      crashedAt: at,
    },
  });
  await t.prisma.crashBet.create({
    data: {
      roundId: round.id,
      userId: p.userId,
      stake,
      status,
      payout: status === 'cashed_out' ? stake : '0',
      cashedOutAt: status === 'cashed_out' ? at : null,
      currency: 'DEMO',
      idempotencyKey: key(),
      createdAt: at,
    },
  });
}

const dice = (p: TestPlayer, stake: string) =>
  post(p, '/games/pool-dice/bets', {
    stake,
    params: { target: '50.50', condition: 'over' },
    idempotencyKey: key(),
  });

describe('DEMO credits grant (the only way a promotion pays)', () => {
  it('is idempotent, audited, kind `grant`, and never touches the USDT ledger', async () => {
    const p = await newPlayer(t);
    const before = await usdtFootprint(p);
    const start = await balanceOf(p);
    expect(start).toBe('1000.00');
    const k = key();
    const first = await post(p, '/promotions/daily/claim', { idempotencyKey: k }).expect(200);
    expect(first.body).toMatchObject({ replayed: false, claim: { kind: 'daily_reward' } });
    expect(first.body.playBalance).toBe('1000.50');
    const again = await post(p, '/promotions/daily/claim', { idempotencyKey: k }).expect(200);
    expect(again.body).toMatchObject({ replayed: true });
    expect(again.body.claim.id).toBe(first.body.claim.id);
    expect(await balanceOf(p)).toBe('1000.50');
    const entries = await t.prisma.demoCreditEntry.findMany({
      where: { userId: p.userId, kind: 'grant' },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]!.gameSlug).toBe('promo:daily_reward');
    expect(entries[0]!.grantKey).toContain(`daily:${p.userId}`);
    const audit = await t.prisma.auditLog.findFirst({
      where: { action: 'user.promotions.credits_granted', targetId: entries[0]!.accountId },
      orderBy: { seq: 'desc' },
    });
    expect(audit?.metadata).toMatchObject({
      reason: 'daily_reward',
      currency: 'DEMO',
      cashValue: false,
      userId: p.userId,
    });
    expect(await usdtFootprint(p)).toEqual(before);
    // a grant is never counted as a payout of play (loss limits / session stats)
    const credits = await get(p, '/games/credits').expect(200);
    expect(credits.body.session.today.returned).toBe('0.00');
  });

  it('the claim ledger rows are append-only (UPDATE is rejected by the database)', async () => {
    const p = await newPlayer(t);
    const r = await post(p, '/promotions/daily/claim', { idempotencyKey: key() }).expect(200);
    await expect(
      t.prisma.promoClaim.update({ where: { id: r.body.claim.id }, data: { amount: '999' } }),
    ).rejects.toThrow();
  });

  it('there is no admin path that edits a ranking, a prize or a balance', async () => {
    for (const [method, path] of [
      ['patch', '/admin/promotions/1'],
      ['post', '/admin/promotions/grant'],
      ['post', '/admin/tournaments/1/winner'],
      ['put', '/admin/promotions/tournament/prizes'],
      ['post', '/promotions/grant'],
      ['post', '/promotions/tournament/settle'],
      ['patch', '/promotions/tournament/results/1'],
    ] as const) {
      const res = await t.http()[method](path).send({});
      expect([401, 404], `${method} ${path}`).toContain(res.status);
    }
  });
});

describe('daily reward — once per UTC day, 7-day streak, the reset time is the server time', () => {
  const at = (iso: string) => clock.set(new Date(iso));
  afterAll(() => clock.set(null));

  it('claims day 1…7, then a new cycle; a missed day restarts at day 1', async () => {
    const p = await newPlayer(t);
    at('2026-12-01T09:00:00Z');
    let v = (await get(p, '/promotions/daily').expect(200)).body;
    expect(v).toMatchObject({
      currency: 'DEMO',
      cashValue: false,
      serverTime: '2026-12-01T09:00:00.000Z',
      daily: {
        day: 1,
        amount: '0.50',
        claimedToday: false,
        claimable: true,
        resetsAt: '2026-12-02T00:00:00.000Z',
        resetTimeUtc: '00:00',
      },
    });
    expect(v.daily.calendar.map((d: { status: string }) => d.status)).toEqual([
      'today',
      'locked',
      'locked',
      'locked',
      'locked',
      'locked',
      'locked',
    ]);
    const amounts = ['0.50', '0.75', '1.00', '1.50', '2.00', '3.00', '5.00'];
    for (let i = 0; i < 7; i++) {
      at(`2026-12-0${i + 1}T09:00:00Z`);
      const res = await post(p, '/promotions/daily/claim', { idempotencyKey: key() }).expect(200);
      expect(res.body.claim.amount).toBe(amounts[i]);
      // a second claim on the same UTC day is refused (a different key is a new attempt, not a replay)
      const dup = await post(p, '/promotions/daily/claim', { idempotencyKey: key() }).expect(409);
      expect(dup.body.error.details).toMatchObject({
        reason: 'ALREADY_CLAIMED',
        nextClaimAt: `2026-12-0${i + 2}T00:00:00.000Z`,
      });
    }
    // day 8 starts a new cycle at day 1
    at('2026-12-08T00:00:00Z');
    v = (await get(p, '/promotions/daily').expect(200)).body;
    expect(v.daily).toMatchObject({ day: 1, claimedToday: false, streakLength: 7 });
    expect(
      (await post(p, '/promotions/daily/claim', { idempotencyKey: key() }).expect(200)).body.claim
        .amount,
    ).toBe('0.50');
    // 23:59:59 is still the same day; a missed day (09 skipped) restarts at day 1
    at('2026-12-08T23:59:59Z');
    expect((await get(p, '/promotions/daily')).body.daily.claimedToday).toBe(true);
    at('2026-12-10T12:00:00Z');
    expect((await get(p, '/promotions/daily')).body.daily).toMatchObject({
      day: 1,
      streakLength: 0,
    });
    expect(
      (await post(p, '/promotions/daily/claim', { idempotencyKey: key() }).expect(200)).body.claim
        .amount,
    ).toBe('0.50');
    // 7 days × (13.75 total) + 0.50 + 0.50 credited as DEMO grants
    clock.set(null);
    expect(await balanceOf(p)).toBe('1014.75');
  });

  it('parallel claims with different keys pay exactly once', async () => {
    const p = await newPlayer(t);
    at('2026-12-15T10:00:00Z');
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        post(p, '/promotions/daily/claim', { idempotencyKey: key() }),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(5);
    clock.set(null);
    expect(await balanceOf(p)).toBe('1000.50');
    expect(
      await t.prisma.promoClaim.count({ where: { userId: p.userId, kind: 'daily_reward' } }),
    ).toBe(1);
  });

  it('needs an idempotency key and a signed-in player', async () => {
    const p = await newPlayer(t);
    await post(p, '/promotions/daily/claim', {}).expect(400);
    await t.http().post('/promotions/daily/claim').send({ idempotencyKey: key() }).expect(401);
    await t.http().get('/promotions/summary').expect(401);
  });
});

describe('claims are refused for break / self-excluded players and restricted regions (server-side)', () => {
  it('a break blocks every claim route with 403 SELF_EXCLUDED and the pages say why', async () => {
    const p = await newPlayer(t);
    await post(p, '/responsible-gaming/cooling-off', { duration: '24h', confirm: true }).expect(
      200,
    );
    for (const [path, body] of [
      ['/promotions/daily/claim', {}],
      ['/promotions/missions/claim', { missionKey: 'orbit-rush-rounds-50' }],
      ['/promotions/rakeback/claim', {}],
      ['/promotions/cashback/claim', { week: '2026-11-23' }],
      ['/promotions/tournament/claim', {}],
      ['/promotions/welcome/opt-in', { accepted: true, termsVersion: PROMO_TERMS_VERSION }],
    ] as const) {
      const res = await post(p, path, { ...body, idempotencyKey: key() }).expect(403);
      expect(res.body.error.code, path).toBe('SELF_EXCLUDED');
    }
    const daily = await get(p, '/promotions/daily').expect(200);
    expect(daily.body.eligibility).toMatchObject({
      canClaim: false,
      blocked: { reason: 'cooling_off' },
    });
    expect(daily.body.daily.claimable).toBe(false);
    expect((await get(p, '/promotions/welcome').expect(200)).body).toMatchObject({
      canOptIn: false,
      optInBlocked: { reason: 'cooling_off' },
    });
    expect(await t.prisma.promoClaim.count({ where: { userId: p.userId } })).toBe(0);
    expect(await balanceOf(p)).toBe('1000.00');
  });

  it('a restricted country of residence blocks claims (451) and the page shows the region state', async () => {
    const p = await newPlayer(t);
    await t.prisma.userProfile.update({ where: { userId: p.userId }, data: { country: 'US' } });
    const res = await post(p, '/promotions/daily/claim', { idempotencyKey: key() }).expect(451);
    expect(res.body.error.code).toBe('GEO_RESTRICTED');
    await post(p, '/promotions/rakeback/claim', { idempotencyKey: key() }).expect(451);
    expect((await get(p, '/promotions/daily').expect(200)).body.eligibility).toMatchObject({
      canClaim: false,
      blocked: { reason: 'region' },
    });
  });

  it('a gaming hold blocks claims; reading the pages stays open', async () => {
    const p = await newPlayer(t);
    const admin = await createAdmin(t, 'compliance');
    await t.prisma.userRestriction.create({
      data: {
        userId: p.userId,
        type: 'gaming_blocked',
        reason: 'e2e',
        appliedByAdminId: admin.id,
      },
    });
    await post(p, '/promotions/daily/claim', { idempotencyKey: key() }).expect(403);
    expect((await get(p, '/promotions/daily').expect(200)).body.eligibility.blocked.reason).toBe(
      'gaming_blocked',
    );
  });
});

describe('missions — progress comes from the real settled bets; claim once per week', () => {
  it('Pool Dice wager mission: real engine bets → progress → claim (idempotent)', async () => {
    const p = await newPlayer(t);
    const start = (await get(p, '/promotions/daily').expect(200)).body.missions.items as {
      key: string;
      status: string;
    }[];
    expect(start.map((m) => m.status)).toEqual(['in_progress', 'in_progress', 'in_progress']);
    const early = await post(p, '/promotions/missions/claim', {
      missionKey: 'pool-dice-wager-100',
      idempotencyKey: key(),
    }).expect(409);
    expect(early.body.error.details.reason).toBe('NOT_COMPLETE');
    for (let i = 0; i < 10; i++) await dice(p, '10.00').expect(201);
    const m = (await get(p, '/promotions/daily')).body.missions;
    const item = m.items.find((x: { key: string }) => x.key === 'pool-dice-wager-100');
    expect(item).toMatchObject({
      status: 'ready',
      reward: '1.50',
      progress: { value: '100.00', target: '100.00', percent: 100, complete: true },
    });
    expect(m.readyCount).toBe(1);
    const before = await balanceOf(p);
    const k = key();
    const claim = await post(p, '/promotions/missions/claim', {
      missionKey: 'pool-dice-wager-100',
      idempotencyKey: k,
    }).expect(200);
    expect(claim.body.claim).toMatchObject({ kind: 'mission', amount: '1.50' });
    expect((await balanceOf(p)) === before).toBe(false);
    const replay = await post(p, '/promotions/missions/claim', {
      missionKey: 'pool-dice-wager-100',
      idempotencyKey: k,
    }).expect(200);
    expect(replay.body.replayed).toBe(true);
    const dup = await post(p, '/promotions/missions/claim', {
      missionKey: 'pool-dice-wager-100',
      idempotencyKey: key(),
    }).expect(409);
    expect(dup.body.error.details.reason).toBe('ALREADY_CLAIMED');
    expect(
      (await get(p, '/promotions/daily')).body.missions.items.find(
        (x: { key: string }) => x.key === 'pool-dice-wager-100',
      ).status,
    ).toBe('claimed');
    await post(p, '/promotions/missions/claim', {
      missionKey: 'nope',
      idempotencyKey: key(),
    }).expect(404);
  });

  it('round-count missions count only SETTLED rounds of that game (Twenty-One, Orbit Rush)', async () => {
    const p = await newPlayer(t);
    // a long-past week: the synthetic rounds stay out of every "last 24 h / 7 d / 30 d" Orbit Rush statistic
    const now = new Date('2021-03-10T11:00:00Z');
    clock.set(new Date('2021-03-10T12:00:00Z'));
    for (let i = 0; i < 19; i++) await insertBet(p, 'twenty-one', '2.00', '0', now);
    for (let i = 0; i < 50; i++) await insertCrashBet(p, '1.00', now);
    await insertCrashBet(p, '1.00', now, 'active'); // an open bet is not settled → not counted
    const items = (await get(p, '/promotions/daily')).body.missions.items as {
      key: string;
      status: string;
      progress: { value: string };
    }[];
    expect(items.find((m) => m.key === 'twenty-one-hands-20')).toMatchObject({
      status: 'in_progress',
      progress: { value: '19' },
    });
    expect(items.find((m) => m.key === 'orbit-rush-rounds-50')).toMatchObject({
      status: 'ready',
      progress: { value: '50' },
    });
    await insertBet(p, 'twenty-one', '2.00', '4.00', now);
    expect(
      (await get(p, '/promotions/daily')).body.missions.items.find(
        (m: { key: string }) => m.key === 'twenty-one-hands-20',
      ).status,
    ).toBe('ready');
    clock.set(null);
  });
});

describe('rakeback — 5 % of the published house edge on settled wagers; one rate for everyone', () => {
  it('claimable = Σ wagered × edge × 5 %, claimed once per window, then accrues again', async () => {
    const a = await newPlayer(t);
    const b = await newPlayer(t);
    for (const p of [a, b]) {
      for (let i = 0; i < 4; i++) await dice(p, '50.00').expect(201);
    }
    const expected = rakebackOf([{ slug: 'pool-dice', wagered: '200.00' }]);
    expect(expected.amount).toBe('0.10'); // 200 × 1.00 % × 5 %
    const va = (await get(a, '/promotions/rakeback').expect(200)).body;
    const vb = (await get(b, '/promotions/rakeback').expect(200)).body;
    expect(va.rakeback).toMatchObject({
      sharePercent: '5',
      claimable: '0.10',
      totalWagered: '200.00',
      totalEdge: '2.00',
      canClaim: true,
    });
    expect(va.rakeback.lines).toEqual([
      {
        slug: 'pool-dice',
        name: 'Pool Dice',
        wagered: '200.00',
        edgePercent: '1.00',
        edgeAmount: '2.00',
      },
    ]);
    // the same bets earn the same rakeback for every player (no per-user rate)
    expect(vb.rakeback.claimable).toBe(va.rakeback.claimable);

    const before = await balanceOf(a);
    const k = key();
    const claim = await post(a, '/promotions/rakeback/claim', { idempotencyKey: k }).expect(200);
    expect(claim.body.claim).toMatchObject({ kind: 'rakeback', amount: '0.10' });
    expect(await balanceOf(a)).not.toBe(before);
    expect(
      (await post(a, '/promotions/rakeback/claim', { idempotencyKey: k }).expect(200)).body
        .replayed,
    ).toBe(true);
    const none = await post(a, '/promotions/rakeback/claim', { idempotencyKey: key() }).expect(409);
    expect(none.body.error.details.reason).toBe('NOTHING_TO_CLAIM');
    // new bets accrue into a NEW window
    const after = (await get(a, '/promotions/rakeback')).body.rakeback;
    expect(after.claimable).toBe('0.00');
    expect(after.lastClaim).toMatchObject({ amount: '0.10' });
    await dice(a, '100.00').expect(201);
    expect((await get(a, '/promotions/rakeback')).body.rakeback.claimable).toBe('0.05');
  });

  it('parallel claims pay once', async () => {
    const p = await newPlayer(t);
    for (let i = 0; i < 4; i++) await dice(p, '100.00').expect(201);
    const res = await Promise.all(
      Array.from({ length: 5 }, () =>
        post(p, '/promotions/rakeback/claim', { idempotencyKey: key() }),
      ),
    );
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await t.prisma.promoClaim.count({ where: { userId: p.userId, kind: 'rakeback' } })).toBe(
      1,
    );
  });

  it('a player with no bets has nothing to claim', async () => {
    const p = await newPlayer(t);
    const v = (await get(p, '/promotions/rakeback').expect(200)).body;
    expect(v.rakeback).toMatchObject({
      claimable: '0.00',
      canClaim: false,
      lines: [],
      since: null,
    });
    await post(p, '/promotions/rakeback/claim', { idempotencyKey: key() }).expect(409);
  });
});

describe('weekly cashback — 10 % of net losses, claimable from Monday 10:00 UTC after the week', () => {
  afterAll(() => clock.set(null));

  it('computes the net result of the week from the settled bets and pays once', async () => {
    const p = await newPlayer(t);
    // week of Mon 16 Nov 2026: staked 300, returned 213.60 → net −86.40 → cashback 8.64
    await insertBet(p, 'pool-dice', '100.00', '0', new Date('2026-11-17T10:00:00Z'));
    await insertBet(p, 'pool-dice', '100.00', '13.60', new Date('2026-11-18T10:00:00Z'));
    await insertBet(p, 'double-side', '100.00', '200.00', new Date('2026-11-19T10:00:00Z'));
    // the week before: a winning week → no cashback
    await insertBet(p, 'pool-dice', '10.00', '30.00', new Date('2026-11-10T10:00:00Z'));
    clock.set(new Date('2026-11-23T09:00:00Z')); // Monday before 10:00 → pending
    let v = (await get(p, '/promotions/rakeback').expect(200)).body.cashback;
    expect(v.percent).toBe('10');
    const w16 = v.weeks.find((w: { week: string }) => w.week === '2026-11-16');
    expect(w16).toMatchObject({
      net: '-86.40',
      amount: '8.64',
      status: 'pending',
      claimableAt: '2026-11-23T10:00:00.000Z',
    });
    const early = await post(p, '/promotions/cashback/claim', {
      week: '2026-11-16',
      idempotencyKey: key(),
    }).expect(409);
    expect(early.body.error.details.reason).toBe('NOT_CLAIMABLE_YET');
    clock.set(new Date('2026-11-23T10:00:00Z'));
    v = (await get(p, '/promotions/rakeback')).body.cashback;
    expect(v.weeks.find((w: { week: string }) => w.week === '2026-11-16').status).toBe('claimable');
    expect(v.weeks.find((w: { week: string }) => w.week === '2026-11-09')).toMatchObject({
      status: 'no_loss',
      amount: '0.00',
    });
    expect(v.thisWeek).toMatchObject({ week: '2026-11-23', status: 'accruing' });
    expect(v.claimableTotal).toBe('8.64');
    const k = key();
    const ok = await post(p, '/promotions/cashback/claim', {
      week: '2026-11-16',
      idempotencyKey: k,
    }).expect(200);
    expect(ok.body.claim).toMatchObject({
      kind: 'cashback',
      amount: '8.64',
      periodKey: '2026-11-16',
    });
    expect(
      (
        await post(p, '/promotions/cashback/claim', {
          week: '2026-11-16',
          idempotencyKey: k,
        }).expect(200)
      ).body.replayed,
    ).toBe(true);
    const dup = await post(p, '/promotions/cashback/claim', {
      week: '2026-11-16',
      idempotencyKey: key(),
    }).expect(409);
    expect(dup.body.error.details.reason).toBe('ALREADY_CLAIMED');
    const none = await post(p, '/promotions/cashback/claim', {
      week: '2026-11-09',
      idempotencyKey: key(),
    }).expect(409);
    expect(none.body.error.details.reason).toBe('NOTHING_TO_CLAIM');
    await post(p, '/promotions/cashback/claim', {
      week: '2026-11-17',
      idempotencyKey: key(),
    }).expect(400); // not a Monday
    expect(
      (await get(p, '/promotions/rakeback')).body.cashback.weeks.find(
        (w: { week: string }) => w.week === '2026-11-16',
      ).status,
    ).toBe('claimed');
  });
});

describe('weekly tournament — ranking from real settled bets, settlement pays once, nothing editable', () => {
  // The test database is not reset between runs and tournament windows are unique, so every run uses its own
  // (random, long past, really free) Monday; `day` counts from that Monday 00:00 UTC.
  let base = 0;
  beforeAll(async () => {
    base = await pickFreeWeeks(t.prisma, 1, { from: Date.UTC(2020, 0, 6), weeks: 280 });
    weekKey = new Date(base).toISOString().slice(0, 10);
  });
  const W = (day: number, hhmmss = '00:00:00') => {
    const [h, m, sec] = hhmmss.split(':').map(Number);
    return new Date(base + day * 86_400_000 + ((h! * 60 + m!) * 60 + sec!) * 1000);
  };
  let weekKey = '';
  afterAll(() => clock.set(null));

  it('ranks by points, shows only opted-in handles, settles ONCE, holds prizes during a break', async () => {
    const [a, b, c, d, e, guestless] = await Promise.all(
      Array.from({ length: 6 }, () => newPlayer(t)),
    );
    // window: Mon 23 Nov – Sun 29 Nov 2026
    await insertCrashBet(a!, '1000.00', W(1, '10:00:00'));
    await insertCrashBet(a!, '9999.00', W(-1, '23:59:59')); // before the window — not counted
    await insertCrashBet(a!, '9999.00', W(7)); // after the window — not counted
    await insertCrashBet(b!, '500.50', W(1, '10:00:00'));
    await insertCrashBet(c!, '500.99', W(1, '11:00:00')); // same 500 points, reached later → below b
    await insertCrashBet(d!, '0.99', W(2, '11:00:00')); // 0 points → not ranked
    await insertCrashBet(e!, '300.00', W(3, '11:00:00'));
    await insertCrashBet(e!, '50.00', W(3, '12:00:00'), 'active'); // not settled → not counted
    await insertCrashBet(guestless!, '5.00', W(4, '11:00:00'), 'cashed_out');
    // e is on a break when the tournament settles (a long break started earlier)
    await t.prisma.rgSelfExclusion.create({
      data: {
        userId: e!.userId,
        duration: '30d',
        startsAt: W(-30),
        endsAt: new Date('2099-12-31T00:00:00Z'),
      },
    });

    clock.set(W(5, '12:00:00'));
    let pub = (await t.http().get('/promotions/tournament').expect(200)).body;
    expect(pub.tournament).toMatchObject({
      title: 'Orbit Rush Sprint',
      week: weekKey,
      status: 'live',
      prizePool: '2500.00',
      topPaid: 20,
      endsAt: W(7).toISOString(),
    });
    expect(pub.tournament.tiers).toEqual(TOURNAMENT.prizeTiers);
    const ranked = pub.leaderboard.map((r: { rank: number; points: number; prize: string }) => [
      r.rank,
      r.points,
      r.prize,
    ]);
    expect(ranked.slice(0, 5)).toEqual([
      [1, 1000, '1000.00'],
      [2, 500, '500.00'],
      [3, 500, '250.00'],
      [4, 300, '75.00'],
      [5, 5, '75.00'],
    ]);
    // a player is NAMED only through the ONE community opt-in "Show me on public boards" (default off) — nobody has
    // opted in yet, so everybody is "Hidden player" (rank, points and prize still show)
    expect(
      pub.leaderboard.every(
        (r: { handle: string | null; player: { name: string; hidden: boolean } }) =>
          r.handle === null && r.player.hidden && r.player.name === 'Hidden player',
      ),
    ).toBe(true);
    expect((await get(a!, '/promotions/preferences').expect(200)).body).toMatchObject({
      leaderboardPublic: false,
      nameStyle: 'masked',
      managedAt: '/account/notifications',
    });
    // privacy#1: the OLD separate tournament flag no longer names anyone — even when it is set directly in the database
    await t.prisma.promoPreference.upsert({
      where: { userId: a!.userId },
      create: { userId: a!.userId, leaderboardPublic: true },
      update: { leaderboardPublic: true },
    });
    pub = (await t.http().get('/promotions/tournament').expect(200)).body;
    expect(pub.leaderboard[0]).toMatchObject({
      rank: 1,
      handle: null,
      player: { name: 'Hidden player', hidden: true },
    });
    expect(JSON.stringify(pub)).not.toContain(a!.handle);
    expect((await get(a!, '/promotions/preferences')).body.leaderboardPublic).toBe(false);
    // opting in to public boards names the player — MASKED by default (n****k), never the raw handle
    await put(a!, '/community/preferences', { showOnPublicBoards: true }).expect(200);
    pub = (await t.http().get('/promotions/tournament').expect(200)).body;
    expect(pub.leaderboard[0]).toMatchObject({
      handle: null,
      player: { name: publicName(a!.handle, 'masked'), hidden: false },
    });
    expect(JSON.stringify(pub)).not.toContain(a!.handle);
    // the player chose the handle style → '@handle' (and the deprecated `handle` field is the raw handle)
    await put(a!, '/community/preferences', {
      showOnPublicBoards: true,
      nameStyle: 'handle',
    }).expect(200);
    pub = (await t.http().get('/promotions/tournament').expect(200)).body;
    expect(pub.leaderboard[0]).toMatchObject({
      handle: a!.handle,
      player: { name: `@${a!.handle}`, hidden: false },
      isDemo: false,
    });
    expect(pub.leaderboard[1]).toMatchObject({ handle: null, player: { hidden: true } });
    expect(JSON.stringify(pub)).not.toContain(b!.handle);
    expect((await get(a!, '/promotions/preferences')).body).toMatchObject({
      leaderboardPublic: true,
      nameStyle: 'handle',
    });
    // PUT /promotions/preferences is an ALIAS of the same setting (no second switch): it writes the community opt-in
    await put(b!, '/promotions/preferences', { leaderboardPublic: true }).expect(200);
    expect((await get(b!, '/community/preferences').expect(200)).body.showOnPublicBoards).toBe(
      true,
    );
    pub = (await t.http().get('/promotions/tournament').expect(200)).body;
    expect(pub.leaderboard[1].player).toMatchObject({
      name: publicName(b!.handle, 'masked'),
      hidden: false,
    });
    await put(b!, '/promotions/preferences', { leaderboardPublic: false }).expect(200);
    expect((await get(b!, '/community/preferences')).body.showOnPublicBoards).toBe(false);
    pub = (await t.http().get('/promotions/tournament').expect(200)).body;
    expect(pub.leaderboard[1].player).toMatchObject({ name: 'Hidden player', hidden: true });
    // a suspended account is never named, whatever it chose
    await t.prisma.user.update({ where: { id: a!.userId }, data: { status: 'suspended' } });
    pub = (await t.http().get('/promotions/tournament').expect(200)).body;
    expect(pub.leaderboard[0].player).toEqual({ name: 'Hidden player', hidden: true });
    await t.prisma.user.update({ where: { id: a!.userId }, data: { status: 'active' } });
    pub = (await t.http().get('/promotions/tournament').expect(200)).body;
    expect(pub.leaderboard[0].handle).toBe(a!.handle);
    // the published tie-break order travels with the view
    expect(pub.tournament.tieBreak).toEqual([...TOURNAMENT.tieBreak]);
    // own standing is always visible to the player
    const meB = (await get(b!, '/promotions/tournament/me').expect(200)).body;
    expect(meB).toMatchObject({ rank: 2, points: 500, prizeNow: '500.00', publicDisplay: false });
    expect(meB.toPass).toMatchObject({
      rank: 1,
      handle: a!.handle,
      player: { name: `@${a!.handle}`, hidden: false },
      points: 1000,
      gap: 501,
    });
    const meC = (await get(c!, '/promotions/tournament/me')).body;
    expect(meC).toMatchObject({
      rank: 3,
      prizeNow: '250.00',
      toPass: { rank: 2, handle: null, player: { hidden: true } },
    });
    expect((await get(d!, '/promotions/tournament/me')).body).toMatchObject({
      rank: null,
      points: 0,
    });

    // not settled before the end (+ delay)
    const svc = t.app.get(TournamentService);
    expect((await svc.settleDue(W(6, '23:59:00'))).settled).not.toContain(pub.tournament.id);
    const balances = new Map<string, string>();
    for (const p of [a!, b!, c!, e!]) balances.set(p.userId, await balanceOf(p));
    clock.set(W(7, '00:05:00'));
    const done = await svc.settleDue(W(7, '00:05:00'));
    expect(done.settled).toContain(pub.tournament.id);
    // idempotent: a second (and third) run settles nothing and pays nothing
    expect((await svc.settleDue(W(7, '00:06:00'))).settled).not.toContain(pub.tournament.id);
    expect((await svc.settleDue(W(7, '00:07:00'))).settled).not.toContain(pub.tournament.id);

    expect(Number(await balanceOf(a!)) - Number(balances.get(a!.userId))).toBe(1000);
    expect(Number(await balanceOf(b!)) - Number(balances.get(b!.userId))).toBe(500);
    expect(Number(await balanceOf(c!)) - Number(balances.get(c!.userId))).toBe(250);
    // e is rank 4 (300 points) but on a break → the prize is HELD, not paid
    expect(await balanceOf(e!)).toBe(balances.get(e!.userId));
    const claims = await t.prisma.promoClaim.findMany({
      where: {
        kind: 'tournament_prize',
        // this week's tournament only: the bets of the neighbouring weeks (not counted here) make their own windows
        claimKey: { startsWith: `tournament:${pub.tournament.id}:` },
        userId: { in: [a!.userId, b!.userId, c!.userId, e!.userId] },
      },
    });
    expect(claims.map((x) => x.userId).sort()).toEqual([a!.userId, b!.userId, c!.userId].sort());

    pub = (await t.http().get(`/promotions/tournament?week=${weekKey}`).expect(200)).body;
    expect(pub.tournament).toMatchObject({ status: 'settled' });
    expect(pub.leaderboard[0]).toMatchObject({ rank: 1, points: 1000, prize: '1000.00' });
    expect((await get(a!, `/promotions/tournament/me?week=${weekKey}`)).body.final).toEqual({
      rank: 1,
      points: 1000,
      prize: '1000.00',
      paid: true,
    });
    const heldMe = (await get(e!, `/promotions/tournament/me?week=${weekKey}`)).body;
    expect(heldMe.final).toEqual({ rank: 4, points: 300, prize: '75.00', paid: false });
    expect(heldMe.heldPrizes).toEqual({ amount: '75.00', count: 1 });

    // the result rows are immutable at database level (no admin path, no SQL path)
    const row = await t.prisma.promoTournamentResult.findFirstOrThrow({
      where: { userId: b!.userId },
    });
    await expect(
      t.prisma.promoTournamentResult.update({ where: { id: row.id }, data: { rank: 1 } }),
    ).rejects.toThrow();
    await expect(
      t.prisma.promoTournamentResult.update({ where: { id: row.id }, data: { prize: '9999' } }),
    ).rejects.toThrow();
    await expect(
      t.prisma.promoTournamentResult.delete({ where: { id: row.id } }),
    ).rejects.toThrow();
    await expect(
      t.prisma.promoTournament.update({
        where: { id: row.tournamentId },
        data: { prizePool: '99999' },
      }),
    ).rejects.toThrow();

    // the held prize can be claimed only once the break is over — then exactly once
    clock.set(null);
    await post(e!, '/promotions/tournament/claim', { idempotencyKey: key() }).expect(403);
    await t.prisma.rgSelfExclusion.updateMany({
      where: { userId: e!.userId },
      data: { endsAt: W(7), duration: '24h' },
    });
    const k = key();
    const claim = await post(e!, '/promotions/tournament/claim', { idempotencyKey: k }).expect(200);
    expect(claim.body).toMatchObject({ replayed: false, count: 1, claim: { amount: '75.00' } });
    expect(Number(await balanceOf(e!)) - Number(balances.get(e!.userId))).toBe(75);
    expect(
      (await post(e!, '/promotions/tournament/claim', { idempotencyKey: k }).expect(200)).body
        .replayed,
    ).toBe(true);
    await post(e!, '/promotions/tournament/claim', { idempotencyKey: key() }).expect(409);
    expect(Number(await balanceOf(e!)) - Number(balances.get(e!.userId))).toBe(75);
  });

  it('the public tournament view needs no sign-in; a bad week is a 400, a future week a 404', async () => {
    clock.set(null);
    const res = await t.http().get('/promotions/tournament').expect(200);
    expect(res.body).toMatchObject({ currency: 'DEMO', tournament: { gameSlug: 'orbit-rush' } });
    await t.http().get('/promotions/tournament?week=2026-11-24').expect(400);
    await t.http().get('/promotions/tournament?week=2099-01-05').expect(404);
  });
});

describe('welcome offer — explicit opt-in, separate bonus balance, wagering from real bets, max bet, release / forfeit / expiry', () => {
  const T = (iso: string) => new Date(iso);
  afterAll(() => clock.set(null));

  it('opt-in needs an explicit unticked-by-default consent and the current terms version', async () => {
    const p = await newPlayer(t);
    const v = (await get(p, '/promotions/welcome').expect(200)).body;
    expect(v).toMatchObject({
      status: 'available',
      canOptIn: true,
      bonusBalance: '0.00',
      grant: null,
      wagering: null,
      termsVersion: PROMO_TERMS_VERSION,
      terms: {
        bonus: '50.00',
        wageringMultiple: 30,
        wageringRequired: '1500.00',
        durationDays: 14,
        maxBet: '5.00',
        contribution: { originals: 100, table: 10, globalPool: 0 },
      },
    });
    expect(v.terms.consentText).toContain('50.00 DEMO credits');
    await post(p, '/promotions/welcome/opt-in', {
      termsVersion: PROMO_TERMS_VERSION,
      idempotencyKey: key(),
    }).expect(400);
    await post(p, '/promotions/welcome/opt-in', {
      accepted: false,
      termsVersion: PROMO_TERMS_VERSION,
      idempotencyKey: key(),
    }).expect(400);
    const stale = await post(p, '/promotions/welcome/opt-in', {
      accepted: true,
      termsVersion: '1999-01-01.1',
      idempotencyKey: key(),
    }).expect(409);
    expect(stale.body.error.details.reason).toBe('TERMS_CHANGED');
    expect(await t.prisma.promoBonusGrant.count({ where: { userId: p.userId } })).toBe(0);
  });

  it('opt-in books a LOCKED bonus apart from the play balance, enforces the max bet, and forfeiting removes only the bonus', async () => {
    const p = await newPlayer(t);
    const before = await usdtFootprint(p);
    const k = key();
    const opt = await post(p, '/promotions/welcome/opt-in', {
      accepted: true,
      termsVersion: PROMO_TERMS_VERSION,
      idempotencyKey: k,
    }).expect(200);
    expect(opt.body).toMatchObject({ status: 'active', bonusBalance: '50.00', replayed: false });
    expect(
      (
        await post(p, '/promotions/welcome/opt-in', {
          accepted: true,
          termsVersion: PROMO_TERMS_VERSION,
          idempotencyKey: k,
        }).expect(200)
      ).body.replayed,
    ).toBe(true);
    const again = await post(p, '/promotions/welcome/opt-in', {
      accepted: true,
      termsVersion: PROMO_TERMS_VERSION,
      idempotencyKey: key(),
    }).expect(409);
    expect(again.body.error.details.reason).toBe('WELCOME_ALREADY_USED');
    const grant = await t.prisma.promoBonusGrant.findFirstOrThrow({ where: { userId: p.userId } });
    expect(grant).toMatchObject({ termsVersion: PROMO_TERMS_VERSION, status: 'active' });
    expect(grant.consentText).toContain('DEMO credits');
    const consent = await t.prisma.auditLog.findFirst({
      where: { action: 'user.promotions.welcome_opt_in', targetId: grant.id },
    });
    expect(consent?.metadata).toMatchObject({
      termsVersion: PROMO_TERMS_VERSION,
      currency: 'DEMO',
      cashValue: false,
    });

    // the play balance is NOT increased: the bonus is a separate, locked balance
    expect(await balanceOf(p)).toBe('1000.00');
    const v = (await get(p, '/promotions/welcome')).body;
    expect(v).toMatchObject({
      status: 'active',
      bonusBalance: '50.00',
      playBalance: '1000.00',
      wagering: { required: '1500.00', wagered: '0.00', percent: '0.0', complete: false },
    });

    // max bet 5.00 while active — refused BEFORE the bet is placed (nothing is staked or recorded)
    const bets = await t.prisma.gameResult.count({ where: { userId: p.userId } });
    const refused = await dice(p, '5.01').expect(400);
    expect(refused.body.error.details).toMatchObject({ reason: 'BONUS_MAX_BET', maxBet: '5.00' });
    expect(await t.prisma.gameResult.count({ where: { userId: p.userId } })).toBe(bets);
    expect(await balanceOf(p)).toBe('1000.00');
    await dice(p, '5.00').expect(201);
    const w = (await get(p, '/promotions/welcome')).body;
    expect(w.wagering).toMatchObject({
      wagered: '5.00',
      remaining: '1495.00',
      percent: '0.3',
      settledBets: 1,
    });
    expect(w.activity[0]).toMatchObject({
      game: 'Pool Dice',
      stake: '5.00',
      countsPercent: 100,
      toward: '5.00',
    });

    // forfeit: removes ONLY the bonus; the play balance is untouched and the cap is lifted
    const playBefore = await balanceOf(p);
    await post(p, '/promotions/welcome/forfeit', { idempotencyKey: key() }).expect(400); // needs confirmed: true
    const fk = key();
    const f = await post(p, '/promotions/welcome/forfeit', {
      confirmed: true,
      idempotencyKey: fk,
    }).expect(200);
    expect(f.body).toMatchObject({ status: 'forfeited', forfeited: '50.00' });
    expect(
      (
        await post(p, '/promotions/welcome/forfeit', {
          confirmed: true,
          idempotencyKey: fk,
        }).expect(200)
      ).body.replayed,
    ).toBe(true);
    await post(p, '/promotions/welcome/forfeit', { confirmed: true, idempotencyKey: key() }).expect(
      409,
    );
    expect(await balanceOf(p)).toBe(playBefore);
    expect((await get(p, '/promotions/welcome')).body).toMatchObject({
      status: 'forfeited',
      bonusBalance: '0.00',
      canOptIn: false,
    });
    await dice(p, '20.00').expect(201); // no cap any more
    expect(await usdtFootprint(p)).toEqual(before);
  });

  it('wagering completes from real bets (Originals 100 %, table games 10 %, Global Pool 0 %) and releases ONLY the bonus', async () => {
    const p = await newPlayer(t);
    clock.set(T('2021-06-01T10:00:00Z'));
    await post(p, '/promotions/welcome/opt-in', {
      accepted: true,
      termsVersion: PROMO_TERMS_VERSION,
      idempotencyKey: key(),
    }).expect(200);
    const grant = await t.prisma.promoBonusGrant.findFirstOrThrow({ where: { userId: p.userId } });
    expect(grant.expiresAt.toISOString()).toBe('2021-06-15T23:59:59.000Z');
    // a bet placed BEFORE the opt-in never counts
    await insertBet(p, 'pool-dice', '1000.00', '0', T('2021-06-01T09:00:00Z'));
    // 400 Originals (100 %) + 5000 table (10 % → 500) + 600 Orbit Rush (100 %) = 1500
    await insertBet(p, 'pool-dice', '400.00', '0', T('2021-06-01T11:00:00Z'));
    await insertBet(p, 'pool-roulette', '5000.00', '4000.00', T('2021-06-01T11:30:00Z'));
    clock.set(T('2021-06-01T12:00:00Z'));
    const mid = (await get(p, '/promotions/welcome')).body;
    expect(mid.wagering).toMatchObject({
      wagered: '900.00',
      remaining: '600.00',
      percent: '60.0',
      complete: false,
    });
    expect(mid.activity.map((a: { game: string; toward: string }) => [a.game, a.toward])).toEqual([
      ['Pool Roulette', '500.00'],
      ['Pool Dice', '400.00'],
    ]);
    await insertCrashBet(p, '600.00', T('2021-06-01T12:30:00Z'));
    clock.set(T('2021-06-01T13:00:00Z'));
    const play = await balanceOf(p);
    // money#2: GET is SIDE-EFFECT FREE — complete wagering shows "release pending"; nothing is paid or closed by reading
    const pending = (await get(p, '/promotions/welcome')).body;
    expect(pending).toMatchObject({
      status: 'active',
      bonusBalance: '50.00',
      wagering: {
        complete: true,
        remaining: '0.00',
        percent: '100.0',
        releasePending: true,
        releasePaused: false,
      },
      grant: { releasedAmount: '0.00' },
    });
    await get(p, '/promotions/summary').expect(200); // the hub composes the same view: also side-effect free
    expect(await balanceOf(p)).toBe(play);
    expect(
      await t.prisma.promoClaim.count({ where: { userId: p.userId, kind: 'welcome_release' } }),
    ).toBe(0);
    expect(
      (await t.prisma.promoBonusGrant.findFirstOrThrow({ where: { userId: p.userId } })).status,
    ).toBe('active');
    // the promotions job (sweep) releases it — ONCE, and only the bonus, to the play balance as a DEMO grant
    const welcome = t.app.get(WelcomeService);
    expect(await welcome.sweep(p.userId, T('2021-06-01T13:01:00Z'))).toBe('released');
    const done = (await get(p, '/promotions/welcome')).body;
    expect(done).toMatchObject({
      status: 'completed',
      bonusBalance: '0.00',
      wagering: { complete: true, remaining: '0.00', percent: '100.0', releasePending: false },
      grant: { releasedAmount: '50.00' },
    });
    expect(Number(await balanceOf(p)) - Number(play)).toBe(50);
    await get(p, '/promotions/welcome').expect(200);
    await welcome.sweepAll(T('2021-06-01T14:00:00Z'));
    expect(Number(await balanceOf(p)) - Number(play)).toBe(50);
    expect(
      await t.prisma.promoClaim.count({ where: { userId: p.userId, kind: 'welcome_release' } }),
    ).toBe(1);
    expect(done.timeline.map((e: { label: string }) => e.label).join(' | ')).toContain(
      'moved to your play balance',
    );
  });

  it('release waits while a break is active; an unfinished bonus expires and removes only the bonus', async () => {
    const p = await newPlayer(t);
    clock.set(T('2021-06-02T10:00:00Z'));
    await post(p, '/promotions/welcome/opt-in', {
      accepted: true,
      termsVersion: PROMO_TERMS_VERSION,
      idempotencyKey: key(),
    }).expect(200);
    await insertBet(p, 'pool-dice', '1500.00', '0', T('2021-06-02T11:00:00Z'));
    await t.prisma.rgSelfExclusion.create({
      data: {
        userId: p.userId,
        duration: '30d',
        startsAt: T('2021-06-02T12:00:00Z'),
        endsAt: T('2027-12-31T00:00:00Z'),
      },
    });
    clock.set(T('2021-06-02T13:00:00Z'));
    const held = (await get(p, '/promotions/welcome')).body;
    expect(held).toMatchObject({
      status: 'active',
      bonusBalance: '50.00',
      wagering: { complete: true, releasePaused: true, releasePending: false },
    });
    const welcome = t.app.get(WelcomeService);
    expect(await welcome.sweep(p.userId, T('2021-06-02T13:00:00Z'))).toBe('held');
    expect(
      await t.prisma.promoClaim.count({ where: { userId: p.userId, kind: 'welcome_release' } }),
    ).toBe(0);
    // after the break the same sweep releases it (a completed bonus never expires while it waits)
    expect(await welcome.sweep(p.userId, T('2028-01-01T00:00:00Z'))).toBe('released');
    expect(
      await t.prisma.promoClaim.count({ where: { userId: p.userId, kind: 'welcome_release' } }),
    ).toBe(1);

    const q = await newPlayer(t);
    clock.set(T('2021-06-02T10:00:00Z'));
    await post(q, '/promotions/welcome/opt-in', {
      accepted: true,
      termsVersion: PROMO_TERMS_VERSION,
      idempotencyKey: key(),
    }).expect(200);
    await insertBet(q, 'pool-dice', '100.00', '0', T('2021-06-03T11:00:00Z'));
    const play = await balanceOf(q);
    clock.set(T('2021-06-17T00:00:00Z'));
    // reading SHOWS it as expired (what the job will persist) but writes nothing
    const exp = (await get(q, '/promotions/welcome')).body;
    expect(exp).toMatchObject({
      status: 'expired',
      bonusBalance: '0.00',
      canOptIn: false,
      wagering: { wagered: '100.00', complete: false },
      grant: { closedAt: '2021-06-16T23:59:59.000Z' },
    });
    expect(
      (await t.prisma.promoBonusGrant.findFirstOrThrow({ where: { userId: q.userId } })).status,
    ).toBe('active');
    expect(await welcome.sweep(q.userId, T('2021-06-17T00:00:00Z'))).toBe('expired');
    expect(
      (await t.prisma.promoBonusGrant.findFirstOrThrow({ where: { userId: q.userId } })).status,
    ).toBe('expired');
    expect(await balanceOf(q)).toBe(play);
    expect(await t.prisma.promoClaim.count({ where: { userId: q.userId } })).toBe(0);
  });
});

describe('hub summary (PROMO-01) — composed from the real state', () => {
  afterAll(() => clock.set(null));

  it('lists what is claimable now, with a total in DEMO credits, and links every offer status', async () => {
    clock.set(null);
    const p = await newPlayer(t);
    for (let i = 0; i < 4; i++) await dice(p, '100.00').expect(201);
    const v = (await get(p, '/promotions/summary').expect(200)).body;
    expect(v).toMatchObject({
      currency: 'DEMO',
      cashValue: false,
      label: 'DEMO credits · no cash value',
    });
    expect(v.ready.items.map((i: { kind: string }) => i.kind)).toEqual([
      'daily_reward',
      'mission',
      'rakeback',
    ]);
    // 0.50 daily + 1.50 Pool Dice mission (400 wagered ≥ 100) + 0.20 rakeback (400 × 1 % × 5 %)
    expect(v.ready.total).toBe('2.20');
    expect(v.welcome).toMatchObject({ status: 'available', bonusBalance: '0.00' });
    expect(v.preferences).toEqual({
      leaderboardPublic: false,
      nameStyle: 'masked',
      managedAt: '/account/notifications',
      updatedAt: null,
    });
    expect(v.tournament).toMatchObject({ title: 'Orbit Rush Sprint', prizePool: '2500.00' });
    await post(p, '/promotions/daily/claim', { idempotencyKey: key() }).expect(200);
    const after = (await get(p, '/promotions/summary')).body;
    expect(after.ready.items.map((i: { kind: string }) => i.kind)).toEqual(['mission', 'rakeback']);
    const claims = (await get(p, '/promotions/claims').expect(200)).body;
    expect(claims.total).toBe(1);
    expect(claims.items[0]).toMatchObject({ kind: 'daily_reward', amount: '0.50' });
  });
});

const freeWeek = () => pickFreeWeeks(t.prisma, 1);
const at = (base: number, day: number, hhmmss = '00:00:00') => {
  const [h, m, sec] = hhmmss.split(':').map(Number);
  return new Date(base + day * 86_400_000 + ((h! * 60 + m!) * 60 + sec!) * 1000);
};

describe('system-paid payouts respect holds (money#2) — held exactly as for a break, credited by the claim path later', () => {
  afterAll(() => clock.set(null));

  type Setup = {
    label: string;
    apply: (p: TestPlayer) => Promise<void>;
    lift: (p: TestPlayer) => Promise<void>;
  };
  const setups: Setup[] = [
    {
      label: 'a gaming hold (gaming_blocked)',
      apply: async (p) => {
        const admin = await createAdmin(t, 'compliance');
        await t.prisma.userRestriction.create({
          data: {
            userId: p.userId,
            type: 'gaming_blocked',
            reason: 'e2e',
            appliedByAdminId: admin.id,
          },
        });
      },
      lift: async (p) => {
        await t.prisma.userRestriction.updateMany({
          where: { userId: p.userId },
          data: { liftedAt: new Date() },
        });
      },
    },
    {
      label: 'a suspension (account_suspended)',
      apply: async (p) => {
        const admin = await createAdmin(t, 'compliance');
        await t.prisma.userRestriction.create({
          data: {
            userId: p.userId,
            type: 'account_suspended',
            reason: 'e2e',
            appliedByAdminId: admin.id,
          },
        });
      },
      lift: async (p) => {
        await t.prisma.userRestriction.updateMany({
          where: { userId: p.userId },
          data: { liftedAt: new Date() },
        });
      },
    },
    {
      label: 'a restricted country of residence',
      apply: async (p) => {
        await t.prisma.userProfile.update({ where: { userId: p.userId }, data: { country: 'US' } });
      },
      lift: async (p) => {
        await t.prisma.userProfile.update({ where: { userId: p.userId }, data: { country: 'PT' } });
      },
    },
  ];

  it.each(setups)(
    'welcome release: $label holds the release; the next sweep after it ends releases',
    async (setup) => {
      const p = await newPlayer(t);
      const welcome = t.app.get(WelcomeService);
      clock.set(new Date('2019-03-01T10:00:00Z'));
      await post(p, '/promotions/welcome/opt-in', {
        accepted: true,
        termsVersion: PROMO_TERMS_VERSION,
        idempotencyKey: key(),
      }).expect(200);
      await insertBet(p, 'pool-dice', '1500.00', '0', new Date('2019-03-01T11:00:00Z'));
      await setup.apply(p);
      clock.set(new Date('2019-03-01T12:00:00Z'));
      const play = await balanceOf(p);
      // reading never releases; the page says WHY it waits
      const v = (await get(p, '/promotions/welcome').expect(200)).body;
      expect(v).toMatchObject({
        status: 'active',
        bonusBalance: '50.00',
        wagering: { complete: true, releasePaused: true, releasePending: false },
      });
      // the job holds it
      expect(await welcome.sweep(p.userId, new Date('2019-03-01T12:00:00Z'))).toBe('held');
      expect(await welcome.sweepAll(new Date('2019-03-01T12:01:00Z'))).toBeGreaterThanOrEqual(1);
      expect(await balanceOf(p)).toBe(play);
      expect(
        await t.prisma.promoClaim.count({ where: { userId: p.userId, kind: 'welcome_release' } }),
      ).toBe(0);
      expect(
        (await t.prisma.promoBonusGrant.findFirstOrThrow({ where: { userId: p.userId } })).status,
      ).toBe('active');
      // once the player can receive it the next sweep releases it, exactly once
      await setup.lift(p);
      expect(await welcome.sweep(p.userId, new Date('2019-03-01T12:02:00Z'))).toBe('released');
      expect(Number(await balanceOf(p)) - Number(play)).toBe(50);
      expect(await welcome.sweep(p.userId, new Date('2019-03-01T12:03:00Z'))).toBe('none');
      expect(
        await t.prisma.promoClaim.count({ where: { userId: p.userId, kind: 'welcome_release' } }),
      ).toBe(1);
    },
  );

  it('tournament prizes: a prize of an ineligible player is HELD (not credited, not lost); the others are paid; held ones are claimed after', async () => {
    const base = await freeWeek();
    const svc = t.app.get(TournamentService);
    const [ok, held1, held2, held3, ok2] = await Promise.all(
      Array.from({ length: 5 }, () => newPlayer(t)),
    );
    const all = [ok!, held1!, held2!, held3!, ok2!];
    // ranks 1…5 by points
    for (const [i, p] of all.entries())
      await insertCrashBet(p, `${5000 - i * 100}.00`, at(base, 1, `1${i}:00:00`));
    await setups[0]!.apply(held1!); // rank 2: gaming hold
    await setups[1]!.apply(held2!); // rank 3: suspended
    await setups[2]!.apply(held3!); // rank 4: restricted country
    const before = new Map<string, string>();
    for (const p of all) before.set(p.userId, await balanceOf(p));
    clock.set(at(base, 4, '12:00:00'));
    await t.http().get('/promotions/tournament').expect(200); // opening the page creates the week's window
    clock.set(at(base, 7, '00:05:00'));
    const run = await svc.settleDue(at(base, 7, '00:05:00'));
    expect(run.settled.length).toBeGreaterThanOrEqual(1);
    const tournament = await t.prisma.promoTournament.findUniqueOrThrow({
      where: { slug_startsAt: { slug: TOURNAMENT.slug, startsAt: new Date(base) } },
    });
    expect(tournament.status).toBe('settled');
    expect(tournament.payoutsCompletedAt).not.toBeNull();
    // paid: ranks 1 and 5 (1000.00 and 75.00)
    expect(Number(await balanceOf(ok!)) - Number(before.get(ok!.userId))).toBe(1000);
    expect(Number(await balanceOf(ok2!)) - Number(before.get(ok2!.userId))).toBe(75);
    // held: nothing credited, the result stays unpaid and the player sees it as a held prize
    for (const [p, prize] of [
      [held1!, '500.00'],
      [held2!, '250.00'],
      [held3!, '75.00'],
    ] as const) {
      expect(await balanceOf(p)).toBe(before.get(p.userId));
      expect(
        await t.prisma.promoClaim.count({ where: { userId: p.userId, kind: 'tournament_prize' } }),
      ).toBe(0);
      const me = (
        await get(
          p,
          `/promotions/tournament/me?week=${new Date(base).toISOString().slice(0, 10)}`,
        ).expect(200)
      ).body;
      expect(me.heldPrizes).toEqual({ amount: prize, count: 1 });
    }
    // audited: the freeze and the distribution are two rows; the second says how many were paid / held
    const audit = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'promotions.tournament.prizes_distributed', targetId: tournament.id },
    });
    expect(audit.metadata).toMatchObject({
      prizesPaid: 2,
      prizesHeld: 3,
      currency: 'DEMO',
      cashValue: false,
    });
    const frozen = await t.prisma.auditLog.findFirstOrThrow({
      where: { action: 'promotions.tournament.settled', targetId: tournament.id },
    });
    expect(frozen.metadata).toMatchObject({ ranked: 5, prizesToDistribute: 5 });
    // another run changes nothing (idempotent; held prizes are NOT paid automatically)
    await svc.settleDue(at(base, 7, '00:10:00'));
    for (const p of [held1!, held2!, held3!]) expect(await balanceOf(p)).toBe(before.get(p.userId));
    // while the hold lasts the claim route refuses; once it is lifted the claim credits the prize exactly once
    clock.set(null);
    await post(held1!, '/promotions/tournament/claim', { idempotencyKey: key() }).expect(403);
    await post(held3!, '/promotions/tournament/claim', { idempotencyKey: key() }).expect(451);
    for (const [setup, p, prize] of [
      [setups[0]!, held1!, 500],
      [setups[1]!, held2!, 250],
      [setups[2]!, held3!, 75],
    ] as const) {
      await setup.lift(p);
      const k = key();
      const claim = await post(p, '/promotions/tournament/claim', { idempotencyKey: k }).expect(
        200,
      );
      expect(claim.body).toMatchObject({ replayed: false, count: 1 });
      expect(Number(await balanceOf(p)) - Number(before.get(p.userId))).toBe(prize);
      await post(p, '/promotions/tournament/claim', { idempotencyKey: key() }).expect(409);
    }
  });
});

describe('tournament tie-break — the published order, in the code and in the terms (money#8)', () => {
  afterAll(() => clock.set(null));

  it('equal points → earlier last round → earlier first round → older account → lower id; tied prizes are NOT split', async () => {
    expect(TOURNAMENT.tiedPrizesSplit).toBe(false);
    const base = await freeWeek();
    const svc = t.app.get(TournamentService);
    const [a, b, c, d, e] = await Promise.all(Array.from({ length: 5 }, () => newPlayer(t)));
    // 400 points each (two bets of 200.00); only the timings differ
    const bet = (p: TestPlayer, hh: string) => insertCrashBet(p, '200.00', at(base, 2, hh));
    // a: rounds at 10:00 and 12:00 · b: 11:00 and 12:00 · c: 10:30 and 12:00 · d, e: identical rounds
    await bet(a!, '10:00:00');
    await bet(a!, '12:00:00');
    await bet(b!, '11:00:00');
    await bet(b!, '12:00:00');
    await bet(c!, '10:30:00');
    await bet(c!, '12:00:00');
    await bet(d!, '10:45:00');
    await bet(d!, '12:00:00');
    await bet(e!, '10:45:00');
    await bet(e!, '12:00:00');
    // d is the older account than e (registration is the third tie-break)
    await t.prisma.user.update({
      where: { id: d!.userId },
      data: { createdAt: new Date('2019-01-01T00:00:00Z') },
    });
    await t.prisma.user.update({
      where: { id: e!.userId },
      data: { createdAt: new Date('2019-02-01T00:00:00Z') },
    });
    // f: the same last round 12:00 but a LATER last round than everyone's? no — a player with the same points whose last
    // round ended earlier ranks higher: g finishes at 11:59
    const g = await newPlayer(t);
    await bet(g, '11:00:00');
    await bet(g, '11:59:00');
    clock.set(at(base, 5, '12:00:00'));
    const live = (await t.http().get('/promotions/tournament').expect(200)).body;
    expect(live.leaderboard.map((r: { points: number }) => r.points)).toEqual([
      400, 400, 400, 400, 400, 400,
    ]);
    clock.set(at(base, 7, '00:05:00'));
    await svc.settleDue(at(base, 7, '00:05:00'));
    const week = new Date(base).toISOString().slice(0, 10);
    const rows = await t.prisma.promoTournamentResult.findMany({
      where: { tournament: { slug: TOURNAMENT.slug, startsAt: new Date(base) } },
      orderBy: { rank: 'asc' },
    });
    expect(rows.map((r) => r.userId)).toEqual(
      // g (last round 11:59) · then the 12:00 finishers by FIRST round: a 10:00, c 10:30, d/e 10:45, b 11:00 — d before e (older account)
      [g, a!, c!, d!, e!, b!].map((p) => p.userId),
    );
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    // every rank is paid by its OWN place — prizes of tied players are never shared or averaged
    expect(rows.map((r) => r.prize.toFixed(2))).toEqual([
      '1000.00',
      '500.00',
      '250.00',
      '75.00',
      '75.00',
      '75.00',
    ]);
    // the settled view is the frozen order
    clock.set(null);
    const view = (await t.http().get(`/promotions/tournament?week=${week}`).expect(200)).body;
    expect(view.leaderboard.map((r: { rank: number }) => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(view.tournament.tieBreak).toHaveLength(5);
  });
});

describe('weekly cashback never expires, so EVERY unclaimed week with a loss is listed and totalled (money#1)', () => {
  afterAll(() => clock.set(null));

  it('lists a loss older than the 4-week table, totals it in the hub, pages the older weeks and lets each be claimed', async () => {
    const p = await newPlayer(t);
    // "now" = Wed 2 Dec 2026; the table is the weeks of 2026-11-30, 11-23, 11-16, 11-09
    clock.set(new Date('2026-12-02T12:00:00Z'));
    // 15 OLDER weeks (starting 2026-10-26 going back): each a 200.00 stake that returns 0 → cashback 20.00
    const olderWeeks: string[] = [];
    for (let i = 0; i < 15; i++) {
      const monday = new Date(Date.UTC(2026, 9, 26) - i * 7 * 86_400_000);
      olderWeeks.push(monday.toISOString().slice(0, 10));
      await insertBet(
        p,
        'pool-dice',
        '200.00',
        '0',
        new Date(monday.getTime() + 2 * 86_400_000 + 10 * 3600_000),
      );
    }
    // a winning older week lists nothing; a table week with a loss is claimable in the table
    await insertBet(p, 'pool-dice', '10.00', '40.00', new Date('2026-07-08T10:00:00Z'));
    await insertBet(p, 'pool-dice', '100.00', '0', new Date('2026-11-17T10:00:00Z'));
    const v = (await get(p, '/promotions/rakeback').expect(200)).body.cashback;
    expect(v.weeks.map((w: { week: string }) => w.week)).toEqual([
      '2026-11-30',
      '2026-11-23',
      '2026-11-16',
      '2026-11-09',
    ]);
    expect(v.weeks.find((w: { week: string }) => w.week === '2026-11-16')).toMatchObject({
      status: 'claimable',
      amount: '10.00',
    });
    // older: 15 weeks × 20.00 = 300.00 — all counted; the first page is bounded (12) and says how to continue
    expect(v.older).toMatchObject({ total: 15, totalAmount: '300.00', pageSize: 12 });
    expect(v.older.weeks).toHaveLength(12);
    expect(v.older.weeks[0]).toMatchObject({
      week: olderWeeks[0],
      status: 'claimable',
      amount: '20.00',
    });
    expect(v.older.nextBefore).toBe(olderWeeks[11]);
    // the total counts the table AND every older week (10.00 + 300.00), and the hub's "Ready to claim" matches
    expect(v.claimableTotal).toBe('310.00');
    expect(v.claimableCount).toBe(16);
    const hub = (await get(p, '/promotions/summary').expect(200)).body;
    expect(hub.cashback).toMatchObject({ claimable: '310.00', weeks: 16 });
    const item = hub.ready.items.find((i: { kind: string }) => i.kind === 'cashback');
    expect(item).toMatchObject({ amount: '310.00', count: 16 });
    // next page: the remaining 3 weeks, no further page
    const page2 = (
      await get(p, `/promotions/cashback/older?before=${v.older.nextBefore}`).expect(200)
    ).body;
    expect(page2.weeks.map((w: { week: string }) => w.week)).toEqual(olderWeeks.slice(12));
    expect(page2).toMatchObject({ total: 15, totalAmount: '300.00', nextBefore: null });
    // a smaller bounded page works too, and a non-Monday cursor is a 400
    const small = (await get(p, '/promotions/cashback/older?limit=5').expect(200)).body;
    expect(small.weeks).toHaveLength(5);
    expect(small.nextBefore).toBe(olderWeeks[4]);
    await get(p, '/promotions/cashback/older?before=2026-10-27').expect(400);
    await get(p, '/promotions/cashback/older?limit=500').expect(400);
    // every listed week is really claimable (the server pays any past Monday) — and then it disappears from the list
    const oldest = olderWeeks[14]!;
    const claim = await post(p, '/promotions/cashback/claim', {
      week: oldest,
      idempotencyKey: key(),
    }).expect(200);
    expect(claim.body.claim).toMatchObject({
      kind: 'cashback',
      amount: '20.00',
      periodKey: oldest,
    });
    const after = (await get(p, '/promotions/rakeback').expect(200)).body.cashback;
    expect(after.older).toMatchObject({ total: 14, totalAmount: '280.00' });
    expect(after.claimableTotal).toBe('290.00');
    expect(after.older.weeks.map((w: { week: string }) => w.week)).not.toContain(oldest);
    // a player with no history sees an empty older list
    const q = await newPlayer(t);
    expect((await get(q, '/promotions/rakeback')).body.cashback).toMatchObject({
      claimableTotal: '0.00',
      claimableCount: 0,
      older: { weeks: [], total: 0, totalAmount: '0.00', nextBefore: null },
    });
  });
});

describe('requests are strict: an unexpected key (a currency, a destination) answers 400, never silently ignored (runner#11)', () => {
  it.each([
    ['/promotions/daily/claim', {}],
    ['/promotions/rakeback/claim', {}],
    ['/promotions/missions/claim', { missionKey: 'orbit-rush-rounds-50' }],
    ['/promotions/cashback/claim', { week: '2026-11-23' }],
    ['/promotions/tournament/claim', {}],
    ['/promotions/welcome/opt-in', { accepted: true, termsVersion: PROMO_TERMS_VERSION }],
    ['/promotions/welcome/forfeit', { confirmed: true }],
  ] as const)('%s refuses a `currency` key and any other unknown key', async (path, body) => {
    const p = await newPlayer(t);
    for (const extra of [{ currency: 'USDT' }, { currency: 'DEMO' }, { address: '0xabc' }]) {
      const res = await post(p, path, { ...body, ...extra, idempotencyKey: key() }).expect(400);
      expect(res.body.error.code, `${path} ${JSON.stringify(extra)}`).toBe('VALIDATION_FAILED');
    }
    // the same body without the unknown key is NOT a validation error
    const ok = await post(p, path, { ...body, idempotencyKey: key() });
    expect(ok.status).not.toBe(400);
    expect(await t.prisma.promoClaim.count({ where: { userId: p.userId } })).toBeLessThanOrEqual(1);
  });

  it('the preferences alias is strict too', async () => {
    const p = await newPlayer(t);
    await put(p, '/promotions/preferences', { leaderboardPublic: true, currency: 'USDT' }).expect(
      400,
    );
    await put(p, '/promotions/preferences', { leaderboardPublic: true }).expect(200);
  });
});

describe('welcome terms — the opening-bet cap is published as such (money#7)', () => {
  it('the stored consent says "maximum opening bet", the terms carry the extra-stake rule, and old opt-ins stay valid', async () => {
    expect(PROMO_TERMS_VERSION).not.toBe('2026-12-01.1');
    const text = welcomeConsent();
    expect(text).toContain('maximum opening bet 5.00');
    expect(text).not.toContain('maximum bet 5.00');
    expect(text).toContain('double or split');
    expect(WELCOME_OFFER.maxBetRule).toContain('double or split');
    const p = await newPlayer(t);
    const v = (await get(p, '/promotions/welcome').expect(200)).body;
    expect(v.terms).toMatchObject({ maxBet: '5.00', maxBetRule: WELCOME_OFFER.maxBetRule });
    expect(v.terms.consentText).toBe(text);
    // the previous version is refused with TERMS_CHANGED; the current one is stored with the NEW text + version
    const stale = await post(p, '/promotions/welcome/opt-in', {
      accepted: true,
      termsVersion: '2026-12-01.1',
      idempotencyKey: key(),
    }).expect(409);
    expect(stale.body.error.details).toMatchObject({
      reason: 'TERMS_CHANGED',
      termsVersion: PROMO_TERMS_VERSION,
    });
    await post(p, '/promotions/welcome/opt-in', {
      accepted: true,
      termsVersion: PROMO_TERMS_VERSION,
      idempotencyKey: key(),
    }).expect(200);
    const grant = await t.prisma.promoBonusGrant.findFirstOrThrow({ where: { userId: p.userId } });
    expect(grant).toMatchObject({ termsVersion: PROMO_TERMS_VERSION, consentText: text });
    // a grant that was accepted under the OLD version / text stays valid: it keeps its stored version and text, is
    // still capped on the opening bet, and is swept (released / expired) like any other
    const q = await newPlayer(t);
    await t.prisma.promoBonusGrant.create({
      data: {
        userId: q.userId,
        offerKey: WELCOME_OFFER.key,
        termsVersion: '2026-12-01.1',
        consentText:
          'I want the welcome offer: 50.00 DEMO credits as a locked bonus balance, 30× wagering (1,500.00 DEMO credits in settled bets), 14 days to complete, maximum bet 5.00 while it is active. I can forfeit it at any time and only the bonus is lost.',
        consentAt: new Date(),
        bonusAmount: '50.00',
        wageringRequired: '1500.00',
        maxBet: '5.00',
        status: 'active',
        creditedAt: new Date(),
        expiresAt: new Date(Date.now() + 5 * 86_400_000),
        idempotencyKey: key(),
      },
    });
    const old = (await get(q, '/promotions/welcome').expect(200)).body;
    expect(old).toMatchObject({
      status: 'active',
      grant: { termsVersion: '2026-12-01.1', maxBet: '5.00' },
    });
    const refused = await dice(q, '5.01').expect(400);
    expect(refused.body.error.details.reason).toBe('BONUS_MAX_BET');
    await dice(q, '5.00').expect(201);
  });
});

describe('reading the welcome offer and the hub is side-effect free (money#2)', () => {
  afterAll(() => clock.set(null));

  it('GET /promotions/welcome and /summary write nothing — not a claim, a grant, a balance or an audit row', async () => {
    const p = await newPlayer(t);
    clock.set(new Date('2018-05-01T10:00:00Z'));
    await post(p, '/promotions/welcome/opt-in', {
      accepted: true,
      termsVersion: PROMO_TERMS_VERSION,
      idempotencyKey: key(),
    }).expect(200);
    await insertBet(p, 'pool-dice', '1500.00', '0', new Date('2018-05-01T11:00:00Z'));
    clock.set(new Date('2018-05-01T12:00:00Z'));
    const snapshot = async () => ({
      claims: await t.prisma.promoClaim.count({ where: { userId: p.userId } }),
      grants: await t.prisma.demoCreditEntry.count({ where: { userId: p.userId, kind: 'grant' } }),
      balance: await balanceOf(p),
      status: (await t.prisma.promoBonusGrant.findFirstOrThrow({ where: { userId: p.userId } }))
        .status,
      audit: await t.prisma.auditLog.count({ where: { actorId: p.userId } }),
    });
    const before = await snapshot();
    for (let i = 0; i < 3; i++) {
      await get(p, '/promotions/welcome').expect(200);
      await get(p, '/promotions/summary').expect(200);
    }
    expect(await snapshot()).toEqual(before);
    // …and an expired, unfinished bonus is only SHOWN as expired by a read
    clock.set(new Date('2018-06-01T12:00:00Z'));
    const q = await newPlayer(t);
    clock.set(new Date('2018-05-01T10:00:00Z'));
    await post(q, '/promotions/welcome/opt-in', {
      accepted: true,
      termsVersion: PROMO_TERMS_VERSION,
      idempotencyKey: key(),
    }).expect(200);
    clock.set(new Date('2018-06-01T12:00:00Z'));
    expect((await get(q, '/promotions/summary').expect(200)).body.welcome.status).toBe('expired');
    expect(
      (await t.prisma.promoBonusGrant.findFirstOrThrow({ where: { userId: q.userId } })).status,
    ).toBe('active');
  });
});

describe('OpenAPI + DEMO-only guarantees', () => {
  it('every promotions route is documented and none accepts a currency or a payout destination', async () => {
    const doc = (await t.http().get('/docs-json').expect(200)).body as {
      paths: Record<string, unknown>;
    };
    const paths = Object.keys(doc.paths).filter((p) => p.startsWith('/promotions'));
    expect(paths).toEqual(
      expect.arrayContaining([
        '/promotions/summary',
        '/promotions/daily',
        '/promotions/daily/claim',
        '/promotions/missions/claim',
        '/promotions/rakeback',
        '/promotions/rakeback/claim',
        '/promotions/cashback/claim',
        '/promotions/tournament',
        '/promotions/tournament/me',
        '/promotions/tournament/claim',
        '/promotions/preferences',
        '/promotions/welcome',
        '/promotions/welcome/opt-in',
        '/promotions/welcome/forfeit',
      ]),
    );
    const promo = JSON.stringify(
      Object.fromEntries(Object.entries(doc.paths).filter(([k]) => k.startsWith('/promotions'))),
    );
    expect(promo).not.toMatch(/withdraw|usdt|currency|address/i);
  });

  it('REAL_MONEY_ENABLED stays false and promotions never create a USDT ledger movement', async () => {
    const p = await newPlayer(t);
    const before = await usdtFootprint(p);
    await post(p, '/promotions/daily/claim', { idempotencyKey: key() }).expect(200);
    await post(p, '/promotions/welcome/opt-in', {
      accepted: true,
      termsVersion: PROMO_TERMS_VERSION,
      idempotencyKey: key(),
    }).expect(200);
    expect(await usdtFootprint(p)).toEqual(before);
    expect(process.env.REAL_MONEY_ENABLED).toBe('false');
  });
});
