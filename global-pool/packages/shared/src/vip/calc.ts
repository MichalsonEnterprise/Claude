/**
 * VIP CLUB — pure calculations shared by the API (which derives every level and reward from the point ledger with
 * them) and the web (which previews them). Money is decimal.js only (never JS floats); points are integers; game
 * outcomes are NOT touched here — VIP status never changes odds or results.
 */
import { money, roundDown, type MoneyInput } from '../money';
import {
  VIP_LEVELS,
  VIP_POINTS,
  VIP_REWARDS,
  VIP_TABLE_GAME_SLUGS,
  VIP_TIERS,
  type VipLevelDef,
  type VipTierDef,
  type VipTierKey,
} from './terms';

const DAY_MS = 86_400_000;

// ── UTC periods ─────────────────────────────────────────────────────────────────────────────────────────────────

const pad = (n: number): string => String(n).padStart(2, '0');
const toDate = (v: Date | string): Date => (typeof v === 'string' ? new Date(v) : v);

/** '2026-11-30' */
export const vipDay = (d: Date | string): string => toDate(d).toISOString().slice(0, 10);

/** Monday 00:00 UTC of the week containing `d`. */
export function vipWeekStart(d: Date | string): Date {
  const x = toDate(d);
  const day = Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate());
  const dow = (new Date(day).getUTCDay() + 6) % 7; // Monday = 0
  return new Date(day - dow * DAY_MS);
}

/** First day 00:00 UTC of the calendar month containing `d`. */
export function vipMonthStart(d: Date | string): Date {
  const x = toDate(d);
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1));
}

