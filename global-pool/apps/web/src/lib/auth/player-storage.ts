/**
 * Player-scoped browser storage (P4-R38b).
 *
 * Some screens keep per-player state in the tab so a reload does not lose it: the unsent withdrawal draft (network,
 * address, amount, consent, idempotency key), Pool Roulette's last bet slip ("Repeat"), a step-up confirmation read
 * back by the page that asked for it, and the dismissed new-device alerts. None of it is scoped by user, so without
 * this module the next account that signs in on the same tab would inherit it — A's destination address and amount
 * pre-filled on /wallet/withdraw for B.
 *
 * ONE registry lists every player-scoped key (by exact key or prefix). The session layer (`session-layer.tsx`)
 * clears it
 *  - when the member signs out / the session ends (member → guest) and when another account takes over the tab
 *    (DID change), in the same place that drops the React Query data and BEFORE the player UI remounts, so the
 *    remounted screens read empty storage; and
 *  - when a member resolves and the tab's storage was claimed by a different account (e.g. the other account signed
 *    in from a second tab and this one was reloaded) — see `claimPlayerStorage()`.
 *
 * What is NOT here on purpose: the 18+ confirmation (cookie `gp_age_ok`, `gp.ageGate*`), the dev location override,
 * the sidebar preference, theme / locale, the DEV MOCK session itself and the admin console's session — they belong
 * to the device or to another identity domain. `test/closeout-pass4-web.test.tsx` scans `src/` and fails when a new
 * storage key is not classified in one of the two lists below, so a new player-scoped key cannot be forgotten.
 *
 * Every access is in try/catch: blocked storage means "nothing to clear", never an error.
 *
 * Known residual: a response that arrives AFTER the clear (a Pool Roulette spin that was in flight at sign-out) can still
 * write its bet slip; the registry does not guard writes, only the moments an identity ends or changes.
 */

export type StorageArea = 'session' | 'local';

export interface PlayerStorageEntry {
  area: StorageArea;
  /** Exact key … */
  key?: string;
  /** … or every key that starts with this prefix. */
  prefix?: string;
  /** Where the key is written (documentation + the unit test's drift check). */
  owner: string;
}

/** Every player-scoped key. Add new per-player browser state HERE (and nowhere else). */
export const PLAYER_STORAGE: readonly PlayerStorageEntry[] = [
  { area: 'session', key: 'gp.withdrawDraft', owner: 'components/wallet/withdraw-flow.tsx' },
  { area: 'session', key: 'gp.roulette.lastBets', owner: 'components/games/roulette/*' },
  { area: 'session', prefix: 'gp.stepUp.', owner: 'components/auth/step-up.tsx' },
  { area: 'session', key: 'gp.newDeviceDismissed', owner: 'components/auth/new-device-dialog.tsx' },
];

/** Which account (DID) the tab's player-scoped storage belongs to. Not player data itself. */
export const PLAYER_STORAGE_OWNER_KEY = 'gp.playerStorageOwner';

/** Keys that are deliberately kept across sign-out / account switch (device or other-identity state). */
export const DEVICE_STORAGE_KEYS: readonly string[] = [
  'gp_age_ok',
  'gp.ageGate',
  'gp.ageGate.under18',
  'gp.devCountry',
  'gp.sidebar',
  'gp.devMockSession',
  'gp.devMockToken',
  'gp.admin.session',
  'gp.admin.expired',
  // Cookie consent choice (PUB-23): a device-level choice, kept across sign-out and account switches.
  'gp.cookieConsent',
  // Referral invite code (cookie `gp_ref`, referrals module): captured BEFORE an account exists, shown in the sign-up
  // form and cleared when onboarding finishes — it never belongs to a signed-in player, so sign-out leaves it alone.
  'gp_ref',
];

/** The two Web Storage areas a screen may use; `null` = unavailable (blocked, SSR). */
export interface PlayerStores {
  session: Storage | null;
  local: Storage | null;
}

export function browserStores(): PlayerStores {
  const pick = (area: StorageArea): Storage | null => {
    try {
      if (typeof window === 'undefined') return null;
      return area === 'session' ? window.sessionStorage : window.localStorage;
    } catch {
      return null;
    }
  };
  return { session: pick('session'), local: pick('local') };
}

export function isPlayerStorageKey(area: StorageArea, key: string): boolean {
  return PLAYER_STORAGE.some(
    (e) =>
      e.area === area &&
      ((e.key !== undefined && e.key === key) ||
        (e.prefix !== undefined && key.startsWith(e.prefix))),
  );
}

function keysOf(store: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const k = store.key(i);
    if (k !== null) keys.push(k);
  }
  return keys;
}

/**
 * Removes every player-scoped key (and the owner marker) from both storage areas. Returns what was removed
 * (`area:key`) — for tests and diagnostics. Never throws.
 */
export function clearPlayerStorage(stores: PlayerStores = browserStores()): string[] {
  const removed: string[] = [];
  for (const area of ['session', 'local'] as const) {
    const store = stores[area];
    if (!store) continue;
    try {
      const doomed = keysOf(store).filter(
        (k) => isPlayerStorageKey(area, k) || (area === 'session' && k === PLAYER_STORAGE_OWNER_KEY),
      );
      for (const k of doomed) {
        store.removeItem(k);
        removed.push(`${area}:${k}`);
      }
    } catch {
      /* storage unavailable: nothing to clear */
    }
  }
  return removed;
}

export type ClaimResult =
  /** The tab's storage already belongs to this account. */
  | 'same'
  /** Nobody owned it (first member of this tab): it now belongs to this account, nothing was removed. */
  | 'claimed'
  /** Another account owned it: its player-scoped keys were removed and the tab now belongs to this account. */
  | 'replaced';

/**
 * Stamps the tab's player-scoped storage with the signed-in account (DID). If another account owned it — the
 * sign-out path never ran in this page's lifetime (the other account signed in from a second tab, then this tab was
 * reloaded) — the previous account's keys are removed first. A tab without a stamp is only stamped, never cleared:
 * guests hold no player-scoped state, and QA seeds may pre-fill a key before the first load.
 */
export function claimPlayerStorage(did: string, stores: PlayerStores = browserStores()): ClaimResult {
  const session = stores.session;
  if (!session) return 'claimed';
  try {
    const owner = session.getItem(PLAYER_STORAGE_OWNER_KEY);
    if (owner === did) return 'same';
    const replaced = owner !== null;
    if (replaced) clearPlayerStorage(stores);
    session.setItem(PLAYER_STORAGE_OWNER_KEY, did);
    return replaced ? 'replaced' : 'claimed';
  } catch {
    return 'claimed';
  }
}

export type IdentityChange =
  /** The member signed out / the session ended (member → guest). */
  | 'signed-out'
  /** Another account took over the tab without a sign-out in between (DID changed). */
  | 'switched';

/**
 * What happened to the signed-in identity between two renders of the session layer, or null (nothing to clean up).
 * Guest → member is deliberately not a change: nothing was held by a guest and a sign-in never loses the page the
 * player was on. Pure — the layer clears the React Query data AND this registry's storage on 'signed-out' / 'switched',
 * then remounts the player UI (unit-tested in test/closeout-pass4-web.test.tsx).
 */
export function identityChange(
  prev: { status: 'loading' | 'guest' | 'member'; did: string | null },
  next: { status: 'loading' | 'guest' | 'member'; did: string | null },
): IdentityChange | null {
  if (prev.status === 'member' && next.status === 'guest') return 'signed-out';
  if (prev.did !== null && next.did !== null && prev.did !== next.did) return 'switched';
  return null;
}
