/**
 * ds-tablet — MOB-12 Tablet (768) behaviour sheet: the crawler's tablet probes are classified by PURE functions (what counts as a
 * problem and what only as an advisory), the pinned-column table behaviour has a state model + markup contract, and the
 * documented sheet agrees with the design tokens (breakpoints, container, gutters, top bar).
 */
import { tokens } from '@gp/tokens';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  IMPLEMENTATION,
  SHEET_TOPICS,
  SWITCH_POINTS,
} from '@/components/design-system/tablet-sheet';
import { PINNED_FIRST_COLUMN, SCROLLER_FOCUS, scrollState } from '@/components/ui/table-pin';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  DEFAULT_LAYOUT_WIDTHS,
  TABLET_MAX,
  TABLET_MIN,
  classifyLayout,
  classifyTabletNav,
  isTabletWidth,
} from '../scripts/lib/tablet-checks.mjs';

describe('tablet range', () => {
  it('is 768 up to (not including) the 1024 drawer breakpoint and matches the tokens', () => {
    expect(TABLET_MIN).toBe(tokens.breakpoint.tablet);
    expect(TABLET_MAX).toBe(1023);
    expect(isTabletWidth(767)).toBe(false);
    expect(isTabletWidth(768)).toBe(true);
    expect(isTabletWidth(1023)).toBe(true);
    expect(isTabletWidth(1024)).toBe(false);
    expect(DEFAULT_LAYOUT_WIDTHS).toEqual([768]);
  });
});

describe('classifyLayout — what counts as a tablet layout problem', () => {
  it('a clean page has no problems and no advisories', () => {
    expect(classifyLayout({ clipped: [], tables: [], offscreen: [] })).toEqual({ problems: [], advisories: [] });
    expect(classifyLayout(null)).toEqual({ problems: [], advisories: [] });
  });

  it('content clipped by an overflow-hidden box is a problem and names the hidden text', () => {
    const r = classifyLayout({
      clipped: [
        {
          box: 'div.overflow-hidden.rounded-xl',
          scrollWidth: 760,
          clientWidth: 704,
          culprits: [{ el: 'button.px-3', text: 'Withdraw funds', over: 56 }],
        },
      ],
      tables: [],
      offscreen: [],
    });
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/clipped content: div\.overflow-hidden\.rounded-xl/);
    expect(r.problems[0]).toContain('"Withdraw funds" by 56px');
  });

  it('a table cut off by its card is a problem; one that scrolls inside the card is fine', () => {
    const clipped = classifyLayout({
      clipped: [],
      tables: [{ kind: 'clipped', table: 'table.w-full', holder: 'div.overflow-hidden', over: 120 }],
      offscreen: [],
    });
    expect(clipped.problems[0]).toMatch(/table clipped by its card/);
    expect(clipped.problems[0]).toMatch(/scroll sideways inside the card/);

    const scrolls = classifyLayout({
      clipped: [],
      tables: [{ kind: 'scrolls', table: 'table.w-full', holder: 'div.overflow-x-auto', pinned: true, focusable: true, over: 80 }],
      offscreen: [],
    });
    expect(scrolls).toEqual({ problems: [], advisories: [] });
  });

  it('a scrolling table without a pinned key column or a keyboard-reachable scroller is an advisory, not a problem', () => {
    const r = classifyLayout({
      clipped: [],
      tables: [{ kind: 'scrolls', table: 'table.w-full', holder: 'div.overflow-x-auto', pinned: false, focusable: false, over: 14 }],
      offscreen: [],
    });
    expect(r.problems).toEqual([]);
    expect(r.advisories).toHaveLength(2);
    expect(r.advisories[0]).toMatch(/without a pinned key column/);
    expect(r.advisories[1]).toMatch(/cannot be reached with the keyboard/);
  });

  it('a table wider than the page without any scroller and a control outside the viewport are problems', () => {
    const r = classifyLayout({
      clipped: [],
      tables: [{ kind: 'page-wide', table: 'table.w-full', over: 90 }],
      offscreen: [{ el: 'button.cta', text: 'Deposit', right: 812, left: 700 }],
    });
    expect(r.problems).toHaveLength(2);
    expect(r.problems[0]).toMatch(/wider than the page by 90px/);
    expect(r.problems[1]).toMatch(/outside the viewport: button\.cta "Deposit"/);
  });
});

