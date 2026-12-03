import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import * as full from '../src/schemas';
import * as lite from '../src/schemas/lite';

/**
 * fx26 (re-verify runner#5 / webSkeptic#10): `@gp/shared/schemas-lite` is the schema barrel WITHOUT the admin marketing scanner
 * (public-text + marketing-copy + marketing and the three modules that import them). It exists so player-side code does not
 * bundle ~127 kB (37 kB gzip) of multilingual word lists for a feature only the admin console uses.
 *
 * Three facts are pinned here:
 *  1. the import graph of lite.ts never reaches the scanner modules (a new schema module that imports one cannot be added to lite);
 *  2. every name lite exports is the SAME binding the full barrel exports (a player file switches its import path and nothing else);
 *  3. lite is what the barrel minus the scanner closure is: no name the barrel exports from a module outside the scanner closure is
 *     missing from lite (so a new module added to index.ts and forgotten in lite.ts fails here).
 */
const SCHEMAS = join(import.meta.dirname, '..', 'src', 'schemas');
const SCANNER = new Set(['public-text', 'marketing-copy', 'marketing']);

/** `./x` specifiers of a schema module (value imports and `export * from`; type-only imports are erased and carry nothing). */
function localImports(name: string): string[] {
  const text = readFileSync(join(SCHEMAS, `${name}.ts`), 'utf8');
  const sf = ts.createSourceFile(`${name}.ts`, text, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  sf.forEachChild((n) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && n.moduleSpecifier.text.startsWith('./')) {
      if (n.importClause?.isTypeOnly) return;
      out.push(n.moduleSpecifier.text.slice(2));
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) && n.moduleSpecifier.text.startsWith('./')) {
      if (n.isTypeOnly) return;
      out.push(n.moduleSpecifier.text.slice(2));
    }
  });
  return out;
}

function closure(entry: string): Set<string> {
  const seen = new Set<string>();
  const visit = (m: string) => {
    if (seen.has(m)) return;
    seen.add(m);
    for (const d of localImports(m)) visit(d);
  };
  visit(entry);
  seen.delete(entry);
  return seen;
}

describe('fx26 @gp/shared/schemas-lite', () => {
  it('its import graph never reaches the scanner modules', () => {
    const reach = closure('lite');
    expect([...reach].filter((m) => SCANNER.has(m))).toEqual([]);
    // and it really is a graph with content (a broken parse would pass the line above)
    expect(reach.size).toBeGreaterThanOrEqual(10);
    expect(reach.has('auth')).toBe(true);
  });

  it('the modules the barrel keeps for itself are exactly the scanner closure: marketing, public-text, marketing-copy and their three importers', () => {
    const barrel = localImports('index');
    const inLite = new Set(localImports('lite'));
    const onlyFull = barrel.filter((m) => !inLite.has(m)).sort();
    // each of them reaches the scanner (so leaving it out of lite is not a mistake) …
    for (const m of onlyFull) {
      expect(SCANNER.has(m) || [...closure(m)].some((d) => SCANNER.has(d)), `${m} does not reach the scanner: add it to lite.ts`).toBe(true);
    }
    // … and no module that does NOT reach the scanner was left out of lite
    expect(onlyFull).toEqual(['admin-games', 'admin-growth', 'admin-system', 'marketing']);
    // lite carries no module the barrel does not
    expect([...inLite].filter((m) => !barrel.includes(m))).toEqual([]);
  });

  it('every name lite exports is the same binding as the full barrel exports', () => {
    const names = Object.keys(lite);
    expect(names.length).toBeGreaterThan(100);
    const different = names.filter((n) => (lite as Record<string, unknown>)[n] !== (full as Record<string, unknown>)[n]);
    expect(different).toEqual([]);
  });

  it('the scanner entry points are NOT exported by lite (they stay on the full barrel)', () => {
    const l = lite as Record<string, unknown>;
    for (const n of ['plainPublicText', 'publicTextProblem', 'publicTextIssue', 'scanMarketingCopy', 'MARKETING_KINDS', 'ANNOUNCEMENT_TYPES', 'CMS_CATEGORIES', 'GAME_STATUS_FILTERS', 'SYSTEM_REASON_CATEGORIES', 'AFFILIATE_STATUS_LABEL']) {
      expect(l[n], `${n} must not be in lite`).toBeUndefined();
    }
    const f = full as Record<string, unknown>;
    for (const n of ['MARKETING_KINDS', 'ANNOUNCEMENT_TYPES', 'GAME_STATUS_FILTERS', 'SYSTEM_REASON_CATEGORIES', 'AFFILIATE_STATUS_LABEL']) {
      expect(f[n], `${n} stays on the full barrel`).toBeDefined();
    }
  });

  it('the names the player pages use are in lite', () => {
    const l = lite as Record<string, unknown>;
    for (const n of ['uuidSchema', 'isEvmAddress', 'isSolanaAddress', 'adminReasonSchema', 'ErrorCode', 'DEFAULT_PAGE_SIZE']) {
      expect(l[n], `${n} is in lite`).toBeDefined();
    }
  });
});
