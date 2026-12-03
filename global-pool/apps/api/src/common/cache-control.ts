import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import type { Observable } from 'rxjs';

import { AppConfig } from '../config/app-config';
import { PLAYER_POLICY } from '../modules/auth/guards';

/**
 * HTTP cache policy of the API (verify5 security#11 / web#9 / runner#11; fx24, wave-4 re-verification, runner#12). EVERY response has an
 * explicit `Cache-Control`: no route is left to a browser's or a CDN's heuristic.
 *
 *  - every `/admin` route (the admin console: personal data, AML, audit): `private, no-store`, written by a middleware so a refused request
 *    (a guard that throws never reaches an interceptor) carries it too;
 *  - every route behind `PlayerAuth` / `PlayerPolicy` (the signed-in player's own data): `private, no-store`, and it is a FLOOR: a route's own
 *    header is kept only when it already says both `private` and `no-store`; a weaker one (`no-store` alone, `no-cache`, `public …`) is
 *    replaced. The policy is read from the route's metadata, so a NEW player route gets it without anyone remembering to ask
 *    (`GET /history/transactions/export` used to say `no-store` alone: the one of 73 player routes that differed);
 *  - every public route is looked up in `PUBLIC_CACHE_POLICIES` (route pattern → policy, each with its reason); a public route that is NOT in
 *    the table gets `no-store` (the conservative default: a new public route is never cached by accident, and listing it is a conscious,
 *    reviewed step). There is NO `max-age` anywhere: nothing here may be reused without asking the server;
 *  - a route that sets its OWN header on a public route (the community boards `public, no-cache`, the viewer-aware reads `private, no-cache`
 *    + `Vary: Authorization, Cookie`) keeps it: the defaults are written BEFORE the handler runs, so a handler's own value replaces them;
 *  - an error envelope is never cached: the exception filter answers `no-store` whenever the header does not already forbid storage, so a
 *    4xx / 5xx of a `no-cache` route (a 400 from a pipe, a 404 of an unknown title) is `no-store` as well, and `private, no-store` stays.
 *
 * The table is documented in docs/API.md ("Cache-Control policy") and walked by `test/fx24-cache-control.e2e-spec.ts`.
 */
export const ADMIN_CACHE_CONTROL = 'private, no-store';
export const PLAYER_CACHE_CONTROL = 'private, no-store';
/** A cache may keep the body but must revalidate it (ETag) before every use. */
export const PUBLIC_REVALIDATE = 'no-cache';
/** Nothing may keep a copy. */
export const PUBLIC_NO_STORE = 'no-store';
/** Public routes that are not in the table. */
export const PUBLIC_DEFAULT_CACHE_CONTROL = PUBLIC_NO_STORE;
/** Error envelopes (4xx / 5xx): of a route whose handler never ran, of a route whose table value is `no-cache`, of every route. */
export const ERROR_CACHE_CONTROL = 'no-store';

export interface PublicCachePolicy {
  readonly cacheControl: typeof PUBLIC_REVALIDATE | typeof PUBLIC_NO_STORE;
  /** The answer depends on the caller's country: the configured CDN header (`GEO_COUNTRY_HEADER`) is added to `Vary`. */
  readonly varyGeoHeader?: true;
  /** Why this policy is safe (documentation; pinned by the e2e table check). */
  readonly why: string;
}

/**
 * Public routes (Express route patterns, as `req.route.path`) and their explicit policy. `no-cache` = revalidate before use (config-like
 * content that changes rarely and carries an ETag); `no-store` = anything that can change within seconds, decides money or access, or
 * depends on who asks. A route not listed here gets `PUBLIC_DEFAULT_CACHE_CONTROL`.
 */
