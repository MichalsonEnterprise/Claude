import { colors } from '@gp/tokens';
import { MoneyDecimal } from '@gp/shared/money';

/**
 * DS-08 Data-viz style guide + CMP-11 Charts — pure logic (palette rules, number formatting, geometry helpers).
 * Everything that prints a number takes decimal STRINGS and formats them with decimal.js (never JS float maths on
 * money); `Number()` is used only to place marks on a canvas.
 */

// ── Palette (Figma DS-08 "Categorical palette — validated order") ──────────────────────────────────────────────

export type SeriesToken =
  | 'chart-series-1'
  | 'chart-series-2'
  | 'chart-series-3'
  | 'chart-series-4'
  | 'chart-series-5'
  | 'chart-other';

export interface SeriesSlot {
  slot: number | 'other';
  /** Token path as written in Figma (`chart/series-1`). */
  token: string;
  /** Tailwind / CSS name (`chart-series-1` → `bg-chart-series-1`, `var(--gp-chart-series-1)`). */
  name: SeriesToken;
  alias: string;
  use: string;
  rule: string;
}

/** Slots 1 → 3 are the only free categorical hues; 4 and 5 are role-restricted; the 4th+ category folds into "Other". */
export const SERIES_SLOTS: readonly SeriesSlot[] = [
  {
    slot: 1,
    token: 'chart/series-1',
    name: 'chart-series-1',
    alias: 'brand/primary',
    use: 'Default single series; 1st category (BNB Chain in deposits).',
    rule: 'Free.',
  },
  {
    slot: 2,
    token: 'chart/series-2',
    name: 'chart-series-2',
    alias: 'status/info',
    use: '2nd category (Arbitrum).',
    rule: 'Free. Mint ↔ sky ΔE 19.6 (deutan) — the strongest pair.',
  },
  {
    slot: 3,
    token: 'chart/series-3',
    name: 'chart-series-3',
    alias: 'accent/gold',
    use: '3rd category (Ethereum); prize / jackpot series.',
    rule: 'Free, but never directly beside slot 1 without a 2px gap + label (mint ↔ gold ΔE 2.1 under protanopia).',
  },
  {
    slot: 4,
    token: 'chart/series-4',
    name: 'chart-series-4',
    alias: 'brand/secondary',
    use: 'Tonal companion of slot 1 only: hover / highlight, accruing, forecast, previous period.',
    rule: 'Never a separate category next to slot 1 — ΔE 6.0 even with full colour vision.',
  },
  {
    slot: 5,
    token: 'chart/series-5',
    name: 'chart-series-5',
    alias: 'status/success',
    use: 'Only when the data MEANS success: settled, win, cashed out.',
    rule: 'Always with icon + label. Never “series 5”.',
  },
  {
    slot: 'other',
    token: 'chart/other',
    name: 'chart-other',
    alias: 'ink/400',
    use: 'Folded tail (“Other — Polygon + Solana”), de-emphasised series, neutral trend.',
    rule: 'Max 3 hues + Other on one chart.',
  },
];

/** Hex of a chart token from the generated token set (documentation only — components use CSS variables). */
export const tokenHex = (name: string): string =>
  (colors as Record<string, string>)[name] ?? 'missing-token';

/**
 * CSS colour for a chart token: a variable, never a literal. Uses the always-emitted `--gp-*` custom properties from
 * `@gp/tokens/tokens.css` (`:root`), NOT the Tailwind `--color-*` theme variables — Tailwind v4 only emits a theme
 * variable when a utility class in the source uses it, so an inline colour reference to a series-2 theme variable would resolve to
 * nothing (an invisible series). The status tokens used beside charts (`status-danger`, …) exist under `--gp-*` too.
 */
export const cssVar = (name: string): string => `var(--gp-${name})`;

export const PRIZE_RAMP = ['chart-prize-1', 'chart-prize-2', 'chart-prize-3', 'chart-prize-4'] as const;

/** Free categorical hues in the validated order (slots 1 → 3). */
export const FREE_SERIES: readonly SeriesToken[] = ['chart-series-1', 'chart-series-2', 'chart-series-3'];

