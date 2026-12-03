'use client';

import { formatAmount } from '@gp/shared/money';
import { ChevronRight, MoveDownLeft, MoveUpRight } from 'lucide-react';
import * as React from 'react';

import { CardBack, CardSpot, PlayingCard } from '@/components/games/blackjack/cards';
import { cn } from '@/lib/utils';

import { runStrip, type CallRow } from './hilo-math';
import type { Call } from './hilo-math';
import type { HiloRoundView } from '@/lib/api/high-card';

/** The face-down deck: a fresh 52-card deck for every draw, so earlier cards never change the odds. */
export function DeckStack({ className }: { className?: string }) {
  return (
    <div className={cn('flex flex-col items-center gap-2', className)}>
      <div className="relative h-[128px] w-[100px]">
        <CardBack size="l" className="absolute top-0 left-0 opacity-70" />
        <CardBack size="l" className="absolute top-1 left-1.5 opacity-85" />
        <CardBack size="l" className="absolute top-2 left-3" />
      </div>
      <p className="text-center text-caption text-text-tertiary">
        Fresh 52-card deck
        <br />
        for every draw
      </p>
    </div>
  );
}

/**
 * One call (Higher or same / Lower or same): the call, what it pays, the chance and what the run would be worth if right.
 * Interactive (a button) where the call is made from the stage; plain information where the bet panel carries the buttons.
 * A call that cannot lose is not offered — it is shown dimmed with the reason.
 */
export function CallCard({
  row,
  interactive,
  disabled,
  state,
  onCall,
}: {
  row: CallRow;
  interactive: boolean;
  disabled: boolean;
  /** After a settled run: how this call went ('wrong' = the call that ended the run). */
  state?: 'wrong' | 'right' | null;
  onCall: (call: Call) => void;
}) {
  const Icon = row.call === 'higher_or_same' ? MoveUpRight : MoveDownLeft;
  const body = (
    <>
      <span className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-body-m-strong text-text-primary">
          <Icon aria-hidden className="size-4 shrink-0" />
          {row.label}
        </span>
        {row.offered && (
          <span className={cn('text-number-s tabular-nums', state === 'wrong' ? 'text-text-danger' : 'text-text-brand')}>
            {row.multiplier}×
          </span>
        )}
      </span>
      {row.offered ? (
        <span className="flex items-center justify-between gap-3 text-caption text-text-secondary">
          <span>Chance {row.chance}%</span>
          {state === 'wrong' ? (
            <span className="text-text-danger">Your call · wrong</span>
          ) : row.ifRight ? (
            <span>
              If right: {formatAmount(row.ifRight)} DEMO
            </span>
          ) : null}
        </span>
      ) : (
        <span className="text-caption text-text-tertiary">{row.note}</span>
      )}
    </>
  );
  const cls = cn(
    'flex w-full min-w-0 flex-col gap-1 rounded-lg border p-3 text-left',
    row.offered && state !== 'wrong' && 'border-border-brand bg-brand-tint-subtle',
    row.offered && state === 'wrong' && 'border-border-danger bg-status-danger-tint',
    !row.offered && 'border-border-subtle bg-surface-default opacity-70',
  );
  if (!interactive || !row.offered)
    return (
      <div className={cls} data-call={row.call} data-offered={row.offered}>
        {body}
      </div>
    );
  return (
    <button
      type="button"
      className={cn(
        cls,
        'min-h-[62px] transition-colors hover:bg-brand-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus disabled:pointer-events-none disabled:opacity-60',
      )}
      disabled={disabled}
      onClick={() => onCall(row.call)}
      data-call={row.call}
      data-offered="true"
      data-testid={`hilo-call-${row.call}`}
      aria-label={`${row.label}, chance ${row.chance} percent, pays ${row.multiplier} times`}
    >
      {body}
    </button>
  );
}

