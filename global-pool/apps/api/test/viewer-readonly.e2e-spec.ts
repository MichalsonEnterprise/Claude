/**
 * The soft-auth viewer of the PUBLIC reads is READ-ONLY (verify3 runner#1). `OptionalPlayerGuard` used the full
 * `PlayerIdentityService.authenticate()`, which creates the user of a never-seen DID and writes / refreshes a session row,
 * so a public GET (and every poll of it) with a valid token created accounts and sessions. The guard now verifies the token
 * and SELECTs the user and the session — nothing else — and treats an unknown, closed, suspended or signed-out account as
 * anonymous. The owner's own `mine` flag keeps working.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrivyService } from '../src/modules/auth/privy.service';
import { bearer, createTestApp, newPlayer, uid, type TestApp, type TestPlayer } from './helpers';

let t: TestApp;
let NUMBER = 0;
let owner: TestPlayer;

beforeAll(async () => {
  t = await createTestApp();
  owner = await newPlayer(t);
  // a settled round with the owner as rank-1 winner (the owner never opted in: hidden for everyone, still `mine` for them)
  NUMBER = 2_090_000_000 + Math.floor(Math.random() * 1_000_000);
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
  await t.prisma.winner.create({
    data: {
      roundId: round.id,
      rank: 1,
      tier: 'first',
      amount: '100.00',
      userId: owner.userId,
      handleSnapshot: owner.handle,
      isDemo: false,
    },
  });
});
afterAll(async () => {
  const round = await t.prisma.round.findUnique({ where: { number: NUMBER } });
  if (round) {
    await t.prisma.winner.deleteMany({ where: { roundId: round.id } });
    await t.prisma.round.delete({ where: { id: round.id } });
  }
  await t.close();
});

const counts = async () => ({
  users: await t.prisma.user.count(),
  profiles: await t.prisma.userProfile.count(),
  sessions: await t.prisma.session.count(),
});
const mineOf = (body: { winners: { mine: boolean }[] }) => body.winners.map((w) => w.mine);

/** Every @ViewerAwareRead route (path, whether it answers 200 for this fixture). */
const VIEWER_ROUTES = (n: number): [string, number | null][] => [
  ['/pool/winners?limit=5', 200],
  ['/pool/rounds/current', null], // 404 when the database has no round at all
  ['/pool/rounds?pageSize=5', 200],
  [`/pool/rounds/${n}`, 200],
  [`/pool/rounds/${n}/verify`, null],
  [`/pool/rounds/${n}/feed?limit=5`, 200],
  ['/games/orbit-rush/state', 200],
];

