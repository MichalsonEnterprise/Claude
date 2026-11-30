/**
 * Vault Sweeper (GM-03) + High Card (GM-08) — key "games-stateful". DEMO credits only (no cash value).
 *
 * Pure helpers (tiles, multipliers from the published formula, stat tiles, copy, keyboard map, auto-play rules) are checked
 * against `@gp/shared/fair` — the same code the server settles with — and every rendered state is a static render of the real
 * components over a seeded TanStack cache: guest · loading · ready · open round (recovered) · gate notices · settled round ·
 * history · fairness (re-derived in the browser, with and without a tampered record).
 */
import { blackjack, hilo, mines, sha256Hex, verifyBet } from '@gp/shared/fair';

const { RANKS, SUITS } = blackjack;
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
  usePathname: () => '/games/vault-sweeper',
  useSearchParams: () => new URLSearchParams(),
}));

import { HighCardGame } from '@/components/games/high-card/hilo-game';
import { HiloFairnessPage, HiloHistoryPage } from '@/components/games/high-card/hilo-pages';
import { HILO_CONTENT } from '@/components/games/high-card/hilo-content';
import * as hl from '@/components/games/high-card/hilo-math';
import { HiloCardStage, RunStrip } from '@/components/games/high-card/hilo-table';
import { HiloStageSkeleton } from '@/components/games/high-card/hilo-game';
import { PLAY_SCREENS, StatTiles, playStateOf, verifyInBrowser } from '@/components/games/kit';
import { returnWords } from '@/components/games/kit/amount';
import { SweeperBoard, SweeperMiniBoard } from '@/components/games/vault-sweeper/sweeper-board';
import { SWEEPER_CONTENT } from '@/components/games/vault-sweeper/sweeper-content';
import { SweeperStageSkeleton, VaultSweeperGame } from '@/components/games/vault-sweeper/sweeper-game';
import * as sw from '@/components/games/vault-sweeper/sweeper-math';
import { SweeperFairnessPage, SweeperHistoryPage } from '@/components/games/vault-sweeper/sweeper-pages';
import { TooltipProvider } from '@/components/ui/tooltip';
import { authKeys, type AccountStatus } from '@/lib/api/auth';
import { gameKeys, type BetVerification, type DemoCreditsView } from '@/lib/api/games';
import { highCardApi, highCardKeys, type HiloBetView, type HiloRoundView } from '@/lib/api/high-card';
import { rgKeys } from '@/lib/api/rg-history';
import { vaultSweeperApi, vaultSweeperKeys, type MinesBetView, type MinesRoundView } from '@/lib/api/vault-sweeper';
import { AuthContext } from '@/lib/auth/context';
import type { AuthContextValue } from '@/lib/auth/types';

// ── harness ───────────────────────────────────────────────────────────────────────────────────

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
const GUEST: AuthContextValue = { ...MEMBER, status: 'guest', user: null, profile: null } as never;

function renderWith(node: React.ReactNode, seed?: (qc: QueryClient) => void, auth: AuthContextValue = MEMBER): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
  seed?.(qc);
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <TooltipProvider>{node}</TooltipProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');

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

const CREDITS = {
  currency: 'DEMO',
  label: 'DEMO credits',
  cashValue: false,
  isDemo: true,
  balance: '990.00',
  startingBalance: '1000.00',
  fee: '0.00',
  reset: { to: '1000.00', cooldownMinutes: 60, lastResetAt: null, availableAt: '2026-11-27T10:00:00Z', available: true },
  session: {
    startedAt: '2026-11-30T10:00:00.000Z',
    durationSeconds: 600,
    bets: 3,
    wagered: '30.00',
    returned: '20.00',
    net: '-10.00',
    today: { bets: 3, wagered: '30.00', returned: '20.00', net: '-10.00' },
    realityCheck: { intervalMinutes: 60, nextAt: null, due: false },
    blockedReason: null,
    currency: 'DEMO',
  },
  notice: 'DEMO credits have no cash value.',
} as unknown as DemoCreditsView;

const RG_NONE = {
  limits: [],
  selfExclusion: { active: false, duration: null, endsAt: null },
  exclusion: { active: false, kind: null, duration: null, startsAt: null, endsAt: null },
} as never;

const ready = (qc: QueryClient) => {
  qc.setQueryData(gameKeys.credits, CREDITS);
  qc.setQueryData(rgKeys.state, RG_NONE);
  qc.setQueryData(authKeys.accountStatus, account());
};

// ── fixtures: rounds ──────────────────────────────────────────────────────────────────────────

const FAIRNESS = { seedPairId: 'sp1', serverSeedHash: 'a'.repeat(64), clientSeed: 'gp-test', nonce: 418, revealed: false };

function minesBet(round: Partial<MinesRoundView>, over: Partial<MinesBetView> = {}): MinesBetView {
  const r: MinesRoundView = {
    status: 'active',
    mines: 3,
    gems: 0,
    revealed: [],
    hitMine: null,
    multiplier: '1.00',
    cashOutValue: null,
    next: { multiplier: '1.12', chance: '88.00' },
    board: null,
    maxPayout: '100000.00',
    ...round,
  };
  const active = r.status === 'active';
  return {
    id: 'bet-vs-1',
    ref: 'VS-30418',
    game: { slug: 'vault-sweeper', name: 'Vault Sweeper' },
    status: active ? 'active' : 'settled',
    stake: '10.00',
    payout: r.status === 'cashed_out' ? '17.10' : '0.00',
    net: r.status === 'cashed_out' ? '7.10' : '-10.00',
    multiplier: r.status === 'cashed_out' ? '1.7100' : r.status === 'lost' ? '0.0000' : null,
    win: active ? null : r.status === 'cashed_out',
    fee: '0.00',
    params: { mines: r.mines },
    outcome: active
      ? {}
      : { mines: r.mines, picks: r.revealed, board: r.board ?? [3, 8, 13], revealed: r.revealed, hitMine: r.hitMine, status: r.status, multiplier: r.multiplier, payout: r.status === 'cashed_out' ? '17.10' : '0.00' },
    fairness: FAIRNESS,
    rulesVersion: 'vault-sweeper/1',
    currency: 'DEMO',
    createdAt: '2026-11-30T18:45:00.000Z',
    settledAt: active ? null : '2026-11-30T18:46:00.000Z',
    isDemo: true,
    round: r,
    balance: '980.00',
    ...over,
  };
}

const OPEN_4_GEMS = minesBet({
  gems: 4,
  revealed: [1, 8, 12, 15],
  multiplier: '1.71',
  cashOutValue: '17.10',
  next: { multiplier: '1.99', chance: '85.71' },
});
const HIT = minesBet({ status: 'lost', gems: 2, revealed: [1, 8], hitMine: 13, multiplier: '0.00', next: null, board: [3, 13, 20] });
const CASHED = minesBet({ status: 'cashed_out', gems: 4, revealed: [1, 8, 12, 15], multiplier: '1.71', next: null, board: [3, 13, 20] });

function hiloBet(round: Partial<HiloRoundView>, over: Partial<HiloBetView> = {}): HiloBetView {
  const base: HiloRoundView = {
    status: 'active',
    start: '7C',
    current: '4S',
    steps: [
      { action: 'higher_or_same', card: 'JD', win: true, stepMultiplier: '1.8300' },
      { action: 'lower_or_same', card: '4S', win: true, stepMultiplier: '1.1700' },
    ],
    multiplier: '2.15',
    rightCalls: 2,
    offer: { higher_or_same: { chance: '76.92', multiplier: '1.28' }, lower_or_same: { chance: '30.77', multiplier: '3.21' } },
    cashOutValue: '10.75',
    maxPayout: '100000.00',
    ...round,
  };
  const active = base.status === 'active';
  return {
    id: 'bet-hc-1',
    ref: 'HC-40261',
    game: { slug: 'high-card', name: 'High Card' },
    status: active ? 'active' : 'settled',
    stake: '5.00',
    payout: base.status === 'cashed_out' ? '10.75' : '0.00',
    net: base.status === 'cashed_out' ? '5.75' : '-5.00',
    multiplier: base.status === 'cashed_out' ? '2.1500' : base.status === 'lost' ? '0.0000' : null,
    win: active ? null : base.status === 'cashed_out',
    fee: '0.00',
    params: {},
    outcome: active ? {} : { start: base.start, steps: base.steps, multiplier: base.multiplier, status: base.status, payout: base.status === 'cashed_out' ? '10.75' : '0.00', actions: base.steps.map((s) => s.action) },
    fairness: FAIRNESS,
    rulesVersion: 'high-card/1',
    currency: 'DEMO',
    createdAt: '2026-11-30T18:54:00.000Z',
    settledAt: active ? null : '2026-11-30T18:55:00.000Z',
    isDemo: true,
    round: base,
    balance: '995.00',
    ...over,
  };
}
const HI_OPEN = hiloBet({});
const HI_LOST = hiloBet({
  status: 'lost',
  current: '2H',
  steps: [
    { action: 'higher_or_same', card: 'JD', win: true, stepMultiplier: '1.8300' },
    { action: 'lower_or_same', card: '4S', win: true, stepMultiplier: '1.1700' },
    { action: 'higher_or_same', card: '2H', win: false, stepMultiplier: '1.2800' },
  ],
  multiplier: '0.00',
  offer: null,
  cashOutValue: null,
});

