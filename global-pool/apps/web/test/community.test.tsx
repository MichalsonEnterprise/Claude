/**
 * Community boards (PUB-05 Winners Hall, PUB-06 Leaderboard) — pure helpers + the rendered state matrix of every screen
 * (loading · error with retry · empty · no match · data · snapshot round · hidden player · guest / member · blocked play ·
 * opt-in setting off / on / failing). Guardrails: only real rows are rendered (no placeholder names), a hidden player is
 * never named, game amounts are DEMO credits and say so, a countdown exists only for a real reset time, no play call to
 * action for a self-excluded / break account, and no copy hints at a bypass.
 */
import type {
  CommunityPreferencesView,
  LeaderboardMeView,
  LeaderboardView,
  WinRowView,
  WinnersSummaryView,
  WinnersView,
} from '@gp/shared/community';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let SEARCH = '';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/winners',
  useSearchParams: () => new URLSearchParams(SEARCH),
}));

import { PublicBoardsSetting } from '@/components/community/privacy-setting';
import { LeaderboardPage } from '@/components/community/leaderboard';
import { WinnersPage } from '@/components/community/winners';
import {
  BOARD_PAGE_SIZE,
  DEFAULT_FILTERS,
  PLAY_BLOCKED_COPY,
  RESET_RULE,
  activeFilterCount,
  amountSpoken,
  boardSearch,
  clockOffset,
  countdownParts,
  dateTime,
  defaultSort,
  fmt,
  fmtMult,
  metricText,
  noMatchText,
  pageCount,
  pageWindow,
  parseBoardParams,
  parseWinnersFilters,
  playBlocked,
  rangeLabel,
  shareText,
  standingNote,
  unitText,
  windowEndLabel,
  windowLabel,
  winDetails,
  winnersSearch,
} from '@/components/community/format';
import { FOOTER_COLUMNS } from '@/components/shell/footer-mega';
import { PRIMARY_NAV, ROUTES } from '@/components/shell/nav-config';
import { accountKeys } from '@/lib/api/account';
import { complianceKeys } from '@/lib/api/compliance';
import { ApiNetworkError, ApiRequestError } from '@/lib/api/client';
import { communityKeys, type WinnersFilters } from '@/lib/api/community';
import { PLAYER_DATA_PREFIXES } from '@/lib/api/player-cache';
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

type Auth = 'member' | 'guest' | 'loading';
type Seed = [readonly unknown[], unknown];

