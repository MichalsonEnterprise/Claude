'use client';

/**
 * Vault Sweeper (mines 5×5, key "games-stateful") API wrappers + TanStack hooks over the shared `apiRequest()` client —
 * docs/GAMES.md §3 + §5. NON-MONETARY SIMULATION: every amount is a DEMO credit decimal string ("DEMO credits · no cash
 * value"); rounds never touch USDT, the wallet, the pool or fee ledgers. Fees 0.00. Every write carries an
 * `idempotencyKey` (one per player intent: the start, one tile, the cash-out — reused on every retry).
 *
 * The round lives on the server: the mine positions are fixed by the seed pair + nonce before the first pick and stay
 * `null` in `round.board` until the round is settled; the page only ever shows what the server says.
 */
import type { MinesState } from '@gp/shared/fair';
import { DEMO_CREDITS_CURRENCY } from '@gp/shared/fair';
import { useQuery } from '@tanstack/react-query';

import { useAuth } from '@/lib/auth';

import { apiRequest } from './client';
import type { GameBetView } from './games';

export const SWEEPER_SLUG = 'vault-sweeper';

/** Public state of an open (or just settled) round (`round` of every write response and of `…/rounds/current`). */
export interface MinesRoundView {
  status: MinesState['status'];
  mines: number;
  /** Safe tiles found so far. */
  gems: number;
  /** Tiles revealed in order (tile = row × 5 + column, top-left = 0). */
  revealed: number[];
  /** The mine the player hit (settled `lost` only). */
  hitMine: number | null;
  /** Multiplier after `gems` gems ('1.71'); '0.00' after a mine. */
  multiplier: string;
  /** What a cash-out pays right now (open round with ≥ 1 gem), else null. */
  cashOutValue: string | null;
  /** The next safe tile: multiplier if it is a gem + the chance (%) that it is one. */
  next: { multiplier: string; chance: string } | null;
  /** Mine positions — `null` until the round is settled. */
  board: number[] | null;
  maxPayout: string;
}

/** Settled outcome as stored (input of the verifier). */
export type MinesOutcome = Partial<MinesState> & { picks?: number[]; board?: number[] };

/** Bet view of a round. Write responses (start / reveal / cash-out / current) add `round` and `balance`. */
export type MinesBetView = GameBetView<{ mines?: number }, MinesOutcome> & {
  round?: MinesRoundView;
  balance?: string;
};

export const vaultSweeperApi = {
  /** GET /games/vault-sweeper/rounds/current — the open round (reconnect / recovery) or null. */
  current: async (): Promise<MinesBetView | null> => {
    const res = await apiRequest<{ active: MinesBetView | null } | MinesBetView | null>(
      `/games/${SWEEPER_SLUG}/rounds/current`,
    );
    if (res && typeof res === 'object' && 'active' in res) return res.active;
    return res ?? null;
  },
  /** POST /games/vault-sweeper/rounds — start a board: stake taken, mines fixed by the seeds. */
  start: (stake: string, mines: number, idempotencyKey: string) =>
    apiRequest<MinesBetView>(`/games/${SWEEPER_SLUG}/rounds`, {
      method: 'POST',
      body: { stake, mines, currency: DEMO_CREDITS_CURRENCY, idempotencyKey },
    }),
  /** POST …/rounds/:id/reveal — reveal one tile (0–24). */
  reveal: (id: string, tile: number, idempotencyKey: string) =>
    apiRequest<MinesBetView>(`/games/${SWEEPER_SLUG}/rounds/${encodeURIComponent(id)}/reveal`, {
      method: 'POST',
      body: { tile, idempotencyKey },
    }),
  /** POST …/rounds/:id/cashout — cash out (needs ≥ 1 gem; the server re-checks). */
  cashOut: (id: string, idempotencyKey: string) =>
    apiRequest<MinesBetView>(`/games/${SWEEPER_SLUG}/rounds/${encodeURIComponent(id)}/cashout`, {
      method: 'POST',
      body: { idempotencyKey },
    }),
};

export const vaultSweeperKeys = {
  /** Under `['games-kit', …]` so sign-out clears it with every other player cache. */
  current: ['games-kit', SWEEPER_SLUG, 'current'] as const,
};

export function useSweeperCurrent() {
  const member = useAuth().status === 'member';
  return useQuery({
    queryKey: vaultSweeperKeys.current,
    queryFn: vaultSweeperApi.current,
    enabled: member,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}
