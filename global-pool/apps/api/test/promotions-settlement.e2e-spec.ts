/**
 * promotions — settlement, lock order and job coverage (money#0, money#5):
 *  - the tournament settlement never holds the audit-chain lock while it takes a per-player lock, so it cannot deadlock
 *    (Postgres 40P01) with a winner's claim — proven by replaying the exact lock order of a claim by hand AND with real
 *    claim requests, repeatedly;
 *  - the settlement is split: ONE short transaction freezes the ranking (bulk insert, no per-player lock), then each prize
 *    is credited in its own short per-player transaction — idempotent, replay-safe, a crash between the two steps is
 *    finished by the job;
 *  - it scales (thousands of participants in seconds, an audited bystander request is not blocked for the whole run);
 *  - every missed week is created + settled, and the welcome sweep visits EVERY active bonus (> 500).
 */
import { TOURNAMENT, PROMO_TERMS_VERSION, WELCOME_OFFER } from '@gp/shared/promotions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GameClock } from '../src/modules/games/engine/games-common';
import { TournamentService } from '../src/modules/promotions/tournament.service';
import { WelcomeService } from '../src/modules/promotions/welcome.service';
import { bearer, createTestApp, newPlayer, uid, type TestApp, type TestPlayer } from './helpers';
import { pickFreeWeeks } from './promotions-weeks';

/** Serialises appends to the audit hash chain (`AuditService`) — taken LAST by every payout. */
const AUDIT_CHAIN_LOCK = 7_262_001;
const DAY = 86_400_000;

let t: TestApp;
let clock: GameClock;
let chainId: string;
let roundIndex = 1;

