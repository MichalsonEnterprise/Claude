/**
 * Promotions — pure presentation helpers (unit-tested): DEMO credit formatting, week labels, the plain-language
 * copy of a claim refusal and of a blocked (break / region / hold) state. No wording here ever promises a
 * withdrawal: DEMO credits have no cash value and cannot be withdrawn or exchanged.
 */
import { formatDateUTC, formatDateTimeUTC, formatTimeUTC } from '@gp/shared/format';
import { formatAmount, money } from '@gp/shared/money';
import { publicName, type NameStyle } from '@gp/shared/community';
import { CASHBACK, type PromoBlockedReason, type PromoEligibility } from '@gp/shared/promotions';

import { PUBLIC_BOARDS_SURFACES } from '@/components/community/format';
import { ApiRequestError } from '@/lib/api/client';
import { describeError } from '@/lib/api/errors';

import { BREAK_CLOCK_NOTE, BREAK_SAFE_NOTE } from './break-copy';

/** '1,234.50' — 2 decimals, truncated (never rounded up). */
export const fmt = (v: string): string => formatAmount(v);
/** '+1,000.00' */
export const fmtSigned = (v: string): string => formatAmount(v, { sign: 'always' });

/** Sign tests on a decimal string without ever turning it into a float (`Number('0.1') …` is not allowed for money). */
export const isPositive = (v: string): boolean => money(v).gt(0);
export const isNegative = (v: string): boolean => money(v).lt(0);

/**
 * May a Play / Continue / Play-Originals call to action be offered? Only when the server has ANSWERED for this member and
 * said claims are open: a break, self-exclusion, suspension, gaming hold, restricted region, an unfinished onboarding —
 * or a status that has not arrived yet — all HIDE it (hidden, not disabled: verify2 truth#6).
 */
export const showPlayCta = (
  eligibility: Pick<PromoEligibility, 'canClaim'> | undefined | null,
): boolean => eligibility?.canClaim === true;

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

/**
 * The ONE public-boards setting (verify2 truth#9): the same switch as Account → Notifications → Public boards. It names a
 * player on EVERY public surface — not only the three the promotion pages used to list (verify3 privacy#1): the list is the
 * shared one of the account card (`community/format.ts` `PUBLIC_BOARDS_SURFACES`) and of the privacy policy. Off by default;
 * the name style defaults to masked and is read back from the server (`publicBoardsPreview`), never assumed.
 */
export const PUBLIC_BOARDS_HELP = `One setting for ${PUBLIC_BOARDS_SURFACES}. Off by default: others then see “Hidden player”, and your own rank, points and prize always show to you. When on, you appear masked (n****k) unless you choose your @handle.`;

/**
 * How the player is named right now, from the SERVER's answer (`PromoPreferencesView`: `leaderboardPublic` + `nameStyle`) and
 * the handle on the profile — the same `publicName()` the API uses. The API resets the style to masked when the setting goes
 * from off to on without an explicit style, so the preview follows the response and never a remembered "handle" choice.
 */
export function publicBoardsPreview(
  prefs: { leaderboardPublic: boolean; nameStyle: NameStyle } | undefined,
  handle: string | null | undefined,
): string {
  if (!prefs) return '';
  if (!prefs.leaderboardPublic) return 'You are not named on any public board, round page or live feed.';
  const name = handle ? publicName(handle, prefs.nameStyle) : prefs.nameStyle === 'handle' ? '@your-handle' : 'y****e';
  return `You appear as ${name} (${prefs.nameStyle === 'handle' ? 'your handle' : 'masked name'}).`;
}

/** '10:00 UTC' — when a finished week's cashback becomes claimable (the published `CASHBACK.claimableHourUtc`). */
export const CASHBACK_CLAIM_TIME = `${String(CASHBACK.claimableHourUtc).padStart(2, '0')}:00 UTC`;

/** 'Mon 7 Dec 2026, 00:00 UTC' — one instant, weekday included (a reset time is printed once, not twice). */
export function instantLabelUTC(iso: string): string {
  const d = new Date(iso);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]!;
  return `${day} ${formatDateUTC(d)}, ${formatTimeUTC(d)}`;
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
  /**
   * The one page that really explains this state. Never "Contact support": in this DEMO build nobody reads the support
   * inbox, so it is not offered as a next step (verify2 truth#24).
   */
  action?: { label: string; href: string };
}

/** Why promotions are locked for this player — never a hint about bypassing a restriction. */
export function blockedCopy(blocked: NonNullable<PromoEligibility['blocked']>): BlockedCopy {
  const until = blocked.endsAt ? ` until ${formatDateTimeUTC(blocked.endsAt)}` : '';
  const byReason: Record<PromoBlockedReason, BlockedCopy> = {
    cooling_off: {
      title: 'You are on a break',
      // verify2 truth#3: "Nothing is lost: your streak rules … stay as they are" was false — the clocks keep running.
      body: `Claiming and earning rewards is paused${until}. Nothing accrues during a break. ${BREAK_SAFE_NOTE} ${BREAK_CLOCK_NOTE}`,
      type: 'info',
      rgLinks: true,
    },
    self_excluded: {
      title: 'You are self-excluded',
      body: `Claiming and earning rewards is paused${until || ' while your self-exclusion is active'}. Promotions cannot be used to return to play early. ${BREAK_CLOCK_NOTE}`,
      type: 'info',
      rgLinks: true,
    },
    region: {
      title: 'Promotions are not available in your region',
      body: 'Rewards and offers are paused where GLOBAL POOL is not available. Your account and history are not affected.',
      type: 'restricted',
      rgLinks: false,
      action: { label: 'Restricted countries', href: '/legal/restricted-countries' },
    },
    suspended: {
      title: 'Promotions are paused on your account',
      body: 'Your account is suspended, so claims are paused. The case reference is on your account status page. In this DEMO build nobody answers support messages, so there is no one to write to.',
      type: 'restricted',
      rgLinks: false,
      action: { label: 'Account status', href: '/restricted/suspended' },
    },
    gaming_blocked: {
      title: 'Promotions are paused while gaming is on hold',
      body: 'A review on your account has paused gaming, so claims and new offers are paused too. The case reference is on your account status page. In this DEMO build nobody answers support messages, so there is no one to write to.',
      type: 'restricted',
      rgLinks: false,
      action: { label: 'Account status', href: '/restricted/under-review' },
    },
    onboarding: {
      title: 'Finish setting up your account',
      body: 'Confirm your age, country and consents before claiming any reward.',
      type: 'warning',
      rgLinks: false,
      action: { label: 'Finish setup', href: '/onboarding' },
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
