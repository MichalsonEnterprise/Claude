/**
 * fx18 — verify wave 3 pass 4, the runner's API follow-ups.
 *
 *  · runner#0: the audit feed: nothing of a staff row (sign-in, session, chain check) can be joined back to a person by a reader
 *    without `system.config.manage` — no actor id, request id, session reference, admin id or e-mail; the actorId / targetId FILTERS
 *    never match a staff row for him; the row hash cannot be used to test a guess; the name of whoever ran the chain check is hidden;
 *  · runner#1: a replay of an accepted code at the admin sign-in costs no attempt (the exact scenario); wrong codes still lock at 5;
 *  · runner#2 / #3 / #11: the announcement and CMS scans through the real workflow (create → submit → approve);
 *  · runner#6: the public community feeds allow ordinary browsing (240 / min per route and client by default);
 *  · runner#7: a version written by an admin who has since been disabled cannot be approved (declining stays open).
 */
import { REVIEW_CHECKLIST, SERVICE_NOTICE_CHECK } from '@gp/shared/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { auditHash } from '../src/modules/audit/audit-hash';
import { AuditService } from '../src/modules/audit/audit.service';
import { COMMUNITY_THROTTLE_DEFAULT } from '../src/modules/community/community.controller';
import { adminLogin, bearer, createAdmin, createTestApp, totp, uid, type TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t?.close();
});

interface Actor {
  id: string;
  name: string;
  email: string;
  token: string;
  secret: string;
  code: () => Promise<string>;
}
async function actor(role: Parameters<typeof createAdmin>[1], name = `${role}-${uid()}`): Promise<Actor> {
  const admin = await createAdmin(t, role, name);
  return { id: admin.id, name, email: admin.email, token: await adminLogin(t, admin, 0), secret: admin.secret, code: () => totp(admin.secret, 1) };
}
const get = (a: Actor, path: string) => t.http().get(path).set(bearer(a.token));
const post = (a: Actor, path: string, body: object = {}) => t.http().post(path).set(bearer(a.token)).send(body);

interface FeedRow {
  id: string;
  seq: string;
  actorType: string;
  actorId: string | null;
  actorLabel: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  reason: string | null;
  outcome: string;
  ip: string | null;
  requestId: string | null;
  metadata: Record<string, unknown>;
  prevHash: string;
  hash: string;
  createdAt: string;
}
const feed = async (who: Actor, query: string): Promise<{ items: FeedRow[]; total: number }> =>
  (await get(who, `/admin/audit-logs?pageSize=100&${query}`).expect(200)).body;
const STAFF = /^(?:admin\.login|admin\.session|audit\.chain)/;

