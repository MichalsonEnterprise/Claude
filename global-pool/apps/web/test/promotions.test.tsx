/**
 * Promotions (PROMO-01…05) — pure helpers + the rendered state matrix of every screen (guest / loading / empty /
 * claimable / claimed / blocked by a break or region / ended / held prize / welcome available · active · completed ·
 * forfeited · expired). DEMO credits only: no rendered state mentions USDT, promises a withdrawal or hints at a bypass,
 * every consent starts unticked and every amount carries DEMO.
 */
import type {
  DailyView,
  HubView,
  PromoBase,
  RakebackView,
  TournamentMeView,
  TournamentView,
  WelcomeView,
} from '@gp/shared/promotions';
import {
  PROMO_TERMS_VERSION,
  TOURNAMENT,
  WELCOME_OFFER,
  welcomeConsent,
} from '@gp/shared/promotions';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/promotions',
  useSearchParams: () => new URLSearchParams(),
}));

import { DailyRewardsPage } from '@/components/promotions/daily';
import {
  blockedCopy,
  claimErrorText,
  compactRemaining,
  fmt,
  fmtSigned,
  remaining,
  weekLabel,
  windowEndLabel,
} from '@/components/promotions/format';
import { PromotionsHubPage } from '@/components/promotions/hub';
import { RakebackPage } from '@/components/promotions/rakeback';
import { TournamentPage } from '@/components/promotions/tournament';
import { WelcomePage } from '@/components/promotions/welcome';
import { ApiRequestError } from '@/lib/api/client';
import { promoKeys } from '@/lib/api/promotions';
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

const OK = { canClaim: true, blocked: null } as const;
const BREAK = {
  canClaim: false,
  blocked: { reason: 'cooling_off', endsAt: '2026-12-02T10:00:00.000Z' },
} as const;
const base = (over: Partial<PromoBase> = {}): PromoBase => ({
  currency: 'DEMO',
  label: 'DEMO credits · no cash value',
  cashValue: false,
  isDemo: true,
  serverTime: '2026-12-01T09:00:00.000Z',
  termsVersion: PROMO_TERMS_VERSION,
  playBalance: '1000.00',
  eligibility: OK,
  ...over,
});

const mission = (
  key: string,
  title: string,
  status: 'in_progress' | 'ready' | 'claimed',
  value: string,
  target: string,
  reward: string,
  unit = 'rounds',
) => ({
  key,
  title,
  gameSlug: 'orbit-rush',
  gameName: 'Orbit Rush',
  metric: 'rounds' as const,
  unit: unit as 'rounds',
  reward,
  href: '/games/orbit-rush',
  progress: {
    value,
    target,
    percent: Math.floor((Number(value) / Number(target)) * 100),
    complete: Number(value) >= Number(target),
  },
  status,
  endsAt: '2026-12-07T00:00:00.000Z',
});

const calendar = (day: number, claimedToday: boolean): DailyView['daily']['calendar'] =>
  ['0.50', '0.75', '1.00', '1.50', '2.00', '3.00', '5.00'].map((amount, i) => {
    const n = i + 1;
    const status: 'claimed' | 'today' | 'locked' =
      n < day || (n === day && claimedToday) ? 'claimed' : n === day ? 'today' : 'locked';
    return { day: n, amount, status };
  });

const DEFAULT_MISSIONS = () => [
  mission(
    'twenty-one-hands-20',
    'Play 20 hands of Twenty-One',
    'ready',
    '20',
    '20',
    '1.00',
    'hands',
  ),
  mission(
    'orbit-rush-rounds-50',
    'Play 50 rounds of Orbit Rush',
    'in_progress',
    '25',
    '50',
    '2.00',
  ),
  mission(
    'pool-dice-wager-100',
    'Wager 100.00 DEMO credits on Pool Dice',
    'claimed',
    '100.00',
    '100.00',
    '1.50',
  ),
];

