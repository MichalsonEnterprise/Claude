/**
 * Referrals (PUB-11, USR-R1…R5) — pure helpers + the rendered state matrix of every screen (guest · loading · error ·
 * zero data · seeded data · paused by a break / region / hold · payouts locked by KYC and by the minimum · open request ·
 * rejected request) and the explicit capture of an invite code. DEMO credits only: no rendered state mentions USDT as the
 * reward, promises a payout or a withdrawal, hints at a bypass or pre-ticks the payout confirmation; invited players are
 * only ever shown masked.
 */
import type {
  EarningsView,
  InvitedView,
  OverviewView,
  PayoutRow,
  PayoutsView,
  ReferralBase,
  StatsView,
} from '@gp/shared/referrals';
import { REFERRAL_TERMS_VERSION } from '@gp/shared/referrals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/account/referrals',
  useSearchParams: () => new URLSearchParams(),
}));

import { AffiliateProgramPage } from '@/components/referrals/affiliate-program';
import {
  captureCookie,
  captureDecision,
  captureFromCookieString,
  clearCookie,
  parseCapture,
  serializeCapture,
} from '@/components/referrals/capture';
import { ReferralEarningsPage } from '@/components/referrals/earnings';
import {
  PAYOUT_BADGE,
  INVITED_BADGE,
  blockedCopy,
  changeCaption,
  compositionLine,
  compositionSegments,
  earningsCsv,
  fmt,
  invitedCsv,
  kycLevelName,
  niceScale,
  payoutErrorText,
  qrLink,
  shareLinks,
  showDayTick,
  signedPercent,
  statsCsv,
} from '@/components/referrals/format';
import { InviteLandingPage } from '@/components/referrals/invite-landing';
import { ReferralInvitedPage } from '@/components/referrals/invited';
import { ReferralCodeField } from '@/components/referrals/onboarding-field';
import { ReferralOverviewPage } from '@/components/referrals/overview';
import { canRequestNow, ReferralPayoutsPage } from '@/components/referrals/payouts';
import { ReferralStatsPage } from '@/components/referrals/stats';
import { BlockedBanner } from '@/components/referrals/parts';
import { ApiRequestError } from '@/lib/api/client';
import { referralKeys } from '@/lib/api/referrals';
import { currentOrigin, isLoopbackHost, resolveInviteLink } from '@/lib/referrals/invite-link';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

// ── fixtures ───────────────────────────────────────────────────────────────────────────────────

const AUTH = (status: 'member' | 'guest' | 'loading'): AuthContextValue => ({
  mode: 'mock',
  status,
  user:
    status === 'member'
      ? ({ id: 'u1', handle: 'nova.k', displayName: null, initials: 'NK', isDemo: true } as never)
      : null,
  profile: status === 'member' ? ({ handle: 'nova.k', onboardingRequired: false } as never) : null,
  syncing: false,
  signIn: () => undefined,
  signUp: () => undefined,
  signOut: () => Promise.resolve(),
  getAccessToken: () => Promise.resolve(null),
  openAuth: () => undefined,
});

const OK = { canRequest: true, blocked: null } as const;
const base = (over: Partial<ReferralBase> = {}): ReferralBase => ({
  currency: 'DEMO',
  label: 'DEMO credits · no cash value',
  cashValue: false,
  isDemo: true,
  serverTime: '2026-12-01T09:00:00.000Z',
  termsVersion: REFERRAL_TERMS_VERSION,
  eligibility: OK,
  ...over,
});

const summary = (over: Partial<OverviewView['earnings']> = {}): OverviewView['earnings'] => ({
  lifetime: '49.22',
  available: '48.60',
  pending: '0.62',
  inReview: '0.00',
  paidOut: '0.00',
  pendingRounds: [{ number: 1248, status: 'closed', commission: '0.62' }],
  ...over,
});

const REQS_OK: OverviewView['payout']['requirements'] = [
  { key: 'minimum', met: true, label: 'Minimum 20.00 DEMO credits', detail: 'You have 48.60' },
  { key: 'kyc', met: true, label: 'KYC Level 2', detail: 'Verified' },
  { key: 'two_factor', met: true, label: '2FA on', detail: 'Confirm with your authenticator code' },
];
const RULES: OverviewView['payout']['rules'] = {
  minimum: '20.00',
  fee: '0.00',
  kycLevel: 'level_2',
  currentKyc: 'level_2',
  twoFactorEnabled: true,
  stepUpPurpose: 'referral_payout',
};

const overview = (over: Partial<OverviewView> = {}): OverviewView => ({
  ...base(),
  code: {
    code: 'NOVAK27',
    link: 'https://globalpool.example/r/NOVAK27',
    path: '/r/NOVAK27',
    createdAt: '2026-12-01T00:00:00.000Z',
  },
  attribution: null,
  kpis: {
    clicks: { total: 190, last30: 64 },
    signUps: { total: 10, last30: 1, ofClicksPercent: '5.2' },
    verified: { total: 9, unverified: 1 },
    active: { total: 9 },
  },
  earnings: summary(),
  payout: { canRequest: true, requirements: REQS_OK, rules: RULES },
  ...over,
});

const stats = (over: Partial<StatsView> = {}): StatsView => ({
  ...base(),
  range: '30d',
  from: '2026-11-02T00:00:00.000Z',
  to: '2026-12-02T00:00:00.000Z',
  previousFrom: '2026-10-03T00:00:00.000Z',
  previousTo: '2026-11-02T00:00:00.000Z',
  kpis: {
    clicks: { value: '62', previous: '63', changePercent: '-1.5' },
    signUps: { value: '1', previous: '1', changePercent: '0.0' },
    verified: { value: '0', previous: '1', changePercent: '-100.0' },
    earned: { value: '48.60', previous: '0.00', changePercent: null },
  },
  signUpsOfClicksPercent: '1.6',
  verifiedOfSignUpsPercent: '0.0',
  pendingTotal: '0.62',
  funnel: [
    { key: 'clicks', label: 'Link clicks', value: 62, note: 'Unique devices, once per day' },
    { key: 'signUps', label: 'Sign-ups', value: 1, note: '1.6% of clicks' },
    { key: 'verified', label: 'KYC verified', value: 0, note: '0.0% of sign-ups' },
    { key: 'firstEntry', label: 'First qualifying entry', value: 0, note: '— of verified' },
  ],
  daily: ['2026-11-26', '2026-11-27', '2026-11-28'].map((date, i) => ({
    date,
    amount: i === 2 ? '0.00' : '16.20',
    pending: i === 2 ? '0.62' : '0.00',
  })),
  dailyTotal: '32.40',
  notes: [
    {
      date: '2026-11-25',
      kind: 'cancelled',
      text: 'Round #1245 was cancelled — stakes refunded, platform fee kept, so no commission',
    },
    { date: '2026-12-01', kind: 'pending', text: '0.62 pending until round #1248 settles' },
  ],
  channels: [
    { channel: 'link', label: 'Copied link', clicks: 30, signUps: 0, conversionPercent: '0.0' },
    { channel: 'telegram', label: 'Telegram', clicks: 20, signUps: 0, conversionPercent: '0.0' },
  ],
  active: { count: 9, verified: 9 },
  ...over,
});

const row = (over: Partial<InvitedView['items'][number]> = {}): InvitedView['items'][number] => ({
  id: 'r1',
  initials: 'JU',
  handleMasked: '@ju•••88',
  joinedAt: '2026-03-04T10:12:00.000Z',
  kyc: 'level_2',
  status: 'active',
  entries: 1140,
  fees: '57.00',
  commission: '11.40',
  earningUntil: '2027-03-04T10:12:00.000Z',
  startsAfterKyc: false,
  isDemo: true,
  ...over,
});