describe('classifyTabletNav — the tablet shell rules of the sheet', () => {
  const good = { sidebarVisible: false, tabBarVisible: false, burgerVisible: true, burgerSize: [44, 44], headerHeight: 64 };

  it('the sheet’s tablet shell passes', () => {
    expect(classifyTabletNav(good, { width: 768 })).toEqual([]);
    expect(classifyTabletNav(good, { width: 1023, admin: true })).toEqual([]);
  });

  it('a persistent sidebar, a bottom tab bar, a missing or small burger and a wrong top bar are violations', () => {
    const v = classifyTabletNav(
      { sidebarVisible: true, tabBarVisible: true, burgerVisible: false, burgerSize: null, headerHeight: 90 },
      { width: 768 },
    );
    expect(v.join(' | ')).toMatch(/persistent sidebar/);
    expect(v.join(' | ')).toMatch(/bottom tab bar/);
    expect(v.join(' | ')).toMatch(/no visible burger/);
    expect(v.join(' | ')).toMatch(/top bar is 90 px/);
    expect(classifyTabletNav({ ...good, burgerSize: [36, 36] }, { width: 768 })[0]).toMatch(/burger is 36×36/);
  });

  it('is silent outside 768 – 1023 (the desktop rail and the phone shell have their own rules)', () => {
    const bad = { sidebarVisible: true, tabBarVisible: true, burgerVisible: false, burgerSize: null, headerHeight: 10 };
    expect(classifyTabletNav(bad, { width: 1280 })).toEqual([]);
    expect(classifyTabletNav(bad, { width: 390 })).toEqual([]);
    expect(classifyTabletNav(null, { width: 768 })).toEqual([]);
  });
});

describe('pinned-column tables (MOB-12 topic 3)', () => {
  it('derives overflow / scrolled / at-end from the scroller geometry with 1 px of slack', () => {
    expect(scrollState({ scrollWidth: 704, clientWidth: 704, scrollLeft: 0 })).toEqual({ overflow: false, scrolled: false, atEnd: true });
    expect(scrollState({ scrollWidth: 705, clientWidth: 704, scrollLeft: 0 }).overflow).toBe(false); // sub-pixel rounding
    expect(scrollState({ scrollWidth: 1100, clientWidth: 704, scrollLeft: 0 })).toEqual({ overflow: true, scrolled: false, atEnd: false });
    expect(scrollState({ scrollWidth: 1100, clientWidth: 704, scrollLeft: 120 })).toEqual({ overflow: true, scrolled: true, atEnd: false });
    expect(scrollState({ scrollWidth: 1100, clientWidth: 704, scrollLeft: 396 })).toEqual({ overflow: true, scrolled: true, atEnd: true });
  });

  it('the pinned classes apply from tablet to just below laptop and use opaque fills + the strong border edge', () => {
    for (const c of PINNED_FIRST_COLUMN.split(' ')) expect(c.startsWith('tablet:max-laptop:'), c).toBe(true);
    expect(PINNED_FIRST_COLUMN).toContain('[&_tr>:first-child:not([colspan])]:sticky');
    expect(PINNED_FIRST_COLUMN).toContain('[&_tr>:first-child:not([colspan])]:left-0');
    expect(PINNED_FIRST_COLUMN).toContain('[&_tbody_tr>:first-child:not([colspan])]:bg-[var(--pin-bg,var(--color-surface-default))]'); // the card fill is overridable per table
    expect(PINNED_FIRST_COLUMN).toContain('--color-border-strong');
    expect(PINNED_FIRST_COLUMN).toContain('[&[data-scrolled]_tr>:first-child:not([colspan])]:shadow-');
    expect(SCROLLER_FOCUS).toContain('focus-visible:outline-border-focus');
  });

  const table = (
    <TableContainer data-testid="t">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Request</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>WD-20931</TableCell>
            <TableCell>Under review</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </TableContainer>
  );

  it('TableContainer renders the pinned classes, the scroll marker FIRST (the chevron strip sits above the table) and the same content', () => {
    const html = renderToStaticMarkup(table);
    expect(html).toContain('data-slot="table-container"');
    expect(html).toContain('tablet:max-laptop:[&amp;_tr&gt;:first-child:not([colspan])]:sticky');
    expect(html.indexOf('data-slot="table-scroll-marker"')).toBeLessThan(html.indexOf('<table'));
    expect(html).toContain('WD-20931');
    // server render never shows the chevron (it is client-measured) and never claims overflow
    expect(html).not.toContain('Show more columns');
    expect(html).not.toMatch(/\sdata-overflow[\s=>]/); // the attribute (the class names only mention the selector)
  });

  it('pinFirstColumn={false} opts a table out', () => {
    const html = renderToStaticMarkup(
      <TableContainer pinFirstColumn={false}>
        <Table>
          <TableBody>
            <TableRow>
              <TableCell>x</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </TableContainer>,
    );
    expect(html).not.toContain('first-child]:sticky');
    expect(html).toContain('overflow-x-auto');
  });
});

