/**
 * Pinfall (plinko, GM-04) display helpers — pure and unit-tested. The OUTCOME (one left/right decision per row) always
 * comes from the server's commit–reveal stream and is re-derived in the browser with `verifyBet()` from
 * `@gp/shared/fair`; nothing here decides a path or a bucket. Amounts and chances use decimal.js / BigInt, never JS
 * floats. Games run on DEMO credits (no cash value).
 */
import {
  ByteStream,
  fairGame,
  plinko,
  type PlinkoOutcome,
  type PlinkoParams,
  type PlinkoRisk,
} from '@gp/shared/fair';
import { MoneyDecimal, money } from '@gp/shared/money';

import type { GameBetView } from '@/lib/api/games';

export const SLUG = 'pinfall';
export const INFO = fairGame(SLUG)!;
export const NAME = 'Pinfall';

export const MIN_ROWS = plinko.PLINKO_RULES.minRows;
export const MAX_ROWS = plinko.PLINKO_RULES.maxRows;
export const ROW_OPTIONS: readonly number[] = Array.from(
  { length: MAX_ROWS - MIN_ROWS + 1 },
  (_, i) => MIN_ROWS + i,
);
export const RISKS: readonly PlinkoRisk[] = plinko.PLINKO_RISKS;
export const RISK_LABEL: Record<PlinkoRisk, string> = { low: 'Low', medium: 'Medium', high: 'High' };
export const DEFAULT_ROWS = 16;
export const DEFAULT_RISK: PlinkoRisk = 'medium';

/** A settled Pinfall bet as the API returns it (outcome carries the recorded left/right path). */
export type PinfallBet = GameBetView<
  Record<string, unknown> & PlinkoParams,
  Record<string, unknown> & PlinkoOutcome
>;

// ── published table, exact chances ─────────────────────────────────────────────────────────────

/** The published multiplier row of a board (bucket 0 … rows), identical for every player. */
export function tableOf(rows: number, risk: PlinkoRisk): readonly string[] {
  return plinko.plinkoTable({ rows, risk });
}

/** C(n, k) as an exact BigInt. */
export function binomial(n: number, k: number): bigint {
  if (k < 0 || k > n) return 0n;
  let r = 1n;
  const kk = Math.min(k, n - k);
  for (let i = 1; i <= kk; i++) r = (r * BigInt(n - kk + i)) / BigInt(i);
  return r;
}

/** Exact chance of a set of buckets as a fraction of 2^rows (BigInt numerator over BigInt denominator). */
export function bucketOdds(rows: number, buckets: readonly number[]): { num: bigint; den: bigint } {
  let num = 0n;
  for (const k of new Set(buckets)) num += binomial(rows, k);
  return { num, den: 1n << BigInt(rows) };
}

/** Percent of an exact fraction with enough decimals to read the rare buckets ("0.0015", "0.024", "0.18", "12.22"). */
export function chanceLabel(odds: { num: bigint; den: bigint }): string {
  const pct = new MoneyDecimal(odds.num.toString()).times(100).div(new MoneyDecimal(odds.den.toString()));
  const dp = pct.lt('0.01') ? 4 : pct.lt('0.1') ? 3 : 2;
  return pct.toDecimalPlaces(dp, MoneyDecimal.ROUND_HALF_UP).toFixed(dp);
}

/** Chance of ONE bucket, in percent: 16 rows → bucket 0 is 1 ÷ 65,536 = "0.0015". */
export const bucketChance = (rows: number, bucket: number): string =>
  chanceLabel(bucketOdds(rows, [bucket]));

/** "Chance per bucket, edge → centre": the left half (centre included), exact. */
export function chanceLine(rows: number, table: readonly string[]): { label: string; chance: string }[] {
  const half = Math.ceil((rows + 1) / 2);
  return table.slice(0, half).map((m, k) => ({ label: `${m}×`, chance: bucketChance(rows, k) }));
}

/** Highest multiplier of the board and the exact chance of landing on ANY bucket that pays it (both edges). */
export function topMultiplier(rows: number, table: readonly string[]): { multiplier: string; chance: string } {
  const top = table.reduce((a, b) => (money(b).gt(money(a)) ? b : a));
  const idx = table.flatMap((m, k) => (money(m).eq(money(top)) ? [k] : []));
  return { multiplier: top, chance: chanceLabel(bucketOdds(rows, idx)) };
}