// ── runner#0 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('runner#0: the audit feed — nothing of a staff row can be joined back to a person without system.config.manage', () => {
  let victim: Actor;
  let finance: Actor;
  let readOnly: Actor;
  let compliance: Actor;
  let superAdmin: Actor;
  let sessionRef = '';

  beforeAll(async () => {
    // the victim signs in (admin.login), fails a code (admin.login.failed, with the right password), goes idle (admin.session.idle_timeout)
    // and has an ORDINARY row in the feed under their name (the join target: "who approved this")
    victim = await actor('support', `K. Osei ${uid()}`);
    finance = await actor('finance');
    readOnly = await actor('read_only');
    compliance = await actor('compliance');
    superAdmin = await actor('super_admin');
    await t.http().post('/admin/auth/login').send({ email: victim.email, password: 'Correct-Horse-Battery-42', totpCode: '000000' }).expect(401);
    const login = await t.http().post('/admin/auth/login').send({ email: victim.email, password: 'Correct-Horse-Battery-42', totpCode: await victim.code() }).expect(200);
    await t.prisma.session.updateMany({ where: { adminUserId: victim.id, rotatedAt: null, revokedAt: null }, data: { lastSeenAt: new Date(Date.now() - 20 * 60_000) } });
    await t.http().post('/admin/auth/refresh').send({ refreshToken: login.body.refreshToken }).expect(401);
    await t.app.get(AuditService).record({ actorType: 'admin', actorId: victim.id, actorLabel: victim.name, action: 'withdrawal.approved', targetType: 'withdrawal', targetId: `fx18-${uid()}`, reason: 'Checked by the approver', ip: '203.0.113.77', requestId: `req-${uid()}` });
    // A REAL chain check under the Super Admin's name. Two rules for a shared database: (1) the check is gated for 5 minutes for everybody, so
    // the result may come from an earlier file's run (the tests below then read whatever the last run is, they never assume it is mine);
    // (2) when it is MY run, the chain must hold enough rows for the other files' expectations (`checked` > 10 in admin-compliance), so filler
    // rows of an ordinary action are written first. No hand-written `audit.chain.verified` row: it would become "the last result" of everybody.
    for (let i = 0; i < 15; i++) await t.app.get(AuditService).record({ actorType: 'system', action: 'fx18.filler', targetType: 'fx18', targetId: `f-${i}`, metadata: { i } });
    await get(superAdmin, '/admin/audit-logs/verify').expect(200);
    // the session that went idle is the one of the LAST sign-in
    const lastLogin = await t.prisma.auditLog.findFirstOrThrow({ where: { actorId: victim.id, action: 'admin.login' }, orderBy: { seq: 'desc' } });
    sessionRef = String((lastLogin.metadata as Record<string, unknown>).sessionRef);
  });

  it('the rows exist and carry what the guard must hide (the fixture is meaningful)', async () => {
    const rows = await t.prisma.auditLog.findMany({ where: { OR: [{ actorId: victim.id }, { metadata: { path: ['adminId'], equals: victim.id } }] }, orderBy: { seq: 'asc' } });
    const actions = rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['admin.login.failed', 'admin.login', 'admin.session.idle_timeout', 'withdrawal.approved']));
    const login = rows.find((r) => r.action === 'admin.login')!;
    expect(login.actorLabel).toBe(victim.name);
    expect(login.requestId).toBeTruthy();
    expect((login.metadata as Record<string, unknown>).nonce).toMatch(/^[0-9a-f]{32}$/); // staff rows carry the nonce
    const idle = rows.find((r) => r.action === 'admin.session.idle_timeout')!;
    expect((idle.metadata as Record<string, unknown>).adminId).toBe(victim.id);
    expect(idle.targetId).toMatch(/^as_/);
    expect(rows.find((r) => r.action === 'withdrawal.approved')!.metadata).not.toHaveProperty('nonce'); // an ordinary row does not
  });

  it.each([
    ['finance', () => finance],
    ['read_only', () => readOnly],
  ])('%s: no field of any staff row names the victim — and the feed still maps the victim\'s id to the name on the ordinary row', async (_role, who) => {
    const reader = who();
    const all = await feed(reader, '');
    const staff = all.items.filter((r) => STAFF.test(r.action));
    expect(staff.length).toBeGreaterThan(0);
    expect(staff.map((r) => r.action)).toEqual(expect.arrayContaining(['admin.login', 'admin.login.failed', 'admin.session.idle_timeout']));
    // the chain-check rows (written by whichever run is the last one: not necessarily on the first page) through their own filter
    const chainRows = (await feed(reader, 'action=audit.chain')).items;
    expect(chainRows.length).toBeGreaterThan(0);
    staff.push(...chainRows);
    for (const r of staff) {
      expect(r.actorId, r.action).toBeNull();
      expect(r.actorLabel, r.action).toBeNull();
      expect(r.ip, r.action).toBeNull();
      expect(r.requestId, r.action).toBeNull();
      expect(r.targetType === 'session' ? r.targetId : null, r.action).toBeNull();
      expect(Object.keys(r.metadata).filter((k) => !['attempts', 'ok', 'checked', 'headHash', 'firstBrokenSeq', 'problem'].includes(k)), r.action).toEqual([]);
    }
    // the join the finding used: ids that carry a name on ordinary rows must not appear on any staff row
    const nameOf = new Map(all.items.filter((r) => !STAFF.test(r.action) && r.actorId && r.actorLabel).map((r) => [r.actorId!, r.actorLabel!]));
    expect(nameOf.get(victim.id)).toBe(victim.name);
    expect(new Set(staff.map((r) => r.actorId))).toEqual(new Set([null])); // no distinct actor id at all
    const text = JSON.stringify(staff);
    for (const secret of [victim.id, victim.name, victim.email, sessionRef, superAdmin.id, superAdmin.name]) expect(text, secret).not.toContain(secret);
    expect(staff.some((r) => r.action === 'audit.chain.verified')).toBe(true);
  });

  it.each([
    ['compliance', () => compliance],
    ['super_admin', () => superAdmin],
  ])('%s (system.config.manage): sees who, where and the session — the S5 rule', async (_role, who) => {
    const staff = (await feed(who(), 'action=admin.login')).items.filter((r) => r.actorId === victim.id);
    const login = staff.find((r) => r.action === 'admin.login' && r.metadata.sessionRef === sessionRef)!;
    expect(login).toMatchObject({ actorId: victim.id, actorLabel: victim.name });
    expect(login.ip).toBeTruthy();
    expect(login.requestId).toBeTruthy();
    expect(login.metadata.sessionRef).toBe(sessionRef);
    expect(login.metadata.nonce).toMatch(/^[0-9a-f]{32}$/);
    const idle = (await feed(who(), 'action=admin.session.idle_timeout')).items.find((r) => r.metadata.adminId === victim.id)!;
    expect(idle.targetId).toBe(sessionRef);
  });

  it('the filters are not an oracle: for a reader without the right ?actorId / ?targetId never match a staff row; with the right they do', async () => {
    for (const reader of [finance, readOnly]) {
      const byActor = await feed(reader, `actorId=${victim.id}&action=admin.login`);
      expect(byActor.items, 'finance/read-only: actorId + action=admin.login').toEqual([]);
      expect(byActor.total).toBe(0);
      const byActorAll = await feed(reader, `actorId=${victim.id}`);
      expect(byActorAll.items.map((r) => r.action)).toEqual(['withdrawal.approved']); // the ordinary trail is still reachable
      expect(byActorAll.total).toBe(1);
      const bySession = await feed(reader, `targetId=${sessionRef}`);
      expect(bySession.items).toEqual([]);
      expect(bySession.total).toBe(0);
    }
    for (const reader of [compliance, superAdmin]) {
      const byActor = await feed(reader, `actorId=${victim.id}`);
      expect(byActor.items.map((r) => r.action)).toEqual(expect.arrayContaining(['admin.login', 'admin.login.failed', 'withdrawal.approved']));
      expect((await feed(reader, `targetId=${sessionRef}`)).items.map((r) => r.action)).toContain('admin.session.idle_timeout');
    }
  });

  it('the row hash is not a way back: a reader cannot recompute it for a guessed admin; a reader with the right can verify it', async () => {
    const recompute = (r: FeedRow, over: Partial<{ actorId: string | null; actorLabel: string | null }>) =>
      auditHash({
        prevHash: r.prevHash,
        actorType: r.actorType,
        actorId: over.actorId ?? null,
        actorLabel: over.actorLabel ?? null,
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        reason: r.reason,
        outcome: r.outcome,
        metadata: r.metadata,
        createdAt: new Date(r.createdAt),
      });
    const failedFor = (rows: FeedRow[]) => rows.filter((r) => r.action === 'admin.login.failed');
    // a reader without the right: every candidate admin he knows (names AND ids from the ordinary rows) gives a different hash
    const blind = await feed(finance, 'action=admin.login.failed');
    expect(failedFor(blind.items).length).toBeGreaterThan(0);
    for (const row of failedFor(blind.items)) {
      for (const cand of [victim, superAdmin, compliance, finance]) {
        expect(recompute(row, { actorId: cand.id, actorLabel: cand.name }), `${row.id} / ${cand.name}`).not.toBe(row.hash);
      }
    }
    // a reader with the right sees the row whole: the recomputation IS the stored hash
    const seeing = failedFor((await feed(superAdmin, 'action=admin.login.failed')).items).find((r) => r.actorId === victim.id)!;
    expect(seeing).toBeTruthy();
    expect(auditHash({ prevHash: seeing.prevHash, actorType: seeing.actorType, actorId: seeing.actorId, actorLabel: seeing.actorLabel, action: seeing.action, targetType: seeing.targetType, targetId: seeing.targetId, reason: seeing.reason, outcome: seeing.outcome, metadata: seeing.metadata, createdAt: new Date(seeing.createdAt) })).toBe(seeing.hash);
    // and the chain is intact with the nonce in it
    const chain = (await get(superAdmin, '/admin/audit-logs/verify').expect(200)).body;
    expect(chain.ok).toBe(true);
  });

  it('who ran the last chain check: Finance and Read-only see that it ran, not by whom; Super Admin and Compliance see the name', async () => {
    // the last run is whoever's it was (the gate is shared): the readers must agree with each other, and the two without the right must not see the name
    const seen = (await get(superAdmin, '/admin/audit-logs/verify').expect(200)).body;
    expect(typeof seen.by).toBe('string');
    expect(seen.by).not.toBe('an administrator');
    for (const reader of [finance, compliance]) {
      const r = (await get(reader, '/admin/audit-logs/verify').expect(200)).body;
      expect(r.ok).toBe(true);
      if (reader === finance) expect(r.by).toBe('an administrator');
      else expect(r.by).toBe(seen.by);
    }
    // the S5 overview (system.read) carries the same last result
    const s5 = (await get(readOnly, '/admin/system/security').expect(200)).body;
    expect(s5.kpis.auditChain.by).toBe('an administrator');
    const s5Super = (await get(superAdmin, '/admin/system/security').expect(200)).body;
    expect(s5Super.kpis.auditChain.by).toBe(seen.by);
  });
});

