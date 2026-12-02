/**
 * fx16 — verify wave 3 pass 4: the game status gate (power#1) and its limits.
 *
 *  · power#1: with 60 maintenance windows scheduled ahead and a PAUSE in force, the bet gate still refuses stakes (503 GAME_PAUSED) and
 *    every reader agrees with the console (the first version read the 50 newest events by start time, so the pause was cut out and the
 *    gate answered "live" while the console said Paused);
 *  · a window may start at most 90 days ahead and a title may have at most 10 waiting windows — when it is requested AND when it is
 *    approved;
 *  · power#2 (database four-eyes) is in db-guards.e2e-spec.ts; the normal approval paths keep working (admin-games.e2e-spec.ts).
 */
import { DEMO } from '@gp/shared/demo';
import { FAIR_GAME_SLUGS } from '@gp/shared/fair';
import { GAME_STATUS_MAX_AHEAD_DAYS, GAME_STATUS_MAX_OPEN_WINDOWS } from '@gp/shared/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GameConfigService } from '../src/modules/admin-games/game-config.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { adminLogin, bearer, createAdmin, createTestApp, newPlayer, tamperStatusEvents, totp, uid, type TestApp } from './helpers';

let t: TestApp;
const H = 3_600_000;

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
  await clearWaitingWindows(WINDOW_TITLES).catch(() => undefined);
  await t?.close();
});

/**
 * Windows that are still waiting to start on `slugs` — left by an earlier run on the same `_test` database. They are append-only rows, so
 * they are removed with the guard switched off inside ONE transaction (`tamperStatusEvents`); the specs that fill a title up to the cap
 * call this first and again at the end, which is what makes this file re-runnable (verify5 runner#8: the second full run used to fail
 * with "pool-keno already has 10 windows").
 */
const WINDOW_TITLES = ['pool-roulette', 'pool-keno', 'fortune-ring'];
async function clearWaitingWindows(slugs: string[]) {
  await tamperStatusEvents(t.prisma, (db) => db.gameStatusEvent.deleteMany({ where: { gameSlug: { in: slugs }, state: 'maintenance', startsAt: { gt: new Date() } } }));
  t.app.get(GameConfigService).invalidate();
}

interface Seed {
  state: 'live' | 'paused' | 'maintenance';
  startsAt: Date;
  endsAt?: Date | null;
}
/**
 * Status events written the way the approval path writes them — an approved request of one admin decided by another, the approving
 * admin's audit row, the event, all in ONE transaction — so the database triggers (audit row, four-eyes) accept them. This is how a
 * history that is longer than the app's own limits exists in the database (windows approved before the caps, or by SQL).
 */
async function seedStatusEvents(slug: string, events: Seed[]) {
  const [requester, approver] = await Promise.all([createAdmin(t, 'super_admin', 'Seed requester'), createAdmin(t, 'compliance', 'Seed approver')]);
  const audit = t.app.get(AuditService);
  await t.prisma.$transaction(
    async (tx) => {
      for (const e of events) {
        const ap = await tx.adminApproval.create({
          data: { action: 'games.status.change', targetType: 'game_status', targetId: slug, requestedByAdminId: requester.id, requestReason: 'fx16 seed', payload: { expiresAt: '2030-01-01T00:00:00.000Z' } },
        });
        await tx.adminApproval.update({ where: { id: ap.id }, data: { status: 'approved', decidedByAdminId: approver.id, decisionReason: 'fx16 seed', decidedAt: new Date() } });
        await audit.record(
          { actorType: 'admin', actorId: approver.id, actorLabel: 'Seed approver', action: 'games.status.applied', targetType: 'game_status', targetId: slug, reason: 'fx16 seed', metadata: {} },
          tx,
        );
        await tx.gameStatusEvent.create({
          data: {
            gameSlug: slug,
            state: e.state,
            startsAt: e.startsAt,
            endsAt: e.endsAt ?? null,
            publicMessage: null,
            reason: 'fx16 seed',
            requestedByAdminId: requester.id,
            requestedByName: 'Seed requester',
            approvedByAdminId: approver.id,
            approvedByName: 'Seed approver',
            approvalId: ap.id,
          },
        });
      }
    },
    { timeout: 120_000, maxWait: 30_000 },
  );
  t.app.get(GameConfigService).invalidate();
}

/**
 * A start instant for seeded history: just after the latest event of this title that has already started (events other specs left behind
 * must not shadow ours), and at least `needMs` in the past so the seeded events have all started by the time they are read.
 */
