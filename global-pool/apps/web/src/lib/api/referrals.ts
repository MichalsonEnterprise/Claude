'use client';

/**
 * Referral / affiliate programme (PUB-11, USR-R1…R5) API wrappers + TanStack Query hooks over the shared `apiRequest()`.
 *
 * DEMO credits only — "DEMO credits · no cash value": commission is a published percentage of the invited players'
 * platform-fee rows, a payout is only a REQUEST (idempotent, 2FA step-up) and its execution is disabled in this build.
 * Member data always comes from the API (there is no simulated accrual offline). The public pieces (code check, click)
 * need no sign-in.
 */
import type {
  AttributionView,
  ClickResult,
  CodeCheckView,
  EarningsView,
  InvitedFilter,
  InvitedView,
  OverviewView,
  PayoutCancelResult,
  PayoutRequestResult,
  PayoutsView,
  ReferralChannel,
  StatsRange,
  StatsView,
} from '@gp/shared/referrals';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as React from 'react';

import { usePlayerDataReady } from '@/lib/api/player-ready';

import { ApiRequestError, apiRequest, newIdempotencyKey } from './client';

export type {
  AttributionView,
  ClickResult,
  CodeCheckView,
  EarningsView,
  InvitedView,
  OverviewView,
  PayoutCancelResult,
  PayoutRequestResult,
  PayoutsView,
  StatsView,
};

export const referralsApi = {
  /** Public: is this code valid? (masked inviter handle only) */
  check: (code: string) =>
    apiRequest<CodeCheckView>(`/referrals/code/${encodeURIComponent(code)}`, { auth: 'none' }),
  /** Public: one click per network address, code and UTC day. */
  click: (code: string, channel: ReferralChannel) =>
    apiRequest<ClickResult>('/referrals/clicks', {
      method: 'POST',
      auth: 'none',
      body: { code, channel },
    }),
  overview: () => apiRequest<OverviewView>('/referrals/me'),
  stats: (range: StatsRange) => apiRequest<StatsView>('/referrals/stats', { query: { range } }),
  invited: (q: { filter: InvitedFilter; q?: string; page: number; pageSize: number }) =>
    apiRequest<InvitedView>('/referrals/invited', {
      query: { filter: q.filter, q: q.q || undefined, page: q.page, pageSize: q.pageSize },
    }),
  earnings: (page: number, pageSize = 8) =>
    apiRequest<EarningsView>('/referrals/earnings', { query: { page, pageSize } }),
  payouts: () => apiRequest<PayoutsView>('/referrals/payouts'),
  requestPayout: (
    body: { amount: string; termsVersion: string; idempotencyKey: string },
    stepUpToken: string,
  ) =>
    apiRequest<PayoutRequestResult>('/referrals/payouts', {
      method: 'POST',
      body: { ...body, confirmTerms: true },
      stepUpToken,
    }),
  cancelPayout: (id: string, idempotencyKey: string) =>
    apiRequest<PayoutCancelResult>(`/referrals/payouts/${id}/cancel`, {
      method: 'POST',
      body: { idempotencyKey },
    }),
};

export const referralKeys = {
  all: ['referrals'] as const,
  code: (code: string) => ['referrals', 'code', code] as const,
  overview: ['referrals', 'overview'] as const,
  stats: (range: StatsRange) => ['referrals', 'stats', range] as const,
  invited: (q: object) => ['referrals', 'invited', q] as const,
  earnings: (page: number) => ['referrals', 'earnings', page] as const,
  payouts: ['referrals', 'payouts'] as const,
};

/** Public code check (no sign-in); cached for a minute. */
export const useCodeCheck = (code: string | null) =>
  useQuery({
    queryKey: referralKeys.code(code ?? ''),
    queryFn: () => referralsApi.check(code!),
    enabled: !!code,
    staleTime: 60_000,
    retry: 1,
  });

export const useReferralOverview = () => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: referralKeys.overview,
    queryFn: referralsApi.overview,
    enabled: ready,
    refetchInterval: 60_000,
  });
};
export const useReferralStats = (range: StatsRange) => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: referralKeys.stats(range),
    queryFn: () => referralsApi.stats(range),
    enabled: ready,
    placeholderData: (prev) => prev,
  });
};
export const useReferralInvited = (q: {
  filter: InvitedFilter;
  q: string;
  page: number;
  pageSize: number;
}) => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: referralKeys.invited(q),
    queryFn: () => referralsApi.invited(q),
    enabled: ready,
    placeholderData: (prev) => prev,
  });
};
export const useReferralEarnings = (page: number) => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: referralKeys.earnings(page),
    queryFn: () => referralsApi.earnings(page),
    enabled: ready,
    placeholderData: (prev) => prev,
  });
};
export const useReferralPayouts = () => {
  const ready = usePlayerDataReady();
  return useQuery({
    queryKey: referralKeys.payouts,
    queryFn: referralsApi.payouts,
    enabled: ready,
    refetchInterval: 60_000,
  });
};

/** A payout request / cancel changes the overview, earnings and payout views at once. */
export function useInvalidateReferrals() {
  const qc = useQueryClient();
  return React.useCallback(() => qc.invalidateQueries({ queryKey: referralKeys.all }), [qc]);
}

/**
 * One idempotency key per payout intent: kept across retries of a possibly-applied attempt (lost answer), renewed once
 * the server answered definitely (success or a refusal).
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

export function useRequestPayout() {
  const invalidate = useInvalidateReferrals();
  const key = useIntentKey();
  return useMutation<
    PayoutRequestResult,
    unknown,
    { amount: string; termsVersion: string; stepUpToken: string }
  >({
    mutationFn: (v) =>
      referralsApi.requestPayout(
        { amount: v.amount, termsVersion: v.termsVersion, idempotencyKey: key.current() },
        v.stepUpToken,
      ),
    onSuccess: async () => {
      key.renew();
      await invalidate();
    },
    onError: async (err) => {
      // A definite refusal (4xx) means nothing was booked: the next attempt is a new intent. A lost answer keeps the key.
      if (isDefinite(err)) {
        key.renew();
        await invalidate();
      }
    },
  });
}

export function useCancelPayout() {
  const invalidate = useInvalidateReferrals();
  return useMutation<PayoutCancelResult, unknown, string>({
    mutationFn: (id) => referralsApi.cancelPayout(id, newIdempotencyKey()),
    onSettled: () => invalidate(),
  });
}

function isDefinite(err: unknown): boolean {
  return (
    err instanceof ApiRequestError &&
    err.status >= 400 &&
    err.status < 500 &&
    err.status !== 408 &&
    err.status !== 429
  );
}
