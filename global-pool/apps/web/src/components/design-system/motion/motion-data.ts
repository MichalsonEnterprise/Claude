import { crash } from '@gp/shared/fair';
import { MoneyDecimal } from '@gp/shared/money';
import { tokens } from '@gp/tokens';

/**
 * DS-07 Motion specs — the data behind the /design-system "Motion" section. Durations and easings are READ from
 * @gp/tokens (`tokens.motion`, the mirror of the Figma Motion collection); this file only adds the usage text of the
 * Figma sheet (23:15576) and the storyboard / reduced-motion tables. Pure data + pure functions (unit-tested).
 */

export type DurationName = keyof typeof tokens.motion.duration;
export type EaseName = keyof typeof tokens.motion.ease;

/** Usage line per duration token (Figma DS-07 "Duration tokens"). Keys are checked against the token set in tests. */
export const DURATION_USAGE: Record<DurationName, string> = {
  instant: 'Hover colour, press feedback.',
  fast: 'Toggles, checkboxes, tooltip in.',
  base: 'Dropdowns, tabs, accordions.',
  slow: 'Modals, drawers, bottom sheets.',
  deliberate: 'Winner reveal, page-level transitions.',
  'pool-tick': 'Pool value tick-up per confirmed update.',
  'ticket-shimmer': 'One shimmer pass when entries are confirmed.',
  'wheel-spin': 'Roulette wheel spin to the settled result.',
  'crash-frame': 'Crash multiplier redraw interval (100 ms frames).',
  'coin-flip': 'Coin flip rotation to the result face.',
  'card-deal': 'Each blackjack card (stagger 120 ms).',
  toast: 'Toast slide in / out.',
  skeleton: 'Skeleton shimmer loop period.',
};

/** Usage line per easing token (Figma DS-07 "Easing tokens"). */
export const EASE_USAGE: Record<EaseName, string> = {
  standard: 'Default for most UI movement.',
  emphasized: 'Modals, sheets, larger moves.',
  decelerate: 'Entering: toast in, dropdown open, value tick-up.',
  accelerate: 'Exiting: toast out, dismiss.',
  'spring-out': 'Small overshoot: chip placed, entry added.',
  wheel: 'Roulette spin: fast start, long settle.',
};

/** Bar length of a duration row is proportional to the duration: 0.1 px per ms (Figma), 4 px minimum. */
export const DURATION_PX_PER_MS = 0.1;
export const durationBarPx = (ms: number): number => Math.max(4, Math.round(ms * DURATION_PX_PER_MS));

export type CubicBezier = readonly [x1: number, y1: number, x2: number, y2: number];

/** "cubic-bezier(0.2, 0, 0, 1)" → [0.2, 0, 0, 1]; null when the string is not a cubic-bezier. */
export function parseCubicBezier(value: string): CubicBezier | null {
  const m = /^cubic-bezier\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)$/.exec(
    value.trim(),
  );
  if (!m) return null;
  const n = [m[1], m[2], m[3], m[4]].map(Number);
  if (n.some((v) => !Number.isFinite(v))) return null;
  const [x1, y1, x2, y2] = n as [number, number, number, number];
  if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) return null; // CSS: x control points stay in [0, 1]
  return [x1, y1, x2, y2];
}

const bez = (t: number, p1: number, p2: number): number =>
  3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3;

/** The curve as (time, progress) samples, t = 0 … 1 (x = time, y = progress; y may leave 0…1 for overshoot). */
export function cubicBezierPoints(b: CubicBezier, steps = 48): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push([bez(t, b[0], b[2]), bez(t, b[1], b[3])]);
  }
  return pts;
}

/** Progress (y) at a given elapsed fraction x of the animation (solves x(t) = x by bisection). */
export function bezierProgress(b: CubicBezier, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    if (bez(mid, b[0], b[2]) < x) lo = mid;
    else hi = mid;
  }
  return bez((lo + hi) / 2, b[1], b[3]);
}

/** The parsed curve of an easing token. Throws on a malformed token so a bad token fails the unit test, not the page. */
export function easeCurve(name: EaseName): CubicBezier {
  const parsed = parseCubicBezier(tokens.motion.ease[name]);
  if (!parsed) throw new Error(`motion: ease "${name}" is not a cubic-bezier`);
  return parsed;
}

export interface Keyframe {
  /** Elapsed time of the thumbnail, ms (or seconds for the crash storyboard, see `unit`). */
  at: number;
  label: string;
}