/**
 * Entity → colour. Colours follow the ENTITY, never its rank: a filter that hides a series must not repaint the
 * others. Entities outside `entityOrder` (or beyond the third free slot) share chart/other.
 */
export function seriesTokenFor(entity: string, entityOrder: readonly string[]): SeriesToken {
  const i = entityOrder.indexOf(entity);
  return i >= 0 && i < FREE_SERIES.length ? FREE_SERIES[i]! : 'chart-other';
}

export interface FoldRow {
  key: string;
  value: string;
}

/**
 * Fold the tail: the first three entities of `entityOrder` keep their hue, every other entity is summed (decimal) into
 * one "Other" row (the label lists what it contains: "Other — Polygon + Solana"). Entities keep their input order.
 */
export function foldSeries(
  rows: readonly FoldRow[],
  entityOrder: readonly string[],
  maxFree = FREE_SERIES.length,
): { rows: FoldRow[]; otherLabel: string | null } {
  const kept: FoldRow[] = [];
  const folded: FoldRow[] = [];
  for (const r of rows) {
    const i = entityOrder.indexOf(r.key);
    (i >= 0 && i < maxFree ? kept : folded).push(r);
  }
  kept.sort((a, b) => entityOrder.indexOf(a.key) - entityOrder.indexOf(b.key));
  if (folded.length === 0) return { rows: kept, otherLabel: null };
  const total = folded.reduce((s, r) => s.plus(r.value), new MoneyDecimal(0));
  return {
    rows: [...kept, { key: 'Other', value: total.toString() }],
    otherLabel: `Other — ${folded.map((r) => r.key).join(' + ')}`,
  };
}

// ── Number formatting (DS-08 "Number formatting") ──────────────────────────────────────────────────────────────

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const MINUS = '−';
export const MISSING = '—';

/** "1234.5" → "1,234.5" for an already rounded decimal string. */
function groupDecimal(fixed: string): string {
  const neg = fixed.startsWith('-');
  const [i = '0', f] = fixed.replace('-', '').split('.');
  return `${neg ? MINUS : ''}${group(i)}${f ? `.${f}` : ''}`;
}

/** Money: 2 decimals, comma thousands, unit after a space. Never rounded up (truncates). */
export function chartMoney(value: string, unit = 'USDT'): string {
  const d = new MoneyDecimal(value).toDecimalPlaces(2, MoneyDecimal.ROUND_DOWN);
  return `${groupDecimal(d.toFixed(2))}${unit ? ` ${unit}` : ''}`;
}

/** Axis ticks: compact K / M from 10,000 up (clean steps), full value with commas below. */
export function axisTick(value: number | string): string {
  const d = new MoneyDecimal(value);
  const abs = d.abs();
  if (abs.lt(10_000)) return groupDecimal(d.toDecimalPlaces(0, MoneyDecimal.ROUND_DOWN).toFixed(0));
  const [div, suffix] = abs.gte(1_000_000) ? [1_000_000, 'M'] : [1_000, 'K'];
  const v = d.div(div).toDecimalPlaces(1, MoneyDecimal.ROUND_DOWN);
  return `${v.isInteger() ? v.toFixed(0) : v.toFixed(1)}${suffix}`;
}

/** Dense aggregates (stacked totals, multi-series tooltips): one decimal + K / M + unit. */
export function denseAggregate(value: string, unit = 'USDT'): string {
  const d = new MoneyDecimal(value);
  const abs = d.abs();
  let body: string;
  if (abs.gte(1_000_000)) body = `${d.div(1_000_000).toDecimalPlaces(1, MoneyDecimal.ROUND_DOWN).toFixed(1)}M`;
  else if (abs.gte(1_000)) body = `${d.div(1_000).toDecimalPlaces(1, MoneyDecimal.ROUND_DOWN).toFixed(1)}K`;
  else body = groupDecimal(d.toDecimalPlaces(1, MoneyDecimal.ROUND_DOWN).toFixed(1));
  return `${body}${unit ? ` ${unit}` : ''}`;
}