const daily = (
  over: {
    claimedToday?: boolean;
    eligibility?: PromoBase['eligibility'];
    missions?: ReturnType<typeof mission>[];
    recent?: DailyView['recent'];
  } = {},
): DailyView => ({
  ...base({ eligibility: over.eligibility ?? OK }),
  daily: {
    day: 4,
    amount: '1.50',
    claimedToday: over.claimedToday ?? false,
    claimable: !over.claimedToday && (over.eligibility ?? OK).canClaim,
    streakLength: 3,
    calendar: calendar(4, over.claimedToday ?? false),
    cycleTotal: '13.75',
    resetsAt: '2026-12-02T00:00:00.000Z',
    resetTimeUtc: '00:00',
  },
  missions: {
    weekStart: '2026-11-30',
    resetsAt: '2026-12-07T00:00:00.000Z',
    readyCount: (over.missions ?? DEFAULT_MISSIONS()).filter((m) => m.status === 'ready').length,
    items: over.missions ?? DEFAULT_MISSIONS(),
  },
  recent: over.recent ?? [
    {
      id: 'c1',
      kind: 'daily_reward',
      label: 'Daily reward · day 3',
      amount: '1.00',
      periodKey: '2026-11-30',
      createdAt: '2026-11-30T08:14:00.000Z',
    },
  ],
});

const week = (
  w: string,
  net: string,
  amount: string,
  status: 'accruing' | 'pending' | 'claimable' | 'claimed' | 'no_loss',
) => ({
  week: w,
  startsAt: `${w}T00:00:00.000Z`,
  endsAt: new Date(new Date(`${w}T00:00:00Z`).getTime() + 7 * 86_400_000).toISOString(),
  net,
  amount,
  claimableAt: new Date(new Date(`${w}T10:00:00Z`).getTime() + 7 * 86_400_000).toISOString(),
  status,
  claimedAt: status === 'claimed' ? '2026-11-16T10:05:00.000Z' : null,
});

const rakeback = (
  over: {
    claimable?: string;
    lines?: RakebackView['rakeback']['lines'];
    eligibility?: PromoBase['eligibility'];
  } = {},
): RakebackView => ({
  ...base({ eligibility: over.eligibility ?? OK }),
  rakeback: {
    sharePercent: '5',
    claimable: over.claimable ?? '3.42',
    since: '2026-11-24T09:12:00.000Z',
    lines: over.lines ?? [
      {
        slug: 'orbit-rush',
        name: 'Orbit Rush',
        wagered: '1284.00',
        edgePercent: '1.00',
        edgeAmount: '12.84',
      },
      {
        slug: 'pool-roulette',
        name: 'Pool Roulette',
        wagered: '1400.00',
        edgePercent: '2.70',
        edgeAmount: '37.80',
      },
    ],
    totalWagered: '2684.00',
    totalEdge: '50.64',
    lastClaim: { amount: '2.86', at: '2026-11-24T09:12:00.000Z' },
    canClaim: (over.eligibility ?? OK).canClaim && Number(over.claimable ?? '3.42') > 0,
  },
  cashback: {
    percent: '10',
    thisWeek: week('2026-11-30', '-86.40', '8.64', 'accruing'),
    weeks: [
      week('2026-11-30', '-86.40', '8.64', 'accruing'),
      week('2026-11-23', '-128.00', '12.80', 'claimable'),
      week('2026-11-16', '42.10', '0.00', 'no_loss'),
      week('2026-11-09', '-64.50', '6.45', 'claimed'),
    ],
    claimableTotal: '12.80',
    claimableCount: 1,
    older: { weeks: [], total: 0, totalAmount: '0.00', pageSize: 12, nextBefore: null },
    lastPaid: { amount: '6.45', at: '2026-11-16T10:05:00.000Z' },
  },
});

const tview = (
  over: { status?: 'live' | 'ended' | 'settled'; rows?: TournamentView['leaderboard'] } = {},
): TournamentView => ({
  serverTime: '2026-12-01T09:00:00.000Z',
  currency: 'DEMO',
  label: 'DEMO credits · no cash value',
  termsVersion: PROMO_TERMS_VERSION,
  tournament: {
    id: 't1',
    title: 'Orbit Rush Sprint',
    gameSlug: 'orbit-rush',
    gameName: 'Orbit Rush',
    week: '2026-11-30',
    startsAt: '2026-11-30T00:00:00.000Z',
    endsAt: '2026-12-07T00:00:00.000Z',
    status: over.status ?? 'live',
    prizePool: '2500.00',
    topPaid: 20,
    tiers: [
      { from: 1, to: 1, prize: '1000.00' },
      { from: 2, to: 2, prize: '500.00' },
      { from: 3, to: 3, prize: '250.00' },
      { from: 4, to: 10, prize: '75.00' },
      { from: 11, to: 20, prize: '22.50' },
    ],
    pointsRule: '1 point per 1.00 DEMO credit wagered on Orbit Rush',
    tieBreak: [...TOURNAMENT.tieBreak],
    settledAt: over.status === 'settled' ? '2026-12-07T00:01:00.000Z' : null,
    nextStartsAt: '2026-12-07T00:00:00.000Z',
    previousWeek: '2026-11-23',
  },
  leaderboard: over.rows ?? [
    {
      rank: 1,
      player: { name: '@orbit_77', hidden: false },
      handle: 'orbit_77',
      points: 9210,
      prize: '1000.00',
      isDemo: true,
    },
    {
      rank: 2,
      player: { name: 'Hidden player', hidden: true },
      handle: null,
      points: 8180,
      prize: '500.00',
      isDemo: false,
    },
    {
      rank: 3,
      player: { name: 'k****l', hidden: false },
      handle: null,
      points: 7405,
      prize: '250.00',
      isDemo: false,
    },
    {
      rank: 4,
      player: { name: 'm****s', hidden: false },
      handle: null,
      points: 6100,
      prize: '75.00',
      isDemo: false,
    },
  ],
  participants: (over.rows ?? [1, 2, 3, 4]).length,
  updatedAt: '2026-12-01T09:00:00.000Z',
});

