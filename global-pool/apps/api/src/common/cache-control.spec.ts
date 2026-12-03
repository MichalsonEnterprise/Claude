/**
 * fx24 (wave-4 re-verification, runner#12): the cache policy of the API as a unit. A player route answers `private, no-store` whatever it
 * says itself (a weaker header of its own is replaced: `GET /history/transactions/export` said `no-store` alone); a public route has an
 * explicit policy from the table or `no-store`; a route that says something itself keeps it; country-dependent routes declare the CDN
 * header in `Vary`.
 */
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { of } from 'rxjs';
import { describe, expect, it } from 'vitest';

import { PLAYER_POLICY } from '../modules/auth/guards';
import type { AppConfig } from '../config/app-config';
import {
  CacheControlInterceptor,
  ERROR_CACHE_CONTROL,
  GEO_VARY_ROUTES,
  PUBLIC_CACHE_POLICIES,
  PUBLIC_DEFAULT_CACHE_CONTROL,
  forbidsStorage,
  isPrivateNoStore,
} from './cache-control';

class Ctl {
  handler(): void {}
}
class PlayerCtl {
  handler(): void {}
}
Reflect.defineMetadata(PLAYER_POLICY, {}, PlayerCtl); // a class-level PlayerAuth (a whole controller)
class MethodPlayerCtl {
  handler(): void {}
}
Reflect.defineMetadata(PLAYER_POLICY, { onboarded: false }, MethodPlayerCtl.prototype.handler); // a method-level PlayerPolicy

const GEO_HEADER = 'x-test-country';
const config = { env: { GEO_COUNTRY_HEADER: GEO_HEADER } } as unknown as AppConfig;

function run(
  ctl: { prototype: { handler(): void } },
  options: { routePath?: unknown; own?: string; http?: boolean } = {},
) {
  const headers: Record<string, string> = {};
  const vary: string[] = [];
  if (options.own) headers['Cache-Control'] = options.own;
  const res = {
    getHeader: (n: string) => headers[n],
    setHeader: (n: string, v: string) => {
      headers[n] = v;
    },
    vary: (n: string) => vary.push(n),
  };
  const req = { method: 'GET', route: options.routePath === undefined ? undefined : { path: options.routePath } };
  const ctx = {
    getType: () => (options.http === false ? 'ws' : 'http'),
    getHandler: () => ctl.prototype.handler,
    getClass: () => ctl,
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
  let handled = false;
  const next = { handle: () => ((handled = true), of(null)) } as CallHandler;
  new CacheControlInterceptor(new Reflector(), config).intercept(ctx, next);
  return { cacheControl: headers['Cache-Control'], vary, handled };
}

describe('player routes: private, no-store is a floor', () => {
  it('a route with no header of its own gets it (method-level and class-level policy)', () => {
    expect(run(MethodPlayerCtl).cacheControl).toBe('private, no-store');
    expect(run(PlayerCtl).cacheControl).toBe('private, no-store');
  });

  it('red: a weaker header of its own is REPLACED (the old interceptor kept `no-store` alone)', () => {
    for (const weak of ['no-store', 'no-cache', 'private, no-cache', 'public, max-age=600', 'private', 'max-age=0, no-store', 'public, no-store']) {
      expect(run(MethodPlayerCtl, { own: weak }).cacheControl, weak).toBe('private, no-store');
    }
  });

  it('a header that already says private AND no-store stays as written (any order, any case)', () => {
    for (const ok of ['private, no-store', 'no-store, private', 'PRIVATE, No-Store', 'private, no-store, max-age=0']) {
      expect(run(MethodPlayerCtl, { own: ok }).cacheControl, ok).toBe(ok);
    }
  });

  it('a player route in the public table is still a player route', () => {
    expect(run(MethodPlayerCtl, { routePath: '/config' }).cacheControl).toBe('private, no-store');
  });

  it('the handler always runs; a non-http context is untouched', () => {
    expect(run(MethodPlayerCtl).handled).toBe(true);
    const ws = run(MethodPlayerCtl, { http: false });
    expect(ws.cacheControl).toBeUndefined();
    expect(ws.handled).toBe(true);
  });
});

describe('public routes: an explicit policy, no-store when not listed', () => {
  it('every entry of the table is applied as written', () => {
    for (const [route, policy] of Object.entries(PUBLIC_CACHE_POLICIES)) {
      const out = run(Ctl, { routePath: route });
      expect(out.cacheControl, route).toBe(policy.cacheControl);
      expect(out.vary, route).toEqual(policy.varyGeoHeader ? [GEO_HEADER] : []);
    }
  });

  it('a public route that is not in the table gets the conservative default', () => {
    expect(PUBLIC_DEFAULT_CACHE_CONTROL).toBe('no-store');
    expect(run(Ctl, { routePath: '/some/new/public/route' }).cacheControl).toBe('no-store');
    expect(run(Ctl).cacheControl).toBe('no-store'); // no route info at all
    for (const odd of ['__proto__', 'constructor', 'toString', 7, null]) {
      expect(run(Ctl, { routePath: odd }).cacheControl, String(odd)).toBe('no-store');
    }
  });

  it('a header of its own is kept (the community boards, the viewer-aware reads); the country header is still declared', () => {
    expect(run(Ctl, { routePath: '/community/winners', own: 'public, no-cache' }).cacheControl).toBe('public, no-cache');
    expect(run(Ctl, { routePath: '/games/orbit-rush/state', own: 'private, no-cache' }).cacheControl).toBe('private, no-cache');
    const geo = run(Ctl, { routePath: '/compliance/region', own: 'private, no-cache' });
    expect(geo.cacheControl).toBe('private, no-cache');
    expect(geo.vary).toEqual([GEO_HEADER]);
  });

  it('only the country-dependent routes say Vary on the CDN header', () => {
    expect([...GEO_VARY_ROUTES].sort()).toEqual(['/compliance/geo', '/compliance/region']);
    for (const route of GEO_VARY_ROUTES) expect(PUBLIC_CACHE_POLICIES[route]!.cacheControl).toBe('no-store');
  });

  it('nothing in the table can be reused without asking the server: no max-age, no public, no s-maxage', () => {
    for (const [route, policy] of Object.entries(PUBLIC_CACHE_POLICIES)) {
      expect(['no-cache', 'no-store'], route).toContain(policy.cacheControl);
      expect(policy.cacheControl, route).not.toMatch(/max-age|public/);
      expect(policy.why.length, route).toBeGreaterThan(10);
    }
  });
});

describe('helpers', () => {
  it('isPrivateNoStore needs both directives', () => {
    expect(isPrivateNoStore('private, no-store')).toBe(true);
    expect(isPrivateNoStore(['private', 'no-store'])).toBe(true);
    for (const no of ['no-store', 'private', 'private, no-cache', '', undefined, null, 5]) expect(isPrivateNoStore(no), String(no)).toBe(false);
  });

  it('forbidsStorage needs no-store (no-cache only forces a revalidation)', () => {
    for (const yes of ['no-store', 'private, no-store', 'PUBLIC, No-Store', ['max-age=0', 'no-store']]) expect(forbidsStorage(yes), String(yes)).toBe(true);
    for (const no of ['no-cache', 'public, no-cache', 'private', 'max-age=0', '', undefined, null, 5]) expect(forbidsStorage(no), String(no)).toBe(false);
  });

  it('errors are never cached', () => {
    expect(ERROR_CACHE_CONTROL).toBe('no-store');
  });
});