const invited = (over: Partial<InvitedView> = {}): InvitedView => ({
  ...base(),
  filter: 'all',
  counts: { all: 3, active: 1, inactive: 0, unverified: 2 },
  items: [
    row(),
    row({
      id: 'r2',
      initials: 'SA',
      handleMasked: '@s•••e',
      kyc: 'none',
      status: 'unverified',
      entries: 0,
      fees: '0.00',
      commission: '0.00',
      earningUntil: null,
      startsAfterKyc: true,
    }),
    row({
      id: 'r3',
      initials: 'PI',
      handleMasked: '@pi•••ox',
      status: 'under_review',
      entries: 0,
      fees: '0.00',
      commission: '0.00',
    }),
  ],
  total: 3,
  page: 1,
  pageSize: 10,
  totals: { players: 3, entries: 1140, fees: '57.00', commission: '11.40' },
  ...over,
});

const earnings = (over: Partial<EarningsView> = {}): EarningsView => ({
  ...base(),
  summary: summary(),
  monthly: [
    '2026-04',
    '2026-05',
    '2026-06',
    '2026-07',
    '2026-08',
    '2026-09',
    '2026-10',
    '2026-11',
    '2026-12',
  ].map((month, i) => ({
    month,
    amount: i === 7 ? '48.60' : '0.00',
    partial: i === 8,
  })),
  worked: {
    month: '2026-11',
    entries: 4860,
    feePerEntry: '0.05',
    fees: '243.00',
    ratePercent: '20',
    commission: '48.60',
  },
  rounds: {
    items: [
      {
        roundNumber: 1248,
        roundStatus: 'closed',
        state: 'pending',
        entries: 62,
        fees: '3.10',
        commission: '0.62',
        settledAt: null,
        note: 'Pending — settles after the draw',
        isDemo: false,
      },
      {
        roundNumber: 1247,
        roundStatus: 'settled',
        state: 'available',
        entries: 1620,
        fees: '81.00',
        commission: '16.20',
        settledAt: '2026-11-27T20:02:10.000Z',
        note: 'Available · 2026-11-27',
        isDemo: true,
      },
      {
        roundNumber: 1245,
        roundStatus: 'cancelled',
        state: 'cancelled',
        entries: 30,
        fees: '1.50',
        commission: '0.00',
        settledAt: null,
        note: 'No commission — the round was cancelled: stakes were refunded and its platform fees (1.50) were kept',
        isDemo: false,
      },
    ],
    total: 3,
    page: 1,
    pageSize: 8,
  },
  ...over,
});

const payout = (over: Partial<PayoutRow> = {}): PayoutRow => ({
  id: 'p1',
  reference: 'PO-0351',
  amount: '25.00',
  status: 'rejected',
  requestedAt: '2026-11-27T21:10:00.000Z',
  decidedAt: '2026-11-27T21:42:00.000Z',
  reason:
    'KYC Level 2 was still under review at that time. The 25.00 DEMO credits stayed in your available commission — nothing was lost.',
  isDemo: true,
  ...over,
});

const payouts = (over: Partial<PayoutsView> = {}): PayoutsView => ({
  ...base(),
  summary: summary(),
  requirements: REQS_OK,
  rules: RULES,
  maxRequest: '48.60',
  openRequest: null,
  items: [payout()],
  total: 1,
  executionDisabled: true,
  notice: 'Payout execution is disabled in this DEMO build. A request is only a record.',
  ...over,
});

function render(
  ui: React.ReactElement,
  opts: {
    auth?: 'member' | 'guest' | 'loading';
    /** One seeded query: [key, data]. */
    data?: [readonly unknown[], unknown];
    /** One failed query: [key, error]. */
    error?: [readonly unknown[], unknown];
  } = {},
): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, retryOnMount: false } },
  });
  if (opts.data) qc.setQueryData(opts.data[0], opts.data[1]);
  if (opts.error) {
    qc.getQueryCache()
      .build(qc, { queryKey: opts.error[0] })
      .setState({
        status: 'error',
        error: opts.error[1],
        errorUpdateCount: 1,
        errorUpdatedAt: Date.now(),
        fetchStatus: 'idle',
      } as never);
  }
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={AUTH(opts.auth ?? 'member')}>{ui}</AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const noLeaks = (html: string) => {
  // USDT is only ever the platform's fee currency — never the reward; no promise of a payout, a withdrawal or a bypass
  const text = html.replace(/<[^>]+>/g, ' ');
  expect(text).not.toMatch(/\bVPN\b|proxy|bypass/i);
  expect(text).not.toMatch(/you can withdraw|withdrawable|withdraw your|get paid/i);
  expect(text).not.toMatch(/paid (to|into) your (wallet|account)/i);
};

const REAL_HANDLE_HINTS = ['juno88', 'pixelfox', 'sable'];

// ── helpers ────────────────────────────────────────────────────────────────────────────────────

