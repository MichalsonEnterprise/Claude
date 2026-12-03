/**
 * Games close-out pass 5 (key "games"):
 *  P5-Q28     the stake is validated against the balance captured when a bet starts while it is in flight / revealing — the
 *             live credits may already carry the settled bet (a refetch mid-animation), so "Not enough DEMO credits" /
 *             the amount error / Reset would reveal a lost Max stake early; the same frozen snapshot covers the gate and
 *             the loss-limit meter (Pool Dice, Double Side, Twenty-One)
 *  P5-COPY-b  GameSessionBar takes the withdrawals hold as a REQUIRED prop on every call site and an unknown account
 *             status is "unknown", never "no hold": no page, card or bar says withdrawals stay available / aren't
 *             affected next to a hold — or before the hold is known
 *  P5-ORB     /games/orbit-rush shows skeletons only for the normal connecting window; with no live round after the
 *             bounded wait it says so, with a retry
 * DEMO credits only.
 */
import { money } from '@gp/shared/money';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const media = vi.hoisted(() => ({ wide: true }));
vi.mock('@/lib/hooks/use-media-query', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useMediaQuery: () => media.wide,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/games/pool-dice',
  useSearchParams: () => new URLSearchParams(),
}));

import { CoinflipGame } from '@/components/games/coinflip/coinflip-game';
import { CoinflipFairnessPage } from '@/components/games/coinflip/fairness';
import { MyFlipsPage } from '@/components/games/coinflip/my-flips';
import { CrashGame } from '@/components/games/crash/crash-game';
import { CrashSubpage, MyCrashBetsPage, RoundHistoryPage } from '@/components/games/crash/crash-pages';
import { LiveRoundUnavailable } from '@/components/games/crash/crash-parts';
import { CrashLiveClient } from '@/components/games/crash/live-client';
import {
  LIVE_ROUND_WAIT_MS,
  awaitingRound,
  createStallWatch,
  liveStage,
} from '@/components/games/crash/live-wait';
import { DiceGame } from '@/components/games/dice/dice-game';
import { GamesLobby } from '@/components/games/lobby/games-lobby';
import { TwentyOneGame } from '@/components/games/blackjack/bj-game';
import { MyHandsPage } from '@/components/games/blackjack/bj-pages';
import {
  GameNotice,
  GameSessionBar,
  RefusalNotice,
  accountWithdrawalsHold,
  blockedNoticeCopy,
  freezeBet,
  holdOf,
  lossLimitBarCopy,
  lossLimitFunds,
  presentGate,
  stakeProblem,
  validationBalance,
  type DemoLossLimit,
  type GameGateState,
  type WithdrawalsHold,
} from '@/components/games/kit';
import { RouletteGame } from '@/components/games/roulette/roulette-game';
import { TooltipProvider } from '@/components/ui/tooltip';
import { authKeys, type AccountStatus } from '@/lib/api/auth';
import { gameKeys, type DemoCreditsView, type GameError } from '@/lib/api/games';
import { orbitRushApi, type CrashSnapshot } from '@/lib/api/orbit-rush';
import { rgKeys } from '@/lib/api/rg-history';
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

function renderWith(node: React.ReactNode, seed?: (qc: QueryClient) => void, auth = MEMBER): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } },
  });
  seed?.(qc);
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <TooltipProvider>{node}</TooltipProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

/** Any sentence that tells the player withdrawals are available / unaffected. */
const CLAIM = /withdrawals (are|aren’t) (not )?affected|withdrawals stay available|and withdrawals|Withdraw your balance|funds are not affected/i;

// ── fixtures ──────────────────────────────────────────────────────────────────────────────────

type RestrictionType = AccountStatus['restrictions'][number]['type'];
function account(types: RestrictionType[] = []): AccountStatus {
  const has = (t: RestrictionType) => types.includes(t);
  return {
    gate: types.length ? 'under_review' : 'ok',
    onboarded: true,
    status: 'active',
    restrictions: types.map((type) => ({ type, since: '2026-11-27T10:00:00Z', reference: 'REV-2291C4' })),
    paused: { gaming: false, deposits: has('deposits_blocked'), withdrawals: has('withdrawals_frozen') },
    selfExclusion: { active: false, startsAt: null, endsAt: null, kind: null },
    region: { current: null, declared: null, permitted: true },
    isDemo: true,
  };
}

