/**
 * Admin › Compliance (ADM-C3…C7) and System (ADM-S4…S6): pure helpers, navigation / route resolution and the rendered
 * state matrix of every screen — loading, error (500 with retry, 403 without retry, offline), empty, populated, DEMO
 * rows, read-only roles and the four-eyes request cards. What the screens must NEVER offer is asserted on the rendered
 * buttons: nothing freezes an account, ends or shortens a self-exclusion, claims a clean sanctions result, changes
 * REAL_MONEY_ENABLED, edits a result / winner / balance, or shows a secret.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Permission, ROLE_PERMISSIONS } from '@gp/shared/enums';
import type {
  ApiSettingsResponse,
  CaseDetail,
  CaseRow,
  CasesResponse,
  ChangeRequestRow,
  CountryRow,
  ExclusionRow,
  ExclusionsResponse,
  GeoResponse,
  RgReportResponse,
  RgWeekBucket,
  SanctionsResponse,
  ScreeningRow,
  SecurityResponse,
  SystemConfigResponse,
} from '@gp/shared/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/admin/compliance/cases',
  useSearchParams: () => new URLSearchParams(),
  redirect: () => undefined,
}));

import { ADMIN_NAV, adminDestinations, resolveAdminNav } from '@/components/admin-a/nav-config';
import { COMPLIANCE_NAV } from '@/components/admin-b/nav';
import { CASE_VIEW_OPTIONS, CasesPage } from '@/components/admin/compliance/cases-page';
import { ExclusionsPage, EXCLUSION_VIEW_OPTIONS } from '@/components/admin/compliance/exclusions-page';
import {
  EXCLUSION_STATUS_TONE,
  ORIGIN_LABEL,
  REQUEST_STATUS_LABEL,
  REQUEST_STATUS_TONE,
  SCREENING_STATUS_TONE,
  ageLabel,
  barHeights,
  capabilities,
  exclusionTone,
  isoToUtcInput,
  niceCeil,
  num,
  pctOf,
  plural,
  requestNeeds,
  utcInputToIso,
} from '@/components/admin/compliance/format';
import {
  GEO_VIEW_OPTIONS,
  GeoPage,
  GeoPageView,
  TargetSummary,
  regionName,
} from '@/components/admin/compliance/geo-page';
import { RgReportsPage, GroupedBars } from '@/components/admin/compliance/rg-reports-page';
import { SANCTIONS_VIEW_OPTIONS, SanctionsPage } from '@/components/admin/compliance/sanctions-page';
import {
  ChangeRequestCard,
  DECIDED_REQUESTS_SHOWN,
  FOUR_EYES_NOTICE,
  FOUR_EYES_PERMIT_NOTICE,
  RequestList,
  RequestStatusPill,
} from '@/components/admin/compliance/shared';
import { ApiSettingsPage } from '@/components/admin/system/api-settings-page';
import { ConfigPage } from '@/components/admin/system/config-page';
import { SYSTEM_NAV, visibleSystemNav } from '@/components/admin/system/nav';
import { ChainCheckView, SecurityPage } from '@/components/admin/system/security-page';
import { adminBKeys } from '@/lib/api/admin-b';
import { admComplianceKeys as K } from '@/lib/api/admin-compliance';
import { ApiNetworkError, ApiRequestError } from '@/lib/api/client';

import { resolves } from './support/routes';

// ── fixtures ───────────────────────────────────────────────────────────────────────────────────

const NOW = '2026-12-01T10:00:00.000Z';

const request = (over: Partial<ChangeRequestRow> = {}): ChangeRequestRow => ({
  id: 'r1',
  ref: 'AR-1A2B3C',
  kind: 'geo_rule',
  status: 'pending',
  title: 'Restrict Portugal (PT)',
  target: { key: 'PT', label: 'Portugal', from: 'Permitted', to: 'Restricted' },
  requestedBy: 'K. Osei',
  requestedByMe: false,
  reason: 'The licence condition changed for this market',
  reasonCategory: 'Licence condition',
  createdAt: '2026-12-01T09:00:00.000Z',
  expiresAt: '2026-12-02T09:00:00.000Z',
  decidedBy: null,
  decisionReason: null,
  decidedAt: null,
  effect:
    'Approving adds a restricted-country rule. The server then blocks play, entries and new deposits for players there.',
  rollout: null,
  canDecide: true,
  cannotDecideBecause: null,
  ...over,
});

const caseRow = (over: Partial<CaseRow> = {}): CaseRow => ({
  id: 'case-1',
  reference: 'AML-7K2Q',
  riskLevel: 'high',
  score: 72,
  flags: [
    { key: 'velocity', label: 'Withdrawal velocity' },
    { key: 'account_age', label: 'Very new account' },
  ],
  status: 'open',
  user: { id: 'u-1', handle: 'nova_k', publicId: 'GP-41772' },
  subject: {
    type: 'withdrawal',
    reference: 'WD-88121',
    amount: '12500.000000',
    network: 'arbitrum',
    status: 'pending_review',
  },
  notes: 2,
  ageHours: 5,
  createdAt: '2026-12-01T05:00:00.000Z',
  resolvedAt: null,
  resolution: null,
  isDemo: true,
  ...over,
});

const RULES = [
  {
    key: 'velocity',
    label: 'Withdrawal velocity',
    description: 'Five or more withdrawal requests from the same player in 24 hours.',
  },
  {
    key: 'amount_threshold',
    label: 'Large withdrawal',
    description: 'The amount reaches the manual-review threshold (10,000.00 USDT).',
  },
];

const cases = (over: Partial<CasesResponse> = {}): CasesResponse => ({
  generatedAt: NOW,
  tippingOff: 'Do not tell the player.',
  kpis: { open: 4, escalated: 1, closed30d: 9, heldWithdrawals: 2, heldAmount: '15000.000000' },
  counts: { open: 4, escalated: 1, closed: 9, all: 14 },
  items: [caseRow(), caseRow({ id: 'case-2', reference: 'AML-3M9X', status: 'escalated', riskLevel: 'critical', score: 91, user: null, subject: null, flags: [] })],
  total: 2,
  page: 1,
  pageSize: 20,
  rules: RULES,
  ...over,
});

const caseDetail = (over: Partial<CaseDetail> = {}, row: Partial<CaseRow> = {}): CaseDetail => ({
  case: caseRow(row),
  checks: [
    { name: 'velocity', label: 'Withdrawal velocity', passed: false, detail: '6 requests in 24 hours' },
    { name: 'sanctions', label: 'Sanctions list proximity', passed: true, detail: null },
  ],
  decision: 'manual_review',
  provider: 'demo_list',
  player: {
    kycLevel: 'level_1',
    country: 'DE',
    accountAgeDays: 0,
    restrictions: [],
  },
  linked: [{ type: 'withdrawal', reference: 'WD-88121', amount: '12500.000000', address: `0x${'ab'.repeat(20)}` }],
  notes: [{ id: 'n1', admin: 'K. Osei', note: 'Spoke with finance; waiting for the source of funds.', createdAt: NOW }],
  trail: [{ seq: '412', action: 'aml.case.note_added', actor: 'K. Osei', reason: null, at: NOW }],
  controls: {
    canNote: true,
    canDecide: true,
    restrictionPath: '/admin/users/u-1',
    note: 'A case never freezes an account or moves funds. Use the restriction flow for that.',
  },
  generatedAt: NOW,
  ...over,
});

const screening = (over: Partial<ScreeningRow> = {}): ScreeningRow => ({
  id: 's1',
  reference: 'SCR-12',
  subjectType: 'name',
  subject: 'Ivan Petrovitch Sidorov',
  user: '@nova_k',
  provider: 'DEMO list adapter',
  providerLive: false,
  list: 'DEMO sanctions list',
  matchedEntry: 'Sidorov, Ivan P.',
  basis: 'name tokens overlap',
  score: 84,
  outcome: 'potential_match',
  status: 'needs_review',
  statusLabel: 'Potential match — needs review',
  decisionReason: null,
  decidedAt: null,
  requestedBy: 'K. Osei',
  createdAt: '2026-12-01T08:00:00.000Z',
  isDemo: true,
  pendingRequest: null,
  canDismiss: true,
  canRequestConfirm: true,
  ...over,
});

const sanctions = (over: Partial<SanctionsResponse> = {}): SanctionsResponse => ({
  generatedAt: NOW,
  provider: {
    key: 'demo_list',
    name: 'DEMO list adapter',
    live: false,
    statusLabel: 'No live provider connected',
    note: 'Results come from a small fictional DEMO list.',
  },
  lists: [{ name: 'DEMO sanctions list', version: '2026-11', entries: 12, updatedAt: NOW, demo: true }],
  kpis: { screened30d: 6, needsReview: 1, confirmed: 0, dismissed30d: 2, addressHits: 1 },
  counts: { needs_review: 1, address_hits: 1, confirmed: 0, dismissed: 2, all: 6 },
  items: [
    screening(),
    screening({
      id: 's2',
      reference: 'SCR-13',
      subject: 'Maria Silva',
      user: null,
      matchedEntry: null,
      basis: null,
      score: null,
      outcome: 'no_match_in_list',
      status: 'no_match',
      statusLabel: 'No match in DEMO list',
      canDismiss: false,
      canRequestConfirm: false,
    }),
  ],
  total: 2,
  page: 1,
  pageSize: 20,
  addressHits: [],
  requests: [],
  honesty:
    'A result of “no match in DEMO list” is not a clean screening: no live sanctions provider is connected.',
  controls: { canRun: true },
  ...over,
});

const country = (over: Partial<CountryRow> = {}): CountryRow => ({
  code: 'GB',
  name: 'United Kingdom',
  status: 'restricted',
  origin: 'default',
  since: null,
  ruleReason: null,
  players: 3,
  pendingRef: null,
  ...over,
});

const geo = (over: Partial<GeoResponse> = {}): GeoResponse => ({
  generatedAt: NOW,
  kpis: { restricted: 4, permittedOverrides: 1, playersInRestricted: 7, pending: 1 },
  counts: { all: 5, restricted: 4, permitted: 1, pending: 1 },
  items: [
    country(),
    country({ code: 'PT', name: 'Portugal', status: 'permitted', origin: 'none', players: 12, pendingRef: 'AR-1A2B3C' }),
    country({ code: 'FR', name: 'France', status: 'restricted', origin: 'rule', since: '2026-11-20T10:00:00.000Z', players: 0 }),
  ],
  requests: [request()],
  restrictedPlayers: {
    canDo: ['Sign in', 'See balances and history', 'Withdraw'],
    cannotDo: ['Play games', 'Enter rounds', 'Make new deposits'],
  },
  howDecided: [
    { title: 'Declared country', detail: 'The country chosen at onboarding.' },
    { title: 'Server-side', detail: 'Every gambling route checks the region on the server.' },
  ],
  playerMessage: { title: 'Not available in your region', body: 'GLOBAL POOL is not offered where you are.' },
  controls: { canPropose: true },
  ...over,
});

const exclusion = (over: Partial<ExclusionRow> = {}): ExclusionRow => ({
  id: 'x1',
  player: { publicId: 'GP-20118', handle: 'orbit_fan' },
  kind: 'self_exclusion',
  duration: '6m',
  durationLabel: '6 months',
  startsAt: '2026-09-01T10:00:00.000Z',
  endsAt: '2027-03-01T10:00:00.000Z',
  source: 'Player request',
  status: 'active',
  statusLabel: 'Active',
  reopenRequestedAt: null,
  reopenAvailableAt: null,
  ...over,
});

const exclusions = (over: Partial<ExclusionsResponse> = {}): ExclusionsResponse => ({
  generatedAt: NOW,
  kpis: {
    activeSelfExclusions: 3,
    selfExclusionByDuration: { '6m': 2, permanent: 1 },
    activeCoolingOff: 2,
    coolingOffByDuration: { '24h': 1, '7d': 1 },
    reinstatementRequests: 1,
    endingIn7d: 1,
  },
  counts: { active: 5, ending: 1, reinstatement: 1, ended: 4 },
  items: [
    exclusion(),
    exclusion({ id: 'x2', player: { publicId: 'GP-20119', handle: null }, duration: 'permanent', durationLabel: 'Permanent', endsAt: null }),
    exclusion({
      id: 'x3',
      status: 'cooling_down',
      statusLabel: 'Reopening: 24 h cool-down',
      reopenRequestedAt: '2026-12-01T08:00:00.000Z',
      reopenAvailableAt: '2026-12-02T08:00:00.000Z',
    }),
  ],
  total: 3,
  page: 1,
  pageSize: 20,
  adminRules: {
    can: ['View every break and exclusion', 'Export for the regulator'],
    cannot: ['Shorten or lift an exclusion', 'Edit a player’s limits'],
  },
  sourceNote: 'Only the player’s own requests exist in this build; no national register is imported.',
  controls: { canExport: true, canSeePersonalData: false },
  ...over,
});

const weeks = (vals: number[][]): RgWeekBucket[] =>
  vals.map((v, i) => ({
    weekStart: `2026-11-${String(2 + i * 7).padStart(2, '0')}`,
    label: `W${i + 1}`,
    values: { deposit: v[0] ?? 0, loss: v[1] ?? 0 },
  }));

const rgReport = (over: Partial<RgReportResponse> = {}): RgReportResponse => ({
  generatedAt: NOW,
  period: { from: '2026-11-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z', days: 30 },
  kpis: {
    playersWithLimit: { count: 26, of: 80, pct: 33 },
    playersWithPendingChange: 2,
    breaksStarted: { coolingOff: 5, selfExclusion: 3 },
    realityCheckAnswers: { continue: 6, history: 2, break: 1, total: 9 },
  },
  limitsSet: {
    series: [
      { key: 'deposit', label: 'Deposit limit' },
      { key: 'loss', label: 'Loss limit' },
    ],
    weeks: weeks([[3, 1], [7, 2], [0, 0], [11, 4]]),
    total: 28,
  },
  breaks: {
    series: [
      { key: 'deposit', label: 'Cooling-off' },
      { key: 'loss', label: 'Self-exclusion' },
    ],
    weeks: weeks([[1, 0], [2, 1], [1, 1], [1, 1]]),
    total: 8,
  },
  limitStock: [
    { type: 'deposit', label: 'Deposit limit', players: 20 },
    { type: 'loss', label: 'Loss limit', players: 11 },
  ],
  notMeasured: [
    { indicator: 'Time spent per session', why: 'Session time is tracked only for the reality check, not reported.' },
  ],
  note: 'Aggregates only. Never used to target players with marketing.',
  controls: { canExport: true },
  suppression: { applied: false, threshold: 5, maskedCells: 0 },
  ...over,
});

const apiSettings = (over: Partial<ApiSettingsResponse> = {}): ApiSettingsResponse => ({
  generatedAt: NOW,
  environment: { nodeEnv: 'development', demoMode: true, realMoneyEnabled: false },
  kpis: { rateLimitPerMinute: '120 / 60 s', corsOrigins: 2, webhooks: 0, apiKeys: 0 },
  rateLimits: [
    { key: 'THROTTLE_LIMIT', label: 'Requests per window', value: '120', unit: 'requests', source: 'env', proposable: true, pending: null },
    { key: 'ADMIN_LOGIN_THROTTLE_LIMIT', label: 'Admin sign-in attempts', value: '5', unit: 'attempts', source: 'env', proposable: true, pending: 'AR-77AA11' },
  ],
  cors: { origins: ['https://app.example.invalid', 'https://admin.example.invalid'], source: 'CORS_ORIGINS', proposable: true, pending: null },
  webhooks: { configured: false, endpoints: [], note: 'No outbound webhook endpoint exists in this build.' },
  apiKeys: { supported: false, note: 'Machine API keys do not exist in this build.' },
  secrets: [
    { key: 'JWT_SECRET', label: 'Token signing secret', state: 'configured', masked: '••••••••' },
    { key: 'RPC_URL', label: 'Chain RPC URL', state: 'not_set', masked: '—' },
  ],
  integrations: [{ key: 'chain', label: 'Chain RPC', state: 'not configured', detail: 'host hidden' }],
  requests: [request({ id: 'r9', ref: 'AR-77AA11', kind: 'api_setting', title: 'Change THROTTLE_LIMIT', target: { key: 'THROTTLE_LIMIT', label: 'Requests per window', from: '120', to: '200' } })],
  scopePolicy: [
    'Secrets are never shown or exported.',
    'Non-secret values change only through a four-eyes request.',
  ],
  controls: { canPropose: true },
  ...over,
});

const security = (over: Partial<SecurityResponse> = {}): SecurityResponse => ({
  generatedAt: NOW,
  kpis: {
    mfaCoverage: { enrolled: 7, total: 8, pct: 88 },
    activeSessions: 2,
    failedLogins24h: 3,
    lockedAdmins: 1,
    auditChain: null,
  },
  policies: [
    { key: 'mfa', label: 'Authenticator required', detail: 'Every admin sign-in needs a 2FA code.', state: 'enforced', locked: true, value: null },
    { key: 'idle', label: 'Idle timeout', detail: 'Sessions end after inactivity.', state: 'enforced', locked: false, value: '15 min' },
    { key: 'ip_allowlist', label: 'IP allowlist', detail: 'No allowlist is configured in this deployment.', state: 'not_configured', locked: false, value: null },
    { key: 'fido', label: 'Hardware keys (FIDO2)', detail: 'Not supported in this build.', state: 'not_configured', locked: false, value: null },
  ],
  sessions: [
    { id: 'sess-1', admin: 'K. Osei', roles: ['compliance'], device: 'Chrome on Linux', ip: '10.0.0.4', signedInAt: NOW, lastSeenAt: NOW, idleExpiresAt: NOW, current: true },
    { id: 'sess-2', admin: 'S. Iyer', roles: ['super_admin'], device: 'Firefox on macOS', ip: null, signedInAt: NOW, lastSeenAt: NOW, idleExpiresAt: NOW, current: false },
  ],
  failedLogins: [
    { at: NOW, kind: 'failed', label: 'Failed sign-in', who: 'r.duarte@globalpool.example', reason: 'invalid_code', ip: '10.0.0.9' },
    { at: NOW, kind: 'locked', label: 'Account locked', who: 'unknown email', reason: null, ip: null },
  ],
  admins: [
    { id: 'a1', name: 'K. Osei', email: 'k.osei@globalpool.example', roles: ['compliance'], mfa: 'active', locked: false, lastLoginAt: NOW },
    { id: 'a2', name: 'New Admin', email: 'new@globalpool.example', roles: ['support'], mfa: 'missing', locked: true, lastLoginAt: null },
  ],
  controls: { canVerifyChain: true, canSeePeople: true },
  ...over,
});

const config = (over: Partial<SystemConfigResponse> = {}): SystemConfigResponse => ({
  generatedAt: NOW,
  realMoney: {
    enabled: false,
    lockedBy: 'REAL_MONEY_ENABLED (deployment configuration)',
    note: 'This value is shown for information only — there is no control, request or endpoint that can change it.',
  },
  maintenance: {
    value: null,
    meta: { version: null, updatedBy: null, updatedAt: null },
    effectiveActive: false,
    informsOnly: 'Maintenance mode informs players. It does not stop a server route by itself.',
  },
  notices: { value: [], meta: { version: null, updatedBy: null, updatedAt: null } },
  webComponent: { status: 'operational', note: null, meta: { version: null, updatedBy: null, updatedAt: null }, neverSet: true, sourceLabel: 'Operator-reported · never set' },
  incidents: { active: [], recent: [] },
  featureFlags: [
    { key: 'games.enabled', label: 'Games', enabled: true, description: null, controlledBy: 'config', note: 'Kill switch for every game.', editable: true, pending: null },
    { key: 'deposits.enabled', label: 'Deposits', enabled: false, description: null, controlledBy: 'config', note: 'Pause new deposits.', editable: true, pending: 'AR-5E5E5E' },
    { key: 'withdrawals.enabled', label: 'Withdrawals', enabled: true, description: null, controlledBy: 'locked', note: 'Withdrawals are never paused from this screen.', editable: false, pending: null },
    { key: 'pool.entries.enabled', label: 'Pool entries', enabled: true, description: null, controlledBy: 'circuit_breaker', note: 'Owned by the pool circuit breaker.', editable: false, pending: null },
  ],
  requests: [],
  history: [],
  controls: { canManage: true },
  ...over,
});

const MAINT_VALUE = {
  active: true,
  title: 'Wallet upgrade',
  message: 'Deposits are paused for about 30 minutes.',
  startsAt: null,
  endsAt: '2026-12-01T14:00:00.000Z',
  affects: ['deposits' as const],
};

const incident = (over: Partial<SystemConfigResponse['incidents']['active'][number]> = {}) => ({
  id: 'i1',
  reference: 'INC-0001',
  title: 'Delayed deposit crediting',
  summary: 'Test deposits are credited late.',
  status: 'investigating' as const,
  impact: 'minor' as const,
  components: ['deposits'],
  startedAt: '2026-12-01T08:00:00.000Z',
  resolvedAt: null,
  updates: [{ at: '2026-12-01T08:05:00.000Z', status: 'investigating' as const, message: 'We are looking into it.' }],
  isDemo: true,
  ...over,
});

// ── render helpers ─────────────────────────────────────────────────────────────────────────────

type Seed = [readonly unknown[], unknown];

function render(
  ui: React.ReactElement,
  opts: { data?: Seed[]; errors?: Seed[]; permissions?: string[] } = {},
): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, retryOnMount: false } },
  });
  for (const [key, data] of opts.data ?? []) qc.setQueryData(key, data);
  if (opts.permissions)
    qc.setQueryData(adminBKeys.me(), {
      id: 'a1',
      email: 'k.osei@globalpool.example',
      name: 'K. Osei',
      roles: ['compliance'],
      permissions: opts.permissions,
    });
  for (const [key, error] of opts.errors ?? []) {
    const q = qc.getQueryCache().build(qc, { queryKey: key });
    q.setState({
      ...q.state,
      status: 'error',
      error,
      data: undefined,
      fetchStatus: 'idle',
      errorUpdateCount: 1,
    } as never);
  }
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const err = (status: number, code: string) =>
  new ApiRequestError(status, '/admin/x', 'boom', code, 'req-1', undefined, undefined);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const buttons = (html: string): string[] =>
  [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map((m) => text(m[1] ?? '').trim());

/** What no Compliance / System screen may ever offer, whatever the state. */
const FORBIDDEN_CONTROLS =
  /freeze|suspend (the )?(account|player)|lift|end (the )?(exclusion|break)|shorten|reopen now|reinstate now|remove (the )?exclusion|edit (the )?result|set (the )?winner|pick (a )?winner|adjust (the )?balance|credit (the )?balance|pay ?out|real money (on|enable)|enable real|turn on real|show (the )?secret|reveal (the )?secret|copy (the )?secret|odds/i;

