/**
 * Close-out pass 3 (key "games"): P3-Q18 — the games gate must not treat a withdrawals hold (or a deposits block) as
 * "games are paused". The server's GAMING_POLICY blocks bets only for `account_suspended` / `gaming_blocked`
 * (plus region and self-exclusion, which have their own gates), so a player whose account gate is `under_review`
 * because of `withdrawals_frozen` / `deposits_blocked` alone can still place DEMO bets. Each test failed on the code
 * before the fix (the hook returned 'blocked' for every `under_review`).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { accountBlocksGaming, useGameGate, type GameGate } from '@/components/games/kit';
import { gameKeys, type DemoCreditsView } from '@/lib/api/games';
import { authKeys, type AccountStatus } from '@/lib/api/auth';
import { rgKeys } from '@/lib/api/rg-history';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/games/pool-dice',
  useSearchParams: () => new URLSearchParams(),
}));

const MEMBER: AuthContextValue = {
  mode: 'mock',
  status: 'member',
  user: { id: 'u1', handle: 'nova.k', displayName: null, initials: 'NK', isDemo: true } as never,
  profile: { onboardingRequired: false } as never,
  syncing: false,
  signIn: () => undefined,
  signUp: () => undefined,
  signOut: () => Promise.resolve(),
  getAccessToken: () => Promise.resolve(null),
  openAuth: () => undefined,
};

type RestrictionType = AccountStatus['restrictions'][number]['type'];

/** What GET /auth/account-status returns for a player with exactly these restrictions (mirrors account-status.controller.ts). */
function status(
  types: RestrictionType[],
  over: { selfExcluded?: boolean; regionPermitted?: boolean } = {},
): AccountStatus {
  const has = (t: RestrictionType) => types.includes(t);
  const selfExcluded = over.selfExcluded ?? false;
  const regionPermitted = over.regionPermitted ?? true;
  const gate: AccountStatus['gate'] = has('account_suspended')
    ? 'suspended'
    : selfExcluded
      ? 'self_excluded'
      : !regionPermitted
        ? 'region'
        : has('gaming_blocked') || has('deposits_blocked') || has('withdrawals_frozen')
          ? 'under_review'
          : 'ok';
  return {
    gate,
    onboarded: true,
    status: 'active',
    restrictions: types.map((type) => ({ type, since: '2026-11-27T10:00:00Z', reference: 'REV-2291C4' })),
    paused: {
      gaming: has('account_suspended') || has('gaming_blocked') || selfExcluded || !regionPermitted,
      deposits: has('account_suspended') || has('deposits_blocked') || selfExcluded || !regionPermitted,
      withdrawals: has('withdrawals_frozen'),
    },
    selfExclusion: {
      active: selfExcluded,
      startsAt: null,
      endsAt: null,
      kind: selfExcluded ? 'self_exclusion' : null,
    },
    region: { current: null, declared: null, permitted: regionPermitted },
    isDemo: true,
  };
}

const CREDITS = {
  currency: 'DEMO',
  label: 'DEMO credits',
  cashValue: false,
  isDemo: true,
  balance: '1000.00',
  startingBalance: '1000.00',
  fee: '0.00',
  reset: { to: '1000.00', cooldownMinutes: 60, lastResetAt: null, availableAt: '2026-11-27T10:00:00Z', available: true },
  session: {
    blockedReason: null,
    today: { net: '0.00' },
    currency: 'DEMO',
  },
  notice: 'DEMO credits have no cash value.',
} as unknown as DemoCreditsView;

const RG = {
  limits: [],
  selfExclusion: { active: false, duration: null, endsAt: null },
  exclusion: { active: false, kind: null, duration: null, startsAt: null, endsAt: null },
} as never;

/** Runs the real `useGameGate()` against a cache seeded with the given account status. */
function gateFor(acc: AccountStatus): GameGate {
  const qc = new QueryClient({
    defaultOptions: { queries: { retryOnMount: false, staleTime: Infinity, retry: false } },
  });
  qc.setQueryData(authKeys.accountStatus, acc);
  qc.setQueryData(gameKeys.credits, CREDITS);
  qc.setQueryData(rgKeys.state, RG);
  let gate: GameGate = 'loading';
  function Probe() {
    gate = useGameGate().gate;
    return null;
  }
  renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={MEMBER}>
        <Probe />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return gate;
}

describe('P3-Q18 · games gate only follows what the server blocks for gaming', () => {
  it('no restriction → ok (baseline: the harness reaches "ok")', () => {
    expect(gateFor(status([]))).toBe('ok');
  });

  it('withdrawals_frozen alone (account gate under_review, paused.gaming false) → games stay playable', () => {
    const acc = status(['withdrawals_frozen']);
    expect(acc.gate).toBe('under_review');
    expect(acc.paused.gaming).toBe(false);
    expect(gateFor(acc)).toBe('ok');
  });

  it('deposits_blocked alone (gate under_review) → games stay playable', () => {
    const acc = status(['deposits_blocked']);
    expect(acc.gate).toBe('under_review');
    expect(gateFor(acc)).toBe('ok');
  });

  it('withdrawals_frozen + deposits_blocked → games stay playable', () => {
    expect(gateFor(status(['withdrawals_frozen', 'deposits_blocked']))).toBe('ok');
  });

  it('gaming_blocked → blocked (the server refuses new bets)', () => {
    const acc = status(['gaming_blocked']);
    expect(acc.gate).toBe('under_review');
    expect(gateFor(acc)).toBe('blocked');
  });

  it('gaming_blocked together with a withdrawals freeze → still blocked', () => {
    expect(gateFor(status(['withdrawals_frozen', 'gaming_blocked']))).toBe('blocked');
  });

  it('account_suspended → blocked (also with a withdrawals freeze)', () => {
    expect(gateFor(status(['account_suspended']))).toBe('blocked');
    expect(gateFor(status(['account_suspended', 'withdrawals_frozen']))).toBe('blocked');
  });

  it('self-exclusion / cooling-off and region keep their own gates, even next to a freeze', () => {
    expect(gateFor(status(['withdrawals_frozen'], { selfExcluded: true }))).toBe('self_excluded');
    expect(gateFor(status(['withdrawals_frozen'], { regionPermitted: false }))).toBe('region');
  });
});

describe('accountBlocksGaming()', () => {
  it('is false without a status and for holds that do not touch gaming', () => {
    expect(accountBlocksGaming(undefined)).toBe(false);
    expect(accountBlocksGaming(status([]))).toBe(false);
    expect(accountBlocksGaming(status(['withdrawals_frozen']))).toBe(false);
    expect(accountBlocksGaming(status(['deposits_blocked']))).toBe(false);
  });

  it('is true for a suspension or a gaming block, and when the API says gaming is paused', () => {
    expect(accountBlocksGaming(status(['account_suspended']))).toBe(true);
    expect(accountBlocksGaming(status(['gaming_blocked']))).toBe(true);
    // Defence in depth: a gaming restriction row blocks even if `paused` were missing it.
    expect(
      accountBlocksGaming({
        ...status(['gaming_blocked']),
        paused: { gaming: false, deposits: false, withdrawals: false },
      }),
    ).toBe(true);
    // An unknown pause reason from a newer API still blocks (never silently allow).
    expect(
      accountBlocksGaming({ ...status([]), paused: { gaming: true, deposits: false, withdrawals: false } }),
    ).toBe(true);
  });
});

// Keep React in scope for the JSX runtime.
void React;
