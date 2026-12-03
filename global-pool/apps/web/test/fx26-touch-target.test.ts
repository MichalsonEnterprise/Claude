/**
 * fx26 (re-verify webSkeptic#4 / runner#6) — the 44 px touch-target rule below `lg` (1024 px), stated ONCE.
 *
 * fx20 had added `max-lg:min-h-11` to Button sizes s / m and IconButton only; the header logo, balance chip, bell, account menu,
 * language button, footer links and "Contact form", tabs, chips, inputs, selects, toggles and the copy icon stayed 20-40 px. The fix is
 * ONE utility in globals.css, `touch-target` (min 44 x 44 below 64rem; `data-hit="pad"` keeps the look and adds an invisible 44 x 44
 * ::after), applied to those controls. This file pins:
 *  1. the utility compiles to real CSS and only ever applies below 64rem (the desktop density is untouched);
 *  2. both forms exist (box and hit pad) and the breadcrumb rule reuses the utility;
 *  3. every control named by the finding carries it (an AST look at the JSX tag, not a text match across the file);
 *  4. no element combines it with a competing unprefixed `min-h-* / min-w-*` (two minimums: the later rule in the sheet would win);
 *  5. the checker itself can fail (self-tests), so a green run proves something.
 *
 * Inline text links inside a sentence are exempt on purpose (WCAG 2.5.8 exception) and are not asserted here.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const WEB = path.join(import.meta.dirname, '..');
const SRC = path.join(WEB, 'src');
const GLOBALS = path.join(SRC, 'app', 'globals.css');
const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8');

// ── 1 + 2: the compiled CSS ──────────────────────────────────────────────────────────────────────

async function compiled(): Promise<postcss.Root> {
  const css = `${readFileSync(GLOBALS, 'utf8')}\n@source inline("touch-target");\n`;
  const out = await postcss([tailwind()]).process(css, { from: GLOBALS });
  return postcss.parse(out.css);
}

/** The at-rules (media) a node sits in, outermost first. */
function mediaOf(node: postcss.Node): string[] {
  const out: string[] = [];
  for (let p = node.parent; p && p.type !== 'root'; p = p.parent as postcss.Container | undefined) {
    if (p.type === 'atrule' && (p as postcss.AtRule).name === 'media') out.unshift((p as postcss.AtRule).params);
  }
  return out;
}

