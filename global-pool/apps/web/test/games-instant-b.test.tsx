/**
 * Fortune Ring (GM-06) + Pool Keno (GM-07) — key "games-instant-b". Pure helpers, the browser re-derivation against
 * @gp/shared/fair (same code the server settles with — no duplicated maths), and static renders of every state:
 * guest · loading · ready · insufficient DEMO credits · loss limit reached · self-excluded · region, the wheel / board in
 * idle · spinning (drawing) · landed states, the history and fairness pages. DEMO credits only — no cash value.
 */
import { keno, playInstant, sha256Hex, wheel, type KenoRisk, type WheelRisk } from '@gp/shared/fair';
import { money } from '@gp/shared/money';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const media = vi.hoisted(() => ({ wide: true }));
vi.mock('@/lib/hooks/use-media-query', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useMediaQuery: () => media.wide,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/games/fortune-ring',
  useSearchParams: () => new URLSearchParams(),
}));

import { FortuneRingGame, RingLegend } from '@/components/games/fortune-ring/ring-game';
import { RING_CONTENT } from '@/components/games/fortune-ring/ring-content';
import {
  DEFAULT_SEGMENTS,
  RISKS as RING_RISKS,
  SEGMENT_OPTIONS,
  TONE_FILL,
  compactPct,
  describeWheelOutcome,
  fmtMult as ringMult,
  isWheelOutcome,
  landingRotation,
  layoutMultiplier,
  layoutOf,
  pctOf,
  ringName,
  ringStats,
  ringTiers,
  rtpLabel as ringRtp,
  secondsLeft,
  sectorPath,
  segmentDegrees,
  segmentDerivation,
  segmentPaths,
  segmentTones,
  spinLabel,
  tierChance,
  u32Hex as ringU32Hex,
  winTally as ringWinTally,
  type FortuneBet,
} from '@/components/games/fortune-ring/ring-math';
import {
  FortuneRingFairnessPage,
  MyRingSpinsPage,
  SegmentDerivationTable,
  SegmentPill,
} from '@/components/games/fortune-ring/ring-pages';
import { FortuneWheel, type SpinView } from '@/components/games/fortune-ring/ring-wheel';
import { RING_ROUTES } from '@/components/games/fortune-ring/routes';
import { InstantResultBanner, RecentStrip, StageTile, netClassOf, netTone, netWord, returnedOf } from '@/components/games/kit/instant-stage';
import { instantPeriodFrom } from '@/components/games/kit/instant-pages';
import { playStateOf, PLAY_SCREENS } from '@/components/games/kit/registry';
import { verifyInBrowser } from '@/components/games/kit/verify';
import { GAME_CONTENT, contentFor } from '@/components/games/lobby/game-content';
import { KenoBoard, KenoLegend, KenoPayTable, type DrawView } from '@/components/games/pool-keno/keno-board';
import { KENO_CONTENT } from '@/components/games/pool-keno/keno-content';
import { PoolKenoGame } from '@/components/games/pool-keno/keno-game';
import {
  ALL_NUMBERS,
  DRAWN,
  MAX_PICKS,
  QUICK_PICK_DEFAULT,
  RISKS as KENO_RISKS,
  cellState,
  chanceText,
  cryptoRandomInt,
  describeKenoOutcome,
  drawLabel,
  drawSentence,
  drawSteps,
  fmtMult as kenoMult,
  hitChance,
  hitsList,
  hitsWord,
  isKenoOutcome,
  joinNumbers,
  kenoStats,
  moveFocus,
  outcomeChance,
  payTable,
  quickPick,
  rtpLabel as kenoRtp,
  tableName,
  tableOf,
  togglePick,
  validPickCount,
  winTally as kenoWinTally,
  type KenoBet,
} from '@/components/games/pool-keno/keno-math';
import {
  DrawStepsTable,
  HitsPill,
  MyKenoDrawsPage,
  PoolKenoFairnessPage,
} from '@/components/games/pool-keno/keno-pages';
import { KENO_ROUTES } from '@/components/games/pool-keno/routes';
import { TooltipProvider } from '@/components/ui/tooltip';
import { authKeys, type AccountStatus } from '@/lib/api/auth';
import { gameKeys, type BetVerification, type DemoCreditsView } from '@/lib/api/games';
import { rgKeys } from '@/lib/api/rg-history';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

// ── fixtures ───────────────────────────────────────────────────────────────────────────────────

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
const GUEST: AuthContextValue = { ...MEMBER, status: 'guest', user: null, profile: null };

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

function credits(balance = '1000.00', net = '0.00'): DemoCreditsView {
  return {
    currency: 'DEMO',
    label: 'DEMO credits · no cash value',
    cashValue: false,
    isDemo: true,
    balance,
    startingBalance: '1000.00',
    fee: '0.00',
    reset: { to: '1000.00', cooldownMinutes: 60, lastResetAt: null, availableAt: '2026-11-27T10:00:00Z', available: true },
    session: {
      startedAt: '2026-11-30T10:00:00.000Z',
      durationSeconds: 600,
      bets: 3,
      wagered: '30.00',
      returned: '20.00',
      net,
      today: { bets: 3, wagered: '30.00', returned: '20.00', net },
      realityCheck: { intervalMinutes: 60, nextAt: null, due: false },
      blockedReason: null,
      currency: 'DEMO',
    },
    notice: 'DEMO credits have no cash value.',
  } as unknown as DemoCreditsView;
}

function account(over: Partial<AccountStatus> = {}): AccountStatus {
  return {
    gate: 'ok',
    onboarded: true,
    status: 'active',
    restrictions: [],
    paused: { gaming: false, deposits: false, withdrawals: false },
    selfExclusion: { active: false, startsAt: null, endsAt: null, kind: null },
    region: { current: null, declared: null, permitted: true },
    isDemo: true,
    ...over,
  };
}

const RG_NONE = {
  limits: [],
  selfExclusion: { active: false, duration: null, endsAt: null },
  exclusion: { active: false, kind: null, duration: null, startsAt: null, endsAt: null },
} as never;
const RG_LOSS = {
  limits: [{ type: 'loss', period: 'day', limit: '100.00', resetsAt: '2026-12-01T00:00:00.000Z', pending: null }],
  selfExclusion: { active: false, duration: null, endsAt: null },
  exclusion: { active: false, kind: null, duration: null, startsAt: null, endsAt: null },
} as never;

type Seed = (qc: QueryClient) => void;
function failQuery(qc: QueryClient, queryKey: readonly unknown[]) {
  qc.getQueryCache()
    .build(qc, { queryKey })
    .setState({ status: 'error', error: new Error('boom'), errorUpdateCount: 1, errorUpdatedAt: Date.now(), fetchStatus: 'idle' } as never);
}
const ready =
  (balance = '1000.00'): Seed =>
  (qc) => {
    qc.setQueryData(gameKeys.credits, credits(balance));
    qc.setQueryData(authKeys.accountStatus, account());
    qc.setQueryData(rgKeys.state, RG_NONE);
  };

const SERVER_SEED = 'c71d0a58e94f3b26a18d5e07f2c94b6d1e83a5f07c29d4b81e6f3a90d5c27b14';
const SEED = { serverSeed: SERVER_SEED, clientSeed: 'nova-k-7f2a91', nonce: 418 };

type Slug = 'fortune-ring' | 'pool-keno';
function settle(slug: Slug, params: Record<string, unknown>, stake: string, nonce = 418) {
  const seed = { ...SEED, nonce };
  const r = playInstant(slug, seed, params, stake);
  return {
    id: `b-${slug}-${nonce}`,
    ref: slug === 'fortune-ring' ? `FR-${10000 + nonce}` : `PK-${10000 + nonce}`,
    game: { slug, name: slug === 'fortune-ring' ? 'Fortune Ring' : 'Pool Keno' },
    status: 'settled' as const,
    stake: r.stake,
    payout: r.payout,
    net: money(r.payout).minus(r.stake).toFixed(2),
    multiplier: r.multiplier,
    win: r.win,
    fee: '0.00',
    params,
    outcome: { ...r.outcome, win: r.win },
    fairness: {
      seedPairId: 's',
      serverSeedHash: sha256Hex(SERVER_SEED),
      clientSeed: seed.clientSeed,
      nonce,
      revealed: true,
    },
    rulesVersion: `${slug}/1`,
    currency: 'DEMO' as const,
    createdAt: '2026-11-30T21:00:00Z',
    settledAt: '2026-11-30T21:00:00Z',
    isDemo: true as const,
  };
}
function verification(slug: Slug, bet: ReturnType<typeof settle>, revealed = true): BetVerification {
  return {
    bet,
    verify: {
      game: slug,
      rulesVersion: `${slug}/1`,
      serverSeedHash: sha256Hex(SERVER_SEED),
      serverSeed: revealed ? SERVER_SEED : null,
      clientSeed: SEED.clientSeed,
      nonce: bet.fairness.nonce,
      stake: bet.stake,
      params: bet.params,
      stream: '',
      library: '',
    },
    revealed,
    commitmentValid: revealed ? true : null,
    recomputed: revealed ? bet.outcome : null,
    matches: revealed ? true : null,
    message: '',
    isDemo: true,
  };
}
const frBet = (risk: WheelRisk = 'medium', segments = 30, nonce = 418, stake = '10.00') =>
  settle('fortune-ring', { risk, segments }, stake, nonce) as unknown as FortuneBet;