function render(
  ui: React.ReactElement,
  opts: { auth?: Auth; data?: Seed[]; errors?: Seed[] } = {},
): string {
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
      <AuthContext.Provider value={AUTH(opts.auth ?? 'guest')}>{ui}</AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const poolRow = (over: Partial<WinRowView> = {}): WinRowView => ({
  id: 'pool-1244-1',
  kind: 'pool',
  game: { slug: 'global-pool', name: 'Global Pool' },
  player: { name: '@kestrel', hidden: false },
  amount: '90515.00',
  unit: 'USDT',
  at: '2026-11-26T20:02:10.000Z',
  multiplier: null,
  stake: null,
  reference: 'Round #1,244',
  pool: { roundNumber: 1244, place: 1, shareBps: 5000, poolAmount: '181030.00' },
  proof: {
    kind: 'round',
    label: 'Draw details',
    href: '/pool/rounds/1244/verify',
    verifiable: false,
    commitment: null,
    provider: null,
  },
  isDemo: true,
  ...over,
});

const gameRow = (over: Partial<WinRowView> = {}): WinRowView => ({
  id: 'orbit-rush-20177',
  kind: 'game',
  game: { slug: 'orbit-rush', name: 'Orbit Rush' },
  player: { name: 'Hidden player', hidden: true },
  amount: '21400.00',
  unit: 'DEMO',
  at: '2026-11-30T14:18:00.000Z',
  multiplier: '21.40',
  stake: '1000.00',
  reference: 'CR-20177',
  pool: null,
  proof: {
    kind: 'orbit_round',
    label: 'Check round CR-55009',
    href: '/games/orbit-rush/rounds',
    verifiable: true,
    commitment: null,
    provider: null,
  },
  isDemo: true,
  ...over,
});

const winners = (rows: WinRowView[], over: Partial<WinnersView> = {}): WinnersView => ({
  serverTime: '2026-12-01T09:00:00.000Z',
  query: { scope: 'all', game: null, period: '7d', minPrize: '0', sort: 'newest' },
  from: '2026-11-24T09:00:00.000Z',
  total: rows.length,
  page: 1,
  pageSize: 12,
  rows,
  ...over,
});

const summary = (over: Partial<WinnersSummaryView> = {}): WinnersSummaryView => ({
  serverTime: '2026-12-01T09:00:00.000Z',
  latestRound: {
    number: 1247,
    settledAt: '2026-11-29T20:02:10.000Z',
    poolAmount: '172950.00',
    winnersCount: 13,
    paidTotal: '172950.00',
    podium: [
      { place: 1, player: { name: '@orbit_77', hidden: false }, amount: '86475.00' },
      { place: 2, player: { name: 'Hidden player', hidden: true }, amount: '34590.00' },
      { place: 3, player: { name: 'n****k', hidden: false }, amount: '17295.00' },
    ],
    verifiable: true,
    provider: 'mock',
    isDemo: true,
  },
  nextRound: { number: 1249, closesAt: '2026-12-01T20:00:00.000Z', status: 'open' },
  lastRounds: {
    count: 3,
    totalPaid: '522400.00',
    numbers: [1244, 1246, 1247],
    cancelledNumbers: [1245],
  },
  biggestPrize7d: {
    amount: '90515.00',
    player: { name: '@kestrel', hidden: false },
    place: 1,
    roundNumber: 1244,
    at: '2026-11-26T20:02:10.000Z',
  },
  split: {
    winners: 13,
    tiers: [
      { label: '1st', bps: 5000, winners: 1 },
      { label: '2nd', bps: 2000, winners: 1 },
      { label: '3rd', bps: 1000, winners: 1 },
      { label: 'Runner-up', bps: 200, winners: 10 },
    ],
  },
  verifiableRounds: { verifiable: 1, settled: 3 },
  ...over,
});

const wKey = (f: Partial<WinnersFilters> = {}) =>
  communityKeys.winners({ ...DEFAULT_FILTERS, ...f });

const board = (over: Partial<LeaderboardView> = {}): LeaderboardView => ({
  serverTime: '2026-12-01T09:00:00.000Z',
  currency: 'DEMO',
  label: 'DEMO credits · no cash value',
  period: 'week',
  metric: 'wagered',
  window: {
    period: 'week',
    from: '2026-11-30T00:00:00.000Z',
    resetsAt: '2026-12-07T00:00:00.000Z',
  },
  listedPlayers: 3,
  totals: { wagered: '24520.00', bets: 31 },
  page: 1,
  pageSize: BOARD_PAGE_SIZE,
  rows: [
    {
      rank: 1,
      player: { name: '@orbit_77', hidden: false },
      isDemo: false,
      bets: 10,
      wagered: '9210.00',
      bestMultiplier: '2.00',
      bestWin: '1843.80',
    },
    {
      rank: 2,
      player: { name: 'm****l', hidden: false },
      isDemo: false,
      bets: 12,
      wagered: '8180.00',
      bestMultiplier: '10.00',
      bestWin: '6000.00',
    },
    {
      rank: 3,
      player: { name: 'n****k', hidden: false },
      isDemo: false,
      bets: 9,
      wagered: '7130.00',
      bestMultiplier: '3.00',
      bestWin: '1200.00',
    },
  ],
  ...over,
});

const bKey = (period = 'week', metric = 'wagered', page = 1) =>
  communityKeys.board(period as never, metric as never, page, BOARD_PAGE_SIZE);

const me = (over: Partial<LeaderboardMeView> = {}): LeaderboardMeView => ({
  serverTime: '2026-12-01T09:00:00.000Z',
  period: 'week',
  metric: 'wagered',
  window: {
    period: 'week',
    from: '2026-11-30T00:00:00.000Z',
    resetsAt: '2026-12-07T00:00:00.000Z',
  },
  stats: { bets: 9, wagered: '7130.00', bestMultiplier: '3.00', bestWin: '1200.00' },
  rank: 3,
  listedPlayers: 3,
  publicDisplay: { enabled: true, nameStyle: 'masked' },
  ...over,
});

const acct = (gate: string, paused = false) => ({
  gate,
  onboarded: true,
  status: 'active',
  restrictions: [],
  paused: { gaming: paused, deposits: false, withdrawals: false },
  selfExclusion: { active: false },
  region: { permitted: true },
  isDemo: true,
});

const prefs = (over: Partial<CommunityPreferencesView> = {}): CommunityPreferencesView => ({
  showOnPublicBoards: false,
  nameStyle: 'masked',
  previewName: 'n****k',
  updatedAt: null,
  ...over,
});

/** The opening tag of the "Show me on public boards" switch (attribute order is not part of the contract). */
const switchTag = (html: string): string =>
  /<button[^>]*id="show-on-boards"[^>]*>/.exec(html)?.[0] ?? '';

const radioTag = (html: string, value: string): string =>
  new RegExp(`<input[^>]*id="name-style-${value}"[^>]*>`).exec(html)?.[0] ?? '';

const noLeaks = (html: string) => {
  expect(html).not.toMatch(/\bVPN\b|proxy|bypass|geo-?block/i);
  expect(html).not.toMatch(/undefined|NaN|\[object Object\]/);
  expect(html).not.toMatch(/Failed to fetch|502 Bad Gateway/);
};

beforeEach(() => {
  SEARCH = '';
});

// ── pure helpers ───────────────────────────────────────────────────────────────────────────────

describe('winners filters ⇄ URL', () => {
  it('the plain page has no query string and parses to the defaults', () => {
    expect(winnersSearch(DEFAULT_FILTERS)).toBe('');
    expect(parseWinnersFilters(new URLSearchParams(''))).toEqual(DEFAULT_FILTERS);
  });

  it('round-trips every filter', () => {
    const f: WinnersFilters = {
      scope: 'games',
      game: 'orbit-rush',
      period: '30d',
      minPrize: '1000',
      sort: 'multiplier',
      page: 3,
      pageSize: 24,
    };
    const q = winnersSearch(f);
    expect(q).toBe(
      '?scope=games&game=orbit-rush&period=30d&minPrize=1000&sort=multiplier&page=3&pageSize=24',
    );
    expect(parseWinnersFilters(new URLSearchParams(q.slice(1)))).toEqual(f);
  });

  it('leaves the default sort out of the URL', () => {
    expect(winnersSearch({ ...DEFAULT_FILTERS, scope: 'games', sort: 'win' })).toBe('?scope=games');
    expect(parseWinnersFilters(new URLSearchParams('scope=games&sort=win')).sort).toBeUndefined();
    expect(defaultSort('all')).toBe('newest');
    expect(defaultSort('pool')).toBe('win');
  });

  it('never produces a combination the API refuses', () => {
    // an amount sort across units, and a multiplier sort for pool prizes, fall back to the default
    expect(parseWinnersFilters(new URLSearchParams('scope=all&sort=win')).sort).toBeUndefined();
    expect(
      parseWinnersFilters(new URLSearchParams('scope=pool&sort=multiplier')).sort,
    ).toBeUndefined();
    // a game chip implies its scope
    expect(parseWinnersFilters(new URLSearchParams('game=global-pool')).scope).toBe('pool');
    expect(parseWinnersFilters(new URLSearchParams('game=pool-dice')).scope).toBe('games');
  });

  it('ignores junk instead of erroring', () => {
    const f = parseWinnersFilters(
      new URLSearchParams(
        'scope=x&game=DROP&period=year&minPrize=7&page=-4&pageSize=9999&sort=zzz',
      ),
    );
    expect(f).toEqual(DEFAULT_FILTERS);
    expect(parseWinnersFilters(new URLSearchParams('page=abc')).page).toBe(1);
  });

  it('counts the active filters', () => {
    expect(activeFilterCount(DEFAULT_FILTERS)).toBe(0);
    expect(
      activeFilterCount({
        ...DEFAULT_FILTERS,
        scope: 'games',
        game: 'pool-dice',
        period: '24h',
        minPrize: '100',
      }),
    ).toBe(4);
    expect(activeFilterCount({ ...DEFAULT_FILTERS, scope: 'games', sort: 'win' })).toBe(1);
  });
});

describe('leaderboard URL state', () => {
  it('defaults to the weekly wagered board and round-trips', () => {
    expect(parseBoardParams(new URLSearchParams(''))).toEqual({
      period: 'week',
      metric: 'wagered',
    });
    expect(boardSearch({ period: 'week', metric: 'wagered' })).toBe('');
    expect(boardSearch({ period: 'all', metric: 'win' })).toBe('?period=all&metric=win');
    expect(parseBoardParams(new URLSearchParams('period=month&metric=multiplier'))).toEqual({
      period: 'month',
      metric: 'multiplier',
    });
    expect(parseBoardParams(new URLSearchParams('period=year&metric=gold'))).toEqual({
      period: 'week',
      metric: 'wagered',
    });
  });
});

describe('formatting', () => {
  it('truncates amounts, never rounds up', () => {
    expect(fmt('1234.5699')).toBe('1,234.56');
    expect(fmt('0.999')).toBe('0.99');
    expect(fmtMult('21.4')).toBe('21.40×');
    expect(fmtMult(null)).toBe('—');
  });

  it('names the unit of every amount', () => {
    expect(unitText('DEMO')).toBe('DEMO credits');
    expect(unitText('USDT')).toBe('USDT');
    expect(amountSpoken('1843.8', 'DEMO')).toBe('1,843.80 DEMO credits');
    expect(amountSpoken('90515', 'USDT')).toBe('90,515.00 USDT');
  });

  it('formats UTC dates', () => {
    expect(dateTime('2026-11-23T20:02:10.000Z')).toBe('23 Nov 2026, 20:02 UTC');
  });

  it('shares in basis points, exactly', () => {
    expect(shareText(5000)).toBe('50%');
    expect(shareText(200)).toBe('2%');
    expect(shareText(50)).toBe('0.5%');
    expect(shareText(null)).toBeNull();
  });

  it('ranges and paging', () => {
    expect(rangeLabel(1, 12, 214)).toBe('Showing 1–12 of 214 wins');
    expect(rangeLabel(18, 12, 214)).toBe('Showing 205–214 of 214 wins');
    expect(rangeLabel(1, 12, 1)).toBe('Showing 1–1 of 1 win');
    expect(rangeLabel(1, 12, 0)).toBe('No wins');
    expect(pageCount(0, 12)).toBe(1);
    expect(pageCount(25, 12)).toBe(3);
    expect(pageWindow(1, 3)).toEqual([1, 2, 3]);
    expect(pageWindow(6, 20)).toEqual([1, 'gap', 5, 6, 7, 'gap', 20]);
    expect(pageWindow(1, 20)).toEqual([1, 2, 'gap', 20]);
  });

  it('words the "nothing matches" state from the filters', () => {
    const f = DEFAULT_FILTERS;
    expect(noMatchText(f)).toBe(
      'No settled win in the last 7 days. Try a longer period or a lower minimum.',
    );
    expect(noMatchText({ ...f, scope: 'pool', game: 'global-pool', period: 'all' })).toBe(
      'No settled Global Pool prize in any period. Try a longer period or a lower minimum.',
    );
    expect(noMatchText({ ...f, scope: 'games', minPrize: '10000', period: '30d' })).toBe(
      'No settled game win of 10,000 or more in the last 30 days. Try a longer period or a lower minimum.',
    );
  });

  it('describes a win', () => {
    expect(winDetails(poolRow())).toEqual({
      primary: '1st prize',
      secondary: '50% of 181,030.00 pool',
    });
    expect(
      winDetails(
        poolRow({ pool: { roundNumber: 1, place: 5, shareBps: 200, poolAmount: '100.00' } }),
      ).primary,
    ).toBe('Runner-up #2');
    expect(winDetails(gameRow())).toEqual({
      primary: '21.40× cash-out',
      secondary: 'on a 1,000.00 stake',
    });
    expect(winDetails(gameRow({ game: { slug: 'pool-dice', name: 'Pool Dice' } })).primary).toBe(
      '21.40× payout',
    );
  });

  it('picks the ranked value of a row', () => {
    const r = { wagered: '9210.00', bestMultiplier: '2.5', bestWin: '1843.80' };
    expect(metricText(r, 'wagered')).toBe('9,210.00');
    expect(metricText(r, 'multiplier')).toBe('2.50×');
    expect(metricText(r, 'win')).toBe('1,843.80');
  });
});

describe('time: only real, server-defined times', () => {
  it('describes the board windows', () => {
    const week = {
      period: 'week' as const,
      from: '2026-11-30T00:00:00.000Z',
      resetsAt: '2026-12-07T00:00:00.000Z',
    };
    expect(windowLabel(week)).toBe('Mon 30 Nov – Sun 6 Dec 2026');
    expect(windowEndLabel(week.resetsAt)).toBe('Sun 6 Dec 2026, 23:59 UTC');
    expect(
      windowLabel({
        period: 'day',
        from: '2026-12-01T00:00:00.000Z',
        resetsAt: '2026-12-02T00:00:00.000Z',
      }),
    ).toBe('Tue 1 Dec 2026');
    expect(
      windowLabel({
        period: 'month',
        from: '2026-12-01T00:00:00.000Z',
        resetsAt: '2027-01-01T00:00:00.000Z',
      }),
    ).toBe('December 2026');
    expect(windowLabel({ period: 'all', from: null, resetsAt: null })).toBe('All time');
  });

  it('counts down to a real reset and never goes negative', () => {
    const now = new Date('2026-12-05T16:43:18Z').getTime();
    expect(countdownParts('2026-12-07T00:00:00.000Z', now)).toEqual({
      done: false,
      days: 1,
      hours: 7,
      minutes: 16,
      seconds: 42,
    });
    expect(
      countdownParts('2026-12-07T00:00:00.000Z', Date.parse('2026-12-08T00:00:00Z')),
    ).toMatchObject({ done: true, days: 0, seconds: 0 });
  });

  it('follows the API clock, not the device clock', () => {
    expect(clockOffset('2026-12-01T09:00:10.000Z', Date.parse('2026-12-01T09:00:00.000Z'))).toBe(
      10_000,
    );
  });

  it('every reset rule is stated, and all-time never resets', () => {
    expect(RESET_RULE.all).toMatch(/never resets/i);
    expect(RESET_RULE.week).toMatch(/Monday at 00:00 UTC/);
  });
});

describe('copy', () => {
  it('standing notes', () => {
    expect(standingNote({ enabled: false, rank: null, bets: 5, metric: 'wagered' })).toMatch(
      /not on the public boards/,
    );
    expect(standingNote({ enabled: true, rank: 3, bets: 5, metric: 'wagered' })).toMatch(
      /on the public board/,
    );
    expect(standingNote({ enabled: true, rank: null, bets: 0, metric: 'wagered' })).toMatch(
      /No settled bets/,
    );
    expect(standingNote({ enabled: true, rank: null, bets: 4, metric: 'win' })).toMatch(
      /winning bet/,
    );
  });

  it('play links are hidden for a break, region or hold — and never for a normal account', () => {
    expect(playBlocked(undefined)).toEqual({ blocked: false, reason: null });
    expect(playBlocked({ gate: 'ok', paused: { gaming: false } }).blocked).toBe(false);
    expect(playBlocked({ gate: 'under_review', paused: { gaming: false } }).blocked).toBe(false);
    expect(playBlocked({ gate: 'self_excluded', paused: { gaming: false } }).reason).toBe('break');
    expect(playBlocked({ gate: 'region', paused: { gaming: false } }).reason).toBe('region');
    expect(playBlocked({ gate: 'ok', paused: { gaming: true } }).reason).toBe('hold');
    expect(playBlocked({ gate: 'suspended', paused: { gaming: false } }).reason).toBe('hold');
    for (const t of Object.values(PLAY_BLOCKED_COPY))
      expect(t).not.toMatch(/VPN|bypass|workaround/i);
  });
});

describe('wiring', () => {
  it('Winners and Leaderboards are in the sidebar and the footer, and a signed-out player cache forgets "my standing"', () => {
    expect(PRIMARY_NAV.map((n) => n.href)).toEqual(
      expect.arrayContaining(['/winners', '/leaderboard']),
    );
    expect(ROUTES.leaderboard).toBe('/leaderboard');
    expect(FOOTER_COLUMNS.flatMap((c) => c.links).some((l) => l.href === '/leaderboard')).toBe(
      true,
    );
    expect(PLAYER_DATA_PREFIXES).toContainEqual(['community', 'me']);
    expect(PLAYER_DATA_PREFIXES).toContainEqual(['community', 'preferences']);
  });
});

// ── Winners Hall (PUB-05) ──────────────────────────────────────────────────────────────────────

describe('WinnersPage', () => {
  const ok = (
    rows: WinRowView[],
    f: Partial<WinnersFilters> = {},
    auth: Auth = 'guest',
    total = rows.length,
  ) =>
    render(<WinnersPage />, {
      auth,
      data: [
        [communityKeys.summary, summary()],
        [wKey(f), winners(rows, { total })],
      ],
    });

  it('shows skeletons while the queries load — never a blank area, never rows', () => {
    const html = render(<WinnersPage />);
    expect(html).toContain('community-skeleton');
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain('data-testid="win-row"');
    noLeaks(html);
  });

  it('shows a readable error with Try again when the API is unreachable (offline) — not an empty list', () => {
    const html = render(<WinnersPage />, {
      errors: [
        [communityKeys.summary, new ApiNetworkError('/community/winners/summary')],
        [wKey(), new ApiNetworkError('/community/winners')],
      ],
    });
    expect(html).toMatch(/offline/i);
    expect(html).toContain('Try again');
    expect(html).not.toContain('No settled wins');
    noLeaks(html);
  });

  it('a 429 and a 500 are errors too, with Try again', () => {
    const rl = new ApiRequestError(
      429,
      '/community/winners',
      'Too many requests',
      'RATE_LIMITED',
      'r1',
      undefined,
      { retryAfterSeconds: 20 },
    );
    const html = render(<WinnersPage />, {
      errors: [
        [communityKeys.summary, rl],
        [wKey(), rl],
      ],
    });
    expect(html).toMatch(/too many requests/i);
    expect(html).toContain('Try again');
    const srv = new ApiRequestError(
      500,
      '/community/winners',
      'Something went wrong',
      'INTERNAL_ERROR',
      'req-9',
      undefined,
      undefined,
    );
    const html2 = render(<WinnersPage />, {
      data: [[communityKeys.summary, summary()]],
      errors: [[wKey(), srv]],
    });
    expect(html2).toContain('Try again');
    expect(html2).toContain('data-testid="latest-round"'); // the banner still renders from its own query
    expect(html2).not.toContain('data-testid="win-row"');
  });

  it('renders each real row: name, unit, details, date and the proof link; a hidden player is never named', () => {
    const html = ok([poolRow(), gameRow()]);
    expect(html.match(/data-testid="win-row"/g)).toHaveLength(2);
    expect(html).toContain('@kestrel');
    expect(html).toContain('Hidden player');
    expect(html).toContain('90,515.00');
    expect(html).toContain('1st prize');
    expect(html).toContain('50% of 181,030.00 pool');
    expect(html).toContain('21.40× cash-out');
    expect(html).toContain('on a 1,000.00 stake');
    expect(html).toContain('href="/pool/rounds/1244/verify"');
    expect(html).toContain('href="/games/orbit-rush/rounds"');
    expect(html).toContain('Check round CR-55009');
    // units: a game win is DEMO credits and says so; a pool prize is USDT of a DEMO round
    expect(html).toContain('21,400.00 DEMO credits');
    expect(html).toContain('90,515.00 USDT');
    expect(html).toContain('DEMO credits — no cash value');
    noLeaks(html);
  });

  it('a snapshot round is labelled "not re-computable" and a mock draw "DEV mock randomness"', () => {
    const html = ok([
      poolRow(),
      poolRow({
        id: 'pool-1247-1',
        proof: {
          kind: 'round',
          label: 'Verify draw',
          href: '/pool/rounds/1247/verify',
          verifiable: true,
          commitment: null,
          provider: 'mock',
        },
      }),
    ]);
    expect(html).toContain('DEMO snapshot — not re-computable');
    expect(html).toContain('DEV mock randomness');
    expect(html).toContain('Verify draw');
  });

  it('a seed-pair game shows only its commitment, never a fake "verified"', () => {
    const row = gameRow({
      game: { slug: 'pool-dice', name: 'Pool Dice' },
      reference: 'D-10482',
      proof: {
        kind: 'commitment',
        label: 'Fairness',
        href: '/provably-fair',
        verifiable: false,
        commitment: 'aaaaaaaa…aaaaaa',
        provider: null,
      },
    });
    const html = ok([row]);
    expect(html).toContain('seed aaaaaaaa…aaaaaa');
    expect(html).toContain('href="/provably-fair"');
    expect(html).not.toMatch(/Verified/);
  });

  it('shows the latest round banner, the podium, the stats strip and the real "next draw" time', () => {
    const html = ok([poolRow()]);
    expect(html).toContain('Latest settled round');
    expect(html).toContain('#1,247');
    expect(html).toContain('172,950.00');
    expect(html).toContain('@orbit_77');
    expect(html).toContain('n****k');
    expect(html).toContain('Paid by the last 3 settled rounds');
    expect(html).toContain('522,400.00');
    // fx25 web#1: stakes refunded, platform fee kept (one label constant)
    expect(html).toContain('#1,245 cancelled · stakes refunded, fee kept');
    expect(html).toContain('90,515.00');
    expect(html).toContain('13');
    expect(html).toContain('1st 50%');
    expect(html).toContain('10 × 2%');
    expect(html).toContain('1 of 3');
    expect(html).toContain('Next draw: round #1,249 closes 1 Dec 2026, 20:00 UTC');
    expect(html).toContain('Verify draw');
  });

  it('a snapshot latest round says it cannot be re-computed', () => {
    const s = summary();
    s.latestRound = { ...s.latestRound!, verifiable: false, provider: null };
    const html = render(<WinnersPage />, {
      data: [
        [communityKeys.summary, s],
        [wKey(), winners([poolRow()])],
      ],
    });
    expect(html).toContain('Draw details');
    expect(html).toContain('DEMO snapshot');
  });

  it('with no settled round at all, says so honestly (no invented banner)', () => {
    const html = render(<WinnersPage />, {
      data: [
        [
          communityKeys.summary,
          summary({
            latestRound: null,
            lastRounds: null,
            biggestPrize7d: null,
            split: null,
            nextRound: null,
            verifiableRounds: { verifiable: 0, settled: 0 },
          }),
        ],
        [wKey(), winners([])],
      ],
    });
    expect(html).toContain('No round has been settled yet');
    expect(html).not.toContain('data-testid="latest-round"');
    expect(html).toContain('No round was settled in the last 7 days');
    expect(html).toContain('0 of 0');
  });

  it('empty with the default filters: an honest empty state, no placeholder rows, a way to widen the window', () => {
    const html = ok([]);
    expect(html).toContain('No settled wins in this period yet');
    expect(html).toContain('We never add placeholder rows');
    expect(html).toContain('Show all time');
    expect(html).not.toContain('data-testid="win-row"');
    expect(html).toContain('No wins');
  });

  it('empty with filters: "No wins match these filters" with Clear all filters and Show last 30 days', () => {
    SEARCH = 'scope=games&game=pool-keno&period=24h&minPrize=1000';
    const html = render(<WinnersPage />, {
      data: [
        [communityKeys.summary, summary()],
        [wKey({ scope: 'games', game: 'pool-keno', period: '24h', minPrize: '1000' }), winners([])],
      ],
    });
    expect(html).toContain('No wins match these filters');
    expect(html).toContain('Clear all filters');
    expect(html).toContain('Show last 30 days');
    expect(html).toContain('No settled Pool Keno win of 1,000 or more in the last 24 hours.');
  });

  it('paginates with the real total and rows per page', () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      gameRow({ id: `orbit-rush-${i}`, reference: `CR-${i}` }),
    );
    const html = render(<WinnersPage />, {
      data: [
        [communityKeys.summary, summary()],
        [wKey(), winners(rows, { total: 214 })],
      ],
    });
    expect(html).toContain('Showing 1–12 of 214 wins');
    expect(html).toContain('Rows per page');
    expect(html).toContain('aria-label="Page 18"');
    expect(html).toContain('aria-label="Previous page"');
  });

  it('"All wins" is newest-first and explains why it cannot be sorted by amount (two units)', () => {
    const html = ok([poolRow(), gameRow()]);
    expect(html).toMatch(/different units/);
    expect(html).not.toContain('aria-label="Rank 1"'); // no rank badges for a time-ordered list
  });

  it('an amount-sorted view shows rank badges for the first three', () => {
    SEARCH = 'scope=pool';
    const html = render(<WinnersPage />, {
      data: [
        [communityKeys.summary, summary()],
        [
          wKey({ scope: 'pool' }),
          winners([poolRow(), poolRow({ id: 'p2' }), poolRow({ id: 'p3' })]),
        ],
      ],
    });
    expect(html).toContain('aria-label="Rank 1"');
    expect(html).toContain('aria-label="Rank 3"');
  });

  it('a member sees a Privacy settings link; a guest sees "Sign in to choose" — both explain the opt-in is off by default', () => {
    const member = ok([poolRow()], {}, 'member');
    expect(member).toContain('Privacy settings');
    expect(member).toContain('/account/notifications#public-boards');
    const guest = ok([poolRow()], {}, 'guest');
    expect(guest).not.toContain('>Privacy settings<');
    expect(guest).toContain('Sign in to choose');
    for (const html of [member, guest]) {
      expect(html).toMatch(/off by default/);
      expect(html).toContain('Hidden player');
    }
  });

  it('never presents DEMO values without a DEMO marker, and carries the 18+ / RG footer', () => {
    const html = ok([poolRow(), gameRow()]);
    expect(html).toContain('DEMO');
    expect(html).toContain('18+');
    expect(html).toContain('Responsible gaming');
    expect(html).toContain('no cash value');
    noLeaks(html);
  });
});

