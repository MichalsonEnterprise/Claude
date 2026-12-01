/**
 * verify3 privacy fixes (API half):
 *  - privacy#1  switching the public-boards setting OFF -> ON without an explicit style starts MASKED (the promotions alias
 *               and PreferencesService.set); an explicit style wins; ON -> ON keeps the style; the audit row is unchanged.
 *  - privacy#4  the public path of the round views can never print a handle: `staffView` is a different method, the viewer
 *               / names are required, the websocket snapshot carries winner-free numbers only.
 *  - privacy#6  GET /promotions/tournament sends `Cache-Control: public, no-cache` (and keeps its ETag).
 */
import type { AddressInfo } from 'node:net';

import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PreferencesService } from '../src/modules/community/preferences.service';
import { RoundsService } from '../src/modules/pool/rounds.service';
import { bearer, createTestApp, newPlayer, openRound, type TestApp, type TestPlayer } from './helpers';

let t: TestApp;
let port = 0;
const created: number[] = [];

beforeAll(async () => {
  t = await createTestApp();
  const server = await t.app.listen(0, '127.0.0.1');
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  for (const number of created) {
    const round = await t.prisma.round.findUnique({ where: { number } });
    if (!round) continue;
    await t.prisma.winner.deleteMany({ where: { roundId: round.id } });
    await t.prisma.round.delete({ where: { id: round.id } });
  }
  await t.close();
});

const maskOf = (handle: string) => `${handle[0]}****${handle[handle.length - 1]}`;
const putCommunity = (p: TestPlayer, body: object) =>
  t.http().put('/community/preferences').set(bearer(p.token)).send(body).expect(200);
const putPromo = (p: TestPlayer, leaderboardPublic: boolean) =>
  t.http().put('/promotions/preferences').set(bearer(p.token)).send({ leaderboardPublic }).expect(200);
const community = async (p: TestPlayer) =>
  (await t.http().get('/community/preferences').set(bearer(p.token)).expect(200)).body as {
    showOnPublicBoards: boolean;
    nameStyle: string;
    previewName: string | null;
  };
const audits = (p: TestPlayer) =>
  t.prisma.auditLog.findMany({
    where: { action: 'user.community.boards_display_changed', targetId: p.userId },
    orderBy: { seq: 'asc' },
  });

describe('privacy#1: switching ON again never revives an old "My handle" choice', () => {
  /** A player who once chose the handle style and then switched the public setting off. */
  async function hiddenWithHandleChoice() {
    const p = await newPlayer(t);
    await putCommunity(p, { showOnPublicBoards: true, nameStyle: 'handle' });
    await putCommunity(p, { showOnPublicBoards: false });
    // switching OFF keeps the stored choice (the card still shows it) — nothing is public while it is off
    expect(await community(p)).toMatchObject({ showOnPublicBoards: false, nameStyle: 'handle' });
    return p;
  }

  it('PUT /promotions/preferences { leaderboardPublic: true } OFF -> ON starts MASKED, not @handle', async () => {
    const p = await hiddenWithHandleChoice();
    const res = await putPromo(p, true);
    expect(res.body).toMatchObject({ leaderboardPublic: true, nameStyle: 'masked' });
    expect(await community(p)).toMatchObject({
      showOnPublicBoards: true,
      nameStyle: 'masked',
      previewName: maskOf(p.handle),
    });
    // what the boards print: the masked name, never the raw handle
    const [resolved] = await t.app.get(PreferencesService).playersOf([{ userId: p.userId }]);
    expect(resolved).toMatchObject({ name: maskOf(p.handle), hidden: false });
    expect(JSON.stringify(resolved)).not.toContain(p.handle);
  });

  it('PUT /community/preferences { showOnPublicBoards: true } without a style does the same (OFF -> ON)', async () => {
    const p = await hiddenWithHandleChoice();
    expect(await putCommunity(p, { showOnPublicBoards: true }).then((r) => r.body)).toMatchObject({
      showOnPublicBoards: true,
      nameStyle: 'masked',
      previewName: maskOf(p.handle),
    });
  });

  it('an explicit nameStyle always wins, and ON -> ON without a style keeps the stored one', async () => {
    const p = await hiddenWithHandleChoice();
    expect(
      (await putCommunity(p, { showOnPublicBoards: true, nameStyle: 'handle' })).body,
    ).toMatchObject({ nameStyle: 'handle', previewName: `@${p.handle}` });
    // ON -> ON: the promotions alias (no style) and the community route (no style) both keep "My handle"
    expect((await putPromo(p, true)).body).toMatchObject({ leaderboardPublic: true, nameStyle: 'handle' });
    expect((await putCommunity(p, { showOnPublicBoards: true })).body).toMatchObject({
      nameStyle: 'handle',
    });
    // switching OFF keeps it for display; ON again resets
    await putPromo(p, false);
    expect(await community(p)).toMatchObject({ showOnPublicBoards: false, nameStyle: 'handle' });
    expect((await putPromo(p, true)).body).toMatchObject({ nameStyle: 'masked' });
  });

  it('a first-ever opt-in is masked, and the audit row records the reset (previous style included)', async () => {
    const fresh = await newPlayer(t);
    expect((await putPromo(fresh, true)).body).toMatchObject({ nameStyle: 'masked' });
    const p = await hiddenWithHandleChoice();
    await putPromo(p, true);
    const rows = await audits(p);
    // opt in (handle), opt out, opt in again (the reset): three rows, the last carries both style values
    expect(rows).toHaveLength(3);
    expect(rows[2]!.metadata).toMatchObject({
      showOnPublicBoards: true,
      nameStyle: 'masked',
      previous: { showOnPublicBoards: false, nameStyle: 'handle' },
    });
    // re-sending the same value is still not a change (no new audit row)
    await putPromo(p, true);
    expect(await audits(p)).toHaveLength(3);
  });
});

