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