describe('server / client boundary of the pinned-column pieces', () => {
  const read = (rel: string) => readFileSync(path.join(import.meta.dirname, '..', 'src', rel), 'utf8');
  it('the class strings live in a module WITHOUT "use client" (a server component would receive a client reference and cn() would drop it)', () => {
    expect(read('components/ui/table-pin.ts')).not.toMatch(/^['"]use client['"]/m);
    expect(read('components/ui/table-scroll.tsx')).toMatch(/^'use client'/);
    const table = read('components/ui/table.tsx');
    expect(table).toContain("from './table-pin'");
    // the only thing TableContainer takes from the client module is the COMPONENT
    expect(table).toMatch(/import \{ TableScrollAffordance \} from '\.\/table-scroll';/);
  });
});

describe('the documented sheet agrees with the design tokens', () => {
  const text = JSON.stringify(SHEET_TOPICS);

  it('has the four topics and three columns each', () => {
    expect(SHEET_TOPICS.map((t) => t.title)).toEqual(['Navigation', 'Grids & containers', 'Tables', 'Modals & overlays']);
    for (const t of SHEET_TOPICS) expect(Object.keys(t.cells).sort()).toEqual(['desktop', 'mobile', 'tablet']);
  });

  it('breakpoints, container and gutters are the token values', () => {
    expect(tokens.layout.container.tablet).toBe(704);
    expect(text).toContain('Container 704');
    expect(tokens.layout.container.mobile).toBe(358);
    expect(text).toContain('Container 358');
    expect(tokens.layout.gutter.tablet).toBe(16);
    expect(text).toContain('gutter 16');
    expect(tokens.layout.topbar).toBe(64);
    expect(text).toContain('Top bar 64');
    expect(tokens.layout.sidebar).toBe(240);
    expect(tokens.layout.sidebarCollapsed).toBe(72);
    expect(text).toContain('sidebar 240 (72 collapsed on game tables)');
    expect(SWITCH_POINTS.map((s) => s.range)).toEqual(['≥ 1280', '768 – 1279', '< 768']);
    expect(tokens.breakpoint.laptop).toBe(1280);
    expect(tokens.breakpoint.tablet).toBe(768);
    expect(tokens.breakpoint.mobile).toBe(390);
  });

  it('every implementation row says where the rule lives and what verifies it; deviations say why', () => {
    expect(IMPLEMENTATION.length).toBeGreaterThanOrEqual(6);
    for (const r of IMPLEMENTATION) {
      expect(r.where.length).toBeGreaterThan(5);
      expect(r.note.length).toBeGreaterThan(20);
      expect(['implemented', 'deviation']).toContain(r.status);
    }
    expect(IMPLEMENTATION.filter((r) => r.status === 'deviation').length).toBeGreaterThanOrEqual(1);
  });
});
