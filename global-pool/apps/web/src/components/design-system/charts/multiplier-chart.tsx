'use client';

import { crash } from '@gp/shared/fair';
import { CircleCheck, CircleX } from 'lucide-react';
import { MoneyDecimal } from '@gp/shared/money';
import * as React from 'react';

import { cn } from '@/lib/utils';

import { chartMultiplier, chartSeconds, cssVar } from './chart-data';

/**
 * Chart/Multiplier Curve (Running · Cashed out · Crashed) — the ANALYTIC version of Game/Crash Curve: axes, cash-out
 * markers and round detail for the round page and the verifier. It draws the SAME curve the game settles with
 * (`crash.multiplierAt`, e^(growth·t) on 100 ms frames); the crash point is pre-committed and only drawn once the round
 * has ended. Crashed state = status colour + icon + words ("Crashed at 12.7 s"), never colour alone.
 */

export type MultiplierState = 'running' | 'cashed-out' | 'crashed';

export interface CashOutMark {
  who: string;
  /** Decimal multiplier the player cashed out at. */
  at: string;
  label: string;
}

/** Narrowest chart the layout is designed for (a 390 px phone card is ≈ 326 px wide). */
const MIN_W = 280;
/** Axis text size in CSS px at EVERY width: the SVG is drawn at its rendered size (1 user unit = 1 px), so nothing scales. */
export const AXIS_FONT_PX = 11;
const PAD = { l: 48, r: 16, t: 16, b: 30 };
const PILL_H = 20;

/**
 * Drawing size for a card of `width` CSS px. The chart is drawn at its measured width (1 user unit = 1 CSS px) instead of a
 * fixed viewBox that the browser scales: scaled SVG text was 5.6 px on a phone and 18.9 px on a wide card (ds#9).
 */
export function chartBox(width: number): { w: number; h: number } {
  const w = Math.max(MIN_W, Math.round(width));
  return { w, h: Math.min(300, Math.max(200, Math.round(w * 0.47))) };
}

/** Width of a cash-out pill for its label at AXIS_FONT_PX (approximation: tabular digits ≈ 6.2 px + 18 px of padding). */
export const pillWidth = (label: string): number => Math.round(label.length * 6.2 + 18);

export interface PlacedMark {
  who: string;
  label: string;
  cx: number;
  cy: number;
  /** Left edge and vertical centre of the pill. */
  lx: number;
  ly: number;
  w: number;
}

/**
 * Pills sit above-left of their dot, never outside the plot, and never on top of each other: from the lowest dot upwards each
 * pill is pushed up until it clears the previous one by 4 px (three cash-outs at 11 px text used to collide on a phone).
 */
export function placeMarks(
  marks: readonly { who: string; label: string; cx: number; cy: number }[],
  box: { w: number; h: number },
): PlacedMark[] {
  const lowestFirst = [...marks].sort((a, b) => b.cy - a.cy);
  let prevY = Infinity;
  const placed: PlacedMark[] = [];
  for (const m of lowestFirst) {
    const w = pillWidth(m.label);
    const lx = Math.max(PAD.l, Math.min(box.w - PAD.r - w, m.cx - w - 6));
    const ly = Math.max(PAD.t + PILL_H / 2, Math.min(m.cy - 18, prevY - (PILL_H + 4)));
    prevY = ly;
    placed.push({ ...m, lx, ly, w });
  }
  return placed;
}

/** The measured width of an element (re-measured on resize); `initial` is what the server renders. */
function useMeasuredWidth(initial: number) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(initial);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width) || initial);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [initial]);
  return [ref, width] as const;
}

