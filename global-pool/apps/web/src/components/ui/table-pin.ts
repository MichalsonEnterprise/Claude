/**
 * MOB-12 "Tables" at 768 — the PURE half (no 'use client'): the class strings and the geometry of a pinned-column table.
 *
 * They live apart from the client component `TableScrollAffordance` (ui/table-scroll.tsx) because a SERVER component
 * (`TableContainer`) must read these strings: an export of a client module reaches a server component as a client
 * reference, which `cn()` silently drops — the table would render with no pinned column and no error.
 *
 * Between 768 and 1279 a table wider than its card scrolls sideways INSIDE the card while the key (first) column stays pinned
 * with a border/strong edge (+ a shadow once content has scrolled under it). Below 768 the modules switch to stacked cards
 * (MOB-10); from 1280 the tables are shown in full — so the pinning only applies in between.
 *
 * `PINNED_FIRST_COLUMN` is plain CSS: sticky first cell, opaque fill so scrolled cells never show through (the card's fill is
 * `--pin-bg`, default surface/default; a table on another fill sets `[--pin-bg:var(--color-bg-secondary)]`), edge from the
 * `data-overflow` / `data-scrolled` attributes that `TableScrollAffordance` keeps in sync on the scrolling box.
 */
export const PINNED_FIRST_COLUMN = [
  'tablet:max-laptop:[&_tr>:first-child]:sticky tablet:max-laptop:[&_tr>:first-child]:left-0 tablet:max-laptop:[&_tr>:first-child]:z-[1]',
  'tablet:max-laptop:[&_tbody_tr>:first-child]:bg-[var(--pin-bg,var(--color-surface-default))] tablet:max-laptop:[&_thead_tr>:first-child]:bg-[color-mix(in_srgb,var(--color-bg-secondary)_60%,var(--pin-bg,var(--color-surface-default)))] tablet:max-laptop:[&_tfoot_tr>:first-child]:bg-[color-mix(in_srgb,var(--color-bg-secondary)_60%,var(--pin-bg,var(--color-surface-default)))]',
  'tablet:max-laptop:[&_tbody_tr:hover>:first-child]:bg-surface-raised',
  'tablet:max-laptop:[&_tr[data-state=selected]>:first-child]:bg-[color-mix(in_srgb,var(--color-brand)_16%,var(--color-surface-default))]',
  'tablet:max-laptop:[&[data-overflow]_tr>:first-child]:shadow-[1px_0_0_0_var(--color-border-strong)]',
  'tablet:max-laptop:[&[data-scrolled]_tr>:first-child]:shadow-[1px_0_0_0_var(--color-border-strong),8px_0_10px_-6px_color-mix(in_srgb,var(--color-ink-950)_55%,transparent)]',
].join(' ');

/** Focus outline of the scroller once it is a tab stop (inset, so a clipping card never hides it). */
export const SCROLLER_FOCUS =
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-focus';

/** Pure: the state the affordance derives from the scroller's geometry (1 px slack for sub-pixel rounding). */
export function scrollState(box: { scrollWidth: number; clientWidth: number; scrollLeft: number }): {
  overflow: boolean;
  scrolled: boolean;
  atEnd: boolean;
} {
  const overflow = box.scrollWidth - box.clientWidth > 1;
  return {
    overflow,
    scrolled: overflow && box.scrollLeft > 1,
    atEnd: !overflow || box.scrollLeft + box.clientWidth >= box.scrollWidth - 1,
  };
}
