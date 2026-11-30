/**
 * Pool Keno (GM-07) display helpers — pure and unit-tested. The 10 drawn numbers ALWAYS come from the server's
 * commit–reveal stream (the first 10 of a shuffle of 1…40) and are re-derived in the browser with `verifyBet()` from
 * `@gp/shared/fair`; nothing here decides a number. The paytable of every (risk, picks) pair is read from the shared
 * rules (`keno.kenoTable`) and its exact hit chances from `keno.kenoHitChance` — never typed by hand. Chances and
 * amounts use decimal.js, never JS floats. Quick pick only chooses the PLAYER's own numbers (crypto-random integers with
 * rejection sampling); it has no influence on what is drawn. Games run on DEMO credits (no cash value).
 */
import { ByteStream, fairGame, keno, type KenoOutcome, type KenoParams, type KenoRisk } from '@gp/shared/fair';
import { MoneyDecimal, formatAmount, money, type Money } from '@gp/shared/money';

import type { GameBetView } from '@/lib/api/games';

export const SLUG = 'pool-keno';
export const INFO = fairGame(SLUG)!;
export const NAME = 'Pool Keno';

export const NUMBERS = keno.KENO_RULES.numbers;
export const DRAWN = keno.KENO_RULES.drawn;
export const MIN_PICKS = keno.KENO_RULES.minPicks;
export const MAX_PICKS = keno.KENO_RULES.maxPicks;
export const RISKS: readonly KenoRisk[] = keno.KENO_RISKS;
export const RISK_LABEL: Record<KenoRisk, string> = { low: 'Low', classic: 'Classic', medium: 'Medium', high: 'High' };
/** 6 picks · Classic is the designed GM-07 table. */
export const DEFAULT_RISK: KenoRisk = 'classic';
/** What Quick pick chooses when the board is empty (the designed GM-07 pick count). */
export const QUICK_PICK_DEFAULT = 6;
export const ALL_NUMBERS: readonly number[] = Array.from({ length: NUMBERS }, (_, i) => i + 1);

/** A settled Pool Keno bet as the API returns it (outcome carries the 10 drawn numbers in draw order and the hits). */
export type KenoBet = GameBetView<Record<string, unknown> & KenoParams, Record<string, unknown> & KenoOutcome>;

// ── published tables, exact chances ────────────────────────────────────────────────────────────

/** The published multipliers of a table, indexed by number of hits (0 … picks), identical for every player. */
export function tableOf(risk: KenoRisk, picks: number): readonly string[] {
  return keno.kenoTable(risk, picks);
}

/** '1.1' → '1.10×' · '0' → '0.00×'. */
export const fmtMult = (m: string | null | undefined): string =>
  m === null || m === undefined || m === '' ? '—' : `${formatAmount(m)}×`;

/** Percent text with the precision the rare rows need: ≥ 1 → "15.47", ≥ 0.01 → "0.197", below → "0.0055". */
export function chanceText(pct: Money): string {
  const dp = pct.gte(1) ? 2 : pct.gte('0.01') ? 3 : 4;
  return pct.toDecimalPlaces(dp, MoneyDecimal.ROUND_HALF_UP).toFixed(dp);
}

/** Exact chance (percent text) of exactly `hits` hits with `picks` picks. */
export function hitChance(picks: number, hits: number): string {
  return chanceText(keno.kenoHitChance(picks, hits).times(100));
}

export interface HitRow {
  hits: number;
  /** Published multiplier, 2 dp. */
  multiplier: string;
  /** Exact chance per draw, percent text. */
  chance: string;
  zero: boolean;
}

/** One row per number of hits (0 … picks): what it pays and how often it happens. */
export function payTable(risk: KenoRisk, picks: number): HitRow[] {
  return tableOf(risk, picks).map((m, hits) => ({
    hits,
    multiplier: money(m).toFixed(2),
    chance: hitChance(picks, hits),
    zero: money(m).isZero(),
  }));
}