/** DEMO credits of a player who lost 1,000.00 today against a daily DEMO loss limit of 100.00 → limit reached. */
const CREDITS = {
  currency: 'DEMO',
  label: 'DEMO credits',
  cashValue: false,
  isDemo: true,
  balance: '0.00',
  startingBalance: '1000.00',
  fee: '0.00',
  reset: { to: '1000.00', cooldownMinutes: 60, lastResetAt: null, availableAt: '2026-11-27T10:00:00Z', available: true },
  session: {
    startedAt: '2026-11-30T10:00:00.000Z',
    durationSeconds: 600,
    bets: 12,
    wagered: '1200.00',
    returned: '200.00',
    net: '-1000.00',
    today: { bets: 12, wagered: '1200.00', returned: '200.00', net: '-1000.00' },
    realityCheck: { intervalMinutes: 60, nextAt: null, due: false },
    blockedReason: null,
    currency: 'DEMO',
  },
  notice: 'DEMO credits have no cash value.',
} as unknown as DemoCreditsView;

const RG_LOSS_LIMIT = {
  limits: [
    {
      type: 'loss',
      period: 'day',
      limit: '100.00',
      resetsAt: '2026-12-01T00:00:00.000Z',
      pending: null,
    },
  ],
  selfExclusion: { active: false, duration: null, endsAt: null },
  exclusion: { active: false, kind: null, duration: null, startsAt: null, endsAt: null },
} as never;

/** A member with the daily loss limit reached; `hold` = what GET /auth/account-status says (undefined = not answered yet). */
function lossLimited(hold: 'held' | 'clear' | 'unknown') {
  return (qc: QueryClient) => {
    qc.setQueryData(gameKeys.credits, CREDITS);
    qc.setQueryData(rgKeys.state, RG_LOSS_LIMIT);
    if (hold !== 'unknown') qc.setQueryData(authKeys.accountStatus, account(hold === 'held' ? ['withdrawals_frozen'] : []));
  };
}

// ── P5-Q28 ────────────────────────────────────────────────────────────────────────────────────

describe('P5-Q28 · a bet in flight validates against the balance captured when it started', () => {
  const liveBefore = { ...CREDITS, balance: '1000.00' } as DemoCreditsView;
  const liveAfterLoss = { ...CREDITS, balance: '0.00' } as DemoCreditsView;
  const gateOf = (credits: DemoCreditsView, g: GameGateState['gate'] = 'ok'): GameGateState =>
    ({
      gate: g,
      credits,
      creditsError: false,
      lossLimit: null,
      regionName: null,
      exclusionEndsAt: null,
      exclusionKind: null,
      blockedKind: null,
      withdrawalsPaused: false,
      withdrawals: 'clear',
      online: true,
      refetch: () => undefined,
    });

  it('freezeBet: the balance chip shows the balance minus the locked stake, the validation balance is the start balance', () => {
    const f = freezeBet(gateOf(liveBefore), '1000.00');
    expect(money(f.credits!.balance).eq('0.00')).toBe(true);
    expect(f.balance).toBe('1000.00');
    expect(f.gate).toBe('ok');
    // a previous reveal that never finished is the base
    const chained = freezeBet(gateOf(liveBefore), '10.00', '1009.60');
    expect(money(chained.credits!.balance).eq('999.60')).toBe(true);
    expect(chained.balance).toBe('1009.60');
  });

  it('a Max stake that LOST: the live balance (post-roll) would flip the stake to "insufficient"; the frozen one does not', () => {
    const frozen = freezeBet(gateOf(liveBefore), '1000.00');
    const limits = (balance: string | null) => ({ min: '0.10', max: '1000.00', balance });
    // the leak (negative control): validating against the live credits after the refetch
    expect(stakeProblem('1000.00', limits(liveAfterLoss.balance))?.kind).toBe('insufficient');
    // the fix: validating against the balance captured at the start while the roll is in flight
    expect(stakeProblem('1000.00', limits(validationBalance(liveAfterLoss, frozen)))).toBeNull();
    // after the reveal the live balance applies again (the real refetch is not suppressed)
    expect(validationBalance(liveAfterLoss, null)).toBe('0.00');
    expect(stakeProblem('1000.00', limits(validationBalance(liveAfterLoss, null)))?.kind).toBe('insufficient');
  });

  it('presentGate: the frozen gate / credits / loss meter while in flight, everything else live; null = the live gate itself', () => {
    const meter: DemoLossLimit = { period: 'day', limit: '100.00', used: '10.00', share: 0.1, resetsAt: null };
    const before = { ...gateOf(liveBefore), lossLimit: meter };
    const frozen = freezeBet(before, '10.00');
    // the refetch lands mid-roll: the live gate now says "loss limit reached" with a full meter
    const live: GameGateState = {
      ...gateOf(liveAfterLoss, 'loss_limit'),
      lossLimit: { ...meter, used: '100.00', share: 1 },
      withdrawals: 'held',
    };
    const shown = presentGate(live, frozen);
    expect(shown.gate).toBe('ok');
    expect(money(shown.credits!.balance).eq('990.00')).toBe(true);
    expect(shown.lossLimit?.share).toBe(0.1);
    expect(shown.withdrawals).toBe('held'); // not part of the snapshot: the account state is not a bet outcome
    expect(presentGate(live, null)).toBe(live);
  });
});

