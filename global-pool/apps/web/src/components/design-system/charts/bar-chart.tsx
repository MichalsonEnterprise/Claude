'use client';

import * as React from 'react';

import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';

import {
  axisTick,
  chartMoney,
  cssVar,
  denseAggregate,
  moveFocusIndex,
  niceMax,
  niceTicks,
  stackSegments,
  stackTotal,
} from './chart-data';
import { ChartTooltip } from './chart-parts';

/**
 * Chart/Bar (Vertical · Stacked · Pattern). HTML/CSS columns instead of an SVG so labels stay real text and the chart
 * is responsive without measuring: bars start at zero (never truncated), ≤ 24 px thick, 4 px rounded data end, 2 px
 * surface gap between stacked segments, 1 px solid recessive grid, one format per axis, the latest value labelled.
 * Hover / focus shows the tooltip; ← / → move bar to bar, Esc closes. Pattern mode adds 45° / 135° / cross hatching for
 * series 2+ (accessibility setting, print, forced colours) so colour is never the only signal.
 */

export interface BarSeries {
  key: string;
  label: string;
  /** Token name, e.g. `chart-series-1`. */
  token: string;
}

export interface BarDatum {
  key: string;
  /** X-axis label ("14 Nov"). */
  label: string;
  /** Tooltip header in the long date format ("23 Nov 2026 · Round #1,244"). */
  header: string;
  parts: readonly { key: string; value: string }[];
  /**
   * In-place annotation of a bucket that needs one ("Stakes refunded · fee kept"): printed above the bar, repeated as a Status
   * row in the tooltip and as a Status column in the table view. A bucket is labelled, never shown as a bare zero.
   */
  note?: string;
  /** Token override of the single series (tonal companion for an accruing / open bucket). */
  token?: string;
  /** Label printed above the bar (the latest value). */
  endLabel?: string;
}

const HATCH = [
  null,
  'repeating-linear-gradient(45deg, color-mix(in srgb, var(--gp-ink-950) 55%, transparent) 0 2px, transparent 2px 6px)',
  'repeating-linear-gradient(135deg, color-mix(in srgb, var(--gp-ink-950) 55%, transparent) 0 2px, transparent 2px 6px)',
  'repeating-linear-gradient(45deg, color-mix(in srgb, var(--gp-ink-950) 55%, transparent) 0 2px, transparent 2px 6px), repeating-linear-gradient(135deg, color-mix(in srgb, var(--gp-ink-950) 55%, transparent) 0 2px, transparent 2px 6px)',
] as const;

