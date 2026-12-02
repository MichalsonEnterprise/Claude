/**
 * fx22 (wave-4 fix round): the WEB halves of fx19's API changes, as far as the node-only unit environment can prove them (static markup
 * + pure helpers + source scans). Finding ids refer to docs/reports-p1-interfaces-verify-all.json. What needs a browser and a real
 * role (Finance / Support signed in against the API) runs in `e2e/fx22-admin-roles.spec.ts`.
 *
 *   security#0   a role without aml.read / users.restrict / aml.read / rg.read sees "Needs aml.read" and "Reason hidden for your role",
 *                never a blank, a zero, an empty pair of quotes or an error
 *   security#1   the player search says what it matches; a part of an e-mail address is never presented as searchable
 *   security#5   a hidden free-text reason on a row about a player is a labelled dash ("Needs a narrower permission")
 *   security#6   the register and the user RG tab no longer call the GP- id "pseudonymous"
 *   security#9   no Acknowledge button for a role that cannot acknowledge; the typed 403 names the permissions
 *   security#2 / power#5   a typed 409 (BLOCKING_FINDINGS at approval, WINDOW_PAST) is a DEFINITE refusal with its reason, not "we did not get an answer"
 *   power#8      the chain console says that approving a retry runs the broadcaster inline, not that it is "handed back"
 *   security#4   the marketing forms keep the honest limit of the automatic check next to the plain-text rule
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ADMIN_ROLES, PERMISSIONS, ROLE_PERMISSIONS } from '@gp/shared/enums';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ role: 'finance', permissions: [] as string[] }));
const nav = vi.hoisted(() => ({ pathname: '/admin/users', search: '' }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useParams: () => ({ id: 'user-1' }),
  redirect: () => undefined,
}));
vi.mock('@/components/admin-a/session', () => ({
  ADMIN_WARNING_SECONDS: 120,
  useAdminSession: () => ({
    status: 'signed_in',
    admin: { id: 'adm-1', name: 'Test Admin', email: 't@example.test', roles: [session.role], permissions: session.permissions, isDemo: true },
    idleDeadline: null,
    can: (p: string) => session.permissions.includes(p),
    canAny: (ps: readonly string[]) => ps.some((p) => session.permissions.includes(p)),
  }),
}));

import { adminKeys } from '@/components/admin-a/hooks';
import { ACK_NOT_ALLOWED_NOTE, AlertsPage, ackPermissionsFor, mayAcknowledge } from '@/components/admin-a/alerts';
import { AUDIT_DASH_NOTE, AuditEntry, NEEDS_NARROWER_PERMISSION, ReasonCell, isPlayerRow } from '@/components/admin-a/audit';
import { actionErrorMessage } from '@/components/admin-a/four-eyes';
import { AmlRiskCell, NeedsPermission, QuotedReason, REASON_HIDDEN_LABEL, amlVisible } from '@/components/admin-a/primitives';
import { UserSummaryTab } from '@/components/admin-a/user-detail';
import { UserRestrictionsTab } from '@/components/admin-a/user-restrictions';
import { SEARCH_HELP, SEARCH_HELP_WITH_EMAIL, SEARCH_PLACEHOLDER, SEARCH_PLACEHOLDER_WITH_EMAIL, UsersListPage, emailSearchNote } from '@/components/admin-a/users-list';
import { adminBKeys } from '@/lib/api/admin-b';
import {
  OUTCOME_UNKNOWN_MESSAGE,
  adminWriteErrorMessage,
  adminWriteErrorToast,
  isTypedConflict,
  typedConflictMessage,
  writeOutcomeUnknown,
} from '@/components/admin-b/reason-logic';
import { RETRY_INLINE_NOTE } from '@/components/admin/blockchain/change-requests';
import { PLAIN_TEXT_LIMIT, PLAIN_TEXT_NOTICE, PLAIN_TEXT_RULE, PlainTextRuleNote } from '@/components/admin/marketing/forms';
import type { AdminAlerts, AdminUserDetail, AdminUserRow, AuditRow } from '@/lib/api/admin-a';
import { ApiRequestError, isOutcomeUnknown } from '@/lib/api/client';

const SRC = join(import.meta.dirname, '../src');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ');

type Seed = [readonly unknown[], unknown];
function render(ui: React.ReactElement, data: Seed[] = []): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, retryOnMount: false } } });
  for (const [key, value] of data) qc.setQueryData(key, value);
  qc.setQueryData(adminBKeys.me(), { id: 'adm-1', email: 't@example.test', name: 'Test Admin', roles: [session.role], permissions: session.permissions });
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}
const as = (role: keyof typeof ROLE_PERMISSIONS) => {
  session.role = role;
  session.permissions = [...ROLE_PERMISSIONS[role]];
};

beforeEach(() => {
  as('finance');
  nav.pathname = '/admin/users';
  nav.search = '';
});

// ── fixtures ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const row = (over: Partial<AdminUserRow> = {}): AdminUserRow => ({
  id: 'user-1',
  publicId: 'GP-D00021',
  handle: 'nova.k',
  emailMasked: 'n•••@example.com',
  country: 'PT',
  kycLevel: 'level_1',
  vipTier: 'bronze',
  status: 'active',
  onboarded: true,
  restrictions: [],
  createdAt: '2026-11-01T10:00:00.000Z',
  lastLoginAt: '2026-12-01T09:00:00.000Z',
  totalBalance: '12.50',
  isDemo: true,
  amlOpenAlerts: 1,
  amlRiskLevel: 'medium',
  ...over,
});
const page = (items: AdminUserRow[]) => ({ items, page: 1, pageSize: 20, total: items.length, totalPages: 1 });
const USERS_KEY = adminKeys.users({ page: 1, pageSize: 20 });
const detail = (over: Partial<AdminUserDetail> = {}): AdminUserDetail =>
  ({
    id: 'user-1',
    publicId: 'GP-D00021',
    handle: 'nova.k',
    emailMasked: 'n•••@example.com',
    status: 'active',
    country: 'PT',
    kycLevel: 'level_1',
    vip: { tier: 'bronze', level: 1 },
    twoFactorEnabled: false,
    onboardedAt: '2026-11-01T10:00:00.000Z',
    balances: { currency: 'USDT', available: '0', locked: '0', pending: '0', owed: '0', total: '0', breakdown: { lockedWithdrawals: '0', lockedEntries: '0', lockedEntriesByRound: [] } },
    activeSessions: 0,
    restrictions: [
      { id: 'r1', type: 'gaming_blocked', reason: 'SECRETREASON player lost chasing losses', appliedAt: '2026-11-20T10:00:00.000Z', liftedAt: null, liftReason: null },
      { id: 'r2', type: 'withdrawals_frozen', reason: 'SECRETOLD earlier note', appliedAt: '2026-11-01T10:00:00.000Z', liftedAt: '2026-11-05T10:00:00.000Z', liftReason: 'SECRETLIFT cleared' },
    ],
    kyc: [],
    amlAlerts: [{ id: 'a1', riskLevel: 'medium', rule: 'destination_history', status: 'open', createdAt: '2026-11-25T10:00:00.000Z' }],
    recentTransactions: [],
    isDemo: true,
    ...over,
  }) as unknown as AdminUserDetail;
/** What the API sends a role without the narrower rights (fx19): null, never 0 / [] / the text. */
const hidden = (): AdminUserDetail =>
  detail({
    amlAlerts: null,
    restrictions: [
      { id: 'r1', type: 'gaming_blocked', reason: null, appliedAt: '2026-11-20T10:00:00.000Z', liftedAt: null, liftReason: null },
      { id: 'r2', type: 'withdrawals_frozen', reason: null, appliedAt: '2026-11-01T10:00:00.000Z', liftedAt: '2026-11-05T10:00:00.000Z', liftReason: null },
    ],
  });

