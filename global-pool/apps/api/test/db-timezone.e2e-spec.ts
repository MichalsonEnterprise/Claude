/**
 * The database session time zone (verify2 money#4).
 *
 * Every windowed amount (rakeback, cashback, missions, welcome wagering, tournament ranking, VIP sync, referral commission,
 * community windows) compares UTC instants with `timestamp WITHOUT time zone` columns, and Prisma binds a JS Date as an
 * instant, so under a non-UTC session every `column >= ${date}` silently shifts by the zone offset. Proves: the database is
 * pinned to UTC by the migration; every connection the API opens starts in UTC even when the database default is
 * mis-set (a scratch database defaulting to America/Los_Angeles); the boot assertion refuses a non-UTC session with a
 * message that names the fix; the hazard itself (a raw Date comparison under a non-UTC session is shifted) and its
 * remedy (`utcTs` / `utcNow`); and that the community windows return the same rows under a Los Angeles session as
 * under UTC. The wave-2 money specs (promotions / vip / referrals / community) are additionally run against a database whose
 * DEFAULT is mis-set; see docs/DEPLOY.md.
 */
import { DEMO } from '@gp/shared/demo';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaService } from '../src/infra/prisma/prisma.service';
import { assertUtcTimezone } from '../src/infra/prisma/timezone-guard';
import { utcNow, utcTs } from '../src/infra/prisma/utc';
import type { AuditService } from '../src/modules/audit/audit.service';
import { LeaderboardService } from '../src/modules/community/leaderboard.service';
import { PreferencesService } from '../src/modules/community/preferences.service';
import { WinnersService } from '../src/modules/community/winners.service';
import { BetsQueryService } from '../src/modules/promotions/bets-query.service';

import { bearer, createTestApp, newPlayer, tamperGameResults, uid, type TestApp } from './helpers';

let t: TestApp;
const LA = 'America/Los_Angeles';
const clients: PrismaClient[] = [];

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.$disconnect()));
  await t.close();
});

/** The test database URL, pointed at another database and/or started in a given session time zone. */
function url(database?: string, timeZone?: string): string {
  const u = new URL(process.env.DATABASE_URL!);
  if (database) u.pathname = `/${database}`;
  if (timeZone) u.searchParams.set('options', `-c TimeZone=${timeZone}`);
  return u.toString();
}
/** A raw client (NOT the API's PrismaService, so no UTC pin) in the given session time zone. */
function client(database?: string, timeZone?: string): PrismaClient {
  const c = new PrismaClient({ datasourceUrl: url(database, timeZone), log: [] });
  clients.push(c);
  return c;
}

