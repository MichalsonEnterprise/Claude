'use client';

/**
 * TanStack Query hooks over ./queries.ts. Components only use these hooks — swapping the data source
 * (NEXT_PUBLIC_DATA_SOURCE) never touches a component.
 */
import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import {
  drawRandomnessQuery,
  entriesFeedQuery,
  gamesQuery,
  liveBetsQuery,
  myEntriesQuery,
  networksQuery,
  poolHistoryQuery,
  poolSnapshotQuery,
  recentWinsQuery,
  regionQuery,
  verifierSampleQuery,
  viewerBalanceQuery,
  vipTiersQuery,
} from './queries';
import type { HomeScenario, LiveBetTab } from './types';

export const usePoolSnapshot = (s: HomeScenario) => useQuery(poolSnapshotQuery(s));
export const usePoolHistory = (s: HomeScenario) => useQuery(poolHistoryQuery(s));
export const useEntriesFeed = (roundNumber: number, enabled = true) =>
  useQuery({ ...entriesFeedQuery(roundNumber), enabled });
export const useMyEntries = (roundNumber: number, enabled: boolean, roundId?: string) =>
  useQuery({ ...myEntriesQuery(roundNumber, roundId), enabled });
export const useViewerBalance = (enabled: boolean) =>
  useQuery({ ...viewerBalanceQuery(), enabled });
export const useGames = () => useQuery(gamesQuery());
export const useRecentWins = (enabled = true) => useQuery({ ...recentWinsQuery(), enabled });
export const useLiveBets = (tab: LiveBetTab, s: HomeScenario, enabled = true) =>
  useQuery({ ...liveBetsQuery(tab, s), enabled });
export const useNetworks = () => useQuery(networksQuery());
export const useVerifierSample = () => useQuery(verifierSampleQuery());
export const useDrawRandomness = (s: HomeScenario) => useQuery(drawRandomnessQuery(s));
export const useVipTiers = () => useQuery(vipTiersQuery());
export const useRegion = (s: HomeScenario) => useQuery(regionQuery(s));

/**
 * Server clock estimate: the snapshot's `serverNow` (a SERVER reading, see ./server-clock.ts) advanced by the real time that
 * has elapsed on THIS device since the reading was first seen here. Re-renders every `tickMs`. Returns epoch ms. Countdowns
 * and "x s ago" labels use this — never a looping or fabricated timer.
 *
 * Why the anchor is the device clock at first sight and not the query's `dataUpdatedAt` (web#4): a snapshot that was
 * prefetched on the server and hydrated carries `dataUpdatedAt` from the Node server's clock; subtracting it from the
 * visitor's `Date.now()` would put the visitor's clock error back into the result. The first render shows the reading as
 * delivered (identical on server and client — no hydration drift); the very next effect pins the device time.
 */
export function useServerNow(serverNow: string | undefined, tickMs = 1000): number | null {
  const base = serverNow ? new Date(serverNow).getTime() : null;
  const [anchor, setAnchor] = React.useState<{ base: number; at: number } | null>(null);
  const [now, setNow] = React.useState<number | null>(base);
  React.useEffect(() => {
    if (base === null) {
      setAnchor(null);
      setNow(null);
      return;
    }
    const a = { base, at: Date.now() };
    setAnchor(a);
    setNow(base);
    const id = window.setInterval(() => setNow(a.base + Math.max(0, Date.now() - a.at)), tickMs);
    return () => window.clearInterval(id);
  }, [base, tickMs]);
  // before the first effect (SSR / hydration) and for a reading that has not been pinned yet: the reading itself
  return anchor && anchor.base === base ? now : base;
}
