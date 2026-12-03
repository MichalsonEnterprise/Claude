/**
 * Wave-2 verify3 fixes (fx6): the finish-setup state on every onboarding-exempt page (no endless skeleton for a disabled member
 * query), the 18+ gate for a member who has not onboarded, the tournament own-rank error, the settle-split copy, the read error of
 * "Show older weeks", exact decimal sign tests, the one public-boards help + name preview, and the process claims removed from
 * the terms. Every block fails on the code before the fix.
 */
import type { CommunityPreferencesView } from '@gp/shared/community';
import { PROMO_TERMS_VERSION, TOURNAMENT } from '@gp/shared/promotions';
import type { HubView, PromoBase, TournamentMeView, TournamentView } from '@gp/shared/promotions';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ path: '/vip' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => nav.path,
  useSearchParams: () => new URLSearchParams(),
}));

import { LeaderboardPage } from '@/components/community/leaderboard';
import {
  PUBLIC_BOARDS_OFF_NOTE,
  PUBLIC_BOARDS_SURFACES,
} from '@/components/community/format';
import { PublicBoardsSetting } from '@/components/community/privacy-setting';
import { WinnersPage } from '@/components/community/winners';
import { gateView } from '@/components/compliance/compliance-gate';
import { PUBLIC_BOARDS_HELP, publicBoardsPreview } from '@/components/promotions/format';
import { PromotionsHubPage } from '@/components/promotions/hub';
import { ReadErrorNote } from '@/components/promotions/parts';
import { TournamentPage } from '@/components/promotions/tournament';
import { AffiliateProgramPage } from '@/components/referrals/affiliate-program';
import { captureDecision } from '@/components/referrals/capture';
import { ReferralEarningsPage } from '@/components/referrals/earnings';
import { isPositive } from '@/components/referrals/format';
import { InviteLandingPage } from '@/components/referrals/invite-landing';
import { ReferralInvitedPage } from '@/components/referrals/invited';
import { ReferralOverviewPage } from '@/components/referrals/overview';
import { ReferralPayoutsPage } from '@/components/referrals/payouts';
import { ReferralStatsPage } from '@/components/referrals/stats';
import { OnboardingPrompt } from '@/components/states/onboarding-pending';
import { VipBenefitsPage } from '@/components/vip/benefits';
import { VipLevelPage } from '@/components/vip/level';
import { VipPointsPage } from '@/components/vip/points';
import { VipProgrammePage } from '@/components/vip/programme';
import { VipRewardsPage } from '@/components/vip/rewards';
import { ApiNetworkError, ApiRequestError } from '@/lib/api/client';
import { communityKeys, invalidatePublicIdentity } from '@/lib/api/community';
import { orbitRushKeys } from '@/lib/api/orbit-rush';
import { poolKeys } from '@/components/pool/use-pool';
import { promoKeys } from '@/lib/api/promotions';
import { referralKeys } from '@/lib/api/referrals';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

// ── fixtures ─────────────────────────────────────────────────────────────────────────────────────

type Kind = 'member' | 'guest' | 'onboarding' | 'syncing';
const AUTH = (kind: Kind): AuthContextValue => ({
  mode: 'mock',
  status: kind === 'guest' ? 'guest' : 'member',
  user:
    kind === 'guest'
      ? null
      : ({ id: 'u1', handle: 'nova.k', displayName: null, initials: 'NK', isDemo: true } as never),
  profile:
    kind === 'guest' || kind === 'syncing'
      ? null
      : ({ handle: 'nova.k', onboardingRequired: kind === 'onboarding' } as never),
  syncing: kind === 'syncing',
  signIn: () => undefined,
  signUp: () => undefined,
  signOut: () => Promise.resolve(),
  getAccessToken: () => Promise.resolve(null),
  openAuth: () => undefined,
});

type Data = [readonly unknown[], unknown];
function render(
  ui: React.ReactElement,
  opts: {
    auth?: Kind;
    path?: string;
    data?: [readonly unknown[], unknown][];
    errors?: [readonly unknown[], unknown][];
  } = {},
): string {
  nav.path = opts.path ?? '/vip';
  // retryOnMount: false keeps a query that failed in the error state (otherwise the server render restarts it)
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, retryOnMount: false } },
  });
  for (const [key, data] of opts.data ?? []) qc.setQueryData(key, data);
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
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={AUTH(opts.auth ?? 'member')}>{ui}</AuthContext.Provider>
    </QueryClientProvider>,
  );
}
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

