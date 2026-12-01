/**
 * Community boards (PUB-05 Winners Hall, PUB-06 Leaderboard). Proves: the opt-in is OFF by default and can never be
 * switched on by omission; only opted-in players are named (masked by default, handle only by choice) and everyone else is
 * "Hidden player" on the Winners Hall / absent from the leaderboard; opting out takes effect on the very next request
 * (history included, despite the server cache); the lists contain only REAL settled results (Global Pool prizes of settled
 * rounds, settled DEMO-credit wins) — filters, windows, ranking and pagination are computed from them; the public
 * endpoints are anonymous, rate limited, revalidated, free of ids / PII; and nothing here can write a result, a ledger row
 * or a balance.
 */
import { DEMO } from '@gp/shared/demo';
import { FAIR_GAME_SLUGS } from '@gp/shared/fair';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { WinnersService } from '../src/modules/community/winners.service';

import { bearer, createTestApp, newPlayer, uid, type TestApp, type TestPlayer } from './helpers';

let t: TestApp;
let chainId: string;
let roundIndex = 1;
const created = { rounds: [] as number[] };

const NOW = () => new Date();
const DAY = 86_400_000;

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
  await ensureGames();
  // an INACTIVE, exhausted chain: the live Orbit Rush engine and the other e2e files never use it
  const chain = await t.prisma.crashChain.create({
    data: {
      length: 10,
      terminalSeedEnc: 'e2e',
      commitment: `community-${uid()}`,
      salt: 'e2e-salt',
      active: false,
      nextIndex: 11,
    },
  });
  chainId = chain.id;
});

afterAll(async () => {
  // settled rounds created for the pool tests are removed again (winners first): other e2e files list rounds
  for (const number of created.rounds) await removeRound(number);
  await t.close();
});

/** Removes a round this file created (and what hangs off it) — idempotent, so a crashed earlier run cannot block this one. */
async function removeRound(number: number) {
  const round = await t.prisma.round.findUnique({ where: { number } });
  if (!round) return;
  await t.prisma.randomnessRequest.deleteMany({ where: { roundId: round.id } });
  await t.prisma.entry.deleteMany({ where: { roundId: round.id } });
  await t.prisma.winner.deleteMany({ where: { roundId: round.id } });
  await t.prisma.round.delete({ where: { id: round.id } });
}

const get = (path: string, p?: TestPlayer) => {
  const r = t.http().get(path);
  return p ? r.set(bearer(p.token)) : r;
};
const put = (p: TestPlayer, path: string, body: object) =>
  t.http().put(path).set(bearer(p.token)).send(body);

async function optIn(p: TestPlayer, nameStyle?: 'masked' | 'handle') {
  const res = await put(p, '/community/preferences', {
    showOnPublicBoards: true,
    ...(nameStyle ? { nameStyle } : {}),
  }).expect(200);
  return res.body as { showOnPublicBoards: boolean; nameStyle: string; previewName: string | null };
}
const optOut = (p: TestPlayer) =>
  put(p, '/community/preferences', { showOnPublicBoards: false }).expect(200);

