/**
 * Referral capture: the code (and share channel) of an invite link, kept on THIS device in a first-party cookie until the
 * player signs up. It is explicit, not silent: the invite page shows it, the sign-up form shows it in an editable field
 * the player can clear, and it is only ever sent as part of onboarding (never re-assigned afterwards).
 *
 * Pure parse / serialize helpers (unit-tested) + thin browser wrappers (every access in try/catch: blocked cookies mean
 * "nothing captured", never an error).
 */
import {
  normalizeReferralCode,
  type ReferralChannel,
  REFERRAL_CHANNELS,
} from '@gp/shared/referrals';

export const REFERRAL_COOKIE = 'gp_ref';
const MAX_AGE_DAYS = 30;

export interface CapturedReferral {
  code: string;
  channel: ReferralChannel;
  /** ISO time the code was saved on this device. */
  at: string;
}

export function serializeCapture(c: CapturedReferral): string {
  return encodeURIComponent(JSON.stringify({ c: c.code, s: c.channel, t: c.at }));
}

/** Parses a cookie value; anything malformed / unexpected → null (never throws). */
export function parseCapture(raw: string | null | undefined): CapturedReferral | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(decodeURIComponent(raw)) as { c?: unknown; s?: unknown; t?: unknown };
    const code = typeof v.c === 'string' ? normalizeReferralCode(v.c) : null;
    if (!code) return null;
    const channel = (REFERRAL_CHANNELS as readonly string[]).includes(String(v.s))
      ? (v.s as ReferralChannel)
      : 'link';
    const at =
      typeof v.t === 'string' && !Number.isNaN(Date.parse(v.t)) ? v.t : new Date(0).toISOString();
    return { code, channel, at };
  } catch {
    return null;
  }
}

/** Picks the capture out of a `document.cookie` string. */
export function captureFromCookieString(
  cookies: string | null | undefined,
): CapturedReferral | null {
  if (!cookies) return null;
  for (const part of cookies.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === REFERRAL_COOKIE) return parseCapture(rest.join('='));
  }
  return null;
}

/** The `Set-Cookie`-style string written to `document.cookie` (30 days, first-party, Lax). */
export function captureCookie(c: CapturedReferral, secure = false): string {
  return `${REFERRAL_COOKIE}=${serializeCapture(c)}; Max-Age=${MAX_AGE_DAYS * 86_400}; Path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
}
export function clearCookie(secure = false): string {
  return `${REFERRAL_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function readCapture(): CapturedReferral | null {
  try {
    if (typeof document === 'undefined') return null;
    return captureFromCookieString(document.cookie);
  } catch {
    return null;
  }
}

export function writeCapture(c: CapturedReferral): boolean {
  try {
    if (typeof document === 'undefined') return false;
    document.cookie = captureCookie(
      c,
      typeof location !== 'undefined' && location.protocol === 'https:',
    );
    return readCapture()?.code === c.code;
  } catch {
    return false;
  }
}

export function clearCapture(): void {
  try {
    if (typeof document === 'undefined') return;
    document.cookie = clearCookie(
      typeof location !== 'undefined' && location.protocol === 'https:',
    );
  } catch {
    /* blocked storage: nothing to clear */
  }
}

// ── when is it allowed to write the cookie / record the click? ─────────────────────────────────

export type CaptureDecision =
  /** Not known yet (auth, profile or location still loading): write nothing, record nothing. */
  | { action: 'wait' }
  /** Save the code on this device and record the (de-duplicated, pseudonymous) click. */
  | { action: 'capture' }
  /** Do neither. `reason` tells the page what to say. */
  | {
      action: 'skip';
      reason: 'member' | 'restricted' | 'under_age' | 'unknown_location' | 'age_unconfirmed';
    };

/**
 * Decides, from facts the page already has, whether opening an invite link may write the `gp_ref` cookie and POST the click
 * (verify2 runner#7 / privacy#5). The cookie and the click exist only to attribute a FUTURE sign-up, so:
 *  - a signed-in member whose account is already set up has nothing to attribute (the page says the code is not applied) →
 *    neither is written. A member who is still onboarding keeps the capture: the onboarding form reads it.
 *  - a visitor from a restricted location, or one who answered "under 18" on the age gate, gets neither (the compliance gate
 *    covers these pages too; this check does not depend on it).
 *  - nothing is written until THIS browser holds a valid 18+ confirmation (`readAgeConfirmation()`): a signed-out visitor
 *    answers the age gate first, and so does a signed-in member who is still onboarding — their 18+ consent is only
 *    recorded at the end of onboarding, so on the onboarding-exempt invite page the browser answer is all there is
 *    (verify3 privacy#0). The compliance gate holds the page until then; this check does not depend on it.
 *  - while any input is still unknown nothing is written (no "write first, undo later").
 * The consent question itself (cookie only after an opt-in / carry the code in the URL instead) is an owner decision and is
 * deliberately NOT decided here — see docs/REFERRALS.md §5.5.
 */
export function captureDecision(input: {
  auth: 'loading' | 'guest' | 'member';
  /** `null` = the profile has not answered yet (a member only). */
  onboardingRequired: boolean | null;
  /** `null` = the location check has not answered yet; `'error'` = it failed. */
  geo: 'permitted' | 'restricted' | 'error' | null;
  underAge: boolean;
  /** This browser holds a valid (30-day) 18+ confirmation: the gate's cookie / localStorage answer, `readAgeConfirmation() !== null`. */
  ageConfirmed: boolean;
}): CaptureDecision {
  if (input.underAge) return { action: 'skip', reason: 'under_age' };
  if (input.auth === 'loading') return { action: 'wait' };
  if (input.auth === 'member') {
    if (input.onboardingRequired === null) return { action: 'wait' };
    if (!input.onboardingRequired) return { action: 'skip', reason: 'member' };
  }
  if (input.geo === null) return { action: 'wait' };
  if (input.geo === 'restricted') return { action: 'skip', reason: 'restricted' };
  // A failed location check proves nothing: store nothing rather than guess (the sign-up field still takes a typed code).
  if (input.geo === 'error') return { action: 'skip', reason: 'unknown_location' };
  if (!input.ageConfirmed) return { action: 'skip', reason: 'age_unconfirmed' };
  return { action: 'capture' };
}
