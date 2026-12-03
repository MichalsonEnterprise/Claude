/**
 * fx23 — re-verification (API skeptic, major): the four-eyes inbox and the request detail returned the free text an agent wrote about a
 * PLAYER (the reason of a restriction, the decision sentence, the category) to every role that may read users — Finance included —
 * although the audit feed and the user detail already keep that text for `users.restrict` / `aml.read` / `rg.read` / `users.pii.read`.
 *
 * One definition (`canReadPersonRequestText`, user-visibility.ts), per role:
 *  · Finance (users.read only): sees THAT a request exists, its type, who asked and who may decide — `requestReason` / `requestCategory`
 *    / `decisionReason` are `null` with `textHidden: true`, the payload has no free-text key, the decision trail rows have no reason;
 *  · Compliance (users.restrict + aml.read + users.pii.read), Support (rg.read) and the Read-only auditor (aml.read, rg.read) see the text,
 *    exactly as they see it in the audit feed;
 *  · a request that is NOT about a person (a circuit-breaker request) keeps its reason for every reader that may read it.
 */
import { ROLE_PERMISSIONS, type AdminRole } from '@gp/shared/enums';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { canReadPersonRequestText } from '../src/modules/admin/user-visibility';
import { adminLogin, bearer, createAdmin, createTestApp, newPlayer, totp, uid, type TestApp } from './helpers';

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

const REASON = `Chargeback ring suspected ${uid()}`;
const CATEGORY = 'Confidential: AML escalation';
const DECISION = `Approved after review of the exposure ${uid()}`;

type InboxRow = {
  id: string;
  requestReason: string | null;
  requestCategory: string | null;
  decisionReason: string | null;
  textHidden: boolean;
  payload: Record<string, unknown>;
  summary: string;
};
const inboxRow = async (a: Actor, view: string, id: string) => {
  const items = (await get(a, `/admin/approvals/inbox?view=${view}`).expect(200)).body.items as InboxRow[];
  return items.find((i) => i.id === id);
};

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t?.close();
});