/** One share on its own (no siblings to add up with): integers; one decimal when the part is under 10%. */
export function sharePercent(part: string, total: string): string {
  const t = new MoneyDecimal(total);
  if (t.isZero()) return MISSING;
  const pct = new MoneyDecimal(part).div(t).times(100);
  return pct.lt(10)
    ? `${pct.toDecimalPlaces(1, MoneyDecimal.ROUND_HALF_UP).toFixed(1)}%`
    : `${pct.toDecimalPlaces(0, MoneyDecimal.ROUND_HALF_UP).toFixed(0)}%`;
}

/**
 * The share labels of ALL the parts of one chart, so they add up to exactly 100% (fx25, web#15: independent half-up rounding of
 * 0.10 : 0.70 printed 13% + 88% = 101%). Largest-remainder (Hamilton) rounding, in decimal arithmetic only: each exact share is
 * floored at the label precision, then the leftover units go to the parts with the biggest remainders (a tie goes to the earlier
 * part). Integers; when any part is under 10% (it would need a decimal) EVERY label of the chart gets one decimal, because
 * a mix of "45%" and "4.6%" cannot add up to 100 exactly. Zero total → "—" for every part.
 */
export function sharePercents(values: readonly string[]): string[] {
  const total = values.reduce((s, v) => s.plus(v), new MoneyDecimal(0));
  if (total.isZero()) return values.map(() => MISSING);
  const exact = values.map((v) => new MoneyDecimal(v).div(total).times(100));
  const decimals = exact.some((p) => p.gt(0) && p.lt(10)) ? 1 : 0;
  const scale = 10 ** decimals;
  const units = exact.map((p) => p.times(scale));
  const floors = units.map((u) => u.floor());
  const out = floors.map((f) => f.toNumber());
  let left = 100 * scale - out.reduce((a, b) => a + b, 0);
  const order = units
    .map((u, i) => ({ i, rem: u.minus(floors[i]!) }))
    .sort((a, b) => b.rem.comparedTo(a.rem) || a.i - b.i);
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length, left -= 1) out[order[k]!.i]! += 1;
  return out.map((u) => `${new MoneyDecimal(u).div(scale).toFixed(decimals)}%`);
}

/** Probabilities, odds and SLOs: exactly 2 decimals, never rounded up; "≈" when approximate. */
export function chartProbability(percent: string, approximate = false): string {
  const d = new MoneyDecimal(percent).toDecimalPlaces(2, MoneyDecimal.ROUND_DOWN);
  return `${approximate ? '≈ ' : ''}${d.toFixed(2)}%`;
}

/** Percent change from → to as an exact decimal string (`chartDelta` rounds it for display); `from` must not be zero. */
export function percentChange(from: string, to: string): string {
  const f = new MoneyDecimal(from);
  if (f.isZero()) throw new Error('percentChange: the base is zero');
  return new MoneyDecimal(to).minus(f).div(f).times(100).toFixed();
}

export interface DeltaView {
  text: string;
  direction: 'up' | 'down' | 'flat';
}

/**
 * Deltas: signed + or a true minus (U+2212), 1 decimal, a NAMED comparison period (never "vs before").
 * `against` is required: "vs #1,247", "vs 30 d".
 */
export function chartDelta(percent: string, against: string): DeltaView {
  if (!against.trim()) throw new Error('chartDelta: a named comparison period is required');
  const d = new MoneyDecimal(percent).toDecimalPlaces(1, MoneyDecimal.ROUND_HALF_UP);
  if (d.isZero()) return { text: `0.0% vs ${against}`, direction: 'flat' };
  const sign = d.isNegative() ? MINUS : '+';
  return {
    text: `${sign}${d.abs().toFixed(1)}% vs ${against}`,
    direction: d.isNegative() ? 'down' : 'up',
  };
}

/** Multipliers: 2 decimals followed by × (U+00D7), no space. */
export function chartMultiplier(value: string): string {
  return `${groupDecimal(new MoneyDecimal(value).toDecimalPlaces(2, MoneyDecimal.ROUND_DOWN).toFixed(2))}×`;
}

/** Counts: integers with comma thousands and a unit word (no unit → just the grouped integer, e.g. the numerator of "5,000 / 20,000 pts"). */
export function chartCount(value: number | string, unit = ''): string {
  return `${group(new MoneyDecimal(value).toDecimalPlaces(0, MoneyDecimal.ROUND_DOWN).toFixed(0))}${unit ? ` ${unit}` : ''}`;
}

