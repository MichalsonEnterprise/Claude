/**
 * Wave-2 verification fixes (fx3): the stale promotion terms and the four surfaces that advertised the legacy offer,
 * the default-build "needs the API" state, Button asChild + disabled, scrollable dialog bodies, the break copy, hidden
 * Play CTAs, per-target idempotency keys, exact decimal maths, the older-cashback list and the honest labels.
 * Every block fails on the code before the fix (see the reports for the before / after of each).
 */
import {
  CASHBACK,
  DAILY_REWARD,
  MISSIONS,
  PROMO_PLACEHOLDER_NOTE,
  PROMO_TERMS_VERSION,
  TOURNAMENT,
  WELCOME_OFFER,
  welcomeConsent,
} from '@gp/shared/promotions';
import type {
  DailyView,
  HubView,
  PromoBase,
  RakebackView,
  TournamentMeView,
  TournamentView,
  WelcomeView,
} from '@gp/shared/promotions';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/promotions',
  useSearchParams: () => new URLSearchParams(),
}));

import { BrandPanel } from '@/components/auth/auth-ui';
import { mockGeoDecision } from '@/components/compliance/use-geo';
import { complianceKeys } from '@/lib/api/compliance';
import { CompactOffer } from '@/components/auth/auth-dialog';
import { WelcomeOfferCard } from '@/components/account/dashboard/sections';
import { BREAK_CLOCK_NOTE, WELCOME_BREAK_NOTE } from '@/components/promotions/break-copy';
import { PromoPage } from '@/components/promotions/parts';
import { PromotionsPage } from '@/components/legal/support-promotions';
import { DailyRewardsPage } from '@/components/promotions/daily';
import { blockedCopy, instantLabelUTC, showPlayCta } from '@/components/promotions/format';
import { PromotionsHubPage } from '@/components/promotions/hub';
import { RakebackPage } from '@/components/promotions/rakeback';
import { PROMO_TERMS_SECTIONS, promoTermsHref } from '@/components/promotions/terms-anchors';
import { TournamentPage } from '@/components/promotions/tournament';
import { WelcomePage } from '@/components/promotions/welcome';
import { welcomeOfferFacts } from '@/components/promotions/welcome-summary';
import {
  ApiOnly,
  NEEDS_API_PAGE_TEXT,
  NEEDS_API_PANEL_TEXT,
  NeedsApiState,
} from '@/components/states/api-only';
import { BalancePill } from '@/components/shell/shell-parts';
import { Button } from '@/components/ui/button';
import { DialogBody } from '@/components/ui/dialog';
import { SheetBody } from '@/components/ui/sheet';
import { isOverflowing, scrollRegionAttrs } from '@/components/ui/scroll-region';
import { ApiNetworkError, ApiRequestError } from '@/lib/api/client';
import { promoKeys, promotionsApi, useClaimMutation, useIntentKeys } from '@/lib/api/promotions';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

// ── fixtures (the same contracts as promotions.test.tsx) ──────────────────────────────────────────