/**
 * "Most likely": every bucket that pays back the bet or less (≤ 1×), as a range and the exact chance that a ball lands
 * in one of them — the centre buckets, which is where most balls end.
 */
export function mostLikely(
  rows: number,
  table: readonly string[],
): { from: string; to: string; chance: string; buckets: number[] } {
  const idx = table.flatMap((m, k) => (money(m).lte(1) ? [k] : []));
  const values = idx.map((k) => table[k]!);
  const lo = values.reduce((a, b) => (money(b).lt(money(a)) ? b : a));
  const hi = values.reduce((a, b) => (money(b).gt(money(a)) ? b : a));
  return { from: lo, to: hi, chance: chanceLabel(bucketOdds(rows, idx)), buckets: idx };
}

/** Exact RTP of the board in percent, 3 decimals ("99.016") — the published figure, never rounded up. */
export function rtpLabel(params: PlinkoParams): string {
  return plinko.plinkoRtp(params).times(100).toDecimalPlaces(3, MoneyDecimal.ROUND_DOWN).toFixed(3);
}

/** House edge of the board in percent, exact to 3 dp (100 − the printed RTP): 16·Medium → '0.984'. */
export function edgeLabel(params: PlinkoParams): string {
  return money('100').minus(rtpLabel(params)).toFixed(3);
}

/** Display form of a table multiplier: '0.3' → '0.3×', '100' → '100×'. */
export const mult = (m: string): string => `${m}×`;
/** Display form of a bet's effective multiplier: '1.4000' → '1.40×'. */
export const betMult = (m: string | null | undefined): string =>
  m === null || m === undefined || m === '' ? '—' : `${money(m).toFixed(2)}×`;

// ── bucket colours ─────────────────────────────────────────────────────────────────────────────

export type BucketTone = 'red' | 'amber' | 'green' | 'grey';

/**
 * Colour of a bucket by its multiplier (GM-04: 100× 33× red · 10× 4× yellow · 3× 1.4× green · 1× 0.6× 0.3× grey). The
 * number is always printed in the bucket — colour is a hint, never the only signal.
 */
export function bucketTone(m: string): BucketTone {
  const v = money(m);
  if (v.lte(1)) return 'grey';
  if (v.gte(30)) return 'red';
  if (v.gte(4)) return 'amber';
  return 'green';
}

/** Legend pills of the mobile frame: distinct multipliers edge → centre, grouped by colour. */
export function legendGroups(
  rows: number,
  table: readonly string[],
): { tone: BucketTone; text: string; centre: boolean }[] {
  const half = Math.ceil((rows + 1) / 2);
  const out: { tone: BucketTone; values: string[]; centre: boolean }[] = [];
  table.slice(0, half).forEach((m, k) => {
    const tone = bucketTone(m);
    const last = out[out.length - 1];
    const centre = k === half - 1;
    if (last && last.tone === tone) {
      if (!last.values.includes(m)) last.values.push(m);
      last.centre ||= centre;
    } else out.push({ tone, values: [m], centre });
  });
  return out.map((g) => ({ tone: g.tone, text: g.values.map(mult).join(' · '), centre: g.centre }));
}

// ── board geometry + ball motion (SVG units) ───────────────────────────────────────────────────

export interface BoardGeometry {
  rows: number;
  /** Horizontal distance between neighbouring pegs. */
  spacing: number;
  /** Vertical distance between peg rows. */
  rowHeight: number;
  width: number;
  height: number;
  /** x of the drop point (board centre). */
  cx: number;
  /** y of peg row 0. */
  top: number;
  pegRadius: number;
  ballRadius: number;
  /** y of the bucket row's top edge and its height. */
  bucketTop: number;
  bucketHeight: number;
  bucketWidth: number;
}

