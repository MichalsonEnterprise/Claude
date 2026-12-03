/**
 * Close-out pass 3 (web-money): P3-R27 — a player on a break keeps tracking a deposit already sent.
 *  - the deposit tracker says when a confirmed deposit is on hold (and why), never "Confirming" for ever; the DEMO
 *    control stops auto-advancing and offers one explicit re-check
 *  - a cached "restricted" decision never flashes the geo interstitial over `/wallet/deposit?ref=DP-…` before the
 *    query string is read
 *  - the RG break / self-exclusion screen no longer promises pending deposits are "withdrawable once confirmed" or
 *    that old-address transfers are "held for withdrawal"
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { gateView } from '@/components/compliance/compliance-gate';
import { geoGateWaitsForQuery, isGeoGated } from '@/components/compliance/routes';
import { ChangesCard, MoneyCard } from '@/components/rg-history/rg-breaks';
import { TooltipProvider } from '@/components/ui/tooltip';
import { PendingStep } from '@/components/wallet/deposit-flow';
import { InProgressCard } from '@/components/wallet/overview';
import { authKeys, type AccountStatus } from '@/lib/api/auth';
import { walletKeys, type DepositView, type WalletBalances } from '@/lib/api/wallet';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/wallet/deposit',
  useSearchParams: () => new URLSearchParams('ref=DP-77412'),
}));

const MEMBER: AuthContextValue = {
  mode: 'mock',
  status: 'member',
  user: { id: 'u1', handle: 'nova.k', displayName: null, initials: 'NK', isDemo: true } as never,
  signIn: () => undefined,
  signUp: () => undefined,
  signOut: () => Promise.resolve(),
  getAccessToken: () => Promise.resolve(null),
  openAuth: () => undefined,
};

function render(node: React.ReactNode, seed?: (qc: QueryClient) => void): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retryOnMount: false, staleTime: Infinity, retry: false } },
  });
  seed?.(qc);
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={MEMBER}>
        <TooltipProvider>{node}</TooltipProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

/** Visible text of server markup (tags stripped, entities decoded). */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

const DEPOSIT: DepositView = {
  id: 'd1',
  reference: 'DP-77412',
  network: 'arbitrum',
  status: 'confirming',
  amount: '25.00',
  txHash: null,
  toAddress: '0x0000000000000000000000000000000000000001',
  confirmations: { current: 20, required: 20 },
  detectedAt: new Date().toISOString(),
  creditedAt: null,
  isDemo: true,
  held: null,
};

const tracker = (deposit: DepositView) =>
  render(
    <PendingStep
      deposit={deposit}
      loading={false}
      error={null}
      preview={null}
      onNew={() => undefined}
    />,
  );

describe('P3-R27 the deposit tracker shows a hold', () => {
  it('a deposit on hold says so, with the reason; no "Confirming", no auto-advance', () => {
    const html = tracker({ ...DEPOSIT, held: 'deposits are blocked on this account' });
    const t = text(html);
    expect(t).toContain('Deposit on hold');
    expect(t).toContain('because deposits are blocked on this account');
    expect(t).toContain('On hold — not available for play');
    expect(t).toContain('Available once the hold ends');
    expect(t).toContain('DP-77412');
    expect(html).toContain('data-status="under_review"');
    expect(t).not.toContain('Confirming');
    expect(t).not.toContain('Deposit detected');
    // The DEMO control: more blocks do not lift a hold, so one explicit re-check replaces the polling controls.
    expect(t).toContain('Check the hold again');
    expect(t).not.toContain('Add 5 confirmations');
    expect(t).not.toContain('Auto-advance');
  });

  it('a break is not a hold for a DEMO deposit: the normal tracker and controls stay', () => {
    const t = text(tracker({ ...DEPOSIT, confirmations: { current: 8, required: 20 } }));
    expect(t).toContain('Deposit detected');
    expect(t).toContain('Confirming');
    expect(t).not.toContain('On hold');
    expect(t).toContain('Add 5 confirmations');
    expect(t).toContain('Auto-advance');
    expect(t).not.toContain('Check the hold again');
  });
});

