'use client';

import type { AccountStatus } from '@/lib/api/auth';
import { useAccountGate } from '@/lib/api/wallet';
import { useAuth } from '@/lib/auth';

/**
 * What the account gate (`GET /auth/account-status`) says about WITHDRAWALS, for copy that would otherwise promise them
 * (P5-Q19b, P6-GEO):
 *  - `open`    nothing holds them (or there is no account yet) — the "withdrawals stay open" wording is true;
 *  - `held`    an AML freeze applies (`paused.withdrawals`) — say it is on hold, never that withdrawals stay open;
 *  - `unknown` a signed-in member whose account status has not answered (pending / failed) — make NO availability claim.
 *
 * Lives next to the ERR-05 copy (not in the wallet folder) so the compliance components can read it without an import
 * cycle (`wallet/account-pause` imports `RegulatoryNotice`); `wallet/account-pause` re-exports everything below.
 */
export type WithdrawalsState = 'open' | 'held' | 'unknown';

/** Pure form of `useWithdrawalsState` (unit-tested): `status` = the `GET /auth/account-status` answer, if any. */
export function withdrawalsStateOf(
  status: Pick<AccountStatus, 'paused'> | null | undefined,
): WithdrawalsState {
  if (!status) return 'unknown';
  return status.paused.withdrawals ? 'held' : 'open';
}

/**
 * Withdrawals state of the current visitor: a guest has no account to hold (`open` — product wording applies); a
 * member follows the account gate, and is `unknown` until it answers. Every "withdrawals stay open / you can still
 * withdraw / withdrawable now" sentence in the wallet, Global Pool, responsible-gaming and region screens is composed
 * from it.
 *
 * `enabled: false` stops THIS call from fetching the status (a surface that only needs it while a banner is shown);
 * a status another surface already loaded is still read from the cache.
 */
export function useWithdrawalsState(opts: { enabled?: boolean } = {}): WithdrawalsState {
  const auth = useAuth();
  const gate = useAccountGate(opts);
  if (auth.status === 'guest') return 'open';
  return withdrawalsStateOf(gate.data);
}

/** Picks the copy for a withdrawals state. All three variants are required: no caller can forget the hold. */
export function byWithdrawals<T>(
  state: WithdrawalsState,
  copy: { open: T; held: T; unknown: T },
): T {
  return copy[state];
}

/**
 * The state as the ERR-05 copy model's context flags (`withdrawalsPaused` = held, `withdrawalsUnknown` = not read):
 * spread it into `regulatoryCopy(kind, { …, ...withdrawalsContext(state) })`.
 */
export function withdrawalsContext(state: WithdrawalsState): {
  withdrawalsPaused: boolean;
  withdrawalsUnknown: boolean;
} {
  return { withdrawalsPaused: state === 'held', withdrawalsUnknown: state === 'unknown' };
}