describe('referral format helpers', () => {
  it('amounts, percentages and captions', () => {
    expect(fmt('1234.5')).toBe('1,234.50');
    expect(signedPercent('12.4')).toBe('+12.4%');
    expect(signedPercent('-1.5')).toBe('−1.5%');
    expect(signedPercent('0')).toBe('0.0%');
    expect(signedPercent(null)).toBe('—');
    expect(changeCaption('12.4', '30d')).toBe('+12.4% vs the previous 30 days');
    expect(changeCaption(null, '7d')).toBe('No data in the previous 7 days to compare');
  });

  it('the lifetime composition reconciles: segments sum to 100 and the line adds up', () => {
    const s = summary({
      lifetime: '142.50',
      paidOut: '90.00',
      inReview: '0.00',
      available: '48.60',
      pending: '3.90',
    });
    const segs = compositionSegments(s);
    expect(segs.map((x) => x.key)).toEqual(['paidOut', 'inReview', 'available', 'pending']);
    expect(Math.round(segs.reduce((n, x) => n + x.percent, 0))).toBe(100);
    expect(compositionLine(s)).toBe(
      '142.50 = 90.00 paid out + 0.00 in an open request + 48.60 available + 3.90 pending',
    );
    expect(
      compositionSegments(summary({ lifetime: '0', available: '0', pending: '0' })).every(
        (x) => x.percent === 0,
      ),
    ).toBe(true);
  });

  it('blocked copy never mentions withdrawing and always says what is paused', () => {
    for (const r of [
      'cooling_off',
      'self_excluded',
      'region',
      'suspended',
      'funds_hold',
      'onboarding',
    ] as const) {
      const c = blockedCopy(r, '2026-12-02T10:00:00.000Z');
      expect(c.title.length).toBeGreaterThan(5);
      expect(`${c.title} ${c.body}`).not.toMatch(/withdraw/i);
    }
    expect(blockedCopy('cooling_off', '2026-12-02T10:00:00.000Z').rg).toBe(true);
    expect(blockedCopy('cooling_off', '2026-12-02T10:00:00.000Z').body).toMatch(
      /no commission accrues/,
    );
    expect(blockedCopy('region', null).type).toBe('restricted');
    expect(blockedCopy('funds_hold', null).body).not.toMatch(/undefined/);
  });

  it('payout refusals read plainly and say nothing was booked', () => {
    const err = (status: number, code: string, details?: Record<string, unknown>) =>
      new ApiRequestError(status, '/referrals/payouts', 'x', code, undefined, undefined, details);
    expect(payoutErrorText(err(400, 'VALIDATION_FAILED', { reason: 'BELOW_MINIMUM' }))).toMatch(
      /minimum payout request is 20\.00/,
    );
    expect(payoutErrorText(err(400, 'VALIDATION_FAILED', { reason: 'ABOVE_AVAILABLE' }))).toMatch(
      /more than your available commission/,
    );
    expect(payoutErrorText(err(409, 'CONFLICT', { reason: 'OPEN_REQUEST' }))).toMatch(
      /already have an open payout request/,
    );
    expect(payoutErrorText(err(409, 'CONFLICT', { reason: 'TERMS_CHANGED' }))).toMatch(
      /terms changed/,
    );
    expect(payoutErrorText(err(403, 'KYC_REQUIRED'))).toMatch(/KYC Level 2/);
    expect(payoutErrorText(err(403, 'SELF_EXCLUDED'))).toMatch(/break or self-exclusion/);
    expect(payoutErrorText(err(451, 'GEO_RESTRICTED'))).toMatch(/not available in your region/);
    expect(payoutErrorText(new Error('boom'))).not.toMatch(/boom|undefined|\[object/);
  });

  it('every payout and invited status has a badge', () => {
    for (const s of ['requested', 'approved', 'rejected', 'cancelled', 'paid'] as const)
      expect(PAYOUT_BADGE[s].label).toBeTruthy();
    for (const s of ['active', 'inactive', 'unverified', 'under_review'] as const)
      expect(INVITED_BADGE[s].label).toBeTruthy();
  });

  it('share links carry the channel and the text is responsible', () => {
    const s = shareLinks('https://globalpool.example/r/NOVAK27');
    expect(s.telegram.url).toBe('https://globalpool.example/r/NOVAK27?src=telegram');
    expect(s.x.url).toBe('https://globalpool.example/r/NOVAK27?src=x');
    expect(s.email.href.startsWith('mailto:?subject=')).toBe(true);
    expect(decodeURIComponent(s.telegram.href)).toContain('18+');
    expect(decodeURIComponent(s.x.href)).not.toMatch(/guarantee|win big|risk-free/i);
    expect(qrLink('https://globalpool.example/r/NOVAK27')).toBe(
      'https://globalpool.example/r/NOVAK27?src=qr',
    );
  });

  it('chart scales are nice and never degenerate', () => {
    expect(niceScale(19.7)).toEqual({ top: 20, ticks: [5, 10, 15, 20] });
    expect(niceScale(52.5).top).toBeGreaterThanOrEqual(52.5);
    expect(niceScale(0).ticks.length).toBeGreaterThan(0);
    expect(niceScale(Number.NaN).top).toBe(1);
    expect(niceScale(0.07).top).toBeGreaterThanOrEqual(0.07);
  });

  it('daily chart labels: every day of a short range, ≤ 6 well-spaced labels of a long one, never two touching', () => {
    expect(Array.from({ length: 7 }, (_, i) => showDayTick(i, 7))).toEqual(Array(7).fill(true));
    for (const n of [30, 90]) {
      const idx = Array.from({ length: n }, (_, i) => i).filter((i) => showDayTick(i, n));
      expect(idx.length).toBeLessThanOrEqual(6);
      expect(idx[0]).toBe(0);
      const step = Math.ceil(n / 5);
      for (let k = 1; k < idx.length; k++)
        expect(idx[k]! - idx[k - 1]!).toBeGreaterThanOrEqual(Math.ceil(step * 0.8));
    }
    // 30 days: the last day (index 29) is labelled because it is 5 bars after the previous label (24)
    expect(showDayTick(29, 30)).toBe(true);
    expect(showDayTick(26, 30)).toBe(false);
  });

  it('chart grid lines and labels sit at their TRUE height, with the zero baseline labelled (bars use the same scale)', async () => {
    const { BarChart } = await import('@/components/referrals/parts');
    const html = renderToStaticMarkup(
      React.createElement(BarChart, {
        bars: [
          { label: 'a', value: 10 },
          { label: 'b', value: 50 },
        ],
        caption: 'test chart',
        height: 200,
      }),
    );
    // top = 50, ticks 10..50 + 0: each label is placed at value/top of the plot height
    const placed = [...html.matchAll(/style="bottom:([\d.]+)%"[^>]*data-tick="([\d.]+)"/g)].map(
      (m) => [Number(m[2]), Number(m[1])],
    );
    expect(placed).toEqual([
      [0, 0],
      [10, 20],
      [20, 40],
      [30, 60],
      [40, 80],
      [50, 100],
    ]);
    // the bars reach the same scale: 10 → 20 % of the plot, 50 → 100 %
    expect(html).toContain('height:20%');
    expect(html).toContain('height:100%');
  });

  it('CSV exports only contain what the page shows (masked handles) and neutralise formulas', () => {
    const csv = invitedCsv(invited().items);
    expect(csv).toContain('@ju•••88');
    for (const real of REAL_HANDLE_HINTS) expect(csv).not.toMatch(new RegExp(`\\b${real}\\b`));
    expect(csv.split('\r\n')[0]).toContain('Player (masked)');
    expect(earningsCsv(earnings().rounds.items)).toContain('#1248');
    expect(statsCsv(stats())).toContain('2026-11-26,16.2');
    expect(invitedCsv([row({ handleMasked: '=HYPERLINK("x")' })])).toContain("'=HYPERLINK");
  });

  it('canRequestNow is true only when every requirement is met', () => {
    expect(canRequestNow(payouts())).toBe(true);
    expect(
      canRequestNow(payouts({ requirements: [{ ...REQS_OK[0]!, met: false }, REQS_OK[1]!] })),
    ).toBe(false);
  });
});

describe('referral capture (explicit, first-party, removable)', () => {
  const c = { code: 'NOVAK27', channel: 'telegram' as const, at: '2026-12-01T09:00:00.000Z' };
  it('round-trips and rejects anything malformed', () => {
    expect(parseCapture(serializeCapture(c))).toEqual(c);
    expect(parseCapture('')).toBeNull();
    expect(parseCapture(null)).toBeNull();
    expect(parseCapture('%7Bnot json')).toBeNull();
    expect(
      parseCapture(encodeURIComponent(JSON.stringify({ c: '<script>', s: 'link', t: 'x' }))),
    ).toBeNull();
    // unknown channel → plain link; bad time → epoch (never throws)
    const odd = parseCapture(
      encodeURIComponent(JSON.stringify({ c: 'abcd1', s: 'tiktok', t: 'nope' })),
    );
    expect(odd).toMatchObject({ code: 'ABCD1', channel: 'link' });
  });
  it('is picked out of a cookie string and written with safe attributes', () => {
    expect(captureFromCookieString(`a=1; gp_ref=${serializeCapture(c)}; b=2`)).toEqual(c);
    expect(captureFromCookieString('a=1')).toBeNull();
    const w = captureCookie(c, true);
    expect(w).toMatch(/^gp_ref=/);
    expect(w).toMatch(/Max-Age=2592000/);
    expect(w).toMatch(/Path=\//);
    expect(w).toMatch(/SameSite=Lax/);
    expect(w).toMatch(/Secure/);
    expect(clearCookie()).toMatch(/Max-Age=0/);
  });
});

// ── screens ────────────────────────────────────────────────────────────────────────────────────

describe('USR-R1 overview', () => {
  it('guests get the dashboard sign-in prompt, never member data', () => {
    const html = render(<ReferralOverviewPage />, { auth: 'guest' });
    expect(html).toContain('Sign in to see your dashboard');
    expect(html).not.toContain('NOVAK27');
  });

  it('loading shows a labelled skeleton, never numbers', () => {
    const html = render(<ReferralOverviewPage />);
    expect(html).toContain('Loading your referral figures');
    expect(html).not.toContain('Your earnings');
  });

  it('a failed request shows a readable error with Try again (no raw text)', () => {
    const html = render(<ReferralOverviewPage />, {
      error: [
        referralKeys.overview,
        new ApiRequestError(
          500,
          '/referrals/me',
          'boom',
          'INTERNAL_ERROR',
          'req-1',
          undefined,
          undefined,
        ),
      ],
    });
    expect(html).toMatch(/Try again/);
    expect(html).not.toMatch(/boom|INTERNAL_ERROR|undefined/);
  });

  it('seeded data: link, code, share, KPIs, reconciled earnings, DEMO credits, execution disabled', () => {
    const html = render(<ReferralOverviewPage />, {
      data: [[...referralKeys.overview], overview()],
    });
    for (const t of [
      'https://globalpool.example/r/NOVAK27',
      'NOVAK27',
      'Copy link',
      'Telegram',
      'QR code',
      'Link clicks',
      '190',
      'Verified players',
      'Your earnings',
      '49.22 = 0.00 paid out + 0.00 in an open request + 48.60 available + 0.62 pending',
      'Request payout',
      'Payout execution is disabled in this DEMO build',
      'Keep it fair',
      // fx25 web#1: a cancelled round refunds the STAKES and keeps the platform fee, so no commission accrues
      'Cancelled rounds earn no commission: stakes are refunded and the platform fee is kept.',
      'DEMO credits',
    ]) {
      expect(html, t).toContain(t);
    }
    expect(html).toContain('href="/account/referrals/payouts?request=1"');
    // share links open in a new tab with noopener and say so
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('opens in a new tab');
    noLeaks(html);
  });

  it('a new player sees zeros and the unmet requirements (no fake numbers)', () => {
    const html = render(<ReferralOverviewPage />, {
      data: [
        [...referralKeys.overview],
        overview({
          kpis: {
            clicks: { total: 0, last30: 0 },
            signUps: { total: 0, last30: 0, ofClicksPercent: null },
            verified: { total: 0, unverified: 0 },
            active: { total: 0 },
          },
          earnings: summary({
            lifetime: '0.00',
            available: '0.00',
            pending: '0.00',
            pendingRounds: [],
          }),
          payout: {
            canRequest: false,
            requirements: [
              {
                key: 'minimum',
                met: false,
                label: 'Minimum 20.00 DEMO credits',
                detail: 'You have 0.00 (20.00 to go)',
              },
              {
                key: 'kyc',
                met: false,
                label: 'KYC Level 2',
                detail: 'You are on no verification yet',
              },
              {
                key: 'two_factor',
                met: false,
                label: '2FA on',
                detail: 'Set up two-step sign-in first',
              },
            ],
            rules: { ...RULES, currentKyc: 'none', twoFactorEnabled: false },
          },
        }),
      ],
    });
    expect(html).toContain('0.00 = 0.00 paid out');
    expect(html).toContain('To request:');
    expect(html).toContain('Set up two-step sign-in first');
    expect(html).not.toContain('you’re eligible');
    expect(html).not.toContain('?request=1');
  });

  it('a player who was invited sees who invited them (masked) and that it is attached once', () => {
    const html = render(<ReferralOverviewPage />, {
      data: [
        [...referralKeys.overview],
        overview({
          attribution: {
            code: 'ABCD12',
            inviterMasked: '@no•••va',
            inviterInitials: 'NO',
            since: '2026-11-20T10:00:00.000Z',
            channel: 'link',
          },
        }),
      ],
    });
    expect(html).toContain('You joined with a referral code');
    expect(html).toContain('@no•••va');
    expect(html).toContain('never');
  });

  it('paused by a break / region / hold: a banner says what is paused and why', () => {
    const blocked = (reason: 'cooling_off' | 'region' | 'funds_hold') =>
      render(<ReferralOverviewPage />, {
        data: [
          [...referralKeys.overview],
          overview({
            eligibility: {
              canRequest: false,
              blocked: {
                reason,
                endsAt: reason === 'cooling_off' ? '2026-12-02T10:00:00.000Z' : null,
              },
            },
          }),
        ],
      });
    const b = blocked('cooling_off');
    expect(b).toContain('You are on a break');
    expect(b).toContain('Responsible gaming');
    expect(blocked('region')).toContain('not available in your region');
    expect(blocked('funds_hold')).toContain('A hold on your account');
    expect(b).not.toMatch(/withdraw/i);
  });
});

describe('USR-R2 statistics', () => {
  it('funnel, daily chart (with an accessible table), channels, active players, notes', () => {
    const html = render(<ReferralStatsPage />, { data: [[...referralKeys.stats('30d')], stats()] });
    for (const t of [
      'From click to player',
      'Step 4',
      'Earnings per day',
      'Clicks by channel',
      'Copied link',
      'Active players',
      '9 of 9',
      'Round #1245 was cancelled',
      '0.62 pending until round #1248',
      'Export CSV',
      '−1.5% vs the previous 30 days',
      'No data in the previous 30 days to compare',
    ]) {
      expect(html, t).toContain(t);
    }
    expect(html).toContain('<caption>Commission accrued per day in DEMO credits');
    noLeaks(html);
  });
  it('a period without data says so honestly instead of drawing a made-up chart', () => {
    const html = render(<ReferralStatsPage />, {
      data: [
        [...referralKeys.stats('30d')],
        stats({
          dailyTotal: '0.00',
          pendingTotal: '0.00',
          notes: [],
          channels: [],
          daily: [{ date: '2026-11-27', amount: '0.00', pending: '0.00' }],
        }),
      ],
    });
    expect(html).toContain('No commission yet in this period');
    expect(html).toContain('No clicks in this period');
  });
  it('loading and error', () => {
    expect(render(<ReferralStatsPage />)).toContain('Loading your referral figures');
    const err = render(<ReferralStatsPage />, {
      error: [referralKeys.stats('30d'), new Error('offline')],
    });
    expect(err).toMatch(/Try again/);
  });
});

describe('USR-R3 invited users', () => {
  const key = (over: object = {}) =>
    referralKeys.invited({ filter: 'all', q: '', page: 1, pageSize: 10, ...over });
  it('masked handles only, status badges, totals, privacy note, report link', () => {
    const html = render(<ReferralInvitedPage />, { data: [[...key()], invited()] });
    expect(html).toContain('@ju•••88');
    expect(html).toContain('Handles are masked to protect their privacy');
    expect(html).toContain('never your friends’ balances, deposits, wins or losses');
    expect(html).toContain('Starts after KYC');
    expect(html).toContain('Awaiting KYC');
    expect(html).toContain('Under review');
    expect(html).toContain('All 3 players');
    expect(html).toContain('1–3 of 3');
    expect(html).not.toContain('Tell support');
    expect(html).toContain('nobody answers support messages');
    for (const real of REAL_HANDLE_HINTS) expect(html).not.toMatch(new RegExp(`\\b${real}\\b`));
    noLeaks(html);
  });
  it('nobody yet → an empty state with the next step; no match → a no-results state', () => {
    const empty = render(<ReferralInvitedPage />, {
      data: [
        [...key()],
        invited({
          counts: { all: 0, active: 0, inactive: 0, unverified: 0 },
          items: [],
          total: 0,
          totals: { players: 0, entries: 0, fees: '0.00', commission: '0.00' },
        }),
      ],
    });
    expect(empty).toContain('Nobody has joined with your link yet');
    expect(empty).toContain('Get your link');
    const none = render(<ReferralInvitedPage />, {
      data: [[...key()], invited({ items: [], total: 0 })],
    });
    expect(none).toContain('No players in this filter');
  });
  it('loading and error', () => {
    expect(render(<ReferralInvitedPage />)).toContain('Loading your referral figures');
    expect(render(<ReferralInvitedPage />, { error: [key(), new Error('x')] })).toMatch(
      /Try again/,
    );
  });
});

describe('USR-R4 earnings', () => {
  const key = referralKeys.earnings(1);
  it('reconciled KPIs, monthly chart, the worked example, by-round rows incl. pending and cancelled', () => {
    const html = render(<ReferralEarningsPage />, { data: [[...key], earnings()] });
    for (const t of [
      'Lifetime earned',
      'Available for payout',
      'Pending',
      'Paid out',
      'Payout execution is disabled in this DEMO build',
      'Monthly earnings',
      'How your 20% is calculated',
      '4,860',
      '243.00',
      '× your share',
      '20%',
      'Earnings by round',
      'Round #1,248',
      'Pending — settles after the draw',
      'Round #1,245',
      'stakes were refunded and its platform fees (1.50) were kept',
      '1–3 of 3 rounds',
    ]) {
      expect(html, t).toContain(t);
    }
    expect(html).toContain(
      '49.22 = 0.00 paid out + 0.00 in an open request + 48.60 available + 0.62 pending',
    );
    noLeaks(html);
  });
  it('no rounds yet → empty state; loading; error', () => {
    const empty = render(<ReferralEarningsPage />, {
      data: [[...key], earnings({ rounds: { items: [], total: 0, page: 1, pageSize: 8 } })],
    });
    expect(empty).toContain('No rounds with commission yet');
    expect(render(<ReferralEarningsPage />)).toContain('Loading your referral figures');
    expect(render(<ReferralEarningsPage />, { error: [key, new Error('x')] })).toMatch(/Try again/);
  });
});

describe('USR-R5 payouts', () => {
  it('default: amount, requirements, execution disabled, history with the rejected request + reason', () => {
    const html = render(<ReferralPayoutsPage />, { data: [[...referralKeys.payouts], payouts()] });
    for (const t of [
      'Available for payout',
      '48.60',
      'Request payout',
      'Minimum 20.00 DEMO credits',
      'KYC Level 2',
      '2FA on',
      'Payout execution is disabled in this DEMO build',
      'Payout rules',
      'Payout history',
      'PO-0351',
      'Rejected',
      'stayed in your available commission',
      'Paid out in total · 0.00 DEMO credits',
      'nobody answers support messages',
    ]) {
      expect(html, t).toContain(t);
    }
    expect(html).not.toMatch(/data-testid="request-payout"[^>]*disabled/);
    noLeaks(html);
  });
  it('locked by KYC and by the minimum: the button is disabled, the alert says what unlocks it and offers Verify identity', () => {
    const html = render(<ReferralPayoutsPage />, {
      data: [
        [...referralKeys.payouts],
        payouts({
          summary: summary({
            lifetime: '14.30',
            available: '14.30',
            pending: '0.00',
            pendingRounds: [],
          }),
          maxRequest: '14.30',
          rules: { ...RULES, currentKyc: 'level_1' },
          items: [],
          total: 0,
          requirements: [
            {
              key: 'minimum',
              met: false,
              label: 'Minimum 20.00 DEMO credits',
              detail: 'You have 14.30 (5.70 to go)',
            },
            { key: 'kyc', met: false, label: 'KYC Level 2', detail: 'You are on Level 1' },
            {
              key: 'two_factor',
              met: true,
              label: '2FA on',
              detail: 'Confirm with your authenticator code',
            },
          ],
        }),
      ],
    });
    expect(html).toContain('Payouts unlock at KYC Level 2 and 20.00 DEMO credits');
    expect(html).toContain('Verify identity');
    expect(html).toContain('5.70 to go');
    expect(html).toContain('No payout requests yet');
    expect(html).toMatch(
      /<button[^>]*data-testid="request-payout"[^>]*disabled|<button[^>]*disabled[^>]*data-testid="request-payout"/,
    );
    expect(html).toContain('Not met: ');
  });
  it('an open request is listed with Cancel; a second request is blocked by the requirements row', () => {
    const open = payout({
      id: 'p2',
      reference: 'PO-1000',
      status: 'requested',
      amount: '25.00',
      decidedAt: null,
      reason: null,
    });
    const html = render(<ReferralPayoutsPage />, {
      data: [
        [...referralKeys.payouts],
        payouts({
          summary: summary({ available: '23.60', inReview: '25.00' }),
          openRequest: open,
          items: [open, payout()],
          total: 2,
          requirements: [
            ...REQS_OK,
            {
              key: 'open_request',
              met: false,
              label: 'One open request at a time',
              detail: 'You already have an open payout request — cancel it to file another',
            },
          ],
        }),
      ],
    });
    expect(html).toContain('PO-1000');
    expect(html).toContain('Cancel request');
    expect(html).toContain('Requested — waiting for a review by two admins. Nothing is paid in this DEMO build');
    // the API's requirement line says what is true (open, cancel to file another)
    expect(html).toContain('You already have an open payout request — cancel it to file another');
    const hit = html.match(/.{80}(being reviewed|within 24 hours).{80}/i);
    expect(hit?.[0] ?? null).toBeNull();
    expect(html).toContain('One open request at a time');
    expect(html).toMatch(
      /data-testid="request-payout"[^>]*disabled|disabled[^>]*data-testid="request-payout"/,
    );
  });
  it('paused by a break: the banner explains, the button is disabled', () => {
    const html = render(<ReferralPayoutsPage />, {
      data: [
        [...referralKeys.payouts],
        payouts({
          eligibility: { canRequest: false, blocked: { reason: 'self_excluded', endsAt: null } },
          requirements: [
            ...REQS_OK,
            {
              key: 'account',
              met: false,
              label: 'Account in good standing',
              detail: 'You are self-excluded — payout requests are paused',
            },
          ],
        }),
      ],
    });
    expect(html).toContain('You are self-excluded');
    expect(html).toContain('payout requests are paused');
    expect(html).not.toMatch(/withdraw/i);
  });
  it('loading and error', () => {
    expect(render(<ReferralPayoutsPage />)).toContain('Loading your referral figures');
    expect(
      render(<ReferralPayoutsPage />, { error: [referralKeys.payouts, new Error('x')] }),
    ).toMatch(/Try again/);
  });
});

describe('PUB-11 affiliate program (public)', () => {
  const html = render(<AffiliateProgramPage />, { auth: 'guest' });
  it('states the published terms next to the call to action, in DEMO credits', () => {
    for (const t of [
      'Earn 20% of the platform fees your players pay',
      'Never a share of player losses, deposits or stakes.',
      'Get your referral link',
      '18+',
      'PLAYER PAYS',
      '10.05',
      'YOUR COMMISSION',
      '0.01',
      'You never earn on',
      'Estimate your monthly commission',
      'Illustration only',
      'Requested by you, reviewed by two admins, never paid in this DEMO build',
      'Payout execution is disabled in this DEMO build.',
      'id="partner-terms"',
      'No self-referral',
      'Media-partner plans (revenue share, CPA) are not offered in this DEMO build',
      REFERRAL_TERMS_VERSION,
    ]) {
      expect(html, t).toContain(t);
    }
    noLeaks(html);
  });
  it('the calculator starts at the published worked example (40 × 120 × 0.05 × 20% = 48.00)', () => {
    expect(html).toContain('4,800 entries');
    expect(html).toContain('240.00');
    expect(html).toContain('48.00');
    expect(html).toContain('576.00');
    expect(html).toContain('aria-pressed="true"');
  });
  it('no fabricated partner payouts, winners or income promises', () => {
    expect(html).not.toMatch(/24\.60|23\.10|22\.40/);
    expect(html).not.toMatch(/passive income|you will earn|earn up to/i);
  });
});

describe('invite landing, sign-up field', () => {
  it('an unseeded invite shows a checking state, never the code as accepted', () => {
    const html = render(<InviteLandingPage code="NOVAK27" />, { auth: 'guest' });
    expect(html).toContain('Checking the invite');
    expect(html).not.toContain('Create account');
  });
  it('an invalid code is refused plainly and still lets the visitor sign up without one', () => {
    const html = render(<InviteLandingPage code="!!" />, { auth: 'guest' });
    expect(html).toContain('This invite link isn’t valid');
    expect(html).toContain('Create account');
  });
  it('a valid code shows who invited you (masked), what the inviter earns, and that the code can be removed', () => {
    const html = render(<InviteLandingPage code="novak27" src="telegram" />, {
      auth: 'guest',
      data: [
        [...referralKeys.code('NOVAK27')],
        { valid: true, code: 'NOVAK27', inviterMasked: '@no•••ova', inviterInitials: 'NO' },
      ],
    });
    expect(html).toContain('@no•••ova invited you to GLOBAL POOL');
    expect(html).toContain('NOVAK27');
    expect(html).toContain('shared via Telegram');
    expect(html).toContain('earns 20% of the 0.05 platform fee');
    expect(html).toContain('costs you nothing extra');
    expect(html).toContain('Remove this code');
    expect(html).toContain('Create account');
    noLeaks(html);
  });
  it('a signed-in member is told the code cannot be added to an existing account', () => {
    const html = render(<InviteLandingPage code="NOVAK27" />, {
      data: [
        [...referralKeys.code('NOVAK27')],
        { valid: true, code: 'NOVAK27', inviterMasked: '@no•••ova', inviterInitials: 'NO' },
      ],
    });
    expect(html).toContain('A referral code can only be added when an account is created');
    expect(html).not.toContain('Remove this code');
    // nothing is written for this member, and the page does not describe a cookie that was never set
    expect(html).toContain('nothing is written to this device and this visit is not counted');
    expect(html).not.toContain('gp_ref');
  });
  it('the sign-up field is optional, never claims a code is valid before the check, and shows the inviter masked', () => {
    const empty = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <ReferralCodeField value="" onChange={() => undefined} captured={null} />
      </QueryClientProvider>,
    );
    expect(empty).toContain('Referral code (optional)');
    expect(empty).toContain('attached once');
    expect(empty).not.toContain('Invited by');
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    qc.setQueryData(referralKeys.code('NOVAK27'), {
      valid: true,
      code: 'NOVAK27',
      inviterMasked: '@no•••ova',
      inviterInitials: 'NO',
    });
    const ok = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <ReferralCodeField
          value="NOVAK27"
          onChange={() => undefined}
          captured={{ code: 'NOVAK27', channel: 'telegram', at: '2026-12-01T00:00:00.000Z' }}
        />
      </QueryClientProvider>,
    );
    expect(ok).toContain('Invited by @no•••ova');
    expect(ok).toContain('saved from your invite link');
    expect(ok).toContain('Clear the box to join without a code');
    qc.setQueryData(referralKeys.code('NOSUCH99'), {
      valid: false,
      code: 'NOSUCH99',
      inviterMasked: null,
      inviterInitials: null,
    });
    const bad = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <ReferralCodeField value="NOSUCH99" onChange={() => undefined} captured={null} />
      </QueryClientProvider>,
    );
    expect(bad).toContain('We don’t recognise this code');
    const malformed = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <ReferralCodeField value="x" onChange={() => undefined} captured={null} />
      </QueryClientProvider>,
    );
    expect(malformed).toContain('4–16 letters or digits');
  });
});