// ── P5-COPY-b · copy ──────────────────────────────────────────────────────────────────────────

describe('P5-COPY-b · the withdrawals hold is a tri-state; only "clear" may claim anything', () => {
  it('holdOf: booleans are known states, absent is unknown', () => {
    expect(holdOf(true)).toBe('held');
    expect(holdOf(false)).toBe('clear');
    expect(holdOf(undefined)).toBe('unknown');
    expect(holdOf(null)).toBe('unknown');
    expect(holdOf('unknown')).toBe('unknown');
  });

  it('accountWithdrawalsHold: no status = unknown (never "no hold"); a freeze = held; a loaded status without one = clear', () => {
    expect(accountWithdrawalsHold(undefined)).toBe('unknown');
    expect(accountWithdrawalsHold(account())).toBe('clear');
    expect(accountWithdrawalsHold(account(['withdrawals_frozen']))).toBe('held');
    expect(accountWithdrawalsHold(account(['deposits_blocked']))).toBe('clear');
  });

  it('loss-limit copy and the session-bar line: the claim only for a KNOWN-clear status', () => {
    expect(lossLimitFunds('clear')).toBe('Your balance and withdrawals aren’t affected.');
    expect(lossLimitBarCopy('clear')).toBe('New bets are paused. Your history and withdrawals stay available.');
    for (const h of ['held', 'unknown'] as const) {
      expect(lossLimitFunds(h)).toBe('Your balance isn’t affected by this limit.');
      expect(lossLimitBarCopy(h)).toBe('New bets are paused. Your history stays available.');
    }
    // the older boolean form is "known"
    expect(lossLimitBarCopy(false)).toBe(lossLimitBarCopy('clear'));
    expect(lossLimitBarCopy(true)).toBe(lossLimitBarCopy('held'));
    expect(lossLimitBarCopy(undefined)).toBe(lossLimitBarCopy('unknown'));
  });

  it('blocked notice: "withdrawals are not affected" only for a gaming block with a KNOWN-clear status', () => {
    const claim = /Your balance, history and withdrawals are not affected by this pause/;
    expect(blockedNoticeCopy('gaming_blocked', 'clear').body).toMatch(claim);
    for (const h of ['held', 'unknown'] as const) expect(blockedNoticeCopy('gaming_blocked', h).body).not.toMatch(claim);
    expect(blockedNoticeCopy('gaming_blocked', 'unknown').body).toMatch(/DEMO game credits are separate from your wallet balance/);
    expect(blockedNoticeCopy('gaming_blocked', 'held').body).toMatch(/Withdrawals are on hold as well/);
    expect(blockedNoticeCopy('gaming_blocked', undefined).body).not.toMatch(claim);
  });
});

// ── P5-COPY-b · the bar itself ────────────────────────────────────────────────────────────────

