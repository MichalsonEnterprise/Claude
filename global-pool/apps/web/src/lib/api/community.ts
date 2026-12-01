'use client';

/**
 * Community boards (PUB-05 Winners Hall, PUB-06 Leaderboard) — API wrappers + TanStack Query hooks over the shared
 * `apiRequest()` client. The boards are public (no sign-in) and show only REAL settled results: Global Pool prizes of
 * settled rounds and settled DEMO-credit game wins ("DEMO credits · no cash value"). A player is named only if they opted in
 * (default off); everyone else is "Hidden player" (wins) or absent (leaderboard). The opt-in lives in
 * Account → Notification preferences (`CommunityPreferencesView`).
 */
import type {
  BoardMetric,
  BoardPeriod,
  CommunityPreferencesView,
  LeaderboardMeView,
  LeaderboardView,
  NameStyle,
  WinnersQuery,
  WinnersSummaryView,
  WinnersView,
} from '@gp/shared/community';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { usePlayerDataReady } from '@/lib/api/player-ready';

import { apiRequest } from './client';

export type {
  BoardMetric,
  BoardPeriod,
  CommunityPreferencesView,
  LeaderboardMeView,
  LeaderboardView,
  NameStyle,
  WinnersQuery,
  WinnersSummaryView,
  WinnersView,
};

/** The filter state of the Winners Hall (what the URL carries). */
export type WinnersFilters = Pick<
  WinnersQuery,
  'scope' | 'game' | 'period' | 'minPrize' | 'sort' | 'page' | 'pageSize'
>;

export const communityApi = {
  /** Public. */
  winners: (q: WinnersFilters, signal?: AbortSignal) =>
    apiRequest<WinnersView>('/community/winners', {
      auth: 'none',
      signal,
      query: {
        scope: q.scope,
        game: q.game,
        period: q.period,
        minPrize: q.minPrize,
        sort: q.sort,
        page: q.page,
        pageSize: q.pageSize,
      },
    }),
  winnersSummary: (signal?: AbortSignal) =>
    apiRequest<WinnersSummaryView>('/community/winners/summary', { auth: 'none', signal }),
  leaderboard: (
    q: { period: BoardPeriod; metric: BoardMetric; page: number; pageSize: number },
    signal?: AbortSignal,
  ) => apiRequest<LeaderboardView>('/community/leaderboard', { auth: 'none', signal, query: q }),
  /** Player: your own numbers and rank (a rank only while you are on the public board). */
  me: (q: { period: BoardPeriod; metric: BoardMetric }, signal?: AbortSignal) =>
    apiRequest<LeaderboardMeView>('/community/leaderboard/me', { signal, query: q }),
  preferences: (signal?: AbortSignal) =>
    apiRequest<CommunityPreferencesView>('/community/preferences', { signal }),
  setPreferences: (input: { showOnPublicBoards: boolean; nameStyle?: NameStyle }) =>
    apiRequest<CommunityPreferencesView>('/community/preferences', { method: 'PUT', body: input }),
};

export const communityKeys = {
  all: ['community'] as const,
  /** Public lists. */
  winners: (q: WinnersFilters) => ['community', 'winners', q] as const,
  summary: ['community', 'winners-summary'] as const,
  board: (period: BoardPeriod, metric: BoardMetric, page: number, pageSize: number) =>
    ['community', 'board', period, metric, page, pageSize] as const,
  /** Player data — removed on sign-out (PLAYER_DATA_PREFIXES). */
  me: (period: BoardPeriod, metric: BoardMetric) => ['community', 'me', period, metric] as const,
  preferences: ['community', 'preferences'] as const,
};

/** How often the lists refresh while a tab is open (the API caches 20 s). */
const REFRESH_MS = 60_000;

export const useWinners = (q: WinnersFilters) =>
  useQuery({
    queryKey: communityKeys.winners(q),
    queryFn: ({ signal }) => communityApi.winners(q, signal),
    placeholderData: keepPreviousData,
    refetchInterval: REFRESH_MS,
  });

export const useWinnersSummary = () =>
  useQuery({
    queryKey: communityKeys.summary,
    queryFn: ({ signal }) => communityApi.winnersSummary(signal),
    refetchInterval: REFRESH_MS,
  });

export const useLeaderboard = (period: BoardPeriod, metric: BoardMetric, page = 1, pageSize = 15) =>
  useQuery({
    queryKey: communityKeys.board(period, metric, page, pageSize),
    queryFn: ({ signal }) => communityApi.leaderboard({ period, metric, page, pageSize }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: REFRESH_MS,
  });

export const useMyStanding = (period: BoardPeriod, metric: BoardMetric) => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: communityKeys.me(period, metric),
    queryFn: ({ signal }) => communityApi.me({ period, metric }, signal),
    enabled: ready,
    refetchInterval: REFRESH_MS,
  });
};

export const useCommunityPreferences = () => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: communityKeys.preferences,
    queryFn: ({ signal }) => communityApi.preferences(signal),
    enabled: ready,
  });
};

/** Saves the opt-in; every board and "my standing" refetches at once so the change is visible on screen. */
export function useSetCommunityPreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: communityApi.setPreferences,
    onSuccess: (data) => {
      qc.setQueryData(communityKeys.preferences, data);
      void qc.invalidateQueries({ queryKey: communityKeys.all });
    },
  });
}