// ── verify2 fx4: regressions of the independent verification ────────────────────────────────────────────────

describe('verify2 · opening an invite link writes nothing before the page knows who is looking (runner#7 / privacy#5)', () => {
  const decide = (over: Partial<Parameters<typeof captureDecision>[0]> = {}) =>
    captureDecision({
      auth: 'guest',
      onboardingRequired: false,
      geo: 'permitted',
      underAge: false,
      ageConfirmed: true,
      ...over,
    });
  it('a signed-out visitor in a permitted region: capture (the cookie behaviour is unchanged)', () => {
    expect(decide()).toEqual({ action: 'capture' });
  });
  it('a signed-in member with a finished account: neither the cookie nor the click', () => {
    expect(decide({ auth: 'member', onboardingRequired: false })).toEqual({ action: 'skip', reason: 'member' });
  });
  it('a member who is still setting up keeps the capture ONCE this browser holds an 18+ confirmation: the onboarding form reads it', () => {
    expect(decide({ auth: 'member', onboardingRequired: true })).toEqual({ action: 'capture' });
  });
  // verify3 privacy#0: the invite page is open to a member who has not onboarded, and their 18+ consent is only recorded at the end of
  // onboarding — until the browser itself has the answer nothing is written and no click is counted (a guest is held the same way).
  it('verify3 privacy#0: a member who is still onboarding without a browser 18+ confirmation: no cookie, no click', () => {
    expect(decide({ auth: 'member', onboardingRequired: true, ageConfirmed: false })).toEqual({
      action: 'skip',
      reason: 'age_unconfirmed',
    });
    // the same rule for a signed-out visitor (the compliance gate holds the page; this check does not depend on it)
    expect(decide({ ageConfirmed: false })).toEqual({ action: 'skip', reason: 'age_unconfirmed' });
    // a member with a finished account is never captured, whatever the browser says
    expect(decide({ auth: 'member', onboardingRequired: false, ageConfirmed: false })).toEqual({
      action: 'skip',
      reason: 'member',
    });
    // an "under 18" answer still wins, and unknown inputs still wait / skip first
    expect(decide({ auth: 'member', onboardingRequired: true, ageConfirmed: false, underAge: true })).toEqual({
      action: 'skip',
      reason: 'under_age',
    });
    expect(decide({ auth: 'member', onboardingRequired: true, ageConfirmed: false, geo: null })).toEqual({ action: 'wait' });
    expect(decide({ auth: 'member', onboardingRequired: true, ageConfirmed: false, geo: 'restricted' })).toEqual({
      action: 'skip',
      reason: 'restricted',
    });
  });
  it('a restricted region or an under-18 answer: nothing is stored and nothing counted', () => {
    expect(decide({ geo: 'restricted' })).toEqual({ action: 'skip', reason: 'restricted' });
    expect(decide({ underAge: true })).toEqual({ action: 'skip', reason: 'under_age' });
    expect(decide({ underAge: true, auth: 'loading' })).toEqual({ action: 'skip', reason: 'under_age' });
  });
  it('while anything is unknown (auth, profile, location) nothing is written; a failed location check stores nothing', () => {
    expect(decide({ auth: 'loading' })).toEqual({ action: 'wait' });
    expect(decide({ auth: 'member', onboardingRequired: null })).toEqual({ action: 'wait' });
    expect(decide({ geo: null })).toEqual({ action: 'wait' });
    expect(decide({ geo: 'error' })).toEqual({ action: 'skip', reason: 'unknown_location' });
  });
});

