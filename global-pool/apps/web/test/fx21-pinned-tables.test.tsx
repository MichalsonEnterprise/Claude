/**
 * fx21 — MOB-12 pinned-column tables (ds#6, ds#8, ds#18):
 *  - the pinned header / footer cell paints the fill its row really has (it forced a fixed mix: "BENEFIT" on /vip and the header
 *    + footer first cells on /pool/prizes were darker than their rows) and a cell with a colspan is never pinned;
 *  - two tables on one page must not share the accessible name "Table (scrolls sideways)";
 *  - /pool/prizes stacks its two tables as cards below 768 (the MOB-12 sheet says "never a horizontal scroll at 390").
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { PINNED_FIRST_COLUMN } from '@/components/ui/table-pin';
import { Table, TableBody, TableCell, TableContainer, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const WEB = path.join(import.meta.dirname, '..');
const SRC = path.join(WEB, 'src');
const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8');

describe('ds#6 pinned header / footer fills and colspan cells (class contract)', () => {
  const classes = PINNED_FIRST_COLUMN.split(' ');

  it('no pinned rule matches a cell with a colspan (a cell as wide as the table cannot stay at the left edge)', () => {
    const touchingFirstChild = classes.filter((c) => c.includes(':first-child') && !c.includes('[colspan]>'));
    expect(touchingFirstChild.length).toBeGreaterThanOrEqual(14);
    for (const c of touchingFirstChild) expect(c, c).toContain(':first-child:not([colspan])');
    // the one rule that DOES target a colspan cell only moves the label inside it (sticky, shrunk to its text), never the cell
    const label = classes.filter((c) => c.includes('[colspan]>:first-child'));
    expect(label.map((c) => c.split(':').pop()).sort()).toEqual(['left-5', 'sticky', 'w-fit']);
  });

  it('header / footer cells read --pin-head-bg first, default to the card fill, and take the fill the header really has', () => {
    const head = classes.filter((c) => c.includes(':is(thead,tfoot)'));
    expect(head.length).toBeGreaterThanOrEqual(8);
    for (const c of head) expect(c, c).toContain('--pin-head-bg');
    // default: the card fill (a header with no fill of its own — /pool/prizes)
    expect(head.some((c) => c.includes('bg-[var(--pin-head-bg,var(--pin-bg,var(--color-surface-default)))]') && !c.includes('[class~='))).toBe(true);
    // the fills the code base really uses on a thead / tfoot / its row
    for (const fill of ['bg-bg-secondary/60', 'bg-bg-secondary', 'bg-surface-default', 'bg-surface-raised']) {
      expect(head.some((c) => c.includes(`thead,tfoot)[class~='${fill}']`)), `thead fill ${fill}`).toBe(true);
    }
    for (const fill of ['bg-bg-secondary', 'bg-surface-default', 'bg-surface-raised']) {
      expect(head.some((c) => c.includes(`tr[class~='${fill}']>`)), `row fill ${fill}`).toBe(true);
    }
    // the TableHeader / TableFooter primitives carry bg-bg-secondary/60: the translucent fill is composited over the card fill
    const translucent = head.find((c) => c.includes("[class~='bg-bg-secondary/60']"))!;
    expect(translucent).toContain('color-mix(in_srgb,var(--color-bg-secondary)_60%,var(--pin-bg,var(--color-surface-default)))');
  });

  it('the primitives still match the translucent-fill rule (class tokens of TableHeader / TableFooter)', () => {
    const out = renderToStaticMarkup(
      <TableContainer>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>A</TableHead>
              <TableHead>B</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>1</TableCell>
              <TableCell>2</TableCell>
            </TableRow>
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>t</TableCell>
              <TableCell>3</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </TableContainer>,
    );
    expect(out).toMatch(/<thead[^>]*class="[^"]*\bbg-bg-secondary\/60\b/);
    expect(out).toMatch(/<tfoot[^>]*class="[^"]*\bbg-bg-secondary\/60\b/);
  });

  /** Every table inside a TableContainer whose header fill is NOT one the pin knows must set --pin-head-bg itself. */
  it('every pinned table in src/ has a header fill the pin knows (or sets --pin-head-bg on its container)', () => {
    const KNOWN = new Set(['bg-bg-secondary/60', 'bg-bg-secondary', 'bg-surface-default', 'bg-surface-raised']);
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const n of readdirSync(dir)) {
        const p = path.join(dir, n);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (/\.tsx$/.test(n)) out.push(p);
      }
      return out;
    };
    const offenders: string[] = [];
    let checked = 0;
    for (const f of walk(SRC)) {
      const text = readFileSync(f, 'utf8');
      if (!/<TableContainer\b/.test(text) || /components\/ui\/table/.test(f)) continue;
      for (const m of text.matchAll(/<(thead|tfoot)\b[^>]*className="([^"]*)"[^>]*>(?:\s*<tr\b[^>]*className="([^"]*)")?/g)) {
        checked += 1;
        const tokens = `${m[2] ?? ''} ${m[3] ?? ''}`.split(/\s+/).filter((t) => /^bg-/.test(t)); // variant-less fills only
        for (const t of tokens) if (!KNOWN.has(t) && !text.includes('pin-head-bg')) offenders.push(`${path.relative(SRC, f)}: ${t}`);
      }
    }
    expect(checked, 'the scan found raw <thead>/<tfoot> headers (the TableHeader primitive has its fill built in)').toBeGreaterThanOrEqual(3);
    expect(offenders).toEqual([]);
  });
});