describe('P5-COPY-b · GameSessionBar with a reached loss limit', () => {
  const meter: DemoLossLimit = { period: 'day', limit: '100.00', used: '1000.00', share: 1, resetsAt: null };
  const bar = (withdrawals: WithdrawalsHold) =>
    renderWith(<GameSessionBar data={CREDITS} lossLimit={meter} withdrawals={withdrawals} />);

  for (const wide of [true, false]) {
    describe(wide ? '1440 (desktop bar)' : '390 (mobile strip)', () => {
      beforeEach(() => {
        media.wide = wide;
      });
      it('clear: the line names withdrawals (positive control — the bar reached the limit state)', () => {
        expect(bar('clear')).toContain('New bets are paused. Your history and withdrawals stay available.');
      });
      it.each(['held', 'unknown'] as const)('%s: "New bets are paused. Your history stays available." — no withdrawals claim', (h) => {
        const html = bar(h);
        expect(html).toContain('New bets are paused. Your history stays available.');
        expect(html).not.toMatch(CLAIM);
      });
    });
  }
});

describe('P5-COPY-b · unknown status on the notices', () => {
  const until = '2026-12-05T10:00:00.000Z';
  it('loss-limit card with no status: no "withdrawals aren’t affected"', () => {
    for (const html of [
      renderWith(<GameNotice kind="loss_limit" gameName="Pool Dice" lossLimit={null} />),
      renderWith(<GameNotice kind="loss_limit" gameName="Pool Dice" lossLimit={null} withdrawals="unknown" />),
    ]) {
      expect(html).toContain('Your balance isn’t affected by this limit.');
      expect(html).not.toMatch(CLAIM);
    }
  });

  it('ERR-05 break / self-exclusion with no status: the neutral card — no "Withdraw your balance" entry', () => {
    for (const html of [
      renderWith(<GameNotice kind="self_excluded" gameName="Pool Dice" exclusionKind="cooling_off" exclusionEndsAt={until} />),
      renderWith(
        <GameNotice kind="self_excluded" gameName="Pool Dice" exclusionKind="self_exclusion" exclusionEndsAt={null} withdrawals="unknown" />,
      ),
    ]) {
      expect(html).toContain('data-regulatory-state="paused_unknown"');
      expect(html).toContain('Play is paused on your account');
      expect(html).not.toMatch(CLAIM);
      expect(html).not.toContain('Permanently');
    }
    // known clear → the full ERR-05 card, held → the card without the withdraw promise
    const clear = renderWith(
      <GameNotice kind="self_excluded" gameName="Pool Dice" exclusionKind="cooling_off" exclusionEndsAt={until} withdrawals="clear" />,
    );
    expect(clear).toContain('data-regulatory-state="cooling_off"');
    expect(clear).toContain('Withdraw your balance');
    const held = renderWith(
      <GameNotice kind="self_excluded" gameName="Pool Dice" exclusionKind="cooling_off" exclusionEndsAt={until} withdrawals="held" />,
    );
    expect(held).toContain('data-regulatory-state="cooling_off"');
    expect(held).not.toContain('Withdraw your balance');
  });

  it('region card: never the "funds are not affected" body with an unknown status', () => {
    const unknown = renderWith(<GameNotice kind="region" gameName="Pool Dice" regionName="United States" />);
    expect(unknown).not.toMatch(CLAIM);
    const clear = renderWith(<GameNotice kind="region" gameName="Pool Dice" regionName="United States" withdrawals="clear" />);
    expect(clear).toContain('Your account and funds are not affected.');
    const held = renderWith(<GameNotice kind="region" gameName="Pool Dice" regionName="United States" withdrawals="held" />);
    expect(held).not.toMatch(/funds are not affected/i);
  });

  it('refused-bet notice: a region refusal is composed from the account state (held → no claim; unknown → the server message)', () => {
    const err: GameError = { kind: 'region', message: 'Not available in your region', details: { country: 'US' }, requestId: 'r-1' };
    const seeded = (acc?: AccountStatus) => (qc: QueryClient) => {
      if (acc) qc.setQueryData(authKeys.accountStatus, acc);
    };
    const clear = renderWith(<RefusalNotice error={err} title="This roll wasn’t placed" />, seeded(account()));
    expect(clear).toContain('Your account and funds are not affected.');
    const held = renderWith(<RefusalNotice error={err} title="This roll wasn’t placed" />, seeded(account(['withdrawals_frozen'])));
    expect(held).not.toMatch(/funds are not affected/i);
    const unknown = renderWith(<RefusalNotice error={err} title="This roll wasn’t placed" />, seeded());
    expect(unknown).not.toMatch(/funds are not affected/i);
    expect(unknown).toContain('This roll wasn’t placed');
    expect(unknown).toContain('Not available in your region · ref r-1');
  });
});