/** "0 or 1 hit" · "0, 1 or 2 hits" — the hit counts that pay nothing. */
export function hitsList(hits: readonly number[]): string {
  if (hits.length === 0) return 'no hit count';
  const word = hits.length === 1 && hits[0] === 1 ? 'hit' : 'hits';
  if (hits.length === 1) return `${hits[0]} ${word}`;
  const head = hits.slice(0, -1).join(', ');
  return `${head} or ${hits[hits.length - 1]} ${hits[hits.length - 1] === 1 ? 'hit' : 'hits'}`;
}

export interface KenoStats {
  picks: number;
  risk: KenoRisk;
  rows: HitRow[];
  /** Highest multiplier of the table and the hit count that pays it. */
  top: { multiplier: string; hits: number };
  /** Hit counts that pay 0.00× and the exact chance that a draw is one of them. */
  noPay: { hits: number[]; chance: string };
  /** Exact RTP in percent, 3 dp truncated ("98.997"). */
  rtp: string;
  /** House edge of THIS table in percent = 100 − RTP (3 dp, so the edge is never understated). */
  edge: string;
}

export function kenoStats(risk: KenoRisk, picks: number): KenoStats {
  const rows = payTable(risk, picks);
  const top = rows.reduce((a, b) => (money(b.multiplier).gt(money(a.multiplier)) ? b : a));
  const zeroHits = rows.filter((r) => r.zero).map((r) => r.hits);
  let noPay = new MoneyDecimal(0);
  for (const h of zeroHits) noPay = noPay.plus(keno.kenoHitChance(picks, h).times(100));
  const rtp = rtpLabel(risk, picks);
  return {
    picks,
    risk,
    rows,
    top: { multiplier: top.multiplier, hits: top.hits },
    noPay: { hits: zeroHits, chance: chanceText(noPay) },
    rtp,
    edge: new MoneyDecimal(100).minus(rtp).toFixed(3),
  };
}

/** Exact RTP of a table in percent, 3 decimals truncated ("98.997") — the published figure, never rounded up. */
export function rtpLabel(risk: KenoRisk, picks: number): string {
  return keno.kenoRtp(risk, picks).times(100).toDecimalPlaces(3, MoneyDecimal.ROUND_DOWN).toFixed(3);
}

// ── picking ────────────────────────────────────────────────────────────────────────────────────

/** Valid pick count (1 … 10) — the table exists only for those. */
export const validPickCount = (n: number): boolean => Number.isInteger(n) && n >= MIN_PICKS && n <= MAX_PICKS;

/** Add / remove a number. At the maximum an extra number is refused (`blocked`), never swapped silently. */
export function togglePick(picks: readonly number[], n: number): { picks: number[]; blocked: boolean } {
  if (!Number.isInteger(n) || n < 1 || n > NUMBERS) return { picks: [...picks], blocked: false };
  if (picks.includes(n)) return { picks: picks.filter((p) => p !== n), blocked: false };
  if (picks.length >= MAX_PICKS) return { picks: [...picks], blocked: true };
  return { picks: [...picks, n].sort((a, b) => a - b), blocked: false };
}

/** Uniform integer in [0, maxExclusive) from crypto-random 32-bit values, rejecting the biased tail (no floats). */
export function cryptoRandomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive < 1 || maxExclusive > 0x1_0000_0000)
    throw new RangeError('maxExclusive out of range');
  const limit = 0x1_0000_0000 - (0x1_0000_0000 % maxExclusive);
  const buf = new Uint32Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(buf);
    if (buf[0]! < limit) return buf[0]! % maxExclusive;
  }
}

/**
 * Quick pick: `count` different numbers chosen at random for the PLAYER (partial Fisher–Yates over 1…40 with the given
 * integer source). It only fills the player's own picks — what is drawn is decided on the server from the seeds.
 */
