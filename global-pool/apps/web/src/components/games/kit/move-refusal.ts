/**
 * Honest copy for a refused MOVE in a stateful round (High Card, Vault Sweeper) — games#0, wave-4 verification.
 *
 * The API answers an illegal move with `409 CONFLICT` and a `reason`: `ROUND_OVER` (the round is closed on the server — it was
 * finished in another tab or on another device) or `ACTION_NOT_ALLOWED` (this move is not allowed right now: the round is still
 * OPEN and the stake still held). The page used to print "That run is already over — nothing was charged" for every 409, which was
 * false for the second reason (a High Card run at the card limit stayed open with the stake held). "Already over" is said only for
 * `ROUND_OVER`; any other conflict falls through to the server's own message (`null`).
 *
 * Pure so a unit test pins the mapping (test/fx20-wave4.test.tsx).
 */
import type { GameError } from '@/lib/api/games';

export interface MoveRefusalCopy {
  title: string;
  body: string;
}

export function moveRefusalCopy(
  e: Pick<GameError, 'kind' | 'message' | 'details'>,
  noun: 'run' | 'round',
): MoveRefusalCopy | null {
  if (e.kind === 'action_not_allowed') {
    const why = e.message.replace(/[\s.]+$/, '');
    return {
      title: 'That move is not allowed right now',
      body: `${why}. Nothing was changed or settled — your ${noun} is exactly as it was and your stake is still held. The table shows where it stands.`,
    };
  }
  if (e.kind === 'conflict' && e.details?.reason === 'ROUND_OVER') {
    return {
      title: `That ${noun} is already over`,
      body: `The server has this ${noun} closed — it may have been finished in another tab or on another device, so that move was not made and nothing more was charged. The table shows how the ${noun} ended.`,
    };
  }
  return null;
}
