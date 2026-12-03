'use client';

import { MoneyDecimal } from '@gp/shared/money';
import { Check, CircleAlert, CircleCheck, CircleX, TriangleAlert } from 'lucide-react';
import * as React from 'react';

import { cn } from '@/lib/utils';

import {
  arcPath,
  chartMoney,
  cssVar,
  donutAngles,
  GAUGE_VIEWBOX,
  gaugeFraction,
  gaugeGeometry,
  moveFocusIndex,
  pocketColour,
  ringDash,
  sharePercents,
  spinShares,
  sumMoney,
  type PocketColour,
} from './chart-data';
import { ChartLegend } from './chart-parts';

/** CMP-11 circular + strip charts: Donut, Gauge, Progress Ring, Heat Strip, Round Timeline. */

// ── Donut ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface DonutPart {
  key: string;
  label: string;
  value: string;
  /** `chart-prize-1` … (ordinal ramp for ranked prizes) or a series token. */
  token: string;
}

/**
 * Chart/Donut (Default · Hover). ≤ 4 parts, 24 px ring, 2 px gaps, the centre reads the total and swaps to the hovered /
 * focused part; the legend beside it carries the exact values (the ring is a picture, the legend and the table are
 * the data). Ranked prizes use the ordinal ramp chart/prize-1 → 4, lightest = most emphasis.
 */
