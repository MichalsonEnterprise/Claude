/**
 * VIP Club (PUB-10, USR-V1…V4) — pure helpers + the rendered state matrix of every screen (guest / loading / error /
 * member at several tiers / claimable / empty / claimed / locked / expired / blocked by a break, region or hold). DEMO credits
 * only: no rendered state promises a withdrawal, hints at a bypass or shows an amount without its DEMO unit, every claim
 * button is disabled while claims are paused, and no screen invents an invite-only or hidden tier.
 */
import {
  VIP_FAQ,
  VIP_LEVELS,
  VIP_TERMS_VERSION,
  rollOff,
  vipProgress,
  type VipEligibility,
  type VipPointsView,
  type VipRewardView,
  type VipRewardsView,
  type VipSummaryView,
} from '@gp/shared/vip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/account/vip',
  useSearchParams: () => new URLSearchParams(),
}));

import { VipBenefitsPage } from '@/components/vip/benefits';
import {
  HISTORY_FILTERS,
  TIER_STYLE,
  blockedCopy,
  chartMax,
  claimErrorText,
  clockOffset,
  compactRemaining,
  dateTime,
  fmt,
  fmtPts,
  fmtSignedPts,
  REWARDED_LEVELS,
  historyCsv,
  ladderStart,
  levelOf,
  ladderTiles,
  monthShort,
  ratePer1000,
  remaining,
  rewardExpiry,
  tierBenefits,
  weekAxis,
  weekdayDateTime,
} from '@/components/vip/format';
import { VipLevelPage, progressSentence } from '@/components/vip/level';
import { VipPointsPage } from '@/components/vip/points';
import { VipProgrammePage } from '@/components/vip/programme';
import { BlockedNotice } from '@/components/vip/parts';
import { VipRewardsPage } from '@/components/vip/rewards';
import { TierCarousel, prefersReducedMotion } from '@/components/vip/tiers';
import { ApiRequestError } from '@/lib/api/client';
import { vipKeys } from '@/lib/api/vip';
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

const OK: VipEligibility = { canClaim: true, blocked: null };
const BREAK: VipEligibility = {
  canClaim: false,
  blocked: { reason: 'cooling_off', endsAt: '2026-12-02T10:00:00.000Z' },
};
const REGION: VipEligibility = { canClaim: false, blocked: { reason: 'region', endsAt: null } };

const base = (eligibility: VipEligibility = OK) => ({
  currency: 'DEMO' as const,
  label: 'DEMO credits · no cash value',
  cashValue: false as const,
  isDemo: true as const,
  serverTime: '2026-12-01T09:00:00.000Z',
  termsVersion: VIP_TERMS_VERSION,
  playBalance: '1000.00',
  eligibility,
});

const reward = (over: Partial<VipRewardView> = {}): VipRewardView => ({
  id: 'r-weekly',
  kind: 'weekly',
  title: 'Weekly reward — Gold',
  detail: 'Your play Mon 23 – Sun 29 Nov 2026',
  amount: '5.30',
  tier: 'gold',
  level: null,
  periodKey: '2026-11-23',
  basisPoints: 1326,
  availableAt: '2026-11-30T10:00:00.000Z',
  expiresAt: null,
  state: 'available',
  claimedAt: null,
  credited: false,
  source: 'earned',
  ...over,
});

const LEVEL_UP = reward({
  id: 'r-level',
  kind: 'level_up',
  title: 'Level-up — Gold III (Level 14)',
  detail: 'Reward for reaching a new level',
  amount: '5.00',
  level: 14,
  periodKey: 'level:14',
  basisPoints: null,
  availableAt: '2026-11-25T19:30:00.000Z',
});

const summary = (
  points: number,
  over: Partial<VipSummaryView> = {},
  weekly: VipRewardView | null = reward(),
): VipSummaryView => {
  const progress = vipProgress(points);
  const claimable = weekly ? [weekly] : [];
  return {
    ...base(),
    progress,
    weekPoints: 1286,
    monthPoints: 0,
    levels: VIP_LEVELS.filter((l) => l.level >= 2 && l.level <= progress.level).map((l) => ({
      level: l.level,
      reachedAt: '2026-11-0' + String((l.level % 8) + 1) + 'T10:00:00.000Z',
      pointsAtReach: l.minPoints,
      reward: l.reward
        ? {
            id: `lv-${l.level}`,
            amount: l.reward,
            state: l.level === progress.level ? ('available' as const) : ('claimed' as const),
            claimedAt: l.level === progress.level ? null : '2026-11-12T10:00:00.000Z',
          }
        : null,
    })),
    weeklyReward: weekly,
    weeklyEstimate: {
      weekStart: '2026-11-30',
      endsAt: '2026-12-07T00:00:00.000Z',
      calculatedAt: '2026-12-07T10:00:00.000Z',
      points: 1286,
      tier: progress.tier,
      per1000: progress.tier === 'bronze' ? null : '4.00',
      amount: progress.tier === 'bronze' ? null : '5.14',
    },
    rewards: { claimableCount: claimable.length, claimableTotal: weekly ? weekly.amount : '0.00' },
    rollOff: rollOff(
      [{ earnedAt: '2026-01-05T10:00:00Z', points: Math.max(0, points) }],
      new Date('2026-12-01T09:00:00Z'),
      progress.tier === 'gold' ? 8000 : 0,
    ),
    accruing: true,
    ...over,
  };
};

