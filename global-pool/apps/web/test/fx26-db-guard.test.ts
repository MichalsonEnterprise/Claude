/**
 * fx26 (re-verify webSkeptic#9) — the e2e database guards read the whole URL, not only its host and path.
 *
 * libpq lets the query string of a connection URI override the authority and the path: `postgresql://postgres@127.0.0.1/globalpool_f26?host=/tmp&dbname=prod`
 * connects to whatever `host` / `dbname` say. The guards (`assertDemoDatabase`, `requireExplicitDatabase`, `requireScratchDatabase`)
 * used to check hostname and pathname only, so such a URL passed and reached `psql` (and `scratch-fixtures.ts`, which runs
 * `ALTER TABLE game_results DISABLE TRIGGER …`). Now every query parameter except Prisma's `schema=public` is refused, by all three.
 *
 * The test also proves ITS OWN teeth: it runs the same URLs through the pre-fix guard (the path-only check, reproduced below) and shows
 * that it accepts them, so the failure is not an artefact of a typo in the test.
 */
import { describe, expect, it } from 'vitest';

import { assertDemoDatabase, requireExplicitDatabase, requireScratchDatabase } from '../e2e/helpers/db-guard';

const BASE = 'postgresql://postgres@127.0.0.1:5432/globalpool_f26';
const noReal = { REAL_MONEY_ENABLED: undefined };

/** The guard as it was before fx26: protocol + database name + hostname, no look at the query. */
function oldGuard(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  if (!/^postgres(?:ql)?:$/.test(url.protocol)) throw new Error('protocol');
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!/^globalpool(?:_(?!.*prod)[a-z0-9]{2,24})?$/.test(database)) throw new Error('name');
  if (!new Set(['', 'localhost', '127.0.0.1', '::1', '[::1]']).has(url.hostname.toLowerCase())) throw new Error('host');
  return database;
}

const BYPASSES = [
  `${BASE}?host=db.example.com`,
  `${BASE}?hostaddr=10.0.0.5`,
  `${BASE}?dbname=postgres`,
  `${BASE}?port=5433`,
  `${BASE}?service=prod`,
  `${BASE}?HOST=db.example.com`,
  `${BASE}?Host=/var/run/postgresql`,
  `${BASE}?%68ost=db.example.com`, // percent-encoded key
  `${BASE}?host`, // a key with no value
  `${BASE}?schema=public&host=db.example.com`, // the allowed parameter next to a forbidden one
  `${BASE}?schema=other`, // schema is allowed only as `public`
  `${BASE}?options=-csearch_path%3Dother`,
  `${BASE}?sslmode=disable`,
];

describe('fx26 db-guard refuses a query string that libpq would honour', () => {
  it('the pre-fix guard accepted every one of these URLs (the test can fail)', () => {
    for (const u of BYPASSES) expect(oldGuard(u), u).toBe('globalpool_f26');
  });

  it.each(BYPASSES)('assertDemoDatabase refuses %s', (u) => {
    expect(() => assertDemoDatabase(u, noReal)).toThrow(/query parameter/);
  });

  it('requireExplicitDatabase and requireScratchDatabase refuse them too (they call the same check)', () => {
    for (const u of BYPASSES) {
      expect(() => requireExplicitDatabase(u, noReal), u).toThrow(/query parameter/);
      expect(() => requireScratchDatabase(u, noReal), u).toThrow(/query parameter/);
    }
  });

  it('the message names the parameter that was refused (so the person knows what to remove)', () => {
    expect(() => assertDemoDatabase(`${BASE}?hostaddr=10.0.0.5`, noReal)).toThrow(/"hostaddr"/);
    expect(() => assertDemoDatabase(`${BASE}?service=prod`, noReal)).toThrow(/"service"/);
  });
});

describe('fx26 db-guard still accepts the URLs the helpers really use', () => {
  it('a plain local DEMO url, with and without Prisma schema=public (any case)', () => {
    expect(assertDemoDatabase(BASE, noReal).database).toBe('globalpool_f26');
    expect(assertDemoDatabase(`${BASE}?schema=public`, noReal).database).toBe('globalpool_f26');
    expect(assertDemoDatabase(`${BASE}?SCHEMA=PUBLIC`, noReal).database).toBe('globalpool_f26');
    expect(assertDemoDatabase('postgresql://postgres@localhost:5432/globalpool_test?schema=public', noReal).database).toBe('globalpool_test');
    expect(requireExplicitDatabase(BASE, noReal).database).toBe('globalpool_f26');
    expect(requireScratchDatabase(`${BASE}?schema=public`, noReal).database).toBe('globalpool_f26');
  });

  it('the old refusals are intact: remote host, production-looking name, shared database for a scratch helper, real money on', () => {
    expect(() => assertDemoDatabase('postgresql://postgres@db.example.com:5432/globalpool_f26', noReal)).toThrow(/not this machine/);
    expect(() => assertDemoDatabase('postgresql://postgres@127.0.0.1:5432/globalpool_prod', noReal)).toThrow(/known dev/);
    expect(() => requireScratchDatabase('postgresql://postgres@127.0.0.1:5432/globalpool', noReal)).toThrow(/shared database/);
    expect(() => assertDemoDatabase(BASE, { REAL_MONEY_ENABLED: 'true' })).toThrow(/REAL_MONEY_ENABLED/);
  });
});
