/**
 * No early reveal through the credits refetch (P5-Q28).
 *
 * `useGameGate()` reads the LIVE `/games/credits` (30 s poll, and the RG heartbeat of the first bet each minute
 * invalidates it). A bet's result is already on the server while the marker / coin / cards are still animating, so a
 * refetch that lands mid-animation carries the post-bet balance, session net and loss meter — anything a screen derives
 * from it ("Not enough DEMO credits" for a Max stake that just lost, an enabled Reset, the loss-limit gate, the session
 * bar) would show the outcome before the animation does.
 *
 * So when a bet starts a game freezes what the gate shows (`freezeBet`), presents that snapshot while the bet is in
 * flight and being revealed (`presentGate`), validates the next stake against the balance captured at the start
 * (`validationBalance`) and thaws once the result has landed. The real balance still refetches after the reveal.
 */
import type { DemoCreditsView } from '@/lib/api/games';

import { lockStake } from './amount';
import type { DemoLossLimit, GameGate, GameGateState } from './use-game-gate';

export interface BetFreeze {
  gate: GameGate;
  /** The pre-bet credits with the stake locked off the balance (what the balance chip and session bar show). */
  credits: DemoCreditsView | undefined;
  lossLimit: DemoLossLimit | null;
  /** The balance the stake was validated against when the bet started (BEFORE the stake was locked). */
  balance: string | null;
}

/**
 * Snapshot taken when a bet starts. `base` = the balance after a previous bet whose reveal never finished (throttled
 * tab), else the live balance.
 */
export function freezeBet(
  gate: Pick<GameGateState, 'gate' | 'credits' | 'lossLimit'>,
  stake: string | null,
  base?: string,
): BetFreeze {
  return {
    gate: gate.gate,
    credits: lockStake(gate.credits, stake, base),
    lossLimit: gate.lossLimit,
    balance: base ?? gate.credits?.balance ?? null,
  };
}

/** The gate as the player should see it: the frozen snapshot while a bet is in flight / being revealed, else the live gate. */
export function presentGate(gate: GameGateState, frozen: BetFreeze | null): GameGateState {
  return frozen
    ? { ...gate, gate: frozen.gate, credits: frozen.credits, lossLimit: frozen.lossLimit }
    : gate;
}

/**
 * The balance a stake is validated against (stake problems, the Roll / Flip label, "Not enough DEMO credits", the
 * amount error, Reset): the balance captured at the start while a bet is frozen, else the live balance.
 */
export function validationBalance(
  live: Pick<DemoCreditsView, 'balance'> | undefined,
  frozen: Pick<BetFreeze, 'balance'> | null,
): string | null {
  return frozen ? frozen.balance : (live?.balance ?? null);
}
