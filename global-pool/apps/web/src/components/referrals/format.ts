/**
 * Referrals — pure presentation helpers (unit-tested): DEMO credit formatting, dates, change captions, the plain-language
 * copy of a blocked state and of a payout refusal, CSV exports, share links and chart scales. No wording here ever
 * promises a payout, a withdrawal or an exchange: DEMO credits have no cash value and payout execution is disabled.
 */
import { formatDateTimeUTC, formatDateUTC } from '@gp/shared/format';
import { formatAmount, money } from '@gp/shared/money';
import {
  INVITED_FILTER_LABEL,
  PAYOUT_STATUS_LABEL,
  REFERRAL_CHANNEL_LABEL,
  REFERRAL_PROGRAM,
  kycLabel,
  toCsv,
  type EarningsSummary,
  type EarningsView,
  type InvitedRow,
  type InvitedStatus,
  type PayoutStatus,
  type ReferralBlockedReason,
  type ReferralChannel,
  type StatsRange,
  type StatsView,
} from '@gp/shared/referrals';

import { ApiRequestError } from '@/lib/api/client';
import { writeErrorText } from '@/lib/api/errors';
import type { BadgeStatus } from '@/components/ui/badge';

export const NO_CASH_VALUE = 'DEMO credits · no cash value';

/** 'KYC Level 2' from the published key ('level_2') — the level a payout request needs is the terms', not a typed literal. */
export const kycLevelName = (key: string): string =>
  key === 'none' ? 'no verification' : `KYC Level ${key.replace(/^level_/, '')}`;
/** The level a payout request needs, as printed ('KYC Level 2'). */
export const PAYOUT_KYC = kycLevelName(REFERRAL_PROGRAM.minKycToPayout);
/** The level the invited player needs before commission starts ('KYC Level 1'). */
export const EARN_KYC = kycLevelName(REFERRAL_PROGRAM.minKycToEarn);

/** '1,234.50' — 2 decimals, truncated (never rounded up). */
export const fmt = (v: string): string => formatAmount(v);
/** '1,904' */
export const fmtInt = (n: number): string => new Intl.NumberFormat('en-US').format(n);
/** '4 Mar 2026' (UTC). */
export function fmtDate(iso: string | null | undefined): string {
  return iso ? formatDateUTC(new Date(iso)) : '—';
}
/** '27 Nov 2026, 18:42 UTC' */
export function fmtDateTime(iso: string | null | undefined): string {
  return iso ? formatDateTimeUTC(new Date(iso)) : '—';
}

/** '+12.4%' / '−1.5%' / '0.0%' / '—'. */
export function signedPercent(p: string | null | undefined): string {
  if (p === null || p === undefined) return '—';
  const n = Number(p);
  if (!Number.isFinite(n)) return '—';
  if (n === 0) return '0.0%';
  return `${n > 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}%`;
}

export const RANGE_PHRASE: Record<StatsRange, string> = {
  '7d': 'the previous 7 days',
  '30d': 'the previous 30 days',
  '90d': 'the previous 90 days',
};

/** '+12.4% vs the previous 30 days' — or an honest "no earlier data" when there is nothing to compare. */
export function changeCaption(percent: string | null, range: StatsRange): string {
  return percent === null
    ? `No data in ${RANGE_PHRASE[range]} to compare`
    : `${signedPercent(percent)} vs ${RANGE_PHRASE[range]}`;
}

/** Whole-percent text with a unit ("1.5%") or an em dash. */
export const pct = (p: string | null): string => (p === null ? '—' : `${p}%`);

// ── lifetime composition bar ───────────────────────────────────────────────────────────────────

export interface CompositionSegment {
  key: 'paidOut' | 'inReview' | 'available' | 'pending';
  label: string;
  value: string;
  /** 0–100, never NaN; segments sum to 100 when lifetime > 0. */
  percent: number;
}

export function compositionSegments(s: EarningsSummary): CompositionSegment[] {
  const total = money(s.lifetime);
  const parts: [CompositionSegment['key'], string, string][] = [
    ['paidOut', 'Paid out', s.paidOut],
    ['inReview', 'In an open request', s.inReview],
    ['available', 'Available', s.available],
    ['pending', 'Pending', s.pending],
  ];
  return parts.map(([key, label, value]) => ({
    key,
    label,
    value,
    percent: total.gt(0)
      ? Math.max(0, Math.min(100, money(value).div(total).times(100).toNumber()))
      : 0,
  }));
}

/** '142.50 = 0.00 paid out + 0.00 in an open request + 48.60 available + 3.90 pending' */
export function compositionLine(s: EarningsSummary): string {
  return `${fmt(s.lifetime)} = ${fmt(s.paidOut)} paid out + ${fmt(s.inReview)} in an open request + ${fmt(s.available)} available + ${fmt(s.pending)} pending`;
}

// ── blocked states ─────────────────────────────────────────────────────────────────────────────