const guard = (html: string) => {
  for (const b of buttons(html)) expect(b, `forbidden control “${b}”`).not.toMatch(FORBIDDEN_CONTROLS);
  const t = text(html);
  expect(t).not.toMatch(/\bVPN\b|bypass|spoof|get around|workaround/i);
  expect(html).not.toMatch(/<input[^>]+type="password"/);
  expect(html).not.toMatch(/#[0-9a-fA-F]{6}\b/);
};

// ── pure helpers ───────────────────────────────────────────────────────────────────────────────

describe('request status labels', () => {
  it('every four-eyes status has a label and a tone', () => {
    for (const s of ['pending', 'approved', 'rejected', 'cancelled', 'expired'] as const) {
      expect(REQUEST_STATUS_LABEL[s]).toBeTruthy();
      expect(REQUEST_STATUS_TONE[s]).toBeTruthy();
    }
    expect(REQUEST_STATUS_LABEL.pending).toBe('Awaiting second admin');
    expect(REQUEST_STATUS_LABEL.rejected).toBe('Declined');
    expect(REQUEST_STATUS_LABEL.cancelled).toBe('Withdrawn');
    expect(REQUEST_STATUS_LABEL.expired).toBe('Lapsed');
  });
  it('requestNeeds says who has to act next — and never "waiting for you" for the requester', () => {
    const base = { status: 'pending' as const, requestedBy: 'K. Osei', requestedByMe: false, canDecide: false };
    expect(requestNeeds({ ...base, canDecide: true })).toMatch(/Waiting for you/);
    expect(requestNeeds({ ...base, requestedByMe: true })).toMatch(/You requested this — a different admin must approve/);
    expect(requestNeeds(base)).toBe('Requested by K. Osei — waiting for a different admin');
    expect(requestNeeds({ ...base, status: 'approved' })).toBe('Approved');
    expect(requestNeeds({ ...base, status: 'expired' })).toBe('Lapsed');
  });
  it('screening and exclusion statuses are all toned (a dismissed screening is never red, a confirmed one never green)', () => {
    expect(SCREENING_STATUS_TONE.confirmed).toBe('danger');
    expect(SCREENING_STATUS_TONE.needs_review).toBe('warning');
    expect(SCREENING_STATUS_TONE.no_match).toBe('neutral');
    for (const s of ['active', 'ended', 'awaiting_reopen_request', 'cooling_down', 'ready_to_reopen', 'reopened'] as const)
      expect(EXCLUSION_STATUS_TONE[s]).toBeTruthy();
  });
});

describe('exclusion status tone', () => {
  it('an active cooling-off break is calmer than an active self-exclusion; a long exclusion stays prominent', () => {
    expect(exclusionTone({ kind: 'cooling_off', status: 'active' })).toBe('info');
    expect(exclusionTone({ kind: 'self_exclusion', status: 'active' })).toBe('danger');
    expect(exclusionTone({ kind: 'self_exclusion', status: 'cooling_down' })).toBe('warning');
    expect(exclusionTone({ kind: 'cooling_off', status: 'ended' })).toBe('neutral');
  });
});

describe('restricted-country capabilities (mirror of the server rule)', () => {
  it('a restricted country blocks play and new deposits; sign-in and withdrawal REQUESTS stay allowed — never "always"', () => {
    const c = Object.fromEntries(capabilities('restricted').map((x) => [x.key, x]));
    expect(c.play).toMatchObject({ allowed: false, note: 'Blocked' });
    expect(c.deposits).toMatchObject({ allowed: false, note: 'Blocked' });
    expect(c.signup).toMatchObject({ allowed: true, note: 'Allowed' });
    expect(c.withdrawals).toMatchObject({
      allowed: true,
      note: 'Allowed · the normal withdrawal checks still apply',
    });
    expect(JSON.stringify(capabilities('restricted'))).not.toMatch(/always/i);
  });
  it('a permitted country allows everything', () => {
    expect(capabilities('permitted').every((x) => x.allowed)).toBe(true);
  });
  it('every origin has a plain label (no raw keys)', () => {
    for (const o of ['rule', 'default', 'default_overridden', 'none'] as const) {
      expect(ORIGIN_LABEL[o]).toBeTruthy();
      expect(ORIGIN_LABEL[o]).not.toMatch(/_/);
    }
  });
});

describe('small formatters', () => {
  it('ageLabel: just now, hours, days', () => {
    const now = Date.parse(NOW);
    expect(ageLabel('2026-12-01T09:40:00.000Z', now)).toBe('just now');
    expect(ageLabel('2026-12-01T05:00:00.000Z', now)).toBe('5 h');
    expect(ageLabel('2026-11-28T10:00:00.000Z', now)).toBe('3 d');
  });
  it('plural reads right for zero, one, many', () => {
    expect(plural(0, 'request')).toBe('0 requests');
    expect(plural(1, 'request')).toBe('1 request');
    expect(plural(1200, 'row')).toBe('1,200 rows');
    expect(plural(2, 'entry', 'entries')).toBe('2 entries');
  });
  it('num groups thousands', () => {
    expect(num(1234567)).toBe('1,234,567');
    expect(num(0)).toBe('0');
  });
  it('utcInputToIso / isoToUtcInput round-trip a UTC date-time and refuse garbage (the console is UTC, never the browser zone)', () => {
    expect(utcInputToIso('')).toBeNull();
    expect(utcInputToIso('   ')).toBeNull();
    expect(utcInputToIso('not a date')).toBeNull();
    expect(isoToUtcInput(null)).toBe('');
    expect(isoToUtcInput('nope')).toBe('');
    const utc = '2026-12-01T14:30';
    const iso = utcInputToIso(utc);
    expect(iso).toBe('2026-12-01T14:30:00.000Z');
    expect(isoToUtcInput(iso)).toBe(utc);
  });
});

describe('chart axis (C7): the top is a whole-number quarter, never smaller than the data', () => {
  it('niceCeil picks 4, 8, 12, 20, 40, 80, 120, 200 …', () => {
    expect([0, 1, 4, 5, 8, 9, 12, 13, 20, 21, 40, 41, 80, 81, 120, 121, 200].map(niceCeil)).toEqual([
      4, 4, 4, 8, 8, 12, 12, 20, 20, 40, 40, 80, 80, 120, 120, 200, 200,
    ]);
    for (let n = 0; n <= 2500; n += 7) {
      const top = niceCeil(n);
      expect(top).toBeGreaterThanOrEqual(n);
      expect(top % 4).toBe(0);
    }
  });
  it('barHeights returns five whole-number ticks from 0 to the top over every series', () => {
    const { max, ticks } = barHeights(weeks([[3, 1], [7, 2], [11, 4]]), ['deposit', 'loss']);
    expect(max).toBe(12);
    expect(ticks).toEqual([0, 3, 6, 9, 12]);
    expect(barHeights(weeks([[0, 0]]), ['deposit', 'loss']).max).toBe(4);
    expect(barHeights([], ['deposit']).ticks).toEqual([0, 1, 2, 3, 4]);
  });
  it('pctOf: zero stays empty, a non-zero value is always at least a visible sliver, the max fills the bar', () => {
    expect(pctOf(0, 12)).toBe(0);
    expect(pctOf(5, 0)).toBe(0);
    expect(pctOf(1, 400)).toBe(2);
    expect(pctOf(6, 12)).toBe(50);
    expect(pctOf(12, 12)).toBe(100);
  });
});

// ── navigation ─────────────────────────────────────────────────────────────────────────────────

describe('navigation and route resolution', () => {
  const NEW_COMPLIANCE = [
    '/admin/compliance/cases',
    '/admin/compliance/sanctions',
    '/admin/compliance/restricted-countries',
    '/admin/compliance/self-exclusion',
    '/admin/compliance/rg-reports',
  ];
  const NEW_SYSTEM = ['/admin/system/api-settings', '/admin/system/security', '/admin/system/config'];

  it('every new page is a built route', () => {
    for (const href of [...NEW_COMPLIANCE, ...NEW_SYSTEM]) expect(resolves(href), href).toBe(true);
    for (const item of [...COMPLIANCE_NAV, ...SYSTEM_NAV]) expect(resolves(item.href), item.href).toBe(true);
  });
  it('the Compliance sidebar group lists C3…C7 and the System group lists S4…S6', () => {
    const compliance = ADMIN_NAV.find((g) => g.key === 'compliance')!;
    const hrefs = compliance.children?.map((c) => c.href) ?? [];
    for (const h of NEW_COMPLIANCE) expect(hrefs).toContain(h);
    const system = ADMIN_NAV.find((g) => g.key === 'system')!;
    const sys = system.children?.map((c) => c.href) ?? [];
    for (const h of NEW_SYSTEM) expect(sys).toContain(h);
    expect(system.anyOf).toContain('system.config.manage');
    expect(compliance.anyOf).toContain('rg.read');
  });
  it('resolveAdminNav marks the right group and child; the global search knows the new pages', () => {
    expect(resolveAdminNav('/admin/compliance/cases').child?.label).toBe('Suspicious transactions');
    expect(resolveAdminNav('/admin/compliance/restricted-countries').group?.key).toBe('compliance');
    expect(resolveAdminNav('/admin/system/security').group?.key).toBe('system');
    expect(resolveAdminNav('/admin/system/config').child?.label).toBe('System configuration');
    const dests = adminDestinations().map((d) => d.href);
    for (const h of [...NEW_COMPLIANCE, ...NEW_SYSTEM]) expect(dests).toContain(h);
  });
  it('every permission the nav asks for exists in the permission catalogue', () => {
    const known = new Set<string>(Object.values(Permission));
    for (const item of SYSTEM_NAV) for (const p of item.anyOf) expect(known.has(p), `${item.href}: ${p}`).toBe(true);
    for (const g of ADMIN_NAV)
      for (const c of g.children ?? []) for (const p of c.anyOf ?? []) expect(known.has(p), `${c.href}: ${p}`).toBe(true);
  });
  it('the System tab row shows only the tabs a role can open', () => {
    const has = (perms: string[]) => (any: readonly string[]) => any.some((p) => perms.includes(p));
    expect(visibleSystemNav(has(['system.read', 'audit.read'])).map((i) => i.label)).toEqual([
      'Admin roles',
      'Permissions',
      'Audit logs',
      'API settings',
      'Security',
      'System configuration',
    ]);
    expect(visibleSystemNav(has(['rg.read']))).toEqual([]);
    expect(visibleSystemNav(has(['audit.read'])).map((i) => i.label)).toEqual(['Audit logs', 'Security']);
    expect(visibleSystemNav(has(['system.config.manage'])).map((i) => i.label)).toEqual([
      'API settings',
      'System configuration',
    ]);
  });
  it('system.config.manage is held by Super Admin and Compliance only (never Support, Finance or Marketing)', () => {
    const holds = (role: keyof typeof ROLE_PERMISSIONS) =>
      (ROLE_PERMISSIONS[role] as readonly string[]).includes(Permission.SYSTEM_CONFIG_MANAGE);
    expect(holds('super_admin')).toBe(true);
    expect(holds('compliance')).toBe(true);
    for (const r of Object.keys(ROLE_PERMISSIONS) as (keyof typeof ROLE_PERMISSIONS)[])
      if (r !== 'super_admin' && r !== 'compliance') expect(holds(r), r).toBe(false);
  });
});

// ── shared four-eyes request card ──────────────────────────────────────────────────────────────

describe('the four-eyes request card', () => {
  const card = (r: ChangeRequestRow) => render(<ChangeRequestCard row={r} scope="compliance" />);

  it('a second admin sees Approve and Decline, the from → to change and the effect in plain words', () => {
    const html = card(request());
    const t = text(html);
    expect(buttons(html)).toEqual(expect.arrayContaining(['Approve', 'Decline']));
    expect(t).toMatch(/AR-1A2B3C/);
    expect(t).toMatch(/Portugal\s+Permitted\s+→\s+to\s+Restricted/);
    expect(t).toMatch(/Reason \(Licence condition\)/);
    expect(t).toMatch(/Awaiting second admin/);
    expect(t).toMatch(/Lapses .* and then changes nothing/);
    expect(t).toMatch(/blocks play, entries and new deposits/);
  });
  it('the requester cannot approve their own request — only withdraw it', () => {
    const html = card(request({ canDecide: false, requestedByMe: true }));
    expect(buttons(html)).toContain('Withdraw my request');
    expect(buttons(html)).not.toContain('Approve');
    expect(text(html)).toMatch(/You requested this — a different admin must approve/);
  });
  it('an admin without the permission sees why they cannot decide, and no button', () => {
    const html = card(request({ canDecide: false, cannotDecideBecause: 'Your role does not hold compliance.geo_rules.manage' }));
    expect(buttons(html)).toEqual([]);
    expect(text(html)).toMatch(/does not hold compliance\.geo_rules\.manage/);
  });
  it.each([
    ['approved', 'Approved by S. Iyer'],
    ['rejected', 'Declined by S. Iyer'],
    ['cancelled', 'Withdrawn by S. Iyer'],
  ] as const)('a %s request names who decided and why, and offers no action', (status, who) => {
    const html = card(request({ status, decidedBy: 'S. Iyer', decisionReason: 'Agreed with legal', decidedAt: NOW, canDecide: false }));
    expect(text(html)).toContain(who);
    expect(text(html)).toContain('Agreed with legal');
    expect(buttons(html)).toEqual([]);
    expect(text(html)).not.toMatch(/Lapses/);
  });
  it('API-setting proposals say honestly whether the running configuration already holds the value', () => {
    const waiting = text(card(request({ kind: 'api_setting', status: 'approved', decidedBy: 'S. Iyer', decidedAt: NOW, decisionReason: 'ok', rollout: 'waiting', canDecide: false })));
    expect(waiting).toMatch(/Waiting for the configuration rollout/);
    const applied = text(card(request({ kind: 'api_setting', status: 'approved', decidedBy: 'S. Iyer', decidedAt: NOW, decisionReason: 'ok', rollout: 'applied', canDecide: false })));
    expect(applied).toMatch(/running configuration already holds this value/);
  });
  it('RequestList caps a long history: open requests always show, decided ones are limited with a “Show earlier” button', () => {
    const decided = Array.from({ length: DECIDED_REQUESTS_SHOWN + 3 }, (_, i) =>
      request({ id: `d${i}`, ref: `AR-D0000${i}`, status: 'approved', decidedBy: 'S. Iyer', decidedAt: NOW, decisionReason: 'ok', canDecide: false }),
    );
    const rows = [...decided.slice(0, 2), request({ id: 'open1', ref: 'AR-0PEN01' }), ...decided.slice(2)];
    const html = render(<RequestList rows={rows} scope="compliance" empty="" />);
    expect(text(html)).toMatch(/AR-0PEN01/);
    expect(html.match(/<article\b/g)?.length).toBe(DECIDED_REQUESTS_SHOWN + 1);
    expect(buttons(html)).toContain('Show 3 earlier requests');
    const few = render(<RequestList rows={decided.slice(0, DECIDED_REQUESTS_SHOWN)} scope="compliance" empty="" />);
    expect(buttons(few).filter((b) => /Show .* earlier/.test(b))).toEqual([]);
  });
  it('RequestList: empty copy, onlyOpen filter, and the pill wording', () => {
    expect(text(render(<RequestList rows={[]} scope="system" empty="No change requests yet." />)).trim()).toBe('No change requests yet.');
    const rows = [request(), request({ id: 'r2', ref: 'AR-222222', status: 'approved', decidedBy: 'S. Iyer', decidedAt: NOW, decisionReason: 'ok', canDecide: false })];
    const open = text(render(<RequestList rows={rows} scope="system" onlyOpen empty="" />));
    expect(open).toMatch(/AR-1A2B3C/);
    expect(open).not.toMatch(/AR-222222/);
    expect(text(render(<RequestStatusPill status="expired" />)).trim()).toBe('Lapsed');
    expect(FOUR_EYES_NOTICE).toMatch(/different admin/);
    expect(FOUR_EYES_NOTICE).toMatch(/fresh 2FA code/);
    expect(FOUR_EYES_NOTICE).toMatch(/24 hours/);
  });
});

// ── the state matrix every screen shares ───────────────────────────────────────────────────────

const SCREENS: [string, React.ReactElement, readonly unknown[]][] = [
  ['C3 cases', <CasesPage key="c3" />, K.cases({ view: 'open', page: 1, pageSize: 20 })],
  ['C4 sanctions', <SanctionsPage key="c4" />, K.sanctions({ view: 'needs_review', page: 1, pageSize: 20 })],
  ['C5 restricted countries', <GeoPage key="c5" />, K.geo({ view: 'all' })],
  ['C6 self-exclusion', <ExclusionsPage key="c6" />, K.exclusions({ view: 'active', page: 1, pageSize: 20 })],
  ['C7 RG reports', <RgReportsPage key="c7" />, K.rg(30)],
  ['S4 API settings', <ApiSettingsPage key="s4" />, K.apiSettings()],
  ['S5 security', <SecurityPage key="s5" />, K.security()],
  ['S6 system configuration', <ConfigPage key="s6" />, K.config()],
];

describe('every screen: loading and failed-query states', () => {
  for (const [name, ui, key] of SCREENS) {
    it(`${name}: skeleton while loading (busy, labelled, no fake numbers)`, () => {
      const html = render(ui);
      expect(html).toMatch(/aria-busy="true"/);
      expect(html).toMatch(/Loading/);
      expect(text(html)).not.toMatch(/No live provider|Intact|BROKEN|On right now|0 cases/);
      guard(html);
    });
    it(`${name}: a 500 shows an error with Try again — never an empty state`, () => {
      const html = render(ui, { errors: [[key, err(500, 'INTERNAL_ERROR')]] });
      expect(text(html)).toMatch(/Try again/);
      expect(html).toMatch(/role="alert"/);
      expect(text(html)).not.toMatch(/No open cases|Nothing waiting for review|No incidents|No active sessions/);
    });
    it(`${name}: a 403 explains the role limit without a retry`, () => {
      const html = render(ui, { errors: [[key, err(403, 'FORBIDDEN')]] });
      expect(text(html)).toMatch(/Your role can’t open this page/);
      expect(text(html)).not.toMatch(/Try again/);
    });
    it(`${name}: offline is worded as offline, not as a broken screen`, () => {
      const html = render(ui, { errors: [[key, new ApiNetworkError('/admin/x')]] });
      expect(text(html)).toMatch(/offline|connection|internet|reach/i);
      expect(text(html)).toMatch(/Try again/);
    });
    it(`${name}: a 429 is worded as a rate limit, with retry`, () => {
      const html = render(ui, { errors: [[key, err(429, 'RATE_LIMITED')]] });
      expect(text(html)).toMatch(/Try again/);
      expect(text(html)).toMatch(/too many|slow down|wait|rate/i);
    });
  }
});

describe('header actions stay disabled until the role\'s controls are known (fx9)', () => {
  const disabledButton = (html: string, name: string) =>
    // one <button> element (no </button> in between) that is disabled and carries the label
    new RegExp(`<button(?:(?!</button>)[^])*?\\sdisabled=""(?:(?!</button>)[^])*?${name}`).test(html);
  it('C6 export, C7 export and C5 "Propose change" are disabled while loading and on a 403 (never enabled for a role that cannot even read the page)', () => {
    const cases: [string, React.ReactElement, readonly unknown[], string][] = [
      ['C6', <ExclusionsPage key="c6" />, K.exclusions({ view: 'active', page: 1, pageSize: 20 }), 'Export for regulator'],
      ['C7', <RgReportsPage key="c7" />, K.rg(30), 'Export'],
      ['C5', <GeoPage key="c5" />, K.geo({ view: 'all' }), 'Propose change'],
    ];
    for (const [name, ui, key, label] of cases) {
      expect(disabledButton(render(ui), label), `${name} loading`).toBe(true);
      expect(disabledButton(render(ui, { errors: [[key, err(403, 'FORBIDDEN')]] }), label), `${name} 403`).toBe(true);
    }
  });
});

// ── C3 suspicious transactions ─────────────────────────────────────────────────────────────────

describe('C3 suspicious transactions', () => {
  const key = K.cases({ view: 'open', page: 1, pageSize: 20 });
  const detailKey = K.caseDetail('case-1');

  it('lists cases with rule-based flags, risk, the tipping-off warning and the held-not-seized figure', () => {
    const html = render(<CasesPage />, { data: [[key, cases()], [detailKey, caseDetail()]], permissions: ['aml.read', 'aml.resolve'] });
    const t = text(html);
    expect(t).toMatch(/Tipping-off is prohibited/);
    expect(t).toMatch(/AML-7K2Q/);
    expect(t).toMatch(/AML-3M9X/);
    expect(t).toMatch(/@nova_k/);
    expect(t).toMatch(/Withdrawal velocity/);
    expect(t).toMatch(/Very new account/);
    expect(t).toMatch(/Rule-based flags/);
    expect(t).toMatch(/held, not seized/);
    expect(t).toMatch(/Withdrawals held for review/);
    expect(html).toMatch(/aria-label="Search cases"/);
    for (const o of CASE_VIEW_OPTIONS) expect(t).toContain(o.label);
    expect(t).not.toMatch(/Read-only: your role can view cases/);
    guard(html);
  });
  it('the detail shows why the case exists, the notes, the audit trail and exactly three decisions — escalate, close, dismiss', () => {
    const html = render(<CasesPage />, { data: [[key, cases()], [detailKey, caseDetail()]], permissions: ['aml.resolve'] });
    const t = text(html);
    expect(t).toMatch(/Why this case exists/);
    expect(t).toMatch(/6 requests in 24 hours/);
    expect(t).toMatch(/Spoke with finance; waiting for the source of funds\./);
    expect(t).toMatch(/aml case note added/);
    expect(t).toMatch(/Withdrawal request WD-88121/);
    expect(t).toMatch(/A case never freezes an account or moves funds/);
    expect(t).toMatch(/Notes are appended to the case file and can never be edited or deleted/);
    // verify2 truth#3: "Escalate" only marks the case — the button says so, nothing is notified
    expect(buttons(html)).toEqual(expect.arrayContaining(['Mark as escalated', 'Close — no issue', 'Dismiss as false positive', 'Add note']));
    expect(buttons(html)).not.toContain('Escalate');
    expect(text(html)).toMatch(/Open the player’s restrictions/); // a link to the EXISTING restriction flow, not a freeze button
    expect(html).toMatch(/href="\/admin\/users\/u-1"/);
    // no freeze / hold / release control exists on a case
    for (const b of buttons(html)) expect(b).not.toMatch(/freeze|release|hold|seize|block account|report to/i);
    guard(html);
  });
  it('an already escalated case does not offer Escalate again', () => {
    const html = render(<CasesPage />, {
      data: [[key, cases({ items: [caseRow({ status: 'escalated' })] })], [detailKey, caseDetail({}, { status: 'escalated' })]],
    });
    expect(buttons(html)).not.toContain('Mark as escalated');
  });
  it('a read-only role sees the case but no decision or note controls', () => {
    const html = render(<CasesPage />, {
      data: [[key, cases()], [detailKey, caseDetail({ controls: { canNote: false, canDecide: false, restrictionPath: null, note: 'A case never freezes an account.' } })]],
      permissions: ['aml.read'],
    });
    const t = text(html);
    expect(t).toMatch(/Your role can view cases but not decide them/);
    expect(t).toMatch(/Your role can read case notes but not add them/);
    expect(t).toMatch(/Read-only: your role can view cases but not decide or add notes/);
    expect(buttons(html)).not.toContain('Mark as escalated');
    expect(buttons(html)).not.toContain('Add note');
  });
  it('a closed case states how it ended and offers no decision', () => {
    const html = render(<CasesPage />, {
      data: [[key, cases({ items: [caseRow({ status: 'dismissed', resolution: 'False positive — known customer' })] })], [detailKey, caseDetail({}, { status: 'dismissed', resolution: 'False positive — known customer' })]],
      permissions: ['aml.resolve'],
    });
    expect(text(html)).toMatch(/This case is closed \(Dismissed — “False positive — known customer”\)/);
    expect(buttons(html)).not.toContain('Mark as escalated');
  });
  it('empty open view: a calm empty state that says when a case appears', () => {
    const t = text(render(<CasesPage />, { data: [[key, cases({ items: [], total: 0, counts: { open: 0, escalated: 0, closed: 0, all: 0 }, kpis: { open: 0, escalated: 0, closed30d: 0, heldWithdrawals: 0, heldAmount: '0' } })]] }));
    expect(t).toMatch(/No open cases/);
    expect(t).toMatch(/A case appears when the withdrawal screening raises an AML alert/);
  });
  it('a case without a linked player or subject shows a dash, never a made-up name', () => {
    const t = text(render(<CasesPage />, { data: [[key, cases({ items: [caseRow({ user: null, subject: null, flags: [] })] })]] }));
    expect(t).toMatch(/—/);
    expect(t).not.toMatch(/undefined|null|NaN/);
  });
});

// ── C4 sanctions screening ─────────────────────────────────────────────────────────────────────

describe('C4 sanctions screening', () => {
  const key = K.sanctions({ view: 'needs_review', page: 1, pageSize: 20 });

  it('says plainly that no live provider is connected and that a DEMO-list result is not a clean screening', () => {
    const html = render(<SanctionsPage />, { data: [[key, sanctions()]] });
    const t = text(html);
    expect(t).toMatch(/No live provider connected/);
    expect(t).toMatch(/Results come from a small fictional DEMO list/);
    expect(t).toMatch(/not a clean screening: no live sanctions provider is connected/);
    expect(t).toMatch(/Fictional entries — not a real sanctions list/);
    expect(t).toMatch(/DEMO sanctions list/);
    expect(t).toMatch(/Version 2026-11 · 12 entries/);
    expect(html).toMatch(/DEMO/);
    guard(html);
  });
  it('a result with no match is labelled “No match in DEMO list” — never cleared, passed or approved', () => {
    const t = text(render(<SanctionsPage />, { data: [[key, sanctions()]] }));
    expect(t).toMatch(/No match in DEMO list/);
    expect(t).toMatch(/Potential match — needs review/);
    expect(t).not.toMatch(/\bcleared\b|\bclean (result|screening) (obtained|confirmed)\b|passed screening|sanctions-free|all clear|approved by provider/i);
  });
  it('offers Run a screening and every view; confirmation is a four-eyes request list', () => {
    const html = render(<SanctionsPage />, { data: [[key, sanctions({ requests: [request({ kind: 'sanctions_confirm', title: 'Confirm match SCR-12', target: { key: 's1', label: 'SCR-12', from: 'Potential match', to: 'Confirmed' } })] })]] });
    const t = text(html);
    expect(buttons(html)).toContain('Run a screening');
    for (const o of SANCTIONS_VIEW_OPTIONS) expect(t).toContain(o.label);
    expect(t).toMatch(/Confirmation requests/);
    expect(t).toMatch(/Confirm match SCR-12/);
    expect(t).toMatch(/Four-eyes: a different admin must approve each one/);
    // a confirmed match never freezes anything by itself
    expect(t).toMatch(/never freezes an account by itself/);
  });
  it('empty: nothing waiting for review, and how to run one', () => {
    const t = text(render(<SanctionsPage />, { data: [[key, sanctions({ items: [], total: 0, kpis: { screened30d: 0, needsReview: 0, confirmed: 0, dismissed30d: 0, addressHits: 0 }, counts: { needs_review: 0, address_hits: 0, confirmed: 0, dismissed: 0, all: 0 } })]] }));
    expect(t).toMatch(/Nothing waiting for review/);
    expect(t).toMatch(/Run a screening to check a name or an address against the DEMO list/);
  });
  it('a live provider (when one is ever connected) is stated as such — the warning is driven by the response, not hard-coded', () => {
    const t = text(render(<SanctionsPage />, { data: [[key, sanctions({ provider: { key: 'x', name: 'Provider X', live: true, statusLabel: 'Live provider connected', note: 'Provider X answers.' } })]] }));
    expect(t).toMatch(/Live provider connected/);
    expect(t).not.toMatch(/No live provider connected/);
  });
});

// ── C5 restricted countries ────────────────────────────────────────────────────────────────────

describe('C5 restricted countries', () => {
  const noop = () => undefined;
  const view = (d: GeoResponse) =>
    render(<GeoPageView d={d} onPropose={noop} view="all" setView={noop} q="" setQ={noop} />);

  it('lists countries with status, origin-aware actions and what a restricted player can still do', () => {
    const html = view(geo());
    const t = text(html);
    expect(t).toMatch(/United Kingdom/);
    expect(t).toMatch(/Portugal/);
    expect(t).toMatch(/Play, entries and new deposits: blocked/);
    // truth#16: withdrawals can still be held (AML hold, freeze, KYC, limits, breaker) — never "always available"
    expect(t).toMatch(/Can sign in, see balances and request withdrawals \(the normal withdrawal checks still apply\)/);
    expect(t).not.toMatch(/always available|can always sign in|withdraw — they/i);
    expect(t).toMatch(/Every country not listed here is permitted/);
    for (const o of GEO_VIEW_OPTIONS) expect(t).toContain(o.label);
    expect(buttons(html)).toEqual(expect.arrayContaining(['Propose permit']));
    // verify2 truth#4: the panel renders the PLAYER APP'S OWN copy (regulatoryCopy('region')), not the API's summary
    expect(t).toMatch(/GLOBAL POOL isn’t available in your region/);
    // fx25 web#6: no licence is claimed — a DEMO build holds none for the country
    expect(t).toMatch(/this DEMO build holds none for United Kingdom/);
    expect(t).not.toMatch(/ours doesn’t cover/);
    expect(t).toMatch(/Withdraw your Available balance/);
    expect(t).toMatch(/unless local law prevents it where you are/);
    expect(t).toMatch(/Deposits and promotions/);
    expect(t).not.toMatch(/and withdraw\./);
    guard(html);
  });
  it('the page header says what a restricted player can do without promising withdrawals', () => {
    const t = text(render(<GeoPage />, { data: [[K.geo({ view: 'all' }), geo()]] }));
    expect(t).toMatch(/can sign in, see balances and request withdrawals \(the normal withdrawal checks still apply\)/);
    expect(t).not.toMatch(/can always sign in|withdraw-only access/);
  });
  it('truth#16: the proposal summary names the country and says how many players declared it', () => {
    const name = regionName('PT');
    expect(name).toBe('Portugal');
    const withRow = text(render(<TargetSummary code="PT" change="restrict" />, { data: [[K.geo({ view: 'all' }), geo()]] }));
    expect(withRow).toMatch(/Restrict · Portugal \(PT\)/);
    expect(withRow).toMatch(/Today: permitted/);
    expect(withRow).toMatch(/12 players have declared this country/);
    const permit = text(render(<TargetSummary code="gb" change="permit" />, { data: [[K.geo({ view: 'all' }), geo()]] }));
    expect(permit).toMatch(/Permit · United Kingdom \(GB\)/);
    expect(permit).toMatch(/Today: restricted \(platform default list\)/);
    expect(permit).toMatch(/3 players have declared this country/);
  });
  it('a country that is not listed gets its name and an honest "no count" (never a made-up 0); a non-ISO code is refused in words', () => {
    const unlisted = text(render(<TargetSummary code="NZ" change="restrict" />, { data: [[K.geo({ view: 'all' }), geo()]] }));
    expect(unlisted).toMatch(/Restrict · New Zealand \(NZ\)/);
    expect(unlisted).toMatch(/Not on the list today, so it is permitted\. No player count is shown for a country that is not listed/);
    expect(unlisted).not.toMatch(/0 players/);
    expect(text(render(<TargetSummary code="ZZ" change="restrict" />, { data: [[K.geo({ view: 'all' }), geo()]] }))).toMatch(/“ZZ” is not an ISO 3166-1 country code/);
    expect(text(render(<TargetSummary code="P" change="restrict" />, { data: [[K.geo({ view: 'all' }), geo()]] }))).toBe('');
  });
  it('a country with a change pending shows the reference and no second proposal button', () => {
    const html = view(geo({ items: [country({ code: 'PT', name: 'Portugal', status: 'permitted', origin: 'none', pendingRef: 'AR-1A2B3C' })] }));
    expect(text(html)).toMatch(/Change pending · AR-1A2B3C/);
    expect(buttons(html).filter((b) => /Propose/.test(b))).toEqual([]);
  });
  it('a role that cannot propose sees no Propose buttons', () => {
    const html = view(geo({ controls: { canPropose: false } }));
    expect(buttons(html).filter((b) => /Propose/.test(b))).toEqual([]);
  });
  it('the page header button is disabled for a role that cannot propose (server-enforced as well)', () => {
    const html = render(<GeoPage />, { data: [[K.geo({ view: 'all' }), geo({ controls: { canPropose: false } })]] });
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?Propose change/);
  });
  it('the request list and the “how decided” copy are shown without any evasion hint', () => {
    const html = view(geo());
    const t = text(html);
    expect(t).toMatch(/Restrict Portugal \(PT\)/);
    expect(t).toMatch(/How a player’s region is determined/);
    expect(t).toMatch(/Every gambling route checks the region on the server/);
    expect(t).not.toMatch(/\bVPN\b|proxy|spoof|bypass|workaround|circumvent/i);
  });
  it('empty view: “No countries match” and no table rows', () => {
    const t = text(view(geo({ items: [], counts: { all: 0, restricted: 0, permitted: 0, pending: 0 } })));
    expect(t).toMatch(/No countries match/);
  });
  it('no pending requests: the list says so', () => {
    expect(text(view(geo({ requests: [], kpis: { restricted: 1, permittedOverrides: 0, playersInRestricted: 0, pending: 0 } })))).toMatch(/No change requests yet/);
  });
});