// ══ Vault Sweeper · pure helpers ═══════════════════════════════════════════════════════════════

describe('Vault Sweeper · tiles and the published formula', () => {
  it('names a tile by row and column (top-left = row 1 · column 1, tile = row × 5 + column)', () => {
    expect(sw.tilePosition(0)).toEqual({ row: 1, col: 1 });
    expect(sw.tilePosition(13)).toEqual({ row: 3, col: 4 });
    expect(sw.tilePosition(24)).toEqual({ row: 5, col: 5 });
    expect(sw.tileName(13)).toBe('Row 3 · column 4');
    expect(sw.tileLabel(13, 'hit')).toBe('Row 3 · column 4, mine — you hit it');
    expect(sw.tileLabel(0, 'hidden')).toBe('Row 1 · column 1, not revealed');
  });

  it('multipliers and chances come from the shared rules (3 mines: 1.12× · 1.47× · 1.71× · 1.99×)', () => {
    expect(sw.multiplierAfter(3, 1)).toBe('1.12');
    expect(sw.multiplierAfter(3, 3)).toBe('1.47');
    expect(sw.multiplierAfter(3, 4)).toBe('1.71');
    expect(sw.multiplierAfter(3, 5)).toBe('1.99');
    expect(sw.firstPick(3)).toEqual({ multiplier: '1.12', chance: '88.00' });
    expect(sw.firstPick(24)).toEqual({ multiplier: mines.minesMultiplier(24, 1), chance: '4.00' });
    expect(sw.exampleLine(3)).toBe('1 gem 1.12× · 3 gems 1.47× · 5 gems 1.99×');
    // fewer gems than 5 on the board → the example only lists what exists
    expect(sw.exampleLine(24)).toBe('1 gem 24.75×');
    expect(sw.gemsTotal(3)).toBe(22);
    expect(sw.gemsLeft(3, 4)).toBe(18);
    expect(sw.cashOutPreview('10.00', '1.71')).toBe('17.10');
  });

  it('every mines 1…24 option exists and the limits are the published ones', () => {
    expect(sw.MINES_OPTIONS).toHaveLength(24);
    expect(sw.MINES_OPTIONS[0]).toBe(1);
    expect(sw.MINES_OPTIONS[23]).toBe(24);
    expect(sw.INFO.minBet).toBe('0.10');
    expect(sw.INFO.maxBet).toBe('1000.00');
    expect(sw.INFO.maxPayout).toBe('100000.00');
    expect(sw.INFO.houseEdgePercent).toBe('1.00');
  });

  it('tileState: hidden until revealed; the mine layout is only known once the round is settled', () => {
    expect(sw.tileState(0, null)).toBe('hidden');
    const open = { revealed: [1, 8], hitMine: null, board: null };
    expect(sw.tileState(1, open)).toBe('gem');
    expect(sw.tileState(5, open)).toBe('hidden');
    const settled = { revealed: [1, 8], hitMine: 13, board: [3, 13, 20] };
    expect(sw.tileState(1, settled)).toBe('gem');
    expect(sw.tileState(13, settled)).toBe('hit');
    expect(sw.tileState(3, settled)).toBe('mine');
    expect(sw.tileState(5, settled)).toBe('gem-dim');
  });

  it('visibleRound: while a settling response lands the board keeps the mines hidden', () => {
    expect(sw.visibleRound(null, true)).toBeNull();
    expect(sw.visibleRound(HIT.round!, true)!.board).toBeNull();
    expect(sw.visibleRound(HIT.round!, true)!.hitMine).toBe(13); // the tile that was hit may turn over
    expect(sw.visibleRound(HIT.round!, false)!.board).toEqual([3, 13, 20]);
  });
});

describe('Vault Sweeper · stat tiles, profit box, status line', () => {
  const tile = (tiles: sw.StatTile[], id: string) => tiles.find((t) => t.id === id)!;

  it('no round: previews the published formula for the chosen mines — nothing invented', () => {
    const t = sw.statTiles({ round: null, bet: null, minesChosen: 3, stake: '10.00', settled: false });
    expect(t.map((x) => x.id)).toEqual(['multiplier', 'cashout', 'next', 'board']);
    expect(tile(t, 'multiplier').value).toBe('1.00×');
    expect(tile(t, 'cashout').value).toBe('—');
    expect(tile(t, 'next').value).toBe('1.12× · 88.00%');
    expect(tile(t, 'next').short).toBe('1.12×');
    expect(tile(t, 'board').value).toBe('3 mines · 22 gems');
  });

  it('open round: multiplier, cash-out value (the server’s), next safe tile, gems left', () => {
    const t = sw.statTiles({ round: OPEN_4_GEMS.round!, bet: OPEN_4_GEMS, minesChosen: 3, stake: '10.00', settled: false });
    expect(tile(t, 'multiplier')).toMatchObject({ value: '1.71×', tone: 'brand' });
    expect(tile(t, 'cashout')).toMatchObject({ value: '17.10', credits: true });
    expect(tile(t, 'next').value).toBe('1.99× · 85.71%');
    expect(tile(t, 'board').value).toBe('3 mines · 18 gems left');
  });

  it('open round before the first gem: no cash-out value yet', () => {
    const t = sw.statTiles({ round: minesBet({}).round!, bet: minesBet({}), minesChosen: 3, stake: '10.00', settled: false });
    expect(tile(t, 'cashout')).toMatchObject({ value: '—', credits: false });
    expect(tile(t, 'multiplier').tone).toBe('neutral');
  });

  it('settled: a mine → 0.00× / paid 0.00 / net −10.00 (danger); cashed out → paid and net in brand', () => {
    const lost = sw.statTiles({ round: HIT.round!, bet: HIT, minesChosen: 3, stake: '10.00', settled: true });
    expect(lost.map((x) => x.id)).toEqual(['result', 'paid', 'net', 'board']);
    expect(tile(lost, 'result')).toMatchObject({ value: '0.00×', tone: 'danger' });
    expect(tile(lost, 'paid').value).toBe('0.00');
    expect(tile(lost, 'net')).toMatchObject({ value: '-10.00', tone: 'danger', signed: true });
    expect(tile(lost, 'board').value).toBe('Mine on pick 3');
    const won = sw.statTiles({ round: CASHED.round!, bet: CASHED, minesChosen: 3, stake: '10.00', settled: true });
    expect(tile(won, 'result')).toMatchObject({ value: '1.71×', tone: 'brand' });
    expect(tile(won, 'net')).toMatchObject({ value: '7.10', tone: 'brand' });
    expect(tile(won, 'board').value).toBe('Cashed out after 4 gems');
  });

  it('profit box: first gem preview · open round · last round', () => {
    expect(sw.profitBox({ round: null, bet: null, settled: false, minesChosen: 3, stake: '10.00' })).toMatchObject({
      label: 'Profit on the first gem (1.12×)',
      value: '1.20',
      sub: 'Cash out after one gem to receive 11.20 DEMO',
    });
    expect(sw.profitBox({ round: null, bet: null, settled: false, minesChosen: 3, stake: null }).sub).toMatch(/Enter a bet amount/);
    expect(sw.profitBox({ round: OPEN_4_GEMS.round!, bet: OPEN_4_GEMS, settled: false, minesChosen: 3, stake: '10.00' })).toMatchObject({
      label: 'Total profit (1.71×)',
      value: '7.10',
      tone: 'brand',
      sub: 'Cash out now to receive 17.10 DEMO',
    });
    expect(sw.profitBox({ round: minesBet({}).round!, bet: minesBet({}), settled: false, minesChosen: 3, stake: '10.00' }).sub).toMatch(/after your first gem/);
    expect(sw.profitBox({ round: HIT.round!, bet: HIT, settled: true, minesChosen: 3, stake: '10.00' })).toMatchObject({
      label: 'Last round · mine on pick 3',
      value: '-10.00',
      tone: 'danger',
      sub: 'Stake lost · 2 gems found before the mine',
    });
    expect(sw.profitBox({ round: CASHED.round!, bet: CASHED, settled: true, minesChosen: 3, stake: '10.00' }).sub).toBe('17.10 DEMO paid to your balance');
  });

  it('status line states only what is true of the server’s round', () => {
    const base = { settled: false, landing: false, offline: false, starting: false };
    expect(sw.statusLine({ ...base, round: null })).toBeNull();
    expect(sw.statusLine({ ...base, round: null, offline: true })!.tone).toBe('offline');
    expect(sw.statusLine({ ...base, round: null, starting: true })!.text).toMatch(/fixed by your seeds before the first pick/);
    expect(sw.statusLine({ ...base, round: HIT.round!, landing: true })!.text).toBe('Revealing…');
    expect(sw.statusLine({ ...base, round: minesBet({}).round! })!.text).toMatch(/cash out after your first gem/);
    expect(sw.statusLine({ ...base, round: OPEN_4_GEMS.round! })!.text).toBe('4 gems found · 18 left — reveal another tile or cash out.');
    expect(sw.statusLine({ ...base, round: HIT.round!, settled: true })).toEqual({
      tone: 'lose',
      text: 'Row 3 · column 4 was a mine — the other 2 mines are shown dimmed.',
    });
    expect(sw.statusLine({ ...base, round: CASHED.round!, settled: true })!.text).toMatch(/Cashed out at 1\.71× after 4 gems/);
    const one = minesBet({ status: 'lost', mines: 1, gems: 1, revealed: [1], hitMine: 4, multiplier: '0.00', next: null, board: [4] });
    expect(sw.statusLine({ ...base, round: one.round!, settled: true })!.text).toMatch(/it was the only mine/);
  });

  it('result copy, labels and the verifier line', () => {
    expect(sw.resultCopy(HIT)).toEqual({
      headline: 'Mine hit — no win this round',
      detail: 'Vault Sweeper · pick 3 was a mine · 2 gems found first (1.28×)',
    });
    expect(sw.resultCopy(CASHED).headline).toBe('Cashed out at 1.71× — you won 17.10 DEMO');
    expect(sw.resultCopy(CASHED).detail).toBe('Vault Sweeper · 3 mines · 4 gems');
    expect(sw.multiplierLabel(CASHED)).toBe('1.71×');
    expect(sw.multiplierLabel(HIT)).toBe('0.00×');
    expect(sw.endLabel(CASHED)).toBe('Cashed out');
    expect(sw.endLabel(HIT)).toBe('Mine hit');
    expect(sw.endLabel(OPEN_4_GEMS)).toBe('In play');
    expect(sw.roundSummary(CASHED)).toBe('3 mines · 4 gems · 1.71×');
    expect(sw.describeOutcome({ mines: 3, board: [3, 8, 13], revealed: [1, 2], hitMine: null, status: 'cashed_out', multiplier: '1.28' })).toBe(
      '3 mines on tiles 3, 8, 13 (tile = row × 5 + column) · 2 gems · cashed out at 1.28×',
    );
    expect(sw.describeOutcome({ nope: 1 })).toBe('{"nope":1}');
  });
});

