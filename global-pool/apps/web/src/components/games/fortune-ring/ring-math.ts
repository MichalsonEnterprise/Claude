/**
 * Fortune Ring (wheel, GM-06) display helpers — pure and unit-tested. The OUTCOME (which segment) always comes from the
 * server's commit–reveal stream and is re-derived in the browser with `verifyBet()` from `@gp/shared/fair`; nothing here
 * decides a segment. The published layout of every ring is read from the shared rules (`wheel.wheelLayout`), never typed
 * by hand. Chances and amounts use decimal.js (exact integer counts over the segment total), never JS floats; only the
 * wheel's drawing geometry (angles in degrees) is a plain number. Games run on DEMO credits (no cash value).
 */
import {
  ByteStream,
  fairGame,
  wheel,
  type WheelOutcome,
  type WheelParams,
  type WheelRisk,
} from '@gp/shared/fair';
import { MoneyDecimal, formatAmount, money } from '@gp/shared/money';

import type { GameBetView } from '@/lib/api/games';

export const SLUG = 'fortune-ring';
export const INFO = fairGame(SLUG)!;
export const NAME = 'Fortune Ring';

export const RISKS: readonly WheelRisk[] = wheel.WHEEL_RISKS;
export const SEGMENT_OPTIONS: readonly number[] = wheel.WHEEL_SEGMENTS;
export const RISK_LABEL: Record<WheelRisk, string> = { low: 'Low', medium: 'Medium', high: 'High' };
export const DEFAULT_RISK: WheelRisk = 'medium';
/** Medium · 30 is the designed GM-06 ring. */
export const DEFAULT_SEGMENTS = 30;

/** A settled Fortune Ring bet as the API returns it (outcome carries the segment index and its multiplier). */
export type FortuneBet = GameBetView<Record<string, unknown> & WheelParams, Record<string, unknown> & WheelOutcome>;

// ── published layouts, exact chances ───────────────────────────────────────────────────────────

/** The published segment list of a ring (index 0 = segment 1, clockwise from the pointer), identical for every player. */
export function layoutOf(risk: WheelRisk, segments: number): readonly string[] {
  return wheel.wheelLayout({ risk, segments });
}

/** '1.5' → '1.50×' · '0' → '0.00×'. */
export const fmtMult = (m: string | null | undefined): string =>
  m === null || m === undefined || m === '' ? '—' : `${formatAmount(m)}×`;

/** "50.00" — `count ÷ total` as an exact percentage, 2 dp, half up. */
export function pctOf(count: number, total: number): string {
  return new MoneyDecimal(count).times(100).div(total).toDecimalPlaces(2, MoneyDecimal.ROUND_HALF_UP).toFixed(2);
}

/** "50.00" → "50" · "3.33" → "3.33" · "16.60" → "16.6" — the short form of an exact percentage (phone legend). */
export function compactPct(pct: string): string {
  return pct.includes('.') ? pct.replace(/0+$/, '').replace(/\.$/, '') : pct;
}

/** Colour family of a segment (the number is always printed next to it in the legend — colour is a hint). */
export type SegmentTone = 'none' | 'green' | 'sky' | 'violet' | 'gold';

/** SVG fills (CSS variables from the token CSS) and legend-dot classes per tone. */
export const TONE_FILL: Record<SegmentTone, string> = {
  none: 'var(--color-ink-700)',
  green: 'var(--color-mint-500)',
  sky: 'var(--color-sky-400)',
  violet: 'var(--color-violet-300)',
  gold: 'var(--color-gold-400)',
};
export const TONE_DOT: Record<SegmentTone, string> = {
  none: 'bg-ink-500',
  green: 'bg-mint-500',
  sky: 'bg-sky-400',
  violet: 'bg-violet-300',
  gold: 'bg-gold-400',
};

const PAYING_TONES: Record<number, readonly SegmentTone[]> = {
  1: ['gold'],
  2: ['green', 'gold'],
  3: ['green', 'violet', 'gold'],
  4: ['green', 'sky', 'violet', 'gold'],
};

export interface RingTier {
  /** Published multiplier, 2 dp ('1.50'). */
  multiplier: string;
  /** Segments of the ring that pay it. */
  count: number;
  /** Exact chance per spin, percent 2 dp ('20.00'). */
  chance: string;
  tone: SegmentTone;
}

/**
 * Distinct multipliers of a ring, lowest first (0.00× is the grey "no win" tier). Tones follow the rank among the paying
 * multipliers — lowest green, highest gold — so Medium · 30 reads 1.50× green · 1.70× sky · 2.00× violet · 3.00× gold
 * exactly like GM-06.
 */
