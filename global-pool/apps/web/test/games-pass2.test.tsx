/**
 * Games close-out pass 2 (key "games"): guest sections never wait on member queries (G02), games use the shared ERR-05
 * regulatory states (G04), a roll in flight shows the pre-roll balance minus the locked stake (Q28). DEMO credits only.
 */
import { money } from '@gp/shared/money';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { RecentHands } from '@/components/games/blackjack/bj-parts';
import {
  BetHistory,
  GameNotice,
  RecentResults,
  RefusalNotice,
  SeedDisplay,
  lockStake,
  memberPhase,
  regulatoryOfGameError,
} from '@/components/games/kit';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { GameError } from '@/lib/api/games';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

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
const MEMBER: AuthContextValue = {
  ...GUEST,
  status: 'member',
  user: { id: 'u1', handle: 'nova.k', displayName: null, initials: 'NK', isDemo: true } as never,
};
const LOADING: AuthContextValue = { ...GUEST, status: 'loading' };

function render(node: React.ReactNode, auth: AuthContextValue): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <TooltipProvider>{node}</TooltipProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}
const skeletons = (html: string) => html.split('data-slot="skeleton"').length - 1;

describe('G02 · member-only game sections render the guest state without waiting on queries', () => {
  it('memberPhase(): a guest is never "loading" (a disabled query stays isPending for ever)', () => {
    expect(memberPhase('guest', true)).toBe('guest');
    expect(memberPhase('loading', false)).toBe('loading');
    expect(memberPhase('member', true)).toBe('loading');
    expect(memberPhase('member', false)).toBe('ready');
  });

  const sections: [string, React.ReactNode, RegExp][] = [
    [
      'BetHistory',
      <BetHistory
        key="h"
        slug="pool-dice"
        noun="roll"
        columns={[]}
        summary={() => ''}
        onVerify={() => undefined}
      />,
      /Sign in to see your rolls\./,
    ],
    [
      'RecentResults',
      <RecentResults key="r" slug="pool-dice" label={() => ''} />,
      /Sign in to see your results\./,
    ],
    ['SeedDisplay', <SeedDisplay key="s" slug="pool-dice" />, /Sign in to see your seed pair\./],
    [
      'RecentHands (Twenty-One)',
      <RecentHands key="bj" onVerify={() => undefined} />,
      /Sign in to see your hands\./,
    ],
  ];
  it.each(sections)('%s: guest → sign-in line, no skeleton', (_name, node, copy) => {
    const html = render(node, GUEST);
    expect(skeletons(html)).toBe(0);
    expect(html).toMatch(copy);
  });
  it.each(sections)(
    '%s: member / session loading → skeleton until the first fetch',
    (_name, node, copy) => {
      for (const auth of [MEMBER, LOADING]) {
        const html = render(node, auth);
        expect(skeletons(html)).toBeGreaterThan(0);
        expect(html).not.toMatch(copy);
      }
    },
  );
  it('SeedDisplay: a guest cannot open "Change seeds" (there is no seed pair to change)', () => {
    const html = render(<SeedDisplay slug="pool-dice" />, GUEST);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*Change seeds/s);
  });
});

describe('G04 · games kit notices use the shared ERR-05 regulatory states', () => {
  it('region: the compliance card (withdraw first, restricted countries, support) — no bypass hints', () => {
    const html = render(
      <GameNotice kind="region" gameName="Pool Dice" regionName="United States" withdrawals="clear" />,
      MEMBER,
    );
    expect(html).toContain('data-regulatory-state="region"');
    expect(html).toContain('GLOBAL POOL isn’t available in your region');
    // fx25 web#6: no licence is claimed — a DEMO build holds none for the country
    expect(html).toContain('this DEMO build holds none for United States');
    expect(html).not.toContain('ours doesn’t cover');
    expect(html.indexOf('Withdraw funds')).toBeLessThan(html.indexOf('Restricted countries'));
    expect(html).not.toMatch(/use a VPN to|try a VPN|change your location/i);
  });
  it('self-exclusion vs cooling-off break: the ERR-05 copy for each (withdrawals stay available)', () => {
    const until = '2026-12-05T10:00:00.000Z';
    const brk = render(
      <GameNotice
        kind="self_excluded"
        gameName="Pool Dice"
        exclusionKind="cooling_off"
        exclusionEndsAt={until}
        withdrawals="clear"
      />,
      MEMBER,
    );
    expect(brk).toContain('data-regulatory-state="cooling_off"');
    expect(brk).toContain('You’re on a break until 5 Dec 2026, 10:00 UTC');
    expect(brk).toContain('Withdraw your balance');
    const se = render(
      <GameNotice
        kind="self_excluded"
        gameName="Pool Dice"
        exclusionKind="self_exclusion"
        exclusionEndsAt={null}
        withdrawals="clear"
      />,
      MEMBER,
    );
    expect(se).toContain('data-regulatory-state="self_excluded"');
    expect(se).toContain('You’re self-excluded');
    expect(se).toContain('Permanently');
  });
  const err = (kind: GameError['kind'], details: Record<string, unknown> = {}): GameError => ({
    kind,
    message: 'Server says no',
    details,
    requestId: 'req-1',
  });
  it('refused bets: region / self-exclusion / REAL_MONEY_DISABLED map to the ERR-05 region / break / licence states', () => {
    expect(regulatoryOfGameError(err('region', { country: 'US' }))).toEqual({
      kind: 'region',
      ctx: { countryName: 'United States' },
    });
    expect(
      regulatoryOfGameError(err('self_excluded', { kind: 'cooling_off', endsAt: 'x' })),
    ).toEqual({
      kind: 'cooling_off',
      ctx: { endsAt: 'x' },
    });
    expect(regulatoryOfGameError(err('self_excluded'))?.kind).toBe('self_excluded');
    expect(regulatoryOfGameError(err('real_money'))).toEqual({
      kind: 'licence',
      ctx: { product: 'Real-money play' },
    });
    expect(regulatoryOfGameError(err('insufficient'))).toBeNull();
    const licence = render(
      <RefusalNotice error={err('real_money')} title="This roll wasn’t placed" />,
      MEMBER,
    );
    expect(licence).toContain('Real-money play isn’t offered in your jurisdiction');
    expect(licence).not.toContain('This roll wasn’t placed');
    const other = render(
      <RefusalNotice
        error={err('invalid')}
        title="This roll wasn’t placed"
        note="Nothing has been charged."
      />,
      MEMBER,
    );
    expect(other).toContain('This roll wasn’t placed');
    expect(other).toContain('Server says no · ref req-1 Nothing has been charged.');
  });
});

describe('Q28 · a roll in flight shows the pre-roll balance minus the locked stake', () => {
  const credits = { balance: '1000.00', currency: 'DEMO' as const };
  it('locks the stake from the pre-roll balance (decimal strings, never floats)', () => {
    expect(money(lockStake(credits, '10.00')!.balance).eq('990.00')).toBe(true);
    expect(lockStake(credits, '10.00')!.currency).toBe('DEMO');
    expect(money(lockStake(credits, '0.10')!.balance).eq('999.90')).toBe(true);
  });
  it('a previous roll whose reveal never finished is the base', () => {
    expect(money(lockStake(credits, '10.00', '1009.60')!.balance).eq('999.60')).toBe(true);
  });
  it('no stake or no credits yet → nothing to lock', () => {
    expect(lockStake(credits, null)).toBe(credits);
    expect(lockStake(undefined, '10.00')).toBeUndefined();
  });
});