async function historyStart(slug: string, needMs: number): Promise<number> {
  const last = await t.prisma.gameStatusEvent.findFirst({ where: { gameSlug: slug, startsAt: { lte: new Date() } }, orderBy: [{ startsAt: 'desc' }, { createdAt: 'desc' }] });
  const base = Math.max(Date.now() - 12 * H, (last?.startsAt.getTime() ?? 0) + 1000);
  const wait = base + needMs - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  return base;
}

describe('power#1: a pause in force is never cut out of the status reading, however many windows are scheduled', () => {
  it('60 maintenance windows ahead + a pause in force: stakes answer 503 GAME_PAUSED, and the console, the list and the gate agree', async () => {
    const slug = 'skyline';
    const now = Date.now();
    const base = await historyStart(slug, 1000);
    await seedStatusEvents(slug, [
      { state: 'paused', startsAt: new Date(base) },
      ...Array.from({ length: 60 }, (_, i) => ({ state: 'maintenance' as const, startsAt: new Date(now + (i + 2) * H), endsAt: new Date(now + (i + 2) * H + H / 2) })),
    ]);
    try {
      const player = await newPlayer(t);
      const bet = () => t.http().post('/games/skyline/bets').set(bearer(player.token)).send({ stake: '1.00', params: { target: '2.00' }, idempotencyKey: `k-${uid()}` });
      const res = await bet();
      expect(res.status).toBe(503);
      expect(res.body.error.details).toMatchObject({ reason: 'GAME_PAUSED', game: slug });

      const cfg = t.app.get(GameConfigService);
      const one = await cfg.status(slug);
      expect(one.state).toBe('paused');
      expect(one.upcoming?.startsAt).toBeDefined(); // the NEXT window is reported too
      const all = await cfg.all([slug, 'pool-dice']);
      expect(all.get(slug)?.status.state).toBe('paused'); // the lobby / G1 list reads the same
      expect(all.get(slug)?.status.upcoming?.ref).toBe(one.upcoming?.ref);

      const admin = await createAdmin(t, 'super_admin', 'Status reader');
      const token = await adminLogin(t, admin, 0);
      const card = ((await t.http().get('/admin/games/status').set(bearer(token)).expect(200)).body.cards as { slug: string; state: string }[]).find((c) => c.slug === slug);
      expect(card?.state).toBe('paused');
    } finally {
      // a pause cannot be removed (append-only): resume the title the way an approved resume does, so the rest of the suite is untouched
      await seedStatusEvents(slug, [{ state: 'live', startsAt: new Date(Date.now() - 1000) }]);
    }
    const after = await t.app.get(GameConfigService).status(slug);
    expect(after.state).toBe('live');
  }, 120_000);

  it('a maintenance window that is OVER falls back to the state before it (a pause that came earlier is still in force)', async () => {
    const slug = 'pinfall';
    const base = await historyStart(slug, 7000);
    await seedStatusEvents(slug, [
      { state: 'paused', startsAt: new Date(base) },
      { state: 'maintenance', startsAt: new Date(base + 2000), endsAt: new Date(base + 3000) },
      { state: 'maintenance', startsAt: new Date(base + 4000), endsAt: new Date(base + 5000) },
    ]);
    try {
      expect((await t.app.get(GameConfigService).status(slug)).state).toBe('paused');
      // …and a window in progress wins over the pause until it ends
      await seedStatusEvents(slug, [{ state: 'maintenance', startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + H) }]);
      const s = await t.app.get(GameConfigService).status(slug);
      expect(s.state).toBe('maintenance');
      expect(s.until).not.toBeNull();
    } finally {
      await seedStatusEvents(slug, [{ state: 'live', startsAt: new Date(Date.now() - 100) }]);
    }
    expect((await t.app.get(GameConfigService).status(slug)).state).toBe('live');
  }, 120_000);
});

