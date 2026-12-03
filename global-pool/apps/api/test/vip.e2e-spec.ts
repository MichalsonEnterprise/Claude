/**
 * vip (PUB-10, USR-V1…V4): the VIP Club on DEMO credits — status points from REAL settled DEMO bets (1 point per 1.00
 * credit wagered, one published rate for everyone), levels derived from the append-only point ledger (rolling 365 days),
 * level-up / weekly / monthly rewards paid as DEMO credits with idempotent claims and claim states. Proves: the public tier
 * table, accrual from engine bets exactly once, level-ups recorded once per level, the rolling window, weekly / monthly
 * rewards from the published rates at the right calculation time, idempotent claims (replay, double claim, claim-all),
 * self-excluded / cooling-off players neither accrue nor claim, the immutable ledger rows — and that none of it ever touches
 * the USDT ledger or exposes an admin path that edits points, a level, a reward or a balance.
 */
import { DEMO } from '@gp/shared/demo';
import { FAIR_GAME_SLUGS } from '@gp/shared/fair';
import { VIP_LEVELS, VIP_TIERS, tierForPoints, weeklyRewardAmount } from '@gp/shared/vip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GameClock } from '../src/modules/games/engine/games-common';
import { VipPointsService } from '../src/modules/vip/vip-points.service';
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
      commitment: `vip-${uid()}`,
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
const balanceOf = async (p: TestPlayer) =>
  (await get(p, '/games/credits').expect(200)).body.balance as string;
const usdtFootprint = async (p: TestPlayer) => ({
  ledgerAccounts: await t.prisma.ledgerAccount.count({ where: { userId: p.userId } }),
  ledgerEntries: await t.prisma.ledgerEntry.count({ where: { userId: p.userId } }),
  transactions: await t.prisma.transaction.count({ where: { userId: p.userId } }),
});
const me = async (p: TestPlayer) => (await get(p, '/vip/me').expect(200)).body;
const rewards = async (p: TestPlayer) => (await get(p, '/vip/rewards').expect(200)).body;

/** A settled DEMO bet row exactly as the engine writes it (used to time-travel; the engine itself places the rest). */
async function insertBet(p: TestPlayer, slug: string, stake: string, at: Date, status = 'settled') {
  const game = await t.prisma.game.findUniqueOrThrow({ where: { slug } });
  const session = await t.prisma.gameSession.create({
    data: {
      userId: p.userId,
      gameId: game.id,
      serverSeedHash: 'a'.repeat(64),
      clientSeed: 'vip-e2e',
      status: 'finished',
      startedAt: at,
      endedAt: at,
    },
  });
  return t.prisma.gameResult.create({
    data: {
      sessionId: session.id,
      nonce: 0,
      userId: p.userId,
      gameId: game.id,
      status: status as 'settled',
      stake,
      payout: '0',
      currency: 'DEMO',
      outcome: { win: false },
      settledAt: status === 'settled' ? at : null,
      createdAt: at,
    },
  });
}