describe('privacy#4: the public round views can never print a handle', () => {
  const NUMBER = 2_080_000_000 + Math.floor(Math.random() * 1_000_000);
  let hidden: TestPlayer;

  beforeAll(async () => {
    hidden = await newPlayer(t);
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
        prizeSplitBps: [10000],
        entriesCount: 0,
        participantsCount: 1,
        poolAmount: '100.00',
        isDemo: true,
      },
    });
    created.push(NUMBER);
    await t.prisma.winner.create({
      data: {
        roundId: round.id,
        rank: 1,
        tier: 'first',
        amount: '100.00',
        userId: hidden.userId,
        handleSnapshot: hidden.handle,
        isDemo: false,
      },
    });
  });

  it('every public method hides a player who did not opt in — even when the viewer is passed as `undefined` at runtime', async () => {
    const rounds = t.app.get(RoundsService);
    const round = await rounds.byNumber(NUMBER);
    const asNobody = undefined as unknown as null; // what a careless caller could pass: the type forbids it, the runtime must stay safe
    const results = [
      await rounds.publicView(round, null),
      await rounds.publicView(round, asNobody),
      await rounds.publicHistory({ page: 1, pageSize: 5 }, { number: NUMBER }, asNobody),
      await rounds.recentWinners(50, asNobody),
      await rounds.verification(NUMBER, asNobody),
    ];
    for (const r of results) {
      expect(JSON.stringify(r)).not.toContain(hidden.handle);
      expect(JSON.stringify(r)).not.toContain(hidden.userId);
    }
    const view = results[0] as { winners: { handle: string | null; hidden: boolean }[] };
    expect(view.winners[0]).toMatchObject({ handle: null, hidden: true });
  });

  it('the STAFF view is a different method with the handle; the old names are aliases of it', async () => {
    const rounds = t.app.get(RoundsService);
    const round = await rounds.byNumber(NUMBER);
    const staff = rounds.staffView(round);
    expect(staff.winners[0]).toMatchObject({ handle: hidden.handle });
    expect(JSON.stringify(rounds.staffView(round))).toContain(hidden.handle); // the staff view names the account
    const history = await rounds.staffHistory({ page: 1, pageSize: 5 }, { number: NUMBER });
    expect(JSON.stringify(history)).toContain(hidden.handle);
    // and no public HTTP route returns it
    for (const path of [
      `/pool/rounds/${NUMBER}`,
      `/pool/rounds/${NUMBER}/verify`,
      `/pool/rounds?number=${NUMBER}`,
      '/pool/winners?limit=50',
    ]) {
      const res = await t.http().get(path).expect(200);
      expect(JSON.stringify(res.body), path).not.toContain(hidden.handle);
    }
  });

  it('the /pool socket snapshot carries winner-free numbers only (and keeps working)', async () => {
    const open = await openRound(t);
    created.push(open.number);
    const socket: Socket = io(`http://127.0.0.1:${port}/pool`, {
      transports: ['websocket'],
      reconnection: false,
    });
    try {
      const snapshot = await new Promise<{ round: Record<string, unknown> | null }>((resolve, reject) => {
        socket.once('pool:snapshot', resolve);
        socket.once('connect_error', reject);
      });
      expect(snapshot.round).not.toBeNull();
      expect(Object.keys(snapshot.round!).sort()).toEqual(
        ['closesAt', 'entries', 'id', 'isDemo', 'number', 'participants', 'platformFees', 'poolBalance', 'status'].sort(),
      );
      expect(JSON.stringify(snapshot)).not.toContain('winners');
      const rounds = t.app.get(RoundsService);
      const current = await rounds.current();
      expect(snapshot.round).toEqual(rounds.poolSummary(current!));
    } finally {
      socket.close();
    }
  });
});

describe('privacy#6: the tournament board revalidates in shared caches', () => {
  it('GET /promotions/tournament sends Cache-Control: public, no-cache and keeps its ETag', async () => {
    const res = await t.http().get('/promotions/tournament').expect(200);
    expect(res.headers['cache-control']).toBe('public, no-cache');
    expect(res.headers.etag).toMatch(/^W?\/?"/);
    // the same directive as the community boards
    const board = await t.http().get('/community/leaderboard').expect(200);
    expect(board.headers['cache-control']).toBe(res.headers['cache-control']);
    // an error answer carries no cache directive of the public board, and a viewer-specific route stays private
    const mine = await newPlayer(t);
    const me = await t.http().get('/promotions/tournament/me').set(bearer(mine.token));
    expect(me.headers['cache-control'] ?? '').not.toContain('public');
  });
});
