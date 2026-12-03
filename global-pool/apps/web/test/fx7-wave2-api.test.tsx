/**
 * verify3 truth#3 (fx7) with NEXT_PUBLIC_DATA_SOURCE=api: the homepage "Recent wins" strip and the activity table are the REAL
 * public feeds (the Winners Hall and the round history), not typed fixtures captioned as live. A player is named only when the
 * server says so (`hidden: true` → "Hidden player"; a masked name has no `@`), game wins are DEMO credits and Global Pool
 * prizes test USDT, and the caption says where the numbers come from. Modules are imported after the env is set
 * (DATA_SOURCE is read at import time).
 */
import type { WinRowView } from '@gp/shared/community';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as ActivityFeedModule from '@/lib/data/activity-feed';
import type * as ActivityModule from '@/components/home/activity';
import type * as HomeContextModule from '@/components/home/home-context';
import type * as QueriesModule from '@/lib/data/queries';
import type * as TypesModule from '@/lib/data/types';
import type { PoolRoundView } from '@/lib/api/pool';

let q: typeof QueriesModule;
let feed: typeof ActivityFeedModule;
let activity: typeof ActivityModule;
let ctx: typeof HomeContextModule;
let types: typeof TypesModule;

beforeAll(async () => {
  process.env.NEXT_PUBLIC_DATA_SOURCE = 'api';
  process.env.NEXT_PUBLIC_API_URL = 'http://api.test';
  q = await import('@/lib/data/queries');
  feed = await import('@/lib/data/activity-feed');
  activity = await import('@/components/home/activity');
  ctx = await import('@/components/home/home-context');
  types = await import('@/lib/data/types');
});
afterEach(() => vi.unstubAllGlobals());

const proof = { kind: 'commitment', label: 'x', href: null, verifiable: false, commitment: null, provider: null };
const gameWin = (id: string, name: string, hidden: boolean, over: Partial<WinRowView> = {}): WinRowView =>
  ({
    id,
    kind: 'game',
    game: { slug: 'orbit-rush', name: 'Orbit Rush' },
    player: { name, hidden },
    amount: '24.00',
    unit: 'DEMO',
    at: '2026-11-27T10:00:00Z',
    multiplier: '2.40',
    stake: '10.00',
    reference: 'D-1',
    pool: null,
    proof,
    isDemo: false,
    ...over,
  }) as WinRowView;
const poolWin = (id: string, name: string, hidden: boolean): WinRowView =>
  ({
    id,
    kind: 'pool',
    game: { slug: 'global-pool', name: 'Global Pool' },
    player: { name, hidden },
    amount: '86475.00',
    unit: 'USDT',
    at: '2026-11-27T10:00:00Z',
    multiplier: null,
    stake: null,
    reference: 'Round #1,247',
    pool: { roundNumber: 1247, place: 1, shareBps: 5000, poolAmount: '172950.00' },
    proof,
    isDemo: true,
  }) as WinRowView;

const winnersView = (rows: WinRowView[]) => ({
  serverTime: '2026-11-27T10:00:00Z',
  query: { scope: 'all', game: null, period: '7d', minPrize: '0', sort: 'newest' },
  from: null,
  total: rows.length,
  page: 1,
  pageSize: 12,
  rows,
});

const ROWS = [
  poolWin('pool-1247-1', '@orbit_77', false),
  gameWin('g1', 'n****k', false),
  gameWin('g2', 'Hidden player', true),
  gameWin('g3', '@nova.k', false),
];

function stubApi(routes: Record<string, unknown>) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL) => {
      const url = new URL(String(input));
      const key = `${url.pathname}${url.search}`;
      calls.push(key);
      if (!(key in routes)) return Promise.resolve(new Response('{}', { status: 404 }));
      return Promise.resolve(
        new Response(JSON.stringify(routes[key]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }),
  );
  return calls;
}

describe('the mappers keep the public-identity contract', () => {
  it('a hidden player has no name; a masked name stays masked; a handle is bare', () => {
    expect(feed.winnerToRecentWin(gameWin('a', 'Hidden player', true))).toMatchObject({
      handle: null,
      hidden: true,
      unit: 'DEMO',
      kind: 'game',
    });
    expect(feed.winnerToRecentWin(gameWin('b', 'n****k', false))).toMatchObject({ handle: 'n****k', hidden: false });
    expect(feed.winnerToRecentWin(gameWin('c', '@nova.k', false))).toMatchObject({ handle: 'nova.k' });
    expect(feed.winnerToRecentWin(poolWin('d', '@orbit_77', false))).toMatchObject({ kind: 'pool', unit: 'USDT' });
  });
  it('a game win is stake · multiplier · payout; a pool prize is pool · round and place · prize', () => {
    expect(feed.winnerToLiveBet(gameWin('a', '@nova.k', false))).toMatchObject({
      amount: '10.00',
      detail: '2.40×',
      result: { type: 'payout', amount: '24.00', win: true },
      unit: 'DEMO',
    });
    expect(feed.winnerToLiveBet(poolWin('d', '@orbit_77', false))).toMatchObject({
      amount: '172950.00',
      detail: 'Round #1,247 · 1st prize',
      result: { type: 'payout', amount: '86475.00', win: true },
      unit: 'USDT',
    });
  });
  it('the unit of a row: what it says, else test USDT for Global Pool and DEMO credits for a game', () => {
    expect(feed.feedUnit({ gameSlug: 'global-pool' })).toBe('USDT');
    expect(feed.feedUnit({ gameSlug: 'orbit-rush' })).toBe('DEMO');
    expect(feed.feedUnit({ gameSlug: 'orbit-rush', unit: 'USDT' })).toBe('USDT');
  });
  it('a round row names the first prize only when opted in; a cancelled round has no player at all', () => {
    const round = (over: Partial<PoolRoundView>): PoolRoundView =>
      ({
        id: 'r1',
        number: 1247,
        status: 'settled',
        entries: 17295,
        poolBalance: '172950.00',
        winners: [{ place: 1, tier: 'first', handle: 'orbit_77', hidden: false, entryId: null, entrySeq: null, amount: '86475.00' }],
        isDemo: true,
        ...over,
      }) as PoolRoundView;
    expect(feed.roundToLiveBet(round({}))).toMatchObject({
      handle: 'orbit_77',
      hidden: false,
      noPlayer: false,
      detail: 'Round #1,247 · 17,295 entries',
      result: { type: 'payout', amount: '86475.00' },
    });
    const hiddenFirst = round({
      winners: [{ place: 1, tier: 'first', handle: null, hidden: true, entryId: null, entrySeq: null, amount: '1.00' }],
    });
    expect(feed.roundToLiveBet(hiddenFirst)).toMatchObject({ handle: null, hidden: true, noPlayer: false });
    expect(feed.roundToLiveBet(round({ status: 'cancelled', winners: [] }))).toMatchObject({
      noPlayer: true,
      result: { type: 'status', status: 'cancelled', label: 'Cancelled · stakes refunded, fee kept' },
    });
  });
});

