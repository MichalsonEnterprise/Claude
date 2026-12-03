/**
 * Vault Sweeper pure helpers (no React): tile names, what each tile shows, the stat tiles of every state, copy for
 * results and history rows, the replayed board of the verifier and the keyboard map of the grid. Multipliers, chances and
 * mine positions come from `@gp/shared/fair` (the same code the server settles with) — nothing here can choose or change
 * a mine. Amounts: decimal.js only. DEMO credits only (no cash value).
 */
import { fairGame, mines, type FairGameInfo } from '@gp/shared/fair';
import { formatAmount, money } from '@gp/shared/money';

import { payoutPreview, returnWords } from '@/components/games/kit/amount';
import type { MinesBetView, MinesRoundView } from '@/lib/api/vault-sweeper';

export const SLUG = 'vault-sweeper';
export const INFO = fairGame(SLUG) as FairGameInfo;
export const TILES = mines.MINES_RULES.tiles;
export const SIDE = 5;
export const MIN_MINES = mines.MINES_RULES.minMines;
export const MAX_MINES = mines.MINES_RULES.maxMines;
export const DEFAULT_MINES = 3;
export const MINES_OPTIONS = Array.from({ length: MAX_MINES - MIN_MINES + 1 }, (_, i) => MIN_MINES + i);

/** The tile's row / column (1-based, top-left = row 1 · column 1). */
export function tilePosition(tile: number): { row: number; col: number } {
  return { row: Math.floor(tile / SIDE) + 1, col: (tile % SIDE) + 1 };
}

/** "Row 4 · column 4" — also the accessible name of a tile. */
export function tileName(tile: number): string {
  const { row, col } = tilePosition(tile);
  return `Row ${row} · column ${col}`;
}

export const gemsTotal = (minesCount: number) => TILES - minesCount;
export const gemsLeft = (minesCount: number, gems: number) => TILES - minesCount - gems;

/** What the first pick pays and how likely it is to be a gem — straight from the published formula. */
export function firstPick(minesCount: number): { multiplier: string; chance: string } {
  return { multiplier: mines.minesMultiplier(minesCount, 1), chance: mines.minesNextChance(minesCount, 0) };
}

/** Multiplier after `gems` gems for `minesCount` mines ("1.71"); '1.00' before the first gem. */
export const multiplierAfter = (minesCount: number, gems: number) => mines.minesMultiplier(minesCount, gems);

/** stake × multiplier truncated to 2 dp (what a cash-out shows before the server confirms it). */
export const cashOutPreview = (stake: string, multiplier: string) => payoutPreview(stake, multiplier);

/** The three "Example" figures of the rules card: 1 gem · 3 gems · 5 gems for the chosen mines. */
export function exampleLine(minesCount: number): string {
  const gems = [1, 3, 5].filter((g) => g <= gemsTotal(minesCount));
  return gems.map((g) => `${g} gem${g === 1 ? '' : 's'} ${multiplierAfter(minesCount, g)}×`).join(' · ');
}

// ── what a tile shows ─────────────────────────────────────────────────────────────────────────

export type TileState =
  /** Not revealed (and, in an open round, unknown). */
  | 'hidden'
  /** A gem the player revealed. */
  | 'gem'
  /** The mine the player hit. */
  | 'hit'
  /** Another mine, shown after the round is settled (dimmed). */
  | 'mine'
  /** A gem the player did not pick, shown after the round is settled (dimmed). */
  | 'gem-dim';

/** The state of one tile. `board` (mine positions) is only ever known once the server has settled the round. */
export function tileState(tile: number, round: Pick<MinesRoundView, 'revealed' | 'hitMine' | 'board'> | null): TileState {
  if (!round) return 'hidden';
  if (round.revealed.includes(tile)) return 'gem';
  if (round.hitMine === tile) return 'hit';
  if (round.board) return round.board.includes(tile) ? 'mine' : 'gem-dim';
  return 'hidden';
}

/** Accessible name of a tile: where it is and what it shows. */
export function tileLabel(tile: number, state: TileState): string {
  const what: Record<TileState, string> = {
    hidden: 'not revealed',
    gem: 'gem',
    hit: 'mine — you hit it',
    mine: 'mine',
    'gem-dim': 'gem, not picked',
  };
  return `${tileName(tile)}, ${what[state]}`;
}

/**
 * The round as the board may show it. While a settling response is still landing the hit tile may turn over but the rest
 * of the board stays hidden: the mine layout arrives with the settled round and is shown only once it has landed.
 */
export function visibleRound(round: MinesRoundView | null, landing: boolean): MinesRoundView | null {
  if (!round) return null;
  return landing ? { ...round, board: null } : round;
}

// ── stat tiles ────────────────────────────────────────────────────────────────────────────────

