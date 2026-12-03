/**
 * The truth about a break / self-exclusion for promotions (verify2 truth#3). Server- and client-safe (no React).
 *
 * What the code really does: a break or self-exclusion PAUSES claims and nothing accrues — but it does not stop the
 * clocks. The daily streak restarts at day 1 after a missed UTC day, and a welcome bonus that is not finished by its
 * expiry time still expires (only its RELEASE is held while the player cannot receive it). The old copy said "Nothing is
 * lost: your streak rules, history and balances stay as they are", which is false for both. Whether the bonus clock
 * should pause is an owner decision (docs/PROMOTIONS.md §7 item 6); until then the interface says what happens.
 */
export const BREAK_CLOCK_NOTE =
  'The clock keeps running: your daily streak restarts at day 1 if you miss a UTC day, and a welcome bonus that is not finished by its expiry time still expires.';

/** What a break does NOT touch (true: balances and history are never changed by a break). */
export const BREAK_SAFE_NOTE = 'Your balances and history are not changed.';

/** One sentence for the welcome offer's "Time limit" key term and the terms dialog. */
export const WELCOME_BREAK_NOTE =
  'A break or self-exclusion does not pause this time limit: a bonus that is not finished by its expiry time still expires, and a completed one is released after the break.';