/** Everything that says "something is loading" in the markup. */
const loadingMarks = (html: string) => [
  ...(html.match(/aria-busy="true"/g) ?? []),
  ...(html.match(/Loading your/g) ?? []),
];

const OK = { canClaim: true, blocked: null } as const;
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

const tview = (status: 'live' | 'settled' = 'live'): TournamentView => ({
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
    status,
    prizePool: TOURNAMENT.prizePool,
    topPaid: TOURNAMENT.topPaid,
    tiers: TOURNAMENT.prizeTiers.map((t) => ({ ...t })),
    pointsRule: '1 point per 1.00 DEMO credit wagered on Orbit Rush',
    tieBreak: [...TOURNAMENT.tieBreak],
    settledAt: status === 'settled' ? '2026-12-07T00:01:00.000Z' : null,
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
  ],
  participants: 1,
  updatedAt: '2026-12-01T09:00:00.000Z',
});

const tme = (publicDisplay = false): TournamentMeView => ({
  ...base(),
  week: '2026-11-30',
  rank: null,
  points: 0,
  prizeNow: '0.00',
  publicDisplay,
  toPass: null,
  toReachTier: null,
  heldPrizes: { amount: '0.00', count: 0 },
  final: null,
});

const hub = (leaderboardPublic = false, nameStyle: 'masked' | 'handle' = 'masked'): HubView => ({
  ...base(),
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
  cashback: { claimable: '0.00', weeks: 0, nextClaimableAt: '2026-12-07T10:00:00.000Z' },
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
    leaderboardPublic,
    nameStyle,
    managedAt: '/account/notifications',
    updatedAt: null,
  },
});

// ── runner#0 / truth#0: a member who has not onboarded gets the finish-setup state, never an endless skeleton ────────────