const tme = (over: Partial<TournamentMeView> = {}): TournamentMeView => ({
  ...base(),
  week: '2026-11-30',
  rank: 3,
  points: 7405,
  prizeNow: '250.00',
  publicDisplay: false,
  toPass: {
    rank: 2,
    player: { name: 'Hidden player', hidden: true },
    handle: null,
    points: 8180,
    gap: 776,
  },
  toReachTier: { topRank: 2, prize: '500.00', gap: 776 },
  heldPrizes: { amount: '0.00', count: 0 },
  final: null,
  ...over,
});

const terms = (): WelcomeView['terms'] => ({
  bonus: '50.00',
  wageringMultiple: 30,
  wageringRequired: '1500.00',
  durationDays: 14,
  maxBet: '5.00',
  maxBetRule: WELCOME_OFFER.maxBetRule,
  contribution: { originals: 100, table: 10, globalPool: 0 },
  consentText: welcomeConsent(),
});

const grant = (over: Partial<NonNullable<WelcomeView['grant']>> = {}) => ({
  id: 'g1',
  bonusAmount: '50.00',
  creditedAt: '2026-12-01T00:05:00.000Z',
  expiresAt: '2026-12-15T23:59:59.000Z',
  closedAt: null,
  termsVersion: PROMO_TERMS_VERSION,
  maxBet: '5.00',
  releasedAmount: '0.00',
  ...over,
});

const welcome = (status: WelcomeView['status'], over: Partial<WelcomeView> = {}): WelcomeView => ({
  ...base(),
  status,
  terms: terms(),
  canOptIn: status === 'available',
  optInBlocked: null,
  bonusBalance: status === 'active' ? '50.00' : '0.00',
  grant:
    status === 'available'
      ? null
      : grant(
          status === 'completed'
            ? { releasedAmount: '50.00', closedAt: '2026-12-01T12:00:00.000Z' }
            : {},
        ),
  wagering:
    status === 'available'
      ? null
      : {
          required: '1500.00',
          wagered: status === 'completed' ? '1500.00' : '642.00',
          remaining: status === 'completed' ? '0.00' : '858.00',
          percent: status === 'completed' ? '100.0' : '42.8',
          complete: status === 'completed',
          releasePaused: false,
          releasePending: false,
          settledBets: 214,
        },
  activity:
    status === 'active'
      ? [
          {
            at: '2026-12-01T08:38:00.000Z',
            game: 'Orbit Rush',
            stake: '5.00',
            countsPercent: 100,
            toward: '5.00',
          },
        ]
      : [],
  timeline:
    status === 'available'
      ? []
      : [
          {
            at: '2026-12-01T00:05:00.000Z',
            label: 'Opted in',
            note: 'box ticked by you',
            tone: 'done',
          },
        ],
  ...over,
});

