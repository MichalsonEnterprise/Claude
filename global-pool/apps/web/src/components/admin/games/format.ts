import { formatCount, formatDateTimeUTC, formatTimeUTC } from '@gp/shared/format';
import { formatUSDT, money } from '@gp/shared/money';

import type { CheckState, TitleState } from '@/lib/api/admin-games';

/**
 * Formatting for the admin Games pages. Every amount is a DEMO credit (no cash value) held as a decimal string and
 * formatted through @gp/shared/money — never a JS float, never labelled USDT.
 */
export const DEMO_UNIT = 'DEMO credits';

/** "1,234.56" (2 decimals, truncated like every other amount in the product). */
export const credits = (v: string | null | undefined): string =>
  v === null || v === undefined ? '—' : formatUSDT(v, { symbol: false });

/** "+10.00" / "−50.00" (typographic minus). */
export function signedCredits(v: string | null | undefined): string {
  if (v === null || v === undefined) return '—';
  const m = money(v);
  if (m.isZero()) return '0.00';
  const body = formatUSDT(m.abs().toFixed(), { symbol: false });
  return `${m.isNegative() ? '−' : '+'}${body}`;
}

/**
 * The House edge column of a catalogue row (truth#7). A catalogue-only title has NO engine and no edge on record: the API serves
 * `display: null` and this prints a dash with the reason — never a marketing label as if it were a published figure.
 */
export const NO_EDGE_LABEL = '— (catalogue entry, no engine)';
export const POOL_EDGE_LABEL = '— (see Global Pool Management)';
export function edgeText(
  h: { display: string | null } | null | undefined,
  state?: TitleState,
): string {
  if (h?.display) return h.display;
  return state === 'managed_elsewhere' ? POOL_EDGE_LABEL : NO_EDGE_LABEL;
}

/** The Provider column: only the platform itself is on record ('Platform (in-house)'); everything else is a dash. */
export const providerText = (p: string | null | undefined): string => (p ? p : '—');

/** Percent from a decimal string: "1.48%". */
export const percent = (v: string | null | undefined): string =>
  v === null || v === undefined ? '—' : `${v}%`;

/** Percentage points, signed: "−0.03 pp". */
export function pp(v: string | null | undefined): string {
  if (v === null || v === undefined) return '—';
  const m = money(v);
  if (m.isZero()) return '0.00 pp';
  return `${m.isNegative() ? '−' : '+'}${m.abs().toFixed(2)} pp`;
}

/** "+6.2%" / "−2.1%" change versus the previous period ("—" when there is no base). */
export function changeText(v: string | null | undefined): string {
  if (v === null || v === undefined) return '—';
  const m = money(v);
  if (m.isZero()) return '0.0%';
  return `${m.isNegative() ? '−' : '+'}${m.abs().toFixed(1)}%`;
}

/** Stake limits "0.10 – 1,000.00" (roulette: "/ spot"). */
export function limitsText(
  l: { minBet: string; maxBet: string; perSpot?: boolean } | null,
): string {
  if (!l) return '—';
  return `${credits(l.minBet)} – ${credits(l.maxBet)}${l.perSpot ? ' / spot' : ''}`;
}

export const count = (n: number | null | undefined): string => formatCount(n ?? 0);

/** Change of a count against the previous period as "+3.8%" (decimal arithmetic; "—" without a base). */
export function countChange(current: number, previous: number): string {
  if (previous === 0) return '—';
  return changeText(money(current).minus(previous).div(previous).times(100).toFixed(1));
}
export const dt = (iso: string | null | undefined): string => (iso ? formatDateTimeUTC(iso) : '—');
/** "16:42" (UTC, no suffix). */
export const clock = (iso: string | null | undefined): string =>
  iso ? formatTimeUTC(iso).replace(' UTC', '') : '—';
export const clockUtc = (iso: string | null | undefined): string =>
  iso ? `${clock(iso)} UTC` : '—';

