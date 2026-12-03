/**
 * fx26 (re-verify webSkeptic#3) — `outline-none` on a focusable element must come with a VISIBLE replacement.
 *
 * Tailwind v4: `.outline-none` sets `outline-style: none`, so the global `:focus-visible { outline: 2px solid … }` rule of globals.css no
 * longer draws and, unless the same class list restores a ring, the keyboard user sees NOTHING. The wave-4 re-verification found two
 * more: the home FAQ accordion triggers (only `focus-visible:bg-surface-hover`, a 4 % wash, contrast 1.05 : 1; 0 changed pixels) and
 * `TabsContent` (the focused tabpanel of /provably-fair drew nothing).
 *
 * The rule, checked on every class group of src/ (a `className` attribute, a `cn()`/`cva()`/`clsx()` call, or a lone class string):
 * a group with an `outline-none` / `outline-hidden` token (any variant: `focus-visible:outline-none` counts) must also carry a visible
 * replacement — `focus(-visible):shadow-*`, `focus(-visible):ring*`, `focus(-visible):border-border-focus`, or an outline WIDTH with an
 * outline STYLE — OR be one of the reviewed exemptions below (each with its reason). A new exemption is a code-review decision, not an edit
 * of a regex. fx21's test/fx21-focus-ring.test.ts covers the sibling mistake (`outline-none` + `focus-visible:outline-2` with no style).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '..', 'src');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}

function tokensOf(node: ts.Node): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(...n.text.split(/\s+/));
    else if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) out.push(...n.text.split(/\s+/));
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out.filter(Boolean);
}

const CLASS_CALLEES = new Set(['cn', 'cva', 'clsx', 'twMerge', 'tv']);
const isClassAttr = (n: ts.Node): n is ts.JsxAttribute => ts.isJsxAttribute(n) && ts.isIdentifier(n.name) && /(^class$|[cC]lassName$)/.test(n.name.text);
const isClassCall = (n: ts.Node): n is ts.CallExpression => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && CLASS_CALLEES.has(n.expression.text);

export interface Group {
  line: number;
  tokens: string[];
  /** the whole class text, for matching an exemption */
  text: string;
}

/** The class groups of one file: outermost className attributes / cn() calls, plus lone strings that carry an outline-none token. */
export function classGroups(file: string, source: string): Group[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const groups: Group[] = [];
  const at = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const visit = (n: ts.Node, inGroup: boolean) => {
    if (!inGroup && (isClassAttr(n) || isClassCall(n))) {
      const tokens = tokensOf(n);
      groups.push({ line: at(n), tokens, text: tokens.join(' ') });
      ts.forEachChild(n, (c) => visit(c, true));
      return;
    }
    if (!inGroup && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && /outline-(none|hidden)/.test(n.text)) {
      groups.push({ line: at(n), tokens: n.text.split(/\s+/).filter(Boolean), text: n.text });
    }
    ts.forEachChild(n, (c) => visit(c, inGroup));
  };
  visit(sf, false);
  return groups;
}

/** `outline-none` / `outline-hidden` anywhere in the variant chain. */
const NONE = /(?:^|:)outline-(?:none|hidden)$/;
/** A visible replacement that does not depend on the outline: a ring / shadow / focus border, or an outline width together with a style. */
const REPLACEMENT = /^(?:[a-z0-9_\-[\]&>*()]+:)*focus(?:-visible)?:(?:shadow-focus-ring|shadow-\[[^\]]+\]|ring(?:-\d+|-\[[^\]]+\])?|ring-[a-z0-9-/]+|border-border-focus)$/;
const OUTLINE_WIDTH = /^(?:[a-z0-9_\-[\]&>*()]+:)*focus(?:-visible)?:outline-(?:\d+|\[[^\]]+\])$/;
const OUTLINE_STYLE = /(?:^|:)outline-(?:solid|dashed|dotted|double)$/;