/** A settled Orbit Rush bet in its own crashed round. */
async function insertCrashBet(p: TestPlayer, stake: string, at: Date) {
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
      status: 'lost',
      payout: '0',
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

const day = (iso: string) => new Date(`${iso}Z`);

describe('the published programme (public, identical for everyone)', () => {
  it('serves the tier table without signing in: 5 tiers, 29 levels, DEMO credits, no hidden tier', async () => {
    const res = await t.http().get('/vip/programme').expect(200);
    expect(res.body).toMatchObject({
      currency: 'DEMO',
      cashValue: false,
      isDemo: true,
      points: { perCredit: 1, windowDays: 365 },
      rewards: { claimWindowDays: null, wagering: 'none' },
    });
    expect(res.body.tiers.map((x: { tier: string }) => x.tier)).toEqual(
      VIP_TIERS.map((x) => x.tier),
    );
    expect(res.body.levels).toHaveLength(29);
    expect(res.body.levels).toEqual(JSON.parse(JSON.stringify(VIP_LEVELS)));
    expect(res.body.tiers.find((x: { tier: string }) => x.tier === 'gold')).toMatchObject({
      minPoints: 8000,
      weeklyPer1000: '4.00',
      monthlyPer1000: null,
      rewardRange: { min: '2.00', max: '15.00' },
    });
    expect(res.body.sameForEveryone.map((r: { key: string }) => r.key)).toEqual([
      'odds',
      'verification',
      'withdrawals',
      'rg',
    ]);
    // the same table for a guest and for any member: there is no per-user rate
    const p = await newPlayer(t);
    const asMember = await get(p, '/vip/programme').expect(200);
    expect(asMember.body).toEqual(res.body);
    expect(JSON.stringify(res.body)).not.toMatch(/invite|hidden|secret/i);
  });

  it('every member page needs a signed-in player', async () => {
    for (const path of ['/vip/me', '/vip/points', '/vip/rewards']) {
      await t.http().get(path).expect(401);
    }
    await t.http().post('/vip/rewards/claim-all').send({ idempotencyKey: key() }).expect(401);
  });
});

describe('status points accrue from REAL settled DEMO bets — once, one published rate', () => {
  it('a new player starts at Bronze I with nothing; a settled bet earns 1 point per 1.00 credit, exactly once', async () => {
    const p = await newPlayer(t);
    const start = await me(p);
    expect(start).toMatchObject({
      currency: 'DEMO',
      cashValue: false,
      progress: { level: 1, levelLabel: 'Bronze I', tier: 'bronze', statusPoints: 0 },
      rewards: { claimableCount: 0, claimableTotal: '0.00' },
      eligibility: { canClaim: true, blocked: null },
      accruing: true,
    });
    await dice(p, '36.40').expect(201);
    const after = await me(p);
    expect(after.progress.statusPoints).toBe(36); // rounded DOWN per bet
    expect(after.weekPoints).toBe(36);
    // reading again (or syncing again) never double counts: one ledger row per bet
    expect((await me(p)).progress.statusPoints).toBe(36);
    expect((await get(p, '/vip/points').expect(200)).body.statusPoints).toBe(36);
    const rows = await t.prisma.vipPointEntry.findMany({ where: { userId: p.userId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sourceKind: 'game_bet', points: 36, gameSlug: 'pool-dice' });
    expect(rows[0]!.wagered.toFixed(2)).toBe('36.40');
    // a second, identical bet earns the same: the rate is the same for everyone
    await dice(p, '36.40').expect(201);
    expect((await me(p)).progress.statusPoints).toBe(72);
  });

  it('counts Orbit Rush (crash) bets too, and ignores bets that are still open', async () => {
    const p = await newPlayer(t);
    const now = new Date();
    await insertCrashBet(p, '10.00', new Date(now.getTime() - 60_000));
    await insertBet(p, 'pool-dice', '99.00', new Date(now.getTime() - 30_000), 'active');
    const v = await me(p);
    expect(v.progress.statusPoints).toBe(10);
    const kinds = (await t.prisma.vipPointEntry.findMany({ where: { userId: p.userId } })).map(
      (r) => r.sourceKind,
    );
    expect(kinds).toEqual(['crash_bet']);
  });

  it('two players with the same stakes have the same points and level — no per-user rate', async () => {
    const a = await newPlayer(t);
    const b = await newPlayer(t);
    await dice(a, '120.00').expect(201);
    await dice(b, '120.00').expect(201);
    const [va, vb] = [await me(a), await me(b)];
    expect(va.progress).toEqual(vb.progress);
    expect(va.progress.statusPoints).toBe(120);
  });

  it('the /me projection mirrors the ledger (tier, level and points)', async () => {
    const p = await newPlayer(t);
    await insertBet(p, 'pool-dice', '2600.00', new Date(Date.now() - 3600_000));
    const v = await me(p);
    expect(v.progress).toMatchObject({ level: 6, levelLabel: 'Silver I', tier: 'silver' });
    const profile = await get(p, '/me').expect(200);
    expect(profile.body.vip).toEqual({ tier: 'silver', level: 6, points: 2600 });
  });

  it('the point ledger is append-only: the database rejects an UPDATE', async () => {
    const p = await newPlayer(t);
    await dice(p, '40.00').expect(201);
    await me(p);
    const row = await t.prisma.vipPointEntry.findFirstOrThrow({ where: { userId: p.userId } });
    await expect(
      t.prisma.vipPointEntry.update({ where: { id: row.id }, data: { points: 9999 } }),
    ).rejects.toThrow();
    expect((await me(p)).progress.statusPoints).toBe(40);
  });

  it('the rolling window is 365 days: older bets earn nothing, a bet 364 days ago still counts', async () => {
    const p = await newPlayer(t);
    const now = new Date();
    await insertBet(p, 'pool-dice', '700.00', new Date(now.getTime() - 400 * 86_400_000));
    await insertBet(p, 'pool-dice', '300.00', new Date(now.getTime() - 364 * 86_400_000));
    const v = await me(p);
    expect(v.progress.statusPoints).toBe(300);
    expect(v.progress.level).toBe(1);
  });
});

describe('levels are derived from the ledger and rewarded once', () => {
  it('crossing several levels records each once, with its published level-up reward', async () => {
    const p = await newPlayer(t);
    await insertBet(p, 'pool-dice', '1000.00', new Date(Date.now() - 3600_000));
    const v = await me(p);
    expect(v.progress).toMatchObject({ level: 3, levelLabel: 'Bronze III', statusPoints: 1000 });
    expect(v.levels.map((l: { level: number }) => l.level)).toEqual([2, 3]);
    expect(v.rewards).toMatchObject({ claimableCount: 2, claimableTotal: '1.25' }); // 0.50 + 0.75
    // syncing again records nothing new
    await me(p);
    expect(await t.prisma.vipLevelUp.count({ where: { userId: p.userId } })).toBe(2);
    expect(await t.prisma.vipReward.count({ where: { userId: p.userId, kind: 'level_up' } })).toBe(
      2,
    );
    const view = await rewards(p);
    expect(view.claimable.map((r: { title: string }) => r.title)).toEqual([
      'Level-up — Bronze III (Level 3)',
      'Level-up — Bronze II (Level 2)',
    ]);
    // locked "coming up": the next level and the first level of the next tier, with the points still to go
    expect(view.upcoming[0]).toMatchObject({
      key: 'level:4',
      state: 'locked',
      amount: '1.00',
      progress: { pointsToGo: 500 },
    });
    expect(view.upcoming.find((u: { key: string }) => u.key === 'level:6')).toMatchObject({
      amount: '1.00',
      progress: { pointsToGo: 1500 },
    });
  });

  it('a level that was reached once is never rewarded again when its points roll off and are re-earned', async () => {
    const p = await newPlayer(t);
    const real = Date.now();
    try {
      // 400 days ago the player earns 1,000 points (levels 2 and 3); 20 days later they are still counted
      await insertBet(p, 'pool-dice', '1000.00', new Date(real - 400 * 86_400_000));
      clock.set(new Date(real - 380 * 86_400_000));
      const first = await me(p);
      expect(first.progress.statusPoints).toBe(1000);
      expect(first.levels.map((l: { level: number }) => l.level)).toEqual([2, 3]);
      // now (365+ days later) those points have rolled off: the level falls back …
      clock.set(null);
      const rolled = await me(p);
      expect(rolled.progress).toMatchObject({ level: 1, statusPoints: 0 });
      // … and earning the same points again crosses the same levels — which pay nothing a second time
      await insertBet(p, 'pool-dice', '1000.00', new Date(Date.now() - 3600_000));
      const again = await me(p);
      expect(again.progress).toMatchObject({ level: 3, statusPoints: 1000 });
      expect(again.levels.map((l: { level: number }) => l.level)).toEqual([2, 3]);
      expect(
        await t.prisma.vipReward.count({ where: { userId: p.userId, kind: 'level_up' } }),
      ).toBe(2);
      expect(await t.prisma.vipLevelUp.count({ where: { userId: p.userId } })).toBe(2);
    } finally {
      clock.set(null);
    }
    // the unique (user, level) row makes a second record of a level impossible even by direct insert
    await expect(
      t.prisma.vipLevelUp.create({
        data: {
          userId: p.userId,
          level: 2,
          tier: 'bronze',
          pointsAtReach: 600,
          reachedAt: new Date(),
        },
      }),
    ).rejects.toThrow();
  });
});

describe('claims — idempotent, once, DEMO credits only', () => {
  it('claims a reward once: replay returns the same result, a second key is ALREADY_CLAIMED, the USDT ledger is untouched', async () => {
    const p = await newPlayer(t);
    await insertBet(p, 'pool-dice', '600.00', new Date(Date.now() - 3600_000));
    const view = await rewards(p);
    expect(view.claimable).toHaveLength(1);
    const reward = view.claimable[0];
    expect(reward).toMatchObject({
      kind: 'level_up',
      amount: '0.50',
      state: 'available',
      expiresAt: null,
    });
    const before = await usdtFootprint(p);
    const start = await balanceOf(p);
    const k = key();
    const first = await post(p, `/vip/rewards/${reward.id}/claim`, { idempotencyKey: k }).expect(
      200,
    );
    expect(first.body).toMatchObject({ replayed: false, total: '0.50' });
    expect(first.body.claimed).toHaveLength(1);
    expect(first.body.playBalance).toBe('1000.50');
    expect(start).toBe('1000.00');
    const again = await post(p, `/vip/rewards/${reward.id}/claim`, { idempotencyKey: k }).expect(
      200,
    );
    expect(again.body).toMatchObject({ replayed: true, total: '0.50' });
    expect(await balanceOf(p)).toBe('1000.50');
    const dup = await post(p, `/vip/rewards/${reward.id}/claim`, { idempotencyKey: key() }).expect(
      409,
    );
    expect(dup.body.error.details).toMatchObject({ reason: 'ALREADY_CLAIMED' });
    // the same key for a different reward is a conflict, not a second payout
    const other = await newPlayer(t);
    await insertBet(other, 'pool-dice', '600.00', new Date(Date.now() - 3600_000));
    const otherReward = (await rewards(other)).claimable[0];
    const conflict = await post(p, `/vip/rewards/${otherReward.id}/claim`, {
      idempotencyKey: k,
    }).expect(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await balanceOf(p)).toBe('1000.50');
    // booked as a DEMO credit grant (never a payout of play), audited, unique grant key
    const grants = await t.prisma.demoCreditEntry.findMany({
      where: { userId: p.userId, kind: 'grant' },
    });
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      gameSlug: 'promo:vip_level_up',
      grantKey: `vip:${reward.id}`,
    });
    const audit = await t.prisma.auditLog.findFirst({
      where: { action: 'user.promotions.credits_granted', targetId: grants[0]!.accountId },
      orderBy: { seq: 'desc' },
    });
    expect(audit?.metadata).toMatchObject({
      reason: 'vip_level_up',
      currency: 'DEMO',
      cashValue: false,
      vipRewardId: reward.id,
    });
    expect(await usdtFootprint(p)).toEqual(before);
    // the claim moves the reward to the history as `claimed`
    const after = await rewards(p);
    expect(after.claimable).toHaveLength(0);
    expect(after.history.items[0]).toMatchObject({ id: reward.id, state: 'claimed' });
    expect(after.history.items[0].claimedAt).not.toBeNull();
    expect((await me(p)).rewards).toEqual({ claimableCount: 0, claimableTotal: '0.00' });
  });

  it('claim-all pays everything claimable in one go, once; with nothing left it says so', async () => {
    const p = await newPlayer(t);
    await insertBet(p, 'pool-dice', '1000.00', new Date(Date.now() - 3600_000));
    expect((await rewards(p)).claimableTotal).toBe('1.25');
    const k = key();
    const res = await post(p, '/vip/rewards/claim-all', { idempotencyKey: k }).expect(200);
    expect(res.body).toMatchObject({ replayed: false, total: '1.25', playBalance: '1001.25' });
    expect(res.body.claimed).toHaveLength(2);
    const replay = await post(p, '/vip/rewards/claim-all', { idempotencyKey: k }).expect(200);
    expect(replay.body.replayed).toBe(true);
    expect(await balanceOf(p)).toBe('1001.25');
    const empty = await post(p, '/vip/rewards/claim-all', { idempotencyKey: key() }).expect(409);
    expect(empty.body.error.details).toMatchObject({ reason: 'NOTHING_TO_CLAIM' });
  });

  it('parallel claims of the same reward pay it once', async () => {
    const p = await newPlayer(t);
    await insertBet(p, 'pool-dice', '600.00', new Date(Date.now() - 3600_000));
    const reward = (await rewards(p)).claimable[0];
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        post(p, `/vip/rewards/${reward.id}/claim`, { idempotencyKey: key() }),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect(await balanceOf(p)).toBe('1000.50');
  });

  it('refuses another player’s reward and an unknown one; validates the key', async () => {
    const a = await newPlayer(t);
    const b = await newPlayer(t);
    await insertBet(a, 'pool-dice', '600.00', new Date(Date.now() - 3600_000));
    const reward = (await rewards(a)).claimable[0];
    await post(b, `/vip/rewards/${reward.id}/claim`, { idempotencyKey: key() }).expect(404);
    await post(a, `/vip/rewards/00000000-0000-4000-8000-000000000000/claim`, {
      idempotencyKey: key(),
    }).expect(404);
    await post(a, `/vip/rewards/not-a-uuid/claim`, { idempotencyKey: key() }).expect(400);
    await post(a, `/vip/rewards/${reward.id}/claim`, {}).expect(400);
    await post(a, `/vip/rewards/${reward.id}/claim`, { idempotencyKey: 'short' }).expect(400);
    expect(await balanceOf(a)).toBe('1000.00');
  });

  it('`credited` follows the BOOKED grant, not the reward source: a seeded reward the player really claims is credited (runner#5)', async () => {
    const p = await newPlayer(t);
    const base = {
      userId: p.userId,
      kind: 'weekly',
      tier: 'gold' as const,
      amount: '5.30',
      basisPoints: 1326,
      availableAt: new Date('2026-11-23T10:00:00Z'),
      source: 'demo_seed',
      termsVersion: '2026-12-01.1',
    };
    // the seeded persona's OLD reward: marked claimed WITHOUT a credit (grant key null) — history only
    const old = await t.prisma.vipReward.create({ data: { ...base, periodKey: '2026-11-09' } });
    await t.prisma.vipRewardClaim.create({
      data: {
        rewardId: old.id,
        userId: p.userId,
        amount: '5.30',
        grantKey: null,
        idempotencyKey: key(),
      },
    });
    // the seeded reward that is left CLAIMABLE (what the demo account's tester will click)
    const open = await t.prisma.vipReward.create({ data: { ...base, periodKey: '2026-11-16' } });
    const before = await rewards(p);
    expect(before.claimable.map((r: { id: string }) => r.id)).toEqual([open.id]);
    expect(before.claimable[0]).toMatchObject({
      source: 'demo_seed',
      state: 'available',
      credited: false,
    });
    expect(before.history.items.find((r: { id: string }) => r.id === old.id)).toMatchObject({
      source: 'demo_seed',
      state: 'claimed',
      credited: false, // nothing was credited for that row: the label may say so
    });
    const start = await balanceOf(p);
    await post(p, `/vip/rewards/${open.id}/claim`, { idempotencyKey: key() }).expect(200);
    expect(start).toBe('1000.00');
    expect(await balanceOf(p)).toBe('1005.30'); // exactly the reward, as a DEMO grant
    const after = await rewards(p);
    const claimed = after.history.items.find((r: { id: string }) => r.id === open.id);
    // same `source`, but a grant WAS booked → credited, so the UI must not say "nothing credited"
    expect(claimed).toMatchObject({ source: 'demo_seed', state: 'claimed', credited: true });
    expect(after.history.items.find((r: { id: string }) => r.id === old.id)).toMatchObject({
      credited: false,
    });
    // a normal earned reward: unclaimed → false, claimed → true
    const q = await newPlayer(t);
    await insertBet(q, 'pool-dice', '600.00', new Date(Date.now() - 3600_000));
    const reward = (await rewards(q)).claimable[0];
    expect(reward).toMatchObject({ source: 'earned', credited: false });
    await post(q, `/vip/rewards/${reward.id}/claim`, { idempotencyKey: key() }).expect(200);
    expect((await rewards(q)).history.items[0]).toMatchObject({
      id: reward.id,
      source: 'earned',
      credited: true,
    });
    expect(
      (await me(q)).levels.find(
        (l: { reward: { id: string } | null }) => l.reward?.id === reward.id,
      ),
    ).toBeTruthy();
  });

  it('refuses an unexpected key — a currency never rides along silently (runner#11)', async () => {
    const p = await newPlayer(t);
    await insertBet(p, 'pool-dice', '600.00', new Date(Date.now() - 3600_000));
    const reward = (await rewards(p)).claimable[0];
    for (const extra of [{ currency: 'USDT' }, { currency: 'DEMO' }, { address: '0xabc' }]) {
      const one = await post(p, `/vip/rewards/${reward.id}/claim`, {
        idempotencyKey: key(),
        ...extra,
      }).expect(400);
      expect(one.body.error.code).toBe('VALIDATION_FAILED');
      await post(p, '/vip/rewards/claim-all', { idempotencyKey: key(), ...extra }).expect(400);
    }
    expect(await balanceOf(p)).toBe('1000.00'); // nothing was paid by a refused request
    await post(p, `/vip/rewards/${reward.id}/claim`, { idempotencyKey: key() }).expect(200);
  });

  it('the reward and claim rows are append-only', async () => {
    const p = await newPlayer(t);
    await insertBet(p, 'pool-dice', '600.00', new Date(Date.now() - 3600_000));
    const reward = (await rewards(p)).claimable[0];
    await post(p, `/vip/rewards/${reward.id}/claim`, { idempotencyKey: key() }).expect(200);
    await expect(
      t.prisma.vipReward.update({ where: { id: reward.id }, data: { amount: '999' } }),
    ).rejects.toThrow();
    const claim = await t.prisma.vipRewardClaim.findFirstOrThrow({
      where: { rewardId: reward.id },
    });
    await expect(
      t.prisma.vipRewardClaim.update({ where: { id: claim.id }, data: { amount: '999' } }),
    ).rejects.toThrow();
    await expect(
      t.prisma.vipRewardClaim.create({
        data: { rewardId: reward.id, userId: p.userId, amount: '0.50', idempotencyKey: key() },
      }),
    ).rejects.toThrow(); // one claim per reward, by the database
  });
});