const hub = (over: Partial<HubView> = {}): HubView => ({
  ...base(),
  ready: {
    total: '4.92',
    items: [
      {
        kind: 'daily_reward',
        label: 'Daily reward — day 4 of 7',
        note: 'streak 3 days',
        amount: '1.50',
      },
      { kind: 'rakeback', label: 'Rakeback', note: '5%', amount: '3.42' },
    ],
  },
  daily: {
    day: 4,
    amount: '1.50',
    claimedToday: false,
    streakLength: 3,
    resetsAt: '2026-12-02T00:00:00.000Z',
  },
  missions: {
    readyCount: 1,
    items: [
      {
        key: 'a',
        title: 'Play 20 hands of Twenty-One',
        status: 'ready',
        value: '20',
        target: '20',
        percent: 100,
        unit: 'hands',
        reward: '1.00',
      },
    ],
  },
  rakeback: { claimable: '3.42' },
  cashback: { claimable: '0.00', weeks: 0, nextClaimableAt: '2026-12-07T10:00:00.000Z' },
  tournament: {
    title: 'Orbit Rush Sprint',
    endsAt: '2026-12-07T00:00:00.000Z',
    prizePool: '2500.00',
    rank: 14,
    points: 1284,
    prizeNow: '22.50',
  },
  welcome: {
    status: 'active',
    bonusBalance: '50.00',
    wageredPercent: '42.8',
    wagered: '642.00',
    required: '1500.00',
    expiresAt: '2026-12-15T23:59:59.000Z',
  },
  preferences: {
    leaderboardPublic: false,
    nameStyle: 'masked',
    managedAt: '/account/notifications',
    updatedAt: null,
  },
  ...over,
});

function render(
  ui: React.ReactElement,
  opts: { auth?: 'member' | 'guest' | 'loading'; data?: [readonly unknown[], unknown][] } = {},
): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  for (const [key, data] of opts.data ?? []) qc.setQueryData(key, data);
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={AUTH(opts.auth ?? 'member')}>{ui}</AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const noLeaks = (html: string) => {
  // the only USDT mention allowed is the denial "cannot be … exchanged for USDT or anything else"
  const text = html.replace('exchanged for USDT or anything else', '');
  expect(text).not.toMatch(/USDT/);
  expect(text).not.toMatch(/\bVPN\b|proxy|bypass/i);
  // never a promise to withdraw (a denial such as "never withdrawable" is fine)
  expect(text).not.toMatch(
    /(?<!never |not |cannot be )withdrawable|you can withdraw|withdraw your|withdrawals? (are|is) (open|available)/i,
  );
};

// ── helpers ────────────────────────────────────────────────────────────────────────────────────

describe('promotions format helpers', () => {
  it('formats DEMO amounts truncated to 2 decimals and signed deltas', () => {
    expect(fmt('1234.5')).toBe('1,234.50');
    expect(fmt('0.999')).toBe('0.99');
    expect(fmtSigned('-86.4')).toBe('−86.40');
    expect(fmtSigned('42.1')).toBe('+42.10');
  });

  it('week labels and inclusive window ends are UTC and human', () => {
    expect(weekLabel('2026-11-23')).toBe('23 – 29 Nov 2026');
    expect(weekLabel('2026-11-30')).toBe('30 Nov – 6 Dec 2026');
    expect(windowEndLabel('2026-11-30T00:00:00.000Z')).toBe('Sun 29 Nov 2026, 23:59 UTC');
  });

  it('countdown parts come from absolute times and never go negative', () => {
    const now = Date.parse('2026-12-01T09:00:00Z');
    expect(remaining('2026-12-02T00:00:00Z', now)).toMatchObject({
      days: 0,
      hours: 15,
      minutes: 0,
      done: false,
    });
    expect(compactRemaining('2026-12-02T00:00:00Z', now)).toBe('15 h 00 m');
    expect(compactRemaining('2026-12-07T00:00:00Z', now)).toBe('5 d 15 h');
    expect(remaining('2026-11-01T00:00:00Z', now)).toMatchObject({
      done: true,
      days: 0,
      seconds: 0,
    });
  });

  it('every blocked reason has plain copy, no bypass hint and no withdrawal promise', () => {
    for (const reason of [
      'cooling_off',
      'self_excluded',
      'region',
      'suspended',
      'gaming_blocked',
      'onboarding',
    ] as const) {
      const c = blockedCopy({ reason, endsAt: '2026-12-02T10:00:00.000Z' });
      expect(c.title.length).toBeGreaterThan(5);
      const text = `${c.title} ${c.body}`;
      expect(text).not.toMatch(/\bVPN\b|proxy|bypass|mirror/i);
      expect(text).not.toMatch(/withdraw/i);
    }
    expect(
      blockedCopy({ reason: 'cooling_off', endsAt: '2026-12-02T10:00:00.000Z' }),
    ).toMatchObject({ rgLinks: true, type: 'info' });
    expect(blockedCopy({ reason: 'region', endsAt: null })).toMatchObject({
      rgLinks: false,
      type: 'restricted',
    });
  });

  it('claim refusals are explained; a lost answer says it may have been applied', () => {
    const conflict = (reason: string) =>
      new ApiRequestError(409, '/x', 'm', 'CONFLICT', undefined, undefined, { reason });
    const already = claimErrorText(conflict('ALREADY_CLAIMED'));
    expect(already.unknown).toBe(false);
    expect(already.body).toContain('already claimed');
    expect(claimErrorText(conflict('NOTHING_TO_CLAIM')).body).toContain('nothing to claim');
    expect(
      claimErrorText(
        new ApiRequestError(403, '/x', 'm', 'SELF_EXCLUDED', undefined, undefined, undefined),
      ).title,
    ).toBe('Claims are paused');
    expect(
      claimErrorText(
        new ApiRequestError(451, '/x', 'm', 'GEO_RESTRICTED', undefined, undefined, undefined),
      ).body,
    ).not.toMatch(/VPN/i);
    expect(claimErrorText(new Error('network down')).unknown).toBe(true);
  });
});

