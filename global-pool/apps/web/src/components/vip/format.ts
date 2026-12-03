/**
 * VIP Club — pure presentation helpers (unit-tested): DEMO credit and point formatting, date labels, the level ladder,
 * the plain-language copy of a claim refusal and of a blocked (break / region / hold) state, tier styling and the CSV of the
 * points history. No wording here ever promises a withdrawal: DEMO credits have no cash value and cannot be withdrawn or
 * exchanged, and VIP status never changes odds, outcomes, limits or security checks.
 */
import { formatCount, formatDateTimeUTC, formatDateUTC } from '@gp/shared/format';
import { formatAmount } from '@gp/shared/money';
import {
  VIP_LEVELS,
  VIP_LEVEL_COUNT,
  VIP_POINTS,
  VIP_REWARDS,
  tierDef,
  tierRewardRange,
  levelByNumber,
  vipMonthLabel,
  type VipBlockedReason,
  type VipEligibility,
  type VipHistoryItem,
  type VipLevelDef,
  type VipLevelStatus,
  type VipRewardState,
  type VipTierKey,
} from '@gp/shared/vip';

import { ApiRequestError } from '@/lib/api/client';
import { describeError } from '@/lib/api/errors';

/** '1,234.50' — 2 decimals, truncated (never rounded up). */
export const fmt = (v: string): string => formatAmount(v);
/** '12,840' */
export const fmtPts = (n: number): string => formatCount(Math.trunc(n));
/** '+1,286' · '0' · '−410' */
export const fmtSignedPts = (n: number): string =>
  n > 0 ? `+${formatCount(n)}` : n < 0 ? formatCount(n) : '0';

export const NO_CASH_VALUE = 'DEMO credits · no cash value';

/**
 * How long a calculated reward can be claimed, worded for every VIP surface from the published terms
 * (`VIP_REWARDS.claimWindowDays`) — never typed by hand, so setting a window can not leave a hero, FAQ or note false.
 * `days` is a parameter only so the windowed wording can be unit-tested.
 */
export function rewardExpiry(days: number | null = VIP_REWARDS.claimWindowDays) {
  const never = days === null;
  return {
    never,
    days,
    /** 'a reward never expires' / 'a reward can be claimed for 30 days after it is calculated' */
    one: never ? 'never expires' : `can be claimed for ${days} days after it is calculated`,
    /** 'rewards never expire' / 'rewards can be claimed for 30 days after they are calculated' */
    many: never ? 'never expire' : `can be claimed for ${days} days after they are calculated`,
    /** 'no expiry' / 'a 30-day claim window' */
    noun: never ? 'no expiry' : `a ${days}-day claim window`,
    /** 'nothing expires' / 'claim within 30 days of calculation' */
    nothing: never ? 'nothing expires' : `claim within ${days} days of calculation`,
    /** 'claim whenever you like' / 'claim within 30 days of calculation' */
    claim: never ? 'claim whenever you like' : `claim within ${days} days of calculation`,
  } as const;
}
export const EXPIRY = rewardExpiry();

/**
 * The levels that pay a one-off reward, derived from the published level table (level 1 pays none). Used wherever a
 * page says how many levels reward — never a hand-typed 29 / 28.
 */
export const REWARDED_LEVELS = VIP_LEVELS.filter((l) => l.reward !== null).length;
/** Levels in the table ('29'), from `VIP_LEVEL_COUNT`. */
export const LEVEL_COUNT = VIP_LEVEL_COUNT;
/** 'Level 14 of 29' — the count is the table's, not a literal. */
export const levelOf = (level: number): string => `Level ${level} of ${LEVEL_COUNT}`;
/** The one status-points window: '365'. */
export const WINDOW_DAYS = VIP_POINTS.windowDays;

/**
 * 'a reward for every level you reach after the first' — level 1 (Bronze I) is where everyone starts and pays nothing,
 * so "a reward at every one of 29 levels" would be false.
 */
export const REWARD_PER_LEVEL_HEADLINE = `A reward for every level you reach after the first`;

