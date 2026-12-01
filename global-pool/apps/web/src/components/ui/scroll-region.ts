'use client';

import * as React from 'react';

/**
 * Keyboard access for a scrolling container (dialog / sheet bodies). A box that scrolls but has nothing focusable in it
 * cannot be scrolled with the keyboard, so keyboard and switch users could never reach the end of the text — and the
 * welcome-offer terms are the point of their dialog (verify2 truth#19, WCAG 2.1.1 "scrollable-region-focusable").
 *
 * The container only becomes a tab stop while it REALLY overflows: `tabIndex 0`, `role="region"` and an accessible name
 * (a landmark needs one). When everything fits it stays an ordinary, non-focusable box.
 */
export interface ScrollRegionAttrs {
  tabIndex?: 0;
  role?: 'region';
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

/** Pure: the attributes of a scroll container (`undefined` entries are omitted by React). */
export function scrollRegionAttrs(
  overflowing: boolean,
  name: { label?: string; labelledBy?: string },
): ScrollRegionAttrs {
  if (!overflowing) return {};
  return {
    tabIndex: 0,
    role: 'region',
    'aria-label': name.labelledBy ? undefined : (name.label ?? 'Scrollable content'),
    'aria-labelledby': name.labelledBy,
  };
}

/** Pure: does the box scroll vertically? (1 px of slack for sub-pixel rounding). */
export function isOverflowing(el: Pick<HTMLElement, 'scrollHeight' | 'clientHeight'>): boolean {
  return el.scrollHeight - el.clientHeight > 1;
}

/** Measures the element now and whenever it, its content or the window changes size. */
export function useScrollRegion<T extends HTMLElement>(): {
  ref: React.RefCallback<T>;
  overflowing: boolean;
} {
  const [el, setEl] = React.useState<T | null>(null);
  const [overflowing, setOverflowing] = React.useState(false);
  React.useEffect(() => {
    if (!el) return;
    const measure = () => setOverflowing(isOverflowing(el));
    measure();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resize?.observe(el);
    // A grown text does not resize a box that is already at its maximum height: watch the content as well.
    const mutate = new MutationObserver(measure);
    mutate.observe(el, { childList: true, subtree: true, characterData: true });
    window.addEventListener('resize', measure);
    return () => {
      resize?.disconnect();
      mutate.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [el]);
  return { ref: setEl, overflowing };
}

/** Outline for the focused region (inset, so the dialog's own `overflow-hidden` never clips it). */
export const SCROLL_REGION_FOCUS =
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-focus';