export const PUBLIC_CACHE_POLICIES: Readonly<Record<string, PublicCachePolicy>> = {
  // ── config-like content: revalidate, never reuse blind ────────────────────────────────────────────────────────────────
  '/public/status': { cacheControl: PUBLIC_REVALIDATE, why: 'service status page data; changes with incidents, so every use is revalidated' },
  '/public/restricted-countries': { cacheControl: PUBLIC_REVALIDATE, why: 'the list changes with a legal decision; revalidated on every use' },
  '/games': { cacheControl: PUBLIC_REVALIDATE, why: 'the catalogue (status per title changes with an approved pause); revalidated on every use' },
  '/games/:slug': { cacheControl: PUBLIC_REVALIDATE, why: 'one title of the catalogue; revalidated on every use' },
  '/vip/programme': { cacheControl: PUBLIC_REVALIDATE, why: 'published programme terms; revalidated on every use' },
  '/referrals/code/:code': { cacheControl: PUBLIC_REVALIDATE, why: 'does a code exist: a code can be disabled at any time; revalidated on every use' },
  '/config': { cacheControl: PUBLIC_REVALIDATE, why: 'public platform configuration; revalidated on every use' },
  '/config/chains': { cacheControl: PUBLIC_REVALIDATE, why: 'chain list and enabled flags (a chain is switched on by an approved change); revalidated on every use' },
  '/auth/config': { cacheControl: PUBLIC_REVALIDATE, why: 'sign-in configuration; revalidated on every use' },
  '/marketing/pages': { cacheControl: PUBLIC_REVALIDATE, why: 'the approved CMS page in force (legal text versions go live at an exact time); revalidated on every use' },
  // ── depends on the caller's country: nothing may be stored, and the CDN header is declared in Vary ─────────────────────
  '/compliance/geo': { cacheControl: PUBLIC_NO_STORE, varyGeoHeader: true, why: 'the geo decision for THIS request: another country gets another body' },
  '/compliance/region': { cacheControl: PUBLIC_NO_STORE, varyGeoHeader: true, why: 'is the platform available from THIS location: another country gets another body' },
  // ── can change within seconds, or must be exact at the moment of use ──────────────────────────────────────────────────
  '/health': { cacheControl: PUBLIC_NO_STORE, why: 'liveness / readiness: a stored "ok" is a lie' },
  '/marketing/announcements': { cacheControl: PUBLIC_NO_STORE, why: 'service and regulatory notices in force now: a withdrawn or newly started notice must show on the next request' },
  '/games/orbit-rush/rounds': { cacheControl: PUBLIC_NO_STORE, why: 'a new crashed round every few seconds' },
  '/games/orbit-rush/rounds/:number': { cacheControl: PUBLIC_NO_STORE, why: 'a round that is not crashed yet answers 404 and must not be remembered as such' },
  '/games/orbit-rush/rounds/:number/verify': { cacheControl: PUBLIC_NO_STORE, why: 'same as the round itself: the seed is revealed only when the round has crashed' },
  '/games/orbit-rush/stats': { cacheControl: PUBLIC_NO_STORE, why: 'aggregates over the last 24 h / 7 d / 30 d, moved by every round' },
  '/pool/quote': { cacheControl: PUBLIC_NO_STORE, why: 'the price and the platform fee of an entry: must be exact when a player decides' },
  '/pool/rounds/:number/chain': { cacheControl: PUBLIC_NO_STORE, why: 'on-chain state of the round (VRF request, fulfilment): changes within seconds around the draw' },
  '/pool/rounds/:number/manifest': { cacheControl: PUBLIC_NO_STORE, why: 'published after the draw; 404 before it must not be remembered' },
  '/pool/rounds/:number/payouts': { cacheControl: PUBLIC_NO_STORE, why: 'published after settlement; 404 before it must not be remembered' },
};

/** The routes that must also say `Vary: <GEO_COUNTRY_HEADER>`. */
export const GEO_VARY_ROUTES: readonly string[] = Object.entries(PUBLIC_CACHE_POLICIES)
  .filter(([, p]) => p.varyGeoHeader)
  .map(([route]) => route);

/** The directives of a `Cache-Control` value (lower case, trimmed; a header sent twice arrives as an array). */
function directivesOf(value: unknown): string[] {
  const v = Array.isArray(value) ? value.join(',') : typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
  return v.toLowerCase().split(',').map((d) => d.trim());
}

/** Does a `Cache-Control` value forbid a shared cache AND any storage (`private` and `no-store`)? */
export function isPrivateNoStore(value: unknown): boolean {
  const directives = directivesOf(value);
  return directives.includes('private') && directives.includes('no-store');
}

/** Does a `Cache-Control` value forbid any storage (`no-store`)? `no-cache` does not: it only forces a revalidation. */
export function forbidsStorage(value: unknown): boolean {
  return directivesOf(value).includes('no-store');
}

/** Express middleware: the default for every `/admin` request, answered or refused (a guard that throws never reaches an interceptor). */
export function adminNoStore(req: Request, res: Response, next: NextFunction): void {
  if (req.path === '/admin' || req.path.startsWith('/admin/')) res.setHeader('Cache-Control', ADMIN_CACHE_CONTROL);
  next();
}

@Injectable()
export class CacheControlInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: AppConfig,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const own = res.getHeader('Cache-Control');
    const player = this.reflector.getAllAndOverride<unknown>(PLAYER_POLICY, [context.getHandler(), context.getClass()]) !== undefined;
    if (player) {
      // the floor of a player route: a weaker header of its own (`no-store` alone, `public, max-age`) is replaced, a stricter one cannot exist
      if (!own || !isPrivateNoStore(own)) res.setHeader('Cache-Control', PLAYER_CACHE_CONTROL);
      return next.handle();
    }
    const route = (req as { route?: { path?: unknown } }).route;
    const routePath = typeof route?.path === 'string' ? route.path : '';
    const policy = Object.hasOwn(PUBLIC_CACHE_POLICIES, routePath) ? PUBLIC_CACHE_POLICIES[routePath] : undefined;
    if (!own) res.setHeader('Cache-Control', policy?.cacheControl ?? PUBLIC_DEFAULT_CACHE_CONTROL);
    // declared even when the route set its own header: the answer depends on the caller's country either way. `vary()` appends, so the
    // CORS middleware's `Vary: Origin` survives.
    if (policy?.varyGeoHeader) res.vary(this.config.env.GEO_COUNTRY_HEADER);
    return next.handle();
  }
}
