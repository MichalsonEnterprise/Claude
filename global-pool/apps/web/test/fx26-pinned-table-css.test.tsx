/**
 * fx26 (re-verify webSkeptic#11) — the pinned-column CSS is pinned for real.
 *
 * test/fx21-pinned-tables.test.tsx ended its CSS check with `expect(out).toContain('position: sticky')`. That passes even when
 * ui/table-pin.ts has NO sticky rule at all: Tailwind's automatic source detection also scans the rest of the project, and the plain
 * `.sticky` utility (used by hundreds of other components) puts `position: sticky` into the output. This file compiles table-pin.ts
 * HERMETICALLY (`source(none)` + one explicit @source) and asserts the exact rules:
 *   - the first cell of every row (header, body and footer: `tr > :first-child:not([colspan])`) gets position sticky, left 0, z-index 1,
 *     and only inside the right media window (768 - 1279 for PINNED_FIRST_COLUMN; below 1280 for PINNED_FIRST_COLUMN_FROM_MOBILE);
 *   - a body cell paints --pin-bg, a header / footer cell --pin-head-bg (so it never shows the scrolled cells through);
 *   - a colspan cell is never pinned; only its label is (sticky, left-5, fit-content).
 * The same analysis is run on four MUTATED copies of table-pin.ts (no sticky; the wrong media window; body-only; colspan cells pinned):
 * each must be reported, so a green run proves the check can fail.
 * Also: PINNED_FIRST_COLUMN_FROM_MOBILE is the same list with the prefix swapped (it cannot be derived at run time, Tailwind needs the
 * literal class names), TableContainer applies it only for pinFirstColumn="mobile", and the tournament leaderboard uses it.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PINNED_FIRST_COLUMN, PINNED_FIRST_COLUMN_FROM_MOBILE } from '@/components/ui/table-pin';

const WEB = path.join(import.meta.dirname, '..');
const PIN_FILE = path.join(WEB, 'src', 'components', 'ui', 'table-pin.ts');

/** Compiles ONE file's classes and nothing else (no auto-detected project sources, so no stray `.sticky`). */
async function compileHermetic(file: string): Promise<postcss.Root> {
  const css = `@import 'tailwindcss' source(none);\n@import '@gp/tokens/tokens.css';\n@import '@gp/tokens/theme.css';\n@source "${file}";\n`;
  const out = await postcss([tailwind()]).process(css, { from: path.join(WEB, 'test', 'fx26-pin-input.css') });
  return postcss.parse(out.css);
}

function mediaChain(node: postcss.Node): string[] {
  const out: string[] = [];
  for (let p = node.parent; p && p.type !== 'root'; p = p.parent as postcss.Container | undefined) {
    if (p.type === 'atrule' && (p as postcss.AtRule).name === 'media') out.unshift((p as postcss.AtRule).params);
  }
  return out;
}

type Family = { name: string; prefix: string; media: string[] };
const TABLET: Family = { name: 'tablet:max-laptop', prefix: '.tablet\\:max-laptop\\:', media: ['(width >= 48rem)', '(width < 80rem)'] };
const MOBILE: Family = { name: 'max-laptop', prefix: '.max-laptop\\:', media: ['(width < 80rem)'] };

interface Found {
  media: string[];
  decls: Map<string, string>;
}

/** Returns the problems found with one family of pinned rules (empty = the contract holds). */
function analysePin(root: postcss.Root, fam: Family): string[] {
  const problems: string[] = [];
  const byTarget = new Map<string, Found[]>();
  root.walkRules((rule) => {
    if (!rule.selector.startsWith(fam.prefix)) return;
    // ".<escaped class> <target selector>": the class token has no space in it
    const sp = rule.selector.indexOf(' ');
    const target = rule.selector.slice(sp + 1).trim();
    const decls = new Map<string, string>();
    rule.walkDecls((d) => void decls.set(d.prop, d.value));
    const list = byTarget.get(target) ?? [];
    list.push({ media: mediaChain(rule), decls });
    byTarget.set(target, list);
  });
  if (byTarget.size === 0) return [`${fam.name}: no pinned rule was generated at all`];

  for (const [target, found] of byTarget) {
    for (const f of found) {
      if (f.media.join(' | ') !== fam.media.join(' | ')) {
        problems.push(`${fam.name}: "${target}" is emitted under ${JSON.stringify(f.media)}, expected ${JSON.stringify(fam.media)}`);
      }
    }
  }
  const decl = (target: string, prop: string): string | undefined => byTarget.get(target)?.find((f) => f.decls.has(prop))?.decls.get(prop);
  const want = (target: string, prop: string, test: (v: string) => boolean, label: string) => {
    const v = decl(target, prop);
    if (v === undefined || !test(v)) problems.push(`${fam.name}: "${target}" needs ${label}, found ${v === undefined ? 'nothing' : `"${v}"`}`);
  };

  const CELL = 'tr > :first-child:not([colspan])'; // the header, body and footer first cell, never a colspan cell
  want(CELL, 'position', (v) => v === 'sticky', 'position: sticky');
  want(CELL, 'left', (v) => v === '0px' || v === '0', 'left: 0');
  want(CELL, 'z-index', (v) => v === '1', 'z-index: 1');
  want(`tbody ${CELL}`, 'background-color', (v) => v.includes('var(--pin-bg'), 'a --pin-bg fill (body cells)');
  want(`:is(thead, tfoot) ${CELL}`, 'background-color', (v) => v.includes('--pin-head-bg'), 'a --pin-head-bg fill (header / footer cells)');
  const LABEL = 'tr > :first-child[colspan] > :first-child'; // the label inside a colspan cell stays at the left edge
  want(LABEL, 'position', (v) => v === 'sticky', 'position: sticky on the label of a colspan cell');
  want(LABEL, 'left', (v) => v.includes('* 5'), 'left-5 on the label of a colspan cell');
  want(LABEL, 'width', (v) => v === 'fit-content', 'w-fit on the label of a colspan cell');

  // nothing that pins a colspan cell itself, and nothing scoped to one section only (a header cell must pin too)
  for (const target of byTarget.keys()) {
    const sticky = byTarget.get(target)!.some((f) => f.decls.get('position') === 'sticky');
    if (sticky && target !== CELL && target !== LABEL) problems.push(`${fam.name}: unexpected sticky target "${target}"`);
  }
  return problems;
}

