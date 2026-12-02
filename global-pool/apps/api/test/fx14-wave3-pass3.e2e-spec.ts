/**
 * fx14 — verify wave 3 pass 3: the API items that need the whole app. (power#0 has its own file, `fx14-pool-burst.e2e-spec.ts`; the
 * scanner / audience / checklist items are in `admin-growth-marketing.e2e-spec.ts`; the guards in `db-guards.e2e-spec.ts`.)
 *
 *  · power#1 / runner#7: a reader without `system.read` never starts an audit-chain run; a failed run is not shown for 5 minutes;
 *  · power#2: the Games console says so while the global games switch is off;
 *  · power#3: a request of a disabled requester (or one who lost the permission) cannot be approved, in every four-eyes module;
 *  · power#4: parallel circuit-breaker proposals: one 201, the rest 409;
 *  · power#6: the generic approve claims with the expiry predicate;
 *  · security#2: the audit feed per role; security#7: a body over the limit is 413; runner#8: a replayed authenticator code.
 */
import { ROLE_PERMISSIONS, type AdminRole } from '@gp/shared/enums';
import { DEMO } from '@gp/shared/demo';
import { FAIR_GAME_SLUGS } from '@gp/shared/fair';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppError } from '../src/common/errors';
import { AppConfig } from '../src/config/app-config';
import { AdminAuthService } from '../src/modules/admin/admin-auth.service';
import { FourEyesService } from '../src/modules/admin/four-eyes.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { AuditChainCheckService, CHAIN_CHECK_ACTION } from '../src/modules/audit/audit-chain-check.service';
import { FeatureFlagsService } from '../src/modules/feature-flags/feature-flags.service';
import { GameConfigService } from '../src/modules/admin-games/game-config.service';
import { TotpService } from '../src/modules/security/totp.service';
import {
  adminLogin,
  bearer,
  createAdmin,
  createTestApp,
  ensureChainChecked,
  newPlayer,
  tamperApprovals,
  totp,
  uid,
  type TestApp,
  tamperFlags,
} from './helpers';

let t: TestApp;

interface Actor {
  id: string;
  name: string;
  token: string;
  secret: string;
  code: () => Promise<string>;
}
async function actor(role: AdminRole, name?: string): Promise<Actor> {
  const label = name ?? `${role}-${uid()}`;
  const admin = await createAdmin(t, role, label);
  const token = await adminLogin(t, admin, 0);
  return { id: admin.id, name: label, token, secret: admin.secret, code: () => totp(admin.secret, 1) };
}
const get = (a: Actor, path: string) => t.http().get(path).set(bearer(a.token));
const post = (a: Actor, path: string, body: object = {}) => t.http().post(path).set(bearer(a.token)).send(body);
const META = { ip: '127.0.0.1', userAgent: 'vitest', requestId: 'fx14-e2e' };
/** The error envelope of an AppError thrown by a service. */
const envelope = (e: unknown) => (e as AppError).getResponse() as { error: { code: string; details?: Record<string, unknown> } };

beforeAll(async () => {
  t = await createTestApp();
  for (const g of DEMO.games.filter((x) => (FAIR_GAME_SLUGS as string[]).includes(x.slug))) {
    await t.prisma.game.upsert({
      where: { slug: g.slug },
      create: { slug: g.slug, name: g.name, category: g.category, mechanic: g.mechanic, houseEdgePercent: g.houseEdgePercent, edgeLabel: g.edgeLabel, icon: g.icon, details: g.details, mode: 'simulation', isDemo: true },
      update: { enabled: true, mode: 'simulation' },
    });
  }
});
afterAll(async () => {
  await t?.close();
});

// ── power#1 + runner#7: the audit-chain gate ─────────────────────────────────────────────────────────────────────────

