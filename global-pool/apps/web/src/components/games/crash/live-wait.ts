/**
 * Orbit Rush — what the stage shows while no live round has arrived (P5-ORB).
 *
 * A normal connection delivers the live round within a second or two: that window keeps its skeletons. When the server
 * answers but no round is running (the crash loop is off, or between deploys), or when nothing arrives at all (the socket
 * idle, REST slow), the skeletons must not hang for ever — after a bounded wait the stage says what is happening, with a
 * retry. Nothing is invented meanwhile: no multiplier, no countdown, no bets.
 *
 * Pure functions + a timer wrapper (unit-tested with fake timers in test/games-pass5.test.tsx).
 */
import * as React from 'react';

import type { CrashLiveState } from './live-client';

/** How long the skeletons may stay while the first live round is missing. */
export const LIVE_ROUND_WAIT_MS = 8_000;

export type LiveStage = 'loading' | 'error' | 'unavailable' | 'live';

type LiveProgress = Pick<CrashLiveState, 'loaded' | 'loadError' | 'round'>;

/** Is the first live round still missing — the situation the bounded wait watches? (A load error has its own state.) */
export function awaitingRound(s: LiveProgress): boolean {
  return !s.loadError && !(s.loaded && s.round);
}

/**
 * `loading` (the normal connecting window) · `error` (the live state could not be loaded at all) · `unavailable` (the
 * wait ran out with no round: either the server answered with no live round, or nothing arrived) · `live`.
 */
export function liveStage(s: LiveProgress, waitedOut: boolean): LiveStage {
  if (!s.loaded) return s.loadError ? 'error' : waitedOut ? 'unavailable' : 'loading';
  if (s.round) return 'live';
  return waitedOut ? 'unavailable' : 'loading';
}

/** One-shot timer: `onChange(true)` after `ms` of `start()`, `onChange(false)` on `reset()` once it had fired. */
export function createStallWatch(ms: number, onChange: (expired: boolean) => void) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let expired = false;
  return {
    /** The wait begins (a no-op while it is running or after it fired). */
    start(): void {
      if (timer || expired) return;
      timer = setTimeout(() => {
        timer = null;
        expired = true;
        onChange(true);
      }, ms);
    },
    /** The wait no longer applies (the round arrived): cancel it, and clear the expired flag if it had fired. */
    reset(): void {
      if (timer) clearTimeout(timer);
      timer = null;
      if (expired) {
        expired = false;
        onChange(false);
      }
    },
  };
}

/** True once `stalled` has held for `ms` without interruption. */
export function useStalled(stalled: boolean, ms = LIVE_ROUND_WAIT_MS): boolean {
  const [expired, setExpired] = React.useState(false);
  const watch = React.useMemo(() => createStallWatch(ms, setExpired), [ms]);
  React.useEffect(() => {
    if (stalled) watch.start();
    else watch.reset();
  }, [stalled, watch]);
  React.useEffect(() => () => watch.reset(), [watch]);
  return stalled && expired;
}
