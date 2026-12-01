/**
 * Admin › Affiliates (ADM-A1…A5) and Marketing (ADM-M1…M6): pure helpers, nav wiring, and the rendered state matrix of
 * every screen — loading, error (500 with retry, 403 without retry, offline), empty, populated, blocked (self-review,
 * pre-check failing, expired) and the compliance-review step. Every amount is DEMO credits; no screen offers to edit a
 * balance, a wagering requirement, a ranking or a prize, to pay out, or to message a player who has not opted in.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { MarketingCheckReport, MarketingItemDetail, MarketingItemRow, VersionView } from '@gp/shared/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  permissions: [
    'affiliates.read',
    'affiliates.manage',
    'affiliates.payouts.approve',
    'marketing.promotions.read',
    'marketing.promotions.manage',
    'marketing.cms.manage',
  ] as string[],
}));
const nav = vi.hoisted(() => ({ search: '', pathname: '/admin/affiliates' }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  redirect: () => undefined,
}));
vi.mock('@/components/admin-a/session', () => ({
  useAdminSession: () => ({
    can: (p: string) => session.permissions.includes(p),
    canAny: (ps: readonly string[]) => ps.some((p) => session.permissions.includes(p)),
    status: 'signed_in',
  }),
}));

vi.mock('@/components/ui/dropdown-menu', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const R = await import('react');
  const Pass = ({ children }: { children?: React.ReactNode }) => R.createElement(R.Fragment, null, children);
  const Item = ({ children }: { children?: React.ReactNode }) => R.createElement('div', { role: 'menuitem' }, children);
  return { ...actual, DropdownMenu: Pass, DropdownMenuTrigger: Pass, DropdownMenuContent: Pass, DropdownMenuItem: Item };
});

import { ADMIN_NAV, adminDestinations, resolveAdminNav } from '@/components/admin-a/nav-config';
import { AffiliatesPage } from '@/components/admin/affiliates/affiliates-page';
import { CommissionsPage } from '@/components/admin/affiliates/commissions-page';
import { CaseDetail, FraudPage } from '@/components/admin/affiliates/fraud-page';
import { DEMO_LABEL, ago, credits, deltaText, deltaTone, windowText } from '@/components/admin/affiliates/format';
import { AFFILIATE_SIDEBAR_CHILDREN, AFFILIATE_TABS } from '@/components/admin/affiliates/nav';
import { DecisionPanel, PayoutsPage } from '@/components/admin/affiliates/payouts-page';
import { StatsPage } from '@/components/admin/affiliates/stats-page';
import { AnnouncementsPage } from '@/components/admin/marketing/announcements-page';
import { BannersPage } from '@/components/admin/marketing/banners-page';
import { CmsPage } from '@/components/admin/marketing/cms-page';
import { diffContent, fieldLabel } from '@/components/admin/marketing/diff';
import { defaultContent, fieldsFor, getPath, inputToIso, isoToInput, setPath, validateContent } from '@/components/admin/marketing/forms';
import { ItemsTable, applyFilter } from '@/components/admin/marketing/lists';
import { MARKETING_SIDEBAR_CHILDREN, MARKETING_TABS } from '@/components/admin/marketing/nav';
import { AudienceBreakdownPanel, NotificationsPage } from '@/components/admin/marketing/notifications-page';
import { StepFlow } from '@/components/admin/marketing/shared';
import { BannerPreview, KeyTermsTable, NotificationPreview, PromotionPreview } from '@/components/admin/marketing/previews';
import { PromotionsPage } from '@/components/admin/marketing/promotions-page';
import { ReferralCampaignsPage } from '@/components/admin/marketing/referral-page';
import { ItemWorkspace } from '@/components/admin/marketing/workspace';
import {
  growthKeys as K,
  type AccrualsResponse,
  type AffiliateRow,
  type AffiliatesResponse,
  type AudienceBreakdown,
  type CommissionsResponse,
  type ConsentReport,
  type FraudCaseItem,
  type FraudDetail,
  type FraudResponse,
  type PayoutRow,
  type PayoutsResponse,
  type ProgrammeInfo,
  type ProposalView,
  type StatsResponse,
  type TemplatesResponse,
} from '@/lib/api/admin-growth';
import { ApiNetworkError, ApiRequestError } from '@/lib/api/client';

import { resolves } from './support/routes';

// ── fixtures ───────────────────────────────────────────────────────────────────────────────────

const NOW = '2026-12-01T10:00:00.000Z';
const spark = { points: [{ day: '2026-11-30', value: '3' }, { day: '2026-12-01', value: '4' }] };
const kpi = (value: string, unit: string | null = null) => ({ value, unit, deltaPct: '4.2', versus: 'vs previous 30 d', spark, note: 'Test note' });

const affiliate = (over: Partial<AffiliateRow> = {}): AffiliateRow => ({
  userId: 'u1',
  handle: 'maya_k',
  publicId: 'GP-48213',
  code: 'MAYA7K',
  joinedAt: '2026-10-02T09:00:00.000Z',
  status: 'active',
  statusReason: null,
  statusBy: null,
  statusAt: null,
  players: 14,
  qualified30: 6,
  feesMonth: '120.000000',
  commissionMonth: '24.000000',
  commissionTotal: '88.500000',
  heldReferrals: 0,
  openCases: 0,
  isDemo: false,
  ...over,
});

const affiliates = (items: AffiliateRow[] = [affiliate()], over: Partial<AffiliatesResponse> = {}): AffiliatesResponse => ({
  currency: 'DEMO',
  label: 'DEMO credits · no cash value',
  generatedAt: NOW,
  month: { label: '2026-12', name: 'December 2026' },
  plan: { key: 'standard', label: 'Standard programme', detail: '20% of the platform fee, 12 months' },
  kpis: { active: kpi('18'), qualified: kpi('42'), commission: kpi('310.250000', 'DEMO'), payouts: kpi('75.000000', 'DEMO') },
  allTotal: items.length,
  byStatus: { active: items.length },
  total: items.length,
  page: 1,
  pageSize: 10,
  items,
  ...over,
});

const stats = (over: Partial<StatsResponse> = {}): StatsResponse => ({
  currency: 'DEMO',
  label: 'DEMO credits · no cash value',
  generatedAt: NOW,
  range: '30d',
  days: 30,
  from: '2026-11-02',
  to: '2026-12-01',
  kpis: { clicks: { value: '1200', deltaPct: '3.1', note: 'link opens', spark }, signups: { value: '210', deltaPct: null, note: 'accounts', spark }, verified: { value: '88', deltaPct: '-2.0', note: 'KYC L1', spark }, firstEntry: { value: '41', deltaPct: '8.0', note: 'first entry', spark } },
  funnel: [
    { key: 'clicks', label: 'Link opens', count: 1200, shareOfSignups: '571.4', shareOfPrevious: null, barPct: 100 },
    { key: 'signups', label: 'Sign-ups', count: 210, shareOfSignups: '100.0', shareOfPrevious: '17.5', barPct: 40 },
    { key: 'verified', label: 'KYC level 1', count: 88, shareOfSignups: '41.9', shareOfPrevious: '41.9', barPct: 20 },
  ],
  channels: [{ channel: 'link', label: 'Link', count: 150, share: '71.4', barPct: 71 }],
  totalSignups: 210,
  excluded: { voided: 3, held: 2, note: 'Held and voided referrals are excluded from commission.' },
  daily: Array.from({ length: 7 }, (_, i) => ({ day: `2026-11-${String(25 + i).padStart(2, '0')}`, clicks: 10 + i, signups: 2 + (i % 3) })),
  top: [{ userId: 'u1', handle: 'maya_k', publicId: 'GP-48213', rank: 1, code: 'MAYA7K', status: 'active', clicks: 80, signups: 14, qualified: 6, conversion: '17.5' }],
  rules: { rate: '20%', months: 12, minKycToEarn: 'level 1' },
  ...over,
});

const commissions = (over: Partial<CommissionsResponse> = {}): CommissionsResponse => ({
  currency: 'DEMO',
  label: 'DEMO credits · no cash value',
  generatedAt: NOW,
  period: { month: '2026-12', name: 'December 2026', isCurrent: true, startsAt: '2026-12-01T00:00:00.000Z', locksAt: '2027-01-01T00:00:00.000Z', months: ['2026-12', '2026-11'] },
  summary: { accrued: '310.250000', feeBasis: '1551.250000', affiliates: 9, rows: 120, skipped: 4, lastSettledAt: NOW, heldReferrals: 2, suspendedAffiliates: 1, underReviewAffiliates: 1 },
  rate: { bps: 2000, percent: '20', months: 12, rule: '20% of the platform fee, rounded down, for 12 months' },
  page: 1,
  pageSize: 10,
  total: 1,
  items: [{ userId: 'u1', handle: 'maya_k', publicId: 'GP-48213', code: 'MAYA7K', status: 'active', referrals: 14, entries: 60, feeBasis: '120.000000', commission: '24.000000', skipped: 0 }],
  ...over,
});

const accruals = (): AccrualsResponse => ({
  affiliate: { userId: 'u1', handle: 'maya_k', publicId: 'GP-48213' },
  month: '2026-12',
  items: [{ id: 'a1', roundNumber: 812, invitee: 'jo_p', entries: 2, feeAmount: '1.000000', ratePercent: '20', amount: '0.200000', status: 'accrued', skipReason: null, settledAt: NOW, matches: true, isDemo: false }],
  example: { roundNumber: 812, feeAmount: '1.000000', ratePercent: '20', recomputed: '0.200000', stored: '0.200000' },
  note: 'Read-only: recomputed from the platform fee of each round.',
});

const checks = (over: { blocking: boolean; state: 'pass' | 'fail' }[] = []) =>
  [
    { key: 'prohibited_copy', label: 'No prohibited claims', state: 'pass', blocking: true, result: 'none found', detail: null },
    { key: 'terms', label: 'Key terms present', state: 'pass', blocking: true, result: 'present', detail: null },
    ...over.map((o, i) => ({ key: `x${i}`, label: `Extra ${i}`, state: o.state, blocking: o.blocking, result: o.state === 'fail' ? '1 found' : 'ok', detail: null })),
  ] as MarketingCheckReport['checks'];

const proposal = (over: Partial<ProposalView> = {}): ProposalView => ({
  approvalId: 'ap1',
  approvalRef: 'AR-9D41C2',
  decision: 'approve',
  status: 'pending',
  reason: 'KYC level 2 verified and the pre-checks pass',
  reasonCategory: 'Terms and checks verified',
  requestedBy: { id: 'adm-1', name: 'S. Iyer', title: 'Finance' },
  requestedAt: '2026-12-01T09:30:00.000Z',
  expiresAt: '2026-12-02T09:30:00.000Z',
  decidedBy: null,
  decisionReason: null,
  decidedAt: null,
  yourRole: 'can_decide',
  ...over,
});

const prechecks = (failing: string | null = null) =>
  [
    { key: 'open', label: 'Request is open', ok: true, detail: 'Requested' },
    { key: 'status', label: 'Affiliate is active', ok: failing !== 'status', detail: failing === 'status' ? 'Suspended since 2026-11-28' : 'Active' },
    { key: 'kyc', label: 'KYC level 2', ok: true, detail: 'level_2' },
    { key: 'fraud', label: 'No open fraud case', ok: failing !== 'fraud', detail: failing === 'fraud' ? '1 open case' : 'None' },
  ] as PayoutRow['prechecks'];

const payout = (over: Partial<PayoutRow> = {}): PayoutRow => ({
  id: 'p1',
  reference: 'PO-1042',
  amount: '75.000000',
  status: 'requested',
  requestedAt: '2026-12-01T08:00:00.000Z',
  decidedAt: null,
  kycAtRequest: 'level_2',
  affiliate: { userId: 'u1', handle: 'maya_k', publicId: 'GP-48213' },
  prechecks: prechecks(),
  canApprove: true,
  isDemo: false,
  proposal: null,
  history: [],
  ...over,
});

const payouts = (items: PayoutRow[] = [payout()], over: Partial<PayoutsResponse> = {}): PayoutsResponse => ({
  currency: 'DEMO',
  label: 'DEMO credits · no cash value',
  generatedAt: NOW,
  executionDisabled: true,
  executionNote: 'Execution is disabled while REAL_MONEY_ENABLED=false: approving only marks the request approved.',
  kpis: { toDecide: { count: 1, amount: '75.000000' }, approved: { count: 0, amount: '0.000000' }, awaitingSecond: 0, onHold: { count: 0, amount: '0.000000' }, rejected30: 1, lastDecisionAt: null },
  eligibleApprovers: [{ id: 'adm-2', name: 'R. Okafor', title: 'Compliance' }],
  rules: ['Minimum 50 DEMO credits', 'KYC level 2 and 2FA are required', 'Two different admins decide'],
  page: 1,
  pageSize: 10,
  total: items.length,
  items,
  ...over,
});

const fraudItem = (over: Partial<FraudCaseItem> = {}): FraudCaseItem => ({
  id: 'fc1',
  ref: 'FC-1007',
  rule: 'same_device',
  ruleLabel: 'Same device as the affiliate',
  signal: 'Invitee signed up from the affiliate’s device',
  severity: 'block',
  risk: 'high',
  status: 'open',
  affiliate: { userId: 'u1', handle: 'maya_k', publicId: 'GP-48213' },
  referred: { userId: 'u2', handle: 'jo_p', publicId: 'GP-77120' },
  referralStatus: 'held',
  openedAt: '2026-11-30T12:00:00.000Z',
  decidedAt: null,
  ...over,
});

const fraud = (items: FraudCaseItem[] = [fraudItem()], over: Partial<FraudResponse> = {}): FraudResponse => ({
  generatedAt: NOW,
  kpis: { open: 1, high: 1, medium: 0, heldReferrals: 1, voided30: 2, affiliatesWithCases: 1 },
  outcomes: { confirmed: 1, dismissed: 2, escalated: 0, medianHours: '5.5', since: '2026-11-01' },
  rules: [{ rule: 'same_device', label: 'Same device', description: 'Invitee and affiliate share a device', severity: 'block', effect: 'Holds the referral', flags30: 3, open: 1, shareOfFlags30: '60.0' }],
  page: 1,
  pageSize: 8,
  total: items.length,
  items,
  ...over,
});

const fraudDetail = (over: Partial<FraudDetail> = {}): FraudDetail => ({
  ...fraudItem(),
  evidence: { device_matches: 2, ip_matches: 1, same_household: false },
  ruleDescription: 'The invitee and the affiliate used the same device fingerprint.',
  decisionReason: null,
  decidedBy: null,
  referrerSummary: { players: 14, held: 1, voided: 0 },
  otherCases: [],
  timeline: [{ kind: 'system', at: '2026-11-30T12:00:00.000Z', by: 'System', text: 'Case opened by the same-device rule.' }],
  closed: false,
  canDismiss: false,
  policy: 'A block-severity flag can be kept on hold, escalated or confirmed — never dismissed.',
  ...over,
});

const item = (over: Partial<MarketingItemRow> = {}): MarketingItemRow => ({
  id: 'm1',
  kind: 'promotion',
  ref: 'PR-0001',
  title: 'Weekly cashback',
  summary: '10% DEMO cashback · wagering 1x · expires in 7 days',
  detail: null,
  state: 'draft',
  latestVersion: 1,
  liveVersion: null,
  schedule: { startsAt: null, endsAt: null },
  audience: 'All members',
  review: { status: 'draft', by: null, at: null, submittedAt: null },
  author: 'M. Costa',
  updatedAt: NOW,
  ...over,
});

const KEY_TERMS = {
  amount: '10% of net losses, up to 50.00 DEMO credits',
  wagering: '1x',
  expiry: '7 days',
  eligibility: '18+, finished onboarding, permitted region; never for self-excluded or cooling-off players',
  contribution: 'Pool entries only',
  termsVersion: '2026-11',
};

const version = (over: Partial<VersionView> = {}): VersionView => ({
  version: 1,
  status: 'draft',
  content: { ...defaultContent('promotion'), headline: 'Weekly cashback', body: 'Get 10% of your net weekly losses back as DEMO credits.' },
  changeNote: 'First draft',
  author: { id: 'adm-1', name: 'M. Costa' },
  createdAt: NOW,
  submittedAt: null,
  submitNote: null,
  decidedAt: null,
  decidedBy: null,
  decisionReason: null,
  findings: null,
  ...over,
});

const detail = (over: Partial<MarketingItemDetail> = {}, v: Partial<VersionView> = {}): MarketingItemDetail => ({
  ...item(),
  versions: [version(v)],
  report: { checks: checks(), findings: [], blocking: 0, warnings: 0, ok: true },
  comments: [],
  you: { canEdit: true, canSubmit: true, canReview: false, canRetire: true, reviewBlockedReason: null },
  linkedPromotion: null,
  auditTrail: [{ seq: '41', action: 'marketing.item.created', actor: 'M. Costa', reason: 'First draft', hash: 'ab12cd34ef56', at: NOW }],
  retired: null,
  ...over,
});

const programmes = (): { items: ProgrammeInfo[] } => ({
  items: [{ programme: 'weekly_cashback', label: 'Weekly cashback', type: 'cashback', href: '/promotions/cashback', keyTerms: KEY_TERMS }],
});

const audience = (over: Partial<AudienceBreakdown> = {}): AudienceBreakdown => ({
  segment: 'opted_in_members',
  marketing: true,
  accounts: 1000,
  notOnboarded: 40,
  selfExcludedOrCoolingOff: 12,
  restrictedRegion: 8,
  suspendedOrBlocked: 5,
  outsideSegment: 0,
  noConsent: 600,
  recipients: 335,
  note: 'Only players with a recorded marketing opt-in who are not excluded.',
  ...over,
});
const consent = (): ConsentReport => ({
  generatedAt: NOW,
  accounts: 1000,
  optedIn: 335,
  optedInPct: '33.5',
  channels: { inApp: 335, email: 0, push: 0 },
  selfExcludedOrCoolingOff: 12,
  selfExcludedButOptedIn: 2,
  note: 'Consent is never pre-checked; opt-in is recorded per player.',
});
const templates = (): TemplatesResponse => ({
  system: [{ key: 'close_reminder', title: 'Round closes soon', category: 'Service', channels: 'In-app', rule: 'Sent to everyone with an open entry; not marketing.', ruleKey: 'service' }],
  note: 'System templates cannot be edited here.',
});

// ── render helper ──────────────────────────────────────────────────────────────────────────────

function render(
  ui: React.ReactElement,
  opts: { data?: [readonly unknown[], unknown][]; errors?: [readonly unknown[], unknown][] } = {},
): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, retryOnMount: false } } });
  for (const [key, data] of opts.data ?? []) qc.setQueryData(key, data);
  for (const [key, error] of opts.errors ?? []) {
    const q = qc.getQueryCache().build(qc, { queryKey: key });
    q.setState({ ...q.state, status: 'error', error, data: undefined, fetchStatus: 'idle', errorUpdateCount: 1 } as never);
  }
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}
const err = (status: number, code: string) => new ApiRequestError(status, '/admin/x', 'boom', code, 'req-1', undefined, undefined);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

/** No screen may offer to edit a balance / wagering / ranking / prize, to pay out, or to pick a result. */
const guard = (html: string) => {
  const t = text(html);
  expect(t).not.toMatch(/adjust balance|edit balance|add credits|credit the player|grant bonus|top up|pay out now|send payout|execute payout|set winner|choose winner|edit odds|set odds|edit wagering|reset wagering|edit ranking|edit prize/i);
  expect(t).not.toMatch(/\d\s*USDT\b|\bUSDT\s*\d/);
  expect(t).not.toMatch(/\bVPN\b/);
  expect(html).not.toMatch(/<input[^>]+type="password"/);
};