const historyItem = (over: Partial<VipPointsView['history']['items'][number]> = {}) => ({
  id: 'h1',
  kind: 'bet' as const,
  at: '2026-11-30T18:05:00.000Z',
  title: 'Orbit Rush',
  detail: '36.00 DEMO credits staked',
  group: 'originals' as const,
  gameSlug: 'orbit-rush',
  points: 36,
  balance: 12840,
  excluded: false,
  source: 'play' as const,
  ...over,
});

const pointsView = (
  over: Partial<VipPointsView> = {},
  items: VipPointsView['history']['items'] = [
    historyItem(),
    historyItem({
      id: 'h2',
      kind: 'level_up',
      title: 'Level up — Gold III (Level 14)',
      detail: 'reward 5.00 DEMO credits',
      group: 'vip',
      gameSlug: null,
      points: 0,
      at: '2026-11-25T19:30:00.000Z',
    }),
    historyItem({
      id: 'h3',
      title: 'Twenty-One',
      group: 'table',
      detail: '300.00 DEMO credits staked — settled during a break, earns no points',
      points: 0,
      excluded: true,
      at: '2026-11-24T12:00:00.000Z',
    }),
  ],
): VipPointsView => {
  const progress = vipProgress(12840);
  return {
    ...base(),
    statusPoints: 12840,
    tier: 'gold',
    levelLabel: 'Gold III',
    level: 14,
    weekStart: '2026-11-30',
    weekPoints: 1286,
    monthStart: '2026-12-01',
    monthPoints: 0,
    nextTier: progress.nextTier,
    tierPercent: progress.tierPercent,
    weekly: Array.from({ length: 8 }, (_, i) => ({
      weekStart: `2026-10-${String(12 + i * 7).padStart(2, '0')}`.replace('2026-10-5', '2026-11-'),
      points: [980, 1410, 860, 1530, 1240, 1180, 1326, 1286][i]!,
      current: i === 7,
    })),
    rollOff: rollOff(
      [
        { earnedAt: '2025-12-03T10:00:00Z', points: 410 },
        { earnedAt: '2026-01-05T10:00:00Z', points: 12430 },
      ],
      new Date('2026-12-01T09:00:00Z'),
      8000,
    ),
    history: { items, page: 1, pageSize: 8, total: items.length },
    filter: 'all',
    accruing: true,
    ...over,
  };
};

const rewardsView = (over: Partial<VipRewardsView> = {}): VipRewardsView => ({
  ...base(),
  claimable: [LEVEL_UP, reward()],
  claimableTotal: '10.30',
  upcoming: [
    {
      key: 'level:15',
      kind: 'level_up',
      title: 'Level-up · Gold IV',
      detail: '8.00 DEMO credits · 1,160 pts to go',
      amount: '8.00',
      state: 'locked',
      at: null,
      progress: { percent: 42, pointsToGo: 1160 },
    },
    {
      key: 'weekly:2026-11-30',
      kind: 'weekly',
      title: 'Next Gold weekly reward',
      detail: 'Calculated from this week’s play at your tier’s published rate',
      amount: null,
      state: 'locked',
      at: '2026-12-07T10:00:00.000Z',
      progress: null,
    },
  ],
  history: {
    items: [
      reward({
        id: 'r-old',
        title: 'Level-up — Gold II (Level 13)',
        kind: 'level_up',
        amount: '3.00',
        state: 'claimed',
        claimedAt: '2026-11-12T16:20:00.000Z',
        credited: true,
      }),
      reward({
        id: 'r-exp',
        title: 'Weekly reward — Silver',
        amount: '2.10',
        state: 'expired',
        expiresAt: '2026-11-20T10:00:00.000Z',
      }),
    ],
    total: 2,
  },
  tier: 'gold',
  levelLabel: 'Gold III',
  ...over,
});

type Auth = 'member' | 'guest' | 'loading';

function render(
  ui: React.ReactElement,
  opts: {
    auth?: Auth;
    data?: [readonly unknown[], unknown][];
    errors?: [readonly unknown[], unknown][];
  } = {},
): string {
  // retryOnMount: false keeps a query that failed in the error state (otherwise the server render restarts it)
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, retryOnMount: false } },
  });
  for (const [key, data] of opts.data ?? []) qc.setQueryData(key, data);
  for (const [key, error] of opts.errors ?? []) {
    const q = qc.getQueryCache().build(qc, { queryKey: key });
    q.setState({ ...q.state, status: 'error', error, data: undefined, fetchStatus: 'idle', errorUpdateCount: 1 } as never);
  }
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={AUTH(opts.auth ?? 'member')}>{ui}</AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const noLeaks = (html: string) => {
  // USDT may only be named to say that Global Pool (a USDT product) earns no VIP points
  const text = html.replace(/Global Pool entries[^<]*?USDT balance[^<]*?(?=<|$)/g, '');
  expect(text).not.toMatch(/USDT/);
  expect(text).not.toMatch(/\bVPN\b|proxy|bypass/i);
  // a denial ("there are no invite-only or hidden tiers") is fine; offering one is not
  expect(text.replace('no invite-only or hidden tiers', '')).not.toMatch(/invite-only|hidden tier|secret tier/i);
  expect(text).not.toMatch(
    /(?<!never |not |cannot be |can’t be )withdrawable|you can withdraw|withdraw your|withdrawals? (are|is) (open|available)/i,
  );
};

const ME = vipKeys.me;
const POINTS = vipKeys.points('all', 1, 8);
const REWARDS = vipKeys.rewards(20);

// ── helpers ────────────────────────────────────────────────────────────────────────────────────