export interface BlockedCopy {
  title: string;
  body: string;
  type: 'info' | 'restricted' | 'warning';
  /** Offer the responsible-gaming tools next to the message. */
  rg: boolean;
}

/** Plain-language copy for a paused payout / accrual (never mentions withdrawing: DEMO credits cannot be withdrawn). */
export function blockedCopy(reason: ReferralBlockedReason, endsAt: string | null): BlockedCopy {
  const until = endsAt ? ` until ${fmtDateTime(endsAt)}` : '';
  switch (reason) {
    case 'cooling_off':
      return {
        title: 'You are on a break',
        body: `Payout requests are paused${until}, and no commission accrues while a break is running. Your link and your earlier commission stay as they are.`,
        type: 'info',
        rg: true,
      };
    case 'self_excluded':
      return {
        title: 'You are self-excluded',
        body: `Payout requests are paused${until}, and no commission accrues while a self-exclusion is running. Reopening is a separate, deliberate step in Responsible gaming.`,
        type: 'info',
        rg: true,
      };
    case 'region':
      return {
        title: 'Payout requests are not available in your region',
        body: 'GLOBAL POOL cannot offer payout requests where you are connecting from. You can still read your referral figures.',
        type: 'restricted',
        rg: false,
      };
    case 'suspended':
      return {
        title: 'Your account is restricted',
        body: 'Payout requests are paused while the restriction is in place. Your case reference is on your account status page. In this DEMO build nobody answers support messages, so there is no one to contact.',
        type: 'restricted',
        rg: false,
      };
    case 'funds_hold':
      return {
        title: 'A hold on your account pauses payout requests',
        body: 'A review is open on your account. Payout requests resume when it is closed. In this DEMO build nobody answers support messages, so your case reference on the account status page is the only record.',
        type: 'warning',
        rg: false,
      };
    case 'onboarding':
    default:
      return {
        title: 'Finish setting up your account first',
        body: 'Payout requests open once your account setup is complete.',
        type: 'info',
        rg: false,
      };
  }
}

// ── payout refusals ────────────────────────────────────────────────────────────────────────────

/** Plain-language text for a refused payout request (what was refused, and that nothing was booked). */
export function payoutErrorText(err: unknown): string {
  if (err instanceof ApiRequestError) {
    const raw: unknown = err.details?.reason;
    const reason = typeof raw === 'string' ? raw : '';
    if (reason === 'BELOW_MINIMUM')
      return `The minimum payout request is ${REFERRAL_PROGRAM.minimumPayout} DEMO credits. Nothing was requested.`;
    if (reason === 'ABOVE_AVAILABLE')
      return 'That is more than your available commission. Nothing was requested.';
    if (reason === 'OPEN_REQUEST')
      return 'You already have an open payout request. Cancel it first to file another.';
    if (reason === 'TERMS_CHANGED')
      return 'The affiliate terms changed. Reload this page to read and confirm the current version.';
    if (err.code === 'KYC_REQUIRED')
      return `Verify your identity to ${PAYOUT_KYC} to request a payout. Nothing was requested.`;
    if (err.code === 'SELF_EXCLUDED')
      return 'Payout requests are paused during a break or self-exclusion. Nothing was requested.';
    if (err.code === 'GEO_RESTRICTED')
      return 'Payout requests are not available in your region. Nothing was requested.';
  }
  return writeErrorText(
    err,
    'We could not confirm whether the request was filed — check the history below before you try again.',
    'the payout request',
  );
}

/**
 * The detail line of a payout requirement. The API's "One open request" line still says "…is being reviewed", which describes a
 * review queue that does not exist in this build (verify2 truth#7): shown here as what is true — it is open, and cancelling
 * it frees the slot. (The wording is also handed to the API owner; this keeps the page honest meanwhile.)
 */
export function requirementDetail(r: { key: string; detail: string }): string {
  return r.key === 'open_request' && /being reviewed/i.test(r.detail)
    ? 'You already have an open payout request — cancel it to file another'
    : r.detail;
}

// ── status badges ──────────────────────────────────────────────────────────────────────────────

export const PAYOUT_BADGE: Record<PayoutStatus, { status: BadgeStatus; label: string }> = {
  requested: { status: 'pending', label: PAYOUT_STATUS_LABEL.requested },
  approved: { status: 'approved', label: PAYOUT_STATUS_LABEL.approved },
  rejected: { status: 'rejected', label: PAYOUT_STATUS_LABEL.rejected },
  cancelled: { status: 'expired', label: PAYOUT_STATUS_LABEL.cancelled },
  paid: { status: 'confirmed', label: PAYOUT_STATUS_LABEL.paid },
};

export const INVITED_BADGE: Record<InvitedStatus, { status: BadgeStatus; label: string }> = {
  active: { status: 'confirmed', label: 'Active' },
  inactive: { status: 'neutral', label: 'Inactive 30 d+' },
  unverified: { status: 'pending', label: 'Awaiting KYC' },
  under_review: { status: 'under_review', label: 'Under review' },
};