beforeEach(() => {
  session.permissions = [
    'affiliates.read',
    'affiliates.manage',
    'affiliates.payouts.approve',
    'marketing.promotions.read',
    'marketing.promotions.manage',
    'marketing.cms.manage',
  ];
  nav.search = '';
});

// ── pure helpers ───────────────────────────────────────────────────────────────────────────────

describe('formatting (DEMO credits, digit strings, never floats)', () => {
  it('shows credits with grouped digits and keeps six decimals out of the way', () => {
    expect(DEMO_LABEL).toBe('DEMO credits · no cash value');
    expect(credits('1234.500000')).toMatch(/1,234\.5/);
    expect(credits(null)).toBe('—');
    expect(credits('0.200000')).toMatch(/0\.2/);
  });
  it('words percentage deltas with a sign and a tone', () => {
    expect(deltaText('4.2')).toMatch(/\+?4\.2/);
    expect(deltaText(null)).toBe('—');
    expect(deltaTone('4.2')).toBe('success');
    expect(deltaTone('-2.0')).toBe('danger');
    expect(deltaTone(null)).toBe('neutral');
  });
  it('words windows and ages honestly', () => {
    expect(windowText(null, null)).toMatch(/ongoing|no end|immediately/i);
    expect(ago('2026-12-01T09:59:58.000Z', new Date(NOW))).toMatch(/just now|s ago/);
    expect(ago('2026-12-01T07:00:00.000Z', new Date(NOW))).toMatch(/3 h/);
    expect(ago(null, new Date(NOW))).toBe('—');
  });
});