describe('power#1: how far ahead a window may start and how many may wait', () => {
  /** A request of a fresh Super Admin; `withdraw` takes it back so a re-run on the same database finds no open request. */
  async function propose(slug: string, body: Record<string, unknown>) {
    const admin = await createAdmin(t, 'super_admin', 'S. Window');
    const token = await adminLogin(t, admin, 0);
    const res = await t
      .http()
      .post(`/admin/games/status/${slug}/requests`)
      .set(bearer(token))
      .send({ action: 'maintenance', reason: 'fx16 window limits', mfaCode: await totp(admin.secret, 1), ...body });
    const withdraw = async () => {
      if (res.status !== 201) return;
      await t
        .http()
        .post(`/admin/games/requests/${res.body.approvalId}/withdraw`)
        .set(bearer(token))
        .send({ reason: 'fx16 cleanup of a test request' })
        .expect(200);
    };
    return { res, withdraw };
  }
  const window = (daysAhead: number, hours = 1) => {
    const start = Date.now() + daysAhead * 86_400_000;
    return { startsAt: new Date(start).toISOString(), endsAt: new Date(start + hours * H).toISOString() };
  };
  const waiting = (slug: string) => t.prisma.gameStatusEvent.count({ where: { gameSlug: slug, state: 'maintenance', startsAt: { gt: new Date() } } });
  /** Windows that fill a title up to the cap (days apart, far enough ahead to stay "waiting" for the whole run). */
  async function fillUp(slug: string, fromDay: number) {
    const missing = GAME_STATUS_MAX_OPEN_WINDOWS - (await waiting(slug));
    const base = Date.now();
    if (missing > 0)
      await seedStatusEvents(
        slug,
        Array.from({ length: missing }, (_, i) => ({ state: 'maintenance' as const, startsAt: new Date(base + (fromDay + i * 3) * 86_400_000), endsAt: new Date(base + (fromDay + i * 3) * 86_400_000 + H) })),
      );
  }

  it(`a window may start at most ${GAME_STATUS_MAX_AHEAD_DAYS} days ahead (the schema says so before any code is spent)`, async () => {
    const far = await propose('fortune-ring', window(GAME_STATUS_MAX_AHEAD_DAYS + 5));
    expect(far.res.status).toBe(400);
    expect(JSON.stringify(far.res.body)).toMatch(/at most 90 days ahead/);
    // 89 days ahead is inside the horizon
    const near = await propose('fortune-ring', window(GAME_STATUS_MAX_AHEAD_DAYS - 1));
    expect(near.res.status).toBe(201);
    await near.withdraw();
  });

  it(`a title with ${GAME_STATUS_MAX_OPEN_WINDOWS} windows waiting to start refuses an 11th at the request (409 TOO_MANY_WINDOWS)`, async () => {
    const slug = 'pool-roulette';
    await clearWaitingWindows([slug]);
    await fillUp(slug, 10);
    expect(await waiting(slug)).toBeGreaterThanOrEqual(GAME_STATUS_MAX_OPEN_WINDOWS);
    const over = await propose(slug, window(60));
    expect(over.res.status).toBe(409);
    expect(over.res.body.error.details).toMatchObject({ reason: 'TOO_MANY_WINDOWS', max: GAME_STATUS_MAX_OPEN_WINDOWS });
    // a window that starts NOW is not "waiting": it is not counted against the cap
    const now = await propose(slug, { endsAt: new Date(Date.now() + H).toISOString() }); // no start = starts now
    expect(now.res.body.error?.details?.reason).not.toBe('TOO_MANY_WINDOWS');
    await now.withdraw();
  }, 120_000);

  it('the same limit is checked again when the request is APPROVED: a request made with room is refused when the room is gone, and stays pending', async () => {
    const slug = 'pool-keno';
    await clearWaitingWindows([slug]); // an earlier run on this database left its windows behind: this spec starts from none (runner#8)
    const made = await propose(slug, window(30));
    expect(made.res.status).toBe(201);
    try {
      await fillUp(slug, 40); // meanwhile the title fills up (windows approved elsewhere)
      const approver = await createAdmin(t, 'compliance', 'C. Window approver');
      const token = await adminLogin(t, approver, 0);
      const decided = await t
        .http()
        .post(`/admin/games/requests/${made.res.body.approvalId}/decision`)
        .set(bearer(token))
        .send({ decision: 'approve', reason: 'fx16: the title is full by now', mfaCode: await totp(approver.secret, 1) });
      expect(decided.status).toBe(409);
      expect(decided.body.error.details).toMatchObject({ reason: 'TOO_MANY_WINDOWS' });
      const row = await t.prisma.adminApproval.findUniqueOrThrow({ where: { id: made.res.body.approvalId } });
      expect(row.status).toBe('pending'); // the claim was rolled back with the refusal
    } finally {
      await made.withdraw();
    }
  }, 120_000);
});
