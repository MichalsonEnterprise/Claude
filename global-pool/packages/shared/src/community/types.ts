/** COMMUNITY API view contracts (public boards). Money / multipliers are decimal strings; no ids, no PII. */
import type { BoardMetric, BoardPeriod, NameStyle, WinPeriod, WinScope, WinSort } from './terms';
import type { BoardWindow } from './calc';

export interface BoardPlayer {
  /** '@handle' (chosen), 'n****k' (masked) or 'Hidden player'. */
  name: string;
  hidden: boolean;
}

export interface WinProof {
  /** round = Global Pool verify page · orbit_round = public Orbit Rush round check · commitment = seed commitment only. */
  kind: 'round' | 'orbit_round' | 'commitment';
  label: string;
  /** In-app path, or null when there is nothing to open. */
  href: string | null;
  /** The result can be re-computed by anyone from public data. */
  verifiable: boolean;
  /** Seed commitment (sha256 of the server seed) published before play — short form; only for `commitment`. */
  commitment: string | null;
  /** Randomness provider of a Global Pool draw ('chainlink' | 'mock') or null. */
  provider: string | null;
}

export interface WinRowView {
  /** Stable opaque row id (never a user id). */
  id: string;
  kind: 'pool' | 'game';
  game: { slug: string; name: string };
  player: BoardPlayer;
  /** Payout including the stake. Pool prizes: test-USDT of a DEMO round; games: DEMO credits. */
  amount: string;
  unit: 'USDT' | 'DEMO';
  at: string;
  /** Games only. */
  multiplier: string | null;
  stake: string | null;
  /** 'Round #1,247' / 'D-10482'. */
  reference: string;
  /** Pool prizes only. */
  pool: { roundNumber: number; place: number; shareBps: number | null; poolAmount: string } | null;
  proof: WinProof;
  /**
   * The winner is a seeded fictional DEMO persona (`users.is_demo`) or a DEMO history snapshot without an account — never
   * inferred from the name. A real player's DEMO-credit win is `false` (the page itself says every amount is DEMO).
   */
  isDemo: boolean;
}

export interface WinnersView {
  serverTime: string;
  query: {
    scope: WinScope;
    game: string | null;
    period: WinPeriod;
    minPrize: string;
    sort: WinSort;
  };
  /** Window start of the period (null = all time). */
  from: string | null;
  total: number;
  page: number;
  pageSize: number;
  rows: WinRowView[];
}

export interface WinnersSummaryView {
  serverTime: string;
  latestRound: {
    number: number;
    settledAt: string;
    poolAmount: string;
    winnersCount: number;
    paidTotal: string;
    podium: { place: number; player: BoardPlayer; amount: string }[];
    verifiable: boolean;
    provider: string | null;
    isDemo: boolean;
  } | null;
  nextRound: { number: number; closesAt: string; status: string } | null;
  lastRounds: {
    count: number;
    totalPaid: string;
    numbers: number[];
    /** Cancelled (refunded) rounds numbered between the oldest and the newest of those rounds. */
    cancelledNumbers: number[];
  } | null;
  biggestPrize7d: {
    amount: string;
    player: BoardPlayer;
    place: number;
    roundNumber: number;
    at: string;
  } | null;
  split: { winners: number; tiers: { label: string; bps: number; winners: number }[] } | null;
  verifiableRounds: { verifiable: number; settled: number };
}

export interface BoardRowView {
  rank: number;
  player: BoardPlayer;
  /**
   * The player is a seeded fictional DEMO persona (`users.is_demo`) — never inferred from the name. Clients mark such rows
   * with a DEMO tag so invented ranks cannot be mistaken for real players. The API always sends it; it is typed optional only
   * so older fixtures / mocks that predate it still compile (treat a missing value as `false`).
   */
  isDemo?: boolean;
  bets: number;
  wagered: string;
  bestMultiplier: string;
  bestWin: string;
}

export interface LeaderboardView {
  serverTime: string;
  currency: 'DEMO';
  label: string;
  period: BoardPeriod;
  metric: BoardMetric;
  window: BoardWindow;
  /** Players who opted in and have at least one qualifying settled bet (the ranked population). */
  listedPlayers: number;
  totals: { wagered: string; bets: number };
  page: number;
  pageSize: number;
  rows: BoardRowView[];
}

export interface LeaderboardMeView {
  serverTime: string;
  period: BoardPeriod;
  metric: BoardMetric;
  window: BoardWindow;
  stats: { bets: number; wagered: string; bestMultiplier: string; bestWin: string };
  /** Rank among the opted-in players, null when you are not on the public board. */
  rank: number | null;
  listedPlayers: number;
  publicDisplay: { enabled: boolean; nameStyle: NameStyle };
}

export interface CommunityPreferencesView {
  showOnPublicBoards: boolean;
  nameStyle: NameStyle;
  /** How you would appear (or appear now) on public boards; null until a handle exists. */
  previewName: string | null;
  updatedAt: string | null;
}