// ── PROMO-02 ───────────────────────────────────────────────────────────────────────────────────

describe('PROMO-02 daily rewards & missions — states', () => {
  const page = (d: DailyView | undefined, auth: 'member' | 'guest' | 'loading' = 'member') =>
    render(<DailyRewardsPage />, { auth, data: d ? [[promoKeys.daily, d]] : [] });

  it('claimable: day 4 of 7, claim button enabled, reset time shown, missions with their status', () => {
    const html = page(daily());
    expect(html).toContain('Day 4 of 7');
    expect(html).toContain('Claim 1.50 DEMO credits');
    expect(html).not.toMatch(/data-testid="claim-daily"[^>]*disabled/);
    expect(html).toContain('Daily reset in');
    expect(html).toContain('(server time)');
    expect(html).toContain('Resets 00:00 UTC');
    expect(html).toContain('2 Dec 2026');
    expect(html).toContain('1 ready to claim');
    expect(html).toContain('20 / 20');
    expect(html).toContain('25 / 50');
    expect(html).toContain('Claim 1.00');
    expect(html).toContain('Continue');
    expect(html).toContain('Claimed');
    noLeaks(html);
  });

  it('claimed today: the claim buttons are disabled and say so', () => {
    const html = page(daily({ claimedToday: true }));
    expect(html).toContain('Already claimed today');
    expect(html).toMatch(
      /data-testid="claim-daily"[^>]*disabled|disabled[^>]*data-testid="claim-daily"/,
    );
    expect(html).toContain('Claimed today');
  });

  it('break active: the reason is shown, claims are paused and disabled (server refuses them too)', () => {
    const html = page(daily({ eligibility: BREAK }));
    expect(html).toContain('You are on a break');
    expect(html).toContain('Claims are paused');
    expect(html).toMatch(/disabled/);
    expect(html).toContain('/responsible-gaming');
    noLeaks(html);
  });

  it('empty recent rewards, loading skeleton and guest sign-in prompt', () => {
    expect(page(daily({ recent: [] }))).toContain('No rewards claimed yet');
    expect(page(undefined)).toContain('aria-busy="true"');
    const guest = page(undefined, 'guest');
    expect(guest).toContain('Sign in to claim your daily reward');
    expect(guest).toContain('7-day total 13.75 DEMO credits');
    expect(page(undefined, 'loading')).toContain('aria-busy="true"');
  });
});

// ── PROMO-03 ───────────────────────────────────────────────────────────────────────────────────

describe('PROMO-03 rakeback & cashback — states', () => {
  const page = (d: RakebackView | undefined, auth: 'member' | 'guest' = 'member') =>
    render(<RakebackPage />, { auth, data: d ? [[promoKeys.rakeback, d]] : [] });

  it('claimable: the calculation table, the published house edge, the claimable cashback week', () => {
    const html = page(rakeback());
    expect(html).toContain('Claim 3.42 DEMO');
    expect(html).toContain('How 3.42 DEMO was calculated');
    expect(html).toContain('2.70%');
    expect(html).toContain('Total house edge × 5%');
    expect(html).toContain('Claim 12.80');
    expect(html).toContain('No net loss');
    expect(html).toContain('Claimed 16 Nov 2026');
    expect(html).toContain('Don’t chase losses');
    noLeaks(html);
  });

  it('empty new period: nothing accrued, no claim button text promising money', () => {
    const html = page(rakeback({ claimable: '0.00', lines: [] }));
    expect(html).toContain('Nothing accrued yet');
    expect(html).toContain('Nothing to claim yet');
    expect(html).toContain('No settled bets in this period');
  });

  it('break active: claims are paused with the reason', () => {
    const html = page(rakeback({ eligibility: BREAK }));
    expect(html).toContain('You are on a break');
    expect(html).toContain('Claims are paused');
  });

  it('guest sees how it works (published rates) and a sign-in prompt', () => {
    const html = page(undefined, 'guest');
    expect(html).toContain('Sign in to see your rakeback and cashback');
    expect(html).toContain('Rakeback vs cashback');
  });
});