describe('Vault Sweeper · keyboard, random tile, auto-play setting', () => {
  it('arrow keys move one tile, stay put at the edges; Home / End jump along the row', () => {
    expect(sw.moveFocus(0, 'ArrowRight')).toBe(1);
    expect(sw.moveFocus(0, 'ArrowLeft')).toBe(0);
    expect(sw.moveFocus(0, 'ArrowUp')).toBe(0);
    expect(sw.moveFocus(0, 'ArrowDown')).toBe(5);
    expect(sw.moveFocus(24, 'ArrowRight')).toBe(24);
    expect(sw.moveFocus(24, 'ArrowDown')).toBe(24);
    expect(sw.moveFocus(12, 'Home')).toBe(10);
    expect(sw.moveFocus(12, 'End')).toBe(14);
    expect(sw.moveFocus(12, 'x')).toBe(12);
  });

  it('randomTile picks only unrevealed tiles; null on a full board; the default source works', () => {
    const revealed = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];
    expect(sw.randomTile(revealed, () => 0)).toBe(23);
    expect(sw.randomTile(revealed, (n) => n - 1)).toBe(24);
    expect(sw.randomTile(Array.from({ length: 25 }, (_, i) => i), () => 0)).toBeNull();
    for (let i = 0; i < 60; i += 1) {
      const t = sw.randomTile([0, 12, 24])!;
      expect([0, 12, 24]).not.toContain(t);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThan(25);
    }
  });

  it('auto-play "gems per round" is a whole number from 1 to the gems on the board', () => {
    expect(sw.autoGoalProblem('3', 3)).toBeNull();
    expect(sw.autoGoalProblem('22', 3)).toBeNull();
    expect(sw.autoGoalProblem('23', 3)).toBe('With 3 mines the board has 22 gems.');
    expect(sw.autoGoalProblem('0', 3)).toBe('Reveal at least 1 gem per round.');
    expect(sw.autoGoalProblem('', 3)).toBe('Enter a whole number of gems.');
    expect(sw.autoGoalProblem('1.5', 3)).toBe('Enter a whole number of gems.');
    expect(sw.autoGoalProblem('2', 24)).toBe('With 24 mines the board has 1 gems.');
  });
});

// ══ High Card · pure helpers ═══════════════════════════════════════════════════════════════════

/** A seeded run to cross-check the previews with the server's own replay (fixed vector seed). */
const SEED = { serverSeed: 'ddcaf8a5a0b5c6bb8cc0ffb0473db5510df5b5b0469549b8f89286e9dfad2921', clientSeed: 'vector-client' };

describe('High Card · cards and the published odds', () => {
  it('names cards in words and gives rank 1–13 (Ace low, King high)', () => {
    expect(hl.cardWords('4S')).toBe('Four of spades');
    expect(hl.cardWords('AH')).toBe('Ace of hearts');
    expect(hl.cardWords('TD')).toBe('Ten of diamonds');
    expect(hl.cardWords('KC')).toBe('King of clubs');
    expect(hl.cardCaption('4S')).toBe('Four of spades · rank 4 of 13');
    expect(hl.rankOf('AS')).toBe(1);
    expect(hl.rankOf('KS')).toBe(13);
    expect(hl.cardShort('7C')).toBe('7♣');
  });

  it('cardIndex is the draw n (0–51) a card stands for: rank = n mod 13 + 1, suit S H D C = n div 13', () => {
    for (let n = 0; n < 52; n += 1) {
      const code = `${RANKS[n % 13]}${SUITS[Math.floor(n / 13)]}`;
      expect(hl.cardIndex(code)).toBe(n);
    }
  });

  it('offers: the 4 of spades pays 1.28× at 76.92 % higher and 3.21× at 30.77 % lower (GM-08)', () => {
    const o = hl.offerFor('4S');
    expect(o.higher_or_same).toEqual({ chance: '76.92', multiplier: '1.28' });
    expect(o.lower_or_same).toEqual({ chance: '30.77', multiplier: '3.21' });
  });

  it('sure calls are never offered: Ace higher-or-same, King lower-or-same', () => {
    expect(hl.offerFor('AS').higher_or_same).toBeNull();
    expect(hl.offerFor('AS').lower_or_same).toEqual({ chance: '7.69', multiplier: '12.87' });
    expect(hl.offerFor('KD').lower_or_same).toBeNull();
    expect(hl.offerFor('KD').higher_or_same).toEqual({ chance: '7.69', multiplier: '12.87' });
    expect(hl.notOfferedReason('AS', 'higher_or_same')).toBe('Not offered — every card is the same or higher than an Ace, so the call can’t lose.');
    expect(hl.notOfferedReason('KD', 'lower_or_same')).toBe('Not offered — every card is the same or lower than a King, so the call can’t lose.');
  });

  it('every rank has at least one offered call and every offered multiplier is 0.99 ÷ chance (truncated)', () => {
    for (let rank = 1; rank <= 13; rank += 1) {
      const code = `${RANKS[rank - 1]}S`;
      const o = hl.offerFor(code);
      expect(o.higher_or_same !== null || o.lower_or_same !== null).toBe(true);
      for (const c of hl.CALLS) {
        const offer = o[c];
        if (!offer) continue;
        const exact = money(99).times(13).div(money(hilo.hiloChance13(rank, c)).times(100));
        expect(offer.multiplier).toBe(exact.toDecimalPlaces(2, 1).toFixed(2));
      }
    }
  });
});