const knBet = (picks = [3, 11, 17, 24, 30, 38], risk: KenoRisk = 'classic', nonce = 418, stake = '1.00') =>
  settle('pool-keno', { picks, risk }, stake, nonce) as unknown as KenoBet;

/** A settled bet with a chosen outcome (to render every result variant without hunting for a seed). */
function withResult<B extends { stake: string }>(bet: B, payout: string, outcome: Record<string, unknown>): B {
  return {
    ...bet,
    payout,
    net: money(payout).minus(bet.stake).toFixed(2),
    multiplier: money(payout).div(bet.stake).toFixed(4),
    win: money(payout).gt(0),
    outcome,
  };
}

function page(items: unknown[], extra: Record<string, unknown> = {}) {
  return {
    items,
    page: 1,
    pageSize: 10,
    total: items.length,
    totalPages: 1,
    summary: {
      bets: items.length,
      wagered: '14.00',
      returned: '12.00',
      net: '-2.00',
      wins: 4,
      losses: 10,
      outcomes: { win: 4, lose: 9, push: 1 },
    },
    currency: 'DEMO',
    isDemo: true,
    ...extra,
  };
}

beforeEach(() => {
  media.wide = true;
});

// ── registry ───────────────────────────────────────────────────────────────────────────────────

describe('registry: both games have a play screen', () => {
  it('PLAY_SCREENS lists fortune-ring and pool-keno, so the lobby tile and the details page offer Play (DEMO credits)', () => {
    expect(PLAY_SCREENS.has('fortune-ring')).toBe(true);
    expect(PLAY_SCREENS.has('pool-keno')).toBe(true);
    expect(playStateOf('fortune-ring')).toBe('playable');
    expect(playStateOf('pool-keno')).toBe('playable');
  });
  it('routes follow the other instant games: /games/<slug>, /my-bets, /fairness, /details', () => {
    expect(RING_ROUTES.play).toBe('/games/fortune-ring');
    expect(RING_ROUTES.mySpins).toBe('/games/fortune-ring/my-bets');
    expect(RING_ROUTES.fairness).toBe('/games/fortune-ring/fairness');
    expect(RING_ROUTES.verify('a b')).toBe('/games/fortune-ring/fairness?bet=a%20b');
    expect(KENO_ROUTES.play).toBe('/games/pool-keno');
    expect(KENO_ROUTES.myDraws).toBe('/games/pool-keno/my-bets');
    expect(KENO_ROUTES.fairness).toBe('/games/pool-keno/fairness');
    expect(KENO_ROUTES.verify('x')).toBe('/games/pool-keno/fairness?bet=x');
  });
});

// ── Fortune Ring maths ─────────────────────────────────────────────────────────────────────────

describe('Fortune Ring: published layouts and exact chances', () => {
  it('Medium · 30 is the GM-06 ring: 0× ×15 · 1.50× ×6 · 1.70× ×1 · 2.00× ×5 · 3.00× ×3, segment 19 = 3.00×', () => {
    const layout = layoutOf('medium', 30);
    expect(layout).toHaveLength(30);
    expect(layout[18]).toBe('3.00');
    const tiers = ringTiers(layout);
    expect(tiers.map((t) => [t.multiplier, t.count, t.chance])).toEqual([
      ['0.00', 15, '50.00'],
      ['1.50', 6, '20.00'],
      ['1.70', 1, '3.33'],
      ['2.00', 5, '16.67'],
      ['3.00', 3, '10.00'],
    ]);
    const stats = ringStats('medium', 30);
    expect(stats.top).toEqual({ multiplier: '3.00', count: 3, chance: '10.00' });
    expect(stats.noWin).toEqual({ count: 15, chance: '50.00' });
    expect(stats.rtp).toBe('99.000');
  });

  it('the layout is the engine’s own table, and every ring (3 risks × 5 sizes) has exactly that many segments', () => {
    expect(RING_RISKS).toEqual(['low', 'medium', 'high']);
    expect(SEGMENT_OPTIONS).toEqual([10, 20, 30, 40, 50]);
    for (const risk of RING_RISKS)
      for (const n of SEGMENT_OPTIONS) {
        expect(layoutOf(risk, n)).toBe(wheel.wheelLayout({ risk, segments: n }));
        expect(layoutOf(risk, n)).toHaveLength(n);
      }
  });

  it('RTP is published exactly: 99.000 % on every ring, and the chances of a ring add up to 100 %', () => {
    for (const risk of RING_RISKS)
      for (const n of SEGMENT_OPTIONS) {
        expect(ringRtp({ risk, segments: n })).toBe('99.000');
        const tiers = ringTiers(layoutOf(risk, n));
        expect(tiers.reduce((a, t) => a + t.count, 0)).toBe(n);
        // Σ multiplier × count ÷ n is the engine's RTP, computed independently from the tiers
        const sum = tiers.reduce((a, t) => a.plus(money(t.multiplier).times(t.count)), money(0));
        expect(sum.div(n).toFixed(6)).toBe('0.990000');
      }
  });

  it('high risk has one paying segment (99 % × n); low risk never pays 0× on more than 2 of 10', () => {
    for (const n of SEGMENT_OPTIONS) {
      const s = ringStats('high', n);
      expect(s.top.count).toBe(1);
      expect(s.top.multiplier).toBe(money(99).times(n).div(100).toFixed(2));
      expect(s.noWin.count).toBe(n - 1);
    }
    expect(ringStats('low', 10).noWin.count).toBe(2);
    expect(ringStats('low', 50).noWin.count).toBe(10);
  });

  it('formatting: multipliers keep 2 dp, percentages are exact, compact form trims zeros', () => {
    expect(ringMult('1.5')).toBe('1.50×');
    expect(ringMult('0')).toBe('0.00×');
    expect(ringMult(null)).toBe('—');
    expect(ringMult('1000')).toBe('1,000.00×');
    expect(pctOf(1, 30)).toBe('3.33');
    expect(pctOf(5, 30)).toBe('16.67');
    expect(pctOf(15, 30)).toBe('50.00');
    expect(compactPct('50.00')).toBe('50');
    expect(compactPct('3.33')).toBe('3.33');
    expect(compactPct('16.60')).toBe('16.6');
    expect(ringName('medium', 30)).toBe('Medium · 30 segments');
  });
});

describe('Fortune Ring: colours', () => {
  it('Medium · 30 reads grey · green · sky · violet · gold from the lowest multiplier up (GM-06 legend)', () => {
    expect(ringTiers(layoutOf('medium', 30)).map((t) => t.tone)).toEqual(['none', 'green', 'sky', 'violet', 'gold']);
  });
  it('0× is always the grey "no win" tone; the highest multiplier is always gold; tones follow the layout', () => {
    for (const risk of RING_RISKS)
      for (const n of SEGMENT_OPTIONS) {
        const layout = layoutOf(risk, n);
        const tiers = ringTiers(layout);
        expect(tiers[0]!.tone).toBe('none');
        expect(tiers[tiers.length - 1]!.tone).toBe('gold');
        const tones = segmentTones(layout);
        expect(tones).toHaveLength(n);
        layout.forEach((m, i) => expect(tones[i] === 'none').toBe(money(m).isZero()));
      }
  });
  it('every tone has a token fill (no raw colours)', () => {
    for (const fill of Object.values(TONE_FILL)) expect(fill).toMatch(/^var\(--color-[a-z0-9-]+\)$/);
  });
});

