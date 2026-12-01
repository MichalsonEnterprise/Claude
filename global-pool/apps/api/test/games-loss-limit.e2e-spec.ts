/**
 * money#0 (verify3): the DEMO loss limit must hold across DIFFERENT games. Same-game bets were serialised only by the
 * seed-pair row lock; five parallel bets on five games each read the committed loss BEFORE any of them committed and the
 * player exceeded their own limit by a multiple. GamesPolicyService now takes the player's RG advisory lock first in every
 * game transaction (lockPlayer / assertCanPlay / assertCanAddStake).
 *
 * Determinism: the seed pair of each game is pre-seeded with a server seed / client seed chosen OFFLINE (pure engine) so
 * that the bet LOSES (payout <= 4.00 of a 10.00 stake). "Exactly one accepted" is then independent of luck: after the
 * first accepted bet the committed loss is >= 6.00 and 6.00 + 10.00 > 15.00 for every other bet.
 */
import { randomBytes } from 'node:crypto';

import { DEMO } from '@gp/shared/demo';
import {
  FAIR_GAME_SLUGS,
  blackjack,
  commitServerSeed,
  playInstant,
  type FairGameSlug,
  type SeedInput,
} from '@gp/shared/fair';
import { money } from '@gp/shared/money';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { encryptSecret } from '../src/common/crypto';
import { AppConfig } from '../src/config/app-config';
import { ResponsibleGamingService } from '../src/modules/compliance/responsible-gaming.service';
import { GamesPolicyService } from '../src/modules/games/engine/policy.service';
import { bearer, createTestApp, newPlayer, uid, type TestApp, type TestPlayer } from './helpers';

let t: TestApp;

const LIMIT = '15.00';
/** Instant games the probe in the finding used (one param set each). */
const GAMES: { slug: FairGameSlug; params: Record<string, unknown> }[] = [
  { slug: 'pool-dice', params: { target: '50.50', condition: 'over' } },
  { slug: 'double-side', params: { pick: 'heads' } },
  { slug: 'skyline', params: { target: '2.00' } },
  { slug: 'fortune-ring', params: { risk: 'medium', segments: 30 } },
  { slug: 'pinfall', params: { rows: 16, risk: 'medium' } },
];

beforeAll(async () => {
  t = await createTestApp();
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
});
afterAll(async () => {
  await t.close();
});

const key = () => `k-${uid()}${uid()}`;
const post = (p: TestPlayer, path: string, body: object) =>
  t.http().post(path).set(bearer(p.token)).send(body);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Pre-seeds the ACTIVE seed pair of (player, game) with a known server seed + client seed (nonce 0). */
async function seedPair(p: TestPlayer, slug: string, serverSeed: string, clientSeed: string) {
  const game = await t.prisma.game.findUniqueOrThrow({ where: { slug } });
  await t.prisma.gameSession.create({
    data: {
      userId: p.userId,
      gameId: game.id,
      status: 'active',
      serverSeedHash: commitServerSeed(serverSeed),
      serverSeedEnc: encryptSecret(serverSeed, t.app.get(AppConfig).totpKey),
      clientSeed,
      nonce: 0,
    },
  });
}

/** A client seed for which the bet at nonce 0 pays at most `maxPayout` (a heavy loss). Pure engine, no database. */
function losingClientSeed(
  slug: FairGameSlug,
  params: Record<string, unknown>,
  serverSeed: string,
  stake: string,
  maxPayout = '4.00',
): string {
  for (let i = 0; i < 4000; i++) {
    const clientSeed = `loss-${i}`;
    const seed: SeedInput = { serverSeed, clientSeed, nonce: 0 };
    if (money(playInstant(slug, seed, params, stake).payout).lte(maxPayout)) return clientSeed;
  }
  throw new Error(`no losing client seed found for ${slug}`);
}

async function setLossLimit(p: TestPlayer, amount: string) {
  await t
    .http()
    .put('/responsible-gaming/limits')
    .set(bearer(p.token))
    .send({ type: 'loss', period: 'day', amount })
    .expect(200);
}

/** Σ stakes − Σ payouts of the player's DEMO entries (the number the loss limit is compared with). */
async function committedLoss(p: TestPlayer): Promise<string> {
  const rows = await t.prisma.demoCreditEntry.groupBy({
    by: ['kind'],
    where: { userId: p.userId, kind: { in: ['stake', 'payout'] } },
    _sum: { amount: true },
  });
  const sum = (kind: string) => money(rows.find((r) => r.kind === kind)?._sum.amount?.toFixed() ?? '0');
  const lost = sum('stake').negated().minus(sum('payout'));
  return (lost.lt(0) ? money('0') : lost).toFixed(2);
}

