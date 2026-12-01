import type { BoardPlayer } from '@gp/shared/community';
import { HIDDEN_PLAYER_LABEL } from '@gp/shared/community';

/**
 * THE contract for naming a player on any public or broadcast surface outside the community boards (verify2 privacy#0,
 * docs/API.md "Public identity"). The only source of the name is `PreferencesService.playersOf()`:
 *
 *   - `hidden: true`  = the player is not publicly named (never opted in, switched off, suspended, closed, no account);
 *     the name field is `null` (Global Pool surfaces) or the label "Hidden player" (Orbit Rush, whose `player` is a
 *     non-null string for older clients). The internal public id (GP-xxxxx), e-mail, DID, user id are never a fallback.
 *   - `hidden: false` = the player opted in; the name is their chosen style, exactly as the Winners Hall prints it:
 *     masked (`n****k`) by default, `@handle` only when they picked it.
 *   - `mine: true` = the row is the signed-in viewer's own (only on responses to a signed-in viewer's own request; a
 *     broadcast carries no per-viewer data).
 */
export interface PoolIdentity {
  /** Public name without the leading `@` (a handle, or the mask `n****k`); null when hidden. */
  handle: string | null;
  hidden: boolean;
}

export interface OrbitIdentity {
  /** `@handle` | `n****k` | "Hidden player" — never null, never the internal public id. */
  player: string;
  hidden: boolean;
}

export const HIDDEN_POOL: PoolIdentity = { handle: null, hidden: true };
export const HIDDEN_ORBIT: OrbitIdentity = { player: HIDDEN_PLAYER_LABEL, hidden: true };

export function poolIdentity(p: BoardPlayer | null | undefined): PoolIdentity {
  if (!p || p.hidden) return HIDDEN_POOL;
  return { handle: p.name.replace(/^@/, ''), hidden: false };
}

export function orbitIdentity(p: BoardPlayer | null | undefined): OrbitIdentity {
  if (!p || p.hidden) return HIDDEN_ORBIT;
  return { player: p.name, hidden: false };
}
