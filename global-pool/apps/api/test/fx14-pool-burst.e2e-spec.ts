/**
 * fx14 (verify3 power#0): a stake route must NEVER open a second database connection from inside its bet transaction.
 *
 * The global games switch (S6 `games.simulation.enabled`) is read by `GameConfigService.assertAcceptsNewBets`, which every stake route
 * calls INSIDE `idempotency.run`. Through `FeatureFlagsService` that read used the root client: once the 15 s flag cache had expired
 * and about 2.5x the pool size of bets arrived together, every pool connection was held by a transaction that was waiting for another
 * connection; nothing moved until the pool timeout, the flag query failed with P2024 and the bet answered 500.
 *
 * The API under test runs with a SMALL pool (`connection_limit` in the connection URL), so the failure is deterministic:
 *   - a burst of 4x the pool size right after the caches were dropped must give ZERO 5xx;
 *   - with a pool of exactly ONE connection every stake route must still settle, with every cache cold: any read that goes
 *     through the root client while the bet transaction is open would wait for the only connection and time out.
 */
import { DEMO } from '@gp/shared/demo';
import { FAIR_GAME_SLUGS } from '@gp/shared/fair';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FeatureFlagsService } from '../src/modules/feature-flags/feature-flags.service';
import { GameConfigService } from '../src/modules/admin-games/game-config.service';
import { GeoService } from '../src/modules/compliance/geo.service';
import { CrashEngineService } from '../src/modules/games/engine/crash.service';
import { GameClock } from '../src/modules/games/engine/games-common';
import { bearer, createTestApp, newPlayer, uid, type TestApp, type TestPlayer, tamperFlags } from './helpers';

const POOL = 4;
const POOL_TIMEOUT_S = 4;

function withPool(url: string, limit: number): string {
  const u = new URL(url);
  u.searchParams.set('connection_limit', String(limit));
  u.searchParams.set('pool_timeout', String(POOL_TIMEOUT_S));
  return u.toString();
}

/** Boot the whole API with a pool of `limit` connections (the URL is read when PrismaService is constructed). */
async function appWithPool(limit: number): Promise<TestApp> {
  const base = process.env.DATABASE_URL!;
  process.env.DATABASE_URL = withPool(base, limit);
  try {
    return await createTestApp();
  } finally {
    process.env.DATABASE_URL = base;
  }
}

const key = () => `k-${uid()}`;

async function ensureGames(t: TestApp) {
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
  await tamperFlags(t.prisma, (db) => db.featureFlag.upsert({
    where: { key: 'games.simulation.enabled' },
    create: { key: 'games.simulation.enabled', enabled: true, description: 'Games run as non-monetary simulations' },
    update: { enabled: true },
  }));
}

/** Drop every in-process cache a stake route reads (S6 flag 15 s, game configuration 2 s, geo rules 60 s). */
function coldCaches(t: TestApp) {
  t.app.get(FeatureFlagsService).invalidate();
  t.app.get(GameConfigService).invalidate();
  t.app.get(GeoService).invalidate();
}

const post = (t: TestApp, p: TestPlayer, path: string, body: object) =>
  t.http().post(path).set(bearer(p.token)).send(body);

const STAKES: { path: string; body: Record<string, unknown> }[] = [
  { path: '/games/pool-dice/bets', body: { stake: '1.00', params: { target: '50.50', condition: 'over' } } },
  { path: '/games/double-side/bets', body: { stake: '1.00', params: { pick: 'heads' } } },
  {
    path: '/games/pool-roulette/bets',
    body: { params: { bets: [{ type: 'red', amount: '1.00' }] } },
  },
  { path: '/games/skyline/bets', body: { stake: '1.00', params: { target: '2.00' } } },
  { path: '/games/fortune-ring/bets', body: { stake: '1.00', params: { risk: 'medium', segments: 30 } } },
  { path: '/games/pool-keno/bets', body: { stake: '1.00', params: { picks: [3, 11, 17, 24, 30, 38], risk: 'classic' } } },
  { path: '/games/pinfall/bets', body: { stake: '1.00', params: { rows: 16, risk: 'medium' } } },
  { path: '/games/twenty-one/hands', body: { stake: '1.00' } },
  { path: '/games/vault-sweeper/rounds', body: { stake: '1.00', mines: 3 } },
  { path: '/games/high-card/rounds', body: { stake: '1.00' } },
];