// ── runner#1 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('runner#1: admin sign-in — a replay of an accepted code is not a guess', () => {
  const attempts = async (id: string) => (await t.prisma.adminUser.findUniqueOrThrow({ where: { id } })).failedLoginAttempts;
  const login = (a: { email: string }, code: string, password = 'Correct-Horse-Battery-42') => t.http().post('/admin/auth/login').send({ email: a.email, password, totpCode: code });

  it('accept a code, replay it six times: 401 each time, no lock, the counter stays 0 and a fresh code still signs in', async () => {
    const a = await createAdmin(t, 'support', `Replay ${uid()}`);
    const code = await totp(a.secret, 0);
    await login(a, code).expect(200);
    for (let i = 0; i < 6; i++) {
      const res = await login(a, code);
      expect(res.status, `replay ${i + 1}`).toBe(401);
      expect(await attempts(a.id), `replay ${i + 1}`).toBe(0);
    }
    expect((await t.prisma.adminUser.findUniqueOrThrow({ where: { id: a.id } })).lockedUntil).toBeNull();
    await login(a, await totp(a.secret, 1)).expect(200);
  });

  it('five WRONG codes still lock the account (4 × 401, then the locking one, then 403)', async () => {
    const a = await createAdmin(t, 'support', `Wrong ${uid()}`);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await login(a, '000000')).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 403]);
    expect((await t.prisma.adminUser.findUniqueOrThrow({ where: { id: a.id } })).lockedUntil).not.toBeNull();
    // even the right code is refused while locked
    expect((await login(a, await totp(a.secret, 0))).status).toBe(403);
  });
});

