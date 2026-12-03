/**
 * Pinfall (GM-04) + Skyline (GM-05) — key "games-instant-a". Pure helpers, the browser re-derivation against
 * @gp/shared/fair (same code the server settles with — no duplicated maths), and static renders of every state:
 * guest · loading · ready · insufficient DEMO credits · loss limit reached · self-excluded · region, the board / scene
 * in idle · dropping · landed states, the history and fairness pages. DEMO credits only — no cash value.
 */
import { crash, plinko, playInstant, sha256Hex, type PlinkoOutcome } from '@gp/shared/fair';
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
  usePathname: () => '/games/pinfall',
  useSearchParams: () => new URLSearchParams(),
}));

import { verifyInBrowser } from '@/components/games/kit/verify';
import {
  INSTANT_PERIODS,
  instantPeriodFrom,
  instantVerifyHref,
  normaliseBetSearch,
} from '@/components/games/kit/instant-pages';
import { playStateOf, PLAY_SCREENS } from '@/components/games/kit/registry';
import { GAME_CONTENT, contentFor } from '@/components/games/lobby/game-content';
import { PinfallBoard, type BallView } from '@/components/games/pinfall/pinfall-board';
import { PINFALL_CONTENT } from '@/components/games/pinfall/pinfall-content';
import { PinfallGame } from '@/components/games/pinfall/pinfall-game';
import {
  ROW_OPTIONS,
  RISKS,
  ballAt,
  ballResult,
  betMult,
  binomial,
  boardGeometry,
  bucketChance,
  bucketOdds,
  bucketTone,
  bucketX,
  chanceLabel,
  chanceLine,
  describePinfallOutcome,
  dropDurationMs,
  isPinfallOutcome,
  legendGroups,
  mostLikely,
  pathText,
  pegPositions,
  returnedSummary,
  routePoints,
  rowDecisions,
  rowLabel,
  edgeLabel,
  rtpLabel,
  tableMultiplier,
  tableOf,
  topMultiplier,
  trailPath,
  u32Hex,
  type PinfallBet,
} from '@/components/games/pinfall/pinfall-math';
import { BallBanner, RecentBalls } from '@/components/games/pinfall/pinfall-parts';
import {
  BucketPill,
  MyBallsPage,
  PinfallFairnessPage,
  RowDecisionTable,
} from '@/components/games/pinfall/pinfall-pages';
import { SKYLINE_CONTENT } from '@/components/games/skyline/skyline-content';
import { SkylineGame } from '@/components/games/skyline/skyline-game';
import {
  MAX_TARGET_H,
  MIN_TARGET_H,
  canonicalTarget,
  describeSkylineOutcome,
  exampleLine,
  fromHundredths,
  isSkylineOutcome,
  limboDraw,
  multLabel,
  rollEase,
  rollValue,
  sanitizeTargetInput,
  sceneGeometry,
  sceneHeight,
  sceneY,
  stepTarget,
  targetProblem,
  targetProblemMessage,
  toHundredths,
  winChanceLabel,
  winTally,
  type SkylineBet,
} from '@/components/games/skyline/skyline-math';
import { LiveOdds, RecentRounds } from '@/components/games/skyline/skyline-parts';
import { MyRoundsPage, ResultPill, SkylineFairnessPage } from '@/components/games/skyline/skyline-pages';
import { SkylineScene, type RollView } from '@/components/games/skyline/skyline-scene';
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
/** Put a query into the error state (what a failed request leaves behind). */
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

type Slug = 'pinfall' | 'skyline';
function settle(slug: Slug, params: Record<string, unknown>, stake: string, nonce = 418) {
  const seed = { ...SEED, nonce };
  const r = playInstant(slug, seed, params, stake);
  const bet = {
    id: `b-${slug}-${nonce}`,
    ref: slug === 'pinfall' ? `PF-${10000 + nonce}` : `SK-${10000 + nonce}`,
    game: { slug, name: slug === 'pinfall' ? 'Pinfall' : 'Skyline' },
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
  return bet;
}
function verification(slug: Slug, bet: ReturnType<typeof settle>, revealed = true): BetVerification {
  return {
    bet: bet,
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
const pfBet = (rows = 16, risk: 'low' | 'medium' | 'high' = 'medium', nonce = 418) =>
  settle('pinfall', { rows, risk }, '1.00', nonce) as unknown as PinfallBet;
const skBet = (target = '2.00', nonce = 418) => settle('skyline', { target }, '10.00', nonce) as unknown as SkylineBet;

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
  it('PLAY_SCREENS lists pinfall and skyline, so the lobby tile and the details page offer Play (DEMO credits)', () => {
    expect(PLAY_SCREENS.has('pinfall')).toBe(true);
    expect(PLAY_SCREENS.has('skyline')).toBe(true);
    expect(playStateOf('pinfall')).toBe('playable');
    expect(playStateOf('skyline')).toBe('playable');
  });
});

// ── Pinfall maths ──────────────────────────────────────────────────────────────────────────────

describe('Pinfall: published tables and exact chances', () => {
  it('16 rows Medium is the GM-04 table (100, 33, 10, 4, 3, 1.4, 1, 0.6, 0.3 …) with 17 buckets', () => {
    const t = tableOf(16, 'medium');
    expect(t).toHaveLength(17);
    expect(t.slice(0, 9)).toEqual(['100', '33', '10', '4', '3', '1.4', '1', '0.6', '0.3']);
    expect([...t].reverse()).toEqual([...t]);
  });

  it('every board has rows + 1 buckets for 8–16 rows × low / medium / high', () => {
    expect(ROW_OPTIONS).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16]);
    expect(RISKS).toEqual(['low', 'medium', 'high']);
    for (const rows of ROW_OPTIONS) for (const risk of RISKS) expect(tableOf(rows, risk)).toHaveLength(rows + 1);
  });

  it('binomial / bucket chance are exact: the chance line of 16·Medium matches the design (GM-04)', () => {
    expect(binomial(16, 8)).toBe(12870n);
    expect(binomial(16, 0)).toBe(1n);
    expect(binomial(5, 7)).toBe(0n);
    const line = chanceLine(16, tableOf(16, 'medium')).map((c) => `${c.label} ${c.chance}%`);
    expect(line).toEqual([
      '100× 0.0015%',
      '33× 0.024%',
      '10× 0.18%',
      '4× 0.85%',
      '3× 2.78%',
      '1.4× 6.67%',
      '1× 12.22%',
      '0.6× 17.46%',
      '0.3× 19.64%',
    ]);
    // the chances of all buckets add up to exactly 1
    const all = bucketOdds(16, Array.from({ length: 17 }, (_, k) => k));
    expect(all.num).toBe(all.den);
    expect(chanceLabel({ num: 1n, den: 4n })).toBe('25.00');
    expect(bucketChance(8, 4)).toBe('27.34');
  });

  it('top bucket sums BOTH edges; "most likely" is every bucket that pays ≤ 1×', () => {
    const top = topMultiplier(16, tableOf(16, 'medium'));
    expect(top).toEqual({ multiplier: '100', chance: '0.0031' }); // 2 / 65,536
    const likely = mostLikely(16, tableOf(16, 'medium'));
    expect(likely.from).toBe('0.3');
    expect(likely.to).toBe('1');
    expect(likely.chance).toBe('78.99'); // (12,870 + 2·11,440 + 2·8,008) / 65,536
    expect(likely.buckets).toEqual([6, 7, 8, 9, 10]);
  });

  it('RTP is published exactly: 16·Medium 99.016 %, every other board 98.98 – 99.00 %', () => {
    expect(rtpLabel({ rows: 16, risk: 'medium' })).toBe('99.016');
    for (const rows of ROW_OPTIONS)
      for (const risk of RISKS) {
        if (rows === 16 && risk === 'medium') continue;
        const rtp = Number(rtpLabel({ rows, risk }));
        expect(rtp).toBeGreaterThanOrEqual(98.98);
        expect(rtp).toBeLessThanOrEqual(99.0);
      }
    // the published plinko.plinkoRtp is what the label shows (truncated to 3 dp, never rounded up)
    expect(plinko.plinkoRtp({ rows: 16, risk: 'medium' }).times(100).toFixed(3)).toBe('99.016');
  });
});