/**
 * "This run": the start card and every card the run showed, each with the call that led to it.
 *
 * Layout (fx26, runner#8). Below 768 an item is a column (card on top, its name and call under it, 88 px wide, the text wraps), so a short
 * run (the start card, a call or a skip, the "?" for the next card) fits a 390 px phone without scrolling and the first card is never cut
 * mid-word. A longer run scrolls inside the strip: it opens on the newest cards, with a fade at the cut edge, and the strip is a
 * keyboard stop (a focusable, named scroller) only while it overflows. From 768 the items are the old row (card, then text on one line).
 */
export function RunStrip({ round, open, className }: { round: Pick<HiloRoundView, 'start' | 'steps'> | null; open: boolean; className?: string }) {
  const cards = round ? runStrip(round) : [];
  const list = React.useRef<HTMLOListElement>(null);
  const [edge, setEdge] = React.useState({ overflow: false, start: false, end: false });
  const measure = React.useCallback(() => {
    const el = list.current;
    if (!el) return;
    const overflow = el.scrollWidth - el.clientWidth > 1;
    const next = { overflow, start: overflow && el.scrollLeft > 1, end: overflow && el.scrollLeft + el.clientWidth < el.scrollWidth - 1 };
    setEdge((p) => (p.overflow === next.overflow && p.start === next.start && p.end === next.end ? p : next));
  }, []);
  // A run that fits stays at scrollLeft 0 (the first card is fully visible); a longer one shows its newest cards.
  React.useEffect(() => {
    const el = list.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth > el.clientWidth + 1 ? el.scrollWidth : 0;
    measure();
  }, [cards.length, open, measure]);
  React.useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [cards.length, measure]);
  return (
    <div className={cn('flex min-w-0 flex-col gap-2 rounded-xl border border-border-subtle bg-surface-default p-3 tablet:flex-row tablet:items-center tablet:gap-3 tablet:p-4', className)} data-testid="hilo-run-strip">
      <p className="shrink-0 text-body-s-strong text-text-primary">This run</p>
      {cards.length ? (
        <div className="relative min-w-0 flex-1">
          <ol
            ref={list}
            onScroll={measure}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region must be focusable (WCAG 2.1.1); only while it overflows
            tabIndex={edge.overflow ? 0 : undefined}
            className="no-scrollbar flex min-w-0 items-start gap-1.5 overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-focus tablet:items-center tablet:gap-3"
            aria-label={edge.overflow ? 'Cards of this run, oldest first (scrolls sideways)' : 'Cards of this run, oldest first'}
            data-testid="hilo-run-list"
            data-overflow={edge.overflow || undefined}
          >
            {cards.map((c, i) => (
              <React.Fragment key={`${c.code}-${i}`}>
                {i > 0 && <ChevronRight aria-hidden className="mt-5 size-3 shrink-0 text-icon-muted tablet:mt-0 tablet:size-4" />}
                <li className="flex w-[88px] shrink-0 flex-col items-start gap-1.5 tablet:w-auto tablet:flex-row tablet:items-center tablet:gap-2" data-tone={c.tone}>
                  <span className="relative block h-[56px] w-[40px] shrink-0">
                    <PlayingCard code={c.code} size="s" className="absolute top-0 left-0 origin-top-left scale-[0.72]" />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="text-body-s-strong text-text-primary tablet:whitespace-nowrap">{c.title}</span>
                    <span
                      className={cn(
                        'text-caption tablet:whitespace-nowrap',
                        c.tone === 'win' && 'text-text-brand',
                        c.tone === 'lose' && 'text-text-danger',
                        (c.tone === 'start' || c.tone === 'skip') && 'text-text-tertiary',
                      )}
                    >
                      {c.caption}
                    </span>
                  </span>
                </li>
              </React.Fragment>
            ))}
            {open && (
              <>
                <ChevronRight aria-hidden className="mt-5 size-3 shrink-0 text-icon-muted tablet:mt-0 tablet:size-4" />
                <li className="shrink-0" aria-label="Next card, not drawn yet">
                  <span
                    aria-hidden
                    className="flex h-[56px] w-[40px] items-center justify-center rounded-sm border-2 border-dashed border-mint-700/45 text-body-s text-text-tertiary"
                  >
                    ?
                  </span>
                </li>
              </>
            )}
          </ol>
          {/* the cut edges of a scrolling strip: a fade, so a half item reads as "more this way", never as clipped text */}
          <span aria-hidden data-testid="hilo-fade-start" data-on={edge.start || undefined} className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-surface-default to-transparent opacity-0 transition-opacity data-[on]:opacity-100" />
          <span aria-hidden data-testid="hilo-fade-end" data-on={edge.end || undefined} className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-surface-default to-transparent opacity-0 transition-opacity data-[on]:opacity-100" />
        </div>
      ) : (
        <p className="text-body-s text-text-tertiary">Start a run to see the cards it shows.</p>
      )}
    </div>
  );
}