describe('verify2 · invite landing: honest privacy line, no stray period, what the inviter sees (privacy#4 / #6, runner#12)', () => {
  const html = render(<InviteLandingPage code="novak27" />, {
    auth: 'guest',
    data: [
      [...referralKeys.code('NOVAK27')],
      { valid: true, code: 'NOVAK27', inviterMasked: '@no•••ova', inviterInitials: 'NO' },
    ],
  });
  it('says exactly what is stored: a keyed hash of the network address, kept for fraud checks', () => {
    expect(html).toContain('keyed hash of your network address, kept for fraud checks');
    expect(html).toContain('per network address, per code and day');
    expect(html).not.toMatch(/without personal data/i);
  });
  it('discloses what the inviter can see about the people they invite', () => {
    expect(html).toContain('What @no•••ova can see');
    expect(html).toMatch(/when you joined, your\s+verification level, how many qualifying entries/);
    expect(html).toContain('Never your name, e-mail, wallet or balance');
  });
  it('the closing period sits inside its sentence, not alone on a line', () => {
    expect(html).toMatch(/programme terms<\/a>\.<\/span>/);
    expect(html).not.toMatch(/<\/a>\.<\/p>/);
  });
});

describe('verify2 · the invite link is one a visitor can open (runner#13)', () => {
  it('an API on its localhost default is replaced by the origin the member is on', () => {
    expect(resolveInviteLink('http://localhost:3000/r/NOVAK27', '/r/NOVAK27', 'https://preview.example.app')).toBe(
      'https://preview.example.app/r/NOVAK27',
    );
    expect(resolveInviteLink('http://127.0.0.1:3000/r/X', 'r/X', 'https://preview.example.app')).toBe('https://preview.example.app/r/X');
  });
  it('a real APP_URL always wins, local dev keeps its link, and the server render keeps the API link', () => {
    expect(resolveInviteLink('https://globalpool.example/r/NOVAK27', '/r/NOVAK27', 'https://preview.example.app')).toBe(
      'https://globalpool.example/r/NOVAK27',
    );
    // local dev: the same origin keeps the API's link; ANOTHER port (the stack where the web is on 3174 and the API says 3000) gets the page's own origin
    expect(resolveInviteLink('http://localhost:3000/r/N', '/r/N', 'http://localhost:3000')).toBe('http://localhost:3000/r/N');
    expect(resolveInviteLink('http://localhost:3000/r/NOVAK27', '/r/NOVAK27', 'http://localhost:3174')).toBe(
      'http://localhost:3174/r/NOVAK27',
    );
    expect(resolveInviteLink('http://localhost:3000/r/N', '/r/N', null)).toBe('http://localhost:3000/r/N');
    expect(resolveInviteLink('not a url', '/r/N', 'https://x.example')).toBe('not a url');
    expect(currentOrigin()).toBeNull(); // no window in the unit environment
    expect(isLoopbackHost('localhost')).toBe(true);
    expect(isLoopbackHost('globalpool.example')).toBe(false);
  });
});

