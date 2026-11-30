/**
 * Games close-out pass 6 (key "games"):
 *  P6-ORBR  Orbit Rush: the error state's "Try again" must re-fetch the live state when the socket is connected but
 *           silent and REST failed. It called `CrashLiveClient.retryNow()`, which returns early for a connected socket,
 *           so the button did nothing even after REST recovered. It now calls `refresh()` (REST re-fetch while the socket
 *           is up, `retryNow()` for a dropped one).
 * DEMO credits only.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  /** The client the mocked `useCrashLive()` hands to the page. */
  client: null as null | { getSnapshot(): unknown },
  /** The `onRetry` the page passed to the error state it rendered (captured by the ErrorState stub). */
  onRetry: null as null | (() => unknown),
}));

vi.mock('@/lib/hooks/use-media-query', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useMediaQuery: () => true,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/games/orbit-rush',
  useSearchParams: () => new URLSearchParams(),
}));
// the page reads its live state through this hook: serve a real client's snapshot (the test drives the client)
vi.mock('@/components/games/crash/use-crash-live', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useCrashLive: () => ({ live: h.client!.getSnapshot(), client: h.client }),
}));
// capture the retry handler the page wires into its error state (the real button just calls it)
vi.mock('@/components/ui/error-state', async () => {
  const react = await import('react');
  return {
    ErrorState: (p: { onRetry?: () => unknown }) => {
      h.onRetry = p.onRetry ?? null;
      return react.createElement('div', { 'data-testid': 'error-state-stub' });
    },
  };
});

import { CrashGame } from '@/components/games/crash/crash-game';
import { CrashLiveClient } from '@/components/games/crash/live-client';
import { liveStage } from '@/components/games/crash/live-wait';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ApiRequestError } from '@/lib/api/client';
import { orbitRushApi, type CrashSnapshot } from '@/lib/api/orbit-rush';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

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

function renderPage(): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } },
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={MEMBER}>
        <TooltipProvider>
          <CrashGame />
        </TooltipProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

// ── fixtures ──────────────────────────────────────────────────────────────────────────────────

const snap = (round: unknown): CrashSnapshot =>
  ({
    round,
    multiplier: '1.00',
    elapsedMs: 0,
    bets: [],
    history: [],
    rules: { bettingMs: 10_000 },
    serverTime: new Date().toISOString(),
    currency: 'DEMO',
    isDemo: true,
  }) as unknown as CrashSnapshot;

/** A betting round, as the REST state / socket snapshot serves it. */
const bettingRound = (id: string, number: number) => {
  const now = Date.now();
  return {
    id,
    number,
    ref: `CR-${number}`,
    status: 'betting',
    commitment: 'a'.repeat(64),
    chainIndex: 100,
    bettingOpensAt: new Date(now).toISOString(),
    startedAt: new Date(now + 8_000).toISOString(),
    crashedAt: null,
    nextRoundAt: null,
    crashPoint: null,
    instant: null,
    seed: null,
    isDemo: true,
  };
};

const restFails = () =>
  Promise.reject(
    new ApiRequestError(500, '/games/orbit-rush/state', 'Internal server error', 'INTERNAL_ERROR', 'req-1', undefined, undefined),
  );

interface Internals {
  socket: unknown;
  set(patch: object): void;
  loadRest(): Promise<void>;
}

/** A client whose socket is `connected` (and silent: no `crash:*` event ever arrives) or dropped. */
function clientWith(connected: boolean) {
  const client = new CrashLiveClient(() => Promise.resolve(null));
  const socket = { connected, connect: vi.fn(), disconnect: vi.fn() };
  const internals = client as unknown as Internals;
  internals.socket = socket;
  // what the real `connect` handler does once the websocket is up
  if (connected) internals.set({ link: 'live' });
  return { client, socket, internals };
}

