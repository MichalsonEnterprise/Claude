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
