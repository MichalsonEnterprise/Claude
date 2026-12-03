/**
 * Public identity on the Global Pool and Orbit Rush surfaces (verify2 privacy#0 — web half of the API's "Public identity"
 * contract): a player is named only when the SERVER says so (`hidden: false`, a bare name that is either a handle `nova.k`
 * or a masked name `n****k`). A hidden row prints "Hidden player" with no `@`, no link and a neutral avatar; a masked name
 * gets no `@` and no initials derived from the stars; "You" follows the server's `mine` flag (or the page's own entry ids).
 * Tests fail on the old rendering (`@${handle}` / `Hidden` / `@null`).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/pool',
  useSearchParams: () => new URLSearchParams(),
}));

import { LiveBetsPanel } from '@/components/games/crash/crash-parts';
import { RecentEntries } from '@/components/pool/pool-hub';
import {
  HIDDEN_PLAYER,
  crashPlayerRef,
  isHiddenPlayer,
  isMaskedName,
  publicPlayerCsv,
  publicPlayerInitials,
  publicPlayerLabel,
} from '@/components/pool/public-player';
import { WinnersTable } from '@/components/pool/round-page';
import type { PoolFeedItem, PoolRoundView } from '@/lib/api/pool';
import { poolKeys } from '@/components/pool/use-pool';
import type { CrashLiveBet } from '@/lib/api/orbit-rush';

describe('public player helpers', () => {
  it('a hidden player is "Hidden player" — never a handle, never an @, never a guess', () => {
    expect(publicPlayerLabel({ handle: null, hidden: true })).toBe(HIDDEN_PLAYER);
    expect(publicPlayerLabel({ handle: null })).toBe(HIDDEN_PLAYER);
    // the server flag wins even if a name slipped into the row
    expect(publicPlayerLabel({ handle: 'nova.k', hidden: true })).toBe(HIDDEN_PLAYER);
    expect(isHiddenPlayer({ handle: 'nova.k', hidden: false })).toBe(false);
    expect(publicPlayerInitials({ handle: null, hidden: true })).toBe('–');
    expect(publicPlayerCsv({ handle: null, hidden: true })).toBe('');
  });

  it('a handle is printed with "@", a masked name without it', () => {
    expect(publicPlayerLabel({ handle: 'nova.k', hidden: false })).toBe('@nova.k');
    expect(publicPlayerLabel({ handle: 'n****k', hidden: false })).toBe('n****k');
    expect(isMaskedName('n****k')).toBe(true);
    expect(isMaskedName('nova.k')).toBe(false);
  });

  it('initials come from a handle, but a masked name only gives its first letter (the stars carry nothing)', () => {
    expect(publicPlayerInitials({ handle: 'mira.sol', hidden: false })).toBe('MS');
    expect(publicPlayerInitials({ handle: 'n****k', hidden: false })).toBe('N');
    expect(publicPlayerCsv({ handle: 'n****k', hidden: false })).toBe('n****k');
    expect(publicPlayerCsv({ handle: '@nova.k', hidden: false })).toBe('nova.k');
  });

  it('Orbit Rush rows carry the label in `player`: "Hidden player", "@handle" and "n****k" map onto the same rules', () => {
    expect(isHiddenPlayer(crashPlayerRef({ player: 'Hidden player', hidden: true }))).toBe(true);
    expect(isHiddenPlayer(crashPlayerRef({ player: 'Hidden player' }))).toBe(true);
    expect(publicPlayerLabel(crashPlayerRef({ player: '@nova.k', hidden: false }))).toBe('@nova.k');
    expect(publicPlayerLabel(crashPlayerRef({ player: 'n****k', hidden: false }))).toBe('n****k');
  });
});

// ── Global Pool round winners ──────────────────────────────────────────────────────────────────

const round = (winners: PoolRoundView['winners']): PoolRoundView =>
  ({
    id: 'r-1247',
    number: 1247,
    numberLabel: '#1,247',
    status: 'settled',
    statusLabel: 'Settled',
    opensAt: '2026-11-28T08:00:00.000Z',
    openedAt: '2026-11-28T08:00:00.000Z',
    closesAt: '2026-11-28T20:00:00.000Z',
    closedAt: '2026-11-28T20:00:00.000Z',
    entryPrice: '10.00',
    platformFeePerEntry: '0.05',
    participants: 12,
    entries: 40,
    poolBalance: '400.00',
    platformFees: '2.00',
    thresholds: { minParticipants: 10, minPool: '100.00', met: true },
    prizeDistribution: [],
    draw: null,
    winners,
    cancellation: null,
    settledAt: '2026-11-28T20:05:00.000Z',
    isDemo: true,
  });

const winner = (
  place: number,
  over: Partial<PoolRoundView['winners'][number]> = {},
): PoolRoundView['winners'][number] => ({
  place,
  tier: place === 1 ? 'first' : place === 2 ? 'second' : 'third',
  handle: null,
  hidden: true,
  entryId: `E-1247-0000${place}`,
  entrySeq: place,
  amount: '100.00',
  ...over,
});

const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });

describe('round page winners table (GP-07)', () => {
  const html = renderToStaticMarkup(
    <WinnersTable
      highlight={[]}
      round={round([
        winner(1, { handle: 'nova.k', hidden: false }),
        winner(2, { handle: 'n****k', hidden: false }),
        winner(3),
        winner(4, { mine: true }),
      ])}
    />,
  );
  it('names an opted-in player with @ for a handle and without @ for a masked name', () => {
    expect(html).toContain('>@nova.k<');
    expect(html).toContain('>n****k<');
    expect(html).not.toContain('@n****k');
  });
  it('a hidden winner prints "Hidden player": no @, no "null", no link, a neutral avatar (not initials)', () => {
    expect(html).toContain('>Hidden player<');
    expect(html).not.toMatch(/@null|@undefined|>Hidden<|@hidden/i);
    expect(html.match(/data-testid="winner-player" data-hidden="true"/g)).toHaveLength(2);
    // no link around any winner name
    expect(html).not.toMatch(/<a[^>]*>[^<]*(Hidden player|nova\.k)/);
  });
  it('"You" follows the server flag even for a hidden row (and the page\'s own entry ids)', () => {
    const rows = html.split('<tr').filter((r) => r.includes('E-1247-00004'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('You');
    const byIds = renderToStaticMarkup(
      <WinnersTable highlight={['E-1247-00003']} round={round([winner(3)])} />,
    );
    expect(byIds).toContain('You');
    expect(renderToStaticMarkup(<WinnersTable highlight={[]} round={round([winner(3)])} />)).not.toContain(
      'You</',
    );
  });
});

// ── the live feed ──────────────────────────────────────────────────────────────────────────────

describe('hub live feed (GP-02)', () => {
  const feed: PoolFeedItem[] = [
    { id: 'f1', handle: 'nova.k', hidden: false, entries: 3, amount: '30.00', at: '2026-11-28T10:00:00.000Z', isDemo: true },
    { id: 'f2', handle: 'n****k', hidden: false, entries: 2, amount: '20.00', at: '2026-11-28T10:01:00.000Z', isDemo: true },
    { id: 'f3', handle: null, hidden: true, entries: 1, amount: '10.00', at: '2026-11-28T10:02:00.000Z', isDemo: true },
    { id: 'f4', handle: null, hidden: true, mine: true, entries: 5, amount: '50.00', at: '2026-11-28T10:03:00.000Z', isDemo: true },
  ];
  const client = qc();
  client.setQueryData(poolKeys.feed(1247), feed);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <RecentEntries round={round([])} now={Date.parse('2026-11-28T10:05:00.000Z')} live="off" />
    </QueryClientProvider>,
  );
  it('prints each buyer by the contract and never "@null"', () => {
    expect(html).toContain('>@nova.k<');
    expect(html).toContain('n****k');
    expect(html).not.toContain('@n****k');
    expect(html.match(/Hidden player/g)!.length).toBeGreaterThanOrEqual(2);
    expect(html).not.toMatch(/@null|>Hidden</);
  });
  it('marks the viewer\'s own purchase from the server flag, hidden or not', () => {
    expect(html).toMatch(/Hidden player\s*\(you\)/);
    expect(html.match(/\(you\)/g)).toHaveLength(1);
  });
});

// ── Orbit Rush live bets ───────────────────────────────────────────────────────────────────────

describe('Orbit Rush live bets (CR-01)', () => {
  const bet = (id: string, player: string, over: Partial<CrashLiveBet> = {}): CrashLiveBet => ({
    id,
    ref: `OR-${id}`,
    player,
    stake: '10.00',
    autoCashOut: null,
    status: 'active',
    cashOutMultiplier: null,
    payout: '0.00',
    cashOutKind: null,
    currency: 'DEMO',
    ...over,
  });
  const html = renderToStaticMarkup(
    <LiveBetsPanel
      bets={[
        bet('1', '@nova.k', { hidden: false }),
        bet('2', 'n****k', { hidden: false }),
        bet('3', 'Hidden player', { hidden: true }),
        bet('4', 'Hidden player', { hidden: true, mine: true }),
      ]}
      link="live"
      myBetId={null}
      myLabel="You"
      loading={false}
      roundRef="#12"
      footer={null}
      phase="running"
    />,
  );
  it('"Hidden player" gets a neutral avatar, a masked name has no @ and one initial', () => {
    expect(html.match(/data-testid="live-bet-player" data-hidden="true"/g)).toHaveLength(2);
    expect(html).toContain('>@nova.k<');
    expect(html).toContain('>n****k<');
    expect(html).not.toContain('@n****k');
    expect(html).not.toMatch(/>HI<|@Hidden/);
  });
  it('the server\'s own-bet flag on a snapshot row highlights it as "you", with no local bet id', () => {
    expect(html.match(/data-testid="my-live-bet"/g)).toHaveLength(1);
    expect(html).toContain('(you)');
  });
});
