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
  /** Written only by development / staff builds: listed so the policy is complete, flagged as such. */
  scope?: 'dev-only' | 'staff-only';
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
] as const;

/** The keys of an area, for the policy page ("Essential storage" / "Preferences"). */
export const storageOf = (cls: StorageClass): StorageItem[] => STORAGE_INVENTORY.filter((i) => i.cls === cls);

export const kindLabel = (k: StorageKind): string =>
  k === 'cookie' ? 'cookie' : k === 'localStorage' ? 'this device' : 'this tab';

/** True when `key` (a literal found in the code) is covered by an inventory entry (exact, or by prefix). */
export function isDocumented(key: string): boolean {
  return STORAGE_INVENTORY.some((i) => (i.prefix ? key.startsWith(i.key) : key === i.key));
}