export interface Storyboard {
  id: string;
  title: string;
  /** Duration token the moment runs on (its value is read from the tokens). */
  duration: DurationName;
  /** Extra specification chips ("stagger 120 ms", "linear time"). */
  ease: EaseName | 'linear';
  chips: readonly string[];
  /** What happens, and why (real events only). */
  description: string;
  /** What prefers-reduced-motion does instead. */
  reduced: string;
  /** Unit of `frames[].at`. */
  unit: 'ms' | 's';
  frames: readonly [Keyframe, Keyframe, Keyframe, Keyframe];
}

/** The storyboard's pre-committed crash point and the take-off time at which the real curve reaches it. */
export const CRASH_POINT = '4.12';
export const CRASH_POINT_S = Math.round(crash.timeToReachMs(CRASH_POINT) / 100) / 10;

/** The eight signature moments of DS-07 (Figma "03 — Storyboards"). */
export const STORYBOARDS: readonly Storyboard[] = [
  {
    id: 'pool-tick',
    title: 'Pool value tick-up',
    duration: 'pool-tick',
    ease: 'decelerate',
    chips: [],
    description:
      'Digits roll to the new total when a batch of entries is confirmed (websocket event). Never animates fake growth; tabular figures stop digits jumping.',
    reduced: 'Value swaps instantly.',
    unit: 'ms',
    frames: [
      { at: 0, label: 'event received' },
      { at: 400, label: 'rolling' },
      { at: 800, label: 'decelerating' },
      { at: 1200, label: 'settled + gold pulse' },
    ],
  },
  {
    id: 'ticket-shimmer',
    title: 'Ticket entry shimmer',
    duration: 'ticket-shimmer',
    ease: 'standard',
    chips: [],
    description:
      'One diagonal highlight passes across the ticket after entries are confirmed on the ledger — once, never looping.',
    reduced: '150 ms fade-in of the confirmed state only.',
    unit: 'ms',
    frames: [
      { at: 0, label: 'ticket appears' },
      { at: 500, label: 'band enters' },
      { at: 1000, label: 'band crosses' },
      { at: 1600, label: 'rest' },
    ],
  },
  {
    id: 'wheel-spin',
    title: 'Roulette wheel spin',
    duration: 'wheel-spin',
    ease: 'wheel',
    chips: [],
    description:
      'Fast start, long settle onto the server-determined pocket (the provably-fair result is known before the animation starts; the animation never decides it).',
    reduced: 'No spin — the result card fades in.',
    unit: 'ms',
    frames: [
      { at: 0, label: 'launch' },
      { at: 1000, label: 'fast' },
      { at: 2500, label: 'slowing' },
      { at: 4500, label: 'settled' },
    ],
  },
  {
    id: 'crash-multiplier',
    title: 'Crash multiplier growth',
    duration: 'crash-frame',
    ease: 'linear',
    chips: ['100 ms frames', `linear time · m(t) = e^(${crash.CRASH_RULES.growthPerSecond}·t s)`],
    description:
      'The curve and multiplier redraw every 100 ms from server ticks; growth is exponential in time and the crash point is pre-committed (hash shown in the verifier).',
    reduced: 'Numeric multiplier only; the curve updates once per second.',
    unit: 's',
    frames: [
      { at: 0, label: `${crashStoryboardMultiplier(0)}×` },
      { at: 4.2, label: `${crashStoryboardMultiplier(4.2)}×` },
      { at: 8.4, label: `${crashStoryboardMultiplier(8.4)}×` },
      { at: CRASH_POINT_S, label: `crash @ ${CRASH_POINT}×` },
    ],
  },
  {
    id: 'coin-flip',
    title: 'Coin flip',
    duration: 'coin-flip',
    ease: 'emphasized',
    chips: [],
    description:
      'The coin turns on its horizontal axis (scaleY) and lands on the pre-committed result face.',
    reduced: 'Cross-fade to the result face, no rotation.',
    unit: 'ms',
    frames: [
      { at: 0, label: 'pick: Heads' },
      { at: 400, label: 'turning' },
      { at: 800, label: 'edge-on' },
      { at: 1600, label: 'lands — Heads' },
    ],
  },
  {
    id: 'card-deal',
    title: 'Card deal',
    duration: 'card-deal',
    ease: 'decelerate',
    chips: ['350 ms per card', 'stagger 120 ms'],
    description:
      'Cards travel from the shoe to their slot with a slight rotation that settles to 0°, then flip face-up. Order and values come from the shuffled, hash-committed deck.',
    reduced: 'Cards appear in place with a 150 ms fade.',
    unit: 'ms',
    frames: [
      { at: 0, label: 'leaves shoe' },
      { at: 175, label: 'in flight' },
      { at: 350, label: 'lands face-down' },
      { at: 470, label: 'flips · next card' },
    ],
  },
  {
    id: 'toast',
    title: 'Toast slide',
    duration: 'toast',
    ease: 'decelerate',
    chips: ['in 280 ms · motion/ease/decelerate', 'hold 4 s (pauses on hover)', 'out 280 ms · motion/ease/accelerate'],
    description:
      'Toasts slide up 16 px while fading in, hold, then slide out. They only report real events (never fake "winner" toasts) and are announced via aria-live.',
    reduced: 'Fade only.',
    unit: 'ms',
    frames: [
      { at: 0, label: 'y +16 · opacity 0' },
      { at: 280, label: 'in place' },
      { at: 4280, label: 'hold ends' },
      { at: 4560, label: 'slide out' },
    ],
  },
  {
    id: 'skeleton',
    title: 'Skeleton shimmer',
    duration: 'skeleton',
    ease: 'linear',
    chips: ['1400 ms loop'],
    description:
      'A soft band sweeps left → right over placeholder shapes that match the final layout, until data arrives (then a 150 ms cross-fade).',
    reduced: 'Static placeholders, no sweep.',
    unit: 'ms',
    frames: [
      { at: 0, label: 'band at start' },
      { at: 467, label: '' },
      { at: 933, label: '' },
      { at: 1400, label: 'loop' },
    ],
  },
];