export function BarChart({
  data,
  series,
  mode = 'vertical',
  pattern = false,
  ariaLabel,
  unit = 'USDT',
  height = 220,
  xLabelEvery = 2,
  hiddenSeries = [],
  highlightSeries = null,
  initialActive = null,
  className,
}: {
  data: readonly BarDatum[];
  series: readonly BarSeries[];
  mode?: 'vertical' | 'stacked';
  pattern?: boolean;
  ariaLabel: string;
  unit?: string;
  height?: number;
  xLabelEvery?: number;
  /** Series switched off in the legend (their segments disappear; the others keep their hue). */
  hiddenSeries?: readonly string[];
  /** Legend hover: every other series dims. */
  highlightSeries?: string | null;
  /** Bar whose tooltip is open on first render (used by tests that read the tooltip rows from static markup). */
  initialActive?: number | null;
  className?: string;
}) {
  const [active, setActive] = React.useState<number | null>(initialActive);
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const visible = series.filter((s) => !hiddenSeries.includes(s.key));
  const rows = data.map((d) => ({
    ...d,
    shown: d.parts.filter((p) => visible.some((s) => s.key === p.key)),
  }));
  // number-ok: bar-height geometry only (the printed totals stay decimal strings)
  const totals = rows.map((r) => Number(stackTotal(r.shown)));
  const axisMax = niceMax(Math.max(0, ...totals) * 1.04);
  const ticks = niceTicks(axisMax, 4);
  const last = data.length - 1;

  const onKey = (e: React.KeyboardEvent, i: number) => {
    const next = moveFocusIndex(i, e.key, data.length);
    if (next === null) return;
    e.preventDefault();
    if (next === 'close') return setActive(null);
    setActive(next);
    refs.current[next]?.focus();
  };

  const colorOf = (key: string, d: BarDatum) => {
    const idx = series.findIndex((s) => s.key === key);
    return { token: d.token && mode === 'vertical' ? d.token : (series[idx]?.token ?? 'chart-other'), idx };
  };

  const activeRow = active === null ? null : rows[active];
  const leftPct = active === null ? 0 : ((active + 0.5) / data.length) * 100;

  return (
    <div className={cn('flex min-w-0 flex-col gap-2', className)} data-slot="bar-chart" data-mode={mode}>
      <div className="flex" style={{ height }}>
        <div aria-hidden className="relative w-11 shrink-0">
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute right-2 translate-y-1/2 text-caption tabular-nums text-text-tertiary"
              style={{ bottom: `${(t / axisMax) * 100}%` }}
            >
              {axisTick(t)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          {ticks.map((t) => (
            <div
              key={t}
              aria-hidden
              className="absolute inset-x-0 border-t"
              style={{
                bottom: `${(t / axisMax) * 100}%`,
                borderColor: cssVar(t === 0 ? 'chart-baseline' : 'chart-grid'),
              }}
            />
          ))}
          <div role="group" aria-label={ariaLabel} className="absolute inset-0 flex">
            {rows.map((r, i) => {
              const segs = stackSegments(r.shown, axisMax);
              const top = segs.length ? segs[segs.length - 1]!.to * 100 : 0;
              return (
                <button
                  key={r.key}
                  ref={(el) => {
                    refs.current[i] = el;
                  }}
                  type="button"
                  tabIndex={i === (active ?? 0) ? 0 : -1}
                  aria-label={`${r.header}: ${
                    mode === 'stacked'
                      ? `${denseAggregate(stackTotal(r.shown), unit)} total`
                      : chartMoney(stackTotal(r.shown), unit)
                  }${r.note ? ` — ${r.note}` : ''}`}
                  onPointerEnter={() => setActive(i)}
                  onPointerLeave={() => setActive((a) => (a === i ? null : a))}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive((a) => (a === i ? null : a))}
                  onKeyDown={(e) => onKey(e, i)}
                  className="group/bar relative flex h-full min-w-0 flex-1 items-end justify-center rounded-xs focus-visible:outline-2 focus-visible:outline-border-focus max-tablet:min-w-0"
                >
                  <span className="flex w-full max-w-6 flex-col-reverse gap-[2px]" style={{ height: '100%', justifyContent: 'flex-start' }}>
                    {segs.map((s, k) => {
                      const { token, idx } = colorOf(s.key, r);
                      const dim = highlightSeries !== null && highlightSeries !== s.key;
                      const isTop = k === segs.length - 1;
                      return (
                        <span
                          key={s.key}
                          data-segment={s.key}
                          className={cn(
                            'block w-full',
                            isTop && 'rounded-t-xs',
                            active === i && 'brightness-110',
                            dim && 'opacity-30',
                          )}
                          style={{
                            height: `calc(${(s.to - s.from) * 100}% - ${segs.length > 1 ? 2 : 0}px)`,
                            backgroundColor: cssVar(token),
                            backgroundImage: pattern ? (HATCH[Math.min(idx, 3)] ?? undefined) : undefined,
                          }}
                        />
                      );
                    })}
                  </span>
                  {r.endLabel && i === last && (
                    <span
                      aria-hidden
                      className="absolute right-0 left-0 -translate-y-1 text-center text-caption tabular-nums text-text-primary"
                      style={{ bottom: `${top}%` }}
                    >
                      {r.endLabel}
                    </span>
                  )}
                  {r.note && (
                    <span
                      aria-hidden
                      data-part="bar-note"
                      className="absolute left-1/2 -translate-x-1/2 rotate-180 text-caption whitespace-nowrap text-text-tertiary [writing-mode:vertical-rl]"
                      style={{ bottom: `calc(${top}% + 6px)` }}
                    >
                      {r.note}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {activeRow && (
            <ChartTooltip
              type={mode === 'stacked' ? 'multi' : 'single'}
              header={activeRow.header}
              rows={[
                ...activeRow.shown.map((p) => ({
                  key: p.key,
                  name: series.find((s) => s.key === p.key)?.label ?? p.key,
                  value: mode === 'stacked' ? denseAggregate(p.value, unit) : chartMoney(p.value, unit),
                  token: colorOf(p.key, activeRow).token,
                  shape: 'rect' as const,
                })),
                ...(activeRow.note ? [{ key: 'note', name: 'Status', value: activeRow.note }] : []),
              ]}
              total={
                mode === 'stacked'
                  ? { name: 'Total', value: denseAggregate(stackTotal(activeRow.shown), unit) }
                  : undefined
              }
              className={cn(
                'absolute top-0 z-10',
                leftPct < 28 ? 'left-0' : leftPct > 72 ? 'right-0' : '-translate-x-1/2',
              )}
              style={leftPct >= 28 && leftPct <= 72 ? { left: `${leftPct}%` } : undefined}
            />
          )}
        </div>
      </div>
      <div aria-hidden className="flex pl-11">
        {data.map((d, i) => (
          <span key={d.key} className="min-w-0 flex-1 text-center text-caption tabular-nums text-text-tertiary">
            {i % xLabelEvery === 0 || (i === last && last % xLabelEvery >= 2) ? d.label : ''}
          </span>
        ))}
      </div>
    </div>
  );
}

/** "View as table": the same data with Table/* (header per series, a Total column for stacked bars). */
export function BarChartTable({
  data,
  series,
  mode = 'vertical',
  unit = 'USDT',
  caption,
}: {
  data: readonly BarDatum[];
  series: readonly BarSeries[];
  mode?: 'vertical' | 'stacked';
  unit?: string;
  caption: string;
}) {
  const hasNotes = data.some((d) => d.note);
  return (
    <TableContainer className="max-h-72 overflow-y-auto">
      <Table density="compact">
        <caption className="sr-only">{caption}</caption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Period</TableHead>
            {series.map((s) => (
              <TableHead key={s.key} align="right">
                {s.label}
              </TableHead>
            ))}
            {mode === 'stacked' && <TableHead align="right">Total</TableHead>}
            {hasNotes && <TableHead>Status</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.map((d) => (
            <TableRow key={d.key}>
              <TableCell className="text-text-secondary">{d.header}</TableCell>
              {series.map((s) => {
                const p = d.parts.find((x) => x.key === s.key);
                return (
                  <TableCell key={s.key} align="right">
                    {p ? chartMoney(p.value, unit) : '—'}
                  </TableCell>
                );
              })}
              {mode === 'stacked' && <TableCell align="right">{chartMoney(stackTotal(d.parts), unit)}</TableCell>}
              {hasNotes && <TableCell className="text-text-secondary">{d.note ?? '—'}</TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