describe('ds#6 the pinned classes compile to real CSS (a class string Tailwind cannot parse is dropped without a word)', () => {
  it('compiles every rule; the default fill comes BEFORE the specific fills so the specific fill wins at equal weight', async () => {
    const css = `@import 'tailwindcss';\n@import '@gp/tokens/tokens.css';\n@import '@gp/tokens/theme.css';\n@source "${path.join(SRC, 'components', 'ui', 'table-pin.ts')}";\n`;
    const out = (await postcss([tailwind()]).process(css, { from: path.join(WEB, 'test', 'fx21-input.css') })).css;
    // Tailwind prints the selector with the class escaped; the declarations carry the fill
    const rules = out.split('\n').filter((l) => /^\.tablet\\:max-laptop.*\\:not\\\(\\\[colspan\\\]\\\)/.test(l.trim()));
    expect(rules.length, 'pinned rules in the compiled CSS').toBeGreaterThanOrEqual(14);
    const idx = (needle: string) => out.indexOf(needle);
    const def = idx(':is(thead, tfoot) tr > :first-child:not([colspan]) {');
    const trans = idx("[class~='bg-bg-secondary/60'] tr > :first-child:not([colspan]) {");
    const opaque = idx("[class~='bg-surface-default'] tr > :first-child:not([colspan]) {");
    expect(def).toBeGreaterThan(-1);
    expect(trans).toBeGreaterThan(def);
    expect(opaque).toBeGreaterThan(def);
    expect(out).toContain('--pin-head-bg');
    // fx26 (webSkeptic#11): `toContain('position: sticky')` alone was vacuous (the plain `.sticky` utility of other components is in this output too).
    // The rule of the first cell of EVERY row (header, body, footer) must be there, with its declaration; test/fx26-pinned-table-css.test.tsx
    // compiles hermetically and checks the whole contract, including that four mutations of table-pin.ts are reported.
    const pinSelector = '.tablet\\:max-laptop\\:\\[\\&_tr\\>\\:first-child\\:not\\(\\[colspan\\]\\)\\]\\:sticky tr > :first-child:not([colspan]) {';
    const pinAt = out.indexOf(pinSelector);
    expect(pinAt, 'the sticky rule of the first cell of every row').toBeGreaterThan(-1);
    expect(out.slice(pinAt, pinAt + pinSelector.length + 60)).toMatch(/\{\s*position: sticky;/);
  }, 60_000);
});

describe('ds#8 two tables on a page never share one accessible name', () => {
  it('TableContainer takes a scrollLabel (the affordance names the scroller "<label> (scrolls sideways)" once it overflows)', () => {
    const table = read('components/ui/table.tsx');
    expect(table).toContain('scrollLabel');
    // fx26: the affordance also gets `cueOnMobile` (the opt-in pinFirstColumn="mobile" shows its chevron below 768 too); the label wiring is unchanged
    expect(table).toContain('<TableScrollAffordance label={scrollLabel} cueOnMobile={pinFirstColumn === \'mobile\'} />');
    expect(read('components/ui/table-scroll.tsx')).toContain("`${label ?? caption ?? 'Table'} (scrolls sideways)`");
  });

  it('/pool/prizes labels its two tables "Prize tiers" and "Recent rounds" (they were both "Table (scrolls sideways)")', () => {
    const src = read('components/pool/prizes-page.tsx');
    expect(src).toContain('scrollLabel="Prize tiers"');
    expect(src).toContain('scrollLabel="Recent rounds"');
    const labels = [...src.matchAll(/scrollLabel="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('no two TableContainers of one component file fall back to the same name (no caption, no scrollLabel)', () => {
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const n of readdirSync(dir)) {
        const p = path.join(dir, n);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (/\.tsx$/.test(n)) out.push(p);
      }
      return out;
    };
    const offenders: string[] = [];
    for (const f of walk(path.join(SRC, 'components', 'pool'))) {
      const text = readFileSync(f, 'utf8');
      const containers = [...text.matchAll(/<TableContainer\b([^>]*)>/g)];
      if (containers.length < 2) continue;
      const unnamed = containers.filter((m) => !/scrollLabel=|aria-label=|aria-labelledby=/.test(m[1]!));
      if (unnamed.length >= 2 && !/<caption/.test(text)) offenders.push(path.relative(SRC, f));
    }
    expect(offenders).toEqual([]);
  });
});

describe('ds#18 /pool/prizes: tables from 768, cards below (never a sideways scroll at 390)', () => {
  const src = read('components/pool/prizes-page.tsx');

  it('both tables are hidden below 768 and their rows exist as stacked cards that read the same values', () => {
    expect(src).toContain('data-testid="prize-tier-cards"');
    expect(src).toContain('data-testid="past-round-cards"');
    expect(src.match(/tablet:hidden/g)?.length).toBeGreaterThanOrEqual(2); // the two card lists
    expect((src.match(/hidden w-auto/g) ?? []).length + (src.match(/-mx-5 hidden/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(src).toContain('tablet:block'); // the tables come back from 768
    // one source of values for the row and the card
    expect(src).toContain('function pastRound(');
    expect(src).toContain('const v = pastRound(round);');
    expect(src.match(/const v = pastRound\(round\);/g)?.length).toBe(2); // the card and the table row
  });

  it('the cancelled round says what happens to the money in both layouts: stakes refunded, no prizes', () => {
    expect(src).toContain("const CANCELLED_NOTE = 'No prizes — round cancelled · stakes refunded to Owed';");
    expect(src.match(/CANCELLED_NOTE/g)?.length).toBeGreaterThanOrEqual(3);
  });
});