describe(`fx14 power#0: a burst of stakes with a pool of ${POOL} connections, right after the flag cache expired`, () => {
  let t: TestApp;
  let players: TestPlayer[];
  beforeAll(async () => {
    t = await appWithPool(POOL);
    await ensureGames(t);
    players = [];
    for (let i = 0; i < POOL * 4; i++) players.push(await newPlayer(t));
  }, 120_000);
  afterAll(async () => {
    await t.close();
  });

  it('instant bets: 4x the pool size at once answer 201, never 5xx', async () => {
    coldCaches(t);
    const res = await Promise.all(
      players.map((p) =>
        post(t, p, '/games/pool-dice/bets', {
          stake: '1.00',
          params: { target: '50.50', condition: 'over' },
          idempotencyKey: key(),
        }),
      ),
    );
    expect(res.map((r) => r.status).filter((s) => s >= 500)).toEqual([]);
    expect(res.every((r) => r.status === 201)).toBe(true);
  }, 60_000);

  it('stateful rounds (High Card open): 4x the pool size at once answer 201, never 5xx', async () => {
    coldCaches(t);
    const res = await Promise.all(
      players.map((p) => post(t, p, '/games/high-card/rounds', { stake: '1.00', idempotencyKey: key() })),
    );
    expect(res.map((r) => r.status).filter((s) => s >= 500)).toEqual([]);
    expect(res.every((r) => r.status === 201)).toBe(true);
  }, 60_000);

  it('a burst while the games switch is OFF answers 503 GAMES_PAUSED for every request, never 500', async () => {
    await tamperFlags(t.prisma, (db) => db.featureFlag.update({ where: { key: 'games.simulation.enabled' }, data: { enabled: false } }));
    try {
      coldCaches(t);
      const res = await Promise.all(
        players.map((p) =>
          post(t, p, '/games/skyline/bets', { stake: '1.00', params: { target: '2.00' }, idempotencyKey: key() }),
        ),
      );
      expect(res.map((r) => r.status)).toEqual(players.map(() => 503));
      expect(res.every((r) => r.body.error.details.reason === 'GAMES_PAUSED')).toBe(true);
    } finally {
      await tamperFlags(t.prisma, (db) => db.featureFlag.update({ where: { key: 'games.simulation.enabled' }, data: { enabled: true } }));
      coldCaches(t);
    }
  }, 60_000);
});

describe('fx14 power#0: with a pool of ONE connection every stake route settles with every cache cold', () => {
  let t: TestApp;
  let p: TestPlayer;
  beforeAll(async () => {
    t = await appWithPool(1);
    await ensureGames(t);
    p = await newPlayer(t);
  }, 120_000);
  afterAll(async () => {
    t.app.get(GameClock).set(null);
    await t.close();
  });

  it.each(STAKES.map((s) => [s.path, s] as const))('%s', async (_path, s) => {
    coldCaches(t);
    // an open round of a stateful game would refuse the next one: finish nothing, use a fresh player per stateful route
    const player = s.path.includes('/rounds') || s.path.includes('/hands') ? await newPlayer(t) : p;
    coldCaches(t);
    const res = await post(t, player, s.path, { ...s.body, idempotencyKey: key() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }, 60_000);

  // found by running the whole e2e suite with a pool of ONE connection (fx14): the DEMO deposit simulation looked the player's deposit
  // address up through the root client from inside its transaction (`DepositAddressService.forUser`)
  it.each([['instant'], ['progressive']] as const)(
    'DEMO deposit simulation (%s) for a player with no deposit address yet: the address is assigned on the transaction connection',
    async (mode) => {
      const player = await newPlayer(t);
      const res = await t
        .http()
        .post('/dev/deposits/simulate')
        .set(bearer(player.token))
        .send({ network: 'arbitrum', amount: '25.00', mode, idempotencyKey: key() });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.simulated).toBe(true);
      expect(
        await t.prisma.depositAddress.count({ where: { userId: player.userId, network: 'arbitrum' } }),
      ).toBe(1);
    },
  );

  it('Orbit Rush (REST): the betting window bet passes the gate with a single connection', async () => {
    const clock = t.app.get(GameClock);
    const engine = t.app.get(CrashEngineService);
    let T = Date.now();
    const leftover = await t.prisma.crashRound.findFirst({ where: { status: { not: 'crashed' } } });
    if (leftover) {
      T = Math.max(T, leftover.startedAt.getTime() + 200_000);
      clock.set(new Date(T));
      await engine.tick(new Date(T));
    }
    const lastRound = await t.prisma.crashRound.findFirst({ orderBy: { number: 'desc' } });
    T = Math.max(T, (lastRound?.nextRoundAt?.getTime() ?? 0) + 1);
    clock.set(new Date(T));
    const snap = await engine.tick(new Date(T));
    expect(snap.round?.status).toBe('betting');
    const player = await newPlayer(t);
    coldCaches(t);
    const res = await post(t, player, '/games/orbit-rush/bets', { stake: '1.00', idempotencyKey: key() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }, 60_000);
});
