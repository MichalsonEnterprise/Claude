/**
 * adm-compliance (ADM-C3…C7, ADM-S4…S6) e2e: the admin Compliance and System sections against the real app + database.
 *
 *  · C3 cases on top of the AML alerts: rule-based flags, append-only notes, escalate / dismiss through the EXISTING
 *    resolve endpoint (reason + 2FA), and no automatic freezing;
 *  · C4 sanctions screening against the clearly labelled DEMO list adapter ("no live provider connected"), dismissal
 *    (reason + 2FA) and a four-eyes confirmation that never restricts an account;
 *  · C5 restricted countries as a four-eyes change (reason + 2FA from both admins, audit) that takes effect on the server;
 *  · C6 self-exclusion / cooling-off: read + regulator export only — nothing can shorten, end or edit one;
 *  · C7 RG reports: aggregates only, CSV without identities;
 *  · S4 API settings: secrets never returned, non-secret proposals are four-eyes and record the decision only;
 *  · S5 security: sessions, MFA coverage, failed sign-ins, the audit-chain check;
 *  · S6 system configuration: maintenance mode (four-eyes), banners, incidents, feature flags; REAL_MONEY is read-only and
 *    there is no path that changes it; every write is audited by the store itself (round-2 finding privacy#3).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfig } from '../src/config/app-config';
import { GeoService } from '../src/modules/compliance/geo.service';
import { FeatureFlagsService } from '../src/modules/feature-flags/feature-flags.service';
import { PublicStatusService } from '../src/modules/public-status/public-status.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { SETTING_KEYS } from '../src/modules/public-status/settings.schemas';
import { SystemSettingsService } from '../src/modules/public-status/system-settings.service';
import {
  adminLogin,
  bearer,
  createAdmin,
  createTestApp,
  newPlayer,
  totp,
  uid,
  type TestApp,
  tamperApprovals,
  tamperFlags,
  tamperGeoRules,
} from './helpers';

let t: TestApp;

interface Actor {
  id: string;
  name: string;
  token: string;
  /** A fresh authenticator code: every accepted step is remembered, so a spec that acts several times resets it. */
  mfa: () => Promise<string>;
}
async function actor(role: Parameters<typeof createAdmin>[1], name: string): Promise<Actor> {
  const admin = await createAdmin(t, role, name);
  const token = await adminLogin(t, admin, 0);
  return {
    id: admin.id,
    name,
    token,
    mfa: async () => {
      await t.prisma.totpSecret.updateMany({ where: { adminUserId: admin.id }, data: { lastUsedStep: null } });
      return totp(admin.secret, 0);
    },
  };
}

const get = (a: Actor, path: string) => t.http().get(path).set(bearer(a.token));
const send = (a: Actor, method: 'post' | 'put', path: string, body: Record<string, unknown>) =>
  t.http()[method](path).set(bearer(a.token)).send(body);
const post = (a: Actor, path: string, body: Record<string, unknown> = {}) => send(a, 'post', path, body);
/** Same, with a fresh authenticator code; chainable like supertest (`.expect(status)`). */
function withMfa(a: Actor, method: 'post' | 'put', path: string, body: Record<string, unknown>) {
  const run = async () => send(a, method, path, { ...body, mfaCode: await a.mfa() });
  const p = run();
  return Object.assign(p, {
    expect: async (status: number) => {
      const res = await p;
      expect(res.status, `${method.toUpperCase()} ${path} → ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`).toBe(status);
      return res;
    },
  });
}
const postMfa = (a: Actor, path: string, body: Record<string, unknown> = {}) => withMfa(a, 'post', path, body);
const putMfa = (a: Actor, path: string, body: Record<string, unknown> = {}) => withMfa(a, 'put', path, body);
const idem = () => `e2e-${uid()}${uid()}`;

const MINE = [
  'compliance.geo_rule.change',
  'compliance.sanctions.confirm',
  'system.maintenance.change',
  'system.flag.change',
  'system.api_setting.change',
];

let sup: Actor; // super admin
let comp: Actor; // compliance
let comp2: Actor; // a second compliance officer
let support: Actor;
let auditor: Actor;
let finance: Actor;
let marketing: Actor;

/** Reset a setting / incidents through the audited path the database requires (fixtures satisfy the same invariant). */
async function wipeSettings() {
  const rows = await t.prisma.systemSetting.findMany({
    where: { key: { in: Object.values(SETTING_KEYS) } },
    select: { key: true },
  });
  for (const r of rows) {
    await t.prisma.tx(async (tx) => {
      await tx.systemSetting.delete({ where: { key: r.key } });
      await t.app.get(AuditService).record(
        { actorType: 'admin', actorId: sup.id, action: 'system.setting.removed', targetType: 'system_setting', targetId: r.key, reason: 'e2e reset' },
        tx,
      );
    });
  }
  t.app.get(PublicStatusService).invalidate();
}
async function wipeIncidents() {
  const rows = await t.prisma.platformIncident.findMany({ select: { id: true } });
  for (const r of rows) {
    await t.prisma.tx(async (tx) => {
      await tx.platformIncident.delete({ where: { id: r.id } });
      await t.app.get(AuditService).record(
        { actorType: 'admin', actorId: sup.id, action: 'platform.incident.removed', targetType: 'platform_incident', targetId: r.id, reason: 'e2e reset' },
        tx,
      );
    });
  }
}

beforeAll(async () => {
  process.env.PUBLIC_STATUS_CACHE_SECONDS = '0';
  // The shared .env may carry a public RPC URL: the status assertions must not depend on any network.
  delete process.env.ARBITRUM_SEPOLIA_RPC_URL;
  t = await createTestApp();
  await t.prisma.adminApproval.updateMany({
    where: { action: { in: MINE }, status: 'pending' },
    data: { status: 'cancelled' },
  });
  // Isolation (test database only): open VRF requests left by other specs would make the public status "degraded".
  await t.prisma.randomnessRequest.updateMany({ where: { status: 'requested' }, data: { status: 'timed_out' } });
  [sup, comp, comp2, support, auditor, finance, marketing] = await Promise.all([
    actor('super_admin', 'S. Super'),
    actor('compliance', 'K. Compliance'),
    actor('compliance', 'M. Compliance'),
    actor('support', 'R. Support'),
    actor('read_only', 'E. Auditor'),
    actor('finance', 'A. Finance'),
    actor('marketing', 'L. Marketing'),
  ]);
  await wipeSettings();
  await wipeIncidents();
});

