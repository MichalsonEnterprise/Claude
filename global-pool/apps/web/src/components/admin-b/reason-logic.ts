/**
 * Pure logic behind the admin write dialogs (no React, unit-testable in the node environment):
 *
 *  - what a FAILED audited write says (`adminWriteErrorMessage` / `adminWriteErrorToast`) — "Nothing was changed" only
 *    for a definite 4xx; a timeout, a network drop, a 5xx / 408 or an in-flight 409 may have been applied (wave-3
 *    verify2 truth#1), so the text sends the person to the request list / audit log instead of inviting a blind retry;
 *  - the one-request-at-a-time guard (`createSubmitGuard`, truth#5) and where a failure is shown (`submitFailureSurface`);
 *  - when the form is reset (`shouldResetOnOpen`, truth#6): on the open transition only, never because a parent passed a
 *    new `categories` array.
 */
import { formatTimeUTC } from '@gp/shared/format';

import { ApiRequestError, isOutcomeUnknown } from '@/lib/api/client';

/** Said when a write got no definite answer. Never claims that nothing happened. */
export const OUTCOME_UNKNOWN_MESSAGE =
  'We did not get an answer, so this may already have been applied. Check the request list or the audit log before trying again.';

/**
 * A 409 that names its own `details.reason` (OPEN_REQUEST, ALREADY_LIVE, WINDOW_PAST, BLOCKING_FINDINGS …) is a DEFINITE business
 * refusal: the API looked at the request and said no. Only the reason-less 409 CONFLICT means "the same idempotency key is still being
 * processed" (promotions.ts / vip.ts make the same distinction). The shared `isOutcomeUnknown` treats every `CONFLICT` as unknown, which
 * hid the reason behind "we did not get an answer" on the approval dialogs (fx22, verify5 security#2 / power#5).
 */
export function isTypedConflict(err: unknown): err is ApiRequestError {
  return (
    err instanceof ApiRequestError &&
    err.status === 409 &&
    err.code === 'CONFLICT' &&
    typeof err.details?.reason === 'string' &&
    err.details.reason.length > 0
  );
}

/** True when a failed write may nevertheless have been applied (no answer, 5xx / 408, in-flight idempotency 409). */
export const writeOutcomeUnknown = (err: unknown): boolean => isOutcomeUnknown(err) && !isTypedConflict(err);

/**
 * The 409s of the public-text and window guards, said with what they mean for the request (fx19, verify5 security#2 / power#5):
 *  - `BLOCKING_FINDINGS`: the text of a stored request no longer passes the public-text guard at APPROVAL — nothing is applied and the
 *    request stays open until somebody rejects it;
 *  - `WINDOW_PAST`: a maintenance window that is already over — refused when it is REQUESTED (nothing is sent for approval), and an old
 *    request that can no longer be approved says so.
 * Any other typed 409 keeps the API's own sentence.
 */
export function typedConflictMessage(err: unknown, phase: 'request' | 'decision' = 'decision'): string | null {
  if (!isTypedConflict(err)) return null;
  const base = err.message.trim().replace(/[.!?…]+$/u, '');
  switch (err.details?.reason) {
    case 'BLOCKING_FINDINGS':
      return `Not approved: ${base}. Nothing was applied and the request is still open.`;
    case 'WINDOW_PAST':
      return phase === 'request'
        ? `${base}. Nothing was sent for approval — choose an end time in the future.`
        : `${base}. Nothing was applied: this request can no longer be approved — reject it and ask for a new one.`;
    default:
      return null;
  }
}