beforeAll(async () => {
  t = await createTestApp();
  clock = t.app.get(GameClock);
  const chain = await t.prisma.crashChain.create({
    // INACTIVE and exhausted: the live Orbit Rush engine (and the other e2e files) never use it
    data: {
      length: 10,
      terminalSeedEnc: 'e2e',
      commitment: `settle-${uid()}`,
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const freeWeeks = (n: number) => pickFreeWeeks(t.prisma, n);
const at = (base: number, day: number, hhmmss = '00:00:00') => {
  const [h, m, s] = hhmmss.split(':').map(Number);
  return new Date(base + day * DAY + ((h! * 60 + m!) * 60 + s!) * 1000);
};
const weekKey = (base: number) => new Date(base).toISOString().slice(0, 10);

/** A settled Orbit Rush bet in its own crashed round. */
async function insertCrashBet(p: TestPlayer, stake: string, when: Date) {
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
      userId: p.userId,
      stake,
      status: 'lost',
      payout: '0',
      currency: 'DEMO',
      idempotencyKey: key(),
      createdAt: when,
    },
  });
}

/** Creates the window of the week (as opening the public tournament page does) and returns its id. */
async function openWindow(base: number): Promise<string> {
  clock.set(at(base, 3, '12:00:00'));
  const res = await t.http().get(`/promotions/tournament`).expect(200);
  clock.set(null);
  return res.body.tournament.id as string;
}

/** Three ranked players: A (rank 1), B (rank 2, 500.00), C (rank 3, 250.00). */
async function threeWinners(base: number) {
  const [a, b, c] = await Promise.all([newPlayer(t), newPlayer(t), newPlayer(t)]);
  await insertCrashBet(a, '3000.00', at(base, 1, '10:00:00'));
  await insertCrashBet(b, '2000.00', at(base, 1, '11:00:00'));
  await insertCrashBet(c, '1000.00', at(base, 1, '12:00:00'));
  return { a, b, c };
}

describe("lock order — settlement vs a winner's claim (money#0, Postgres 40P01)", () => {
  it('a claim that holds the player lock and waits for the audit chain cannot deadlock the settlement (replayed by hand, repeated)', async () => {
    const svc = t.app.get(TournamentService);
    for (let round = 0; round < 3; round++) {
      const base = await freeWeeks(1);
      const { a, b } = await threeWinners(base);
      const id = await openWindow(base);
      const aBefore = await balanceOf(a);
      const bBefore = await balanceOf(b);

      // B's claim, with the EXACT lock order of every claim: player advisory lock → … → the audit-chain lock (last)
      let release!: () => void;
      const mayContinue = new Promise<void>((r) => (release = r));
      let acquired!: () => void;
      const holding = new Promise<void>((r) => (acquired = r));
      const claim = t.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`promotions:${b.userId}`}))`;
          acquired();
          await mayContinue;
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AUDIT_CHAIN_LOCK})`;
          return 'claim committed';
        },
        { timeout: 40_000, maxWait: 10_000 },
      );
      await holding;

      // the settlement runs; with the OLD code it takes the audit lock for rank 1 and then waits for B's player lock
      const settling = svc.settleDue(at(base, 7, '00:05:00'));
      // …wait until it IS blocked on a player lock, then let the claim ask for the audit chain
      const deadline = Date.now() + 20_000;
      for (;;) {
        const waiting = await t.prisma.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`;
        if ((waiting[0]?.n ?? 0) >= 1) break;
        if (Date.now() > deadline) throw new Error('the settlement never reached the player lock');
        await sleep(25);
      }
      release();
      const [claimed, settled] = await Promise.allSettled([claim, settling]);
      expect(claimed, `round ${round}: the claim transaction`).toMatchObject({
        status: 'fulfilled',
      });
      expect(settled, `round ${round}: the settlement`).toMatchObject({ status: 'fulfilled' });
      const run = (settled as PromiseFulfilledResult<{ settled: string[] }>).value;
      expect(run.settled).toContain(id);
      // nothing lost, nothing doubled
      expect(Number(await balanceOf(a)) - Number(aBefore)).toBe(1000);
      expect(Number(await balanceOf(b)) - Number(bBefore)).toBe(500);
      expect(
        await t.prisma.promoClaim.count({
          where: { kind: 'tournament_prize', claimKey: { startsWith: `tournament:${id}:` } },
        }),
      ).toBe(3);
    }
  });

  it('real claim requests of the ranked players racing the settlement never fail (200, no 500) and never double-pay', async () => {
    const svc = t.app.get(TournamentService);
    for (let round = 0; round < 4; round++) {
      const base = await freeWeeks(1);
      const { a, b, c } = await threeWinners(base);
      const id = await openWindow(base);
      const before = new Map<string, string>();
      for (const p of [a, b, c]) before.set(p.userId, await balanceOf(p));
      // the daily reset (00:00 UTC) is one minute before the settlement tick: everybody claims while it runs
      clock.set(at(base, 7, '00:05:00'));
      const results = await Promise.all([
        svc.settleDue(at(base, 7, '00:05:00')),
        ...[a, b, c, b, c].map((p) =>
          post(p, '/promotions/daily/claim', { idempotencyKey: key() }),
        ),
      ]);
      clock.set(null);
      const [run, ...claims] = results as [{ settled: string[] }, ...{ status: number }[]];
      expect(run.settled).toContain(id);
      // each distinct player's daily claim is 200 once; the repeat by the same player is a clean 409 — never a 500
      expect(claims.map((r) => r.status).sort()).toEqual([200, 200, 200, 409, 409]);
      expect(Number(await balanceOf(a)) - Number(before.get(a.userId))).toBe(1000 + 0.5);
      expect(Number(await balanceOf(b)) - Number(before.get(b.userId))).toBe(500 + 0.5);
      expect(Number(await balanceOf(c)) - Number(before.get(c.userId))).toBe(250 + 0.5);
    }
  });
});

describe('settlement = a short freeze + one short transaction per prize (idempotent, replay-safe)', () => {
  it('a crash between the freeze and the payments is finished by the next job run — exactly once, even from two workers', async () => {
    const svc = t.app.get(TournamentService);
    const base = await freeWeeks(1);
    const { a, b, c } = await threeWinners(base);
    const id = await openWindow(base);
    const now = at(base, 7, '00:05:00');
    clock.set(now);
    // step 1 only (the process "died" after it)
    const frozen = await (
      svc as unknown as { freeze(id: string, now: Date): Promise<boolean> }
    ).freeze(id, now);
    expect(frozen).toBe(true);
    const mid = await t.prisma.promoTournament.findUniqueOrThrow({ where: { id } });
    expect(mid).toMatchObject({ status: 'settled', payoutsCompletedAt: null });
    expect(
      await t.prisma.promoTournamentResult.count({ where: { tournamentId: id, paidAt: null } }),
    ).toBe(3);
    // the freeze itself is final and idempotent
    expect(await svc.settle(id, now)).toBe(false);
    // two workers run the job at the same moment
    const [r1, r2] = await Promise.all([svc.settleDue(now), svc.settleDue(now)]);
    expect([...r1.distributed, ...r2.distributed]).toContain(id);
    const done = await t.prisma.promoTournament.findUniqueOrThrow({ where: { id } });
    expect(done.payoutsCompletedAt).not.toBeNull();
    for (const [p, prize] of [
      [a, 1000],
      [b, 500],
      [c, 250],
    ] as const) {
      expect(
        await t.prisma.promoClaim.count({
          where: { userId: p.userId, claimKey: `tournament:${id}:${p.userId}` },
        }),
      ).toBe(1);
      expect(
        await t.prisma.demoCreditEntry.count({
          where: { userId: p.userId, kind: 'grant', grantKey: `tournament:${id}:${p.userId}` },
        }),
      ).toBe(1);
      expect(Number(await balanceOf(p))).toBe(1000 + prize);
    }
    // a later run changes nothing
    const again = await svc.settleDue(at(base, 7, '00:09:00'));
    expect(again.settled).not.toContain(id);
    expect(again.distributed).not.toContain(id);
    expect(await svc.distribute(id, now)).toMatchObject({
      paid: 0,
      held: 0,
      failed: 0,
      complete: true,
    });
    expect(
      await t.prisma.auditLog.count({
        where: { action: 'promotions.tournament.prizes_distributed', targetId: id },
      }),
    ).toBe(1);
    expect(
      await t.prisma.auditLog.count({
        where: { action: 'promotions.tournament.settled', targetId: id },
      }),
    ).toBe(1);
    clock.set(null);
  });

  it('settles thousands of participants in seconds and never blocks an audited request for the whole run', async () => {
    const svc = t.app.get(TournamentService);
    const N = 4000;
    const base = await freeWeeks(1);
    const tag = uid();
    await t.prisma.user.createMany({
      data: Array.from({ length: N }, (_, i) => ({
        publicId: `GP-B${tag}${i}`,
        status: 'active' as const,
        onboardedAt: new Date(),
        isDemo: true,
      })),
    });
    const users = await t.prisma.user.findMany({
      where: { publicId: { startsWith: `GP-B${tag}` } },
      select: { id: true, publicId: true },
      orderBy: { publicId: 'asc' },
    });
    expect(users).toHaveLength(N);
    const round = await t.prisma.crashRound.create({
      data: {
        chainId,
        chainIndex: roundIndex++,
        status: 'crashed',
        commitment: 'c'.repeat(64),
        seed: 's'.repeat(64),
        crashPoint: '2.00',
        bettingOpensAt: at(base, 1),
        startedAt: at(base, 1),
        crashedAt: at(base, 1, '10:00:00'),
      },
    });
    await t.prisma.crashBet.createMany({
      data: users.map((u, i) => ({
        roundId: round.id,
        userId: u.id,
        stake: `${i + 1}.00`, // distinct points → a deterministic ranking
        status: 'lost' as const,
        payout: '0',
        currency: 'DEMO',
        idempotencyKey: `bulk-${tag}-${i}`,
        createdAt: at(base, 1, '10:00:00'),
      })),
    });
    const id = await openWindow(base);

    // an audited bystander request (it writes one audit row) repeats while the settlement runs
    const bystander = await newPlayer(t);
    let running = true;
    const latencies: number[] = [];
    const loop = (async () => {
      let on = true;
      while (running) {
        const started = Date.now();
        await t
          .http()
          .put('/community/preferences')
          .set(bearer(bystander.token))
          .send({ showOnPublicBoards: on })
          .expect(200);
        latencies.push(Date.now() - started);
        on = !on;
      }
    })();
    const started = Date.now();
    const run = await svc.settleDue(at(base, 7, '00:05:00'));
    const took = Date.now() - started;
    running = false;
    await loop;

    expect(run.settled).toContain(id);
    expect(await t.prisma.promoTournamentResult.count({ where: { tournamentId: id } })).toBe(N);
    // top 20 are paid (published pool 2,500.00), nobody else
    expect(
      await t.prisma.promoTournamentResult.count({
        where: { tournamentId: id, paidAt: { not: null } },
      }),
    ).toBe(TOURNAMENT.topPaid);
    const first = await t.prisma.promoTournamentResult.findFirstOrThrow({
      where: { tournamentId: id, rank: 1 },
    });
    expect(first.userId).toBe(users[N - 1]!.id);
    expect(first.points).toBe(N);
    // "in seconds": the old single-transaction settlement cost ~0.85 ms per participant PLUS the audit lock for all of it
    expect(took, `settle of ${N} participants took ${took} ms`).toBeLessThan(20_000);
    // the audit chain is held only for the last statement of the freeze and for each short prize transaction
    expect(latencies.length).toBeGreaterThan(0);
    const worst = Math.max(...latencies);
    expect(
      worst,
      `slowest audited request during a ${took} ms settlement: ${worst} ms (n=${latencies.length})`,
    ).toBeLessThan(Math.max(1500, took * 0.6));
    console.info(
      `settlement of ${N} participants: ${took} ms; slowest audited bystander request ${worst} ms (n=${latencies.length})`,
    );
  }, 180_000);
});

describe('job coverage — every missed week is settled; the welcome sweep visits every active bonus', () => {
  afterAll(() => clock.set(null));

  it('creates and settles EVERY missed week that has bets (not only the current one); weeks nobody played get no window', async () => {
    const svc = t.app.get(TournamentService);
    const base0 = await freeWeeks(7);
    const w = (k: number) => base0 + k * 7 * DAY;
    const [p, q, r] = await Promise.all([newPlayer(t), newPlayer(t), newPlayer(t)]);
    // week 0 existed (someone opened the page); weeks 2 and 4 have bets but NO window; week 3 and 5 are empty; "now" is week 6
    await openWindow(w(0));
    await insertCrashBet(p, '900.00', at(w(2), 2, '10:00:00'));
    await insertCrashBet(q, '800.00', at(w(2), 2, '11:00:00'));
    await insertCrashBet(q, '700.00', at(w(4), 1, '10:00:00'));
    await insertCrashBet(r, '600.00', at(w(4), 1, '11:00:00'));
    const pBefore = await balanceOf(p);
    const qBefore = await balanceOf(q);
    const rBefore = await balanceOf(r);
    const now = at(w(6), 0, '00:30:00');
    clock.set(now);
    const run = await svc.settleDue(now);
    clock.set(null);

    const windows = await t.prisma.promoTournament.findMany({
      where: { slug: TOURNAMENT.slug, startsAt: { gte: new Date(w(0)), lte: new Date(w(6)) } },
      orderBy: { startsAt: 'asc' },
    });
    expect(windows.map((x) => x.startsAt.toISOString().slice(0, 10))).toEqual(
      [0, 2, 4, 6].map((k) => weekKey(w(k))), // 0 existed; 2 and 4 are the missed weeks with bets; 6 is the current week
    );
    expect(windows.map((x) => x.status)).toEqual(['settled', 'settled', 'settled', 'scheduled']);
    // weeks 0 (empty), 2 and 4 were settled by THIS run (other leftover windows of earlier runs may be settled with them)
    for (const x of windows.slice(0, 3)) expect(run.settled).toContain(x.id);
    // week 2: p 900 > q 800 → 1000 / 500;  week 4: q 700 > r 600 → 1000 / 500
    expect(Number(await balanceOf(p)) - Number(pBefore)).toBe(1000);
    expect(Number(await balanceOf(q)) - Number(qBefore)).toBe(500 + 1000);
    expect(Number(await balanceOf(r)) - Number(rBefore)).toBe(500);
    const view = (
      await t
        .http()
        .get(`/promotions/tournament?week=${weekKey(w(4))}`)
        .expect(200)
    ).body;
    expect(view.tournament.status).toBe('settled');
    expect(view.leaderboard.map((x: { points: number }) => x.points)).toEqual([700, 600]);
    // a second run settles nothing and pays nothing more
    clock.set(now);
    const again = await svc.settleDue(now);
    clock.set(null);
    for (const x of windows.slice(0, 3)) expect(again.settled).not.toContain(x.id);
    expect(Number(await balanceOf(q)) - Number(qBefore)).toBe(1500);
  });

  it('sweepAll visits EVERY active bonus: more than one page (520 > 500) and a small page size alike', async () => {
    const welcome = t.app.get(WelcomeService);
    const stamp = uid();
    // the first sweep moment is far in the past of every other test's data, so only these grants are due
    const expires = new Date('2001-01-05T23:59:59Z');
    const now = new Date('2001-02-01T00:00:00Z');
    const make = async (n: number, tag: string) => {
      await t.prisma.user.createMany({
        data: Array.from({ length: n }, (_, i) => ({
          publicId: `GP-W${tag}${i}`,
          status: 'active' as const,
          onboardedAt: new Date('2001-01-01T00:00:00Z'),
          isDemo: true,
        })),
      });
      const users = await t.prisma.user.findMany({
        where: { publicId: { startsWith: `GP-W${tag}` } },
        select: { id: true },
      });
      await t.prisma.promoBonusGrant.createMany({
        data: users.map((u) => ({
          userId: u.id,
          offerKey: WELCOME_OFFER.key,
          termsVersion: PROMO_TERMS_VERSION,
          consentText: 'e2e',
          consentAt: new Date('2001-01-01T00:00:00Z'),
          bonusAmount: '50.00',
          wageringRequired: '1500.00',
          maxBet: '5.00',
          status: 'active',
          creditedAt: new Date('2001-01-01T00:00:00Z'),
          expiresAt: expires,
          idempotencyKey: `sweep-${tag}-${u.id}`,
        })),
      });
      return users.map((u) => u.id);
    };
    // small pages first: 8 grants, page size 3 → three pages, every grant swept
    const few = await make(8, `${stamp}a`);
    const checkedFew = await welcome.sweepAll(now, 3);
    expect(checkedFew).toBeGreaterThanOrEqual(8);
    expect(
      await t.prisma.promoBonusGrant.count({ where: { userId: { in: few }, status: 'expired' } }),
    ).toBe(8);
    // > 500 active bonuses with the default page size
    const many = await make(520, `${stamp}b`);
    const checked = await welcome.sweepAll(now);
    expect(checked).toBeGreaterThanOrEqual(520);
    expect(
      await t.prisma.promoBonusGrant.count({ where: { userId: { in: many }, status: 'expired' } }),
    ).toBe(520);
    // nothing was paid for an expired, unfinished bonus
    expect(await t.prisma.promoClaim.count({ where: { userId: { in: many } } })).toBe(0);
  }, 240_000);
});