describe('the queries call the real public feeds in API mode', () => {
  it('recent wins → GET /community/winners (all scopes, last 7 days, 12 rows)', async () => {
    const calls = stubApi({ '/community/winners?scope=all&period=7d&pageSize=12': winnersView(ROWS) });
    const rows = await new QueryClient().fetchQuery(q.recentWinsQuery());
    expect(calls).toEqual(['/community/winners?scope=all&period=7d&pageSize=12']);
    expect(rows.map((r) => r.handle)).toEqual(['orbit_77', 'n****k', null, 'nova.k']);
  });
  it('latest / big / rounds tabs → winners, biggest pool prizes (30 days), and the round history', async () => {
    const calls = stubApi({
      '/community/winners?scope=all&period=7d&pageSize=10': winnersView(ROWS),
      '/community/winners?scope=pool&sort=win&period=30d&pageSize=10': winnersView([ROWS[0]!]),
      '/pool/rounds?pageSize=4&status=settled,cancelled': {
        items: [
          { id: 'r1', number: 1247, status: 'settled', entries: 5, poolBalance: '50.00', winners: [], isDemo: true },
        ],
        page: 1,
        pageSize: 4,
        total: 1,
        totalPages: 1,
      },
    });
    const qc = new QueryClient();
    const latest = await qc.fetchQuery(q.liveBetsQuery('latest', types.DEFAULT_SCENARIO));
    const big = await qc.fetchQuery(q.liveBetsQuery('big', types.DEFAULT_SCENARIO));
    const rounds = await qc.fetchQuery(q.liveBetsQuery('rounds', types.DEFAULT_SCENARIO));
    expect(latest).toHaveLength(4);
    expect(big).toHaveLength(1);
    expect(rounds[0]).toMatchObject({ gameSlug: 'global-pool', detail: 'Round #1,247 · 5 entries' });
    expect(calls).toHaveLength(3);
  });
});

describe('the section prints the real feed honestly', () => {
  async function renderSection() {
    stubApi({
      '/community/winners?scope=all&period=7d&pageSize=12': winnersView(ROWS),
      '/community/winners?scope=all&period=7d&pageSize=10': winnersView(ROWS),
    });
    const qc = new QueryClient();
    await Promise.all([
      qc.prefetchQuery(q.recentWinsQuery()),
      qc.prefetchQuery(q.liveBetsQuery('latest', types.DEFAULT_SCENARIO)),
    ]);
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <ctx.HomeViewProvider
          value={{
            viewer: 'member',
            restricted: false,
            countryName: 'Portugal',
            scenario: types.DEFAULT_SCENARIO,
            snapshot: undefined as never,
            demoNow: '2026-11-27T10:00:00Z',
            now: 0,
            myEntries: undefined,
            balance: undefined,
            signIn: () => undefined,
            signUp: () => undefined,
          }}
        >
          {React.createElement(activity.ActivitySection)}
        </ctx.HomeViewProvider>
      </QueryClientProvider>,
    );
  }

  it('says the numbers come from the Winners Hall (not "Live"), links it, and no longer calls them fixtures', async () => {
    const html = await renderSection();
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain('Settled results from the Winners Hall');
    expect(html).toContain('href="/winners"');
    expect(text).not.toContain('Example activity');
    expect(html).not.toContain('animate-live-pulse');
    expect(text).not.toMatch(/Live · showing/);
    expect(text).toContain('Latest wins');
    expect(text).toContain('settled wins of the last 7 days');
  });

  it('names players only through the public-player label; game wins are DEMO credits, pool prizes test USDT', async () => {
    const html = await renderSection();
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain('@orbit_77');
    expect(text).toContain('@nova.k');
    expect(text).toContain('n****k');
    expect(text).not.toContain('@n****k'); // a masked name never gets an "@"
    expect(text).toContain('Hidden player');
    expect(html).toContain(' DEMO credits</span>');
    expect(html).toContain(' USDT</span>');
    // the viewer is not tagged "You": the public feed carries no viewer flag and API mode never uses the mock persona
    expect(html).not.toMatch(/>You</);
  });
});
