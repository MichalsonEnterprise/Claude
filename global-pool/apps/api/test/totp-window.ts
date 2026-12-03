/**
 * The TOTP step arithmetic of the e2e helpers, pure (no Nest, no DB) so a unit test can pin it (fx24, re-verification runner#3).
 * `test/helpers.ts` → `totp()` waits for `totpWaitMs()` before it generates a code.
 */

/** The server accepts a code of the current step and of ONE step either side (`EPOCH_TOLERANCE_SECONDS` = 30 in `TotpService`). */
export const TOTP_STEP_MS = 30_000;
/**
 * How long a code generated `offsetSteps` periods from `nowMs` stays valid on the server, in ms. A code of step S is accepted while the
 * server's clock is before the END of step S + 1: `(offsetSteps + 1) * 30 s + (time left in the current step)`. So a code of the NEXT
 * step (+1) and of the current one (0) have 60 s / 30 s or more to spare, but the code of the PREVIOUS step (−1) is valid only until the
 * end of the CURRENT step: 1 s from the edge was a margin the argon2 verify (32–116 ms) and the DB round trips of a sign-in could eat
 * (4–12 % of full runs failed on `adminLogin(t, a, -1)`, re-verification runner#3). An offset of −2 or below is never valid. A code that
 * waits for the next step is still the code of the step it was meant for, and then has a whole step (≥ 30 s) to spare.
 */
export function totpValidForMs(nowMs: number, offsetSteps: number): number {
  return (offsetSteps + 1) * TOTP_STEP_MS + (TOTP_STEP_MS - (nowMs % TOTP_STEP_MS));
}
/** Time a code must still have, in the CURRENT step, when it is generated: 1 s for a current / future code, 5 s for the previous step's. */
export function totpMinLeftInStepMs(offsetSteps: number): number {
  return offsetSteps < 0 ? 5_000 : 1_000;
}
/** How long to wait before generating (0 = generate now): until the next step starts, when too little of this one is left. Pure: unit-tested. */
export function totpWaitMs(nowMs: number, offsetSteps: number): number {
  const leftInStep = TOTP_STEP_MS - (nowMs % TOTP_STEP_MS);
  // +50 ms: clock skew between this process and the server's `Date.now()`
  return leftInStep < totpMinLeftInStepMs(offsetSteps) ? leftInStep + 50 : 0;
}
