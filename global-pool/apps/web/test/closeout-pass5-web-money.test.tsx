/**
 * Close-out pass 5 (web-money):
 *  - P5-Q19b  every "withdrawals stay open / you can still withdraw / withdrawable now" sentence of the wallet, Global
 *             Pool and responsible-gaming screens is composed from the account gate: the held-deposit alert of
 *             `/wallet/deposit?ref=…`, the break / self-exclusion screens, the RG hub and limit pages, the wallet
 *             overview labels. A withdrawals hold (`paused.withdrawals`) says "on hold"; a member whose account status
 *             has not answered gets NO availability claim; a guest / an account without a hold keeps the product wording.
 *  - P5-DEP2  the self-exclusion "What happens to your money" card says "Available after onboarding" for a member who
 *             still has to onboard (its balances query is off) instead of an endless skeleton.
 * UI wiring against a real API is covered by e2e/web-money-pass5.spec.ts.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { LimitRulesCard } from '@/components/rg-history/rg-common';
import {
  breakStartedNote,
  ChangesCard,
  exclusionEffects,
  exclusionStartedNote,
  MoneyCard,
  RgCoolingOff,
  RgSelfExclusion,
} from '@/components/rg-history/rg-breaks';
import { RgHub } from '@/components/rg-history/rg-hub';
import {
  RgDepositLimits,
  RgParticipationLimits,
  RgTimeLimits,
} from '@/components/rg-history/rg-limits';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  byWithdrawals,
  useWithdrawalsState,
  withdrawalsStateOf,
  type WithdrawalsState,
} from '@/components/wallet/account-pause';
import { BalanceBreakdown, composition } from '@/components/wallet/balance-breakdown';
import { PendingStep } from '@/components/wallet/deposit-flow';
import { authKeys, type AccountStatus, type MeProfile } from '@/lib/api/auth';
import { rgKeys } from '@/lib/api/rg-history';
import type { WalletBalances, DepositView } from '@/lib/api/wallet';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';
import type { RgStateView } from '@gp/shared/schemas';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/responsible-gaming',
  useSearchParams: () => new URLSearchParams('ref=DP-77412'),
}));

// ── fixtures ─────────────────────────────────────────────────────────────────────────────────

const statusOf = (over: Partial<AccountStatus> = {}): AccountStatus => ({
  gate: 'ok',
  onboarded: true,
  status: 'active',
  restrictions: [],
  paused: { gaming: false, deposits: false, withdrawals: false },
  selfExclusion: { active: false, startsAt: null, endsAt: null, kind: null, reopen: null },
  region: { current: null, declared: null, permitted: true },
  isDemo: true,
  ...over,
});
const FROZEN = {
  type: 'withdrawals_frozen',
  since: '2026-11-28T09:00:00.000Z',
  reference: 'FRZ-1A2B3C',
} as const;
/** deposits_blocked + withdrawals_frozen: the combination the P5-Q19b skeptic reproduced end to end. */
const HELD = statusOf({
  gate: 'under_review',
  restrictions: [
    { type: 'deposits_blocked', since: '2026-11-28T09:00:00.000Z', reference: 'REV-9Z8Y7X' },
    FROZEN,
  ],
  paused: { gaming: false, deposits: true, withdrawals: true },
});
const OPEN = statusOf();

const GATES: Record<WithdrawalsState, AccountStatus | null> = {
  open: OPEN,
  held: HELD,
  unknown: null,
};

const GUEST: AuthContextValue = {
  mode: 'mock',
  status: 'guest',
  user: null,
  signIn: () => undefined,
  signUp: () => undefined,
  signOut: () => Promise.resolve(),
  getAccessToken: () => Promise.resolve(null),
  openAuth: () => undefined,
};
const MEMBER: AuthContextValue = { ...GUEST, status: 'member' };
const NOT_ONBOARDED: AuthContextValue = {
  ...MEMBER,
  profile: { onboardingRequired: true } as MeProfile,
  syncing: false,
};

