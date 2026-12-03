/**
 * The unsent withdrawal draft (`sessionStorage gp.withdrawDraft`, a player-scoped key cleared on sign-out / account
 * switch by the R38b registry in `lib/auth/player-storage.ts`) — pure helpers, no React, unit-tested in
 * `test/web-money-pass4.test.tsx`.
 *
 * P4-R41b: the draft carries the idempotency key AND whether the request sent with that key still has no definite
 * answer (`unresolved`). A remount (Withdrawal history link → browser Back, Back → Continue, a reload) therefore keeps
 * the "couldn't confirm" state next to the key, and while it is set the withdrawal is locked: amount, address, network
 * and the key cannot change, so a second, differently-keyed withdrawal cannot be booked blindly. The lock ends with a
 * definite answer, or when the player explicitly discards the request after checking their withdrawal history.
 */
import type { ChainKey } from '@gp/shared/chains';

export interface Draft {
  network: ChainKey;
  address: string;
  amount: string;
  confirmed: boolean;
  /** One key per withdrawal intent, created at the review step and reused on retries. */
  idempotencyKey: string | null;
  /**
   * A request with `idempotencyKey` was sent and has no definite answer yet (network drop, 5xx, still processing —
   * or a retry refused before the key was looked up). Set when the request is sent, cleared by a definite answer.
   */
  unresolved: boolean;
}

export const EMPTY_DRAFT: Draft = {
  network: 'arbitrum',
  address: '',
  amount: '',
  confirmed: false,
  idempotencyKey: null,
  unresolved: false,
};

export const DRAFT_KEY = 'gp.withdrawDraft';

/** Fields that decide WHICH withdrawal the key stands for — frozen while the request is unresolved. */
const INTENT_FIELDS: readonly (keyof Draft)[] = [
  'network',
  'address',
  'amount',
  'confirmed',
  'idempotencyKey',
];

/**
 * Applies a patch to the draft. While the request is unresolved nothing that defines it may change (a stale editor, a
 * deep link or a double click cannot null the key or edit the amount); only `unresolved` itself moves — and when it
 * is released (`unresolved: false`) the rest of the patch is applied together with it.
 */
export function applyDraftPatch(draft: Draft, patch: Partial<Draft>): Draft {
  if (draft.unresolved && patch.unresolved !== false) {
    return patch.unresolved === true ? { ...draft, unresolved: true } : draft;
  }
  return { ...draft, ...patch };
}

/** True when `patch` would be (partly) refused by `applyDraftPatch` on this draft. */
export function draftPatchBlocked(draft: Draft, patch: Partial<Draft>): boolean {
  return (
    draft.unresolved &&
    patch.unresolved !== false &&
    INTENT_FIELDS.some((f) => f in patch && patch[f] !== draft[f])
  );
}

/** Reads a stored draft; anything that is not a draft object gives null (never throws, never trusts the shape). */
export function parseDraft(raw: string | null | undefined): Draft | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Draft> | null;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const str = (x: unknown, d: string) => (typeof x === 'string' ? x : d);
    return {
      network: typeof v.network === 'string' ? v.network : EMPTY_DRAFT.network,
      address: str(v.address, ''),
      amount: str(v.amount, ''),
      confirmed: v.confirmed === true,
      idempotencyKey: typeof v.idempotencyKey === 'string' ? v.idempotencyKey : null,
      // A stored `unresolved` only counts together with its key.
      unresolved: v.unresolved === true && typeof v.idempotencyKey === 'string',
    };
  } catch {
    return null;
  }
}

/** `loadDraft` / `saveDraft` / `clearDraft` swallow storage errors (private mode, blocked storage). */
export function loadDraft(storage: Pick<Storage, 'getItem'> | null): Draft | null {
  try {
    return parseDraft(storage?.getItem(DRAFT_KEY));
  } catch {
    return null;
  }
}

export function saveDraft(storage: Pick<Storage, 'setItem'> | null, draft: Draft): void {
  try {
    storage?.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    /* storage unavailable */
  }
}

export function clearDraft(storage: Pick<Storage, 'removeItem'> | null): void {
  try {
    storage?.removeItem(DRAFT_KEY);
  } catch {
    /* storage unavailable */
  }
}