describe('Pinfall: bucket colours and legend', () => {
  it('colour follows the multiplier: ≤ 1× grey · < 4× green · < 30× amber · ≥ 30× red', () => {
    expect(['100', '33', '10', '4', '3', '1.4', '1', '0.6', '0.3'].map(bucketTone)).toEqual([
      'red',
      'red',
      'amber',
      'amber',
      'green',
      'green',
      'grey',
      'grey',
      'grey',
    ]);
  });
  it('the mobile legend is the GM-04 pills: 100× · 33× | 10× · 4× | 3× · 1.4× | 1× · 0.6× · 0.3× (centre)', () => {
    const g = legendGroups(16, tableOf(16, 'medium'));
    expect(g.map((x) => `${x.text}${x.centre ? ' (centre)' : ''}`)).toEqual([
      '100× · 33×',
      '10× · 4×',
      '3× · 1.4×',
      '1× · 0.6× · 0.3× (centre)',
    ]);
    // an odd number of rows has two centre buckets with the same multiplier: listed once
    const odd = legendGroups(15, tableOf(15, 'medium'));
    expect(odd[odd.length - 1]!.centre).toBe(true);
  });
});

describe('Pinfall: board geometry and the ball path', () => {
  it('row r has r + 3 pegs; there are rows + 1 buckets between the last row’s pegs', () => {
    for (const rows of ROW_OPTIONS) {
      const g = boardGeometry(rows);
      const pegs = pegPositions(g);
      expect(pegs).toHaveLength(Array.from({ length: rows }, (_, r) => r + 3).reduce((a, b) => a + b, 0));
      expect(pegs.every((p) => p.x >= 0 && p.x <= g.width && p.y <= g.bucketTop)).toBe(true);
      // the last bucket sits inside the board
      expect(bucketX(g, rows) + g.bucketWidth / 2).toBeLessThanOrEqual(g.width);
      expect(bucketX(g, 0) - g.bucketWidth / 2).toBeGreaterThanOrEqual(0);
    }
  });

  it('the ball ends exactly above the bucket the server settled — for every path', () => {
    for (const rows of [8, 12, 16]) {
      const g = boardGeometry(rows);
      for (let nonce = 0; nonce < 60; nonce++) {
        const o = playInstant('pinfall', { ...SEED, nonce }, { rows, risk: 'medium' }, '1.00').outcome as unknown as PlinkoOutcome;
        const end = ballAt(g, o.path, 1);
        expect(end.x).toBeCloseTo(bucketX(g, o.bucket), 6);
        expect(end.y).toBeLessThan(g.bucketTop);
        const pts = routePoints(g, o.path);
        expect(pts).toHaveLength(rows + 2);
        // every step moves half a spacing left or right of the previous peg, one row down
        for (let r = 1; r <= rows; r++) {
          expect(Math.abs(pts[r + 1]!.x - pts[r]!.x)).toBeCloseTo(g.spacing / 2, 6);
        }
      }
    }
  });

  it('progress 0 is the drop point; the ball only ever moves down; the trail grows with progress', () => {
    const g = boardGeometry(16);
    const path = [0, 1, 1, 0, 1, 0, 0, 1, 1, 1, 0, 0, 1, 0, 1, 1];
    expect(ballAt(g, path, 0)).toMatchObject({ x: g.cx, hits: 0 });
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const y = ballAt(g, path, i / 100).y;
      expect(y).toBeGreaterThanOrEqual(prev);
      prev = y;
    }
    expect(trailPath(g, path, 0).startsWith('M')).toBe(true);
    expect(trailPath(g, path, 1).split('L').length).toBeGreaterThan(trailPath(g, path, 0.3).split('L').length);
    expect(ballAt(g, path, 1.7)).toEqual(ballAt(g, path, 1));
  });

  it('timing: one segment per row, and the label reads the animation’s own progress', () => {
    expect(dropDurationMs(16)).toBe(17 * 110);
    expect(dropDurationMs(8)).toBe(9 * 110);
    expect(rowLabel(16, 0)).toBe('Row 1 of 16 · landing in ≈ 1.9 s');
    expect(rowLabel(16, 0.5)).toBe('Row 8 of 16 · landing in ≈ 1.0 s');
    expect(rowLabel(16, 1)).toBe('Row 16 of 16 · landing in ≈ 0.0 s');
  });
});

