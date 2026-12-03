/**
 * Shared typed API client for every module (auth, dashboard, wallet, pool, admin).
 *
 * - Player calls send `Authorization: Bearer <token>` from the registered player token provider
 *   (Privy access token, or the DEV MOCK token exchanged via `POST /auth/dev/token`).
 * - Admin calls use the admin token provider (admin auth is separate from Privy — owner decision #3).
 * - Financial writes pass `idempotencyKey` (sent in the JSON body, per docs/API.md) — create one per user intent with
 *   `newIdempotencyKey()` and reuse it on retries.
 * - Step-up 2FA: pass `stepUpToken` → `X-Step-Up-Token` header.
 * - Errors use the shared envelope `{ error: { code, message, statusCode, requestId, issues, details } }` and are
 *   thrown as `ApiError` (re-exported from the data layer so `instanceof` works everywhere).
 *
 * Do not fork this file per module: add module wrappers in `src/lib/api/<module>.ts` that call `apiRequest`.
 */
import { publicEnv } from '@/lib/env';
import { ApiError } from '@/lib/data/source';

import { fetchText, parseRetryAfter, statusMessage } from './transport';

export { ApiError };
export { ApiNetworkError, ApiTimeoutError } from './transport';

export type AuthKind = 'player' | 'admin' | 'none';
type TokenProvider = () => Promise<string | null>;

let playerTokenProvider: TokenProvider = () => Promise.resolve(null);
let adminTokenProvider: TokenProvider = () => Promise.resolve(null);

/** Registered once by the auth provider (player) and by the admin session store (admin). */
export function setPlayerTokenProvider(fn: TokenProvider): void {
  playerTokenProvider = fn;
}
export function setAdminTokenProvider(fn: TokenProvider): void {
  adminTokenProvider = fn;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    statusCode: number;
    requestId?: string;
    issues?: { path: (string | number)[]; message: string }[];
    details?: Record<string, unknown>;
  };
}