/** Everything is derived from the row count so the board always fits the same width (≈ 730 units). */
export function boardGeometry(rows: number): BoardGeometry {
  const spacing = Math.min(46, Math.floor(680 / (rows + 2)));
  const rowHeight = Math.round(spacing * 0.8);
  const pad = 24;
  const width = (rows + 2) * spacing + pad * 2;
  const top = 52;
  const bucketTop = top + rows * rowHeight + 6;
  const bucketHeight = Math.max(26, Math.round(spacing * 0.75));
  return {
    rows,
    spacing,
    rowHeight,
    width,
    height: bucketTop + bucketHeight + 14,
    cx: width / 2,
    top,
    pegRadius: Math.max(2.6, spacing / 11),
    ballRadius: Math.max(6, Math.round(spacing / 4.4)),
    bucketTop,
    bucketHeight,
    bucketWidth: spacing - 4,
  };
}

/** Pegs of the board: row r has r + 3 pegs (the two outer ones are the walls of the buckets). */
export function pegPositions(g: BoardGeometry): { r: number; i: number; x: number; y: number }[] {
  const out: { r: number; i: number; x: number; y: number }[] = [];
  for (let r = 0; r < g.rows; r++)
    for (let i = 0; i < r + 3; i++)
      out.push({ r, i, x: g.cx + (i - (r + 2) / 2) * g.spacing, y: g.top + r * g.rowHeight });
  return out;
}

/** Centre x of bucket k (0 … rows). */
export const bucketX = (g: BoardGeometry, k: number): number => g.cx + (k - g.rows / 2) * g.spacing;

/** Where the ball touches each peg row, then where it rests: points[0] = drop point, points[rows + 1] = bucket. */
export function routePoints(g: BoardGeometry, path: readonly number[]): { x: number; y: number }[] {
  const pts = [{ x: g.cx, y: g.top - g.rowHeight * 1.1 }];
  let offset = 0; // (rights − lefts) / 2 in spacing units, kept as an integer count of half-steps
  for (let r = 0; r < g.rows; r++) {
    pts.push({ x: g.cx + (offset / 2) * g.spacing, y: g.top + r * g.rowHeight });
    offset += path[r] === 1 ? 1 : -1;
  }
  pts.push({ x: g.cx + (offset / 2) * g.spacing, y: g.bucketTop - g.ballRadius - 2 });
  return pts;
}

/** Milliseconds the ball takes per peg row. */
export const MS_PER_ROW = 110;
/** Total drop time: one segment per peg row plus the last fall into the bucket. */
export const dropDurationMs = (rows: number): number => (rows + 1) * MS_PER_ROW;

const smooth = (u: number): number => u * u * (3 - 2 * u);

/** Ball position at progress p ∈ [0, 1] (accelerating fall, eased sideways step at every peg). */
export function ballAt(
  g: BoardGeometry,
  path: readonly number[],
  p: number,
): { x: number; y: number; hits: number } {
  const pts = routePoints(g, path);
  const segs = pts.length - 1;
  const clamped = Math.min(1, Math.max(0, p));
  const pos = clamped * segs;
  const seg = Math.min(segs - 1, Math.floor(pos));
  const u = pos - seg;
  const a = pts[seg]!;
  const b = pts[seg + 1]!;
  return {
    x: a.x + (b.x - a.x) * smooth(u),
    y: a.y + (b.y - a.y) * (0.35 * u + 0.65 * u * u),
    hits: Math.min(g.rows, Math.floor(pos)),
  };
}