describe('power#1: a reader without system.read gets the last audit-chain result and never starts a run', () => {
  const chainRows = () => t.prisma.auditLog.count({ where: { action: CHAIN_CHECK_ACTION } });

  it('Finance and Compliance (audit.read only): GET /admin/audit-logs/verify and the ledger integrity panel write nothing and say "cached"', async () => {
    const finance = await actor('finance');
    const compliance = await actor('compliance');
    expect(ROLE_PERMISSIONS.finance).toContain('audit.read');
    expect(ROLE_PERMISSIONS.finance).not.toContain('system.read');
    await ensureChainChecked(t); // a reader without system.read gets the LAST check: one must exist whatever file ran first
    const before = await chainRows();
    for (const who of [finance, compliance]) {
      const res = await get(who, '/admin/audit-logs/verify').expect(200);
      expect(res.body.cached, who.name).toBe(true);
      // never an audit row under their name
      expect(await t.prisma.auditLog.count({ where: { action: CHAIN_CHECK_ACTION, actorId: who.id } })).toBe(0);
    }
    const panel = await get(finance, '/admin/finance/ledger/integrity').expect(200);
    expect(panel.body.auditChain.cached).toBe(true);
    expect(await chainRows()).toBe(before); // nothing was appended by any of the three calls
  });

  it('with no run on record a reader who may not run one gets an honest "not checked yet" (ok false, state never_checked), not a made-up result', async () => {
    const svc = t.app.get(AuditChainCheckService);
    const spy = vi.spyOn(svc, 'last').mockResolvedValueOnce(null);
    const res = await svc.lastReadOnly();
    spy.mockRestore();
    expect(res).toMatchObject({ ok: false, checked: 0, cached: true, state: 'never_checked' });
    expect(res.problem).toMatch(/not been checked yet/);
  });
});

// (runner#7 — a failed check is not shown for the full 5 minutes — is a unit test: `audit-chain-check.service.spec.ts`. It must not run a REAL check
// here: the result of a run is shared by every e2e file for 5 minutes, so a run made at the start of the suite would answer the S5 spec's first call.)

// ── power#2: the games console and the S6 switch ─────────────────────────────────────────────────────────────────────

describe('power#2: while the global games switch is off, G1 / G3 / the catalogue do not say "live"', () => {
  const FLAG = 'games.simulation.enabled';
  const setFlag = async (enabled: boolean) => {
    await tamperFlags(t.prisma, (db) => db.featureFlag.upsert({
      where: { key: FLAG },
      create: { key: FLAG, enabled, description: 'Games run as non-monetary simulations' },
      update: { enabled },
    }));
    t.app.get(FeatureFlagsService).invalidate();
    t.app.get(GameConfigService).invalidate();
  };
  afterAll(async () => setFlag(true));

  it('catalogue: banner, kpis.live 0 for the engine titles, state paused_global; status page: acceptingNewBets 0, a global_switch check; switching on restores everything', async () => {
    const viewer = await actor('compliance');
    await setFlag(true);
    const on = (await get(viewer, '/admin/games/catalogue?pageSize=100').expect(200)).body;
    expect(on.banner).toBeNull();
    expect(on.globalSwitch).toMatchObject({ off: false });
    expect(on.kpis.pausedByGlobalSwitch).toBe(0);
    const liveBefore = on.kpis.live as number;
    expect(liveBefore).toBeGreaterThan(0);

    await setFlag(false);
    const off = (await get(viewer, '/admin/games/catalogue?pageSize=100').expect(200)).body;
    expect(off.globalSwitch).toMatchObject({ off: true, flag: FLAG });
    expect(off.banner).toMatchObject({ tone: 'warning', title: 'All games are paused by the global switch' });
    expect(off.kpis.live).toBe(0);
    expect(off.kpis.pausedByGlobalSwitch).toBe(liveBefore);
    const dice = off.items.find((i: { slug: string }) => i.slug === 'pool-dice');
    expect(dice).toMatchObject({ state: 'paused_global', stateLabel: 'Paused · global switch' });
    expect(dice.status).toMatchObject({ pausedByGlobalSwitch: true });
    // the "paused" filter lists them too (they refuse new stakes just the same)
    const paused = (await get(viewer, '/admin/games/catalogue?status=paused&pageSize=100').expect(200)).body;
    expect(paused.items.map((i: { slug: string }) => i.slug)).toContain('pool-dice');

    const status = (await get(viewer, '/admin/games/status').expect(200)).body;
    expect(status.health.acceptingNewBets).toBe(0);
    expect(status.health.operational).toBe(0);
    expect(status.health.pausedByGlobalSwitch).toBeGreaterThan(0);
    expect(status.banner).toMatchObject({ tone: 'warning' });
    expect(status.checks[0]).toMatchObject({ key: 'global_switch', tone: 'warning' });
    expect(status.cards.find((c: { slug: string }) => c.slug === 'pool-dice')).toMatchObject({ state: 'paused_global', stateLabel: 'Paused · global switch' });

    await setFlag(true);
    const back = (await get(viewer, '/admin/games/status').expect(200)).body;
    expect(back.banner).toBeNull();
    expect(back.health.acceptingNewBets).toBeGreaterThan(0);
    expect(back.checks[0]).toMatchObject({ key: 'global_switch', tone: 'ok' });
    expect(back.cards.find((c: { slug: string }) => c.slug === 'pool-dice').state).toBe('live');
  });
});