describe('VIP format helpers', () => {
  it('formats DEMO amounts truncated to 2 decimals and points as whole numbers', () => {
    expect(fmt('1234.5')).toBe('1,234.50');
    expect(fmt('0.999')).toBe('0.99');
    expect(fmtPts(12840)).toBe('12,840');
    expect(fmtSignedPts(1286)).toBe('+1,286');
    expect(fmtSignedPts(0)).toBe('0');
    expect(fmtSignedPts(-410)).toBe('−410');
    expect(ratePer1000('4.00')).toBe('4.00 per 1,000 pts');
    expect(ratePer1000(null)).toBe('—');
  });

  it('dates are UTC and human', () => {
    expect(dateTime('2026-11-25T19:32:00Z')).toBe('25 Nov 2026, 19:32 UTC');
    expect(weekdayDateTime('2026-12-07T10:00:00Z')).toBe('Mon 7 Dec, 10:00 UTC');
    expect(monthShort('2026-12')).toBe('Dec 2026');
    expect(weekAxis('2026-10-05')).toBe('5 Oct');
  });

  it('countdowns derive from absolute server times (never negative)', () => {
    const now = new Date('2026-12-01T01:50:00Z').getTime();
    expect(remaining('2026-12-07T10:00:00Z', now)).toMatchObject({ days: 6, hours: 8, minutes: 10, done: false });
    expect(compactRemaining('2026-12-07T10:00:00Z', now)).toBe('6 d 08 h');
    expect(compactRemaining('2026-12-01T10:30:00Z', now)).toBe('08 h 40 m');
    expect(remaining('2026-11-01T00:00:00Z', now).done).toBe(true);
    expect(clockOffset('2026-12-01T09:00:00Z', new Date('2026-12-01T08:59:50Z').getTime())).toBe(10_000);
  });

  it('the level ladder is seven levels around the current one, clamped to the ladder', () => {
    expect(ladderStart(14)).toBe(12);
    expect(ladderStart(1)).toBe(1);
    expect(ladderStart(29)).toBe(23);
    const reached = summary(12840).levels;
    const tiles = ladderTiles(14, 12840, reached);
    expect(tiles.map((t) => t.level)).toEqual([12, 13, 14, 15, 16, 17, 18]);
    expect(tiles.map((t) => t.state)).toEqual(['done', 'done', 'now', 'next', 'locked', 'locked', 'locked']);
    expect(tiles[2]!.note).toContain('You are here');
    expect(tiles[3]).toMatchObject({ label: 'Gold IV', reward: '8.00', percent: 42, note: '1,160 pts to go' });
    expect(tiles[0]!.note).toMatch(/^Claimed \d+ \w{3}$/);
    // a brand-new player: level 1 is the starting level with no reward
    expect(ladderTiles(1, 0, [])[0]).toMatchObject({ level: 1, state: 'now', reward: null });
    expect(ladderTiles(1, 0, [])[0]!.note).toBe('You are here · Starting level');
  });

  it('words the benefits of a tier from the published config', () => {
    expect(tierBenefits('bronze')).toEqual([
      'Level-up rewards 0.50–1.50 DEMO credits',
      'Weekly rewards start at Silver',
    ]);
    expect(tierBenefits('gold')[1]).toContain('4.00 DEMO credits per 1,000 points');
    expect(tierBenefits('platinum').some((b) => b.startsWith('Monthly reward: 2.00'))).toBe(true);
    expect(tierBenefits('diamond').join(' ')).not.toMatch(/invite|host|tournament/i);
    expect(Object.keys(TIER_STYLE)).toEqual(['bronze', 'silver', 'gold', 'platinum', 'diamond']);
  });

  it('why points and claims are paused — never a hint about bypassing a restriction', () => {
    for (const reason of ['cooling_off', 'self_excluded', 'region', 'suspended', 'gaming_blocked', 'onboarding'] as const) {
      const c = blockedCopy({ reason, endsAt: '2026-12-02T10:00:00.000Z' });
      expect(c.title.length).toBeGreaterThan(5);
      expect(`${c.title} ${c.body}`).not.toMatch(/VPN|proxy|bypass|withdraw/i);
    }
    expect(blockedCopy({ reason: 'cooling_off', endsAt: '2026-12-02T10:00:00.000Z' }).body).toContain(
      'until 2 Dec 2026, 10:00 UTC',
    );
    expect(blockedCopy({ reason: 'cooling_off', endsAt: null }).rgLinks).toBe(true);
    expect(blockedCopy({ reason: 'region', endsAt: null })).toMatchObject({ type: 'restricted', rgLinks: false });
  });

  it('a failed claim is a definite refusal or an honest "may have been applied"', () => {
    const conflict = (reason: string) =>
      new ApiRequestError(409, '/x', 'm', 'CONFLICT', undefined, undefined, { reason });
    expect(claimErrorText(conflict('ALREADY_CLAIMED'))).toMatchObject({ title: 'Not claimed', unknown: false });
    expect(claimErrorText(conflict('ALREADY_CLAIMED')).body).toContain('nothing was added a second time');
    expect(claimErrorText(conflict('NOTHING_TO_CLAIM')).body).toContain('nothing to claim');
    expect(claimErrorText(conflict('EXPIRED')).body).toContain('expired');
    expect(claimErrorText(conflict('NOT_CLAIMABLE_YET')).body).toContain('not claimable yet');
    expect(
      claimErrorText(new ApiRequestError(403, '/x', 'm', 'SELF_EXCLUDED', undefined, undefined, undefined)).title,
    ).toBe('Claims are paused');
    expect(
      claimErrorText(new ApiRequestError(451, '/x', 'm', 'GEO_RESTRICTED', undefined, undefined, undefined)).body,
    ).not.toMatch(/VPN/i);
    expect(claimErrorText(new ApiRequestError(500, '/x', 'm', 'INTERNAL_ERROR', undefined, undefined, undefined)).unknown).toBe(true);
    expect(claimErrorText(new Error('network down')).unknown).toBe(true);
  });

  it('exports the history as CSV with quoted cells and UTC times', () => {
    const csv = historyCsv([historyItem({ title: 'Pool, Dice', detail: 'says "hi"' })]);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('Date (UTC),Activity,Detail,Points,Status points after');
    expect(lines[1]).toBe('2026-11-30T18:05:00.000Z,"Pool, Dice","says ""hi""",36,12840');
    expect(HISTORY_FILTERS.map((f) => f.id)).toEqual(['all', 'originals', 'table', 'vip']);
    expect(chartMax([{ points: 0 }, { points: 0 }])).toBe(1);
    expect(chartMax([{ points: 980 }, { points: 1530 }])).toBe(1530);
  });

  it('the progress sentence is built from the ledger numbers', () => {
    const s = progressSentence(summary(12840));
    expect(s).toContain('1,160 points to Level 15 (Gold IV)');
    expect(s).toContain('7,160 points to Platinum');
    expect(s).toContain('Next roll-off');
    expect(progressSentence(summary(0, {}, null))).toContain('there is no way to buy them');
    expect(progressSentence(summary(250_000, {}, null))).toContain('You are at the top level');
  });
});

