/**
 * What a cancelled Global Pool round does to the money, in ONE place (fx25, wave-4 re-verification, web#1 / web#0 / runner#1).
 *
 * The ledger rule (docs/API.md, posting `round_refund`; owner question (b) in NEXT_TASKS.md, unchanged): the STAKES of a cancelled
 * round are refunded to the players' Owed balance, the 0.05 USDT platform fee per entry is KEPT (it is never part of the pool).
 * So nothing a player reads may say "refunded" about a cancelled round without saying the fee is kept, and a referral commission
 * (calculated on platform fees of SETTLED rounds) cannot accrue on a cancelled round.
 *
 * `test/fx25-copy.test.tsx` fails when any source string under apps/web says a cancelled round refunds the fee, and pins these.
 */

/** In-line label of a cancelled round (chart marker, feed row, winners strip, design-system note). */
export const CANCELLED_ROUND_LABEL = 'cancelled · stakes refunded, fee kept';

/** The same label at the start of a sentence / a table cell / a tooltip line. */
export const CANCELLED_ROUND_LABEL_CAP = 'Cancelled · stakes refunded, fee kept';

/** Why a cancelled round pays no referral commission (commission accrues on the platform fee, which a cancelled round keeps). */
export const CANCELLED_NO_COMMISSION =
  'Cancelled rounds earn no commission: stakes are refunded and the platform fee is kept.';

/** What happens if a round misses a minimum at close (the "threshold" explainers). */
export const CANCELLED_AT_CLOSE =
  'the round is cancelled and every stake is refunded to Owed; the platform fee is kept';