export type Tone = 'neutral' | 'brand' | 'danger';
export interface StatTile {
  id: 'multiplier' | 'cashout' | 'next' | 'board' | 'result' | 'paid' | 'net';
  label: string;
  value: string;
  tone: Tone;
  /** The value is a DEMO credit amount (a raw decimal string, formatted with the unit when rendered). */
  credits?: boolean;
  /** Show a +/− sign (net results). */
  signed?: boolean;
  /** Shorter value for < 768. */
  short?: string;
}

const x = (m: string) => `${m}×`;

/**
 * The four stat tiles above the board (GM-03): open round → multiplier · cash-out value · next safe tile · board; settled →
 * round result · paid to balance · net result · what ended it. With no round the tiles preview the published formula for
 * the chosen mines — nothing is invented.
 */
export function statTiles(input: {
  round: MinesRoundView | null;
  bet: Pick<MinesBetView, 'stake' | 'payout' | 'net'> | null;
  minesChosen: number;
  stake: string | null;
  settled: boolean;
}): StatTile[] {
  const { round, bet, minesChosen, settled } = input;
  if (round && settled && bet) {
    const lost = round.status === 'lost';
    const netTone: Tone = money(bet.net).gt(0) ? 'brand' : money(bet.net).lt(0) ? 'danger' : 'neutral';
    return [
      { id: 'result', label: 'Round result', value: x(round.multiplier), tone: lost ? 'danger' : 'brand' },
      { id: 'paid', label: 'Paid to balance', value: bet.payout, tone: 'neutral', credits: true },
      { id: 'net', label: 'Net result', value: bet.net, tone: netTone, credits: true, signed: true },
      {
        id: 'board',
        label: 'Board',
        value: lost
          ? `Mine on pick ${round.gems + 1}`
          : `Cashed out after ${round.gems} gem${round.gems === 1 ? '' : 's'}`,
        tone: 'neutral',
      },
    ];
  }
  if (round) {
    return [
      { id: 'multiplier', label: 'Current multiplier', value: x(round.multiplier), tone: round.gems > 0 ? 'brand' : 'neutral' },
      {
        id: 'cashout',
        label: 'Cash-out value',
        value: round.cashOutValue ?? '—',
        tone: 'neutral',
        credits: !!round.cashOutValue,
      },
      {
        id: 'next',
        label: 'Next safe tile',
        value: round.next ? `${x(round.next.multiplier)} · ${round.next.chance}%` : '—',
        short: round.next ? x(round.next.multiplier) : '—',
        tone: 'neutral',
      },
      {
        id: 'board',
        label: 'Board',
        value: `${round.mines} mine${round.mines === 1 ? '' : 's'} · ${gemsLeft(round.mines, round.gems)} gems left`,
        tone: 'neutral',
      },
    ];
  }
  const first = firstPick(minesChosen);
  return [
    { id: 'multiplier', label: 'Current multiplier', value: x('1.00'), tone: 'neutral' },
    { id: 'cashout', label: 'Cash-out value', value: '—', tone: 'neutral' },
    { id: 'next', label: 'First tile', value: `${x(first.multiplier)} · ${first.chance}%`, short: x(first.multiplier), tone: 'neutral' },
    {
      id: 'board',
      label: 'Board',
      value: `${minesChosen} mine${minesChosen === 1 ? '' : 's'} · ${gemsTotal(minesChosen)} gems`,
      tone: 'neutral',
    },
  ];
}

/** The line under the board: what to do now, or what just happened (every sentence is true of the server's round). */
export function statusLine(input: {
  round: MinesRoundView | null;
  settled: boolean;
  landing: boolean;
  offline: boolean;
  starting: boolean;
}): { tone: 'info' | 'win' | 'lose' | 'offline'; text: string } | null {
  const { round, settled, landing, offline, starting } = input;
  if (offline) return { tone: 'offline', text: 'Offline — reconnecting… your last move was saved on the server.' };
  if (starting) return { tone: 'info', text: 'Starting the round — the mines are fixed by your seeds before the first pick.' };
  if (landing) return { tone: 'info', text: 'Revealing…' };
  if (!round) return null;
  if (settled && round.status === 'lost' && round.hitMine !== null) {
    const { row, col } = tilePosition(round.hitMine);
    const others = round.mines - 1;
    return {
      tone: 'lose',
      text: `Row ${row} · column ${col} was a mine — ${
        others === 0 ? 'it was the only mine' : `the other ${others === 1 ? 'mine is' : `${others} mines are`} shown dimmed`
      }.`,
    };
  }
  if (settled && round.status === 'cashed_out') {
    return {
      tone: 'win',
      text: `Cashed out at ${x(round.multiplier)} after ${round.gems} gem${round.gems === 1 ? '' : 's'} — the mines are shown dimmed.`,
    };
  }
  if (round.status === 'active') {
    return {
      tone: 'info',
      text:
        round.gems === 0
          ? 'Tap a tile to reveal it — you can cash out after your first gem.'
          : `${round.gems} gem${round.gems === 1 ? '' : 's'} found · ${gemsLeft(round.mines, round.gems)} left — reveal another tile or cash out.`,
    };
  }
  return null;
}