// ── power#3: the requester must still be valid when the request is approved ──────────────────────────────────────────

describe('power#3: a request whose requester is disabled or lost the permission cannot be approved (declining stays open)', () => {
  const disable = (id: string) => t.prisma.adminUser.update({ where: { id }, data: { status: 'disabled' } });

  async function openGamesRequest(slug: string) {
    const requester = await actor('super_admin', `S. Requester ${slug}`);
    // no leftover open request for this title (one open request per game)
    const cleaner = await actor('compliance');
    for (const r of (await get(cleaner, '/admin/games/requests').expect(200)).body as { approvalId: string; status: string; game: { slug: string } }[]) {
      if (r.status === 'pending' && r.game.slug === slug) {
        const second = await actor('super_admin');
        await post(second, `/admin/games/requests/${r.approvalId}/decision`, { decision: 'reject', reason: 'E2E reset: leftover request', mfaCode: await second.code() }).expect(200);
      }
    }
    const page = (await get(requester, `/admin/games/config/${slug}`).expect(200)).body;
    const proposed = await post(requester, `/admin/games/config/${slug}/changes`, {
      settings: { ...(page.inForce.settings as object), maxBet: '500.00' },
      baseVersion: page.inForce.version,
      reason: 'fx14 e2e: lower the table maximum',
      mfaCode: await requester.code(),
    }).expect(201);
    return { requester, approvalId: proposed.body.approvalId as string };
  }

  it('games: a disabled requester → approve 409 REQUESTER_DISABLED, the inbox row says so, declining works', async () => {
    const { requester, approvalId } = await openGamesRequest('pinfall');
    await disable(requester.id);
    const approver = await actor('compliance', 'C. Games Approver');
    const view = (await get(approver, `/admin/games/requests/${approvalId}`).expect(200)).body;
    expect(view).toMatchObject({ yourRole: 'can_decide', requesterState: 'disabled' });
    expect(view.requesterNote).toMatch(/has been disabled/);
    const refused = await post(approver, `/admin/games/requests/${approvalId}/decision`, { decision: 'approve', reason: 'Trying to approve a stale request', mfaCode: await approver.code() });
    expect(refused.status).toBe(409);
    expect(refused.body.error.details).toMatchObject({ reason: 'REQUESTER_DISABLED', requesterState: 'disabled' });
    // nothing was applied and the code was NOT spent: the same approver can decline with the same step
    expect((await t.prisma.adminApproval.findUniqueOrThrow({ where: { id: approvalId } })).status).toBe('pending');
    const second = await actor('super_admin', 'S. Games Decliner');
    await post(second, `/admin/games/requests/${approvalId}/decision`, { decision: 'reject', reason: 'The requester is disabled: ask again', mfaCode: await second.code() }).expect(200);
  });

  it('games: a requester who lost the permission (no role any more) is `lost_permission`', async () => {
    const { requester, approvalId } = await openGamesRequest('skyline');
    await t.prisma.adminUserRole.deleteMany({ where: { adminUserId: requester.id } });
    const approver = await actor('compliance', 'C. Games Approver 2');
    const view = (await get(approver, `/admin/games/requests/${approvalId}`).expect(200)).body;
    expect(view.requesterState).toBe('lost_permission');
    const refused = await post(approver, `/admin/games/requests/${approvalId}/decision`, { decision: 'approve', reason: 'Trying to approve a stale request', mfaCode: await approver.code() });
    expect(refused.status).toBe(409);
    expect(refused.body.error.details).toMatchObject({ reason: 'REQUESTER_LOST_PERMISSION' });
    const second = await actor('super_admin', 'S. Games Decliner 2');
    await post(second, `/admin/games/requests/${approvalId}/decision`, { decision: 'reject', reason: 'The requester lost the role: ask again', mfaCode: await second.code() }).expect(200);
  });

  it('generic four-eyes (a restriction request): approve 409, the inbox row carries requesterState, reject works; an active requester is unaffected', async () => {
    const requester = await actor('compliance', 'C. Generic Requester');
    const player = await newPlayer(t);
    const req = await post(requester, `/admin/users/${player.userId}/restrictions`, { type: 'account_suspended', reason: 'Account takeover suspected', mfaCode: await requester.code() }).expect(201);
    const approvalId = req.body.approval.id as string;
    const approver = await actor('super_admin', 'S. Generic Approver');
    const open = (await get(approver, '/admin/approvals/inbox?view=open').expect(200)).body.items as { id: string; requesterState: string }[];
    expect(open.find((i) => i.id === approvalId)?.requesterState).toBe('active');
    await disable(requester.id);
    const after = (await get(approver, '/admin/approvals/inbox?view=open').expect(200)).body.items as { id: string; requesterState: string; requesterNote: string }[];
    expect(after.find((i) => i.id === approvalId)).toMatchObject({ requesterState: 'disabled' });
    const refused = await post(approver, `/admin/approvals/${approvalId}/approve`, { reason: 'Trying to approve a stale request', mfaCode: await approver.code() });
    expect(refused.status).toBe(409);
    expect(refused.body.error.details).toMatchObject({ reason: 'REQUESTER_DISABLED' });
    expect(await t.prisma.userRestriction.count({ where: { userId: player.userId } })).toBe(0);
    const second = await actor('super_admin', 'S. Generic Rejecter');
    await post(second, `/admin/approvals/${approvalId}/reject`, { reason: 'The requester is disabled: ask again', mfaCode: await second.code() }).expect(200);
  });

  it('the pool circuit breaker: approve 409 for a disabled requester, reject works', async () => {
    await t.prisma.adminApproval.updateMany({ where: { targetType: 'feature_flag', targetId: 'pool.entries.enabled', status: 'pending' }, data: { status: 'expired' } });
    const requester = await actor('finance', 'F. Breaker Requester');
    const created = await post(requester, '/admin/pool/circuit-breaker', { action: 'pause_new_entries', reason: 'fx14 e2e breaker drill', reasonCategory: 'Oracle / VRF incident', mfaCode: await requester.code() }).expect(201);
    await disable(requester.id);
    const approver = await actor('compliance', 'C. Breaker Approver');
    const refused = await post(approver, `/admin/pool/circuit-breaker/${created.body.approvalId}/decision`, { decision: 'approve', reason: 'Trying to approve a stale request', mfaCode: await approver.code() });
    expect(refused.status).toBe(409);
    expect(refused.body.error.details).toMatchObject({ reason: 'REQUESTER_DISABLED' });
    const second = await actor('super_admin', 'S. Breaker Rejecter');
    await post(second, `/admin/pool/circuit-breaker/${created.body.approvalId}/decision`, { decision: 'decline', reason: 'The requester is disabled: ask again', mfaCode: await second.code() }).expect(200);
    expect(await t.app.get(FeatureFlagsService).isEnabled('pool.entries.enabled')).toBe(true); // nothing was paused
  });

  it('chain change (decided by a different ROLE): a requester with no chain role any more → 409', async () => {
    const requester = await actor('finance', 'F. Chain Requester');
    const row = await t.prisma.adminApproval.create({
      data: {
        action: 'chain.address.change',
        targetType: 'chain_config',
        targetId: 'vrf_coordinator',
        requestedByAdminId: requester.id,
        requestReason: 'fx14 e2e chain change',
        payload: {
          entryKey: 'vrf_coordinator',
          label: 'Chainlink VRF v2.5 coordinator',
          configKey: 'VRF_COORDINATOR',
          newAddress: `0x${'ab'.repeat(20)}`,
          currentAddress: null,
          requesterRoles: ['finance'],
          idempotencyKey: `idem-${uid()}`,
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          decideAt: '/admin/blockchain/changes',
        },
      },
    });
    await t.prisma.adminUserRole.deleteMany({ where: { adminUserId: requester.id } });
    const approver = await actor('compliance', 'C. Chain Approver');
    const refused = await post(approver, `/admin/blockchain/changes/${row.id}/decision`, { decision: 'approve', reason: 'Trying to approve a stale request', mfaCode: await approver.code() });
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body.error.details).toMatchObject({ reason: 'REQUESTER_LOST_PERMISSION' });
    await t.prisma.adminApproval.update({ where: { id: row.id }, data: { status: 'cancelled' } });
  });
});

