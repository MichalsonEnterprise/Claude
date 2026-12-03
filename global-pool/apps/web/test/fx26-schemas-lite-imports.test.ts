/**
 * fx26 (re-verify runner#5 / webSkeptic#10) — the admin marketing scanner stays out of the player bundle.
 *
 * `@gp/shared/schemas` re-exports `marketing` (+ `marketing-copy` + `public-text`: the multilingual word lists, ~127 kB raw / 37 kB gzip) and
 * three modules that import them (`admin-growth`, `admin-games`, `admin-system`). A page that imports ONE value from that barrel bundles
 * all of it (schemas are top-level `z.object(…)` calls, which a bundler cannot drop), so the scanner used to enter ~190 routes, among them
 * the public `/`, `/sign-in` and `/games`. `@gp/shared/schemas-lite` is the same set of schemas without those modules.
 *
 * Rule pinned here: apart from the admin pages that really use a value of the scanner modules (components/admin/{marketing,affiliates,
 * games,system}/**), NO file under src/ imports `@gp/shared/schemas` at runtime. A type-only import (`import type { … }`) is erased by the
 * compiler and may use either path. The scan is an AST walk (imports, `export … from`, dynamic `import()`), not a text match.
 *
 * The rule has teeth in both directions: a player file that switches back fails, and an allowed admin file that no longer uses any scanner
 * module's value fails too (so the allow-list cannot rot into "anything goes").
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '..', 'src');
const SCHEMAS = join(import.meta.dirname, '..', '..', '..', 'packages', 'shared', 'src', 'schemas');
const FULL = '@gp/shared/schemas';
const LITE = '@gp/shared/schemas-lite';

/** The schema modules whose names are NOT in `@gp/shared/schemas-lite` (the scanner and its three importers). */
const SCANNER_MODULES = new Set(['marketing', 'marketing-copy', 'public-text', 'admin-growth', 'admin-games', 'admin-system']);
/** The only places a runtime import of the full barrel is allowed (admin pages that use a scanner module's value). */
const ALLOWED = /^components\/admin\/(?:marketing|affiliates|games|system)\//;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|mjs)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}

/** name → schema module, from the export declarations of packages/shared/src/schemas/*.ts. */
function exportOwners(): Map<string, string> {
  const owners = new Map<string, string>();
  for (const f of readdirSync(SCHEMAS)) {
    if (!f.endsWith('.ts') || f === 'index.ts' || f === 'lite.ts') continue;
    const mod = f.replace(/\.ts$/, '');
    const sf = ts.createSourceFile(f, readFileSync(join(SCHEMAS, f), 'utf8'), ts.ScriptTarget.Latest, true);
    sf.forEachChild((n) => {
      if (!ts.canHaveModifiers(n) || !ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return;
      if (ts.isVariableStatement(n)) {
        for (const d of n.declarationList.declarations) if (ts.isIdentifier(d.name)) owners.set(d.name.text, mod);
      } else if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isEnumDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) && n.name) {
        owners.set(n.name.text, mod);
      }
    });
  }
  return owners;
}
const OWNERS = exportOwners();

interface Use {
  line: number;
  /** names imported as VALUES (an `import type` declaration or a `type` specifier is not one). Empty for a pure side-effect / namespace import: see `bare`. */
  values: string[];
  /** `import '…'`, `import * as x`, `export * from`, `import('…')`: no name list, the whole module is loaded. */
  bare: boolean;
  /** a declaration that is not `import type` (so a bundler may keep it even when every specifier is a type). */
  notTypeDeclaration: boolean;
}

