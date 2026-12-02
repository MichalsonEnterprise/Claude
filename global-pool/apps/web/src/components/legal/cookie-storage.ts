/**
 * Cookie consent state (PUB-23). Pure + storage-safe (every access in try/catch — blocked storage means "ask again",
 * never "assume yes"). Essential is always on; EVERY optional category is OFF unless the visitor switches it on, and
 * the stored record only ever contains choices the visitor made. This build loads no analytics, advertising or
 * marketing code at all, whatever the choice — the record exists so a category added later cannot start by itself.
 */
export const COOKIE_CONSENT_KEY = 'gp.cookieConsent';
export const COOKIE_CONSENT_VERSION = 1;

export type OptionalCategory = 'functional' | 'analytics' | 'marketing';

export interface CookieCategory {
  id: 'essential' | OptionalCategory;
  label: string;
  /** What it would be used for, in one sentence. */
  purpose: string;
  /** What THIS build actually does for the category (the honest sentence). */
  inThisBuild: string;
  locked: boolean;
}

export const COOKIE_CATEGORIES: readonly CookieCategory[] = [
  {
    id: 'essential',
    label: 'Essential',
    purpose: 'Sign-in and security, fraud checks, region and age checks, and remembering this choice.',
    inThisBuild:
      'Always on — the site cannot work without it. It also keeps dismissed notices and your last Roulette bet slip in this tab.',
    locked: true,
  },
  {
    id: 'functional',
    label: 'Preferences',
    purpose: 'Remember your language, display settings and game sound.',
    inThisBuild: 'In this build it remembers one thing: whether you collapsed the sidebar. Nothing else uses it yet.',
    locked: false,
  },
  {
    id: 'analytics',
    label: 'Analytics',
    purpose: 'Aggregated usage statistics that help us fix and improve pages.',
    inThisBuild: 'No analytics code is loaded in this build, whatever you choose.',
    locked: false,
  },
  {
    id: 'marketing',
    label: 'Marketing',
    purpose: 'Measure campaigns and show offers on other sites. Never used during a break or self-exclusion.',
    inThisBuild: 'No advertising or marketing code is loaded in this build, whatever you choose.',
    locked: false,
  },
];

export interface ConsentChoice {
  v: typeof COOKIE_CONSENT_VERSION;
  /** When the visitor decided (ISO). */
  at: string;
  functional: boolean;
  analytics: boolean;
  marketing: boolean;
}

/** The starting point of the preferences panel: every optional category OFF — never pre-ticked. */
export const NO_OPTIONAL: Readonly<Pick<ConsentChoice, OptionalCategory>> = Object.freeze({
  functional: false,
  analytics: false,
  marketing: false,
});

export const acceptAll = (now = new Date()): ConsentChoice => ({
  v: COOKIE_CONSENT_VERSION,
  at: now.toISOString(),
  functional: true,
  analytics: true,
  marketing: true,
});

export const rejectNonEssential = (now = new Date()): ConsentChoice => ({
  v: COOKIE_CONSENT_VERSION,
  at: now.toISOString(),
  ...NO_OPTIONAL,
});

export const customChoice = (
  picks: Partial<Pick<ConsentChoice, OptionalCategory>>,
  now = new Date(),
): ConsentChoice => ({
  v: COOKIE_CONSENT_VERSION,
  at: now.toISOString(),
  functional: picks.functional === true,
  analytics: picks.analytics === true,
  marketing: picks.marketing === true,
});

/** Parses a stored value; anything malformed or from another version counts as "no choice yet". */
export function parseConsent(raw: string | null | undefined): ConsentChoice | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Partial<ConsentChoice> | null;
    if (
      !o ||
      o.v !== COOKIE_CONSENT_VERSION ||
      typeof o.at !== 'string' ||
      Number.isNaN(Date.parse(o.at)) ||
      typeof o.functional !== 'boolean' ||
      typeof o.analytics !== 'boolean' ||
      typeof o.marketing !== 'boolean'
    )
      return null;
    return { v: o.v, at: o.at, functional: o.functional, analytics: o.analytics, marketing: o.marketing };
  } catch {
    return null;
  }
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function localStore(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readConsent(store: StorageLike | null = localStore()): ConsentChoice | null {
  try {
    return parseConsent(store?.getItem(COOKIE_CONSENT_KEY));
  } catch {
    return null;
  }
}

/** Returns false when the choice could not be stored (blocked storage): the visitor will be asked again. */
export function writeConsent(choice: ConsentChoice, store: StorageLike | null = localStore()): boolean {
  try {
    if (!store) return false;
    store.setItem(COOKIE_CONSENT_KEY, JSON.stringify(choice));
    return true;
  } catch {
    return false;
  }
}

/** Whether an optional category may be used: only with a stored "yes" for it. */
export function isAllowed(
  choice: ConsentChoice | null,
  category: OptionalCategory,
): boolean {
  return choice?.[category] === true;
}

/** Event that opens the preferences panel from anywhere (footer, legal page). */
export const OPEN_COOKIE_PREFERENCES = 'gp:open-cookie-preferences';