/** Table "Principles & reduced motion" (Figma): one row per moment. */
export const REDUCED_MOTION_TABLE: readonly { moment: string; normal: string; reduced: string }[] = [
  { moment: 'Pool value tick-up', normal: 'Digit roll 1200 ms, decelerate', reduced: 'Instant value swap' },
  { moment: 'Ticket entry shimmer', normal: 'One pass 1600 ms', reduced: '150 ms fade of the confirmed state' },
  { moment: 'Roulette wheel spin', normal: '4500 ms, wheel ease', reduced: 'No spin — result card fades in' },
  { moment: 'Crash multiplier', normal: '100 ms redraws', reduced: 'Numeric multiplier, curve updates 1×/s' },
  { moment: 'Coin flip', normal: '1600 ms rotation', reduced: 'Cross-fade to the result face' },
  { moment: 'Card deal', normal: '350 ms per card, 120 ms stagger', reduced: 'Cards appear in place, 150 ms fade' },
  { moment: 'Toast', normal: '280 ms slide + fade', reduced: 'Fade only' },
  { moment: 'Skeleton', normal: '1400 ms shimmer loop', reduced: 'Static placeholders' },
];

export const MOTION_PRINCIPLES: readonly { title: string; body: string }[] = [
  {
    title: 'Real events only',
    body: 'Pool tick-up, toasts and win banners fire only on confirmed server events. Countdowns derive from the real close time.',
  },
  {
    title: 'Reduced motion',
    body: 'Every animation has a calm fallback (table below). Never rely on motion to convey a result.',
  },
  {
    title: 'Equal-weight outcomes',
    body: 'Win and lose banners use the same duration and size; no confetti storms, no near-miss theatrics.',
  },
  {
    title: 'Fast feedback',
    body: 'Controls respond within 80–150 ms; long animations never block input or the next bet.',
  },
];

/** Value of a storyboard's duration token in ms (read from @gp/tokens). */
export const storyboardMs = (s: Storyboard): number => tokens.motion.duration[s.duration];

/**
 * Pool tick-up frames: integer-cent interpolation between two totals with the token easing. Display only — the real
 * pool value always comes from the server. The money maths is decimal.js (cents × the easing fraction, rounded half up to a
 * whole cent) and the result a decimal string: no float arithmetic touches an amount, only the easing progress (a plain ratio).
 */
export function tickValue(fromCents: number, toCents: number, elapsedMs: number, durationMs: number, ease: CubicBezier): string {
  const p = durationMs <= 0 ? 1 : bezierProgress(ease, Math.min(1, Math.max(0, elapsedMs / durationMs)));
  const from = new MoneyDecimal(fromCents);
  const cents = from
    .plus(new MoneyDecimal(toCents).minus(from).times(p.toFixed(6)))
    .toDecimalPlaces(0, MoneyDecimal.ROUND_HALF_UP);
  return cents.div(100).toFixed(2);
}

/**
 * Multiplier of the crash storyboard at `seconds` after take-off — the SAME shared maths the game settles with
 * (`crash.multiplierAt`, 100 ms frames, decimal.js): m(t) = e^(growth·t). Returns a 2-decimal string ("1.00").
 */
export function crashStoryboardMultiplier(seconds: number): string {
  return crash.multiplierAt(Math.round(seconds * 1000));
}
