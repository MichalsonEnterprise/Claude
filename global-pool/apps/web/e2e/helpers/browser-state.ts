/**
 * The browser state of a RETURNING visitor, in ONE place for every e2e spec (fx22, runner#1).
 *
 * Why: the first-visit cookie banner (PUB-23) and the age gate (PUB-22) are real and a real first-time visitor must answer
 * them. At 390 the banner covers about 44 % of the screen and intercepts pointer events, so every spec that was written
 * before the banner and clicks a game's sticky action timed out (games-pass4 / 5 / 6, integration j1 / j2 / j5). The specs are
 * not about the banner, so they start as a visitor who has already answered it — exactly what `scripts/qa-crawler.mjs`
 * does — and the few specs that TEST the banner or the gate say so (`test.use({ firstVisit: true })`, see helpers/test.ts).
 *
 * What is pre-set, and nothing more:
 *  - `gp.cookieConsent` (localStorage): the choice "Reject non-essential" — every optional category OFF. Never "accept all": a
 *    spec must not depend on, or hide a bug behind, a granted optional category. The shape is the one `parseConsent` accepts.
 *  - the 18+ confirmation: the first-party cookie `gp_age_ok=<epoch s>.<country>` AND `gp.ageGate` (the app accepts either).
 *    Members never see the browser gate; this is for guests on gambling pages.
 * No consent for marketing, no pre-ticked box, no account: signing in stays each spec's own business.
 *
 * Pure (no Playwright runtime import) so it is unit-tested (test/fx22-e2e-helpers.test.ts), including against the app's own
 * `parseConsent` / `readAgeConfirmation`, so the constants cannot drift from the app.
 */

export const COOKIE_CONSENT_KEY = 'gp.cookieConsent';
export const COOKIE_CONSENT_VERSION = 1;
export const AGE_COOKIE = 'gp_age_ok';
export const AGE_STORAGE_KEY = 'gp.ageGate';

export interface StorageStateCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'Strict' | 'Lax' | 'None';
}

/** The shape Playwright's `storageState` option takes (structurally the same; no runtime import needed). */
export interface BrowserState {
  cookies: StorageStateCookie[];
  origins: { origin: string; localStorage: { name: string; value: string }[] }[];
}

/** A visitor who has never been here: no answer to the banner, no 18+ confirmation. */
export const FIRST_VISIT: BrowserState = { cookies: [], origins: [] };

export const DEFAULT_E2E_BASE_URL = 'http://localhost:3000';

/** "Reject non-essential", recorded at `now`: every optional category off. */
export function consentRecord(now = new Date()): string {
  return JSON.stringify({
    v: COOKIE_CONSENT_VERSION,
    at: now.toISOString(),
    functional: false,
    analytics: false,
    marketing: false,
  });
}

export function ageConfirmationCookieValue(now = new Date(), country = 'PT'): string {
  return `${Math.floor(now.getTime() / 1000)}.${country}`;
}

/** The returning-visitor state for the web at `baseURL` (default: `E2E_BASE_URL`, else the dev default). */
export function returningVisitor(
  baseURL: string | undefined = process.env.E2E_BASE_URL,
  opts: { now?: Date; country?: string } = {},
): BrowserState {
  const now = opts.now ?? new Date();
  const country = opts.country ?? 'PT';
  const url = new URL(baseURL || DEFAULT_E2E_BASE_URL);
  return {
    cookies: [
      {
        name: AGE_COOKIE,
        value: ageConfirmationCookieValue(now, country),
        domain: url.hostname,
        path: '/',
        expires: -1,
        httpOnly: false,
        secure: false,
        sameSite: 'Lax',
      },
    ],
    origins: [
      {
        origin: url.origin,
        localStorage: [
          { name: COOKIE_CONSENT_KEY, value: consentRecord(now) },
          { name: AGE_STORAGE_KEY, value: JSON.stringify({ confirmedAt: now.toISOString(), country }) },
        ],
      },
    ],
  };
}