function render(
  node: React.ReactNode,
  opts: {
    gate?: AccountStatus | null;
    auth?: AuthContextValue;
    seed?: (qc: QueryClient) => void;
  } = {},
): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retryOnMount: false, staleTime: Infinity, retry: false } },
  });
  if (opts.gate) qc.setQueryData(authKeys.accountStatus, opts.gate);
  opts.seed?.(qc);
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={opts.auth ?? MEMBER}>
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

/**
 * Sentences that say withdrawals are open / available / possible. A sentence is a claim when it talks about
 * withdrawing AND says it stays open, can still happen or is withdrawable — unless the same sentence says it is on hold.
 */
const CLAIM =
  /(stay|stays|remain|remains|keep|keeps)\s+(open|available|withdrawable)|can still|can be withdrawn|can only be withdrawn|never blocked|withdrawable|available to withdraw|withdraw your available balance|and withdraw\b|to withdraw\b/i;
function withdrawalsClaims(markup: string): string[] {
  return text(markup)
    .split(/(?<=[.!?;])\s+/)
    .filter((s) => /withdraw/i.test(s) && CLAIM.test(s) && !/on hold/i.test(s));
}

// ── helpers ──────────────────────────────────────────────────────────────────────────────────

describe('P5-Q19b the withdrawals state is read from the account gate', () => {
  it('held only when paused.withdrawals; unknown while the status is missing', () => {
    expect(withdrawalsStateOf(undefined)).toBe('unknown');
    expect(withdrawalsStateOf(null)).toBe('unknown');
    expect(withdrawalsStateOf(OPEN)).toBe('open');
    expect(withdrawalsStateOf(HELD)).toBe('held');
    // A deposits block / suspension WITHOUT the freeze does not hold withdrawals (API policy).
    expect(
      withdrawalsStateOf(
        statusOf({
          restrictions: [
            { type: 'account_suspended', since: '2026-11-28T09:00:00.000Z', reference: 'S-1' },
          ],
          paused: { gaming: true, deposits: true, withdrawals: false },
        }),
      ),
    ).toBe('open');
  });

  it('byWithdrawals needs all three variants', () => {
    const copy = { open: 'o', held: 'h', unknown: 'u' };
    expect(byWithdrawals('open', copy)).toBe('o');
    expect(byWithdrawals('held', copy)).toBe('h');
    expect(byWithdrawals('unknown', copy)).toBe('u');
  });

  function Probe() {
    return <span data-state={useWithdrawalsState()} />;
  }
  const stateOf = (html: string) => /data-state="(\w+)"/.exec(html)?.[1];
  it('guest = open (no account to hold); member follows the gate; member without an answer = unknown', () => {
    expect(stateOf(render(<Probe />, { auth: GUEST }))).toBe('open');
    expect(stateOf(render(<Probe />, { gate: OPEN }))).toBe('open');
    expect(stateOf(render(<Probe />, { gate: HELD }))).toBe('held');
    expect(stateOf(render(<Probe />))).toBe('unknown');
  });
});

// ── the held-deposit alert (the reproduced path) ─────────────────────────────────────────────

const DEPOSIT: DepositView = {
  id: 'd1',
  reference: 'DP-77412',
  network: 'arbitrum',
  status: 'confirming',
  amount: '25.00',
  txHash: null,
  toAddress: '0x0000000000000000000000000000000000000001',
  confirmations: { current: 100, required: 100 },
  detectedAt: new Date().toISOString(),
  creditedAt: null,
  isDemo: true,
  held: 'deposits are blocked on this account',
};
const tracker = (opts: Parameters<typeof render>[1]) =>
  render(
    <PendingStep
      deposit={DEPOSIT}
      loading={false}
      error={null}
      preview={null}
      onNew={() => undefined}
    />,
    opts,
  );