describe('verify wave 3 · the player copy describes the payout review that exists, and promises nothing more (claim d)', () => {
  // still untrue: any response-time promise, an "in review" label for a payout, or anything about being paid
  const BAD = /reviewed (within)|within \d+ hours|until the review ends|\bin review\b|usually reviewed|no review queue|recorded only|only recorded|nothing is approved|nothing clears|nothing reviews|When a review is built/i;
  const open = payout({
    id: 'p-open',
    reference: 'PO-1000',
    status: 'requested',
    amount: '25.00',
    decidedAt: null,
    reason: null,
  });
  const approved = payout({ id: 'p-ok', reference: 'PO-1001', status: 'approved', amount: '30.00', decidedAt: '2026-11-20T10:00:00.000Z', reason: 'Approved — execution is disabled in this DEMO build' });
  const rejected = payout({ id: 'p-no', reference: 'PO-1002', status: 'rejected', amount: '20.00', decidedAt: '2026-11-21T10:00:00.000Z', reason: 'Affiliate review open' });
  const pages: Record<string, string> = {
    payouts: render(<ReferralPayoutsPage />, {
      data: [[...referralKeys.payouts], payouts({ summary: summary({ available: '23.60', inReview: '25.00' }), openRequest: open, items: [open, approved, rejected, payout()], total: 4 })],
    }),
    affiliates: render(<AffiliateProgramPage />, { auth: 'guest' }),
    invited: render(<ReferralInvitedPage />, { data: [[...referralKeys.invited({ filter: 'all', q: '', page: 1, pageSize: 10 })], invited()] }),
    overview: render(<ReferralOverviewPage />, { data: [[...referralKeys.overview], overview()] }),
  };
  const text = (name: string) => pages[name]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const name of Object.keys(pages)) {
    it(`${name}: no stale "no review" claim, no response-time promise, no "in review" label`, () => {
      expect(text(name)).not.toMatch(BAD);
    });
  }
  it('payouts: a two-admin review, approve or reject, an approval only marks the request, a rejection shows its category, cancel only while Requested', () => {
    const t = text('payouts');
    expect(t).toContain('reviewed by two admins in the DEMO admin console, who can approve or reject it with a written reason');
    expect(t).toContain('An approval only marks the request approved');
    expect(t).toContain('nothing is paid, credited or converted, because payout execution is disabled');
    expect(t).toContain('A rejected request releases the amount and shows you the reason category the admins chose');
    expect(t).toContain('You can cancel a request only while it is still Requested');
    expect(t).toContain('You can cancel a request yourself only while it is still Requested');
    // the history rows: Requested waits for a review; Approved is marked only; Rejected shows exactly the chosen category
    expect(t).toContain('Requested — waiting for a review by two admins');
    expect(t).toContain('Approved after a two-admin review. It is only marked approved');
    expect(t).toContain('Affiliate review open The reserved amount was released.');
    // only the Requested row has a Cancel button
    const html = pages.payouts!;
    expect((html.match(/Cancel request/g) ?? []).length).toBeGreaterThanOrEqual(1);
    for (const status of ['approved', 'rejected', 'cancelled']) {
      const row = html.split(`data-status="${status}"`)[1]?.split('</tr>')[0] ?? html.split(`data-status="${status}"`)[1]?.split('</li>')[0] ?? '';
      expect(row, status).not.toContain('Cancel request');
    }
  });
  it('affiliate programme: reviewed by two admins, never paid; the request life lists Approved / Rejected / Paid truthfully', () => {
    const t = text('affiliates');
    expect(t).toContain('Reviewed by two admins; never paid in this DEMO build');
    expect(t).toContain('Requested by you, reviewed by two admins, never paid in this DEMO build');
    expect(t).toContain('Cancelled — by you, only while it is Requested: the amount is released');
    expect(t).toContain('Approved or Rejected — decided by two admins in the DEMO console');
    expect(t).toContain('Paid — not available in this DEMO build (payout execution is disabled)');
    expect(t).toContain('earns nothing until an admin releases the hold, and if an admin confirms the fraud the referral is voided and never earns');
  });
  it('invited players: a held player earns nothing until an admin releases the hold; a confirmed fraud voids the referral', () => {
    expect(text('invited')).toContain('A player held by a fraud check earns nothing until an admin releases the hold. If an admin confirms the fraud, the referral is voided and never earns.');
  });
  it('the reserved-amount figure is "In an open request", not "In review"', () => {
    expect(compositionLine(summary({ inReview: '25.00' }))).toContain('25.00 in an open request');
    expect(compositionSegments(summary()).find((c) => c.key === 'inReview')!.label).toBe('In an open request');
  });
  it('a restricted / held account gets the account-status page, not a support inbox nobody reads', () => {
    for (const reason of ['suspended', 'funds_hold'] as const) {
      const html = render(<BlockedBanner eligibility={{ canRequest: false, blocked: { reason, endsAt: null } }} />);
      expect(html, reason).toContain('href="/restricted"');
      expect(html, reason).toContain('nobody answers support messages');
      expect(html, reason).not.toMatch(/Contact support|href="\/support"/);
    }
  });
});

