'use client';

/**
 * Promotions (PROMO-01…05) API wrappers + TanStack Query hooks over the shared `apiRequest()` client.
 *
 * DEMO credits only — "DEMO credits · no cash value": rewards are never bought, withdrawn or converted and never touch
 * the USDT ledger, wallet, pool or fee ledgers. The published terms (streak amounts, rates, wagering, prizes) come
 * from `@gp/shared/promotions`, the same config the API enforces. Every claim sends an `idempotencyKey` (one per user
 * intent, reused on a retry); a claim is also unique per UTC day / week / window on the server.
 * Member data always comes from the API — there is no simulated claiming offline.
 */
import type {
  DailyView,
  HubView,
  PromoClaimResult,
  PromoClaimView,
  PromoPreferencesView,
  RakebackView,
  TournamentMeView,
  TournamentView,
  WelcomeView,
} from '@gp/shared/promotions';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import { usePlayerDataReady } from '@/lib/api/player-ready';
import { gameKeys } from '@/lib/api/games';

import { ApiRequestError, apiRequest, newIdempotencyKey } from './client';

export type {
  DailyView,
  HubView,
  PromoClaimResult,
  PromoClaimView,
  PromoPreferencesView,
  RakebackView,
  TournamentMeView,
  TournamentView,
  WelcomeView,
};

export interface WelcomeOptInResult {
  status: 'active';
  grantId: string;
  bonusBalance: string;
  expiresAt: string;
  replayed: boolean;
}
export interface WelcomeForfeitResult {
  status: 'forfeited';
  forfeited: string;
  replayed: boolean;
}
export interface TournamentClaimResult extends PromoClaimResult {
  count: number;
}

export const promotionsApi = {
  summary: () => apiRequest<HubView>('/promotions/summary'),
  claims: (limit = 20) =>
    apiRequest<{ items: PromoClaimView[]; total: number }>('/promotions/claims', {
      query: { limit },
    }),
  daily: () => apiRequest<DailyView>('/promotions/daily'),
  claimDaily: (idempotencyKey: string) =>
    apiRequest<PromoClaimResult>('/promotions/daily/claim', {
      method: 'POST',
      body: { idempotencyKey },
    }),
  claimMission: (missionKey: string, idempotencyKey: string) =>
    apiRequest<PromoClaimResult>('/promotions/missions/claim', {
      method: 'POST',
      body: { missionKey, idempotencyKey },
    }),
  rakeback: () => apiRequest<RakebackView>('/promotions/rakeback'),
  claimRakeback: (idempotencyKey: string) =>
    apiRequest<PromoClaimResult>('/promotions/rakeback/claim', {
      method: 'POST',
      body: { idempotencyKey },
    }),
  claimCashback: (week: string, idempotencyKey: string) =>
    apiRequest<PromoClaimResult>('/promotions/cashback/claim', {
      method: 'POST',
      body: { week, idempotencyKey },
    }),
  /** Public: no sign-in needed. */
  tournament: (week?: string) =>
    apiRequest<TournamentView>('/promotions/tournament', { auth: 'none', query: { week } }),
  tournamentMe: (week?: string) =>
    apiRequest<TournamentMeView>('/promotions/tournament/me', { query: { week } }),
  claimTournament: (idempotencyKey: string) =>
    apiRequest<TournamentClaimResult>('/promotions/tournament/claim', {
      method: 'POST',
      body: { idempotencyKey },
    }),
  preferences: () => apiRequest<PromoPreferencesView>('/promotions/preferences'),
  setPreferences: (leaderboardPublic: boolean) =>
    apiRequest<PromoPreferencesView>('/promotions/preferences', {
      method: 'PUT',
      body: { leaderboardPublic },
    }),
  welcome: () => apiRequest<WelcomeView>('/promotions/welcome'),
  optIn: (termsVersion: string, idempotencyKey: string) =>
    apiRequest<WelcomeOptInResult>('/promotions/welcome/opt-in', {
      method: 'POST',
      body: { accepted: true, termsVersion, idempotencyKey },
    }),
  forfeit: (idempotencyKey: string) =>
    apiRequest<WelcomeForfeitResult>('/promotions/welcome/forfeit', {
      method: 'POST',
      body: { confirmed: true, idempotencyKey },
    }),
};