describe('High Card · the run: exact multiplier, "if right" and the strip', () => {
  /** Replay real runs from a fixed seed and compare the page's previews with the shared rule module. */
  it('runExact equals the server state’s exact multiplier; "If right" equals the next real cash-out value', () => {
    let compared = 0;
    for (let nonce = 0; nonce < 200 && compared < 25; nonce += 1) {
      const seed = { ...SEED, nonce };
      const deck = new hilo.HiloDeck(seed);
      const state = hilo.hiloStart(deck);
      const stake = '5.00';
      for (let i = 0; i < 4 && state.status === 'active'; i += 1) {
        const round = { start: state.start, steps: [...state.steps], current: hilo.hiloCurrent(state) };
        const call = hl.autoCall(hilo.hiloOffer(hilo.rankOf(round.current)));
        if (!call) break;
        // runExact tracks the server's exact product
        expect(hl.runExact(round).minus(money(state.exact)).abs().lt('1e-15')).toBe(true);
        // the preview made BEFORE the call must equal what the server pays after a right call
        const preview = hl.ifRight(round, stake, call);
        hilo.hiloPlay(state, deck, call, stake);
        if ((state.status as string) === 'lost') break;
        const paid = money(stake).times(state.multiplier).toDecimalPlaces(2, 1).toFixed(2);
        expect(preview).toBe(paid);
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(10);
  });

  it('ifRight is null for a call that cannot lose and capped at the max payout', () => {
    expect(hl.ifRight({ start: 'AS', steps: [], current: 'AS' }, '5.00', 'higher_or_same')).toBeNull();
    expect(hl.ifRight({ start: '4S', steps: [], current: '4S' }, '5.00', 'higher_or_same')).toBe('6.40');
    expect(hl.ifRight({ start: '4S', steps: [], current: '4S' }, '1000.00', 'lower_or_same')).toBe('3210.00');
    expect(hl.ifRight({ start: 'KD', steps: [], current: 'KD' }, '1000.00', 'higher_or_same')).toBe('12870.00');
  });

  it('callRows: both calls with chance, multiplier and what a right call is worth; the sure call explains itself', () => {
    const rows = hl.callRows({ start: '4S', steps: [], current: '4S', offer: null, stake: '5.00' });
    expect(rows.map((r) => [r.call, r.offered, r.chance, r.multiplier, r.ifRight])).toEqual([
      ['higher_or_same', true, '76.92', '1.28', '6.40'],
      ['lower_or_same', true, '30.77', '3.21', '16.05'],
    ]);
    const ace = hl.callRows({ start: 'AS', steps: [], current: 'AS', offer: null, stake: '5.00' });
    expect(ace[0]).toMatchObject({ offered: false, chance: null, multiplier: null, ifRight: null });
    expect(ace[0]!.note).toMatch(/Not offered/);
    // the server's own offer wins over the local one
    const served = hl.callRows({ start: '4S', steps: [], current: '4S', offer: { higher_or_same: { chance: '1.00', multiplier: '9.99' }, lower_or_same: null }, stake: '5.00' });
    expect(served[0]).toMatchObject({ chance: '1.00', multiplier: '9.99' });
    expect(served[1]!.offered).toBe(false);
  });

  it('runStrip: the start card, every call with its multiplier, skips and the losing call', () => {
    const strip = hl.runStrip(HI_LOST.round!);
    expect(strip.map((c) => [c.code, c.caption, c.tone])).toEqual([
      ['7C', 'Start', 'start'],
      ['JD', 'Higher ✓ · 1.83×', 'win'],
      ['4S', 'Lower ✓ · 1.17×', 'win'],
      ['2H', 'Higher ✗ · run lost', 'lose'],
    ]);
    const skipped = hl.runStrip({ start: '7C', steps: [{ action: 'skip', card: '9D', win: null, stepMultiplier: null }] });
    expect(skipped[1]).toMatchObject({ caption: 'Skipped', tone: 'skip' });
  });

  it('lostStep finds the wrong call and the card it was made on', () => {
    expect(hl.lostStep(HI_LOST.round!)).toEqual({ call: 'higher_or_same', from: '4S', card: '2H' });
    expect(hl.lostStep(HI_OPEN.round!)).toBeNull();
  });
});

describe('High Card · stat tiles, profit box, status line, copy', () => {
  const tile = (tiles: hl.StatTile[], id: string) => tiles.find((t) => t.id === id)!;

  it('no run → open run → settled', () => {
    const none = hl.statTiles({ round: null, bet: null, settled: false });
    expect(none.map((t) => t.id)).toEqual(['multiplier', 'cashout', 'calls', 'skips']);
    expect(tile(none, 'calls').value).toBe('None yet');
    expect(tile(none, 'skips').value).toBe('Free · no payout change');
    const open = hl.statTiles({ round: HI_OPEN.round!, bet: HI_OPEN, settled: false });
    expect(tile(open, 'multiplier')).toMatchObject({ value: '2.15×', tone: 'brand' });
    expect(tile(open, 'cashout')).toMatchObject({ value: '10.75', credits: true });
    expect(tile(open, 'calls').value).toBe('2 in a row');
    const lost = hl.statTiles({ round: HI_LOST.round!, bet: HI_LOST, settled: true });
    expect(lost.map((t) => t.id)).toEqual(['result', 'paid', 'calls', 'skips']);
    expect(tile(lost, 'result')).toMatchObject({ value: '0.00×', tone: 'danger' });
    expect(tile(lost, 'calls').value).toBe('2, then 1 wrong');
    const cashed = hiloBet({ status: 'cashed_out', offer: null, cashOutValue: null });
    expect(tile(hl.statTiles({ round: cashed.round!, bet: cashed, settled: true }), 'result')).toMatchObject({ value: '2.15×', tone: 'brand' });
    expect(hl.callsLine({ rightCalls: 0, status: 'lost' })).toBe('1 wrong call');
    expect(hl.callsLine({ rightCalls: 0, status: 'active' })).toBe('None yet');
  });

  it('profit box', () => {
    expect(hl.profitBox({ round: HI_OPEN.round!, bet: HI_OPEN, settled: false, stake: '5.00' })).toMatchObject({
      label: 'Run profit (2.15×)',
      value: '5.75',
      sub: 'Cash out now to receive 10.75 DEMO',
    });
    expect(hl.profitBox({ round: hiloBet({ rightCalls: 0, steps: [], multiplier: '1.00', cashOutValue: null }).round!, bet: hiloBet({}), settled: false, stake: '5.00' }).sub).toMatch(/after your first one/);
    expect(hl.profitBox({ round: HI_LOST.round!, bet: HI_LOST, settled: true, stake: '5.00' })).toMatchObject({
      label: 'Last run · ended on call 3',
      value: '-5.00',
      tone: 'danger',
    });
    expect(hl.profitBox({ round: null, bet: null, settled: false, stake: '5.00' }).sub).toMatch(/5\.00 DEMO stake rides on every call/);
    expect(hl.profitBox({ round: null, bet: null, settled: false, stake: null }).sub).toMatch(/Enter a bet amount/);
  });

  it('status line', () => {
    const base = { settled: false, landing: false, offline: false, starting: false };
    expect(hl.statusLine({ ...base, round: null })).toBeNull();
    expect(hl.statusLine({ ...base, round: null, offline: true })!.tone).toBe('offline');
    expect(hl.statusLine({ ...base, round: null, starting: true })!.text).toMatch(/fresh 52-card deck/);
    expect(hl.statusLine({ ...base, round: HI_OPEN.round!, landing: true })!.text).toBe('Turning the card…');
    expect(hl.statusLine({ ...base, round: HI_OPEN.round! })!.text).toBe('Call the next card, skip it for free, or cash out.');
    expect(hl.statusLine({ ...base, round: hiloBet({ rightCalls: 0, steps: [] }).round! })!.text).toMatch(/after your first right call/);
    expect(hl.statusLine({ ...base, round: HI_LOST.round!, settled: true })!.text).toMatch(/does not make the next one more likely to win/);
  });

  it('result copy, labels and the verifier line', () => {
    expect(hl.resultCopy(HI_LOST)).toEqual({
      headline: 'Wrong call — two of hearts is lower than four',
      detail: 'High Card · you called higher or same (76.92%) · the run was at 2.15×',
    });
    const cashed = hiloBet({ status: 'cashed_out', offer: null, cashOutValue: null });
    expect(hl.resultCopy(cashed).headline).toBe('Cashed out at 2.15× — you won 10.75 DEMO');
    expect(hl.recentLabel(cashed)).toBe('Cashed 2.15×');
    expect(hl.recentLabel(HI_LOST)).toBe('Lost 0.00×');
    expect(hl.endLabel(HI_LOST)).toBe('Wrong call');
    expect(hl.endLabel(cashed)).toBe('Cashed out');
    expect(hl.endLabel(HI_OPEN)).toBe('In play');
    expect(hl.rightCallsOf(HI_LOST)).toBe(2);
    expect(hl.runSummary(HI_LOST)).toBe('2 right calls · 0.00×');
    expect(hl.describeOutcome(HI_LOST.outcome as Record<string, unknown>)).toBe('7♣ · higher ✓ → J♦ · lower ✓ → 4♠ · higher ✗ → 2♥ · run lost');
    expect(hl.describeOutcome({ x: 1 })).toBe('{"x":1}');
  });

  it('auto-play: the likelier side (a tie → higher), never a call that cannot lose', () => {
    expect(hl.autoCall(hl.offerFor('4S'))).toBe('higher_or_same');
    expect(hl.autoCall(hl.offerFor('JS'))).toBe('lower_or_same');
    expect(hl.autoCall(hl.offerFor('7S'))).toBe('higher_or_same'); // 7/13 each → tie → higher
    expect(hl.autoCall(hl.offerFor('AS'))).toBe('lower_or_same');
    expect(hl.autoCall(hl.offerFor('KS'))).toBe('higher_or_same');
    expect(hl.autoCall(null)).toBeNull();
    expect(hl.autoCall({ higher_or_same: null, lower_or_same: null })).toBeNull();
    expect(hl.autoGoalProblem('2')).toBeNull();
    expect(hl.autoGoalProblem('20')).toBeNull();
    expect(hl.autoGoalProblem('21')).toBe('At most 20 calls per run.');
    expect(hl.autoGoalProblem('0')).toBe('Make at least 1 right call per run.');
    expect(hl.autoGoalProblem('a')).toBe('Enter a whole number of calls.');
  });
});

// ══ Verifier: the browser re-derives the round with the SAME shared code ══════════════════════════

function verification(slug: 'vault-sweeper' | 'high-card', nonce: number, tamper?: (outcome: Record<string, unknown>) => void): BetVerification {
  const seed = { ...SEED, nonce };
  const serverSeedHash = sha256Hex(SEED.serverSeed);
  let stake: string;
  let params: Record<string, unknown>;
  let outcome: Record<string, unknown>;
  let payout: string;
  if (slug === 'vault-sweeper') {
    stake = '10.00';
    const picks = [0, 1, 2, 3];
    const r = mines.replayMines(seed, 3, stake, picks, true);
    params = { mines: 3, picks, cashedOut: true };
    outcome = { ...r, picks };
    payout = r.payout;
  } else {
    stake = '5.00';
    const actions: (hilo.HiloCall | 'skip')[] = ['skip', 'lower_or_same'];
    const r = hilo.replayHilo(seed, stake, actions, true);
    params = { actions, cashedOut: true };
    outcome = { ...r, actions };
    payout = r.payout;
  }
  tamper?.(outcome);
  return {
    bet: {
      id: 'v1',
      ref: slug === 'vault-sweeper' ? 'VS-10001' : 'HC-10001',
      game: { slug, name: slug === 'vault-sweeper' ? 'Vault Sweeper' : 'High Card' },
      status: 'settled',
      stake,
      payout,
      net: money(payout).minus(money(stake)).toFixed(2),
      multiplier: '1.0000',
      win: money(payout).gt(0),
      fee: '0.00',
      params: {},
      outcome,
      fairness: { seedPairId: 'sp', serverSeedHash, clientSeed: SEED.clientSeed, nonce, revealed: true },
      rulesVersion: `${slug}/1`,
      currency: 'DEMO',
      createdAt: '2026-11-30T18:45:00.000Z',
      settledAt: '2026-11-30T18:46:00.000Z',
      isDemo: true,
    },
    verify: {
      game: slug,
      rulesVersion: `${slug}/1`,
      serverSeedHash,
      serverSeed: SEED.serverSeed,
      clientSeed: SEED.clientSeed,
      nonce,
      stake,
      params,
      stream: 'HMAC-SHA256',
      library: '@gp/shared/fair → verifyBet()',
    },
    revealed: true,
    commitmentValid: true,
    recomputed: outcome,
    matches: true,
    replayable: true,
    message: 'Re-derived from the revealed server seed.',
    isDemo: true,
  };
}

describe('verifier · the browser re-derives mines and cards with verifyBet() from @gp/shared/fair', () => {
  it('Vault Sweeper: the mine positions of the published vector are re-derived and match', () => {
    const v = verification('vault-sweeper', 0);
    const check = verifyInBrowser(v, { serverSeed: SEED.serverSeed, clientSeed: SEED.clientSeed, nonce: 0 });
    expect(check.ok).toBe(true);
    expect(check.commitmentValid).toBe(true);
    expect(check.matches).toBe(true);
    expect((check.result!.outcome as { board: number[] }).board).toEqual([16, 23, 24]); // vectors.json: mines[0]
  });

  it('High Card: the cards of the run are re-derived and match', () => {
    const v = verification('high-card', 0);
    const check = verifyInBrowser(v, { serverSeed: SEED.serverSeed, clientSeed: SEED.clientSeed, nonce: 0 });
    expect(check.matches).toBe(true);
    const o = check.result!.outcome as { start: string; steps: { card: string }[] };
    expect([o.start, ...o.steps.map((s) => s.card)]).toEqual(['KC', '9D', '6D']); // vectors.json: hilo[0].cards
  });

  it('an edited seed or nonce is a failed verification, never a pass', () => {
    for (const slug of ['vault-sweeper', 'high-card'] as const) {
      const v = verification(slug, 0);
      expect(verifyInBrowser(v, { serverSeed: SEED.serverSeed, clientSeed: SEED.clientSeed, nonce: 1 }).matches).toBe(false);
      expect(verifyInBrowser(v, { serverSeed: SEED.serverSeed, clientSeed: 'someone-else', nonce: 0 }).matches).toBe(false);
      const wrongSeed = 'f'.repeat(64);
      const bad = verifyInBrowser(v, { serverSeed: wrongSeed, clientSeed: SEED.clientSeed, nonce: 0 });
      expect(bad.commitmentValid).toBe(false);
      expect(bad.matches).toBe(false);
    }
  });

  it('verifyBet and the verifier agree on the payout of a cashed-out run', () => {
    const v = verification('vault-sweeper', 0);
    const direct = verifyBet({
      slug: 'vault-sweeper',
      serverSeed: SEED.serverSeed,
      serverSeedHash: sha256Hex(SEED.serverSeed),
      clientSeed: SEED.clientSeed,
      nonce: 0,
      stake: '10.00',
      params: v.verify.params,
    });
    expect(direct.payout).toBe(v.bet.payout);
  });
});

// ══ Rendered states ════════════════════════════════════════════════════════════════════════════

describe('rendered · Vault Sweeper board', () => {
  const board = (round: Parameters<typeof SweeperBoard>[0]['round'], playable = true) =>
    renderWith(<SweeperBoard round={round} playable={playable} animate={false} onPick={() => undefined} />);

  it('an open round: 25 tiles, gems revealed, the rest hidden and tappable; one tab stop; the mines are unknown', () => {
    const html = board(OPEN_4_GEMS.round!);
    expect(html.match(/data-tile="/g)).toHaveLength(25);
    expect(html.match(/data-state="gem"/g)).toHaveLength(4);
    expect(html.match(/data-state="hidden"/g)).toHaveLength(21);
    expect(html).not.toContain('data-state="mine"');
    expect(html).toContain('aria-label="Row 1 · column 2, gem"');
    expect(html).toContain('aria-label="Row 1 · column 1, not revealed"');
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html).not.toContain('aria-disabled="true" data-tile="0"'); // hidden + playable
    expect(html).toContain('role="group"');
  });

  it('not playable (offline / in flight / guest): hidden tiles are aria-disabled', () => {
    expect(board(OPEN_4_GEMS.round!, false).match(/aria-disabled="true"/g)).toHaveLength(25);
  });

  it('a mine hit: the hit mine, the other mines and the gems that were not picked are all shown', () => {
    const html = board(HIT.round!, false);
    expect(html.match(/data-state="hit"/g)).toHaveLength(1);
    expect(html.match(/data-state="mine"/g)).toHaveLength(2);
    expect(html.match(/data-state="gem"/g)).toHaveLength(2);
    expect(html.match(/data-state="gem-dim"/g)).toHaveLength(20);
    expect(html).toContain('aria-label="Row 3 · column 4, mine — you hit it"');
  });

  it('the miniature (verifier proof) and the skeleton', () => {
    const html = renderWith(<SweeperMiniBoard round={HIT.round!} label="Re-derived board" />);
    expect(html).toContain('role="img"');
    expect(html.match(/data-state="mine"/g)).toHaveLength(2);
    const skeleton = renderWith(<SweeperStageSkeleton />);
    expect(skeleton).toContain('data-testid="sweeper-loading"');
    expect(skeleton).toContain('Loading board');
  });
});

describe('rendered · High Card table', () => {
  const rowsOf = (round: HiloRoundView) => hl.callRows({ start: round.start, steps: round.steps, current: round.current, offer: round.offer, stake: '5.00' });
  const stage = (over: Partial<Parameters<typeof HiloCardStage>[0]> = {}) =>
    renderWith(
      <HiloCardStage
        card="4S"
        caption="Four of spades · rank 4 of 13"
        rows={rowsOf(HI_OPEN.round!)}
        callsInteractive
        callsDisabled={false}
        animate={false}
        cardKey="k"
        resultOverline="CURRENT CARD"
        wrongCall={null}
        emptyText="Place a bet to draw the first card. Then call whether the next card is higher or lower — an equal rank wins either “or same” call."
        onCall={() => undefined}
        {...over}
      />,
    );

  it('mid-run on mobile / tablet: both calls are buttons with chance, multiplier and "If right"', () => {
    const html = stage();
    expect(html).toContain('data-testid="hilo-call-higher_or_same"');
    expect(html).toContain('data-testid="hilo-call-lower_or_same"');
    expect(text(html)).toContain('Chance 76.92%');
    expect(text(html)).toContain('1.28×');
    expect(text(html)).toContain('If right: 13.80 DEMO'); // 5.00 × truncated(2.1511 × 1.287)
    expect(text(html)).toContain('CURRENT CARD');
    expect(text(html)).toContain('Four of spades · rank 4 of 13');
    expect(text(html)).toContain('Ace is low (1), King is high (13). An equal rank wins either “or same” call.');
    expect(html).toContain('data-card="4S"');
  });

  it('desktop: the stage shows the calls as information — the bet panel carries the buttons', () => {
    const html = stage({ callsInteractive: false });
    expect(html).not.toContain('data-testid="hilo-call-');
    expect(text(html)).toContain('Higher or same');
    expect(text(html)).toContain('Lower or same');
  });

  it('disabled while a request is in flight / offline', () => {
    expect(stage({ callsDisabled: true }).match(/disabled=""/g)).toHaveLength(2);
  });

  it('an Ace: the sure call is dimmed with the reason and is not a button', () => {
    const ace = hiloBet({ start: 'AS', current: 'AS', steps: [], rightCalls: 0, multiplier: '1.00', cashOutValue: null, offer: hl.offerFor('AS') });
    const html = stage({ card: 'AS', caption: 'Ace of spades · rank 1 of 13', rows: rowsOf(ace.round!) });
    expect(html).toContain('data-offered="false"');
    expect(text(html)).toContain('Not offered — every card is the same or higher than an Ace, so the call can’t lose.');
    expect(html).not.toContain('data-testid="hilo-call-higher_or_same"');
    expect(html).toContain('data-testid="hilo-call-lower_or_same"');
  });

  it('no run: an empty spot and a plain explanation — no calls', () => {
    const html = stage({ card: null, caption: null, rows: null });
    expect(html).not.toContain('data-card=');
    expect(text(html)).toContain('Place a bet to draw the first card');
    expect(html).not.toContain('data-testid="hilo-call-');
  });

  it('after a wrong call: the drawn card, and the called side marked "Your call · wrong"', () => {
    const l = hl.lostStep(HI_LOST.round!)!;
    const rows = hl.callRows({ start: '7C', steps: HI_LOST.round!.steps.slice(0, -1), current: l.from, offer: null, stake: '5.00' });
    const html = stage({ card: '2H', caption: hl.cardCaption('2H'), rows, resultOverline: 'DRAWN CARD', wrongCall: l.call, callsInteractive: false });
    expect(text(html)).toContain('DRAWN CARD');
    expect(text(html)).toContain('Your call · wrong');
    expect(text(html)).toContain('Two of hearts · rank 2 of 13');
  });

  it('the run strip lists the run (and a "next card" spot while it is open); empty before a run; skeleton', () => {
    const open = renderWith(<RunStrip round={HI_OPEN.round!} open />);
    expect(open.match(/data-tone=/g)).toHaveLength(3);
    expect(text(open)).toContain('Seven of clubs');
    expect(text(open)).toContain('Higher ✓ · 1.83×');
    expect(open).toContain('Next card, not drawn yet');
    const done = renderWith(<RunStrip round={HI_LOST.round!} open={false} />);
    expect(text(done)).toContain('Higher ✗ · run lost');
    expect(done).not.toContain('Next card, not drawn yet');
    expect(text(renderWith(<RunStrip round={null} open={false} />))).toContain('Start a run to see the cards it shows.');
    expect(renderWith(<HiloStageSkeleton />)).toContain('data-testid="hilo-loading"');
  });

  it('stat tiles: the 4th tile is hidden on mobile; credits carry the DEMO unit; short values on mobile', () => {
    const html = renderWith(<StatTiles tiles={sw.statTiles({ round: OPEN_4_GEMS.round!, bet: OPEN_4_GEMS, minesChosen: 3, stake: '10.00', settled: false })} />);
    expect(html).toContain('data-testid="round-stats"');
    expect(html.match(/data-stat=/g)).toHaveLength(4);
    expect(html).toContain('hidden tablet:flex');
    expect(text(html)).toContain('17.10 DEMO');
    expect(html).toContain('<span class="tablet:hidden">1.99×</span>');
  });
});

describe('rendered · the game pages (seeded cache)', () => {
  beforeEach(() => {
    media.wide = true;
  });

  const GAMES = [
    { name: 'Vault Sweeper', node: <VaultSweeperGame />, slug: 'vault-sweeper', open: (qc: QueryClient) => qc.setQueryData(vaultSweeperKeys.current, OPEN_4_GEMS), cta: 'sweeper-cta', noun: 'round' },
    { name: 'High Card', node: <HighCardGame />, slug: 'high-card', open: (qc: QueryClient) => qc.setQueryData(highCardKeys.current, HI_OPEN), cta: 'hilo-cta', noun: 'run' },
  ] as const;

  for (const g of GAMES) {
    describe(g.name, () => {
      it('guest: the sign-in notice over the board, a "Sign in to play" action — nothing playable', () => {
        const html = renderWith(g.node, undefined, GUEST);
        expect(text(html)).toContain('Sign in to play');
        expect(html).toContain('inert');
        expect(html).not.toContain(`data-testid="${g.cta}"`);
        expect(text(html)).toContain('DEMO');
      });

      it('loading (credits not answered yet): skeleton stage, no balance claims', () => {
        const html = renderWith(g.node, (qc) => {
          qc.setQueryData(authKeys.accountStatus, account());
        });
        expect(html).toContain('aria-busy="true"');
        expect(text(html)).toMatch(/Loading (board|table)/);
      });

      it('ready: DEMO credits only, Fees 0.00, "You can lose your stake", limits and the max payout', () => {
        const html = renderWith(g.node, ready);
        const t = text(html);
        expect(html).toContain(`data-testid="${g.cta}"`);
        expect(html).toContain('data-mode="bet"');
        expect(t).toContain('0.10 – 1,000.00 DEMO');
        expect(t).toContain('100,000.00 DEMO');
        expect(t).toContain('Fees');
        expect(t).toContain('0.00 DEMO');
        expect(t).toContain('You can lose your stake');
        expect(t).toContain('House edge');
        expect(t).toContain('1.00%');
        expect(t).toMatch(/manual/i);
        expect(t).toMatch(/auto/i);
        // never a real-money or USDT claim on a game screen
        expect(t).not.toMatch(/\bUSDT\b/);
      });

      it('an open round from the server is restored as it stands (recovery), the stake locked', () => {
        const html = renderWith(g.node, (qc) => {
          ready(qc);
          g.open(qc);
        });
        const t = text(html);
        expect(t).toContain(g.name === 'Vault Sweeper' ? 'Reconnected — round VS-30418 restored.' : 'Reconnected — run HC-40261 restored.');
        expect(html).toContain('data-mode="cashout"');
        expect(t).toContain(g.name === 'Vault Sweeper' ? 'Cash out 17.10 DEMO' : 'Cash out 10.75 DEMO');
        expect(t).toContain(`Locked while this ${g.noun} is ${g.name === 'Vault Sweeper' ? 'in play' : 'open'}`);
        expect(t).toContain(g.name === 'Vault Sweeper' ? 'Round VS-30418' : 'Run HC-40261');
        // an open round is never covered by a notice and its panel is not inert
        expect(html).not.toContain('role="alert"');
      });

      it('region: the ERR-05 notice covers the stage, the panel is dimmed and inert, no bypass hints', () => {
        const html = renderWith(g.node, (qc) => {
          ready(qc);
          qc.setQueryData(authKeys.accountStatus, account({ gate: 'region', region: { current: { code: 'US', name: 'United States', permitted: false }, declared: null, permitted: false } } as never));
        });
        const t = text(html);
        expect(t).toMatch(/not available in your region|United States/i);
        expect(html).toContain('opacity-60');
        // the only mention is the anti-circumvention line — never how to change or hide a location
        expect(t).not.toMatch(/\b(change|switch|hide|spoof|mask)\b.{0,24}\b(location|region|country|ip)\b/i);
      });

      it('self-excluded: new rounds are blocked with the break / self-exclusion notice', () => {
        const html = renderWith(g.node, (qc) => {
          ready(qc);
          qc.setQueryData(
            authKeys.accountStatus,
            account({ gate: 'self_excluded', selfExclusion: { active: true, startsAt: '2026-11-30T00:00:00Z', endsAt: '2026-12-10T00:00:00Z', kind: 'cooling_off' } } as never),
          );
        });
        expect(text(html)).toMatch(/break|paused on your account/i);
        expect(html).toContain('inert');
      });

      it('self-excluded WITH an open round: no notice over the board — the round can be finished (the server only refuses new ones)', () => {
        const html = renderWith(g.node, (qc) => {
          ready(qc);
          g.open(qc);
          qc.setQueryData(
            authKeys.accountStatus,
            account({ gate: 'self_excluded', selfExclusion: { active: true, startsAt: '2026-11-30T00:00:00Z', endsAt: '2026-12-10T00:00:00Z', kind: 'cooling_off' } } as never),
          );
        });
        const t = text(html);
        expect(t).toContain(`New ${g.noun}s are paused`);
        expect(html).toContain('data-mode="cashout"');
        expect(html).not.toContain('data-regulatory-state');
      });

      it('loss limit reached: new rounds are blocked, the notice says so', () => {
        const html = renderWith(g.node, (qc) => {
          ready(qc);
          qc.setQueryData(rgKeys.state, {
            ...(RG_NONE as object),
            limits: [{ type: 'loss', period: 'day', limit: '10.00', resetsAt: '2026-12-01T00:00:00.000Z', pending: null }],
          });
        });
        expect(text(html)).toMatch(/loss limit/i);
        expect(html).toContain('inert');
      });

      it('mobile (390): the sticky bet bar carries the primary action and "You can lose your stake"', () => {
        media.wide = false;
        const html = renderWith(g.node, ready);
        expect(html).toContain('tablet:hidden');
        expect(text(html)).toContain(g.name === 'Vault Sweeper' ? 'Bet 10.00 DEMO' : 'Bet 5.00 DEMO');
        expect(text(html)).toContain('Fees 0.00');
      });
    });
  }

  it('Vault Sweeper: the mines selector (1–24) and the derived gems are in the panel', () => {
    const html = renderWith(<VaultSweeperGame />, ready);
    expect(html).toContain('data-testid="sweeper-mines"');
    expect(html).toContain('aria-label="Gems on the board"');
    expect(html).toContain('value="22"');
    expect(text(html)).toContain('First gem pays 1.12×');
    expect(text(html)).toContain('Profit on the first gem (1.12×)');
    expect(text(html)).toContain('Cash out after one gem to receive 11.20 DEMO');
  });

  it('High Card: higher / lower / skip buttons in the panel ≥ 1024 while a run is open, with the shortcuts', () => {
    const html = renderWith(<HighCardGame />, (qc) => {
      ready(qc);
      qc.setQueryData(highCardKeys.current, HI_OPEN);
    });
    expect(html).toContain('data-testid="hilo-panel-higher_or_same"');
    expect(html).toContain('data-testid="hilo-panel-lower_or_same"');
    expect(html).toContain('data-testid="hilo-skip"');
    expect(html).toContain('aria-keyshortcuts="H"');
    expect(html).toContain('aria-keyshortcuts="L"');
    expect(html).toContain('aria-keyshortcuts="S"');
    expect(text(html)).toContain('Higher or same · 1.28×');
    expect(text(html)).toContain('Lower or same · 3.21×');
    expect(text(html)).toContain('Skip this card (free)');
    // below 1024 the stage carries the calls instead (one set of buttons per viewport)
    media.wide = false;
    const narrow = renderWith(<HighCardGame />, (qc) => {
      ready(qc);
      qc.setQueryData(highCardKeys.current, HI_OPEN);
    });
    expect(narrow).toContain('data-testid="hilo-call-higher_or_same"');
    expect(narrow).not.toContain('data-testid="hilo-panel-higher_or_same"');
  });
});

describe('rendered · history and fairness pages', () => {
  beforeEach(() => {
    media.wide = true;
  });

  it('guests get a sign-in prompt, never someone’s rounds', () => {
    for (const [node, title] of [
      [<SweeperHistoryPage key="a" />, 'Sign in to see your rounds'],
      [<HiloHistoryPage key="b" />, 'Sign in to see your runs'],
      [<SweeperFairnessPage key="c" />, 'Sign in to verify your rounds'],
      [<HiloFairnessPage key="d" />, 'Sign in to verify your runs'],
    ] as const) {
      expect(text(renderWith(node, undefined, GUEST))).toContain(title);
    }
  });

  it('my rounds: KPIs in DEMO credits, an open round is "In play" (never a loss), settled rounds show their result', () => {
    const items = [OPEN_4_GEMS, CASHED, HIT];
    const html = renderWith(<SweeperHistoryPage />, (qc) => {
      ready(qc);
      qc.setQueryData(gameKeys.betsPage('vault-sweeper', 1, 15), {
        items,
        page: 1,
        pageSize: 15,
        total: 3,
        totalPages: 1,
        summary: { bets: 2, wagered: '20.00', returned: '17.10', net: '-2.90', wins: 1, losses: 1 },
        currency: 'DEMO',
        isDemo: true,
      });
    });
    const t = text(html);
    expect(t).toContain('My rounds');
    expect(t).toContain('In play');
    expect(t).toContain('Cashed out');
    expect(t).toContain('Mine hit');
    expect(t).toContain('1.71×');
    expect(t).toContain('Export CSV');
    expect(t).toContain('DEMO credits');
    expect(t).toContain('Wagered');
    // the open round has no profit column value and no win / lose verdict
    expect(html).toContain('>In play<');
  });

  it('my runs: the same, for High Card', () => {
    const cashed = hiloBet({ status: 'cashed_out', offer: null, cashOutValue: null });
    const html = renderWith(<HiloHistoryPage />, (qc) => {
      ready(qc);
      qc.setQueryData(gameKeys.betsPage('high-card', 1, 15), {
        items: [HI_OPEN, cashed, HI_LOST],
        page: 1,
        pageSize: 15,
        total: 3,
        totalPages: 1,
        summary: { bets: 2, wagered: '10.00', returned: '10.75', net: '0.75', wins: 1, losses: 1 },
        currency: 'DEMO',
        isDemo: true,
      });
    });
    const t = text(html);
    expect(t).toContain('My runs');
    expect(t).toContain('In play');
    expect(t).toContain('Wrong call');
    expect(t).toContain('2.15×');
  });

  const fairnessSeed = (slug: 'vault-sweeper' | 'high-card', v: BetVerification) => (qc: QueryClient) => {
    ready(qc);
    qc.setQueryData(gameKeys.betsPage(slug, 1, 12), { items: [v.bet], page: 1, pageSize: 12, total: 1, totalPages: 1, summary: { bets: 1, wagered: v.bet.stake, returned: v.bet.payout, net: v.bet.net }, currency: 'DEMO', isDemo: true });
    qc.setQueryData(gameKeys.verify(v.bet.id), v);
  };

  it('Vault Sweeper fairness: the seed is revealed, the mines are re-derived and match the record', () => {
    const v = verification('vault-sweeper', 0);
    const html = renderWith(<SweeperFairnessPage />, fairnessSeed('vault-sweeper', v));
    const t = text(html);
    expect(t).toContain('Verify round VS-10001');
    expect(t).toContain('Round VS-10001 verified');
    expect(html).toContain('data-state="verified"');
    expect(html).toContain('data-testid="mine-proof"');
    expect(t).toContain('16, 23, 24');
    expect(t).toContain('Identical mine positions');
    expect(t).toContain('Verify it yourself');
    expect(t).toContain('verifyBet()');
    expect(t).toContain('There is no admin or operator control that can move a mine');
  });

  it('Vault Sweeper fairness: a recorded board that differs from the re-derived one is a FAILED verification', () => {
    const v = verification('vault-sweeper', 0, (o) => {
      o.board = [1, 2, 3];
    });
    const html = renderWith(<SweeperFairnessPage />, fairnessSeed('vault-sweeper', v));
    expect(html).toContain('data-state="failed"');
    expect(text(html)).toContain('doesn’t match the recorded round');
    expect(text(html)).toContain('Different mine positions — this round does not verify');
  });

  it('High Card fairness: every card of the run is re-derived (draw n → card) and matches', () => {
    const v = verification('high-card', 0);
    const html = renderWith(<HiloFairnessPage />, fairnessSeed('high-card', v));
    const t = text(html);
    expect(t).toContain('Run HC-10001 verified');
    expect(html).toContain('data-testid="card-proof"');
    expect(html.match(/data-testid="card-proof-row"/g)).toHaveLength(3); // KC · 9D · 6D
    expect(t).toContain('King of clubs');
    expect(t).toContain('Nine of diamonds');
    expect(t).toContain('Six of diamonds');
    expect(t).toContain('Skip');
    expect(t).toContain('Lower or same ✓ right');
    expect(t).toContain('Identical to the cards the server recorded');
  });

  it('High Card fairness: tampered cards fail', () => {
    const v = verification('high-card', 0, (o) => {
      (o.steps as { card: string }[])[0]!.card = '2C';
    });
    const html = renderWith(<HiloFairnessPage />, fairnessSeed('high-card', v));
    expect(html).toContain('data-state="failed"');
    expect(text(html)).toContain('Different cards — this run does not verify');
  });

  it('a secret server seed is explained, with "Rotate seeds & reveal" — and nothing is verified', () => {
    const v = verification('vault-sweeper', 0);
    const secret = { ...v, revealed: false, verify: { ...v.verify, serverSeed: null }, matches: null, replayable: null } as BetVerification;
    const html = renderWith(<SweeperFairnessPage />, fairnessSeed('vault-sweeper', secret));
    const t = text(html);
    expect(html).toContain('data-state="secret"');
    expect(t).toContain('The server seed of this pair is still secret.');
    expect(t).toContain('Rotate seeds & reveal');
    expect(t).not.toContain('verified');
  });
});

// ══ registration, details content, API wrappers ═════════════════════════════════════════════════

describe('registration and details content', () => {
  it('both games are play screens in the registry (lobby tile + details page offer "Play (DEMO credits)")', () => {
    expect(PLAY_SCREENS.has('vault-sweeper')).toBe(true);
    expect(PLAY_SCREENS.has('high-card')).toBe(true);
    expect(playStateOf('vault-sweeper')).toBe('playable');
    expect(playStateOf('high-card')).toBe('playable');
  });

  it('Vault Sweeper details: payouts are COMPUTED from the shared rules (3 mines · 5 gems = 1.99× → 19.90 DEMO)', () => {
    const rows = SWEEPER_CONTENT.payouts!.rows;
    const r5 = rows.find((r) => r[0] === '3 mines · 5 gems')!;
    expect(r5[2]).toBe('1.99×');
    expect(r5[3]).toBe('19.90 DEMO');
    expect(rows.find((r) => r[0] === '3 mines · 1 gem')).toEqual(['3 mines · 1 gem', '88.00%', '1.12×', '11.20 DEMO']);
    expect(SWEEPER_CONTENT.rules.join(' ')).toMatch(/mine positions are fixed by your seeds before your first pick/);
    expect(SWEEPER_CONTENT.facts.find((f) => f[0] === 'Max payout')![1]).toBe('100,000.00');
  });

  it('High Card details: per-rank chance · multiplier from the shared rules; sure calls "not offered"', () => {
    const rows = HILO_CONTENT.payouts!.rows;
    expect(rows[0]).toEqual(['Ace (low)', 'not offered', '7.69% · 12.87×', '7.69% — wins either call']);
    expect(rows[12]![2]).toBe('not offered');
    expect(rows[3]![1]).toBe('76.92% · 1.28×');
    expect(rows[3]![2]).toBe('30.77% · 3.21×');
    expect(HILO_CONTENT.facts.find((f) => f[0] === 'Max payout')![1]).toBe('100,000.00');
  });
});

describe('API wrappers: DEMO credits only, one idempotency key per request', () => {
  const calls: { url: string; body: Record<string, unknown> | null }[] = [];
  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: { body?: string }) => {
        calls.push({ url: String(url), body: init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null });
        return Promise.resolve(new Response(JSON.stringify({ active: null }), { status: 200, headers: { 'content-type': 'application/json' } }));
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('Vault Sweeper: start names DEMO and carries the key; reveal / cash out carry their keys', async () => {
    await vaultSweeperApi.start('10.00', 3, 'key-start-0001');
    await vaultSweeperApi.reveal('id1', 7, 'key-reveal-001');
    await vaultSweeperApi.cashOut('id1', 'key-cashout-001');
    await vaultSweeperApi.current();
    expect(calls[0]!.url).toMatch(/\/games\/vault-sweeper\/rounds$/);
    expect(calls[0]!.body).toEqual({ stake: '10.00', mines: 3, currency: 'DEMO', idempotencyKey: 'key-start-0001' });
    expect(calls[1]!.url).toMatch(/\/games\/vault-sweeper\/rounds\/id1\/reveal$/);
    expect(calls[1]!.body).toEqual({ tile: 7, idempotencyKey: 'key-reveal-001' });
    expect(calls[2]!.url).toMatch(/\/rounds\/id1\/cashout$/);
    expect(calls[2]!.body).toEqual({ idempotencyKey: 'key-cashout-001' });
    expect(calls[3]!.url).toMatch(/\/games\/vault-sweeper\/rounds\/current$/);
  });

  it('High Card: start names DEMO; a call and a skip are one request each with their keys', async () => {
    await highCardApi.start('5.00', 'key-start-0002');
    await highCardApi.act('id2', 'higher_or_same', 'key-call-00001');
    await highCardApi.act('id2', 'skip', 'key-skip-00001');
    await highCardApi.cashOut('id2', 'key-cashout-002');
    expect(calls[0]!.body).toEqual({ stake: '5.00', currency: 'DEMO', idempotencyKey: 'key-start-0002' });
    expect(calls[1]!.body).toEqual({ action: 'higher_or_same', idempotencyKey: 'key-call-00001' });
    expect(calls[2]!.body).toEqual({ action: 'skip', idempotencyKey: 'key-skip-00001' });
    expect(calls[3]!.url).toMatch(/\/games\/high-card\/rounds\/id2\/cashout$/);
    for (const c of calls) expect(JSON.stringify(c.body)).not.toMatch(/USDT|"currency":"(?!DEMO)/);
  });

  it('current() unwraps { active } and tolerates a bare round or null', async () => {
    expect(await vaultSweeperApi.current()).toBeNull();
    expect(await highCardApi.current()).toBeNull();
  });
});


// ── a round finished in another tab / device: the by-id bet carries no `round` (verifier finding) ─────────────────────

describe('withSettledRound: the table tells the same story as the banner', () => {
  const stripRound = <T extends { round?: unknown }>(b: T): T => {
    const { round: _round, ...rest } = b;
    return rest as T;
  };

  it('Vault Sweeper: a cashed-out round read back by id gets its board, gems and multiplier from the stored outcome', () => {
    const bet = stripRound(CASHED);
    expect(bet.round).toBeUndefined();
    const out = sw.withSettledRound(bet);
    expect(out.round).toMatchObject({
      status: 'cashed_out',
      mines: 3,
      gems: 4,
      revealed: [1, 8, 12, 15],
      hitMine: null,
      multiplier: '1.71',
      cashOutValue: null,
      next: null,
      board: [3, 13, 20],
    });
    // the stat tiles and the banner now agree (no "1.00x" under a "Cashed out at 1.71x" banner)
    expect(sw.resultCopy(out).headline).toBe('Cashed out at 1.71× — you won 17.10 DEMO');
  });

  it('Vault Sweeper: a hit round keeps the hit tile and the mine layout; nothing to hydrate leaves the bet unchanged', () => {
    const out = sw.withSettledRound(stripRound(HIT));
    expect(out.round).toMatchObject({ status: 'lost', gems: 2, hitMine: 13, multiplier: '0.00', board: [3, 13, 20] });
    expect(sw.withSettledRound(HIT)).toBe(HIT); // already has a round
    expect(sw.withSettledRound(OPEN_4_GEMS)).toBe(OPEN_4_GEMS); // open rounds are never rebuilt
    const unknown = { ...stripRound(HIT), outcome: { status: 'weird' } } as unknown as MinesBetView;
    expect(sw.withSettledRound(unknown)).toBe(unknown); // an unexpected outcome is not guessed at
  });

  it('High Card: the card, the steps and the right calls come from the stored outcome', () => {
    const settled = hiloBet({ status: 'cashed_out', offer: null, cashOutValue: null });
    const bet = stripRound(settled);
    const out = hl.withSettledRound(bet);
    expect(out.round).toMatchObject({
      status: 'cashed_out',
      start: '7C',
      current: '4S',
      rightCalls: 2,
      multiplier: '2.15',
      offer: null,
      cashOutValue: null,
    });
    expect(out.round?.steps).toHaveLength(2);
    expect(hl.resultCopy(out).headline).toBe('Cashed out at 2.15× — you won 10.75 DEMO');
    // with no round the banner could only say "Run settled" — the finding
    expect(hl.resultCopy(bet).headline).toBe('Run settled');
  });

  it('High Card: a lost run explains the wrong call; open or unexpected bets are left alone', () => {
    const lost = hiloBet({
      status: 'lost',
      steps: [{ action: 'higher_or_same', card: '3D', win: false, stepMultiplier: null }],
      multiplier: '0.00',
      rightCalls: 0,
      offer: null,
      cashOutValue: null,
    });
    const out = hl.withSettledRound(stripRound(lost));
    expect(out.round?.status).toBe('lost');
    expect(out.round?.current).toBe('3D');
    expect(hl.resultCopy(out).headline).toMatch(/^Wrong call/);
    const open = hiloBet({});
    expect(hl.withSettledRound(open)).toBe(open);
    const odd = { ...stripRound(lost), outcome: {} } as HiloBetView;
    expect(hl.withSettledRound(odd)).toBe(odd);
  });
});

describe('returnWords: a partial return is never called a win', () => {
  it('net > 0 won · net = 0 bet back · net < 0 less than your bet (decimal strings, no floats)', () => {
    expect(returnWords('17.10', '7.10')).toBe('you won 17.10 DEMO');
    expect(returnWords('10.00', '0.00')).toBe('your bet back — 10.00 DEMO');
    expect(returnWords('9.50', '-0.50')).toBe('9.50 DEMO back — less than your bet');
    expect(returnWords('0.00', '-10.00')).toBe('0.00 DEMO back — less than your bet');
    expect(returnWords('10.00', 'not-a-number')).toBe('10.00 DEMO back');
  });
});