describe('weekly and monthly rewards — published rates, calculated at the published time', () => {
  const at = (iso: string) => clock.set(day(iso));
  afterAll(() => clock.set(null));

  it('Silver earns a weekly reward calculated Monday 10:00 UTC: points × 2.00 ÷ 1,000, rounded down; Bronze earns none', async () => {
    const silver = await newPlayer(t);
    const bronze = await newPlayer(t);
    // week Mon 23 Feb – Sun 1 Mar 2026
    await insertBet(silver, 'pool-dice', '1500.00', day('2026-02-25T10:00:00'));
    await insertBet(silver, 'pool-dice', '1501.00', day('2026-02-26T10:00:00'));
    await insertBet(bronze, 'pool-dice', '400.00', day('2026-02-25T10:00:00'));
    at('2026-03-02T09:59:59');
    expect(
      (await rewards(silver)).claimable.filter((r: { kind: string }) => r.kind === 'weekly'),
    ).toEqual([]);
    at('2026-03-02T10:00:00');
    const view = await rewards(silver);
    const weekly = view.claimable.filter((r: { kind: string }) => r.kind === 'weekly');
    expect(weekly).toHaveLength(1);
    expect(weekly[0]).toMatchObject({
      title: 'Weekly reward — Silver',
      detail: 'Your play Mon 23 Feb – Sun 1 Mar 2026',
      periodKey: '2026-02-23',
      tier: 'silver',
      basisPoints: 3001,
      amount: weeklyRewardAmount(3001, 'silver'), // 6.00
      state: 'available',
      availableAt: '2026-03-02T10:00:00.000Z',
    });
    expect(weekly[0].amount).toBe('6.00');
    expect(
      (await rewards(bronze)).claimable.filter((r: { kind: string }) => r.kind === 'weekly'),
    ).toEqual([]);
    // creating it again (reading again) never duplicates it
    await rewards(silver);
    expect(
      await t.prisma.vipReward.count({ where: { userId: silver.userId, kind: 'weekly' } }),
    ).toBe(1);
    // claim it: DEMO credits to the play balance
    clock.set(null);
    const claim = await post(silver, `/vip/rewards/${weekly[0].id}/claim`, {
      idempotencyKey: key(),
    }).expect(200);
    expect(claim.body.claimed[0]).toMatchObject({ kind: 'weekly', amount: '6.00' });
    expect(claim.body.playBalance).toBe('1006.00');
  });

  it('money#1: a backlog larger than one sync batch is rewarded from the FULL ledger, never from the partial batch its period ended in', async () => {
    const p = await newPlayer(t);
    // 12 settled bets of 600.00 in one past week (Mon 9 Mar – Sun 15 Mar 2026) = 7,200 points; the sync batch is 5 bets
    for (let i = 0; i < 12; i++) {
      await insertBet(p, 'pool-dice', '600.00', day(`2026-03-1${i % 3}T1${i % 10}:00:00`));
    }
    const points = t.app.get(VipPointsService);
    const original = points.batchSize;
    points.batchSize = 5;
    try {
      at('2026-03-16T10:05:00'); // the week is calculated (Monday 10:00 UTC) and the player reads the page for the first time
      await me(p);
      expect(await t.prisma.vipPointEntry.count({ where: { userId: p.userId } })).toBe(5);
      // a FULL batch means more bets are waiting: no reward is made from the 3,000 points of the first batch
      expect(await t.prisma.vipReward.count({ where: { userId: p.userId, kind: 'weekly' } })).toBe(0);
      await me(p);
      expect(await t.prisma.vipPointEntry.count({ where: { userId: p.userId } })).toBe(10);
      expect(await t.prisma.vipReward.count({ where: { userId: p.userId, kind: 'weekly' } })).toBe(0);
      await me(p); // the last page (2 bets < batch): the backlog is drained, the reward is made from every point
      expect(await t.prisma.vipPointEntry.count({ where: { userId: p.userId } })).toBe(12);
      const weekly = await t.prisma.vipReward.findMany({ where: { userId: p.userId, kind: 'weekly' } });
      expect(weekly).toHaveLength(1);
      expect(weekly[0]).toMatchObject({
        periodKey: '2026-03-09',
        basisPoints: 7200,
        tier: tierForPoints(7200),
      });
      expect(weekly[0]!.amount.toFixed(2)).toBe(weeklyRewardAmount(7200, tierForPoints(7200)));
      // more reads never change it (unique per period, never recalculated) and the ledger equals the reward basis
      await me(p);
      const again = await t.prisma.vipReward.findMany({ where: { userId: p.userId, kind: 'weekly' } });
      expect(again).toHaveLength(1);
      expect(again[0]!.basisPoints).toBe(7200);
    } finally {
      points.batchSize = original;
    }
  });

  it('money#1: a backlog of exactly one batch is rewarded by the next read (no entry, no partial reward in between)', async () => {
    const p = await newPlayer(t);
    for (let i = 0; i < 4; i++) {
      await insertBet(p, 'pool-dice', '800.00', day(`2026-03-1${i}T12:00:00`));
    }
    const points = t.app.get(VipPointsService);
    const original = points.batchSize;
    points.batchSize = 4;
    try {
      at('2026-03-16T10:05:00');
      await me(p);
      expect(await t.prisma.vipReward.count({ where: { userId: p.userId, kind: 'weekly' } })).toBe(0);
      await me(p); // nothing left to turn into points: the batch is not full, the period is materialised
      const weekly = await t.prisma.vipReward.findMany({ where: { userId: p.userId, kind: 'weekly' } });
      expect(weekly).toHaveLength(1);
      expect(weekly[0]!.basisPoints).toBe(3200);
    } finally {
      points.batchSize = original;
    }
  });

  it('the tier that counts is the tier at the END of the week (rolling 365-day total)', async () => {
    const p = await newPlayer(t);
    // earlier play puts the player into Gold; the week itself only has 500 points
    await insertBet(p, 'pool-dice', '8200.00', day('2026-01-10T10:00:00'));
    await insertBet(p, 'pool-dice', '500.00', day('2026-02-25T10:00:00'));
    at('2026-03-02T10:00:00');
    const weekly = (await rewards(p)).claimable.find(
      (r: { kind: string; periodKey: string }) =>
        r.kind === 'weekly' && r.periodKey === '2026-02-23',
    );
    expect(weekly).toMatchObject({ tier: 'gold', basisPoints: 500, amount: '2.00' }); // 500 × 4.00 ÷ 1,000
  });

  it('Platinum also earns a monthly reward on the 1st at 10:00 UTC; Gold does not', async () => {
    const plat = await newPlayer(t);
    const gold = await newPlayer(t);
    // Feb 2026: 25,000 points for Platinum (≥ 20,000), 9,000 for Gold
    for (const d of ['02-03', '02-10', '02-17', '02-24']) {
      await insertBet(plat, 'pool-dice', '6250.00', day(`2026-${d}T10:00:00`));
    }
    await insertBet(gold, 'pool-dice', '9000.00', day('2026-02-10T10:00:00'));
    at('2026-03-01T09:59:59');
    expect(
      (await rewards(plat)).claimable.filter((r: { kind: string }) => r.kind === 'monthly'),
    ).toEqual([]);
    at('2026-03-01T10:00:00');
    const monthly = (await rewards(plat)).claimable.filter(
      (r: { kind: string }) => r.kind === 'monthly',
    );
    expect(monthly).toHaveLength(1);
    expect(monthly[0]).toMatchObject({
      title: 'Monthly reward — Platinum',
      periodKey: '2026-02',
      tier: 'platinum',
      basisPoints: 25000,
      amount: '50.00', // 25,000 × 2.00 ÷ 1,000
    });
    expect(
      (await rewards(gold)).claimable.filter((r: { kind: string }) => r.kind === 'monthly'),
    ).toEqual([]);
  });
});