const endSentence = (s: string): string => (/[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** What a failed write says on its form (the API message for a definite refusal, the "no answer" text otherwise). */
export function adminWriteErrorMessage(err: unknown, opts: { phase?: 'request' | 'decision' } = {}): string {
  if (writeOutcomeUnknown(err)) {
    const ref = err instanceof ApiRequestError && err.requestId ? ` (ref ${err.requestId})` : '';
    return `${OUTCOME_UNKNOWN_MESSAGE}${ref}`;
  }
  // fx22 (PRO-08 "2FA locked after 5 wrong codes"): the lock says until WHEN, like the inbox dialogs do (`actionErrorMessage`)
  if (err instanceof ApiRequestError && err.code === 'STEP_UP_LOCKED') {
    const until = typeof err.details?.lockedUntil === 'string' ? err.details.lockedUntil : null;
    return `Too many incorrect codes — sensitive actions are paused${until ? ` until ${formatTimeUTC(until)}` : ' for a while'}.`;
  }
  return typedConflictMessage(err, opts.phase) ?? (err as ApiRequestError).message;
}

/** The same failure as a toast (the form is gone): "Nothing was changed" is added for a definite 4xx only. */
export function adminWriteErrorToast(err: unknown): string {
  if (writeOutcomeUnknown(err)) return adminWriteErrorMessage(err);
  const typed = typedConflictMessage(err);
  if (typed) return typed;
  return `${endSentence((err as ApiRequestError).message)} Nothing was changed.`;
}

/** Where a failed submit is reported. */
export type FailureSurface = 'form' | 'toast' | 'ignore';

/**
 * - `ignore`: an earlier attempt of this very dialog already SUCCEEDED (a second request of a double click / double
 *   Enter that was answered "already decided"): the person has been told "done", an error next to it would contradict it;
 * - `toast`: the form is gone (the parent closed or unmounted it), the failure is said where it is seen;
 * - `form`: the form is still on screen, the failure belongs on it.
 */
export function submitFailureSurface(state: {
  succeededBefore: boolean;
  formGone: boolean;
}): FailureSurface {
  if (state.succeededBefore) return 'ignore';
  return state.formGone ? 'toast' : 'form';
}

/**
 * One request at a time. `react-hook-form`'s `isSubmitting` only flips after a state update, so a double click or a double
 * Enter in the same tick reaches the handler twice. `run` returns `undefined` without calling `fn` while a request is in
 * flight, and for good once one succeeded (until `reset()`), so a request that was already decided is never sent again.
 */
export function createSubmitGuard() {
  let inFlight = false;
  let succeeded = false;
  return {
    get inFlight() {
      return inFlight;
    },
    get succeeded() {
      return succeeded;
    },
    /** Runs `fn` unless blocked; resolves `{ ran: false }` when it was. */
    async run<T>(fn: () => Promise<T>): Promise<{ ran: false } | { ran: true; value: T }> {
      if (inFlight || succeeded) return { ran: false };
      inFlight = true;
      try {
        const value = await fn();
        succeeded = true;
        return { ran: true, value };
      } finally {
        inFlight = false;
      }
    },
    /** The dialog was opened again: a new decision may be submitted. */
    reset() {
      succeeded = false;
    },
  };
}

/** The form is reset when the dialog goes from closed to open — not whenever a parent re-renders with a new array. */
export function shouldResetOnOpen(wasOpen: boolean, open: boolean): boolean {
  return open && !wasOpen;
}

/**
 * A rule the client checks BEFORE a request leaves (a two-letter ISO code, an address that is not a private key, a name of at
 * least three characters …). Thrown from a dialog's `onSubmit`, it is shown on the form and — unlike a refusal that came back
 * from the API — it leaves the typed authenticator code alone: nothing was sent, so the one-time code was not spent (wave-3
 * verify3 truth#10). `field` says where it is shown; anything else goes to the form alert.
 */
export type PreflightField = 'reasonCategory' | 'reason' | 'mfaCode' | 'form';
export class PreflightError extends Error {
  readonly field: PreflightField;
  constructor(message: string, field: PreflightField = 'form') {
    super(message);
    this.name = 'PreflightError';
    this.field = field;
  }
}
export const isPreflightError = (err: unknown): err is PreflightError => err instanceof PreflightError;

/** A reason category must be CHOSEN whenever the dialog offers categories; nothing is pre-selected (dark pattern). */
export function categoryRequired(categories: readonly string[] | undefined): boolean {
  return Boolean(categories && categories.length > 0);
}

/** Empty on purpose: an unchosen category is the empty string, never the first entry of the list. */
export const EMPTY_REASON_VALUES = { reasonCategory: '', reason: '', mfaCode: '' } as const;