/** The dashed trail the ball has left so far, as an SVG path. */
export function trailPath(g: BoardGeometry, path: readonly number[], p: number): string {
  const pts = routePoints(g, path);
  const segs = pts.length - 1;
  const pos = Math.min(1, Math.max(0, p)) * segs;
  const seg = Math.min(segs - 1, Math.floor(pos));
  const here = ballAt(g, path, p);
  const done = pts.slice(0, seg + 1);
  const d = done.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`);
  d.push(`L${here.x.toFixed(1)} ${here.y.toFixed(1)}`);
  return d.join(' ');
}

/** "Row 9 of 16 · landing in ≈ 0.6 s" — the animation's own progress (the result is already fixed on the server). */
export function rowLabel(rows: number, p: number): string {
  const row = Math.max(1, Math.min(rows, Math.floor(Math.min(1, Math.max(0, p)) * (rows + 1))));
  const left = Math.max(0, dropDurationMs(rows) * (1 - Math.min(1, Math.max(0, p))));
  return `Row ${row} of ${rows} · landing in ≈ ${(Math.ceil(left / 100) / 10).toFixed(1)} s`;
}

// ── outcomes & history ─────────────────────────────────────────────────────────────────────────

/** A recorded outcome in the published Pinfall shape (anything else — legacy DEMO rows — is never drawn as a ball). */
export function isPinfallOutcome(o: unknown): o is PlinkoOutcome {
  if (!o || typeof o !== 'object') return false;
  const v = o as Record<string, unknown>;
  return (
    Number.isInteger(v.rows) &&
    (v.rows as number) >= MIN_ROWS &&
    (v.rows as number) <= MAX_ROWS &&
    (RISKS as readonly unknown[]).includes(v.risk) &&
    Array.isArray(v.path) &&
    v.path.length === v.rows &&
    v.path.every((d) => d === 0 || d === 1) &&
    Number.isInteger(v.bucket) &&
    (v.bucket as number) >= 0 &&
    (v.bucket as number) <= Number(v.rows) &&
    typeof v.multiplier === 'string'
  );
}

/** How a ball ended compared with the bet: profit, bet back, or less than the bet (never "win" for 0.3×). */
export type BallResult = 'profit' | 'even' | 'below';

export function ballResult(net: string): BallResult {
  const n = money(net);
  return n.gt(0) ? 'profit' : n.isZero() ? 'even' : 'below';
}

export const RESULT_LABEL: Record<BallResult, string> = {
  profit: 'Profit',
  even: 'Bet back',
  below: 'Less than bet',
};

/** "L L R L …" for a recorded path (0 = left, 1 = right). */
export const pathText = (path: readonly number[]): string => path.map((d) => (d === 1 ? 'R' : 'L')).join(' ');

/** One line for the verifier / history ("16 rows · Medium · bucket 14 of 17 → 4.00×"). */
export function describePinfallOutcome(o: Record<string, unknown>): string {
  if (!isPinfallOutcome(o)) return 'not in the published Pinfall format';
  return `${o.rows} rows · ${RISK_LABEL[o.risk]} · bucket ${o.bucket + 1} of ${o.rows + 1} → ${betMult(o.multiplier)}`;
}

/** The bucket's published multiplier, read from the table (not from the response). */
export function tableMultiplier(o: PlinkoOutcome): string {
  return tableOf(o.rows, o.risk)[o.bucket]!;
}

export interface RowDecision {
  row: number;
  /** HMAC block the 4 bytes come from (32 bytes per block → 8 rows per block). */
  block: number;
  u32: number;
  /** u32 mod 2 — the parity the published `uniformInt(0, 1)` returns. */
  bit: 0 | 1;
  /** The decision the verifier recorded for this row. */
  decision: 0 | 1;
  /** Rights counted so far, including this row. */
  rights: number;
}

/**
 * The bytes behind every row decision: row r reads the next 4 bytes of the stream (`uniformInt(0, 1)` over a range of 2
 * never rejects, so it is exactly one u32 per row). The decision column is the verifier's own path; `bit` is shown so
 * the player can see `u32 mod 2` give the same answer — the unit test pins the two together for many seeds.
 */
export function rowDecisions(
  seed: { serverSeed: string; clientSeed: string; nonce: number },
  path: readonly number[],
): RowDecision[] {
  const stream = new ByteStream(seed);
  let rights = 0;
  return path.map((d, row) => {
    const u32 = stream.nextU32();
    const decision: 0 | 1 = d === 1 ? 1 : 0;
    rights += decision;
    return { row: row + 1, block: Math.floor((row * 4) / 32), u32, bit: (u32 % 2) as 0 | 1, decision, rights };
  });
}

export const u32Hex = (u32: number): string => `0x${(u32 >>> 0).toString(16).padStart(8, '0')}`;

/** Pill label for a recent ball. */
export const ballLabel = (bet: PinfallBet): string => betMult(bet.multiplier ?? bet.outcome?.multiplier);

/** Sum of payouts / stakes of the last balls (decimal strings), for "7 balls returned 7.20 on 7.00 staked". */
export function returnedSummary(bets: readonly Pick<PinfallBet, 'stake' | 'payout'>[]): {
  staked: string;
  returned: string;
} {
  let staked = money(0);
  let returned = money(0);
  for (const b of bets) {
    staked = staked.plus(money(b.stake));
    returned = returned.plus(money(b.payout));
  }
  return { staked: staked.toFixed(2), returned: returned.toFixed(2) };
}