// ── C6 self-exclusion and cooling-off ──────────────────────────────────────────────────────────

describe('C6 self-exclusion and cooling-off', () => {
  const key = K.exclusions({ view: 'active', page: 1, pageSize: 20 });

  it('is view + regulator export only: no control ends, shortens, lifts or edits an exclusion', () => {
    const html = render(<ExclusionsPage />, { data: [[key, exclusions()]] });
    const t = text(html);
    expect(t).toMatch(/Admins can only view and export/);
    expect(t).toMatch(/Admins cannot/);
    expect(t).toMatch(/Shorten or lift an exclusion/);
    expect(buttons(html)).toContain('Export for regulator');
    for (const b of buttons(html)) expect(b).not.toMatch(/\b(end|shorten|lift|remove|reopen|reinstate|edit|delete|revoke|reduce)\b/i);
    for (const o of EXCLUSION_VIEW_OPTIONS) expect(t).toContain(o.label);
    guard(html);
  });
  it('shows players by @handle or GP- id, the end date (or “No end date” for a permanent exclusion) and the source', () => {
    const t = text(render(<ExclusionsPage />, { data: [[key, exclusions()]] }));
    expect(t).toMatch(/@orbit_fan/);
    expect(t).toMatch(/GP-20119/);
    expect(t).toMatch(/6 months/);
    expect(t).toMatch(/No end date/);
    expect(t).toMatch(/Player request/);
    expect(t).not.toMatch(/@\w+@|\b[\w.]+@[\w.]+\.[a-z]{2,}\b/); // never an e-mail address
  });
  it('a reopening request states the cool-down and that it cannot be shortened', () => {
    const t = text(render(<ExclusionsPage />, { data: [[key, exclusions()]] }));
    expect(t).toMatch(/Reopening: 24 h cool-down/);
    expect(t).toMatch(/Cool-down ends .* — cannot be shortened/);
  });
  it('states the scope honestly: only the players’ own requests exist; nothing reopens automatically after a long exclusion', () => {
    const t = text(render(<ExclusionsPage />, { data: [[key, exclusions()]] }));
    expect(t).toMatch(/no national register is imported/);
    expect(t).toMatch(/Nothing reopens automatically after a long exclusion/);
  });
  it('the export button is disabled for a role without export rights', () => {
    const html = render(<ExclusionsPage />, { data: [[key, exclusions({ controls: { canExport: false, canSeePersonalData: false } })]] });
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?Export for regulator/);
  });
  it('empty: “Nothing in this view”', () => {
    const t = text(render(<ExclusionsPage />, { data: [[key, exclusions({ items: [], total: 0, counts: { active: 0, ending: 0, reinstatement: 0, ended: 0 } })]] }));
    expect(t).toMatch(/Nothing in this view/);
    expect(t).toMatch(/Records appear here when a player starts a break or a self-exclusion/);
  });
});

