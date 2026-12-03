/**
 * VIP CLUB — API view contracts (`/vip/**`). Every amount is a DEMO credit decimal string ("DEMO credits · no cash
 * value"); points are integers; every time is an ISO string; `serverTime` is the server clock all countdowns use.
 */
import type { RollOffView, VipProgress, VipRewardState } from './calc';
import type { VipLevelDef, VipTierKey } from './terms';

export type VipBlockedReason =
  | 'onboarding'
  | 'self_excluded'
  | 'cooling_off'
  | 'region'
  | 'suspended'
  | 'gaming_blocked';

/** Server-side eligibility to accrue and CLAIM (the claim routes enforce the same checks). Reading stays open. */
export interface VipEligibility {
  canClaim: boolean;
  blocked: null | { reason: VipBlockedReason; endsAt: string | null };
}

export interface VipBase {
  currency: 'DEMO';
  label: string;
  cashValue: false;
  isDemo: true;
  serverTime: string;
  termsVersion: string;
  /** The DEMO play balance (no cash value). */
  playBalance: string;
  eligibility: VipEligibility;
}

export type VipRewardKind = 'weekly' | 'monthly' | 'level_up';

export interface VipRewardView {
  id: string;
  kind: VipRewardKind;
  /** 'Weekly reward — Gold' · 'Level-up — Gold III (Level 14)' */
  title: string;
  /** 'Your play Mon 16 – Sun 22 Nov 2026' */
  detail: string;
  amount: string;
  tier: VipTierKey;
  level: number | null;
  periodKey: string;
  /** Points the period reward was calculated from (null for a level-up). */
  basisPoints: number | null;
  availableAt: string;
  /** A real, server-defined expiry — null = the published terms say it never expires. */
  expiresAt: string | null;
  state: VipRewardState;
  claimedAt: string | null;
  /**
   * Whether a DEMO credit grant was actually booked for this reward: true once the claim carries a grant key (the
   * `demo_credit_entries` grant of `CreditsService.grantCredits`), false for an unclaimed reward and for the seeded
   * persona's history rows that were marked claimed without a credit. Derived from the claim / grant, NEVER from
   * `source` — a seeded reward that the player really claims afterwards is `credited: true`.
   */
  credited: boolean;
  /** `demo_seed` = a reward of the seeded DEMO persona (history). Says nothing about whether it was credited — see `credited`. */
  source: 'earned' | 'demo_seed';
}

export interface VipUpcomingView {
  key: string;
  kind: VipRewardKind;
  title: string;
  detail: string;
  /** Known amount (a level-up) — null for a reward that depends on future play. */
  amount: string | null;
  state: 'locked';
  /** Real server-defined moment (the next calculation) — null for a level-up (it depends on play). */
  at: string | null;
  /** Progress to the level (level-ups only). */
  progress: null | { percent: number; pointsToGo: number };
}

export interface VipLevelStatus {
  level: number;
  reachedAt: string;
  pointsAtReach: number;
  /** State of this level's reward (null for level 1: it has none). */
  reward: null | { id: string; amount: string; state: VipRewardState; claimedAt: string | null };
}

export interface VipWeeklyEstimate {
  weekStart: string;
  /** Exclusive end of the week (Monday 00:00 UTC). */
  endsAt: string;
  calculatedAt: string;
  points: number;
  tier: VipTierKey;
  /** The published rate of the CURRENT tier (DEMO credits per 1,000 points) — the final one is the tier at week end. */
  per1000: string | null;
  /** Estimated reward so far — null when the tier has no weekly reward or it rounds to 0. */
  amount: string | null;
}

// ── GET /vip/programme (public) ─────────────────────────────────────────────────────────────────────────────────

export interface VipTierView {
  tier: VipTierKey;
  name: string;
  levels: [number, number];
  minPoints: number;
  weeklyPer1000: string | null;
  monthlyPer1000: string | null;
  rewardRange: { min: string; max: string } | null;
}

export interface VipProgrammeView {
  currency: 'DEMO';
  label: string;
  cashValue: false;
  isDemo: true;
  termsVersion: string;
  note: string;
  points: { perCredit: number; windowDays: number; creditedWithinSeconds: number };
  rewards: {
    weeklyCalcHourUtc: number;
    monthlyCalcHourUtc: number;
    decimals: number;
    claimWindowDays: number | null;
    wagering: string;
  };
  tiers: VipTierView[];
  levels: VipLevelDef[];
  sameForEveryone: { key: string; label: string; detail: string }[];
}

// ── GET /vip/me ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface VipSummaryView extends VipBase {
  progress: VipProgress;
  weekPoints: number;
  monthPoints: number;
  /** Levels this player has reached, with the state of each level-up reward. */
  levels: VipLevelStatus[];
  /** The newest weekly reward that is ready (null when none) — shown in the hero side card. */
  weeklyReward: VipRewardView | null;
  weeklyEstimate: VipWeeklyEstimate;
  rewards: { claimableCount: number; claimableTotal: string };
  rollOff: RollOffView;
  /** Whether new settled bets are being turned into points right now (false during a break / self-exclusion). */
  accruing: boolean;
}

// ── GET /vip/points ─────────────────────────────────────────────────────────────────────────────────────────────

export type VipHistoryGroup = 'originals' | 'table' | 'vip';
export type VipHistoryFilter = 'all' | VipHistoryGroup;

export interface VipHistoryItem {
  id: string;
  kind: 'bet' | 'level_up';
  at: string;
  /** 'Orbit Rush' · 'Level up — Gold III (Level 14)' */
  title: string;
  /** '36.00 DEMO credits staked' · 'reward 5.00 DEMO credits' */
  detail: string;
  group: VipHistoryGroup;
  gameSlug: string | null;
  points: number;
  /** Rolling status points right after this entry. */
  balance: number;
  /** A bet settled during a break / self-exclusion earns nothing (points = 0). */
  excluded: boolean;
  /** `demo_seed` = history of the seeded DEMO persona, not real play. */
  source: 'play' | 'demo_seed';
}

export interface VipPointsView extends VipBase {
  statusPoints: number;
  tier: VipTierKey;
  levelLabel: string;
  level: number;
  weekStart: string;
  weekPoints: number;
  monthStart: string;
  monthPoints: number;
  nextTier: VipProgress['nextTier'];
  tierPercent: number;
  /** Points per UTC week, oldest first; the last bar is the week still running. */
  weekly: { weekStart: string; points: number; current: boolean }[];
  rollOff: RollOffView;
  history: { items: VipHistoryItem[]; page: number; pageSize: number; total: number };
  filter: VipHistoryFilter;
  accruing: boolean;
}

// ── GET /vip/rewards ────────────────────────────────────────────────────────────────────────────────────────────

export interface VipRewardsView extends VipBase {
  claimable: VipRewardView[];
  claimableTotal: string;
  upcoming: VipUpcomingView[];
  history: { items: VipRewardView[]; total: number };
  /** Level shown in the header chips. */
  tier: VipTierKey;
  levelLabel: string;
}

export interface VipClaimedItem {
  id: string;
  kind: VipRewardKind;
  title: string;
  amount: string;
}

/** Result of a claim / claim-all: what was booked and the new play balance. `replayed` = same idempotency key. */
export interface VipClaimResult {
  replayed: boolean;
  claimed: VipClaimedItem[];
  total: string;
  playBalance: string;
}
