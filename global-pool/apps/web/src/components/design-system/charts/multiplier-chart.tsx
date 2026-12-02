import { crash } from '@gp/shared/fair';
import { CircleCheck, CircleX } from 'lucide-react';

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

const W = 640;
const H = 300;
const PAD = { l: 48, r: 16, t: 16, b: 30 };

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
  const stroke = crashed ? 'var(--color-status-danger)' : cssVar('chart-series-1');
  const marks = cashOuts.filter((c) => !crashed || Number(c.at) <= Number(crashPoint));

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
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Orbit Rush round multiplier curve: ${chartMultiplier(end)} after ${chartSeconds(endMs / 1000)}${crashed ? ', crashed' : ''}. ${marks.length} cash-outs shown.`}
        className="block h-auto w-full"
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
            <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end" className="fill-text-tertiary text-[11px] tabular-nums">
              {chartMultiplier(String(v))}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={x(t * 1000)} y={H - 8} textAnchor="middle" className="fill-text-tertiary text-[11px] tabular-nums">
            {t} s
          </text>
        ))}
        <path d={area} fill={`url(#mc-${state})`} />
        <path d={d} fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ stroke }} />
        {marks.map((c, i) => {
          const ms = crash.timeToReachMs(c.at);
          const cx = x(ms);
          const cy = y(Number(c.at));
          const labelW = c.label.length * 6.2 + 18;
          const lx = Math.max(PAD.l, Math.min(W - PAD.r - labelW, cx - labelW - 6));
          const ly = cy - 18 - (i % 2) * 2;
          return (
            <g key={c.who}>
              <circle cx={cx} cy={cy} r={4.5} strokeWidth="2" style={{ fill: cssVar('chart-series-1'), stroke: 'var(--color-surface-default)' }} />
              <rect x={lx} y={ly - 11} width={labelW} height={20} rx={10} style={{ fill: 'var(--color-surface-overlay)', stroke: 'var(--color-border-subtle)' }} />
              <text x={lx + 9} y={ly + 3} className="fill-text-primary text-[11px]">
                ✓ {c.label}
              </text>
            </g>
          );
        })}
        <circle
          cx={x(endMs)}
          cy={y(Number(end))}
          r={5}
          strokeWidth="2"
          style={{ fill: crashed ? 'var(--color-status-danger)' : cssVar('chart-series-1'), stroke: 'var(--color-surface-default)' }}
        />
      </svg>
      <figcaption className="text-caption text-text-tertiary">
        {crashed
          ? `The crash point ${chartMultiplier(crashPoint)} was fixed before the round started (seed hash committed before take-off) — verify it in Provably fair. The curve m(t) = e^(${crash.CRASH_RULES.growthPerSecond}·t) is the game's own.`
          : 'The curve is drawn from the server’s 100 ms ticks. It reveals nothing about where the round will crash.'}
      </figcaption>
    </figure>
  );
}