// ── C7 responsible-gaming reports ──────────────────────────────────────────────────────────────

describe('C7 responsible-gaming reports', () => {
  const key = K.rg(30);

  it('small-cell suppression (fx12 security#15): a masked cell is printed "< 5", never as 0, and the page says why', () => {
    const masked = rgReport({
      kpis: {
        playersWithLimit: { count: null, of: 80, pct: 33 },
        playersWithPendingChange: null,
        breaksStarted: { coolingOff: null, selfExclusion: 3 },
        realityCheckAnswers: { continue: 6, history: null, break: null, total: null },
      },
      limitStock: [{ type: 'deposit', label: 'Deposit limit', players: null }, { type: 'loss', label: 'Loss limit', players: 11 }],
      breaks: { ...rgReport().breaks, weeks: [{ weekStart: '2026-11-02', label: 'W1', values: { deposit: null, loss: 0 } }], total: null },
      suppression: { applied: true, threshold: 5, maskedCells: 6 },
    });
    const html = render(<RgReportsPage />, { data: [[key, masked]] });
    const t = text(html).replace(/&lt;/g, '‹'); // the markup carries &lt;; ‹ stands for it so the text helper does not read it as a tag
    expect(t).toMatch(/‹ 5 of 80 active players have at least one limit/);
    expect(t).toMatch(/Cooling-off ‹ 5 · self-exclusion 3 in 30 days/);
    expect(t).toMatch(/Continue 6 · history ‹ 5 · break ‹ 5/);
    expect(t).toMatch(/‹ 5 players/);
    expect(t).toMatch(/Small counts are hidden for your role: a cell of 1 to 4 players is shown as “‹ 5” \(6 cells are masked in this view\)/);
    // a masked bucket is not "nothing recorded"
    expect(t).not.toMatch(/Nothing was recorded in this period\.[^]*Nothing was recorded in this period\./);
    expect(html).toMatch(/Breaks started per week: W1 &lt; 5\/0/);
    expect(t).not.toMatch(/NaN|Infinity/);
  });
  it('a role with aml.read gets exact numbers and no suppression note', () => {
    expect(render(<RgReportsPage />, { data: [[key, rgReport()]] })).not.toContain('rg-suppression-note');
  });

  it('shows aggregated indicators, accessible bar charts, “not measured” and the no-marketing note', () => {
    const html = render(<RgReportsPage />, { data: [[key, rgReport()]] });
    const t = text(html);
    expect(t).toMatch(/33%/);
    expect(t).toMatch(/26 of 80 active players have at least one limit/);
    expect(t).toMatch(/Cooling-off 5 · self-exclusion 3 in 30 days/);
    expect(t).toMatch(/Continue 6 · history 2 · break 1/);
    expect(t).toMatch(/Limits set per week/);
    expect(t).toMatch(/Breaks started per week/);
    expect(t).toMatch(/Not measured in this build/);
    expect(t).toMatch(/Time spent per session/);
    expect(t).toMatch(/Never used to target players with marketing/);
    expect(html.match(/role="img"/g)?.length).toBe(2);
    expect(html).toMatch(/aria-label="Limits set per week: W1 3\/1; W2 7\/2; W3 0\/0; W4 11\/4"/);
    expect(buttons(html)).toContain('Export CSV');
    for (const d of [7, 30, 90]) expect(t).toContain(`Last ${d} days`);
    // aggregates only: no player handle, id, e-mail
    expect(t).not.toMatch(/@\w+|GP-\d{3,}/);
    guard(html);
  });
  it('no active players: the share shows a dash instead of a made-up percentage', () => {
    const t = text(render(<RgReportsPage />, { data: [[key, rgReport({ kpis: { playersWithLimit: { count: 0, of: 0, pct: null }, playersWithPendingChange: 0, breaksStarted: { coolingOff: 0, selfExclusion: 0 }, realityCheckAnswers: { continue: 0, history: 0, break: 0, total: 0 } } })]] }));
    expect(t).toMatch(/Players with a limit\s+(Demo\s+)?—/);
    expect(t).toMatch(/No reminders answered in this period/);
    expect(t).not.toMatch(/NaN|Infinity/);
  });
  it('an empty period says so in words instead of drawing empty bars', () => {
    const empty = weeks([[0, 0], [0, 0]]);
    const t = text(render(<RgReportsPage />, { data: [[key, rgReport({ limitsSet: { ...rgReport().limitsSet, weeks: empty, total: 0 }, breaks: { ...rgReport().breaks, weeks: empty, total: 0 } })]] }));
    expect(t.match(/Nothing was recorded in this period/g)?.length).toBe(2);
  });
  it('GroupedBars: legend, y-axis ticks as whole numbers, one bar per series per week', () => {
    const html = render(
      <GroupedBars
        title="Limits set per week"
        subtitle="by type"
        series={[{ key: 'deposit', label: 'Deposit limit' }, { key: 'loss', label: 'Loss limit' }]}
        weeks={weeks([[3, 1], [7, 2], [11, 4]])}
      />,
    );
    const t = text(html);
    expect(t).toMatch(/Deposit limit/);
    expect(t).toMatch(/Loss limit/);
    expect(t).toMatch(/0\s+3\s+6\s+9\s+12/);
    expect(html.match(/title="(Deposit|Loss) limit: \d+"/g)?.length).toBe(6);
  });
});