describe('fx26 touch-target utility (compiled CSS)', () => {
  it('sets min-height and min-width 2.75rem (44 px) and only inside @media (width < 64rem)', async () => {
    const root = await compiled();
    const rules: postcss.Rule[] = [];
    root.walkRules((r) => {
      if (/^\.touch-target(?!-)/.test(r.selector)) rules.push(r);
    });
    expect(rules.length, 'a .touch-target rule in the compiled CSS').toBeGreaterThanOrEqual(1);
    const box = rules.find((r) => r.selector === '.touch-target' && r.some((n) => n.type === 'decl' && n.prop === 'min-height'));
    expect(box, '.touch-target { min-height }').toBeDefined();
    const decl = (r: postcss.Rule, prop: string) => (r.nodes.find((n) => n.type === 'decl' && n.prop === prop) as postcss.Declaration | undefined)?.value;
    expect(decl(box!, 'min-height')).toBe('2.75rem');
    expect(decl(box!, 'min-width')).toBe('2.75rem');
    // below 64rem only: no declaration of the utility is outside the media query (desktop density untouched)
    for (const r of rules) expect(mediaOf(r), r.selector).toEqual(['(width < 64rem)']);
  });

  it('has the hit-pad form: data-hit="pad" drops the minimums and adds an invisible 44 px ::after, without moving layout', async () => {
    const root = await compiled();
    let pad: postcss.Rule | undefined;
    root.walkRules((r) => {
      if (r.selector === ".touch-target[data-hit='pad']" && mediaOf(r).length === 1) pad = r;
    });
    expect(pad, ".touch-target[data-hit='pad']").toBeDefined();
    const props = (r: postcss.Rule) => Object.fromEntries(r.nodes.filter((n): n is postcss.Declaration => n.type === 'decl').map((d) => [d.prop, d.value]));
    expect(props(pad!)).toMatchObject({ 'min-height': '0', 'min-width': '0', position: 'relative' });
    // the ::after is a nested rule of the pad rule (native CSS nesting, which every browser Tailwind v4 targets supports)
    const after = pad!.nodes.find((n): n is postcss.Rule => n.type === 'rule' && n.selector === '&::after');
    expect(after, '&::after nested in the pad rule').toBeDefined();
    expect(props(after!)).toMatchObject({ position: 'absolute' });
    expect(props(after!).content).toMatch(/^(""|'')$/);
    expect(props(after!)['inset-block']).toBe('min(0px, calc((100% - 2.75rem) / 2))');
    expect(props(after!)['inset-inline']).toBe('min(0px, calc((100% - 2.75rem) / 2))');
    expect(mediaOf(pad!)).toEqual(['(width < 64rem)']);
  });

  it('the breadcrumb rule reuses the utility and nothing of it leaks to desktop (one rule for every hand-written <nav aria-label="Breadcrumb">)', async () => {
    const root = await compiled();
    const crumbs: postcss.Rule[] = [];
    root.walkRules((r) => {
      if (/^nav\[aria-label=['"]?Breadcrumb['"]?\] a$/.test(r.selector)) crumbs.push(r);
    });
    expect(crumbs.length, 'the compiled breadcrumb link rule').toBeGreaterThanOrEqual(1);
    const decls: postcss.Declaration[] = [];
    for (const c of crumbs) c.walkDecls((d) => void decls.push(d));
    const find = (prop: string, value: string) => decls.filter((d) => d.prop === prop && d.value === value);
    expect(find('min-height', '2.75rem').length, 'min-height 44 px').toBeGreaterThanOrEqual(1);
    expect(find('display', 'inline-flex').length, 'inline-flex').toBeGreaterThanOrEqual(1);
    // every declaration of the rule sits inside @media (width < 64rem): the trail is untouched from 1024 up
    for (const d of decls) expect(mediaOf(d), `${d.prop}: ${d.value}`).toContain('(width < 64rem)');
  });
});

// ── 3 + 4: where the utility is applied ──────────────────────────────────────────────────────────

function sourceFile(rel: string, text = read(rel)): ts.SourceFile {
  return ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/** The text of every JSX opening / self-closing tag whose own text includes `anchor`. */
export function tagsWith(rel: string, anchor: string, text?: string): string[] {
  const sf = sourceFile(rel, text);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.getText(sf).includes(anchor)) out.push(n.getText(sf));
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** Every string literal under a node, split into class tokens. */
function tokensOf(node: ts.Node): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(...n.text.split(/\s+/).filter(Boolean));
    else if (ts.isTemplateExpression(n)) out.push(...n.head.text.split(/\s+/).filter(Boolean), ...n.templateSpans.flatMap((s) => s.literal.text.split(/\s+/).filter(Boolean)));
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

/** The class groups of a file: each className attribute and each outermost cn()/cva() call. */
export function classGroups(rel: string, text?: string): { line: number; tokens: string[] }[] {
  const sf = sourceFile(rel, text);
  const groups: { line: number; tokens: string[] }[] = [];
  const visit = (n: ts.Node, inGroup: boolean) => {
    const isAttr = ts.isJsxAttribute(n) && ts.isIdentifier(n.name) && n.name.text === 'className';
    const isCall = ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['cn', 'cva', 'clsx'].includes(n.expression.text);
    if (!inGroup && (isAttr || isCall)) {
      groups.push({ line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, tokens: tokensOf(n) });
      ts.forEachChild(n, (c) => visit(c, true));
      return;
    }
    ts.forEachChild(n, (c) => visit(c, inGroup));
  };
  visit(sf, false);
  return groups;
}

/** `min-h-*` / `min-w-*` that apply at EVERY width (no `lg:` / `laptop:` / `desktop:` prefix, no `[` arbitrary hack either). */
/** `min-w-0` is the flex shrink guard of a full-width control (`w-full min-w-0`); it does not compete with a 44 px height. */
const COMPETING = /^(?:max-[a-z]+:|tablet:|sm:|md:)?min-(?:h-|w-(?!0$))/;
const DESKTOP_ONLY = /^(?:lg|laptop|desktop):/;

export function competing(tokens: readonly string[]): string[] {
  if (!tokens.includes('touch-target')) return [];
  return tokens.filter((t) => COMPETING.test(t) && !DESKTOP_ONLY.test(t));
}

/** The controls the finding names. `anchor` identifies the JSX tag (or, for a cva string, the class text) that must carry `touch-target`. */
const APPLIED: { rel: string; anchor: string; what: string }[] = [
  { rel: 'components/shell/topbar.tsx', anchor: 'aria-label="GLOBAL POOL — lobby"', what: 'header logo (desktop header)' },
  { rel: 'components/shell/mobile.tsx', anchor: 'aria-label="GLOBAL POOL — lobby"', what: 'header logo (mobile header)' },
  { rel: 'components/shell/shell-parts.tsx', anchor: "'touch-target flex h-10 items-center rounded-md border border-border-default bg-bg-secondary'", what: 'balance chip' },
  { rel: 'components/shell/shell-parts.tsx', anchor: "'touch-target relative inline-flex size-10", what: 'notifications bell' },
  { rel: 'components/shell/shell-parts.tsx', anchor: 'aria-label={`Account menu for', what: 'account menu' },
  { rel: 'components/shell/shell-parts.tsx', anchor: 'aria-label={`Language and region', what: 'language button' },
  { rel: 'components/shell/footer-mega.tsx', anchor: 'target="_blank"', what: 'footer helpline links' },
  { rel: 'components/shell/footer-mega.tsx', anchor: 'href="/contact"', what: "footer 'Contact form'" },
  { rel: 'components/ui/tabs.tsx', anchor: 'data-slot="tabs-trigger"', what: 'tab / chip triggers' },
  { rel: 'components/ui/input.tsx', anchor: "'touch-target group/input flex", what: 'input groups (text, search)' },
  { rel: 'components/ui/select.tsx', anchor: 'data-slot="select-trigger"', what: 'select triggers' },
  { rel: 'components/ui/checkbox.tsx', anchor: 'data-slot="checkbox"', what: 'checkbox (hit pad)' },
  { rel: 'components/ui/switch.tsx', anchor: 'data-slot="switch"', what: 'switch / toggle (hit pad)' },
  { rel: 'components/ui/table-scroll.tsx', anchor: 'aria-label="Show more columns"', what: "'Show more columns'" },
  { rel: 'components/home/primitives.tsx', anchor: 'href={href}', what: 'ArrowLink (stand-alone text links on the home sections)' },
  { rel: 'components/home/fairness.tsx', anchor: 'aria-label={copied', what: 'copy icon' },
  { rel: 'components/games/kit/history.tsx', anchor: 'aria-pressed={filter === f}', what: 'all / wins / losses filter pills' },
];

describe('fx26 the controls named by the finding carry touch-target', () => {
  for (const c of APPLIED) {
    it(`${c.what} (${c.rel})`, () => {
      const hits = c.anchor.startsWith("'") ? [read(c.rel)].filter((t) => t.includes(c.anchor)) : tagsWith(c.rel, c.anchor);
      expect(hits.length, `anchor not found in ${c.rel}: ${c.anchor}`).toBeGreaterThanOrEqual(1);
      for (const h of hits) expect(h, `${c.rel}: ${c.anchor}`).toContain('touch-target');
    });
  }

  it('the footer link columns of the tablet / laptop layout are 44 px rows below lg (the < 768 accordion rows already are: min-h-11)', () => {
    const footer = read('components/shell/footer-mega.tsx');
    // the list closes its gap below lg (a 44 px row needs none) and keeps gap-3 from lg up
    expect(footer).toContain('<ul className="flex flex-col max-lg:gap-0 lg:gap-3">');
    expect(footer).toContain('className="touch-target inline-flex items-center text-body-s text-text-secondary hover:text-text-primary"');
    expect(footer).toContain('className="flex min-h-11 items-center text-body-s text-text-secondary hover:text-text-primary"');
  });

  it('the checkbox and the switch use the hit-pad form (the visual box stays 20 / 24 px high)', () => {
    for (const rel of ['components/ui/checkbox.tsx', 'components/ui/switch.tsx']) {
      expect(read(rel), rel).toContain('data-hit="pad"');
    }
  });

  it('no element combines touch-target with a competing unprefixed min-h-* / min-w-* (use lg:min-h-* for the desktop value)', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = path.join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(n)) files.push(p);
      }
    };
    walk(SRC);
    const offenders: string[] = [];
    let withUtility = 0;
    for (const f of files) {
      const rel = path.relative(SRC, f).split(path.sep).join('/');
      const text = readFileSync(f, 'utf8');
      if (!text.includes('touch-target')) continue;
      for (const g of classGroups(rel, text)) {
        if (!g.tokens.includes('touch-target')) continue;
        withUtility += 1;
        const bad = competing(g.tokens);
        if (bad.length) offenders.push(`${rel}:${g.line} ${bad.join(' ')}`);
      }
    }
    expect(withUtility, 'class groups that carry touch-target').toBeGreaterThanOrEqual(15);
    expect(offenders).toEqual([]);
  });
});