/** True when the group switches the outline off and draws nothing in its place. */
export function lostFocusIndicator(tokens: readonly string[]): boolean {
  if (!tokens.some((t) => NONE.test(t))) return false;
  if (tokens.some((t) => REPLACEMENT.test(t))) return false;
  if (tokens.some((t) => OUTLINE_WIDTH.test(t)) && tokens.some((t) => OUTLINE_STYLE.test(t))) return false;
  return true;
}

/**
 * Reviewed exemptions. Each is a file plus a distinctive piece of the class text, and the REASON the element needs no own ring:
 *  - focus is moved to it by script only (a dialog / sheet / popover frame, a `main` with tabIndex -1, an error summary with tabIndex -1);
 *  - a wrapper paints the focus state (`has-[input:focus-visible]`, `focus-within`, the active OTP cell);
 *  - it is not reachable by keyboard at all (the roulette felt spots, tabIndex -1, are driven by the bet-slip buttons).
 */
const EXEMPT: { file: string; needle: string; reason: string }[] = [
  { file: 'components/account/kyc-flow/steps.tsx', needle: 'bg-status-danger-tint p-4 outline-none', reason: 'error summary: tabIndex -1, focused by script after a failed submit' },
  { file: 'components/auth/auth-ui.tsx', needle: 'shadow-elevation-4 outline-none', reason: 'Radix dialog frame (focus lands on it by script)' },
  { file: 'components/compliance/age-gate.tsx', needle: 'fixed top-1/2 left-1/2', reason: 'Radix dialog frame' },
  { file: 'components/compliance/geo-block.tsx', needle: 'flex-1 px-4 pt-6 pb-28 outline-none', reason: '<main tabIndex={-1}> skip-link / route-change target' },
  { file: 'components/shell/app-shell.tsx', needle: 'flex-1 px-4 pt-6 pb-16 outline-none', reason: '<main tabIndex={-1}> skip-link / route-change target' },
  { file: 'components/ui/dialog.tsx', needle: 'fixed top-1/2 left-1/2', reason: 'Radix dialog frame' },
  { file: 'components/ui/popover.tsx', needle: 'z-50 w-80 rounded-lg', reason: 'Radix popover frame' },
  { file: 'components/ui/sheet.tsx', needle: 'fixed z-50 flex flex-col bg-surface-overlay', reason: 'Radix sheet frame' },
  { file: 'components/ui/input.tsx', needle: 'h-full w-full min-w-0 flex-1 bg-transparent', reason: 'InputGroup paints `has-[input:focus-visible]:border-border-focus` + a 3 px halo' },
  { file: 'components/ui/otp-input.tsx', needle: 'absolute inset-0', reason: 'the hidden input: the active cell draws the border + halo' },
  { file: 'components/home/fairness.tsx', needle: 'min-w-0 flex-1 bg-transparent font-mono', reason: 'its <label> wrapper has `focus-within:border-border-focus`' },
  { file: 'components/design-system/account-admin-parts.tsx', needle: 'min-w-0 flex-1 bg-transparent text-text-primary outline-none placeholder', reason: 'its <label> wrapper has `focus-within:border-border-focus`' },
  { file: 'components/admin-a/command-palette.tsx', needle: 'h-14 flex-1 bg-transparent', reason: 'the only field of a modal search dialog, focused on open; a text field shows its caret and the result list follows aria-activedescendant' },
  { file: 'components/games/roulette/roulette-felt.tsx', needle: 'absolute z-10 rounded-full outline-none', reason: 'tabIndex -1: the felt spots are not keyboard targets, the bet-slip buttons are' },
];

const exempt = (file: string, g: Group) => EXEMPT.some((e) => e.file === file && g.text.includes(e.needle));

