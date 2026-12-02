/**
 * Server-aligned clock (web#4, wave-4 verification).
 *
 * A countdown to a round's close must run on the SERVER's clock: a device whose clock is 10 minutes fast would show "Closes
 * in 07h 38m" instead of 07h 48m, and one that is 8 hours fast would say "Round open — refresh to enter" while the round
 * is still open. The pool snapshot used to stamp `serverNow` with `new Date()` in the BROWSER, so every consumer of
 * `useServerNow()` was in fact running on the visitor's own clock.
 *
 * What this module does: it measures ONE offset between the server clock and this device's clock (server − device, in ms) from
 * the public `GET /health` answer (`time`, an ISO string; the endpoint is public, unthrottled and CORS-readable, unlike the
 * `Date` response header which a cross-origin page cannot read unless the API exposes it), corrected by half the round trip,
 * and keeps it for `TTL_MS`. Every "now" in the lobby / pool pages is then `Date.now() + offset`.
 *
 * Properties:
 *  - mock data source: no request, offset 0 (the mock snapshot is generated on this device's clock on purpose);
 *  - a failed probe never throws and never blocks a page: the offset stays at its last good value (0 before the first one);
 *  - concurrent callers share one in-flight probe; a good answer is reused for `TTL_MS`.
 */
import { fetchText } from '@/lib/api/transport';
import { publicEnv } from '@/lib/env';

import { DATA_SOURCE } from './source';

/** How long a measured offset is trusted (device clocks drift by seconds per day, not per minute). */
export const SERVER_CLOCK_TTL_MS = 10 * 60_000;

interface ClockState {
  /** server − device, ms (0 until a probe succeeded). */
  offsetMs: number;
  /** Device time (epoch ms) of the last successful probe; 0 = never. */
  syncedAt: number;
  inflight: Promise<number> | null;
}

const state: ClockState = { offsetMs: 0, syncedAt: 0, inflight: null };

/** The measured offset (server − device, ms) — synchronous, 0 until the first successful probe. */
export function serverClockOffsetMs(): number {
  return state.offsetMs;
}

/** Epoch ms on the server's clock (best estimate). */
export function serverNowMs(): number {
  return Date.now() + state.offsetMs;
}

/**
 * Offset of a probe: the server read its clock somewhere between `sentAt` and `receivedAt`, so on average at the midpoint.
 * Pure — unit-tested with a skewed device clock.
 */
export function offsetFromProbe(serverTimeIso: string, sentAt: number, receivedAt: number): number | null {
  const server = Date.parse(serverTimeIso);
  if (!Number.isFinite(server)) return null;
  return Math.round(server - (sentAt + receivedAt) / 2);
}

/** Test hook: forget the measured offset. */
export function resetServerClock(): void {
  state.offsetMs = 0;
  state.syncedAt = 0;
  state.inflight = null;
}

/**
 * Measure (or reuse) the offset. Resolves with the current offset in every case, including a failed probe.
 * `force` re-measures even inside the TTL.
 */
export async function syncServerClock(opts: { force?: boolean } = {}): Promise<number> {
  if (DATA_SOURCE !== 'api') return 0;
  const fresh = state.syncedAt > 0 && Date.now() - state.syncedAt < SERVER_CLOCK_TTL_MS;
  if (fresh && !opts.force) return state.offsetMs;
  if (state.inflight) return state.inflight;
  state.inflight = (async () => {
    try {
      const sentAt = Date.now();
      // /health answers 503 with the same body when a dependency is down — the time is still the server's.
      const { text } = await fetchText(`${publicEnv.apiUrl}/health`, {
        path: '/health',
        headers: { accept: 'application/json' },
        cache: 'no-store',
        timeoutMs: 4_000,
      });
      const receivedAt = Date.now();
      const body = JSON.parse(text) as { time?: unknown };
      const offset = typeof body.time === 'string' ? offsetFromProbe(body.time, sentAt, receivedAt) : null;
      if (offset !== null) {
        state.offsetMs = offset;
        state.syncedAt = receivedAt;
      }
    } catch {
      /* keep the last good offset: a countdown on a slightly wrong clock beats a page that waits for it */
    } finally {
      state.inflight = null;
    }
    return state.offsetMs;
  })();
  return state.inflight;
}
