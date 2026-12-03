/**
 * fx25 (web#7) — the Privy entries of the storage inventory are checked against the Privy SDK that is installed: every key we
 * list as Privy's must appear in the SDK's own code, so a typo (or a key Privy renamed in a new version) fails here instead of
 * leaving the cookie policy wrong. Skipped (not failed) when the SDK is not installed. The purposes are inferred from the names and
 * the SDK code; nothing here observes the SDK at runtime (Privy is not loaded in the DEMO build).
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { STORAGE_INVENTORY } from '@/components/legal/storage-inventory';

function sdkDirs(): string[] {
  const out: string[] = [];
  const react = path.resolve(__dirname, '../node_modules/@privy-io/react-auth');
  if (!fs.existsSync(react)) return out;
  const real = fs.realpathSync(react);
  out.push(path.join(real, 'dist'));
  const scope = path.dirname(real); // …/node_modules/@privy-io
  for (const e of fs.existsSync(scope) ? fs.readdirSync(scope) : []) {
    if (e === 'js-sdk-core') out.push(path.join(fs.realpathSync(path.join(scope, e)), 'dist'));
  }
  return out.filter((d) => fs.existsSync(d));
}

function jsFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) jsFiles(p, out);
    else if (/\.(c|m)?js$/.test(e.name)) out.push(p);
  }
  return out;
}

const dirs = sdkDirs();

describe('web#7 — the Privy keys in the inventory exist in the installed Privy SDK', () => {
  it.skipIf(dirs.length === 0)('every privy-only key (or prefix) appears in @privy-io/react-auth or @privy-io/js-sdk-core', () => {
    const code = dirs.flatMap((d) => jsFiles(d)).map((f) => fs.readFileSync(f, 'utf8'));
    const missing = STORAGE_INVENTORY.filter((i) => i.scope === 'privy-only')
      .filter((i) => !code.some((c) => c.includes(i.key)))
      .map((i) => i.key);
    expect(missing).toEqual([]);
  });

  it('the inventory lists Privy entries at all (a guard against this file passing vacuously)', () => {
    expect(STORAGE_INVENTORY.filter((i) => i.scope === 'privy-only').length).toBeGreaterThanOrEqual(19);
  });
});
