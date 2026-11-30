'use client';

import { money } from '@gp/shared/money';
import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import { authApi, authKeys, type AccountStatus } from '@/lib/api/auth';
import { classifyGameError, useDemoCredits, type DemoCreditsView } from '@/lib/api/games';
import { useRgState } from '@/lib/api/rg-history';
import { useAuth } from '@/lib/auth';

import type { BlockKind, WithdrawalsHold } from './paused-copy';

/**
 * Who may place a NEW bet right now — mirrors the server's GAMING_POLICY so the UI can explain it up front.
 * The server stays the authority: every bet is re-checked there (region, self-exclusion, limits, reality checks).
 */
export type GameGate =
  | 'loading'
  | 'guest'
  | 'onboarding'
  | 'region'
  | 'self_excluded'
  | 'blocked'
  | 'time_limit'
  | 'loss_limit'
  | 'offline'
  | 'ok';

export interface DemoLossLimit {
  period: 'day' | 'week' | 'month';
  limit: string;
  /** DEMO credits lost in the period (stakes − returns, ≥ 0) — only known for daily limits from /games/credits. */
  used: string | null;
  share: number;
  resetsAt: string | null;
}

export interface GameGateState {
  gate: GameGate;
  credits: DemoCreditsView | undefined;
  creditsError: boolean;
  lossLimit: DemoLossLimit | null;
  /** Detected / declared country name for the region notice (no bypass hints). */
  regionName: string | null;
  exclusionEndsAt: string | null;
  /** cooling_off = a break · self_exclusion = 6m / 1y / 5y / permanent (picks the ERR-05 copy). */
  exclusionKind: 'cooling_off' | 'self_exclusion' | null;
  /** Reason behind the `blocked` gate (null for every other gate) — picks what the notice may truthfully say. */
  blockedKind: BlockKind | null;
  /** An AML withdrawals hold applies (`paused.withdrawals` / `withdrawals_frozen`): copy never says "withdrawals are fine". */
  withdrawalsPaused: boolean;
  /**
   * What is known about that hold: `held` · `clear` · `unknown` (account-status still loading or failed). Copy may say
   * "withdrawals stay available / aren't affected" ONLY for `clear` — unknown is never "no hold" (P5-COPY-b).
   */
  withdrawals: WithdrawalsHold;
  online: boolean;
  refetch: () => void;
}

