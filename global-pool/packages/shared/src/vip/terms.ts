/**
 * VIP CLUB — published programme terms (typed config shared by the API and the web, so both always agree).
 *
 * VIP runs on DEMO credits: status points are earned from real settled DEMO game bets (1 point per 1.00 DEMO credit
 * wagered, the same rate for everyone) and every reward is a DEMO credit grant — a play balance with NO cash value
 * that is never bought, withdrawn or converted to / from USDT and never touches the USDT ledger, wallet balances,
 * pool or fee ledgers. Where the Figma frames (PUB-10, USR-V1…V4) show USDT, the web mirrors the layout and shows
 * DEMO credits instead.
 *
 * THE NUMBERS BELOW ARE DEMO PLACEHOLDERS taken from the Figma frames / demo-data.md (levels, thresholds, level-up
 * rewards) or chosen for this DEMO build (the weekly / monthly reward rates): the economics are the OWNER's decision.
 * The tier table is public and identical for everyone at a level: there is no per-user rate, no invite-only or hidden
 * tier, no personalised odds and no admin override. VIP status never changes odds, outcomes or security checks.
 */
import { DEMO_CREDITS_CURRENCY, DEMO_CREDITS_LABEL } from '../fair/credits';
import { money } from '../money';

export const VIP_CURRENCY = DEMO_CREDITS_CURRENCY;
export const VIP_CREDITS_LABEL = DEMO_CREDITS_LABEL;
/** Version of the published VIP terms (shown next to every claim). */
export const VIP_TERMS_VERSION = '2026-12-01.1';
export const VIP_PLACEHOLDER_NOTE =
  'DEMO placeholder values — thresholds, level-up rewards and reward rates are the owner’s decision.';

export type VipTierKey = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond';
export const VIP_TIER_KEYS: readonly VipTierKey[] = [
  'bronze',
  'silver',
  'gold',
  'platinum',
  'diamond',
];

// ── Points ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const VIP_POINTS = {
  /** Published rate: status points per 1.00 DEMO credit wagered on a SETTLED bet (rounded down per bet). */
  perCredit: 1,
  /** Status points are a rolling total of this many days (older points roll off day by day). */
  windowDays: 365,
  /** Points are added when a bet settles and show in the VIP pages within a minute. */
  creditedWithinSeconds: 60,
} as const;

/** Table games (the rest of the playable DEMO catalogue is "Originals"); used to group the points history. */
export const VIP_TABLE_GAME_SLUGS: readonly string[] = ['pool-roulette', 'twenty-one'];

/** What earns points and what does not (the "How you earn status points" / "What doesn't earn points" copy). */
export const VIP_EARNING = {
  earns: [
    {
      key: 'originals',
      title: 'Originals',
      body: '1 point per 1.00 DEMO credit staked on a settled bet — Orbit Rush, Pool Dice, Double Side, Pinfall, Skyline, Vault Sweeper, High Card, Fortune Ring and Pool Keno.',
    },
    {
      key: 'table',
      title: 'Table games',
      body: '1 point per 1.00 DEMO credit staked — Pool Roulette and Twenty-One.',
    },
  ],
  never: [
    'Global Pool entries — they are paid from the USDT balance, not DEMO credits, so they do not earn VIP points in this build',
    'Rewards and promotion credits — they are never wagering',
    'Bets settled while you were on a break or self-excluded',
    'Open rounds — points are added when the bet settles',
  ],
} as const;

// ── Levels and tiers ────────────────────────────────────────────────────────────────────────────────────────────

export interface VipTierDef {
  tier: VipTierKey;
  name: string;
  /** First and last level of the tier (inclusive). */
  levels: readonly [number, number];
  /** Status points needed to enter the tier. */
  minPoints: number;
  /** DEMO credits per 1,000 points earned in a week (null = no weekly reward at this tier). */
  weeklyPer1000: string | null;
  /** DEMO credits per 1,000 points earned in a calendar month (null = no monthly reward at this tier). */
  monthlyPer1000: string | null;
}