describe('fx26 the checker itself (a rule that cannot fail proves nothing)', () => {
  it('tagsWith finds the JSX tag and sees whether it carries the utility', () => {
    const good = `export const A = () => <a href="/x" aria-label="L" className="touch-target flex">x</a>;`;
    const bad = `export const A = () => <a href="/x" aria-label="L" className="flex">x</a>;`;
    expect(tagsWith('a.tsx', 'aria-label="L"', good).every((t) => t.includes('touch-target'))).toBe(true);
    expect(tagsWith('a.tsx', 'aria-label="L"', bad).every((t) => t.includes('touch-target'))).toBe(false);
    expect(tagsWith('a.tsx', 'aria-label="nope"', good)).toEqual([]);
  });

  it('flags a competing minimum and accepts a desktop-only one', () => {
    expect(competing(['touch-target', 'min-h-10', 'flex'])).toEqual(['min-h-10']);
    expect(competing(['touch-target', 'max-lg:min-h-11'])).toEqual(['max-lg:min-h-11']); // the old ad-hoc spelling is redundant next to the utility
    expect(competing(['touch-target', 'lg:min-h-10', 'laptop:min-w-11'])).toEqual([]);
    expect(competing(['min-h-10'])).toEqual([]); // without the utility there is nothing to compete with
    expect(competing(['touch-target', 'tablet:min-h-6'])).toEqual(['tablet:min-h-6']);
    expect(competing(['touch-target', 'w-full', 'min-w-0'])).toEqual([]); // the shrink guard of a full-width control
    expect(competing(['touch-target', 'min-h-0'])).toEqual(['min-h-0']); // min-h-0 would cancel the 44 px height

  });

  it('classGroups reads className attributes and cn() calls, template parts included', () => {
    const src = [
      `const x = <div className={cn('touch-target a', cond && 'min-h-10')} />;`,
      `const v = cva(['touch-target', 'min-w-11']);`,
      `const t = <p className={\`touch-target \${y} min-h-9\`} />;`,
    ].join('\n');
    const groups = classGroups('x.tsx', src);
    expect(groups).toHaveLength(3);
    expect(groups.map((g) => competing(g.tokens).length)).toEqual([1, 1, 1]);
  });
});