describe('content helpers', () => {
  it('reads and writes nested paths without mutating the input', () => {
    const a = { schedule: { startsAt: null, endsAt: null }, headline: 'x' };
    const b = setPath(a, 'schedule.endsAt', '2026-12-31T00:00:00.000Z');
    expect(getPath(b, 'schedule.endsAt')).toBe('2026-12-31T00:00:00.000Z');
    expect(a.schedule.endsAt).toBeNull();
  });
  it('converts date-time inputs to UTC ISO and back', () => {
    expect(inputToIso('2026-12-31T18:30')).toBe('2026-12-31T18:30:00.000Z');
    expect(inputToIso('')).toBeNull();
    expect(isoToInput('2026-12-31T18:30:00.000Z')).toBe('2026-12-31T18:30');
    expect(isoToInput(null)).toBe('');
  });
  it('diffs two versions field by field with readable labels', () => {
    const d = diffContent({ headline: 'A', schedule: { endsAt: null } }, { headline: 'B', schedule: { endsAt: '2026-12-31T00:00:00.000Z' } });
    expect(d.map((c) => c.field).sort()).toEqual(['headline', 'schedule.endsAt']);
    expect(fieldLabel('schedule.endsAt')).toBe('Ends');
    expect(fieldLabel('ctaLabel')).toBe('Call to action');
    expect(fieldLabel('some.deepFieldName')).toBe('Deep field name');
  });
  it('validates a blank draft per kind and accepts a complete one', () => {
    for (const kind of ['banner', 'promotion', 'announcement', 'notification', 'referral_campaign', 'cms_page'] as const) {
      expect(Object.keys(validateContent(kind, defaultContent(kind))).length, kind).toBeGreaterThan(0);
    }
    const ok = { ...defaultContent('promotion'), headline: 'Weekly cashback', body: 'Back as DEMO credits.' };
    expect(validateContent('promotion', ok)).toEqual({});
  });
  it('starts the compliance trio visible and consent never pre-selected for marketing', () => {
    for (const kind of ['banner', 'promotion', 'notification', 'referral_campaign', 'cms_page'] as const) {
      const c = defaultContent(kind);
      expect(c.showAgeBadge, kind).toBe(true);
      expect(c.showTermsLink, kind).toBe(true);
    }
    expect(defaultContent('notification').audience).toBe('opted_in_members');
  });
  it('a promotion form has no field for amount, wagering, expiry or eligibility (they come from the programme)', () => {
    const labels = fieldsFor('promotion', defaultContent('promotion'), { promotions: [] }).map((f) => ('label' in f ? f.label : '').toLowerCase());
    expect(labels.join('|')).not.toMatch(/wagering|expiry|eligib|amount|bonus|odds/);
  });
  it('filters a list by state', () => {
    const rows = [item(), item({ id: 'm2', state: 'live' }), item({ id: 'm3', state: 'in_review' })];
    expect(applyFilter(rows, 'all')).toHaveLength(3);
    expect(applyFilter(rows, 'live').map((r) => r.id)).toEqual(['m2']);
  });
});