/**
 * The card table (GM-08): the deck, the card showing now (big), and the two calls with what they pay. The card is whatever
 * the SERVER drew — it turns over (card-deal motion) when a response arrives; with no run there is an empty spot.
 */
export function HiloCardStage({
  card,
  caption,
  rows,
  callsInteractive,
  callsDisabled,
  animate,
  cardKey,
  resultOverline,
  wrongCall,
  emptyText,
  onCall,
}: {
  /** The card showing now (null = no run). */
  card: string | null;
  caption: string | null;
  rows: CallRow[] | null;
  callsInteractive: boolean;
  callsDisabled: boolean;
  animate: boolean;
  /** Changes with every drawn card so the new card plays its deal-in. */
  cardKey: string;
  resultOverline: 'CURRENT CARD' | 'DRAWN CARD';
  wrongCall: Call | null;
  /** Shown instead of the calls when there are none (no run yet / the run is over). */
  emptyText: string;
  onCall: (call: Call) => void;
}) {
  return (
    <div
      className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-5 rounded-xl border border-border-subtle bg-bg-secondary p-4 tablet:p-6 lg:grid-cols-[1fr_auto_1fr] lg:gap-x-8"
      data-testid="hilo-stage"
    >
      <DeckStack className="justify-self-center lg:justify-self-end" />
      <div className="flex flex-col items-center gap-3">
        <p className="text-overline text-text-tertiary uppercase">{resultOverline}</p>
        <CardFace card={card} cardKey={cardKey} animate={animate} />
        <p className="text-center text-body-s-strong text-text-primary" data-testid="hilo-card-caption">
          {caption ?? 'No card yet'}
        </p>
      </div>
      <div className="col-span-2 flex min-w-0 flex-col gap-2 lg:col-span-1" data-testid="hilo-calls">
        {rows ? (
          rows.map((row) => (
            <CallCard
              key={row.call}
              row={row}
              interactive={callsInteractive}
              disabled={callsDisabled}
              state={wrongCall === row.call ? 'wrong' : null}
              onCall={onCall}
            />
          ))
        ) : (
          <p className="rounded-lg border border-border-subtle bg-surface-default p-3 text-body-s text-text-secondary" data-testid="hilo-empty">
            {emptyText}
          </p>
        )}
        <p className="text-caption text-text-tertiary">
          Ace is low (1), King is high (13). An equal rank wins either “or same” call.
        </p>
      </div>
    </div>
  );
}

/** The big card (or the empty spot before a run). */
function CardFace({ card, cardKey, animate }: { card: string | null; cardKey: string; animate: boolean }) {
  return (
    <div className="flex h-[212px] w-[152px] items-center justify-center" data-testid="hilo-card" data-card={card ?? undefined}>
      <div className="origin-center scale-[1.55]">
        {card ? <PlayingCard key={cardKey} code={card} size="l" animate={animate} /> : <CardSpot size="l" />}
      </div>
    </div>
  );
}