describe('runner#1: a viewer-aware public GET never creates an account or a session', () => {
  it('a valid token of a NEVER-SEEN DID is anonymous: users, profiles and sessions are unchanged on every viewer-aware route', async () => {
    const privy = t.app.get(PrivyService);
    const did = `did:privy:never-seen-${uid()}`;
    const { token } = await privy.issueMockToken({ did, email: `ns${uid()}@example.com` });
    const before = await counts();
    for (const [path, status] of VIEWER_ROUTES(NUMBER)) {
      for (let poll = 0; poll < 2; poll++) {
        const res = await t.http().get(path).set(bearer(token));
        if (status !== null) expect(res.status, path).toBe(status);
        else expect(res.status, path).toBeLessThan(500);
        expect(res.headers['cache-control'], path).toBe('private, no-cache');
      }
    }
    expect(await counts()).toEqual(before);
    expect(await t.prisma.user.count({ where: { privyUserId: did } })).toBe(0);
    // the winner of the fixture round is NOT flagged for an anonymous caller
    const round = await t.http().get(`/pool/rounds/${NUMBER}`).set(bearer(token)).expect(200);
    expect(mineOf(round.body)).toEqual([false]);
  });

  it('signing in is unchanged: the authenticated route still creates the account of that DID', async () => {
    const privy = t.app.get(PrivyService);
    const did = `did:privy:first-login-${uid()}`;
    const { token } = await privy.issueMockToken({ did, email: `fl${uid()}@example.com` });
    await t.http().get('/pool/winners?limit=5').set(bearer(token)).expect(200);
    expect(await t.prisma.user.count({ where: { privyUserId: did } })).toBe(0);
    await t.http().post('/auth/session').set(bearer(token)).expect(200);
    expect(await t.prisma.user.count({ where: { privyUserId: did } })).toBe(1);
  });

  it('a known player is recognised without any write: `mine` works and the session row is not touched', async () => {
    const stale = new Date(Date.now() - 3 * 3_600_000);
    await t.prisma.session.updateMany({ where: { userId: owner.userId }, data: { lastSeenAt: stale } });
    const before = await counts();
    const res = await t.http().get(`/pool/rounds/${NUMBER}`).set(bearer(owner.token)).expect(200);
    expect(mineOf(res.body)).toEqual([true]); // still hidden for everyone (the owner never opted in), `mine` for the owner
    expect(res.body.winners[0]).toMatchObject({ handle: null, hidden: true, mine: true });
    expect(await counts()).toEqual(before);
    const sessions = await t.prisma.session.findMany({ where: { userId: owner.userId } });
    expect(sessions.length).toBeGreaterThan(0);
    for (const s of sessions) expect(s.lastSeenAt.getTime()).toBe(stale.getTime()); // an authenticated route would refresh it
    // for contrast: an authenticated route DOES refresh the session (so the assertion above can fail)
    await t.http().post('/auth/session').set(bearer(owner.token)).expect(200);
    const refreshed = await t.prisma.session.findMany({ where: { userId: owner.userId } });
    expect(refreshed.some((s) => s.lastSeenAt.getTime() > stale.getTime())).toBe(true);
  });

  it('a bad or expired token, and no token, are anonymous (200, no `mine`)', async () => {
    const privy = t.app.get(PrivyService);
    const expired = (await privy.issueMockToken({ did: owner.did, ttlSeconds: -60 })).token;
    for (const auth of [bearer('not-a-token'), bearer(expired), {}]) {
      const res = await t.http().get(`/pool/rounds/${NUMBER}`).set(auth).expect(200);
      expect(mineOf(res.body)).toEqual([false]);
    }
  });

  it('a suspended, a closed and a signed-out player are treated as anonymous (never `mine`), and the page still answers', async () => {
    const own = async (p: TestPlayer) => {
      const res = await t.http().get(`/pool/rounds/${NUMBER}`).set(bearer(p.token));
      expect(res.status).toBe(200);
      return res.body.winners.some((w: { mine: boolean }) => w.mine);
    };
    // a second winner row per case so each player is "the owner" of a row
    const round = await t.prisma.round.findUniqueOrThrow({ where: { number: NUMBER } });
    const cases: { label: string; apply: (p: TestPlayer) => Promise<unknown> }[] = [
      { label: 'suspended', apply: (p) => t.prisma.user.update({ where: { id: p.userId }, data: { status: 'suspended' } }) },
      { label: 'closed', apply: (p) => t.prisma.user.update({ where: { id: p.userId }, data: { status: 'closed' } }) },
      {
        label: 'signed out',
        apply: (p) => t.prisma.session.updateMany({ where: { userId: p.userId }, data: { revokedAt: new Date() } }),
      },
    ];
    let rank = 2;
    for (const c of cases) {
      const p = await newPlayer(t);
      await t.prisma.winner.create({
        data: {
          roundId: round.id,
          rank,
          tier: 'runner_up',
          amount: '10.00',
          userId: p.userId,
          handleSnapshot: p.handle,
          isDemo: false,
        },
      });
      rank += 1;
      expect(await own(p), `${c.label}: before`).toBe(true);
      await c.apply(p);
      expect(await own(p), `${c.label}: after`).toBe(false);
    }
  });
});
