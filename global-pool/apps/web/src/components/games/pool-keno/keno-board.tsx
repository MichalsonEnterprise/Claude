'use client';

import type { KenoRisk } from '@gp/shared/fair';
import { Check } from 'lucide-react';
import * as React from 'react';

import { DemoBadge } from '@/components/ui/demo-badge';
import { cn } from '@/lib/utils';

import {
  ALL_NUMBERS,
  CELL_WORD,
  DRAWN,
  MAX_PICKS,
  RISK_LABEL,
  cellState,
  fmtMult,
  kenoStats,
  moveFocus,
  type CellState,
} from './keno-math';

/** The draw on the board: the server's 10 numbers in draw order, and how many of them are shown so far. */
export interface DrawView {
  id: string;
  risk: KenoRisk;
  /** The player's picks the draw was settled against. */
  picks: number[];
  /** The 10 drawn numbers, in draw order (the first 10 of the shuffled 1…40). */
  drawn: number[];
  state: 'drawing' | 'landed';
}

const CELL: Record<CellState, string> = {
  plain: 'border-border-default bg-surface-raised text-text-primary hover:bg-surface-hover',
  picked: 'border-border-brand bg-brand-tint-subtle text-text-brand hover:bg-brand-tint',
  hit: 'border-brand bg-brand text-text-on-primary',
  drawn: 'border-border-strong bg-surface-default text-text-primary',
  miss: 'border-border-brand bg-brand-tint-subtle text-text-brand',
};

const CAPTION: Partial<Record<CellState, string>> = { hit: 'HIT', drawn: 'DRAWN', miss: 'NOT DRAWN' };

/**
 * The 1–40 number board (GM-07): tap to pick 1–10 numbers, then the 10 numbers the SERVER drew are revealed one by one in
 * draw order. A drawn number that was picked is a HIT (check + "HIT"), a drawn number that was not picked is "DRAWN", a
 * pick that never came up is "NOT DRAWN" once the whole draw is on the board — state is always words + icon, never colour
 * alone. The board decides nothing: it reveals a draw that was settled before it started. Keyboard: a roving tab stop,
 * arrows / Home / End move, Enter / Space picks or un-picks.
 */