// ── PROMO-04 ───────────────────────────────────────────────────────────────────────────────────

describe('PROMO-04 weekly tournament — states', () => {
  const page = (
    v: TournamentView | undefined,
    me?: TournamentMeView,
    auth: 'member' | 'guest' = 'member',
  ) =>
    render(<TournamentPage />, {
      auth,
      data: [
        ...(v ? [[promoKeys.tournament(undefined), v] as [readonly unknown[], unknown]] : []),
        ...(me ? [[promoKeys.tournamentMe(undefined), me] as [readonly unknown[], unknown]] : []),
      ],
    });

  it('live: prize pool in DEMO credits, real end time, leaderboard shows only opted-in handles', () => {
    const html = page(tview(), tme());
    expect(html).toContain('2,500.00');
    expect(html).toContain('DEMO credits prize pool');
    expect(html).toContain('Ends Sun 6 Dec 2026, 23:59 UTC');
    expect(html).toContain('The countdown follows the real server end time.');
    expect(html).toContain('@orbit_77');
    // names come from the ONE community opt-in: masked, '@handle' or 'Hidden player' — never "Private player"
    expect(html).toContain('m****s');
    expect(html).toContain('Hidden player');
    expect(html).not.toContain('Private player');
    expect(html).toContain('(you)');
    // seeded fictional personas carry a DEMO tag on their row (isDemo from the API), real players do not
    expect(html).toMatch(
      /data-testid="lb-row-1"[\s\S]*?@orbit_77[\s\S]*?DEMO[\s\S]*?data-testid="lb-row-2"/,
    );
    expect(html).not.toMatch(/data-testid="lb-row-4"[^]*?DEMO<\/span>[^]*?<\/tr>/);
    // the switch is the single public-boards setting, with a link to where it lives
    expect(html).toContain('Show me on public boards');
    expect(html).not.toContain('Show my handle on public leaderboards');
    expect(html).toContain('href="/account/notifications#public-boards"');
    expect(html).not.toMatch(/aria-checked="true"/);
    expect(html).toContain('Next prize tier: top 2 pays 500.00 DEMO');
    expect(html).toContain('Prize tiers');
    noLeaks(html);
  });

  it('own row outside the visible leaderboard is appended; unranked player gets a hint', () => {
    const outside = page(
      tview(),
      tme({ rank: 31, points: 120, prizeNow: '0.00', toPass: null, toReachTier: null }),
    );
    expect(outside).toContain('data-testid="lb-row-you"');
    expect(outside).toContain('#31');
    const unranked = page(tview(), tme({ rank: null, points: 0, prizeNow: '0.00', toPass: null }));
    expect(unranked).toContain('You are not ranked yet');
  });

  it('empty leaderboard and the ended / settled states', () => {
    expect(page(tview({ rows: [] }), tme({ rank: null, points: 0 }))).toContain(
      'No ranked players yet',
    );
    const ended = page(
      tview({ status: 'settled' }),
      tme({ final: { rank: 3, points: 7405, prize: '250.00', paid: true } }),
    );
    // verify3 truth#5: `settled` means the RANKING is frozen, not that every prize is credited — only the player's own line says that
    expect(ended).toContain('Final · standings locked');
    expect(ended).toContain('Final standings were locked');
    expect(ended).toContain(
      'Prizes are credited to every player who can receive them; a prize held for a break, exclusion, hold or restricted region is claimed afterwards.',
    );
    expect(ended).not.toMatch(/prizes were credited|Final · prizes credited/);
    expect(ended).toContain('250.00 DEMO credits were added to your play balance');
    expect(ended).not.toContain('data-testid="tour-countdown"');
  });

  it('held prize (paid after a break): claim card; paused while the break is active', () => {
    const held = page(
      tview({ status: 'settled' }),
      tme({
        heldPrizes: { amount: '75.00', count: 1 },
        final: { rank: 4, points: 300, prize: '75.00', paid: false },
      }),
    );
    expect(held).toContain('data-testid="held-prizes"');
    expect(held).toContain('Claim 75.00 DEMO');
    const paused = page(
      tview({ status: 'settled' }),
      tme({ eligibility: BREAK, heldPrizes: { amount: '75.00', count: 1 } }),
    );
    expect(paused).toContain('Claims are paused');
  });

  it('guest: public board, sign-in prompt instead of a personal card', () => {
    const html = page(tview(), undefined, 'guest');
    expect(html).toContain('Sign in to see your rank');
    expect(html).toContain('@orbit_77');
    expect(page(undefined)).toContain('aria-busy="true"');
  });
});

