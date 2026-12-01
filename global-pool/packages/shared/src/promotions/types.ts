/**
 * PROMOTIONS — API view contracts (`/promotions/**`). Every amount is a DEMO credit decimal string ("DEMO credits ·
 * no cash value"); every time is an ISO string; `serverTime` is the server clock the countdowns are based on.
 */
import type { BoardPlayer } from '../community/types';
import type { MissionMetric, PrizeTier } from './terms';

export type PromoBlockedReason =
  'onboarding' | 'self_excluded' | 'cooling_off' | 'region' | 'suspended' | 'gaming_blocked';

/** Server-side eligibility to CLAIM (the claim routes enforce the same checks). Reading pages stays open. */
export interface PromoEligibility {
  canClaim: boolean;
  blocked: null | { reason: PromoBlockedReason; endsAt: string | null };
}

export interface PromoBase {
  currency: 'DEMO';
  label: string;
  cashValue: false;
  isDemo: true;
  serverTime: string;
  termsVersion: string;
  /** The DEMO play balance (no cash value). */
  playBalance: string;
  eligibility: PromoEligibility;
}

export type PromoClaimKind =
  'daily_reward' | 'mission' | 'rakeback' | 'cashback' | 'welcome_release' | 'tournament_prize';

export interface PromoClaimView {
  id: string;
  kind: PromoClaimKind;
  label: string;
  amount: string;
  periodKey: string | null;
  createdAt: string;
}

/** Result of every claim: the booked claim and the new play balance. `replayed` = same idempotency key. */
export interface PromoClaimResult {
  replayed: boolean;
  claim: PromoClaimView;
  playBalance: string;
}

// ── daily rewards + missions ────────────────────────────────────────────────────────────────────────────────────

export interface DailyDayView {
  day: number;
  amount: string;
  status: 'claimed' | 'today' | 'locked';
}

export interface MissionView {
  key: string;
  title: string;
  gameSlug: string;
  gameName: string;
  metric: MissionMetric;
  unit: 'hands' | 'rounds' | 'DEMO credits';
  reward: string;
  href: string;
  progress: { value: string; target: string; percent: number; complete: boolean };
  status: 'in_progress' | 'ready' | 'claimed';
  endsAt: string;
}

export interface DailyView extends PromoBase {
  daily: {
    /** Streak day (1–7) that is claimable now, or was claimed today. */
    day: number;
    amount: string;
    claimedToday: boolean;
    claimable: boolean;
    /** Days in a row claimed up to today (0 = a missed day restarted the streak). */
    streakLength: number;
    calendar: DailyDayView[];
    cycleTotal: string;
    /** Next daily reset (00:00 UTC) — the server time, never a client timer. */
    resetsAt: string;
    resetTimeUtc: string;
  };
  missions: {
    weekStart: string;
    resetsAt: string;
    readyCount: number;
    items: MissionView[];
  };
  recent: PromoClaimView[];
}

// ── rakeback + cashback ─────────────────────────────────────────────────────────────────────────────────────────

export interface RakebackLineView {
  slug: string;
  name: string;
  wagered: string;
  /** Published house edge in percent (null = not eligible). */
  edgePercent: string | null;
  edgeAmount: string;
}

export interface CashbackWeekView {
  /** Monday 00:00 UTC, 'YYYY-MM-DD'. */
  week: string;
  startsAt: string;
  endsAt: string;
  net: string;
  amount: string;
  claimableAt: string;
  status: 'accruing' | 'pending' | 'claimable' | 'claimed' | 'no_loss';
  claimedAt: string | null;
}

/**
 * Claimable cashback weeks that are OLDER than the 4-week table (the published terms say a week's cashback never
 * expires, so none may be hidden): unclaimed weeks with a net loss, newest first, one bounded page at a time.
 */
export interface CashbackOlderView {
  /** This page, newest first (`status` is always `claimable`). */
  weeks: CashbackWeekView[];
  /** Number of older claimable weeks in total (all pages). */
  total: number;
  /** Σ of the cashback of ALL older claimable weeks (all pages) — already part of `claimableTotal`. */
  totalAmount: string;
  /** Page size used (the first page ships with the rakeback view). */
  pageSize: number;
  /** Pass as `?before=` to get the next page (older weeks); null = this was the last page. */
  nextBefore: string | null;
}

