import { boardName, type BoardPlayer, type NameStyle } from '@gp/shared/community';

/** How long a computed board / list is kept (the cache key also carries the opt-in fingerprint, see PreferencesService). */
export const COMMUNITY_CACHE_TTL_MS = 20_000;
const MAX_ENTRIES = 300;

/** Tiny bounded TTL cache (per process). Values are plain JSON views — never per-user data. */
export class TtlCache<T> {
  private readonly map = new Map<string, { at: number; value: T }>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (this.now() - hit.at >= this.ttlMs) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: T): T {
    if (this.map.size >= MAX_ENTRIES) {
      // drop the oldest entry (insertion order)
      const oldest = this.map.keys().next();
      if (!oldest.done) this.map.delete(oldest.value);
    }
    this.map.set(key, { at: this.now(), value });
    return value;
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}

/** A player reference found on a result row. */
export interface PlayerRef {
  userId?: string | null;
  /** DEMO history rows without a materialised user carry the handle of a fictional persona. */
  snapshotHandle?: string | null;
  isDemo?: boolean;
}

export interface PlayerRecord {
  id: string;
  handle: string | null;
  status: 'active' | 'suspended' | 'closed';
  isDemo: boolean;
  communityPreference: { showOnPublicBoards: boolean; nameStyle: string } | null;
}

/**
 * THE rule for who may be named on a public board: the player must have an active account and a handle AND
 * `showOnPublicBoards` must be true right now. Everyone else — no account row, no preference row, switched off,
 * suspended or closed — is "Hidden player". Pure so it can be tested without a database.
 */
export function playerNameOf(user: PlayerRecord | null | undefined): BoardPlayer {
  const optedIn =
    !!user &&
    user.status === 'active' &&
    !!user.handle &&
    user.communityPreference?.showOnPublicBoards === true;
  const style: NameStyle = user?.communityPreference?.nameStyle === 'handle' ? 'handle' : 'masked';
  return boardName({ optedIn, handle: user?.handle, style });
}

/**
 * Resolves the player of each ref: by user id, or — for a DEMO history row with no user — by the fictional persona
 * whose handle equals the stored snapshot (only `isDemo` users, so a real player can never be matched by a copied
 * handle). Returns the board name for each ref, in order.
 */
export function resolvePlayers(
  refs: readonly PlayerRef[],
  users: readonly PlayerRecord[],
): BoardPlayer[] {
  const byId = new Map(users.map((u) => [u.id, u]));
  const personas = new Map(users.filter((u) => u.isDemo && u.handle).map((u) => [u.handle!, u]));
  return refs.map((r) => {
    if (r.userId) return playerNameOf(byId.get(r.userId));
    if (r.isDemo && r.snapshotHandle) return playerNameOf(personas.get(r.snapshotHandle));
    return playerNameOf(null);
  });
}
