'use client';

import { Minus, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

import { cssVar, type DeltaView } from './chart-data';

/**
 * CMP-11 shared chart parts: the card skeleton of DS-08 "Anatomy" (title + subtitle, DEMO badge, headline + delta +
 * Live, legend slot, footnote), delta chip, legend (Chart/Legend + Chart/Legend Item), tooltip (Chart/Tooltip) and the
 * five chart states (default · hover · loading · empty · error). Tokens only — series colours are CSS variables.
 */

// ── Delta chip ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Signed delta with icon + colour — never colour alone (the sign and the named period are printed). */
export function DeltaChip({ delta, className }: { delta: DeltaView; className?: string }) {
  const Icon = delta.direction === 'up' ? TrendingUp : delta.direction === 'down' ? TrendingDown : Minus;
  return (
    <span
      data-direction={delta.direction}
      className={cn(
        'inline-flex h-5 items-center gap-1 rounded-full px-2 text-label-s',
        delta.direction === 'up' && 'bg-status-success-tint text-text-success',
        delta.direction === 'down' && 'bg-status-danger-tint text-text-danger',
        delta.direction === 'flat' && 'bg-surface-pressed text-text-secondary',
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {delta.text}
    </span>
  );
}

// ── Chart card ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface ChartHeadline {
  value: string;
  unit?: string;
  delta?: DeltaView;
  /** Real-time series: shows the Live badge. */
  live?: boolean;
  /** Free caption beside the headline ("13 settled rounds + #1,248 accruing"). */
  note?: React.ReactNode;
}

/**
 * Every chart card has the same skeleton (DS-08 Anatomy 1 – 3): Label/L title + Caption subtitle naming the measure,
 * unit and range, Badge/DEMO S while the chart does not read live data, optional headline row, content, footnote.
 * `table` renders the same data with Table/* behind a "View as table" toggle (accessibility rule).
 */
export function ChartCard({
  title,
  subtitle,
  headline,
  legend,
  footnote,
  table,
  demo = true,
  className,
  children,
}: {
  title: string;
  subtitle?: React.ReactNode;
  headline?: ChartHeadline;
  legend?: React.ReactNode;
  footnote?: React.ReactNode;
  table?: React.ReactNode;
  demo?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const [asTable, setAsTable] = React.useState(false);
  const id = React.useId();
  return (
    <section
      aria-labelledby={`${id}-t`}
      data-slot="chart-card"
      className={cn(
        'flex min-w-0 flex-col gap-4 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5',
        className,
      )}
    >
      <header className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h3 id={`${id}-t`} className="text-label-l text-text-primary">
              {title}
            </h3>
            {subtitle && <p className="text-caption text-text-tertiary">{subtitle}</p>}
          </div>
          {demo && <DemoBadge size="s" />}
        </div>
        {headline && (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className="text-number-m text-text-primary">
              {headline.value}
              {headline.unit && (
                <span className="ml-1.5 text-label-m text-text-secondary">{headline.unit}</span>
              )}
            </p>
            {headline.delta && <DeltaChip delta={headline.delta} />}
            {headline.live && (
              <span className="inline-flex h-5 items-center gap-1.5 rounded-full bg-brand-tint px-2 text-[11px] font-semibold uppercase tracking-wide text-text-brand">
                <span aria-hidden className="size-1.5 animate-live-pulse rounded-full bg-current" />
                Live
              </span>
            )}
            {headline.note && <p className="text-caption text-text-tertiary">{headline.note}</p>}
          </div>
        )}
        {legend}
      </header>
      {table ? (
        <>
          <div hidden={asTable}>{children}</div>
          <div hidden={!asTable} data-testid="chart-table-view">
            {table}
          </div>
        </>
      ) : (
        children
      )}
      {(footnote || table) && (
        <footer className="flex flex-wrap items-start gap-x-4 gap-y-2 text-caption text-text-tertiary">
          {footnote && <p className="min-w-0 flex-1">{footnote}</p>}
          {table && (
            <Button
              size="s"
              variant="ghost"
              aria-pressed={asTable}
              onClick={() => setAsTable((v) => !v)}
              className="ml-auto"
            >
              {asTable ? 'View as chart' : 'View as table'}
            </Button>
          )}
        </footer>
      )}
    </section>
  );
}

// ── Legend ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface LegendEntry {
  key: string;
  label: string;
  /** Series token name (`chart-series-1`) — the colour key beside the label. */
  token: string;
  /** Right-aligned value (vertical legend with values). */
  value?: string;
  shape?: 'line' | 'rect' | 'dot';
}

function LegendKey({ token, shape = 'rect', off }: { token: string; shape?: 'line' | 'rect' | 'dot'; off?: boolean }) {
  const color = off ? 'var(--color-text-disabled)' : cssVar(token);
  return (
    <span
      aria-hidden
      className={cn(
        'shrink-0',
        shape === 'line' && 'h-0.5 w-3',
        shape === 'rect' && 'size-3 rounded-xs',
        shape === 'dot' && 'size-2.5 rounded-full',
      )}
      style={{ backgroundColor: color }}
    />
  );
}

/**
 * Chart/Legend + Chart/Legend Item (Key Line | Rect | Dot × Default | Hover | Focus | Off). A legend for ≥ 2 series;
 * labels use text tokens (identity comes from the key beside them, never from coloured text). Items are toggle buttons
 * (`aria-pressed`) with a visible 2 px focus outline; `off` series are struck through.
 */
export function ChartLegend({
  items,
  layout = 'horizontal',
  hidden = [],
  onToggle,
  onHover,
  className,
  label = 'Chart legend',
}: {
  items: readonly LegendEntry[];
  layout?: 'horizontal' | 'vertical';
  hidden?: readonly string[];
  onToggle?: (key: string) => void;
  onHover?: (key: string | null) => void;
  className?: string;
  label?: string;
}) {
  return (
    <ul
      aria-label={label}
      className={cn(
        'flex gap-x-4 gap-y-1',
        layout === 'horizontal' ? 'flex-wrap items-center' : 'flex-col',
        className,
      )}
    >
      {items.map((it) => {
        const off = hidden.includes(it.key);
        const body = (
          <>
            <LegendKey token={it.token} shape={it.shape} off={off} />
            <span className={cn('text-label-s', off ? 'text-text-disabled line-through' : 'text-text-secondary')}>
              {it.label}
            </span>
            {it.value !== undefined && (
              <span className="ml-auto pl-4 text-label-s tabular-nums text-text-primary">{it.value}</span>
            )}
          </>
        );
        return (
          <li key={it.key} className={cn(layout === 'vertical' && 'w-full')}>
            {onToggle ? (
              <button
                type="button"
                aria-pressed={!off}
                onClick={() => onToggle(it.key)}
                onPointerEnter={() => onHover?.(it.key)}
                onPointerLeave={() => onHover?.(null)}
                onFocus={() => onHover?.(it.key)}
                onBlur={() => onHover?.(null)}
                className="flex min-h-7 w-full items-center gap-2 rounded-xs px-1 text-left outline-none hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-border-focus max-tablet:min-h-11"
              >
                {body}
              </button>
            ) : (
              <span className="flex min-h-7 items-center gap-2 px-1">{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ── Tooltip ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface TooltipRow {
  key: string;
  name: string;
  value: string;
  token?: string;
  shape?: 'line' | 'rect' | 'dot';
}

/**
 * Chart/Tooltip (Single · Delta · Multi · Bin): surface/overlay, border/subtle, radius 10, padding 12, Elevation 3.
 * Value first (Label/M), name second (Caption), line keys; Badge/DEMO XS while the data is illustrative. The header
 * names the date / round in the format of the number-formatting table ("23 Nov 2026 · Round #1,244").
 */
export function ChartTooltip({
  type = 'single',
  header,
  rows,
  delta,
  total,
  demo = true,
  className,
  style,
}: {
  type?: 'single' | 'delta' | 'multi' | 'bin';
  header: string;
  rows: readonly TooltipRow[];
  delta?: DeltaView;
  total?: { name: string; value: string };
  demo?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      role="status"
      data-slot="chart-tooltip"
      data-type={type}
      style={style}
      className={cn(
        'pointer-events-none flex w-64 max-w-full flex-col gap-2 rounded-md border border-border-subtle bg-surface-overlay p-3 shadow-elevation-3',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-caption text-text-secondary">{header}</p>
        {demo && <DemoBadge size="xs" />}
      </div>
      {rows.map((r) => (
        <div key={r.key} className="flex items-center gap-2">
          {r.token && <LegendKey token={r.token} shape={r.shape ?? 'line'} />}
          <div className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
            <span className="text-caption text-text-tertiary">{r.name}</span>
            <span className="text-label-m tabular-nums text-text-primary">{r.value}</span>
          </div>
        </div>
      ))}
      {delta && <DeltaChip delta={delta} className="self-start" />}
      {total && (
        <div className="flex items-baseline justify-between gap-3 border-t border-border-subtle pt-2">
          <span className="text-caption text-text-tertiary">{total.name}</span>
          <span className="text-label-m tabular-nums text-text-primary">{total.value}</span>
        </div>
      )}
    </div>
  );
}

// ── Chart states ───────────────────────────────────────────────────────────────────────────────────────────────

export type ChartViewState = 'default' | 'loading' | 'refetch' | 'empty' | 'error';

/**
 * The same five states apply to every chart. First load (no data yet) = a Gradient/Skeleton block of the final chart
 * size; a refetch NEVER flashes a skeleton over existing data — the previous render stays at 40 % with an "Updating"
 * chip; empty explains why and when data appears; error says what happened, reassures, and offers Retry.
 */
export function ChartStateFrame({
  state,
  height = 220,
  updatingLabel = 'Updating',
  emptyTitle = 'No data in this range',
  emptyBody,
  errorWhat = 'this chart',
  onRetry,
  children,
}: {
  state: ChartViewState;
  height?: number;
  updatingLabel?: string;
  emptyTitle?: string;
  emptyBody?: React.ReactNode;
  errorWhat?: string;
  onRetry?: () => void;
  children: React.ReactNode;
}) {
  if (state === 'loading') {
    return (
      <div aria-busy="true" role="status" aria-label="Loading chart" style={{ height }}>
        <Skeleton className="size-full rounded-lg" />
      </div>
    );
  }
  if (state === 'empty') {
    return (
      <div style={{ minHeight: height }} className="flex items-center justify-center">
        <EmptyState type="no-data" title={emptyTitle} description={emptyBody} className="py-6" />
      </div>
    );
  }
  if (state === 'error') {
    return (
      <div style={{ minHeight: height }} className="flex items-center justify-center">
        <ErrorState
          error={new Error('chart-error')}
          what={errorWhat}
          note="Your balance, entries and rounds are not affected."
          onRetry={onRetry}
          className="py-6"
        />
      </div>
    );
  }
  return (
    <div className="relative">
      <div aria-busy={state === 'refetch'} className={cn('transition-opacity', state === 'refetch' && 'opacity-40')}>
        {children}
      </div>
      {state === 'refetch' && (
        <span
          role="status"
          className="absolute top-1/2 left-1/2 inline-flex h-6 -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-full border border-border-subtle bg-surface-overlay px-2.5 text-label-s text-text-secondary shadow-elevation-2"
        >
          <RefreshCw aria-hidden className="size-3 animate-spin motion-reduce:animate-none" />
          {updatingLabel}
        </span>
      )}
    </div>
  );
}