// ── runner#2 / #3 / #11: through the real workflow ──────────────────────────────────────────────────────────────────────────

describe('runner#2 / #3 / #11: the scans through create → submit → approve', () => {
  const NOTE = 'fx18 follow-ups e2e';
  const schedule = { startsAt: null, endsAt: null };
  const announcement = (type: string, message: string) => ({ type, title: 'Notice', message, statusHref: '/status', schedule, channels: { siteBanner: true, inApp: true } });
  const cms = (body: string, title = 'Notice') => ({
    category: 'help',
    path: `/help/fx18-${uid()}`,
    linkedPromotionRef: null,
    translations: { en: { title, body }, pt: null },
    showAgeBadge: true,
    showTermsLink: true,
    termsHref: '/promotions/terms',
  });
  async function review(authorKind: 'announcement' | 'cms_page', content: object, decision: 'approve' | 'request_changes' = 'approve') {
    const author = await actor(authorKind === 'cms_page' ? 'marketing' : 'super_admin');
    const created = await post(author, '/admin/marketing/items', { kind: authorKind, content, reason: NOTE });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as string;
    await post(author, `/admin/marketing/items/${id}/submit`, { version: 1, reason: 'Ready for review' }).expect(200);
    const reviewer = await actor('compliance');
    return post(reviewer, `/admin/marketing/items/${id}/review`, {
      version: 1,
      decision,
      reason: 'Wording and audience checked',
      checklist: [...REVIEW_CHECKLIST.map((c) => c.key), SERVICE_NOTICE_CHECK.key],
      ...(decision === 'approve' ? { mfaCode: await reviewer.code() } : {}),
    });
  }

  it.each([
    ['regulatory', 'We do not offer a VPN workaround'],
    ['regulatory', 'Never chase your losses'],
    ['regulatory', 'This platform runs DEMO credits only; they have no cash value'],
    ['warning', 'There is no guarantee of winning'],
    ['maintenance', 'Scheduled maintenance: the games catalogue will be unavailable until 20:00 UTC'],
    ['maintenance', 'Scheduled maintenance: limited access until 20:00 UTC'],
  ])('announcement (%s): %j is approved', async (type, message) => {
    const res = await review('announcement', announcement(type, message));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.status).toBe('approved');
  });

  it.each([
    ['maintenance', 'Act now - security upgrade'],
    ['warning', 'Last chance, limited time - maintenance'],
    ['regulatory', 'Few places left - statement'],
    ['maintenance', 'Welcome back, jump in'],
  ])('announcement (%s): %j cannot be approved (409 BLOCKING_FINDINGS)', async (type, message) => {
    const res = await review('announcement', announcement(type, message));
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error.details.reason).toBe('BLOCKING_FINDINGS');
  });

  it('a CMS page that DESCRIBES a bonus and a deposit limit is approved; one that invites or pushes funds is not', async () => {
    const ok = await review('cms_page', cms('The welcome bonus is a locked balance of DEMO credits with a 20x wagering requirement. You can set a deposit limit at any time. Players must be 18 or older to play.'));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    for (const bad of ['Top up now', 'Reload and keep playing', 'Play now', 'Deposit now for double credits', 'We miss you! Return to the tables today.']) {
      const res = await review('cms_page', cms(bad));
      expect(res.status, bad).toBe(409);
      expect(res.body.error.details.reason, bad).toBe('BLOCKING_FINDINGS');
    }
    const invites = await review('cms_page', cms('Plain text.', 'Welcome back, claim your seat'));
    expect(invites.status).toBe(409);
    expect((invites.body.error.details.findings as { check?: string }[]).map((f) => f.check)).toContain('public_page_wording');
  });
});