// ── PUB-10 ─────────────────────────────────────────────────────────────────────────────────────

describe('PUB-10 VIP Program — public, identical for everyone', () => {
  it('guest: hero with a sign-up call to action, 5 tier cards, 29 levels, the comparison, example, FAQ and terms', () => {
    const html = render(<VipProgrammePage />, { auth: 'guest' });
    expect(html).toContain('Every settled bet moves you closer to your next reward');
    expect(html).toContain('Create free account');
    expect(html).not.toContain('Open my VIP dashboard');
    expect(html).toContain('VIP status never changes odds, payouts or results.');
    expect(html).toContain('Terms apply');
    for (const t of ['bronze', 'silver', 'gold', 'platinum', 'diamond']) {
      expect(html).toContain(`data-testid="tier-card-${t}"`);
    }
    // the example tier is labelled as an example, never as the visitor's own
    expect(html).toContain('Example tier');
    expect(html).not.toContain('data-current="true"');
    expect(html).not.toContain('Your tier</span>');
    expect(html).toContain('Example only — sign in to see your own tier');
    for (const l of VIP_LEVELS) expect(html).toContain(`data-testid="level-row-${l.level}"`);
    expect(html).toContain('Same for every tier');
    expect(html).toContain('2.00–15.00'); // Gold level-up reward range
    expect(html).toContain('4.00 per 1,000 pts');
    expect(html).toContain('+500 pts');
    expect(html).toContain('5.30'); // worked example: 1,326 × 4.00 ÷ 1,000
    expect(html).toContain('VIP programme terms');
    expect(html).toContain(`Version ${VIP_TERMS_VERSION}`);
    expect(html).toContain('Does my VIP tier change my odds or results?');
    expect(html).toContain('never expires');
    expect(html).toContain('DEMO credits');
    noLeaks(html);
  });

  it('member: the CTA opens the dashboard and the own tier is highlighted with real progress', () => {
    const html = render(<VipProgrammePage />, { auth: 'member', data: [[ME, summary(12840)]] });
    expect(html).toContain('Open my VIP dashboard');
    expect(html).not.toContain('Create free account');
    expect(html).toContain('Your tier');
    expect(html).toContain('12,840 / 20,000 pts');
    expect(html).toContain('data-testid="tier-card-gold"');
    noLeaks(html);
  });

  it('loading auth state keeps the call to action disabled (no flash of a wrong CTA)', () => {
    const html = render(<VipProgrammePage />, { auth: 'loading' });
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-testid="vip-cta-guest"|data-testid="vip-cta-guest"[^>]*disabled/);
  });
});

// ── USR-V1 ─────────────────────────────────────────────────────────────────────────────────────