describe('fx23: the free text of a request about a player follows the audit feed rule', () => {
  it('the helper agrees with the role table: only Finance holds users.read without any of the four rights', () => {
    const roles = Object.keys(ROLE_PERMISSIONS) as AdminRole[];
    const readsUsers = roles.filter((r) => ROLE_PERMISSIONS[r].includes('users.read'));
    const blind = readsUsers.filter((r) => !canReadPersonRequestText({ permissions: ROLE_PERMISSIONS[r] }));
    expect(blind).toEqual(['finance']);
  });

  it('inbox + detail + decided row, per role', async () => {
    const requester = await actor('compliance', 'C. Text Requester');
    const player = await newPlayer(t);
    const req = await post(requester, `/admin/users/${player.userId}/restrictions`, {
      type: 'account_suspended',
      reason: REASON,
      reasonCategory: CATEGORY,
      mfaCode: await requester.code(),
    }).expect(201);
    const approvalId = req.body.approval.id as string;

    const finance = await actor('finance', 'F. Text Reader');
    const support = await actor('support', 'S. Text Reader');
    const auditor = await actor('read_only', 'R. Text Reader');
    const superAdmin = await actor('super_admin', 'SA. Text Approver');

    // Finance: the row is there (users.read), the sentence about the player is not
    const f = await inboxRow(finance, 'open', approvalId);
    expect(f, 'Finance still sees THAT the request exists').toBeDefined();
    expect(f).toMatchObject({ requestReason: null, requestCategory: null, decisionReason: null, textHidden: true });
    expect(f?.summary).toMatch(/@/); // type + handle stay: that a restriction is pending is not the secret
    expect(JSON.stringify(f)).not.toContain(REASON);
    expect(JSON.stringify(f)).not.toContain(CATEGORY);
    expect(f?.payload).not.toHaveProperty('reasonCategory');
    expect(f?.payload).toMatchObject({ type: 'account_suspended' });

    const fDetail = (await get(finance, `/admin/approvals/${approvalId}`).expect(200)).body as InboxRow & {
      auditTrail: { action: string; reason: string | null }[];
    };
    expect(fDetail).toMatchObject({ requestReason: null, requestCategory: null, textHidden: true });
    expect(JSON.stringify(fDetail)).not.toContain(REASON);
    expect(JSON.stringify(fDetail)).not.toContain(CATEGORY);
    expect(fDetail.auditTrail.length).toBeGreaterThan(0);
    expect(fDetail.auditTrail.every((r) => r.reason === null)).toBe(true);

    // the older list route (GET /admin/approvals, withdrawals.read) follows the same rule
    const list = (await get(finance, '/admin/approvals').expect(200)).body as (InboxRow & { requestedBy: string })[];
    const fListed = list.find((i) => i.id === approvalId);
    expect(fListed, 'Finance sees the row in the list route too').toBeDefined();
    expect(fListed).toMatchObject({ requestReason: null, decisionReason: null, textHidden: true });
    expect(fListed?.payload).not.toHaveProperty('reasonCategory');
    expect(JSON.stringify(list)).not.toContain(REASON);
    // a role with withdrawals.read that holds a restriction-family right (Compliance, Super Admin) still reads it there
    const compliance = await actor('compliance', 'C. Text List Reader');
    expect(ROLE_PERMISSIONS.compliance).toContain('withdrawals.read');
    const cListed = ((await get(compliance, '/admin/approvals').expect(200)).body as InboxRow[]).find((i) => i.id === approvalId);
    expect(cListed).toMatchObject({ requestReason: REASON, textHidden: false });

    // the others read it (the audit feed already lets them: same rule)
    for (const who of [requester, support, auditor, superAdmin]) {
      const row = await inboxRow(who, 'open', approvalId);
      expect(row, who.name).toMatchObject({ requestReason: REASON, requestCategory: CATEGORY, textHidden: false });
      const detail = (await get(who, `/admin/approvals/${approvalId}`).expect(200)).body as InboxRow & {
        auditTrail: { reason: string | null }[];
      };
      expect(detail.requestReason, who.name).toBe(REASON);
      expect(detail.auditTrail.some((r) => r.reason === REASON), who.name).toBe(true);
    }

    // a decision: the sentence of the decider is hidden from Finance in the "decided today" view and the detail too
    await post(superAdmin, `/admin/approvals/${approvalId}/approve`, { reason: DECISION, mfaCode: await superAdmin.code() }).expect(200);
    const decided = await inboxRow(finance, 'decided_today', approvalId);
    expect(decided, 'Finance sees the decided row').toBeDefined();
    expect(decided).toMatchObject({ requestReason: null, decisionReason: null, textHidden: true });
    const decidedDetail = (await get(finance, `/admin/approvals/${approvalId}`).expect(200)).body;
    expect(JSON.stringify(decidedDetail)).not.toContain(DECISION);
    expect(JSON.stringify(decidedDetail)).not.toContain(REASON);
    const forSupport = await inboxRow(support, 'decided_today', approvalId);
    expect(forSupport?.decisionReason).toBe(DECISION);
  });

  it('the category field (free text) leaves the audit feed too, and the per-record KYC history needs kyc.read / kyc.review', async () => {
    const requester = await actor('compliance', 'C. Category Requester');
    const player = await newPlayer(t);
    const category = `Cat ${uid()} internal`;
    await post(requester, `/admin/users/${player.userId}/restrictions`, {
      type: 'account_suspended',
      reason: 'Second reason, fx23 feed check',
      reasonCategory: category,
      mfaCode: await requester.code(),
    }).expect(201);
    const finance = await actor('finance', 'F. Category Reader');
    const feedFor = async (a: Actor) =>
      JSON.stringify((await get(a, `/admin/audit-logs?targetId=${player.userId}&pageSize=50`).expect(200)).body);
    expect(await feedFor(finance)).not.toContain(category);
    expect(await feedFor(requester)).toContain(category);

    const detail = async (a: Actor) => (await get(a, `/admin/users/${player.userId}`).expect(200)).body as { kyc: unknown[] | null; kycLevel: string };
    const f = await detail(finance);
    expect(ROLE_PERMISSIONS.finance).not.toContain('kyc.read');
    expect(f.kyc).toBeNull(); // not yours to see ...
    expect(f.kycLevel).toBeDefined(); // ... but the level stays with users.read
    const support = await actor('support', 'S. Category Reader');
    expect(Array.isArray((await detail(support)).kyc)).toBe(true); // `[]` = none on record; Support holds kyc.read
    expect(Array.isArray((await detail(requester)).kyc)).toBe(true);
  });

  it('a request that is not about a person keeps its reason for a Finance reader', async () => {
    await t.prisma.adminApproval.updateMany({
      where: { targetType: 'feature_flag', targetId: 'pool.entries.enabled', status: 'pending' },
      data: { status: 'expired' },
    });
    const requester = await actor('finance', 'F. Breaker Text Requester');
    const created = await post(requester, '/admin/pool/circuit-breaker', {
      action: 'pause_new_entries',
      reason: 'fx23 breaker drill: oracle incident',
      reasonCategory: 'Oracle / VRF incident',
      mfaCode: await requester.code(),
    }).expect(201);
    const reader = await actor('finance', 'F. Breaker Text Reader');
    const row = await inboxRow(reader, 'open', created.body.approvalId as string);
    expect(row).toMatchObject({ requestReason: 'fx23 breaker drill: oracle incident', textHidden: false });
    // leave nothing pending for the next file
    const approver = await actor('compliance', 'C. Breaker Text Decliner');
    await post(approver, `/admin/pool/circuit-breaker/${created.body.approvalId}/decision`, {
      decision: 'decline',
      reason: 'fx23: drill finished',
      mfaCode: await approver.code(),
    }).expect(200);
  });
});