// ── power#4: parallel circuit-breaker proposals ──────────────────────────────────────────────────────────────────────

describe('power#4: six parallel circuit-breaker proposals leave exactly ONE pending request', () => {
  it('one 201, the others 409; one pending row', async () => {
    await t.prisma.adminApproval.updateMany({ where: { targetType: 'feature_flag', targetId: 'pool.entries.enabled', status: 'pending' }, data: { status: 'expired' } });
    const admins = await Promise.all((['super_admin', 'finance', 'compliance', 'super_admin', 'finance', 'compliance'] as const).map((r, i) => actor(r, `Burst ${i}`)));
    const codes = await Promise.all(admins.map((a) => a.code()));
    const res = await Promise.all(
      admins.map((a, i) =>
        post(a, '/admin/pool/circuit-breaker', { action: 'pause_new_entries', reason: 'fx14 e2e parallel breaker', reasonCategory: 'Oracle / VRF incident', mfaCode: codes[i] }),
      ),
    );
    expect(res.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    expect(await t.prisma.adminApproval.count({ where: { targetType: 'feature_flag', targetId: 'pool.entries.enabled', status: 'pending' } })).toBe(1);
    await t.prisma.adminApproval.updateMany({ where: { targetType: 'feature_flag', targetId: 'pool.entries.enabled', status: 'pending' }, data: { status: 'expired' } });
  });
});

// ── power#6: the generic approve claims with the expiry predicate ─────────────────────────────────────────────────────

describe('power#6: a request that lapses while the fresh code is being verified is not approved by the generic route', () => {
  it('the claim carries the expiry predicate: 409 expired, the action is not executed', async () => {
    const requester = await actor('compliance', 'C. Lapse Requester');
    const player = await newPlayer(t);
    const req = await post(requester, `/admin/users/${player.userId}/restrictions`, { type: 'account_suspended', reason: 'Account takeover suspected', mfaCode: await requester.code() }).expect(201);
    const id = req.body.approval.id as string;
    const approver = await actor('super_admin', 'S. Lapse Approver');
    const svc = t.app.get(FourEyesService);
    // pass assertDecidable with the still-fresh row, THEN let the request lapse (as it would while the fresh code is verified)
    const fresh = await (svc as unknown as { load(id: string): Promise<unknown> }).load(id);
    const spy = vi.spyOn(svc as unknown as { assertDecidable: () => Promise<unknown> }, 'assertDecidable').mockResolvedValue(fresh);
    await tamperApprovals(t.prisma, (db) => db.$executeRaw`UPDATE admin_approvals SET payload = jsonb_set(payload, '{expiresAt}', to_jsonb(${new Date(Date.now() - 60_000).toISOString()}::text)) WHERE id = ${id}::uuid`);
    const admin = await t.app.get(AdminAuthService).authenticate(approver.token);
    await expect(svc.approve(admin, id, { reason: 'Approving while it lapses', mfaCode: await approver.code() }, META)).rejects.toMatchObject({ code: 'CONFLICT' });
    spy.mockRestore();
    expect(await t.prisma.userRestriction.count({ where: { userId: player.userId } })).toBe(0);
    expect((await t.prisma.adminApproval.findUniqueOrThrow({ where: { id } })).status).toBe('pending'); // the claim matched nothing
    await t.prisma.adminApproval.update({ where: { id }, data: { status: 'cancelled' } });
  });
});

// ── security#2: the audit feed per role ─────────────────────────────────────────────────────────────────────────────

describe('security#2: GET /admin/audit-logs per role', () => {
  it('sanctions rows lose their reason and matched entry without aml.read; staff sign-in rows lose name / IP / session reference without system.config.manage', async () => {
    const audit = t.app.get(AuditService);
    const marker = `Probe ${uid()}`;
    await audit.record({
      actorType: 'admin',
      actorLabel: 'C. Probe',
      action: 'compliance.sanctions_confirm.requested',
      targetType: 'sanctions_screening',
      targetId: marker,
      reason: `${marker}: confirm match for Ines Velasco passport 12345`,
      outcome: 'pending_approval',
      metadata: { from: 'VELASCO DEMO, Ines', title: 'Confirm sanctions match SCR-3', requestReason: 'free text', effect: 'none until a second admin approves', approvalId: 'x' },
    });
    const finance = await actor('finance', 'F. Feed');
    const readOnly = await actor('read_only', 'R. Feed');
    const compliance = await actor('compliance', 'C. Feed');
    const superAdmin = await actor('super_admin', 'S. Feed');
    type FeedRow = { targetId: string | null; reason: string | null; actorLabel: string | null; ip: string | null; action: string; metadata: Record<string, unknown> };
    const feed = async (who: Actor, query: string) => (await get(who, `/admin/audit-logs?pageSize=50&${query}`).expect(200)).body.items as FeedRow[];

    for (const who of [finance, readOnly, compliance, superAdmin]) {
      const perms = who === finance ? ROLE_PERMISSIONS.finance : who === readOnly ? ROLE_PERMISSIONS.read_only : who === compliance ? ROLE_PERMISSIONS.compliance : ROLE_PERMISSIONS.super_admin;
      const row = (await feed(who, 'action=compliance.sanctions_confirm.requested')).find((r) => r.targetId === marker)!;
      expect(row, who.name).toBeTruthy();
      if ((perms as readonly string[]).includes('aml.read')) {
        expect(row.reason, who.name).toContain('Velasco');
        expect(row.metadata, who.name).toMatchObject({ from: 'VELASCO DEMO, Ines', title: 'Confirm sanctions match SCR-3' });
      } else {
        expect(row.reason, who.name).toBeNull();
        expect(JSON.stringify(row), who.name).not.toMatch(/Velasco|VELASCO|passport|SCR-3/);
        expect(row.metadata, who.name).toMatchObject({ approvalId: 'x' }); // the row still exists, with its non-sensitive keys
      }
      const logins = (await feed(who, 'action=admin.login')).filter((r) => r.action === 'admin.login');
      expect(logins.length, who.name).toBeGreaterThan(0);
      for (const l of logins.slice(0, 5)) {
        if ((perms as readonly string[]).includes('system.config.manage')) {
          expect(l.actorLabel).toBeTruthy();
        } else {
          expect(l.actorLabel, who.name).toBeNull();
          expect(l.ip, who.name).toBeNull();
          expect(l.metadata, who.name).not.toHaveProperty('sessionRef');
        }
      }
    }
    expect(ROLE_PERMISSIONS.finance).not.toContain('aml.read');
  });
});

// ── security#7: a body over the limit ───────────────────────────────────────────────────────────────────────────────

describe('security#7: a JSON body over the limit answers 413, never 500', () => {
  it('POST /admin/auth/login with 300 KB and with 2 MB: 413 PAYLOAD_TOO_LARGE envelope; 150 KB still reaches validation (400)', async () => {
    for (const size of [300_000, 2_000_000]) {
      const res = await t.http().post('/admin/auth/login').send({ email: 'x@example.org', password: 'y'.repeat(size), totpCode: '123456' });
      expect(res.status, String(size)).toBe(413);
      expect(res.body.error).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', statusCode: 413 });
      expect(JSON.stringify(res.body)).not.toMatch(/stack|at \w+ \(/);
    }
    const ok = await t.http().post('/admin/auth/login').send({ email: 'x@example.org', password: 'y'.repeat(150_000), totpCode: '123456' });
    expect(ok.status).toBeLessThan(500);
    // a malformed body is still a 400
    const bad = await t.http().post('/admin/auth/login').set('content-type', 'application/json').send('{"email":');
    expect(bad.status).toBe(400);
  });
});

// ── runner#8: a replayed authenticator code ─────────────────────────────────────────────────────────────────────────

describe('runner#8: a replay of an already accepted code answers 401 but does not count against the lockout budget', () => {
  const owner = (adminUserId: string) => ({ adminUserId });
  const max = () => t.app.get(AppConfig).env.STEP_UP_MAX_ATTEMPTS;
  const failed = async (adminId: string) => (await t.prisma.totpSecret.findUniqueOrThrow({ where: { adminUserId: adminId } })).failedAttempts;

  it('two parallel requests with the same valid code: one succeeds, the other is refused (invalid_code) and the budget is untouched', async () => {
    const admin = await createAdmin(t, 'super_admin', 'S. Replay');
    const service = t.app.get(TotpService);
    const code = await totp(admin.secret, 1);
    const settled = await Promise.allSettled([service.verifyActive(owner(admin.id), code, { allowBackup: false }), service.verifyActive(owner(admin.id), code, { allowBackup: false })]);
    expect(settled.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
    const rejected = settled.find((s) => s.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(AppError);
    expect(envelope(rejected.reason).error.details).toMatchObject({ reason: 'invalid_code', attemptsRemaining: max() });
    expect(await failed(admin.id)).toBe(0);
  });

  it('a SEQUENTIAL replay of the accepted step is refused too and costs nothing; wrong codes still count and still lock', async () => {
    const admin = await createAdmin(t, 'super_admin', 'S. Replay 2');
    const service = t.app.get(TotpService);
    const code = await totp(admin.secret, 1);
    await service.verifyActive(owner(admin.id), code, { allowBackup: false });
    for (let i = 0; i < max() + 2; i++) {
      const err = await service.verifyActive(owner(admin.id), code, { allowBackup: false }).catch((e: unknown) => e);
      expect(envelope(err).error.code, `replay ${i}`).toBe('STEP_UP_REQUIRED');
    }
    expect(await failed(admin.id)).toBe(0); // never locked by repeating a valid code
    // brute-force protection is untouched: wrong codes count and lock exactly as before (the max-th wrong code locks)
    const wrong = async () => envelope(await service.verifyActive(owner(admin.id), '000001', { allowBackup: false }).catch((e: unknown) => e));
    expect((await wrong()).error.details).toMatchObject({ attemptsRemaining: max() - 1 });
    for (let i = 2; i < max(); i++) expect((await wrong()).error.code).toBe('STEP_UP_REQUIRED');
    expect((await wrong()).error.code).toBe('STEP_UP_LOCKED');
    expect((await wrong()).error.code).toBe('STEP_UP_LOCKED');
  });
});
