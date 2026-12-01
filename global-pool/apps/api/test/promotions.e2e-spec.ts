/**
 * promotions (PROMO-01…05): daily rewards + missions, rakeback + cashback, weekly tournament and the welcome-offer
 * bonus balance — all paid in DEMO credits (no cash value). Proves: the idempotent grant, one claim per UTC day,
 * claims refused during a break / in a restricted region, progress computed from REAL settled bets, one published
 * rate for everyone, the tournament settlement paying once from the ranking, the immutable result rows, explicit
 * (unticked) welcome consent with max bet / wagering / release / forfeit / expiry — and that none of it ever touches
 * the USDT ledger or exposes an admin path that edits a result, prize or balance.
 */
import { DEMO } from '@gp/shared/demo';
import { FAIR_GAME_SLUGS } from '@gp/shared/fair';
import { PROMO_TERMS_VERSION, TOURNAMENT, rakebackOf } from '@gp/shared/promotions';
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
  // (random, long past) Monday; `day` counts from that Monday 00:00 UTC.
  const base = Date.UTC(2020, 0, 6) + Math.floor(Math.random() * 280) * 7 * 86_400_000;
  const W = (day: number, hhmmss = '00:00:00') => {
    const [h, m, sec] = hhmmss.split(':').map(Number);
    return new Date(base + day * 86_400_000 + ((h! * 60 + m!) * 60 + sec!) * 1000);
  };
  const weekKey = new Date(base).toISOString().slice(0, 10);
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
    // players appear only if they opted in (default off) — nobody has yet
    expect(pub.leaderboard.every((r: { handle: string | null }) => r.handle === null)).toBe(true);
    expect((await get(a!, '/promotions/preferences').expect(200)).body.leaderboardPublic).toBe(
      false,
    );
    await put(a!, '/promotions/preferences', { leaderboardPublic: true }).expect(200);
    pub = (await t.http().get('/promotions/tournament').expect(200)).body;
    expect(pub.leaderboard[0].handle).toBe(a!.handle);
    expect(pub.leaderboard[1].handle).toBeNull();
    expect(JSON.stringify(pub)).not.toContain(b!.handle);
    // own standing is always visible to the player
    const meB = (await get(b!, '/promotions/tournament/me').expect(200)).body;
    expect(meB).toMatchObject({ rank: 2, points: 500, prizeNow: '500.00', publicDisplay: false });
    expect(meB.toPass).toMatchObject({ rank: 1, handle: a!.handle, points: 1000, gap: 501 });
    const meC = (await get(c!, '/promotions/tournament/me')).body;
    expect(meC).toMatchObject({ rank: 3, prizeNow: '250.00', toPass: { rank: 2, handle: null } });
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
        claimKey: { startsWith: 'tournament:' },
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
    const done = (await get(p, '/promotions/welcome')).body;
    expect(done).toMatchObject({
      status: 'completed',
      bonusBalance: '0.00',
      wagering: { complete: true, remaining: '0.00', percent: '100.0' },
      grant: { releasedAmount: '50.00' },
    });
    // released ONCE to the play balance as a DEMO grant
    expect(Number(await balanceOf(p)) - Number(play)).toBe(50);
    await get(p, '/promotions/welcome').expect(200);
    await t.app.get(WelcomeService).sweepAll(T('2021-06-01T14:00:00Z'));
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
      wagering: { complete: true, releasePaused: true },
    });
    expect(
      await t.prisma.promoClaim.count({ where: { userId: p.userId, kind: 'welcome_release' } }),
    ).toBe(0);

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
    const exp = (await get(q, '/promotions/welcome')).body;
    expect(exp).toMatchObject({
      status: 'expired',
      bonusBalance: '0.00',
      canOptIn: false,
      wagering: { wagered: '100.00', complete: false },
    });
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
    expect(v.preferences).toEqual({ leaderboardPublic: false, updatedAt: null });
    expect(v.tournament).toMatchObject({ title: 'Orbit Rush Sprint', prizePool: '2500.00' });
    await post(p, '/promotions/daily/claim', { idempotencyKey: key() }).expect(200);
    const after = (await get(p, '/promotions/summary')).body;
    expect(after.ready.items.map((i: { kind: string }) => i.kind)).toEqual(['mission', 'rakeback']);
    const claims = (await get(p, '/promotions/claims').expect(200)).body;
    expect(claims.total).toBe(1);
    expect(claims.items[0]).toMatchObject({ kind: 'daily_reward', amount: '0.50' });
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
