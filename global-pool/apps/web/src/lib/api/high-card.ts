'use client';

/**
 * High Card (hi-lo, key "games-stateful") API wrappers + TanStack hooks over the shared `apiRequest()` client —
 * docs/GAMES.md §3 + §5. NON-MONETARY SIMULATION: every amount is a DEMO credit decimal string ("DEMO credits · no cash
 * value"); runs never touch USDT, the wallet, the pool or fee ledgers. Fees 0.00. Every write carries an
 * `idempotencyKey` (one per player intent: the start, one call or skip, the cash-out — reused on every retry).
 *
 * The run lives on the server: every card comes from a fresh 52-card deck (`uniformInt(0, 51)` on the run's byte stream)
 * and only the cards already drawn are in `round`.
 */
import type { HiloCall, HiloState, HiloStep } from '@gp/shared/fair';
import { DEMO_CREDITS_CURRENCY } from '@gp/shared/fair';
import { useQuery } from '@tanstack/react-query';

import { useAuth } from '@/lib/auth';

import { apiRequest } from './client';
import type { GameBetView } from './games';

export const HILO_SLUG = 'high-card';

export type HiloAction = HiloCall | 'skip';

/** What one call pays and how likely it is (null = not offered: the call cannot lose). */
export interface HiloOffer {
  chance: string;
  multiplier: string;
}

/** Public state of an open (or just settled) run (`round` of every write response and of `…/rounds/current`). */
export interface HiloRoundView {
  status: HiloState['status'];
  /** The card the run started on ("7C": rank letter A 2–9 T J Q K + suit S H D C). */
  start: string;
  /** The card showing now. */
  current: string;
  steps: HiloStep[];
  /** Run multiplier after the right calls so far ('2.15'); '0.00' after a wrong call. */
  multiplier: string;
  rightCalls: number;
  /** Offer for the current card (open run only). */
  offer: Record<HiloCall, HiloOffer | null> | null;
  /** What a cash-out pays right now (open run with ≥ 1 right call), else null. */
  cashOutValue: string | null;
  maxPayout: string;
  /** Cards drawn so far (the start card counts as card 1). */
  cardsDrawn?: number;
  /** Cards after which SKIPPING is closed (200). A call and a cash-out stay allowed; absent on an older API. */
  maxCards?: number;
  /** false once `cardsDrawn ≥ maxCards`: skipping is closed, calling / cashing out are not. Absent = allowed (older API). */
  skipAllowed?: boolean;
}

/** Settled outcome as stored (the whole state + the player's actions, input of the verifier). */
export type HiloOutcome = Partial<HiloState> & { actions?: HiloAction[] };

/** Bet view of a run. Write responses (start / action / cash-out / current) add `round` and `balance`. */
export type HiloBetView = GameBetView<Record<string, never>, HiloOutcome> & {
  round?: HiloRoundView;
  balance?: string;
};

export const highCardApi = {
  /** GET /games/high-card/rounds/current — the open run (reconnect / recovery) or null. */
  current: async (): Promise<HiloBetView | null> => {
    const res = await apiRequest<{ active: HiloBetView | null } | HiloBetView | null>(
      `/games/${HILO_SLUG}/rounds/current`,
    );
    if (res && typeof res === 'object' && 'active' in res) return res.active;
    return res ?? null;
  },
  /** POST /games/high-card/rounds — start a run: stake taken, the start card is drawn. */
  start: (stake: string, idempotencyKey: string) =>
    apiRequest<HiloBetView>(`/games/${HILO_SLUG}/rounds`, {
      method: 'POST',
      body: { stake, currency: DEMO_CREDITS_CURRENCY, idempotencyKey },
    }),
  /** POST …/rounds/:id/action — call higher-or-same / lower-or-same, or skip the card (free). */
  act: (id: string, action: HiloAction, idempotencyKey: string) =>
    apiRequest<HiloBetView>(`/games/${HILO_SLUG}/rounds/${encodeURIComponent(id)}/action`, {
      method: 'POST',
      body: { action, idempotencyKey },
    }),
  /** POST …/rounds/:id/cashout — cash out (needs ≥ 1 right call; the server re-checks). */
  cashOut: (id: string, idempotencyKey: string) =>
    apiRequest<HiloBetView>(`/games/${HILO_SLUG}/rounds/${encodeURIComponent(id)}/cashout`, {
      method: 'POST',
      body: { idempotencyKey },
    }),
};

export const highCardKeys = {
  /** Under `['games-kit', …]` so sign-out clears it with every other player cache. */
  current: ['games-kit', HILO_SLUG, 'current'] as const,
};

export function useHiloCurrent() {
  const member = useAuth().status === 'member';
  return useQuery({
    queryKey: highCardKeys.current,
    queryFn: highCardApi.current,
    enabled: member,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}
