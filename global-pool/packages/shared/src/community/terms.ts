/**
 * COMMUNITY boards (PUB-05 Winners Hall, PUB-06 Leaderboard) — published terms. Boards only ever show REAL settled results:
 * Global Pool round winners (test-USDT pool prizes of DEMO rounds) and settled DEMO-credit game bets. Players appear only
 * if they opted in (default OFF) and then under a masked name or their chosen handle.
 */
import { FAIR_GAMES } from '../fair/catalogue';

/** What every game amount on the boards means. */
export const COMMUNITY_CREDITS_LABEL = 'DEMO credits · no cash value';
/** Shown instead of a name for a win whose player did not opt in (the amount and the proof stay public). */
export const HIDDEN_PLAYER_LABEL = 'Hidden player';

// ── leaderboard ──────────────────────────────────────────────────────────────────────────────────────────────────

export const BOARD_PERIODS = ['day', 'week', 'month', 'all'] as const;
export type BoardPeriod = (typeof BOARD_PERIODS)[number];
export const BOARD_PERIOD_LABELS: Record<BoardPeriod, string> = {
  day: 'Daily',
  week: 'Weekly',
  month: 'Monthly',
  all: 'All time',
};

export const BOARD_METRICS = ['wagered', 'multiplier', 'win'] as const;
export type BoardMetric = (typeof BOARD_METRICS)[number];
export const BOARD_METRIC_LABELS: Record<BoardMetric, string> = {
  wagered: 'Wagered',
  multiplier: 'Biggest multiplier',
  win: 'Biggest win',
};
export const BOARD_METRIC_HELP: Record<BoardMetric, string> = {
  wagered: 'DEMO credits staked on settled bets in the window.',
  multiplier: 'Highest payout ÷ stake of one settled winning bet.',
  win: 'Highest payout of one settled winning bet (payout includes the stake).',
};

// ── winners ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const WIN_SCOPES = ['all', 'pool', 'games'] as const;
export type WinScope = (typeof WIN_SCOPES)[number];
export const WIN_SCOPE_LABELS: Record<WinScope, string> = {
  all: 'All wins',
  pool: 'Global Pool',
  games: 'Games',
};

export const WIN_PERIODS = ['24h', '7d', '30d', 'all'] as const;
export type WinPeriod = (typeof WIN_PERIODS)[number];
export const WIN_PERIOD_LABELS: Record<WinPeriod, string> = {
  '24h': '24 h',
  '7d': '7 days',
  '30d': '30 days',
  all: 'All time',
};

export const WIN_SORTS = ['newest', 'win', 'multiplier'] as const;
export type WinSort = (typeof WIN_SORTS)[number];
export const WIN_SORT_LABELS: Record<WinSort, string> = {
  newest: 'Newest first',
  win: 'Highest win first',
  multiplier: 'Highest multiplier first',
};

/** Minimum amount filter (in each row's own unit: pool prizes in USDT, game wins in DEMO credits). */
export const MIN_PRIZE_OPTIONS = ['0', '100', '1000', '10000'] as const;
export type MinPrize = (typeof MIN_PRIZE_OPTIONS)[number];
export const MIN_PRIZE_LABELS: Record<MinPrize, string> = {
  '0': 'Any amount',
  '100': '100+',
  '1000': '1,000+',
  '10000': '10,000+',
};

/** The slug of the Global Pool in the "game" filter (it is not a catalogue game). */
export const POOL_GAME_SLUG = 'global-pool';

export interface WinGameFilter {
  slug: string;
  name: string;
}
/** Game filter chips: the Global Pool plus every playable Original (names and slugs come from the published catalogue). */
export const WIN_GAME_FILTERS: readonly WinGameFilter[] = [
  { slug: POOL_GAME_SLUG, name: 'Global Pool' },
  ...Object.values(FAIR_GAMES).map((g) => ({ slug: g.slug, name: g.name })),
];

export const NAME_STYLES = ['masked', 'handle'] as const;
export type NameStyle = (typeof NAME_STYLES)[number];

/** Cache-Control for the public endpoints: stored, but always revalidated so an opt-out takes effect on the next request. */
export const COMMUNITY_CACHE_CONTROL = 'public, no-cache';