describe('Fortune Ring: wheel geometry and landing', () => {
  it('segment k is centred at k × 360 ÷ n; the sectors tile the ring', () => {
    for (const n of SEGMENT_OPTIONS) {
      expect(segmentDegrees(n)).toBe(360 / n);
      const paths = segmentPaths(n);
      expect(paths).toHaveLength(n);
      expect(paths[1]!.mid).toBeCloseTo(360 / n, 9);
      expect(new Set(paths.map((p) => p.d)).size).toBe(n);
    }
    expect(sectorPath(10, 20, 0, 36)).toMatch(/^M[\d.]+ [\d.]+ A20 20 0 0 1/);
  });

  it('landingRotation puts the CENTRE of the server’s segment under the pointer — for every segment of every ring size', () => {
    for (const n of SEGMENT_OPTIONS)
      for (let k = 0; k < n; k++) {
        const rot = landingRotation(137.5, k, n, 5);
        // segment k sits at k·360/n + rot degrees from the pointer: must be a multiple of 360
        const at = (k * (360 / n) + rot) % 360;
        const off = Math.min(at, 360 - at);
        expect(off).toBeLessThan(1e-6);
      }
  });

  it('a spin always turns forwards by 5–6 full turns; the number of turns never depends on win or lose', () => {
    for (const n of SEGMENT_OPTIONS)
      for (let k = 0; k < n; k++) {
        const cur = 90.25;
        const t = landingRotation(cur, k, n, 5);
        expect(t - cur).toBeGreaterThanOrEqual(5 * 360);
        expect(t - cur).toBeLessThan(6 * 360 + 1e-6);
      }
    // reduced motion: no extra turns
    const instant = landingRotation(0, 7, 30, 0);
    expect(instant).toBeCloseTo(((-7 * 12) % 360 + 360) % 360, 9);
  });

  it('the spin clock counts down the animation’s own 4.5 s (never a server deadline)', () => {
    expect(secondsLeft(4500, 0)).toBe(5);
    expect(secondsLeft(4500, 2500)).toBe(2);
    expect(secondsLeft(4500, 9999)).toBe(0);
    expect(secondsLeft(4500, -5)).toBe(5);
  });
});

describe('Fortune Ring: outcomes', () => {
  it('isWheelOutcome accepts the engine’s outcome and nothing else (legacy rows are never drawn)', () => {
    const b = frBet();
    expect(isWheelOutcome(b.outcome)).toBe(true);
    expect(isWheelOutcome({ roll: '23.13' })).toBe(false);
    expect(isWheelOutcome(null)).toBe(false);
    expect(isWheelOutcome({ ...b.outcome, segment: 30 })).toBe(false);
    expect(isWheelOutcome({ ...b.outcome, segments: 31 })).toBe(false);
    expect(isWheelOutcome({ ...b.outcome, risk: 'extreme' })).toBe(false);
    // the multiplier must be the one the published layout has for that segment
    const o = b.outcome;
    const wrong = money(o.multiplier).isZero() ? '3.00' : '0.00';
    expect(isWheelOutcome({ ...o, multiplier: wrong })).toBe(false);
  });
  it('describes an outcome and reads the multiplier from the published layout (not from the response)', () => {
    const b = frBet('medium', 30, 1);
    const o = b.outcome;
    expect(describeWheelOutcome(o)).toBe(`Medium · 30 segments · segment ${o.segment + 1} → ${ringMult(o.multiplier)}`);
    expect(layoutMultiplier(o)).toBe(layoutOf('medium', 30)[o.segment]);
    expect(describeWheelOutcome({ nope: 1 })).toBe('not in the published Fortune Ring format');
    expect(spinLabel(b)).toBe(ringMult(b.multiplier));
    expect(tierChance(o)).toBe(ringTiers(layoutOf('medium', 30)).find((t) => money(t.multiplier).eq(money(o.multiplier)))!.chance);
  });
  it('net result classes: profit · bet back · nothing back, never "win" for a 0× spin', () => {
    expect(netClassOf('20.00')).toBe('profit');
    expect(netClassOf('0.00')).toBe('even');
    expect(netClassOf('-10.00')).toBe('below');
    expect(netWord({ net: '-10.00', payout: '0.00' })).toBe('no win');
    expect(netWord({ net: '-4.00', payout: '6.00' })).toBe('less than the bet');
    expect(netWord({ net: '0.00', payout: '10.00' })).toBe('bet back');
    expect(netTone('20.00')).toBe('text-text-brand');
    expect(netTone('-1.00')).toBe('text-text-danger');
    expect(ringWinTally([{ payout: '0.00' }, { payout: '15.00' }, { payout: '0.00' }])).toEqual({ won: 1, total: 3 });
    expect(returnedOf([{ stake: '10.00', payout: '15.00' }, { stake: '10.00', payout: '0.00' }])).toEqual({ staked: '20.00', returned: '15.00' });
  });
});

describe('Fortune Ring: the segment draw is recomputed from the stream (the engine’s own rule)', () => {
  it('segmentDerivation (first 4 bytes mod n, rejecting the biased tail) IS wheel.playWheel — for 5 sizes × 3 risks × 40 seeds', () => {
    for (const risk of RING_RISKS)
      for (const n of SEGMENT_OPTIONS)
        for (let i = 0; i < 40; i++) {
          const seed = { serverSeed: SERVER_SEED, clientSeed: `c-${risk}-${n}`, nonce: i };
          const d = segmentDerivation(seed, n);
          const played = wheel.playWheel(seed, { risk, segments: n });
          expect(d.index).toBe(played.segment);
          expect(d.draws[d.draws.length - 1]!.accepted).toBe(true);
          expect(layoutOf(risk, n)[d.index]).toBe(played.multiplier);
        }
  });
  it('a value at or above 2³² − (2³² mod n) would be rejected; the limit is shown', () => {
    const d = segmentDerivation(SEED, 30);
    expect(d.limit).toBe(4_294_967_296 - (4_294_967_296 % 30));
    expect(d.range).toBe(30);
    expect(() => segmentDerivation(SEED, 1)).toThrow();
    expect(ringU32Hex(255)).toBe('0x000000ff');
  });
  it('the stored 10 000 spins of Medium · 30 reproduce the published distribution (50 / 20 / 3.33 / 16.67 / 10 %)', () => {
    const counts = new Map<string, number>();
    const N = 20_000;
    for (let i = 0; i < N; i++) {
      const o = wheel.playWheel({ serverSeed: SERVER_SEED, clientSeed: 'dist', nonce: i }, { risk: 'medium', segments: 30 });
      counts.set(o.multiplier, (counts.get(o.multiplier) ?? 0) + 1);
    }
    const share = (m: string) => ((counts.get(m) ?? 0) / N) * 100;
    expect(share('0.00')).toBeGreaterThan(48.5);
    expect(share('0.00')).toBeLessThan(51.5);
    expect(share('3.00')).toBeGreaterThan(9);
    expect(share('3.00')).toBeLessThan(11);
  });
});

describe('Fortune Ring: the browser verifier (@gp/shared/fair verifyBet)', () => {
  const bet = settle('fortune-ring', { risk: 'medium', segments: 30 }, '10.00');
  const v = verification('fortune-ring', bet);
  it('re-derives the recorded segment, multiplier and payout', () => {
    const check = verifyInBrowser(v, SEED);
    expect(check.ok).toBe(true);
    expect(check.commitmentValid).toBe(true);
    expect(check.matches).toBe(true);
    expect(check.result?.payout).toBe(bet.payout);
  });
  it('a truncated seed fails the commitment and the match; a different nonce re-derives a different stream', () => {
    const bad = verifyInBrowser(v, { ...SEED, serverSeed: SEED.serverSeed.slice(0, 63) });
    expect(bad.matches).toBe(false);
    expect(bad.commitmentValid).toBe(false);
    const other = segmentDerivation({ ...SEED, nonce: SEED.nonce + 1 }, 30);
    expect(other.draws[0]!.u32).not.toBe(segmentDerivation(SEED, 30).draws[0]!.u32);
  });
  it('the segment table says the recorded spin is reproduced for the real seeds and flags a tampered one', () => {
    const o = bet.outcome as unknown as { segments: number; segment: number; risk: 'medium'; multiplier: string };
    const ok = renderToStaticMarkup(<SegmentDerivationTable seed={SEED} recorded={o} />);
    expect(ok).toContain('reproduces the recorded spin');
    expect(ok).toContain('0x');
    const bad = renderToStaticMarkup(<SegmentDerivationTable seed={SEED} recorded={{ ...o, segment: (o.segment + 1) % 30 }} />);
    expect(bad).toContain('does not reproduce the recorded spin');
    expect(bad).toContain('role="alert"');
  });
});

// ── Pool Keno maths ────────────────────────────────────────────────────────────────────────────