/** Extra error data parsed from the envelope (code/requestId/issues/details). */
export class ApiRequestError extends ApiError {
  constructor(
    status: number,
    path: string,
    message: string,
    readonly code: string,
    readonly requestId: string | undefined,
    readonly issues: ApiErrorEnvelope['error']['issues'],
    readonly details: Record<string, unknown> | undefined,
  ) {
    super(status, path, message);
    this.name = 'ApiRequestError';
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** JSON body. For financial writes include `idempotencyKey`. */
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  auth?: AuthKind;
  stepUpToken?: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Abort after this many ms (`ApiTimeoutError`); default `DEFAULT_API_TIMEOUT_MS` (20 s), 0 = no timeout. */
  timeoutMs?: number;
}

function buildUrl(path: string, query?: ApiRequestOptions['query']): string {
  const url = new URL(path.startsWith('http') ? path : `${publicEnv.apiUrl}${path}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

export async function apiRequest<T>(path: string, opts: ApiRequestOptions = {}): Promise<T> {
  const {
    method = 'GET',
    body,
    query,
    auth = 'player',
    stepUpToken,
    signal,
    headers = {},
    timeoutMs,
  } = opts;
  const h: Record<string, string> = { accept: 'application/json', ...headers };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (auth !== 'none') {
    const token = await (auth === 'admin' ? adminTokenProvider() : playerTokenProvider());
    if (token) h.authorization = `Bearer ${token}`;
  }
  if (stepUpToken) h['x-step-up-token'] = stepUpToken;

  // Network failures and timeouts throw ApiNetworkError / ApiTimeoutError with readable messages (transport.ts).
  const { res, text } = await fetchText(buildUrl(path, query), {
    path,
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    credentials: 'include',
    signal,
    timeoutMs,
  });

  if (res.status === 204) return undefined as T;
  const json: unknown = text ? safeJson(text) : undefined;

  if (!res.ok) {
    const parsed = (json as Partial<ApiErrorEnvelope> | undefined)?.error;
    // Only a real envelope's message is shown; a proxy's HTML / status text never reaches the UI.
    const env = parsed && typeof parsed.message === 'string' ? parsed : undefined;
    const retryAfterSeconds = parseRetryAfter(res.headers.get('retry-after'));
    throw new ApiRequestError(
      res.status,
      path,
      env?.message ?? statusMessage(res.status),
      env?.code ?? 'HTTP_ERROR',
      env?.requestId ?? res.headers.get('x-request-id') ?? undefined,
      env?.issues,
      retryAfterSeconds === undefined ? env?.details : { ...env?.details, retryAfterSeconds },
    );
  }
  return json as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/**
 * Was a failed WRITE possibly applied anyway? True when no definite answer came back: the request never got a
 * response (network drop, CORS / proxy failure, abort → not an `ApiRequestError`), a 5xx / 408 (the server or a
 * proxy may have committed before failing), or 409 CONFLICT (the same idempotency key is still being processed).
 * Only a definite 4xx business / validation error means nothing happened. Retry such an intent with the SAME
 * idempotency key until a definite answer arrives, and never tell the player "nothing was charged" meanwhile.
 */
export function isOutcomeUnknown(err: unknown): boolean {
  if (!(err instanceof ApiRequestError)) return true;
  if (err.status >= 500 || err.status === 408 || err.status === 0) return true;
  return err.status === 409 && err.code === 'CONFLICT';
}

/** `503 SERVICE_UNAVAILABLE` from an operational kill switch (carries `details.flag`); a proxy's 503 does not. */
export function isKillSwitchRefusal(err: unknown): boolean {
  return (
    err instanceof ApiRequestError &&
    err.status === 503 &&
    err.code === 'SERVICE_UNAVAILABLE' &&
    typeof (err.details as { flag?: unknown } | undefined)?.flag === 'string'
  );
}

/**
 * How to read a failed attempt of an idempotent money write (R41b):
 * - `unknown` — no definite answer (`isOutcomeUnknown`), OR an earlier attempt of the same intent is still
 *   unanswered (`pendingUnknown`) and this refusal came from a check that runs BEFORE the idempotency lookup
 *   (rate limit, expired session, policy 403, …). Such a refusal says nothing about the earlier attempt, so the
 *   intent stays locked and the player is never told "nothing was charged".
 * - `already_used` — IDEMPOTENCY_CONFLICT: the key was already committed for a different request, so something WAS
 *   booked under it.
 * - `refused` — a definite answer about this intent: nothing was booked. While an earlier attempt is unanswered,
 *   only `definiteCodes` (errors raised inside the idempotent transaction, after the key lookup) count as that.
 */
export type WriteOutcome = 'unknown' | 'already_used' | 'refused';

export function writeOutcome(
  err: unknown,
  opts: { pendingUnknown: boolean; definiteCodes: readonly string[] },
): WriteOutcome {
  if (isOutcomeUnknown(err)) {
    // The API's own kill switch (`503 SERVICE_UNAVAILABLE` with `details.flag`, e.g. withdrawals / entries paused for
    // maintenance) is raised before anything is written: for the FIRST attempt of an intent it is a definite "nothing
    // was booked", not a lost answer — it must not lock the player's flow (P4-R41b). A retry of an unanswered attempt
    // still says nothing about that attempt (the switch is checked before the idempotency lookup).
    return !opts.pendingUnknown && isKillSwitchRefusal(err) ? 'refused' : 'unknown';
  }
  const code = (err as ApiRequestError).code;
  if (code === 'IDEMPOTENCY_CONFLICT') return 'already_used';
  if (opts.pendingUnknown && !opts.definiteCodes.includes(code)) return 'unknown';
  return 'refused';
}

/** One key per user intent (e.g. "confirm 35 entries"); reuse it when retrying the same intent. */
export function newIdempotencyKey(): string {
  return globalThis.crypto.randomUUID();
}