describe('Pinfall: outcomes and rows', () => {
  it('isPinfallOutcome accepts the engine’s outcome and nothing else (legacy rows are never drawn)', () => {
    const o = playInstant('pinfall', SEED, { rows: 12, risk: 'high' }, '1.00').outcome;
    expect(isPinfallOutcome(o)).toBe(true);
    expect(isPinfallOutcome({ ...o, path: [1, 0] })).toBe(false);
    expect(isPinfallOutcome({ ...o, bucket: 13 })).toBe(false);
    expect(isPinfallOutcome({ ...o, risk: 'extreme' })).toBe(false);
    expect(isPinfallOutcome({ roll: '23.13', target: '49.00' })).toBe(false);
    expect(isPinfallOutcome(null)).toBe(false);
  });

  it('a bucket under 1× is never a "win": profit · bet back · less than the bet', () => {
    expect(ballResult('3.00')).toBe('profit');
    expect(ballResult('0.00')).toBe('even');
    expect(ballResult('-0.70')).toBe('below');
    expect(betMult('1.4000')).toBe('1.40×');
    expect(betMult(null)).toBe('—');
  });

  it('describes an outcome and reads the multiplier from the published table', () => {
    const b = pfBet(16, 'medium');
    const o = b.outcome as PlinkoOutcome;
    expect(describePinfallOutcome(o as never)).toBe(
      `16 rows · Medium · bucket ${o.bucket + 1} of 17 → ${betMult(o.multiplier)}`,
    );
    expect(tableMultiplier(o)).toBe(tableOf(16, 'medium')[o.bucket]);
    expect(describePinfallOutcome({})).toBe('not in the published Pinfall format');
    expect(pathText([0, 1, 1, 0])).toBe('L R R L');
  });

  it('returned summary adds payouts and stakes as decimals (never floats)', () => {
    expect(
      returnedSummary([
        { stake: '1.00', payout: '1.40' },
        { stake: '1.00', payout: '0.30' },
        { stake: '1.10', payout: '0.10' },
      ]),
    ).toEqual({ staked: '3.10', returned: '1.80' });
  });
});

describe('Pinfall: every row decision is recomputed from the stream', () => {
  it('row r reads 4 bytes and u32 mod 2 IS the engine’s decision — for 9 board sizes × 60 seeds', () => {
    for (const rows of ROW_OPTIONS)
      for (let nonce = 0; nonce < 60; nonce++) {
        const seed = { ...SEED, nonce };
        const o = playInstant('pinfall', seed, { rows, risk: 'low' }, '1.00').outcome as unknown as PlinkoOutcome;
        const d = rowDecisions(seed, o.path);
        expect(d).toHaveLength(rows);
        d.forEach((r, i) => {
          expect(r.bit).toBe(o.path[i]);
          expect(r.decision).toBe(o.path[i]);
          expect(r.block).toBe(Math.floor((i * 4) / 32));
        });
        expect(d[d.length - 1]!.rights).toBe(o.bucket);
      }
  });
  it('u32Hex pads to 8 hex digits', () => {
    expect(u32Hex(255)).toBe('0x000000ff');
    expect(u32Hex(0xdeadbeef)).toBe('0xdeadbeef');
  });
});

describe('Pinfall: the browser verifier (@gp/shared/fair verifyBet)', () => {
  const bet = settle('pinfall', { rows: 16, risk: 'medium' }, '1.00');
  const v = verification('pinfall', bet);
  it('re-derives the recorded path, bucket, multiplier and payout', () => {
    const r = verifyInBrowser(v, { ...SEED, nonce: 418 });
    expect(r.matches).toBe(true);
    expect(r.commitmentValid).toBe(true);
    const o = r.result!.outcome as unknown as PlinkoOutcome;
    expect(o.path).toEqual((bet.outcome as unknown as PlinkoOutcome).path);
    expect(r.result!.payout).toBe(bet.payout);
  });
  it('a different nonce or a truncated seed fails', () => {
    expect(verifyInBrowser(v, { ...SEED, nonce: 419 }).matches).toBe(
      // a different nonce may land in the same bucket by chance, but the path must differ from the recorded one
      JSON.stringify(
        (verifyInBrowser(v, { ...SEED, nonce: 419 }).result?.outcome as unknown as PlinkoOutcome).path,
      ) === JSON.stringify((bet.outcome as unknown as PlinkoOutcome).path),
    );
    const bad = verifyInBrowser(v, { ...SEED, nonce: 418, serverSeed: SERVER_SEED.slice(0, 63) });
    expect(bad.commitmentValid).toBe(false);
    expect(bad.matches).toBe(false);
  });
  it('the row table says "All 16 row decisions reproduce" for the real path and flags a tampered one', () => {
    const path = (bet.outcome as unknown as PlinkoOutcome).path;
    const ok = renderToStaticMarkup(<RowDecisionTable seed={{ ...SEED, nonce: 418 }} recordedPath={path} recomputedPath={path} />);
    expect(ok).toContain('All 16 row decisions reproduce the recorded ball.');
    expect(ok.match(/aria-label="matches the recorded ball"/g)!.length).toBe(16);
    const tampered = path.map((d, i) => (i === 3 ? 1 - d : d));
    const bad = renderToStaticMarkup(<RowDecisionTable seed={{ ...SEED, nonce: 418 }} recordedPath={tampered} recomputedPath={path} />);
    expect(bad).toContain('At least one row decision does not reproduce the recorded ball.');
    expect(bad).toContain('does not match the recorded ball');
  });
});