function offenders() {
  const out: string[] = [];
  let withNone = 0;
  const used = new Set<number>();
  for (const f of walk(SRC)) {
    const rel = relative(SRC, f).split('\\').join('/');
    const text = readFileSync(f, 'utf8');
    if (!/outline-(none|hidden)/.test(text)) continue;
    for (const g of classGroups(rel, text)) {
      if (!g.tokens.some((t) => NONE.test(t))) continue;
      withNone += 1;
      const idx = EXEMPT.findIndex((e) => e.file === rel && g.text.includes(e.needle));
      if (idx >= 0) used.add(idx);
      if (lostFocusIndicator(g.tokens) && !exempt(rel, g)) out.push(`${rel}:${g.line}  ${g.text.slice(0, 140)}`);
    }
  }
  return { out, withNone, used };
}

describe('fx26 outline-none needs a visible replacement', () => {
  it('no class group switches the outline off without drawing a ring, a shadow or a focus border in its place', () => {
    const { out, withNone } = offenders();
    expect(withNone, 'the scan found the class groups that carry outline-none').toBeGreaterThan(40);
    expect(out).toEqual([]);
  });

  it('every reviewed exemption still matches a class group (a stale entry would hide a future mistake)', () => {
    const { used } = offenders();
    const stale = EXEMPT.filter((_, i) => !used.has(i)).map((e) => `${e.file}: ${e.needle}`);
    expect(stale).toEqual([]);
  });

  it('the home FAQ trigger and TabsContent carry no outline-none any more and draw an outline of their own', () => {
    for (const file of ['components/home/faq.tsx', 'components/ui/tabs.tsx']) {
      const text = readFileSync(join(SRC, file), 'utf8');
      const groups = classGroups(file, text);
      expect(groups.some((g) => g.tokens.some((t) => NONE.test(t))), `${file}: outline-none is gone`).toBe(false);
      const ring = groups.find((g) => g.tokens.includes('focus-visible:outline-2'));
      expect(ring, `${file}: a class group with focus-visible:outline-2`).toBeDefined();
      expect(ring!.tokens, `${file}: offset + colour`).toEqual(
        expect.arrayContaining([expect.stringMatching(/^focus-visible:-?outline-offset-2$/), 'focus-visible:outline-border-focus']),
      );
    }
  });

  describe('the checker itself', () => {
    it('flags the two defects the re-verification found (outline-none + a weak wash; a bare outline-none)', () => {
      expect(lostFocusIndicator('flex min-h-[72px] w-full outline-none hover:bg-surface-hover focus-visible:bg-surface-hover'.split(' '))).toBe(true);
      expect(lostFocusIndicator(['outline-none'])).toBe(true);
      expect(lostFocusIndicator(['focus-visible:outline-none', 'focus-visible:underline'])).toBe(true);
      // the fx21 trap: a width without a style draws nothing next to outline-none
      expect(lostFocusIndicator(['outline-none', 'focus-visible:outline-2'])).toBe(true);
    });
    it('accepts a ring, a shadow ring, a focus border, or a width with a style', () => {
      expect(lostFocusIndicator(['outline-none', 'focus-visible:shadow-focus-ring'])).toBe(false);
      expect(lostFocusIndicator(['outline-none', 'focus-visible:ring-2', 'focus-visible:ring-border-focus'])).toBe(false);
      expect(lostFocusIndicator(['outline-none', 'focus-visible:border-border-focus'])).toBe(false);
      expect(lostFocusIndicator(['outline-none', 'focus-visible:outline-2', 'focus-visible:outline-solid'])).toBe(false);
      expect(lostFocusIndicator(['focus-visible:outline-2', 'focus-visible:outline-offset-2'])).toBe(false); // no outline-none at all
    });
    it('reads class groups out of className, cn() and lone strings', () => {
      const src = `export const A = () => <button className="outline-none hover:underline" />;\nconst b = cn('x', cond && 'outline-none');\nconst c = { k: 'rounded outline-none' };`;
      const groups = classGroups('x.tsx', src);
      expect(groups.filter((g) => g.tokens.some((t) => NONE.test(t))).length).toBe(3);
    });
  });
});
