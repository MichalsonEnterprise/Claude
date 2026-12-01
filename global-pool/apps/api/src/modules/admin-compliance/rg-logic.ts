import { RG_SMALL_CELL_THRESHOLD, type RgReportResponse } from '@gp/shared/schemas';
import type { Prisma } from '@prisma/client';
import {
  COOLING_OFF_DURATIONS,
  SELF_EXCLUSION_DURATION_LABEL,
  type SelfExclusionDuration,
} from '@gp/shared/enums';
import type { ExclusionRow, ExclusionView, RgWeekBucket } from '@gp/shared/schemas';

/** Long self-exclusions stay in force after their end date until the player reopens (the RG module's rule). */
export const LONG_DURATIONS = ['6m', '1y', '5y'] as const;
export const REOPEN_COOLDOWN_HOURS = 24;
const HOUR = 3_600_000;
const DAY = 86_400_000;

export const isBreak = (duration: string) =>
  (COOLING_OFF_DURATIONS as readonly string[]).includes(duration);
export const isLong = (duration: string) => (LONG_DURATIONS as readonly string[]).includes(duration);

export interface ExclusionFacts {
  duration: string;
  startsAt: Date;
  endsAt: Date | null;
  reopenRequestedAt: Date | null;
  reopenedAt: Date | null;
}

/**
 * The state of one record — read only. A break ends on its date; a 6m / 1y / 5y self-exclusion stays closed after its
 * end date until the player asks to reopen, waits the 24 h cool-down, sets limits and confirms; permanent never ends.
 * Admins can read these states and nothing more: no code path changes them.
 */
export function exclusionStatus(
  r: ExclusionFacts,
  now: Date,
): { status: ExclusionRow['status']; label: string; reopenAvailableAt: Date | null } {
  const availableAt = r.reopenRequestedAt
    ? new Date(r.reopenRequestedAt.getTime() + REOPEN_COOLDOWN_HOURS * HOUR)
    : null;
  if (r.endsAt === null || r.endsAt > now) {
    return {
      status: 'active',
      label: r.endsAt === null ? 'Active · permanent' : isBreak(r.duration) ? 'Cooling-off' : 'Active',
      reopenAvailableAt: null,
    };
  }
  if (isLong(r.duration) && !r.reopenedAt) {
    if (!r.reopenRequestedAt)
      return { status: 'awaiting_reopen_request', label: 'Ended · closed until the player asks to return', reopenAvailableAt: null };
    return availableAt && now < availableAt
      ? { status: 'cooling_down', label: 'Return requested · 24 h cool-down', reopenAvailableAt: availableAt }
      : { status: 'ready_to_reopen', label: 'Cool-down over · limits and confirmation pending', reopenAvailableAt: availableAt };
  }
  if (r.reopenedAt) return { status: 'reopened', label: 'Reopened by the player', reopenAvailableAt: availableAt };
  return { status: 'ended', label: 'Ended', reopenAvailableAt: null };
}

/** Prisma filter of an exclusions view (UTC). */
export function exclusionViewWhere(view: ExclusionView, now: Date): Prisma.RgSelfExclusionWhereInput {
  const long = [...LONG_DURATIONS];
  switch (view) {
    case 'active':
      return {
        startsAt: { lte: now },
        OR: [{ endsAt: null }, { endsAt: { gt: now } }, { duration: { in: long }, reopenedAt: null }],
      };
    case 'ending':
      return { endsAt: { gt: now, lte: new Date(now.getTime() + 7 * DAY) } };
    case 'reinstatement':
      return {
        duration: { in: long },
        endsAt: { lte: now },
        reopenedAt: null,
        reopenRequestedAt: { not: null },
      };
    case 'ended':
      return {
        endsAt: { lte: now, gte: new Date(now.getTime() - 90 * DAY) },
        OR: [{ duration: { notIn: long } }, { reopenedAt: { not: null } }],
      };
  }
}

