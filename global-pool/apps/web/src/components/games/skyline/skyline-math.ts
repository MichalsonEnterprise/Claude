/**
 * Skyline (limbo, GM-05) display helpers — pure and unit-tested. The RESULT always comes from the server's commit–reveal
 * stream (`result = floor(99·2⁵² ÷ (2⁵² − H)) ÷ 100`, H = the first 52 bits) and is re-derived in the browser with
 * `verifyBet()` from `@gp/shared/fair`; nothing here decides a result. Targets are integer hundredths, chances and
 * payouts use decimal.js — never JS floats. Games run on DEMO credits (no cash value).
 */
import { ByteStream, crash, fairGame, type LimboOutcome, type LimboParams } from '@gp/shared/fair';
import { MoneyDecimal, formatAmount, money } from '@gp/shared/money';

import type { GameBetView } from '@/lib/api/games';

export const SLUG = 'skyline';
export const INFO = fairGame(SLUG)!;
export const NAME = 'Skyline';

/** 1.01× … 1,000.00× (published). */
export const MIN_TARGET_H = 101;
export const MAX_TARGET_H = 100_000;
export const DEFAULT_TARGET = '2.00';
export const TARGET_RANGE_TEXT = '1.01× to 1,000.00×';
/** Display cap of a result (published): 1,000,000.00×. */
export const RESULT_CAP = crash.LIMBO_RULES.resultCap;

export type SkylineBet = GameBetView<
  Record<string, unknown> & LimboParams,
  Record<string, unknown> & LimboOutcome
>;

// ── target input ───────────────────────────────────────────────────────────────────────────────

/** Keep a valid partial target while typing ("2", "2.", "2.5", "12.34"); anything else is dropped. */
export function sanitizeTargetInput(raw: string): string {
  let v = raw.replace(/,/g, '.').replace(/[^\d.]/g, '');
  const dot = v.indexOf('.');
  if (dot !== -1) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '');
  if (dot !== -1 && v.length - dot - 1 > 2) v = v.slice(0, dot + 3);
  if (/^0\d/.test(v)) v = v.replace(/^0+(?=\d)/, '');
  const intPart = v.split('.')[0] ?? '';
  return intPart.length > 4 ? '' : v;
}

/** Integer hundredths of a typed target ("2" → 200, "2.5" → 250, "2.05" → 205), or null when it isn't a number. */
export function toHundredths(text: string): number | null {
  const m = /^(\d{1,4})(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!m) return null;
  const frac = (m[2] ?? '').padEnd(2, '0');
  const h = Number(m[1]) * 100 + Number(frac || '0');
  return Number.isSafeInteger(h) ? h : null;
}

export const fromHundredths = (h: number): string => `${Math.trunc(h / 100)}.${String(h % 100).padStart(2, '0')}`;

export type TargetProblem = { kind: 'empty' } | { kind: 'below_min' } | { kind: 'above_max' } | null;

export function targetProblem(text: string): TargetProblem {
  const h = toHundredths(text);
  if (h === null || text.trim() === '' || text.trim() === '.') return { kind: 'empty' };
  if (h < MIN_TARGET_H) return { kind: 'below_min' };
  if (h > MAX_TARGET_H) return { kind: 'above_max' };
  return null;
}

export function targetProblemMessage(p: TargetProblem): string | null {
  if (!p) return null;
  switch (p.kind) {
    case 'empty':
      return `Enter a target from ${TARGET_RANGE_TEXT}.`;
    case 'below_min':
      return 'The lowest target is 1.01×.';
    case 'above_max':
      return 'The highest target is 1,000.00×.';
  }
}

/** The canonical 2-decimal target ("2.5" → "2.50") or null while it is invalid. */
export function canonicalTarget(text: string): string | null {
  if (targetProblem(text)) return null;
  const h = toHundredths(text);
  return h === null ? null : fromHundredths(h);
}

/** Step the target by 0.10× (keyboard ↑ / ↓), clamped to the published range. */
export function stepTarget(text: string, delta: 1 | -1, stepH = 10): string {
  const h = toHundredths(text) ?? 200;
  return fromHundredths(Math.min(MAX_TARGET_H, Math.max(MIN_TARGET_H, h + delta * stepH)));
}

// ── odds ───────────────────────────────────────────────────────────────────────────────────────

/** Win chance in percent for a valid target: 99 ÷ target — more decimals for the rare targets ("0.099", "9.90"). */
export function winChanceLabel(target: string): string {
  const pct = crash.limboWinChance(target);
  const dp = pct.lt(1) ? 3 : 2;
  return pct.toDecimalPlaces(dp, MoneyDecimal.ROUND_HALF_UP).toFixed(dp);
}

/** "1 in N" for a chance label, e.g. 49.50 % → "1 in 2.02". */
export function oneInLabel(target: string): string {
  const n = money(target).div(99);
  return n.toDecimalPlaces(2, MoneyDecimal.ROUND_HALF_UP).toFixed(2);
}

/** Multiplier label of a result / target: 3.47 → '3.47×', 1000 → '1,000.00×'. */
export function multLabel(value: string): string {
  return `${formatAmount(value)}×`;
}

/** "10.00× wins 9.90% of the time" — the HOW-IT-WORKS example, from the same formula the server uses. */
export function exampleLine(target = '10.00'): string {
  return `${multLabel(target)} wins ${winChanceLabel(target)}% of the time`;
}

// ── animation: the readout counts up to the SERVER's result ─────────────────────────────────────

/** One fixed duration for every result — the roll never lasts longer (or looks different) for a win than for a loss. */
export const ROLL_MS = 1400;

