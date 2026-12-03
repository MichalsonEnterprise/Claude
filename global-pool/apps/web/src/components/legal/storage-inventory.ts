/**
 * Every key the web app writes to the browser (cookies, localStorage, sessionStorage) and what the cookie policy says about it
 * (web#11, wave-4 verification). The cookie policy page and the banner's category text are RENDERED from this list, and
 * `test/fx20-wave4.test.tsx` scans `src/` for storage keys and fails when one is missing here — so the policy cannot drift from
 * the code. Add a new key HERE (and in lib/auth/player-storage.ts, which classifies whether sign-out clears it).
 *
 * Classes: `essential` = needed for what you asked for or for security, always on; `preferences` = a display choice we remember
 * only when the visitor has switched the "Preferences" category ON (nothing is written without it).
 */
export type StorageKind = 'cookie' | 'localStorage' | 'sessionStorage';
export type StorageClass = 'essential' | 'preferences';

export interface StorageItem {
  /** Exact key, or the prefix when `prefix` is true (then `example` shows one). */
  key: string;
  prefix?: boolean;
  kind: StorageKind;
  cls: StorageClass;
  /** One plain sentence: what it holds and why. */
  purpose: string;
  /** How long it lives. */
  lifetime: string;
  /**
   * Written only by development / staff builds, or only when Privy sign-in is switched on (`NEXT_PUBLIC_PRIVY_APP_ID` set; the
   * DEMO build uses the mock provider and writes none of the `privy-only` keys): listed so the policy is complete, flagged as such.
   */
  scope?: 'dev-only' | 'staff-only' | 'privy-only';
}

