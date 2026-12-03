import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * Small SVG charts for the Games pages. Values arrive as decimal strings; `Number()` is used ONLY to place points on the
 * canvas (geometry), never to compute or display an amount.
 */

const num = (v: string): number => Number(v);

export function Sparkline({
  values,
  tone = 'brand',
  label,
  className,
}: {
  values: readonly string[];
  tone?: 'brand' | 'danger' | 'muted';
  /** Accessible summary ("GGR trend, 30 days"). */
  label: string;
  className?: string;
}) {
  const w = 120;
  const h = 32;
  const pts = values.map(num);
  const stroke =
    tone === 'danger'
      ? 'stroke-status-danger'
      : tone === 'muted'
        ? 'stroke-text-tertiary'
        : 'stroke-brand';
  const fill =
    tone === 'danger'
      ? 'fill-status-danger-tint'
      : tone === 'muted'
        ? 'fill-surface-hover'
        : 'fill-brand-tint';
  if (pts.length < 2) {
    return (
      <span
        role="img"
        aria-label={`${label}: not enough points`}
        className={cn('block h-8 w-full text-caption text-text-tertiary', className)}
      >
        <span aria-hidden>—</span>
      </span>
    );
  }
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const step = w / (pts.length - 1);
  const y = (v: number) => h - 3 - ((v - min) / span) * (h - 6);
  const line = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)} ${y(p).toFixed(1)}`)
    .join(' ');
  const area = `${line} L${w} ${h} L0 ${h} Z`;
  const last = pts.length - 1;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className={cn('block h-8 w-full', className)}
    >
      <path d={area} className={fill} />
      <path
        d={line}
        fill="none"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
        className={stroke}
      />
      <circle
        cx={last * step}
        cy={y(pts[last]!)}
        r="2"
        className={
          tone === 'danger'
            ? 'fill-status-danger'
            : tone === 'muted'
              ? 'fill-text-tertiary'
              : 'fill-brand'
        }
      />
    </svg>
  );
}

/** Bars + a dashed "expected" line (Pool Dice roll distribution, 20 bins). */
export function Histogram({
  bins,
  expected,
  label,
  className,
}: {
  bins: readonly { from: string; to: string; count: number }[];
  expected: string;
  label: string;
  className?: string;
}) {
  const max = Math.max(...bins.map((b) => b.count), Math.ceil(num(expected) * 1.2), 1);
  const exp = num(expected);
  return (
    <figure className={cn('relative flex flex-col gap-2', className)}>
      <div
        role="img"
        aria-label={label}
        className="relative flex h-[200px] items-end gap-1 border-b border-l border-border-default px-1 pt-3"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 border-t border-dashed border-text-tertiary"
          style={{ bottom: `${(exp / max) * 100}%` }}
        />
        {bins.map((b) => (
          <div key={b.from} className="group relative flex h-full flex-1 items-end">
            <div
              title={`${b.from} – ${b.to}: ${b.count}`}
              className="w-full rounded-t-xs bg-brand"
              style={{ height: `${(b.count / max) * 100}%` }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden className="flex justify-between text-caption text-text-tertiary">
        <span>0.00</span>
        <span>25.00</span>
        <span>50.00</span>
        <span>75.00</span>
        <span>99.99</span>
      </div>
      <figcaption className="sr-only">{label}</figcaption>
      {/* The chart is a picture (role=img): its 20 bin counts live here as a table for screen readers and keyboard users. */}
      {/* the clipped wrapper matters: a bare `.sr-only` table is as wide as its content and widens the page (verify2 truth#16 gotcha) */}
      <div className="sr-only">
      <table data-testid="histogram-table">
        <caption>{label} — one row per bin</caption>
        <thead>
          <tr>
            <th scope="col">From</th>
            <th scope="col">To</th>
            <th scope="col">Rolls</th>
          </tr>
        </thead>
        <tbody>
          {bins.map((b) => (
            <tr key={b.from}>
              <td>{b.from}</td>
              <td>{b.to}</td>
              <td>{b.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </figure>
  );
}

/** The public multiplier curve m(t) of the live round up to NOW (it reveals nothing about where the round will crash). */
export function MultiplierCurve({
  points,
  maxSeconds,
  cap,
  label,
}: {
  points: readonly { t: number; m: string }[];
  maxSeconds: number;
  cap: string;
  label: string;
}) {
  const w = 640;
  const h = 260;
  const padL = 44;
  const padB = 24;
  const padT = 10;
  const padR = 14;
  const last = points.at(-1);
  const top = Math.max(2, Math.ceil(num(last?.m ?? '1') * 1.25 * 2) / 2);
  const x = (t: number) => padL + (t / maxSeconds) * (w - padL - padR);
  const y = (m: number) => h - padB - ((m - 1) / (top - 1)) * (h - padB - padT);
  const d = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.t).toFixed(1)} ${y(num(p.m)).toFixed(1)}`)
    .join(' ');
  const yTicks = Array.from({ length: Math.floor((top - 1) / 0.5) + 1 }, (_, i) => 1 + i * 0.5);
  const xTicks = Array.from({ length: Math.floor(maxSeconds / 2) + 1 }, (_, i) => i * 2);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${w} ${h}`} className="block h-auto w-full">
      {yTicks.map((v) => (
        <g key={v}>
          <line
            x1={padL}
            x2={w - padR}
            y1={y(v)}
            y2={y(v)}
            className="stroke-border-subtle"
            strokeWidth="1"
          />
          <text
            x={padL - 6}
            y={y(v) + 4}
            textAnchor="end"
            className="fill-text-tertiary text-[10px]"
          >
            {v.toFixed(2)}×
          </text>
        </g>
      ))}
      {xTicks.map((v) => (
        <text
          key={v}
          x={x(v)}
          y={h - 6}
          textAnchor="middle"
          className="fill-text-tertiary text-[10px]"
        >
          {v} s
        </text>
      ))}
      {d ? (
        <path d={d} fill="none" strokeWidth="2.5" strokeLinecap="round" className="stroke-brand" />
      ) : null}
      {last ? <circle cx={x(last.t)} cy={y(num(last.m))} r="5" className="fill-brand" /> : null}
      <title>{`${label} (cap ${cap}×)`}</title>
    </svg>
  );
}