export const VIP_TIERS: readonly VipTierDef[] = [
  {
    tier: 'bronze',
    name: 'Bronze',
    levels: [1, 5],
    minPoints: 0,
    weeklyPer1000: null,
    monthlyPer1000: null,
  },
  {
    tier: 'silver',
    name: 'Silver',
    levels: [6, 11],
    minPoints: 2500,
    weeklyPer1000: '2.00',
    monthlyPer1000: null,
  },
  {
    tier: 'gold',
    name: 'Gold',
    levels: [12, 17],
    minPoints: 8000,
    weeklyPer1000: '4.00',
    monthlyPer1000: null,
  },
  {
    tier: 'platinum',
    name: 'Platinum',
    levels: [18, 23],
    minPoints: 20000,
    weeklyPer1000: '6.00',
    monthlyPer1000: '2.00',
  },
  {
    tier: 'diamond',
    name: 'Diamond',
    levels: [24, 29],
    minPoints: 50000,
    weeklyPer1000: '8.00',
    monthlyPer1000: '4.00',
  },
] as const;

export interface VipLevelDef {
  level: number;
  tier: VipTierKey;
  /** 'Gold III' */
  label: string;
  /** Status points needed to reach the level. */
  minPoints: number;
  /** One-off level-up reward in DEMO credits (null for level 1: everybody starts there). */
  reward: string | null;
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'] as const;

/** Points needed per level inside each tier (level 1 of a tier first) — Gold = 2,000 per level as in demo-data.md. */
const LEVEL_MIN_POINTS: Record<VipTierKey, readonly number[]> = {
  bronze: [0, 500, 1000, 1500, 2000],
  silver: [2500, 3500, 4500, 5500, 6500, 7500],
  gold: [8000, 10000, 12000, 14000, 16000, 18000],
  platinum: [20000, 25000, 30000, 35000, 40000, 45000],
  diamond: [50000, 60000, 70000, 80000, 90000, 100000],
};

/** Level-up rewards (DEMO credits): Bronze 0.50–1.50 · Silver 1.00–1.80 · Gold 2.00–15.00 · Platinum 25.00–60.00 · Diamond 100.00–500.00. */
const LEVEL_REWARDS: Record<VipTierKey, readonly (string | null)[]> = {
  bronze: [null, '0.50', '0.75', '1.00', '1.50'],
  silver: ['1.00', '1.20', '1.40', '1.50', '1.60', '1.80'],
  gold: ['2.00', '3.00', '5.00', '8.00', '10.00', '15.00'],
  platinum: ['25.00', '30.00', '35.00', '40.00', '50.00', '60.00'],
  diamond: ['100.00', '150.00', '200.00', '300.00', '400.00', '500.00'],
};

/** The 29 levels (1 … 29). */
export const VIP_LEVELS: readonly VipLevelDef[] = VIP_TIERS.flatMap((t) =>
  LEVEL_MIN_POINTS[t.tier].map<VipLevelDef>((minPoints, i) => ({
    level: t.levels[0] + i,
    tier: t.tier,
    label: `${t.name} ${ROMAN[i]}`,
    minPoints,
    reward: LEVEL_REWARDS[t.tier][i] ?? null,
  })),
);

export const VIP_LEVEL_COUNT = VIP_LEVELS.length;
export const VIP_TOP_LEVEL = VIP_LEVELS[VIP_LEVELS.length - 1]!;

// ── Rewards ─────────────────────────────────────────────────────────────────────────────────────────────────────

export const VIP_REWARDS = {
  /** Weekly reward: the Mon 00:00 – Sun 23:59:59 UTC week is calculated Monday 10:00 UTC after it. */
  weeklyCalcHourUtc: 10,
  /** Monthly reward (Platinum and Diamond): the UTC calendar month is calculated on the 1st, 10:00 UTC after it. */
  monthlyCalcHourUtc: 10,
  /** Amounts are rounded DOWN to this many decimals. */
  decimals: 2,
  /**
   * Days a calculated reward stays claimable. `null` = it never expires (nothing is lost by waiting — no
   * claim-or-lose pressure). A number would show a real, server-defined expiry next to every reward.
   */
  claimWindowDays: null as number | null,
  /** No wagering requirement on any VIP reward. */
  wagering: 'none',
} as const;

/** What no tier can change — the "Same for every tier" block of the benefits table. */
export const VIP_SAME_FOR_EVERYONE: readonly { key: string; label: string; detail: string }[] = [
  {
    key: 'odds',
    label: 'Odds, house edge & payouts',
    detail: 'Identical for every player — printed on every game.',
  },
  {
    key: 'verification',
    label: 'Draw & result verification',
    detail: 'Committed seeds and Chainlink VRF — VIP status is never an input.',
  },
  {
    key: 'withdrawals',
    label: 'Withdrawal security checks & limits',
    detail: 'Same 2FA, whitelisting and limits at every tier.',
  },
  {
    key: 'rg',
    label: 'Responsible-gaming tools & limits',
    detail: 'Available to everyone from day one — no tier can switch them off or delay them.',
  },
];

/** Short fair-play statements reused on every VIP surface. */
export const VIP_NEVER_CHANGES: readonly string[] = [
  'Odds, house edge and payouts are identical for every player',
  'Results come from verifiable seeds — status can’t influence them',
  'Withdrawals go through the same security checks at every tier',
  'We never offer higher limits or paused reality checks as a VIP perk',
];

export const VIP_FAQ: readonly { q: string; a: string }[] = [
  {
    q: 'Does my VIP tier change my odds or results?',
    a: 'No. Bronze and Diamond players get the same odds, house edge, payout tables and verifiable results. VIP status is never an input to any outcome.',
  },
  {
    q: 'How do I earn VIP points?',
    a: '1 point per 1.00 DEMO credit staked on a bet that has settled. Points show on your VIP pages within a minute.',
  },
  {
    q: 'Can I lose my tier?',
    a: 'Status points are a rolling 365-day total, so old points roll off day by day. Your VIP points page shows the roll-off schedule and how long you keep your tier with no further play.',
  },
  {
    q: 'Do VIP rewards expire, or have a cash value?',
    a:
      VIP_REWARDS.claimWindowDays === null
        ? 'VIP rewards are DEMO credits with no cash value: they can’t be withdrawn or exchanged, they carry no wagering requirement and — by the published terms — they never expire.'
        : `VIP rewards are DEMO credits with no cash value: they can’t be withdrawn or exchanged and they carry no wagering requirement. A calculated reward can be claimed for ${VIP_REWARDS.claimWindowDays} days.`,
  },
  {
    q: 'What happens during a break or self-exclusion?',
    a: `Nothing accrues and nothing can be claimed while a break or self-exclusion is active. Bets settled in that period earn no points. Unclaimed rewards are kept. Status points are a rolling ${VIP_POINTS.windowDays}-day total, so older points still roll off during a break and your tier can drop once they do.`,
  },
];

/** Where each tier's published rewards read in the table (strings so the web renders them without maths). */
export function tierDef(tier: VipTierKey): VipTierDef {
  return VIP_TIERS.find((t) => t.tier === tier)!;
}

/** Range of level-up rewards of a tier as printed in the table ('2.00–15.00'), or null when it has none. */
export function tierRewardRange(tier: VipTierKey): { min: string; max: string } | null {
  const rewards = VIP_LEVELS.filter((l) => l.tier === tier && l.reward !== null).map((l) =>
    money(l.reward!),
  );
  if (rewards.length === 0) return null;
  const lowest = rewards.reduce((a, b) => (b.lt(a) ? b : a));
  const highest = rewards.reduce((a, b) => (b.gt(a) ? b : a));
  return { min: lowest.toFixed(2), max: highest.toFixed(2) };
}