// ── Skyline maths ──────────────────────────────────────────────────────────────────────────────

describe('Skyline: target input', () => {
  it('sanitises while typing: two decimals, one dot, digits only, no leading zeros', () => {
    expect(sanitizeTargetInput('2')).toBe('2');
    expect(sanitizeTargetInput('2.')).toBe('2.');
    expect(sanitizeTargetInput('2,5')).toBe('2.5');
    expect(sanitizeTargetInput('2.555')).toBe('2.55');
    expect(sanitizeTargetInput('2..5')).toBe('2.5');
    expect(sanitizeTargetInput('abc1.2x')).toBe('1.2');
    expect(sanitizeTargetInput('007')).toBe('7');
    expect(sanitizeTargetInput('12345')).toBe('');
  });
  it('integer hundredths, no floats: "2.5" → 250, "1000" → 100000', () => {
    expect(toHundredths('2')).toBe(200);
    expect(toHundredths('2.5')).toBe(250);
    expect(toHundredths('2.05')).toBe(205);
    expect(toHundredths('1000.00')).toBe(100_000);
    expect(toHundredths('')).toBeNull();
    expect(toHundredths('1.234')).toBeNull();
    expect(fromHundredths(101)).toBe('1.01');
    expect(fromHundredths(100_000)).toBe('1000.00');
  });
  it('published range 1.01× – 1,000.00×: empty / below / above are problems with a message each', () => {
    expect(MIN_TARGET_H).toBe(101);
    expect(MAX_TARGET_H).toBe(100_000);
    expect(targetProblem('')).toEqual({ kind: 'empty' });
    expect(targetProblem('.')).toEqual({ kind: 'empty' });
    expect(targetProblem('1.00')).toEqual({ kind: 'below_min' });
    expect(targetProblem('1.01')).toBeNull();
    expect(targetProblem('1000')).toBeNull();
    expect(targetProblem('1000.01')).toEqual({ kind: 'above_max' });
    expect(targetProblemMessage(targetProblem('1.00'))).toBe('The lowest target is 1.01×.');
    expect(targetProblemMessage(targetProblem('2000'))).toBe('The highest target is 1,000.00×.');
    expect(targetProblemMessage(targetProblem(''))).toBe('Enter a target from 1.01× to 1,000.00×.');
    expect(targetProblemMessage(null)).toBeNull();
  });
  it('canonical target and ↑ ↓ steps (0.10×, Shift 1.00×) stay inside the range', () => {
    expect(canonicalTarget('2.5')).toBe('2.50');
    expect(canonicalTarget('1')).toBeNull();
    expect(stepTarget('2.00', 1)).toBe('2.10');
    expect(stepTarget('2.00', -1)).toBe('1.90');
    expect(stepTarget('2.00', 1, 100)).toBe('3.00');
    expect(stepTarget('1.05', -1)).toBe('1.01');
    expect(stepTarget('999.99', 1)).toBe('1000.00');
  });
});

describe('Skyline: odds are 99 ÷ target (exact, decimal.js)', () => {
  it('win chance: 2.00× → 49.50 % · 10.00× → 9.90 % · 1.01× → 98.02 % · 1,000× → 0.099 %', () => {
    expect(winChanceLabel('2.00')).toBe('49.50');
    expect(winChanceLabel('10.00')).toBe('9.90');
    expect(winChanceLabel('1.01')).toBe('98.02');
    expect(winChanceLabel('1000.00')).toBe('0.099');
    expect(winChanceLabel('3.00')).toBe('33.00');
    expect(exampleLine()).toBe('10.00× wins 9.90% of the time');
    expect(multLabel('1000.00')).toBe('1,000.00×');
    expect(multLabel('3.47')).toBe('3.47×');
  });
  it('the label agrees with the engine’s limboWinChance for every target on a grid', () => {
    for (const h of [101, 150, 199, 200, 333, 500, 999, 1000, 5000, 100_000]) {
      const t = fromHundredths(h);
      const exact = crash.limboWinChance(t);
      expect(Math.abs(Number(winChanceLabel(t)) - exact.toNumber())).toBeLessThan(exact.lt(1) ? 0.0006 : 0.006);
    }
  });
});

describe('Skyline: the count-up ends on the server’s result and never lasts longer for a win', () => {
  it('rollValue goes from 1.00× to exactly the result, monotonic, never above it', () => {
    for (const result of ['1.00', '1.08', '2.00', '3.47', '12.06', '999.99', '1000000.00']) {
      expect(rollValue(result, 1)).toBe(result);
      expect(rollValue(result, 2)).toBe(result);
      let prev = money('1.00');
      for (let i = 0; i <= 50; i++) {
        const v = money(rollValue(result, i / 50));
        expect(v.gte(prev)).toBe(true);
        expect(v.lte(money(result))).toBe(true);
        prev = v;
      }
    }
    expect(rollValue('3.47', 0)).toBe('1.00');
    expect(rollEase(0)).toBe(0);
    expect(rollEase(1)).toBe(1);
  });
  it('scene scale: 1.00× on the roof, 100×+ at the top, the target line and the rocket share one scale', () => {
    expect(sceneHeight('1.00')).toBe(0);
    expect(sceneHeight('100.00')).toBe(1);
    expect(sceneHeight('1000.00')).toBe(1);
    expect(sceneHeight('10.00')).toBeCloseTo(0.5, 6);
    const g = sceneGeometry(760, 380);
    expect(sceneY(g, '1.00')).toBe(g.roofY);
    expect(sceneY(g, '500.00')).toBe(g.topY);
    expect(sceneY(g, '2.00')).toBeLessThan(sceneY(g, '1.50'));
    expect(g.buildings.length).toBeGreaterThan(8);
    expect(g.buildings.every((b) => b.x + b.w <= g.width)).toBe(true);
  });
});