/** Axis date "14 Nov" from an ISO date (always UTC). */
export function axisDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]}`;
}

/** Game ticks in seconds with 1 decimal: 8.1 s. */
export const chartSeconds = (s: number | string): string =>
  `${new MoneyDecimal(s).toDecimalPlaces(1, MoneyDecimal.ROUND_DOWN).toFixed(1)} s`;

/** Accessible one-line summary of a series ("Pool balance 14 – 27 Nov: low 41,200.00 on 24 Nov (cancelled), latest 186,400.00"). */
export function seriesSummary(title: string, range: string, parts: readonly string[]): string {
  return `${title} ${range}: ${parts.join(', ')}`;
}

// ── Geometry helpers (canvas placement only) ───────────────────────────────────────────────────────────────────

/** 1 / 2 / 2.5 / 5 / 10 × 10^k ceiling: the headroom of a bar chart axis (469.4K → 500K). */
export function niceMax(value: number): number {
  if (!(value > 0)) return 1;
  const exp = 10 ** Math.floor(Math.log10(value));
  const f = value / exp;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return step * exp;
}

/** `count + 1` evenly spaced ticks from 0 to `max`. */
export const niceTicks = (max: number, count = 4): number[] =>
  Array.from({ length: count + 1 }, (_, i) => (max / count) * i);

export interface StackSegment {
  key: string;
  /** Fraction of the axis maximum the segment starts / ends at (0 … 1). */
  from: number;
  to: number;
  value: string;
}

/** Cumulative segments of one stacked bar against the axis maximum (decimal sums, then converted for geometry). */
export function stackSegments(
  parts: readonly { key: string; value: string }[],
  axisMax: number,
): StackSegment[] {
  let acc = new MoneyDecimal(0);
  return parts.map((p) => {
    const from = acc;
    acc = acc.plus(p.value);
    return {
      key: p.key,
      value: p.value,
      from: from.div(axisMax).toNumber(),
      to: acc.div(axisMax).toNumber(),
    };
  });
}

export const stackTotal = (parts: readonly { value: string }[]): string =>
  parts.reduce((s, p) => s.plus(p.value), new MoneyDecimal(0)).toString();

/** Donut: each part's [startDeg, endDeg) around the ring (0° = 12 o'clock, clockwise). */
export function donutAngles(values: readonly string[]): { start: number; end: number }[] {
  const total = values.reduce((s, v) => s.plus(v), new MoneyDecimal(0));
  if (total.isZero()) return values.map(() => ({ start: 0, end: 0 }));
  let acc = new MoneyDecimal(0);
  return values.map((v) => {
    const start = acc.div(total).times(360).toNumber();
    acc = acc.plus(v);
    return { start, end: acc.div(total).times(360).toNumber() };
  });
}

const rad = (deg: number) => ((deg - 90) * Math.PI) / 180;

/** SVG arc path of a ring segment (outer radius `r`, stroke drawn by the caller). Degrees clockwise from 12 o'clock. */
export function arcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const sweep = Math.min(359.999, Math.max(0, endDeg - startDeg));
  const a0 = rad(startDeg);
  const a1 = rad(startDeg + sweep);
  const x0 = cx + r * Math.cos(a0);
  const y0 = cy + r * Math.sin(a0);
  const x1 = cx + r * Math.cos(a1);
  const y1 = cy + r * Math.sin(a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/** Position of a value on a zoomed gauge scale (min … max), clamped to 0 … 1. */
export function gaugeFraction(value: string, min: string, max: string): number {
  const span = new MoneyDecimal(max).minus(min);
  if (span.lte(0)) return 0;
  const f = new MoneyDecimal(value).minus(min).div(span).toNumber();
  return Math.min(1, Math.max(0, f));
}

/** Sum of decimal strings, exact (decimal.js) and printed in full: never `Number()` / `+` on amounts. */
export function sumMoney(values: readonly string[]): string {
  return values.reduce((s, v) => s.plus(v), new MoneyDecimal(0)).toFixed();
}

export interface GaugeGeometry {
  /** Full half-circle track, left → over the top → right. */
  track: string;
  /** The value arc (same circle, same start, shorter sweep) or `null` for a zero value. */
  value: string | null;
  /** The SLO tick across the ring, from the inner to the outer end. */
  tick: { x1: number; y1: number; x2: number; y2: number };
  /** Where the "SLO" label is centred: inside the ring (outside the ring it would leave the viewBox near the right end). */
  label: { x: number; y: number };
}

/** Gauge viewBox (user units == CSS px at the 220 px card minimum; the SVG scales with its card). */
export const GAUGE_VIEWBOX = { w: 220, h: 132, cx: 110, cy: 110, r: 90, stroke: 16 } as const;

/**
 * Half-circle gauge geometry (CMP-11). The sweep of a half gauge is at most 180°, so the SVG large-arc flag is ALWAYS 0:
 * a value above 50 % used to set it to 1, which makes the browser draw the other, longer arc on a different circle
 * (the "Degraded" 99.62 ring ran off the card). Built on `arcPath` so the track and the value arc share one definition.
 */
export function gaugeGeometry(fraction: number, sloFraction: number): GaugeGeometry {
  const { cx, cy, r } = GAUGE_VIEWBOX;
  const f = Math.min(1, Math.max(0, fraction));
  const s = Math.min(1, Math.max(0, sloFraction));
  // arcPath degrees run clockwise from 12 o'clock: 270° = 9 o'clock (the left end), +180° = 3 o'clock (the right end)
  const slo = ((-180 + s * 180) * Math.PI) / 180; // standard maths angle of the tick: -180° (left) … 0° (right)
  const at = (radius: number) => ({ x: cx + radius * Math.cos(slo), y: cy + radius * Math.sin(slo) });
  const inner = at(r - 12);
  const outer = at(r + 10);
  const label = at(r - 30);
  return {
    track: arcPath(cx, cy, r, 270, 450),
    value: f > 0 ? arcPath(cx, cy, r, 270, 270 + f * 180) : null,
    tick: { x1: inner.x, y1: inner.y, x2: outer.x, y2: outer.y },
    label: { x: label.x, y: label.y },
  };
}

/** Ring progress: stroke-dasharray of a circle of radius r for `percent` (0 … 100). */
export function ringDash(percent: number, r: number): { circumference: number; dash: number } {
  const circumference = 2 * Math.PI * r;
  const p = Math.min(100, Math.max(0, percent));
  return { circumference, dash: (circumference * p) / 100 };
}

/** Keyboard model of every chart: ← / → move point to point, Home / End jump, Esc closes. `null` = no change. */
export function moveFocusIndex(current: number | null, key: string, length: number): number | null | 'close' {
  if (length <= 0) return null;
  if (key === 'Escape') return 'close';
  if (key === 'Home') return 0;
  if (key === 'End') return length - 1;
  if (key === 'ArrowRight' || key === 'ArrowDown') return current === null ? 0 : Math.min(length - 1, current + 1);
  if (key === 'ArrowLeft' || key === 'ArrowUp') return current === null ? length - 1 : Math.max(0, current - 1);
  return null;
}

// ── Roulette heat strip ────────────────────────────────────────────────────────────────────────────────────────

const RED_POCKETS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export type PocketColour = 'red' | 'black' | 'green';
export const pocketColour = (n: number): PocketColour => (n === 0 ? 'green' : RED_POCKETS.has(n) ? 'red' : 'black');

/** Counts + integer-percent shares of a spin list (the independence footnote is mandatory next to it). */
export function spinShares(spins: readonly number[]): Record<PocketColour, { count: number; share: string }> {
  const counts: Record<PocketColour, number> = { red: 0, black: 0, green: 0 };
  for (const n of spins) counts[pocketColour(n)] += 1;
  const total = String(spins.length);
  return {
    red: { count: counts.red, share: sharePercent(String(counts.red), total) },
    black: { count: counts.black, share: sharePercent(String(counts.black), total) },
    green: { count: counts.green, share: sharePercent(String(counts.green), total) },
  };
}