describe('Pool Keno: published tables and exact chances', () => {
  it('6 picks · Classic is the GM-07 table: 0 · 0 · 1.10 · 2.50 · 9.00 · 45.00 · 300.00', () => {
    expect(tableOf('classic', 6)).toEqual(['0', '0', '1.1', '2.5', '9', '45', '300']);
    const rows = payTable('classic', 6);
    expect(rows.map((r) => [r.hits, r.multiplier, r.chance, r.zero])).toEqual([
      [0, '0.00', '15.47', true],
      [1, '0.00', '37.13', true],
      [2, '1.10', '32.13', false],
      [3, '2.50', '12.69', false],
      [4, '9.00', '2.38', false],
      [5, '45.00', '0.197', false],
      [6, '300.00', '0.0055', false],
    ]);
  });

  it('GM-07 numbers: 52.60 % of draws pay nothing, top payout 300.00× on 6 of 6, RTP 98.997 % (house edge 1.003 %)', () => {
    const s = kenoStats('classic', 6);
    expect(s.noPay).toEqual({ hits: [0, 1], chance: '52.60' });
    expect(s.top).toEqual({ multiplier: '300.00', hits: 6 });
    expect(s.rtp).toBe('98.997');
    expect(s.edge).toBe('1.003');
    expect(hitsList(s.noPay.hits)).toBe('0 or 1 hit');
  });

  it('every table (4 risks × 1–10 picks): the chances add up to 100 %, RTP is within the published 98.65 – 99.00 %, edge = 100 − RTP', () => {
    expect(KENO_RISKS).toEqual(['low', 'classic', 'medium', 'high']);
    for (const risk of KENO_RISKS)
      for (let p = 1; p <= MAX_PICKS; p++) {
        const total = Array.from({ length: p + 1 }, (_, h) => keno.kenoHitChance(p, h)).reduce((a, b) => a.plus(b), money(0));
        expect(total.toFixed(9)).toBe('1.000000000');
        const rtp = money(kenoRtp(risk, p));
        expect(rtp.gte('98.65')).toBe(true);
        expect(rtp.lte('99.00')).toBe(true);
        expect(money(kenoStats(risk, p).edge).plus(rtp).toFixed(3)).toBe('100.000');
        expect(tableOf(risk, p)).toHaveLength(p + 1);
      }
  });

  it('large multipliers are grouped: 9140 → 9,140.00× (never 9140.00×)', () => {
    expect(kenoMult('9140')).toBe('9,140.00×');
    expect(kenoMult('10000')).toBe('10,000.00×');
    expect(kenoMult('1.1')).toBe('1.10×');
    expect(kenoMult('0')).toBe('0.00×');
    expect(renderToStaticMarkup(<KenoPayTable risk="high" picks={6} hits={null} />)).toContain('9,140.00×');
  });

  it('chance text keeps the precision the rare rows need', () => {
    expect(chanceText(money('15.4719'))).toBe('15.47');
    expect(chanceText(money('0.19696'))).toBe('0.197');
    expect(chanceText(money('0.0054709'))).toBe('0.0055');
    expect(hitChance(6, 6)).toBe('0.0055');
    expect(hitChance(1, 1)).toBe('25.00');
  });

  it('hit lists and words read naturally', () => {
    expect(hitsList([0])).toBe('0 hits');
    expect(hitsList([1])).toBe('1 hit');
    expect(hitsList([0, 1, 2])).toBe('0, 1 or 2 hits');
    expect(hitsList([])).toBe('no hit count');
    expect(hitsWord(1)).toBe('1 hit');
    expect(hitsWord(3)).toBe('3 hits');
    expect(tableName('classic', 6)).toBe('6 picks · Classic');
    expect(tableName('low', 1)).toBe('1 pick · Low');
  });
});

describe('Pool Keno: picking', () => {
  it('toggle adds sorted, removes, and refuses an 11th number instead of swapping silently', () => {
    expect(togglePick([], 17)).toEqual({ picks: [17], blocked: false });
    expect(togglePick([17], 3)).toEqual({ picks: [3, 17], blocked: false });
    expect(togglePick([3, 17], 3)).toEqual({ picks: [17], blocked: false });
    const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(togglePick(ten, 11)).toEqual({ picks: ten, blocked: true });
    expect(togglePick(ten, 10).picks).toHaveLength(9);
    expect(togglePick([1], 0).picks).toEqual([1]);
    expect(togglePick([1], 41).picks).toEqual([1]);
    expect(validPickCount(0)).toBe(false);
    expect(validPickCount(1)).toBe(true);
    expect(validPickCount(10)).toBe(true);
    expect(validPickCount(11)).toBe(false);
  });

  it('quick pick: the requested number of DIFFERENT numbers in 1–40, sorted — for any random source', () => {
    for (const count of [1, 5, 6, 10]) {
      for (let seed = 0; seed < 50; seed++) {
        let state = seed * 7919 + 13;
        const rnd = (max: number) => {
          state = (state * 1103515245 + 12345) % 2147483648;
          return state % max;
        };
        const picks = quickPick(count, rnd);
        expect(picks).toHaveLength(count);
        expect(new Set(picks).size).toBe(count);
        expect(picks.every((n) => n >= 1 && n <= 40)).toBe(true);
        expect([...picks].sort((a, b) => a - b)).toEqual(picks);
      }
    }
    expect(quickPick(99)).toHaveLength(MAX_PICKS);
    expect(quickPick(0)).toHaveLength(1);
    expect(QUICK_PICK_DEFAULT).toBe(6);
  });

  it('the default random source is crypto-random integers in range (rejection sampling, no floats)', () => {
    for (let i = 0; i < 200; i++) {
      const v = cryptoRandomInt(40);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(40);
    }
    expect(cryptoRandomInt(1)).toBe(0);
    expect(() => cryptoRandomInt(0)).toThrow();
    // a quick pick from the real source is a valid ticket
    const picks = quickPick(8);
    expect(new Set(picks).size).toBe(8);
  });

  it('board states: plain · picked · hit · drawn · "not drawn" only once the whole draw is on the board', () => {
    expect(cellState(5, [3, 11], [], false)).toBe('plain');
    expect(cellState(3, [3, 11], [], false)).toBe('picked');
    expect(cellState(3, [3, 11], [3], false)).toBe('hit');
    expect(cellState(8, [3, 11], [3, 8], false)).toBe('drawn');
    expect(cellState(11, [3, 11], [3, 8], false)).toBe('picked'); // still being revealed: not "missed" yet
    expect(cellState(11, [3, 11], [3, 8], true)).toBe('miss');
    expect(ALL_NUMBERS).toHaveLength(40);
    expect(ALL_NUMBERS[0]).toBe(1);
    expect(ALL_NUMBERS[39]).toBe(40);
  });

  it('keyboard: arrows move by one / one row, Home / End jump, nothing leaves 1–40', () => {
    expect(moveFocus(10, 'ArrowRight', 8)).toBe(11);
    expect(moveFocus(10, 'ArrowLeft', 8)).toBe(9);
    expect(moveFocus(10, 'ArrowDown', 8)).toBe(18);
    expect(moveFocus(10, 'ArrowUp', 8)).toBe(2);
    expect(moveFocus(3, 'ArrowUp', 8)).toBe(3);
    expect(moveFocus(38, 'ArrowDown', 8)).toBe(38);
    expect(moveFocus(40, 'ArrowRight', 8)).toBe(40);
    expect(moveFocus(1, 'ArrowLeft', 5)).toBe(1);
    expect(moveFocus(12, 'ArrowDown', 5)).toBe(17);
    expect(moveFocus(12, 'Home', 5)).toBe(1);
    expect(moveFocus(12, 'End', 5)).toBe(40);
    expect(moveFocus(12, 'a', 5)).toBe(12);
  });
});

describe('Pool Keno: outcomes', () => {
  it('isKenoOutcome accepts the engine’s outcome and nothing else (legacy rows are never drawn)', () => {
    const b = knBet();
    expect(isKenoOutcome(b.outcome)).toBe(true);
    expect(isKenoOutcome({ roll: '23.13' })).toBe(false);
    expect(isKenoOutcome(null)).toBe(false);
    const o = b.outcome;
    expect(isKenoOutcome({ ...o, drawn: o.drawn.slice(0, 9) })).toBe(false);
    expect(isKenoOutcome({ ...o, drawn: [...o.drawn.slice(0, 9), o.drawn[0]] })).toBe(false);
    expect(isKenoOutcome({ ...o, picks: [] })).toBe(false);
    expect(isKenoOutcome({ ...o, picks: [3, 3] })).toBe(false);
    expect(isKenoOutcome({ ...o, risk: 'extreme' })).toBe(false);
    // hits must be exactly the picks that were drawn, and the multiplier the table's
    expect(isKenoOutcome({ ...o, hits: [...o.hits, 40] })).toBe(false);
    expect(isKenoOutcome({ ...o, multiplier: '999.00' })).toBe(false);
  });

  it('describes an outcome, the result sentence and the pill', () => {
    const o = { picks: [3, 11, 17, 24, 30, 38], risk: 'classic' as const, drawn: [34, 14, 3, 5, 8, 31, 30, 40, 21, 38], hits: [3, 30, 38], multiplier: '2.50' };
    expect(isKenoOutcome(o)).toBe(true);
    expect(describeKenoOutcome(o)).toBe('6 picks · Classic · 3 hits → 2.50×');
    expect(drawSentence(o)).toBe('3 of your 6 picks were drawn (3, 30, 38)');
    expect(drawSentence({ ...o, hits: [] })).toBe('none of your 6 picks were drawn');
    expect(drawSentence({ ...o, picks: [3], hits: [3] })).toBe('1 of your 1 pick was drawn (3)');
    expect(outcomeChance(o)).toBe('12.69');
    expect(describeKenoOutcome({ nope: 1 })).toBe('not in the published Pool Keno format');
    expect(joinNumbers([3, 11, 30])).toBe('3 · 11 · 30');
    const b = knBet();
    expect(drawLabel(b)).toBe(`${hitsWord(b.outcome.hits.length)} · ${kenoMult(b.multiplier)}`);
    expect(drawLabel({ ...b, outcome: {} as never })).toBe('—');
    expect(kenoWinTally([{ payout: '0.00' }, { payout: '2.50' }])).toEqual({ won: 1, total: 2 });
  });
});