// ── results & history ─────────────────────────────────────────────────────────────────────────

/**
 * A settled round read back by id (`GET /games/bets/:id`, e.g. after it was finished in another tab or on another device)
 * has no `round` view. Rebuild it from the stored outcome — the same fields the server's round view carries once settled —
 * so the board, the stat tiles and the banner tell one story. Anything missing or unexpected returns the bet unchanged.
 */
export function withSettledRound(bet: MinesBetView): MinesBetView {
  if (bet.round || bet.status !== 'settled') return bet;
  const o = bet.outcome ?? {};
  const status = o.status;
  const mineCount = typeof o.mines === 'number' ? o.mines : Number(bet.params?.mines);
  if ((status !== 'lost' && status !== 'cashed_out') || !Number.isInteger(mineCount) || mineCount < 1 || !Array.isArray(o.revealed)) return bet;
  const round: MinesRoundView = {
    status,
    mines: mineCount,
    gems: o.revealed.length,
    revealed: o.revealed,
    hitMine: typeof o.hitMine === 'number' ? o.hitMine : null,
    multiplier: o.multiplier ?? bet.multiplier ?? '0.00',
    cashOutValue: null,
    next: null,
    board: Array.isArray(o.board) ? o.board : null,
    maxPayout: mines.MINES_RULES.maxPayout,
  };
  return { ...bet, round };
}

/** Copy of the result banner (real settled round only). */
export function resultCopy(bet: MinesBetView): { headline: string; detail: string } {
  const round = bet.round;
  const o = bet.outcome ?? {};
  const gems = round?.gems ?? o.revealed?.length ?? 0;
  const m = round?.multiplier ?? o.multiplier ?? '0.00';
  const mineCount = round?.mines ?? o.mines ?? bet.params?.mines ?? 0;
  const status = round?.status ?? o.status;
  if (status === 'lost') {
    return {
      headline: 'Mine hit — no win this round',
      detail: `Vault Sweeper · pick ${gems + 1} was a mine · ${gems} gem${gems === 1 ? '' : 's'} found first${
        gems ? ` (${multiplierAfter(Number(mineCount), gems)}×)` : ''
      }`,
    };
  }
  const board = gems === gemsTotal(Number(mineCount));
  return {
    headline: `${board ? 'Board cleared' : 'Cashed out'} at ${x(m)} — ${returnWords(bet.payout, bet.net)}`,
    detail: `Vault Sweeper · ${mineCount} mine${Number(mineCount) === 1 ? '' : 's'} · ${gems} gem${gems === 1 ? '' : 's'}${board ? ' — every gem found' : ''}`,
  };
}

/** "1.47×" / "0.00×" — the pill of the recent-results strip and the multiplier column. */
export function multiplierLabel(bet: Pick<MinesBetView, 'outcome' | 'multiplier'>): string {
  const m = bet.outcome?.multiplier ?? (bet.multiplier ? money(bet.multiplier).toFixed(2) : null);
  return m ? `${m}×` : '—';
}

/** One-line summary of a round for cards ("3 mines · 4 gems · 1.71×"). */
export function roundSummary(bet: MinesBetView): string {
  const o = bet.outcome ?? {};
  const gems = o.revealed?.length ?? 0;
  const mineCount = o.mines ?? bet.params?.mines ?? '?';
  return `${mineCount} mine${Number(mineCount) === 1 ? '' : 's'} · ${gems} gem${gems === 1 ? '' : 's'} · ${multiplierLabel(bet)}`;
}

/** How the round ended ("Cashed out" / "Mine hit" / "Open"). */
export function endLabel(bet: Pick<MinesBetView, 'status' | 'outcome'>): string {
  if (bet.status === 'active') return 'In play';
  return bet.outcome?.status === 'lost' ? 'Mine hit' : 'Cashed out';
}

/** "17, 18, 24" (tile numbers, top-left = 0) — the mine positions as the formula states them. */
export const minesLine = (tiles: readonly number[]) => tiles.join(', ');

/** The verifier's one-line description of a (replayed or recorded) outcome. */
export function describeOutcome(o: Record<string, unknown>): string {
  const s = o as Partial<mines.MinesState> & { board?: number[]; picks?: number[] };
  if (!Array.isArray(s.board) || typeof s.status !== 'string') return JSON.stringify(o);
  const end = s.status === 'lost' ? `mine hit on tile ${s.hitMine}` : `cashed out at ${s.multiplier}×`;
  return `${s.mines} mines on tiles ${minesLine(s.board)} (tile = row × 5 + column) · ${s.revealed?.length ?? 0} gems · ${end}`;
}