export function quickPick(count: number, randomInt: (maxExclusive: number) => number = cryptoRandomInt): number[] {
  const n = Math.min(MAX_PICKS, Math.max(MIN_PICKS, Math.trunc(count)));
  const pool = [...ALL_NUMBERS];
  for (let i = 0; i < n; i++) {
    const j = i + randomInt(pool.length - i);
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }
  return pool.slice(0, n).sort((a, b) => a - b);
}

// ── board ──────────────────────────────────────────────────────────────────────────────────────

export type CellState = 'plain' | 'picked' | 'hit' | 'drawn' | 'miss';

/**
 * State of one number on the board. While the draw is still being revealed (`drawnShown` = the numbers shown so far) a
 * picked number that has not come up is simply "picked"; "not drawn" is only said once the whole draw is on the board.
 */
export function cellState(n: number, picks: readonly number[], drawnShown: readonly number[], complete: boolean): CellState {
  const picked = picks.includes(n);
  const drawn = drawnShown.includes(n);
  if (picked && drawn) return 'hit';
  if (drawn) return 'drawn';
  if (picked) return complete ? 'miss' : 'picked';
  return 'plain';
}

export const CELL_WORD: Record<CellState, string> = {
  plain: 'not picked',
  picked: 'your pick',
  hit: 'hit — drawn and picked',
  drawn: 'drawn, not picked',
  miss: 'your pick, not drawn',
};

/** "3 · 11 · 17" — a number list for the panel. */
export const joinNumbers = (list: readonly number[]): string => list.join(' · ');

/** Roving-grid move (arrows / Home / End) on a `columns`-wide board of 1…40; returns the new number or the same one. */
export function moveFocus(current: number, key: string, columns: number): number {
  const total = NUMBERS;
  let n = current;
  switch (key) {
    case 'ArrowLeft':
      n = current - 1;
      break;
    case 'ArrowRight':
      n = current + 1;
      break;
    case 'ArrowUp':
      n = current - columns;
      break;
    case 'ArrowDown':
      n = current + columns;
      break;
    case 'Home':
      n = 1;
      break;
    case 'End':
      n = total;
      break;
    default:
      return current;
  }
  return n < 1 || n > total ? current : n;
}

// ── outcomes & history ─────────────────────────────────────────────────────────────────────────

/**
 * A recorded outcome in the published Pool Keno shape AND consistent with the rules: 1–10 different picks, 10 different
 * drawn numbers, `hits` exactly the picks that were drawn, and the multiplier the one the table publishes for that many
 * hits. Anything else — legacy DEMO rows — is never drawn on the board.
 */
export function isKenoOutcome(o: unknown): o is KenoOutcome {
  if (!o || typeof o !== 'object') return false;
  const v = o as Record<string, unknown>;
  const num = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 1 && (x as number) <= NUMBERS;
  const list = (x: unknown): x is number[] => Array.isArray(x) && x.every(num) && new Set(x).size === x.length;
  if (!list(v.picks) || !validPickCount(v.picks.length)) return false;
  if (!list(v.drawn) || v.drawn.length !== DRAWN) return false;
  if (!list(v.hits)) return false;
  if (!(RISKS as readonly unknown[]).includes(v.risk)) return false;
  if (typeof v.multiplier !== 'string') return false;
  const drawn = v.drawn;
  const expected = v.picks.filter((p) => drawn.includes(p));
  const got = [...v.hits].sort((a, b) => a - b);
  if (expected.length !== got.length || !expected.slice().sort((a, b) => a - b).every((x, i) => x === got[i])) return false;
  try {
    return money(v.multiplier).eq(money(tableOf(v.risk as KenoRisk, v.picks.length)[got.length]!));
  } catch {
    return false;
  }
}

/** "3 hits" · "1 hit". */
export const hitsWord = (n: number): string => `${n} hit${n === 1 ? '' : 's'}`;

/** One line for the verifier / history ("6 picks · Classic · 3 hits → 2.50×"). */
export function describeKenoOutcome(o: Record<string, unknown>): string {
  if (!isKenoOutcome(o)) return 'not in the published Pool Keno format';
  return `${o.picks.length} picks · ${RISK_LABEL[o.risk]} · ${hitsWord(o.hits.length)} → ${fmtMult(o.multiplier)}`;
}