describe('Pool Keno: the draw is recomputed from the stream (the engine’s own shuffle)', () => {
  it('drawSteps (Fisher–Yates over 1…40, first 10) IS keno.kenoDraw — in order, for 200 seeds', () => {
    for (let i = 0; i < 200; i++) {
      const seed = { serverSeed: SERVER_SEED, clientSeed: `k-${i % 7}`, nonce: i };
      const steps = drawSteps(seed);
      expect(steps).toHaveLength(DRAWN);
      expect(steps.map((s) => s.number)).toEqual(keno.kenoDraw(seed));
      expect(new Set(steps.map((s) => s.number)).size).toBe(DRAWN);
      steps.forEach((s, k) => {
        expect(s.step).toBe(k + 1);
        expect(s.range).toBe(40 - k);
        expect(s.offset).toBe(s.u32 % s.range);
        expect(s.from).toBe(k + s.offset + 1);
      });
    }
  });
  it('every number has the same chance: 20 000 draws put each of 1…40 near 25 % (10 of 40)', () => {
    const counts = new Array<number>(41).fill(0);
    const N = 20_000;
    for (let i = 0; i < N; i++) for (const n of keno.kenoDraw({ serverSeed: SERVER_SEED, clientSeed: 'dist', nonce: i })) counts[n]!++;
    for (let n = 1; n <= 40; n++) {
      const share = (counts[n]! / N) * 100;
      expect(share).toBeGreaterThan(23);
      expect(share).toBeLessThan(27);
    }
  });
});

describe('Pool Keno: the browser verifier (@gp/shared/fair verifyBet)', () => {
  const bet = settle('pool-keno', { picks: [3, 11, 17, 24, 30, 38], risk: 'classic' }, '1.00');
  const v = verification('pool-keno', bet);
  it('re-derives the recorded draw, hits, multiplier and payout', () => {
    const check = verifyInBrowser(v, SEED);
    expect(check.ok).toBe(true);
    expect(check.commitmentValid).toBe(true);
    expect(check.matches).toBe(true);
    expect(check.result?.payout).toBe(bet.payout);
  });
  it('a different nonce changes the draw; a truncated seed fails the commitment', () => {
    const wrongNonce = verifyInBrowser(v, { ...SEED, nonce: SEED.nonce + 1 });
    expect(wrongNonce.commitmentValid).toBe(true);
    expect(keno.kenoDraw({ ...SEED, nonce: SEED.nonce + 1 })).not.toEqual(keno.kenoDraw(SEED));
    const bad = verifyInBrowser(v, { ...SEED, serverSeed: SEED.serverSeed.slice(0, 63) });
    expect(bad.matches).toBe(false);
    expect(bad.commitmentValid).toBe(false);
  });
  it('the steps table says all 10 numbers reproduce the recorded draw and flags a tampered one', () => {
    const o = bet.outcome as unknown as { drawn: number[]; picks: number[] };
    const ok = renderToStaticMarkup(<DrawStepsTable seed={SEED} recordedDrawn={o.drawn} picks={o.picks} />);
    expect(ok).toContain('All 10 drawn numbers reproduce the recorded draw');
    const tampered = [...o.drawn];
    tampered[2] = tampered[2] === 40 ? 39 : tampered[2]! + 1;
    const bad = renderToStaticMarkup(<DrawStepsTable seed={SEED} recordedDrawn={tampered} picks={o.picks} />);
    expect(bad).toContain('does not reproduce the recorded draw');
    expect(bad).toContain('role="alert"');
  });
});

// ── rendered states ────────────────────────────────────────────────────────────────────────────

const NEVER_USDT = /USDT/;

