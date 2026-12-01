/**
 * REFERRALS — pure calculations shared by the API (which accrues with them) and the web (which previews them).
 * Money is decimal.js only (never JS floats). Nothing here reads or writes a ledger.
 */
import { money, roundDown, type MoneyInput } from '../money';
import {
  ACTIVE_WINDOW_DAYS,
  CALCULATOR,
  KYC_ORDER,
  PAYOUT_OPEN,
  PAYOUT_RESERVING,
  REFERRAL_CHANNELS,
  REFERRAL_PROGRAM,
  STATS_RANGE_DAYS,
  type InvitedStatus,
  type KycLevelKey,
  type PayoutStatus,
  type ReferralChannel,
  type StatsRange,
} from './terms';

const DAY_MS = 86_400_000;

// ── money ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Commission for a platform-fee amount: `fee × rate`, rounded DOWN to 6 decimals (never up). */
export function commissionFor(
  feeAmount: MoneyInput,
  rateBps: number = REFERRAL_PROGRAM.rateBps,
): string {
  return roundDown(money(feeAmount).times(rateBps).div(10_000), 6).toFixed();
}

/** Decimal sum of strings, as a plain decimal string. */
export function sumAmounts(values: readonly MoneyInput[]): string {
  return values
    .reduce<ReturnType<typeof money>>((acc, v) => acc.plus(money(v)), money(0))
    .toFixed();
}

/** Whole-percent change between two counts/amounts (null when there is no previous value). */
export function changePercent(current: MoneyInput, previous: MoneyInput): string | null {
  const p = money(previous);
  if (p.lte(0)) return null;
  return roundDown(money(current).minus(p).div(p).times(100), 1).toFixed(1);
}

/** `part / whole` as a percentage with 1 decimal (null when `whole` is 0). */
export function ratioPercent(part: MoneyInput, whole: MoneyInput): string | null {
  const w = money(whole);
  if (w.lte(0)) return null;
  return roundDown(money(part).div(w).times(100), 1).toFixed(1);
}

// ── calculator (PUB-11) ─────────────────────────────────────────────────────────────────────────────────────────

export interface CommissionEstimate {
  players: number;
  entriesPerPlayer: number;
  entries: number;
  fees: string;
  commission: string;
  /** 12 months at this pace (an illustration, not a forecast). */
  yearly: string;
}

const clampInt = (v: number, min: number, max: number): number => {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, Math.trunc(v)));
};

/** Monthly commission illustration: players × entries × fee × rate (integers in, decimals out). */
export function estimateCommission(input: {
  players: number;
  entriesPerPlayer: number;
}): CommissionEstimate {
  const players = clampInt(input.players, CALCULATOR.min.players, CALCULATOR.max.players);
  const entriesPerPlayer = clampInt(
    input.entriesPerPlayer,
    CALCULATOR.min.entriesPerPlayer,
    CALCULATOR.max.entriesPerPlayer,
  );
  const entries = players * entriesPerPlayer;
  const fees = money(REFERRAL_PROGRAM.platformFeePerEntry).times(entries);
  const commission = commissionFor(fees);
  return {
    players,
    entriesPerPlayer,
    entries,
    fees: fees.toFixed(2),
    commission: roundDown(commission, 2).toFixed(2),
    yearly: roundDown(money(commission).times(REFERRAL_PROGRAM.earningMonths), 2).toFixed(2),
  };
}

/** Parses the calculator's text inputs ('' / 'abc' → fallback); integers only. */
export function parseCountInput(raw: string, fallback: number): number {
  const t = raw.replace(/[\s,]/g, '');
  if (!/^\d{1,9}$/.test(t)) return fallback;
  return Number(t);
}

// ── codes, links, masking ───────────────────────────────────────────────────────────────────────────────────────

/** Upper-case, spaces / dashes stripped; null when it cannot be a code ('NOVAK27'). */
export function normalizeReferralCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const code = raw.trim().replace(/[\s-]/g, '').toUpperCase();
  const { codeMinLength: min, codeMaxLength: max } = REFERRAL_PROGRAM;
  return new RegExp(`^[A-Z0-9]{${min},${max}}$`).test(code) ? code : null;
}

/** Letters/digits of a handle → the base of a code ('nova.k' → 'NOVAK'), padded to the minimum length. */
export function codeBaseFromHandle(handle: string | null | undefined, fallback = 'GP'): string {
  const base = (handle ?? '')
    .replace(/[^a-z0-9]/gi, '')
    .toUpperCase()
    .slice(0, 6);
  const out = base.length >= 2 ? base : `${base}${fallback}`.toUpperCase();
  return out.slice(0, 6);
}

/** '/r/NOVAK27' (+ `?src=telegram` for a share channel; the plain link is the "Copied link" channel). */
export function referralPath(code: string, channel: ReferralChannel = 'link'): string {
  return channel === 'link' ? `/r/${code}` : `/r/${code}?src=${channel}`;
}

/** Channel from a `src` query value; unknown / missing → the plain link channel. */
export function channelFromSrc(src: string | null | undefined): ReferralChannel {
  const v = (src ?? '').toLowerCase();
  return (REFERRAL_CHANNELS as readonly string[]).includes(v) ? (v as ReferralChannel) : 'link';
}

/**
 * Privacy mask for an invited player's handle: first two + last two characters ('juno88' → 'ju•••88'); shorter
 * handles keep one character at each end, one-character handles show nothing but the dots. Never reveals the middle.
 */
export function maskHandle(handle: string | null | undefined): string {
  const h = (handle ?? '').trim();
  if (h.length === 0) return '•••';
  if (h.length <= 3) return `${h.slice(0, 1)}•••`;
  if (h.length <= 5) return `${h.slice(0, 1)}•••${h.slice(-1)}`;
  return `${h.slice(0, 2)}•••${h.slice(-2)}`;
}