describe('P5-Q19b the held-deposit alert on /wallet/deposit?ref=…', () => {
  it('deposits_blocked + withdrawals_frozen: says withdrawals are on hold, never "stay open"', () => {
    const html = tracker({ gate: HELD });
    const t = text(html);
    expect(t).toContain('On hold — not available for play');
    expect(t).toContain('because deposits are blocked on this account');
    expect(t).toContain(
      'Your balance is safe and your history stays visible, but withdrawals are on hold too while we review your account.',
    );
    expect(t).not.toMatch(/withdrawals and history stay open/i);
    expect(withdrawalsClaims(html)).toEqual([]);
    expect(t).toContain('Quote reference DP-77412');
  });

  it('a held deposit WITHOUT a withdrawals hold keeps the original reassurance', () => {
    const t = text(tracker({ gate: OPEN }));
    expect(t).toContain('Your balance is safe, and withdrawals and history stay open.');
    expect(t).not.toContain('on hold too');
  });

  it('account status not answered yet: no availability claim either way', () => {
    const html = tracker({});
    const t = text(html);
    expect(t).toContain('Your balance is safe and your history stays visible.');
    expect(t).not.toMatch(/withdrawals and history stay open/i);
    expect(t).not.toContain('on hold too');
    expect(withdrawalsClaims(html)).toEqual([]);
  });

  it('a deposit that is NOT held shows no hold alert at all', () => {
    const html = render(
      <PendingStep
        deposit={{ ...DEPOSIT, held: null, confirmations: { current: 8, required: 100 } }}
        loading={false}
        error={null}
        preview={null}
        onNew={() => undefined}
      />,
      { gate: HELD },
    );
    expect(text(html)).not.toContain('On hold — not available for play');
  });
});

// ── the sweep: every page that used to promise withdrawals ───────────────────────────────────

const BASE_RG: RgStateView = {
  limits: [],
  selfExclusion: { active: false, duration: null, endsAt: null },
  exclusion: { active: false, kind: null, duration: null, startsAt: null, endsAt: null },
  realityCheckMinutes: 60,
  settings: {
    realityCheckMinutes: 60,
    realityCheckPause: true,
    realityCheckPush: false,
    sessionLimit: { minutes: null, pending: null },
    quietHours: { enabled: false, start: '23:00', end: '07:00', pendingOffAt: null },
  },
  session: {
    startedAt: null,
    durationSeconds: 0,
    lastActivityAt: null,
    playedTodaySeconds: 0,
    sessionsToday: 0,
    netSession: '0.00',
    netToday: '0.00',
    realityCheck: { intervalMinutes: 60, nextAt: null, due: false },
    blockedReason: null,
  },
  twoFactorEnabled: false,
};
const ON_BREAK: RgStateView = {
  ...BASE_RG,
  selfExclusion: { active: true, duration: '24h', endsAt: '2026-12-01T10:00:00.000Z' },
  exclusion: {
    active: true,
    kind: 'cooling_off',
    duration: '24h',
    startsAt: '2026-11-30T10:00:00.000Z',
    endsAt: '2026-12-01T10:00:00.000Z',
  },
};
const EXCLUDED: RgStateView = {
  ...BASE_RG,
  selfExclusion: { active: true, duration: '6m', endsAt: '2027-05-30T10:00:00.000Z' },
  exclusion: {
    active: true,
    kind: 'self_exclusion',
    duration: '6m',
    startsAt: '2026-11-30T10:00:00.000Z',
    endsAt: '2027-05-30T10:00:00.000Z',
  },
};
const withRg = (rg: RgStateView) => (qc: QueryClient) => qc.setQueryData(rgKeys.state, rg);

const BALANCES: WalletBalances = {
  currency: 'USDT',
  available: '120.00',
  locked: '0.00',
  pending: '25.00',
  owed: '0.00',
  total: '145.00',
  breakdown: {
    lockedWithdrawals: '0.00',
    lockedEntries: '0.00',
    locked: [],
    pending: [],
    owed: [],
  },
};