export const durationLabel = (d: string) =>
  SELF_EXCLUSION_DURATION_LABEL[d as SelfExclusionDuration] ?? d;

// ── weeks (UTC, Monday start) ─────────────────────────────────────────────────────────────────────────────

/** Monday 00:00 UTC of the week containing `d`. */
export function weekStartOf(d: Date): Date {
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const weekLabel = (start: Date) => `w/c ${start.getUTCDate()} ${MONTHS[start.getUTCMonth()]}`;

/** The weeks that cover the last `days` days up to `now` (oldest first; the current week is partial). */
export function weekBuckets(days: number, now: Date, keys: readonly string[]): RgWeekBucket[] {
  const first = weekStartOf(new Date(now.getTime() - (days - 1) * DAY));
  const out: RgWeekBucket[] = [];
  for (let t = first.getTime(); t <= now.getTime(); t += 7 * DAY) {
    const start = new Date(t);
    out.push({
      weekStart: start.toISOString().slice(0, 10),
      label: weekLabel(start),
      values: Object.fromEntries(keys.map((k) => [k, 0])),
    });
  }
  return out;
}

/** Add `count` to the bucket of `at` (rows outside the covered weeks are ignored). */
export function addToBucket(
  weeks: RgWeekBucket[],
  at: Date,
  key: string,
  count: number,
): void {
  const iso = weekStartOf(at).toISOString().slice(0, 10);
  const w = weeks.find((x) => x.weekStart === iso);
  if (w && key in w.values) w.values[key] = (w.values[key] ?? 0) + count;
}

/** Percentage with one decimal (null when the denominator is 0). */
export function pct(count: number, of: number): number | null {
  return of > 0 ? Math.round((count / of) * 1000) / 10 : null;
}


// ── small-cell suppression (fx12, verify wave 3 pass 2, security#15) ───────────────────────────────────────────────

/** A count of 1 to threshold-1 identifies a player. Zero never does. */
export const isSmallCell = (n: number | null | undefined, threshold = RG_SMALL_CELL_THRESHOLD): boolean =>
  typeof n === 'number' && n > 0 && n < threshold;

/**
 * Mask the small cells of an RG report for a reader WITHOUT `aml.read`. Masked values become `null`; a total that would let a masked
 * cell be recovered by subtraction (all other cells of its group are shown) is masked with it. Pure and idempotent: the input is not
 * changed, and the result says how many cells were masked.
 */
export function suppressSmallCells(report: RgReportResponse, threshold = RG_SMALL_CELL_THRESHOLD): RgReportResponse {
  const r = structuredClone(report);
  let masked = 0;
  const mask = (n: number | null): number | null => {
    if (!isSmallCell(n, threshold)) return n;
    masked += 1;
    return null;
  };
  const k = r.kpis;
  k.playersWithLimit.count = mask(k.playersWithLimit.count);
  if (k.playersWithLimit.count === null) k.playersWithLimit.pct = null; // a percentage of a masked count would reveal it
  k.playersWithPendingChange = mask(k.playersWithPendingChange);
  k.breaksStarted.coolingOff = mask(k.breaksStarted.coolingOff);
  k.breaksStarted.selfExclusion = mask(k.breaksStarted.selfExclusion);
  const a = k.realityCheckAnswers;
  const before = masked;
  a.continue = mask(a.continue);
  a.history = mask(a.history);
  a.break = mask(a.break);
  if (masked > before) a.total = null; // the total minus the visible cells would give the masked one back
  else a.total = mask(a.total);
  for (const group of [r.limitsSet, r.breaks]) {
    const start = masked;
    for (const w of group.weeks) for (const key of Object.keys(w.values)) w.values[key] = mask(w.values[key] ?? null);
    if (masked > start) group.total = null;
    else group.total = mask(group.total);
  }
  for (const s of r.limitStock) s.players = mask(s.players);
  r.suppression = { applied: true, threshold, maskedCells: masked + (report.suppression.applied ? report.suppression.maskedCells : 0) };
  return r;
}
