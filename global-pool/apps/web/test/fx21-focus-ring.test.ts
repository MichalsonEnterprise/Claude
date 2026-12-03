/**
 * fx21 / ds#1 — the focus ring that is never drawn.
 *
 * Tailwind v4: `.outline-none` (and `.outline-hidden`) set `--tw-outline-style: none` AND `outline-style: none`, while
 * `focus-visible:outline-2` only sets `outline-width: 2px` and takes its style from `var(--tw-outline-style)`. So an element
 * that carries BOTH `outline-none` and `focus-visible:outline-2` keeps `outline-style: none` and no ring is ever drawn
 * (verified in a real browser: e2e/fx21-focus-ring.spec.ts). The fix is to drop `outline-none` (the `outline-2` utility
 * replaces the UA outline by itself) or to add `focus-visible:outline-solid`.
 *
 * This test parses every source file under src/ (TypeScript AST, no type-check) and fails for the pattern: one class
 * "group" (a className attribute, a cn()/cva()/clsx() call, or a lone string) that contains an `outline-none` /
 * `outline-hidden` token together with a `focus(-visible):outline-<width>` token and no outline style token.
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

/** Every token of every string piece below `node` (string literals, template heads / middles / tails). */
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
const isClassAttr = (n: ts.Node): n is ts.JsxAttribute =>
  ts.isJsxAttribute(n) && ts.isIdentifier(n.name) && /(^class$|[cC]lassName$)/.test(n.name.text);
const isClassCall = (n: ts.Node): n is ts.CallExpression =>
  ts.isCallExpression(n) && ts.isIdentifier(n.expression) && CLASS_CALLEES.has(n.expression.text);

/** The class groups of one file: outermost className attributes / cn() calls, plus lone strings that carry an outline-none token. */
export function classGroups(file: string, text: string): { line: number; tokens: string[] }[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const groups: { line: number; tokens: string[] }[] = [];
  const at = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const visit = (n: ts.Node, inGroup: boolean) => {
    if (!inGroup && (isClassAttr(n) || isClassCall(n))) {
      groups.push({ line: at(n), tokens: tokensOf(n) });
      ts.forEachChild(n, (c) => visit(c, true));
      return;
    }
    if (!inGroup && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && /outline-(none|hidden)/.test(n.text)) {
      // a lone class string (a const, a ternary arm, an object value): its group is the nearest enclosing declaration / property
      let owner: ts.Node = n;
      while (owner.parent && !ts.isVariableDeclaration(owner) && !ts.isPropertyAssignment(owner) && !ts.isReturnStatement(owner) && !ts.isArrowFunction(owner)) owner = owner.parent;
      groups.push({ line: at(n), tokens: tokensOf(owner) });
    }
    ts.forEachChild(n, (c) => visit(c, inGroup));
  };
  visit(sf, false);
  return groups;
}

/** `outline-none` / `outline-hidden` anywhere in the variant chain. */
const NONE = /^(?:[a-z0-9_\-[\]&>*()]+:)*outline-(?:none|hidden)$/;
/** a focus (-visible) variant that sets only the outline WIDTH: `focus-visible:outline-2`, `…:outline-[3px]`. */
const WIDTH = /^(?:[a-z0-9_\-[\]&>*()]+:)*focus(?:-visible)?:(?:[a-z0-9_\-[\]&>*()]+:)*outline-(?:\d+|\[[^\]]+\])$/;
/** a utility that sets the outline STYLE explicitly (makes a width utility draw). */
const STYLE = /(?:^|:)outline-(?:solid|dashed|dotted|double)$/;

export function brokenRing(tokens: readonly string[]): boolean {
  return tokens.some((t) => NONE.test(t)) && tokens.some((t) => WIDTH.test(t)) && !tokens.some((t) => STYLE.test(t));
}

describe('fx21 ds#1 — no class group combines outline-none with a focus outline width', () => {
  it('the detector itself: flags the Tailwind v4 trap and accepts the safe forms', () => {
    expect(brokenRing('rounded-xs outline-none focus-visible:outline-2 focus-visible:outline-border-focus'.split(' '))).toBe(true);
    expect(brokenRing('outline-hidden focus:outline-2'.split(' '))).toBe(true);
    expect(brokenRing('focus-visible:outline-none focus-visible:outline-2'.split(' '))).toBe(true);
    expect(brokenRing('rounded-xs focus-visible:outline-2 focus-visible:outline-border-focus'.split(' '))).toBe(false); // no outline-none: the ring is drawn
    expect(brokenRing('outline-none focus-visible:outline-2 focus-visible:outline-solid'.split(' '))).toBe(false); // style set explicitly
    expect(brokenRing('outline-none focus-visible:shadow-focus-ring'.split(' '))).toBe(false); // a box-shadow ring, no outline width
    expect(brokenRing('outline-none'.split(' '))).toBe(false);
  });

  it('the AST walk sees multi-line cn() calls and ternary strings (not just one-line className strings)', () => {
    const src = `
      export const A = () => <button className={cn('rounded-xs',
        active && 'outline-none',
        'focus-visible:outline-2 focus-visible:outline-border-focus')} />;
      const B = cond ? 'outline-none hover:bg-x' : 'focus-visible:outline-2';
      const C = { ring: 'outline-none focus-visible:outline-2' };
    `;
    const groups = classGroups('x.tsx', src);
    expect(groups.some((g) => brokenRing(g.tokens))).toBe(true);
    expect(groups.filter((g) => brokenRing(g.tokens)).length).toBeGreaterThanOrEqual(2);
  });

  it('src/ has no element whose focus ring Tailwind v4 would silently drop', () => {
    const offenders: string[] = [];
    let groupsSeen = 0;
    for (const file of walk(SRC)) {
      const text = readFileSync(file, 'utf8');
      if (!/outline-(none|hidden)/.test(text)) continue;
      for (const g of classGroups(file, text)) {
        groupsSeen += 1;
        if (brokenRing(g.tokens)) offenders.push(`${relative(SRC, file)}:${g.line}`);
      }
    }
    expect(groupsSeen, 'the scan looked at the outline-none groups of src/').toBeGreaterThan(20);
    expect(offenders, 'outline-none + focus-visible:outline-<width> draws NO ring in Tailwind v4: drop outline-none or add focus-visible:outline-solid').toEqual([]);
  });
});