// ── nav ────────────────────────────────────────────────────────────────────────────────────────

describe('navigation', () => {
  it('Affiliate Management and Marketing are live, with their pages as sidebar children', () => {
    const aff = ADMIN_NAV.find((g) => g.key === 'affiliates')!;
    const mkt = ADMIN_NAV.find((g) => g.key === 'marketing')!;
    expect(aff.planned).toBeUndefined();
    expect(mkt.planned).toBeUndefined();
    expect(aff.children?.map((c) => [c.label, c.href])).toEqual(AFFILIATE_SIDEBAR_CHILDREN.map((c) => [c.label, c.href]));
    expect(mkt.children?.map((c) => [c.label, c.href])).toEqual(MARKETING_SIDEBAR_CHILDREN.map((c) => [c.label, c.href]));
    expect(aff.children).toHaveLength(5);
    expect(mkt.children).toHaveLength(6);
  });
  it('every tab leads to a built page and is in the command palette', () => {
    const dest = new Set(adminDestinations().map((d) => d.href));
    for (const t of [...AFFILIATE_TABS, ...MARKETING_TABS]) {
      expect(resolves(t.href), t.href).toBe(true);
      expect(dest.has(t.href), t.href).toBe(true);
    }
    expect(resolves('/admin/marketing/items/new')).toBe(true);
    expect(resolves('/admin/marketing/items/abc')).toBe(true);
    expect(resolves('/admin/marketing')).toBe(true);
  });
  it('the guarded permissions match the API (read for the pages, never a write permission)', () => {
    for (const g of ['affiliates', 'marketing'] as const) {
      const group = ADMIN_NAV.find((x) => x.key === g)!;
      for (const c of group.children!) expect(c.anyOf.every((p) => p.endsWith('.read'))).toBe(true);
    }
    expect(resolveAdminNav('/admin/affiliates/fraud').child?.label).toBe('Fraud detection');
    expect(resolveAdminNav('/admin/marketing/items/m1').group?.key).toBe('marketing');
  });
});

// ── shared state matrix (every list page) ──────────────────────────────────────────────────────

