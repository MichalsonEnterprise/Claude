/**
 * Promotions — pure presentation helpers (unit-tested): DEMO credit formatting, week labels, the plain-language
 * copy of a claim refusal and of a blocked (break / region / hold) state. No wording here ever promises a
 * withdrawal: DEMO credits have no cash value and cannot be withdrawn or exchanged.
 */
import { formatDateUTC, formatDateTimeUTC } from '@gp/shared/format';
import { formatAmount } from '@gp/shared/money';
import type { PromoBlockedReason, PromoEligibility } from '@gp/shared/promotions';

import { ApiRequestError } from '@/lib/api/client';
import { describeError } from '@/lib/api/errors';

/** '1,234.50' — 2 decimals, truncated (never rounded up). */
export const fmt = (v: string): string => formatAmount(v);
/** '+1,000.00' */
export const fmtSigned = (v: string): string => formatAmount(v, { sign: 'always' });

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** '23 – 29 Nov 2026' for the week starting Monday '2026-11-23'. */
export function weekLabel(weekStart: string): string {
  const start = new Date(`${weekStart}T00:00:00Z`);
  const end = new Date(start.getTime() + 6 * 86_400_000);
  const month = (d: Date) => SHORT_MONTHS[d.getUTCMonth()]!;
  const sameMonth = start.getUTCMonth() === end.getUTCMonth();
  return sameMonth
    ? `${start.getUTCDate()} – ${end.getUTCDate()} ${month(end)} ${end.getUTCFullYear()}`
    : `${start.getUTCDate()} ${month(start)} – ${end.getUTCDate()} ${month(end)} ${end.getUTCFullYear()}`;
}

/** 'Sun 29 Nov 2026, 23:59 UTC' for an exclusive window end ('2026-11-30T00:00:00Z'). */
export function windowEndLabel(endsAtIso: string): string {
  const last = new Date(new Date(endsAtIso).getTime() - 60_000);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][last.getUTCDay()]!;
  return `${day} ${formatDateUTC(last)}, 23:59 UTC`;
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
    seconds: total % 60,
  };
}

/** '07 h 17 m' / '2 d 07 h' — compact "resets in" text. */
export function compactRemaining(targetIso: string, nowMs: number): string {
  const r = remaining(targetIso, nowMs);
  if (r.days > 0) return `${r.days} d ${String(r.hours).padStart(2, '0')} h`;
  return `${String(r.hours).padStart(2, '0')} h ${String(r.minutes).padStart(2, '0')} m`;
}

/** Server-clock offset: `Date.now() + offset` ≈ the API's clock (so countdowns follow the server's time). */
export const clockOffset = (serverTimeIso: string, localNowMs: number): number =>
  new Date(serverTimeIso).getTime() - localNowMs;

export interface BlockedCopy {
  title: string;
  body: string;
  /** Alert type: a regional / account hold is `restricted`, a break the player chose is `info`. */
  type: 'info' | 'restricted' | 'warning';
  /** Offer the RG tools next to the message. */
  rgLinks: boolean;
}

/** Why promotions are locked for this player — never a hint about bypassing a restriction. */
export function blockedCopy(blocked: NonNullable<PromoEligibility['blocked']>): BlockedCopy {
  const until = blocked.endsAt ? ` until ${formatDateTimeUTC(blocked.endsAt)}` : '';
  const byReason: Record<PromoBlockedReason, BlockedCopy> = {
    cooling_off: {
      title: 'You are on a break',
      body: `Claiming and earning rewards is paused${until}. Nothing is lost: your streak rules, history and balances stay as they are, and nothing accrues during a break.`,
      type: 'info',
      rgLinks: true,
    },
    self_excluded: {
      title: 'You are self-excluded',
      body: `Claiming and earning rewards is paused${until || ' while your self-exclusion is active'}. Promotions cannot be used to return to play early.`,
      type: 'info',
      rgLinks: true,
    },
    region: {
      title: 'Promotions are not available in your region',
      body: 'Rewards and offers are paused where GLOBAL POOL is not available. Your account and history are not affected.',
      type: 'restricted',
      rgLinks: false,
    },
    suspended: {
      title: 'Promotions are paused on your account',
      body: 'Your account is suspended, so claims are paused. Contact support with the case reference on your account page.',
      type: 'restricted',
      rgLinks: false,
    },
    gaming_blocked: {
      title: 'Promotions are paused while gaming is on hold',
      body: 'A review on your account has paused gaming, so claims and new offers are paused too. Contact support for the case reference.',
      type: 'restricted',
      rgLinks: false,
    },
    onboarding: {
      title: 'Finish setting up your account',
      body: 'Confirm your age, country and consents before claiming any reward.',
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
        NOTHING_TO_CLAIM: 'There is nothing to claim yet. It accrues as your bets settle.',
        NOT_COMPLETE: 'Finish the mission first — progress counts settled rounds only.',
        NOT_CLAIMABLE_YET: 'This reward is not claimable yet.',
        TERMS_CHANGED:
          'The offer terms changed. Reload the page, read the current terms and opt in again.',
        WELCOME_ALREADY_USED: 'The welcome offer can be taken once per player.',
        NOT_ACTIVE: 'The bonus is no longer active.',
      };
      if (reason && map[reason]) return { title: 'Not claimed', body: map[reason], unknown: false };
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
        title: 'Promotions are not available in your region',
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

/** Bonus balance / wagering status → badge label. */
export function welcomeStatusLabel(status: string): string {
  switch (status) {
    case 'active':
      return 'Active';
    case 'completed':
      return 'Completed';
    case 'forfeited':
      return 'Forfeited';
    case 'expired':
      return 'Expired';
    default:
      return 'Not claimed';
  }
}
