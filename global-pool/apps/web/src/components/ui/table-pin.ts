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
 * `PINNED_FIRST_COLUMN` is plain CSS: a sticky first cell, an opaque fill so scrolled cells never show through, an edge from the
 * `data-overflow` / `data-scrolled` attributes that `TableScrollAffordance` keeps in sync on the scrolling box.
 *
 * FILLS (ds#6). A pinned cell must paint exactly what the rest of its row paints, or it shows as a darker / lighter block:
 *  - body cells take `--pin-bg` (default surface/default; a table on another card fill sets `[--pin-bg:var(--color-bg-secondary)]`);
 *  - header / footer cells take, in this order: `--pin-head-bg` when the table sets it, else the fill the header ACTUALLY has
 *    (read from the class of the `thead` / `tfoot` or of its row: `bg-bg-secondary/60` = the `TableHeader` primitive,
 *    `bg-bg-secondary`, `bg-surface-default`, `bg-surface-raised`), else the card fill (a header with no fill of its own);
 *  - a cell with a `colspan` is never pinned: a cell as wide as the table cannot stay at the left edge (it was clipped to
 *    "R EVERY TIER" once the table scrolled) and a group-label row keeps its own fill; the LABEL inside such a cell (its first
 *    element, shrunk to its text) is sticky instead, so it stays readable at the left edge.
 * A header fill that is none of the above sets `[--pin-head-bg:…]` on its container (test/ds-tablet-mob12.test.tsx scans for it).
 */
export const PINNED_FIRST_COLUMN = [
  'tablet:max-laptop:[&_tr>:first-child:not([colspan])]:sticky tablet:max-laptop:[&_tr>:first-child:not([colspan])]:left-0 tablet:max-laptop:[&_tr>:first-child:not([colspan])]:z-[1]',
  // a first cell WITH a colspan is not pinned, but its label (the first element inside it) stays at the left edge while the table
  // scrolls, so a group row such as "Same for every tier" never reads "R EVERY TIER"
  'tablet:max-laptop:[&_tr>:first-child[colspan]>:first-child]:sticky tablet:max-laptop:[&_tr>:first-child[colspan]>:first-child]:left-5 tablet:max-laptop:[&_tr>:first-child[colspan]>:first-child]:w-fit',
  'tablet:max-laptop:[&_tbody_tr>:first-child:not([colspan])]:bg-[var(--pin-bg,var(--color-surface-default))]',
  // header / footer: the card fill (no fill of its own) …
  'tablet:max-laptop:[&_:is(thead,tfoot)_tr>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--pin-bg,var(--color-surface-default)))]',
  // … or the fill the header really has, on the thead / tfoot …
  "tablet:max-laptop:[&_:is(thead,tfoot)[class~='bg-bg-secondary/60']_tr>:first-child:not([colspan])]:bg-[var(--pin-head-bg,color-mix(in_srgb,var(--color-bg-secondary)_60%,var(--pin-bg,var(--color-surface-default))))]",
  "tablet:max-laptop:[&_:is(thead,tfoot)[class~='bg-bg-secondary']_tr>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--color-bg-secondary))]",
  "tablet:max-laptop:[&_:is(thead,tfoot)[class~='bg-surface-default']_tr>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--color-surface-default))]",
  "tablet:max-laptop:[&_:is(thead,tfoot)[class~='bg-surface-raised']_tr>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--color-surface-raised))]",
  // … or on its row
  "tablet:max-laptop:[&_:is(thead,tfoot)_tr[class~='bg-bg-secondary']>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--color-bg-secondary))]",
  "tablet:max-laptop:[&_:is(thead,tfoot)_tr[class~='bg-surface-default']>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--color-surface-default))]",
  "tablet:max-laptop:[&_:is(thead,tfoot)_tr[class~='bg-surface-raised']>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--color-surface-raised))]",
  'tablet:max-laptop:[&_tbody_tr:hover>:first-child:not([colspan])]:bg-surface-raised',
  'tablet:max-laptop:[&_tr[data-state=selected]>:first-child:not([colspan])]:bg-[color-mix(in_srgb,var(--color-brand)_16%,var(--color-surface-default))]',
  'tablet:max-laptop:[&[data-overflow]_tr>:first-child:not([colspan])]:shadow-[1px_0_0_0_var(--color-border-strong)]',
  'tablet:max-laptop:[&[data-scrolled]_tr>:first-child:not([colspan])]:shadow-[1px_0_0_0_var(--color-border-strong),8px_0_10px_-6px_color-mix(in_srgb,var(--color-ink-950)_55%,transparent)]',
].join(' ');

/**
 * Opt-in (`<TableContainer pinFirstColumn="mobile">`): the same pinned key column, from the narrowest phone up to 1279 instead of from 768
 * (fx26, runner#8: the tournament leaderboard is a real table at 390 px, not a stack of cards, and its Prize column was reachable only by a
 * sideways scroll with nothing pinned). The strings are written out in full on purpose: Tailwind finds a class only where its whole name
 * appears in a source file, so this list cannot be derived from `PINNED_FIRST_COLUMN` at run time (test/fx26-table-mobile-pin.test.ts
 * checks that it is that list with the prefix `max-laptop:` instead of `tablet:max-laptop:`, so the two cannot drift).
 */
export const PINNED_FIRST_COLUMN_FROM_MOBILE = [
  'max-laptop:[&_tr>:first-child:not([colspan])]:sticky max-laptop:[&_tr>:first-child:not([colspan])]:left-0 max-laptop:[&_tr>:first-child:not([colspan])]:z-[1]',
  'max-laptop:[&_tr>:first-child[colspan]>:first-child]:sticky max-laptop:[&_tr>:first-child[colspan]>:first-child]:left-5 max-laptop:[&_tr>:first-child[colspan]>:first-child]:w-fit',
  'max-laptop:[&_tbody_tr>:first-child:not([colspan])]:bg-[var(--pin-bg,var(--color-surface-default))]',
  'max-laptop:[&_:is(thead,tfoot)_tr>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--pin-bg,var(--color-surface-default)))]',
  "max-laptop:[&_:is(thead,tfoot)[class~='bg-bg-secondary/60']_tr>:first-child:not([colspan])]:bg-[var(--pin-head-bg,color-mix(in_srgb,var(--color-bg-secondary)_60%,var(--pin-bg,var(--color-surface-default))))]",
  "max-laptop:[&_:is(thead,tfoot)[class~='bg-bg-secondary']_tr>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--color-bg-secondary))]",
  "max-laptop:[&_:is(thead,tfoot)[class~='bg-surface-default']_tr>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--color-surface-default))]",
  "max-laptop:[&_:is(thead,tfoot)[class~='bg-surface-raised']_tr>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--color-surface-raised))]",
  "max-laptop:[&_:is(thead,tfoot)_tr[class~='bg-bg-secondary']>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--color-bg-secondary))]",
  "max-laptop:[&_:is(thead,tfoot)_tr[class~='bg-surface-default']>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--color-surface-default))]",
  "max-laptop:[&_:is(thead,tfoot)_tr[class~='bg-surface-raised']>:first-child:not([colspan])]:bg-[var(--pin-head-bg,var(--color-surface-raised))]",
  'max-laptop:[&_tbody_tr:hover>:first-child:not([colspan])]:bg-surface-raised',
  'max-laptop:[&_tr[data-state=selected]>:first-child:not([colspan])]:bg-[color-mix(in_srgb,var(--color-brand)_16%,var(--color-surface-default))]',
  'max-laptop:[&[data-overflow]_tr>:first-child:not([colspan])]:shadow-[1px_0_0_0_var(--color-border-strong)]',
  'max-laptop:[&[data-scrolled]_tr>:first-child:not([colspan])]:shadow-[1px_0_0_0_var(--color-border-strong),8px_0_10px_-6px_color-mix(in_srgb,var(--color-ink-950)_55%,transparent)]',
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