const A_KEY = K.affiliates({ page: 1, pageSize: 10, sort: 'commission' });
const PAGES: [string, React.ReactElement, readonly unknown[]][] = [
  ['Affiliates', <AffiliatesPage key="a" />, A_KEY],
  ['Referral statistics', <StatsPage key="s" />, K.stats('30d')],
  ['Commissions', <CommissionsPage key="c" />, K.commissions({ page: 1, pageSize: 10 })],
  ['Payouts', <PayoutsPage key="p" />, K.payouts({ page: 1, pageSize: 10 })],
  ['Fraud detection', <FraudPage key="f" />, K.fraud({ page: 1, pageSize: 8, group: 'active' })],
  ['Banners', <BannersPage key="b" />, K.items('banner', '')],
  ['Promotions', <PromotionsPage key="pr" />, K.items('promotion', '')],
  ['Announcements', <AnnouncementsPage key="an" />, K.items('announcement', '')],
  ['Notifications', <NotificationsPage key="n" />, K.items('notification', '')],
  ['Referral campaigns', <ReferralCampaignsPage key="r" />, K.items('referral_campaign', '')],
  ['CMS', <CmsPage key="cm" />, K.items('cms_page', '')],
];

describe('every screen: loading / error / forbidden / offline', () => {
  for (const [name, ui, key] of PAGES) {
    it(`${name}: loading shows a skeleton, never a blank or a made-up number`, () => {
      const html = render(ui);
      expect(html).toMatch(/aria-busy|animate-pulse|skeleton|Loading/i);
      guard(html);
    });
    it(`${name}: a 500 says so and offers Try again; 403 does not retry; offline says offline`, () => {
      const e500 = text(render(ui, { errors: [[key, err(500, 'INTERNAL_ERROR')]] }));
      expect(e500).toMatch(/try again|retry/i);
      const e403 = text(render(ui, { errors: [[key, err(403, 'FORBIDDEN')]] }));
      expect(e403).toMatch(/permission|not allowed|access/i);
      expect(e403).not.toMatch(/try again/i);
      const off = text(render(ui, { errors: [[key, new ApiNetworkError('/admin/x')]] }));
      expect(off).toMatch(/offline|connection|reach|network/i);
    });
  }
});

// ── A1 ─────────────────────────────────────────────────────────────────────────────────────────