export function DonutChart({
  parts,
  totalLabel,
  unit = 'USDT',
  centreCaption,
  ariaLabel,
  className,
}: {
  parts: readonly DonutPart[];
  totalLabel: string;
  unit?: string;
  centreCaption: string;
  ariaLabel: string;
  className?: string;
}) {
  const [active, setActive] = React.useState<number | null>(null);
  // the centre total and every share come from the EXACT decimal sum (0.10 + 0.70 = 0.80, never 0.7999…)
  const sum = sumMoney(parts.map((p) => p.value));
  const angles = donutAngles(parts.map((p) => p.value));
  // the labels of one chart add up to 100% (largest remainder), never 13% + 88%
  const shares = sharePercents(parts.map((p) => p.value));
  const gap = 1.6; // degrees per side ≈ 2 px at r = 88
  const view = active === null ? null : parts[active];
  const viewShare = active === null ? '' : shares[active]!;

  return (
    <div className={cn('flex flex-col gap-4 tablet:flex-row tablet:items-center tablet:gap-8', className)} data-slot="donut-chart">
      <div className="relative mx-auto size-[200px] shrink-0 tablet:mx-0">
        <svg viewBox="0 0 200 200" role="img" aria-label={ariaLabel} className="size-full -rotate-0">
          <circle cx="100" cy="100" r="88" fill="none" strokeWidth="24" style={{ stroke: cssVar('chart-grid') }} />
          {parts.map((p, i) => {
            const a = angles[i]!;
            const dim = active !== null && active !== i;
            return (
              <path
                key={p.key}
                d={arcPath(100, 100, 88, a.start + gap, Math.max(a.start + gap, a.end - gap))}
                fill="none"
                strokeWidth={active === i ? 28 : 24}
                style={{ stroke: cssVar(p.token), opacity: dim ? 0.35 : 1, transition: 'stroke-width 150ms var(--ease-standard), opacity 150ms var(--ease-standard)' }}
                onPointerEnter={() => setActive(i)}
                onPointerLeave={() => setActive(null)}
              />
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <p className="text-number-m text-text-primary">
            {chartMoney(view ? view.value : sum, '').trim()}
          </p>
          <p className="max-w-[120px] text-caption text-text-tertiary">
            {view ? `${view.label} · ${viewShare}` : `${unit} ${centreCaption}`}
          </p>
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <ChartLegend
          layout="vertical"
          label={totalLabel}
          items={parts.map((p, i) => ({
            key: p.key,
            label: `${p.label} · ${shares[i]!}`,
            token: p.token,
            value: chartMoney(p.value, '').trim(),
          }))}
          onToggle={undefined}
        />
        {/* keyboard / screen-reader access to the same swap: the focusable rows below mirror the ring */}
        <ul aria-label={`${totalLabel} — focus a prize to read it in the ring`} className="mt-2 flex flex-wrap items-center gap-1">
          <li aria-hidden className="pr-1 text-caption text-text-tertiary">Read in the ring:</li>
          {parts.map((p, i) => (
            <li key={p.key}>
              <button
                type="button"
                aria-pressed={active === i}
                onClick={() => setActive((a) => (a === i ? null : i))}
                onKeyDown={(e) => {
                  const next = moveFocusIndex(i, e.key, parts.length);
                  if (next === 'close') setActive(null);
                }}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                className="min-h-7 rounded-xs px-2 text-caption text-text-tertiary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-border-focus max-tablet:min-h-11"
              >
                {p.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ── Gauge ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type GaugeStatus = 'operational' | 'degraded' | 'outage';

const GAUGE: Record<GaugeStatus, { token: string; label: string; icon: React.ElementType; chip: string }> = {
  operational: { token: 'status-success', label: 'Operational', icon: CircleCheck, chip: 'bg-status-success-tint text-text-success' },
  degraded: { token: 'status-warning', label: 'Degraded', icon: TriangleAlert, chip: 'bg-status-warning-tint text-text-warning' },
  outage: { token: 'status-danger', label: 'Outage', icon: CircleX, chip: 'bg-status-danger-tint text-text-danger' },
};

/**
 * Chart/Gauge (Operational · Degraded · Outage). A ZOOMED scale (98.00 – 100 %) labelled at both ends so a 0.3 point
 * difference is readable; the SLO is a tick with a text label; status = reserved status colour + icon + word.
 */
export function Gauge({
  value,
  status,
  min = '98',
  max = '100',
  slo = '99.90',
  caption,
  className,
}: {
  value: string;
  status: GaugeStatus;
  min?: string;
  max?: string;
  slo?: string;
  caption?: string;
  className?: string;
}) {
  const g = GAUGE[status];
  const Icon = g.icon;
  const f = gaugeFraction(value, min, max);
  const sloF = gaugeFraction(slo, min, max);
  const geo = gaugeGeometry(f, sloF);
  const { w, h, stroke } = GAUGE_VIEWBOX;
  // number-ok: ARIA wants numbers; these are percent-scale positions, not amounts
  const aria = { min: Number(min), max: Number(max), now: Number(value) };
  return (
    <div className={cn('flex w-full max-w-[360px] flex-col items-center gap-2', className)} data-slot="gauge" data-status={status}>
      <div
        role="meter"
        aria-label={`Uptime ${value} percent, ${g.label}`}
        aria-valuemin={aria.min}
        aria-valuemax={aria.max}
        aria-valuenow={aria.now}
        aria-valuetext={`${value}% — ${g.label} (SLO ${slo}%)`}
        className="relative w-full"
      >
        <svg viewBox={`0 0 ${w} ${h}`} className="block w-full" aria-hidden>
          <path data-part="track" d={geo.track} fill="none" strokeWidth={stroke} strokeLinecap="round" style={{ stroke: cssVar('chart-grid') }} />
          {geo.value && (
            <path
              data-part="value"
              d={geo.value}
              fill="none"
              strokeWidth={stroke}
              strokeLinecap="round"
              style={{ stroke: `var(--gp-${g.token})` }}
            />
          )}
          <line data-part="slo-tick" x1={geo.tick.x1} y1={geo.tick.y1} x2={geo.tick.x2} y2={geo.tick.y2} strokeWidth="2" style={{ stroke: 'var(--gp-text-primary)' }} />
        </svg>
        {/* The SLO label is HTML (Caption, 12 px at every card width) laid over the SVG: SVG text scaled with the card and fell
            to 8.3 px at 768. It sits INSIDE the ring: outside it, near the right end of the scale, it left the viewBox and was clipped. */}
        <span
          aria-hidden
          data-part="slo-label"
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-caption text-text-secondary"
          style={{ left: `${(geo.label.x / w) * 100}%`, top: `${(geo.label.y / h) * 100}%` }}
        >
          SLO
        </span>
        <div className="absolute inset-x-0 bottom-3 flex flex-col items-center gap-1">
          <p className="text-number-l text-text-primary">
            {value}
            <span className="text-label-m text-text-secondary">%</span>
          </p>
          <span className={cn('inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-label-s', g.chip)}>
            <Icon aria-hidden className="size-3.5" />
            {g.label}
          </span>
        </div>
      </div>
      <div className="flex w-full justify-between px-1 text-caption tabular-nums text-text-tertiary" aria-hidden>
        <span>{new MoneyDecimal(min).toFixed(2)}%</span>
        <span>{new MoneyDecimal(max).toFixed(2)}%</span>
      </div>
      {caption && <p className="text-caption text-text-tertiary">{caption}</p>}
    </div>
  );
}

// ── Progress ring ──────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Chart/Progress Ring (VIP · KYC × 25 / 50 / 75 / 100). 72 px ring, 6 px stroke, round caps, track = tint of the fill.
 * The centre prints the percentage (100 = a check). ALWAYS place a label + the exact figures beside it — the ring is
 * never the only carrier of the value. The arc is driven by the real value (`percent`), not by the four snapshots.
 */
export function ProgressRing({
  percent,
  type = 'kyc',
  label,
  className,
}: {
  percent: number;
  type?: 'vip' | 'kyc';
  label: string;
  className?: string;
}) {
  const r = 31;
  const { circumference, dash } = ringDash(percent, r);
  const done = percent >= 100;
  const token = type === 'vip' ? 'accent-gold' : 'brand-primary';
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(Math.min(100, Math.max(0, percent)))}
      className={cn('relative inline-flex size-[72px] shrink-0 items-center justify-center', className)}
      data-slot="progress-ring"
      data-type={type}
    >
      <svg viewBox="0 0 72 72" className="size-full -rotate-90" aria-hidden>
        <circle cx="36" cy="36" r={r} fill="none" strokeWidth="6" style={{ stroke: `color-mix(in srgb, var(--gp-${token}) 22%, transparent)` }} />
        <circle
          cx="36"
          cy="36"
          r={r}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circumference}`}
          style={{ stroke: `var(--gp-${token})` }}
        />
      </svg>
      <span className="absolute text-label-m tabular-nums text-text-primary">
        {done ? <Check aria-hidden className="size-6 text-icon-brand" /> : `${Math.round(percent)}%`}
      </span>
    </div>
  );
}

// ── Heat strip ─────────────────────────────────────────────────────────────────────────────────────────────────

const POCKET_STYLE: Record<PocketColour, string> = {
  red: 'bg-status-danger-strong text-text-on-danger',
  black: 'bg-ink-950 text-text-primary',
  green: 'bg-status-success text-text-on-primary',
};

/**
 * Chart/Heat Strip (Strip · Grid × Default · Hover): the last results as numbered cells (colour AND number — roulette
 * red / black / green share Game/Roulette Cell tokens), newest first with a focus outline, a share bar with counts and
 * the MANDATORY independence footnote (each spin is independent — past results never change the odds).
 */
export function HeatStrip({
  spins,
  layout = 'strip',
  ariaLabel,
  className,
}: {
  spins: readonly number[];
  layout?: 'strip' | 'grid';
  ariaLabel: string;
  className?: string;
}) {
  const shares = spinShares(spins);
  const total = String(spins.length);
  return (
    <div className={cn('flex min-w-0 flex-col gap-3', className)} data-slot="heat-strip" data-layout={layout}>
      <ol
        aria-label={ariaLabel}
        className={cn('grid gap-1', layout === 'grid' ? 'grid-cols-10' : 'grid-cols-[repeat(auto-fill,minmax(30px,1fr))]')}
      >
        {spins.map((n, i) => (
          <li
            key={i}
            className={cn(
              'flex h-7 min-w-0 items-center justify-center rounded-xs text-caption font-semibold tabular-nums',
              POCKET_STYLE[pocketColour(n)],
              i === 0 && 'outline-2 outline-border-focus',
            )}
          >
            <span className="sr-only">{`${pocketColour(n)} `}</span>
            {n}
          </li>
        ))}
      </ol>
      <div
        role="img"
        aria-label={`Red ${shares.red.count}, black ${shares.black.count}, zero ${shares.green.count} of ${total} spins`}
        className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full"
      >
        <span className="bg-status-danger-strong" style={{ flexGrow: shares.red.count }} />
        <span className="bg-ink-950" style={{ flexGrow: shares.black.count }} />
        <span className="bg-status-success" style={{ flexGrow: Math.max(shares.green.count, 0.001) }} />
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-label-s text-text-secondary">
        <li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full bg-status-danger-strong" />Red <b className="text-text-primary">{shares.red.count} · {shares.red.share}</b></li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full border border-border-strong bg-ink-950" />Black <b className="text-text-primary">{shares.black.count} · {shares.black.share}</b></li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full bg-status-success" />Zero <b className="text-text-primary">{shares.green.count} · {shares.green.share}</b></li>
      </ul>
      <p className="flex items-start gap-2 text-caption text-text-tertiary">
        <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        Each spin is independent — past results never change the odds. Expected share: red 48.6%, black 48.6%, zero 2.7%
        (house edge 2.70%).
      </p>
    </div>
  );
}

// ── Round timeline ─────────────────────────────────────────────────────────────────────────────────────────────

export type TimelineStatus = 'open' | 'drawing' | 'settled' | 'cancelled';

export interface TimelineStep {
  key: string;
  title: string;
  time: string;
  detail?: string;
}

/** The five steps of a Global Pool round (Figma Chart/Timeline). */
export const ROUND_STEPS: readonly TimelineStep[] = [
  { key: 'opened', title: 'Round opened', time: '08:00:00 UTC' },
  { key: 'closed', title: 'Entries closed', time: '20:00:00 UTC', detail: '18,640 entries · 3,412 players' },
  { key: 'vrf-req', title: 'VRF requested', time: '20:00:04 UTC', detail: '0x9f2c…e71a' },
  { key: 'vrf-ok', title: 'VRF fulfilled', time: '20:00:41 UTC', detail: '3 confirmations' },
  { key: 'settled', title: 'Settled', time: '20:02:10 UTC', detail: 'Prizes credited' },
];

/** How many steps are complete for a status (the next one is "current"). */
export const STEPS_DONE: Record<Exclude<TimelineStatus, 'cancelled'>, number> = { open: 1, drawing: 3, settled: 5 };

/**
 * Chart/Timeline (Open · Drawing · Settled · Cancelled): 5 equal steps on a line; done = check, current = ring, upcoming
 * = muted. Every step names its UTC time; times of steps that have not happened are NOT printed as if they had (they show
 * "pending"). A cancelled round stops at the cancellation and says what happens to funds (refund), never a zero.
 */
export function RoundTimeline({
  status,
  steps = ROUND_STEPS,
  cancelledAt,
  cancelledNote,
  className,
}: {
  status: TimelineStatus;
  steps?: readonly TimelineStep[];
  cancelledAt?: string;
  cancelledNote?: string;
  className?: string;
}) {
  const done = status === 'cancelled' ? 2 : STEPS_DONE[status];
  const shown: TimelineStep[] =
    status === 'cancelled'
      ? [...steps.slice(0, 2), { key: 'cancelled', title: 'Cancelled', time: cancelledAt ?? '', detail: cancelledNote }]
      : [...steps];
  return (
    <ol
      className={cn('grid gap-4 tablet:auto-cols-fr tablet:grid-flow-col tablet:gap-0', className)}
      data-slot="round-timeline"
      data-status={status}
    >
      {shown.map((s, i) => {
        const cancelled = s.key === 'cancelled';
        const complete = i < done && !cancelled;
        const current = i === done && status !== 'settled' && !cancelled;
        const last = i === shown.length - 1;
        // the line AFTER a step is solid once the next step has been reached
        const reached = i + 1 < done || (cancelled ? false : i + 1 === done);
        return (
          <li
            key={s.key}
            className="relative flex gap-3 tablet:flex-col tablet:items-center tablet:gap-2 tablet:text-center"
            aria-current={current ? 'step' : undefined}
          >
            {!last && (
              <span
                aria-hidden
                className={cn(
                  'absolute top-8 bottom-[-16px] left-[15px] w-0.5 tablet:top-[15px] tablet:bottom-auto tablet:left-1/2 tablet:h-0.5 tablet:w-full',
                  reached || (status === 'cancelled' && i === 1)
                    ? status === 'cancelled' && i === 1
                      ? 'bg-status-danger'
                      : 'bg-status-success'
                    : 'bg-border-default',
                )}
              />
            )}
            <span
              className={cn(
                'relative z-[1] flex size-8 shrink-0 items-center justify-center rounded-full border-2 bg-surface-default',
                complete && 'border-status-success text-text-success',
                current && 'border-brand text-text-brand',
                cancelled && 'border-status-danger text-text-danger',
                !complete && !current && !cancelled && 'border-border-default text-text-disabled',
              )}
            >
              {cancelled ? (
                <CircleX aria-hidden className="size-4" />
              ) : complete ? (
                <Check aria-hidden className="size-4" />
              ) : (
                <span aria-hidden className="size-2 rounded-full bg-current" />
              )}
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <p className="text-label-m text-text-primary">{s.title}</p>
              <p className="text-caption tabular-nums text-text-tertiary">
                {complete || cancelled ? s.time : current ? 'in progress' : 'pending'}
              </p>
              {(complete || cancelled) && s.detail && (
                <p className="font-mono text-mono-s text-text-tertiary">{s.detail}</p>
              )}
              <span className="sr-only">
                {complete ? 'done' : cancelled ? 'cancelled' : current ? 'current step' : 'upcoming'}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
