/**
 * fx19 — verify wave 4 security#0 / #1 / #5 / #6: what a `users.read` holder may see about a PERSON, and what a search may match.
 *
 *  · security#0: AML alert data (amlAlerts, amlOpenAlerts, amlRiskLevel) only with aml.read (null otherwise, never 0 / []), the free
 *    text of a restriction (reason, liftReason) only with users.restrict / aml.read / rg.read; ONE helper behind the list, the detail
 *    and the audit feed;
 *  · security#1: the e-mail is never matched by a substring; a holder of users.pii.read matches it by EXACT lower-case equality and
 *    every such search writes one `user.pii.search` audit row (the number of hits, never the searched text); the route is throttled;
 *  · security#5: the reason of an audit row about a person (`user.pii.revealed`) is hidden from a reader without users.pii.read;
 *  · security#6: handle and public id stay searchable by everybody (they are on the row).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { adminLogin, bearer, createAdmin, createTestApp, newPlayer, totp, uid, type TestApp, type TestPlayer } from './helpers';

let t: TestApp;
type Role = 'finance' | 'support' | 'read_only' | 'compliance' | 'super_admin';
const ROLES: Role[] = ['finance', 'support', 'read_only', 'compliance', 'super_admin'];
const tokens = {} as Record<Role, string>;
const secrets = {} as Record<Role, { id: string; secret: string }>;
let marketingToken: string;
let player: TestPlayer;
let email: string;
let publicId: string;
const RESTRICTION_TEXT = `FX19SECRET restriction reason ${uid()}`;
const LIFT_TEXT = `FX19SECRET lift reason ${uid()}`;
const PII_REASON = `FX19PII player phoned: ${uid()} wants account closed`;
let alertId: string;

const get = (role: Role | 'marketing', path: string) => t.http().get(path).set(bearer(role === 'marketing' ? marketingToken : tokens[role]));
const users = (role: Role, q: string) => get(role, `/admin/users?q=${encodeURIComponent(q)}`);
const piiSearchRows = () => t.prisma.auditLog.findMany({ where: { action: 'user.pii.search' }, orderBy: { seq: 'asc' } });

beforeAll(async () => {
  t = await createTestApp();
  for (const role of ROLES) {
    const admin = await createAdmin(t, role, `fx19 ${role}`);
    secrets[role] = { id: admin.id, secret: admin.secret };
    tokens[role] = await adminLogin(t, admin, 0);
  }
  marketingToken = await adminLogin(t, await createAdmin(t, 'marketing', 'fx19 marketing'), 0);
  player = await newPlayer(t);
  const row = await t.prisma.user.findUniqueOrThrow({ where: { id: player.userId } });
  email = row.email!;
  publicId = row.publicId;
  const alert = await t.prisma.amlAlert.create({ data: { userId: player.userId, riskLevel: 'medium', rule: 'fx19_probe', status: 'open', details: {} } });
  alertId = alert.id;
  await t.prisma.userRestriction.create({
    data: { userId: player.userId, type: 'gaming_blocked', reason: RESTRICTION_TEXT, appliedByAdminId: secrets.compliance.id, liftedAt: new Date(), liftedByAdminId: secrets.compliance.id, liftReason: LIFT_TEXT },
  });
  await t.prisma.userRestriction.create({ data: { userId: player.userId, type: 'deposits_blocked', reason: RESTRICTION_TEXT, appliedByAdminId: secrets.compliance.id } });
  // one explicit, audited reveal by Compliance: the audit row carries a free-text reason about a named player
  const reveal = await t
    .http()
    .post(`/admin/users/${player.userId}/pii/reveal`)
    .set(bearer(tokens.compliance))
    .send({ field: 'email', reason: PII_REASON, mfaCode: await totp(secrets.compliance.secret, 1) })
    .expect(200);
  expect(reveal.body.value).toBe(email);
}, 120_000);

afterAll(async () => {
  await t.prisma.amlAlert.update({ where: { id: alertId }, data: { status: 'dismissed' } }).catch(() => undefined);
  await t?.close();
});

describe('security#0: AML data and restriction text follow the narrower permission', () => {
  it('the list: amlOpenAlerts and amlRiskLevel are null without aml.read, the real values with it', async () => {
    const expected: Record<Role, { open: number | null; risk: string | null }> = {
      finance: { open: null, risk: null },
      support: { open: null, risk: null },
      read_only: { open: 1, risk: 'medium' },
      compliance: { open: 1, risk: 'medium' },
      super_admin: { open: 1, risk: 'medium' },
    };
    for (const role of ROLES) {
      const res = await users(role, player.handle).expect(200);
      const row = (res.body.items as { id: string; amlOpenAlerts: number | null; amlRiskLevel: string | null }[]).find((u) => u.id === player.userId);
      expect(row, role).toBeDefined();
      expect({ open: row!.amlOpenAlerts, risk: row!.amlRiskLevel }, role).toEqual(expected[role]);
      expect(JSON.stringify(res.body), role).not.toContain('fx19_probe');
    }
  });

  it('the detail: amlAlerts is null without aml.read; restriction text needs users.restrict, aml.read or rg.read', async () => {
    for (const role of ROLES) {
      const res = await get(role, `/admin/users/${player.userId}`).expect(200);
      const hasAml = ['read_only', 'compliance', 'super_admin'].includes(role);
      if (hasAml) {
        expect((res.body.amlAlerts as { rule: string }[]).map((a) => a.rule), role).toContain('fx19_probe');
      } else {
        expect(res.body.amlAlerts, role).toBeNull();
        expect(JSON.stringify(res.body), role).not.toContain('fx19_probe');
      }
      // Finance holds none of users.restrict / aml.read / rg.read; Support (rg.read), the auditor (aml.read, rg.read), Compliance and Super Admin hold one
      const seesText = role !== 'finance';
      const rs = res.body.restrictions as { type: string; reason: string | null; liftReason: string | null }[];
      expect(rs.length, role).toBeGreaterThanOrEqual(2);
      for (const r of rs) {
        expect(r.reason, `${role} ${r.type}`).toBe(seesText ? RESTRICTION_TEXT : null);
      }
      expect(rs.find((r) => r.type === 'gaming_blocked')!.liftReason, role).toBe(seesText ? LIFT_TEXT : null);
      if (!seesText) {
        expect(JSON.stringify(res.body), role).not.toContain('FX19SECRET');
        // the structure is still there: the type, who and when are not free text
        expect(rs.map((r) => r.type).sort(), role).toEqual(['deposits_blocked', 'gaming_blocked']);
      }
    }
  });

  it('a role without users.read gets 403 on both routes (Marketing)', async () => {
    await get('marketing', '/admin/users').expect(403);
    await get('marketing', `/admin/users/${player.userId}`).expect(403);
  });
});

describe('security#1: the e-mail is never matched by a substring and an exact search is audited', () => {
  it('without users.pii.read: the full address, a substring and the local part all find nothing, and nothing is written', async () => {
    const before = (await piiSearchRows()).length;
    for (const role of ['finance', 'support', 'read_only'] as Role[]) {
      for (const q of [email, email.slice(1, 12), email.split('@')[0]!, `${email.split('@')[0]!.slice(2)}@ex`, email.toUpperCase()]) {
        const res = await users(role, q).expect(200);
        const ids = (res.body.items as { id: string }[]).map((u) => u.id);
        expect(ids, `${role} q=${q.length > 3 ? q.slice(0, 3) + '…' : q}`).not.toContain(player.userId);
        // the response never carries the address (masked only)
        expect(JSON.stringify(res.body), role).not.toContain(email);
      }
    }
    expect((await piiSearchRows()).length).toBe(before); // a search that could not match an address writes nothing
  });

  it('with users.pii.read: EXACT lower-case equality finds the player, a substring and a prefix do not, and each address search writes one audit row', async () => {
    for (const role of ['compliance', 'super_admin'] as Role[]) {
      const before = (await piiSearchRows()).length;
      const exact = await users(role, email).expect(200);
      expect((exact.body.items as { id: string }[]).map((u) => u.id), role).toContain(player.userId);
      expect(exact.body.total, role).toBe(1);
      // the same address with capital letters is the same address (the column is lower case)
      const shouting = await users(role, email.toUpperCase()).expect(200);
      expect(shouting.body.total, role).toBe(1);
      // the probes of the verifier: a fragment of an address returns nothing
      for (const q of [`${email.split('@')[0]!.slice(2)}@ex`, email.slice(0, -4), `x${email}`]) {
        const res = await users(role, q).expect(200);
        expect((res.body.items as { id: string }[]).map((u) => u.id), `${role} ${q}`).not.toContain(player.userId);
      }
      const rows = (await piiSearchRows()).slice(before);
      expect(rows, role).toHaveLength(5); // exact, upper case and three fragments: every search WITH an address shape is one row
      expect(rows[0]).toMatchObject({ actorType: 'admin', actorId: secrets[role].id, targetType: null, targetId: null, reason: null });
      expect(rows[0]!.metadata).toMatchObject({ field: 'email', hits: 1 });
      expect(rows[1]!.metadata).toMatchObject({ hits: 1 });
      expect(rows[2]!.metadata).toMatchObject({ hits: 0 });
      // the row never carries the searched text, in any field
      for (const r of rows) {
        const text = JSON.stringify(r, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
        expect(text).not.toContain(email);
        expect(text).not.toContain(email.split('@')[0]!);
        expect(Object.keys(r.metadata as object).sort()).toEqual(['field', 'hits']);
      }
    }
  });

  it('a search without an "@" never touches the e-mail column and writes no row, whatever the role (handle / public id / name only)', async () => {
    const before = (await piiSearchRows()).length;
    for (const role of ROLES) {
      const byHandle = await users(role, player.handle.slice(0, 6)).expect(200);
      expect((byHandle.body.items as { id: string }[]).map((u) => u.id), role).toContain(player.userId);
      const withAt = await users(role, `@${player.handle}`).expect(200);
      expect((withAt.body.items as { id: string }[]).map((u) => u.id), `${role} @handle`).toContain(player.userId);
      const byPublicId = await users(role, publicId).expect(200);
      expect((byPublicId.body.items as { id: string }[]).map((u) => u.id), role).toContain(player.userId);
      // the public id is matched by equality: a fragment of it finds nothing
      const fragment = await users(role, publicId.slice(0, 4)).expect(200);
      expect((fragment.body.items as { id: string }[]).map((u) => u.id), role).not.toContain(player.userId);
    }
    expect((await piiSearchRows()).length).toBe(before);
  });

  it('the audit feed shows the search row to an audit reader with the count only, and a restricted reader sees no text about it', async () => {
    const feed = await get('read_only', '/admin/audit-logs?action=user.pii.search&pageSize=50').expect(200);
    const rows = feed.body.items as { action: string; metadata: Record<string, unknown>; reason: string | null; targetId: string | null }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.action === 'user.pii.search' && typeof r.metadata.hits === 'number' && r.reason === null && r.targetId === null)).toBe(true);
    expect(JSON.stringify(feed.body)).not.toContain(email);
  });
});

describe('security#5: the audit feed hides the free text of a row about a person', () => {
  const reasonOf = (role: Role) => get(role, `/admin/audit-logs?action=user.pii.revealed&targetId=${player.userId}&pageSize=10`);

  it('Finance and the auditor (audit.read, no users.pii.read) get the row with the reason nulled; Compliance and Super Admin read it', async () => {
    for (const role of ['finance', 'read_only'] as Role[]) {
      const res = await reasonOf(role).expect(200);
      const items = res.body.items as { reason: string | null; targetId: string; action: string }[];
      expect(items.length, role).toBeGreaterThanOrEqual(1);
      expect(items[0]!.action).toBe('user.pii.revealed');
      expect(items[0]!.reason, role).toBeNull();
      expect(items[0]!.targetId).toBe(player.userId); // the fact that it happened stays
      expect(JSON.stringify(res.body), role).not.toContain('FX19PII');
    }
    for (const role of ['compliance', 'super_admin'] as Role[]) {
      const res = await reasonOf(role).expect(200);
      expect((res.body.items as { reason: string | null }[])[0]!.reason, role).toBe(PII_REASON);
    }
  });

  it('Support cannot read the audit feed at all (no audit.read)', async () => {
    await get('support', '/admin/audit-logs?pageSize=5').expect(403);
  });
});

describe('security#1: the search is throttled like the admin refresh route', () => {
  it('beyond 3 × ADMIN_LOGIN_THROTTLE_LIMIT searches a minute the route answers 429', async () => {
    const saved = process.env.ADMIN_LOGIN_THROTTLE_LIMIT;
    process.env.ADMIN_LOGIN_THROTTLE_LIMIT = '1'; // read at request time → 3 per minute and IP
    const own = await createTestApp(); // own throttler storage: the other tests of this file are not counted
    try {
      const admin = await createAdmin(own, 'compliance', 'fx19 throttle');
      const token = await adminLogin(own, admin, 0); // the sign-in route shares the env limit: the first sign-in of the minute passes
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await own.http().get('/admin/users?q=throttle').set(bearer(token))).status);
      expect(codes).toEqual([200, 200, 200, 429, 429]);
    } finally {
      if (saved === undefined) delete process.env.ADMIN_LOGIN_THROTTLE_LIMIT;
      else process.env.ADMIN_LOGIN_THROTTLE_LIMIT = saved;
      await own.close();
    }
  });
});