export function KenoBoard({
  picks,
  draw,
  shown,
  columns,
  disabled,
  onToggle,
  className,
}: {
  picks: readonly number[];
  draw: DrawView | null;
  /** How many of `draw.drawn` are on the board (all of them once landed). */
  shown: number;
  columns: number;
  disabled?: boolean;
  onToggle: (n: number) => void;
  className?: string;
}) {
  const refs = React.useRef(new Map<number, HTMLButtonElement>());
  const [tab, setTab] = React.useState(() => (picks[0] ?? 1));
  const drawnShown = draw ? draw.drawn.slice(0, shown) : [];
  const complete = draw ? shown >= draw.drawn.length && draw.state === 'landed' : false;
  // while a draw is shown the numbers on the board are the picks it was settled against
  const shownPicks = draw ? draw.picks : picks;
  const full = picks.length >= MAX_PICKS;

  const focus = (n: number) => {
    setTab(n);
    refs.current.get(n)?.focus();
  };

  return (
    <div
      role="group"
      aria-label={`Keno numbers 1 to 40 — pick 1 to ${MAX_PICKS}, ${DRAWN} are drawn`}
      className={cn('grid gap-1.5 rounded-xl border border-border-subtle bg-bg-secondary p-2 tablet:gap-2.5 tablet:p-4', className)}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      data-testid="keno-board"
      data-state={draw ? (complete ? 'landed' : 'drawing') : 'picking'}
    >
      {ALL_NUMBERS.map((n) => {
        const state = cellState(n, shownPicks, drawnShown, complete);
        const caption = CAPTION[state];
        const picked = picks.includes(n);
        const refused = !draw && !picked && full;
        return (
          <button
            key={n}
            ref={(el) => {
              if (el) refs.current.set(n, el);
              else refs.current.delete(n);
            }}
            type="button"
            data-n={n}
            data-state={state}
            tabIndex={tab === n ? 0 : -1}
            disabled={disabled}
            aria-pressed={picked}
            aria-disabled={refused || undefined}
            aria-label={`Number ${n}, ${CELL_WORD[state]}`}
            onFocus={() => setTab(n)}
            onClick={() => onToggle(n)}
            onKeyDown={(e) => {
              // roving grid: arrows move by one / one row, Home / End jump to 1 / 40
              const next = moveFocus(n, e.key, columns);
              if (next !== n) {
                e.preventDefault();
                focus(next);
              }
            }}
            className={cn(
              'relative flex h-12 min-w-0 flex-col items-center justify-center rounded-md border text-body-m-strong tabular-nums shadow-[0_3px_0_0_var(--color-ink-900)] transition-colors focus-visible:outline-2 focus-visible:outline-border-focus disabled:cursor-default tablet:h-16 tablet:text-h5',
              CELL[state],
              refused && 'opacity-60',
              state === 'drawn' && 'text-text-primary',
            )}
          >
            <span className="inline-flex items-center gap-0.5">
              {state === 'hit' && <Check aria-hidden className="size-3.5 tablet:size-4" strokeWidth={3} />}
              {n}
            </span>
            {caption && (
              <span aria-hidden className="whitespace-nowrap text-[9px] font-semibold leading-none tablet:text-[10px] tablet:tracking-wide">
                {caption}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Legend under the board (GM-07): the five cell states. */
export function KenoLegend({ className }: { className?: string }) {
  const items: [CellState, string][] = [
    ['picked', 'Your pick'],
    ['hit', 'Drawn & picked — hit'],
    ['drawn', 'Drawn, not picked'],
    ['plain', 'Not picked'],
  ];
  return (
    <ul className={cn('flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-caption text-text-secondary', className)} aria-label="Board legend">
      {items.map(([s, label]) => (
        <li key={s} className="inline-flex items-center gap-2">
          <span aria-hidden className={cn('inline-block size-3.5 rounded-sm border', CELL[s])} />
          {label}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Payout for 6 picks · Classic risk": what each number of hits pays and how often it happens — the published table
 * with the exact hypergeometric chance under each multiplier. `hits` marks the row of the draw that has landed.
 */
export function KenoPayTable({
  risk,
  picks,
  hits,
  className,
}: {
  risk: KenoRisk;
  /** Number of picks on the board (0 = nothing picked yet). */
  picks: number;
  /** Hits of the LANDED draw (null before / while drawing). */
  hits: number | null;
  className?: string;
}) {
  const stats = React.useMemo(() => (picks >= 1 && picks <= MAX_PICKS ? kenoStats(risk, picks) : null), [risk, picks]);
  return (
    <section
      aria-labelledby="keno-paytable"
      className={cn('flex min-w-0 flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-3 tablet:p-4', className)}
      data-testid="keno-paytable"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id="keno-paytable" className="text-body-s-strong text-text-primary">
          {stats ? `Payout for ${picks} pick${picks === 1 ? '' : 's'} · ${RISK_LABEL[risk]} risk` : `Payout table · ${RISK_LABEL[risk]} risk`}
        </h2>
        <div className="flex items-center gap-2">
          <span className="hidden text-caption text-text-secondary tablet:inline">Chance per draw shown under each payout</span>
          <DemoBadge size="xs" />
        </div>
      </div>
      {stats ? (
        <ol className="grid grid-cols-4 gap-2 tablet:grid-cols-[repeat(auto-fit,minmax(104px,1fr))]">
          {stats.rows.map((r) => {
            const hit = hits === r.hits;
            return (
              <li
                key={r.hits}
                aria-current={hit ? 'true' : undefined}
                data-hits={r.hits}
                data-landed={hit ? 'true' : undefined}
                className={cn(
                  'flex min-w-0 flex-col items-center gap-0.5 rounded-md border px-1.5 py-2 text-center tabular-nums',
                  hit ? 'border-border-focus bg-brand-tint ring-1 ring-border-focus' : 'border-border-subtle bg-surface-default',
                )}
              >
                <span className="text-caption text-text-secondary">
                  {r.hits} hit{r.hits === 1 ? '' : 's'}
                </span>
                <strong className={cn('text-body-m-strong', r.zero ? 'text-text-tertiary' : 'text-text-primary')}>{fmtMult(r.multiplier)}</strong>
                <span className="text-caption text-text-tertiary">{r.chance}%</span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-body-s text-text-secondary">
          Pick 1–{MAX_PICKS} numbers to see what each number of hits pays and the exact chance of it.
        </p>
      )}
    </section>
  );
}