afterAll(async () => {
  await tamperGeoRules(t.prisma, (db) => db.geoRule.deleteMany({ where: { countryCode: { in: ['NZ', 'IS', 'US'] } } })); // geo_rules refuses DELETE (migration 20261204090000)
  t.app.get(GeoService).invalidate();
  await tamperFlags(t.prisma, (db) => db.featureFlag.updateMany({ where: { key: { in: ['deposits.enabled', 'games.simulation.enabled'] } }, data: { enabled: true } }));
  t.app.get(FeatureFlagsService).invalidate();
  await wipeSettings();
  await wipeIncidents();
  await t?.close();
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('RBAC', () => {
  it('needs an admin token everywhere', async () => {
    for (const path of ['/admin/compliance/cases', '/admin/compliance/sanctions', '/admin/compliance/restricted-countries', '/admin/compliance/self-exclusions', '/admin/compliance/rg-reports', '/admin/system/api-settings', '/admin/system/security', '/admin/system/config'])
      await t.http().get(path).expect(401);
  });

  it('reads follow the module permissions', async () => {
    await get(support, '/admin/compliance/cases').expect(403); // no aml.read
    await get(finance, '/admin/compliance/sanctions').expect(403);
    await get(marketing, '/admin/compliance/self-exclusions').expect(403); // no rg.read
    // fx8 (security#3): the register names players, so it needs aml.read as well as rg.read — Support (rg.read only) is out
    const denied = await get(support, '/admin/compliance/self-exclusions').expect(403);
    expect(denied.body.error.details.missingPermissions).toEqual(['aml.read']);
    await get(comp, '/admin/compliance/self-exclusions').expect(200);
    await get(auditor, '/admin/compliance/self-exclusions').expect(200); // owner question: should the auditor read it?
    await get(finance, '/admin/compliance/self-exclusions').expect(403);
    await get(support, '/admin/compliance/rg-reports').expect(200); // aggregates stay on rg.read
    await get(support, '/admin/compliance/restricted-countries').expect(200); // kyc.read
    await get(finance, '/admin/compliance/restricted-countries').expect(403);
    await get(marketing, '/admin/system/security').expect(403); // no system.read
    await get(auditor, '/admin/system/security').expect(200);
    await get(auditor, '/admin/system/config').expect(200);
    await get(comp, '/admin/compliance/cases').expect(200);
    await get(sup, '/admin/system/api-settings').expect(200);
  });

  it('the new system.config.manage permission belongs to Super Admin and Compliance only', async () => {
    const holders = await t.prisma.adminRolePermission.findMany({
      where: { permission: { key: 'system.config.manage' } },
      select: { role: { select: { key: true } } },
    });
    expect(holders.map((h) => h.role.key).sort()).toEqual(['compliance', 'super_admin']);
  });

  it('fx8: aml.note / aml.screen are held by exactly the roles that hold aml.resolve (policy and routes agree)', async () => {
    const holders = async (key: string) =>
      (
        await t.prisma.adminRolePermission.findMany({
          where: { permission: { key } },
          select: { role: { select: { key: true } } },
        })
      )
        .map((h) => h.role.key)
        .sort();
    const resolvers = await holders('aml.resolve');
    expect(resolvers).toEqual(['compliance', 'super_admin']);
    expect(await holders('aml.note')).toEqual(resolvers);
    expect(await holders('aml.screen')).toEqual(resolvers);
    const perms = (await get(sup, '/admin/permissions').expect(200)).body as {
      key: string;
      policy: { requiresReason: boolean; requiresMfa: boolean; fourEyes: string };
      policyNote: string | null;
    }[];
    const byKey = Object.fromEntries(perms.map((p) => [p.key, p]));
    expect(byKey['aml.note']!.policy).toEqual({ requiresReason: true, requiresMfa: false, fourEyes: 'never' });
    expect(byKey['aml.screen']!.policy).toEqual({ requiresReason: true, requiresMfa: true, fourEyes: 'never' });
    expect(byKey['affiliates.release']!.policy).toEqual({ requiresReason: true, requiresMfa: true, fourEyes: 'never' });
    // power#7: the matrix says what is TRUE — banner messages, web state and incidents are applied by ONE admin
    expect(byKey['system.config.manage']!.policy).toEqual({ requiresReason: true, requiresMfa: true, fourEyes: 'flagged' });
    expect(byKey['system.config.manage']!.policyNote).toMatch(/Banner messages, the web-component state and incidents are applied by one admin/);
    expect(byKey['aml.resolve']!.policyNote).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('ADM-C3 · suspicious-transaction cases on top of AML alerts', () => {
  let player: Awaited<ReturnType<typeof newPlayer>>;
  let alertId: string;
  let withdrawalId: string;

  beforeAll(async () => {
    player = await newPlayer(t);
    const w = await t.prisma.withdrawal.create({
      data: {
        userId: player.userId,
        network: 'arbitrum',
        toAddress: `0x${uid().padEnd(40, 'a')}`,
        amount: '4800.000000',
        networkFee: '1.000000',
        platformFee: '0.000000',
        netAmount: '4799.000000',
        status: 'under_review',
        idempotencyKey: `e2e-${uid()}${uid()}`,
        isDemo: true,
      },
    });
    withdrawalId = w.id;
    const a = await t.prisma.amlAlert.create({
      data: {
        userId: player.userId,
        withdrawalId: w.id,
        riskLevel: 'high',
        rule: 'sanctions_screening,velocity',
        status: 'open',
        details: {
          provider: 'mock',
          decision: 'review',
          checks: [
            { name: 'sanctions_screening', passed: false },
            { name: 'velocity', passed: false, detail: '6 in 24 h' },
            { name: 'account_age', passed: true },
          ],
        },
        isDemo: true,
      },
    });
    alertId = a.id;
  });

  it('lists the case with its rule-based flags, linked withdrawal, KPIs and the tipping-off warning', async () => {
    const res = await get(comp, '/admin/compliance/cases?view=open&pageSize=50').expect(200);
    const row = res.body.items.find((i: { id: string }) => i.id === alertId);
    expect(row).toMatchObject({
      riskLevel: 'high',
      status: 'open',
      flags: [
        { key: 'sanctions_screening', label: 'Sanctions list proximity' },
        { key: 'velocity', label: 'Withdrawal velocity' },
      ],
      subject: { type: 'withdrawal', amount: '4,800.00'.replace(',', ''), status: 'under_review' },
      notes: 0,
    });
    expect(res.body.tippingOff).toMatch(/Do not tell a player/);
    expect(res.body.kpis.open).toBeGreaterThanOrEqual(1);
    expect(res.body.kpis.heldWithdrawals).toBeGreaterThanOrEqual(1);
    expect(res.body.rules.map((r: { key: string }) => r.key)).toContain('amount_threshold');
    const closed = await get(comp, '/admin/compliance/cases?view=closed').expect(200);
    expect(closed.body.items.find((i: { id: string }) => i.id === alertId)).toBeUndefined();
  });

  it('the detail shows the checks, the player, the controls and never a freeze', async () => {
    const d = (await get(comp, `/admin/compliance/cases/${alertId}`).expect(200)).body;
    expect(d.checks.map((c: { name: string; passed: boolean }) => [c.name, c.passed])).toEqual([
      ['sanctions_screening', false],
      ['velocity', false],
      ['account_age', true],
    ]);
    expect(d.player).toMatchObject({ country: 'PT', restrictions: [] });
    expect(d.controls.canNote).toBe(true);
    expect(d.controls.restrictionPath).toBe(`/admin/users/${player.userId}/restrictions`);
    expect(d.controls.note).toMatch(/never freezes an account/);
    await get(comp, '/admin/compliance/cases/00000000-0000-4000-8000-000000000000').expect(404);
    await get(comp, '/admin/compliance/cases/not-a-uuid').expect(400);
  });

  it('case notes are append-only, need aml.note (the note IS the reason, ≥ 5 characters) and keep the note text out of the audit row', async () => {
    const denied = await post(auditor, `/admin/compliance/cases/${alertId}/notes`, { note: 'Auditor cannot write' }).expect(403);
    expect(denied.body.error.details.missingPermissions).toEqual(['aml.note']);
    await post(comp, `/admin/compliance/cases/${alertId}/notes`, { note: 'ab' }).expect(400);
    await post(comp, `/admin/compliance/cases/${alertId}/notes`, { note: 'abcd' }).expect(400); // below the 5-character reason floor
    const secretText = `Called the player’s bank — ${uid()}`;
    const res = await post(comp, `/admin/compliance/cases/${alertId}/notes`, { note: secretText }).expect(201);
    expect(res.body).toMatchObject({ admin: 'K. Compliance', note: secretText });
    await post(comp2, `/admin/compliance/cases/${alertId}/notes`, { note: 'Second look: pattern matches velocity rule' }).expect(201);
    const d = (await get(comp, `/admin/compliance/cases/${alertId}`).expect(200)).body;
    expect(d.notes.map((n: { admin: string }) => n.admin)).toEqual(['K. Compliance', 'M. Compliance']);
    const audit = await t.prisma.auditLog.findMany({ where: { action: 'aml.case.note_added', targetId: alertId } });
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit.map((a) => a.metadata))).not.toContain('Called the player');
    // the database refuses edits and deletes of a note
    await expect(t.prisma.amlCaseNote.updateMany({ where: { alertId }, data: { note: 'edited' } })).rejects.toThrow(/append-only|cannot/i);
    await expect(t.prisma.amlCaseNote.deleteMany({ where: { alertId } })).rejects.toThrow(/append-only|cannot/i);
  });

  it('escalate and dismiss go through the existing resolve endpoint (reason + 2FA); nothing is frozen or moved', async () => {
    const before = await t.prisma.withdrawal.findUniqueOrThrow({ where: { id: withdrawalId } });
    await post(comp, `/admin/aml/alerts/${alertId}/resolve`, { resolution: 'escalated', reason: 'x', mfaCode: await comp.mfa() }).expect(400);
    await post(comp, `/admin/aml/alerts/${alertId}/resolve`, { resolution: 'escalated', reason: 'Escalating to the MLRO', mfaCode: '000000' }).expect(401);
    await postMfa(comp, `/admin/aml/alerts/${alertId}/resolve`, { resolution: 'escalated', reason: 'Escalating to the MLRO' }).expect(200);
    const esc = await get(comp, '/admin/compliance/cases?view=escalated').expect(200);
    expect(esc.body.items.some((i: { id: string }) => i.id === alertId)).toBe(true);
    await postMfa(comp2, `/admin/aml/alerts/${alertId}/resolve`, { resolution: 'dismissed', reason: 'False positive after review' }).expect(200);
    await postMfa(comp2, `/admin/aml/alerts/${alertId}/resolve`, { resolution: 'dismissed', reason: 'Already closed' }).expect(409);
    const closed = await get(comp, '/admin/compliance/cases?view=closed').expect(200);
    expect(closed.body.items.find((i: { id: string }) => i.id === alertId)).toMatchObject({ status: 'dismissed' });
    // the case never touched the player or the withdrawal
    expect(await t.prisma.userRestriction.count({ where: { userId: player.userId } })).toBe(0);
    const after = await t.prisma.withdrawal.findUniqueOrThrow({ where: { id: withdrawalId } });
    expect(after.status).toBe(before.status);
    expect(after.amount.toFixed()).toBe(before.amount.toFixed());
    const trail = (await get(comp, `/admin/compliance/cases/${alertId}`).expect(200)).body.trail.map((x: { action: string }) => x.action);
    expect(trail).toContain('aml.alert.resolved');
  });

  it('there is no route that freezes, holds or releases from a case', async () => {
    await post(comp, `/admin/compliance/cases/${alertId}/freeze`).expect(404);
    await post(comp, `/admin/compliance/cases/${alertId}/release`).expect(404);
    await t.http().patch(`/admin/compliance/cases/${alertId}`).set(bearer(comp.token)).send({ status: 'open' }).expect(404);
    await t.http().delete(`/admin/compliance/cases/${alertId}/notes/x`).set(bearer(comp.token)).expect(404);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('ADM-C4 · sanctions screening (DEMO list adapter, no live provider)', () => {
  let player: Awaited<ReturnType<typeof newPlayer>>;
  let hit: { id: string; reference: string };

  beforeAll(async () => {
    player = await newPlayer(t);
  });

  it('says plainly that no live provider is connected and what a result means', async () => {
    const res = (await get(comp, '/admin/compliance/sanctions').expect(200)).body;
    expect(res.provider).toMatchObject({ live: false, statusLabel: 'No live provider connected', name: 'DEMO list adapter' });
    expect(res.lists[0]).toMatchObject({ demo: true });
    expect(res.lists[0].name).toMatch(/fictional/);
    expect(res.honesty).toMatch(/No live sanctions provider is connected/);
    expect(res.honesty).toMatch(/not a clean result/);
    expect(res.controls.canRun).toBe(true);
    expect((await get(auditor, '/admin/compliance/sanctions').expect(200)).body.controls.canRun).toBe(false);
  });

  it('runs a screening: a DEMO-list hit needs review, anything else is "no match in DEMO list" — never "clear"', async () => {
    const noRun = await post(auditor, '/admin/compliance/sanctions/screenings', { subjectType: 'name', subject: 'Ines Velasco', reason: 'Routine check', mfaCode: '123456', idempotencyKey: idem() }).expect(403);
    expect(noRun.body.error.details.missingPermissions).toEqual(['aml.screen']);
    // fx8 (runner#2): a run is reason + a fresh authenticator code — no code, a wrong code, nothing is recorded
    const screenings = () => t.prisma.sanctionsScreening.count();
    const rowsBefore = await screenings();
    await post(comp, '/admin/compliance/sanctions/screenings', { subjectType: 'name', subject: 'Ines Velasco', reason: 'No code supplied', idempotencyKey: idem() }).expect(400);
    await post(comp, '/admin/compliance/sanctions/screenings', { subjectType: 'name', subject: 'Ines Velasco', reason: 'Wrong code supplied', mfaCode: '000000', idempotencyKey: idem() }).expect(401);
    expect(await screenings()).toBe(rowsBefore);
    const key = idem();
    const run = await postMfa(comp, '/admin/compliance/sanctions/screenings', {
      subjectType: 'name',
      subject: 'Ines Velasco',
      player: `@${player.handle}`,
      reason: 'Routine rescreen of a new KYC name',
      idempotencyKey: key,
    }).expect(201);
    hit = run.body.screening;
    expect(run.body.screening).toMatchObject({
      outcome: 'potential_match',
      status: 'needs_review',
      matchedEntry: 'VELASCO DEMO, Ines',
      score: 67,
      providerLive: false,
      provider: 'demo_list',
      isDemo: true,
    });
    expect(run.body.screening.user).toContain(player.handle);
    expect(run.body.replayed).toBe(false);
    // idempotent replay; the same key for another subject conflicts
    // a replay of an authorised key returns the stored result and never asks for a second code
    const again = await post(comp, '/admin/compliance/sanctions/screenings', { subjectType: 'name', subject: 'Ines Velasco', reason: 'Routine rescreen of a new KYC name', mfaCode: '000000', idempotencyKey: key }).expect(201);
    expect(again.body).toMatchObject({ replayed: true, screening: { id: hit.id } });
    await post(comp, '/admin/compliance/sanctions/screenings', { subjectType: 'name', subject: 'Someone Else', reason: 'Different subject', mfaCode: '000000', idempotencyKey: key }).expect(409);

    const clean = (await postMfa(comp, '/admin/compliance/sanctions/screenings', { subjectType: 'name', subject: 'Nova Kestrel Orbit', reason: 'Routine check', idempotencyKey: idem() }).expect(201)).body.screening;
    expect(clean).toMatchObject({ outcome: 'no_match_in_list', status: 'no_match', statusLabel: 'No match in DEMO list', providerLive: false });
    expect(clean.canDismiss).toBe(false);
    const addr = (await postMfa(comp, '/admin/compliance/sanctions/screenings', { subjectType: 'address', subject: '0x000000000000000000000000000000000000dEaD', reason: 'Destination check', idempotencyKey: idem() }).expect(201)).body.screening;
    expect(addr).toMatchObject({ outcome: 'potential_match', basis: 'Exact address', score: 100 });
    await postMfa(comp, '/admin/compliance/sanctions/screenings', { subjectType: 'name', subject: 'x', reason: 'too short', idempotencyKey: idem() }).expect(400);
    await postMfa(comp, '/admin/compliance/sanctions/screenings', { subjectType: 'name', subject: 'Some Name', player: '@nobody_here', reason: 'Unknown player', idempotencyKey: idem() }).expect(400);
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'sanctions.screening.run', targetId: hit.id } });
    expect(audit.metadata).toMatchObject({ providerLive: false, provider: 'demo_list', outcome: 'potential_match' });
    expect(JSON.stringify(audit.metadata)).not.toContain('Velasco'); // the screened name stays out of the audit metadata
  });

  it('the review queue lists it; dismissing needs reason + a valid 2FA code', async () => {
    const q = (await get(comp, '/admin/compliance/sanctions?view=needs_review&pageSize=50').expect(200)).body;
    expect(q.items.some((i: { id: string }) => i.id === hit.id)).toBe(true);
    expect(q.kpis.needsReview).toBeGreaterThanOrEqual(1);
    await post(comp, `/admin/compliance/sanctions/${hit.id}/dismiss`, { reason: 'Different date of birth', mfaCode: '000000' }).expect(401);
    expect((await t.prisma.sanctionsScreening.findUniqueOrThrow({ where: { id: hit.id } })).status).toBe('needs_review');
  });

  it('confirming is a four-eyes request that records the decision and never restricts the player', async () => {
    const request = await postMfa(comp, `/admin/compliance/sanctions/${hit.id}/confirm-requests`, { reason: 'Name and year of birth both match', idempotencyKey: idem() }).expect(201);
    const req = request.body.request;
    expect(req).toMatchObject({ kind: 'sanctions_confirm', status: 'pending', requestedBy: 'K. Compliance', canDecide: false });
    expect(req.effect).toMatch(/No account is frozen/);
    // while a request is open the row cannot be dismissed or requested again
    await postMfa(comp, `/admin/compliance/sanctions/${hit.id}/dismiss`, { reason: 'Changed my mind quickly' }).expect(409);
    await postMfa(comp2, `/admin/compliance/sanctions/${hit.id}/confirm-requests`, { reason: 'Same again from another admin', idempotencyKey: idem() }).expect(409);
    // not the requester, not an unauthorised role
    await postMfa(comp, `/admin/compliance/changes/${req.id}/decision`, { decision: 'approve', reason: 'Approving my own request' }).expect(403);
    await postMfa(finance, `/admin/compliance/changes/${req.id}/decision`, { decision: 'approve', reason: 'Finance has no aml permission' }).expect(403);
    // the four-eyes inbox shows it but does not decide it
    const inbox = (await get(sup, '/admin/approvals/inbox?view=open').expect(200)).body;
    expect(inbox.items.find((i: { id: string }) => i.id === req.id)).toMatchObject({ module: 'Compliance', decideAt: '/admin/compliance/sanctions' });
    await postMfa(sup, `/admin/approvals/${req.id}/approve`, { reason: 'Trying the generic route' }).expect(400);
    // a different compliance officer decides
    const decided = await postMfa(comp2, `/admin/compliance/changes/${req.id}/decision`, { decision: 'approve', reason: 'Second review confirms the match' }).expect(200);
    expect(decided.body.request).toMatchObject({ status: 'approved', decidedBy: 'M. Compliance' });
    expect(decided.body.request.effect).toMatch(/No account was frozen automatically/);
    expect((await t.prisma.sanctionsScreening.findUniqueOrThrow({ where: { id: hit.id } })).status).toBe('confirmed');
    expect(await t.prisma.userRestriction.count({ where: { userId: player.userId } })).toBe(0);
    await postMfa(comp2, `/admin/compliance/changes/${req.id}/decision`, { decision: 'approve', reason: 'Deciding twice' }).expect(409);
    const actions = (await t.prisma.auditLog.findMany({ where: { targetType: 'sanctions_screening', targetId: hit.id }, orderBy: { seq: 'asc' } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['sanctions.screening.run', 'compliance.sanctions_confirm.requested', 'sanctions.screening.confirmed', 'compliance.sanctions_confirm.approved']));
  });

  it('fx14 (verify3 power#3): a confirm request whose requester was disabled cannot be approved (409 REQUESTER_DISABLED); declining it works and changes nothing', async () => {
    const requester = await actor('compliance', 'K. Soon Disabled');
    const fresh = (await postMfa(comp, '/admin/compliance/sanctions/screenings', { subjectType: 'name', subject: 'Ines Velasco', reason: 'Second screening for the requester check', idempotencyKey: idem() }).expect(201)).body.screening;
    expect(fresh).toMatchObject({ status: 'needs_review' });
    const req = (await postMfa(requester, `/admin/compliance/sanctions/${fresh.id}/confirm-requests`, { reason: 'Name and year of birth both match', idempotencyKey: idem() }).expect(201)).body.request;
    expect(req.requesterState).toBe('active');
    await t.prisma.adminUser.update({ where: { id: requester.id }, data: { status: 'disabled' } });
    const view = (await get(comp2, '/admin/compliance/sanctions').expect(200)).body.requests.find((r: { id: string }) => r.id === req.id);
    expect(view).toMatchObject({ requesterState: 'disabled', canDecide: true });
    expect(view.requesterNote).toMatch(/has been disabled/);
    const refused = await postMfa(comp2, `/admin/compliance/changes/${req.id}/decision`, { decision: 'approve', reason: 'Trying to approve a stale request' }).expect(409);
    expect(refused.body.error.details).toMatchObject({ reason: 'REQUESTER_DISABLED', requesterState: 'disabled' });
    expect((await t.prisma.sanctionsScreening.findUniqueOrThrow({ where: { id: fresh.id } })).status).toBe('needs_review');
    await postMfa(comp2, `/admin/compliance/changes/${req.id}/decision`, { decision: 'decline', reason: 'The requester is disabled: ask again' }).expect(200);
    expect((await t.prisma.sanctionsScreening.findUniqueOrThrow({ where: { id: fresh.id } })).status).toBe('needs_review'); // nothing was confirmed
  });

  it('a dismissal needs only one admin, and a declined confirmation changes nothing', async () => {
    const mk = async () =>
      (await postMfa(comp, '/admin/compliance/sanctions/screenings', { subjectType: 'name', subject: 'Demo Listed Person', reason: 'Routine check', idempotencyKey: idem() }).expect(201)).body.screening as { id: string };
    const a = await mk();
    const dismissed = await postMfa(comp, `/admin/compliance/sanctions/${a.id}/dismiss`, { reason: 'Different date of birth and country' }).expect(200);
    expect(dismissed.body.screening).toMatchObject({ status: 'dismissed', decisionReason: 'Different date of birth and country' });
    await postMfa(comp, `/admin/compliance/sanctions/${a.id}/dismiss`, { reason: 'Dismissing it again' }).expect(409);
    const b = await mk();
    const req = (await postMfa(comp, `/admin/compliance/sanctions/${b.id}/confirm-requests`, { reason: 'Looks like a match to me', idempotencyKey: idem() }).expect(201)).body.request;
    // fx12 (security#0): GET /changes is filtered PER KIND by the permission the kind needs. Support holds kyc.read, so it opens the
    // list — but a sanctions-confirmation row (screening reference, matched list entry, the requester's reason) is for aml.read only
    const kinds = async (a: Actor) => ((await get(a, '/admin/compliance/changes').expect(200)).body.items as { kind: string }[]).map((i) => i.kind);
    const supportBody = (await get(support, '/admin/compliance/changes').expect(200)).body;
    expect((supportBody.items as { kind: string }[]).every((i) => i.kind === 'geo_rule')).toBe(true);
    expect(JSON.stringify(supportBody)).not.toMatch(/Looks like a match to me|sanctions/i);
    await get(marketing, '/admin/compliance/changes').expect(403);
    await get(finance, '/admin/compliance/changes').expect(403);
    for (const who of [comp, auditor, sup]) expect(await kinds(who), who.name).toContain('sanctions_confirm');
    // the single-request routes refuse the same way, and the generic inbox never lists it for Support
    const refused = await get(support, `/admin/approvals/${req.id}`).expect(403);
    expect(refused.body.error.details.missingPermissions).toContain('aml.read');
    expect(JSON.stringify((await get(support, '/admin/approvals').expect(200)).body)).not.toContain(req.id);
    expect((await get(comp, `/admin/approvals/${req.id}`).expect(200)).body.id ?? req.id).toBeTruthy();

    expect((await t.prisma.sanctionsScreening.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('needs_review');
    // and there is no route to clear a player or to freeze one from here
    await post(comp, `/admin/compliance/sanctions/${b.id}/clear`).expect(404);
    await post(comp, `/admin/compliance/sanctions/${b.id}/freeze`).expect(404);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('ADM-C5 · restricted countries (four-eyes, takes effect on the server)', () => {
  const geoNow = async (code: string) => (await t.http().get(`/compliance/geo?declared=${code}`).expect(200)).body.declared.permitted as boolean;

  it('shows the effective list with its origin and a neutral explanation (no bypass hints)', async () => {
    const res = (await get(comp, '/admin/compliance/restricted-countries?view=restricted').expect(200)).body;
    expect(res.items.length).toBeGreaterThan(0);
    expect(res.items.find((c: { code: string }) => c.code === 'US')).toMatchObject({ status: 'restricted', origin: 'default' });
    expect(res.restrictedPlayers.canDo).toContain('Request withdrawals of their balance (the normal withdrawal checks still apply)');
    expect(res.restrictedPlayers.cannotDo).toContain('Make new deposits');
    expect(JSON.stringify(res)).not.toMatch(/vpn|proxy|bypass|circumvent/i);
    expect(res.controls.canPropose).toBe(true);
    expect((await get(support, '/admin/compliance/restricted-countries').expect(200)).body.controls.canPropose).toBe(false);
  });

  it('validates a proposal: known country, a real change, an allowed role, a valid 2FA code', async () => {
    const base = { reason: 'New national rules for prize-pool products', idempotencyKey: idem() };
    await postMfa(support, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'NZ', change: 'restrict' }).expect(403);
    await postMfa(finance, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'NZ', change: 'restrict' }).expect(403);
    await postMfa(comp, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'ZZ', change: 'restrict' }).expect(400);
    await postMfa(comp, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'NZL', change: 'restrict' }).expect(400);
    await postMfa(comp, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'US', change: 'restrict' }).expect(409); // already restricted
    await postMfa(comp, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'NZ', change: 'permit', reasonCategory: 'Licence condition' }).expect(409); // already permitted
    // fx8: an ISO-3166 code only; the category is an enum; removing a restriction needs a legal basis
    await postMfa(comp, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'XX', change: 'restrict' }).expect(400);
    await postMfa(comp, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'UK', change: 'restrict' }).expect(400); // GB is the ISO code
    await postMfa(comp, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'NZ', change: 'restrict', reasonCategory: 'Because I said so' }).expect(400);
    await postMfa(comp, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'US', change: 'permit' }).expect(400); // no category
    await postMfa(comp, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'US', change: 'permit', reasonCategory: 'Other' }).expect(400);
    await postMfa(comp, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'US', change: 'permit', reasonCategory: 'Correcting a mistake' }).expect(400);
    await post(comp, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'NZ', change: 'restrict', mfaCode: '000000' }).expect(401);
    await postMfa(comp, '/admin/compliance/restricted-countries/changes', { ...base, countryCode: 'NZ', change: 'restrict', reason: 'no' }).expect(400);
    expect(await t.prisma.adminApproval.count({ where: { action: 'compliance.geo_rule.change', targetId: 'NZ', status: 'pending' } })).toBe(0);
    expect(await t.prisma.geoRule.count({ where: { countryCode: 'NZ' } })).toBe(0);
  });

  it('restrict: nothing changes until a second admin approves (reason + 2FA each); then the server enforces it', async () => {
    expect(await geoNow('NZ')).toBe(true);
    const key = idem();
    const body = { countryCode: 'nz', change: 'restrict', reason: 'New national rules for prize-pool products', reasonCategory: 'New national rules', idempotencyKey: key };
    const proposed = await postMfa(comp, '/admin/compliance/restricted-countries/changes', body).expect(201);
    const req = proposed.body.request;
    expect(req).toMatchObject({ kind: 'geo_rule', status: 'pending', target: { key: 'NZ', from: 'permitted', to: 'restricted' }, canDecide: false });
    expect(req.effect).toMatch(/restricts New Zealand on the server/);
    // replay returns the same request; a different admin cannot duplicate the open one
    const replay = await postMfa(comp, '/admin/compliance/restricted-countries/changes', body).expect(201);
    expect(replay.body).toMatchObject({ replayed: true, request: { id: req.id } });
    await postMfa(comp2, '/admin/compliance/restricted-countries/changes', { ...body, idempotencyKey: idem() }).expect(409);
    // pending: no effect anywhere
    expect(await geoNow('NZ')).toBe(true);
    const pending = (await get(comp, '/admin/compliance/restricted-countries?view=pending').expect(200)).body;
    expect(pending.items.map((c: { code: string }) => c.code)).toEqual(['NZ']);
    expect(pending.kpis.pending).toBe(1);
    // who may not decide
    await postMfa(comp, `/admin/compliance/changes/${req.id}/decision`, { decision: 'approve', reason: 'Approving my own request' }).expect(403);
    await postMfa(finance, `/admin/compliance/changes/${req.id}/decision`, { decision: 'approve', reason: 'Finance cannot decide this' }).expect(403);
    await post(comp2, `/admin/compliance/changes/${req.id}/decision`, { decision: 'approve', reason: 'Wrong code supplied', mfaCode: '000000' }).expect(401);
    expect(await geoNow('NZ')).toBe(true);
    // the four-eyes inbox lists it with its page, and refuses to decide it itself
    const inbox = (await get(sup, '/admin/approvals/inbox?view=open').expect(200)).body;
    expect(inbox.items.find((i: { id: string }) => i.id === req.id)).toMatchObject({ module: 'Compliance', decideAt: '/admin/compliance/restricted-countries' });
    await postMfa(sup, `/admin/approvals/${req.id}/approve`, { reason: 'Generic route must refuse it' }).expect(400);
    // approve
    const decided = await postMfa(sup, `/admin/compliance/changes/${req.id}/decision`, { decision: 'approve', reason: 'Legal confirmed the new rules apply' }).expect(200);
    expect(decided.body.request).toMatchObject({ status: 'approved', decidedBy: 'S. Super' });
    expect(decided.body.request.effect).toMatch(/New Zealand is now restricted/);
    expect(await geoNow('NZ')).toBe(false); // effective at once on this server
    const pub = (await t.http().get('/public/restricted-countries').expect(200)).body;
    expect(pub.countries.map((c: { code: string }) => c.code)).toContain('NZ');
    expect(JSON.stringify(pub)).not.toContain('New national rules'); // the admin's reason never reaches the public list
    const row = (await get(comp, '/admin/compliance/restricted-countries?view=restricted').expect(200)).body.items.find((c: { code: string }) => c.code === 'NZ');
    expect(row).toMatchObject({ status: 'restricted', origin: 'rule', ruleReason: 'New national rules for prize-pool products' });
    await postMfa(sup, `/admin/compliance/changes/${req.id}/decision`, { decision: 'approve', reason: 'Deciding again' }).expect(409);
    const actions = (
      await t.prisma.auditLog.findMany({
        where: { targetType: 'geo_rule', targetId: 'NZ', metadata: { path: ['approvalId'], equals: req.id } },
        orderBy: { seq: 'asc' },
      })
    ).map((a) => a.action);
    expect(actions).toEqual(['compliance.geo_rule.requested', 'compliance.geo_rule.applied', 'compliance.geo_rule.approved']);
  });

  it('a restricted declared country is refused by the server on gaming and deposit routes', async () => {
    const p = await newPlayer(t);
    await t.prisma.userProfile.update({ where: { userId: p.userId }, data: { country: 'NZ' } });
    const res = await t.http().post('/dev/deposits/simulate').set(bearer(p.token)).send({ network: 'arbitrum', amount: '10.00', idempotencyKey: idem() });
    expect(res.status).toBe(451);
    expect(res.body.error.code).toBe('GEO_RESTRICTED');
    // withdrawals / history stay readable (no obstruction)
    await t.http().get('/withdrawals').set(bearer(p.token)).expect(200);
    const players = (await get(comp, '/admin/compliance/restricted-countries?view=restricted').expect(200)).body.items.find((c: { code: string }) => c.code === 'NZ');
    expect(players.players).toBeGreaterThanOrEqual(1);
  });

  it('permit reverses it the same way; decline and withdraw change nothing; a lapsed request cannot be decided', async () => {
    const mk = async (as: Actor, change: 'restrict' | 'permit', code: string) =>
      (await postMfa(as, '/admin/compliance/restricted-countries/changes', { countryCode: code, change, reason: 'Reviewing the licence conditions', ...(change === 'permit' ? { reasonCategory: 'Licence condition' } : {}), idempotencyKey: idem() }).expect(201)).body.request as { id: string };
    const permit = await mk(comp, 'permit', 'NZ');
    // fx8 (security#6): removing a restriction needs an approver with a DIFFERENT role than the proposer
    const sameRole = await postMfa(comp2, `/admin/compliance/changes/${permit.id}/decision`, { decision: 'approve', reason: 'Same role approving a permit' }).expect(403);
    expect(sameRole.body.error.details).toMatchObject({ reason: 'approval_blocked', requesterRoles: ['compliance'] });
    expect(sameRole.body.error.message).toMatch(/different role/);
    expect(await geoNow('NZ')).toBe(false); // nothing changed, and the one-time code was not consumed by the refusal
    const row = (await get(comp2, '/admin/compliance/changes').expect(200)).body.items.find((i: { id: string }) => i.id === permit.id);
    expect(row).toMatchObject({ status: 'pending', canDecide: false });
    expect(row.cannotDecideBecause).toMatch(/different role/);
    await postMfa(sup, `/admin/compliance/changes/${permit.id}/decision`, { decision: 'approve', reason: 'Licence now covers New Zealand' }).expect(200);
    expect(await geoNow('NZ')).toBe(true);
    // an explicit allow also overrides the default list
    const us = await mk(comp, 'permit', 'US');
    await postMfa(sup, `/admin/compliance/changes/${us.id}/decision`, { decision: 'decline', reason: 'Not now — legal has not signed off' }).expect(200);
    expect(await geoNow('US')).toBe(false);
    expect(await t.prisma.geoRule.count({ where: { countryCode: 'US' } })).toBe(0);
    // withdraw
    const is = await mk(comp, 'restrict', 'IS');
    await post(comp2, `/admin/compliance/changes/${is.id}/withdraw`, { reason: 'Not my request to withdraw' }).expect(403);
    await post(comp, `/admin/compliance/changes/${is.id}/withdraw`, { reason: 'Raised by mistake' }).expect(200);
    await postMfa(sup, `/admin/compliance/changes/${is.id}/decision`, { decision: 'approve', reason: 'Too late, withdrawn' }).expect(409);
    // lapse
    const lapsed = await mk(comp, 'restrict', 'IS');
    await tamperApprovals(t.prisma, (db) => db.$executeRaw`UPDATE admin_approvals SET payload = jsonb_set(payload, '{expiresAt}', to_jsonb(${new Date(Date.now() - 60_000).toISOString()}::text)) WHERE id = ${lapsed.id}::uuid`);
    await postMfa(sup, `/admin/compliance/changes/${lapsed.id}/decision`, { decision: 'approve', reason: 'Deciding a lapsed request' }).expect(409);
    expect(await geoNow('IS')).toBe(true);
    const list = (await get(comp, '/admin/compliance/changes').expect(200)).body.items;
    expect(list.find((i: { id: string }) => i.id === lapsed.id)).toMatchObject({ status: 'expired' });
    // decisions of another section are not decided through this route
    await postMfa(sup, `/admin/system/requests/${permit.id}/decision`, { decision: 'approve', reason: 'Wrong section' }).expect(404);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('ADM-C6 / C7 · self-exclusion (read + export only) and RG reports (aggregates only)', () => {
  const players: Awaited<ReturnType<typeof newPlayer>>[] = [];
  let breakRow: { id: string };
  let longRow: { id: string };

  beforeAll(async () => {
    for (let i = 0; i < 4; i += 1) players.push(await newPlayer(t));
    const now = Date.now();
    const day = 86_400_000;
    breakRow = await t.prisma.rgSelfExclusion.create({
      data: { userId: players[0]!.userId, duration: '7d', startsAt: new Date(now - day), endsAt: new Date(now + 6 * day) },
    });
    await t.prisma.rgSelfExclusion.create({
      data: { userId: players[1]!.userId, duration: 'permanent', startsAt: new Date(now - 30 * day), endsAt: null },
    });
    longRow = await t.prisma.rgSelfExclusion.create({
      data: {
        userId: players[2]!.userId,
        duration: '1y',
        startsAt: new Date(now - 366 * day),
        endsAt: new Date(now - day),
        reopenRequestedAt: new Date(now - 3_600_000),
      },
    });
    await t.prisma.rgSelfExclusion.create({
      data: { userId: players[3]!.userId, duration: '6m', startsAt: new Date(now - 100 * day), endsAt: new Date(now + 3 * day) },
    });
    // a real limit through the player's own API (new limits apply at once) — it lands in the audit log the report reads
    await t.http().put('/responsible-gaming/limits').set(bearer(players[0]!.token)).send({ type: 'deposit', period: 'week', amount: '100.00' }).expect(200);
  });

  it('lists breaks and exclusions with their read-only state; the admin rules say what is NOT possible', async () => {
    const one = async (handle: string, view = 'active') =>
      (await get(comp, `/admin/compliance/self-exclusions?view=${view}&q=${handle}`).expect(200)).body.items[0];
    expect(await one(players[0]!.handle)).toMatchObject({ id: breakRow.id, kind: 'cooling_off', duration: '7d', status: 'active', source: 'Player request' });
    expect(await one(players[2]!.handle)).toMatchObject({ id: longRow.id, kind: 'self_exclusion', status: 'cooling_down' }); // asked to return 1 h ago: 24 h cool-down
    expect(await one(players[1]!.handle)).toMatchObject({ duration: 'permanent', endsAt: null, status: 'active' });
    const res = (await get(comp, '/admin/compliance/self-exclusions?view=active').expect(200)).body;
    expect(res.kpis.activeCoolingOff).toBeGreaterThanOrEqual(1);
    expect(res.kpis.activeSelfExclusions).toBeGreaterThanOrEqual(3);
    expect(res.adminRules.cannot.join(' ')).toMatch(/End, shorten or pause/);
    expect(res.sourceNote).toMatch(/no national self-exclusion register/);
    expect(await one(players[2]!.handle, 'reinstatement')).toMatchObject({ id: longRow.id, reopenRequestedAt: expect.any(String), reopenAvailableAt: expect.any(String) });
    expect(await one(players[3]!.handle, 'ending')).toMatchObject({ duration: '6m' });
    expect(await one(players[3]!.handle, 'ended')).toBeUndefined();
  });

  it('NO route ends, shortens, pauses, edits or deletes an exclusion, and the rows stay as they were', async () => {
    const before = await t.prisma.rgSelfExclusion.findMany({ where: { id: { in: [breakRow.id, longRow.id] } }, orderBy: { id: 'asc' } });
    for (const [method, path] of [
      ['patch', `/admin/compliance/self-exclusions/${breakRow.id}`],
      ['put', `/admin/compliance/self-exclusions/${breakRow.id}`],
      ['delete', `/admin/compliance/self-exclusions/${breakRow.id}`],
      ['post', `/admin/compliance/self-exclusions/${breakRow.id}/end`],
      ['post', `/admin/compliance/self-exclusions/${breakRow.id}/lift`],
      ['post', `/admin/compliance/self-exclusions/${longRow.id}/reopen`],
      ['post', `/admin/compliance/self-exclusions/${longRow.id}/shorten`],
      ['post', `/admin/users/${players[0]!.userId}/self-exclusion/lift`],
      ['post', `/admin/users/${players[0]!.userId}/responsible-gaming/exclusion/end`],
    ] as const) {
      const res = await t.http()[method](path).set(bearer(sup.token)).send({ reason: 'try', mfaCode: '123456' });
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    const after = await t.prisma.rgSelfExclusion.findMany({ where: { id: { in: [breakRow.id, longRow.id] } }, orderBy: { id: 'asc' } });
    expect(after).toEqual(before);
    // the player is still excluded
    const status = (await t.http().get('/auth/account-status').set(bearer(players[0]!.token)).expect(200)).body;
    expect(status.gate).toBe('self_excluded');
    expect(status.selfExclusion).toMatchObject({ active: true, kind: 'cooling_off', duration: '7d' });
  });

  it('exports for the regulator: rg.read + audit.read, reason, watermark, SHA-256, audit row; handles only with users.pii.read', async () => {
    await post(support, '/admin/compliance/self-exclusions/export', { reason: 'Regulator request 2026-11' }).expect(403); // no audit.read
    await post(comp, '/admin/compliance/self-exclusions/export', { reason: 'x' }).expect(400);
    const plain = (await post(comp, '/admin/compliance/self-exclusions/export', { reason: 'Regulator request 2026-11', view: 'active' }).expect(201)).body;
    expect(plain).toMatchObject({ dataset: 'self_exclusions', includePersonalData: false, contentType: 'text/csv; charset=utf-8' });
    expect(plain.csv.split('\r\n')[0]).toMatch(/^# GLOBAL POOL \(DEMO \/ testnet\) · self-exclusions \(active\) · exported by K\. Compliance/);
    expect(plain.csv.split('\r\n')[1]).toBe('player_ref,kind,duration,started_at_utc,ends_at_utc,status,source');
    expect(plain.csv).toContain('7d');
    expect(plain.csv).not.toContain(players[0]!.handle); // pseudonymous GP- id only
    expect(plain.csv).not.toMatch(/@|example\.com/);
    const { createHash } = await import('node:crypto');
    expect(plain.sha256).toBe(createHash('sha256').update(plain.csv).digest('hex'));
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'compliance.rg_exported', targetId: 'self_exclusions' }, orderBy: { seq: 'desc' } });
    expect(audit).toMatchObject({ reason: 'Regulator request 2026-11' });
    expect(audit.metadata).toMatchObject({ sha256: plain.sha256, includePersonalData: false });
    // the read-only auditor holds rg.read + audit.read but not users.pii.read
    await post(auditor, '/admin/compliance/self-exclusions/export', { reason: 'Audit sample', includePersonalData: true }).expect(403);
    const sample = (await post(auditor, '/admin/compliance/self-exclusions/export', { reason: 'Audit sample' }).expect(201)).body;
    expect(sample.includePersonalData).toBe(false);
    const withHandles = (await post(comp, '/admin/compliance/self-exclusions/export', { reason: 'Regulator named-case request', includePersonalData: true }).expect(201)).body;
    expect(withHandles.csv).toContain(`@${players[0]!.handle}`);
    expect(withHandles.csv.split('\r\n')[1]).toBe('player_ref,handle,kind,duration,started_at_utc,ends_at_utc,status,source');
  });

  it('C7: aggregated indicators, weekly series, honest "not measured" list; no identities anywhere', async () => {
    const res = (await get(comp, '/admin/compliance/rg-reports?days=30').expect(200)).body;
    expect(res.period.days).toBe(30);
    expect(res.kpis.playersWithLimit.count).toBeGreaterThanOrEqual(1);
    expect(res.kpis.playersWithLimit.of).toBeGreaterThanOrEqual(res.kpis.playersWithLimit.count);
    expect(res.limitsSet.total).toBeGreaterThanOrEqual(1);
    expect(res.limitsSet.weeks.reduce((n: number, w: { values: { deposit: number } }) => n + w.values.deposit, 0)).toBeGreaterThanOrEqual(1);
    expect(res.breaks.total).toBeGreaterThanOrEqual(0);
    expect(res.limitStock.map((s: { type: string }) => s.type)).toEqual(['deposit', 'loss', 'participation', 'session_time']);
    expect(res.notMeasured.map((n: { indicator: string }) => n.indicator).join(' ')).toMatch(/interventions/i);
    for (const p of players) expect(JSON.stringify(res)).not.toContain(p.handle);
    await get(comp, '/admin/compliance/rg-reports?days=3').expect(400);
    await get(support, '/admin/compliance/rg-reports').expect(200);
  });

  it('fx12 (security#15): a reader without aml.read gets every cell of 1 to 4 masked (null, with "applied: true"); Compliance sees the exact counts', async () => {
    const exact = (await get(comp, '/admin/compliance/rg-reports?days=30').expect(200)).body;
    const masked = (await get(support, '/admin/compliance/rg-reports?days=30').expect(200)).body;
    expect(exact.suppression).toEqual({ applied: false, threshold: 5, maskedCells: 0 });
    expect(masked.suppression).toMatchObject({ applied: true, threshold: 5 });
    const small = (n: number | null) => typeof n === 'number' && n > 0 && n < 5;
    // leaf cells: the single player counts, the three reality-check answers, the weekly series cells and the limit stock
    const leaves = (r: typeof exact): (number | null)[] => [
      r.kpis.playersWithLimit.count,
      r.kpis.playersWithPendingChange,
      r.kpis.breaksStarted.coolingOff,
      r.kpis.breaksStarted.selfExclusion,
      r.kpis.realityCheckAnswers.continue,
      r.kpis.realityCheckAnswers.history,
      r.kpis.realityCheckAnswers.break,
      ...r.limitsSet.weeks.flatMap((w: { values: Record<string, number | null> }) => Object.values(w.values)),
      ...r.breaks.weeks.flatMap((w: { values: Record<string, number | null> }) => Object.values(w.values)),
      ...r.limitStock.map((x: { players: number | null }) => x.players),
    ];
    const e = leaves(exact);
    const m = leaves(masked);
    expect(m.length).toBe(e.length);
    e.forEach((v, i) => expect(m[i], `cell ${i}`).toBe(small(v) ? null : v));
    expect(masked.suppression.maskedCells).toBeGreaterThanOrEqual(e.filter(small).length);
    expect(m.filter(small)).toEqual([]); // no 1..4 anywhere in what Support receives
    // a total that would give a masked cell back by subtraction is masked with it; the percentage of a masked count is too
    if (masked.kpis.playersWithLimit.count === null) expect(masked.kpis.playersWithLimit.pct).toBeNull();
    if (masked.kpis.realityCheckAnswers.continue === null || masked.kpis.realityCheckAnswers.history === null || masked.kpis.realityCheckAnswers.break === null)
      expect(masked.kpis.realityCheckAnswers.total).toBeNull();
    // the regulator-grade reader (aml.read) is never masked
    expect((await get(auditor, '/admin/compliance/rg-reports?days=30').expect(200)).body.suppression.applied).toBe(false);
  });

  it('C7 export is aggregates only and gated like the regulator export', async () => {
    await post(support, '/admin/compliance/rg-reports/export', { reason: 'Quarterly pack' }).expect(403);
    const out = (await post(comp, '/admin/compliance/rg-reports/export', { reason: 'Quarterly pack for the regulator', days: 30 }).expect(201)).body;
    expect(out).toMatchObject({ dataset: 'rg_report', includePersonalData: false });
    expect(out.csv.split('\r\n')[0]).toMatch(/aggregates only, no player identities/);
    expect(out.csv.split('\r\n')[1]).toBe('section,period_or_item,key,value');
    for (const p of players) expect(out.csv).not.toContain(p.handle);
    expect(out.csv).toContain('players_with_a_limit');
    expect(out.csv).toContain('limits_set');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('ADM-S4 · API settings', () => {
  it('is read-only and never returns a secret: secret slots are only "configured" and masked', async () => {
    const res = (await get(auditor, '/admin/system/api-settings').expect(200)).body;
    const env = t.app.get(AppConfig).env;
    const json = JSON.stringify(res);
    for (const secret of [env.ADMIN_JWT_ACCESS_SECRET, env.ADMIN_JWT_REFRESH_SECRET, env.TOTP_ENCRYPTION_KEY, env.JWT_ACCESS_SECRET])
      if (secret) expect(json).not.toContain(secret);
    expect(res.secrets.length).toBeGreaterThan(0);
    for (const s of res.secrets as { state: string; masked: string }[]) expect(['••••••••', '—']).toContain(s.masked);
    expect(res.secrets.find((s: { key: string }) => s.key === 'ADMIN_JWT_ACCESS_SECRET')).toMatchObject({ state: 'configured', masked: '••••••••' });
    expect(res.webhooks).toMatchObject({ configured: false, endpoints: [] });
    expect(res.apiKeys.supported).toBe(false);
    expect(res.environment.realMoneyEnabled).toBe(false);
    expect(res.rateLimits.map((r: { key: string }) => r.key)).toEqual(['THROTTLE_LIMIT', 'THROTTLE_TTL_SECONDS', 'ADMIN_LOGIN_THROTTLE_LIMIT']);
    expect(res.cors.origins).toEqual([...env.CORS_ORIGINS]);
    expect(res.controls.canPropose).toBe(false);
  });

  it('a non-secret proposal is four-eyes and only RECORDS the decision (the running value is unchanged)', async () => {
    const env = t.app.get(AppConfig).env;
    const before = env.THROTTLE_LIMIT;
    const base = { settingKey: 'THROTTLE_LIMIT', newValue: '240', reason: 'Absorb the launch-day traffic', idempotencyKey: idem() };
    await postMfa(support, '/admin/system/api-settings/changes', base).expect(403);
    await postMfa(finance, '/admin/system/api-settings/changes', base).expect(403);
    await postMfa(sup, '/admin/system/api-settings/changes', { ...base, newValue: '5' }).expect(400);
    await postMfa(sup, '/admin/system/api-settings/changes', { ...base, newValue: String(before) }).expect(409);
    const proposed = await postMfa(sup, '/admin/system/api-settings/changes', base).expect(201);
    const req = proposed.body.request;
    expect(req).toMatchObject({ kind: 'api_setting', status: 'pending', target: { key: 'THROTTLE_LIMIT', to: '240' }, rollout: null });
    expect((await get(sup, '/admin/system/api-settings').expect(200)).body.rateLimits[0].pending).toBe(req.ref);
    await postMfa(sup, `/admin/system/requests/${req.id}/decision`, { decision: 'approve', reason: 'Approving my own request' }).expect(403);
    const decided = await postMfa(comp, `/admin/system/requests/${req.id}/decision`, { decision: 'approve', reason: 'Capacity plan confirms the headroom' }).expect(200);
    expect(decided.body.request).toMatchObject({ status: 'approved', rollout: 'waiting' });
    expect(decided.body.request.effect).toMatch(/rolled out/);
    expect(t.app.get(AppConfig).env.THROTTLE_LIMIT).toBe(before); // nothing changed in the running process
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'system.api_setting.decision_recorded', targetId: 'THROTTLE_LIMIT' }, orderBy: { seq: 'desc' } });
    expect(audit.metadata).toMatchObject({ to: '240' });
  });

  it('refuses secrets, unknown settings and wildcard origins; CORS proposals are validated', async () => {
    const mk = (settingKey: string, newValue: string) => postMfa(sup, '/admin/system/api-settings/changes', { settingKey, newValue, reason: 'Trying a forbidden change', idempotencyKey: idem() });
    for (const key of ['ADMIN_JWT_ACCESS_SECRET', 'TOTP_ENCRYPTION_KEY', 'PRIVY_APP_SECRET', 'SMTP_PASSWORD']) {
      const res = await mk(key, 'new-secret-value-123').expect(400);
      expect(res.body.error.details).toMatchObject({ code: 'SECRET_NOT_EDITABLE' });
    }
    expect((await mk('REAL_MONEY_ENABLED', 'true').expect(400)).body.error.details).toMatchObject({ code: 'UNKNOWN_SETTING' });
    expect((await mk('CORS_ORIGINS', '*').expect(400)).body.error.message).toMatch(/Wildcard/);
    expect((await mk('CORS_ORIGINS', 'https://app.example.com/path').expect(400)).body.error.message).toMatch(/origin only/);
    const cors = await mk('CORS_ORIGINS', 'https://admin.example.com, http://localhost:3000').expect(201);
    expect(cors.body.request.target.to).toBe('http://localhost:3000,https://admin.example.com');
    await post(sup, `/admin/system/requests/${cors.body.request.id}/withdraw`, { reason: 'Only a test proposal' }).expect(200);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('ADM-S5 · security', () => {
  it('shows sessions (marking the current one), MFA coverage, policies that are really enforced, and honest gaps', async () => {
    await t.http().post('/admin/auth/login').send({ email: `nobody-${uid()}@globalpool.test`, password: 'Wrong-Password-1!', totpCode: '000000' }).expect(401);
    // fx12 (security#7): the lists are for system.config.manage (Compliance, Super Admin) — the Read-only auditor would see counts only
    const res = (await get(comp, '/admin/system/security').expect(200)).body;
    expect(res.kpis.mfaCoverage.total).toBeGreaterThanOrEqual(7);
    expect(res.kpis.mfaCoverage.enrolled).toBe(res.kpis.mfaCoverage.total);
    expect(res.kpis.mfaCoverage.pct).toBe(100);
    expect(res.sessions.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    expect(res.sessions.find((s: { current: boolean }) => s.current).admin).toBe('K. Compliance');
    expect(res.failedLogins.some((f: { kind: string; who: string }) => f.kind === 'failed' && /Unknown/.test(f.who))).toBe(true);
    expect(res.kpis.failedLogins24h).toBeGreaterThanOrEqual(1);
    const policies = Object.fromEntries(res.policies.map((p: { key: string }) => [p.key, p]));
    expect(policies.mfa).toMatchObject({ state: 'enforced', locked: true });
    expect(policies.ip_allowlist).toMatchObject({ state: 'not_configured' });
    expect(policies.security_keys.state).toBe('not_configured');
    expect(policies.idle.value).toMatch(/minutes/);
    expect(JSON.stringify(res)).not.toMatch(/passwordHash|refreshToken|argon2|secretEnc/);
    expect(res.admins.every((a: { mfa: string }) => a.mfa === 'active')).toBe(true);
    expect(res.controls).toEqual({ canVerifyChain: false, canSeePeople: true }); // Compliance holds audit.read but not system.read
    // truth#8: the policy texts say what the code enforces — exports ask for a reason, not a fresh code
    expect(policies.reauth.detail).toMatch(/Exports ask for a written reason and are audited/);
    expect(policies.reauth.detail).not.toMatch(/exports and configuration ask for a fresh code/i);
    expect(policies.four_eyes.detail).toMatch(/banner messages, the web-app state and incidents are applied by one admin/i);
  });

  it('fx12 (security#7): the admin list, live sessions and failed sign-in rows are served only to system.config.manage; every other reader (Finance, the Read-only auditor) gets counts only', async () => {
    for (const who of [finance, auditor]) {
      const res = (await get(who, '/admin/system/security').expect(200)).body;
      expect(res.admins, who.name).toEqual([]);
      expect(res.sessions, who.name).toEqual([]);
      expect(res.failedLogins, who.name).toEqual([]);
      expect(res.controls.canSeePeople, who.name).toBe(false);
      expect(res.kpis.mfaCoverage.total).toBeGreaterThanOrEqual(7); // the counts stay
      expect(res.kpis.activeSessions).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(res)).not.toMatch(/@globalpool\.test/); // no staff e-mail
    }
    expect((await get(finance, '/admin/system/security').expect(200)).body.controls.canVerifyChain).toBe(false);
    expect((await get(auditor, '/admin/system/security').expect(200)).body.controls.canVerifyChain).toBe(true);
    // Compliance and Super Admin (system.config.manage) keep the lists
    for (const who of [comp, sup]) {
      const full = (await get(who, '/admin/system/security').expect(200)).body;
      expect(full.controls.canSeePeople, who.name).toBe(true);
      expect(full.admins.length).toBeGreaterThanOrEqual(7);
      expect(full.admins[0]).toHaveProperty('email');
      expect(full.sessions.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('the audit-chain check recomputes the hash chain once per cool-down, records its own result, and needs audit.read + system.read', async () => {
    await post(support, '/admin/system/security/audit-chain/verify').expect(403);
    await post(marketing, '/admin/system/security/audit-chain/verify').expect(403);
    // fx8 (power#9 / security#5): Finance and Compliance hold audit.read only — they read the last result but cannot trigger a run
    const noRun = await post(finance, '/admin/system/security/audit-chain/verify').expect(403);
    expect(noRun.body.error.details.missingPermissions).toEqual(['system.read']);
    await post(comp, '/admin/system/security/audit-chain/verify').expect(403);
    const runs = () => t.prisma.auditLog.count({ where: { action: 'audit.chain.verified' } });
    const res = (await post(auditor, '/admin/system/security/audit-chain/verify').expect(200)).body;
    expect(res).toMatchObject({ ok: true, firstBrokenSeq: null, problem: null });
    // a real chain was checked (>0): the result may be the CACHED one an earlier spec's `ensureChainChecked` recorded a few rows ago, so no
    // absolute row count can be asserted (fx19, verify5 power#3: the file order is not guaranteed)
    expect(res.checked).toBeGreaterThan(0);
    expect(res.headHash).toMatch(/^[0-9a-f]{64}$/);
    expect(res.computedAt).toEqual(expect.any(String));
    expect(res.nextRunAt).toEqual(expect.any(String));
    const row = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'audit.chain.verified' }, orderBy: { seq: 'desc' } });
    expect(row.metadata).toMatchObject({ ok: true });
    // inside the 5-minute window the SAME result comes back (cached, same computedAt, no new audit row, no recomputation)
    const before = await runs();
    const again = (await post(sup, '/admin/system/security/audit-chain/verify').expect(200)).body;
    expect(again).toMatchObject({ cached: true, computedAt: res.computedAt, headHash: res.headHash, checked: res.checked });
    const third = (await post(auditor, '/admin/system/security/audit-chain/verify').expect(200)).body;
    expect(third).toMatchObject({ cached: true, computedAt: res.computedAt });
    expect(await runs()).toBe(before);
    const view = (await get(auditor, '/admin/system/security').expect(200)).body;
    expect(view.kpis.auditChain).toMatchObject({ ok: true });
    // and the whole chain (including that row) still verifies
    expect((await t.http().get('/admin/audit-logs/verify').set(bearer(auditor.token)).expect(200)).body.ok).toBe(true);
  });

  it('fx12 (power#2 / security#4): GET /admin/audit-logs/verify goes through the SAME gate — one recomputation per cool-down for every caller and route', async () => {
    // make sure the last run is fresh (the S5 test above ran one; if this test runs alone the first call below makes it)
    const runs = () => t.prisma.auditLog.count({ where: { action: 'audit.chain.verified' } });
    const first = (await t.http().get('/admin/audit-logs/verify').set(bearer(auditor.token)).expect(200)).body;
    const after = await runs();
    // finance, compliance and the auditor each call it five times: never a recomputation, never a new audit row
    for (const who of [finance, comp, auditor, sup]) {
      for (let i = 0; i < 5; i++) {
        const res = (await t.http().get('/admin/audit-logs/verify').set(bearer(who.token)).expect(200)).body;
        expect(res).toMatchObject({ ok: true, cached: true, computedAt: first.computedAt, headHash: first.headHash });
        expect(res.nextRunAt).toEqual(expect.any(String));
        expect(res.total).toBe(res.checked); // the shape the audit page already reads
      }
    }
    expect(await runs()).toBe(after);
    // the S5 route returns the same run, and so does the finance ledger panel
    expect((await post(auditor, '/admin/system/security/audit-chain/verify', {}).expect(200)).body).toMatchObject({ cached: true, computedAt: first.computedAt });
    const panel = (await get(finance, '/admin/finance/ledger/integrity').expect(200)).body;
    expect(panel.auditChain).toMatchObject({ ok: true, cached: true, computedAt: first.computedAt });
    expect(await runs()).toBe(after);
    // still ONE audit semantics: permission audit.read is needed, a role without it is refused
    await t.http().get('/admin/audit-logs/verify').set(bearer(support.token)).expect(403);
  });

  it('exposes no way to revoke, unlock, edit or create admins from this section', async () => {
    for (const [method, path] of [
      ['post', '/admin/system/security/sessions/revoke'],
      ['delete', '/admin/system/security/sessions/x'],
      ['post', '/admin/system/security/policies'],
      ['put', '/admin/system/security/ip-allowlist'],
    ] as const) {
      expect((await t.http()[method](path).set(bearer(sup.token)).send({})).status, `${method} ${path}`).toBe(404);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('ADM-S6 · system configuration', () => {
  const publicStatus = async () => {
    t.app.get(PublicStatusService).invalidate();
    t.app.get(FeatureFlagsService).invalidate();
    return (await t.http().get('/public/status').expect(200)).body;
  };

  it('shows REAL_MONEY_ENABLED read-only, the maintenance state, banner messages, incidents and who owns each flag', async () => {
    const res = (await get(auditor, '/admin/system/config').expect(200)).body;
    expect(res.realMoney).toMatchObject({ enabled: false });
    expect(res.realMoney.note).toMatch(/no control, request or endpoint/);
    expect(res.maintenance.informsOnly).toMatch(/does not stop a server route/);
    const flags = Object.fromEntries(res.featureFlags.map((f: { key: string }) => [f.key, f]));
    expect(flags['real_money.enabled']).toMatchObject({ enabled: false, editable: false, controlledBy: 'locked' });
    expect(flags['withdrawals.enabled'].editable).toBe(false);
    expect(flags['pool.entries.enabled']).toMatchObject({ editable: false, controlledBy: 'circuit_breaker' });
    expect(flags['deposits.enabled'].editable).toBe(true);
    expect(res.controls.canManage).toBe(false);
    expect((await get(comp, '/admin/system/config').expect(200)).body.controls.canManage).toBe(true);
  });

  it('REAL_MONEY_ENABLED can never be changed: no route, and the flag request is refused', async () => {
    for (const [method, path] of [
      ['put', '/admin/system/config/real-money'],
      ['post', '/admin/system/config/real-money'],
      ['patch', '/admin/system/config'],
      ['put', '/admin/system/config/settings/real_money.enabled'],
      ['put', '/admin/system/api-settings/secrets'],
      ['delete', '/admin/system/config/incidents/x'],
    ] as const) {
      expect((await t.http()[method](path).set(bearer(sup.token)).send({ enabled: true })).status, `${method} ${path}`).toBe(404);
    }
    for (const key of ['real_money.enabled', 'withdrawals.enabled', 'pool.entries.enabled']) {
      const res = await postMfa(sup, '/admin/system/config/flag-requests', { key, enabled: key === 'real_money.enabled', reason: 'Trying a forbidden switch', idempotencyKey: idem() }).expect(403);
      expect(res.body.error.details.flag).toBe(key);
    }
    expect(t.app.get(AppConfig).env.REAL_MONEY_ENABLED).toBe(false);
    expect((await t.prisma.featureFlag.findUnique({ where: { key: 'real_money.enabled' } }))?.enabled ?? false).toBe(false);
  });

  it('banner messages: reason + 2FA + the version you saw; the store writes the audit row itself', async () => {
    const notice = { id: `n-${uid()}`, kind: 'info', title: 'Scheduled wallet upgrade', message: 'Deposits stay available during the upgrade.', startsAt: null, endsAt: null, showFrom: null, components: ['deposits'] };
    await putMfa(support, '/admin/system/config/notices', { notices: [notice], expectedVersion: null, reason: 'Announce the upgrade' }).expect(403);
    await putMfa(auditor, '/admin/system/config/notices', { notices: [notice], expectedVersion: null, reason: 'Auditor cannot write' }).expect(403);
    await send(comp, 'put', '/admin/system/config/notices', { notices: [notice], expectedVersion: null, reason: 'Announce the upgrade', mfaCode: '000000' }).expect(401);
    await putMfa(comp, '/admin/system/config/notices', { notices: [notice], expectedVersion: null, reason: 'no' }).expect(400);
    await putMfa(comp, '/admin/system/config/notices', { notices: [{ ...notice, title: '' }], expectedVersion: null, reason: 'Announce the upgrade' }).expect(400);
    expect(await t.prisma.systemSetting.count({ where: { key: SETTING_KEYS.notices } })).toBe(0);
    const ok = (await putMfa(comp, '/admin/system/config/notices', { notices: [notice], expectedVersion: null, reason: 'Announce the upgrade' }).expect(200)).body;
    expect(ok.version).toBe(1);
    await putMfa(comp, '/admin/system/config/notices', { notices: [], expectedVersion: null, reason: 'Stale version used here' }).expect(409);
    const row = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'system.setting.updated', targetId: SETTING_KEYS.notices }, orderBy: { seq: 'desc' } });
    expect(row).toMatchObject({ actorId: comp.id, actorLabel: 'K. Compliance', reason: 'Announce the upgrade' });
    expect(row.metadata).toMatchObject({ version: 1, before: null });
    const view = (await get(comp, '/admin/system/config').expect(200)).body;
    expect(view.notices).toMatchObject({ meta: { version: 1, updatedBy: 'K. Compliance' } });
    expect(view.history[0]).toMatchObject({ action: 'system.setting.updated', actor: 'K. Compliance' });
    const cleared = (await putMfa(sup, '/admin/system/config/notices', { notices: [], expectedVersion: 1, reason: 'Upgrade finished' }).expect(200)).body;
    expect(cleared.version).toBe(2);
  });

  it('the operator-reported state of the web app is set with reason + 2FA', async () => {
    await putMfa(comp, '/admin/system/config/web-component', { status: 'degraded', note: 'Slow page loads', expectedVersion: null, reason: 'Investigating slow assets' }).expect(200);
    expect((await publicStatus()).components.find((c: { key: string }) => c.key === 'web')).toMatchObject({ status: 'degraded' });
    await putMfa(comp, '/admin/system/config/web-component', { status: 'operational', note: null, expectedVersion: 1, reason: 'Assets are fast again' }).expect(200);
    expect((await publicStatus()).components.find((c: { key: string }) => c.key === 'web').status).toBe('operational');
  });

  it('an operator change shows on the public status page at once — the few-second cache is dropped on every write', async () => {
    const previous = process.env.PUBLIC_STATUS_CACHE_SECONDS;
    process.env.PUBLIC_STATUS_CACHE_SECONDS = '60';
    const webOf = (body: { components: { key: string; status: string }[] }) => body.components.find((c) => c.key === 'web')?.status;
    const version = async () => ((await get(comp, '/admin/system/config').expect(200)).body.webComponent.meta.version as number | null) ?? null;
    try {
      t.app.get(PublicStatusService).invalidate();
      expect(webOf((await t.http().get('/public/status').expect(200)).body)).toBe('operational'); // primes the cache
      await putMfa(comp, '/admin/system/config/web-component', { status: 'degraded', note: 'Cache check', expectedVersion: await version(), reason: 'Checking that the status page updates at once' }).expect(200);
      expect(webOf((await t.http().get('/public/status').expect(200)).body)).toBe('degraded'); // no manual invalidate in between
      await putMfa(comp, '/admin/system/config/web-component', { status: 'operational', note: null, expectedVersion: await version(), reason: 'Cache check finished, restoring' }).expect(200);
      expect(webOf((await t.http().get('/public/status').expect(200)).body)).toBe('operational');
    } finally {
      process.env.PUBLIC_STATUS_CACHE_SECONDS = previous ?? '0';
      t.app.get(PublicStatusService).invalidate();
    }
  });

  it('maintenance mode is a four-eyes request: pending changes nothing, approval writes the setting (audited by the store)', async () => {
    const value = { active: true, title: 'Wallet upgrade', message: 'Deposits are paused for about 30 minutes.', startsAt: null, endsAt: new Date(Date.now() + 3_600_000).toISOString(), affects: ['deposits'] };
    const body = { value, reason: 'Planned wallet upgrade window', reasonCategory: 'Planned maintenance', idempotencyKey: idem() };
    await postMfa(support, '/admin/system/config/maintenance-requests', body).expect(403);
    await postMfa(comp, '/admin/system/config/maintenance-requests', { ...body, value: { ...value, endsAt: null } }).expect(400); // needs a real end time
    await postMfa(comp, '/admin/system/config/maintenance-requests', { ...body, value: { ...value, title: '' } }).expect(400);
    const proposed = await postMfa(comp, '/admin/system/config/maintenance-requests', body).expect(201);
    const req = proposed.body.request;
    expect(req).toMatchObject({ kind: 'maintenance', status: 'pending', canDecide: false });
    expect(req.effect).toMatch(/informs players/);
    expect((await publicStatus()).maintenance).toBeNull(); // nothing changed yet
    await postMfa(comp, `/admin/system/requests/${req.id}/decision`, { decision: 'approve', reason: 'Approving my own request' }).expect(403);
    await postMfa(finance, `/admin/system/requests/${req.id}/decision`, { decision: 'approve', reason: 'Finance cannot decide this' }).expect(403);
    const decided = await postMfa(comp2, `/admin/system/requests/${req.id}/decision`, { decision: 'approve', reason: 'Window agreed with the platform team' }).expect(200);
    expect(decided.body.request).toMatchObject({ status: 'approved', decidedBy: 'M. Compliance' });
    const st = await publicStatus();
    expect(st.status, JSON.stringify(st.components.filter((c: { status: string }) => c.status !== 'operational'))).toBe('maintenance');
    expect(st.maintenance).toMatchObject({ active: true, title: 'Wallet upgrade', affects: ['deposits'] });
    // the setting row was audited by the store: updatedBy is the approver, the approval is in the context
    const row = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'system.setting.updated', targetId: SETTING_KEYS.maintenance }, orderBy: { seq: 'desc' } });
    expect(row).toMatchObject({ actorId: comp2.id, reason: 'Window agreed with the platform team' });
    expect(row.metadata).toMatchObject({ version: 1, context: { approvalId: req.id, requestedBy: 'K. Compliance' } });
    // the approval request and its decision are audited too
    const actions = (
      await t.prisma.auditLog.findMany({
        where: { targetType: 'system_setting', targetId: SETTING_KEYS.maintenance, OR: [{ metadata: { path: ['approvalId'], equals: req.id } }, { metadata: { path: ['context', 'approvalId'], equals: req.id } }] },
        orderBy: { seq: 'asc' },
      })
    ).map((a) => a.action);
    expect(actions).toEqual(['system.maintenance.requested', 'system.setting.updated', 'system.maintenance.approved']);
    await postMfa(comp2, `/admin/system/requests/${req.id}/decision`, { decision: 'approve', reason: 'Deciding it again' }).expect(409);
    // turning it off is four-eyes as well
    const off = await postMfa(sup, '/admin/system/config/maintenance-requests', { value: { ...value, active: false }, reason: 'Upgrade finished early', idempotencyKey: idem() }).expect(201);
    expect((await publicStatus()).maintenance.active).toBe(true);
    await postMfa(comp, `/admin/system/requests/${off.body.request.id}/decision`, { decision: 'approve', reason: 'Confirmed finished' }).expect(200);
    expect((await publicStatus()).maintenance.active).toBe(false);
  });

  it('only one maintenance request can be open, and one built on a stale version cannot be approved over a newer change', async () => {
    const value = (title: string) => ({ active: false, title, message: 'Planned work.', startsAt: null, endsAt: null, affects: [] as never[] });
    const a = (await postMfa(comp, '/admin/system/config/maintenance-requests', { value: value('First'), reason: 'First proposal at version N', idempotencyKey: idem() }).expect(201)).body.request;
    await postMfa(sup, '/admin/system/config/maintenance-requests', { value: value('Second'), reason: 'A second one while the first is open', idempotencyKey: idem() }).expect(409);
    // something else writes the setting (the audited service) while the request is waiting
    await t.app.get(SystemSettingsService).put({
      key: SETTING_KEYS.maintenance,
      value: value('Moved on'),
      updatedBy: sup.id,
      reason: 'Another audited writer moved the setting',
      expectedVersion: (await t.app.get(SystemSettingsService).get(SETTING_KEYS.maintenance))?.version ?? null,
    });
    const stale = await postMfa(comp2, `/admin/system/requests/${a.id}/decision`, { decision: 'approve', reason: 'Approving the older proposal' }).expect(409);
    expect(stale.body.error.message).toMatch(/changed since you loaded it/);
    expect((await t.prisma.adminApproval.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('pending'); // the decision rolled back
    expect((await t.app.get(SystemSettingsService).get(SETTING_KEYS.maintenance))?.value.title).toBe('Moved on');
    await post(comp, `/admin/system/requests/${a.id}/withdraw`, { reason: 'Superseded by a newer change' }).expect(200);
  });

  it('feature flags: deposits can be switched through four-eyes; the change is applied by the server and audited', async () => {
    expect((await publicStatus()).components.find((c: { key: string }) => c.key === 'deposits').status).toBe('operational');
    const req = (await postMfa(sup, '/admin/system/config/flag-requests', { key: 'deposits.enabled', enabled: false, reason: 'Pause new deposits during the incident', idempotencyKey: idem() }).expect(201)).body.request;
    expect(req).toMatchObject({ kind: 'feature_flag', status: 'pending' });
    await postMfa(sup, '/admin/system/config/flag-requests', { key: 'deposits.enabled', enabled: true, reason: 'Already on, nothing to do', idempotencyKey: idem() }).expect(409);
    expect((await publicStatus()).components.find((c: { key: string }) => c.key === 'deposits').status).toBe('operational');
    await postMfa(comp, `/admin/system/requests/${req.id}/decision`, { decision: 'approve', reason: 'Agreed: pause new deposits' }).expect(200);
    expect((await publicStatus()).components.find((c: { key: string }) => c.key === 'deposits').status).toBe('paused');
    const audit = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'system.flag.changed', targetId: 'deposits.enabled' }, orderBy: { seq: 'desc' } });
    expect(audit.metadata).toMatchObject({ from: true, to: false });
    const back = (await postMfa(sup, '/admin/system/config/flag-requests', { key: 'deposits.enabled', enabled: true, reason: 'Incident over, resume deposits', idempotencyKey: idem() }).expect(201)).body.request;
    await postMfa(comp, `/admin/system/requests/${back.id}/decision`, { decision: 'approve', reason: 'Confirmed resolved' }).expect(200);
    expect((await publicStatus()).components.find((c: { key: string }) => c.key === 'deposits').status).toBe('operational');
  });

  it('incidents: open, update and resolve (reason + 2FA, idempotent, audited) and the public page shows them', async () => {
    const key = idem();
    const body = { title: 'Delayed deposits', summary: 'Some deposits are credited late.', impact: 'minor', components: ['deposits'], message: 'We are investigating.', reason: 'Deposits lag behind the chain', idempotencyKey: key };
    await postMfa(support, '/admin/system/config/incidents', body).expect(403);
    await post(comp, '/admin/system/config/incidents', { ...body, mfaCode: '000000' }).expect(401);
    await postMfa(comp, '/admin/system/config/incidents', { ...body, components: ['nope'] }).expect(400);
    const created = (await postMfa(comp, '/admin/system/config/incidents', body).expect(201)).body;
    expect(created.incident).toMatchObject({ title: 'Delayed deposits', status: 'investigating', impact: 'minor', components: ['deposits'] });
    expect(created.incident.reference).toMatch(/^INC-\d+$/);
    const replay = (await postMfa(comp, '/admin/system/config/incidents', body).expect(201)).body;
    expect(replay).toMatchObject({ replayed: true, incident: { id: created.incident.id } });
    expect((await publicStatus()).incidents.active.map((i: { id: string }) => i.id)).toContain(created.incident.id);
    const updated = (await postMfa(sup, `/admin/system/config/incidents/${created.incident.id}/updates`, { status: 'monitoring', message: 'A fix is rolling out.', reason: 'Fix deployed, watching' }).expect(200)).body;
    expect(updated.incident.status).toBe('monitoring');
    expect(updated.incident.updates).toHaveLength(2);
    const resolved = (await postMfa(sup, `/admin/system/config/incidents/${created.incident.id}/updates`, { status: 'resolved', message: 'Resolved.', reason: 'Confirmed by the chain watcher' }).expect(200)).body;
    expect(resolved.incident).toMatchObject({ status: 'resolved' });
    expect(resolved.incident.resolvedAt).toEqual(expect.any(String));
    await postMfa(sup, `/admin/system/config/incidents/${created.incident.id}/updates`, { status: 'monitoring', message: 'Too late.', reason: 'Updating a resolved one' }).expect(409);
    const pub = await publicStatus();
    expect(pub.incidents.active.map((i: { id: string }) => i.id)).not.toContain(created.incident.id);
    expect(pub.incidents.recent.map((i: { id: string }) => i.id)).toContain(created.incident.id);
    const actions = (await t.prisma.auditLog.findMany({ where: { targetType: 'platform_incident', targetId: created.incident.id }, orderBy: { seq: 'asc' } })).map((a) => a.action);
    expect(actions).toEqual(['platform.incident.created', 'platform.incident.updated', 'platform.incident.resolved']);
    await postMfa(sup, '/admin/system/config/incidents/00000000-0000-4000-8000-000000000000/updates', { status: 'monitoring', message: 'Nothing here.', reason: 'Unknown incident' }).expect(404);
  });

  it('the whole audit chain still verifies after everything above', async () => {
    const res = await t.app.get(AuditService).verify();
    expect(res.ok).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
describe('no other module writes system_settings or platform_incidents', () => {
  it('only the public-status module (and its tests) touches those tables', () => {
    const root = join(__dirname, '..', 'src');
    const offenders: string[] = [];
    const visit = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) visit(p);
        else if (/\.ts$/.test(name) && !/\.spec\.ts$/.test(name) && !p.includes(`${join('modules', 'public-status')}`)) {
          const src = readFileSync(p, 'utf8');
          if (/\.(systemSetting|platformIncident)\s*\.\s*(create|createMany|update|updateMany|upsert|delete|deleteMany)\b/.test(src) || /(INSERT INTO|UPDATE|DELETE FROM)\s+"?(system_settings|platform_incidents)\b/i.test(src))
            offenders.push(p.replace(root, 'src'));
        }
      }
    };
    visit(root);
    expect(offenders).toEqual([]);
  });
});
