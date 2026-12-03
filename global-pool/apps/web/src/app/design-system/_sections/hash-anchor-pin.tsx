'use client';

import * as React from 'react';

import { DS_SECTIONS } from './ds';

/**
 * Keeps `#section` anchors of /design-system honest while the lazy sections load (fx26, re-verify webSkeptic#2).
 *
 * The problem: five heavy sections are mounted lazily (deferred-section.tsx). A rail link or a `#id` URL scrolls to the
 * anchor at the moment of the click, when every section still above it is a 24rem placeholder; as the sections near the
 * target then enter the 1,200 px mount margin and swap their placeholder for the real specimens (several thousand px
 * taller), the target is pushed down and the heading ends up well below the fold, up to a screen away from where the link
 * promised.
 *
 * The fix: while the layout is still moving, re-align the target. After a navigation to `#id` (page load, `hashchange`, a
 * click on an in-page `#id` link) the section is scrolled back to the top of the viewport (below the sticky header, see
 * `scroll-mt-16` in ds.tsx) every time <main> changes size, until
 *  - the reader scrolls / types / touches (any of `RELEASE_EVENTS`: from then on the page is theirs), or
 *  - `PIN_MAX_MS` have passed (the specimens are in by then; a late layout shift must not fight a reader that is just reading).
 * Only the ids of the catalogue sections are pinned (anything else keeps the browser's own behaviour).
 */
export const PIN_MAX_MS = 10_000;
/** Reader input that hands the scroll position back (the wheel, touch, keys and the pointer, which includes the scrollbar). */
export const RELEASE_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown', 'mousedown'] as const;

export interface PinEnv {
  /** `location.hash` (with or without the leading #, percent-encoded or not). */
  hash(): string;
  /** The element with that id, if it is one of the catalogue sections. */
  section(id: string): { scrollIntoView(o: ScrollIntoViewOptions): void } | null;
  /** Calls back whenever the content height may have changed; returns the cleanup. */
  onLayout(cb: () => void): () => void;
  /** Calls back on reader input; returns the cleanup. */
  onReaderInput(cb: () => void): () => void;
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** The pin as a small state machine over an injected environment (so it can be unit-tested without a DOM). */
export function createHashPin(env: PinEnv) {
  let cleanups: Array<() => void> = [];
  let timer: unknown;
  let active = false;

  const release = () => {
    if (!active) return;
    active = false;
    for (const c of cleanups) c();
    cleanups = [];
    env.clearTimeout(timer);
  };

  const target = () => {
    let id = env.hash().replace(/^#/, '');
    try {
      id = decodeURIComponent(id);
    } catch {
      /* a malformed escape: keep the raw text, it will simply not match a section */
    }
    return id ? env.section(id) : null;
  };

  /** (Re)start pinning to the section the URL names; no-op (and releases) when it names none. */
  const start = () => {
    release();
    const el = target();
    if (!el) return;
    active = true;
    const align = () => {
      if (active) el.scrollIntoView({ block: 'start', behavior: 'instant' });
    };
    align();
    cleanups = [env.onLayout(align), env.onReaderInput(release)];
    timer = env.setTimeout(release, PIN_MAX_MS);
  };

  return { start, release, isActive: () => active };
}

export function HashAnchorPin() {
  React.useEffect(() => {
    const ids = new Set<string>(DS_SECTIONS.map(([id]) => id));
    const main = document.getElementById('main');
    const pin = createHashPin({
      hash: () => window.location.hash,
      section: (id) => (ids.has(id) ? document.getElementById(id) : null),
      onLayout: (cb) => {
        if (typeof ResizeObserver === 'undefined' || !main) return () => {};
        const ro = new ResizeObserver(() => cb());
        ro.observe(main);
        return () => ro.disconnect();
      },
      onReaderInput: (cb) => {
        const opts = { passive: true } as const;
        for (const e of RELEASE_EVENTS) window.addEventListener(e, cb, opts);
        return () => {
          for (const e of RELEASE_EVENTS) window.removeEventListener(e, cb);
        };
      },
      setTimeout: (cb, ms) => window.setTimeout(cb, ms),
      clearTimeout: (h) => window.clearTimeout(h as number),
    });

    pin.start();
    const onHash = () => pin.start();
    // a click on the link of the hash the URL already has fires no `hashchange`, but the browser still scrolls: pin that too.
    // (after the browser's own scroll: the default action runs after this handler.)
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href^="#"]');
      if (a) window.setTimeout(pin.start, 0);
    };
    window.addEventListener('hashchange', onHash);
    document.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('hashchange', onHash);
      document.removeEventListener('click', onClick);
      pin.release();
    };
  }, []);
  return null;
}