const SURFACES: { name: string; node: () => React.ReactNode; rg?: RgStateView }[] = [
  { name: 'RG hub', node: () => <RgHub />, rg: BASE_RG },
  { name: 'cooling-off (no break)', node: () => <RgCoolingOff />, rg: BASE_RG },
  { name: 'cooling-off (break on)', node: () => <RgCoolingOff />, rg: ON_BREAK },
  { name: 'self-exclusion (steps)', node: () => <RgSelfExclusion />, rg: BASE_RG },
  { name: 'self-exclusion (active)', node: () => <RgSelfExclusion />, rg: EXCLUDED },
  { name: 'deposit limits', node: () => <RgDepositLimits />, rg: BASE_RG },
  { name: 'participation limits', node: () => <RgParticipationLimits />, rg: BASE_RG },
  { name: 'time limits', node: () => <RgTimeLimits />, rg: BASE_RG },
  { name: 'limit rules card', node: () => <LimitRulesCard /> },
  { name: 'self-exclusion changes card', node: () => <ChangesCard /> },
  {
    name: 'self-exclusion money card',
    node: () => <MoneyCard title="What happens to your money" balances={BALANCES} />,
  },
  {
    name: 'wallet balance breakdown',
    node: () => <BalanceBreakdown balances={BALANCES} />,
  },
];

describe('P5-Q19b no rendered page promises withdrawals while a hold applies or the status is unknown', () => {
  for (const s of SURFACES) {
    const run = (state: WithdrawalsState) =>
      render(s.node(), {
        gate: GATES[state],
        seed: s.rg ? withRg(s.rg) : undefined,
      });

    it(`${s.name}: withdrawals frozen → no "stay open / can still withdraw / withdrawable" claim`, () => {
      expect(withdrawalsClaims(run('held'))).toEqual([]);
    });

    it(`${s.name}: account status unknown → no availability claim`, () => {
      expect(withdrawalsClaims(run('unknown'))).toEqual([]);
    });

    it(`${s.name}: no hold → renders (the claim wording is only for accounts without a hold)`, () => {
      const html = run('open');
      expect(text(html).length).toBeGreaterThan(40);
    });
  }

  it('control: the claim detector finds the original wording on an account without a hold', () => {
    // If these stop matching, the "no claim" assertions above would pass vacuously.
    const open = (name: string) => {
      const s = SURFACES.find((x) => x.name === name)!;
      return withdrawalsClaims(
        render(s.node(), { gate: OPEN, seed: s.rg ? withRg(s.rg) : undefined }),
      );
    };
    expect(open('cooling-off (break on)').length).toBeGreaterThan(0);
    expect(open('RG hub').length).toBeGreaterThan(0);
    expect(open('limit rules card').length).toBeGreaterThan(0);
    expect(open('time limits').length).toBeGreaterThan(0);
    expect(open('self-exclusion money card').length).toBeGreaterThan(0);
  });

  it('a guest keeps the product wording on the public RG pages (no account to hold)', () => {
    const t = text(render(<LimitRulesCard />, { auth: GUEST }));
    expect(t).toContain('Withdrawals, history and support stay available throughout.');
  });

  it('a break on a frozen account says what is true: history/support open, withdrawals on hold', () => {
    const t = text(render(<RgCoolingOff />, { gate: HELD, seed: withRg(ON_BREAK) }));
    expect(t).toContain(
      'History and support stay open; withdrawals are on hold while we review your account.',
    );
    expect(t).toContain('Available balance');
    expect(t).not.toContain('Available to withdraw');
  });

  it('the wallet balance help says "withdrawable now" only without a hold', () => {
    expect(composition(BALANCES, 'available')).toBe('Usable for entries and withdrawable now');
    expect(composition(BALANCES, 'available', 'held')).toMatch(/on hold/);
    expect(composition(BALANCES, 'available', 'held')).not.toMatch(/withdrawable/);
    expect(composition(BALANCES, 'available', 'unknown')).toBe('Usable for entries');
  });
});