/** "in 31 s" / "in 12 min" / "2 h 05 min ago" — from absolute times, never a decorative countdown. */
export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '—';
  const diff = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(diff);
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const body =
    abs < 60 ? `${abs} s` : h > 0 ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
  return diff >= 0 ? `in ${body}` : `${body} ago`;
}

export const STATE_LABEL: Readonly<Record<TitleState, string>> = {
  live: 'Live',
  paused: 'Paused · new bets',
  paused_global: 'Paused · global switch',
  maintenance: 'Maintenance',
  disabled: 'Disabled',
  catalogue_only: 'Catalogue only',
  managed_elsewhere: 'Managed separately',
};

export type PillTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'brand' | 'gold';

export const STATE_TONE: Readonly<Record<TitleState, PillTone>> = {
  live: 'success',
  paused: 'info',
  paused_global: 'warning',
  maintenance: 'neutral',
  disabled: 'danger',
  catalogue_only: 'neutral',
  managed_elsewhere: 'neutral',
};

export const CHECK_LABEL: Readonly<Record<CheckState, string>> = {
  in_tolerance: 'In tolerance',
  review: 'Review',
  insufficient: 'Not enough data',
  not_compared: 'Not compared',
};
export const CHECK_TONE: Readonly<Record<CheckState, PillTone>> = {
  in_tolerance: 'success',
  review: 'warning',
  insufficient: 'neutral',
  not_compared: 'neutral',
};

/**
 * The deviation of a title from its published edge. A title whose check is "Not compared" (Twenty-One: the realised edge
 * depends on the players' decisions) or "Not enough data" has no meaningful deviation: a dash, never "−100.50 pp"
 * (verify2 runner#3).
 */
export function deviationText(deviationPp: string | null | undefined, check: CheckState): string {
  if (check === 'not_compared' || check === 'insufficient') return '—';
  return pp(deviationPp);
}

export const REQUEST_STATUS_LABEL: Readonly<Record<string, string>> = {
  pending: 'Awaiting 2nd approver',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Withdrawn',
  expired: 'Expired',
};

/**
 * "Who asked → who decided" line of a version-history row. Never prints "(pending)" for a version that is NOT pending: a
 * withdrawn, expired or rejected version says what happened (truth#10).
 */
export function versionTrail(v: {
  state: string;
  requestedBy: string;
  approvedBy: string | null;
  decidedBy: string | null;
}): string {
  switch (v.state) {
    case 'proposed':
      return `${v.requestedBy} → awaiting approver`;
    case 'withdrawn':
      return `withdrawn by ${v.requestedBy}`;
    case 'expired':
      return `${v.requestedBy} → expired — nobody decided`;
    case 'rejected':
      return `${v.requestedBy} → rejected${v.decidedBy ? ` by ${v.decidedBy}` : ''}`;
    default:
      return `${v.requestedBy} → ${v.approvedBy ?? v.decidedBy ?? '—'}`;
  }
}

export const VERSION_STATE_LABEL: Readonly<Record<string, string>> = {
  in_force: 'In force',
  superseded: 'Superseded',
  proposed: 'Proposed',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
  expired: 'Expired',
};

/** Value of one setting as the tables show it. */
export function settingValue(field: string, v: unknown): string {
  if (field === 'enabled') return v ? 'Yes' : 'No';
  if (field === 'blockedRegions') {
    const list = v as string[];
    return list.length === 0 ? 'None' : list.join(', ');
  }
  return typeof v === 'string' ? credits(v) : '—';
}

/** Names of the control a stake limit belongs to (roulette limits are per spot). */
export const SETTING_NOTE: Readonly<Record<string, string>> = {
  minBet: 'per bet',
  maxBet: 'per bet',
  tableMax: 'across the table',
  enabled: 'lobby + new bets',
  blockedRegions: 'on top of Compliance',
};

export function settingNote(field: string, perSpot: boolean): string {
  if (perSpot && (field === 'minBet' || field === 'maxBet')) return 'per spot';
  return SETTING_NOTE[field] ?? '';
}

export const OUTCOMES_NOTE_TITLE = 'Outcomes cannot be changed by admins';