describe('USR-V1 VIP — current level and progress', () => {
  const page = (d: VipSummaryView | undefined, auth: Auth = 'member') =>
    render(<VipLevelPage />, { auth, data: d ? [[ME, d]] : [] });

  it('Gold III: hero, track, the weekly reward with an enabled claim button, the ladder, benefits and the RG card', () => {
    const html = page(summary(12840));
    expect(html).toContain('Gold III');
    expect(html).toContain('Level 14 of 29');
    expect(html).toContain('12,840');
    expect(html).toContain('/ 20,000 status points to Platinum');
    expect(html).toContain('1,160 points to Level 15 (Gold IV)');
    expect(html).toContain('See what Platinum unlocks');
    expect(html).toContain('This week’s VIP reward');
    expect(html).toContain('Claim 5.30 DEMO credits');
    expect(html).not.toMatch(/data-testid="vip-claim-weekly"[^>]*disabled/);
    expect(html).toContain('nothing expires');
    for (const n of [12, 13, 14, 15, 16, 17, 18]) expect(html).toContain(`data-testid="ladder-${n}"`);
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('Your Gold benefits');
    expect(html).toContain('How you earn status points');
    expect(html).toContain('Play within your limits');
    expect(html).toContain('Rewards</span>');
    noLeaks(html);
  });

  it('no weekly reward ready: the estimate comes from the published rate with a real calculation time', () => {
    const html = page(summary(12840, {}, null));
    expect(html).toContain('Your weekly reward');
    expect(html).toContain('5.14');
    expect(html).toContain('1,286 points');
    expect(html).toContain('4.00 DEMO credits per 1,000 points');
    expect(html).toContain('Mon 7 Dec, 10:00 UTC');
    expect(html).not.toContain('Claim 5');
    noLeaks(html);
  });

  it('Bronze: honest about weekly rewards starting at Silver, no claim button, points still to go', () => {
    const html = page(summary(120, {}, null));
    expect(html).toContain('Bronze I');
    expect(html).toContain('Weekly rewards start at Silver');
    expect(html).toContain('2,380 points to go');
    expect(html).toContain('Starting level');
    noLeaks(html);
  });

  it('Diamond: top tier, no next tier and no "see what unlocks" promise', () => {
    const html = page(summary(250_000, {}, null));
    expect(html).toContain('Diamond VI');
    expect(html).toContain('See all tiers');
    expect(html).toContain('status points · top tier');
    noLeaks(html);
  });

  it('a break: the notice explains it and the claim button is disabled; nothing is lost', () => {
    const html = page(summary(12840, { eligibility: BREAK, accruing: false }));
    expect(html).toContain('data-testid="vip-blocked"');
    expect(html).toContain('You are on a break');
    expect(html).toContain('until 2 Dec 2026, 10:00 UTC');
    expect(html).toMatch(/data-testid="vip-claim-weekly"[^>]*disabled|disabled[^>]*data-testid="vip-claim-weekly"/);
    noLeaks(html);
  });

  it('a restricted region says so without any bypass hint', () => {
    const html = page(summary(12840, { eligibility: REGION }));
    expect(html).toContain('The VIP Club is not available in your region');
    noLeaks(html);
  });

  it('loading → skeleton (never blank); failed request → error with Try again (never an endless skeleton); guest → sign-in gate', () => {
    expect(page(undefined)).toContain('aria-busy="true"');
    const failed = render(<VipLevelPage />, {
      errors: [[ME, new ApiRequestError(500, '/vip/me', 'boom', 'INTERNAL_ERROR', 'req-1', undefined, undefined)]],
    });
    expect(failed).toContain('Try again');
    expect(failed).not.toContain('aria-busy="true"');
    const guest = page(undefined, 'guest');
    expect(guest).toContain('data-testid="vip-signin-gate"');
    expect(guest).toContain('Sign in to see your VIP level');
    expect(guest).not.toContain('Gold III');
    expect(page(undefined, 'loading')).toContain('aria-busy="true"');
  });
});

// ── USR-V2 ─────────────────────────────────────────────────────────────────────────────────────

describe('USR-V2 VIP — points and points history', () => {
  const page = (d: VipPointsView | undefined, auth: Auth = 'member') =>
    render(<VipPointsPage />, { auth, data: d ? [[POINTS, d]] : [] });

  it('KPIs, history with the running balance, weekly bars, roll-off and what does not earn points', () => {
    const html = page(pointsView());
    expect(html).toContain('Status points');
    expect(html).toContain('+1,286');
    expect(html).toContain('To Platinum');
    expect(html).toContain('7,160');
    expect(html).toContain('Points history');
    expect(html).toContain('Orbit Rush');
    expect(html).toContain('Level up — Gold III (Level 14)');
    expect(html).toContain('+36');
    expect(html).toContain('12,840');
    expect(html).toContain('1–3 of 3');
    expect(html).toContain('Points by week');
    expect(html).toContain('Roll-off schedule');
    expect(html).toContain('With no further play you keep Gold until');
    expect(html).toContain('What doesn’t earn points');
    expect(html).toContain('Export CSV');
    for (const f of ['all', 'originals', 'table', 'vip']) expect(html).toContain(`data-testid="vip-filter-${f}"`);
    noLeaks(html);
  });

  it('a bet settled during a break is shown with 0 points and says why', () => {
    const html = page(pointsView());
    expect(html).toContain('settled during a break, earns no points');
  });

  it('seeded DEMO history is labelled as such', () => {
    const html = page(pointsView({}, [historyItem({ source: 'demo_seed' })]));
    expect(html).toContain('Demo history');
  });

  it('empty history: an empty state with the next step (not an error, not a table of headers)', () => {
    const html = page(pointsView({ history: { items: [], page: 1, pageSize: 8, total: 0 } }, []));
    expect(html).toContain('No points yet');
    expect(html).toContain('Browse games');
    expect(html).not.toContain('data-testid="vip-history-table"');
  });

  it('a break shows the notice; the points page stays readable', () => {
    const html = page(pointsView({ eligibility: BREAK, accruing: false }));
    expect(html).toContain('You are on a break');
    expect(html).toContain('Points history');
    noLeaks(html);
  });

  it('loading → skeleton; failed → Try again; guest → sign-in gate', () => {
    expect(page(undefined)).toContain('aria-busy="true"');
    const failed = render(<VipPointsPage />, {
      errors: [[POINTS, new ApiRequestError(503, '/vip/points', 'maintenance', 'SERVICE_UNAVAILABLE', undefined, undefined, undefined)]],
    });
    expect(failed).toContain('Try again');
    expect(page(undefined, 'guest')).toContain('data-testid="vip-signin-gate"');
  });
});

// ── USR-V3 ─────────────────────────────────────────────────────────────────────────────────────

