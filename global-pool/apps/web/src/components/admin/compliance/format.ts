import type {
  ChangeRequestRow,
  ChangeRequestStatus,
  CountryRow,
  ExclusionRow,
  RgWeekBucket,
  ScreeningRow,
} from '@gp/shared/schemas-lite';

import type { Tone } from '@/components/admin-b/primitives';

/** Pure helpers of the Compliance and System screens (unit-tested in test/admin-compliance.test.tsx). */

export const REQUEST_STATUS_LABEL: Record<ChangeRequestStatus, string> = {
  pending: 'Awaiting second admin',
  approved: 'Approved',
  rejected: 'Declined',
  cancelled: 'Withdrawn',
  expired: 'Lapsed',
};
export const REQUEST_STATUS_TONE: Record<ChangeRequestStatus, Tone> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
  cancelled: 'neutral',
  expired: 'neutral',
};

/** One-line summary of what a request still needs (shown in lists). */
export function requestNeeds(r: Pick<ChangeRequestRow, 'status' | 'requestedBy' | 'requestedByMe' | 'canDecide'>): string {
  if (r.status !== 'pending') return REQUEST_STATUS_LABEL[r.status];
  if (r.canDecide) return 'Waiting for you — a different admin from the requester';
  if (r.requestedByMe) return 'You requested this — a different admin must approve';
  return `Requested by ${r.requestedBy} — waiting for a different admin`;
}

export const SCREENING_STATUS_TONE: Record<ScreeningRow['status'], Tone> = {
  no_match: 'neutral',
  needs_review: 'warning',
  confirmed: 'danger',
  dismissed: 'success',
};

export const EXCLUSION_STATUS_TONE: Record<ExclusionRow['status'], Tone> = {
  active: 'danger',
  ended: 'neutral',
  awaiting_reopen_request: 'warning',
  cooling_down: 'warning',
  ready_to_reopen: 'info',
  reopened: 'success',
};

/** A cooling-off break is a pause the player chose, not an exclusion: its active state is shown calmer (info) than an active self-exclusion. */
export function exclusionTone(r: Pick<ExclusionRow, 'kind' | 'status'>): Tone {
  return r.kind === 'cooling_off' && r.status === 'active' ? 'info' : EXCLUSION_STATUS_TONE[r.status];
}

export interface Capability {
  key: 'play' | 'signup' | 'deposits' | 'withdrawals';
  label: string;
  allowed: boolean;
  note: string;
}

/**
 * What a country's status means for a player there (mirrors the server rule). A restricted region does not stop sign-in or a
 * withdrawal REQUEST, but "always available" would overclaim: an AML hold, an account or withdrawal freeze, KYC and limits or the
 * circuit breaker can still hold a withdrawal (truth#16).
 */
export function capabilities(status: CountryRow['status']): Capability[] {
  const open = status === 'permitted';
  return [
    { key: 'play', label: 'Play & entries', allowed: open, note: open ? 'Allowed' : 'Blocked' },
    { key: 'signup', label: 'Sign-in', allowed: true, note: 'Allowed' },
    { key: 'deposits', label: 'New deposits', allowed: open, note: open ? 'Allowed' : 'Blocked' },
    {
      key: 'withdrawals',
      label: 'Withdrawal requests',
      allowed: true,
      note: 'Allowed · the normal withdrawal checks still apply',
    },
  ];
}

export const ORIGIN_LABEL: Record<CountryRow['origin'], string> = {
  rule: 'Admin rule',
  default: 'Platform default list',
  default_overridden: 'Default list, explicitly permitted',
  none: 'No rule',
};

/** Hours since an ISO time, as a short label ("just now", "5 h", "3 d"). */
export function ageLabel(iso: string, now = Date.now()): string {
  const h = Math.floor((now - new Date(iso).getTime()) / 3_600_000);
  if (h < 1) return 'just now';
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** Axis for one chart: the top is a "quarter-friendly" value (4, 8, 12, 20, 40 …) so the four tick steps are whole numbers. */
export function barHeights(weeks: RgWeekBucket[], keys: string[]): { max: number; ticks: number[] } {
  const max = Math.max(0, ...weeks.flatMap((w) => keys.map((k) => w.values[k] ?? 0)));
  const top = niceCeil(max);
  return { max: top, ticks: [0, 1, 2, 3, 4].map((i) => (top / 4) * i) };
}

/** Smallest of 4, 8, 12, 20, 40, 80, 120, 200 … that is ≥ n (every one divides into four whole steps). */
export function niceCeil(n: number): number {
  for (let p = 1; p <= 1e12; p *= 10) {
    for (const f of [4, 8, 12, 20]) if (f * p >= n) return f * p;
  }
  return n;
}

export const pctOf = (value: number, max: number): number =>
  value <= 0 || max <= 0 ? 0 : Math.max(2, Math.round((value / max) * 100));

/** "1.28 M"-free: a plain thousands-separated integer. */
export const num = (n: number): string => n.toLocaleString('en-US');

/** Download the CSV the server returned (never re-generated client-side). */
export function downloadCsv(result: { csv: string; contentType: string; fileName: string }): void {
  const blob = new Blob([result.csv], { type: result.contentType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = result.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * "2026-12-03T16:30" (a `datetime-local` value READ AS UTC — every time in the admin console is UTC, and the fields that
 * use this say so in their label) → ISO instant, or null when empty / invalid. Never reads the browser's time zone.
 */
export function utcInputToIso(v: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v.trim())) return null;
  const d = new Date(`${v.trim()}:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** ISO instant → `datetime-local` value in UTC ("" for null / invalid): the inverse of `utcInputToIso`. */
export function isoToUtcInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 16);
}

/**
 * A count that may be masked (small-cell suppression for a role without `aml.read`, fx12 security#15): `null` is a cell of 1 to
 * 4 players and is printed "< 5", never as 0 and never as a guess. Zero is never masked.
 */
export function maskedCount(n: number | null | undefined, threshold = 5): string {
  if (n === null || n === undefined) return `< ${threshold}`;
  return n.toLocaleString('en-US');
}

/** The sum of two counts that may be masked: unknown (`null`) as soon as either part is. */
export function sumMasked(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : a + b;
}