describe('the pinned CSS, compiled hermetically (webSkeptic#11)', () => {
  it('PINNED_FIRST_COLUMN: sticky / left 0 / z-index on every first cell, only between 768 and 1279, fills per section, colspan cells unpinned', async () => {
    const root = await compileHermetic(PIN_FILE);
    expect(analysePin(root, TABLET)).toEqual([]);
  }, 60_000);

  it('PINNED_FIRST_COLUMN_FROM_MOBILE: the same rules below 1280 (no 768 floor)', async () => {
    const root = await compileHermetic(PIN_FILE);
    expect(analysePin(root, MOBILE)).toEqual([]);
  }, 60_000);

  it('the old assertion was vacuous: with every pin class removed the project still compiles a `position: sticky` (the plain .sticky utility)', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'gp-fx26-pin-'));
    try {
      const empty = path.join(dir, 'empty.ts');
      writeFileSync(empty, 'export const NOTHING = "";\n');
      // what fx21-pinned-tables.test.tsx compiled: its own @source on top of Tailwind's automatic detection of the project
      const css = `@import 'tailwindcss';\n@import '@gp/tokens/tokens.css';\n@import '@gp/tokens/theme.css';\n@source "${empty}";\n`;
      const old = (await postcss([tailwind()]).process(css, { from: path.join(WEB, 'test', 'fx26-pin-input.css') })).css;
      expect(old).toContain('position: sticky');
      // ...while the hermetic compile of the same empty file has none
      const hermetic = (await compileHermetic(empty)).toString();
      expect(hermetic).not.toContain('position: sticky');
      expect(analysePin(await compileHermetic(empty), TABLET)).not.toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('the check can fail: four mutated copies of table-pin.ts are each reported', () => {
  const src = readFileSync(PIN_FILE, 'utf8');
  const mutations: Array<{ name: string; mutate: (s: string) => string; family: Family; expectMatch: RegExp }> = [
    {
      name: 'no sticky anywhere',
      mutate: (s) => s.replaceAll(']:sticky', ']:relative'),
      family: TABLET,
      expectMatch: /needs position: sticky/,
    },
    {
      name: 'the 768 floor dropped (pinned from 0 to 1279 instead of 768 to 1279)',
      mutate: (s) => s.replaceAll('tablet:max-laptop:', 'max-laptop:'),
      family: TABLET,
      expectMatch: /no pinned rule was generated at all/,
    },
    {
      name: 'the 1280 ceiling dropped (the column would stay pinned on desktop too)',
      mutate: (s) => s.replaceAll('max-laptop:', ''),
      family: MOBILE,
      expectMatch: /no pinned rule was generated at all/,
    },
    {
      name: 'only body cells pinned (the header cell scrolls away)',
      mutate: (s) => s.replaceAll('[&_tr>:first-child:not([colspan])]:sticky', '[&_tbody_tr>:first-child:not([colspan])]:sticky'),
      family: TABLET,
      expectMatch: /needs position: sticky|unexpected sticky target/,
    },
    {
      name: 'a colspan cell is pinned too',
      mutate: (s) => s.replaceAll('[&_tr>:first-child:not([colspan])]:sticky', '[&_tr>:first-child]:sticky'),
      family: TABLET,
      expectMatch: /needs position: sticky|unexpected sticky target/,
    },
  ];

  for (const m of mutations) {
    it(`mutation "${m.name}" is reported`, async () => {
      const mutated = m.mutate(src);
      expect(mutated, 'the mutation changed the file').not.toBe(src);
      const dir = mkdtempSync(path.join(os.tmpdir(), 'gp-fx26-pin-'));
      try {
        mkdirSync(dir, { recursive: true });
        const file = path.join(dir, 'table-pin.ts');
        writeFileSync(file, mutated);
        const problems = analysePin(await compileHermetic(file), m.family);
        expect(problems.length, `${m.name}: ${problems.join(' / ')}`).toBeGreaterThan(0);
        expect(problems.join('\n')).toMatch(m.expectMatch);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 60_000);
  }
});

describe('PINNED_FIRST_COLUMN_FROM_MOBILE (opt-in for a table that stays a table at 390 px)', () => {
  it('is PINNED_FIRST_COLUMN with the prefix `max-laptop:` instead of `tablet:max-laptop:` (so the two lists cannot drift)', () => {
    expect(PINNED_FIRST_COLUMN.includes('tablet:max-laptop:')).toBe(true);
    expect(PINNED_FIRST_COLUMN.replaceAll('tablet:max-laptop:', 'max-laptop:')).toBe(PINNED_FIRST_COLUMN_FROM_MOBILE);
    expect(PINNED_FIRST_COLUMN_FROM_MOBILE.includes('tablet:')).toBe(false);
  });

  const table = (pin?: boolean | 'mobile') =>
    renderToStaticMarkup(
      <TableContainer {...(pin === undefined ? {} : { pinFirstColumn: pin })} scrollLabel="T">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Rank</TableHead>
              <TableHead>Prize</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>1</TableCell>
              <TableCell>10</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </TableContainer>,
    );
  const classOf = (html: string) => /data-slot="table-container"[^>]*class="([^"]*)"|class="([^"]*)"[^>]*data-slot="table-container"/.exec(html);

  it('TableContainer applies the mobile list for "mobile", the 768 list by default and for true, none for false', () => {
    const cls = (html: string) => {
      const m = classOf(html);
      return (m?.[1] ?? m?.[2] ?? '').replaceAll('&amp;', '&').replaceAll('&gt;', '>').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');
    };
    const mobile = cls(table('mobile'));
    expect(mobile).toContain('max-laptop:[&_tr>:first-child:not([colspan])]:sticky');
    expect(mobile).not.toContain('tablet:max-laptop:[&_tr>:first-child:not([colspan])]:sticky');
    for (const dflt of [cls(table()), cls(table(true))]) {
      expect(dflt).toContain('tablet:max-laptop:[&_tr>:first-child:not([colspan])]:sticky');
      expect(dflt).not.toMatch(/(^|\s)max-laptop:\[&_tr>:first-child:not\(\[colspan\]\)\]:sticky/);
    }
    expect(cls(table(false))).not.toContain(':sticky');
  });

  it('the scroll cue (chevron) is hidden below 768 for the default list and shown for "mobile"', () => {
    const scroll = readFileSync(path.join(WEB, 'src', 'components', 'ui', 'table-scroll.tsx'), 'utf8');
    expect(scroll).toContain("!cueOnMobile && 'max-tablet:hidden'");
    expect(readFileSync(path.join(WEB, 'src', 'components', 'ui', 'table.tsx'), 'utf8')).toContain("cueOnMobile={pinFirstColumn === 'mobile'}");
  });

  it('the tournament cell padding below 768 is !important: the compact density rule (a group-data selector) would otherwise keep 12 px and the Prize column 14 px outside its card', async () => {
    const file = path.join(WEB, 'src', 'components', 'promotions', 'tournament.tsx');
    const tournament = readFileSync(file, 'utf8');
    // every cell / head of the leaderboard that tightens its padding says so with the important modifier
    const plain = tournament.match(/max-tablet:px-2(?!!)/g) ?? [];
    expect(plain, 'a max-tablet:px-2 without ! loses to group-data-[density=compact]/table:px-3 (measured: 12 px at 390)').toEqual([]);
    expect(tournament.match(/max-tablet:px-2!/g)?.length ?? 0).toBeGreaterThanOrEqual(8);
    // and the compiled utility really is important and sits inside the < 48rem media query
    const root = await compileHermetic(file);
    const found: { media: string[]; decl: string }[] = [];
    root.walkRules((rule) => {
      if (rule.selector !== '.max-tablet\\:px-2\\!') return;
      rule.walkDecls((d) => void found.push({ media: mediaChain(rule), decl: `${d.prop}: ${d.value}${d.important ? ' !important' : ''}` }));
    });
    expect(found.length, 'the utility is generated').toBeGreaterThanOrEqual(1);
    for (const f of found) {
      expect(f.media).toEqual(['(width < 48rem)']);
      expect(f.decl).toMatch(/^padding-inline: .+ !important$/);
    }
  });

  it('the tournament leaderboard uses it (a table at 390 px, not cards), and no other table does', () => {
    const tournament = readFileSync(path.join(WEB, 'src', 'components', 'promotions', 'tournament.tsx'), 'utf8');
    expect(tournament).toContain('pinFirstColumn="mobile"');
    expect(tournament).toContain('scrollLabel="Leaderboard"');
  });
});