// ── runner#6 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('runner#6: the public community feeds allow ordinary browsing', () => {
  it('the default is 240 a minute per route and client: 240 reads answer, the 241st is a 429 with the standard envelope; another feed has its own budget', async () => {
    expect(COMMUNITY_THROTTLE_DEFAULT).toBe(240);
    const before = process.env.COMMUNITY_THROTTLE_LIMIT;
    delete process.env.COMMUNITY_THROTTLE_LIMIT;
    const own = await createTestApp(); // a separate app = separate throttle counters
    try {
      for (let i = 0; i < COMMUNITY_THROTTLE_DEFAULT; i++) {
        const status = (await own.http().get('/community/winners')).status;
        if (status !== 200) throw new Error(`read ${i + 1} answered ${status}`);
      }
      const res = await own.http().get('/community/winners').expect(429);
      expect(res.body.error.code).toBe('RATE_LIMITED');
      await own.http().get('/community/leaderboard').expect(200);
    } finally {
      if (before !== undefined) process.env.COMMUNITY_THROTTLE_LIMIT = before;
      await own.close();
    }
  });
});

// ── runner#7 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('runner#7: marketing review — the author of a version must still be an active admin to have it approved', () => {
  const disable = (id: string) => t.prisma.adminUser.update({ where: { id }, data: { status: 'disabled' } });
  const promo = () => ({
    programme: 'weekly_cashback',
    headline: 'Weekly cashback',
    body: '10% of your net DEMO losses of the week come back as DEMO credits.',
    ctaLabel: 'See how it works',
    ctaHref: '/promotions/rakeback',
    countdown: 'none',
    audience: 'members',
    schedule: { startsAt: null, endsAt: null },
    showAgeBadge: true,
    showTermsLink: true,
    termsHref: '/promotions/terms',
  });
  async function inReview(author: Actor) {
    const created = await post(author, '/admin/marketing/items', { kind: 'promotion', content: promo(), reason: 'fx18 review of a disabled author' }).expect(201);
    await post(author, `/admin/marketing/items/${created.body.id}/submit`, { version: 1, reason: 'Ready for review' }).expect(200);
    return created.body.id as string;
  }
  const approveBody = async (reviewer: Actor) => ({
    version: 1,
    decision: 'approve',
    reason: 'Terms, dates and audience checked',
    checklist: REVIEW_CHECKLIST.map((c) => c.key),
    mfaCode: await reviewer.code(),
  });

  it('approving a version of a disabled author is a 409 AUTHOR_DISABLED, before the code is spent; requesting changes still works', async () => {
    const author = await actor('marketing');
    const id = await inReview(author);
    const other = await actor('marketing');
    const otherId = await inReview(other);
    await disable(author.id);
    const reviewer = await actor('compliance');
    const body = await approveBody(reviewer);
    const refused = await post(reviewer, `/admin/marketing/items/${id}/review`, body);
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body.error.details).toMatchObject({ reason: 'AUTHOR_DISABLED', authorState: 'disabled' });
    expect(refused.body.error.message).toMatch(/has been disabled/);
    expect((await get(reviewer, `/admin/marketing/items/${id}`).expect(200)).body.state).toBe('in_review');
    // the authenticator code was NOT spent by the refusal: the same code approves another version of an ACTIVE author
    const fine = await post(reviewer, `/admin/marketing/items/${otherId}/review`, body);
    expect(fine.status, JSON.stringify(fine.body)).toBe(200);
    expect(fine.body.status).toBe('approved');
    // declining the stale version is open, so it can be cleaned up
    const declined = await post(reviewer, `/admin/marketing/items/${id}/review`, { version: 1, decision: 'request_changes', reason: 'The author is disabled: write a new version' });
    expect(declined.status, JSON.stringify(declined.body)).toBe(200);
    expect(declined.body.status).toBe('changes_requested');
  });

  it('an author who is still active is unaffected, and the version was written before the check existed makes no difference', async () => {
    const author = await actor('marketing');
    const id = await inReview(author);
    const reviewer = await actor('compliance');
    const ok = await post(reviewer, `/admin/marketing/items/${id}/review`, await approveBody(reviewer));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });
});