describe('money#0: the loss limit holds across DIFFERENT games', () => {
  for (const run of [1, 2, 3]) {
    it(`run ${run}: loss limit ${LIMIT}, five parallel 10.00 bets on five different games accept exactly ONE`, async () => {
      const p = await newPlayer(t);
      await setLossLimit(p, LIMIT);
      const serverSeed = randomBytes(32).toString('hex');
      for (const g of GAMES) {
        await seedPair(p, g.slug, serverSeed, losingClientSeed(g.slug, g.params, serverSeed, '10.00'));
      }
      const results = await Promise.all(
        GAMES.map((g) =>
          post(p, `/games/${g.slug}/bets`, {
            stake: '10.00',
            params: g.params,
            idempotencyKey: key(),
          }),
        ),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses, JSON.stringify(results.map((r) => [r.status, r.body.error?.code]))).toEqual([
        201, 422, 422, 422, 422,
      ]);
      for (const r of results.filter((x) => x.status === 422)) {
        expect(r.body.error).toMatchObject({
          code: 'RG_LIMIT_EXCEEDED',
          details: { type: 'loss', period: 'day', limit: LIMIT, currency: 'DEMO' },
        });
      }
      // one bet in the books: the committed loss never passes the limit (stake 10.00 minus the small payout)
      expect(await t.prisma.gameResult.count({ where: { userId: p.userId } })).toBe(1);
      expect(money(await committedLoss(p)).lte(money(LIMIT))).toBe(true);
    });
  }

  it('twelve parallel bets on ONE game still accept exactly one (the same-game case keeps working)', async () => {
    const p = await newPlayer(t);
    await setLossLimit(p, LIMIT);
    const g = GAMES[0]!;
    const serverSeed = randomBytes(32).toString('hex');
    await seedPair(p, g.slug, serverSeed, losingClientSeed(g.slug, g.params, serverSeed, '10.00'));
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        post(p, `/games/${g.slug}/bets`, { stake: '10.00', params: g.params, idempotencyKey: key() }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 422)).toHaveLength(11);
  });

  /** A seed pair whose FIRST Twenty-One hand allows a double that then LOSES (payout 0): found offline, no database. */
  function doubleThatLoses(serverSeed: string): string {
    for (let i = 0; i < 20_000; i++) {
      const clientSeed = `bj-${i}`;
      const seed: SeedInput = { serverSeed, clientSeed, nonce: 0 };
      const dealt = blackjack.bjDeal(new blackjack.Shoe(seed, blackjack.BLACKJACK_RULES.decks), '10.00');
      if (dealt.phase !== 'player' || !blackjack.allowedActions(dealt).includes('double')) continue;
      const after = blackjack.bjApply(
        structuredClone(dealt),
        new blackjack.Shoe(seed, dealt.decks, dealt.position),
        { type: 'double' },
      );
      if (after.phase === 'settled' && money(after.totalPayout).eq(0)) return clientSeed;
    }
    throw new Error('no losing-double seed found');
  }

  for (const run of [1, 2, 3]) {
    it(`run ${run}: a Twenty-One double racing another game's bet is held to the limit`, async () => {
      const p = await newPlayer(t);
      const serverSeed = randomBytes(32).toString('hex');
      await seedPair(p, 'twenty-one', serverSeed, doubleThatLoses(serverSeed));
      const dice = GAMES[0]!;
      const diceServerSeed = randomBytes(32).toString('hex');
      await seedPair(
        p,
        dice.slug,
        diceServerSeed,
        losingClientSeed(dice.slug, dice.params, diceServerSeed, '10.00'),
      );
      const opened = await post(p, '/games/twenty-one/hands', {
        stake: '10.00',
        idempotencyKey: key(),
      }).expect(201);
      expect(opened.body.status).toBe('active');
      // 10.00 is already out for the open hand. Limit 25.00: a double (+10.00) fits on its own and so does the dice bet
      // (10.00 − a payout of at most 4.00 on a loss) — but the two together do not.
      await setLossLimit(p, '25.00');
      const [dbl, bet] = await Promise.all([
        post(p, `/games/twenty-one/hands/${opened.body.id}/action`, {
          action: 'double',
          idempotencyKey: key(),
        }),
        post(p, `/games/${dice.slug}/bets`, {
          stake: '10.00',
          params: dice.params,
          idempotencyKey: key(),
        }),
      ]);
      const accepted = [dbl.status === 200, bet.status === 201].filter(Boolean).length;
      expect(
        accepted,
        JSON.stringify([dbl.status, dbl.body.error?.code, bet.status, bet.body.error?.code]),
      ).toBe(1);
      const refused = dbl.status === 200 ? bet : dbl;
      expect(refused.status).toBe(422);
      expect(refused.body.error).toMatchObject({
        code: 'RG_LIMIT_EXCEEDED',
        details: { type: 'loss', limit: '25.00' },
      });
      expect(money(await committedLoss(p)).lte(money('25.00'))).toBe(true);
    });
  }
});

