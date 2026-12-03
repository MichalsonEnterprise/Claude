'use client';

import { ChevronRight } from 'lucide-react';
import * as React from 'react';

import { cn } from '@/lib/utils';

import { scrollState } from './table-pin';

const setFlag = (el: HTMLElement, name: string, on: boolean) => {
  if (on) el.setAttribute(name, '');
  else el.removeAttribute(name);
};

/**
 * Render as the FIRST child of the scrolling box (`TableContainer` does: the strip must sit above the table). It measures its parent, keeps
 * `data-overflow` / `data-scrolled` on it, makes the scroller a named, focusable region while it really overflows (WCAG 2.1.1,
 * unless the box already has its own tab stop) and shows the "more columns" chevron while there is more to the right.
 */
export function TableScrollAffordance({ label, cueOnMobile = false }: { label?: string; cueOnMobile?: boolean }) {
  const marker = React.useRef<HTMLSpanElement>(null);
  const [more, setMore] = React.useState(false);

  React.useEffect(() => {
    const box = marker.current?.parentElement;
    if (!box) return;
    let ownFocus = false;
    const measure = () => {
      const s = scrollState(box);
      setFlag(box, 'data-overflow', s.overflow);
      setFlag(box, 'data-scrolled', s.scrolled);
      setMore(s.overflow && !s.atEnd);
      if (s.overflow && !box.hasAttribute('tabindex')) {
        ownFocus = true;
        box.setAttribute('tabindex', '0');
        box.setAttribute('role', 'region');
        if (!box.hasAttribute('aria-label') && !box.hasAttribute('aria-labelledby')) {
          const caption = box.querySelector('caption')?.textContent?.trim();
          box.setAttribute('aria-label', `${label ?? caption ?? 'Table'} (scrolls sideways)`);
        }
      } else if (!s.overflow && ownFocus) {
        ownFocus = false;
        box.removeAttribute('tabindex');
        box.removeAttribute('role');
        box.removeAttribute('aria-label');
      }
    };
    measure();
    box.addEventListener('scroll', measure, { passive: true });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resize?.observe(box);
    const inner = box.querySelector('table, [role="table"]');
    if (inner) resize?.observe(inner);
    // rows arrive after the first paint (queries): re-measure when the table's content changes
    const mutate = new MutationObserver(measure);
    mutate.observe(box, { childList: true, subtree: true, characterData: true });
    window.addEventListener('resize', measure);
    return () => {
      box.removeEventListener('scroll', measure);
      resize?.disconnect();
      mutate.disconnect();
      window.removeEventListener('resize', measure);
      for (const a of ['data-overflow', 'data-scrolled']) box.removeAttribute(a);
    };
  }, [label]);

  const scrollMore = () => {
    const box = marker.current?.parentElement;
    if (!box) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollBy({ left: Math.round(box.clientWidth * 0.7), behavior: reduced ? 'auto' : 'smooth' });
  };

  return (
    <>
      <span ref={marker} hidden aria-hidden data-slot="table-scroll-marker" />
      {more && (
        // zero-height sticky strip: stays at the left edge of the visible area while the table scrolls under it
        <div aria-hidden className="pointer-events-none sticky left-0 z-[2] h-0 w-full" data-slot="table-more-columns">
          <button
            type="button"
            tabIndex={-1}
            onClick={scrollMore}
            aria-label="Show more columns"
            className={cn(
              'touch-target pointer-events-auto absolute top-0.5 right-1 flex size-9 items-center justify-center rounded-full border border-border-strong bg-surface-raised text-icon-muted shadow-elevation-2 transition-colors hover:bg-ink-600 hover:text-text-primary',
              !cueOnMobile && 'max-tablet:hidden',
            )}
          >
            <ChevronRight aria-hidden className="size-4" />
          </button>
        </div>
      )}
    </>
  );
}