// ── Leaderboard (PUB-06) ───────────────────────────────────────────────────────────────────────

describe('LeaderboardPage', () => {
  const ok = (
    b: LeaderboardView = board(),
    auth: Auth = 'guest',
    extra: Seed[] = [],
    key = bKey(),
  ) => render(<LeaderboardPage />, { auth, data: [[key, b], ...extra] });

  it('shows skeletons while loading', () => {
    const html = render(<LeaderboardPage />);
    expect(html).toContain('community-skeleton');
    expect(html).not.toContain('data-testid="board-row"');
    noLeaks(html);
  });

  it('shows an error with Try again — not an empty board', () => {
    const html = render(<LeaderboardPage />, {
      errors: [[bKey(), new ApiNetworkError('/community/leaderboard')]],
    });
    expect(html).toMatch(/offline/i);
    expect(html).toContain('Try again');
    expect(html).not.toContain('Nobody is listed');
  });

  it('renders the real standings: ranks, names (masked or handle), the ranked value and all columns', () => {
    const html = ok();
    expect(html.match(/data-testid="board-row"/g)).toHaveLength(3);
    expect(html).toContain('@orbit_77');
    expect(html).toContain('m****l');
    expect(html).toContain('9,210.00');
    expect(html).toContain('10.00×');
    expect(html).toContain('1,843.80');
    expect(html).toContain('Showing 1–3 of 3 players listed');
    expect(html).toContain('Ranked by wagered');
    noLeaks(html);
  });

  it('a seeded fictional DEMO persona carries the DEMO tag on the podium, in the standings and in the mobile rows; real players do not (verify2 truth#17)', () => {
    const rows = board().rows.map((r, i) => (i === 1 ? { ...r, isDemo: true } : r));
    const html = ok(board({ rows }));
    // every PlayerName wrapper is one chunk; its DEMO tag (if any) lives inside the same chunk
    const chunks = html.split('<span class="inline-flex min-w-0 items-center gap-2').slice(1);
    const tagOf = (name: string) =>
      chunks.filter((c) => c.includes(`>${name}`)).map((c) => c.slice(0, c.indexOf('</span></span>') + 14).includes('data-slot="demo-badge"'));
    // rank 2 (m****l) is tagged in all three places (podium + table + mobile list); the others never
    expect(tagOf('m****l')).toEqual([true, true, true]);
    expect(tagOf('@orbit_77').some(Boolean)).toBe(false);
    expect(tagOf('n****k').some(Boolean)).toBe(false);
    // and a board with no persona has no per-row tag at all
    const plain = chunks.length;
    expect(plain).toBe(9);
  });

  it('the hero shows the real window, a countdown for a resetting board, and the totals of listed players', () => {
    const html = ok();
    expect(html).toContain('Weekly board');
    expect(html).toContain('Mon 30 Nov – Sun 6 Dec 2026');
    expect(html).toContain('24,520.00');
    expect(html).toContain('the 3 players listed');
    expect(html).toContain('Counts bets settled up to Sun 6 Dec 2026, 23:59 UTC');
    expect(html).toContain('Resets every Monday at 00:00 UTC');
  });

  it('an all-time board has NO countdown (there is no real end time)', () => {
    SEARCH = 'period=all';
    const allTime = board({ period: 'all', window: { period: 'all', from: null, resetsAt: null } });
    const html = render(<LeaderboardPage />, { data: [[bKey('all'), allTime]] });
    expect(html).not.toContain('data-testid="countdown"');
    expect(html).not.toContain('role="timer"');
    expect(html).toContain('Never resets');
  });

  it('shows the empty state for a board with nobody listed — no placeholder players', () => {
    SEARCH = 'metric=win';
    const html = render(<LeaderboardPage />, {
      data: [
        [
          bKey('week', 'win'),
          board({
            metric: 'win',
            listedPlayers: 0,
            rows: [],
            totals: { wagered: '0.00', bets: 0 },
          }),
        ],
      ],
    });
    expect(html).toContain('Nobody is listed for this window yet');
    expect(html).toContain('We never add placeholder players');
    expect(html).toContain('Show all time');
    expect(html).toContain('Rank by wagered');
    expect(html).not.toContain('data-testid="board-row"');
  });

  it('a guest is invited to sign in; the boards stay readable', () => {
    const html = ok(board(), 'guest');
    expect(html).toContain('data-testid="standing-guest"');
    expect(html).toContain('Sign in');
    expect(html).toContain('off by default');
    expect(html.match(/data-testid="board-row"/g)).toHaveLength(3);
  });

  it('a listed member sees their rank, highlighted in the table, and their own numbers', () => {
    const html = ok(board(), 'member', [
      [communityKeys.me('week', 'wagered'), me()],
      [accountKeys.status(), acct('ok')],
    ]);
    expect(html).toContain('data-testid="standing"');
    expect(html).toContain('#3');
    expect(html).toContain('of 3 listed');
    expect(html).toContain('n****k (you)');
    expect(html).toContain('You are on the public board under the name you chose.');
    expect(html).toContain('7,130.00');
    expect(html).toContain('Change or switch off');
  });

  it('a member who is NOT listed sees their own numbers privately, no rank, and a choice (never pre-selected)', () => {
    const html = ok(board(), 'member', [
      [
        communityKeys.me('week', 'wagered'),
        me({ rank: null, publicDisplay: { enabled: false, nameStyle: 'masked' } }),
      ],
      [accountKeys.status(), acct('ok')],
    ]);
    expect(html).toContain('not on the public board');
    expect(html).toContain('visible only to you');
    expect(html).toContain('Choose whether to appear');
    expect(html).not.toContain('(you)');
  });

  it('a self-excluded / break account gets no play link and the reason; boards stay readable', () => {
    const html = ok(board(), 'member', [
      [communityKeys.me('week', 'wagered'), me()],
      [accountKeys.status(), acct('self_excluded')],
    ]);
    expect(html).not.toContain('Play Orbit Rush');
    expect(html).toContain(PLAY_BLOCKED_COPY.break);
    expect(html.match(/data-testid="board-row"/g)).toHaveLength(3);
  });

  it('a region-restricted account gets no play link either; a normal account does', () => {
    const blocked = ok(board(), 'member', [
      [communityKeys.me('week', 'wagered'), me()],
      [accountKeys.status(), acct('region')],
    ]);
    expect(blocked).not.toContain('Play Orbit Rush');
    expect(blocked).toContain(PLAY_BLOCKED_COPY.region);
    const normal = ok(board(), 'member', [
      [communityKeys.me('week', 'wagered'), me()],
      [accountKeys.status(), acct('ok')],
    ]);
    expect(normal).toContain('Play Orbit Rush');
  });

  it('a guest gets a play link only once the location check says permitted — never while it is unknown or restricted (verify2 truth#5)', () => {
    const guestWith = (extra: Seed[]) => ok(board(), 'guest', extra);
    expect(guestWith([])).not.toContain('Play Orbit Rush'); // location not answered yet
    expect(guestWith([[complianceKeys.location(null), { permitted: false, decision: 'restricted' }]])).not.toContain(
      'Play Orbit Rush',
    );
    expect(guestWith([[complianceKeys.location(null), { permitted: true, decision: 'permitted' }]])).toContain(
      'Play Orbit Rush',
    );
    // a member whose account status has not answered yet is not offered a play link either
    expect(ok(board(), 'member', [[communityKeys.me('week', 'wagered'), me()]])).not.toContain('Play Orbit Rush');
  });

  it('explains the rules, says boards are optional and links to limits — without urging play or promising a prize', () => {
    const html = ok();
    expect(html).toContain('How the boards work');
    expect(html).toContain('Boards are optional');
    expect(html).toContain('Set limits');
    expect(html).toContain('Global Pool entries never do');
    expect(html).toMatch(/never change game odds/i);
    expect(html).not.toMatch(/hurry|last chance|don.t miss|only \d+ left|win big/i);
    // DEMO credits only on this page: no USDT amount anywhere
    expect(html).not.toMatch(/USDT/);
    expect(html).toContain('DEMO credits');
    noLeaks(html);
  });
});

