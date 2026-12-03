/**
 * fx24 (wave-4 re-verification, runner#12): every route of the API answers an EXPLICIT Cache-Control, found by walking the registered
 * controllers (not a hand-kept list), so a new route cannot forget it.
 *
 *  - every player GET route (behind `PlayerAuth` / `PlayerPolicy`): `private, no-store` — `GET /history/transactions/export` used to say
 *    `no-store` alone (72 of 73 sent the full value);
 *  - every public GET route: the table of `common/cache-control.ts` (`no-cache` / `no-store`), or a route's own revalidating header
 *    (`public, no-cache`, `private, no-cache`), never a `max-age`; the routes the verifier listed (/compliance/region,
 *    /marketing/announcements, /marketing/pages, /games/orbit-rush/rounds + /stats, /config/chains, /health, /pool/rounds/:n/chain …)
 *    are in the table; `/compliance/region` and `/compliance/geo` also declare the CDN country header in `Vary`;
 *  - an error envelope is `no-store` (also the error of a `no-cache` route), `/admin` is `private, no-store`;
 *  - docs/API.md carries the table.
 */
import fs from 'node:fs';
import path from 'node:path';

import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PUBLIC_CACHE_POLICIES } from '../src/common/cache-control';
import { AppConfig } from '../src/config/app-config';
import { PLAYER_POLICY } from '../src/modules/auth/guards';
import { bearer, createTestApp, newPlayer, type TestApp, type TestPlayer } from './helpers';

let t: TestApp;
let player: TestPlayer;

beforeAll(async () => {
  t = await createTestApp();
  player = await newPlayer(t);
});
afterAll(async () => {
  await t?.close();
});

interface RouteInfo {
  verb: string;
  path: string;
  kind: 'player' | 'admin' | 'public';
  handler: string;
}