export interface RakebackView extends PromoBase {
  rakeback: {
    sharePercent: string;
    claimable: string;
    /** Bets settled after this moment are in the claimable amount (null = since your first bet). */
    since: string | null;
    lines: RakebackLineView[];
    totalWagered: string;
    totalEdge: string;
    lastClaim: { amount: string; at: string } | null;
    canClaim: boolean;
  };
  cashback: {
    percent: string;
    thisWeek: CashbackWeekView;
    /** The 4-week history table (this week + 3 finished weeks). */
    weeks: CashbackWeekView[];
    /** Σ of EVERY claimable week: the 4-week table AND the older weeks. The hub's "Ready to claim" uses this. */
    claimableTotal: string;
    /** Number of claimable weeks counted in `claimableTotal` (table + older). */
    claimableCount: number;
    /** Claimable weeks older than the table (first page; `GET /promotions/cashback/older` for the rest). */
    older: CashbackOlderView;
    lastPaid: { amount: string; at: string } | null;
  };
}

// ── tournament ──────────────────────────────────────────────────────────────────────────────────────────────────

export interface TournamentRowView {
  rank: number;
  /**
   * The name the player may be shown under — resolved by the community opt-in (Account → Notifications → Public
   * boards, the SAME setting as the Winners Hall and the leaderboard): '@handle' or 'n****k' (masked, the default
   * once opted in) or 'Hidden player' (not opted in, suspended, closed). Rank, points and prize always show.
   */
  player: BoardPlayer;
  /**
   * @deprecated Use `player`. The raw handle (no '@') ONLY for a player who opted in with the name style 'handle';
   * null otherwise (masked and hidden players are null). Kept so existing clients never print a hidden name.
   */
  handle: string | null;
  points: number;
  prize: string;
  /** A fictional DEMO persona (seeded) — label it with the DEMO tag; real players are never flagged. */
  isDemo: boolean;
}

export interface TournamentView {
  serverTime: string;
  currency: 'DEMO';
  label: string;
  termsVersion: string;
  tournament: {
    id: string;
    title: string;
    gameSlug: string;
    gameName: string;
    /** Monday 00:00 UTC of the window, 'YYYY-MM-DD'. */
    week: string;
    startsAt: string;
    endsAt: string;
    status: 'live' | 'ended' | 'settled';
    prizePool: string;
    topPaid: number;
    tiers: PrizeTier[];
    pointsRule: string;
    /** The complete published order of the ranking (equal points → …); tied prizes are not split. */
    tieBreak: string[];
    settledAt: string | null;
    /** Mon 00:00 UTC of the next window and the previous one (for navigation). */
    nextStartsAt: string;
    previousWeek: string;
  };
  leaderboard: TournamentRowView[];
  participants: number;
  /** When the standings were last computed (the page refreshes every 60 s). */
  updatedAt: string;
}

export interface TournamentMeView extends PromoBase {
  week: string;
  /** Null until the player has a counted round in this window. */
  rank: number | null;
  points: number;
  prizeNow: string;
  /**
   * Whether the board may name YOU: the community opt-in 'Show me on public boards' (read-only mirror; one setting for
   * the Winners Hall, the leaderboard and this tournament). Your own rank is always visible to you.
   */
  publicDisplay: boolean;
  /** The player ranked immediately above (named only when that player opted in to public boards). */
  toPass: {
    rank: number;
    player: BoardPlayer;
    /** @deprecated Use `player` (raw handle only for the name style 'handle', else null). */
    handle: string | null;
    points: number;
    gap: number;
  } | null;
  /** The next prize tier above the player's rank. */
  toReachTier: { topRank: number; prize: string; gap: number } | null;
  /** Prizes of settled tournaments that are held (not credited yet, e.g. during a break) and claimable now. */
  heldPrizes: { amount: string; count: number };
  /** Final result when the window is settled. */
  final: { rank: number; points: number; prize: string; paid: boolean } | null;
}