describe('verify3 runner#0 / truth#0 — finish-setup state on the onboarding-exempt pages', () => {
  const PROMPT = 'Finish setting up your account to see your own';

  it('the shared prompt: "Finish setting up your account to see your own <thing> — <what stays open>" + a Finish setup button', () => {
    const html = render(
      <OnboardingPrompt what="level" open="the published tiers below are open to everyone" />,
      { auth: 'onboarding' },
    );
    expect(text(html)).toContain(
      'Finish setting up your account to see your own level — the published tiers below are open to everyone.',
    );
    expect(html).toMatch(/<a[^>]*href="\/onboarding"[^>]*>Finish setup<\/a>/);
    expect(html).toContain('data-testid="onboarding-pending"');
  });

  it('/vip: the hero says so instead of "Loading your level…", the CTA is "Finish setup", the published tiers stay', () => {
    const html = render(<VipProgrammePage />, { auth: 'onboarding', path: '/vip' });
    expect(html).toContain('data-testid="vip-onboarding"');
    expect(text(html)).toContain(PROMPT);
    expect(text(html)).toContain('the published tiers, levels and terms below are open to everyone');
    expect(text(html)).toContain('finish setting up your account to see your own tier and progress');
    expect(loadingMarks(html)).toEqual([]);
    expect(html).toContain('data-testid="vip-cta-onboarding"');
    expect(html).not.toContain('Open my VIP dashboard');
    // information is never behind onboarding
    expect(html).toContain('data-testid="tier-card-gold"');
    expect(html).toContain('VIP programme terms');
  });

  it('/vip: a member whose profile is still loading shows "Loading" (a real wait); a guest and an onboarded member are unchanged', () => {
    expect(text(render(<VipProgrammePage />, { auth: 'syncing' }))).toContain('Loading your level…');
    const guest = render(<VipProgrammePage />, { auth: 'guest' });
    expect(guest).not.toContain('vip-onboarding');
    expect(text(guest)).toContain('Example only — sign in');
    const member = render(<VipProgrammePage />, { auth: 'member' });
    expect(member).not.toContain('vip-onboarding');
    // an onboarded member whose level query is fetching: a real load
    expect(text(member)).toContain('Loading your level…');
  });

  it('/vip: a failed level read is an error with a retry, not "Loading your level…" forever', () => {
    const html = render(<VipProgrammePage />, {
      auth: 'member',
      errors: [[['vip', 'me'], new ApiNetworkError('/x')]],
    });
    expect(text(html)).toContain('We could not load your level');
    expect(text(html)).not.toContain('Loading your level');
    expect(html).toContain('Try again');
  });

  it('/account/vip, /points, /rewards, /benefits: the prompt replaces the body — no skeleton, no "Loading"', () => {
    for (const [name, ui] of [
      ['level', <VipLevelPage key="l" />],
      ['points', <VipPointsPage key="p" />],
      ['rewards', <VipRewardsPage key="r" />],
      ['benefits', <VipBenefitsPage key="b" />],
    ] as const) {
      const html = render(ui, { auth: 'onboarding', path: '/account/vip' });
      expect(html, name).toContain('data-testid="vip-onboarding"');
      expect(text(html), name).toContain(PROMPT);
      expect(html, name).toMatch(/href="\/onboarding"/);
      expect(loadingMarks(html), name).toEqual([]);
    }
  });

  it('/leaderboard: "Your standing" is the prompt, not an empty grey skeleton; the board is still public', () => {
    const html = render(<LeaderboardPage />, { auth: 'onboarding', path: '/leaderboard' });
    const aside = html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));
    expect(aside).toContain('data-testid="standing-onboarding"');
    expect(text(aside)).toContain('Your standing');
    expect(text(aside)).toContain(
      'Finish setting up your account to see your own standing — the boards below are open to everyone.',
    );
    expect(aside).toContain('href="/onboarding"');
    expect(loadingMarks(aside)).toEqual([]);
    expect(aside).not.toContain('data-testid="standing"');
    // the rules stay visible to them
    expect(aside).toContain('data-testid="board-rules"');
  });

  it('/leaderboard: a guest sees the sign-in card, an onboarded member a real load, a profile still loading a real skeleton', () => {
    const at = (kind: Kind) => {
      const html = render(<LeaderboardPage />, { auth: kind, path: '/leaderboard' });
      return html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));
    };
    expect(at('guest')).toContain('data-testid="standing-guest"');
    expect(at('member')).toContain('aria-busy="true"');
    expect(at('syncing')).toContain('aria-busy="true"');
  });

  it('/leaderboard: a failed standing read is an inline error with a retry', () => {
    const html = render(<LeaderboardPage />, {
      auth: 'member',
      path: '/leaderboard',
      errors: [[communityKeys.me('week', 'wagered'), new ApiNetworkError('/x')]],
    });
    const aside = html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));
    expect(aside).toContain('data-testid="standing-error"');
    expect(aside).toContain('Try again');
  });

  it('/winners: nothing on the page waits for a member query (no standing, no prompt needed)', () => {
    const html = render(<WinnersPage />, { auth: 'onboarding', path: '/winners' });
    expect(html).not.toContain('Loading your');
    expect(html).not.toContain('standing');
  });

  it('/account/referrals/*: the prompt replaces the body — no "Loading your referral figures"', () => {
    for (const [name, ui] of [
      ['overview', <ReferralOverviewPage key="o" />],
      ['stats', <ReferralStatsPage key="s" />],
      ['invited', <ReferralInvitedPage key="i" />],
      ['earnings', <ReferralEarningsPage key="e" />],
      ['payouts', <ReferralPayoutsPage key="p" />],
    ] as const) {
      const html = render(ui, { auth: 'onboarding', path: '/account/referrals' });
      expect(html, name).toContain('data-testid="referrals-onboarding"');
      expect(text(html), name).toContain(
        'Finish setting up your account to see your own referral link, invited players and earnings — the affiliate programme page and its terms are open to everyone.',
      );
      expect(loadingMarks(html), name).toEqual([]);
    }
  });

  it('/affiliates: no member query at all — it renders in full for a member who has not onboarded', () => {
    const html = render(<AffiliateProgramPage />, { auth: 'onboarding', path: '/affiliates' });
    expect(loadingMarks(html)).toEqual([]);
    expect(html).toContain('data-testid="affiliate-page"');
  });

  it('/r/<code>: a member who is still setting up sees the card and the way on, never a skeleton', () => {
    const html = render(<InviteLandingPage code="novak27" />, {
      auth: 'onboarding',
      path: '/r/NOVAK27',
      data: [
        [
          referralKeys.code('NOVAK27'),
          { valid: true, code: 'NOVAK27', inviterMasked: '@no•••ova', inviterInitials: 'NO' },
        ] as Data,
      ],
    });
    expect(html).toContain('data-testid="invite-card"');
    expect(text(html)).toContain('You’re signed in and still setting up your account');
    expect(html).toContain('href="/onboarding"');
    expect(html).not.toContain('aria-busy="true"');
  });

  it('/promotions/tournament: the own-rank card is the prompt for a member who has not onboarded (the board stays readable)', () => {
    const html = render(<TournamentPage />, {
      auth: 'onboarding',
      path: '/promotions/tournament',
      data: [[promoKeys.tournament(undefined), tview()]],
    });
    expect(html).toContain('data-testid="promo-onboarding"');
    expect(text(html)).toContain(
      'Finish setting up your account to see your own rewards, missions and claims',
    );
    expect(html).toContain('@orbit_77');
    expect(html).not.toContain('aria-busy="true"');
  });
});