describe('self-excluded and cooling-off players neither accrue nor claim', () => {
  it('a break pauses accrual and every claim (403 SELF_EXCLUDED), and the pages say why; nothing is lost', async () => {
    const p = await newPlayer(t);
    await insertBet(p, 'pool-dice', '600.00', new Date(Date.now() - 4 * 3600_000));
    const reward = (await rewards(p)).claimable[0];
    expect((await me(p)).progress.statusPoints).toBe(600);
    // a break starts; a bet that settles during it
    await t.prisma.rgSelfExclusion.create({
      data: {
        userId: p.userId,
        duration: '24h',
        startsAt: new Date(Date.now() - 3600_000),
        endsAt: new Date(Date.now() + 23 * 3600_000),
      },
    });
    await insertBet(p, 'pool-dice', '500.00', new Date(Date.now() - 600_000));
    const v = await me(p);
    expect(v.accruing).toBe(false);
    expect(v.eligibility.canClaim).toBe(false);
    expect(v.eligibility.blocked).toMatchObject({ reason: 'cooling_off' });
    expect(v.progress.statusPoints).toBe(600); // the bet of the break earned nothing and is not even counted yet
    const claim = await post(p, `/vip/rewards/${reward.id}/claim`, {
      idempotencyKey: key(),
    }).expect(403);
    expect(claim.body.error.code).toBe('SELF_EXCLUDED');
    await post(p, '/vip/rewards/claim-all', { idempotencyKey: key() }).expect(403);
    expect(await balanceOf(p)).toBe('1000.00');
    // reading stays open: the reward is kept, still unclaimed
    const view = await rewards(p);
    expect(view.eligibility.blocked).toMatchObject({ reason: 'cooling_off' });
    expect(view.claimable.map((r: { id: string }) => r.id)).toContain(reward.id);
  });

  it('bets that settled during an earlier break are recorded with 0 points once the player is back', async () => {
    const p = await newPlayer(t);
    const now = Date.now();
    await t.prisma.rgSelfExclusion.create({
      data: {
        userId: p.userId,
        duration: '24h',
        startsAt: new Date(now - 5 * 3600_000),
        endsAt: new Date(now - 3 * 3600_000),
      },
    });
    await insertBet(p, 'pool-dice', '300.00', new Date(now - 4 * 3600_000)); // during the break
    await insertBet(p, 'pool-dice', '200.00', new Date(now - 2 * 3600_000)); // after it
    const v = await me(p);
    expect(v.accruing).toBe(true);
    expect(v.progress.statusPoints).toBe(200);
    const rows = await t.prisma.vipPointEntry.findMany({
      where: { userId: p.userId },
      orderBy: { earnedAt: 'asc' },
    });
    expect(rows.map((r) => [r.points, r.note])).toEqual([
      [0, 'excluded'],
      [200, null],
    ]);
    const hist = (await get(p, '/vip/points').expect(200)).body.history.items;
    expect(hist.find((h: { excluded: boolean }) => h.excluded)).toMatchObject({
      points: 0,
      detail: '300.00 DEMO credits staked — settled during a break, earns no points',
    });
  });

  it('suspended players and a gaming hold neither accrue nor claim either', async () => {
    const p = await newPlayer(t);
    await insertBet(p, 'pool-dice', '600.00', new Date(Date.now() - 3600_000));
    const reward = (await rewards(p)).claimable[0];
    const admin = await createAdmin(t, 'compliance');
    await t.prisma.userRestriction.create({
      data: {
        userId: p.userId,
        type: 'gaming_blocked',
        reason: 'e2e hold',
        appliedByAdminId: admin.id,
      },
    });
    const v = await me(p);
    expect(v.accruing).toBe(false);
    expect(v.eligibility.blocked).toMatchObject({ reason: 'gaming_blocked' });
    await post(p, `/vip/rewards/${reward.id}/claim`, { idempotencyKey: key() }).expect(403);
  });

  it('a player who has not finished onboarding can neither read VIP data nor claim (403 ONBOARDING_REQUIRED)', async () => {
    const p = await newPlayer(t, { onboard: false });
    for (const path of ['/vip/me', '/vip/points', '/vip/rewards']) {
      const res = await get(p, path).expect(403);
      expect(res.body.error.code).toBe('ONBOARDING_REQUIRED');
    }
    await post(p, '/vip/rewards/claim-all', { idempotencyKey: key() }).expect(403);
    expect(await t.prisma.vipPointEntry.count({ where: { userId: p.userId } })).toBe(0);
  });
});