/** Two upper-case initials from the handle's letters/digits ('juno88' → 'JU'). */
export function initialsOf(handle: string | null | undefined): string {
  const t = (handle ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase();
  return t.slice(0, 2) || '??';
}

// ── time ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Adds calendar months in UTC, clamping the day ('2026-03-31' + 1 → '2026-04-30'). */
export function addMonthsUtc(from: Date, months: number): Date {
  const y = from.getUTCFullYear();
  const m = from.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      y,
      m,
      Math.min(from.getUTCDate(), lastDay),
      from.getUTCHours(),
      from.getUTCMinutes(),
      from.getUTCSeconds(),
      from.getUTCMilliseconds(),
    ),
  );
}

/** End of the commission window for a player who signed up at `signUpAt` (exclusive). */
export function earningUntil(signUpAt: Date): Date {
  return addMonthsUtc(signUpAt, REFERRAL_PROGRAM.earningMonths);
}

/** True while `at` is inside [start, signUp + 12 months). */
export function inEarningWindow(start: Date, at: Date): boolean {
  return at.getTime() >= start.getTime() && at.getTime() < earningUntil(start).getTime();
}

/** UTC day key '2026-11-27'. */
export const dayKey = (d: Date): string => d.toISOString().slice(0, 10);
/** UTC month key '2026-11'. */
export const monthKey = (d: Date): string => d.toISOString().slice(0, 7);

/** The `days` UTC days that end with the day of `now` (oldest first), as 'YYYY-MM-DD'. */
export function lastDays(now: Date, days: number): string[] {
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: days }, (_, i) => dayKey(new Date(end - (days - 1 - i) * DAY_MS)));
}

export interface RangeWindow {
  range: StatsRange;
  days: number;
  /** Inclusive start (00:00 UTC of the first day) and exclusive end (00:00 UTC after today). */
  from: Date;
  to: Date;
  previousFrom: Date;
  previousTo: Date;
}

/** The statistics window of a range and the equally long one just before it. */
export function statsWindow(range: StatsRange, now: Date): RangeWindow {
  const days = STATS_RANGE_DAYS[range];
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const to = new Date(today + DAY_MS);
  const from = new Date(to.getTime() - days * DAY_MS);
  return {
    range,
    days,
    from,
    to,
    previousFrom: new Date(from.getTime() - days * DAY_MS),
    previousTo: from,
  };
}

/** Whether `lastEntryAt` is inside the "active" window ending at `now`. */
export function isActivePlayer(lastEntryAt: Date | null | undefined, now: Date): boolean {
  return !!lastEntryAt && now.getTime() - lastEntryAt.getTime() <= ACTIVE_WINDOW_DAYS * DAY_MS;
}

// ── KYC / status ────────────────────────────────────────────────────────────────────────────────────────────────

export const kycAtLeast = (level: KycLevelKey | string, needed: KycLevelKey): boolean =>
  KYC_ORDER.indexOf(level as KycLevelKey) >= KYC_ORDER.indexOf(needed);

export const kycLabel = (level: KycLevelKey | string): string =>
  level === 'level_1' ? 'L1' : level === 'level_2' ? 'L2' : level === 'level_3' ? 'L3' : '—';

/** Status shown for an invited player. */
export function invitedStatus(input: {
  referralStatus: 'active' | 'under_review' | 'void';
  qualified: boolean;
  lastEntryAt: Date | null;
  now: Date;
}): InvitedStatus {
  if (input.referralStatus !== 'active') return 'under_review';
  if (!input.qualified) return 'unverified';
  return isActivePlayer(input.lastEntryAt, input.now) ? 'active' : 'inactive';
}

// ── payouts ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type PayoutAmountError = 'invalid' | 'below_minimum' | 'above_available';

/** Parses a payout amount ('48.60'): 2 decimals max, positive. */
export function parsePayoutAmount(raw: string): string | null {
  const t = raw.trim().replace(/,/g, '');
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) return null;
  const v = money(t);
  return v.gt(0) ? v.toFixed(2) : null;
}

/** Validates a payout amount against the published minimum and the available commission. */
export function checkPayoutAmount(
  raw: string,
  available: MoneyInput,
): {
  amount: string | null;
  error: PayoutAmountError | null;
} {
  const amount = parsePayoutAmount(raw);
  if (!amount) return { amount: null, error: 'invalid' };
  if (money(amount).lt(REFERRAL_PROGRAM.minimumPayout)) return { amount, error: 'below_minimum' };
  if (money(amount).gt(money(available))) return { amount, error: 'above_available' };
  return { amount, error: null };
}

/** The most that can be requested: the available commission truncated to 2 decimals. */
export function maxPayout(available: MoneyInput): string {
  return roundDown(available, 2).toFixed(2);
}

export const reservesBalance = (status: PayoutStatus): boolean =>
  (PAYOUT_RESERVING as readonly PayoutStatus[]).includes(status);
export const isOpenPayout = (status: PayoutStatus): boolean =>
  (PAYOUT_OPEN as readonly PayoutStatus[]).includes(status);

/** 'PO-0412' from a sequence number. */
export const payoutReference = (n: number): string => `PO-${String(n).padStart(4, '0')}`;

// ── CSV (client-side export of the rows the player can already see) ──────────────────────────────────────────────

/** RFC-4180 CSV; cells starting with = + - @ are prefixed with ' (spreadsheet formula injection). */
export function toCsv(
  header: readonly string[],
  rows: readonly (readonly (string | number)[])[],
): string {
  const cell = (v: string | number): string => {
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}