describe('verify2 · numbers come from the published terms (truth#22)', () => {
  it('KYC levels and the minimum payout are derived, not typed', () => {
    expect(kycLevelName('level_2')).toBe('KYC Level 2');
    expect(kycLevelName('level_1')).toBe('KYC Level 1');
    expect(kycLevelName('none')).toBe('no verification');
    expect(invitedCsv([row()]).split('\n')[0]).toContain('Your 20% (DEMO credits)');
  });
});

describe('verify2 · chart and stat labels come from decimal strings, truncated (truth#16)', () => {
  it('0.019999 reads 0.01 in the chart twin — as it does in the KPI — never the rounded 0.02; the day total is a decimal sum', () => {
    const html = render(<ReferralStatsPage />, {
      data: [
        [...referralKeys.stats('30d')],
        stats({
          dailyTotal: '0.019999',
          pendingTotal: '0.00',
          daily: [
            { date: '2026-11-27', amount: '0.019999', pending: '0.00' },
            // 0.015999 + 0.003999 = 0.019998: a float sum printed with toFixed(2) would say 0.02
            { date: '2026-11-28', amount: '0.015999', pending: '0.003999' },
          ],
        }),
      ],
    });
    const table = html.match(/<table>[\s\S]*?<\/table>/)![0];
    expect(table).toContain('<td>0.01</td>');
    expect(table).not.toContain('0.02');
    expect(html).toContain('title="27 Nov 2026: 0.01"');
    expect(html).toContain('title="28 Nov 2026: 0.01"');
  });
  it('the monthly chart twin truncates too', () => {
    const html = render(<ReferralEarningsPage />, {
      data: [
        [...referralKeys.earnings(1)],
        earnings({ monthly: [{ month: '2026-11', amount: '48.599999', partial: false }, { month: '2026-12', amount: '0.00', partial: true }] }),
      ],
    });
    expect(html).toContain('<td>48.59</td>');
    expect(html).not.toContain('<td>48.60</td>');
  });
});