describe('points history and the weekly view', () => {
  it('lists bets and level-ups newest first with the running status total, and filters by group', async () => {
    const p = await newPlayer(t);
    const now = Date.now();
    await insertBet(p, 'orbit-rush', '300.00', new Date(now - 5 * 3600_000));
    await insertBet(p, 'twenty-one', '250.00', new Date(now - 4 * 3600_000));
    await insertBet(p, 'pool-dice', '100.00', new Date(now - 3 * 3600_000));
    const all = (await get(p, '/vip/points?pageSize=10').expect(200)).body;
    expect(all.statusPoints).toBe(650);
    expect(all.history.total).toBe(4); // 3 bets + the level-up to Bronze II (500 points)
    expect(all.history.items.map((h: { title: string }) => h.title).sort()).toEqual(
      ['Level up — Bronze II (Level 2)', 'Orbit Rush', 'Pool Dice', 'Twenty-One'].sort(),
    );
    const times = all.history.items.map((h: { at: string }) => h.at);
    expect([...times].sort().reverse()).toEqual(times);
    const bets = all.history.items.filter((h: { kind: string }) => h.kind === 'bet');
    expect(bets.map((b: { balance: number }) => b.balance)).toEqual([650, 550, 300]);
    expect(bets.map((b: { group: string }) => b.group)).toEqual([
      'originals',
      'table',
      'originals',
    ]);
    const table = (await get(p, '/vip/points?filter=table').expect(200)).body;
    expect(table.history.items.map((h: { title: string }) => h.title)).toEqual(['Twenty-One']);
    expect(table.history.total).toBe(1);
    const vip = (await get(p, '/vip/points?filter=vip').expect(200)).body;
    expect(vip.history.items).toHaveLength(1);
    expect(vip.history.items[0]).toMatchObject({ kind: 'level_up', group: 'vip', points: 0 });
    const page2 = (await get(p, '/vip/points?pageSize=2&page=2').expect(200)).body;
    expect(page2.history).toMatchObject({ page: 2, pageSize: 2, total: 4 });
    expect(page2.history.items).toHaveLength(2);
    // weekly bars: 8 weeks, oldest first, the last one is the running week
    expect(all.weekly).toHaveLength(8);
    expect(all.weekly[7].current).toBe(true);
    await get(p, '/vip/points?filter=pool').expect(400);
    await get(p, '/vip/points?pageSize=500').expect(400);
  });
});

describe('no path edits points, a level, a reward or a balance', () => {
  it('has no admin or write route for the ledger', async () => {
    for (const [method, path] of [
      ['patch', '/admin/vip/1'],
      ['post', '/admin/vip/points'],
      ['post', '/admin/vip/grant'],
      ['put', '/admin/vip/levels'],
      ['post', '/vip/points'],
      ['patch', '/vip/me'],
      ['put', '/vip/levels/14'],
      ['post', '/vip/grant'],
      ['delete', '/vip/rewards/00000000-0000-4000-8000-000000000000'],
    ] as const) {
      const res = await t.http()[method](path).send({});
      expect([401, 404], `${method} ${path}`).toContain(res.status);
    }
  });
});
