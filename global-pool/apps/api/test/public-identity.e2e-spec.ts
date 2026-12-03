/**
 * Public identity on the Global Pool and Orbit Rush surfaces (verify2 runner#0 / privacy#0 / truth#8).
 *
 * The community opt-in ("Show me on public boards", default OFF) is the ONLY thing that may put a name on a public or
 * broadcast surface. Proves that on EVERY anonymous / broadcast surface — GET /pool/winners, /pool/rounds, /pool/rounds/:n,
 * /pool/rounds/:n/verify, /pool/rounds/:n/feed, the websocket `pool:update` (lastPurchase), GET /games/orbit-rush/state and the
 * `crash:snapshot` / `crash:bet` / `crash:cashout` pushes — a player who did not opt in is `hidden` (no name, never the
 * account handle, never the internal public id GP-xxxxx), an opted-in player is named exactly as the Winners Hall names
 * them (masked by default, the handle only by choice), the viewer's own rows are flagged `mine` (only on their own
 * request: a broadcast carries nothing per viewer), a switch-off or a suspension applies to the very next request / event,
 * and no internal row id is printed. Amounts, entries, times and ranks stay public.
 */
import type { AddressInfo } from 'node:net';

import { DEMO } from '@gp/shared/demo';
import { FAIR_GAME_SLUGS, crash } from '@gp/shared/fair';
import { money } from '@gp/shared/money';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { decryptSecret } from '../src/common/crypto';
import { AppConfig } from '../src/config/app-config';
import { CrashEngineService } from '../src/modules/games/engine/crash.service';
import { GameClock } from '../src/modules/games/engine/games-common';

import {
  bearer,
  createTestApp,
  demoDeposit,
  newPlayer,
  openRound,
  uid,
  type TestApp,
  type TestPlayer,
} from './helpers';

let t: TestApp;
const createdRounds: number[] = [];
const maskOf = (handle: string) => `${handle[0]}****${handle[handle.length - 1]}`;
const key = () => `k-${uid()}`;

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

let port = 0;
beforeAll(async () => {
  t = await createTestApp();
  await ensureGames();
  const server = await t.app.listen(0, '127.0.0.1'); // once: both socket tests connect to it
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  t.app.get(GameClock).set(null);
  for (const number of createdRounds) await removeRound(number);
  await t.close();
});

async function removeRound(number: number) {
  const round = await t.prisma.round.findUnique({ where: { number } });
  if (!round) return;
  await t.prisma.randomnessRequest.deleteMany({ where: { roundId: round.id } });
  await t.prisma.entry.deleteMany({ where: { roundId: round.id } });
  await t.prisma.winner.deleteMany({ where: { roundId: round.id } });
  await t.prisma.round.delete({ where: { id: round.id } });
}

/** A player whose masked name (first + last letter) is unique among the players of this file: handle `<ch>x<id><ch>`. */
async function named(ch: string): Promise<TestPlayer & { publicId: string }> {
  const p = await newPlayer(t);
  const handle = `${ch}x${uid()}${ch}`;
  const u = await t.prisma.user.update({ where: { id: p.userId }, data: { handle } });
  return { ...p, handle, publicId: u.publicId };
}
const optIn = (p: TestPlayer, nameStyle?: 'masked' | 'handle') =>
  t
    .http()
    .put('/community/preferences')
    .set(bearer(p.token))
    .send({ showOnPublicBoards: true, ...(nameStyle ? { nameStyle } : {}) })
    .expect(200);
const optOut = (p: TestPlayer) =>
  t
    .http()
    .put('/community/preferences')
    .set(bearer(p.token))
    .send({ showOnPublicBoards: false })
    .expect(200);