/** Every runtime-relevant use of `module` in one source file. */
export function usesOf(file: string, text: string, module: string): Use[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const at = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const out: Use[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && n.moduleSpecifier.text === module) {
      const c = n.importClause;
      if (!c) out.push({ line: at(n), values: [], bare: true, notTypeDeclaration: true });
      else if (!c.isTypeOnly) {
        const values: string[] = [];
        let bare = !!c.name;
        const nb = c.namedBindings;
        if (nb && ts.isNamespaceImport(nb)) bare = true;
        if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if (!el.isTypeOnly) values.push((el.propertyName ?? el.name).text);
        out.push({ line: at(n), values, bare, notTypeDeclaration: true });
      }
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) && n.moduleSpecifier.text === module && !n.isTypeOnly) {
      out.push({ line: at(n), values: [], bare: true, notTypeDeclaration: true });
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) && n.arguments[0].text === module) {
      out.push({ line: at(n), values: [], bare: true, notTypeDeclaration: true });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** Violations of the rule for one file (path relative to src/). */
export function violations(rel: string, text: string): string[] {
  const uses = usesOf(rel, text, FULL);
  if (uses.length === 0) return [];
  if (!ALLOWED.test(rel)) {
    return uses.map((u) => `${rel}:${u.line} imports ${FULL} at runtime: import from ${LITE} (or use \`import type\`)`);
  }
  // an allowed admin file must still use at least one value that only the full barrel has
  const names = uses.flatMap((u) => u.values);
  const hasScannerValue = names.some((n) => SCANNER_MODULES.has(OWNERS.get(n) ?? ''));
  return hasScannerValue ? [] : [`${rel} imports ${FULL} at runtime but uses no value of the scanner modules (${[...SCANNER_MODULES].join(', ')}): switch it to ${LITE}`];
}

describe('fx26 the scanner stays out of the player bundle', () => {
  it('no file outside the admin marketing / affiliates / games / system pages imports @gp/shared/schemas at runtime', () => {
    const files = walk(SRC);
    expect(files.length).toBeGreaterThan(500);
    const found = files.flatMap((f) => violations(relative(SRC, f).split('\\').join('/'), readFileSync(f, 'utf8')));
    expect(found).toEqual([]);
  });

  it('the lite entry is really used: many files import @gp/shared/schemas-lite at runtime', () => {
    let n = 0;
    for (const f of walk(SRC)) if (usesOf(f, readFileSync(f, 'utf8'), LITE).some((u) => u.values.length > 0)) n += 1;
    expect(n, 'files that import a value from @gp/shared/schemas-lite').toBeGreaterThanOrEqual(25);
  });

  it('the allow-list is not a free pass: every allowed file imports a value that only the full barrel has', () => {
    const allowedUsers = walk(SRC)
      .map((f) => ({ rel: relative(SRC, f).split('\\').join('/'), text: readFileSync(f, 'utf8') }))
      .filter((f) => ALLOWED.test(f.rel) && usesOf(f.rel, f.text, FULL).length > 0);
    expect(allowedUsers.length).toBeGreaterThanOrEqual(10);
    expect(allowedUsers.flatMap((f) => violations(f.rel, f.text))).toEqual([]);
  });

  describe('the checker itself (a rule that cannot fail proves nothing)', () => {
    it('flags a player file that imports a value from the full barrel', () => {
      expect(violations('components/auth/auth-dialog.tsx', `import { uuidSchema } from '${FULL}';\nexport const x = uuidSchema;`)).toHaveLength(1);
      expect(violations('lib/api/account.ts', `import { type KycFlowStep, ADMIN_REASON_CATEGORIES } from '${FULL}';`)).toHaveLength(1);
    });
    it('flags a bare, namespace, re-export and dynamic import of the full barrel', () => {
      expect(violations('components/x.tsx', `import '${FULL}';`)).toHaveLength(1);
      expect(violations('components/x.tsx', `import * as s from '${FULL}';`)).toHaveLength(1);
      expect(violations('components/x.tsx', `export * from '${FULL}';`)).toHaveLength(1);
      expect(violations('components/x.tsx', `export const load = () => import('${FULL}');`)).toHaveLength(1);
    });
    it('accepts type-only imports, the lite entry and an admin page that uses a scanner value', () => {
      expect(violations('components/auth/auth-dialog.tsx', `import type { KycFlowStep } from '${FULL}';`)).toEqual([]);
      expect(violations('components/auth/auth-dialog.tsx', `import { uuidSchema } from '${LITE}';`)).toEqual([]);
      expect(violations('components/admin/marketing/forms.tsx', `import { MARKETING_KINDS } from '${FULL}';`)).toEqual([]);
      expect(violations('components/admin/games/list-page.tsx', `import { GAME_STATUS_FILTERS } from '${FULL}';`)).toEqual([]);
    });
    it('flags an allowed admin page that only uses lite names (the allow-list must not rot)', () => {
      expect(violations('components/admin/marketing/forms.tsx', `import { uuidSchema } from '${FULL}';`)).toHaveLength(1);
    });
    it('knows which schema module owns a name (the owner table is not empty)', () => {
      expect(OWNERS.get('MARKETING_KINDS')).toBe('marketing');
      expect(OWNERS.get('GAME_STATUS_FILTERS')).toBe('admin-games');
      expect(OWNERS.get('uuidSchema')).toBe('common');
      expect(SCANNER_MODULES.has(OWNERS.get('ANNOUNCEMENT_LINK_HELP') ?? '')).toBe(true);
    });
  });
});