describe('the API runs in UTC', () => {
  it('the test database default is pinned to UTC by migration 20261202091000_pin_db_timezone', async () => {
    const rows = await t.prisma.$queryRaw<{ cfg: string[] }[]>`
      SELECT s.setconfig AS cfg FROM pg_db_role_setting s
      JOIN pg_database d ON d.oid = s.setdatabase WHERE d.datname = current_database() AND s.setrole = 0`;
    expect(rows.flatMap((r) => r.cfg).some((c) => /^timezone=utc$/i.test(c))).toBe(true);
  });

  it('every connection of the API pool is in UTC, and the boot assertion accepts it', async () => {
    const zones = await Promise.all(
      Array.from({ length: 12 }, () => t.prisma.$queryRawUnsafe<{ TimeZone: string }[]>('SHOW timezone')),
    );
    expect(new Set(zones.map((z) => z[0]!.TimeZone))).toEqual(new Set(['UTC']));
    await expect(assertUtcTimezone(t.prisma)).resolves.toMatchObject({
      summerOffsetMinutes: 0,
      winterOffsetMinutes: 0,
    });
  });

  it('a database whose DEFAULT is mis-set cannot move a window: the API session still starts in UTC', async () => {
    const scratch = `gp_tz_probe_${uid()}`;
    await t.prisma.$executeRawUnsafe(`CREATE DATABASE ${scratch}`);
    try {
      await t.prisma.$executeRawUnsafe(`ALTER DATABASE ${scratch} SET timezone TO '${LA}'`);
      // a plain client inherits the mis-set default: this is the hazard…
      const plain = client(scratch);
      expect((await plain.$queryRawUnsafe<{ TimeZone: string }[]>('SHOW timezone'))[0]!.TimeZone).toBe(LA);
      // …and the boot assertion refuses it with a message that names the fix
      await expect(assertUtcTimezone(plain)).rejects.toThrow(/America\/Los_Angeles.*not UTC.*ALTER DATABASE/s);
      // the class the API boots (PrismaService) connects through the pinned URL: UTC regardless of the database default…
      const before = process.env.DATABASE_URL;
      process.env.DATABASE_URL = url(scratch);
      const api = new PrismaService();
      process.env.DATABASE_URL = before;
      clients.push(api);
      expect((await api.$queryRawUnsafe<{ TimeZone: string }[]>('SHOW timezone'))[0]!.TimeZone).toBe('UTC');
      await expect(assertUtcTimezone(api)).resolves.toBeTruthy();
      // …even if the URL itself asks for another zone
      process.env.DATABASE_URL = url(scratch, 'Asia/Tokyo');
      const asked = new PrismaService();
      process.env.DATABASE_URL = before;
      clients.push(asked);
      expect((await asked.$queryRawUnsafe<{ TimeZone: string }[]>('SHOW timezone'))[0]!.TimeZone).toBe('UTC');
    } finally {
      await Promise.all(clients.map((c) => c.$disconnect()));
      await t.prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)`);
    }
  });

});

describe('the hazard and the explicit remedy', () => {
  const instant = new Date('2026-12-01T10:00:00.000Z');

  it('under a Los Angeles session a raw Date comparison against a timestamp column is shifted; utcTs / utcNow are not', async () => {
    const la = client(undefined, LA);
    const utc = t.prisma;
    for (const [label, db, shifted] of [
      ['UTC session', utc, false],
      ['LA session', la, true],
    ] as const) {
      const [naive] = await db.$queryRaw<{ eq: boolean }[]>`
        SELECT ('2026-12-01 10:00:00'::timestamp = ${instant}) AS eq`;
      expect(naive!.eq, `${label}: naive comparison`).toBe(!shifted);
      const [explicit] = await db.$queryRaw<{ eq: boolean }[]>`
        SELECT ('2026-12-01 10:00:00'::timestamp = ${utcTs(instant)}) AS eq`;
      expect(explicit!.eq, `${label}: utcTs`).toBe(true);
      const [now] = await db.$queryRaw<{ drift: number }[]>`
        SELECT abs(extract(epoch FROM (${utcNow} - (now() AT TIME ZONE 'UTC'))))::int AS drift`;
      expect(now!.drift, `${label}: utcNow`).toBe(0);
    }
  });

  it('the community windows return the same rows under a Los Angeles session as under UTC', async () => {
    // a player who opted in, with settled bets just before and just after the UTC day started and a win 25 h / 23 h ago
    const p = await newPlayer(t);
    // a masked name no other player of the (persistent) test database is likely to share: two random letters
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const l1 = letters[Math.floor(Math.random() * 26)]!;
    const l2 = letters[Math.floor(Math.random() * 26)]!;
    const handle = `${l1}${uid()}${l2}`;
    await t.prisma.user.update({ where: { id: p.userId }, data: { handle } });
    await t.http().put('/community/preferences').set(bearer(p.token)).send({ showOnPublicBoards: true }).expect(200);
    const dice = DEMO.games.find((x) => x.slug === 'pool-dice')!;
    const game = await t.prisma.game.upsert({
      where: { slug: dice.slug },
      create: {
        slug: dice.slug,
        name: dice.name,
        category: dice.category,
        mechanic: dice.mechanic,
        houseEdgePercent: dice.houseEdgePercent,
        edgeLabel: dice.edgeLabel,
        icon: dice.icon,
        details: dice.details,
        mode: 'simulation',
        isDemo: true,
      },
      update: { enabled: true, mode: 'simulation' },
    });
    const now = Date.now();
    const dayStart = new Date(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate()));
    const bet = async (at: Date, stake: string, payout: string) => {
      const session = await t.prisma.gameSession.create({
        data: {
          userId: p.userId,
          gameId: game.id,
          serverSeedHash: 'b'.repeat(64),
          clientSeed: 'tz-e2e',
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
    };
    const HOUR = 3_600_000;
    // amounts above anything another file left in the persistent test database, so these rows lead every list
    const base = 8_000_000_000_000 + Math.floor(now / 1000) * 10;
    const amt = (n: number) => `${base + n}.00`;
    const pay = (n: number) => `${(base + n) * 2}.00`;
    await bet(new Date(dayStart.getTime() - HOUR), amt(1), pay(1)); // an hour BEFORE today (UTC): not in "day"
    await bet(new Date(dayStart.getTime() + 60_000), amt(2), pay(2)); // a minute after UTC midnight: in "day"
    await bet(new Date(now - 25 * HOUR), amt(3), pay(3)); // 25 h ago: not in 24h
    await bet(new Date(now - 23 * HOUR), amt(4), pay(4)); // 23 h ago: in 24h

    // services bound to a Los Angeles session (what a mis-set driver / database default would give them)
    const la = client(undefined, LA);
    const laPrefs = new PreferencesService(la as unknown as PrismaService, {} as AuditService);
    const laBoard = new LeaderboardService(la as unknown as PrismaService, laPrefs);
    const laWins = new WinnersService(la as unknown as PrismaService, laPrefs);
    const utcBoard = t.app.get(LeaderboardService);
    const utcWins = t.app.get(WinnersService);

    const mask = `${handle[0]}****${handle[handle.length - 1]}`;
    const rowsOf = async (svc: LeaderboardService, period: 'day' | 'week' | 'month' | 'all') => {
      const b = await svc.board({ period, metric: 'wagered', page: 1, pageSize: 50 });
      return b.rows.filter((r) => r.player.name === mask).map((r) => [r.bets, r.wagered]);
    };
    // "day": only the bet after UTC midnight (when UTC midnight is more than an hour away from now; either way both sessions agree)
    const day = await rowsOf(utcBoard, 'day');
    expect(await rowsOf(laBoard, 'day')).toEqual(day);
    // the bets that fall inside the UTC day: the one a minute after midnight, and the 23 h one when "now" is later than
    // 23:00 UTC (then 23 h ago is already after midnight - the expectation must not depend on the time of day the suite runs)
    const inDay = [
      { n: 2, at: dayStart.getTime() + 60_000 },
      { n: 4, at: now - 23 * HOUR },
    ].filter((b) => b.at >= dayStart.getTime() && b.at <= now);
    expect(day).toEqual(inDay.length ? [[inDay.length, `${inDay.reduce((sum, b) => sum + base + b.n, 0)}.00`]] : []);
    for (const period of ['week', 'month', 'all'] as const) {
      expect(await rowsOf(laBoard, period), period).toEqual(await rowsOf(utcBoard, period));
    }

    const winnersOf = async (svc: WinnersService) =>
      (await svc.list({ scope: 'games', period: '24h', minPrize: '0', sort: 'win', page: 1, pageSize: 50 } as never))
        .rows.filter((r) => r.player.name === mask)
        .map((r) => r.amount)
        .sort();
    const utcWinsRows = await winnersOf(utcWins);
    // utc: the 23 h win is inside 24 h, the 25 h win never is
    expect(utcWinsRows).not.toContain(pay(3));
    expect(utcWinsRows).toContain(pay(4));
    utcWins.invalidate();
    laWins.invalidate();
    expect(await winnersOf(laWins)).toEqual(utcWinsRows);
    // leave nothing behind: the huge amounts above would otherwise top every later "biggest win" list of the shared
    // test database (community.e2e-spec.ts orders by win) and the player would stay listed on the public boards
    await t.http().put('/community/preferences').set(bearer(p.token)).send({ showOnPublicBoards: false }).expect(200);
    // settled bets are final (migration 20261204090000): the cleanup switches the guard off inside one transaction
    await tamperGameResults(t.prisma, async (db) => {
      await db.gameResult.deleteMany({ where: { userId: p.userId } });
      await db.gameSession.deleteMany({ where: { userId: p.userId } });
    });
    utcWins.invalidate();
    utcBoard.invalidate();
  });
});

describe('wave-2 windowed statements spell the UTC conversion out (verify3 money#6)', () => {
  it('the promotions bet queries return the same rows under a Los Angeles session that does NOT pin UTC as under UTC', async () => {
    const p = await newPlayer(t);
    const dice = DEMO.games.find((x) => x.slug === 'pool-dice')!;
    const game = await t.prisma.game.upsert({
      where: { slug: dice.slug },
      create: {
        slug: dice.slug,
        name: dice.name,
        category: dice.category,
        mechanic: dice.mechanic,
        houseEdgePercent: dice.houseEdgePercent,
        edgeLabel: dice.edgeLabel,
        icon: dice.icon,
        details: dice.details,
        mode: 'simulation',
        isDemo: true,
      },
      update: { enabled: true, mode: 'simulation' },
    });
    const bet = async (at: Date, stake: string, payout: string) => {
      const session = await t.prisma.gameSession.create({
        data: {
          userId: p.userId,
          gameId: game.id,
          serverSeedHash: 'c'.repeat(64),
          clientSeed: 'tz-wave2',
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
          outcome: { win: false },
          settledAt: at,
          createdAt: at,
        },
      });
    };
    // the window is the UTC day 2090-03-02; the first bet is INSIDE it (20:00 UTC = 12:00 in Los Angeles), the second is the
    // evening BEFORE it (20:00 UTC on the 1st) — a window shifted 8 h earlier would swap them
    const from = new Date('2090-03-02T00:00:00.000Z');
    const to = new Date('2090-03-03T00:00:00.000Z');
    await bet(new Date('2090-03-02T20:00:00.000Z'), '10.00', '4.00');
    await bet(new Date('2090-03-01T20:00:00.000Z'), '7.00', '0.00');

    const la = client(undefined, LA);
    expect((await la.$queryRawUnsafe<{ TimeZone: string }[]>('SHOW timezone'))[0]!.TimeZone).toBe(LA);
    const q = new BetsQueryService();
    for (const [label, db] of [
      ['UTC', t.prisma],
      ['LA', la],
    ] as const) {
      const settled = await q.settledBySlug(db, p.userId, { from, to });
      expect(settled.map((r) => [r.slug, r.staked, r.returned]), `${label}: settledBySlug`).toEqual([
        ['pool-dice', '10.000000', '4.000000'],
      ]);
      const placed = await q.settledBySlug(db, p.userId, {
        from: new Date('2090-03-01T00:00:00.000Z'),
        to,
        placedFrom: new Date('2090-03-02T00:00:00.000Z'),
      });
      expect(placed.map((r) => r.staked), `${label}: placedFrom`).toEqual(['10.000000']);
      const latest = await q.latestSettled(
        db,
        p.userId,
        new Date('2090-03-02T00:00:00.000Z'),
        to,
        5,
      );
      expect(latest.map((r) => r.stake), `${label}: latestSettled`).toEqual(['10.000000']);
      const weeks = await q.netByWeek(db, p.userId, to);
      // the two bets fall in ONE week (Mon 2090-02-27 … Sun 2090-03-05); all 17.00 staked, 4.00 returned
      expect(weeks.map((w) => [w.staked, w.returned]), `${label}: netByWeek`).toEqual([
        ['17.000000', '4.000000'],
      ]);
    }
    // settled bets are final (migration 20261204090000): the cleanup switches the guard off inside one transaction
    await tamperGameResults(t.prisma, async (db) => {
      await db.gameResult.deleteMany({ where: { userId: p.userId } });
      await db.gameSession.deleteMany({ where: { userId: p.userId } });
    });
  });
});