const get = (path: string, p?: TestPlayer) => {
  const r = t.http().get(path);
  return p ? r.set(bearer(p.token)) : r;
};
const raw = (v: unknown) => JSON.stringify(v);
/** Nothing that identifies a hidden player may appear anywhere in a public payload. */
function expectNoIdentity(payload: unknown, players: { handle: string; publicId: string; userId: string }[]) {
  const text = raw(payload);
  for (const p of players) {
    expect(text, `handle of ${p.handle}`).not.toContain(p.handle);
    expect(text, `public id of ${p.handle}`).not.toContain(p.publicId);
    expect(text, `user id of ${p.handle}`).not.toContain(p.userId);
  }
}

// ───────────────────────────────────────────────────────────────────────────────────────────────
// Global Pool
// ───────────────────────────────────────────────────────────────────────────────────────────────
describe('Global Pool — winners, rounds, verify page, feed and the live socket', () => {
  const NUMBER = 2_100_000_000 + Math.floor(Math.random() * 1_000_000);
  let hidden: Awaited<ReturnType<typeof named>>; // never opted in
  let masked: Awaited<ReturnType<typeof named>>; // opted in, masked (default style)
  let chosen: Awaited<ReturnType<typeof named>>; // opted in, shows the handle
  let gone: Awaited<ReturnType<typeof named>>; // opted in, then suspended
  let personaHandle: string;
  let openNumber: number;

  beforeAll(async () => {
    hidden = await named('h');
    masked = await named('m');
    chosen = await named('c');
    gone = await named('g');
    await optIn(masked);
    await optIn(chosen, 'handle');
    await optIn(gone);
    await t.prisma.user.update({ where: { id: gone.userId }, data: { status: 'suspended' } });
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
        prizeSplitBps: [4000, 2000, 1000, 1000, 1000, 1000],
        entriesCount: 0,
        participantsCount: 6,
        poolAmount: '1000.00',
        isDemo: true,
      },
    });
    createdRounds.push(NUMBER);
    const rows: { rank: number; amount: string; userId: string | null; handle: string; demo: boolean }[] = [
      { rank: 1, amount: '400.00', userId: hidden.userId, handle: hidden.handle, demo: false },
      { rank: 2, amount: '200.00', userId: masked.userId, handle: masked.handle, demo: false },
      { rank: 3, amount: '100.00', userId: chosen.userId, handle: chosen.handle, demo: false },
      { rank: 4, amount: '100.00', userId: gone.userId, handle: gone.handle, demo: false },
      // a DEMO history snapshot without an account: resolves to its opted-in DEMO persona only
      { rank: 5, amount: '100.00', userId: null, handle: personaHandle, demo: true },
      // a snapshot whose handle belongs to a REAL player is never matched to that player
      { rank: 6, amount: '100.00', userId: null, handle: hidden.handle, demo: true },
    ];
    for (const w of rows) {
      await t.prisma.winner.create({
        data: {
          roundId: round.id,
          rank: w.rank,
          tier: w.rank === 1 ? 'first' : w.rank === 2 ? 'second' : w.rank === 3 ? 'third' : 'runner_up',
          amount: w.amount,
          userId: w.userId,
          handleSnapshot: w.handle,
          isDemo: w.demo,
        },
      });
    }
    // an open round the feed / socket tests buy into (the helper opens it exactly like the other specs)
    openNumber = (await openRound(t)).number;
  });

  interface PoolWinner {
    place: number;
    handle: string | null;
    hidden: boolean;
    mine: boolean;
    amount: string;
    entryId: string | null;
  }
  const winnersOf = (round: { winners: PoolWinner[] }) =>
    [...round.winners].sort((a, b) => a.place - b.place);

  it('GET /pool/rounds/:n — non-opted-in winners are hidden, opted-in winners are named by their style, amounts stay', async () => {
    const res = await get(`/pool/rounds/${NUMBER}`).set('Origin', 'http://localhost:3000').expect(200);
    // the answer depends on who asks: never kept by a shared cache; the CORS `Vary: Origin` survives next to ours
    expect(res.headers['cache-control']).toBe('private, no-cache');
    expect(res.headers['vary']).toMatch(/Authorization/i);
    expect(res.headers['vary']).toMatch(/Origin/i);
    const w = winnersOf(res.body);
    expect(w.map((x) => [x.place, x.handle, x.hidden, x.mine, x.amount])).toEqual([
      [1, null, true, false, '400.00'], // never opted in
      [2, maskOf(masked.handle), false, false, '200.00'], // masked by default
      [3, chosen.handle, false, false, '100.00'], // chose the handle
      [4, null, true, false, '100.00'], // suspended: never named
      [5, personaHandle, false, false, '100.00'], // opted-in DEMO persona (snapshot row)
      [6, null, true, false, '100.00'], // snapshot handle of a real player: not matched
    ]);
    expectNoIdentity(res.body, [hidden, gone]);
    expect(raw(res.body)).not.toContain(masked.handle); // masked: the real handle is not printed either
  });

  it('GET /pool/winners, /pool/rounds, /pool/rounds/:n/verify — the same names everywhere, no internal row id', async () => {
    const winners = (await get('/pool/winners?limit=50').expect(200)).body as {
      id: string;
      handle: string | null;
      hidden: boolean;
      roundNumber: number;
      rank: number;
    }[];
    const mine = winners.filter((x) => x.roundNumber === NUMBER).sort((a, b) => a.rank - b.rank);
    expect(mine.map((x) => [x.rank, x.handle, x.hidden])).toEqual([
      [1, null, true],
      [2, maskOf(masked.handle), false],
      [3, chosen.handle, false],
      [4, null, true],
      [5, personaHandle, false],
      [6, null, true],
    ]);
    // the row key is the public `pool-<round>-<place>`, never a UUID of the winners table
    expect(mine.map((x) => x.id)).toEqual([1, 2, 3, 4, 5, 6].map((p) => `pool-${NUMBER}-${p}`));
    expectNoIdentity(winners.filter((x) => x.roundNumber === NUMBER), [hidden, gone]);

    const history = (await get(`/pool/rounds?status=settled&number=${NUMBER}`).expect(200)).body as {
      items: { winners: PoolWinner[] }[];
    };
    expect(history.items).toHaveLength(1);
    expect(winnersOf(history.items[0]!).map((x) => [x.place, x.handle, x.hidden])).toEqual(
      mine.map((x) => [x.rank, x.handle, x.hidden]),
    );
    expectNoIdentity(history, [hidden, gone]);

    const verify = (await get(`/pool/rounds/${NUMBER}/verify`).expect(200)).body as {
      winners: PoolWinner[];
    };
    expect(winnersOf(verify).map((x) => [x.place, x.handle, x.hidden])).toEqual(
      mine.map((x) => [x.rank, x.handle, x.hidden]),
    );
    expectNoIdentity(verify, [hidden, gone]);
  });

  it('the viewer recognises their own rows (`mine`) — also while hidden — and nobody else does', async () => {
    const ownHidden = winnersOf((await get(`/pool/rounds/${NUMBER}`, hidden).expect(200)).body);
    expect(ownHidden.map((x) => [x.place, x.mine, x.hidden])).toEqual([
      [1, true, true], // mine, still hidden for everyone (incl. in the payload itself)
      [2, false, false],
      [3, false, false],
      [4, false, true],
      [5, false, false],
      [6, false, true], // a snapshot is nobody's row
    ]);
    const asMasked = winnersOf((await get(`/pool/rounds/${NUMBER}/verify`, masked).expect(200)).body);
    expect(asMasked.map((x) => x.mine)).toEqual([false, true, false, false, false, false]);
    const list = (await get('/pool/winners?limit=50', chosen).expect(200)).body as {
      roundNumber: number;
      rank: number;
      mine: boolean;
    }[];
    expect(list.filter((x) => x.roundNumber === NUMBER && x.mine).map((x) => x.rank)).toEqual([3]);
    // an invalid token never breaks the public page: it is simply anonymous
    const bad = await t.http().get(`/pool/rounds/${NUMBER}`).set(bearer('not-a-token')).expect(200);
    expect(winnersOf(bad.body).some((x) => x.mine)).toBe(false);
  });

  it('opting out (or in) takes effect on the very next request, history included', async () => {
    await optOut(masked);
    let w = winnersOf((await get(`/pool/rounds/${NUMBER}`).expect(200)).body);
    expect([w[1]!.handle, w[1]!.hidden]).toEqual([null, true]);
    expectNoIdentity((await get(`/pool/winners?limit=50`).expect(200)).body, [masked, hidden, gone]);
    await optIn(masked, 'handle');
    w = winnersOf((await get(`/pool/rounds/${NUMBER}`).expect(200)).body);
    expect([w[1]!.handle, w[1]!.hidden]).toEqual([masked.handle, false]);
    await optIn(masked, 'masked'); // back to the masked style (an omitted style keeps the previous choice)
    w = winnersOf((await get(`/pool/rounds/${NUMBER}`).expect(200)).body);
    expect([w[1]!.handle, w[1]!.hidden]).toEqual([maskOf(masked.handle), false]);
  });

  it('GET /pool/rounds/:n/feed names no buyer who did not opt in; the amounts stay public; `mine` marks the viewer', async () => {
    const round = await t.prisma.round.findUniqueOrThrow({ where: { number: openNumber } });
    const buyers = [hidden, masked, chosen];
    for (const p of buyers) {
      await demoDeposit(t, p, '100.00');
      await t
        .http()
        .post(`/pool/rounds/${round.id}/entries`)
        .set(bearer(p.token))
        .send({ entries: 2, idempotencyKey: key() })
        .expect(201);
    }
    const anon = await get(`/pool/rounds/${openNumber}/feed?limit=20`).expect(200);
    expect(anon.headers['cache-control']).toBe('private, no-cache');
    const rows = anon.body as { handle: string | null; hidden: boolean; mine: boolean; entries: number; amount: string }[];
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => [r.handle, r.hidden, r.mine, r.entries, r.amount]).sort()).toEqual(
      [
        [null, true, false, 2, '20.00'],
        [maskOf(masked.handle), false, false, 2, '20.00'],
        [chosen.handle, false, false, 2, '20.00'],
      ].sort(),
    );
    expectNoIdentity(anon.body, [hidden]);
    const asHidden = (await get(`/pool/rounds/${openNumber}/feed?limit=20`, hidden).expect(200)).body as typeof rows;
    expect(asHidden.filter((r) => r.mine)).toHaveLength(1);
    expect(asHidden.find((r) => r.mine)).toMatchObject({ handle: null, hidden: true });
  });

  it('the live `pool:update` broadcast names the buyer only when opted in and carries nothing per viewer', async () => {
    const round = await t.prisma.round.findUniqueOrThrow({ where: { number: openNumber } });
    const socket: Socket = io(`http://127.0.0.1:${port}/pool`, {
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise((resolve, reject) => {
      socket.once('pool:snapshot', resolve);
      socket.once('connect_error', reject);
    });
    const updates: { lastPurchase?: Record<string, unknown> }[] = [];
    socket.on('pool:update', (e: { lastPurchase?: Record<string, unknown> }) => updates.push(e));
    const buy = async (p: TestPlayer) => {
      await demoDeposit(t, p, '30.00');
      const before = updates.length;
      await t
        .http()
        .post(`/pool/rounds/${round.id}/entries`)
        .set(bearer(p.token))
        .send({ entries: 1, idempotencyKey: key() })
        .expect(201);
      for (let i = 0; i < 50 && updates.length === before; i++) await new Promise((r) => setTimeout(r, 40));
      return updates[updates.length - 1]!.lastPurchase!;
    };
    try {
      const h = await buy(hidden);
      expect(h).toMatchObject({ handle: null, hidden: true, entries: 1, amount: '10.00' });
      expect(raw(h)).not.toContain(hidden.handle);
      expect(raw(h)).not.toContain(hidden.publicId);
      const m = await buy(masked);
      expect(m).toMatchObject({ handle: maskOf(masked.handle), hidden: false });
      const c = await buy(chosen);
      expect(c).toMatchObject({ handle: chosen.handle, hidden: false });
      // no per-viewer data in a broadcast
      for (const e of [h, m, c]) expect(e).not.toHaveProperty('mine');
      // the switch-off applies to the very next event
      await optOut(chosen);
      expect(await buy(chosen)).toMatchObject({ handle: null, hidden: true });
      await optIn(chosen, 'handle');
    } finally {
      socket.close();
    }
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────
// Orbit Rush
// ───────────────────────────────────────────────────────────────────────────────────────────────
describe('Orbit Rush — live board, snapshot and socket pushes', () => {
  it('names a bettor only when they opted in; never the account handle or the internal public id; `mine` only on their own snapshot', async () => {
    const clock = t.app.get(GameClock);
    const engine = t.app.get(CrashEngineService);
    const key32 = t.app.get(AppConfig).totpKey;
    const secretPoint = async (roundId: string) => {
      const r = await t.prisma.crashRound.findUniqueOrThrow({
        where: { id: roundId },
        include: { chain: true },
      });
      const seed = crash.chainSeedAt(
        decryptSecret(r.chain.terminalSeedEnc, key32),
        r.chain.length,
        r.chainIndex,
      );
      return crash.crashPointOf(seed, r.chain.salt).crashPoint;
    };
    let T = Date.now();
    const leftover = await t.prisma.crashRound.findFirst({ where: { status: { not: 'crashed' } } });
    if (leftover) {
      T = Math.max(T, leftover.startedAt.getTime() + 200_000);
      clock.set(new Date(T));
      await engine.tick(new Date(T));
    }
    const lastRound = await t.prisma.crashRound.findFirst({ orderBy: { number: 'desc' } });
    T = Math.max(T, (lastRound?.nextRoundAt?.getTime() ?? 0) + 1);
    let round: { id: string; number: number; startedAt: string } | null = null;
    for (let i = 0; i < 60 && !round; i++) {
      clock.set(new Date(T));
      const snap = await engine.tick(new Date(T));
      const r = snap.round!;
      const cp = await secretPoint(r.id);
      if (money(cp).gte(2) && money(cp).lt(900)) {
        round = r;
        break;
      }
      const crashedSnap = await engine.tick(new Date(new Date(r.startedAt).getTime() + 200_000));
      T = new Date(crashedSnap.round!.nextRoundAt!).getTime() + 1;
    }
    expect(round).not.toBeNull();
    const start = new Date(round!.startedAt).getTime();

    const [hidden, masked, chosen, late] = await Promise.all([named('h'), named('m'), named('c'), named('l')]);
    await optIn(masked);
    await optIn(chosen, 'handle');
    const all = [hidden, masked, chosen, late];
    const bet = (p: TestPlayer, stake: string) =>
      t
        .http()
        .post('/games/orbit-rush/bets')
        .set(bearer(p.token))
        .send({ stake, autoCashOut: '1.50', idempotencyKey: key() });
    await bet(hidden, '10.00').expect(201);
    await bet(masked, '5.00').expect(201);
    await bet(chosen, '2.00').expect(201);

    // sockets: one anonymous watcher, one signed-in viewer (the hidden bettor)
    const open = async (token?: string) => {
      const s: Socket = io(`http://127.0.0.1:${port}/crash`, {
        transports: ['websocket'],
        reconnection: false,
        ...(token ? { auth: { token } } : {}),
      });
      const snapshot = await new Promise<{ bets: Record<string, unknown>[] }>((resolve, reject) => {
        s.once('crash:snapshot', resolve);
        s.once('connect_error', reject);
      });
      return { s, snapshot };
    };
    const watcher = await open();
    const viewer = await open(hidden.token);
    const pushed: { event: string; bet: Record<string, unknown> }[] = [];
    for (const e of ['crash:bet', 'crash:cashout']) {
      watcher.s.on(e, (p: { bet: Record<string, unknown> }) => pushed.push({ event: e, bet: p.bet }));
    }
    try {
      // REST board
      const board = await get('/games/orbit-rush/state');
      expect(board.headers['cache-control']).toBe('private, no-cache');
      const rows = (board.body.bets as { player: string; hidden: boolean; mine: boolean; stake: string }[])
        .filter((b) => ['10.00', '5.00', '2.00'].includes(b.stake))
        .sort((a, b) => Number(b.stake) - Number(a.stake));
      expect(rows.map((b) => [b.player, b.hidden, b.mine])).toEqual([
        ['Hidden player', true, false],
        [maskOf(masked.handle), false, false],
        [`@${chosen.handle}`, false, false],
      ]);
      expectNoIdentity(board.body, [hidden]);
      const own = (await get('/games/orbit-rush/state', hidden)).body.bets as typeof rows;
      expect(own.filter((b) => b.mine).map((b) => [b.player, b.hidden, b.stake])).toEqual([
        ['Hidden player', true, '10.00'],
      ]);
      // socket snapshots: the signed-in viewer's own bet is flagged, the anonymous one flags nobody
      expect((watcher.snapshot.bets as { mine: boolean }[]).some((b) => b.mine)).toBe(false);
      expect(
        (viewer.snapshot.bets as { mine: boolean; stake: string }[]).filter((b) => b.mine).map((b) => b.stake),
      ).toEqual(['10.00']);
      expectNoIdentity([watcher.snapshot, viewer.snapshot], [hidden]);

      // a late bettor who never opted in: the live push names nobody and carries no `mine`
      await bet(late, '1.00').expect(201);
      for (let i = 0; i < 50 && !pushed.some((p) => p.event === 'crash:bet' && p.bet.stake === '1.00'); i++) {
        await new Promise((r) => setTimeout(r, 40));
      }
      const lateBet = pushed.find((p) => p.event === 'crash:bet' && p.bet.stake === '1.00')!;
      expect(lateBet.bet).toMatchObject({ player: 'Hidden player', hidden: true });
      expect(lateBet.bet).not.toHaveProperty('mine');

      // auto cash-outs at 1.50× (server side): the pushes name by the same rule
      clock.set(new Date(start));
      await engine.tick(new Date(start));
      const t150 = start + crash.timeToReachMs('1.50') + 5;
      clock.set(new Date(t150));
      await engine.tick(new Date(t150));
      for (let i = 0; i < 50 && pushed.filter((p) => p.event === 'crash:cashout').length < 4; i++) {
        await new Promise((r) => setTimeout(r, 40));
      }
      const cash = pushed.filter((p) => p.event === 'crash:cashout').map((p) => p.bet);
      expect(cash).toHaveLength(4);
      const byStake = (s: string) => cash.find((b) => b.stake === s)!;
      expect(byStake('10.00')).toMatchObject({ player: 'Hidden player', hidden: true, status: 'cashed_out' });
      expect(byStake('5.00')).toMatchObject({ player: maskOf(masked.handle), hidden: false });
      expect(byStake('2.00')).toMatchObject({ player: `@${chosen.handle}`, hidden: false });
      expect(byStake('1.00')).toMatchObject({ player: 'Hidden player', hidden: true });
      for (const b of cash) expect(b).not.toHaveProperty('mine');
      expectNoIdentity(pushed, [hidden, late]);
      expect(raw(pushed)).not.toContain(masked.handle); // masked: the real handle is not on the wire

      // opting out applies to the next event: the chosen player's next bet (next round) is hidden
      await optOut(chosen);
      const after = await get('/games/orbit-rush/state');
      const chosenRow = (after.body.bets as { stake: string; player: string; hidden: boolean }[]).find(
        (b) => b.stake === '2.00',
      )!;
      expect(chosenRow).toMatchObject({ player: 'Hidden player', hidden: true });
      expectNoIdentity(after.body, all);
    } finally {
      watcher.s.close();
      viewer.s.close();
      // finish the round so the next spec starts clean
      const tc = start + 400_000;
      clock.set(new Date(tc));
      await engine.tick(new Date(tc));
    }
  });
});