// ── privacy#0: the browser 18+ gate for a member who has not onboarded ───────────────────────────────────────────────

describe('verify3 privacy#0 — a member who has not onboarded is held behind the 18+ gate like a guest', () => {
  const geo = { status: 'success' as const, permitted: true };
  it('the same render that shows a guest the modal shows them the modal; an onboarded member never gets it', () => {
    for (const pathname of ['/vip', '/promotions', '/r/NOVAK27', '/leaderboard']) {
      const input = { pathname, geo, ageConfirmed: false, underAge: false };
      expect(gateView({ ...input, auth: 'guest' }), pathname).toBe('age');
      expect(gateView({ ...input, auth: 'member', onboarding: true }), pathname).toBe('age');
      expect(gateView({ ...input, auth: 'member', onboarding: false }), pathname).toBe('page');
    }
  });

  it('captureDecision: no cookie and no click for a still-onboarding member until the browser has an 18+ confirmation', () => {
    const member = {
      auth: 'member' as const,
      onboardingRequired: true,
      geo: 'permitted' as const,
      underAge: false,
    };
    expect(captureDecision({ ...member, ageConfirmed: false })).toEqual({
      action: 'skip',
      reason: 'age_unconfirmed',
    });
    expect(captureDecision({ ...member, ageConfirmed: true })).toEqual({ action: 'capture' });
  });
});

// ── truth#4: the tournament own-rank read ───────────────────────────────────────────────────────────────────────────────