describe('money#0: the policy checks run behind the player RG advisory lock', () => {
  /** Holds the RG lock of `userId` in a second transaction and returns whether `run` blocked on it until released. */
  async function blocksWhileRgLockHeld(userId: string, run: () => Promise<unknown>): Promise<boolean> {
    const rg = t.app.get(ResponsibleGamingService);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held!: () => void;
    const holding = new Promise<void>((r) => (held = r));
    const holder = t.prisma.$transaction(
      async (tx) => {
        await rg.lockUser(userId, tx);
        held();
        await gate;
      },
      { timeout: 40_000, maxWait: 10_000 },
    );
    await holding;
    let finished = false;
    const running = run().finally(() => (finished = true));
    running.catch(() => undefined);
    let blocked = false;
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const waiting = await t.prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = 'advisory'
          AND pid <> pg_backend_pid()`;
      if ((waiting[0]?.n ?? 0) >= 1) {
        blocked = !finished;
        break;
      }
      await sleep(25);
    }
    release();
    await holder;
    await running;
    return blocked;
  }

  it('assertCanPlay and assertCanAddStake wait for the RG lock (and lockPlayer is re-entrant in one transaction)', async () => {
    const p = await newPlayer(t);
    const policy = t.app.get(GamesPolicyService);
    const now = new Date();
    expect(
      await blocksWhileRgLockHeld(p.userId, () =>
        t.prisma.$transaction((tx) => policy.assertCanPlay(tx, p.userId, '1.00', now)),
      ),
    ).toBe(true);
    expect(
      await blocksWhileRgLockHeld(p.userId, () =>
        t.prisma.$transaction((tx) => policy.assertCanAddStake(tx, p.userId, '1.00', now)),
      ),
    ).toBe(true);
    await expect(
      t.prisma.$transaction(async (tx) => {
        await policy.lockPlayer(tx, p.userId);
        await policy.assertCanPlay(tx, p.userId, '1.00', now); // takes the same lock again: no self-deadlock
        await policy.assertCanAddStake(tx, p.userId, '1.00', now);
      }),
    ).resolves.toBeUndefined();
  });

  it('another player is not blocked by this player’s RG lock', async () => {
    const a = await newPlayer(t);
    const b = await newPlayer(t);
    const policy = t.app.get(GamesPolicyService);
    const rg = t.app.get(ResponsibleGamingService);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held!: () => void;
    const holding = new Promise<void>((r) => (held = r));
    const holder = t.prisma.$transaction(async (tx) => {
      await rg.lockUser(a.userId, tx);
      held();
      await gate;
    });
    await holding;
    await expect(
      t.prisma.$transaction((tx) => policy.assertCanPlay(tx, b.userId, '1.00', new Date())),
    ).resolves.toBeUndefined();
    release();
    await holder;
  });
});

describe('money#0: no deadlock between the games lock order and the promotions locks', () => {
  it('bets on several games, a Twenty-One round, daily / rakeback / VIP claims and a credit reset run in parallel without a 5xx', async () => {
    const p = await newPlayer(t);
    const outcomes: { label: string; status: number; code?: string }[] = [];
    const run = async (label: string, req: PromiseLike<{ status: number; body: unknown }>) => {
      const r = await req;
      outcomes.push({
        label,
        status: r.status,
        code: (r.body as { error?: { code?: string } } | null)?.error?.code,
      });
    };
    for (let round = 0; round < 3; round++) {
      const jobs: Promise<void>[] = [];
      for (const g of GAMES) {
        jobs.push(
          run(
            `bet:${g.slug}`,
            post(p, `/games/${g.slug}/bets`, { stake: '1.00', params: g.params, idempotencyKey: key() }),
          ),
        );
      }
      jobs.push(run('hand', post(p, '/games/twenty-one/hands', { stake: '1.00', idempotencyKey: key() })));
      jobs.push(run('daily', post(p, '/promotions/daily/claim', { idempotencyKey: key() })));
      jobs.push(run('rakeback', post(p, '/promotions/rakeback/claim', { idempotencyKey: key() })));
      jobs.push(run('vip', post(p, '/vip/rewards/claim-all', { idempotencyKey: key() })));
      jobs.push(run('reset', post(p, '/games/credits/reset', {})));
      await Promise.all(jobs);
    }
    const serverErrors = outcomes.filter((o) => o.status >= 500);
    expect(serverErrors, JSON.stringify(serverErrors)).toEqual([]);
  });
});