describe('USR-V3 VIP — rewards (claim states)', () => {
  const page = (d: VipRewardsView | undefined, auth: Auth = 'member') =>
    render(<VipRewardsPage />, { auth, data: d ? [[REWARDS, d]] : [] });

  it('available: each reward with its terms next to the Claim button, the total, Claim all, coming up and the history', () => {
    const html = page(rewardsView());
    expect(html).toContain('Ready to claim');
    expect(html).toContain('10.30');
    expect(html).toContain('Level-up — Gold III (Level 14)');
    expect(html).toContain('Weekly reward — Gold');
    expect(html.match(/data-testid="vip-claim"/g)).toHaveLength(2);
    expect(html).toContain('Claim all · 10.30 DEMO credits');
    expect(html).not.toMatch(/data-testid="vip-claim"[^>]*disabled/);
    expect(html).toContain('never expires');
    expect(html).toContain('no wagering');
    expect(html).toContain('Reached 25 Nov 2026, 19:30 UTC');
    expect(html).toContain('Calculated Mon 30 Nov, 10:00 UTC');
    // coming up: locked level-up with progress, scheduled weekly reward with its real time
    expect(html).toContain('Coming up');
    expect(html).toContain('Level-up · Gold IV');
    expect(html).toContain('Locked');
    expect(html).toContain('Scheduled');
    expect(html).toContain('Mon 7 Dec, 10:00 UTC');
    // history: claimed + expired badges, paid to the play balance
    expect(html).toContain('Reward history');
    expect(html).toContain('Claimed');
    expect(html).toContain('Expired');
    expect(html).toContain('Play balance');
    expect(html).toContain('Rakeback and cashback are claimed in');
    noLeaks(html);
  });

  it('one reward: no "Claim all" button (it would duplicate the single claim)', () => {
    const html = page(rewardsView({ claimable: [reward()], claimableTotal: '5.30' }));
    expect(html).toContain('data-testid="vip-claim"');
    expect(html).not.toContain('data-testid="vip-claim-all"');
  });

  it('nothing to claim: an empty state that explains how rewards appear, with the claimed history below', () => {
    const html = page(rewardsView({ claimable: [], claimableTotal: '0.00' }));
    expect(html).toContain('Nothing to claim right now');
    expect(html).not.toContain('data-testid="vip-claim"');
    expect(html).toContain('Reward history');
  });

  it('a break: every claim button is disabled and the page says the rewards are kept', () => {
    const html = page(rewardsView({ eligibility: BREAK }));
    expect(html).toContain('You are on a break');
    expect(html.match(/data-testid="vip-claim"[^>]*disabled|disabled[^>]*data-testid="vip-claim"/g)).toHaveLength(2);
    expect(html).toMatch(/data-testid="vip-claim-all"[^>]*disabled|disabled[^>]*data-testid="vip-claim-all"/);
    expect(html).toContain('Claims are paused');
    expect(html).toContain('Your rewards are kept');
    noLeaks(html);
  });

  it('a reward with a real expiry shows the date next to the claim button', () => {
    const html = page(rewardsView({ claimable: [reward({ expiresAt: '2026-12-10T10:00:00.000Z' })], claimableTotal: '5.30' }));
    expect(html).toContain('Claim before 10 Dec 2026, 10:00 UTC');
  });

  it('empty history, more history to load, loading, failed, guest', () => {
    expect(page(rewardsView({ history: { items: [], total: 0 } }))).toContain('No claimed rewards yet');
    const more = page(
      rewardsView({ history: { items: rewardsView().history.items, total: 45 } }),
    );
    expect(more).toContain('Load more');
    expect(more).toContain('Showing 2 of 45');
    expect(page(undefined)).toContain('aria-busy="true"');
    const failed = render(<VipRewardsPage />, {
      errors: [[REWARDS, new ApiRequestError(500, '/vip/rewards', 'boom', 'INTERNAL_ERROR', undefined, undefined, undefined)]],
    });
    expect(failed).toContain('Try again');
    expect(page(undefined, 'guest')).toContain('data-testid="vip-signin-gate"');
  });
});

// ── USR-V4 ─────────────────────────────────────────────────────────────────────────────────────

describe('USR-V4 VIP — benefits and tier comparison', () => {
  const page = (d: VipSummaryView | undefined, auth: Auth = 'member') =>
    render(<VipBenefitsPage />, { auth, data: d ? [[ME, d]] : [] });

  it('five tier cards with the own tier marked, the table, "same for every tier", what Platinum adds and what VIP never changes', () => {
    const html = page(summary(12840));
    expect(html).toContain('All five tiers');
    expect(html).toContain('data-current="true"');
    expect(html).toContain('Your tier');
    expect(html).toContain('Compare tiers');
    for (const key of ['levels', 'points', 'levelup', 'weekly', 'monthly']) expect(html).toContain(`data-testid="cmp-${key}"`);
    for (const key of ['odds', 'verification', 'withdrawals', 'rg']) expect(html).toContain(`data-testid="same-${key}"`);
    expect(html).toContain('What Platinum adds for you');
    expect(html).toContain('12,840 / 20,000 pts');
    expect(html).toContain('What VIP never changes');
    expect(html).toContain('25.00–60.00');
    noLeaks(html);
  });

  it('the table is the published one: no invite-only perks, no VIP host, no tournaments', () => {
    const html = page(summary(12840));
    expect(html).not.toMatch(/invitational|VIP host|priority (support|queue)|VIP tournaments/i);
  });

  it('top tier: nothing next to unlock; loading / failed / guest', () => {
    expect(page(summary(250_000, {}, null))).toContain('You are at the top tier');
    expect(page(undefined)).toContain('aria-busy="true"');
    const failed = render(<VipBenefitsPage />, {
      errors: [[ME, new ApiRequestError(500, '/vip/me', 'boom', 'INTERNAL_ERROR', undefined, undefined, undefined)]],
    });
    expect(failed).toContain('Try again');
    const guest = page(undefined, 'guest');
    expect(guest).toContain('Sign in to see your place in the tiers');
  });
});