describe('P3-R27 /wallet "In progress" says a deposit is on hold', () => {
  const balances: WalletBalances = {
    currency: 'USDT',
    available: '0.00',
    locked: '0.00',
    pending: '25.00',
    owed: '0.00',
    total: '25.00',
    breakdown: {
      lockedWithdrawals: '0.00',
      lockedEntries: '0.00',
      locked: [],
      pending: [],
      owed: [],
    },
  };
  const seed = (held: string | null) => (qc: QueryClient) => {
    qc.setQueryData(walletKeys.deposits(), {
      items: [{ ...DEPOSIT, held }],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    qc.setQueryData(walletKeys.withdrawals(), { items: [], total: 0, page: 1, pageSize: 20 });
  };

  it('a held deposit row names the hold and the reason', () => {
    const t = text(
      render(<InProgressCard balances={balances} />, seed('the account is suspended')),
    );
    expect(t).toContain('On hold · 20 / 20 confirmations');
    expect(t).toContain('Stays in Pending because the account is suspended.');
  });

  it('a deposit that is not on hold keeps the plain confirmations row', () => {
    const t = text(render(<InProgressCard balances={balances} />, seed(null)));
    expect(t).toContain('20 / 20 confirmations');
    expect(t).not.toContain('On hold');
  });
});

describe('P3-R27 no geo-interstitial flash over the deposit tracker', () => {
  const restricted = {
    geo: { status: 'success' as const, permitted: false },
    auth: 'member' as const,
    ageConfirmed: true,
    underAge: false,
  };

  it('a cached restricted decision holds /wallet/deposit until the query string is read', () => {
    const base = { ...restricted, pathname: '/wallet/deposit' };
    expect(gateView({ ...base, search: null })).toBe('hold');
    expect(gateView({ ...base, search: 'ref=DP-77412&step=pending' })).toBe('page');
    expect(gateView({ ...base, search: 'step=address' })).toBe('geo');
    expect(gateView({ ...base, search: '' })).toBe('geo');
    // Other gated pages do not depend on the query: the interstitial shows at once.
    expect(gateView({ ...restricted, pathname: '/games', search: null })).toBe('geo');
    expect(gateView({ ...restricted, pathname: '/pool', search: null })).toBe('geo');
  });

  it('only a deposit page with an unread query waits', () => {
    expect(geoGateWaitsForQuery('/wallet/deposit', null)).toBe(true);
    expect(geoGateWaitsForQuery('/wallet/deposit/', null)).toBe(true);
    expect(geoGateWaitsForQuery('/wallet/deposit', undefined)).toBe(false);
    expect(geoGateWaitsForQuery('/wallet/deposit', '')).toBe(false);
    expect(geoGateWaitsForQuery('/wallet/deposit?ref=DP-1', null)).toBe(false);
    expect(geoGateWaitsForQuery('/games', null)).toBe(false);
    expect(geoGateWaitsForQuery('/wallet/withdraw', null)).toBe(false);
    // The path-only decision (page loading, query unread) is unchanged.
    expect(isGeoGated('/wallet/deposit', null)).toBe(true);
  });
});

/**
 * P5-Q19b: the self-exclusion copy about withdrawals is composed from the account gate, so these two tests describe an
 * account WITHOUT a withdrawals hold (the gate answered "nothing paused"); the held / unknown wording is covered by
 * test/closeout-pass5-web-money.test.tsx. The assertions are unchanged.
 */
const noHold = (qc: QueryClient) =>
  qc.setQueryData(authKeys.accountStatus, {
    gate: 'ok',
    onboarded: true,
    status: 'active',
    restrictions: [],
    paused: { gaming: false, deposits: false, withdrawals: false },
    selfExclusion: { active: false, startsAt: null, endsAt: null, kind: null, reopen: null },
    region: { current: null, declared: null, permitted: true },
    isDemo: true,
  } satisfies AccountStatus);

describe('P3-R27 the self-exclusion screen is truthful about deposits', () => {
  it('pending deposits are "never played", not promised as withdrawable once confirmed', () => {
    const t = text(
      render(
        <MoneyCard
          title="What happens to your money"
          balances={{
            available: '120.00',
            locked: '0.00',
            pending: '25.00',
            owed: '0.00',
            total: '145.00',
          }}
        />,
        noHold,
      ),
    );
    expect(t).toContain('Pending deposits · never played');
    expect(t).not.toContain('withdrawable once confirmed');
    expect(t).toContain('Available balance · stays withdrawable');
  });

  it('old-address transfers are not "held for withdrawal"; DEMO and test-chain deposits are told apart', () => {
    const t = text(render(<ChangesCard />, noHold));
    expect(t).not.toContain('held for withdrawal');
    expect(t).toContain('Deposit addresses are hidden');
    expect(t).toContain('already confirming still finishes and can be withdrawn');
    expect(t).toContain('stays in Pending until the pause is lifted and is never played');
  });
});