// ── keyboard ──────────────────────────────────────────────────────────────────────────────────

/** The tile an arrow / Home / End key moves the focus to (stays put at the edges). */
export function moveFocus(tile: number, key: string): number {
  const { row, col } = { row: Math.floor(tile / SIDE), col: tile % SIDE };
  switch (key) {
    case 'ArrowLeft':
      return col > 0 ? tile - 1 : tile;
    case 'ArrowRight':
      return col < SIDE - 1 ? tile + 1 : tile;
    case 'ArrowUp':
      return row > 0 ? tile - SIDE : tile;
    case 'ArrowDown':
      return row < SIDE - 1 ? tile + SIDE : tile;
    case 'Home':
      return row * SIDE;
    case 'End':
      return row * SIDE + SIDE - 1;
    default:
      return tile;
  }
}

/**
 * "Pick a random tile": a random UNREVEALED tile. This is the player's own choice of where to tap — the mine positions
 * are fixed by the seeds before the first pick, so which tile is tapped never changes the odds. `rand(n)` is injectable
 * for tests; the default uses the browser's crypto source (rejection sampling, no modulo bias).
 */
export function randomTile(revealed: readonly number[], rand: (n: number) => number = cryptoInt): number | null {
  const free: number[] = [];
  for (let t = 0; t < TILES; t += 1) if (!revealed.includes(t)) free.push(t);
  if (!free.length) return null;
  return free[rand(free.length)]!;
}

function cryptoInt(n: number): number {
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < limit) return buf[0]! % n;
  }
}

// ── profit box (bet panel) ────────────────────────────────────────────────────────────────────

export interface ProfitBox {
  label: string;
  /** DEMO credits (raw decimal string), shown signed. */
  value: string;
  tone: Tone;
  sub: string;
}

const profitOf = (payout: string, stake: string) => money(payout).minus(money(stake)).toFixed(2);

/**
 * "Total profit" tile of the bet panel: what a cash-out pays right now (open round), what the first gem would pay
 * (before the bet), or how the last round ended — only a round whose reveal has landed.
 */
export function profitBox(input: {
  round: MinesRoundView | null;
  bet: Pick<MinesBetView, 'stake' | 'payout' | 'net'> | null;
  settled: boolean;
  minesChosen: number;
  stake: string | null;
}): ProfitBox {
  const { round, bet, settled, minesChosen, stake } = input;
  if (round && settled && bet) {
    const lost = round.status === 'lost';
    return {
      label: lost ? `Last round · mine on pick ${round.gems + 1}` : `Last round · cashed out at ${x(round.multiplier)}`,
      value: bet.net,
      tone: lost ? 'danger' : 'brand',
      sub: lost
        ? `Stake lost · ${round.gems} gem${round.gems === 1 ? '' : 's'} found before the mine`
        : `${formatAmount(bet.payout)} DEMO paid to your balance`,
    };
  }
  if (round && round.status === 'active') {
    if (round.cashOutValue && bet) {
      return {
        label: `Total profit (${x(round.multiplier)})`,
        value: profitOf(round.cashOutValue, bet.stake),
        tone: 'brand',
        sub: `Cash out now to receive ${formatAmount(round.cashOutValue)} DEMO`,
      };
    }
    return {
      label: 'Total profit (1.00×)',
      value: '0.00',
      tone: 'neutral',
      sub: 'Reveal a tile — you can cash out after your first gem.',
    };
  }
  const first = firstPick(minesChosen);
  if (stake && money(stake).gt(0)) {
    const pay = cashOutPreview(stake, first.multiplier);
    return {
      label: `Profit on the first gem (${x(first.multiplier)})`,
      value: profitOf(pay, stake),
      tone: 'brand',
      sub: `Cash out after one gem to receive ${formatAmount(pay)} DEMO`,
    };
  }
  return { label: 'Profit on the first gem', value: '0.00', tone: 'neutral', sub: 'Enter a bet amount to see it.' };
}

// ── auto-play ────────────────────────────────────────────────────────────────────────────────

/** Problem with the "gems per round" auto-play setting (null = fine): a whole number from 1 to the gems on the board. */
export function autoGoalProblem(value: string, minesChosen: number): string | null {
  if (!/^\d+$/.test(value)) return 'Enter a whole number of gems.';
  const n = Number(value);
  const max = gemsTotal(minesChosen);
  if (n < 1) return 'Reveal at least 1 gem per round.';
  if (n > max) return `With ${minesChosen} mine${minesChosen === 1 ? '' : 's'} the board has ${max} gems.`;
  return null;
}