// ── verify2 fx4: regressions of the independent verification ────────────────────────────────────────────────

describe('verify2 · reward history says "nothing credited" only when nothing was booked (runner#5)', () => {
  const page = (items: VipRewardView[]) =>
    render(<VipRewardsPage />, {
      data: [[REWARDS, rewardsView({ history: { items, total: items.length } })]],
    });
  const seededUncredited = reward({
    id: 'r-seed-old',
    title: 'Weekly reward — Gold (old)',
    state: 'claimed',
    claimedAt: '2026-11-10T10:00:00.000Z',
    source: 'demo_seed',
    credited: false,
  });
  const seededButClaimed = reward({
    id: 'r-seed-claimed',
    title: 'Weekly reward — Gold (claimed by the tester)',
    state: 'claimed',
    claimedAt: '2026-12-01T03:38:00.000Z',
    source: 'demo_seed',
    credited: true,
  });
  it('a seeded reward the player really claimed IS credited: Play balance, no "nothing credited"', () => {
    const html = page([seededButClaimed]);
    expect(html).not.toContain('nothing credited');
    expect(html).toContain('Play balance');
    expect(html).toContain('data-credited="true"');
  });
  it('a history row marked claimed without a credit says so, wherever it came from', () => {
    const html = page([seededUncredited]);
    expect(html).toContain('demo history, nothing credited');
    expect(html).toContain('data-credited="false"');
    expect(html).not.toContain('Play balance');
    // an earned reward that was credited never gets the label
    expect(page([reward({ state: 'claimed', claimedAt: '2026-12-01T03:00:00.000Z', credited: true })])).not.toContain(
      'nothing credited',
    );
  });
  it('the label follows `credited`, never `source`: an earned-but-uncredited row is labelled too', () => {
    expect(page([reward({ state: 'claimed', claimedAt: '2026-12-01T03:00:00.000Z', source: 'earned', credited: false })])).toContain(
      'nothing credited',
    );
  });
  it('the history card has no stray screen-reader count (the page size used to be read out)', () => {
    expect(page([seededUncredited])).not.toMatch(/<span class="sr-only">\d+<\/span>/);
  });
});

describe('verify2 · a break never promises the tier is kept (truth#4)', () => {
  it('break and self-exclusion say only unclaimed rewards are kept and that status points still roll off', () => {
    for (const reason of ['cooling_off', 'self_excluded'] as const) {
      const body = blockedCopy({ reason, endsAt: '2026-12-02T10:00:00.000Z' }).body;
      expect(body, reason).toContain('Unclaimed rewards are kept');
      expect(body, reason).toMatch(/rolling 365-day total/);
      expect(body, reason).toMatch(/older points still roll off/);
      expect(body, reason).toMatch(/your tier can drop/);
      expect(body, reason).not.toMatch(/tier, level and unclaimed rewards are kept|Nothing is lost/);
    }
  });
  it('FAQ #5 (shared terms) says the same, and no VIP page repeats the old promise', () => {
    const a = VIP_FAQ.find((f) => f.q.startsWith('What happens during a break'))!.a;
    expect(a).toContain('Unclaimed rewards are kept.');
    expect(a).toMatch(/rolling 365-day total, so older points still roll off during a break and your tier can drop once they do/);
    expect(a).not.toMatch(/Your tier and unclaimed rewards are kept/);
    const html = render(<VipProgrammePage />, { auth: 'guest' });
    expect(html).not.toMatch(/tier and unclaimed rewards are kept|tier, level and unclaimed rewards are kept/);
  });
});

describe('verify2 · "a reward at every one of 29 levels" was false: level 1 pays nothing (truth#12)', () => {
  it('the table has 29 levels and 28 rewarded ones, counted from VIP_LEVELS', () => {
    expect(VIP_LEVELS.filter((l) => l.reward === null).map((l) => l.level)).toEqual([1]);
    expect(REWARDED_LEVELS).toBe(VIP_LEVELS.length - 1);
  });
  it('the public page says "a reward for every level you reach after the first" and never "one reward each / every one of 29"', () => {
    const html = render(<VipProgrammePage />, { auth: 'guest' });
    expect(html).toContain('A reward for every level you reach after the first');
    expect(html).toContain('29 levels, a reward for each level after the first');
    expect(html).toContain('Level 1 is where everyone starts and pays nothing');
    expect(html).not.toMatch(/every one of 29|one reward each|reward at every (new )?level/i);
  });
});

describe('verify2 · numbers and claims come from the published terms (truth#22)', () => {
  it('"Level n of N" and the expiry wording derive from the constants', () => {
    expect(levelOf(14)).toBe(`Level 14 of ${VIP_LEVELS.length}`);
    expect(rewardExpiry(null)).toMatchObject({ never: true, one: 'never expires', many: 'never expire', noun: 'no expiry' });
    // a window set by the owner changes every sentence at once — nothing keeps saying "never expires"
    const windowed = rewardExpiry(30);
    expect(windowed.never).toBe(false);
    for (const t of [windowed.one, windowed.many, windowed.noun, windowed.nothing, windowed.claim]) {
      expect(t).toContain('30');
      expect(t).not.toMatch(/never|nothing expires|no expiry|whenever you like/);
    }
  });
});

describe('verify2 · points KPI reads as progress between two tiers (runner#13)', () => {
  it('"40% of 20,000" became "% of the way from Gold to Platinum"', () => {
    const html = render(<VipPointsPage />, { data: [[POINTS, pointsView()]] });
    expect(html).toMatch(/\d+% of the way from Gold to Platinum \(20,000 pts\)/);
    expect(html).not.toMatch(/\d+% of 20,000/);
  });
});