describe('Skyline: the displayed formula is the engine’s', () => {
  it('limboDraw (the verifier’s two numbers) reproduces crash.limboResult for 300 seeds', () => {
    for (let nonce = 0; nonce < 300; nonce++) {
      const seed = { ...SEED, nonce };
      const { hundredths } = limboDraw(seed);
      const clamped = hundredths < 100n ? 100n : hundredths > 100_000_000n ? 100_000_000n : hundredths;
      expect(money(crash.limboResult(seed)).times(100).eq(money(clamped.toString()))).toBe(true);
    }
  });
  it('isSkylineOutcome / describe / tally', () => {
    const win = skBet('2.00', 3);
    const lose = skBet('3.00', 5);
    for (const b of [win, lose]) expect(isSkylineOutcome(b.outcome)).toBe(true);
    expect(isSkylineOutcome({ roll: '1.00' })).toBe(false);
    const o = win.outcome as unknown as { result: string; target: string };
    expect(describeSkylineOutcome(o)).toContain(`target ${multLabel(o.target)}`);
    expect(describeSkylineOutcome({})).toBe('not in the published Skyline format');
    const tally = winTally([skBet('2.00', 1), skBet('2.00', 2), skBet('2.00', 3)]);
    expect(tally.total).toBe(3);
    expect(tally.target).toBe('2.00');
    expect(winTally([skBet('2.00', 1), skBet('3.00', 2)]).target).toBeNull();
  });
  it('the browser verifier reproduces result and payout; a wrong nonce or seed does not', () => {
    const bet = settle('skyline', { target: '2.00' }, '10.00');
    const v = verification('skyline', bet);
    const r = verifyInBrowser(v, { ...SEED, nonce: 418 });
    expect(r.matches).toBe(true);
    expect((r.result!.outcome as { result: string }).result).toBe((bet.outcome as unknown as { result: string }).result);
    expect(r.result!.payout).toBe(bet.payout);
    const wrongSeed = verifyInBrowser(v, { ...SEED, nonce: 418, serverSeed: 'f'.repeat(64) });
    expect(wrongSeed.commitmentValid).toBe(false);
    expect(wrongSeed.matches).toBe(false);
  });
  it('payout is stake × target truncated; a loss pays 0.00', () => {
    const w = playInstant('skyline', { ...SEED, nonce: 0 }, { target: '1.01' }, '0.10');
    // 1.01× at 0.10 → 0.101; the engine truncates to 6 decimals, never rounds up
    expect(['0.00', '0.101']).toContain(w.payout);
  });
});

describe('shared history helpers', () => {
  it('normaliseBetSearch: reference by prefix or a nonce, nothing else', () => {
    expect(normaliseBetSearch('PF', 'PF-71206')).toBe('PF-71206');
    expect(normaliseBetSearch('PF', ' pf71206 ')).toBe('PF-71206');
    expect(normaliseBetSearch('PF', '418')).toBe('418');
    expect(normaliseBetSearch('PF', 'SK-71206')).toBeNull();
    expect(normaliseBetSearch('SK', 'SK-55871')).toBe('SK-55871');
    expect(normaliseBetSearch('SK', 'drop table')).toBeNull();
    expect(normaliseBetSearch('SK', '')).toBeNull();
  });
  it('periods start at 00:00 UTC / 7 / 30 days back; "all" has no bound', () => {
    const now = new Date('2026-11-30T18:44:06Z');
    expect(instantPeriodFrom('today', now)).toBe('2026-11-30T00:00:00.000Z');
    expect(instantPeriodFrom('7d', now)).toBe('2026-11-23T18:44:06.000Z');
    expect(instantPeriodFrom('30d', now)).toBe('2026-10-31T18:44:06.000Z');
    expect(instantPeriodFrom('all', now)).toBeUndefined();
    expect(INSTANT_PERIODS.map((p) => p.id)).toEqual(['today', '7d', '30d', 'all']);
    expect(instantVerifyHref({ routes: { play: '', myBets: '', fairness: '/games/pinfall/fairness' } }, 'a b')).toBe(
      '/games/pinfall/fairness?bet=a%20b',
    );
  });
});

// ── rendered states ────────────────────────────────────────────────────────────────────────────

const NEVER_USDT = /USDT/;

describe.each([
  { name: 'Pinfall', Game: PinfallGame, cta: 'Drop ball · 1.00 DEMO', before: 'Before you drop', stake: '1.00', edge: 'House edge 0.984%' },
  { name: 'Skyline', Game: SkylineGame, cta: 'Bet 10.00 DEMO', before: 'Before you bet', stake: '10.00', edge: 'House edge 1.00%' },
])('$name page states', ({ name, Game, cta, before, edge }) => {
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

      it('loading: the stake stays unvalidated and the primary action is not offered as ready', () => {
        const html = renderWith(<Game />);
        expect(html).toContain(name);
        expect(html).not.toContain('Not enough DEMO credits');
      });

      it('insufficient DEMO credits: the panel says so and offers a reset — the bet is never changed for the player', () => {
        const html = renderWith(<Game />, ready('0.50'));
        expect(html).toContain('Not enough DEMO credits');
        expect(html).toMatch(/Reset to 1,000\.00 DEMO|Reset available hourly/);
        expect(html).not.toContain(cta);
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
        // the only mention is the one allowed sentence (Figma decision #26): please DON'T use a VPN or proxy
        const mentions = html.match(/[^.]*\b(VPN|proxy)\b[^.]*/gi) ?? [];
        for (const m of mentions) expect(m).toMatch(/don[’']t use a VPN or proxy/i);
        expect(html).not.toMatch(/bypass|work ?around|change your location/i);
      });
    });
  }
});

