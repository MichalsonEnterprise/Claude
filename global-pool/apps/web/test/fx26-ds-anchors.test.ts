/**
 * fx26 (re-verify webSkeptic#2): `#section` anchors of /design-system land with the heading near the top of the viewport,
 * also while the lazy sections above them load.
 *  - geometry: the heading sits at scroll-margin + border + padding-top = 64 + 1 + 40 = 105 px from the top, under the 64 px sticky
 *    header and inside the 120 px the browser spec checks; before it was 96 + 1 + 40 = 137 px even when nothing moved;
 *  - HashAnchorPin re-aligns the target whenever <main> changes size and lets go on reader input or after PIN_MAX_MS.
 * The browser side (rail clicks at 1280, hash loads at 1280 and 390, a tall viewport where all five lazy sections mount) is
 * e2e/fx26-ds-anchors.spec.ts.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { DS_SECTIONS } from '@/app/design-system/_sections/ds';
import { createHashPin, PIN_MAX_MS, RELEASE_EVENTS, type PinEnv } from '@/app/design-system/_sections/hash-anchor-pin';

const read = (rel: string) => readFileSync(path.join(import.meta.dirname, '..', 'src', rel), 'utf8');

describe('anchor geometry (the class names the browser spec measures)', () => {
  it('DsSection uses scroll-mt-16 (64 px = the sticky header) and the heading is 105 px below the viewport top', () => {
    const ds = read('app/design-system/_sections/ds.tsx');
    const cls = /<section[\s\S]*?className="([^"]+)"/.exec(ds)?.[1] ?? '';
    expect(cls).toContain('scroll-mt-16');
    expect(cls).not.toMatch(/scroll-mt-(?!16\b)\d+/);
    expect(cls).toContain('pt-10');
    expect(cls).toContain('border-t');
    const layout = read('app/design-system/(catalogue)/layout.tsx');
    expect(layout).toMatch(/sticky top-0[^"]*\bh-16\b/);
    const headingOffset = 4 * 16 /* scroll-mt-16 */ + 1 /* border-t */ + 2.5 * 16; /* pt-10 */
    expect(headingOffset).toBe(105);
    expect(headingOffset).toBeGreaterThan(64); // not under the sticky header
    expect(headingOffset).toBeLessThanOrEqual(120);
  });

  it('the page mounts the pin once, before the sections', () => {
    const page = read('app/design-system/(catalogue)/page.tsx');
    expect(page.match(/<HashAnchorPin \/>/g)).toHaveLength(1);
    expect(page.indexOf('<HashAnchorPin />')).toBeLessThan(page.indexOf('<FoundationsSection />'));
  });

  it('every id the pin accepts is a catalogue section, and the five lazy ones are among them', () => {
    const ids: string[] = DS_SECTIONS.map(([id]) => id);
    for (const id of ['motion', 'charts', 'game-components', 'user-components', 'admin-components']) expect(ids).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

/** A fake environment: records scrolls, lets the test fire layout changes and reader input, and runs timers by hand. */
function fakeEnv(hash: string, sections: string[]) {
  const scrolls: Array<{ id: string; o: ScrollIntoViewOptions }> = [];
  const layout = new Set<() => void>();
  const input = new Set<() => void>();
  const timers = new Map<number, { cb: () => void; ms: number }>();
  let nextTimer = 1;
  const state = { hash };
  const env: PinEnv = {
    hash: () => state.hash,
    section: (id) => (sections.includes(id) ? { scrollIntoView: (o) => scrolls.push({ id, o }) } : null),
    onLayout: (cb) => {
      layout.add(cb);
      return () => layout.delete(cb);
    },
    onReaderInput: (cb) => {
      input.add(cb);
      return () => input.delete(cb);
    },
    setTimeout: (cb, ms) => {
      const h = nextTimer++;
      timers.set(h, { cb, ms });
      return h;
    },
    clearTimeout: (h) => void timers.delete(h as number),
  };
  return {
    env,
    state,
    scrolls,
    shift: () => [...layout].forEach((cb) => cb()),
    reader: () => [...input].forEach((cb) => cb()),
    timers,
    listeners: () => layout.size + input.size,
  };
}

describe('createHashPin', () => {
  it('aligns the named section at once and again at every layout change (start, instant)', () => {
    const f = fakeEnv('#charts', ['charts']);
    const pin = createHashPin(f.env);
    pin.start();
    expect(f.scrolls).toEqual([{ id: 'charts', o: { block: 'start', behavior: 'instant' } }]);
    f.shift();
    f.shift();
    expect(f.scrolls).toHaveLength(3);
    expect(f.scrolls.every((s) => s.id === 'charts' && s.o.block === 'start' && s.o.behavior === 'instant')).toBe(true);
    expect(pin.isActive()).toBe(true);
  });

  it('lets go for good on reader input (a wheel / touch / key / pointer) and removes its listeners', () => {
    expect([...RELEASE_EVENTS]).toEqual(expect.arrayContaining(['wheel', 'touchstart', 'keydown', 'pointerdown']));
    const f = fakeEnv('#motion', ['motion']);
    const pin = createHashPin(f.env);
    pin.start();
    f.reader();
    const n = f.scrolls.length;
    f.shift();
    expect(f.scrolls).toHaveLength(n);
    expect(pin.isActive()).toBe(false);
    expect(f.listeners()).toBe(0);
    expect(f.timers.size).toBe(0);
  });

  it(`stops after ${PIN_MAX_MS} ms: a late layout shift must not fight a reader that is just reading`, () => {
    const f = fakeEnv('#admin-components', ['admin-components']);
    const pin = createHashPin(f.env);
    pin.start();
    const [timer] = [...f.timers.values()];
    expect(timer?.ms).toBe(PIN_MAX_MS);
    expect(PIN_MAX_MS).toBeGreaterThanOrEqual(5_000);
    expect(PIN_MAX_MS).toBeLessThanOrEqual(15_000);
    timer!.cb();
    const n = f.scrolls.length;
    f.shift();
    expect(f.scrolls).toHaveLength(n);
    expect(pin.isActive()).toBe(false);
    expect(f.listeners()).toBe(0);
  });

  it('does nothing without a hash, with an unknown id, or with a malformed percent escape', () => {
    for (const hash of ['', '#', '#nope', '#%E0%A4%A', '#main']) {
      const f = fakeEnv(hash, ['charts']);
      const pin = createHashPin(f.env);
      pin.start();
      expect(f.scrolls, hash).toHaveLength(0);
      expect(pin.isActive(), hash).toBe(false);
      expect(f.listeners(), hash).toBe(0);
    }
  });

  it('decodes a percent-encoded id and tolerates a missing # sign', () => {
    const f = fakeEnv('game-components', ['game-components']);
    createHashPin(f.env).start();
    expect(f.scrolls).toHaveLength(1);
    const g = fakeEnv('#game%2Dcomponents', ['game-components']);
    createHashPin(g.env).start();
    expect(g.scrolls).toHaveLength(1);
  });

  it('a second navigation re-targets: the first section is no longer pinned, listeners do not pile up', () => {
    const f = fakeEnv('#motion', ['motion', 'charts']);
    const pin = createHashPin(f.env);
    pin.start();
    f.state.hash = '#charts';
    pin.start();
    const before = f.scrolls.length;
    f.shift();
    expect(f.scrolls.slice(before).map((s) => s.id)).toEqual(['charts']);
    expect(f.listeners()).toBe(2); // one layout + one input listener, not four
    expect(f.timers.size).toBe(1);
    pin.release();
    expect(f.listeners()).toBe(0);
  });
});

describe('the component wiring (read from source: the unit tests run without a DOM)', () => {
  const src = read('app/design-system/_sections/hash-anchor-pin.tsx');
  it('observes <main>, listens for hashchange and for clicks on in-page links, and cleans up', () => {
    expect(src).toContain("document.getElementById('main')");
    expect(src).toContain('new ResizeObserver');
    expect(src).toContain("window.addEventListener('hashchange'");
    expect(src).toContain("document.addEventListener('click'");
    expect(src).toContain("closest?.('a[href^=\"#\"]')");
    expect(src).toContain("window.removeEventListener('hashchange'");
    expect(src).toContain('ro.disconnect()');
  });
  it('only pins catalogue section ids', () => {
    expect(src).toContain('DS_SECTIONS.map');
    expect(src).toContain('ids.has(id)');
  });
});