/** "6 picks · Classic". */
export const tableName = (risk: KenoRisk, picks: number): string => `${picks} pick${picks === 1 ? '' : 's'} · ${RISK_LABEL[risk]}`;

/** Pill label for a recent draw ("3 hits · 2.50×"). */
export const drawLabel = (bet: KenoBet): string =>
  isKenoOutcome(bet.outcome) ? `${hitsWord(bet.outcome.hits.length)} · ${fmtMult(bet.multiplier ?? bet.outcome.multiplier)}` : '—';

/** Exact chance of the landed hit count ("12.69" for 3 hits with 6 picks). */
export const outcomeChance = (o: KenoOutcome): string => hitChance(o.picks.length, o.hits.length);

/** Sentence for the result banner: "3 of your 6 picks were drawn (3, 11, 30)". */
export function drawSentence(o: KenoOutcome): string {
  const k = o.hits.length;
  const picks = o.picks.length;
  if (k === 0) return `none of your ${picks} pick${picks === 1 ? '' : 's'} ${picks === 1 ? 'was' : 'were'} drawn`;
  const list = [...o.hits].sort((a, b) => a - b).join(', ');
  return `${k} of your ${picks} pick${picks === 1 ? '' : 's'} ${k === 1 ? 'was' : 'were'} drawn (${list})`;
}

/** Win tally ("Won 4 of 7") — a draw that returned part of the stake counts. */
export function winTally(bets: readonly Pick<KenoBet, 'payout'>[]): { won: number; total: number } {
  return { won: bets.filter((b) => money(b.payout).gt(0)).length, total: bets.length };
}

// ── fairness: how the 10 numbers are drawn ─────────────────────────────────────────────────────

export interface DrawStep {
  /** 1-based draw number (1 … 10). */
  step: number;
  /** Numbers still in the pool at this step (40 − step + 1). */
  range: number;
  /** The accepted 4-byte value, as hex, and how many values were rejected before it (practically never). */
  u32: number;
  hex: string;
  rejected: number;
  /** u32 mod range. */
  offset: number;
  /** 1-based position the drawn number was swapped in from (step + offset). */
  from: number;
  /** The number drawn at this step. */
  number: number;
}

const TWO_32 = 4_294_967_296;
export const u32Hex = (u32: number): string => `0x${(u32 >>> 0).toString(16).padStart(8, '0')}`;

/**
 * The forward Fisher–Yates shuffle of 1…40 behind the draw, step by step: step i swaps position i with
 * `uniformInt(i, 39)` (the 4-byte value mod the numbers left, rejecting the biased tail) and the first 10 positions are
 * the draw. This only SHOWS the arithmetic of the published rule — a unit test pins it to `keno.kenoDraw` over many seeds.
 */
export function drawSteps(seed: { serverSeed: string; clientSeed: string; nonce: number }): DrawStep[] {
  const stream = new ByteStream(seed);
  const a = [...ALL_NUMBERS];
  const out: DrawStep[] = [];
  for (let i = 0; i < DRAWN; i++) {
    const range = NUMBERS - i;
    const limit = TWO_32 - (TWO_32 % range);
    let rejected = 0;
    let u32 = 0;
    for (let k = 0; k < 32; k++) {
      u32 = stream.nextU32();
      if (u32 < limit) break;
      rejected += 1;
    }
    const offset = u32 % range;
    const j = i + offset;
    const tmp = a[i]!;
    a[i] = a[j]!;
    a[j] = tmp;
    out.push({ step: i + 1, range, u32, hex: u32Hex(u32), rejected, offset, from: j + 1, number: a[i]! });
  }
  return out;
}

/** The numbers in ascending order (the board lists picks and draws sorted; the draw ORDER stays in `drawn`). */
export const sortedAsc = (list: readonly number[]): number[] => [...list].sort((a, b) => a - b);