export const promoKeys = {
  all: ['promotions'] as const,
  summary: ['promotions', 'summary'] as const,
  claims: ['promotions', 'claims'] as const,
  daily: ['promotions', 'daily'] as const,
  rakeback: ['promotions', 'rakeback'] as const,
  tournament: (week?: string) => ['promotions', 'tournament', week ?? 'current'] as const,
  tournamentMe: (week?: string) => ['promotions', 'tournament-me', week ?? 'current'] as const,
  preferences: ['promotions', 'preferences'] as const,
  welcome: ['promotions', 'welcome'] as const,
};

/** Member data (onboarded players only) — the public tournament view needs no sign-in. */
export const usePromoSummary = () => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: promoKeys.summary,
    queryFn: promotionsApi.summary,
    enabled: ready,
    refetchInterval: 60_000,
  });
};
export const useDailyView = () => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: promoKeys.daily,
    queryFn: promotionsApi.daily,
    enabled: ready,
    refetchInterval: 60_000,
  });
};
export const useRakebackView = () => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: promoKeys.rakeback,
    queryFn: promotionsApi.rakeback,
    enabled: ready,
    refetchInterval: 60_000,
  });
};
export const useWelcomeView = () => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: promoKeys.welcome,
    queryFn: promotionsApi.welcome,
    enabled: ready,
    refetchInterval: 60_000,
  });
};
export const useTournamentView = (week?: string) =>
  useQuery({
    queryKey: promoKeys.tournament(week),
    queryFn: () => promotionsApi.tournament(week),
    refetchInterval: 60_000,
  });
export const useTournamentMe = (week?: string) => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: promoKeys.tournamentMe(week),
    queryFn: () => promotionsApi.tournamentMe(week),
    enabled: ready,
    refetchInterval: 60_000,
  });
};
export const usePromoClaims = (limit = 20) => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: [...promoKeys.claims, limit],
    queryFn: () => promotionsApi.claims(limit),
    enabled: ready,
  });
};

/**
 * Refreshes everything a claim can change: every promotion view and the DEMO credit balance. (Promotions never
 * touch the USDT wallet, so the wallet / history caches are left alone.)
 */
export function useInvalidatePromotions() {
  const qc = useQueryClient();
  return React.useCallback(async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: promoKeys.all }),
      qc.invalidateQueries({ queryKey: gameKeys.credits }),
    ]);
  }, [qc]);
}

/**
 * One idempotency key per claim intent: the key is kept across retries of a possibly-applied attempt (lost answer)
 * and renewed once the server answered definitely (success or a refusal).
 */
export function useIntentKey(): { current: () => string; renew: () => void } {
  const ref = React.useRef<string | null>(null);
  return React.useMemo(
    () => ({
      current: () => (ref.current ??= newIdempotencyKey()),
      renew: () => {
        ref.current = null;
      },
    }),
    [],
  );
}

export function useClaimMutation<TArgs, TResult>(
  fn: (args: TArgs, key: string) => Promise<TResult>,
) {
  const invalidate = useInvalidatePromotions();
  const key = useIntentKey();
  return useMutation<TResult, unknown, TArgs>({
    mutationFn: (args) => fn(args, key.current()),
    onSuccess: async () => {
      key.renew();
      await invalidate();
    },
    onError: async (err) => {
      // A definite answer (4xx) means nothing was booked: the next attempt is a new intent. A lost answer keeps the key.
      if (isDefinite(err)) {
        key.renew();
        await invalidate();
      }
    },
  });
}

function isDefinite(err: unknown): boolean {
  return (
    err instanceof ApiRequestError &&
    err.status >= 400 &&
    err.status < 500 &&
    err.status !== 408 &&
    err.status !== 429 &&
    !(err.status === 409 && err.code === 'CONFLICT' && err.details?.reason === undefined)
  );
}