describe('Pinfall board: idle · dropping · landed', () => {
  const noop = () => undefined;
  it('draws rows + 1 buckets with their published multipliers for every board', () => {
    for (const rows of ROW_OPTIONS)
      for (const risk of RISKS) {
        const html = renderToStaticMarkup(<PinfallBoard rows={rows} risk={risk} ball={null} onLanded={noop} />);
        expect(html.match(/data-bucket=/g)).toHaveLength(rows + 1);
        for (const m of tableOf(rows, risk)) expect(html).toContain(`${m}×`);
        expect(html).toContain('Drop point');
        expect(html).toContain('data-state="idle"');
        expect(html).toContain('Chance per bucket, edge → centre');
      }
  });

  it('16·Medium idle shows the exact GM-04 chance line', () => {
    const html = renderToStaticMarkup(<PinfallBoard rows={16} risk="medium" ball={null} onLanded={noop} />);
    expect(html).toContain('100× 0.0015%');
    expect(html).toContain('0.3× 19.64%');
    expect(html).toContain('1.4× 6.67%');
  });

  it('dropping: the ball is on the board and no bucket is highlighted (the result is not revealed)', () => {
    const b = pfBet(16, 'medium');
    const o = b.outcome as PlinkoOutcome;
    const ball: BallView = { id: b.id, path: o.path, bucket: o.bucket, rows: 16, state: 'dropping' };
    const html = renderToStaticMarkup(<PinfallBoard rows={16} risk="medium" ball={ball} onLanded={noop} />);
    expect(html).toContain('data-state="dropping"');
    expect(html).toContain('data-testid="pinfall-ball"');
    expect(html).not.toContain('data-landed');
    expect(html).not.toContain('Landed in');
    expect(html).not.toMatch(/The last ball landed/);
  });

  it('landed: the settled bucket is highlighted and named; the tag shows the landed bet’s own numbers', () => {
    const b = pfBet(16, 'medium');
    const o = b.outcome as PlinkoOutcome;
    const ball: BallView = { id: b.id, path: o.path, bucket: o.bucket, rows: 16, state: 'landed' };
    const html = renderToStaticMarkup(
      <PinfallBoard rows={16} risk="medium" ball={ball} onLanded={noop} landedLabel={`Landed in ${o.multiplier}× · paid ${b.payout} DEMO`} />,
    );
    expect(html).toContain('data-state="landed"');
    expect(html.match(/data-landed/g)).toHaveLength(1);
    expect(html).toContain(`bucket ${o.bucket + 1} of 17`);
    expect(html).toContain(`paid ${b.payout} DEMO`);
  });

  it('a ball from another board is not drawn on this one', () => {
    const b = pfBet(12, 'low');
    const o = b.outcome as PlinkoOutcome;
    const ball: BallView = { id: b.id, path: o.path, bucket: o.bucket, rows: 12, state: 'landed' };
    const html = renderToStaticMarkup(<PinfallBoard rows={16} risk="low" ball={ball} onLanded={noop} />);
    expect(html).toContain('data-state="idle"');
    expect(html).not.toContain('data-testid="pinfall-ball"');
  });

  it('colour legend for the mobile frame is rendered (hidden ≥ 768)', () => {
    const html = renderToStaticMarkup(<PinfallBoard rows={16} risk="medium" ball={null} onLanded={noop} />);
    expect(html).toContain('1× · 0.6× · 0.3× (centre)');
    expect(html).toContain('@[480px]:hidden');
  });
});

