import { money } from '@gp/shared/money';

/**
 * Helpers of the admin growth module (Affiliates ADM-A1…A5, Marketing ADM-M1…M6). All amounts are DEMO credits — decimal
 * strings, never floats, formatted with decimal.js; percentages use integer / decimal arithmetic.
 */

/** DEMO credits with 2 decimals (rounded down, never up: a display never shows more than was accrued). */
export const credits = (v: string | number | { toString(): string } | null | undefined): string =>
  money(v == null ? '0' : typeof v === 'object' ? v.toString() : v)
    .toDecimalPlaces(2, 1)
    .toFixed(2);

export const toNum = (v: bigint | number | string | null | undefined): number =>
  v == null ? 0 : typeof v === 'bigint' ? Number(v) : Number(v);

/** Start (inclusive) and end (exclusive) of a UTC month `YYYY-MM`; default: the month of `now`. */
export function utcMonthRange(month: string | undefined, now: Date) {
  const [y, m] = month
    ? [Number(month.slice(0, 4)), Number(month.slice(5, 7))]
    : [now.getUTCFullYear(), now.getUTCMonth() + 1];
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));
  const label = `${y}-${String(m).padStart(2, '0')}`;
  return { start, end, label, isCurrent: now >= start && now < end };
}

export const monthName = (d: Date) =>
  d.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * Percentage change of `cur` against `prev` as a signed string with one decimal; null when there is no base. Counts are
 * integers (numbers); amounts MUST be passed as decimal strings — a fractional JS number is refused as money.
 */
export function deltaPct(cur: number | string, prev: number | string): string | null {
  const base = money(typeof prev === 'number' ? String(prev) : prev);
  if (base.lte(0)) return null;
  const v = money(typeof cur === 'number' ? String(cur) : cur)
    .minus(base)
    .div(base)
    .times(100)
    .toDecimalPlaces(1);
  return `${v.gte(0) ? '+' : ''}${v.toFixed(1)}`;
}

/** Share of `part` in `whole` as a percentage string with one decimal ("7.3"). */
export function sharePct(part: number, whole: number): string {
  if (whole <= 0) return '0.0';
  return money(part).div(whole).times(100).toDecimalPlaces(1).toFixed(1);
}

/** A dense daily series (UTC days, oldest first) from sparse `{ day: 'YYYY-MM-DD', n }` rows. */
export function denseDays(
  rows: { day: string; n: number }[],
  days: number,
  end: Date,
): { day: string; n: number }[] {
  const byDay = new Map(rows.map((r) => [r.day, r.n]));
  const out: { day: string; n: number }[] = [];
  const last = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(last - i * 86_400_000).toISOString().slice(0, 10);
    out.push({ day, n: byDay.get(day) ?? 0 });
  }
  return out;
}

/** How many bullets follow the first character of a masked handle: fixed, so the length of the handle is not revealed either. */
export const MASK_BULLETS = '•••';

/**
 * `j•••` — the only part of a handle an admin export or card shows for another person: the FIRST character and a fixed run of
 * bullets, whatever the length (verify wave 3, security#9: the old "first two + last two" showed 4-character handles in full and
 * 4 of 5 characters of a 5-character one). No leading "@" (a cell starting with "@" is a spreadsheet formula and was prefixed with
 * an apostrophe); a handle that is not set falls back to the public id, which is already an opaque reference.
 */
export function maskHandle(handle: string | null | undefined, publicId: string): string {
  const first = Array.from((handle ?? '').replace(/^@+/u, ''))[0];
  return first ? `${first}${MASK_BULLETS}` : publicId;
}

export const REFERRAL_ADMIN_PLAN = {
  key: 'standard',
  label: 'Standard programme',
  detail: '20% of the platform fee · 12 months per invited player',
} as const;
