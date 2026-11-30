/**
 * Copy for "new bets are paused" states — pure, unit-tested (test/games-pass4.test.tsx).
 *
 * The notices may only claim what is true: DEMO game credits never touch the wallet, but the ACCOUNT can also carry an
 * AML withdrawals hold (`GET /auth/account-status` `paused.withdrawals`) or be suspended. So no sentence says
 * "withdrawals are not affected" unless the gate KNOWS that no hold applies and the account is not suspended
 * (P4-COPY-b), and no copy invents a break or self-exclusion length it does not know (P4-G04).
 */

/** Why the `blocked` gate applies — see `accountBlockKind()` in use-game-gate.ts. */
export type BlockKind = 'suspended' | 'gaming_blocked';

/**
 * What the page KNOWS about an AML withdrawals hold (`GET /auth/account-status`):
 *   `held`    a hold applies (`paused.withdrawals` / a `withdrawals_frozen` restriction)
 *   `clear`   the account status is loaded and no hold applies — the ONLY state that may say withdrawals are fine
 *   `unknown` the account status is still loading, failed, or the caller did not say (a guest has no status either)
 * "Unknown" is never "no hold" (P5-COPY-b): its copy says what is true without promising anything about withdrawals.
 */
export type WithdrawalsHold = 'held' | 'clear' | 'unknown';

/**
 * Normalises a hold given as the tri-state, as a plain boolean (known: `true` = held, `false` = clear — the older
 * `withdrawalsPaused` props) or as nothing at all (`undefined` = unknown: a caller that forgets it never claims anything).
 */
export function holdOf(v: WithdrawalsHold | boolean | null | undefined): WithdrawalsHold {
  if (v === true) return 'held';
  if (v === false) return 'clear';
  return v ?? 'unknown';
}

export interface BlockedCopy {
  title: string;
  body: string;
}

/** "Games are paused on your account" — what is paused, and only what is true about funds. */
export function blockedNoticeCopy(
  kind: BlockKind | null | undefined,
  withdrawals: WithdrawalsHold | boolean | undefined,
): BlockedCopy {
  const hold = holdOf(withdrawals);
  const cause =
    kind === 'suspended'
      ? 'New bets are paused while your account is suspended.'
      : 'New bets are paused while your account is restricted or under review.';
  // DEMO credits are a separate play balance: this is true whatever else applies to the account.
  const demo = 'DEMO game credits are separate from your wallet balance.';
  let funds: string;
  if (hold === 'held') {
    funds = `Withdrawals are on hold as well — see why, or contact support. ${demo}`;
  } else if (kind === 'gaming_blocked' && hold === 'clear') {
    // the account-status API says only gaming is paused: nothing else changes for the wallet
    funds = 'Your balance, history and withdrawals are not affected by this pause.';
  } else {
    // suspended / reason unknown / hold status unknown: say nothing about withdrawals
    funds = `${demo} See why for what happens next.`;
  }
  return { title: 'Games are paused on your account', body: `${cause} ${funds}` };
}

/** Loss-limit notice: what the limit does not touch. Withdrawals are named only when the status is KNOWN to be clear. */
export function lossLimitFunds(withdrawals: WithdrawalsHold | boolean | undefined): string {
  return holdOf(withdrawals) === 'clear'
    ? 'Your balance and withdrawals aren’t affected.'
    : 'Your balance isn’t affected by this limit.';
}

/** Session bar, loss limit reached. Withdrawals are named only when the status is KNOWN to be clear. */
export function lossLimitBarCopy(withdrawals: WithdrawalsHold | boolean | undefined): string {
  return holdOf(withdrawals) === 'clear'
    ? 'New bets are paused. Your history and withdrawals stay available.'
    : 'New bets are paused. Your history stays available.';
}

/**
 * The gate says play is paused because of a break or self-exclusion, but neither the kind nor an end date is known yet
 * (account-status / responsible-gaming still loading, or failed). Never state "Permanently" or a date then.
 */
export function exclusionKindUnknown(
  exclusionKind: 'cooling_off' | 'self_exclusion' | null | undefined,
  exclusionEndsAt: string | null | undefined,
): boolean {
  return !exclusionKind && !exclusionEndsAt;
}

export const NEUTRAL_PAUSE_COPY = {
  title: 'Play is paused on your account',
  body: 'New bets are paused while we confirm what applies to your account — usually a moment. If this stays, refresh the page or contact support. DEMO game credits are separate from your wallet balance.',
} as const;