// ── S4 API settings ────────────────────────────────────────────────────────────────────────────

describe('S4 API settings', () => {
  const key = K.apiSettings();

  it('is read-only: secrets are masked, never shown, and the page says there are no keys or webhooks to show', () => {
    const html = render(<ApiSettingsPage />, { data: [[key, apiSettings()]] });
    const t = text(html);
    expect(t).toMatch(/Read-only view/);
    expect(t).toMatch(/Never shown — only whether each slot is configured/);
    expect(html).toMatch(/aria-label="masked value"[^>]*>••••••••</);
    expect(t).toMatch(/Configured/);
    expect(t).toMatch(/Not set/);
    expect(t).toMatch(/No outbound webhook endpoint exists in this build/);
    expect(t).toMatch(/Machine API keys do not exist in this build/);
    expect(t).toMatch(/Not supported in this build/);
    expect(t).toMatch(/Secrets are never shown or exported/);
    expect(t).not.toMatch(/sk_(live|test)_|Bearer\s+\S{10,}|0x[0-9a-fA-F]{64}|-----BEGIN/);
    expect(buttons(html).filter((b) => /reveal|show|copy|rotate|generate|create (a )?key|new key/i.test(b))).toEqual([]);
    guard(html);
  });
  it('non-secret values can be proposed (four-eyes); a pending proposal replaces the button with its reference', () => {
    const html = render(<ApiSettingsPage />, { data: [[key, apiSettings()]] });
    const t = text(html);
    expect(buttons(html).filter((b) => b === 'Propose change').length).toBe(2); // THROTTLE_LIMIT + CORS (the other is pending)
    expect(t).toMatch(/Change pending · AR-77AA11/);
    expect(t).toMatch(/Change requests/);
    expect(t).toMatch(/Change THROTTLE_LIMIT/);
    expect(t).toMatch(/approving records the decision; the value changes when the configuration is rolled out/);
  });
  it('a role that cannot propose sees the values but no Propose button', () => {
    const html = render(<ApiSettingsPage />, { data: [[key, apiSettings({ controls: { canPropose: false } })]] });
    expect(buttons(html).filter((b) => /Propose/.test(b))).toEqual([]);
    expect(text(html)).toMatch(/120/);
  });
  it('the System tab row only lists tabs the role can open (Support-like permissions show none)', () => {
    const html = render(<ApiSettingsPage />, { data: [[key, apiSettings()]], permissions: ['system.config.manage'] });
    expect(html).toMatch(/API settings/);
    expect(html).toMatch(/System configuration/);
    expect(html).not.toMatch(/>Admin roles</);
    expect(html).not.toMatch(/>Security</);
  });
});