describe('P5-COPY-b · the /games region banner is composed from a KNOWN withdrawals hold', () => {
  beforeEach(() => {
    media.wide = true;
  });
  const lobby = (acc?: AccountStatus) =>
    renderWith(<GamesLobby previewRestricted />, (qc) => {
      if (acc) qc.setQueryData(authKeys.accountStatus, acc);
    });
  it('a hold: the banner no longer says "Your account and funds are not affected."', () => {
    const html = lobby(account(['withdrawals_frozen']));
    expect(html).toContain('GLOBAL POOL isn’t available in your region');
    expect(html).not.toMatch(/funds are not affected/i);
    expect(html).toContain('Contact support'); // the primary action moves to support while withdrawals are held
  });
  it('no hold: the banner keeps its sentence (positive control)', () => {
    expect(lobby(account())).toContain('Your account and funds are not affected.');
  });
});

// ── P5-COPY-b · every page that mounts the bar ────────────────────────────────────────────────

describe('P5-COPY-b · every game page with a reached loss limit (rendered pages, not the pure copy)', () => {
  const pages: [string, () => React.ReactElement][] = [
    ['Pool Dice', () => <DiceGame />],
    ['Double Side', () => <CoinflipGame />],
    ['Double Side · My flips', () => <MyFlipsPage />],
    ['Double Side · Fairness', () => <CoinflipFairnessPage />],
    ['Pool Roulette', () => <RouletteGame />],
    ['Twenty-One', () => <TwentyOneGame />],
    ['Twenty-One · My hands', () => <MyHandsPage />],
    ['Orbit Rush', () => <CrashGame />],
    ['Orbit Rush · My bets', () => <CrashSubpage><MyCrashBetsPage /></CrashSubpage>],
    ['Orbit Rush · Round history', () => <CrashSubpage><RoundHistoryPage /></CrashSubpage>],
  ];
  const SESSION_LINE = /New bets are paused\. Your history/;

  for (const wide of [true, false]) {
    describe(wide ? '1440' : '390', () => {
      beforeEach(() => {
        media.wide = wide;
      });
      it.each(pages)('%s · status clear: the bar and the loss-limit card may name withdrawals (the test sees the bar)', (_n, page) => {
        const html = renderWith(page(), lossLimited('clear'));
        expect(html).toContain('New bets are paused. Your history and withdrawals stay available.');
      });
      it.each(pages)('%s · withdrawals hold: no withdrawals claim anywhere on the page', (_n, page) => {
        const html = renderWith(page(), lossLimited('held'));
        expect(html).toMatch(SESSION_LINE);
        expect(html).not.toMatch(CLAIM);
      });
      it.each(pages)('%s · account status not answered (pending / failed): no withdrawals claim anywhere on the page', (_n, page) => {
        const html = renderWith(page(), lossLimited('unknown'));
        expect(html).toMatch(SESSION_LINE);
        expect(html).not.toMatch(CLAIM);
      });
    });
  }
});

// ── P5-ORB ────────────────────────────────────────────────────────────────────────────────────

