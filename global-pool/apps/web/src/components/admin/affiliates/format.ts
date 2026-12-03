import { formatCount, formatDateTimeUTC, formatTimeUTC } from '@gp/shared/format';
import { formatUSDT, money } from '@gp/shared/money';

/**
 * Formatting for the admin Affiliates / Marketing pages. Every amount is a DEMO credit (no cash value) held as a decimal
 * string and formatted through @gp/shared/money — never a JS float, never labelled USDT.
 */
export const DEMO_UNIT = 'DEMO credits';
export const DEMO_LABEL = 'DEMO credits · no cash value';

/** "1,234.56" (2 decimals, truncated like every other amount in the product). */
export const credits = (v: string | null | undefined): string =>
  v === null || v === undefined ? '—' : formatUSDT(v, { symbol: false });

export const count = (n: number | null | undefined): string => formatCount(n ?? 0);
export const dt = (iso: string | null | undefined): string => (iso ? formatDateTimeUTC(iso) : '—');
/** "Dec 2026" from "2026-12". */
export const monthShort = (label: string): string =>
  new Date(`${label}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
export const clock = (iso: string | null | undefined): string => (iso ? `${formatTimeUTC(iso)} UTC` : '—');

/** "+4.0%" / "−1.1%" from a signed decimal string; "—" when there is no base. */
export function deltaText(v: string | null | undefined): string {
  if (v === null || v === undefined) return '—';
  const m = money(v);
  if (m.isZero()) return '0.0%';
  return `${m.isNegative() ? '−' : '+'}${m.abs().toFixed(1)}%`;
}
export const deltaTone = (v: string | null | undefined): 'success' | 'danger' | 'neutral' =>
  v === null || v === undefined || money(v).isZero() ? 'neutral' : money(v).isNegative() ? 'danger' : 'success';

/** "ju•••88" is what the API sends for invitees; an affiliate shows their handle (or the public id without one). */
export const who = (p: { handle: string | null; publicId: string }): string => (p.handle ? `@${p.handle}` : p.publicId);

/** "Mon 23 Nov – Sun 29 Nov 2026" style window from two ISO times (UTC); "ongoing" for a null end. */
export function windowText(startsAt: string | null | undefined, endsAt: string | null | undefined): string {
  const s = startsAt ? formatDateTimeUTC(startsAt) : 'On approval';
  return `${s} – ${endsAt ? formatDateTimeUTC(endsAt) : 'ongoing'}`;
}

/** Relative age ("3 h ago", "2 d ago") — display only. */
export function ago(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '—';
  const s = Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 1000));
  if (s < 90) return 'just now';
  if (s < 5_400) return `${Math.round(s / 60)} min ago`;
  if (s < 129_600) return `${Math.round(s / 3_600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}