describe.each([
  { name: 'Fortune Ring', Game: FortuneRingGame, cta: 'Spin · 10.00 DEMO', before: 'Before you spin', ready: 'Spin · 10.00 DEMO', edge: 'House edge 1.00%' },
  { name: 'Pool Keno', Game: PoolKenoGame, cta: 'Pick 1–10 numbers to bet', before: 'Before you bet', ready: 'Bet 1.00 DEMO', edge: 'House edge 1.00–1.35%' },
])('$name page states', ({ name, Game, cta, before, ready: readyLabel, edge }) => {
  for (const wide of [true, false]) {
    describe(wide ? '1440' : '390', () => {
      beforeEach(() => {
        media.wide = wide;
      });

      it('ready: DEMO credits chip, Fees 0.00, stake-risk note, the primary action — and no USDT anywhere', () => {
        const html = renderWith(<Game />, ready());
        expect(html).toContain(name);
        expect(html).toContain(cta);
        expect(html).toContain(before);
        expect(html).toContain('DEMO credits · no cash value');
        expect(html).toContain('Fees');
        expect(html).toContain('0.00 DEMO');
        expect(html).toContain('You can lose your stake.');
        expect(html).toContain('Provably fair');
        expect(html).toContain(edge);
        expect(html).not.toMatch(NEVER_USDT);
        expect(html).not.toMatch(/real money|cash out|withdraw/i);
      });

      it('guest: "Sign in to play", no balance, no session bar', () => {
        const html = renderWith(<Game />, undefined, GUEST);
        expect(html).toContain('Sign in to play');
        expect(html).not.toContain('data-testid="demo-credits-balance"');
        expect(html).not.toMatch(NEVER_USDT);
      });

      it('loading: the stake stays unvalidated and no insufficient-credits message appears', () => {
        const html = renderWith(<Game />);
        expect(html).toContain(name);
        expect(html).not.toContain('Not enough DEMO credits');
      });

      it('insufficient DEMO credits: the panel says so and offers a reset — the bet is never changed for the player', () => {
        const html = renderWith(<Game />, ready('0.50'));
        expect(html).toContain('Not enough DEMO credits');
        expect(html).toMatch(/Reset to 1,000\.00 DEMO|Reset available hourly/);
        expect(html).not.toContain(readyLabel);
      });

      it('loss limit reached: a notice over the dimmed, inert stage — no new bets', () => {
        const html = renderWith(<Game />, (qc) => {
          qc.setQueryData(gameKeys.credits, credits('900.00', '-100.00'));
          qc.setQueryData(authKeys.accountStatus, account());
          qc.setQueryData(rgKeys.state, RG_LOSS);
        });
        expect(html).toMatch(/loss limit/i);
        expect(html).toContain('inert');
      });

      it('self-excluded / cooling-off: the ERR-05 card, play is paused', () => {
        const html = renderWith(<Game />, (qc) => {
          qc.setQueryData(gameKeys.credits, credits());
          qc.setQueryData(
            authKeys.accountStatus,
            account({
              gate: 'self_excluded',
              selfExclusion: { active: true, startsAt: '2026-11-30T00:00:00Z', endsAt: '2026-12-30T00:00:00Z', kind: 'self_exclusion' },
            } as never),
          );
          qc.setQueryData(rgKeys.state, RG_NONE);
        });
        expect(html).toContain('data-regulatory-state');
        expect(html).toContain('inert');
      });

      it('restricted region: the PUB-21 style notice, no bypass hints', () => {
        const html = renderWith(<Game />, (qc) => {
          qc.setQueryData(gameKeys.credits, credits());
          qc.setQueryData(
            authKeys.accountStatus,
            account({
              gate: 'region',
              region: { current: { code: 'US', name: 'United States', permitted: false }, declared: null, permitted: false },
            } as never),
          );
          qc.setQueryData(rgKeys.state, RG_NONE);
        });
        expect(html).toContain('United States');
        expect(html).toContain('inert');
        const mentions = html.match(/[^.]*\b(VPN|proxy)\b[^.]*/gi) ?? [];
        for (const m of mentions) expect(m).toMatch(/don[’']t use a VPN or proxy/i);
        expect(html).not.toMatch(/bypass|work ?around|change your location/i);
      });
    });
  }
});

describe('Fortune Ring page: pre-spin content (no result wording before a spin has landed)', () => {
  it('shows the ring facts, the legend of the designed ring and the published numbers', () => {
    const html = renderWith(<FortuneRingGame />, ready());
    expect(html).toContain('Ready for the next spin · Space to spin');
    expect(html).toContain('Medium · 30 segments');
    expect(html).toContain('Return to player');
    expect(html).toContain('99.000%');
    expect(html).toContain('Top multiplier');
    expect(html).toContain('3.00× · 10.00% chance');
    expect(html).toContain('No-win segments');
    expect(html).toContain('15 of 30 · 50.00%');
    expect(html).toContain('15 of 30 segments (50.00%) pay 0.00×.');
    for (const t of ['0.00×', '1.50×', '1.70×', '2.00×', '3.00×']) expect(html).toContain(t);
    expect(html).toContain('Ready to spin');
    expect(html).toContain('Before you spin');
    expect(html).toContain('Bet per spin');
    expect(html).toContain('radiogroup');
    expect(html).toContain('Segments');
    expect(html).not.toContain('You won');
    expect(html).not.toContain('No win this spin');
    expect(html).not.toContain('Verify result');
    expect(html).not.toContain('data-testid="result-banner"');
  });
  it('the primary action is a real button with the stake, and a mobile bar repeats it (< 768)', () => {
    media.wide = false;
    const html = renderWith(<FortuneRingGame />, ready());
    expect(html).toContain('data-testid="ring-spin"');
    expect(html).toContain('Medium · 30 segments · top 3.00×');
    expect(html).toContain('You can lose your stake');
  });
});

describe('Pool Keno page: pre-bet content (no result wording before a draw has landed)', () => {
  it('an empty board: 40 numbers, nothing picked, no table claimed, the bet is not offered', () => {
    const html = renderWith(<PoolKenoGame />, ready());
    expect(html).toContain('data-testid="keno-board"');
    for (let n = 1; n <= 40; n++) expect(html).toContain(`aria-label="Number ${n}, not picked"`);
    expect(html).toContain('0 of 10');
    expect(html).toContain('Tap 1–10 numbers on the board');
    expect(html).toContain('Pick 1–10 numbers to see what each number of hits pays');
    expect(html).toContain('Pick 1–10 numbers to see which hit counts pay nothing.');
    expect(html).toContain('Quick pick');
    expect(html).toContain('Clear');
    expect(html).toContain('Bet per draw');
    expect(html).toContain('One bet covers all of your picks');
    expect(html).not.toContain('You won');
    expect(html).not.toContain('Verify result');
    expect(html).not.toContain('data-testid="result-banner"');
  });
  it('the edge is stated per table: 1.00–1.35 % in the header and the how-it-works card, the exact one of the picked table in the panel', () => {
    const html = renderWith(<PoolKenoGame />, ready());
    expect(html).toContain('House edge 1.00–1.35%');
    expect(html).toContain('1.00–1.35% (exact per table) · RTP 98.65–99.00%');
    expect(KENO_CONTENT.rail).toEqual({ houseEdge: '1.00–1.35%', rtp: '98.65–99.00%' });
    expect(kenoStats('classic', 6).edge).toBe('1.003');
  });
  it('mobile board is 5 columns, desktop 8', () => {
    media.wide = false;
    expect(renderWith(<PoolKenoGame />, ready())).toContain('repeat(5, minmax(0, 1fr))');
    media.wide = true;
    expect(renderWith(<PoolKenoGame />, ready())).toContain('repeat(8, minmax(0, 1fr))');
  });
});

describe('Fortune Ring wheel: idle · spinning · landed', () => {
  const view = (state: 'spinning' | 'landed', segment = 18): SpinView => ({
    id: 's1',
    risk: 'medium',
    segments: 30,
    segment,
    multiplier: layoutOf('medium', 30)[segment]!,
    payout: money(layoutOf('medium', 30)[segment]!).times(10).toFixed(2),
    net: money(layoutOf('medium', 30)[segment]!).times(10).minus(10).toFixed(2),
    state,
  });
  const wheelHtml = (spin: SpinView | null, durationMs = 4500) =>
    renderToStaticMarkup(<FortuneWheel risk="medium" segments={30} spin={spin} durationMs={durationMs} onLanded={() => undefined} />);

  it('draws one sector per segment with the published colours; idle reads "Ready to spin"', () => {
    const html = wheelHtml(null);
    expect((html.match(/data-segment="/g) ?? []).length).toBe(30);
    expect(html).toContain('Ready to spin');
    expect(html).toContain('data-state="idle"');
    expect(html).toContain('every segment equally likely');
    expect(html).not.toContain('data-testid="ring-landed-segment"');
    expect(html).toContain('var(--color-mint-500)');
    expect(html).toContain('var(--color-gold-400)');
  });
  it('spinning: "Spinning…", "Result already fixed by your seeds", no multiplier and no highlighted segment (not revealed)', () => {
    const html = wheelHtml(view('spinning'));
    expect(html).toContain('data-state="spinning"');
    expect(html).toContain('Spinning · lands in');
    expect(html).toContain('Result already fixed by your seeds');
    expect(html).not.toContain('data-testid="ring-landed-segment"');
    expect(html).not.toContain('You won');
    expect(html).not.toContain('3.00×');
  });
  it('spinning with reduced motion shows no countdown', () => {
    expect(wheelHtml(view('spinning'), 0)).not.toContain('lands in');
  });
  it('landed: the settled segment is outlined and named; the centre says the multiplier and what it paid', () => {
    const html = wheelHtml(view('landed'));
    expect(html).toContain('data-state="landed"');
    expect(html).toContain('data-testid="ring-landed-segment"');
    expect(html).toContain('Landed on segment 19 · 3.00×');
    expect(html).toContain('3.00×');
    expect(html).toContain('You won');
    expect(html).toContain('30.00');
    expect(html).toContain('the pointer landed on segment 19, 3.00×');
  });
  it('landed on a 0× segment: "No win this spin" — no "You won"', () => {
    const idx = layoutOf('medium', 30).findIndex((m) => money(m).isZero());
    const html = wheelHtml(view('landed', idx));
    expect(html).toContain('No win this spin');
    expect(html).toContain('0.00×');
    expect(html).not.toContain('You won');
  });
  it('loading: skeleton with the connecting line', () => {
    const html = renderToStaticMarkup(<FortuneWheel risk="medium" segments={30} spin={null} durationMs={4500} onLanded={() => undefined} loading />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Connecting to the game server');
  });
  it('legend: every multiplier with its segment count and exact chance; the landed tier is marked', () => {
    const html = renderToStaticMarkup(<RingLegend risk="medium" segments={30} landedMultiplier="3.00" />);
    expect(html).toContain('15 of 30 · 50.00%');
    expect(html).toContain('6 of 30 · 20.00%');
    expect(html).toContain('1 of 30 · 3.33%');
    expect(html).toContain('5 of 30 · 16.67%');
    expect(html).toContain('3 of 30 · 10.00%');
    expect(html).toContain('15/30 · 50%');
    expect(html).toContain('data-landed="true"');
    expect((html.match(/data-landed="true"/g) ?? []).length).toBe(1);
    expect(renderToStaticMarkup(<RingLegend risk="high" segments={10} />)).toContain('9.90×');
  });
});

describe('Pool Keno board: picking · drawing · landed', () => {
  const picks = [3, 11, 17, 24, 30, 38];
  const drawn = [34, 14, 3, 5, 8, 31, 30, 40, 21, 38];
  const draw = (state: 'drawing' | 'landed'): DrawView => ({ id: 'd1', risk: 'classic', picks, drawn, state });
  const board = (d: DrawView | null, shown: number) =>
    renderToStaticMarkup(<KenoBoard picks={picks} draw={d} shown={shown} columns={8} onToggle={() => undefined} />);

  it('picking: your picks are marked, nothing is drawn', () => {
    const html = board(null, 0);
    expect(html).toContain('data-state="picking"');
    for (const n of picks) expect(html).toContain(`aria-label="Number ${n}, your pick"`);
    expect(html).not.toContain('DRAWN');
    expect(html).not.toContain('HIT');
    expect(html).toContain('aria-pressed="true"');
  });
  it('drawing: only the numbers revealed so far are on the board; a pick that has not come up is not "not drawn" yet', () => {
    const html = board(draw('drawing'), 3); // 34, 14, 3 → one hit so far
    expect(html).toContain('data-state="drawing"');
    expect(html).toContain('aria-label="Number 3, hit — drawn and picked"');
    expect(html).toContain('aria-label="Number 34, drawn, not picked"');
    expect(html).toContain('aria-label="Number 14, drawn, not picked"');
    expect(html).toContain('aria-label="Number 5, not picked"'); // 5 is drawn 4th: not on the board yet
    expect(html).toContain('aria-label="Number 11, your pick"');
    expect(html).not.toContain('NOT DRAWN');
  });
  it('landed: hits (check + HIT), drawn-not-picked (DRAWN), picks that never came up (NOT DRAWN) — words, not only colour', () => {
    const html = board(draw('landed'), 10);
    expect(html).toContain('data-state="landed"');
    for (const n of [3, 30, 38]) expect(html).toContain(`aria-label="Number ${n}, hit — drawn and picked"`);
    for (const n of [11, 17, 24]) expect(html).toContain(`aria-label="Number ${n}, your pick, not drawn"`);
    for (const n of [34, 14, 5, 8, 31, 40, 21]) expect(html).toContain(`aria-label="Number ${n}, drawn, not picked"`);
    expect((html.match(/>HIT</g) ?? []).length).toBe(3);
    expect((html.match(/>NOT DRAWN</g) ?? []).length).toBe(3);
    expect((html.match(/>DRAWN</g) ?? []).length).toBe(7);
  });
  it('roving tab stop: exactly one number is in the tab order; disabled boards disable every number', () => {
    const html = board(null, 0);
    expect((html.match(/tabindex="0"/g) ?? []).length).toBe(1);
    const off = renderToStaticMarkup(<KenoBoard picks={picks} draw={null} shown={0} columns={5} disabled onToggle={() => undefined} />);
    expect((off.match(/disabled=""/g) ?? []).length).toBe(40);
  });
  it('at 10 picks the other numbers are marked aria-disabled (refused, never swapped)', () => {
    const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const html = renderToStaticMarkup(<KenoBoard picks={ten} draw={null} shown={0} columns={8} onToggle={() => undefined} />);
    expect((html.match(/aria-disabled="true"/g) ?? []).length).toBe(30);
  });
  it('legend lists the four states', () => {
    const html = renderToStaticMarkup(<KenoLegend />);
    for (const t of ['Your pick', 'Drawn &amp; picked — hit', 'Drawn, not picked', 'Not picked']) expect(html).toContain(t);
  });
  it('paytable: the published row of the table with exact chances; the landed hit count is marked', () => {
    const html = renderToStaticMarkup(<KenoPayTable risk="classic" picks={6} hits={3} />);
    expect(html).toContain('Payout for 6 picks · Classic risk');
    for (const t of ['0.00×', '1.10×', '2.50×', '9.00×', '45.00×', '300.00×', '15.47%', '37.13%', '32.13%', '12.69%', '2.38%', '0.197%', '0.0055%'])
      expect(html).toContain(t);
    expect((html.match(/data-landed="true"/g) ?? []).length).toBe(1);
    expect(html).toContain('aria-current="true"');
    expect(renderToStaticMarkup(<KenoPayTable risk="classic" picks={0} hits={null} />)).toContain('Pick 1–10 numbers to see what each number of hits pays');
    expect(renderToStaticMarkup(<KenoPayTable risk="high" picks={1} hits={null} />)).toContain('Payout for 1 pick · High risk');
  });
});

describe('result banner and recent strips', () => {
  it('profit says "You won", a 1× result "Bet back", nothing back "No win this …", a part back says it is less — never "You won"', () => {
    const win = withResult(frBet(), '30.00', { ...frBet().outcome });
    const html = renderToStaticMarkup(<InstantResultBanner bet={win} noun="spin" detail="Fortune Ring · segment 19" onVerify={() => undefined} />);
    expect(html).toContain('You won');
    expect(html).toContain('30.00');
    expect(html).toContain('+20.00');
    expect(html).toContain('Net profit');
    expect(html).toContain('data-result="profit"');
    expect(html).toContain('Verify result');
    const lose = withResult(frBet(), '0.00', {});
    const l = renderToStaticMarkup(<InstantResultBanner bet={lose} noun="spin" detail="x" />);
    expect(l).toContain('No win this spin');
    expect(l).toContain('data-result="none"');
    expect(l).toContain('Net loss');
    expect(l).not.toContain('You won');
    const even = withResult(knBet(), '1.00', {});
    const e = renderToStaticMarkup(<InstantResultBanner bet={even} noun="draw" detail="x" />);
    expect(e).toContain('Bet back');
    expect(e).toContain('data-result="even"');
    expect(e).not.toContain('You won');
    const part = withResult(knBet(), '0.50', {});
    const p = renderToStaticMarkup(<InstantResultBanner bet={part} noun="draw" detail="x" />);
    expect(p).toContain('less than your bet');
    expect(p).not.toContain('You won');
  });

  it('StageTile renders a label / value pair', () => {
    expect(renderToStaticMarkup(<StageTile label="Ring" value="Medium · 30" testId="t" />)).toContain('data-testid="t"');
  });

  const ringStrip = () => (
    <RecentStrip<FortuneBet>
      slug="fortune-ring"
      id="r1"
      noun="spin"
      nounPlural="spins"
      include={(b) => isWheelOutcome(b.outcome)}
      subtitle={(items) => `Your last ${items.length} spins`}
      pill={spinLabel}
      note={(items) => `Won ${ringWinTally(items).won} of ${items.length}`}
      viewAllHref="/games/fortune-ring/my-bets"
    />
  );
  it('recent strip: pills coloured by net, the note, a link to every bet; legacy rows are left out', () => {
    const items = [frBet('medium', 30, 1), frBet('medium', 30, 2), { ...frBet('medium', 30, 3), outcome: {} as never }];
    const html = renderWith(ringStrip(), (qc) => {
      qc.setQueryData(gameKeys.credits, credits());
      qc.setQueryData(authKeys.accountStatus, account());
      qc.setQueryData(gameKeys.betsPage('fortune-ring', 1, 10), page(items));
    });
    expect(html).toContain('Recent results');
    expect(html).toContain('Your last 2 spins');
    expect(html).toContain('View all');
    expect(html).toContain('/games/fortune-ring/my-bets');
    expect(html).toContain('data-testid="recent-note"');
    expect(html).toContain('FR-10001');
    expect(html).not.toContain('FR-10003');
  });
  it('recent strip: guest → sign in line, loading → skeleton, none yet → empty line, failed → Try again', () => {
    expect(renderWith(ringStrip(), undefined, GUEST)).toContain('Sign in to see your results.');
    expect(renderWith(ringStrip())).toContain('data-slot="skeleton"');
    const empty = renderWith(ringStrip(), (qc) => qc.setQueryData(gameKeys.betsPage('fortune-ring', 1, 10), page([])));
    expect(empty).toContain('No spins yet');
    const failed = renderWith(ringStrip(), (qc) => failQuery(qc, gameKeys.betsPage('fortune-ring', 1, 10)));
    expect(failed).toContain('Couldn’t load your recent spins.');
    expect(failed).toContain('Try again');
  });

  it('segment / hits pills: a neutral dash for a legacy row, segment + multiplier / hits + multiplier for a real one', () => {
    const fr = frBet();
    expect(renderToStaticMarkup(<SegmentPill bet={fr} />)).toContain(`#${fr.outcome.segment + 1}`);
    expect(renderToStaticMarkup(<SegmentPill bet={{ ...fr, outcome: {} as never }} />)).toContain('—');
    const kn = knBet();
    expect(renderToStaticMarkup(<HitsPill bet={kn} />)).toContain(`${kn.outcome.hits.length} of 6`);
    expect(renderToStaticMarkup(<HitsPill bet={{ ...kn, outcome: {} as never }} />)).toContain('—');
  });
});

// ── history + fairness pages ───────────────────────────────────────────────────────────────────

const today = () => instantPeriodFrom('today');

describe.each([
  {
    name: 'My spins',
    Page: MyRingSpinsPage,
    slug: 'fortune-ring',
    items: () => [frBet('medium', 30, 1), frBet('low', 10, 2), frBet('high', 50, 3)],
    tab: 'My spins',
    search: 'Search spin ID or nonce',
    empty: /No spins in this period/,
    failed: /Couldn’t load your spins/,
    chips: ['Profit', 'No win'],
    kpi: '4 profit · 9 no win',
  },
  {
    name: 'My draws',
    Page: MyKenoDrawsPage,
    slug: 'pool-keno',
    items: () => [knBet([3, 11, 17, 24, 30, 38], 'classic', 1), knBet([1, 2, 3], 'low', 2), knBet([5, 10], 'high', 3)],
    tab: 'My draws',
    search: 'Search draw ID or nonce',
    empty: /No draws in this period/,
    failed: /Couldn’t load your draws/,
    chips: ['Profit', 'Bet back', 'No win'],
    kpi: '4 profit · 1 bet back · 9 no win',
  },
])('$name page', ({ Page, slug, items, tab, search, empty, failed, chips, kpi }) => {
  const key = (rows: unknown[]) => (qc: QueryClient) => {
    qc.setQueryData(gameKeys.credits, credits());
    qc.setQueryData(authKeys.accountStatus, account());
    qc.setQueryData(rgKeys.state, RG_NONE);
    qc.setQueryData(gameKeys.betsPage(slug, 1, 10, { from: today() }), page(rows));
    qc.setQueryData(gameKeys.betsPage(slug, 1, 1), page(rows.slice(0, 1)));
  };
  for (const wide of [true, false]) {
    it(`${wide ? '1440 table' : '390 cards'}: filters, KPIs, rows with Verify, export, tabs`, () => {
      media.wide = wide;
      const html = renderWith(<Page />, key(items()));
      expect(html).toContain(tab);
      expect(html).toContain('Today');
      expect(html).toContain('7 days');
      expect(html).toContain('All results');
      expect(html).toContain(search);
      expect(html).toContain('Export CSV');
      expect(html).toContain('Fairness');
      expect(html).toContain('Rules &amp; payouts');
      expect(html).toContain('Fees 0.00');
      for (const b of items()) expect(html).toContain((b as { ref: string }).ref);
      expect(html).toContain(wide ? 'Verify<span class="sr-only"> ' : 'aria-expanded="false"');
      expect(html).not.toMatch(NEVER_USDT);
    });
  }
  it('outcome chips are the NET result (profit · bet back · no win)', () => {
    const html = renderWith(<Page />, key(items()));
    for (const c of chips) expect(html).toContain(c);
    expect(html).toContain(kpi);
    expect(html).toContain('85.71% of wagered');
  });
  it('empty and loading and guest states', () => {
    expect(renderWith(<Page />, key([]))).toMatch(empty);
    const loading = renderWith(<Page />, (qc) => {
      qc.setQueryData(gameKeys.credits, credits());
      qc.setQueryData(authKeys.accountStatus, account());
    });
    expect(loading).toContain('aria-busy="true"');
    const guest = renderWith(<Page />, undefined, GUEST);
    expect(guest).toContain('Sign in');
    expect(guest).toContain('Sign in to see your');
  });
  it('a failed request is an error with Try again — never an empty history', () => {
    const html = renderWith(<Page />, (qc) => {
      qc.setQueryData(gameKeys.credits, credits());
      qc.setQueryData(authKeys.accountStatus, account());
      failQuery(qc, gameKeys.betsPage(slug, 1, 10, { from: today() }));
    });
    expect(html).toMatch(failed);
    expect(html).toContain('Try again');
  });
});

describe.each([
  {
    name: 'Fortune Ring fairness',
    Page: FortuneRingFairnessPage,
    slug: 'fortune-ring' as const,
    bet: () => settle('fortune-ring', { risk: 'medium', segments: 30 }, '10.00'),
    steps: ['Pick the segment', 'Read the ring', 'How the segment is drawn'],
    none: /No spins yet/,
  },
  {
    name: 'Pool Keno fairness',
    Page: PoolKenoFairnessPage,
    slug: 'pool-keno' as const,
    bet: () => settle('pool-keno', { picks: [3, 11, 17, 24, 30, 38], risk: 'classic' }, '1.00'),
    steps: ['Shuffle 1…40', 'Take the first 10', 'How the 10 numbers are drawn'],
    none: /No draws yet/,
  },
])('$name page', ({ Page, slug, bet, steps, none }) => {
  const seeded = (revealed: boolean, tweak?: (v: BetVerification) => BetVerification) => (qc: QueryClient) => {
    const b = bet();
    qc.setQueryData(gameKeys.credits, credits());
    qc.setQueryData(authKeys.accountStatus, account());
    qc.setQueryData(gameKeys.betsPage(slug, 1, 1), page([b]));
    const v = verification(slug, b, revealed);
    qc.setQueryData(gameKeys.verify(b.id), tweak ? tweak(v) : v);
  };
  it('revealed seed: verified in the browser, the steps with this bet’s numbers, your seeds, own-tools lines', () => {
    const html = renderWith(<Page />, seeded(true));
    expect(html).toContain('data-testid="verify-ok"');
    expect(html).toContain('Verified — the result was fixed before you bet');
    expect(html).toContain('Matches commitment');
    expect(html).toContain('Verify with your own tools');
    expect(html).toContain('Your seeds');
    expect(html).toContain('HMAC_SHA256');
    for (const s of steps) expect(html).toContain(s);
    expect(html).toContain('verifyBet()');
    expect(html).toContain('@gp/shared/fair');
    expect(html).not.toMatch(NEVER_USDT);
  });
  it('secret seed: nothing is claimed as verified; "Rotate seeds & reveal" is offered', () => {
    const html = renderWith(<Page />, seeded(false));
    expect(html).toContain('The server seed of this pair is still secret.');
    expect(html).toContain('Rotate seeds &amp; reveal');
    expect(html).not.toContain('data-testid="verify-ok"');
  });
  it('a stored row the published rules can’t replay is a FAILED verification, never a result', () => {
    const html = renderWith(
      <Page />,
      seeded(true, (v) => ({
        ...v,
        bet: { ...v.bet, outcome: { roll: '23.13' } },
        replayable: false,
        matches: false,
        message: 'This bet can’t be re-derived: it does not verify.',
      })),
    );
    expect(html).toContain('data-testid="verify-unreplayable"');
    expect(html).toContain('does not verify');
    expect(html).not.toContain('data-testid="verify-ok"');
  });
  it('no bets yet → says so; guest → sign in', () => {
    const noBets = renderWith(<Page />, (qc) => {
      qc.setQueryData(gameKeys.credits, credits());
      qc.setQueryData(authKeys.accountStatus, account());
      qc.setQueryData(gameKeys.betsPage(slug, 1, 1), page([]));
    });
    expect(noBets).toMatch(none);
    expect(renderWith(<Page />, undefined, GUEST)).toContain('Sign in');
  });
  it('a failed verification request is a readable message with Try again — never a "verified" claim', () => {
    const html = renderWith(<Page />, (qc) => {
      const b = bet();
      qc.setQueryData(gameKeys.credits, credits());
      qc.setQueryData(authKeys.accountStatus, account());
      qc.setQueryData(gameKeys.betsPage(slug, 1, 1), page([b]));
      failQuery(qc, gameKeys.verify(b.id));
    });
    expect(html).toContain('Verify a result');
    expect(html).toContain('Try again');
    expect(html).not.toContain('data-testid="verify-ok"');
  });
  it('while the verification loads: a skeleton, no result claim', () => {
    const html = renderWith(<Page />, (qc) => {
      qc.setQueryData(gameKeys.credits, credits());
      qc.setQueryData(authKeys.accountStatus, account());
      qc.setQueryData(gameKeys.betsPage(slug, 1, 1), page([bet()]));
    });
    expect(html).toContain('data-slot="skeleton"');
    expect(html).not.toContain('data-testid="verify-ok"');
  });
});

// ── details content (PUB-04) ───────────────────────────────────────────────────────────────────

describe('details page content is computed, not typed', () => {
  it('Fortune Ring: the Medium · 30 payout table is the published layout with exact counts, chances and a 10.00 bet', () => {
    const rows = RING_CONTENT.payouts!.rows;
    expect(rows).toEqual([
      ['0.00×', '15 of 30', '50.00%', '0.00 DEMO'],
      ['1.50×', '6 of 30', '20.00%', '15.00 DEMO'],
      ['1.70×', '1 of 30', '3.33%', '17.00 DEMO'],
      ['2.00×', '5 of 30', '16.67%', '20.00 DEMO'],
      ['3.00×', '3 of 30', '10.00%', '30.00 DEMO'],
    ]);
    expect(RING_CONTENT.rules.join(' ')).toContain('15 of 30 (50.00%) pay 0.00×');
    expect(RING_CONTENT.rules.join(' ')).toContain('99.00%');
    expect(RING_CONTENT.payouts!.foot).toContain('29.70×');
  });
  it('Pool Keno: the 6 picks · Classic table is GM-07 with exact chances and a 10.00 bet', () => {
    expect(KENO_CONTENT.payouts!.rows).toEqual([
      ['0 hits', '15.47%', '0.00×', '0.00 DEMO'],
      ['1 hit', '37.13%', '0.00×', '0.00 DEMO'],
      ['2 hits', '32.13%', '1.10×', '11.00 DEMO'],
      ['3 hits', '12.69%', '2.50×', '25.00 DEMO'],
      ['4 hits', '2.38%', '9.00×', '90.00 DEMO'],
      ['5 hits', '0.197%', '45.00×', '450.00 DEMO'],
      ['6 hits', '0.0055%', '300.00×', '3,000.00 DEMO'],
    ]);
    expect(KENO_CONTENT.rules.join(' ')).toContain('52.60%');
    expect(KENO_CONTENT.rules.join(' ')).toContain('98.997%');
  });
  it('both are registered for the details route and say DEMO credits, never USDT', () => {
    expect(GAME_CONTENT['fortune-ring']).toBe(RING_CONTENT);
    expect(GAME_CONTENT['pool-keno']).toBe(KENO_CONTENT);
    expect(contentFor('fortune-ring', 'Wheel', '1.00% house edge')).toBe(RING_CONTENT);
    expect(contentFor('pool-keno', 'Keno', '1.00% house edge')).toBe(KENO_CONTENT);
    for (const c of [RING_CONTENT, KENO_CONTENT]) {
      const text = JSON.stringify(c);
      expect(text).toContain('DEMO credits');
      expect(text).not.toMatch(NEVER_USDT);
      expect(c.heroFacts.length).toBeGreaterThan(0);
      expect(c.pf.steps).toHaveLength(3);
    }
  });
  it('DEFAULT_SEGMENTS is the designed ring and the segment helper agree', () => {
    expect(DEFAULT_SEGMENTS).toBe(30);
    expect(ringStats('medium', DEFAULT_SEGMENTS).tiers).toHaveLength(5);
  });
});