/** navigator.onLine with change events (connection-lost state). */
export function useOnline(): boolean {
  return React.useSyncExternalStore(
    (cb) => {
      window.addEventListener('online', cb);
      window.addEventListener('offline', cb);
      return () => {
        window.removeEventListener('online', cb);
        window.removeEventListener('offline', cb);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

/**
 * Does the account's admin state stop NEW bets? Mirrors the server: GAMING_POLICY blocks only `account_suspended` and
 * `gaming_blocked` (region and self-exclusion are separate gates, handled before this one). A review hold that does not
 * touch gaming — `withdrawals_frozen`, `deposits_blocked` — gives the account gate `under_review` but must never
 * disable DEMO play (P3-Q18). `paused.gaming` is the API's own answer; the restriction kinds back it up.
 */
export function accountBlocksGaming(acc: AccountStatus | undefined): boolean {
  if (!acc) return false;
  return (
    acc.gate === 'suspended' ||
    acc.paused.gaming ||
    acc.restrictions.some((r) => r.type === 'account_suspended' || r.type === 'gaming_blocked')
  );
}

/** Why gaming is blocked by the account state (suspension wins over a gaming block); null when it is not. */
export function accountBlockKind(acc: AccountStatus | undefined): BlockKind | null {
  if (!accountBlocksGaming(acc)) return null;
  const suspended =
    acc!.gate === 'suspended' || acc!.restrictions.some((r) => r.type === 'account_suspended');
  return suspended ? 'suspended' : 'gaming_blocked';
}

/** Does an AML withdrawals hold apply? (`GET /auth/account-status` `paused.withdrawals`, backed by the restriction.) */
export function accountWithdrawalsPaused(acc: AccountStatus | undefined): boolean {
  if (!acc) return false;
  return acc.paused.withdrawals || acc.restrictions.some((r) => r.type === 'withdrawals_frozen');
}

/** The tri-state behind {@link accountWithdrawalsPaused}: an account status that is not (yet) known is `unknown`, not `clear`. */
export function accountWithdrawalsHold(acc: AccountStatus | undefined): WithdrawalsHold {
  if (!acc) return 'unknown';
  return accountWithdrawalsPaused(acc) ? 'held' : 'clear';
}

function ratio(used: string | null, limit: string): number {
  try {
    if (used === null) return 0;
    const l = money(limit);
    if (l.lte(0)) return 0;
    const r = money(used).div(l);
    return r.gt(1) ? 1 : Number(r.toFixed(4));
  } catch {
    return 0;
  }
}

/** The account-status query every game gate shares (same key + options everywhere, so it is fetched once). */
function useAccountStatusQuery(member: boolean) {
  return useQuery({
    queryKey: authKeys.accountStatus,
    queryFn: authApi.accountStatus,
    enabled: member,
    staleTime: 60_000,
  });
}

/**
 * The withdrawals-hold state from the shared account-status query, for components that do not hold the gate (e.g. the
 * refused-bet notice). `unknown` until the status has loaded — and for ever when it fails or the visitor is a guest.
 */
export function useWithdrawalsHold(): WithdrawalsHold {
  const member = useAuth().status === 'member';
  return accountWithdrawalsHold(useAccountStatusQuery(member).data);
}

export function useGameGate(): GameGateState {
  const auth = useAuth();
  const member = auth.status === 'member';
  const online = useOnline();
  const credits = useDemoCredits();
  const rg = useRgState();
  const account = useAccountStatusQuery(member);

  const lossLimit = React.useMemo<DemoLossLimit | null>(() => {
    const l = rg.data?.limits.find((x) => x.type === 'loss' && x.limit !== null);
    if (!l || !l.limit) return null;
    const period = l.period;
    let used: string | null = null;
    if (period === 'day' && credits.data) {
      const net = money(credits.data.session.today.net);
      used = net.lt(0) ? net.negated().toFixed(2) : '0.00';
    }
    return { period, limit: l.limit, used, share: ratio(used, l.limit), resetsAt: l.resetsAt ?? null };
  }, [rg.data, credits.data]);

  let gate: GameGate = 'ok';
  const acc = account.data;
  const blocked = credits.data?.session.blockedReason ?? null;
  if (auth.status === 'loading') gate = 'loading';
  else if (!member) gate = 'guest';
  else if (auth.profile?.onboardingRequired || acc?.gate === 'onboarding') gate = 'onboarding';
  else if (acc?.gate === 'region' || acc?.region.permitted === false) gate = 'region';
  else if (acc?.gate === 'self_excluded' || acc?.selfExclusion.active || blocked === 'excluded')
    gate = 'self_excluded';
  else if (accountBlocksGaming(acc)) gate = 'blocked';
  else if (!online) gate = 'offline';
  else if (blocked) gate = 'time_limit';
  else if (lossLimit && lossLimit.used !== null && lossLimit.share >= 1) gate = 'loss_limit';
  else if (credits.isPending || account.isPending) gate = 'loading';
  else if (credits.isError && classifyGameError(credits.error).kind === 'network') gate = 'offline';

  const region = acc?.region.current ?? acc?.region.declared ?? null;
  return {
    gate,
    credits: credits.data,
    creditsError: credits.isError,
    lossLimit,
    regionName: region?.name ?? region?.code ?? null,
    exclusionEndsAt: acc?.selfExclusion.endsAt ?? rg.data?.exclusion.endsAt ?? null,
    exclusionKind: acc?.selfExclusion.kind ?? rg.data?.exclusion.kind ?? null,
    blockedKind: gate === 'blocked' ? accountBlockKind(acc) : null,
    withdrawalsPaused: accountWithdrawalsPaused(acc),
    withdrawals: accountWithdrawalsHold(acc),
    online,
    refetch: () => {
      void credits.refetch();
      void account.refetch();
      void rg.refetch();
    },
  };
}