/**
 * `leaderboardPublic` is a MIRROR of the single community setting 'Show me on public boards' (Winners Hall, Leaderboard
 * and the weekly tournament board). The old separate tournament flag (`promo_preferences.leaderboard_public`) is no
 * longer read: nobody is named on the tournament board because of it, and its value is not copied into the new
 * setting (a consent given for one scope is never widened). `PUT /promotions/preferences` is kept as an alias that
 * writes the community setting (audited as `user.community.boards_display_changed`).
 */
export interface PromoPreferencesView {
  /** = community `showOnPublicBoards` (default false). */
  leaderboardPublic: boolean;
  /** 'masked' (default, 'n****k') or 'handle' ('@handle') — the name style of the same setting. */
  nameStyle: 'masked' | 'handle';
  /** Where the setting lives: always the public-boards setting in the account notification preferences. */
  managedAt: '/account/notifications';
  updatedAt: string | null;
}

// ── welcome offer ───────────────────────────────────────────────────────────────────────────────────────────────

export type WelcomeStatus = 'available' | 'active' | 'completed' | 'forfeited' | 'expired';

export interface WelcomeActivityRow {
  at: string;
  game: string;
  stake: string;
  /** Percent of the stake that counts toward wagering. */
  countsPercent: number;
  toward: string;
}

export interface WelcomeTimelineEvent {
  at: string;
  label: string;
  note: string | null;
  tone: 'done' | 'live' | 'pending';
}

export interface WelcomeView extends PromoBase {
  status: WelcomeStatus;
  /** Published key terms (the same numbers the API enforces). */
  terms: {
    bonus: string;
    wageringMultiple: number;
    wageringRequired: string;
    durationDays: number;
    /** Largest OPENING bet of a bet / round while the bonus is active. */
    maxBet: string;
    /** How the cap treats a stake added inside a round (Twenty-One double / split): the published rule. */
    maxBetRule: string;
    contribution: { originals: number; table: number; globalPool: number };
    consentText: string;
  };
  canOptIn: boolean;
  /** Why the offer cannot be taken now (a break, region, restriction …), else null. */
  optInBlocked: PromoEligibility['blocked'];
  bonusBalance: string;
  grant: null | {
    id: string;
    bonusAmount: string;
    creditedAt: string;
    expiresAt: string;
    closedAt: string | null;
    termsVersion: string;
    maxBet: string;
    releasedAmount: string;
  };
  wagering: null | {
    required: string;
    wagered: string;
    remaining: string;
    percent: string;
    complete: boolean;
    /**
     * Wagering is complete but the release waits because the account cannot receive it right now (a break, a
     * self-exclusion, a restriction / hold, a restricted region). It is released after that ends.
     */
    releasePaused: boolean;
    /**
     * Wagering is complete and nothing blocks the release: the promotions job releases the bonus within about a
     * minute. Reading this page never releases (or expires) anything — GET is side-effect free.
     */
    releasePending: boolean;
    settledBets: number;
  };
  activity: WelcomeActivityRow[];
  timeline: WelcomeTimelineEvent[];
}

// ── hub ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface HubReadyItem {
  kind: PromoClaimKind;
  label: string;
  note: string;
  amount: string;
  /** How many separate claims the line adds up (cashback: one per week — older weeks included). */
  count?: number;
}

export interface HubView extends PromoBase {
  ready: { total: string; items: HubReadyItem[] };
  daily: {
    day: number;
    amount: string;
    claimedToday: boolean;
    streakLength: number;
    resetsAt: string;
  };
  missions: {
    readyCount: number;
    items: {
      key: string;
      title: string;
      status: 'in_progress' | 'ready' | 'claimed';
      value: string;
      target: string;
      percent: number;
      unit: string;
      reward: string;
    }[];
  };
  rakeback: { claimable: string };
  /** `claimable` = Σ of EVERY claimable week (older weeks included); `weeks` = how many weeks that is. */
  cashback: { claimable: string; weeks: number; nextClaimableAt: string };
  tournament: {
    title: string;
    endsAt: string;
    prizePool: string;
    rank: number | null;
    points: number;
    prizeNow: string;
  };
  welcome: {
    status: WelcomeStatus;
    bonusBalance: string;
    wageredPercent: string | null;
    wagered: string | null;
    required: string | null;
    expiresAt: string | null;
  };
  preferences: PromoPreferencesView;
}