const join = (...parts: (string | undefined)[]) =>
  '/' + parts.filter(Boolean).map((x) => String(x).replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');

/** Every route of every controller of the booted app, read from the Nest metadata (the same metadata the interceptor reads). */
function routes(): RouteInfo[] {
  const out: RouteInfo[] = [];
  for (const [, mod] of t.app.get(ModulesContainer)) {
    for (const [, wrapper] of mod.controllers) {
      const meta = wrapper.metatype as { name: string; prototype: Record<string, unknown> } | null;
      if (!meta) continue;
      const controllerPath = Reflect.getMetadata(PATH_METADATA, meta) as string | string[] | undefined;
      for (const name of Object.getOwnPropertyNames(meta.prototype)) {
        if (name === 'constructor') continue;
        const fn = meta.prototype[name];
        if (typeof fn !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, fn) as number | undefined;
        if (method === undefined) continue;
        const methodPath = Reflect.getMetadata(PATH_METADATA, fn) as string | string[] | undefined;
        const full = join(
          Array.isArray(controllerPath) ? controllerPath[0] : controllerPath,
          Array.isArray(methodPath) ? methodPath[0] : methodPath,
        );
        const isPlayer = (Reflect.getMetadata(PLAYER_POLICY, fn) ?? Reflect.getMetadata(PLAYER_POLICY, meta)) !== undefined;
        out.push({
          verb: RequestMethod[method]!,
          path: full,
          kind: full === '/admin' || full.startsWith('/admin/') ? 'admin' : isPlayer ? 'player' : 'public',
          handler: `${meta.name}.${name}`,
        });
      }
    }
  }
  return out;
}

/** A URL a route pattern can be called with (the answer may be a 404 / 400: the policy is written before the handler runs). */
const concrete = (pattern: string) =>
  pattern.replace(/:(\w+)/g, (_m, n: string) =>
    /id|uuid/i.test(n) ? '00000000-0000-4000-8000-000000000000' : /number|index|round/i.test(n) ? '1' : /slug|game/i.test(n) ? 'pool-dice' : 'x',
  );

describe('player routes: private, no-store on every one of them', () => {
  it('walks every GET route behind PlayerAuth: all answer exactly `private, no-store` (export included)', async () => {
    const mine = routes().filter((r) => r.kind === 'player' && r.verb === 'GET');
    expect(mine.length).toBeGreaterThanOrEqual(70); // 73 when this was written: the walk is not empty
    expect(mine.map((r) => r.path)).toContain('/history/transactions/export');
    const offenders: string[] = [];
    for (const r of mine) {
      const res = await t.http().get(concrete(r.path)).set(bearer(player.token));
      if (res.headers['cache-control'] !== 'private, no-store') {
        offenders.push(`${r.path} (${res.status}): ${String(res.headers['cache-control'])}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the CSV exports are private, no-store and still send a file', async () => {
    for (const p of ['/history/transactions/export', '/history/game-rounds/export']) {
      const res = await t.http().get(p).set(bearer(player.token)).expect(200);
      expect(res.headers['cache-control'], p).toBe('private, no-store');
      expect(res.headers['content-type'], p).toMatch(/text\/csv/);
      expect(res.headers['content-disposition'], p).toMatch(/attachment; filename=/);
    }
  });

  it('every non-GET player route carries the policy metadata the interceptor reads (there is no second list to forget)', () => {
    const writes = routes().filter((r) => r.kind === 'player' && r.verb !== 'GET');
    expect(writes.length).toBeGreaterThan(40);
  });
});

describe('public routes: an explicit policy on every one of them', () => {
  const REVALIDATING_OWN = /^(no-store|(public|private), no-cache)$/;

  it('walks every public GET route: the table value (no-store for an error), or a revalidating header of its own, never a max-age', async () => {
    const mine = routes().filter((r) => r.kind === 'public' && r.verb === 'GET');
    expect(mine.length).toBeGreaterThanOrEqual(30); // 34 when this was written
    const offenders: string[] = [];
    for (const r of mine) {
      const res = await t.http().get(concrete(r.path));
      const cc = res.headers['cache-control'];
      const policy = Object.hasOwn(PUBLIC_CACHE_POLICIES, r.path) ? PUBLIC_CACHE_POLICIES[r.path] : undefined;
      if (typeof cc !== 'string' || cc.length === 0) offenders.push(`${r.path} (${res.status}): no Cache-Control`);
      else if (res.status >= 400) {
        // the made-up parameters answer 400 / 404 for some routes: an error is `no-store` whatever the table says for a success
        if (cc !== 'no-store') offenders.push(`${r.path} (${res.status}): an error says ${cc}`);
      } else if (policy && cc !== policy.cacheControl) offenders.push(`${r.path} (${res.status}): ${cc} ≠ table ${policy.cacheControl}`);
      else if (!policy && !REVALIDATING_OWN.test(cc)) offenders.push(`${r.path} (${res.status}): ${cc} (not in the table, not revalidating)`);
    }
    expect(offenders).toEqual([]);
  });

  it('the routes the verifier found without a header are in the table', () => {
    for (const p of [
      '/compliance/region',
      '/marketing/announcements',
      '/marketing/pages',
      '/games/orbit-rush/rounds',
      '/games/orbit-rush/stats',
      '/config/chains',
      '/health',
      '/pool/rounds/:number/chain',
      '/pool/rounds/:number/manifest',
      '/pool/rounds/:number/payouts',
    ]) {
      expect(PUBLIC_CACHE_POLICIES[p], p).toBeDefined();
    }
  });

  it('every entry of the table is a real GET route (a typo would silently fall back to the default)', () => {
    const real = new Set(routes().filter((r) => r.verb === 'GET').map((r) => r.path));
    for (const key of Object.keys(PUBLIC_CACHE_POLICIES)) expect(real.has(key), key).toBe(true);
  });

  it('the country-dependent routes are no-store and declare the CDN header in Vary (CORS Vary: Origin survives)', async () => {
    const header = t.app.get(AppConfig).env.GEO_COUNTRY_HEADER;
    expect(header.length).toBeGreaterThan(0);
    for (const p of ['/compliance/region', '/compliance/geo']) {
      const res = await t.http().get(p).set('Origin', 'http://localhost:3000').expect(200);
      expect(res.headers['cache-control'], p).toBe('no-store');
      const vary = String(res.headers['vary']).toLowerCase().split(',').map((v) => v.trim());
      expect(vary, p).toContain(header.toLowerCase());
      expect(vary, p).toContain('origin');
    }
    // the others do not claim a dependency they do not have
    const cfg = await t.http().get('/config').expect(200);
    expect(String(cfg.headers['vary'] ?? '').toLowerCase()).not.toContain(header.toLowerCase());
  });

  it('a public JSON route keeps no-cache + its ETag where it revalidates', async () => {
    const res = await t.http().get('/config/chains').expect(200);
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.headers['etag']).toBeTruthy();
    const again = await t.http().get('/config/chains').set('If-None-Match', String(res.headers['etag']));
    expect(again.status).toBe(304);
  });
});

describe('errors and the admin console', () => {
  it('an unknown path, a refused player route and an admin route are never cached', async () => {
    expect((await t.http().get('/definitely/not/a/route')).headers['cache-control']).toBe('no-store');
    const noToken = await t.http().get('/history/summary');
    expect(noToken.status).toBe(401);
    expect(noToken.headers['cache-control']).toBe('no-store');
    const adminNoToken = await t.http().get('/admin/users');
    expect(adminNoToken.status).toBe(401);
    expect(adminNoToken.headers['cache-control']).toBe('private, no-store');
  });

  it('the error of a no-cache route is no-store (a 400 from a pipe, a 404 of an unknown title), the success of it still revalidates', async () => {
    const bad = await t.http().get('/marketing/pages'); // `slug` is required
    expect(bad.status).toBe(400);
    expect(bad.headers['cache-control']).toBe('no-store');
    const unknownTitle = await t.http().get('/games/no-such-title');
    expect(unknownTitle.status).toBe(404);
    expect(unknownTitle.headers['cache-control']).toBe('no-store');
    const ok = await t.http().get('/games').expect(200);
    expect(ok.headers['cache-control']).toBe('no-cache');
    // every error status of the walk over the public routes (404 / 400 for the made-up parameters) is no-store as well
    const bodies: string[] = [];
    for (const r of routes().filter((x) => x.kind === 'public' && x.verb === 'GET')) {
      const res = await t.http().get(concrete(r.path));
      if (res.status >= 400 && res.headers['cache-control'] !== 'no-store') bodies.push(`${r.path} (${res.status}): ${String(res.headers['cache-control'])}`);
    }
    expect(bodies).toEqual([]);
  });

  it('every admin route answers private, no-store, answered or refused', async () => {
    const admin = routes().filter((r) => r.kind === 'admin' && r.verb === 'GET');
    expect(admin.length).toBeGreaterThan(80);
    const offenders: string[] = [];
    for (const r of admin) {
      const res = await t.http().get(concrete(r.path));
      if (res.headers['cache-control'] !== 'private, no-store') offenders.push(`${r.path} (${res.status}): ${String(res.headers['cache-control'])}`);
    }
    expect(offenders).toEqual([]);
  });
});

describe('docs/API.md carries the table', () => {
  const docs = fs.readFileSync(path.resolve(__dirname, '../../../docs/API.md'), 'utf8');

  /** The lines of the section "Cache-Control table (public routes)" only: from its heading to the next heading. */
  function tableSection(): string[] {
    const lines = docs.split('\n');
    const start = lines.findIndex((l) => /^#{2,4} Cache-Control table \(public routes\)\s*$/.test(l));
    expect(start, 'heading "Cache-Control table (public routes)" is in docs/API.md').toBeGreaterThanOrEqual(0);
    let end = lines.findIndex((l, i) => i > start && /^#{1,6} /.test(l));
    if (end < 0) end = lines.length;
    return lines.slice(start + 1, end);
  }

  it('one row per public route, in that section: the route, its policy and (for the geo routes) the Vary header', () => {
    const rows = tableSection().filter((l) => l.startsWith('|'));
    expect(rows.length).toBeGreaterThanOrEqual(Object.keys(PUBLIC_CACHE_POLICIES).length);
    for (const [route, policy] of Object.entries(PUBLIC_CACHE_POLICIES)) {
      const row = rows.find((l) => l.split('|')[1]?.trim() === `\`${route}\``);
      expect(row, `${route}: a table row`).toBeDefined();
      const cells = row!.split('|').map((c) => c.trim());
      expect(cells[2], `${route}: policy cell`).toBe(`\`${policy.cacheControl}\``);
      if (policy.varyGeoHeader) expect(cells[3], `${route}: Vary cell`).toContain('Vary');
      else expect(cells[3], `${route}: no Vary claim`).not.toContain('Vary');
    }
  });

  it('the table has no row for a route that is not in the code, and the section names the CDN header', () => {
    const rows = tableSection().filter((l) => l.startsWith('|') && !/^\|\s*(Route|---)/.test(l));
    for (const row of rows) {
      const route = row.split('|')[1]!.trim().replace(/^`|`$/g, '');
      expect(Object.hasOwn(PUBLIC_CACHE_POLICIES, route), `${route} is in the code table`).toBe(true);
    }
    expect(rows.length).toBe(Object.keys(PUBLIC_CACHE_POLICIES).length);
    expect(tableSection().join('\n')).toContain('GEO_COUNTRY_HEADER');
  });
});