/** Eased progress with a decelerating tail (no overshoot, no stall before the result). */
export const rollEase = (t: number): number => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

/**
 * Value shown at progress t: exponential interpolation from 1.00× to the result (every multiplier between is passed on
 * the way, the last frame IS the result). `result` is the server's decimal string; the animation only displays it.
 */
export function rollValue(result: string, t: number): string {
  const r = money(result);
  if (t >= 1 || r.lte(1)) return money(result).toFixed(2);
  const v = r.ln().times(rollEase(t)).exp();
  return MoneyDecimal.max(1, MoneyDecimal.min(r, v)).toDecimalPlaces(2, MoneyDecimal.ROUND_DOWN).toFixed(2);
}

/**
 * Height of a multiplier in the scene, 0 (roof line) … 1 (top of the sky): log scale up to 100× so 2×, 10× and 100×
 * are clearly apart; anything above 100× sits at the top.
 */
export function sceneHeight(multiplier: string): number {
  const m = money(multiplier);
  if (m.lte(1)) return 0;
  const h = m.ln().div(money(100).ln());
  return Math.min(1, Math.max(0, h.toNumber()));
}

// ── history ────────────────────────────────────────────────────────────────────────────────────

export function isSkylineOutcome(o: unknown): o is LimboOutcome {
  if (!o || typeof o !== 'object') return false;
  const v = o as Record<string, unknown>;
  return (
    typeof v.result === 'string' &&
    typeof v.target === 'string' &&
    /^\d+\.\d{2}$/.test(v.result) &&
    /^\d+\.\d{2}$/.test(v.target)
  );
}

export function describeSkylineOutcome(o: Record<string, unknown>): string {
  if (!isSkylineOutcome(o)) return 'not in the published Skyline format';
  const win = money(o.result).gte(money(o.target));
  return `${multLabel(o.result)} ${win ? '≥' : '<'} target ${multLabel(o.target)} → ${win ? 'Win' : 'Lose'}`;
}

export const resultLabel = (bet: SkylineBet): string =>
  isSkylineOutcome(bet.outcome) ? multLabel(bet.outcome.result) : '—';

/** Wins among a list of settled rounds, and the common target when every round used the same one. */
export function winTally(bets: readonly SkylineBet[]): { wins: number; total: number; target: string | null } {
  const wins = bets.filter((b) => b.win === true).length;
  const targets = new Set(bets.map((b) => (isSkylineOutcome(b.outcome) ? b.outcome.target : '')));
  const only = targets.size === 1 ? [...targets][0]! : null;
  return { wins, total: bets.length, target: only ? only : null };
}

/** The result's side of the target, spelled out under the big number. */
export function resultCaption(target: string, win: boolean, payout: string): string {
  return win
    ? `Target ${multLabel(target)} reached · paid ${formatAmount(payout)} DEMO`
    : `Below your ${multLabel(target)} target · stake lost`;
}

// ── scene geometry (SVG units) ─────────────────────────────────────────────────────────────────

export interface SceneGeometry {
  width: number;
  height: number;
  /** y of the roof line: a result of 1.00× sits here. */
  roofY: number;
  /** y of the top of the sky: 100× and above sit here. */
  topY: number;
  rocketX: number;
  buildings: { x: number; w: number; top: number; windows: { x: number; y: number }[] }[];
}

/** Deterministic skyline (same every render — it is scenery, not data). */
export function sceneGeometry(width: number, height: number, topRatio = 0.38): SceneGeometry {
  // The top band (readout + caption) is kept free: the sky starts below it, so a high target line never runs through the number.
  const roofY = Math.round(height * 0.76);
  const topY = Math.round(height * topRatio);
  const heights = [0.42, 0.62, 0.34, 0.78, 0.5, 0.9, 0.38, 0.7, 0.46, 0.84, 0.36, 0.66, 0.54, 0.8, 0.4, 0.58];
  const count = Math.max(6, Math.round(width / 54));
  const bw = width / count;
  const buildings = Array.from({ length: count }, (_, i) => {
    const h = heights[i % heights.length]! * (height - roofY + 26);
    const top = Math.round(height - h);
    const x = Math.round(i * bw);
    const w = Math.round(bw - 4);
    const windows: { x: number; y: number }[] = [];
    for (let wy = top + 14; wy < height - 12; wy += 20)
      for (let wx = x + 8; wx < x + w - 8; wx += 14) if ((wx + wy + i) % 3 !== 0) windows.push({ x: wx, y: wy });
    return { x, w, top, windows };
  });
  return { width, height, roofY, topY, rocketX: Math.round(width * 0.84), buildings };
}

/** y of a multiplier in the scene (the target line and the rocket use the same scale). */
export function sceneY(g: SceneGeometry, multiplier: string): number {
  return g.roofY - sceneHeight(multiplier) * (g.roofY - g.topY);
}

/**
 * The two numbers behind a result, for the verifier's step list: H = the first 52 bits of the stream and the integer
 * `floor(99·2⁵² ÷ (2⁵² − H))` (hundredths, before the 1.00× floor and the display cap). This SHOWS the published
 * formula — the verdict of "Verify a result" always comes from `verifyBet()`; a unit test pins this to `limboResult()`.
 */
export function limboDraw(seed: { serverSeed: string; clientSeed: string; nonce: number }): { h: bigint; hundredths: bigint } {
  const e = 1n << 52n;
  const h = new ByteStream(seed).nextU52();
  return { h, hundredths: (99n * e) / (e - h) };
}