export function MultiplierChart({
  state,
  headMultiplier = '2.47',
  crashPoint = '4.12',
  cashOuts = [],
  className,
}: {
  state: MultiplierState;
  /** Running / cashed-out: where the curve is now. */
  headMultiplier?: string;
  /** Crashed: the settled crash point. */
  crashPoint?: string;
  cashOuts?: readonly CashOutMark[];
  className?: string;
}) {
  const [boxRef, measured] = useMeasuredWidth(640);
  const { w: W, h: H } = chartBox(measured);
  const end = state === 'crashed' ? crashPoint : headMultiplier;
  const endMs = crash.timeToReachMs(end);
  const maxMs = Math.max(8000, Math.ceil(endMs / 4000) * 4000 + 2000);
  const yTop = Math.max(3, Math.ceil(Number(end) * 1.2 * 2) / 2);
  const x = (ms: number) => PAD.l + (ms / maxMs) * (W - PAD.l - PAD.r);
  const y = (m: number) => H - PAD.b - ((m - 1) / (yTop - 1)) * (H - PAD.t - PAD.b);

  // curve points on the game's own 100 ms frames (every 2nd frame is plenty for a smooth line)
  const pts: [number, number][] = [];
  for (let ms = 0; ms <= endMs; ms += 200) pts.push([x(ms), y(Number(crash.multiplierAt(ms)))]);
  pts.push([x(endMs), y(Number(end))]);
  const d = pts.map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${px.toFixed(1)} ${py.toFixed(1)}`).join('');
  const area = `${d}L${x(endMs).toFixed(1)} ${y(1)}L${x(0)} ${y(1)}Z`;

  const yTicks = Array.from({ length: Math.floor((yTop - 1) / 0.5) + 1 }, (_, i) => 1 + i * 0.5).filter(
    (_, i, a) => a.length <= 7 || i % 2 === 0,
  );
  const xTicks = Array.from({ length: Math.floor(maxMs / 2000) + 1 }, (_, i) => i * 2);
  const crashed = state === 'crashed';
  const stroke = crashed ? 'var(--gp-status-danger)' : cssVar('chart-series-1');
  const marks = cashOuts.filter((c) => !crashed || new MoneyDecimal(c.at).lte(crashPoint));
  // on a phone the pill keeps who + multiplier ("@nova.k 1.85×"); the net (· +17.00) is on the wide card, where the pill fits beside its dot
  const compact = W < 480;
  const placed = placeMarks(
    marks.map((c) => ({
      who: c.who,
      label: compact ? (c.label.split(' · ')[0] ?? c.label) : c.label,
      cx: x(crash.timeToReachMs(c.at)),
      cy: y(Number(c.at)),
    })),
    { w: W, h: H },
  );

  return (
    <figure className={cn('flex min-w-0 flex-col gap-3', className)} data-slot="multiplier-chart" data-state={state}>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <p
          className={cn('text-number-xl tabular-nums', crashed ? 'text-text-danger' : 'text-text-primary')}
          data-testid="multiplier-readout"
        >
          {chartMultiplier(end)}
        </p>
        <p className="inline-flex items-center gap-1.5 text-label-m text-text-secondary">
          {crashed ? (
            <>
              <CircleX aria-hidden className="size-4 text-text-danger" /> Crashed at {chartSeconds(endMs / 1000)}
            </>
          ) : state === 'cashed-out' ? (
            <>
              <CircleCheck aria-hidden className="size-4 text-text-success" /> Cashed out · round still running
            </>
          ) : (
            <>
              <span aria-hidden className="size-2 animate-live-pulse rounded-full bg-brand motion-reduce:animate-none" />
              Running · {chartSeconds(endMs / 1000)}
            </>
          )}
        </p>
      </div>
      <div ref={boxRef} className="w-full min-w-0">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        role="img"
        aria-label={`Orbit Rush round multiplier curve: ${chartMultiplier(end)} after ${chartSeconds(endMs / 1000)}${crashed ? ', crashed' : ''}. ${marks.length} cash-outs shown.`}
        className="block h-auto w-full"
        data-testid="multiplier-svg"
      >
        <defs>
          <linearGradient id={`mc-${state}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity={0.24} />
            <stop offset="100%" stopColor={stroke} stopOpacity={0} />
          </linearGradient>
        </defs>
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} strokeWidth="1" style={{ stroke: cssVar(v === 1 ? 'chart-baseline' : 'chart-grid') }} />
            <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end" className="fill-text-tertiary tabular-nums" style={{ fontSize: AXIS_FONT_PX }}>
              {chartMultiplier(String(v))}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={x(t * 1000)} y={H - 8} textAnchor="middle" className="fill-text-tertiary tabular-nums" style={{ fontSize: AXIS_FONT_PX }}>
            {t} s
          </text>
        ))}
        <path d={area} fill={`url(#mc-${state})`} />
        <path d={d} fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ stroke }} />
        {placed.map((m) => (
          <g key={`pill-${m.who}`}>
            <rect x={m.lx} y={m.ly - PILL_H / 2} width={m.w} height={PILL_H} rx={PILL_H / 2} style={{ fill: 'var(--gp-surface-overlay)', stroke: 'var(--gp-border-subtle)' }} />
            <text x={m.lx + 9} y={m.ly + 4} className="fill-text-primary" style={{ fontSize: AXIS_FONT_PX }}>
              ✓ {m.label}
            </text>
          </g>
        ))}
        {/* the dots are drawn after every pill so a pill never hides the point it names */}
        {placed.map((m) => (
          <circle key={`dot-${m.who}`} cx={m.cx} cy={m.cy} r={4.5} strokeWidth="2" style={{ fill: cssVar('chart-series-1'), stroke: 'var(--gp-surface-default)' }} />
        ))}
        <circle
          cx={x(endMs)}
          cy={y(Number(end))}
          r={5}
          strokeWidth="2"
          style={{ fill: crashed ? 'var(--gp-status-danger)' : cssVar('chart-series-1'), stroke: 'var(--gp-surface-default)' }}
        />
      </svg>
      </div>
      <figcaption className="text-caption text-text-tertiary">
        {crashed
          ? `The crash point ${chartMultiplier(crashPoint)} was fixed before the round started (seed hash committed before take-off) — verify it in Provably fair. The curve m(t) = e^(${crash.CRASH_RULES.growthPerSecond}·t) is the game's own.`
          : 'The curve is drawn from the server’s 100 ms ticks. It reveals nothing about where the round will crash.'}
      </figcaption>
    </figure>
  );
}