// ── PROMO-05 ───────────────────────────────────────────────────────────────────────────────────

describe('PROMO-05 welcome offer & bonus — states', () => {
  const page = (w: WelcomeView | undefined, auth: 'member' | 'guest' = 'member') =>
    render(<WelcomePage />, { auth, data: w ? [[promoKeys.welcome, w]] : [] });

  it('offer: consent is UNTICKED and the opt-in button disabled; every key term sits next to the call to action', () => {
    const html = page(welcome('available'));
    expect(html).toMatch(/role="checkbox"[^>]*aria-checked="false"/);
    expect(html).not.toMatch(/aria-checked="true"/);
    expect(html).toMatch(
      /data-testid="welcome-opt-in"[^>]*disabled|disabled[^>]*data-testid="welcome-opt-in"/,
    );
    expect(html).toContain(welcomeConsent().slice(0, 40));
    expect(html).toContain('Unticked by default');
    expect(html).toContain(PROMO_TERMS_VERSION);
    expect(html).toContain('30× the bonus');
    expect(html).toContain('1,500.00 DEMO credits in settled bets');
    expect(html).toContain('Max opening bet with a bonus: 5.00');
    expect(html).toContain(WELCOME_OFFER.maxBetRule);
    expect(html).toContain('Forfeit or expiry');
    expect(html).toContain('Worked example');
    expect(html).toContain('Terms apply');
    noLeaks(html);
  });

  it('offer blocked by a break: the opt-in is refused up front with the reason', () => {
    const html = page(
      welcome('available', {
        canOptIn: false,
        optInBlocked: BREAK.blocked,
        eligibility: BREAK,
      }),
    );
    expect(html).toContain('You are on a break');
    expect(html).toContain('Opt-in is paused');
  });

  it('active: bonus balance shown apart from the play balance, wagering bar, expiry, forfeit stated up front', () => {
    const html = page(welcome('active'));
    expect(html).toContain('Wagering');
    expect(html).toContain('642.00');
    expect(html).toContain('42.8% complete');
    expect(html).toContain('858.00 DEMO to go');
    expect(html).toContain('Bonus balance');
    expect(html).toContain('Play balance');
    expect(html).toContain('Locked until wagering is met');
    expect(html).toContain('15 Dec 2026, 23:59 UTC');
    expect(html).toContain('Max opening bet while active: 5.00 DEMO');
    expect(html).toContain(WELCOME_OFFER.maxBetRule);
    expect(html).toContain('Forfeit bonus');
    expect(html).toContain('removes only the locked 50.00 DEMO bonus');
    expect(html).toContain('role="progressbar"');
    noLeaks(html);
  });

  it('active with the release paused by a break says so', () => {
    const w = welcome('active');
    const html = page({
      ...w,
      wagering: {
        ...w.wagering!,
        complete: true,
        releasePaused: true,
        remaining: '0.00',
        percent: '100.0',
      },
      eligibility: BREAK,
    });
    expect(html).toContain('the release is paused');
  });

  it('completed / forfeited / expired: closed states say only the bonus was affected', () => {
    const done = page(welcome('completed'));
    expect(done).toContain('Wagering complete');
    expect(done).toContain('50.00 DEMO credits moved to your play balance');
    expect(done).toContain('Keep it going');
    const forfeited = page(welcome('forfeited'));
    expect(forfeited).toContain('Bonus forfeited');
    expect(forfeited).toContain('your play balance was not changed');
    const expired = page(welcome('expired'));
    expect(expired).toContain('Bonus expired');
    expect(expired).toContain('The welcome offer can be taken once per player');
    for (const html of [done, forfeited, expired]) noLeaks(html);
  });

  it('guest reads the full key terms and is asked to sign in; loading shows a skeleton', () => {
    const html = page(undefined, 'guest');
    expect(html).toContain('Sign in to opt in');
    expect(html).toContain('Key terms');
    expect(html).not.toMatch(/aria-checked="true"/);
    expect(page(undefined)).toContain('aria-busy="true"');
  });

  it('the published offer is the one the API enforces (shared config)', () => {
    expect(WELCOME_OFFER.bonus).toBe('50.00');
    expect(welcomeConsent()).toContain('30×');
  });
});