type AuthKind = 'member' | 'guest' | 'onboarding';
const AUTH = (kind: AuthKind): AuthContextValue => ({
  mode: 'mock',
  status: kind === 'guest' ? 'guest' : 'member',
  user:
    kind === 'guest'
      ? null
      : ({ id: 'u1', handle: 'nova.k', displayName: null, initials: 'NK', isDemo: true } as never),
  profile:
    kind === 'guest'
      ? null
      : ({ handle: 'nova.k', onboardingRequired: kind === 'onboarding' } as never),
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
const SUSPENDED = {
  canClaim: false,
  blocked: { reason: 'suspended', endsAt: null },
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

const mission = (key: string, status: 'in_progress' | 'ready' | 'claimed') => ({
  key,
  title: `Mission ${key}`,
  gameSlug: 'orbit-rush',
  gameName: 'Orbit Rush',
  metric: 'rounds' as const,
  unit: 'rounds' as const,
  reward: '2.00',
  href: '/games/orbit-rush',
  progress: { value: '5', target: '50', percent: 10, complete: false },
  status,
  endsAt: '2026-12-07T00:00:00.000Z',
});

const daily = (eligibility: PromoBase['eligibility'] = OK): DailyView => ({
  ...base({ eligibility }),
  daily: {
    day: 4,
    amount: '1.50',
    claimedToday: false,
    claimable: eligibility.canClaim,
    streakLength: 3,
    calendar: DAILY_REWARD.streak.map((amount, i) => ({
      day: i + 1,
      amount,
      status:
        i + 1 < 4 ? ('claimed' as const) : i + 1 === 4 ? ('today' as const) : ('locked' as const),
    })),
    cycleTotal: DAILY_REWARD.cycleTotal,
    resetsAt: '2026-12-02T00:00:00.000Z',
    resetTimeUtc: '00:00',
  },
  missions: {
    weekStart: '2026-11-30',
    resetsAt: '2026-12-07T00:00:00.000Z',
    readyCount: 0,
    items: [mission('a', 'in_progress'), mission('b', 'in_progress')],
  },
  recent: [],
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
  older: RakebackView['cashback']['older'] = {
    weeks: [],
    total: 0,
    totalAmount: '0.00',
    pageSize: 12,
    nextBefore: null,
  },
): RakebackView => ({
  ...base(),
  rakeback: {
    sharePercent: '5',
    claimable: '3.42',
    since: '2026-11-24T09:12:00.000Z',
    lines: [
      {
        slug: 'orbit-rush',
        name: 'Orbit Rush',
        wagered: '1284.00',
        edgePercent: '1.00',
        edgeAmount: '12.84',
      },
    ],
    totalWagered: '1284.00',
    totalEdge: '12.84',
    lastClaim: null,
    canClaim: true,
  },
  cashback: {
    percent: '10',
    thisWeek: week('2026-11-30', '-86.40', '8.64', 'accruing'),
    weeks: [
      week('2026-11-30', '-86.40', '8.64', 'accruing'),
      week('2026-11-23', '-128.00', '12.80', 'claimable'),
      week('2026-11-16', '42.10', '0.00', 'no_loss'),
      week('2026-11-09', '-64.50', '6.45', 'pending'),
    ],
    claimableTotal: older.total > 0 ? '57.80' : '12.80',
    claimableCount: 1 + older.total,
    older,
    lastPaid: null,
  },
});

const tview = (): TournamentView => ({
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
    status: 'live',
    prizePool: TOURNAMENT.prizePool,
    topPaid: TOURNAMENT.topPaid,
    tiers: TOURNAMENT.prizeTiers.map((t) => ({ ...t })),
    pointsRule: '1 point per 1.00 DEMO credit wagered on Orbit Rush',
    tieBreak: [...TOURNAMENT.tieBreak],
    settledAt: null,
    nextStartsAt: '2026-12-07T00:00:00.000Z',
    previousWeek: '2026-11-23',
  },
  leaderboard: [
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
  ],
  participants: 2,
  updatedAt: '2026-12-01T09:00:00.000Z',
});

const tme = (eligibility: PromoBase['eligibility'] = OK): TournamentMeView => ({
  ...base({ eligibility }),
  week: '2026-11-30',
  rank: null,
  points: 0,
  prizeNow: '0.00',
  publicDisplay: false,
  toPass: null,
  toReachTier: null,
  heldPrizes: { amount: '0.00', count: 0 },
  final: null,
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

const welcomeActive = (
  eligibility: PromoBase['eligibility'] = OK,
  wagering: Partial<NonNullable<WelcomeView['wagering']>> = {},
): WelcomeView => ({
  ...base({ eligibility }),
  status: 'active',
  terms: terms(),
  canOptIn: false,
  optInBlocked: null,
  bonusBalance: '50.00',
  grant: {
    id: 'g1',
    bonusAmount: '50.00',
    creditedAt: '2026-12-01T00:05:00.000Z',
    expiresAt: '2026-12-15T23:59:59.000Z',
    closedAt: null,
    termsVersion: PROMO_TERMS_VERSION,
    maxBet: '5.00',
    releasedAmount: '0.00',
  },
  wagering: {
    required: '1500.00',
    wagered: '642.00',
    remaining: '858.00',
    percent: '42.8',
    complete: false,
    releasePaused: false,
    releasePending: false,
    settledBets: 14,
    ...wagering,
  },
  activity: [],
  timeline: [],
});

const hub = (eligibility: PromoBase['eligibility'] = OK): HubView => ({
  ...base({ eligibility }),
  ready: { total: '0.00', items: [] },
  daily: {
    day: 4,
    amount: '1.50',
    claimedToday: true,
    streakLength: 3,
    resetsAt: '2026-12-02T00:00:00.000Z',
  },
  missions: { readyCount: 0, items: [] },
  rakeback: { claimable: '0.00' },
  cashback: { claimable: '57.80', weeks: 3, nextClaimableAt: '2026-12-07T10:00:00.000Z' },
  tournament: {
    title: 'Orbit Rush Sprint',
    endsAt: '2026-12-07T00:00:00.000Z',
    prizePool: TOURNAMENT.prizePool,
    rank: null,
    points: 0,
    prizeNow: '0.00',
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
});

function render(
  ui: React.ReactElement,
  opts: { auth?: AuthKind; data?: [readonly unknown[], unknown][] } = {},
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
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const ORBIT_LINK = 'href="/games/orbit-rush"';

// ── truth#0 + runner#1: the terms page and the four surfaces ──────────────────────────────────────

describe('/promotions/terms is the real, version-stamped terms of every active promotion', () => {
  const html = renderToStaticMarkup(<PromotionsPage />);
  const plain = text(html);

  it('leads with the DEMO-credits headline and the terms version', () => {
    expect(plain).toContain('DEMO credits · no cash value · never bought, withdrawn or converted');
    expect(plain).toContain(PROMO_TERMS_VERSION);
    expect(plain).toContain(PROMO_PLACEHOLDER_NOTE);
  });

  it('prints the published welcome terms (50.00, 30× = 1,500.00, 14 days, 5.00, contribution) and the consent text', () => {
    expect(plain).toContain('50.00 DEMO');
    expect(plain).toContain('30× wagering = 1,500.00 DEMO credits');
    expect(plain).toContain('14 days');
    expect(plain).toContain('Maximum opening bet 5.00');
    expect(plain).toContain('Originals 100%');
    expect(plain).toContain('table games (Pool Roulette, Twenty-One) 10%');
    expect(plain).toContain('Global Pool entries 0%');
    expect(plain).toContain(WELCOME_OFFER.maxBetRule);
    expect(plain).toContain(welcomeConsent());
  });

  it('covers the daily streak, the missions, rakeback, cashback and the tournament from the shared constants', () => {
    expect(plain).toContain(DAILY_REWARD.streak.map((a, i) => `day ${i + 1}: ${a}`).join(' · '));
    expect(plain).toContain('13.75');
    for (const m of MISSIONS) expect(plain).toContain(m.title);
    expect(plain).toContain('5% of the published house edge');
    expect(plain).toContain(
      'accrues on every settled bet and is credited to your play balance when you claim',
    );
    expect(plain).toContain('10% of your net DEMO losses');
    expect(plain).toContain(`${CASHBACK.claimableHourUtc}:00 UTC`);
    expect(plain).toContain('never expires');
    expect(plain).toContain('2,500.00');
    for (const rule of TOURNAMENT.tieBreak) expect(plain).toContain(rule);
    expect(plain).toContain('Tied prizes are not split');
  });

  it('says the truth about a break: the clocks keep running', () => {
    expect(plain).toContain(BREAK_CLOCK_NOTE);
    expect(plain).toContain('A missed UTC day restarts the streak at day 1');
    expect(plain).toContain('a bonus that is not finished by its expiry time still expires');
  });

  it('contains no USDT, no deposit-match and no "not active in this build"', () => {
    expect(plain).not.toMatch(/USDT/);
    expect(plain).not.toMatch(
      /100% (up to|match)|up to 500|Minimum deposit|first deposit|deposit match/i,
    );
    expect(plain).not.toMatch(
      /not active in this build|shown for review only|no bonus funds are credited/i,
    );
    expect(plain).toContain('Opt-in only, never pre-ticked, and no deposit');
  });

  it('every section has an anchor id and every promotion link targets a real section (truth#15)', () => {
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    for (const id of Object.values(PROMO_TERMS_SECTIONS)) expect(ids, id).toContain(id);
    const pages = [
      render(<PromotionsHubPage />, { auth: 'guest' }),
      render(<DailyRewardsPage />, { auth: 'guest' }),
      render(<RakebackPage />, { auth: 'guest' }),
      render(<WelcomePage />, { auth: 'guest' }),
      render(<TournamentPage />, {
        auth: 'guest',
        data: [[promoKeys.tournament(undefined), tview()]],
      }),
    ].join('');
    const anchors = new Set(
      [...pages.matchAll(/href="\/promotions\/terms#([^"]+)"/g)].map((m) => m[1]),
    );
    expect(anchors.size).toBeGreaterThanOrEqual(5);
    for (const a of anchors)
      expect(Object.values(PROMO_TERMS_SECTIONS) as string[], a).toContain(a);
    expect(promoTermsHref('welcome')).toBe('/promotions/terms#welcome-offer');
    expect(promoTermsHref()).toBe('/promotions/terms');
  });
});

/** verify3 truth#9: the auth surfaces show the offer only after the location check has answered "permitted". */
const withPermittedGeo = (ui: React.ReactElement) => {
  const qc = new QueryClient();
  qc.setQueryData(complianceKeys.location(null), mockGeoDecision(null));
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};

describe('the four surfaces show the published DEMO welcome terms, never "100% up to 500 USDT"', () => {
  const f = welcomeOfferFacts();
  const surfaces: [string, string][] = [
    ['sign-up / sign-in side panel', withPermittedGeo(<BrandPanel />)],
    ['sign-in dialog compact offer', withPermittedGeo(<CompactOffer />)],
    ['dashboard welcome card', renderToStaticMarkup(<WelcomeOfferCard demo />)],
  ];
  for (const [name, html] of surfaces) {
    it(name, () => {
      // the brand art below the offer prints a Global Pool entry ticket ("Entry 10.00 USDT"): only the offer is checked
      const plain = text(html).split('Entry 10.00')[0]!;
      expect(plain).not.toMatch(/USDT|up to 500|100% (up to|match)|first deposit|Min\. deposit/i);
      expect(plain).toContain('50.00 DEMO');
      expect(html).toContain(f.termsHref); // Terms apply → the welcome section of the terms
    });
  }
  it('the side panel and the dashboard card print the full published terms', () => {
    for (const html of [surfaces[0]![1], surfaces[2]![1]]) {
      const plain = text(html);
      expect(plain).toContain('30× wagering = 1,500.00 DEMO credits');
      expect(plain).toContain('14 days to complete');
      expect(plain).toContain('max opening bet 5.00');
      expect(plain).toContain('Originals 100% · table games 10% · Global Pool 0%');
      expect(plain).toContain(PROMO_TERMS_VERSION);
      expect(plain).toContain('opt-in');
      expect(plain).toContain('No deposit');
    }
    expect(surfaces[2]![1]).toContain('href="/promotions/welcome"');
  });
});

// ── runner#2: default build, no API ───────────────────────────────────────────────────────────────

describe('<ApiOnly> (default build without the API)', () => {
  const Probe = vi.fn(() => <p>live page</p>);
  const wrap = (ui: React.ReactElement, auth: AuthKind = 'guest') =>
    renderToStaticMarkup(<AuthContext.Provider value={AUTH(auth)}>{ui}</AuthContext.Provider>);

  it('renders the honest state and never mounts the page (so it can never send a request)', () => {
    Probe.mockClear();
    const html = wrap(
      <ApiOnly title="Weekly tournament" available={false}>
        <Probe />
      </ApiOnly>,
    );
    expect(Probe).not.toHaveBeenCalled();
    expect(text(html)).toContain(NEEDS_API_PAGE_TEXT);
    expect(html).toContain('<h1');
    expect(text(html)).toContain('Weekly tournament');
    expect(html).toContain('data-testid="needs-api"');
    expect(html).toContain('Open the full DEMO environment');
    expect(html).toContain('href="https://global-pool.vercel.app"');
    expect(html).toContain('https://api-production-bf1f910a.up.railway.app/docs');
    // the misleading offline diagnosis is gone: nothing about the connection
    expect(text(html)).not.toMatch(/offline|check your internet|couldn.t reach/i);
  });

  it('with the API nothing changes: the page renders', () => {
    Probe.mockClear();
    const html = wrap(
      <ApiOnly available>
        <Probe />
      </ApiOnly>,
    );
    expect(Probe).toHaveBeenCalledTimes(1);
    expect(html).toContain('live page');
    expect(html).not.toContain('needs-api');
  });

  it('a page with a static guest view keeps it for guests; a signed-in member gets the state', () => {
    Probe.mockClear();
    const guest = wrap(
      <ApiOnly guests="static" available={false}>
        <Probe />
      </ApiOnly>,
      'guest',
    );
    expect(guest).toContain('live page');
    Probe.mockClear();
    const member = wrap(
      <ApiOnly guests="static" available={false}>
        <Probe />
      </ApiOnly>,
      'member',
    );
    expect(Probe).not.toHaveBeenCalled();
    expect(member).toContain('data-testid="needs-api"');
  });

  it('a live panel of a mostly static page uses the panel variant: no H1, its own words', () => {
    const html = renderToStaticMarkup(
      <NeedsApiState variant="panel" what="the live status panel" />,
    );
    expect(html).not.toContain('<h1');
    expect(text(html)).toContain(NEEDS_API_PANEL_TEXT);
    expect(text(html)).toContain('The live status panel needs the GLOBAL POOL API');
  });

  it('the default test build is a mock build: the data source decides when `available` is not given', () => {
    Probe.mockClear();
    const html = wrap(
      <ApiOnly title="Winners Hall">
        <Probe />
      </ApiOnly>,
    );
    expect(Probe).not.toHaveBeenCalled();
    expect(html).toContain('data-testid="needs-api"');
  });
});

// ── truth#6: Button asChild + disabled ────────────────────────────────────────────────────────────

describe('Button asChild + disabled is really disabled (verify2 truth#6)', () => {
  it('renders aria-disabled, tabindex -1 and pointer-events none for a disabled link', () => {
    const html = renderToStaticMarkup(
      <Button asChild disabled>
        <a href="/target">Play Orbit Rush</a>
      </Button>,
    );
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('data-disabled');
    expect(html).toContain('pointer-events-none');
  });

  it('an enabled link is unchanged (no aria-disabled, no tabindex)', () => {
    const html = renderToStaticMarkup(
      <Button asChild>
        <a href="/target">Play Orbit Rush</a>
      </Button>,
    );
    expect(html).not.toMatch(/ aria-disabled="/);
    expect(html).not.toMatch(/ tabindex="/);
    expect(html).not.toContain('data-disabled');
  });

  it('activation of a disabled link is cancelled before it can navigate', () => {
    const el = Button({
      asChild: true,
      disabled: true,
      children: <a href="/x">Go</a>,
    }) as React.ReactElement<{ onClick: (e: unknown) => void }>;
    const e = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    el.props.onClick(e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(e.stopPropagation).toHaveBeenCalled();
  });

  it('icons keep working on a disabled link', () => {
    const html = renderToStaticMarkup(
      <Button asChild disabled leadingIcon={<svg data-testid="i" />}>
        <a href="/x">Go</a>
      </Button>,
    );
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('data-testid="i"');
  });

  it('a normal disabled button keeps the disabled attribute', () => {
    expect(renderToStaticMarkup(<Button disabled>Claim</Button>)).toMatch(/<button[^>]*disabled/);
  });
});

// ── truth#19: scrollable dialog / sheet bodies ────────────────────────────────────────────────────

describe('scrollable dialog and sheet bodies are keyboard-reachable (verify2 truth#19)', () => {
  it('an overflowing body becomes a labelled, focusable region; a body that fits stays plain', () => {
    expect(scrollRegionAttrs(true, { label: 'Welcome offer key terms' })).toEqual({
      tabIndex: 0,
      role: 'region',
      'aria-label': 'Welcome offer key terms',
      'aria-labelledby': undefined,
    });
    expect(scrollRegionAttrs(true, {})['aria-label']).toBe('Scrollable content');
    expect(scrollRegionAttrs(true, { labelledBy: 'title' })).toMatchObject({
      'aria-labelledby': 'title',
      'aria-label': undefined,
    });
    expect(scrollRegionAttrs(false, { label: 'x' })).toEqual({});
    expect(isOverflowing({ scrollHeight: 400, clientHeight: 300 })).toBe(true);
    expect(isOverflowing({ scrollHeight: 300, clientHeight: 300 })).toBe(false);
    expect(isOverflowing({ scrollHeight: 301, clientHeight: 300 })).toBe(false); // sub-pixel slack
  });

  it('the bodies render as before until a browser measures them (no tab stop without overflow)', () => {
    const d = renderToStaticMarkup(<DialogBody aria-label="Terms">text</DialogBody>);
    const s = renderToStaticMarkup(<SheetBody aria-label="Filters">text</SheetBody>);
    for (const html of [d, s]) {
      expect(html).not.toContain('tabindex');
      expect(html).not.toContain('role="region"');
      expect(html).toContain('overflow-y-auto');
    }
  });
});

// ── truth#3 / truth#24: break copy and dead-end support links ─────────────────────────────────────

describe('the break notice tells the truth and never sends a player to an unread inbox', () => {
  const at = '2026-12-02T10:00:00.000Z';
  it('no "Nothing is lost"; the clocks that keep running are named', () => {
    for (const reason of ['cooling_off', 'self_excluded'] as const) {
      const c = blockedCopy({ reason, endsAt: at });
      expect(c.body).not.toContain('Nothing is lost');
      expect(c.body).not.toContain('streak rules, history and balances stay as they are');
      expect(c.body).toContain(BREAK_CLOCK_NOTE);
    }
    expect(blockedCopy({ reason: 'cooling_off', endsAt: at }).body).toContain(
      'Your balances and history are not changed.',
    );
  });

  it('suspended / hold / region name the real next step, not "Contact support"', () => {
    for (const reason of ['suspended', 'gaming_blocked', 'region'] as const) {
      const c = blockedCopy({ reason, endsAt: null });
      expect(JSON.stringify(c)).not.toMatch(/Contact support/i);
      expect(c.action?.href).toMatch(/^\/(restricted|legal)\//);
    }
    expect(blockedCopy({ reason: 'suspended', endsAt: null }).body).toContain(
      'nobody answers support messages',
    );
  });

  it('the welcome key terms and the daily how-to say the same', () => {
    const w = render(<WelcomePage />, { auth: 'guest' });
    expect(text(w)).toContain(WELCOME_BREAK_NOTE);
    const d = render(<DailyRewardsPage />, { data: [[promoKeys.daily, daily()]] });
    expect(text(d)).toContain('also during a break or self-exclusion');
  });
});

// ── truth#6: Play / Continue / Play Originals hidden when claims are closed ───────────────────────

describe('Play CTAs are hidden (not disabled) while claims are closed (verify2 truth#6)', () => {
  it('showPlayCta needs a server answer that says claims are open', () => {
    expect(showPlayCta(OK)).toBe(true);
    expect(showPlayCta(BREAK)).toBe(false);
    expect(showPlayCta(SUSPENDED)).toBe(false);
    expect(showPlayCta(undefined)).toBe(false);
    expect(showPlayCta(null)).toBe(false);
  });

  const tournament = (me: TournamentMeView | undefined, auth: AuthKind = 'member') =>
    render(<TournamentPage />, {
      auth,
      data: [
        [promoKeys.tournament(undefined), tview()],
        ...(me ? [[promoKeys.tournamentMe(undefined), me] as [readonly unknown[], unknown]] : []),
      ],
    });

  it('tournament: hero, empty state and YouCard offer Play only to an open member (or a guest)', () => {
    expect(tournament(tme(OK))).toContain(ORBIT_LINK);
    expect(tournament(undefined, 'guest')).toContain(ORBIT_LINK); // guests: the geo / 18+ gates cover the page
    for (const eligibility of [BREAK, SUSPENDED]) {
      const html = tournament(tme(eligibility));
      expect(html).not.toContain(ORBIT_LINK);
      expect(html).not.toContain('Play Orbit Rush');
    }
    // the member's status has not answered yet → no Play CTA either
    expect(tournament(undefined, 'member')).not.toContain(ORBIT_LINK);
  });

  it('tournament: the blocked member gets a BlockedNotice that explains why', () => {
    const html = tournament(tme(BREAK));
    expect(html).toContain('data-testid="promo-blocked"');
    expect(text(html)).toContain('You are on a break');
    expect(text(html)).toContain(BREAK_CLOCK_NOTE);
    expect(tournament(tme(SUSPENDED))).toContain('Promotions are paused on your account');
  });

  it('hub tournament band: Play Orbit Rush only while claims are open', () => {
    const ok = render(<PromotionsHubPage />, { data: [[promoKeys.summary, hub(OK)]] });
    const blocked = render(<PromotionsHubPage />, { data: [[promoKeys.summary, hub(BREAK)]] });
    expect(ok).toContain('Play Orbit Rush');
    expect(blocked).not.toContain('Play Orbit Rush');
    expect(blocked).not.toContain(ORBIT_LINK);
  });

  it('missions: "Continue" is replaced by a plain "Paused" while claims are closed', () => {
    const ok = render(<DailyRewardsPage />, { data: [[promoKeys.daily, daily(OK)]] });
    const blocked = render(<DailyRewardsPage />, { data: [[promoKeys.daily, daily(BREAK)]] });
    expect(ok).toContain('Continue');
    expect(blocked).not.toContain('Continue');
    expect(blocked).not.toContain(ORBIT_LINK);
    expect(blocked).toContain('data-testid="mission-paused"');
  });

  it('welcome: Play Originals only while claims are open', () => {
    const ok = render(<WelcomePage />, { data: [[promoKeys.welcome, welcomeActive(OK)]] });
    const blocked = render(<WelcomePage />, { data: [[promoKeys.welcome, welcomeActive(BREAK)]] });
    expect(ok).toContain('Play Originals');
    expect(blocked).not.toContain('Play Originals');
  });
});

// ── truth#10 / #11 / #22 / welcome states ────────────────────────────────────────────────────────

describe('welcome and rakeback copy is true and derived from the published terms', () => {
  const active = render(<WelcomePage />, { data: [[promoKeys.welcome, welcomeActive()]] });
  it('truth#10: no second spendable balance is implied', () => {
    expect(active).not.toContain('Never mixed with the bonus');
    expect(text(active)).toContain('Every bet is placed from this balance.');
    expect(text(active)).toContain('The locked bonus is never spent');
  });

  it('shows the max OPENING bet with the extra-stake rule next to the cap', () => {
    expect(text(active)).toContain('Max opening bet while active: 5.00 DEMO');
    expect(text(active)).toContain(WELCOME_OFFER.maxBetRule);
  });

  it('complete wagering: "being released" vs "paused" (fx2 releasePending / releasePaused)', () => {
    const pending = render(<WelcomePage />, {
      data: [[promoKeys.welcome, welcomeActive(OK, { complete: true, releasePending: true })]],
    });
    expect(pending).toContain('data-testid="release-pending"');
    expect(text(pending)).toContain('within about a minute');
    const paused = render(<WelcomePage />, {
      data: [[promoKeys.welcome, welcomeActive(BREAK, { complete: true, releasePaused: true })]],
    });
    expect(paused).toContain('data-testid="release-paused"');
    expect(paused).not.toContain('data-testid="release-pending"');
  });

  it('truth#22: the worked example and the contribution card are derived (10.00 → 1.00 / 10.00)', () => {
    const offer = render(<WelcomePage />, {
      data: [
        [
          promoKeys.welcome,
          { ...welcomeActive(), status: 'available', grant: null, wagering: null, canOptIn: true },
        ],
      ],
    });
    expect(text(offer)).toContain('Worked example');
    expect(text(offer)).toContain('10.00 bet counts 1.00');
    expect(text(offer)).toContain('10.00 bet counts 10.00');
    expect(text(active)).toContain('a 10.00 DEMO hand of Twenty-One counts 1.00');
  });

  it('truth#11: rakeback ACCRUES per settled bet and is credited when claimed', () => {
    const r = render(<RakebackPage />, { data: [[promoKeys.rakeback, rakeback()]] });
    const h = render(<PromotionsHubPage />, { auth: 'guest' });
    for (const html of [r, h])
      expect(html).not.toMatch(/Credited per settled bet|credited as\s+bets settle/);
    expect(text(h)).toContain('Accrues on every settled bet');
    expect(text(r)).toContain('accrues on every settled bet');
    expect(text(r)).toContain('credited to your play balance when you claim');
  });

  it('truth#22: the daily mission reset time is printed once, as one instant', () => {
    const d = render(<DailyRewardsPage />, { data: [[promoKeys.daily, daily()]] });
    expect(text(d)).toContain('Missions reset Mon 7 Dec 2026, 00:00 UTC');
    expect(text(d)).not.toContain('23:59 UTC (Mon 00:00 UTC)');
    expect(instantLabelUTC('2026-12-07T00:00:00.000Z')).toBe('Mon 7 Dec 2026, 00:00 UTC');
  });
});

// ── truth#9 / privacy#9: one setting, one label ──────────────────────────────────────────────────

describe('the promotions switch is the single public-boards setting (verify2 truth#9)', () => {
  it('hub: relabelled, explained, linked to Account → Notifications → Public boards, "Hidden player" only', () => {
    const html = render(<PromotionsHubPage />, { data: [[promoKeys.summary, hub()]] });
    expect(text(html)).toContain('Show me on public boards');
    // verify3 privacy#1: the ONE setting names the player on every public surface, so the help lists every one of them
    expect(text(html)).toContain(
      'One setting for the Winners Hall, the leaderboards, the tournament table, Global Pool round, draw and feed pages and the Orbit Rush live bets',
    );
    expect(text(html)).toContain('Hidden player');
    expect(html).toContain('href="/account/notifications#public-boards"');
    expect(html).not.toMatch(/Private player|Show my handle/);
  });
});

// ── truth#13: one idempotency key per target ─────────────────────────────────────────────────────

describe('idempotency keys are kept per target (verify2 truth#13)', () => {
  function capture<T>(use: () => T): T {
    let out!: T;
    function Probe() {
      out = use();
      return null;
    }
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <Probe />
      </QueryClientProvider>,
    );
    return out;
  }

  it('useIntentKeys: one stable key per target, renewed on its own', () => {
    const keys = capture(() => useIntentKeys());
    const a = keys.current('mission-a');
    const b = keys.current('mission-b');
    expect(a).not.toBe(b);
    expect(keys.current('mission-a')).toBe(a);
    keys.renew('mission-a');
    expect(keys.current('mission-a')).not.toBe(a);
    expect(keys.current('mission-b')).toBe(b);
  });

  it('a lost answer for mission A, then mission B: two DIFFERENT keys; A retried keeps its own key', async () => {
    const seen: [string, string][] = [];
    const lost = new ApiNetworkError('/promotions/missions/claim');
    const m = capture(() =>
      useClaimMutation(
        ({ key }: { key: string }, idem) => {
          seen.push([key, idem]);
          return Promise.reject(lost);
        },
        ({ key }) => key,
      ),
    );
    await m.mutateAsync({ key: 'A' }).catch(() => undefined);
    await m.mutateAsync({ key: 'B' }).catch(() => undefined);
    await m.mutateAsync({ key: 'A' }).catch(() => undefined); // the unanswered attempt is retried with ITS key
    expect(seen.map(([k]) => k)).toEqual(['A', 'B', 'A']);
    expect(seen[0]![1]).not.toBe(seen[1]![1]);
    expect(seen[2]![1]).toBe(seen[0]![1]);
  });

  it('a definite refusal renews only that target (a new intent), a success too', async () => {
    const seen: [string, string][] = [];
    const m = capture(() =>
      useClaimMutation(
        ({ week }: { week: string }, idem) => {
          seen.push([week, idem]);
          return Promise.reject(
            new ApiRequestError(409, '/x', 'm', 'CONFLICT', undefined, undefined, {
              reason: 'ALREADY_CLAIMED',
            }),
          );
        },
        ({ week }) => week,
      ),
    );
    await m.mutateAsync({ week: '2026-11-23' }).catch(() => undefined);
    await m.mutateAsync({ week: '2026-11-23' }).catch(() => undefined);
    expect(seen[0]![1]).not.toBe(seen[1]![1]);
  });

  it('the cashback and mission hooks of the pages are wired per target', () => {
    const fn = promotionsApi.claimCashback;
    expect(typeof fn).toBe('function');
    // the page source keys the hook by week / mission key
    const src = readFileSync(
      path.resolve(import.meta.dirname, '../src/components/promotions/rakeback.tsx'),
      'utf8',
    );
    expect(src).toMatch(/\(\{ week \}\) => week/);
    const daily = readFileSync(
      path.resolve(import.meta.dirname, '../src/components/promotions/daily.tsx'),
      'utf8',
    );
    expect(daily).toMatch(/\(\{ key: missionKey \}\) => missionKey/);
  });
});

// ── runner#9 / truth#16: exact decimal maths ─────────────────────────────────────────────────────

describe('prize-tier totals use exact decimal arithmetic (verify2 runner#9)', () => {
  it('7 × 75.00 = 525.00 and 10 × 22.50 = 225.00, and a tier that floats would get wrong', () => {
    const view = tview();
    view.tournament.tiers = [
      { from: 1, to: 1, prize: '1000.00' },
      { from: 4, to: 10, prize: '75.00' },
      { from: 11, to: 20, prize: '22.50' },
      // 0.1 × 3 = 0.30000000000000004 as a float
      { from: 21, to: 23, prize: '0.10' },
    ];
    const html = render(<TournamentPage />, {
      auth: 'guest',
      data: [[promoKeys.tournament(undefined), view]],
    });
    expect(text(html)).toContain('525.00 DEMO');
    expect(text(html)).toContain('225.00 DEMO');
    expect(text(html)).toContain('0.30 DEMO');
    const src = readFileSync(
      path.resolve(import.meta.dirname, '../src/components/promotions/tournament.tsx'),
      'utf8',
    );
    expect(src).not.toMatch(/Number\(x\.prize\)|Number\(.*prize.*\)\s*\*/);
  });
});

// ── older cashback weeks (fx2 hand-off) ──────────────────────────────────────────────────────────

describe('cashback never expires: older claimable weeks are listed, totalled and paged', () => {
  const older = {
    weeks: [
      week('2026-10-26', '-300.00', '30.00', 'claimable'),
      week('2026-10-19', '-150.00', '15.00', 'claimable'),
    ],
    total: 4,
    totalAmount: '95.00',
    pageSize: 2,
    nextBefore: '2026-10-19',
  };
  const html = render(<RakebackPage />, { data: [[promoKeys.rakeback, rakeback(older)]] });
  it('lists the older weeks with a claim each, the total and a "Show older weeks" control', () => {
    expect(html).toContain('data-testid="cashback-older"');
    expect(text(html)).toContain('Older weeks · never expire');
    expect(text(html)).toContain('4 older weeks are still claimable');
    expect(text(html)).toContain('95.00 DEMO in total');
    expect(html).toContain('data-testid="cashback-older-2026-10-26"');
    expect(html).toContain('data-testid="cashback-older-2026-10-19"');
    expect(text(html)).toContain('Claim 30.00');
    expect(html).toContain('data-testid="cashback-older-more"');
    expect(text(html)).toContain('Claimable now 57.80 DEMO · 5 weeks'.replace('57.80', '57.80'));
  });
  it('no older weeks: the section is not rendered; the last page has no "Show older weeks"', () => {
    expect(render(<RakebackPage />, { data: [[promoKeys.rakeback, rakeback()]] })).not.toContain(
      'cashback-older"',
    );
    const last = render(<RakebackPage />, {
      data: [[promoKeys.rakeback, rakeback({ ...older, nextBefore: null })]],
    });
    expect(last).not.toContain('cashback-older-more');
  });
  it('runner#12: the status column wraps instead of clipping, and the hub counts the weeks', () => {
    expect(html).toMatch(/min-w-\[9rem\] whitespace-normal/);
    const h = render(<PromotionsHubPage />, { data: [[promoKeys.summary, hub()]] });
    expect(text(h)).toContain('57.80 DEMO ready · 3 weeks');
  });
});

// ── runner#12: hub tile, onboarding pending, balance chip ────────────────────────────────────────

describe('smaller states and labels', () => {
  it('hub "Not ranked" is not set at display size (it wrapped and made the tile taller)', () => {
    const html = render(<PromotionsHubPage />, { data: [[promoKeys.summary, hub()]] });
    expect(html).toMatch(/data-testid="tournament-rank"[^>]*>Not ranked/);
    expect(html).not.toMatch(/text-number-xl[^"]*"[^>]*data-testid="tournament-rank"/);
    const ranked = hub();
    ranked.tournament = { ...ranked.tournament, rank: 14, points: 1284, prizeNow: '22.50' };
    expect(render(<PromotionsHubPage />, { data: [[promoKeys.summary, ranked]] })).toMatch(
      /text-number-xl[^"]*"[^>]*data-testid="tournament-rank"[^>]*>#14/,
    );
  });

  it('a member who has not onboarded sees the information and a finish-setup prompt: no skeleton, no request', () => {
    for (const ui of [
      <PromotionsHubPage key="h" />,
      <DailyRewardsPage key="d" />,
      <RakebackPage key="r" />,
      <WelcomePage key="w" />,
    ]) {
      const html = render(ui, { auth: 'onboarding' });
      expect(html).toContain('data-testid="promo-onboarding"');
      expect(text(html)).toContain('Finish setting up your account');
      expect(html).toContain('href="/onboarding"');
      expect(html).not.toContain('aria-busy="true"');
    }
    const t = render(<TournamentPage />, {
      auth: 'onboarding',
      data: [[promoKeys.tournament(undefined), tview()]],
    });
    expect(t).toContain('data-testid="promo-onboarding"');
    expect(t).toContain('@orbit_77'); // the public board is still readable
  });

  it('runner#10: the shell chip prints its unit, USDT, next to a DEMO badge', () => {
    const html = renderToStaticMarkup(
      <BalancePill member={{ available: '9215.30', demo: true }} />,
    );
    expect(html).toContain('data-testid="balance-unit"');
    expect(text(html)).toContain('9,215.30 USDT');
    expect(text(html)).toMatch(/DEMO/i);
  });

  it('PromoPage keeps its frame for the "needs the API" state to replace', () => {
    const html = render(
      <PromoPage tab="hub" bare title="Promotions">
        <p>x</p>
      </PromoPage>,
      { auth: 'guest' },
    );
    expect(html).toContain('Promotions');
  });
});