// ── S5 security ────────────────────────────────────────────────────────────────────────────────

describe('S5 security', () => {
  const key = K.security();

  it('shows MFA coverage, sessions, the failed-login log, the policy and the admins — read-only', () => {
    const html = render(<SecurityPage />, { data: [[key, security()]] });
    const t = text(html);
    expect(t).toMatch(/2FA coverage\s+(Demo\s+)?88%/);
    expect(t).toMatch(/7 of 8 active admins/);
    expect(t).toMatch(/Active sessions\s+(Demo\s+)?2/);
    expect(t).toMatch(/Failed sign-ins\s+(Demo\s+)?3\s+Last 24 h · 1 account\(s\) locked/);
    expect(t).toMatch(/This session/);
    expect(t).toMatch(/Chrome on Linux/);
    expect(t).toMatch(/Failed sign-in/);
    expect(t).toMatch(/Account locked/);
    expect(t).toMatch(/invalid code/);
    expect(t).toMatch(/New Admin/);
    expect(t).toMatch(/Missing/);
    expect(t).toMatch(/Locked platform rule|Authenticator required/);
    expect(html).toMatch(/aria-label="Locked platform rule"/);
    // no control to terminate a session, unlock, reset a 2FA or edit policy from here
    for (const b of buttons(html)) expect(b).not.toMatch(/terminate|revoke|kick|sign out|unlock|reset|disable|turn off|edit/i);
    guard(html);
  });
  it('never labels something “enforced” that is not: the IP allowlist and hardware keys are “Not configured”', () => {
    const t = text(render(<SecurityPage />, { data: [[key, security()]] }));
    expect(t).toMatch(/IP allowlist/);
    expect(t.match(/Not configured/g)?.length).toBeGreaterThanOrEqual(2);
    expect(t).toMatch(/No allowlist is configured in this deployment/);
  });
  it('MFA below 100% is shown as a problem (danger tone), 100% is not', () => {
    expect(render(<SecurityPage />, { data: [[key, security()]] })).toMatch(/text-text-danger[^>]*>[^<]*7 of 8 active admins/);
    expect(render(<SecurityPage />, { data: [[key, security({ kpis: { ...security().kpis, mfaCoverage: { enrolled: 8, total: 8, pct: 100 } } })]] })).toMatch(/text-text-success[^>]*>[^<]*8 of 8 active admins/);
  });
  it('audit chain: not checked yet / intact / broken are three different, honest statements', () => {
    const intact = { at: NOW, by: 'K. Osei', ok: true, checked: 1280, headHash: 'ab'.repeat(32), firstBrokenSeq: null, problem: null };
    const broken = { ...intact, ok: false, firstBrokenSeq: '77', problem: 'row hash does not match' };
    const never = text(render(<SecurityPage />, { data: [[key, security()]] }));
    expect(never).toMatch(/The chain has not been checked from this console yet/);
    expect(never).toMatch(/Not checked/);
    const ok = text(render(<SecurityPage />, { data: [[key, security({ kpis: { ...security().kpis, auditChain: intact } })]] }));
    expect(ok).toMatch(/Intact/);
    expect(ok).toMatch(/Every row matches its hash and the previous row/);
    expect(ok).toMatch(/1,280 rows checked/);
    const bad = text(render(<SecurityPage />, { data: [[key, security({ kpis: { ...security().kpis, auditChain: broken } })]] }));
    expect(bad).toMatch(/BROKEN/);
    expect(bad).toMatch(/The chain is broken/);
    expect(bad).toMatch(/First broken row #77 — row hash does not match/);
    expect(bad).not.toMatch(/Every row matches/);
  });
  it('the check only reads: the page says it never repairs, rewrites or deletes a row', () => {
    expect(text(render(<SecurityPage />, { data: [[key, security()]] }))).toMatch(/never repairs, rewrites or deletes a row/);
  });
  it('Verify audit chain is offered with audit.read and replaced by an explanation without it', () => {
    const can = render(<SecurityPage />, { data: [[key, security()]] });
    expect(buttons(can)).toContain('Verify audit chain');
    const cannot = render(<SecurityPage />, { data: [[key, security({ controls: { canVerifyChain: false, canSeePeople: true } })]] });
    expect(buttons(cannot)).not.toContain('Verify audit chain');
    expect(text(cannot)).toMatch(/Your role cannot run the check \(needs audit\.read and system\.read\)/);
  });
  it('truth#8: the page describes what is enforced — exports ask for a reason, not a code', () => {
    const t = text(render(<SecurityPage />, { data: [[key, security()]] }));
    expect(t).toMatch(/Approvals, restrictions and configuration changes ask for a fresh authenticator code; exports ask for a written reason and are audited/);
    expect(t).not.toMatch(/Every sensitive action asks for a fresh 2FA code/);
    expect(t).toMatch(/One run is shared by everybody/);
  });
  it('fx8: a cached result says so, when it was computed and when a new run is allowed', () => {
    const cached = { at: NOW, computedAt: '2026-12-01T09:50:00.000Z', cached: true, nextRunAt: '2026-12-01T09:55:00.000Z', by: 'S. Iyer', ok: true, checked: 1280, headHash: 'ab'.repeat(32), firstBrokenSeq: null, problem: null };
    const t = text(render(<ChainCheckView check={cached} fresh />));
    expect(t).toMatch(/computed 1 Dec 2026, 09:50 UTC by S\. Iyer/);
    expect(t).toMatch(/Cached result: this is the last run, returned as it was — nothing was recomputed now\./);
    expect(t).toMatch(/A new run is allowed after 1 Dec 2026, 09:55 UTC/);
    expect(t).not.toMatch(/just now/);
    const fresh = text(render(<ChainCheckView check={{ ...cached, cached: false, nextRunAt: undefined }} fresh />));
    expect(fresh).toMatch(/computed just now by S\. Iyer/);
    expect(fresh).not.toMatch(/Cached result/);
  });
  it('ChainCheckView renders each state on its own', () => {
    expect(text(render(<ChainCheckView check={null} />))).toMatch(/has not been checked/);
    const ok = { at: NOW, by: 'S. Iyer', ok: true, checked: 3, headHash: 'cd'.repeat(32), firstBrokenSeq: null, problem: null };
    expect(text(render(<ChainCheckView check={ok} fresh />))).toMatch(/computed just now by S\. Iyer/);
    expect(text(render(<ChainCheckView check={{ ...ok, ok: false, firstBrokenSeq: null, problem: null }} />))).toMatch(/First broken row #\? — unknown problem/);
  });
  it('empty sessions and an empty failed-login log say so', () => {
    const t = text(render(<SecurityPage />, { data: [[key, security({ sessions: [], failedLogins: [] })]] }));
    expect(t).toMatch(/No active sessions/);
    expect(t).toMatch(/No failed sign-ins/);
  });
});

// ── S6 system configuration ────────────────────────────────────────────────────────────────────

describe('S6 system configuration', () => {
  const key = K.config();

  it('REAL_MONEY_ENABLED is shown as false, locked and read-only — no control, toggle or request for it', () => {
    const html = render(<ConfigPage />, { data: [[key, config()]] });
    const t = text(html);
    expect(t).toMatch(/Real money is off — read-only/);
    expect(t).toMatch(/REAL_MONEY_ENABLED = false/);
    expect(t).toMatch(/there is no control, request or endpoint that can change it/);
    expect(html).not.toMatch(/real[-_ ]?money[^<]{0,40}(role="switch"|type="checkbox")/i);
    for (const b of buttons(html)) expect(b).not.toMatch(/real[ -]?money/i);
    guard(html);
  });
  it('maintenance mode: off, not-yet-written, on right now and set-but-outside-its-window are four different statements', () => {
    const none = text(render(<ConfigPage />, { data: [[key, config()]] }));
    expect(none).toMatch(/No maintenance setting has been written yet/);
    expect(none).toMatch(/Version —/);
    const off = text(render(<ConfigPage />, { data: [[key, config({ maintenance: { ...config().maintenance, value: { ...MAINT_VALUE, active: false }, meta: { version: 3, updatedBy: 'S. Iyer', updatedAt: NOW } } })]] }));
    expect(off).toMatch(/Version 3 · updated by S\. Iyer/);
    expect(off).toMatch(/Off/);
    const on = text(render(<ConfigPage />, { data: [[key, config({ maintenance: { ...config().maintenance, value: MAINT_VALUE, effectiveActive: true, meta: { version: 4, updatedBy: 'S. Iyer', updatedAt: NOW } } })]] }));
    expect(on).toMatch(/On right now/);
    expect(on).toMatch(/Wallet upgrade/);
    // runner#0: maintenance only INFORMS — it never says "paused" about an area
    expect(on).toMatch(/Announced as possibly affected \(nothing is switched off by it\): Deposits/);
    expect(on).not.toMatch(/Announced as paused/);
    const waiting = text(render(<ConfigPage />, { data: [[key, config({ maintenance: { ...config().maintenance, value: MAINT_VALUE, effectiveActive: false, meta: { version: 4, updatedBy: 'S. Iyer', updatedAt: NOW } } })]] }));
    expect(waiting).toMatch(/Set, not in its window/);
    // the page is honest that maintenance mode only informs
    expect(on).toMatch(/Maintenance mode informs players\. It does not stop a server route by itself/);
  });
  it('maintenance and feature flags are four-eyes requests: the button asks for a change, never applies one', () => {
    const html = render(<ConfigPage />, { data: [[key, config()]] });
    expect(buttons(html)).toEqual(expect.arrayContaining(['Request a change', 'Edit messages', 'Set web state', 'Open an incident']));
    expect(buttons(html)).toContain('Request off'); // games.enabled is on → ask for it to be switched off
    expect(buttons(html)).not.toContain('Request on'); // deposits.enabled is off but already has a pending request
    for (const b of buttons(html)) expect(b).not.toMatch(/^(enable|disable|turn (on|off)|apply|save now)$/i);
  });
  it('feature flags: a pending change shows its reference; locked and other-flow switches have no button', () => {
    const html = render(<ConfigPage />, { data: [[key, config()]] });
    const t = text(html);
    expect(t).toMatch(/Change pending · AR-5E5E5E/);
    expect(html).toMatch(/aria-label="Locked"/);
    expect(t).toMatch(/Withdrawals are never paused from this screen/);
    expect(t).toMatch(/Owned by the pool circuit breaker/);
    expect(t).toMatch(/Circuit breaker/);
    // exactly one editable switch without a pending request: games.enabled
    expect(buttons(html).filter((b) => /^Request (on|off)$/.test(b)).length).toBe(2); // desktop table + phone card
  });
  it('a role without system.config.manage can read everything but change nothing', () => {
    const html = render(<ConfigPage />, { data: [[key, config({ controls: { canManage: false } })]] });
    expect(buttons(html)).toEqual([]);
    expect(text(html)).toMatch(/Your role can view this but not change it/);
  });
  it('banner messages and the web state: empty and populated', () => {
    expect(text(render(<ConfigPage />, { data: [[key, config()]] }))).toMatch(/No banner messages are set/);
    const t = text(render(<ConfigPage />, { data: [[key, config({ notices: { value: [{ id: 'n1', kind: 'info', title: 'Planned status update', message: 'Nothing is paused.', startsAt: null, endsAt: null, showFrom: null, components: [] }], meta: { version: 2, updatedBy: 'K. Osei', updatedAt: NOW } }, webComponent: { status: 'degraded', note: 'Slow pages', meta: { version: 2, updatedBy: 'K. Osei', updatedAt: NOW }, neverSet: false, sourceLabel: 'Operator-reported by K. Osei' } })]] }));
    expect(t).toMatch(/Planned status update/);
    expect(t).toMatch(/Information/);
    expect(t).toMatch(/Web app on the status page: degraded \(operator-reported\) · Slow pages/);
    expect(t).toMatch(/Operator-reported by K\. Osei/);
    expect(t).not.toMatch(/never set/);
  });
  it('truth#17: a web state nobody ever wrote says so — "operational" is the default, not a measurement', () => {
    const t = text(render(<ConfigPage />, { data: [[key, config()]] }));
    expect(t).toMatch(/Web app on the status page: operational \(operator-reported; never set\)/);
    expect(t).toMatch(/Operator-reported · never set/);
  });
  it('runner#0 / truth#8: the maintenance, notice and incident texts say what really happens', () => {
    const t = text(render(<ConfigPage />, { data: [[key, config()]] }));
    expect(t).toMatch(/banner messages, the web app state and incidents are applied by one admin/);
    expect(t).not.toMatch(/Every change needs a written reason and a fresh 2FA code; maintenance mode and switches also need a second admin\. Real money/);
  });
  it('incidents: empty state, then active and resolved with their public timeline', () => {
    expect(text(render(<ConfigPage />, { data: [[key, config()]] }))).toMatch(/No incidents/);
    const t = text(render(<ConfigPage />, { data: [[key, config({ incidents: { active: [incident()], recent: [incident({ id: 'i2', reference: 'INC-0002', title: 'Slow explorer links', status: 'resolved', resolvedAt: NOW })] } })]] }));
    expect(t).toMatch(/INC-0001/);
    expect(t).toMatch(/Delayed deposit crediting/);
    expect(t).toMatch(/INC-0002/);
    expect(t).toMatch(/Slow explorer links/);
    expect(t).not.toMatch(/No incidents/);
  });
  it('pending requests appear under “Waiting for a second admin”; with none the panel is absent', () => {
    expect(text(render(<ConfigPage />, { data: [[key, config()]] }))).not.toMatch(/Waiting for a second admin/);
    const t = text(render(<ConfigPage />, { data: [[key, config({ requests: [request({ kind: 'maintenance', title: 'Maintenance mode ON · Wallet upgrade', target: { key: 'maintenance', label: 'Maintenance mode', from: 'Off', to: 'On until 2026-12-01T14:00:00.000Z' } })] })]] }));
    expect(t).toMatch(/Waiting for a second admin/);
    expect(t).toMatch(/Maintenance mode ON · Wallet upgrade/);
  });
  it('history: empty, then rows with the admin and reason', () => {
    expect(text(render(<ConfigPage />, { data: [[key, config()]] }))).toMatch(/No changes recorded yet/);
    const t = text(render(<ConfigPage />, { data: [[key, config({ history: [{ seq: '501', at: NOW, action: 'system.setting.updated', label: 'Maintenance mode updated', actor: 'S. Iyer', reason: 'Window agreed with the platform team', target: 'maintenance' }] })]] }));
    expect(t).toMatch(/Maintenance mode updated/);
    expect(t).toMatch(/S\. Iyer/);
    expect(t).toMatch(/Window agreed with the platform team/);
    expect(t).toMatch(/Every write is recorded by the store itself/);
  });
});

// ── regression guards on the source ────────────────────────────────────────────────────────────

describe('source guards', () => {
  const dirs = ['compliance', 'system'].map((d) => join(__dirname, '../src/components/admin', d));
  const files = dirs.flatMap((dir) =>
    readdirSync(dir)
      .filter((f) => /\.(tsx?|ts)$/.test(f))
      .map((f) => [`${dir.split('/').at(-1)}/${f}`, readFileSync(join(dir, f), 'utf8')] as const),
  );
  it('covers every file of both folders', () => {
    expect(files.length).toBeGreaterThanOrEqual(12);
  });
  it('no raw hex colours or inline colour styles — tokens only', () => {
    for (const [f, src] of files) {
      expect(src, `${f}: raw hex`).not.toMatch(/(?<![&\w])#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?\b(?!;)/);
      expect(src, `${f}: inline colour`).not.toMatch(/style=\{\{[^}]*(color|background)/);
    }
  });
  it('no file passes an inline array / object literal as the categories of a ReasonDialog (it would wipe the typed reason + 2FA code on every render)', () => {
    for (const [f, src] of files) expect(src, `${f}: inline categories`).not.toMatch(/categories=\{\s*[[{]/);
  });
  it('no dangerouslySetInnerHTML, no eval, no browser storage of anything typed', () => {
    for (const [f, src] of files) {
      expect(src, f).not.toMatch(/dangerouslySetInnerHTML|\beval\(|new Function\(/);
      expect(src, `${f}: storage`).not.toMatch(/localStorage|sessionStorage|indexedDB/);
    }
  });
  it('no float money: the screens format digit strings, never parseFloat / Number() of an amount', () => {
    for (const [f, src] of files) expect(src, `${f}: float`).not.toMatch(/parseFloat\(|Number\(\s*[a-z.]*(amount|balance)/i);
  });
  it('the export dialog never pre-checks “include @handles” (consent is never pre-checked)', () => {
    const src = files.find(([f]) => f.endsWith('shared.tsx'))![1];
    expect(src).toMatch(/const \[include, setInclude\] = React\.useState\(false\)/);
    expect(src).toMatch(/setInclude\(false\)/);
  });
  it('the exclusion screen has no mutation hook at all (view + export only)', () => {
    const src = files.find(([f]) => f.endsWith('exclusions-page.tsx'))![1];
    expect(src).toMatch(/useExportExclusions/);
    const hooks = [...src.matchAll(/\buse[A-Z]\w+/g)].map((m) => m[0]);
    for (const h of hooks) expect(h, h).not.toMatch(/Shorten|Lift|End|Cancel|Reopen|Edit|Update|Delete|Remove|Reinstate/);
  });
  it('there is no hook, in the API layer, that could end or shorten an exclusion, freeze an account or change REAL_MONEY_ENABLED', () => {
    const api = readFileSync(join(__dirname, '../src/lib/api/admin-compliance.ts'), 'utf8');
    const hooks = [...api.matchAll(/export const (use\w+)/g)].map((m) => m[1]!);
    expect(hooks.length).toBeGreaterThan(20);
    for (const h of hooks) expect(h, h).not.toMatch(/Freeze|Shorten|Lift|EndExclusion|RealMoney|Payout|SetWinner|Balance|Odds/i);
    expect(api.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')).not.toMatch(/REAL_MONEY/);
  });
});

// ── fx13: wave-3 verification pass 2 ───────────────────────────────────────────────────────────

describe('fx13 · C4 sanctions: controls follow the permission of their route (truth#7 / truth#22)', () => {
  const key = K.sanctions({ view: 'needs_review', page: 1, pageSize: 20 });
  it('a role that cannot run a screening (aml.screen) gets no button and a visible sentence', () => {
    const html = render(<SanctionsPage />, { data: [[key, sanctions({ controls: { canRun: false } })]] });
    expect(buttons(html)).not.toContain('Run a screening');
    expect(text(html)).toMatch(/Your role can view screenings but not run one: running a screening needs the “Run sanctions screenings” permission/);
  });
  it('the button is shown when the API says the role may run one, and the sentence is not', () => {
    const html = render(<SanctionsPage />, { data: [[key, sanctions({ controls: { canRun: true } })]] });
    expect(buttons(html)).toContain('Run a screening');
    expect(text(html)).not.toMatch(/Your role can view screenings but not run one/);
  });
  it('while the permissions are unknown (nothing loaded) there is no button at all', () => {
    expect(buttons(render(<SanctionsPage />))).not.toContain('Run a screening');
  });
});

describe('fx13 · C3 cases: the footnote names the permission that is missing, and escalation is only a status (truth#3 / truth#22)', () => {
  const key = K.cases({ view: 'open', page: 1, pageSize: 20 });
  const detailKey = K.caseDetail('case-1');
  const ro = (perms: string[]) => text(render(<CasesPage />, { data: [[key, cases()], [detailKey, caseDetail()]], permissions: perms }));
  it('no aml.note → "can decide but not add notes"; no aml.resolve → "can add notes but not decide"; neither → read-only', () => {
    expect(ro(['aml.read', 'aml.resolve'])).toMatch(/Your role can decide cases but not add notes/);
    expect(ro(['aml.read', 'aml.note'])).toMatch(/Your role can add notes but not decide cases/);
    expect(ro(['aml.read'])).toMatch(/Read-only: your role can view cases but not decide or add notes/);
    expect(ro(['aml.read', 'aml.note', 'aml.resolve'])).not.toMatch(/Your role can (decide|add notes)|Read-only: your role/);
  });
  it('the KPI says it is a status mark with no further workflow — no MLRO, nobody is "waiting for a decision"', () => {
    const t = ro(['aml.read', 'aml.note', 'aml.resolve']);
    expect(t).toMatch(/Marked escalated/);
    expect(t).toMatch(/Marked escalated, no further workflow in this build/);
    expect(t).not.toMatch(/Waiting for a decision/);
    expect(t).not.toMatch(/MLRO/);
  });
});

describe('fx13 · S6 maintenance (truth#8) and mobile flags (truth#9)', () => {
  const key = K.config();
  const withValue = (value: typeof MAINT_VALUE | null, effectiveActive: boolean) =>
    render(<ConfigPage />, { data: [[key, config({ maintenance: { ...config().maintenance, value, effectiveActive, meta: { version: 4, updatedBy: 'S. Iyer', updatedAt: NOW } } })]] });
  it('a finished window says "ended", labels the block as the last setting and does not read as "off until …"', () => {
    const t = text(withValue({ ...MAINT_VALUE, active: false, endsAt: '2026-11-30T18:22:00.000Z' }, false));
    expect(t).toMatch(/Last setting \(not announced now\)/);
    expect(t).toMatch(/ended 30 Nov 2026/);
    expect(t).not.toMatch(/until 30 Nov 2026/);
  });
  it('a live window still says "until" and has no "last setting" label', () => {
    const t = text(withValue(MAINT_VALUE, true));
    expect(t).toMatch(/until 1 Dec 2026/);
    expect(t).not.toMatch(/Last setting \(not announced now\)/);
  });
  it('a flag with a pending request shows the "Change pending" pill on the phone card too', () => {
    const html = render(<ConfigPage />, { data: [[key, config()]] });
    // the card list (mobile) and the table (desktop) are both in the markup: the pill must appear in BOTH
    const pills = html.match(/Change pending · AR-5E5E5E/g) ?? [];
    expect(pills.length).toBe(2);
  });
});

describe('fx13 · S5 sign-in policy rows (runner#0)', () => {
  it('a long value sits UNDER the description, in the text column — never beside the title', () => {
    const long = 'Fresh code: approvals, restrictions, configuration · Exports: reason + audit';
    const html = render(<SecurityPage />, { data: [[K.security(), security({ policies: [{ key: 'reauth', label: 'Re-authenticate for sensitive actions', detail: 'A fresh authenticator code is needed.', state: 'enforced', locked: false, value: long }] })]] });
    const row = html.match(/<li[^>]*data-testid="policy-row"[\s\S]*?<\/li>/)?.[0] ?? '';
    expect(row).toContain(long);
    // the value belongs to the shrinkable text column (min-w-0 flex-1), the pill is the only pinned element
    expect(row).toMatch(/min-w-0 flex-1 basis-0 flex-col[\s\S]*data-testid="policy-value"[\s\S]*shrink-0/);
    expect(row.indexOf('data-testid="policy-value"')).toBeLessThan(row.indexOf('Enforced'));
  });
});

describe('fx13 · C5 restricted countries (truth#18)', () => {
  it('the permit dialog states the different-ROLE rule up front; a restriction keeps the plain notice', () => {
    expect(FOUR_EYES_PERMIT_NOTICE).toMatch(/approver must hold a DIFFERENT ROLE than you/);
    expect(FOUR_EYES_NOTICE).not.toMatch(/DIFFERENT ROLE/);
    expect(readFileSync(join(__dirname, '../src/components/admin/compliance/geo-page.tsx'), 'utf8')).toMatch(
      /fourEyes=\{change === 'permit' \? FOUR_EYES_PERMIT_NOTICE : FOUR_EYES_NOTICE\}/,
    );
  });
});

describe('verify3 power#3 — a compliance / system request whose requester is disabled cannot be approved', () => {
  const card = (r: ChangeRequestRow) => render(<ChangeRequestCard row={r} scope="compliance" />);
  const approveDisabled = (html: string) => /<button[^>]*\sdisabled=""[^>]*>(?:(?!<\/button>)[\s\S])*Approve/.test(html);
  it('Approve is disabled with the notice; Decline stays', () => {
    const html = card(request({ requesterState: 'disabled', requesterNote: 'The admin who asked for this is no longer active.' }));
    expect(html).toMatch(/data-requester-state="disabled"/);
    expect(text(html)).toMatch(/Requester disabled/);
    expect(approveDisabled(html)).toBe(true);
    expect(buttons(html)).toContain('Decline');
  });
  it('an active requester shows no notice and an enabled Approve', () => {
    const html = card(request({ requesterState: 'active' }));
    expect(html).not.toMatch(/data-requester-state/);
    expect(approveDisabled(html)).toBe(false);
  });
});