/** '2026-11' */
export const vipMonthKey = (d: Date | string): string => {
  const x = toDate(d);
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}`;
};

export interface VipPeriod {
  /** Week: the Monday ('2026-11-16'); month: '2026-11'. */
  key: string;
  start: Date;
  /** Exclusive end (the next Monday / the 1st of the next month, 00:00 UTC). */
  end: Date;
  /** First moment the reward of this period is calculated and claimable (end + calc hour, UTC). */
  calculatedAt: Date;
}

export function weekPeriod(weekStart: Date | string): VipPeriod {
  const start = vipWeekStart(weekStart);
  const end = new Date(start.getTime() + 7 * DAY_MS);
  return {
    key: vipDay(start),
    start,
    end,
    calculatedAt: new Date(end.getTime() + VIP_REWARDS.weeklyCalcHourUtc * 3_600_000),
  };
}

export function monthPeriod(monthKeyOrDate: string | Date): VipPeriod {
  const start =
    typeof monthKeyOrDate === 'string' && /^\d{4}-\d{2}$/.test(monthKeyOrDate)
      ? new Date(Date.UTC(Number(monthKeyOrDate.slice(0, 4)), Number(monthKeyOrDate.slice(5, 7)) - 1, 1))
      : vipMonthStart(monthKeyOrDate);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return {
    key: vipMonthKey(start),
    start,
    end,
    calculatedAt: new Date(end.getTime() + VIP_REWARDS.monthlyCalcHourUtc * 3_600_000),
  };
}

// ── points ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Status points of one settled bet: 1 per 1.00 DEMO credit wagered, rounded DOWN (a 0.10 bet earns none). */
export function pointsForStake(stake: MoneyInput): number {
  const s = money(stake);
  if (s.lte(0)) return 0;
  return roundDown(s.times(VIP_POINTS.perCredit), 0).toNumber();
}

export interface PointEntryLike {
  earnedAt: Date | string;
  points: number;
}

/** Start (exclusive) of the rolling window that ends at `at`. */
export const windowStart = (at: Date | string): Date =>
  new Date(toDate(at).getTime() - VIP_POINTS.windowDays * DAY_MS);

/** Rolling status points at `at`: entries earned in (at − 365 days, at]. */
export function statusPointsAt(entries: readonly PointEntryLike[], at: Date | string): number {
  const end = toDate(at).getTime();
  const from = windowStart(at).getTime();
  let total = 0;
  for (const e of entries) {
    const t = toDate(e.earnedAt).getTime();
    if (t > from && t <= end) total += e.points;
  }
  return total;
}

// ── levels and tiers ────────────────────────────────────────────────────────────────────────────────────────────

/** The level a status-points total sits in (always level 1 or higher). */
export function levelForPoints(points: number): VipLevelDef {
  let found = VIP_LEVELS[0]!;
  for (const l of VIP_LEVELS) {
    if (points >= l.minPoints) found = l;
    else break;
  }
  return found;
}

export const levelByNumber = (level: number): VipLevelDef | null =>
  VIP_LEVELS.find((l) => l.level === level) ?? null;

export const tierOfLevel = (level: number): VipTierKey => levelByNumber(level)?.tier ?? 'bronze';

export const tierForPoints = (points: number): VipTierKey => levelForPoints(points).tier;

export function nextTierOf(tier: VipTierKey): VipTierDef | null {
  const i = VIP_TIERS.findIndex((t) => t.tier === tier);
  return VIP_TIERS[i + 1] ?? null;
}

export interface VipProgress {
  level: number;
  levelLabel: string;
  tier: VipTierKey;
  tierName: string;
  statusPoints: number;
  /** The next level (null at the top level). */
  nextLevel: null | {
    level: number;
    label: string;
    minPoints: number;
    pointsToGo: number;
    reward: string | null;
  };
  /** Progress inside the current level (0–100, whole percent, integer maths). */
  levelPercent: number;
  /** The next tier (null at Diamond). */
  nextTier: null | { tier: VipTierKey; name: string; minPoints: number; pointsToGo: number };
  /** Progress from the start of the current tier to the next tier (0–100). */
  tierPercent: number;
}

const percent = (part: number, whole: number): number =>
  whole <= 0 ? 100 : Math.max(0, Math.min(100, Math.floor((part * 100) / whole)));

/** Everything the level / progress screens show, derived from one number. */
export function vipProgress(statusPoints: number): VipProgress {
  const points = Math.max(0, Math.floor(statusPoints));
  const lvl = levelForPoints(points);
  const next = VIP_LEVELS.find((l) => l.level === lvl.level + 1) ?? null;
  const tier = VIP_TIERS.find((t) => t.tier === lvl.tier)!;
  const nextTier = nextTierOf(lvl.tier);
  return {
    level: lvl.level,
    levelLabel: lvl.label,
    tier: lvl.tier,
    tierName: tier.name,
    statusPoints: points,
    nextLevel: next
      ? {
          level: next.level,
          label: next.label,
          minPoints: next.minPoints,
          pointsToGo: next.minPoints - points,
          reward: next.reward,
        }
      : null,
    levelPercent: next ? percent(points - lvl.minPoints, next.minPoints - lvl.minPoints) : 100,
    nextTier: nextTier
      ? {
          tier: nextTier.tier,
          name: nextTier.name,
          minPoints: nextTier.minPoints,
          pointsToGo: nextTier.minPoints - points,
        }
      : null,
    tierPercent: nextTier ? percent(points - tier.minPoints, nextTier.minPoints - tier.minPoints) : 100,
  };
}

export interface LevelCrossing {
  level: number;
  /** When the level was first reached (the `at` of the point entry that crossed the threshold). */
  at: Date;
  /** Status points right after that entry. */
  pointsAtReach: number;
}

/**
 * Levels reached for the FIRST time while `increments` (point entries in time order) are added to a status total of
 * `startPoints`. `highestReached` = the highest level that already has a level-up record: a level is rewarded once
 * per player — dropping a level when old points roll off and climbing back pays nothing again.
 */
export function crossedLevels(
  startPoints: number,
  highestReached: number,
  increments: readonly { at: Date; points: number }[],
): LevelCrossing[] {
  const out: LevelCrossing[] = [];
  let running = startPoints;
  let highest = highestReached;
  for (const inc of increments) {
    if (inc.points <= 0) continue;
    running += inc.points;
    const lvl = levelForPoints(running).level;
    for (let l = highest + 1; l <= lvl; l++) out.push({ level: l, at: inc.at, pointsAtReach: running });
    if (lvl > highest) highest = lvl;
  }
  return out;
}

// ── rewards ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Reward of a period: `points × rate ÷ 1,000`, rounded DOWN to 0.01. Null when the tier has no such reward or it rounds to 0. */
export function periodRewardAmount(points: number, per1000: string | null): string | null {
  if (per1000 === null || points <= 0) return null;
  const amount = roundDown(money(points).times(money(per1000)).div(1000), VIP_REWARDS.decimals);
  return amount.gt(0) ? amount.toFixed(VIP_REWARDS.decimals) : null;
}

export const weeklyRewardAmount = (points: number, tier: VipTierKey): string | null =>
  periodRewardAmount(points, VIP_TIERS.find((t) => t.tier === tier)!.weeklyPer1000);

export const monthlyRewardAmount = (points: number, tier: VipTierKey): string | null =>
  periodRewardAmount(points, VIP_TIERS.find((t) => t.tier === tier)!.monthlyPer1000);

export type VipRewardState = 'locked' | 'available' | 'claimed' | 'expired';

/**
 * Claim state of a reward: `claimed` once a claim exists; `locked` before it is available (a coming-up reward);
 * `expired` only when the published terms carry an expiry and it has passed; otherwise `available`.
 */
export function rewardState(
  r: { availableAt: Date | string; expiresAt: Date | string | null; claimed: boolean },
  now: Date,
): VipRewardState {
  if (r.claimed) return 'claimed';
  if (now.getTime() < toDate(r.availableAt).getTime()) return 'locked';
  if (r.expiresAt && now.getTime() >= toDate(r.expiresAt).getTime()) return 'expired';
  return 'available';
}

/** Real server-defined expiry of a reward calculated at `availableAt` (null = never expires, as published). */
export function rewardExpiry(availableAt: Date): Date | null {
  return VIP_REWARDS.claimWindowDays === null
    ? null
    : new Date(availableAt.getTime() + VIP_REWARDS.claimWindowDays * DAY_MS);
}

// ── roll-off ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface RollOffMonth {
  /** '2026-12' — the month in which these points leave the rolling window. */
  month: string;
  points: number;
  /** When the first of them rolls off. */
  firstAt: string;
}

export interface RollOffView {
  /** The next months in which points leave the window (nothing is listed for months with no roll-off). */
  schedule: RollOffMonth[];
  /** First moment, with NO further play, at which the status total falls below the current tier's minimum (null = it never does). */
  tierHeldUntil: null | { at: string; pointsAfter: number };
  /** Status points at that moment (with no further play). */
  pointsNow: number;
}

/** Points leaving the rolling window (365 days after they were earned), grouped by month, and how long the tier holds. */
export function rollOff(
  entries: readonly PointEntryLike[],
  now: Date,
  tierMinPoints: number,
  months = 3,
): RollOffView {
  const from = windowStart(now).getTime();
  const live = entries
    .map((e) => ({ at: toDate(e.earnedAt).getTime(), points: e.points }))
    .filter((e) => e.points > 0 && e.at > from && e.at <= now.getTime())
    .sort((a, b) => a.at - b.at);
  const total = live.reduce((s, e) => s + e.points, 0);
  const byMonth = new Map<string, RollOffMonth>();
  for (const e of live) {
    const rollAt = new Date(e.at + VIP_POINTS.windowDays * DAY_MS);
    const key = vipMonthKey(rollAt);
    const cur = byMonth.get(key);
    if (cur) cur.points += e.points;
    else byMonth.set(key, { month: key, points: e.points, firstAt: rollAt.toISOString() });
  }
  let running = total;
  let held: RollOffView['tierHeldUntil'] = null;
  for (const e of live) {
    running -= e.points;
    if (running < tierMinPoints) {
      held = { at: new Date(e.at + VIP_POINTS.windowDays * DAY_MS).toISOString(), pointsAfter: running };
      break;
    }
  }
  return {
    schedule: [...byMonth.values()].slice(0, months),
    tierHeldUntil: tierMinPoints > 0 ? held : null,
    pointsNow: total,
  };
}

// ── labels (shared so the API and the web word things identically) ─────────────────────────────────────────────

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** 'Mon 16 – Sun 22 Nov 2026' for the week starting Monday '2026-11-16' (month names on both sides when it spans two). */
export function vipWeekLabel(weekStart: string): string {
  const start = new Date(`${weekStart}T00:00:00Z`);
  const end = new Date(start.getTime() + 6 * DAY_MS);
  const part = (d: Date, withMonth: boolean) =>
    `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()}${withMonth ? ` ${SHORT_MONTHS[d.getUTCMonth()]}` : ''}`;
  const sameMonth = start.getUTCMonth() === end.getUTCMonth();
  return `${part(start, !sameMonth)} – ${part(end, true)} ${end.getUTCFullYear()}`;
}

/** 'November 2026' for '2026-11'. */
export function vipMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  return `${LONG_MONTHS[Number(m) - 1] ?? monthKey} ${y}`;
}

/** The group of the points history a game belongs to. */
export const vipGroupOfGame = (slug: string): 'originals' | 'table' =>
  VIP_TABLE_GAME_SLUGS.includes(slug) ? 'table' : 'originals';

/** Title and detail line of a reward row — one wording for the API and the web. */
export function vipRewardText(r: {
  kind: 'weekly' | 'monthly' | 'level_up';
  tier: VipTierKey;
  level: number | null;
  periodKey: string;
}): { title: string; detail: string } {
  const tierName = VIP_TIERS.find((t) => t.tier === r.tier)?.name ?? r.tier;
  if (r.kind === 'weekly') {
    return { title: `Weekly reward — ${tierName}`, detail: `Your play ${vipWeekLabel(r.periodKey)}` };
  }
  if (r.kind === 'monthly') {
    return {
      title: `Monthly reward — ${tierName}`,
      detail: `Your play in ${vipMonthLabel(r.periodKey)}`,
    };
  }
  const lvl = r.level === null ? null : levelByNumber(r.level);
  return {
    title: lvl ? `Level-up — ${lvl.label} (Level ${lvl.level})` : 'Level-up',
    detail: 'Reward for reaching a new level',
  };
}
