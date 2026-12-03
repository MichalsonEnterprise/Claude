/**
 * fx22 — the e2e helpers themselves (wave-4 fix round, apps/web/e2e/helpers). Finding ids refer to
 * docs/reports-p1-interfaces-verify-all.json.
 *
 *  runner#1  every spec starts as a RETURNING visitor (cookie banner answered, 18+ gate confirmed) through ONE helper; the state it
 *            writes is the one the app itself reads as "answered"; the specs that test the banner / gate opt out explicitly
 *  runner#2  fixtures that cannot be removed by an ordinary DELETE live in one scratch-only helper (never the shared databases)
 *  runner#13 PW_OUTPUT_DIR gives every run its own output folder
 *  ds#11     a helper that WRITES never falls back to the shared default database; a platform-wide switch runs against the
 *            caller's own scratch copy only
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { COOKIE_CONSENT_KEY, COOKIE_CONSENT_VERSION, parseConsent } from '../src/components/legal/cookie-storage';
import { AGE_COOKIE as APP_AGE_COOKIE, AGE_STORAGE_KEY as APP_AGE_KEY, readAgeConfirmation } from '../src/components/compliance/storage';
import {
  AGE_COOKIE,
  AGE_STORAGE_KEY,
  COOKIE_CONSENT_KEY as E2E_CONSENT_KEY,
  COOKIE_CONSENT_VERSION as E2E_CONSENT_VERSION,
  FIRST_VISIT,
  consentRecord,
  returningVisitor,
} from '../e2e/helpers/browser-state';
import { assertDemoDatabase, requireExplicitDatabase, requireScratchDatabase } from '../e2e/helpers/db-guard';

const E2E_DIR = path.resolve(import.meta.dirname, '..', 'e2e');
const NOW = new Date('2026-12-02T12:00:00Z');

function specFiles(): string[] {
  const out: string[] = [];
  for (const dir of [E2E_DIR, path.join(E2E_DIR, 'integration')])
    for (const f of readdirSync(dir)) if (f.endsWith('.spec.ts')) out.push(path.join(dir, f));
  return out;
}
const rel = (f: string) => path.relative(E2E_DIR, f);

describe('runner#1 — the returning-visitor state is the one the app reads as "answered"', () => {
  it('uses the same storage keys and consent version as the app', () => {
    expect(E2E_CONSENT_KEY).toBe(COOKIE_CONSENT_KEY);
    expect(E2E_CONSENT_VERSION).toBe(COOKIE_CONSENT_VERSION);
    expect(AGE_COOKIE).toBe(APP_AGE_COOKIE);
    expect(AGE_STORAGE_KEY).toBe(APP_AGE_KEY);
  });

  it('the consent record is a valid choice with EVERY optional category off (never accept-all, never pre-ticked)', () => {
    const parsed = parseConsent(consentRecord(NOW));
    expect(parsed).not.toBeNull();
    expect(parsed).toMatchObject({ v: 1, functional: false, analytics: false, marketing: false });
  });

  it('writes the record for the web origin and the 18+ confirmation as cookie AND localStorage', () => {
    const state = returningVisitor('http://localhost:3322', { now: NOW });
    expect(state.origins).toHaveLength(1);
    expect(state.origins[0]!.origin).toBe('http://localhost:3322');
    const ls = Object.fromEntries(state.origins[0]!.localStorage.map((e) => [e.name, e.value]));
    expect(Object.keys(ls).sort()).toEqual([AGE_STORAGE_KEY, COOKIE_CONSENT_KEY].sort());
    expect(state.cookies).toHaveLength(1);
    expect(state.cookies[0]).toMatchObject({ name: AGE_COOKIE, domain: 'localhost', path: '/', sameSite: 'Lax', secure: false });
  });

  it('the app itself reads that state as a confirmed 18+ visitor who answered the banner', () => {
    const state = returningVisitor('http://localhost:3322', { now: NOW });
    const ls = Object.fromEntries(state.origins[0]!.localStorage.map((e) => [e.name, e.value]));
    // the consent: the app's own parser accepts the stored string
    expect(parseConsent(ls[COOKIE_CONSENT_KEY])).not.toBeNull();
    // the age gate, once through the cookie and once through localStorage (either one counts)
    const now = NOW.getTime() + 60_000;
    const viaCookie = readAgeConfirmation({
      getCookie: () => `${state.cookies[0]!.name}=${state.cookies[0]!.value}`,
      setCookie: () => undefined,
      local: null,
      session: null,
      now: () => now,
      secure: false,
    });
    expect(viaCookie).toMatchObject({ country: 'PT' });
    const viaStorage = readAgeConfirmation({
      getCookie: () => '',
      setCookie: () => undefined,
      local: { getItem: (k) => ls[k] ?? null, setItem: () => undefined, removeItem: () => undefined },
      session: null,
      now: () => now,
      secure: false,
    });
    expect(viaStorage).toMatchObject({ country: 'PT' });
  });

  it('falls back to the dev default origin, and a first visit has nothing stored', () => {
    expect(returningVisitor(undefined, { now: NOW }).origins[0]!.origin).toBe(new URL(process.env.E2E_BASE_URL || 'http://localhost:3000').origin);
    expect(FIRST_VISIT).toEqual({ cookies: [], origins: [] });
  });

  it('ONE helper: every spec takes `test` from helpers/test (directly or through integration/_journey), except the specs whose authors own their browser state', () => {
    // fx20 / fx21 / ds-tablet specs are written and edited by other owners and set their own consent / gate state.
    const OWN_STATE = /^(ds-tablet|fx20-|fx21-)/;
    const offenders: string[] = [];
    for (const f of specFiles()) {
      if (OWN_STATE.test(path.basename(f))) continue;
      const src = readFileSync(f, 'utf8');
      const playwrightImports = [...src.matchAll(/import\s+(?!type\b)\{([^}]*)\}\s+from\s+'@playwright\/test'/g)];
      for (const m of playwrightImports) {
        if (m[1]!.split(',').some((s) => s.trim() === 'test')) offenders.push(`${rel(f)}: imports test from '@playwright/test'`);
      }
      const usesTest = /\btest(\.describe|\.use|\.step|\.beforeAll|\.afterAll|\.beforeEach|\.setTimeout|\.skip|\.fixme|\.slow)?\(/.test(src);
      const fromShared = /import\s+\{[^}]*\btest\b[^}]*\}\s+from\s+'(\.\.?\/)+(helpers\/test|integration\/_journey|_journey)'/.test(src);
      if (usesTest && !fromShared) offenders.push(`${rel(f)}: does not take test from helpers/test or integration/_journey`);
    }
    expect(offenders).toEqual([]);
  });

  it('the specs that test the banner or the age gate opt out explicitly', () => {
    const mustOptOut = ['gates.spec.ts', 'public-b.spec.ts'];
    for (const name of mustOptOut) {
      const src = readFileSync(path.join(E2E_DIR, name), 'utf8');
      expect(src, `${name} tests the banner / gate and says so`).toMatch(/firstVisit:\s*true/);
    }
  });
});

describe('ds#11 / runner#2 — writes never fall back to the shared database; platform-wide switches run on a scratch copy', () => {
  const OWN = 'postgresql://postgres@127.0.0.1:5432/globalpool_fx22';
  const noReal = {} as Record<string, string | undefined>;

  it('a helper that writes needs an explicit E2E_DATABASE_URL (no default)', () => {
    expect(() => requireExplicitDatabase(undefined, noReal)).toThrow(/E2E_DATABASE_URL must be set explicitly/);
    expect(() => requireExplicitDatabase('', noReal)).toThrow(/must be set explicitly/);
    expect(requireExplicitDatabase(OWN, noReal)).toEqual({ database: 'globalpool_fx22' });
  });

  it('it still refuses what assertDemoDatabase refuses (remote host, production-looking name, real money on)', () => {
    expect(() => requireExplicitDatabase('postgresql://postgres@db.example.com:5432/globalpool_fx22', noReal)).toThrow(/not this machine/);
    expect(() => requireExplicitDatabase('postgresql://postgres@127.0.0.1:5432/globalpool_prod', noReal)).toThrow(/not a known dev/);
    expect(() => requireExplicitDatabase(OWN, { REAL_MONEY_ENABLED: 'true' })).toThrow(/REAL_MONEY_ENABLED=true/);
    expect(() => assertDemoDatabase('not a url', noReal)).toThrow(/not a postgresql/);
  });

  it('a platform-wide switch (J7 circuit breaker) and the append-only fixtures need the caller’s OWN scratch database', () => {
    expect(requireScratchDatabase(OWN, noReal)).toEqual({ database: 'globalpool_fx22' });
    // the shared dev database, the orchestrator's suite database, and the default (none) are all refused
    expect(() => requireScratchDatabase('postgresql://postgres@127.0.0.1:5432/globalpool', noReal)).toThrow(/shared database/);
    expect(() => requireScratchDatabase('postgresql://postgres@127.0.0.1:5432/globalpool_test', noReal)).toThrow(/shared database/);
    expect(() => requireScratchDatabase(undefined, noReal)).toThrow(/must be set explicitly/);
    expect(() => requireScratchDatabase('postgresql://postgres@db.example.com:5432/globalpool_fx22', noReal)).toThrow(/not this machine/);
    expect(() => requireScratchDatabase('postgresql://postgres@127.0.0.1:5432/globalpool_fx22_test', noReal)).toThrow();
  });

  it('J7 asks for a scratch database before anything else, and a failed restore fails the journey', () => {
    const src = readFileSync(path.join(E2E_DIR, 'integration', 'j7-admin-pool-monitoring.spec.ts'), 'utf8');
    expect(src).toMatch(/test\.beforeAll\(async \(\) => \{\s*ownScratchDatabase\(\);/);
    // the guard runs before the round helper can write anything
    expect(src.indexOf('ownScratchDatabase();')).toBeLessThan(src.indexOf('await ensureOpenRound();'));
    // the old behaviour swallowed a failed restore into an annotation only
    expect(src).not.toMatch(/\.catch\(\(e\) =>\s*testInfo\.annotations\.push\(\{ type: 'cleanup'/);
    expect(src).toMatch(/could NOT put the pool circuit breaker back/);
    expect(src).toMatch(/throw new Error\(bodyFailed/);
  });

  it('the journey helper checks the database on every read and routes writes through psqlWrite', () => {
    const journey = readFileSync(path.join(E2E_DIR, 'integration', '_journey.ts'), 'utf8');
    expect(journey).toMatch(/export function psql\(sql: string\): string \{\s*assertDemoDatabase\(DB\);/);
    expect(journey).toMatch(/export function psqlWrite[\s\S]*?requireExplicitDatabase\(url\)/);
    expect(journey).toMatch(/export function ownScratchDatabase[\s\S]*?requireScratchDatabase\(process\.env\.E2E_DATABASE_URL\)/);
  });

  it('no spec or helper writes through the read helper `psql` (UPDATE / INSERT / DELETE / SET go through psqlWrite)', () => {
    const files: string[] = [...specFiles()];
    for (const dir of [path.join(E2E_DIR, 'helpers')]) for (const f of readdirSync(dir)) if (f.endsWith('.ts')) files.push(path.join(dir, f));
    const writers: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/(?<![A-Za-z_.])psql\(\s*([`'"])(?=([\s\S]{0,80}))/g)) {
        const head = m[2]!.trim().toLowerCase();
        if (!/^(select|with)\b/.test(head)) writers.push(`${rel(f)}: psql(${m[1]}${head.slice(0, 30)}`);
      }
    }
    // the only literal-less definitions are the helpers themselves
    expect(writers).toEqual([]);
  });
});

describe('runner#2 — a spec that changes a game limit puts it back through the four-eyes flow', () => {
  it('the specs that approve a maximum-bet change remember the limits first and restore them in afterAll', () => {
    for (const name of ['admin-games.spec.ts', 'fx13-admin-ui.spec.ts']) {
      const src = readFileSync(path.join(E2E_DIR, name), 'utf8');
      expect(src, name).toMatch(/rememberMaxBets\(/);
      expect(src, name).toMatch(/test\.afterAll\([\s\S]*?restoreMaxBets\(/);
    }
  });

  it('the restore is a new version proposed by one admin and approved by ANOTHER (never a database edit)', () => {
    const helper = readFileSync(path.join(E2E_DIR, 'helpers', 'game-limits.ts'), 'utf8');
    expect(helper).toMatch(/\/admin\/games\/config\/\$\{slug\}\/changes/);
    expect(helper).toMatch(/\/admin\/games\/requests\/\$\{String\(proposed\.body\.approvalId\)\}\/decision/);
    expect(helper).toMatch(/adminToken\(request, proposer\)[\s\S]*adminToken\(request, approver\)/);
    // fx26 (webSkeptic#14): no SQL at all any more. A request the spec left pending is WITHDRAWN through the API by its requester
    // (it used to be cancelled with `update admin_approvals`, which skipped the audit row); test/fx26-restore-max-bets.test.ts pins the rest.
    expect(helper).not.toMatch(/psqlWrite|psql\(/);
    expect(helper).toMatch(/\/admin\/games\/requests\/\$\{r\.approvalId\}\/withdraw/);
  });

  it('fx9 proposes an ordinary limit (never the narrowest bound) and fails loudly when its clean-up does not work', () => {
    const src = readFileSync(path.join(E2E_DIR, 'fx9-admin-ui.spec.ts'), 'utf8');
    expect(src).not.toMatch(/bounds\.maxBet\.min;?\s*$/m);
    expect(src).toMatch(/\['500\.00', '400\.00'\]\.find/);
    expect(src).toMatch(/the clean-up withdraw/);
  });
});

describe('ds#11 — the community fixture refuses a database that is not the caller’s own scratch copy', () => {
  const saved = process.env.E2E_DATABASE_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.E2E_DATABASE_URL;
    else process.env.E2E_DATABASE_URL = saved;
    vi.resetModules();
  });

  it('seeding and removing refuse the shared databases before any SQL is sent', async () => {
    const fx = await import('../e2e/helpers/scratch-fixtures');
    for (const shared of ['globalpool', 'globalpool_test']) {
      process.env.E2E_DATABASE_URL = `postgresql://postgres@127.0.0.1:5432/${shared}`;
      expect(() => fx.removeSeededDemoWins(), shared).toThrow(/shared database/);
      expect(() => fx.seedSettledDemoWin('7d1f5b0e-0000-4000-8000-000000000001', '10.00', '20.00'), shared).toThrow(/shared database/);
      expect(() => fx.gameResultsGuardEnabled(), shared).toThrow(/shared database/);
    }
    delete process.env.E2E_DATABASE_URL;
    expect(() => fx.removeSeededDemoWins()).toThrow(/must be set explicitly/);
  });

  it('the seeded row is written for a uuid user with plain decimals only', async () => {
    process.env.E2E_DATABASE_URL = 'postgresql://postgres@127.0.0.1:5432/globalpool_fx22';
    const fx = await import('../e2e/helpers/scratch-fixtures');
    expect(() => fx.seedSettledDemoWin("x'; drop table users; --", '10.00', '20.00')).toThrow(/not a uuid/);
    expect(() => fx.seedSettledDemoWin('7d1f5b0e-0000-4000-8000-000000000001', '10.00', '1e9')).toThrow(/plain decimals/);
    expect(fx.COMMUNITY_FIXTURE_CLIENT_SEED).toBe('community-e2e');
  });
});

describe('runner#13 — every run can have its own Playwright output folder', () => {
  const saved = process.env.PW_OUTPUT_DIR;
  afterEach(() => {
    if (saved === undefined) delete process.env.PW_OUTPUT_DIR;
    else process.env.PW_OUTPUT_DIR = saved;
    vi.resetModules();
  });

  it('PW_OUTPUT_DIR wins; without it the folder is unchanged', async () => {
    process.env.PW_OUTPUT_DIR = '/tmp/gp-fx22/pw-out-unit';
    vi.resetModules();
    expect(((await import('../playwright.config')).default as { outputDir: string }).outputDir).toBe('/tmp/gp-fx22/pw-out-unit');
    delete process.env.PW_OUTPUT_DIR;
    vi.resetModules();
    expect(((await import('../playwright.config')).default as { outputDir: string }).outputDir).toBe('./test-results/e2e');
    process.env.PW_OUTPUT_DIR = '   ';
    vi.resetModules();
    expect(((await import('../playwright.config')).default as { outputDir: string }).outputDir).toBe('./test-results/e2e');
  });
});