export function ringTiers(layout: readonly string[]): RingTier[] {
  const n = layout.length;
  const counts = new Map<string, number>();
  for (const m of layout) {
    const key = money(m).toFixed(2);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const values = [...counts.keys()].sort((a, b) => (money(a).lt(money(b)) ? -1 : money(a).gt(money(b)) ? 1 : 0));
  const paying = values.filter((v) => !money(v).isZero());
  const palette = PAYING_TONES[Math.min(4, paying.length)] ?? [];
  return values.map((v) => {
    const rank = paying.indexOf(v);
    const tone: SegmentTone =
      rank < 0
        ? 'none'
        : paying.length <= 4
          ? (palette[rank] ?? 'green')
          : (PAYING_TONES[4]![Math.min(3, Math.floor((rank * 4) / paying.length))] ?? 'green');
    const count = counts.get(v)!;
    return { multiplier: v, count, chance: pctOf(count, n), tone };
  });
}

/** Tone of every segment of the ring, in segment order. */
export function segmentTones(layout: readonly string[]): SegmentTone[] {
  const tiers = ringTiers(layout);
  return layout.map((m) => tiers.find((t) => money(t.multiplier).eq(money(m)))?.tone ?? 'none');
}

export interface RingStats {
  segments: number;
  tiers: RingTier[];
  /** Highest multiplier, how many segments pay it and the exact chance of landing on ANY of them. */
  top: { multiplier: string; count: number; chance: string };
  /** Segments that pay 0.00× and their exact chance. */
  noWin: { count: number; chance: string };
  /** Exact RTP in percent, 3 dp truncated ('99.000'). */
  rtp: string;
}

export function ringStats(risk: WheelRisk, segments: number): RingStats {
  const layout = layoutOf(risk, segments);
  const tiers = ringTiers(layout);
  const top = tiers[tiers.length - 1]!;
  const zero = tiers.find((t) => money(t.multiplier).isZero());
  return {
    segments,
    tiers,
    top: { multiplier: top.multiplier, count: top.count, chance: top.chance },
    noWin: { count: zero?.count ?? 0, chance: pctOf(zero?.count ?? 0, segments) },
    rtp: rtpLabel({ risk, segments }),
  };
}

/** Exact RTP of a ring in percent, 3 decimals ("99.000") — the published figure, never rounded up. */
export function rtpLabel(params: WheelParams): string {
  return wheel.wheelRtp(params).times(100).toDecimalPlaces(3, MoneyDecimal.ROUND_DOWN).toFixed(3);
}

// ── outcomes & history ─────────────────────────────────────────────────────────────────────────

/**
 * A recorded outcome in the published Fortune Ring shape AND consistent with the published layout (the multiplier of
 * segment k is the one in the table). Anything else — legacy DEMO rows — is never drawn on the wheel.
 */
export function isWheelOutcome(o: unknown): o is WheelOutcome {
  if (!o || typeof o !== 'object') return false;
  const v = o as Record<string, unknown>;
  if (!(RISKS as readonly unknown[]).includes(v.risk)) return false;
  if (!(SEGMENT_OPTIONS as readonly unknown[]).includes(v.segments)) return false;
  if (!Number.isInteger(v.segment) || (v.segment as number) < 0 || (v.segment as number) >= (v.segments as number)) return false;
  if (typeof v.multiplier !== 'string') return false;
  try {
    const published = layoutOf(v.risk as WheelRisk, v.segments as number)[v.segment as number];
    return published !== undefined && money(v.multiplier).eq(money(published));
  } catch {
    return false;
  }
}

/** One line for the verifier / history ("Medium · 30 segments · segment 19 → 3.00×"). */
export function describeWheelOutcome(o: Record<string, unknown>): string {
  if (!isWheelOutcome(o)) return 'not in the published Fortune Ring format';
  return `${RISK_LABEL[o.risk]} · ${o.segments} segments · segment ${o.segment + 1} → ${fmtMult(o.multiplier)}`;
}

/** "Medium · 30 segments". */
export const ringName = (risk: WheelRisk, segments: number): string => `${RISK_LABEL[risk]} · ${segments} segments`;

/** The segment's published multiplier, read from the layout (not from the response). */
export const layoutMultiplier = (o: WheelOutcome): string => layoutOf(o.risk, o.segments)[o.segment]!;

/** Exact chance of the landed segment's multiplier tier ("10.00" for 3.00× on Medium · 30). */
export function tierChance(o: WheelOutcome): string {
  const tier = ringTiers(layoutOf(o.risk, o.segments)).find((t) => money(t.multiplier).eq(money(o.multiplier)));
  return tier?.chance ?? '—';
}

/** Pill label for a recent spin. */
export const spinLabel = (bet: FortuneBet): string => fmtMult(bet.multiplier ?? bet.outcome?.multiplier);

// ── wheel geometry (SVG units, plain numbers — drawing only) ────────────────────────────────────

export const WHEEL_C = 200;
export const R_RIM = 197;
export const R_OUT = 186;
export const R_IN = 116;
export const R_HUB = 108;

const mod = (a: number, n: number): number => ((a % n) + n) % n;

export const segmentDegrees = (n: number): number => 360 / n;

/** Point at radius r and angle deg (clockwise from the top). */
export function polar(r: number, deg: number): readonly [number, number] {
  const a = (deg * Math.PI) / 180;
  return [WHEEL_C + r * Math.sin(a), WHEEL_C - r * Math.cos(a)] as const;
}

/** SVG path of the ring sector between radii r1 < r2 and angles a0 < a1 (degrees, clockwise from the top). */
export function sectorPath(r1: number, r2: number, a0: number, a1: number): string {
  const [x0, y0] = polar(r2, a0);
  const [x1, y1] = polar(r2, a1);
  const [x2, y2] = polar(r1, a1);
  const [x3, y3] = polar(r1, a0);
  const f = (v: number) => v.toFixed(3);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${f(x0)} ${f(y0)} A${r2} ${r2} 0 ${large} 1 ${f(x1)} ${f(y1)} L${f(x2)} ${f(y2)} A${r1} ${r1} 0 ${large} 0 ${f(x3)} ${f(y3)} Z`;
}

/** Segment k (0-based) is centred at k × 360 / n degrees clockwise from the pointer when the ring is at rest at 0°. */
export function segmentPaths(n: number): { k: number; mid: number; d: string }[] {
  const seg = segmentDegrees(n);
  return Array.from({ length: n }, (_, k) => {
    const mid = k * seg;
    return { k, mid, d: sectorPath(R_IN, R_OUT, mid - seg / 2 + 0.35, mid + seg / 2 - 0.35) };
  });
}

/**
 * Rotation (degrees, always forwards) that brings the CENTRE of segment `index` under the pointer after `turns` full
 * turns. The number of turns is the same for every spin — a spin never lasts longer or looks different for a win than
 * for a loss; only the final angle depends on the (already settled) segment. `turns = 0` = reduced motion (no spin).
 */
export function landingRotation(current: number, index: number, n: number, turns: number): number {
  const want = mod(-index * segmentDegrees(n), 360);
  const base = current + 360 * turns;
  let target = base - mod(base, 360) + want;
  if (turns > 0 && target < base) target += 360;
  return target;
}

/** Whole seconds a spin has left ("lands in ≈ 2 s") — the animation's own clock, never a server deadline. */
export const secondsLeft = (durationMs: number, elapsedMs: number): number =>
  Math.max(0, Math.ceil((durationMs - Math.min(durationMs, Math.max(0, elapsedMs))) / 1000));

// ── fairness: how the segment is drawn ─────────────────────────────────────────────────────────

export interface SegmentDraw {
  /** The 4 bytes read, as an unsigned 32-bit integer and as hex. */
  u32: number;
  hex: string;
  /** u32 < limit — otherwise the value is rejected (no modulo bias) and the next 4 bytes are read. */
  accepted: boolean;
}

export interface SegmentDerivation {
  range: number;
  /** 2³² − (2³² mod range): values at or above it are rejected. */
  limit: number;
  draws: SegmentDraw[];
  /** u32 mod range of the accepted draw = the 0-based segment. */
  index: number;
}

const TWO_32 = 4_294_967_296;

/**
 * The bytes behind the segment: `uniformInt(0, n − 1)` reads 4-byte values and rejects the top `2³² mod n` of them
 * (for 30 segments 1 in ≈ 143 million) until one is accepted; segment index = value mod n. This only SHOWS the
 * arithmetic of the published rule — a unit test pins it to `wheel.playWheel` over many seeds.
 */
export function segmentDerivation(
  seed: { serverSeed: string; clientSeed: string; nonce: number },
  n: number,
): SegmentDerivation {
  if (!Number.isInteger(n) || n < 2) throw new RangeError('A ring has at least 2 segments');
  const stream = new ByteStream(seed);
  const limit = TWO_32 - (TWO_32 % n);
  const draws: SegmentDraw[] = [];
  // a rejection happens for fewer than n of 2³² values — the cap is never reached by a real stream
  for (let i = 0; i < 32; i++) {
    const u32 = stream.nextU32();
    const accepted = u32 < limit;
    draws.push({ u32, hex: u32Hex(u32), accepted });
    if (accepted) return { range: n, limit, draws, index: u32 % n };
  }
  throw new RangeError('No accepted value in 32 draws');
}

export const u32Hex = (u32: number): string => `0x${(u32 >>> 0).toString(16).padStart(8, '0')}`;

/** Win tally for "Won 4 of 7" (a spin that paid anything counts). */
export function winTally(bets: readonly Pick<FortuneBet, 'payout'>[]): { won: number; total: number } {
  return { won: bets.filter((b) => money(b.payout).gt(0)).length, total: bets.length };
}