describe('verify2 · calculator presets are an illustration, not an income promise (runner#13)', () => {
  it('keeps the "illustration" label and adds "Not a forecast or an income promise, DEMO credits only"', () => {
    const html = render(<AffiliateProgramPage />, { auth: 'guest' });
    expect(html).toContain('Illustration only. Not a forecast or an income promise, DEMO credits only.');
    expect(html).toContain('data-testid="calc-disclaimer"');
  });
  it('the programme terms say what the referrer can see about the people they invite', () => {
    const text = render(<AffiliateProgramPage />, { auth: 'guest' }).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain('What you see about the people you invite');
    expect(text).toContain('Never a name, e-mail, wallet address or balance');
  });
});

// ── verify3 fx6: the code design is disclosed, sign tests are exact, touch targets reach 44 px ───────────────────

/**
 * Every button-styled control (data-slot=button / icon-button) the page renders must reach 44 px on a phone: the
 * button sizes are 32 / 40 px, so the ones that are not size L carry `max-tablet:min-h-11` (the pattern fx3 used for the
 * promotions claim controls) — verify3 runner#3 / truth#7.
 */
const smallTouchTargets = (html: string): string[] =>
  [...html.matchAll(/<(?:a|button)\b[^>]*data-slot="(?:button|icon-button)"[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => {
      const cls = /class="([^"]*)"/.exec(tag)?.[1] ?? '';
      const size = /\b(?:h-8|h-9|h-10|size-8|size-9|size-10)\b/.test(cls);
      return size && !/(?:max-tablet:|^|\s)min-h-11\b/.test(cls);
    })
    .map((tag) => tag.slice(0, 140));

describe('verify3 runner#6 — the overview says the code starts with the first letters of the handle', () => {
  it('one line next to the code; the code itself (NOVAK27) is unchanged', () => {
    const html = render(<ReferralOverviewPage />, { data: [[...referralKeys.overview], overview()] });
    expect(html).toContain('data-testid="referral-code-note"');
    expect(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).toContain(
      'Your code starts with the first letters of your handle, so sharing it shows them.',
    );
    expect(html).toContain('NOVAK27');
  });
});

describe('verify3 truth#15 — referral money signs use decimals', () => {
  it('pending / in-review lines and commission colours follow exact sign tests', () => {
    const html = render(<ReferralPayoutsPage />, {
      data: [
        [...referralKeys.payouts],
        payouts({ summary: summary({ pending: '0.000001', inReview: '0.00' }) }),
      ],
    });
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain('Pending 0.00 joins after round');
    expect(text).not.toContain('is in an open request');
    const none = render(<ReferralPayoutsPage />, {
      data: [[...referralKeys.payouts], payouts({ summary: summary({ pending: '0', inReview: '0' }) })],
    });
    expect(none.replace(/<[^>]+>/g, ' ')).toContain('Nothing pending');
  });
  it('the source has no Number() sign test on an amount string', () => {
    for (const f of ['payouts.tsx', 'earnings.tsx', 'invited.tsx']) {
      const src = readFileSync(path.join(process.cwd(), 'src/components/referrals', f), 'utf8');
      expect(src, f).not.toMatch(/Number\([^)]*\)\s*>\s*0/);
    }
  });
});

describe('verify3 truth#7 / runner#3 — referral controls reach 44 px on a phone', () => {
  it('negative control: the guard flags a 32 / 40 px button and accepts the fixed ones', () => {
    expect(smallTouchTargets('<a data-slot="button" class="inline-flex h-8 px-3">x</a>')).toHaveLength(1);
    expect(smallTouchTargets('<button data-slot="button" class="h-10 px-4">x</button>')).toHaveLength(1);
    expect(smallTouchTargets('<a data-slot="button" class="h-8 px-3 max-tablet:min-h-11">x</a>')).toEqual([]);
    expect(smallTouchTargets('<a data-slot="button" class="h-12 px-5">x</a>')).toEqual([]);
  });
  const pages: Record<string, string> = {
    overview: render(<ReferralOverviewPage />, { data: [[...referralKeys.overview], overview()] }),
    stats: render(<ReferralStatsPage />, { data: [[...referralKeys.stats('30d')], stats()] }),
    invited: render(<ReferralInvitedPage />, {
      data: [[...referralKeys.invited({ filter: 'all', q: '', page: 1, pageSize: 10 })], invited()],
    }),
    earnings: render(<ReferralEarningsPage />, { data: [[...referralKeys.earnings(1)], earnings()] }),
    payouts: render(<ReferralPayoutsPage />, { data: [[...referralKeys.payouts], payouts()] }),
    affiliates: render(<AffiliateProgramPage />, { auth: 'guest' }),
    blocked: render(
      <BlockedBanner eligibility={{ canRequest: false, blocked: { reason: 'cooling_off', endsAt: '2026-12-02T10:00:00.000Z' } }} />,
    ),
  };
  for (const [name, html] of Object.entries(pages)) {
    it(`${name}: no button under 44 px (max-tablet:min-h-11)`, () => {
      expect(smallTouchTargets(html)).toEqual([]);
    });
  }
  it('the invited filter chips, the period tabs and MAX are 44 px tall on a phone', () => {
    expect(pages.invited).toMatch(/data-slot="tabs-trigger"[^>]*class="[^"]*max-tablet:min-h-11/);
    expect(pages.stats).toMatch(/data-slot="tabs-trigger"[^>]*class="[^"]*max-tablet:min-h-11/);
    const open = render(<ReferralPayoutsPage />, {
      data: [[...referralKeys.payouts], payouts()],
    });
    expect(open).not.toMatch(/min-h-8 items-center rounded-sm bg-brand-tint/);
  });
});