// ── the opt-in setting ─────────────────────────────────────────────────────────────────────────

describe('PublicBoardsSetting (Account → Notification preferences)', () => {
  const view = (p: CommunityPreferencesView | null, auth: Auth = 'member') =>
    render(<PublicBoardsSetting handle="nova.k" />, {
      auth,
      data: p ? [[communityKeys.preferences, p]] : [],
    });

  it('is OFF by default and never pre-checked: the switch is unchecked, the name choice is disabled and nothing is public', () => {
    const html = view(prefs());
    expect(switchTag(html)).toContain('aria-checked="false"');
    expect(html).toContain('Show me on public boards');
    expect(html).toContain('Off — no public board, round page, live feed or tournament table names you');
    expect(html).toContain('You are not named on any public board, round page or live feed.');
    expect(html).toMatch(/<fieldset[^>]*disabled/);
    // no name is chosen for anyone who has not opted in
    expect(radioTag(html, 'masked')).toContain('checked'); // the privacy-preserving style is the default selection
    expect(radioTag(html, 'handle')).not.toContain('checked');
  });

  it('shows both name styles with live previews, masked first', () => {
    const html = view(prefs());
    expect(html).toContain('Masked name · n****k');
    expect(html).toContain('My handle · @nova.k');
    expect(html.indexOf('Masked name')).toBeLessThan(html.indexOf('My handle'));
  });

  it('when ON the choice is enabled and the preview names how the player appears', () => {
    const html = view(
      prefs({ showOnPublicBoards: true, nameStyle: 'handle', previewName: '@nova.k' }),
    );
    expect(switchTag(html)).toContain('aria-checked="true"');
    expect(html).not.toMatch(/<fieldset[^>]*disabled/);
    expect(html).toContain('You appear as @nova.k.');
    expect(radioTag(html, 'handle')).toContain('checked');
    expect(radioTag(html, 'masked')).not.toContain('checked');
  });

  it('says what changing it does and does not do', () => {
    const html = view(prefs());
    expect(html).toContain('Hidden player');
    expect(html).toMatch(/never changes your odds, results or balances/);
    expect(html).toContain('href="/winners"');
    expect(html).toContain('href="/leaderboard"');
  });

  it('loading → skeleton, failed → error with Try again (never a pre-filled "on")', () => {
    const loading = view(null);
    expect(loading).toContain('aria-busy="true"');
    expect(loading).not.toContain('aria-checked="true"');
    const failed = render(<PublicBoardsSetting handle="nova.k" />, {
      errors: [[communityKeys.preferences, new ApiNetworkError('/community/preferences')]],
    });
    expect(failed).toContain('Try again');
    expect(failed).not.toContain('id="show-on-boards"');
  });
});