describe('Pinfall result banner and recent balls', () => {
  it('profit says "You won", a 1× ball "Bet back", a bucket under 1× says it paid LESS than the bet — never "You won"', () => {
    const base = pfBet();
    const profit = renderToStaticMarkup(<BallBanner bet={{ ...base, payout: '4.00', net: '3.00', multiplier: '4.0000', outcome: { ...base.outcome, bucket: 13, multiplier: '4.00' } }} />);
    expect(profit).toContain('data-result="profit"');
    expect(profit).toContain('You won');
    expect(profit).toContain('Net profit');
    const even = renderToStaticMarkup(<BallBanner bet={{ ...base, payout: '1.00', net: '0.00', multiplier: '1.0000' }} />);
    expect(even).toContain('data-result="even"');
    expect(even).toContain('Bet back');
    const below = renderToStaticMarkup(<BallBanner bet={{ ...base, payout: '0.30', net: '-0.70', multiplier: '0.3000', win: true }} />);
    expect(below).toContain('data-result="below"');
    expect(below).toContain('less than your bet');
    expect(below).not.toContain('You won');
    expect(below).toContain('Net result');
  });

  it('recent balls: pills coloured by net, the honest "returned X on Y staked" line, a link to every ball', () => {
    const a = { ...pfBet(16, 'medium', 1), stake: '1.00', payout: '1.40', net: '0.40', multiplier: '1.4000' };
    const b = { ...pfBet(16, 'medium', 2), stake: '1.00', payout: '0.30', net: '-0.70', multiplier: '0.3000' };
    const html = renderWith(<RecentBalls />, (qc) => qc.setQueryData(gameKeys.betsPage('pinfall', 1, 10), page([a, b])));
    expect(html).toContain('Your last 2 balls · 16 rows · Medium · 1.00 each');
    expect(html).toContain('2 balls returned 1.70 DEMO on 2.00 staked');
    expect(html).toContain('1.40×');
    expect(html).toContain('0.30×');
    expect(html).toContain('View all');
  });

  it('recent balls: guest → sign in line, none yet → empty line', () => {
    expect(renderWith(<RecentBalls />, undefined, GUEST)).toContain('Sign in to see your results.');
    const empty = renderWith(<RecentBalls />, (qc) => qc.setQueryData(gameKeys.betsPage('pinfall', 1, 10), page([])));
    expect(empty).toContain('No balls yet');
  });

  it('bucket pill: neutral dash for a legacy row, bucket + multiplier for a real one', () => {
    expect(renderToStaticMarkup(<BucketPill bet={{ ...pfBet(), outcome: { roll: '1.00' } as never }} />)).toContain('—');
    const html = renderToStaticMarkup(<BucketPill bet={pfBet()} />);
    expect(html).toMatch(/#\d+/);
  });
});

describe('Skyline scene: idle · rolling · landed', () => {
  const noop = () => undefined;
  const roll = (state: RollView['state'], win: boolean): RollView => ({
    id: 'r1',
    result: win ? '3.47' : '1.32',
    target: '2.00',
    win,
    payout: win ? '20.00' : '0.00',
    state,
  });

  it('idle: the target line and the target as the readout, with its win chance', () => {
    const html = renderToStaticMarkup(<SkylineScene roll={null} target="2.00" winChance="49.50" onLanded={noop} />);
    expect(html).toContain('data-state="idle"');
    expect(html).toContain('2.00×');
    expect(html).toContain('Target 2.00×');
    expect(html).toContain('wins 49.50% of the time');
  });
  it('invalid target: no target line, the range is spelled out', () => {
    const html = renderToStaticMarkup(<SkylineScene roll={null} target={null} winChance={null} onLanded={noop} />);
    expect(html).toContain('Set a target from 1.01× to 1,000.00×');
    expect(html).not.toContain('Target 2.00×');
  });
  it('rolling: neutral readout, no win / lose wording yet (the result is not revealed)', () => {
    const html = renderToStaticMarkup(<SkylineScene roll={roll('rolling', true)} target="2.00" winChance="49.50" onLanded={noop} />);
    expect(html).toContain('data-state="rolling"');
    expect(html).toContain('Rising to the server’s result…');
    expect(html).not.toMatch(/reached|stake lost|text-text-success|text-text-danger/);
    expect(html).not.toContain('3.47×');
  });
  it('landed win: the result, "Target 2.00× reached · paid 20.00 DEMO"', () => {
    const html = renderToStaticMarkup(<SkylineScene roll={roll('landed', true)} target="2.00" winChance="49.50" onLanded={noop} />);
    expect(html).toContain('data-state="win"');
    expect(html).toContain('3.47×');
    expect(html).toContain('Target 2.00× reached · paid 20.00 DEMO');
  });
  it('landed lose: "Below your 2.00× target · stake lost" — red, with an icon and words (not colour alone)', () => {
    const html = renderToStaticMarkup(<SkylineScene roll={roll('landed', false)} target="2.00" winChance="49.50" onLanded={noop} />);
    expect(html).toContain('data-state="lose"');
    expect(html).toContain('1.32×');
    expect(html).toContain('Below your 2.00× target · stake lost');
    expect(html).toContain('text-text-danger');
  });
  it('loading: skeleton with the connecting line', () => {
    const html = renderToStaticMarkup(<SkylineScene loading roll={null} target="2.00" winChance="49.50" onLanded={noop} />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Connecting to the game server');
  });
  it('mobile scene is the narrower geometry', () => {
    media.wide = false;
    const html = renderToStaticMarkup(<SkylineScene roll={null} target="2.00" winChance="49.50" onLanded={noop} />);
    expect(html).toContain('viewBox="0 0 380 320"');
  });
});

describe('Skyline live odds and recent rounds', () => {
  it('live odds: win chance, multiplier, payout on win — and the formula line', () => {
    const html = renderToStaticMarkup(<LiveOdds target="2.00" chance="49.50" payout="20.00" stake="10.00" />);
    expect(html).toContain('49.50%');
    expect(html).toContain('2.00×');
    expect(html).toContain('20.00');
    expect(html).toContain('Result ≥ 2.00×');
    expect(html).toContain('Payout = bet × target. Win chance = 99 ÷ target.');
    const none = renderToStaticMarkup(<LiveOdds target={null} chance={null} payout={null} stake={null} />);
    expect(none).toContain('Set a valid target');
  });
  it('recent rounds: "Won N of M at a 2.00× target (49.50% each time)" from the real list', () => {
    const items = [skBet('2.00', 1), skBet('2.00', 2), skBet('2.00', 3), skBet('2.00', 4)];
    const wins = items.filter((b) => b.win).length;
    const html = renderWith(<RecentRounds />, (qc) => qc.setQueryData(gameKeys.betsPage('skyline', 1, 10), page(items)));
    expect(html).toContain(`Won ${wins} of 4 at a 2.00× target (49.50% each time)`);
    expect(html).toContain('Your last 4 rounds · target 2.00× · bet 10.00');
  });
  it('result pill: icon + word for win and lose; a dash for a legacy row', () => {
    const win = { ...skBet(), win: true };
    const lose = { ...skBet(), win: false };
    expect(renderToStaticMarkup(<ResultPill bet={win} />)).toContain('win');
    expect(renderToStaticMarkup(<ResultPill bet={lose} />)).toContain('no win');
    expect(renderToStaticMarkup(<ResultPill bet={{ ...win, outcome: {} as never }} />)).toContain('—');
  });
});

// ── history + fairness pages ───────────────────────────────────────────────────────────────────

const today = () => instantPeriodFrom('today');

describe.each([
  {
    name: 'My balls',
    Page: MyBallsPage,
    slug: 'pinfall',
    items: () => [pfBet(16, 'medium', 1), pfBet(12, 'low', 2), pfBet(8, 'high', 3)],
    tab: 'My balls',
    search: 'Search ball ID or nonce',
  },
  {
    name: 'My rounds',
    Page: MyRoundsPage,
    slug: 'skyline',
    items: () => [skBet('2.00', 1), skBet('3.00', 2), skBet('1.50', 3)],
    tab: 'My rounds',
    search: 'Search round ID or nonce',
  },
])('$name page', ({ Page, slug, items, tab, search }) => {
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
  it('empty and loading and guest states', () => {
    const empty = renderWith(<Page />, key([]));
    expect(empty).toMatch(/No (balls|rounds) in this period/);
    const loading = renderWith(<Page />, (qc) => {
      qc.setQueryData(gameKeys.credits, credits());
      qc.setQueryData(authKeys.accountStatus, account());
    });
    expect(loading).toContain('aria-busy="true"');
    const guest = renderWith(<Page />, undefined, GUEST);
    expect(guest).toContain('Sign in');
    expect(guest).toContain('Sign in to see your');
  });
  it('a failed request is an error with Try again — never "No balls yet"', () => {
    const html = renderWith(<Page />, (qc) => {
      qc.setQueryData(gameKeys.credits, credits());
      qc.setQueryData(authKeys.accountStatus, account());
      failQuery(qc, gameKeys.betsPage(slug, 1, 10, { from: today() }));
    });
    expect(html).toMatch(/Couldn’t load your (balls|rounds)/);
    expect(html).toContain('Try again');
    expect(html).not.toMatch(/No (balls|rounds) (yet|in this period)/);
  });
});

describe('Pinfall my-balls outcome chips (net result, never "win" for a bucket under 1×)', () => {
  it('Profit · Bet back · Less than bet', () => {
    const html = renderWith(<MyBallsPage />, (qc) => {
      qc.setQueryData(gameKeys.credits, credits());
      qc.setQueryData(authKeys.accountStatus, account());
      qc.setQueryData(gameKeys.betsPage('pinfall', 1, 10, { from: today() }), page([pfBet(16, 'medium', 1)]));
      qc.setQueryData(gameKeys.betsPage('pinfall', 1, 1), page([pfBet(16, 'medium', 1)]));
    });
    expect(html).toContain('Profit');
    expect(html).toContain('Bet back');
    expect(html).toContain('Less than bet');
    expect(html).toContain('4 profit · 1 bet back · 9 less than bet');
    expect(html).toContain('85.71% of wagered');
  });
});

describe.each([
  { name: 'Pinfall fairness', Page: PinfallFairnessPage, slug: 'pinfall' as const, bet: () => settle('pinfall', { rows: 16, risk: 'medium' }, '1.00'), steps: ['Decide every row', 'Count the rights', 'Every row decision'] },
  { name: 'Skyline fairness', Page: SkylineFairnessPage, slug: 'skyline' as const, bet: () => settle('skyline', { target: '2.00' }, '10.00'), steps: ['Take 52 bits', 'Map to a result', 'Compare and pay'] },
])('$name page', ({ Page, slug, bet, steps }) => {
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
    for (const s of steps.filter((x) => x !== 'Every row decision' || slug === 'pinfall')) expect(html).toContain(s);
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
  it('no bets yet → says so and links to the game; guest → sign in', () => {
    const none = renderWith(<Page />, (qc) => {
      qc.setQueryData(gameKeys.credits, credits());
      qc.setQueryData(authKeys.accountStatus, account());
      qc.setQueryData(gameKeys.betsPage(slug, 1, 1), page([]));
    });
    expect(none).toContain('every');
    expect(none).toMatch(/No (balls|rounds) yet/);
    expect(renderWith(<Page />, undefined, GUEST)).toContain('Sign in');
  });
  it('a failed verification request is a readable message with Try again — never a blank card or a "verified" claim', () => {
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

describe('Skyline: statements about a result only come from the landed bet', () => {
  it('the odds panel shows the TARGET in the panel, not a result — and the pre-bet page contains no result wording', () => {
    const html = renderWith(<SkylineGame />, ready());
    expect(html).not.toContain('You won');
    expect(html).not.toContain('No win this round');
    expect(html).not.toContain('Verify result');
    expect(html).toContain('Win chance = 99 ÷ target');
    expect(html).toContain('Any target from 1.01× to 1,000.00×');
    expect(html).toContain('49.50%');
  });
  it('Pinfall pre-drop: "No balls in play", no result banner', () => {
    const html = renderWith(<PinfallGame />, ready());
    expect(html).toContain('No balls in play · Space to drop');
    expect(html).not.toContain('data-testid="result-banner"');
    expect(html).toContain('Board RTP');
    expect(html).toContain('99.016%');
    expect(html).toContain('Top bucket');
    expect(html).toContain('100× · 0.0031% per ball');
    expect(html).toContain('0.3× – 1× · 78.99%');
    expect(html).toContain('Most balls land in the centre buckets');
  });
});

// ── details content (PUB-04) ───────────────────────────────────────────────────────────────────

describe('details page content is computed, not typed', () => {
  it('Pinfall: the 16·Medium payout table is the published table with exact chances and a 10.00 bet', () => {
    const rows = PINFALL_CONTENT.payouts!.rows;
    expect(rows).toHaveLength(9);
    expect(rows[0]).toEqual(['Buckets 1 and 17', '0.0031%', '100×', '1,000.00 DEMO']);
    expect(rows[8]).toEqual(['Bucket 9 (centre)', '19.64%', '0.3×', '3.00 DEMO']);
    expect(PINFALL_CONTENT.heroFacts.join(' ')).toContain('House edge 0.98–1.02%');
    expect(PINFALL_CONTENT.rules.join(' ')).toContain('99.016%');
    expect(JSON.stringify(PINFALL_CONTENT)).not.toMatch(/USDT/);
  });
  it('Skyline: win chance 99 ÷ target, payout = 10.00 × target', () => {
    const rows = SKYLINE_CONTENT.payouts!.rows;
    expect(rows.find((r) => r[0] === '2.00×')).toEqual(['2.00×', '49.50%', '20.00 DEMO', '+10.00']);
    expect(rows.find((r) => r[0] === '1,000.00×')).toEqual(['1,000.00×', '0.099%', '10,000.00 DEMO', '+9,990.00']);
    expect(JSON.stringify(SKYLINE_CONTENT)).not.toMatch(/USDT/);
  });
  it('both are registered for the details route', () => {
    expect(GAME_CONTENT.pinfall).toBe(PINFALL_CONTENT);
    expect(GAME_CONTENT.skyline).toBe(SKYLINE_CONTENT);
    expect(contentFor('pinfall', 'Plinko', '1.00%').payouts).toBeDefined();
  });
});


describe('Pinfall: the edge printed next to the RTP is the same board\'s edge', () => {
  it('edgeLabel = 100 − the printed RTP, for every board (16·Medium is 0.984%, never a flat 1.00%)', () => {
    expect(edgeLabel({ rows: 16, risk: 'medium' })).toBe('0.984');
    for (const rows of [8, 10, 12, 14, 16]) {
      for (const risk of ['low', 'medium', 'high'] as const) {
        const rtp = rtpLabel({ rows, risk });
        expect(money(edgeLabel({ rows, risk })).plus(rtp).toFixed(3)).toBe('100.000');
        const e = money(edgeLabel({ rows, risk }));
        expect(e.gte('0.98') && e.lte('1.02')).toBe(true);
      }
    }
  });
});