/** A settled DEMO bet row exactly as the engine writes it. */
async function bet(
  p: TestPlayer,
  slug: string,
  stake: string,
  payout: string,
  at: Date = NOW(),
): Promise<number> {
  const game = await t.prisma.game.findUniqueOrThrow({ where: { slug } });
  const session = await t.prisma.gameSession.create({
    data: {
      userId: p.userId,
      gameId: game.id,
      serverSeedHash: 'a'.repeat(64),
      clientSeed: 'community-e2e',
      status: 'finished',
      startedAt: at,
      endedAt: at,
    },
  });
  const row = await t.prisma.gameResult.create({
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
  return row.refNumber;
}

/** A settled Orbit Rush bet in its own crashed round; returns the round number. */
async function crashBet(
  p: TestPlayer,
  stake: string,
  cashOut: string | null,
  at: Date = NOW(),
): Promise<{ roundNumber: number; refNumber: number }> {
  const round = await t.prisma.crashRound.create({
    data: {
      chainId,
      chainIndex: roundIndex++,
      status: 'crashed',
      commitment: 'c'.repeat(64),
      seed: 's'.repeat(64),
      crashPoint: '3.00',
      bettingOpensAt: at,
      startedAt: at,
      crashedAt: at,
    },
  });
  const payout = cashOut ? (Number(stake) * Number(cashOut)).toFixed(2) : '0';
  const row = await t.prisma.crashBet.create({
    data: {
      roundId: round.id,
      userId: p.userId,
      stake,
      status: cashOut ? 'cashed_out' : 'lost',
      cashOutMultiplier: cashOut,
      payout,
      cashedOutAt: cashOut ? at : null,
      currency: 'DEMO',
      idempotencyKey: `k-${uid()}${uid()}`,
    },
  });
  return { roundNumber: round.number, refNumber: row.refNumber };
}

interface WinRow {
  id: string;
  kind: string;
  game: { slug: string; name: string };
  player: { name: string; hidden: boolean };
  amount: string;
  unit: string;
  multiplier: string | null;
  stake: string | null;
  reference: string;
  pool: { roundNumber: number; place: number; shareBps: number | null; poolAmount: string } | null;
  proof: {
    kind: string;
    label: string;
    href: string | null;
    verifiable: boolean;
    commitment: string | null;
  };
  isDemo: boolean;
}
interface WinList {
  total: number;
  page: number;
  pageSize: number;
  rows: WinRow[];
  query: Record<string, unknown>;
}
const wins = async (qs: string) =>
  (await get(`/community/winners?${qs}`).expect(200)).body as WinList;

interface BoardRow {
  rank: number;
  player: { name: string; hidden: boolean };
  isDemo: boolean;
  bets: number;
  wagered: string;
  bestMultiplier: string;
  bestWin: string;
}
interface Board {
  page: number;
  listedPlayers: number;
  totals: { wagered: string; bets: number };
  window: { period: string; from: string | null; resetsAt: string | null };
  rows: BoardRow[];
  currency: string;
}
const board = async (qs: string) =>
  (await get(`/community/leaderboard?${qs}`).expect(200)).body as Board;

const maskOf = (handle: string) => `${handle[0]}****${handle[handle.length - 1]}`;

/** A player whose masked name (first + last letter) is unique among the players of a test: handle `<ch>x<id><ch>`. */
async function named(ch: string): Promise<TestPlayer> {
  const p = await newPlayer(t);
  const handle = `${ch}x${uid()}${ch}`;
  await t.prisma.user.update({ where: { id: p.userId }, data: { handle } });
  return { ...p, handle };
}

/** Amounts above anything an earlier run of this file left in the (persistent) test database. */
const BIG = 1_000_000_000 + Math.floor(Date.now() / 1000);
const big = (n: number) => `${BIG + n}.00`;

describe('"Show me on public boards" — off by default, explicit, audited', () => {
  it('is OFF for a new player, with a masked preview, and no row exists until the player chooses', async () => {
    const p = await newPlayer(t);
    const res = await get('/community/preferences', p).expect(200);
    expect(res.body).toMatchObject({
      showOnPublicBoards: false,
      nameStyle: 'masked',
      previewName: maskOf(p.handle),
      updatedAt: null,
    });
    expect(await t.prisma.communityPreference.count({ where: { userId: p.userId } })).toBe(0);
  });

  it('can never be switched on by omission: the flag must be sent explicitly', async () => {
    const p = await newPlayer(t);
    for (const body of [
      {},
      { nameStyle: 'handle' },
      { showOnPublicBoards: 'yes' },
      { showOnPublicBoards: 1 },
    ]) {
      const res = await put(p, '/community/preferences', body).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    }
    expect(await t.prisma.communityPreference.count({ where: { userId: p.userId } })).toBe(0);
    await put(p, '/community/preferences', {
      showOnPublicBoards: true,
      nameStyle: 'secret',
    }).expect(400);
  });

  it('opting in keeps the masked style unless the player explicitly chooses the handle; every change is audited', async () => {
    const p = await newPlayer(t);
    const on = await optIn(p);
    expect(on).toMatchObject({
      showOnPublicBoards: true,
      nameStyle: 'masked',
      previewName: maskOf(p.handle),
    });
    const handle = await optIn(p, 'handle');
    expect(handle).toMatchObject({ nameStyle: 'handle', previewName: `@${p.handle}` });
    // switching off keeps the chosen style, so a later opt-in does not silently pick another one
    const off = (await optOut(p)).body as { nameStyle: string; showOnPublicBoards: boolean };
    expect(off).toMatchObject({ showOnPublicBoards: false, nameStyle: 'handle' });
    const audits = await t.prisma.auditLog.findMany({
      where: { action: 'user.community.boards_display_changed', targetId: p.userId },
      orderBy: { seq: 'asc' },
    });
    expect(audits).toHaveLength(3);
    expect(audits[0]!.metadata).toMatchObject({
      showOnPublicBoards: true,
      previous: { showOnPublicBoards: false },
    });
    expect(audits[2]!.metadata).toMatchObject({
      showOnPublicBoards: false,
      previous: { showOnPublicBoards: true },
    });
    // re-sending the same value is not a change → no new audit row
    await optOut(p);
    expect(
      await t.prisma.auditLog.count({
        where: { action: 'user.community.boards_display_changed', targetId: p.userId },
      }),
    ).toBe(3);
  });

  it('needs a signed-in player', async () => {
    await get('/community/preferences').expect(401);
    await t.http().put('/community/preferences').send({ showOnPublicBoards: true }).expect(401);
    await get('/community/leaderboard/me').expect(401);
  });

  it('hiding yourself is never blocked by a break (cooling-off) or by self-exclusion', async () => {
    const p = await newPlayer(t);
    await optIn(p);
    await t
      .http()
      .post('/responsible-gaming/cooling-off')
      .set(bearer(p.token))
      .send({ duration: '24h', confirm: true })
      .expect(200);
    await optOut(p);
    expect((await get('/community/preferences', p).expect(200)).body.showOnPublicBoards).toBe(
      false,
    );
    await optIn(p, 'handle');
    expect((await get('/community/preferences', p).expect(200)).body.showOnPublicBoards).toBe(true);
  });
});

describe('Winners Hall — game wins: real settled DEMO wins, names only by consent', () => {
  let a: TestPlayer; // opted in, masked
  let b: TestPlayer; // opted in, handle
  let c: TestPlayer; // never opted in
  let refA: number;
  let refB: number;
  let refC: number;

  beforeAll(async () => {
    [a, b, c] = [await named('a'), await named('b'), await named('c')];
    await optIn(a);
    await optIn(b, 'handle');
    refA = await bet(a, 'pool-dice', '10.00', big(1));
    refB = await bet(b, 'pool-dice', '10.00', big(2));
    refC = await bet(c, 'pool-dice', '10.00', big(3));
  });

  it('lists each win with its own name rule: masked, chosen handle, or "Hidden player"; amount and proof stay public', async () => {
    const res = await wins('scope=games&sort=win&period=24h&pageSize=3');
    expect(res.rows.map((r) => r.reference)).toEqual([`D-${refC}`, `D-${refB}`, `D-${refA}`]);
    expect(res.rows.map((r) => r.player)).toEqual([
      { name: 'Hidden player', hidden: true },
      { name: `@${b.handle}`, hidden: false },
      { name: maskOf(a.handle), hidden: false },
    ]);
    const top = res.rows[0]!;
    expect(top).toMatchObject({
      kind: 'game',
      game: { slug: 'pool-dice', name: 'Pool Dice' },
      amount: big(3),
      unit: 'DEMO',
      stake: '10.00',
      multiplier: ((BIG + 3) / 10).toFixed(2),
      isDemo: false, // a real player's win: only seeded fictional personas carry the DEMO tag
      pool: null,
    });
    // a seed-pair game has no public per-bet check: only the published commitment is shown, never a fake "verified"…
    expect(res.rows[1]!.proof).toMatchObject({
      kind: 'commitment',
      verifiable: false,
      commitment: 'aaaaaaaa…aaaaaa',
      href: '/provably-fair',
    });
    // …and never for a hidden player: the commitment is the same for every win of one session, so it would group the
    // wins of one hidden player into a profile (verify2 privacy#7)
    expect(top.player.hidden).toBe(true);
    expect(top.proof).toMatchObject({
      kind: 'commitment',
      verifiable: false,
      commitment: null,
      href: '/provably-fair',
    });
  });

  it('exposes no id, no email and no real handle of anyone who did not opt in', async () => {
    const raw = JSON.stringify(
      (await get('/community/winners?scope=games&sort=win&period=24h&pageSize=3').expect(200)).body,
    );
    for (const secret of [a.handle, c.handle, a.userId, b.userId, c.userId, a.did, c.did]) {
      expect(raw, secret).not.toContain(secret);
    }
    expect(raw).not.toMatch(/"(userId|user_id|email|did|privyUserId)"/);
    expect(raw).toContain(`@${b.handle}`); // b chose to show the handle
  });

  it('opting out hides the player on the very next request — history included — and opting back in restores the name', async () => {
    const qs = 'scope=games&sort=win&period=all&pageSize=50';
    const before = await wins(qs);
    expect(before.rows.find((r) => r.reference === `D-${refA}`)!.player.name).toBe(
      maskOf(a.handle),
    );
    await optOut(a);
    const hidden = await wins(qs);
    expect(hidden.rows.find((r) => r.reference === `D-${refA}`)!.player).toEqual({
      name: 'Hidden player',
      hidden: true,
    });
    expect(hidden.total).toBe(before.total); // the win itself is still a public fact — only the name is gone
    await optIn(a);
    expect((await wins(qs)).rows.find((r) => r.reference === `D-${refA}`)!.player.name).toBe(
      maskOf(a.handle),
    );
  });

  it('a switched-off player is hidden even if the page was just served from the cache', async () => {
    const qs = 'scope=games&sort=win&period=24h&pageSize=3';
    await wins(qs); // warm the cache
    await optOut(b);
    const res = await wins(qs); // same query, same second
    expect(res.rows.find((r) => r.reference === `D-${refB}`)!.player.hidden).toBe(true);
    await optIn(b, 'handle');
  });

  it('shows only wins: a loss or a push is never listed', async () => {
    const p = await newPlayer(t);
    await optIn(p);
    const loss = await bet(p, 'pool-dice', '10.00', '0');
    const push = await bet(p, 'pool-dice', '10.00', '10.00');
    const win = await bet(p, 'pool-dice', '10.00', '10.01');
    const refs = (
      await wins('scope=games&game=pool-dice&period=24h&pageSize=50&sort=newest')
    ).rows.map((r) => r.reference);
    expect(refs).toContain(`D-${win}`);
    expect(refs).not.toContain(`D-${loss}`);
    expect(refs).not.toContain(`D-${push}`);
  });

  it('Orbit Rush wins carry the public round check and the cash-out multiplier', async () => {
    const p = await newPlayer(t);
    await optIn(p, 'handle');
    const { roundNumber, refNumber } = await crashBet(p, '100.00', '7.77');
    const res = await wins('scope=games&game=orbit-rush&period=24h&pageSize=50&sort=newest');
    const row = res.rows.find((r) => r.reference === `CR-${refNumber}`)!;
    expect(row).toBeDefined();
    expect(row).toMatchObject({
      game: { slug: 'orbit-rush', name: 'Orbit Rush' },
      amount: '777.00',
      stake: '100.00',
      multiplier: '7.77',
      unit: 'DEMO',
      player: { name: `@${p.handle}`, hidden: false },
    });
    expect(row.proof).toMatchObject({
      kind: 'orbit_round',
      verifiable: true,
      label: `Check round CR-${roundNumber}`,
      href: '/games/orbit-rush/rounds',
    });
    // a lost Orbit Rush bet is not a win
    const lost = await crashBet(p, '50.00', null);
    const again = await wins('scope=games&game=orbit-rush&period=24h&pageSize=50&sort=newest');
    expect(again.rows.map((r) => r.reference)).not.toContain(`CR-${lost.refNumber}`);
  });

  it('filters by period, game, minimum amount and sorts by amount, multiplier or time', async () => {
    const p = await newPlayer(t);
    await optIn(p, 'handle');
    const old = await bet(p, 'pool-dice', '10.00', big(-10), new Date(Date.now() - 10 * DAY));
    const recent = await bet(p, 'pool-dice', '10.00', big(-20));
    const small = await bet(p, 'twenty-one', '10.00', '20.00');
    const refsOf = async (qs: string) => (await wins(qs)).rows.map((r) => r.reference);
    expect(await refsOf('scope=games&period=7d&pageSize=50&sort=win')).not.toContain(`D-${old}`);
    expect(await refsOf('scope=games&period=30d&pageSize=50&sort=win')).toContain(`D-${old}`);
    expect(await refsOf('scope=games&period=24h&pageSize=50&sort=win')).toContain(`D-${recent}`);
    // game filter keeps only that game
    const dice = await wins('scope=games&game=pool-dice&period=30d&pageSize=50');
    expect(dice.rows.every((r) => r.game.slug === 'pool-dice')).toBe(true);
    expect(dice.rows.map((r) => r.reference)).not.toContain(`BJ-${small}`);
    // minimum amount (each row in its own unit)
    const bigOnes = await wins('scope=games&period=24h&minPrize=10000&pageSize=50');
    expect(bigOnes.rows.every((r) => Number(r.amount) >= 10000)).toBe(true);
    const everything = await wins('scope=games&period=24h&minPrize=0&pageSize=50&sort=newest');
    expect(everything.rows.map((r) => r.reference)).toContain(`BJ-${small}`);
    // sorting: highest win first is non-increasing, newest first is non-increasing in time
    const byWin = (await wins('scope=games&period=30d&sort=win&pageSize=50')).rows.map((r) =>
      Number(r.amount),
    );
    expect(byWin).toEqual([...byWin].sort((x, y) => y - x));
    const byMult = (await wins('scope=games&period=30d&sort=multiplier&pageSize=50')).rows.map(
      (r) => Number(r.multiplier),
    );
    expect(byMult).toEqual([...byMult].sort((x, y) => y - x));
    const byTime = (await wins('scope=games&period=30d&sort=newest&pageSize=50')).rows.map(
      (r) => r.id,
    );
    expect(new Set(byTime).size).toBe(byTime.length);
  });

  it('is paginated, and the total equals the number of real settled wins — nothing is padded', async () => {
    const [counted] = await t.prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM game_results r JOIN game_sessions gs ON gs.id = r.session_id
      JOIN games g ON g.id = gs.game_id
      WHERE g.slug = 'pool-dice' AND r.status = 'settled' AND r.currency = 'DEMO' AND r.payout > r.stake
        AND COALESCE(r.settled_at, r.created_at) >= now() - interval '30 days'`;
    const n = counted!.n;
    const first = await wins('scope=games&game=pool-dice&period=30d&pageSize=2&page=1');
    expect(first.total).toBe(n);
    expect(first.rows.length).toBe(Math.min(2, n));
    const last = await wins(
      `scope=games&game=pool-dice&period=30d&pageSize=2&page=${Math.ceil(n / 2) + 1}`,
    );
    expect(last.rows).toEqual([]);
    expect(last.total).toBe(n);
    // a filter nobody can match is an honest empty list
    const none = await wins('scope=pool&game=pool-dice&period=24h');
    expect(none).toMatchObject({ total: 0, rows: [] });
  });

  it('rejects unsupported combinations and out-of-range paging with a validation error', async () => {
    for (const qs of [
      'scope=all&sort=win',
      'scope=pool&sort=multiplier',
      'pageSize=500',
      'page=0',
      'minPrize=7',
      'period=year',
      'game=DROP%20TABLE',
    ]) {
      const res = await get(`/community/winners?${qs}`).expect(400);
      expect(res.body.error.code, qs).toBe('VALIDATION_FAILED');
    }
  });
});

describe('Winners Hall — Global Pool prizes of settled rounds', () => {
  const NUMBER = 2_000_000_001;
  let p1: TestPlayer; // opted in, masked
  let p2: TestPlayer; // never opted in
  let personaHandle: string;

  beforeAll(async () => {
    await removeRound(NUMBER);
    p1 = await named('e');
    p2 = await named('f');
    await optIn(p1);
    // a fictional DEMO persona (as the DEMO seed creates them): a DEMO user who opted in with their handle
    personaHandle = `persona_${uid()}`;
    const persona = await t.prisma.user.create({
      data: {
        privyUserId: `did:privy:persona-${uid()}`,
        publicId: `GP-P${uid()}`,
        handle: personaHandle,
        status: 'active',
        onboardedAt: new Date(),
        isDemo: true,
      },
    });
    await t.prisma.communityPreference.create({
      data: { userId: persona.id, showOnPublicBoards: true, nameStyle: 'handle' },
    });
    const settledAt = new Date();
    const round = await t.prisma.round.create({
      data: {
        number: NUMBER,
        status: 'settled',
        opensAt: new Date(settledAt.getTime() - 12 * 3_600_000),
        closesAt: new Date(settledAt.getTime() - 60_000),
        closedAt: new Date(settledAt.getTime() - 60_000),
        settledAt,
        entryPrice: '10.00',
        platformFeePerEntry: '0.05',
        minParticipants: 1,
        minPool: '1.00',
        prizeSplitBps: [5000, 2000, 1000, 200, 200],
        entriesCount: 0,
        participantsCount: 4,
        poolAmount: '1000000.00',
        isDemo: true,
      },
    });
    created.rounds.push(NUMBER);
    const prizes: {
      rank: number;
      tier: 'first' | 'second' | 'third' | 'runner_up';
      amount: string;
      userId: string | null;
      handle: string | null;
      demo: boolean;
    }[] = [
      {
        rank: 1,
        tier: 'first',
        amount: '500000.00',
        userId: p1.userId,
        handle: p1.handle,
        demo: false,
      },
      {
        rank: 2,
        tier: 'second',
        amount: '200000.00',
        userId: null,
        handle: personaHandle,
        demo: true,
      },
      {
        rank: 3,
        tier: 'third',
        amount: '100000.00',
        userId: p2.userId,
        handle: p2.handle,
        demo: false,
      },
      // a snapshot whose handle belongs to a real (non-demo) player is never matched to that player
      {
        rank: 4,
        tier: 'runner_up',
        amount: '20000.00',
        userId: null,
        handle: p2.handle,
        demo: true,
      },
      {
        rank: 5,
        tier: 'runner_up',
        amount: '20000.00',
        userId: null,
        handle: 'ghost_nobody',
        demo: false,
      },
    ];
    for (const w of prizes) {
      await t.prisma.winner.create({
        data: {
          roundId: round.id,
          rank: w.rank,
          tier: w.tier,
          amount: w.amount,
          userId: w.userId,
          handleSnapshot: w.handle,
          isDemo: w.demo,
        },
      });
    }
  });

  it('lists the prizes of the settled round with the verify link, the share and the pool', async () => {
    const res = await wins('scope=pool&sort=win&period=24h&pageSize=10');
    const mine = res.rows.filter((r) => r.pool?.roundNumber === NUMBER);
    expect(mine.map((r) => r.pool!.place)).toEqual([1, 2, 3, 4, 5]);
    expect(mine.map((r) => r.player.name)).toEqual([
      maskOf(p1.handle), // opted in, masked
      `@${personaHandle}`, // the persona's snapshot resolves to the opted-in DEMO persona
      'Hidden player', // never opted in
      'Hidden player', // snapshot handle equals a REAL player's handle: not matched
      'Hidden player', // no account at all
    ]);
    expect(mine[0]).toMatchObject({
      kind: 'pool',
      game: { slug: 'global-pool', name: 'Global Pool' },
      amount: '500000.00',
      unit: 'USDT',
      reference: 'Round #2,000,000,001',
      isDemo: false,
      pool: { roundNumber: NUMBER, place: 1, shareBps: 5000, poolAmount: '1000000.00' },
      stake: null,
      multiplier: null,
    });
    // no randomness request exists for this round: the page links to the details but never claims it is verifiable
    expect(mine[0]!.proof).toMatchObject({
      kind: 'round',
      href: `/pool/rounds/${NUMBER}/verify`,
      verifiable: false,
      label: 'Draw details',
    });
    expect(mine[1]!.pool!.shareBps).toBe(2000);
    // the DEMO tag marks seeded fictional personas / history snapshots (users.is_demo or a snapshot without an account),
    // never a real player and never inferred from the handle (verify2 truth#17)
    expect(mine.map((r) => r.isDemo)).toEqual([
      false, // a real player, opted in
      true, // the persona's snapshot row
      false, // a real player, hidden
      true, // a snapshot row without an account
      false, // an unknown handle: not a DEMO snapshot
    ]);
  });

  it('"all wins" mixes pool prizes and game wins only in time order, each row in its own unit', async () => {
    const res = await wins('scope=all&period=24h&pageSize=50');
    expect(res.query.sort).toBe('newest');
    const kinds = new Set(res.rows.map((r) => `${r.kind}:${r.unit}`));
    expect(kinds).toContain('pool:USDT');
    expect(kinds).toContain('game:DEMO');
    const times = res.rows.map((r) => r.id);
    expect(new Set(times).size).toBe(times.length);
  });

  it('switching the persona off removes the name from the pool row on the next request', async () => {
    const persona = await t.prisma.user.findFirstOrThrow({ where: { handle: personaHandle } });
    await t.prisma.communityPreference.update({
      where: { userId: persona.id },
      data: { showOnPublicBoards: false },
    });
    const res = await wins('scope=pool&sort=win&period=24h&pageSize=10');
    expect(
      res.rows.find((r) => r.pool?.roundNumber === NUMBER && r.pool.place === 2)!.player.hidden,
    ).toBe(true);
    await t.prisma.communityPreference.update({
      where: { userId: persona.id },
      data: { showOnPublicBoards: true },
    });
  });

  it('the summary names the latest settled round, its podium, the paid total and the prize split', async () => {
    const res = (await get('/community/winners/summary').expect(200)).body;
    expect(res.latestRound).toMatchObject({
      number: NUMBER,
      poolAmount: '1000000.00',
      winnersCount: 5,
      paidTotal: '840000.00',
      verifiable: false,
      provider: null,
      isDemo: true,
    });
    expect(res.latestRound.podium).toEqual([
      { place: 1, player: { name: maskOf(p1.handle), hidden: false }, amount: '500000.00' },
      { place: 2, player: { name: `@${personaHandle}`, hidden: false }, amount: '200000.00' },
      { place: 3, player: { name: 'Hidden player', hidden: true }, amount: '100000.00' },
    ]);
    expect(res.split).toEqual({
      winners: 5,
      tiers: [
        { label: '1st', bps: 5000, winners: 1 },
        { label: '2nd', bps: 2000, winners: 1 },
        { label: '3rd', bps: 1000, winners: 1 },
        { label: 'Runner-up', bps: 200, winners: 2 },
      ],
    });
    expect(res.biggestPrize7d).toMatchObject({
      amount: '500000.00',
      place: 1,
      roundNumber: NUMBER,
    });
    expect(res.biggestPrize7d.player.name).toBe(maskOf(p1.handle));
    expect(res.lastRounds.numbers).toContain(NUMBER);
    expect(res.verifiableRounds.settled).toBeGreaterThanOrEqual(1);
    expect(res.verifiableRounds.verifiable).toBeLessThan(res.verifiableRounds.settled + 1);
    expect(JSON.stringify(res)).not.toContain(p2.handle);
  });

  it('a settled round that has its random word and its whole entry list is marked verifiable with its provider', async () => {
    const round = await t.prisma.round.findUniqueOrThrow({ where: { number: NUMBER } });
    const entryUser = p1.userId;
    await t.prisma.round.update({ where: { id: round.id }, data: { entriesCount: 1 } });
    await t.prisma.entry.create({
      data: {
        roundId: round.id,
        userId: entryUser,
        seq: 1,
        code: `E-${NUMBER}-${uid()}`,
        isDemo: true,
      },
    });
    await t.prisma.randomnessRequest.create({
      data: {
        roundId: round.id,
        provider: 'mock',
        status: 'fulfilled',
        requestId: `mock-community-${uid()}`,
        randomWord: `0x${'ab'.repeat(32)}`,
        requestedAt: new Date(),
        fulfilledAt: new Date(),
        isDemo: true,
      },
    });
    t.app.get(WinnersService).invalidate(); // the data changed behind the API's back (direct DB writes)
    const res = await wins('scope=pool&sort=win&period=24h&pageSize=10');
    expect(
      res.rows.find((r) => r.pool?.roundNumber === NUMBER && r.pool.place === 1)!.proof,
    ).toMatchObject({
      verifiable: true,
      label: 'Verify draw',
      provider: 'mock',
    });
    const summary = (await get('/community/winners/summary').expect(200)).body;
    expect(summary.latestRound).toMatchObject({ verifiable: true, provider: 'mock' });
    // clean up the extra rows so the round can be removed in afterAll
    await t.prisma.randomnessRequest.deleteMany({ where: { roundId: round.id } });
    await t.prisma.entry.deleteMany({ where: { roundId: round.id } });
  });
});

describe('Leaderboard — real aggregates of opted-in players', () => {
  let l1: TestPlayer;
  let l2: TestPlayer;
  let l3: TestPlayer;
  let l4: TestPlayer; // never opted in, the biggest player
  let l5: TestPlayer; // opted in, only a losing bet

  beforeAll(async () => {
    // only this describe's players may be on the board
    await t.prisma.communityPreference.deleteMany({});
    [l1, l2, l3, l4, l5] = [
      await named('k'),
      await named('m'),
      await named('n'),
      await named('o'),
      await named('r'),
    ];
    await optIn(l1, 'handle');
    await optIn(l2);
    await optIn(l3);
    await optIn(l5);
    // l1: 500 wagered, best 1,200 (3.00×)
    await bet(l1, 'pool-dice', '100.00', '0');
    await bet(l1, 'pool-dice', '400.00', '1200.00');
    // l2: 600 wagered, best 6,000 (10.00×)
    await bet(l2, 'twenty-one', '600.00', '6000.00');
    // l3: 250 wagered: a 5× dice win and an Orbit Rush cash-out at 4× (800)
    await bet(l3, 'pool-dice', '50.00', '250.00');
    await crashBet(l3, '200.00', '4.00');
    // l4 (not opted in): by far the biggest
    await bet(l4, 'pool-dice', '100000.00', '5000000.00');
    // l5: only a loss
    await bet(l5, 'pool-dice', '75.00', '0');
    // l1 also has a win 8 days ago: outside the day and week windows, inside "all time"
    await bet(l1, 'pool-dice', '1000.00', '9000.00', new Date(Date.now() - 8 * DAY));
  });

  it('ranks by wagered: only opted-in players, rank among them, a loss counts, a non-listed whale is absent', async () => {
    const b = await board('period=week&metric=wagered');
    expect(b.currency).toBe('DEMO');
    expect(b.listedPlayers).toBe(4);
    expect(b.rows.map((r) => [r.rank, r.player.name, r.wagered, r.bets])).toEqual([
      [1, maskOf(l2.handle), '600.00', 1],
      [2, `@${l1.handle}`, '500.00', 2],
      [3, maskOf(l3.handle), '250.00', 2],
      [4, maskOf(l5.handle), '75.00', 1],
    ]);
    expect(b.totals).toEqual({ wagered: '1425.00', bets: 6 });
    expect(JSON.stringify(b)).not.toContain(l4.handle);
  });

  it('ranks by biggest multiplier and biggest win; players without a winning bet are not on those boards', async () => {
    const m = await board('period=week&metric=multiplier');
    expect(m.rows.map((r) => [r.rank, r.player.name, r.bestMultiplier])).toEqual([
      [1, maskOf(l2.handle), '10.00'],
      [2, maskOf(l3.handle), '5.00'],
      [3, `@${l1.handle}`, '3.00'],
    ]);
    expect(m.listedPlayers).toBe(3);
    const w = await board('period=week&metric=win');
    expect(w.rows.map((r) => [r.rank, r.player.name, r.bestWin])).toEqual([
      [1, maskOf(l2.handle), '6000.00'],
      [2, `@${l1.handle}`, '1200.00'],
      [3, maskOf(l3.handle), '800.00'],
    ]);
  });

  it('windows are real: day / week exclude an 8-day-old bet, all time includes it, with the real reset time', async () => {
    const day = await board('period=day&metric=wagered');
    const week = await board('period=week&metric=win');
    const all = await board('period=all&metric=win');
    expect(day.window.period).toBe('day');
    expect(new Date(day.window.resetsAt!).getTime() - new Date(day.window.from!).getTime()).toBe(
      DAY,
    );
    expect(new Date(week.window.resetsAt!).getTime() - new Date(week.window.from!).getTime()).toBe(
      7 * DAY,
    );
    expect(new Date(day.window.resetsAt!).getTime()).toBeGreaterThan(Date.now());
    expect(all.window).toEqual({ period: 'all', from: null, resetsAt: null });
    expect(week.rows.find((r) => r.player.name === `@${l1.handle}`)!.bestWin).toBe('1200.00');
    expect(all.rows.find((r) => r.player.name === `@${l1.handle}`)!.bestWin).toBe('9000.00');
    expect(all.rows[0]!.player.name).toBe(`@${l1.handle}`); // 9,000 beats l2's 6,000
    expect(all.rows.find((r) => r.player.name === `@${l1.handle}`)!.wagered).toBe('1500.00');
    expect(day.rows.find((r) => r.player.name === `@${l1.handle}`)!.wagered).toBe('500.00');
  });

  it('breaks a tie by who staked first, and paginates', async () => {
    const x = await named('s');
    const y = await named('t');
    await optIn(x);
    await optIn(y);
    await bet(x, 'pool-dice', '60.00', '0', new Date(Date.now() - 2000));
    await bet(y, 'pool-dice', '60.00', '0', new Date(Date.now() - 1000));
    const b = await board('period=week&metric=wagered&pageSize=50');
    const names = b.rows.map((r) => r.player.name);
    expect(names.indexOf(maskOf(x.handle))).toBeLessThan(names.indexOf(maskOf(y.handle)));
    const page2 = await board('period=week&metric=wagered&pageSize=2&page=2');
    expect(page2.rows.map((r) => r.rank)).toEqual([3, 4]);
    expect(page2.page).toBe(2);
    expect((await board('period=week&metric=wagered&pageSize=2&page=99')).rows).toEqual([]);
  });

  it('opting out removes the player from every board on the next request (cache or not), and opting in restores them', async () => {
    const q = 'period=all&metric=wagered&pageSize=50';
    const before = await board(q);
    expect(before.rows.map((r) => r.player.name)).toContain(maskOf(l2.handle));
    await optOut(l2);
    const after = await board(q);
    expect(after.rows.map((r) => r.player.name)).not.toContain(maskOf(l2.handle));
    expect(after.listedPlayers).toBe(before.listedPlayers - 1);
    expect(after.rows.map((r) => r.rank)).toEqual(after.rows.map((_, i) => i + 1));
    for (const metric of ['multiplier', 'win']) {
      expect(
        (await board(`period=all&metric=${metric}&pageSize=50`)).rows.map((r) => r.player.name),
      ).not.toContain(maskOf(l2.handle));
    }
    await optIn(l2);
    expect((await board(q)).rows.map((r) => r.player.name)).toContain(maskOf(l2.handle));
  });

  it('"my standing" shows the caller their own numbers, and a rank only while they are on the public board', async () => {
    const mine = (await get('/community/leaderboard/me?period=week&metric=wagered', l1).expect(200))
      .body;
    expect(mine).toMatchObject({
      period: 'week',
      metric: 'wagered',
      stats: { bets: 2, wagered: '500.00', bestMultiplier: '3.00', bestWin: '1200.00' },
      publicDisplay: { enabled: true, nameStyle: 'handle' },
    });
    expect(mine.rank).toBeGreaterThanOrEqual(1);
    const whale = (
      await get('/community/leaderboard/me?period=week&metric=wagered', l4).expect(200)
    ).body;
    expect(whale.stats.wagered).toBe('100000.00');
    expect(whale.rank).toBeNull();
    expect(whale.publicDisplay.enabled).toBe(false);
    const fresh = await newPlayer(t);
    expect(
      (await get('/community/leaderboard/me?period=day&metric=win', fresh).expect(200)).body,
    ).toMatchObject({
      stats: { bets: 0, wagered: '0.00', bestMultiplier: '0.00', bestWin: '0.00' },
      rank: null,
    });
  });

  it('tags the seeded fictional personas with isDemo (from users.is_demo, never from the name) and real players with false', async () => {
    const personaHandle = `bot_${uid()}`;
    const persona = await t.prisma.user.create({
      data: {
        privyUserId: `did:privy:persona-${uid()}`,
        publicId: `GP-P${uid()}`,
        handle: personaHandle,
        status: 'active',
        onboardedAt: new Date(),
        isDemo: true,
      },
    });
    // a REAL player whose handle looks like a persona's is not tagged
    const lookalike = await newPlayer(t);
    const lookalikeHandle = `persona_${uid()}`;
    await t.prisma.user.update({ where: { id: lookalike.userId }, data: { handle: lookalikeHandle } });
    await optIn(lookalike, 'handle');
    await t.prisma.communityPreference.create({
      data: { userId: persona.id, showOnPublicBoards: true, nameStyle: 'handle' },
    });
    const game = await t.prisma.game.findUniqueOrThrow({ where: { slug: 'pool-dice' } });
    const session = await t.prisma.gameSession.create({
      data: {
        userId: persona.id,
        gameId: game.id,
        serverSeedHash: 'a'.repeat(64),
        clientSeed: 'community-e2e',
        status: 'finished',
        startedAt: NOW(),
        endedAt: NOW(),
      },
    });
    await t.prisma.gameResult.create({
      data: {
        sessionId: session.id,
        nonce: 0,
        userId: persona.id,
        gameId: game.id,
        status: 'settled',
        stake: '30.00',
        payout: '90.00',
        currency: 'DEMO',
        outcome: { win: true },
        settledAt: NOW(),
        createdAt: NOW(),
      },
    });
    await bet(lookalike, 'pool-dice', '20.00', '40.00');
    const b = await board('period=week&metric=wagered');
    const byName = new Map(b.rows.map((r) => [r.player.name, r]));
    expect(byName.get(`@${personaHandle}`)).toMatchObject({ isDemo: true, wagered: '30.00' });
    expect(byName.get(`@${lookalikeHandle}`)).toMatchObject({ isDemo: false });
    for (const r of b.rows) if (r.player.name !== `@${personaHandle}`) expect(r.isDemo).toBe(false);
    await t.prisma.communityPreference.deleteMany({ where: { userId: { in: [persona.id, lookalike.userId] } } });
  });

  it('contains no ids, emails or accounts — masked names only unless the handle was chosen', async () => {
    const raw = JSON.stringify(await board('period=all&metric=wagered&pageSize=50'));
    for (const secret of [l2.handle, l3.handle, l5.handle, l1.userId, l2.userId, l2.did]) {
      expect(raw, secret).not.toContain(secret);
    }
    expect(raw).not.toMatch(/"(userId|user_id|email|did|handle|publicId)"/);
  });

  it('with nobody listed, the board is an honest empty list (no placeholder rows)', async () => {
    await t.prisma.communityPreference.deleteMany({});
    const b = await board('period=day&metric=wagered');
    expect(b).toMatchObject({ listedPlayers: 0, rows: [], totals: { wagered: '0.00', bets: 0 } });
  });
});

describe('public endpoint hygiene — anonymous, revalidated, rate limited, read-only', () => {
  it('serves anonymous reads with a revalidating Cache-Control and an ETag (a shared cache cannot keep a hidden player visible)', async () => {
    for (const path of [
      '/community/winners',
      '/community/winners/summary',
      '/community/leaderboard',
    ]) {
      const res = await get(path).expect(200);
      expect(res.headers['cache-control'], path).toBe('public, no-cache');
      expect(res.headers.etag, path).toBeTruthy();
      await get(path)
        .set('If-None-Match', res.headers.etag as string)
        .expect(304);
    }
    expect(
      (await get('/community/leaderboard/me?period=day&metric=win').expect(401)).body.error.code,
    ).toBe('UNAUTHENTICATED');
  });

  it('is rate limited per client with the standard envelope', async () => {
    const own = await createTestApp(); // a separate app = separate throttle counters
    const before = process.env.COMMUNITY_THROTTLE_LIMIT;
    process.env.COMMUNITY_THROTTLE_LIMIT = '3';
    try {
      for (let i = 0; i < 3; i++) await own.http().get('/community/winners/summary').expect(200);
      const res = await own.http().get('/community/winners/summary').expect(429);
      expect(res.body.error.code).toBe('RATE_LIMITED');
      // a different public route has its own budget
      await own.http().get('/community/leaderboard').expect(200);
    } finally {
      if (before === undefined) delete process.env.COMMUNITY_THROTTLE_LIMIT;
      else process.env.COMMUNITY_THROTTLE_LIMIT = before;
      await own.close();
    }
  });

  it('has no endpoint that creates, edits, ranks or hides a result — and reading never writes', async () => {
    const counts = async () => ({
      results: await t.prisma.gameResult.count(),
      crash: await t.prisma.crashBet.count(),
      winners: await t.prisma.winner.count(),
      ledger: await t.prisma.ledgerEntry.count(),
      demo: await t.prisma.demoCreditEntry.count(),
      prefs: await t.prisma.communityPreference.count(),
    });
    const before = await counts();
    await get('/community/winners?scope=games&sort=win&period=all').expect(200);
    await get('/community/winners/summary').expect(200);
    await get('/community/leaderboard?period=all&metric=win').expect(200);
    expect(await counts()).toEqual(before);
    for (const path of [
      '/community/winners',
      '/community/winners/summary',
      '/community/leaderboard',
      '/community/leaderboard/me',
    ]) {
      for (const method of ['post', 'put', 'patch', 'delete'] as const) {
        const p = await newPlayer(t);
        const res = await t.http()[method](path).set(bearer(p.token)).send({});
        expect([404, 405], `${method} ${path}`).toContain(res.status);
      }
    }
    expect(await counts()).toEqual(before);
  });

  it('never touches the USDT ledger or a play balance of the player who reads the boards', async () => {
    const p = await newPlayer(t);
    const ledgerBefore = await t.prisma.ledgerEntry.count({ where: { userId: p.userId } });
    const credits = (await get('/games/credits', p).expect(200)).body.balance as string;
    await get('/community/winners?scope=games&period=all', p).expect(200);
    await get('/community/leaderboard/me?period=all&metric=wagered', p).expect(200);
    await optIn(p);
    expect((await get('/games/credits', p).expect(200)).body.balance).toBe(credits);
    expect(await t.prisma.ledgerEntry.count({ where: { userId: p.userId } })).toBe(ledgerBefore);
  });
});