describe('P5-ORB · Orbit Rush with no live round', () => {
  const round = { id: 'r1', number: 7, status: 'betting' } as never;

  it('liveStage: skeletons for the connecting window, an explicit state once the wait ran out', () => {
    // nothing arrived yet
    expect(liveStage({ loaded: false, loadError: false, round: null }, false)).toBe('loading');
    expect(liveStage({ loaded: false, loadError: false, round: null }, true)).toBe('unavailable');
    // the server answered with no live round (crash loop off)
    expect(liveStage({ loaded: true, loadError: false, round: null }, false)).toBe('loading');
    expect(liveStage({ loaded: true, loadError: false, round: null }, true)).toBe('unavailable');
    // a load error has its own state; a round ends the wait
    expect(liveStage({ loaded: false, loadError: true, round: null }, true)).toBe('error');
    expect(liveStage({ loaded: true, loadError: false, round }, true)).toBe('live');
  });

  it('awaitingRound: true until a round has been loaded; a load error is not "waiting"', () => {
    expect(awaitingRound({ loaded: false, loadError: false, round: null })).toBe(true);
    expect(awaitingRound({ loaded: true, loadError: false, round: null })).toBe(true);
    expect(awaitingRound({ loaded: false, loadError: false, round })).toBe(true); // a phase event before any snapshot
    expect(awaitingRound({ loaded: true, loadError: false, round })).toBe(false);
    expect(awaitingRound({ loaded: false, loadError: true, round: null })).toBe(false);
  });

  describe('createStallWatch (fake timers)', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('fires once after the bounded wait — not before — and a round that arrives cancels and clears it', () => {
      const seen: boolean[] = [];
      const watch = createStallWatch(LIVE_ROUND_WAIT_MS, (e) => seen.push(e));
      watch.start();
      vi.advanceTimersByTime(LIVE_ROUND_WAIT_MS - 1);
      expect(seen).toEqual([]); // still the normal connecting window: skeletons
      vi.advanceTimersByTime(1);
      expect(seen).toEqual([true]); // 8 s without a round: the explicit state
      watch.start(); // a no-op once it has fired
      vi.advanceTimersByTime(60_000);
      expect(seen).toEqual([true]);
      watch.reset(); // the round arrived
      expect(seen).toEqual([true, false]);
      // and a new wait starts from zero
      watch.start();
      vi.advanceTimersByTime(LIVE_ROUND_WAIT_MS - 1);
      expect(seen).toEqual([true, false]);
      vi.advanceTimersByTime(1);
      expect(seen).toEqual([true, false, true]);
    });

    it('a round arriving inside the window never shows the explicit state', () => {
      const seen: boolean[] = [];
      const watch = createStallWatch(LIVE_ROUND_WAIT_MS, (e) => seen.push(e));
      watch.start();
      vi.advanceTimersByTime(3_000);
      watch.reset();
      vi.advanceTimersByTime(60_000);
      expect(seen).toEqual([]);
    });

    it('the bound is ~8 s', () => {
      expect(LIVE_ROUND_WAIT_MS).toBe(8_000);
    });
  });

  it('LiveRoundUnavailable: says what is happening, offers Check again, shows no multiplier / countdown / bets', () => {
    const waiting = renderWith(<LiveRoundUnavailable loaded onRetry={() => undefined} />);
    expect(waiting).toContain('data-state="waiting"');
    expect(waiting).toContain('Waiting for the next round');
    expect(waiting).toContain('Check again');
    const unavailable = renderWith(<LiveRoundUnavailable loaded={false} onRetry={() => undefined} />);
    expect(unavailable).toContain('data-state="unavailable"');
    expect(unavailable).toContain('Live round unavailable');
    expect(unavailable).toContain('Check again');
    for (const html of [waiting, unavailable]) {
      expect(html).not.toMatch(/\d\.\d\d×|s left|animate-pulse/);
    }
  });

  it('the page: a first render (the connecting window) is the skeleton, not the explicit state', () => {
    const html = renderWith(<CrashGame />);
    expect(html).toContain('data-phase="loading"');
    expect(html).not.toContain('crash-live-unavailable');
  });

  describe('CrashLiveClient: "Check again" finds the round the loop started since', () => {
    const snap = (r: unknown): CrashSnapshot =>
      ({
        round: r,
        multiplier: '1.00',
        elapsedMs: 0,
        bets: [],
        history: [],
        rules: { bettingMs: 10_000 },
        serverTime: new Date().toISOString(),
        currency: 'DEMO',
        isDemo: true,
      }) as unknown as CrashSnapshot;
    const load = (c: CrashLiveClient) => (c as unknown as { loadRest(): Promise<void> }).loadRest();
    const original = orbitRushApi.state;
    afterEach(() => {
      orbitRushApi.state = original;
    });

    it('REST fills a snapshot that held no round, but never overrides a round that is already there', async () => {
      const client = new CrashLiveClient(() => Promise.resolve(null));
      orbitRushApi.state = () => Promise.resolve(snap(null));
      await load(client);
      expect(client.getSnapshot()).toMatchObject({ loaded: true, round: null });
      orbitRushApi.state = () => Promise.resolve(snap({ id: 'r9', number: 9, status: 'betting' }));
      await load(client);
      expect(client.getSnapshot().round).toMatchObject({ id: 'r9' });
      // a live (socket) round is not replaced by an older REST answer
      orbitRushApi.state = () => Promise.resolve(snap({ id: 'r1', number: 1, status: 'crashed' }));
      await load(client);
      expect(client.getSnapshot().round).toMatchObject({ id: 'r9' });
    });
  });
});