describe('P6-ORBR · Orbit Rush error state: "Try again" works with a connected but silent socket', () => {
  const original = orbitRushApi.state;
  afterEach(() => {
    orbitRushApi.state = original;
    h.client = null;
    h.onRetry = null;
  });

  it('REST failed, socket connected and silent → the page shows the error state; Try again re-fetches and leaves it', async () => {
    const { client, socket, internals } = clientWith(true);
    orbitRushApi.state = restFails;
    await internals.loadRest();
    expect(client.getSnapshot()).toMatchObject({ link: 'live', loaded: false, loadError: true, round: null });
    expect(liveStage(client.getSnapshot(), false)).toBe('error');

    // the page renders the error state and wires its retry
    h.client = client;
    const html = renderPage();
    expect(html).toContain('data-phase="error"');
    expect(html).toContain('data-link="live"');
    expect(html).toContain('error-state-stub');
    expect(h.onRetry).toBeTypeOf('function');

    // REST recovers (the loop has a round now); the socket stays silent
    let calls = 0;
    orbitRushApi.state = () => {
      calls += 1;
      return Promise.resolve(snap(bettingRound('r1', 1)));
    };
    h.onRetry!();
    await vi.waitFor(() => expect(client.getSnapshot().loaded).toBe(true));

    expect(calls).toBe(1); // the retry re-fetched REST (it did nothing before: retryNow() returned early)
    expect(client.getSnapshot()).toMatchObject({ loadError: false, round: { id: 'r1' } });
    expect(liveStage(client.getSnapshot(), false)).toBe('live'); // out of the error state
    expect(socket.connect).not.toHaveBeenCalled(); // a connected socket is left alone
    // and the page no longer renders the error state
    h.onRetry = null;
    expect(renderPage()).not.toContain('error-state-stub');
  });

  it('REST still failing: Try again re-fetches (so the next attempt can succeed) and the error state stays', async () => {
    const { client, internals } = clientWith(true);
    let calls = 0;
    orbitRushApi.state = () => {
      calls += 1;
      return restFails();
    };
    await internals.loadRest();
    expect(calls).toBe(1);
    h.client = client;
    renderPage();
    h.onRetry!();
    await vi.waitFor(() => expect(calls).toBe(2));
    expect(liveStage(client.getSnapshot(), false)).toBe('error');
  });

  it('a dropped socket keeps the retryNow semantics: Try again reconnects it and re-fetches REST', async () => {
    const { client, socket, internals } = clientWith(false);
    orbitRushApi.state = restFails;
    await internals.loadRest();
    expect(liveStage(client.getSnapshot(), false)).toBe('error');

    h.client = client;
    expect(renderPage()).toContain('data-phase="error"');
    let calls = 0;
    orbitRushApi.state = () => {
      calls += 1;
      return Promise.resolve(snap(bettingRound('r2', 2)));
    };
    h.onRetry!();
    expect(socket.connect).toHaveBeenCalledTimes(1);
    expect(client.getSnapshot().link).toBe('connecting'); // retryNow(): not loaded yet → "connecting", no retry timer
    await vi.waitFor(() => expect(client.getSnapshot().loaded).toBe(true));
    expect(calls).toBe(1);
    expect(client.getSnapshot()).toMatchObject({ loadError: false, round: { id: 'r2' } });
  });

  it('the chain behind the bug: "Check again" in the waiting state with REST failing lands in the error state, and Try again gets out', async () => {
    const { client, internals } = clientWith(true);
    // the socket connected after the first REST failure: the connect handler cleared `loadError` → waiting state
    internals.set({ loadError: false });
    expect(liveStage(client.getSnapshot(), true)).toBe('unavailable');

    orbitRushApi.state = restFails;
    client.refresh(); // "Check again": the socket is connected → REST only
    await vi.waitFor(() => expect(client.getSnapshot().loadError).toBe(true));
    expect(liveStage(client.getSnapshot(), true)).toBe('error');

    h.client = client;
    renderPage();
    orbitRushApi.state = () => Promise.resolve(snap(null)); // the server answers: no live round right now
    h.onRetry!();
    await vi.waitFor(() => expect(client.getSnapshot().loaded).toBe(true));
    expect(client.getSnapshot().loadError).toBe(false);
    expect(liveStage(client.getSnapshot(), true)).toBe('unavailable'); // leaves the error state for "Waiting for the next round"
  });
});