describe('verify2 · accessibility and motion (truth#21)', () => {
  it('the rewards-ready badge is visually hidden text, not an aria-label on a role-less span', () => {
    const html = render(<VipRewardsPage />, { data: [[REWARDS, rewardsView()]] });
    expect(html).toMatch(/<span class="sr-only">2 ready to claim<\/span>/);
    expect(html).not.toMatch(/<span[^>]*aria-label="\d+ ready to claim"/);
  });
  it('the tier carousel is a labelled, keyboard-focusable scroll region', () => {
    const html = renderToStaticMarkup(<TierCarousel current="gold" />);
    expect(html).toMatch(/role="region"[^>]*tabindex="0"[^>]*aria-label="Tier cards, scroll sideways"|tabindex="0"[^>]*aria-label="Tier cards, scroll sideways"/);
  });
  it('programmatic scrolling jumps for visitors who asked for reduced motion', () => {
    const g = globalThis as unknown as { window?: unknown };
    const before = g.window;
    try {
      g.window = { matchMedia: (q: string) => ({ matches: q.includes('prefers-reduced-motion') }) };
      expect(prefersReducedMotion()).toBe(true);
      g.window = { matchMedia: () => ({ matches: false }) };
      expect(prefersReducedMotion()).toBe(false);
      g.window = {};
      expect(prefersReducedMotion()).toBe(false);
    } finally {
      if (before === undefined) delete g.window;
      else g.window = before;
    }
    expect(prefersReducedMotion()).toBe(false); // no window (server render)
  });
});

describe('verify2 · no dead end in the pause notices (truth#24)', () => {
  it('a suspension or hold points at the account status page and says nobody answers support messages in this DEMO', () => {
    for (const reason of ['suspended', 'gaming_blocked'] as const) {
      const html = render(<BlockedNotice eligibility={{ canClaim: false, blocked: { reason, endsAt: null } }} />);
      expect(html, reason).toContain('nobody answers support messages');
      expect(html, reason).toContain('href="/restricted"');
      expect(html, reason).not.toMatch(/Contact support|href="\/support"/);
    }
  });
  it('the programme FAQ box does not offer support that does not answer', () => {
    const html = render(<VipProgrammePage />, { auth: 'guest' });
    expect(html).toContain('In this DEMO build nobody answers support messages');
    expect(html).not.toContain('Contact support');
    expect(html).not.toMatch(/Our support team answers/);
  });
});

// ── verify3 fx6: touch targets, the finish-setup state and the process claim ──────────────────────────────────────

/** Every button-styled control must reach 44 px on a phone (sizes S / M are 32 / 40 px): `max-tablet:min-h-11` (verify3 runner#3 / truth#7). */
const smallTouchTargets = (html: string): string[] =>
  [...html.matchAll(/<(?:a|button)\b[^>]*data-slot="(?:button|icon-button)"[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => {
      const cls = /class="([^"]*)"/.exec(tag)?.[1] ?? '';
      return /\b(?:h-8|h-9|h-10|size-8|size-9|size-10)\b/.test(cls) && !/(?:max-tablet:|^|\s)min-h-11\b/.test(cls);
    })
    .map((tag) => tag.slice(0, 140));

describe('verify3 truth#7 / runner#3 — VIP controls reach 44 px on a phone', () => {
  const pages: Record<string, string> = {
    programme: render(<VipProgrammePage />, { auth: 'guest' }),
    'programme (member)': render(<VipProgrammePage />, { data: [[ME, summary(12840)]] }),
    level: render(<VipLevelPage />, { data: [[ME, summary(12840)]] }),
    'level (break)': render(<VipLevelPage />, { data: [[ME, { ...summary(12840), eligibility: BREAK }]] }),
    points: render(<VipPointsPage />, { data: [[POINTS, pointsView()]] }),
    rewards: render(<VipRewardsPage />, { data: [[REWARDS, rewardsView()]] }),
    benefits: render(<VipBenefitsPage />, { data: [[ME, summary(12840)]] }),
    blocked: render(<BlockedNotice eligibility={REGION} />),
  };
  for (const [name, html] of Object.entries(pages)) {
    it(`${name}: no button under 44 px`, () => {
      expect(smallTouchTargets(html)).toEqual([]);
    });
  }
  it('the carousel arrows are 44 × 44 on a phone', () => {
    const html = renderToStaticMarkup(<TierCarousel current="gold" />);
    for (const label of ['Previous tiers', 'Next tiers']) {
      const tag = html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? '';
      expect(tag, label).toMatch(/max-tablet:min-h-11/);
      expect(tag, label).toMatch(/max-tablet:min-w-11/);
    }
    expect(smallTouchTargets(html)).toEqual([]);
  });
});

describe('verify3 truth#12 — the terms promise no notice period the build has no mechanism for', () => {
  it('no "30 days’ notice" on the public terms or the member benefits page; the version in force is printed instead', () => {
    const t = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const terms = t(render(<VipProgrammePage />, { auth: 'guest' }));
    const benefits = t(render(<VipBenefitsPage />, { data: [[ME, summary(12840)]] }));
    for (const x of [terms, benefits]) expect(x).not.toMatch(/30 days.{0,3} notice/);
    expect(terms).toContain(`Version ${VIP_TERMS_VERSION}`);
    expect(benefits).toContain(`the version in force is ${VIP_TERMS_VERSION}`);
  });
});