export const ROUND_STATE_LABEL = {
  pending: 'Pending',
  available: 'Settled',
  cancelled: 'Cancelled',
  skipped: 'No commission',
  paused: 'Paused',
} as const;

export const kycText = (kyc: string): string =>
  kyc === 'none' ? 'Not started' : `KYC ${kycLabel(kyc)}`;

// ── share links ────────────────────────────────────────────────────────────────────────────────

const SHARE_TEXT =
  'GLOBAL POOL (DEMO build) — a transparent jackpot pool with verifiable draws. 18+ only, permitted countries. Join with my link:';

/** Share URLs per channel; the invite link carries `?src=<channel>` so clicks are attributed to it. */
export function shareLinks(
  link: string,
): Record<'telegram' | 'x' | 'email', { href: string; url: string }> {
  const withSrc = (src: ReferralChannel) => `${link}${link.includes('?') ? '&' : '?'}src=${src}`;
  const tg = withSrc('telegram');
  const x = withSrc('x');
  const em = withSrc('email');
  return {
    telegram: {
      url: tg,
      href: `https://t.me/share/url?url=${encodeURIComponent(tg)}&text=${encodeURIComponent(SHARE_TEXT)}`,
    },
    x: {
      url: x,
      href: `https://twitter.com/intent/tweet?text=${encodeURIComponent(SHARE_TEXT)}&url=${encodeURIComponent(x)}`,
    },
    email: {
      url: em,
      href: `mailto:?subject=${encodeURIComponent('Join me on GLOBAL POOL (18+)')}&body=${encodeURIComponent(`${SHARE_TEXT}\n\n${em}`)}`,
    },
  };
}

/** The link shown on the QR code (its own channel). */
export const qrLink = (link: string): string => `${link}${link.includes('?') ? '&' : '?'}src=qr`;

// ── chart scale ────────────────────────────────────────────────────────────────────────────────

/** A "nice" axis maximum and 2–5 grid lines for a chart whose largest value is `max` (never 0). */
export function niceScale(max: number): { top: number; ticks: number[] } {
  if (!Number.isFinite(max) || max <= 0) return { top: 1, ticks: [0.25, 0.5, 0.75, 1] };
  const exp = Math.floor(Math.log10(max));
  const candidates: number[] = [];
  for (let e = exp - 1; e <= exp + 1; e++)
    for (const m of [1, 2, 2.5, 5]) candidates.push(m * 10 ** e);
  const step = candidates.sort((a, b) => a - b).find((s) => max / s <= 5) ?? 10 ** (exp + 1);
  const top = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = step; v <= top + step / 1e6; v += step) ticks.push(Number(v.toFixed(6)));
  return { top: Number(top.toFixed(6)), ticks };
}

/**
 * Which bars of a daily chart carry an axis label: all of a short range, otherwise at most ~5 evenly spaced ones; the
 * last day is labelled only when it is far enough from the previous label for the two never to touch (390 px).
 */
export function showDayTick(i: number, n: number): boolean {
  if (n <= 10) return true;
  const step = Math.ceil(n / 5);
  if (i % step === 0) return true;
  return i === n - 1 && (n - 1) % step >= Math.ceil(step * 0.8);
}

// ── CSV (client-side, from the rows the player can already see) ────────────────────────────────

export function invitedCsv(rows: readonly InvitedRow[]): string {
  return toCsv(
    [
      'Player (masked)',
      'Joined',
      'KYC',
      'Status',
      'Entries',
      'Fees (DEMO credits)',
      `Your ${REFERRAL_PROGRAM.ratePercent}% (DEMO credits)`,
      'Earning until',
    ],
    rows.map((r) => [
      r.handleMasked,
      r.joinedAt.slice(0, 10),
      kycText(r.kyc),
      INVITED_BADGE[r.status].label,
      r.entries,
      r.fees,
      r.commission,
      r.earningUntil ? r.earningUntil.slice(0, 10) : 'Starts after KYC',
    ]),
  );
}

export function earningsCsv(rounds: EarningsView['rounds']['items']): string {
  return toCsv(
    ['Round', 'Status', 'Entries', 'Platform fees', 'Commission (DEMO credits)', 'Settlement'],
    rounds.map((r) => [
      `#${r.roundNumber}`,
      ROUND_STATE_LABEL[r.state],
      r.entries,
      r.fees,
      r.commission,
      r.note,
    ]),
  );
}

export function statsCsv(stats: Pick<StatsView, 'daily'>): string {
  return toCsv(
    ['Day (UTC)', 'Commission accrued (DEMO credits)', 'Pending (DEMO credits)'],
    stats.daily.map((d) => [d.date, d.amount, d.pending]),
  );
}

export const FILTER_LABEL = INVITED_FILTER_LABEL;
export const CHANNEL_LABEL = REFERRAL_CHANNEL_LABEL;