// ── PROMO-01 ───────────────────────────────────────────────────────────────────────────────────

describe('PROMO-01 promotions hub — states', () => {
  const page = (h: HubView | undefined, auth: 'member' | 'guest' = 'member') =>
    render(<PromotionsHubPage />, { auth, data: h ? [[promoKeys.summary, h]] : [] });

  it('member: ready-to-claim total in DEMO credits, balances kept apart, every offer with Terms apply', () => {
    const html = page(hub());
    expect(html).toContain('4.92');
    expect(html).toContain('Claim in Rewards');
    expect(html).toContain('Your balances, kept apart');
    expect(html).toContain('Bonus balance');
    expect(html).toContain('#14');
    expect(html).toContain('Day 4');
    expect(html).toContain('Show me on public boards');
    expect(html).not.toContain('Private player');
    expect(html).toContain('href="/account/notifications#public-boards"');
    expect((html.match(/Terms apply/g) ?? []).length).toBeGreaterThanOrEqual(6);
    expect(html).toContain('id="welcome-offer"');
    expect(html).toContain('id="other-promotions"');
    noLeaks(html);
  });

  it('member with nothing to claim and a break', () => {
    const empty = page(
      hub({
        ready: { total: '0.00', items: [] },
        rakeback: { claimable: '0.00' },
        missions: { readyCount: 0, items: [] },
        welcome: {
          status: 'available',
          bonusBalance: '0.00',
          wageredPercent: null,
          wagered: null,
          required: null,
          expiresAt: null,
        },
      }),
    );
    expect(empty).toContain('Nothing to claim right now');
    expect(empty).toContain('Not claimed');
    const blocked = page(hub({ eligibility: BREAK }));
    expect(blocked).toContain('You are on a break');
    expect(blocked).toContain('Claims are paused');
  });

  it('guest: all offers with terms, a sign-in prompt, no personal figures', () => {
    const html = page(undefined, 'guest');
    expect(html).toContain('Sign in to see what you can claim');
    expect(html).toContain('All offers');
    expect(html).toContain('50.00 DEMO credits when you opt in');
    expect(html).toContain('opt-in, never pre-ticked');
    expect(html).not.toContain('#14');
    noLeaks(html);
    expect(page(undefined)).toContain('aria-busy="true"');
  });
});

// ── verify3 fx6: the RG strip, rakeback and hub controls reach 44 px; the chase warning no longer stretches ──────────────

const smallTouchTargets = (html: string): string[] =>
  [...html.matchAll(/<(?:a|button)\b[^>]*data-slot="(?:button|icon-button)"[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => {
      const cls = /class="([^"]*)"/.exec(tag)?.[1] ?? '';
      return /\b(?:h-8|h-9|h-10|size-8|size-9|size-10)\b/.test(cls) && !/(?:max-tablet:|^|\s)min-h-11\b/.test(cls);
    })
    .map((tag) => tag.slice(0, 140));

describe('verify3 truth#7 / runner#3 / runner#4 — promotions RG tools and the chase warning', () => {
  const rb = render(<RakebackPage />, { data: [[promoKeys.rakeback, rakeback()]] });
  it('"Set limits" / "Take a break" (the RG strip and the chase warning) are 44 px on a phone', () => {
    expect(smallTouchTargets(rb)).toEqual([]);
    for (const label of ['Set limits', 'Take a break']) {
      const tags = [...rb.matchAll(new RegExp(`<a[^>]*data-slot="button"[^>]*>(?:(?!</a>).)*${label}`, 'g'))].map((m) => m[0]);
      expect(tags.length, label).toBeGreaterThanOrEqual(2); // the chase warning AND the RG strip
      for (const t of tags) expect(t, label).toMatch(/max-tablet:min-h-11/);
    }
  });
  it('the other promotion pages have no sub-44 px button either', () => {
    for (const html of [
      render(<PromotionsHubPage />, { data: [[promoKeys.summary, hub()]] }),
      render(<DailyRewardsPage />, { data: [[promoKeys.daily, daily()]] }),
      render(<TournamentPage />, { data: [[promoKeys.tournament(undefined), tview()], [promoKeys.tournamentMe(undefined), tme()]] }),
    ])
      expect(smallTouchTargets(html)).toEqual([]);
  });
  it('runner#4: the row of the chase warning does not stretch its card to the height of its neighbour (laptop:items-start)', () => {
    expect(rb).toMatch(/class="grid [^"]*laptop:items-start[^"]*"[^>]*>(?:(?!<\/section>).)*?data-testid="chase-warning"/s);
  });
});