/** '25 Nov 2026, 19:32 UTC' */
export const dateTime = (iso: string): string => formatDateTimeUTC(iso);
/** '25 Nov 2026' */
export const dateOnly = (iso: string): string => formatDateUTC(iso);
/** '25 Nov' — the short date of a ladder note. */
export function dayMonth(iso: string): string {
  const d = formatDateUTC(iso).split(' ');
  return `${d[0]} ${d[1]}`;
}
/** 'Mon 7 Dec, 10:00 UTC' — a real server-defined time. */
export function weekdayDateTime(iso: string): string {
  const d = new Date(iso);
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]!;
  const [day, mon] = formatDateUTC(d).split(' ');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${wd} ${day} ${mon}, ${hh}:${mm} UTC`;
}
/** 'Dec 2026' for '2026-12'. */
export function monthShort(monthKey: string): string {
  return vipMonthLabel(monthKey).replace(/^(\w{3})\w*/, '$1');
}
/** '5 Oct' for the Monday '2026-10-05' (the weekly chart axis). */
export function weekAxis(weekStart: string): string {
  const [, m, d] = weekStart.split('-');
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][
    Number(m) - 1
  ]!;
  return `${Number(d)} ${mon}`;
}

/** Whole days / hours / minutes until `targetIso` (never negative) from `nowMs`. */
export function remaining(targetIso: string, nowMs: number) {
  const ms = Math.max(0, new Date(targetIso).getTime() - nowMs);
  const total = Math.floor(ms / 1000);
  return {
    done: ms === 0,
    days: Math.floor(total / 86_400),
    hours: Math.floor((total % 86_400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
  };
}

/** '6 d 08 h' / '08 h 12 m' — compact "calculated in" text. */
export function compactRemaining(targetIso: string, nowMs: number): string {
  const r = remaining(targetIso, nowMs);
  if (r.days > 0) return `${r.days} d ${String(r.hours).padStart(2, '0')} h`;
  return `${String(r.hours).padStart(2, '0')} h ${String(r.minutes).padStart(2, '0')} m`;
}

/** Server-clock offset: `Date.now() + offset` ≈ the API's clock (so countdowns follow the server's time). */
export const clockOffset = (serverTimeIso: string, localNowMs: number): number =>
  new Date(serverTimeIso).getTime() - localNowMs;

// ── tiers ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface TierStyle {
  /** Solid fill (bars, dots). */
  bar: string;
  text: string;
  pill: string;
}

export const TIER_STYLE: Record<VipTierKey, TierStyle> = {
  bronze: { bar: 'bg-tier-bronze', text: 'text-vip-bronze', pill: 'border-vip-bronze/70 bg-vip-bronze/10' },
  silver: { bar: 'bg-tier-silver', text: 'text-vip-silver', pill: 'border-vip-silver/70 bg-vip-silver/10' },
  gold: { bar: 'bg-gold', text: 'text-vip-gold', pill: 'border-gold/70 bg-gold-tint' },
  platinum: {
    bar: 'bg-tier-platinum',
    text: 'text-vip-platinum',
    pill: 'border-vip-platinum/70 bg-vip-platinum/10',
  },
  diamond: {
    bar: 'bg-tier-diamond',
    text: 'text-vip-diamond',
    pill: 'border-vip-diamond/70 bg-vip-diamond/10',
  },
};

export const tierName = (tier: VipTierKey): string => tier[0]!.toUpperCase() + tier.slice(1);

// ── level ladder (USR-V1 "Your path through <tier>") ─────────────────────────────────────────────────────────

export type LadderState = 'done' | 'now' | 'next' | 'locked';

export interface LadderTile {
  level: number;
  label: string;
  minPoints: number;
  /** DEMO credits of the level-up reward (null for level 1). */
  reward: string | null;
  state: LadderState;
  rewardState: VipRewardState | null;
  /** One short line: 'Claimed 12 Oct' · 'Reward ready' · '1,160 pts to go'. */
  note: string;
  /** Progress inside the level (the next tile only). */
  percent: number | null;
}

/** First level of the 7-tile window: two levels back and four ahead, clamped to the ladder. */
export function ladderStart(current: number): number {
  return Math.max(1, Math.min(current - 2, VIP_LEVELS.length - 6));
}

/** The seven levels around the player's current one, with what has been reached / claimed. */
export function ladderTiles(
  current: number,
  statusPoints: number,
  reached: readonly VipLevelStatus[],
): LadderTile[] {
  const byLevel = new Map(reached.map((r) => [r.level, r]));
  const start = ladderStart(current);
  return VIP_LEVELS.slice(start - 1, start + 6).map((l: VipLevelDef) => {
    const r = byLevel.get(l.level);
    const state: LadderState =
      l.level < current ? 'done' : l.level === current ? 'now' : l.level === current + 1 ? 'next' : 'locked';
    const rewardState = r?.reward?.state ?? null;
    let note: string;
    if (state === 'done' || state === 'now') {
      if (l.reward === null) note = 'Starting level';
      else if (rewardState === 'claimed' && r?.reward?.claimedAt) note = `Claimed ${dayMonth(r.reward.claimedAt)}`;
      else if (rewardState === 'available') note = 'Reward ready to claim';
      else if (rewardState === 'expired') note = 'Reward expired';
      else if (r) note = `Reached ${dayMonth(r.reachedAt)}`;
      else note = 'Reached';
      if (state === 'now') note = `You are here · ${note}`;
    } else {
      note = `${fmtPts(Math.max(0, l.minPoints - statusPoints))} pts to go`;
    }
    const next = levelByNumber(current);
    const percent =
      state === 'next' && next
        ? Math.max(0, Math.min(100, Math.floor(((statusPoints - next.minPoints) * 100) / (l.minPoints - next.minPoints))))
        : null;
    return {
      level: l.level,
      label: l.label,
      minPoints: l.minPoints,
      reward: l.reward,
      state,
      rewardState,
      note,
      percent,
    };
  });
}

// ── states and copy ───────────────────────────────────────────────────────────────────────────────────────────

export const REWARD_STATE_LABEL: Record<VipRewardState, string> = {
  locked: 'Locked',
  available: 'Ready to claim',
  claimed: 'Claimed',
  expired: 'Expired',
};

export interface BlockedCopy {
  title: string;
  body: string;
  /** Alert type: a regional / account hold is `restricted`, a break the player chose is `info`. */
  type: 'info' | 'restricted' | 'warning';
  /** Offer the RG tools next to the message. */
  rgLinks: boolean;
}

/** Why points and claims are paused for this player — never a hint about bypassing a restriction. */
export function blockedCopy(blocked: NonNullable<VipEligibility['blocked']>): BlockedCopy {
  const until = blocked.endsAt ? ` until ${formatDateTimeUTC(blocked.endsAt)}` : '';
  const byReason: Record<VipBlockedReason, BlockedCopy> = {
    cooling_off: {
      title: 'You are on a break',
      body: `Points and claims are paused${until}. Unclaimed rewards are kept; nothing accrues during a break and bets that settle in it earn no points. Status points are a rolling ${WINDOW_DAYS}-day total, so older points still roll off during a break and your tier can drop once they do.`,
      type: 'info',
      rgLinks: true,
    },
    self_excluded: {
      title: 'You are self-excluded',
      body: `Points and claims are paused${until || ' while your self-exclusion is active'}. Unclaimed rewards are kept, but status points are a rolling ${WINDOW_DAYS}-day total: older points still roll off during the exclusion and your tier can drop once they do. VIP rewards cannot be used to return to play early.`,
      type: 'info',
      rgLinks: true,
    },
    region: {
      title: 'The VIP Club is not available in your region',
      body: 'Points and rewards are paused where GLOBAL POOL is not available. Your account and history are not affected.',
      type: 'restricted',
      rgLinks: false,
    },
    suspended: {
      title: 'VIP is paused on your account',
      body: 'Your account is suspended, so points and claims are paused. Your case reference is on your account status page. In this DEMO build nobody answers support messages, so there is no one to contact.',
      type: 'restricted',
      rgLinks: false,
    },
    gaming_blocked: {
      title: 'VIP is paused while gaming is on hold',
      body: 'A review on your account has paused gaming, so points and claims are paused too. Your case reference is on your account status page. In this DEMO build nobody answers support messages, so there is no one to contact.',
      type: 'restricted',
      rgLinks: false,
    },
    onboarding: {
      title: 'Finish setting up your account',
      body: 'Confirm your age, country and consents before earning points or claiming any reward.',
      type: 'warning',
      rgLinks: false,
    },
  };
  return byReason[blocked.reason];
}

/** What a failed claim means for the player (a definite refusal vs a lost answer). */
export function claimErrorText(err: unknown): { title: string; body: string; unknown: boolean } {
  if (err instanceof ApiRequestError) {
    const reason = typeof err.details?.reason === 'string' ? err.details.reason : null;
    if (err.code === 'CONFLICT') {
      const map: Record<string, string> = {
        ALREADY_CLAIMED: 'This reward was already claimed — nothing was added a second time.',
        NOTHING_TO_CLAIM: 'There is nothing to claim right now.',
        NOT_CLAIMABLE_YET: 'This reward is not claimable yet.',
        EXPIRED: 'This reward has expired.',
      };
      if (reason && map[reason]) return { title: 'Not claimed', body: map[reason], unknown: false };
    }
    if (err.code === 'NOT_FOUND') {
      return {
        title: 'Not claimed',
        body: 'This reward could not be found. Reload the page to see your current rewards.',
        unknown: false,
      };
    }
    if (err.code === 'SELF_EXCLUDED') {
      return {
        title: 'Claims are paused',
        body: 'You are on a break or self-excluded, so rewards cannot be claimed right now.',
        unknown: false,
      };
    }
    if (err.code === 'GEO_RESTRICTED') {
      return {
        title: 'The VIP Club is not available in your region',
        body: 'Claims are paused where GLOBAL POOL is not available.',
        unknown: false,
      };
    }
  }
  const d = describeError(err, 'this reward');
  return {
    title: d.title,
    body: d.description,
    unknown: err instanceof ApiRequestError ? err.status >= 500 || err.status === 408 : true,
  };
}

// ── points history ────────────────────────────────────────────────────────────────────────────────────────────

const csvCell = (v: string | number): string => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV of the points history rows (UTC times; the points of an excluded bet are 0). */
export function historyCsv(items: readonly VipHistoryItem[]): string {
  const head = ['Date (UTC)', 'Activity', 'Detail', 'Points', 'Status points after'];
  const rows = items.map((i) => [i.at, i.title, i.detail, i.points, i.balance]);
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

export const HISTORY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'originals', label: 'Originals' },
  { id: 'table', label: 'Table games' },
  { id: 'vip', label: 'Level-ups' },
] as const;

/** The longest bar of the weekly chart: at least 1 so an all-zero chart never divides by zero. */
export const chartMax = (weekly: readonly { points: number }[]): number =>
  Math.max(1, ...weekly.map((w) => w.points));

// ── tier benefits (the published table, one wording everywhere) ──────────────────────────────────────────────

/** The benefit lines of a tier — derived from the published config, so the page can never promise more than is paid. */
export function tierBenefits(tier: VipTierKey): string[] {
  const def = tierDef(tier);
  const range = tierRewardRange(tier);
  const lines: string[] = [];
  if (range) lines.push(`Level-up rewards ${range.min}–${range.max} DEMO credits`);
  if (def.weeklyPer1000) {
    lines.push(
      `Weekly reward: ${fmt(def.weeklyPer1000)} DEMO credits per 1,000 points, calculated Mondays ${String(VIP_REWARDS.weeklyCalcHourUtc).padStart(2, '0')}:00 UTC`,
    );
  } else {
    lines.push('Weekly rewards start at Silver');
  }
  if (def.monthlyPer1000) {
    lines.push(
      `Monthly reward: ${fmt(def.monthlyPer1000)} DEMO credits per 1,000 points, calculated on the 1st`,
    );
  }
  return lines;
}

/** 'Weekly reward — Gold' etc. rate text for tables: '4.00 per 1,000 pts' or '—'. */
export const ratePer1000 = (v: string | null): string => (v ? `${fmt(v)} per 1,000 pts` : '—');