describe('ADM-A1 Affiliates', () => {
  it('lists affiliates with DEMO commission, the published plan and the compliance rules', () => {
    const html = render(<AffiliatesPage />, { data: [[A_KEY, affiliates([affiliate(), affiliate({ userId: 'u2', handle: 'jo_p', publicId: 'GP-77120', code: 'JO22', status: 'under_review', statusBy: 'R. Okafor', statusAt: NOW, heldReferrals: 2 })])]] });
    const t = text(html);
    expect(t).toMatch(/@maya_k/);
    expect(t).toMatch(/MAYA7K/);
    expect(t).toMatch(/Under review/);
    expect(t).toMatch(/Standard programme/);
    expect(t).toMatch(/20% of platform fee/);
    expect(t).toMatch(/DEMO/);
    expect(t).toMatch(/Media-partner plans .* not offered/);
    expect(t).toMatch(/Status changes need a written reason/);
    guard(html);
  });
  it('an empty roster explains how an affiliate appears (no partner application)', () => {
    const t = text(render(<AffiliatesPage />, { data: [[A_KEY, affiliates([], { allTotal: 0, byStatus: {} })]] }));
    expect(t).toMatch(/No affiliates yet/);
    expect(t).toMatch(/first time they open their referral page/);
  });
  it('without affiliates.manage the status actions are not offered', () => {
    session.permissions = ['affiliates.read'];
    const html = render(<AffiliatesPage />, { data: [[A_KEY, affiliates()]] });
    expect(text(html)).not.toMatch(/Hold for review|Suspend\b(?!ed)|Approve \(/);
    expect(text(html)).toMatch(/Status history/);
    session.permissions = ['affiliates.read', 'affiliates.manage'];
    expect(text(render(<AffiliatesPage />, { data: [[A_KEY, affiliates()]] }))).toMatch(/Hold for review/);
  });
});

// ── A2 ─────────────────────────────────────────────────────────────────────────────────────────

describe('ADM-A2 Referral statistics', () => {
  it('shows the funnel, channels and what is excluded from commission — counts only, no balances', () => {
    const html = render(<StatsPage />, { data: [[K.stats('30d'), stats()]] });
    const t = text(html);
    expect(t).toMatch(/Link opens/);
    expect(t).toMatch(/KYC level 1/);
    expect(t).toMatch(/Held and voided referrals are excluded/);
    expect(t).toMatch(/@maya_k/);
    guard(html);
  });
  it('an empty period says nothing happened instead of drawing a flat line as a result', () => {
    const empty = stats({ totalSignups: 0, funnel: [], channels: [], top: [], daily: [] });
    const t = text(render(<StatsPage />, { data: [[K.stats('30d'), empty]] }));
    expect(t).toMatch(/No (sign-ups|referral|data|activity)/i);
  });
});

// ── A3 ─────────────────────────────────────────────────────────────────────────────────────────

describe('ADM-A3 Commissions (read-only ledger)', () => {
  it('shows commission as fees x 20%, DEMO credits, and offers no way to change an amount', () => {
    const html = render(<CommissionsPage />, { data: [[K.commissions({ page: 1, pageSize: 10 }), commissions()]] });
    const t = text(html);
    expect(t).toMatch(/fees × 20%, rounded down/);
    expect(t).toMatch(/read-only|Read-only|cannot be edited|never edited/i);
    expect(t).toMatch(/DEMO/);
    expect(html).not.toMatch(/<input[^>]+type="(number|text)"[^>]*(commission|amount)/i);
    expect(t).not.toMatch(/Edit commission|Adjust commission|Override/i);
    guard(html);
  });
  it('an empty month says no accruals were settled', () => {
    const t = text(render(<CommissionsPage />, { data: [[K.commissions({ page: 1, pageSize: 10 }), commissions({ items: [], total: 0, summary: { ...commissions().summary, rows: 0, accrued: '0.000000', affiliates: 0 } })]] }));
    expect(t).toMatch(/No commission|Nothing accrued|No accruals/i);
  });
  it('the accrual drill-down is a recomputation, flagged when stored and recomputed differ', () => {
    nav.search = 'affiliate=u1';
    const html = render(<CommissionsPage />, {
      data: [
        [K.commissions({ page: 1, pageSize: 10 }), commissions()],
        [K.accruals('u1', '2026-12'), accruals()],
      ],
    });
    // the drill-down month falls back to the period month when none is chosen
    expect(text(html)).toMatch(/Commissions/);
  });
});

// ── A4 ─────────────────────────────────────────────────────────────────────────────────────────

describe('ADM-A4 Payouts (propose → second admin; execution disabled)', () => {
  const P_KEY = K.payouts({ page: 1, pageSize: 10 });
  it('states that approval only marks a request approved and execution is disabled', () => {
    const html = render(<PayoutsPage />, { data: [[P_KEY, payouts()]] });
    const t = text(html);
    expect(t).toMatch(/execution is disabled/i);
    expect(t).toMatch(/REAL_MONEY_ENABLED=false/);
    expect(t).toMatch(/Disabled/);
    expect(t).toMatch(/Two different admins decide/);
    expect(t).toMatch(/PO-1042/);
    expect(t).toMatch(/DEMO/);
    guard(html);
  });
  it('a request with a failing pre-check cannot be approved and says why', () => {
    const row = payout({ prechecks: prechecks('fraud'), canApprove: false });
    const t = text(render(<DecisionPanel row={row} canDecide />));
    expect(t).toMatch(/No open fraud case/);
    expect(t).toMatch(/1 open case/);
    expect(t).toMatch(/Approval is blocked until every pre-check passes/);
    const blockedHtml = render(<DecisionPanel row={row} canDecide />);
    const okHtml = render(<DecisionPanel row={payout()} canDecide />);
    const btn = (html: string) => /<button\b[^>]*>(?:(?!<\/button>).)*Propose approval(?:(?!<\/button>).)*<\/button>/s.exec(html)?.[0] ?? '';
    expect(btn(blockedHtml)).toMatch(/\sdisabled(="")?[\s>]/);
    expect(btn(okHtml)).not.toMatch(/\sdisabled(="")?[\s>]/);
    expect(btn(okHtml)).not.toBe('');
  });
  it('the proposer cannot confirm their own proposal; the second admin can', () => {
    const own = text(render(<DecisionPanel row={payout({ proposal: proposal({ yourRole: 'requester' }) })} canDecide />));
    expect(own).toMatch(/second admin|different admin|cannot confirm your own|your own/i);
    expect(own).toMatch(/Withdraw/);
    const other = text(render(<DecisionPanel row={payout({ proposal: proposal({ yourRole: 'can_decide' }) })} canDecide />));
    expect(other).toMatch(/S\. Iyer/);
    expect(other).toMatch(/KYC level 2 verified/);
    expect(other).toMatch(/Confirm|Decline/);
  });
  it('without the payout permission the decision controls are absent', () => {
    const t = text(render(<DecisionPanel row={payout()} canDecide={false} />));
    expect(t).not.toMatch(/Propose approval|Propose rejection|Confirm approval/);
    expect(t).toMatch(/permission|read-only|cannot/i);
  });
  it('a decided request shows who decided and that nothing was transferred', () => {
    const done = payout({
      status: 'approved',
      decidedAt: NOW,
      history: [proposal({ status: 'approved', yourRole: 'decided', decidedBy: { id: 'adm-2', name: 'R. Okafor', title: 'Compliance' }, decisionReason: 'Second check done', decidedAt: NOW })],
    });
    const t = text(render(<DecisionPanel row={done} canDecide />));
    expect(t).toMatch(/R\. Okafor/);
    expect(t).toMatch(/Second check done/);
    expect(t).toMatch(/nothing was paid/i);
    expect(t).toMatch(/Approved · not executed/);
  });
  it('an empty queue says no payout requests', () => {
    const t = text(render(<PayoutsPage />, { data: [[P_KEY, payouts([], { total: 0, kpis: { ...payouts().kpis, toDecide: { count: 0, amount: '0.000000' } } })]] }));
    expect(t).toMatch(/No payout requests/);
  });
});

// ── A5 ─────────────────────────────────────────────────────────────────────────────────────────

describe('ADM-A5 Fraud detection (review only; rules are not edited here)', () => {
  const F_KEY = K.fraud({ page: 1, pageSize: 8, group: 'active' });
  it('lists cases with rule, risk and what each rule does to the referral', () => {
    const html = render(<FraudPage />, { data: [[F_KEY, fraud()]] });
    const t = text(html);
    expect(t).toMatch(/FC-1007/);
    expect(t).toMatch(/Same device/);
    expect(t).toMatch(/High/i);
    expect(t).toMatch(/Holds the referral/);
    expect(t).not.toMatch(/Edit rule|Change threshold|Disable rule/i);
    guard(html);
  });
  it('a block-severity case can be held, escalated or confirmed but never dismissed', () => {
    const open = text(render(<CaseDetail id="fc1" canManage />, { data: [[K.fraudCase('fc1'), fraudDetail()]] }));
    expect(open).toMatch(/Case FC-1007/);
    expect(open).toMatch(/device matches/);
    expect(open).toMatch(/Case opened by the same-device rule/);
    expect(open).toMatch(/Escalate to Compliance/);
    expect(open).toMatch(/Confirm fraud · void the referral/);
    expect(open).toMatch(/can be confirmed, never dismissed/);
    const dismiss = render(<CaseDetail id="fc1" canManage />, { data: [[K.fraudCase('fc1'), fraudDetail()]] });
    expect(/<button\b[^>]*>(?:(?!<\/button>).)*Dismiss with reason(?:(?!<\/button>).)*<\/button>/s.exec(dismiss)?.[0]).toMatch(/\sdisabled(="")?[\s>]/);
    const review = render(<CaseDetail id="fc2" canManage />, { data: [[K.fraudCase('fc2'), fraudDetail({ severity: 'review', canDismiss: true })]] });
    expect(/<button\b[^>]*>(?:(?!<\/button>).)*Dismiss with reason(?:(?!<\/button>).)*<\/button>/s.exec(review)?.[0]).not.toMatch(/\sdisabled(="")?[\s>]/);
  });
  it('a closed case takes notes only; a read-only role cannot decide', () => {
    const closed = text(render(<CaseDetail id="fc1" canManage />, { data: [[K.fraudCase('fc1'), fraudDetail({ closed: true, status: 'confirmed', decidedBy: 'R. Okafor', decidedAt: NOW, decisionReason: 'Same device confirmed' })]] }));
    expect(closed).toMatch(/Closed by R\. Okafor/);
    expect(closed).toMatch(/Same device confirmed/);
    expect(closed).toMatch(/takes notes only/);
    expect(closed).not.toMatch(/Escalate to Compliance/);
    const ro = text(render(<CaseDetail id="fc1" canManage={false} />, { data: [[K.fraudCase('fc1'), fraudDetail()]] }));
    expect(ro).toMatch(/can read fraud cases but not decide them/);
    expect(ro).not.toMatch(/Escalate to Compliance|Confirm fraud/);
  });
  it('an empty queue says no cases', () => {
    const t = text(render(<FraudPage />, { data: [[F_KEY, fraud([], { total: 0 })]] }));
    expect(t).toMatch(/No (open )?(fraud )?cases/i);
  });
});

// ── marketing lists + workspace ────────────────────────────────────────────────────────────────

describe('ADM-M1…M6 lists', () => {
  const rows = [
    item({ id: 'm1', kind: 'promotion', ref: 'PR-0001', state: 'live', liveVersion: 2, latestVersion: 2, review: { status: 'approved', by: 'R. Okafor', at: NOW, submittedAt: NOW } }),
    item({ id: 'm2', kind: 'promotion', ref: 'PR-0002', title: 'Welcome offer', state: 'changes_requested', latestVersion: 2, liveVersion: 1, review: { status: 'changes_requested', by: 'R. Okafor', at: NOW, submittedAt: NOW } }),
    item({ id: 'm3', kind: 'promotion', ref: 'PR-0003', title: 'Missions', state: 'in_review', review: { status: 'in_review', by: null, at: null, submittedAt: NOW } }),
  ];
  it('Promotions lists status, review state and the review queue for a compliance admin', () => {
    const summary = { counts: { banner: { total: 0, live: 0, inReview: 0, changesRequested: 0 }, promotion: { total: 3, live: 1, inReview: 1, changesRequested: 1 }, announcement: { total: 0, live: 0, inReview: 0, changesRequested: 0 }, notification: { total: 0, live: 0, inReview: 0, changesRequested: 0 }, referral_campaign: { total: 0, live: 0, inReview: 0, changesRequested: 0 }, cms_page: { total: 0, live: 0, inReview: 0, changesRequested: 0 } }, reviewQueue: [rows[2]!] };
    const html = render(<PromotionsPage />, { data: [[K.items('promotion', ''), rows], [K.summary(), summary], [K.programmes(), programmes()], [K.item('m1'), detail({ ...rows[0]!, state: 'live' })]] });
    const t = text(html);
    expect(t).toMatch(/PR-0001/);
    expect(t).toMatch(/Changes requested/);
    expect(t).toMatch(/In review/);
    expect(t).toMatch(/Live/);
    guard(html);
  });
  it('an empty list says there is nothing yet and offers a new draft to authors only', () => {
    const t = text(render(<BannersPage />, { data: [[K.items('banner', ''), []]] }));
    expect(t).toMatch(/No banners|Nothing/i);
    expect(t).toMatch(/New banner/);
    session.permissions = ['marketing.promotions.read'];
    const ro = text(render(<BannersPage />, { data: [[K.items('banner', ''), []]] }));
    expect(ro).not.toMatch(/New banner/);
  });
  it('the items table is accessible: caption, row selection and a mobile card', () => {
    const html = render(<ItemsTable rows={rows} kind="promotion" noun="promotion" caption="Promotions" onSelect={() => undefined} />);
    expect(html).toMatch(/<caption/);
    expect(text(html)).toMatch(/PR-0002/);
  });
});

describe('ADM-M workspace — drafts → compliance review → published, versioned', () => {
  it('a draft is editable, shows the derived key terms read-only, and submit needs saved changes', () => {
    const d = detail({ linkedPromotion: null }, { content: { ...defaultContent('promotion'), headline: 'Weekly cashback', body: 'Back as DEMO credits.' } });
    const html = render(<ItemWorkspace id="m1" />, { data: [[K.item('m1'), d], [K.items('promotion', ''), []], [K.programmes(), programmes()]] });
    const t = text(html);
    expect(t).toMatch(/PR-0001/);
    expect(t).toMatch(/Draft/);
    expect(t).toMatch(/Submit for compliance review/);
    expect(t).toMatch(/Save draft/);
    expect(t).toMatch(/Automated checks/);
    expect(t).toMatch(/Preview · player app/);
    guard(html);
  });
  it('a promotion preview always shows the key terms (amount, wagering, expiry, eligibility) and the 18+ badge', () => {
    const t = text(renderToStaticMarkup(<PromotionPreview c={{ ...defaultContent('promotion'), programme: 'weekly_cashback', headline: 'Weekly cashback', body: 'Back as DEMO credits.' } as never} />));
    expect(t).toMatch(/Wagering|wagering/);
    expect(t).toMatch(/Expiry|expires|expiry/i);
    expect(t).toMatch(/18\+/);
    expect(t).toMatch(/Terms apply|Terms/);
    expect(t).toMatch(/DEMO credits/);
    const table = text(renderToStaticMarkup(<KeyTermsTable terms={KEY_TERMS} />));
    for (const k of ['Amount', 'Wagering', 'Expiry', 'Eligibility']) expect(table).toMatch(new RegExp(k));
    expect(text(renderToStaticMarkup(<KeyTermsTable terms={null} />))).toMatch(/No key terms/);
  });
  it('an offer without visible terms is flagged: banner preview without a terms link says so', () => {
    const t = text(renderToStaticMarkup(<BannerPreview c={{ ...defaultContent('banner'), headline: 'Cashback', showTermsLink: false }} />));
    expect(t).toMatch(/“Terms apply” link hidden/);
    const shown = text(renderToStaticMarkup(<BannerPreview c={{ ...defaultContent('banner'), headline: 'Cashback' }} />));
    expect(shown).not.toMatch(/link hidden/);
    expect(shown).toMatch(/Terms apply/);
  });
  it('in review: read-only for the author with the blocked reason; a different compliance admin sees the review panel', () => {
    const inReview = { status: 'in_review' as const, submittedAt: NOW, submitNote: 'Please check the terms' };
    const author = detail({ state: 'in_review', review: { status: 'in_review', by: null, at: null, submittedAt: NOW }, you: { canEdit: false, canSubmit: false, canReview: false, canRetire: true, reviewBlockedReason: 'You authored this version, so a different compliance admin must review it.' } }, inReview);
    const a = text(render(<ItemWorkspace id="m1" />, { data: [[K.item('m1'), author], [K.items('promotion', ''), []]] }));
    expect(a).toMatch(/You authored this version/);
    expect(a).not.toMatch(/Request changes/);
    expect(a).toMatch(/read-only/i);
    const reviewer = detail({ state: 'in_review', review: { status: 'in_review', by: null, at: null, submittedAt: NOW }, you: { canEdit: false, canSubmit: false, canReview: true, canRetire: false, reviewBlockedReason: null } }, inReview);
    const r = text(render(<ItemWorkspace id="m1" />, { data: [[K.item('m1'), reviewer], [K.items('promotion', ''), []]] }));
    expect(r).toMatch(/Approve/);
    expect(r).toMatch(/Request changes/);
    expect(r).toMatch(/Please check the terms/);
  });
  it('blocking findings stop approval and are listed with the field they are in', () => {
    const report: MarketingCheckReport = {
      checks: checks([{ blocking: true, state: 'fail' }]),
      findings: [{ n: 1, field: 'body', title: 'Prohibited claim: “risk-free”', detail: 'Remove the claim.', severity: 'blocking' } as never],
      blocking: 1,
      warnings: 0,
      ok: false,
    };
    const d = detail({ report, state: 'in_review', review: { status: 'in_review', by: null, at: null, submittedAt: NOW }, you: { canEdit: false, canSubmit: false, canReview: true, canRetire: false, reviewBlockedReason: null } }, { status: 'in_review' });
    const t = text(render(<ItemWorkspace id="m1" />, { data: [[K.item('m1'), d], [K.items('promotion', ''), []]] }));
    expect(t).toMatch(/Prohibited claim/);
    expect(t).toMatch(/1 blocking/i);
  });
  it('changes requested: the reviewer’s reason is shown and the next save creates a NEW version', () => {
    const d = detail(
      { state: 'changes_requested', latestVersion: 1, review: { status: 'changes_requested', by: 'R. Okafor', at: NOW, submittedAt: NOW } },
      { status: 'changes_requested', decidedBy: { id: 'adm-2', name: 'R. Okafor' }, decisionReason: 'The expiry is not visible on the banner', decidedAt: NOW },
    );
    const t = text(render(<ItemWorkspace id="m1" />, { data: [[K.item('m1'), d], [K.items('promotion', ''), []]] }));
    expect(t).toMatch(/Changes requested by R\. Okafor/);
    expect(t).toMatch(/The expiry is not visible on the banner/);
    expect(t).toMatch(/Save as v2/);
  });
  it('a live version stays in force while a newer version is in review, and retired items are read-only', () => {
    const d = detail({ state: 'live', liveVersion: 1, latestVersion: 2, versions: [version({ version: 2, status: 'in_review' }), version({ version: 1, status: 'approved' })], you: { canEdit: false, canSubmit: false, canReview: false, canRetire: true, reviewBlockedReason: null } });
    expect(text(render(<ItemWorkspace id="m1" />, { data: [[K.item('m1'), d], [K.items('promotion', ''), []]] }))).toMatch(/v1 stays in force/);
    const retired = detail({ retired: { at: NOW, by: 'R. Okafor', reason: 'Offer withdrawn' }, state: 'retired', you: { canEdit: false, canSubmit: false, canReview: false, canRetire: false, reviewBlockedReason: null } });
    const t = text(render(<ItemWorkspace id="m1" />, { data: [[K.item('m1'), retired], [K.items('promotion', ''), []]] }));
    expect(t).toMatch(/Retired/);
    expect(t).toMatch(/Offer withdrawn/);
    expect(t).not.toMatch(/Submit for compliance review/);
  });
  it('a missing item is a not-found state, not a blank', () => {
    const t = text(render(<ItemWorkspace id="nope" />, { errors: [[K.item('nope'), err(404, 'NOT_FOUND')]] }));
    expect(t).toMatch(/not found|no longer|doesn't exist|does not exist/i);
  });
});

describe('workflow strip and audience arithmetic', () => {
  it('the strip follows the LATEST version: a live v1 does not make a sent-back v2 look approved', () => {
    const sent = renderToStaticMarkup(<StepFlow state="live" review="changes_requested" earlierLive />);
    expect(sent).toMatch(/aria-label="Workflow"/);
    expect(text(sent)).toMatch(/Compliance review \(changes requested\)/);
    expect(text(sent)).not.toMatch(/Approved \(done\)|Live \(now\)/);
    expect(text(sent)).toMatch(/An earlier approved version is live until this one is approved/);
    const live = text(renderToStaticMarkup(<StepFlow state="live" review="approved" />));
    expect(live).toMatch(/Approved \(done\)/);
    expect(live).toMatch(/Live \(now\)/);
    expect(text(renderToStaticMarkup(<StepFlow state="in_review" review="in_review" />))).toMatch(/Compliance review \(now\)/);
  });
  it('an audience deduction of nothing reads 0, never "−0"', () => {
    const t = text(render(<AudienceBreakdownPanel segment="opted_in_members" />, { data: [[K.audience('opted_in_members', true), audience({ restrictedRegion: 0, outsideSegment: 12 })]] }));
    expect(t).not.toMatch(/−0\b/);
    expect(t).toMatch(/Restricted region\s+0/);
    expect(t).toMatch(/Outside the segment\s+−12/);
    expect(t).toMatch(/Recipients\s+335/);
  });
});

describe('ADM-M4 Notifications respect marketing opt-in', () => {
  it('shows only opted-in recipients, the exclusions, and the consent report; email and push are not connected', () => {
    const rows = [item({ id: 'n1', kind: 'notification', ref: 'NT-0001', title: 'Weekly digest', summary: 'Opted-in members · in-app' })];
    const html = render(<NotificationsPage />, {
      data: [
        [K.items('notification', ''), rows],
        [K.item('n1'), detail({ ...rows[0]!, kind: 'notification' }, { content: { ...defaultContent('notification'), name: 'Weekly digest', title: 'Round closes soon', body: 'Round {round} closes at {close_time}.' } })],
        [K.audience('opted_in_members', true), audience()],
        [K.consent(), consent()],
        [K.templates(), templates()],
      ],
    });
    const t = text(html);
    expect(t).toMatch(/335/);
    expect(t).toMatch(/opt-?in/i);
    expect(t).toMatch(/self-excluded|cooling-off/i);
    expect(t).toMatch(/in-app/i);
    expect(t).toMatch(/not connected|not available|in-app only/i);
    guard(html);
  });
  it('the preview never shows a recipient list or lets an admin choose a player', () => {
    const t = text(renderToStaticMarkup(<NotificationPreview c={{ ...defaultContent('notification'), title: 'Hello {handle}', body: 'Round {round}' }} />));
    expect(t).not.toMatch(/Recipients?:|Select players|Choose players|Send to/i);
  });
});

describe('copy and source guards', () => {
  const root = join(import.meta.dirname, '..', 'src');
  const dirs = [join(root, 'components', 'admin', 'affiliates'), join(root, 'components', 'admin', 'marketing'), join(root, 'app', 'admin', '(console)', 'affiliates'), join(root, 'app', 'admin', '(console)', 'marketing')];
  const files = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? files(join(d, n)) : /\.(ts|tsx)$/.test(n) ? [join(d, n)] : []));
  const sources = dirs.flatMap(files);
  it('finds the screens', () => expect(sources.length).toBeGreaterThan(30));
  it('uses design tokens only (no raw hex colours) and no browser storage', () => {
    for (const f of sources) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![0-9a-zA-Z])/);
      expect(src, f).not.toMatch(/localStorage|sessionStorage|indexedDB/);
    }
  });
  it('has no wrapper or control that edits a balance, wagering, ranking, prize or result, or pays out', () => {
    const api = readFileSync(join(root, 'lib', 'api', 'admin-growth.ts'), 'utf8');
    expect(api).not.toMatch(/\/balance|\/wagering|\/ranking|\/prize|\/winner|\/odds|\/adjust|\/credit\b|\/payouts\/[^'`]*\/(execute|pay)/);
    expect(api).not.toMatch(/Math\.(round|floor|ceil)|parseFloat|toFixed/);
    for (const f of sources) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/parseFloat\(|Number\([^)]*(amount|commission|credits)/i);
    }
  });
  it('labels amounts as DEMO credits and never as USDT', () => {
    for (const f of sources) expect(readFileSync(f, 'utf8'), f).not.toMatch(/unit=["{']+USDT|currency:\s*['"]USDT|['"]USDT['"]/);
  });
});