describe('P5-Q19b the self-exclusion steps and the toasts after a break / self-exclusion', () => {
  const states: WithdrawalsState[] = ['open', 'held', 'unknown'];
  const claims = (t: string) =>
    t
      .split(/(?<=[.!?;])\s+/)
      .filter((x) => /withdraw/i.test(x) && CLAIM.test(x) && !/on hold/i.test(x));

  it('step 2 "What changes": a promise only without a hold, "on hold" with one, silent while unknown', () => {
    const rows = (w: WithdrawalsState) =>
      exclusionEffects(w, '1 Jun 2027')
        .map(([t, b]) => `${t}. ${b}`)
        .join(' ');
    expect(rows('open')).toContain('Withdraw your available balance at any time.');
    expect(rows('open')).toContain('credited and withdrawable');
    expect(rows('held')).toContain('Withdrawals are on hold while we review your account');
    expect(claims(rows('held'))).toEqual([]);
    expect(claims(rows('unknown'))).toEqual([]);
    expect(rows('unknown')).not.toMatch(/withdraw/i);
    // the rows that do not touch money are the same in every state
    for (const w of states) {
      expect(rows(w)).toContain('It ends 1 Jun 2027; reopening needs your request.');
      expect(rows(w)).toContain('Deposit addresses are hidden for the whole period.');
    }
  });

  it('the "started" toasts never promise withdrawals next to a hold or an unread status', () => {
    expect(breakStartedNote('open')).toBe('Withdrawals stay open.');
    expect(exclusionStartedNote('open')).toBe('Your balance stays withdrawable.');
    for (const w of ['held', 'unknown'] as const) {
      expect(claims(breakStartedNote(w))).toEqual([]);
      expect(claims(exclusionStartedNote(w))).toEqual([]);
    }
    expect(breakStartedNote('held')).toMatch(/on hold/);
    expect(exclusionStartedNote('held')).toMatch(/on hold/);
  });
});

// ── P5-DEP2 ──────────────────────────────────────────────────────────────────────────────────

describe('P5-DEP2 the self-exclusion "What happens to your money" card for a never-onboarded member', () => {
  const card = (
    opts: Parameters<typeof render>[1],
    balances?: React.ComponentProps<typeof MoneyCard>['balances'],
  ) => render(<MoneyCard title="What happens to your money" balances={balances} />, opts);

  it('says "Available after onboarding" instead of an endless skeleton', () => {
    const html = card({ auth: NOT_ONBOARDED });
    const t = text(html);
    expect(t).toContain('What happens to your money');
    expect(t).toContain('Available after onboarding');
    expect(html).not.toMatch(/animate-pulse|data-slot="skeleton"|aria-busy/);
  });

  it('an onboarded member still waiting for the balances sees the skeleton, not the note', () => {
    const onboarded: AuthContextValue = {
      ...MEMBER,
      profile: { onboardingRequired: false } as MeProfile,
      syncing: false,
    };
    const html = card({ auth: onboarded });
    expect(text(html)).not.toContain('Available after onboarding');
    expect(html).toMatch(/animate-pulse|skeleton/i);
  });

  it('the profile still loading is "loading" (skeleton), not "onboarding"', () => {
    const html = card({ auth: { ...MEMBER, syncing: true } });
    expect(text(html)).not.toContain('Available after onboarding');
  });

  it('with balances the card lists them (the note never replaces real data)', () => {
    const t = text(
      card(
        { auth: NOT_ONBOARDED, gate: OPEN },
        { available: '120.00', locked: '0.00', pending: '0.00', owed: '0.00', total: '120.00' },
      ),
    );
    expect(t).toContain('120.00 USDT');
    expect(t).not.toContain('Available after onboarding');
  });
});