const ApiErr = (status: number, code: string, message: string, details?: Record<string, unknown>) =>
  new ApiRequestError(status, '/admin/x', message, code, 'req-1', undefined, details);

// ── security#0 · what a role without aml.read / users.restrict / rg.read sees ────────────────────────────────────────────────

describe('security#0 — a hidden field says so; it is never a blank, a zero or the text', () => {
  it('amlVisible: the role needs aml.read AND the API must not have sent null', () => {
    expect(amlVisible(true, 0)).toBe(true);
    expect(amlVisible(true, 3)).toBe(true);
    expect(amlVisible(true, undefined)).toBe(true); // an older API that sends nothing: the role decides
    expect(amlVisible(true, null)).toBe(false);
    expect(amlVisible(false, 2)).toBe(false); // data the API should not have sent is not shown either
  });

  it('AmlRiskCell: "Needs aml.read" where hidden, the chip where visible, "No open alerts" only for a role that may know', () => {
    const hiddenHtml = render(<AmlRiskCell level={null} openAlerts={null} canReadAml={false} />);
    expect(text(hiddenHtml)).toContain('Needs aml.read');
    expect(text(hiddenHtml)).not.toContain('No open alerts');
    expect(render(<AmlRiskCell level="medium" openAlerts={1} canReadAml />)).toContain('medium');
    expect(text(render(<AmlRiskCell level={null} openAlerts={0} canReadAml />))).toContain('No open alerts');
    // a role without the right never sees a value, even if the API sent one
    expect(text(render(<AmlRiskCell level="high" openAlerts={4} canReadAml={false} />))).not.toContain('high');
  });

  it('the user list as Finance: every row says Needs aml.read, no row says "No open alerts"', () => {
    as('finance');
    expect(session.permissions).not.toContain('aml.read');
    const html = render(<UsersListPage />, [
      [USERS_KEY, page([row({ amlOpenAlerts: null, amlRiskLevel: null }), row({ id: 'user-2', publicId: 'GP-D00022', handle: 'orbit', amlOpenAlerts: null, amlRiskLevel: null })])],
      [adminKeys.userStats, { totalUsers: 2, activeUsers30d: 1, kycVerified: 1, newUsers30d: 0, restrictedAccounts: 0, nonActiveAccounts: 0, generatedAt: '2026-12-01T10:00:00.000Z' }],
    ]);
    const t = text(html);
    expect((t.match(/Needs aml\.read/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(t).not.toContain('No open alerts');
    expect(t).toContain('@nova.k');
  });

  it('the user list as Compliance (aml.read): the risk chip is shown', () => {
    as('compliance');
    expect(session.permissions).toContain('aml.read');
    const html = render(<UsersListPage />, [
      [USERS_KEY, page([row({ amlOpenAlerts: 1, amlRiskLevel: 'medium' }), row({ id: 'user-2', publicId: 'GP-D00022', handle: 'orbit', amlOpenAlerts: 0, amlRiskLevel: null })])],
      [adminKeys.userStats, { totalUsers: 2, activeUsers30d: 1, kycVerified: 1, newUsers30d: 0, restrictedAccounts: 0, nonActiveAccounts: 0, generatedAt: '2026-12-01T10:00:00.000Z' }],
    ]);
    const t = text(html);
    expect(t).not.toContain('Needs aml.read');
    expect(t).toContain('medium');
    expect(t).toContain('No open alerts');
  });

  it('QuotedReason: the text in quotes, or "Reason hidden for your role" — never an empty pair of quotes', () => {
    expect(render(<QuotedReason reason="Chasing losses" />)).toContain('Chasing losses');
    const h = render(<QuotedReason reason={null} />);
    expect(text(h)).toContain(REASON_HIDDEN_LABEL);
    expect(text(h)).toContain('users.restrict, aml.read or rg.read');
    expect(h).not.toContain('“”');
  });

  it('the Summary tab as Finance: no text of the restriction, "Reason hidden for your role", and AML says Needs aml.read — not "Nothing open"', () => {
    as('finance');
    const html = render(<UserSummaryTab />, [[adminKeys.user('user-1'), hidden()]]);
    const t = text(html);
    expect(t).toContain(REASON_HIDDEN_LABEL);
    expect(t).not.toContain('SECRETREASON');
    expect(t).toContain('Needs aml.read');
    expect(t).toContain('AML alerts are not shown to your role');
    expect(t).not.toContain('Nothing open for this player');
    expect(html).not.toContain('destination_history');
  });

  it('the Summary tab as Compliance: the reason and the AML alert are shown', () => {
    as('compliance');
    const html = render(<UserSummaryTab />, [[adminKeys.user('user-1'), detail()]]);
    const t = text(html);
    expect(t).toContain('SECRETREASON player lost chasing losses');
    expect(t).toContain('destination_history');
    expect(t).not.toContain(REASON_HIDDEN_LABEL);
    expect(t).not.toContain('AML alerts are not shown to your role');
  });

  it('a hidden AML list does not read as "none": an empty list for a role with the right still says "Nothing open"', () => {
    as('compliance');
    const t = text(render(<UserSummaryTab />, [[adminKeys.user('user-1'), detail({ amlAlerts: [], restrictions: [] })]]));
    expect(t).toContain('Nothing open for this player');
  });

  it('the Restrictions tab as Finance: reasons and lift reasons are hidden in the active list AND in the history', () => {
    as('finance');
    const html = render(<UserRestrictionsTab />, [[adminKeys.user('user-1'), hidden()]]);
    const t = text(html);
    expect((t.match(new RegExp(REASON_HIDDEN_LABEL, 'g')) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(t).not.toContain('SECRET');
    expect(t).not.toContain('“—”');
  });

  it('the Restrictions tab as Support (rg.read): the reasons are shown', () => {
    as('support');
    expect(session.permissions).toContain('rg.read');
    const t = text(render(<UserRestrictionsTab />, [[adminKeys.user('user-1'), detail()]]));
    expect(t).toContain('SECRETREASON');
    expect(t).toContain('SECRETLIFT');
  });

  it('NeedsPermission names the permission in words and for screen readers', () => {
    const h = render(<NeedsPermission permission="aml.read" what="AML risk" />);
    expect(text(h)).toContain('Needs aml.read');
    expect(h).toContain('title="AML risk: needs the aml.read permission"');
    expect(h).toContain('sr-only');
  });
});

// ── security#1 · what the search matches ─────────────────────────────────────────────────────────────────────────────────────

describe('security#1 — the player search says what it matches and never offers a part of an e-mail', () => {
  it('the placeholder and the help follow the personal-data right', () => {
    as('finance');
    expect(session.permissions).not.toContain('users.pii.read');
    const without = render(<UsersListPage />, [[USERS_KEY, page([row()])]]);
    expect(without).toContain(`placeholder="${SEARCH_PLACEHOLDER}"`);
    expect(text(without)).toContain(SEARCH_HELP);
    expect(without).not.toContain(SEARCH_PLACEHOLDER_WITH_EMAIL);
    as('compliance');
    expect(session.permissions).toContain('users.pii.read');
    const withRight = render(<UsersListPage />, [[USERS_KEY, page([row()])]]);
    expect(withRight).toContain(`placeholder="${SEARCH_PLACEHOLDER_WITH_EMAIL}"`);
    expect(text(withRight)).toContain(SEARCH_HELP_WITH_EMAIL);
  });

  it('the wording: "Handle, user id" / "Handle, user id or exact e-mail"; the help says exact and logged', () => {
    expect(SEARCH_PLACEHOLDER).toBe('Handle, user id');
    expect(SEARCH_PLACEHOLDER_WITH_EMAIL).toBe('Handle, user id or exact e-mail');
    expect(SEARCH_HELP_WITH_EMAIL).toMatch(/typed in full/);
    expect(SEARCH_HELP_WITH_EMAIL).toMatch(/exact match/);
    expect(SEARCH_HELP_WITH_EMAIL).toMatch(/A part of an address finds nothing/);
    expect(SEARCH_HELP).toMatch(/E-mail addresses are not searched with your role/);
  });

  it('emailSearchNote: nothing for a handle or a GP- id; the right sentence for each address case', () => {
    expect(emailSearchNote('nova', false)).toBeNull();
    expect(emailSearchNote('GP-D00021', true)).toBeNull();
    expect(emailSearchNote('@nova', true)).toBeNull(); // a leading @ is a handle
    // no right: any term with an @ finds nothing — say so
    expect(emailSearchNote('nova.k@example.com', false)).toMatch(/not searched with your role/);
    expect(emailSearchNote('nova.k@ex', false)).toMatch(/not searched with your role/);
    // with the right: a part of an address finds nothing; a complete one is an exact, logged search
    expect(emailSearchNote('nova.k@ex', true)).toMatch(/not a complete address/);
    expect(emailSearchNote('nova.k@', true)).toMatch(/not a complete address/);
    expect(emailSearchNote('nova.k@example.com', true)).toMatch(/Exact e-mail match.*audit log/);
  });
});

// ── security#5 / #6 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const auditRow = (over: Partial<AuditRow> = {}): AuditRow => ({
  id: 'au-1',
  seq: '85',
  actorType: 'admin',
  actorId: 'adm-9',
  actorLabel: 'O. Compliance',
  action: 'user.pii.revealed',
  targetType: 'user',
  targetId: 'user-1',
  reason: null,
  outcome: 'success',
  ip: null,
  requestId: null,
  metadata: {},
  prevHash: 'a'.repeat(64),
  hash: 'b'.repeat(64),
  createdAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

describe('security#5 — the audit feed marks a hidden free-text reason on a row about a player', () => {
  it('isPlayerRow: a user target, or one of the families whose reason is free text about a player', () => {
    expect(isPlayerRow({ targetType: 'user', action: 'user.pii.revealed' })).toBe(true);
    expect(isPlayerRow({ targetType: null, action: 'kyc.decided' })).toBe(true);
    expect(isPlayerRow({ targetType: 'approval', action: 'approval.requested' })).toBe(true);
    expect(isPlayerRow({ targetType: 'alert', action: 'admin.alert.acknowledged' })).toBe(false);
  });

  it('a null reason on a player row is a labelled dash that says "Needs a narrower permission"', () => {
    const h = render(<ReasonCell r={auditRow()} />);
    expect(h).toContain('data-testid="audit-dash-narrower"');
    expect(text(h)).toContain(NEEDS_NARROWER_PERMISSION);
    expect(h).toContain('—');
    expect(h).not.toMatch(/undefined|null|error/i);
  });

  it('a null reason on another row keeps the plain dash; a reason is printed', () => {
    const plain = render(<ReasonCell r={auditRow({ targetType: 'alert', action: 'admin.alert.acknowledged' })} />);
    expect(plain).not.toContain('audit-dash-narrower');
    expect(text(plain)).toContain('not recorded, or not shown to your role');
    expect(render(<ReasonCell r={auditRow({ reason: 'ticket 41' })} />)).toContain('ticket 41');
  });

  it('the feed row and its note carry the same words', () => {
    const entry = render(<AuditEntry r={auditRow()} />);
    expect(text(entry)).toContain(NEEDS_NARROWER_PERMISSION);
    expect(AUDIT_DASH_NOTE).toContain(NEEDS_NARROWER_PERMISSION);
    // the first 60 characters are pinned by an older test; the note grew AFTER them
    expect(AUDIT_DASH_NOTE.startsWith('A dash means the field is empty or is not shown to your role')).toBe(true);
  });
});

describe('security#6 — the register and the RG tab do not call a GP- id anonymous', () => {
  it('no admin string says "pseudonymous"', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(join(SRC, dir))) {
        const rel = `${dir}/${f}`;
        if (statSync(join(SRC, rel)).isDirectory()) walk(rel);
        else if (/\.(tsx?|ts)$/.test(f) && /pseudonym/i.test(read(rel))) offenders.push(rel);
      }
    };
    for (const d of ['components/admin', 'components/admin-a', 'components/admin-b', 'app/admin']) walk(d);
    expect(offenders).toEqual([]);
  });

  it('the register says a GP- id stays linkable; the RG tab says the state is personal data', () => {
    const reg = read('components/admin/compliance/exclusions-page.tsx');
    expect(reg).toMatch(/stays linkable to the person/);
    expect(reg).toMatch(/not anonymous/);
    expect(read('components/admin-a/user-tabs.tsx')).toMatch(/is personal data about that person, not an anonymous\s+figure/);
  });
});

// ── security#9 · alerts ──────────────────────────────────────────────────────────────────────────────────────────────────────

const alerts = (canAck: Record<string, boolean | undefined>): AdminAlerts => ({
  items: Object.entries(canAck).map(([key, canAcknowledge]) => ({
    key,
    category: 'compliance' as const,
    severity: 'high' as const,
    title: `Alert ${key}`,
    body: 'body',
    href: null,
    permission: null,
    acknowledged: null,
    ...(canAcknowledge === undefined ? {} : { canAcknowledge }),
  })),
  counts: { total: Object.keys(canAck).length, unacknowledged: Object.keys(canAck).length, operations: 0, compliance: Object.keys(canAck).length },
  generatedAt: '2026-12-01T10:00:00.000Z',
});

describe('security#9 — Acknowledge is offered only to a role that can use it', () => {
  it('the fallback table mirrors the API (alertAckPermissions)', () => {
    expect(ackPermissionsFor('aml.open')).toEqual(['aml.note', 'aml.screen', 'aml.resolve']);
    expect(ackPermissionsFor('kyc.pending')).toEqual(['kyc.review']);
    expect(ackPermissionsFor('vrf.pending')).toEqual(['rounds.schedule', 'system.config.manage']);
    for (const k of ['ledger.reconciliation', 'withdrawals.failed24h', 'withdrawals.under_review', 'deposits.confirming'])
      expect(ackPermissionsFor(k)).toEqual(['withdrawals.approve', 'withdrawals.reject']);
    expect(ackPermissionsFor('service.redis')).toEqual(['system.config.manage']);
    for (const list of [ackPermissionsFor('aml.open'), ackPermissionsFor('kyc.pending'), ackPermissionsFor('x')]) for (const p of list) expect(PERMISSIONS).toContain(p);
  });

  it('mayAcknowledge: the API field wins; without it the role decides', () => {
    const canAny = (ps: readonly string[]) => ps.some((p) => ['aml.note'].includes(p));
    expect(mayAcknowledge({ key: 'kyc.pending', canAcknowledge: true }, canAny)).toBe(true);
    expect(mayAcknowledge({ key: 'aml.open', canAcknowledge: false }, canAny)).toBe(false);
    expect(mayAcknowledge({ key: 'aml.open' }, canAny)).toBe(true);
    expect(mayAcknowledge({ key: 'kyc.pending' }, canAny)).toBe(false);
  });

  it('the Read-only auditor and Marketing hold none of the acknowledge permissions (the matrix, not a guess)', () => {
    const all = new Set(['aml.open', 'kyc.pending', 'vrf.pending', 'ledger.reconciliation', 'jobs.disabled'].flatMap((k) => [...ackPermissionsFor(k)]));
    for (const role of ['read_only', 'marketing'] as const) {
      expect(ADMIN_ROLES).toContain(role);
      expect([...all].filter((p) => (ROLE_PERMISSIONS[role] as readonly string[]).includes(p)), role).toEqual([]);
    }
  });

  it('the page: a role the API says cannot acknowledge sees no button, only the note; one that can sees the button', () => {
    as('read_only');
    const data: Seed[] = [[adminKeys.alerts, alerts({ 'aml.open': false, 'kyc.pending': true })]];
    const h = render(<AlertsPage />, data);
    const items = h.split('data-testid="admin-alert"').slice(1);
    expect(items).toHaveLength(2);
    expect(items[0]).not.toContain('>Acknowledge<');
    expect(items[0]).toContain('data-testid="ack-not-allowed"');
    expect(text(items[0]!)).toContain(ACK_NOT_ALLOWED_NOTE);
    expect(items[1]).toContain('>Acknowledge<');
    expect(items[1]).not.toContain('ack-not-allowed');
  });

  it('an API that sends no canAcknowledge: Marketing (no permission) gets no button, Compliance does', () => {
    as('marketing');
    const data: Seed[] = [[adminKeys.alerts, alerts({ 'aml.open': undefined })]];
    expect(render(<AlertsPage />, data)).not.toContain('>Acknowledge<');
    as('compliance');
    expect(render(<AlertsPage />, data)).toContain('>Acknowledge<');
  });

  it('the typed 403 names the permissions that would do it', () => {
    const e = actionErrorMessage(
      ApiErr(403, 'FORBIDDEN', 'Your role can read this alert but not acknowledge it', { reason: 'ACK_NOT_ALLOWED', anyOfPermissions: ['aml.note', 'aml.screen'] }),
    );
    expect(e.message).toMatch(/can read this alert but not acknowledge it/);
    expect(e.message).toMatch(/acknowledging needs one of:/);
    expect(e.field).toBeUndefined();
    // a 403 without the typed reason keeps its old text
    expect(actionErrorMessage(ApiErr(403, 'FORBIDDEN', 'Nope')).message).toBe('Nope');
  });

  it('the page no longer promises an on-call rota (nothing in the code escalates)', () => {
    expect(read('components/admin-a/alerts.tsx')).not.toMatch(/on-call rota/);
    expect(text(render(<AlertsPage />, [[adminKeys.alerts, alerts({ x: true })]]))).toMatch(/does not escalate or notify anybody/);
  });
});

// ── security#2 / power#5 · typed 409s ────────────────────────────────────────────────────────────────────────────────────────

describe('security#2 / power#5 — a typed 409 is a definite refusal with its reason', () => {
  const blocking = ApiErr(409, 'CONFLICT', 'Contains a link or an e-mail address — reject this request and ask for a new one with plain text', { reason: 'BLOCKING_FINDINGS', field: 'message' });
  const windowPast = ApiErr(409, 'CONFLICT', 'The maintenance window already ended — ask for a new one', { reason: 'WINDOW_PAST' });
  const inFlight = ApiErr(409, 'CONFLICT', 'A request with this idempotency key is still being processed');

  it('the shared client still treats EVERY 409 CONFLICT as unknown — the admin helpers refine it', () => {
    expect(isOutcomeUnknown(blocking)).toBe(true); // the shared predicate (other owners' code) is unchanged
    expect(isTypedConflict(blocking)).toBe(true);
    expect(isTypedConflict(inFlight)).toBe(false);
    expect(writeOutcomeUnknown(blocking)).toBe(false);
    expect(writeOutcomeUnknown(windowPast)).toBe(false);
    expect(writeOutcomeUnknown(inFlight)).toBe(true); // a reason-less 409 may still be an earlier attempt in flight
    expect(writeOutcomeUnknown(ApiErr(500, 'INTERNAL', 'boom'))).toBe(true);
    expect(writeOutcomeUnknown(ApiErr(403, 'FORBIDDEN', 'no'))).toBe(false);
  });

  it('BLOCKING_FINDINGS at approval: the reason is on the dialog, "Not approved", nothing applied, request still open', () => {
    const m = adminWriteErrorMessage(blocking);
    expect(m).not.toContain(OUTCOME_UNKNOWN_MESSAGE);
    expect(m).toMatch(/^Not approved: Contains a link or an e-mail address/);
    expect(m).toMatch(/Nothing was applied and the request is still open\.$/);
    expect(typedConflictMessage(blocking)).toBe(m);
    // the same words in the inbox dialog (actionErrorMessage) and as a toast
    expect(actionErrorMessage(blocking).message).toContain('Not approved: Contains a link or an e-mail address');
    expect(actionErrorMessage(blocking).message).toContain('(ref req-1)');
    expect(adminWriteErrorToast(blocking)).toBe(m);
  });

  it('WINDOW_PAST: at REQUEST time nothing was sent; at approval the request can no longer be approved', () => {
    const atRequest = adminWriteErrorMessage(windowPast, { phase: 'request' });
    expect(atRequest).toBe('The maintenance window already ended — ask for a new one. Nothing was sent for approval — choose an end time in the future.');
    const atDecision = adminWriteErrorMessage(windowPast);
    expect(atDecision).toMatch(/Nothing was applied: this request can no longer be approved — reject it and ask for a new one\.$/);
    expect(atDecision).not.toContain(OUTCOME_UNKNOWN_MESSAGE);
  });

  it('other typed 409s keep the API sentence; the reason-less 409 keeps the old "we did not get an answer"', () => {
    const other = ApiErr(409, 'CONFLICT', 'A change request is already open for this game', { reason: 'OPEN_REQUEST' });
    expect(adminWriteErrorMessage(other)).toBe('A change request is already open for this game');
    expect(typedConflictMessage(other)).toBeNull();
    expect(adminWriteErrorMessage(inFlight)).toContain(OUTCOME_UNKNOWN_MESSAGE);
    expect(adminWriteErrorMessage(ApiErr(503, 'SERVICE_UNAVAILABLE', 'x'))).toContain(OUTCOME_UNKNOWN_MESSAGE);
  });

  it('every admin write path uses the refined predicate, not the shared one', () => {
    for (const f of ['components/admin-a/four-eyes.tsx', 'components/admin/compliance/cases-page.tsx', 'components/admin/marketing/workspace.tsx']) {
      expect(read(f), f).not.toMatch(/\bisOutcomeUnknown\b/);
      expect(read(f), f).toMatch(/writeOutcomeUnknown/);
    }
    expect(read('components/admin/games/status-page.tsx')).toMatch(/adminWriteErrorMessage\(err, \{ phase: 'request' \}\)/);
  });
});

// ── power#8 · chain console wording ──────────────────────────────────────────────────────────────────────────────────────────

describe('power#8 — the chain console says what approving a retry really does', () => {
  it('RETRY_INLINE_NOTE: inline, in the approver’s own request, signs and sends at that moment, nothing queued, nothing editable', () => {
    expect(RETRY_INLINE_NOTE).toMatch(/inside the approving admin’s own request/);
    expect(RETRY_INLINE_NOTE).toMatch(/signs and sends this transfer at that moment/);
    expect(RETRY_INLINE_NOTE).toMatch(/nothing is queued for later/);
    expect(RETRY_INLINE_NOTE).toMatch(/neither can be changed/);
  });

  it('no console string says the retry is "handed back" to the broadcaster', () => {
    for (const f of ['components/admin/blockchain/change-requests.tsx', 'components/admin/blockchain/failures-page.tsx', 'lib/api/admin-chain.ts']) {
      const src = read(f);
      expect(src, f).not.toMatch(/Hands this ONE withdrawal/);
      expect(src, f).not.toMatch(/hand ONE stuck withdrawal/);
      expect(src, f).not.toMatch(/handed to the broadcaster/);
    }
    expect(read('components/admin/blockchain/failures-page.tsx')).toMatch(/runs when the second admin\s+approves|runs when the second admin approves/);
    // the button label the e2e specs click is unchanged: it is still literally "run broadcaster once"
    expect(read('components/admin/blockchain/change-requests.tsx')).toMatch(/Approve — run broadcaster once/);
  });
});

// ── security#4 ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('security#4 — the plain-text rule keeps the honest limit of the automatic check next to it', () => {
  it('the visible sentence is exactly the two sentences', () => {
    expect(PLAIN_TEXT_RULE).toBe('Plain text only: no links, e-mail, wallet addresses, phone numbers or markup.');
    expect(PLAIN_TEXT_LIMIT).toBe('A reviewer reads every item; the automatic check is a first filter, not a guarantee.');
    expect(PLAIN_TEXT_NOTICE).toBe(
      'Plain text only: no links, e-mail, wallet addresses, phone numbers or markup. A reviewer reads every item; the automatic check is a first filter, not a guarantee.',
    );
  });

  it('it is printed above the marketing forms', () => {
    const h = render(<PlainTextRuleNote />);
    expect(text(h)).toContain(PLAIN_TEXT_NOTICE);
    expect(h).toContain('data-testid="plain-text-rule"');
  });
});

// ── PRO-08 · the 2FA lock ───────────────────────────────────────────────────────────────────────────────────────────────────

describe('PRO-08 — the shared reason dialog says until when a 2FA lock lasts', () => {
  it('STEP_UP_LOCKED: "Too many incorrect codes — sensitive actions are paused until HH:MM UTC."', () => {
    const locked = ApiErr(423, 'STEP_UP_LOCKED', 'Too many incorrect codes — try again later', { lockedUntil: '2026-12-02T19:45:00.000Z' });
    const m = adminWriteErrorMessage(locked);
    expect(m).toMatch(/^Too many incorrect codes — sensitive actions are paused until 19:45/);
    expect(m).not.toContain(OUTCOME_UNKNOWN_MESSAGE);
    expect(writeOutcomeUnknown(locked)).toBe(false);
    // without a time the sentence is still honest
    expect(adminWriteErrorMessage(ApiErr(423, 'STEP_UP_LOCKED', 'x'))).toBe('Too many incorrect codes — sensitive actions are paused for a while.');
  });
});

