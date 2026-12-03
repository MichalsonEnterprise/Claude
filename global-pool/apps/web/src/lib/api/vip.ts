'use client';

/**
 * VIP Club (PUB-10, USR-V1…V4) API wrappers + TanStack Query hooks over the shared `apiRequest()` client.
 *
 * DEMO credits only — "DEMO credits · no cash value": status points come from the player's own settled DEMO bets, rewards
 * are DEMO credit grants that are never bought, withdrawn or converted and never touch the USDT ledger, wallet, pool or
 * fee ledgers. The published tier table (thresholds, level-up rewards, weekly / monthly rates) comes from
 * `@gp/shared/vip`, the same config the API enforces, so the public page never needs a request. Every claim sends an
 * `idempotencyKey` (one per user intent, reused on a retry of a possibly-applied attempt). Member data always comes from
 * the API — there is no simulated claiming offline.
 */
import type {
  VipClaimResult,
  VipHistoryFilter,
  VipPointsView,
  VipProgrammeView,
  VipRewardsView,
  VipSummaryView,
} from '@gp/shared/vip';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import { gameKeys } from '@/lib/api/games';
import { usePlayerDataReady } from '@/lib/api/player-ready';

import { ApiRequestError, apiRequest, newIdempotencyKey } from './client';

export type {
  VipClaimResult,
  VipHistoryFilter,
  VipPointsView,
  VipProgrammeView,
  VipRewardsView,
  VipSummaryView,
};

export const vipApi = {
  /** Public: the published tier table (no sign-in). */
  programme: () => apiRequest<VipProgrammeView>('/vip/programme', { auth: 'none' }),
  me: () => apiRequest<VipSummaryView>('/vip/me'),
  points: (q: { filter: VipHistoryFilter; page: number; pageSize: number }) =>
    apiRequest<VipPointsView>('/vip/points', { query: q }),
  rewards: (limit = 20) => apiRequest<VipRewardsView>('/vip/rewards', { query: { limit } }),
  claim: (rewardId: string, idempotencyKey: string) =>
    apiRequest<VipClaimResult>(`/vip/rewards/${encodeURIComponent(rewardId)}/claim`, {
      method: 'POST',
      body: { idempotencyKey },
    }),
  claimAll: (idempotencyKey: string) =>
    apiRequest<VipClaimResult>('/vip/rewards/claim-all', {
      method: 'POST',
      body: { idempotencyKey },
    }),
};

export const vipKeys = {
  all: ['vip'] as const,
  programme: ['vip', 'programme'] as const,
  me: ['vip', 'me'] as const,
  points: (filter: VipHistoryFilter, page: number, pageSize: number) =>
    ['vip', 'points', filter, page, pageSize] as const,
  rewards: (limit: number) => ['vip', 'rewards', limit] as const,
};

/** Public programme data (the page also renders from the shared config; this is for consumers that want the API view). */
export const useVipProgramme = () =>
  useQuery({ queryKey: vipKeys.programme, queryFn: vipApi.programme, staleTime: 5 * 60_000 });

/** Member data (onboarded players only). Points are turned into levels by the API within a minute of a bet settling. */
export const useVipSummary = () => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: vipKeys.me,
    queryFn: vipApi.me,
    enabled: ready,
    refetchInterval: 60_000,
  });
};

export const useVipPoints = (filter: VipHistoryFilter, page: number, pageSize = 8) => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: vipKeys.points(filter, page, pageSize),
    queryFn: () => vipApi.points({ filter, page, pageSize }),
    enabled: ready,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
};

export const useVipRewards = (limit = 20) => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: vipKeys.rewards(limit),
    queryFn: () => vipApi.rewards(limit),
    enabled: ready,
    refetchInterval: 60_000,
  });
};

/** Refreshes everything a claim can change: every VIP view and the DEMO credit balance (never the USDT wallet). */
export function useInvalidateVip() {
  const qc = useQueryClient();
  return React.useCallback(async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: vipKeys.all }),
      qc.invalidateQueries({ queryKey: gameKeys.credits }),
    ]);
  }, [qc]);
}

/**
 * One idempotency key per claim intent (a reward, or "all"): kept across retries of a possibly-applied attempt (lost
 * answer) and renewed once the server answered definitely (success or a refusal). Different targets never share a key.
 */
export function useIntentKeys(): { current: (target: string) => string; renew: (target: string) => void } {
  const ref = React.useRef<Map<string, string>>(new Map());
  return React.useMemo(
    () => ({
      current: (target: string) => {
        const existing = ref.current.get(target);
        if (existing) return existing;
        const key = newIdempotencyKey();
        ref.current.set(target, key);
        return key;
      },
      renew: (target: string) => {
        ref.current.delete(target);
      },
    }),
    [],
  );
}

/** A definite answer (a 4xx business refusal) — nothing was booked, so the next attempt is a new intent. */
export function isDefiniteRefusal(err: unknown): boolean {
  return (
    err instanceof ApiRequestError &&
    err.status >= 400 &&
    err.status < 500 &&
    err.status !== 408 &&
    err.status !== 429 &&
    !(err.status === 409 && err.code === 'CONFLICT' && err.details?.reason === undefined)
  );
}

const ALL = 'all';

/** Claim one reward (`{ id }`) or every claimable one (`{ id: null }`) with the intent key of that action. */
export function useClaimMutation() {
  const invalidate = useInvalidateVip();
  const keys = useIntentKeys();
  return useMutation<VipClaimResult, unknown, { id: string | null }>({
    mutationFn: ({ id }) =>
      id === null ? vipApi.claimAll(keys.current(ALL)) : vipApi.claim(id, keys.current(id)),
    onSuccess: async (_res, { id }) => {
      keys.renew(id ?? ALL);
      await invalidate();
    },
    onError: async (err, { id }) => {
      // A definite answer (4xx) means nothing was booked: the next attempt is a new intent. A lost answer keeps the key.
      if (isDefiniteRefusal(err)) {
        keys.renew(id ?? ALL);
        await invalidate();
      }
    },
  });
}