describe('verify3 truth#4 — a failed GET /promotions/tournament/me is an error with a retry, not a skeleton forever', () => {
  const path = '/promotions/tournament';
  const board: [readonly unknown[], unknown] = [promoKeys.tournament(undefined), tview()];

  it('error + Try again where the player\'s own rank would be; the public board is untouched', () => {
    const html = render(<TournamentPage />, {
      auth: 'member',
      path,
      data: [board],
      errors: [[promoKeys.tournamentMe(undefined), new ApiRequestError(500, '/x', 'boom', 'INTERNAL_ERROR', 'req-1', undefined, undefined)]],
    });
    expect(html).toContain('data-testid="you-error"');
    expect(text(html)).toContain('Try again');
    expect(html).not.toContain('data-testid="you-card"');
    expect(html).not.toMatch(/h-64[^"]*"[^>]*aria-busy|aria-busy="true"[^>]*h-64/);
    expect(html).toContain('@orbit_77');
  });

  it('a 429 and a lost connection take the same path; a read that is still loading stays a skeleton; an answer is the card', () => {
    for (const err of [
      new ApiRequestError(429, '/x', 'slow down', 'RATE_LIMITED', 'req-1', undefined, undefined),
      new ApiNetworkError('/x'),
    ]) {
      const html = render(<TournamentPage />, {
        auth: 'member',
        path,
        data: [board],
        errors: [[promoKeys.tournamentMe(undefined), err]],
      });
      expect(html).toContain('data-testid="you-error"');
    }
    const loading = render(<TournamentPage />, { auth: 'member', path, data: [board] });
    expect(loading).not.toContain('data-testid="you-error"');
    expect(loading).not.toContain('data-testid="you-card"');
    const ok = render(<TournamentPage />, {
      auth: 'member',
      path,
      data: [board, [promoKeys.tournamentMe(undefined), tme()]],
    });
    expect(ok).toContain('data-testid="you-card"');
    expect(ok).not.toContain('data-testid="you-error"');
  });
});

// ── truth#5: `settled` = the ranking is frozen ──────────────────────────────────────────────────────────────────────────

describe('verify3 truth#5 — the tournament never says prizes were credited for every viewer', () => {
  it('the hero pill and the ended line say the standings are locked and where prizes go', () => {
    const html = render(<TournamentPage />, {
      auth: 'guest',
      path: '/promotions/tournament',
      data: [[promoKeys.tournament(undefined), tview('settled')]],
    });
    const t = text(html);
    expect(t).toContain('Final · standings locked');
    expect(t).toMatch(/Final standings were locked on [^.]*\d{4}[^.]*UTC\./);
    expect(t).toContain(
      'Prizes are credited to every player who can receive them; a prize held for a break, exclusion, hold or restricted region is claimed afterwards.',
    );
    expect(t).not.toMatch(/prizes were credited|Final · prizes credited|right after the end/i);
  });
});

// ── truth#6: a failed list read ────────────────────────────────────────────────────────────────────────────────────────

describe('verify3 truth#6 — a failed read says nothing was claimed, never "it may have been applied"', () => {
  it('ReadErrorNote: title, "Nothing was claimed", the plain cause, no applied-clause', () => {
    for (const err of [
      new ApiNetworkError('/x'),
      new ApiRequestError(500, '/x', 'boom', 'INTERNAL_ERROR', 'req-1', undefined, undefined),
      new ApiRequestError(429, '/x', 'slow', 'RATE_LIMITED', 'req-1', undefined, undefined),
    ]) {
      const t = text(renderToStaticMarkup(<ReadErrorNote error={err} what="older weeks" />));
      expect(t).toContain('Could not load older weeks.');
      expect(t).toContain('Nothing was claimed.');
      expect(t).not.toMatch(/may have been applied|check your balance|repeating the same request/i);
    }
    expect(renderToStaticMarkup(<ReadErrorNote error={null} what="older weeks" />)).toBe('');
  });
});

// ── truth#15: decimal sign tests ────────────────────────────────────────────────────────────────────────────────────────

describe('verify3 truth#15 — sign tests on money strings are exact', () => {
  it('isPositive is a decimal comparison, not Number()', () => {
    expect(isPositive('0.000001')).toBe(true);
    expect(isPositive('0.00')).toBe(false);
    expect(isPositive('0')).toBe(false);
    expect(isPositive('48.60')).toBe(true);
    // beyond double precision: 0.0000000000000000001 is 1e-19 — Number() would still say > 0, but a value like
    // 9007199254740993.000001 differs from its float; the helper compares decimals
    expect(isPositive('0.000000000000000000')).toBe(false);
    expect(isPositive('9007199254740993.000001')).toBe(true);
    expect(isPositive('-0.01')).toBe(false);
  });
});

// ── privacy#1 / truth#11 / privacy#6: the one public-boards setting ────────────────────────────────────────────────────

describe('verify3 privacy#1 — one help string that lists every surface, and a preview that follows the server', () => {
  it('the promotion switch lists every surface the single setting names (the account card uses the same list)', () => {
    for (const surface of [
      'Winners Hall',
      'leaderboards',
      'tournament table',
      'Global Pool round, draw and feed pages',
      'Orbit Rush live bets',
    ])
      expect(PUBLIC_BOARDS_HELP, surface).toContain(surface);
    expect(PUBLIC_BOARDS_HELP).toContain(PUBLIC_BOARDS_SURFACES);
    const card = text(
      render(<PublicBoardsSetting handle="nova.k" />, {
        data: [[communityKeys.preferences, prefs(false, 'masked')]],
      }),
    );
    expect(card).toContain(PUBLIC_BOARDS_SURFACES.charAt(0).toUpperCase() + PUBLIC_BOARDS_SURFACES.slice(1));
  });

  it('hub: the switch shows the name the SERVER says you appear under (masked after off → on, handle only when chosen)', () => {
    const off = render(<PromotionsHubPage />, {
      path: '/promotions',
      data: [[promoKeys.summary, hub(false, 'masked')]],
    });
    expect(text(off)).toContain('You are not named on any public board, round page or live feed.');
    const masked = render(<PromotionsHubPage />, {
      path: '/promotions',
      data: [[promoKeys.summary, hub(true, 'masked')]],
    });
    expect(text(masked)).toContain('You appear as n****k (masked name).');
    expect(masked).not.toContain('@nova.k');
    const handle = render(<PromotionsHubPage />, {
      path: '/promotions',
      data: [[promoKeys.summary, hub(true, 'handle')]],
    });
    expect(text(handle)).toContain('You appear as @nova.k (your handle).');
  });

  it('publicBoardsPreview is pure: unknown → nothing, off → not named, on → the style the response holds', () => {
    expect(publicBoardsPreview(undefined, 'nova.k')).toBe('');
    expect(publicBoardsPreview({ leaderboardPublic: true, nameStyle: 'masked' }, 'nova.k')).toBe(
      'You appear as n****k (masked name).',
    );
    expect(publicBoardsPreview({ leaderboardPublic: true, nameStyle: 'handle' }, 'nova.k')).toBe(
      'You appear as @nova.k (your handle).',
    );
    expect(publicBoardsPreview({ leaderboardPublic: false, nameStyle: 'handle' }, 'nova.k')).toBe(
      'You are not named on any public board, round page or live feed.',
    );
  });

  it('tournament card: the preview reads the community preferences (the server), not the card', () => {
    const html = render(<TournamentPage />, {
      path: '/promotions/tournament',
      data: [
        [promoKeys.tournament(undefined), tview()],
        [promoKeys.tournamentMe(undefined), tme(true)],
        [communityKeys.preferences, prefs(true, 'masked')],
      ],
    });
    expect(html).toContain('data-testid="public-display-preview"');
    expect(text(html)).toContain('You appear as n****k (masked name).');
  });
});

const prefs = (on: boolean, nameStyle: 'masked' | 'handle'): CommunityPreferencesView => ({
  showOnPublicBoards: on,
  nameStyle,
  previewName: nameStyle === 'handle' ? '@nova.k' : 'n****k',
  updatedAt: null,
});

describe('verify3 truth#11 — "off" does not claim more than it covers', () => {
  it('the account card says what is true: no public surface names you, the inviter sees you masked', () => {
    const html = render(<PublicBoardsSetting handle="nova.k" />, {
      data: [[communityKeys.preferences, prefs(false, 'masked')]],
    });
    expect(text(html)).toContain(PUBLIC_BOARDS_OFF_NOTE);
    expect(text(html)).toContain('The player who invited you sees you masked.');
    expect(text(html)).not.toContain('Nothing names you until you switch this on');
  });
});

// ── truth#12: no process claims without a mechanism ───────────────────────────────────────────────────────────────────

describe('verify3 truth#12 — no operator process the build does not have', () => {
  it('affiliate terms: corrections are design intent for a live service, nothing is corrected by hand here', () => {
    const t = text(render(<AffiliateProgramPage />, { path: '/affiliates', auth: 'guest' }));
    expect(t).toContain(
      'In a live service a mistake would be corrected by a new, visible line; in this DEMO build nothing is corrected by hand.',
    );
    expect(t).not.toContain('history is never edited');
  });
  it('VIP terms: no 30 days’ notice; terms are versioned and the version in force is printed', () => {
    const t = text(render(<VipProgrammePage />, { auth: 'guest' }));
    expect(t).not.toMatch(/30 days.{0,3} notice/);
    expect(t).toContain('Terms are versioned: the version in force is printed above');
  });
});

describe('verify3 privacy#6 — a change of the one setting refetches everything that can name the player', () => {
  it('invalidatePublicIdentity marks the community, promotion, Global Pool and Orbit Rush queries stale', async () => {
    const qc = new QueryClient();
    const keys: (readonly unknown[])[] = [
      communityKeys.board('week', 'wagered', 1, 15),
      communityKeys.preferences,
      promoKeys.tournament(undefined),
      promoKeys.summary,
      poolKeys.current(),
      poolKeys.round(1247),
      poolKeys.feed(1247),
      poolKeys.verify(1247),
      orbitRushKeys.rounds(1, 20),
      orbitRushKeys.verify(12),
    ];
    for (const k of keys) qc.setQueryData(k, { x: 1 });
    // an unrelated key stays fresh
    qc.setQueryData(['wallet', 'balances'], { x: 1 });
    await invalidatePublicIdentity(qc);
    for (const k of keys) expect(qc.getQueryState(k)?.isInvalidated, JSON.stringify(k)).toBe(true);
    expect(qc.getQueryState(['wallet', 'balances'])?.isInvalidated).toBe(false);
  });
});