export const STORAGE_INVENTORY: readonly StorageItem[] = [
  {
    key: 'gp_age_ok',
    kind: 'cookie',
    cls: 'essential',
    purpose: 'Your 18+ confirmation (with the country you declared), so the age gate is not repeated on every page.',
    lifetime: '30 days',
  },
  {
    key: 'gp.ageGate',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'The same 18+ confirmation, mirrored on this device (either copy counts).',
    lifetime: '30 days',
  },
  {
    key: 'gp.ageGate.under18',
    kind: 'sessionStorage',
    cls: 'essential',
    purpose: 'Remembers, for this tab only, that someone answered “I am under 18”, so gambling pages keep showing the exit page.',
    lifetime: 'until the tab closes',
  },
  {
    key: 'gp.cookieConsent',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'Your cookie choice itself.',
    lifetime: 'until you change it or clear site data',
  },
  {
    key: 'gp_ref',
    kind: 'cookie',
    cls: 'essential',
    purpose:
      'The referral code of an invite link you opened — written only for a signed-out visitor, or a member who is still setting up an account, in a browser that has confirmed 18+, and never for a signed-in member with a finished account or from a restricted-region or under-18 visitor. It is shown in the sign-up form, never applied silently, and removed when you sign up or remove it on the invite page.',
    lifetime: '30 days',
  },
  {
    key: 'gp.playerStorageOwner',
    kind: 'sessionStorage',
    cls: 'essential',
    purpose: 'Which account the other per-tab keys below belong to, so the next account that signs in on this tab never inherits them.',
    lifetime: 'until the tab closes or you sign out',
  },
  {
    key: 'gp.withdrawDraft',
    kind: 'sessionStorage',
    cls: 'essential',
    purpose: 'An unsent withdrawal draft (network, address, amount, your confirmation), kept in this tab so a reload does not lose it.',
    lifetime: 'until you finish, sign out or the tab closes',
  },
  {
    key: 'gp.stepUp.',
    prefix: true,
    kind: 'sessionStorage',
    cls: 'essential',
    purpose: 'A short-lived confirmation from your authenticator code (one key per action) that the page you came from reads back — it is never a password and never the code itself.',
    lifetime: 'until it is used, you sign out or the tab closes',
  },
  {
    key: 'gp.newDeviceDismissed',
    kind: 'sessionStorage',
    cls: 'essential',
    purpose: 'Which new-device sign-in alerts you already dismissed in this tab, so they do not reappear.',
    lifetime: 'until you sign out or the tab closes',
  },
  {
    key: 'gp.roulette.lastBets',
    kind: 'sessionStorage',
    cls: 'essential',
    purpose: 'The bet slip of your last Pool Roulette spin, so “Repeat” still works after a reload. Cleared when you sign out.',
    lifetime: 'until you sign out or the tab closes',
  },
  {
    key: 'gp.sidebar',
    kind: 'localStorage',
    cls: 'preferences',
    purpose: 'Whether you collapsed or expanded the sidebar. Written only when “Preferences” is switched on; without it the sidebar follows the screen size on every visit.',
    lifetime: 'until you reset it or clear site data',
  },
  {
    key: 'gp.devMockSession',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'The sign-in session of the DEV MOCK sign-in provider that stands in for the real one in development builds.',
    lifetime: 'until you sign out',
    scope: 'dev-only',
  },
  {
    key: 'gp.devMockToken',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'The locally signed development token that goes with the DEV MOCK session.',
    lifetime: 'until you sign out',
    scope: 'dev-only',
  },
  {
    key: 'gp.devCountry',
    kind: 'sessionStorage',
    cls: 'essential',
    purpose: 'A country override for testing the region gate (state-preview builds only).',
    lifetime: 'until the tab closes',
    scope: 'dev-only',
  },
  {
    key: 'gp.admin.session',
    kind: 'sessionStorage',
    cls: 'essential',
    purpose: 'The staff console sign-in (staff accounts only; players never have it).',
    lifetime: 'until the tab closes or the staff member signs out',
    scope: 'staff-only',
  },
  {
    key: 'gp.admin.expired',
    kind: 'sessionStorage',
    cls: 'essential',
    purpose: 'A note that a staff session ended, so the console can explain why (staff accounts only).',
    lifetime: 'until the tab closes',
    scope: 'staff-only',
  },
  // ── Privy sign-in (fx25, web#7) ───────────────────────────────────────────────────────────────────────────────────────────
  // Only when Privy sign-in is enabled (NEXT_PUBLIC_PRIVY_APP_ID set) — NOT in the DEMO build, which uses the mock provider.
  // The key names were read from the Privy SDK sources in node_modules (@privy-io/react-auth 3.52.1, @privy-io/js-sdk-core 0.81.0);
  // the purposes are what the names and the SDK code say — Privy is not loaded in the DEMO build, so none of it was observed at runtime.
  // Written by Privy's own SDK, not by our code (so `test/fx20-wave4.test.tsx`'s gp.* scan does not see them); the names
  // come from those sources, and `test/fx25-storage.test.ts` checks them against node_modules when it is installed.
  {
    key: 'privy-token',
    kind: 'cookie',
    cls: 'essential',
    purpose: 'Privy’s sign-in access token (the cookie copy), so the sign-in survives a reload. A security token set by Privy’s SDK.',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy-refresh-token',
    kind: 'cookie',
    cls: 'essential',
    purpose: 'Privy’s refresh token, used to renew the access token without asking you to sign in again.',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy-id-token',
    kind: 'cookie',
    cls: 'essential',
    purpose: 'Privy’s identity token for your sign-in (a signed statement of which Privy account is signed in).',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy-session',
    kind: 'cookie',
    cls: 'essential',
    purpose: 'A flag Privy’s SDK sets while a Privy session exists on this browser, so it knows to renew it.',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:token',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'Privy’s access token (the local copy kept by its SDK).',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:refresh_token',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'Privy’s refresh token (the local copy kept by its SDK).',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:id_token',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'Privy’s identity token (the local copy kept by its SDK).',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:pat',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'A further session token Privy’s SDK keeps while you are signed in.',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:active-user',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'Which Privy account is the active one on this device.',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:saved-users',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'The Privy accounts remembered on this device so that signing in again is quicker.',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:caid',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'Privy’s own client analytics id: a random identifier its SDK generates and sends with its requests. We do not use it, and the Analytics category above does not switch it off — it is part of Privy’s sign-in code.',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:state_code',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'Used while a Google / Apple sign-in is in progress: a one-time value checked when you come back (protects against forged sign-in links).',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:code_verifier',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'Used while a Google / Apple sign-in is in progress: a one-time secret (PKCE) checked when you come back.',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:headless_oauth',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'Used while a Google / Apple sign-in is in progress: marks that it was started from our own button rather than Privy’s window.',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:oauth_disable_signup',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'Used while a Google / Apple sign-in is in progress: marks that it may only open an existing account.',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:connections',
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'The wallet connections Privy’s SDK remembers for this device.',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:guest:',
    prefix: true,
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'A guest credential Privy’s SDK keeps per app (one key per app id).',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:wallet:',
    prefix: true,
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'Per-wallet data Privy’s SDK keeps for a wallet you connected (one key per wallet).',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
  {
    key: 'privy:cross-app:',
    prefix: true,
    kind: 'localStorage',
    cls: 'essential',
    purpose: 'Per-app data Privy’s SDK keeps when signing in through another Privy app (one key per app id).',
    lifetime: 'set and removed by Privy’s SDK, not by us',
    scope: 'privy-only',
  },
] as const;

/** The keys of an area, for the policy page ("Essential storage" / "Preferences"). */
export const storageOf = (cls: StorageClass): StorageItem[] => STORAGE_INVENTORY.filter((i) => i.cls === cls);

export const kindLabel = (k: StorageKind): string =>
  k === 'cookie' ? 'cookie' : k === 'localStorage' ? 'this device' : 'this tab';

/** True when `key` (a literal found in the code) is covered by an inventory entry (exact, or by prefix). */
export function isDocumented(key: string): boolean {
  return STORAGE_INVENTORY.some((i) => (i.prefix ? key.startsWith(i.key) : key === i.key));
}
