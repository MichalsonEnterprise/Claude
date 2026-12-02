import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import type { Observable } from 'rxjs';

import { PLAYER_POLICY } from '../modules/auth/guards';

/**
 * HTTP cache policy of the API (verify5 security#11 / web#9 / runner#11). A route that sets its OWN `Cache-Control` always wins: every
 * default below is written BEFORE the handler runs, so a handler's `res.setHeader(...)` or `@Header(...)` replaces it.
 *
 *  - every `/admin` route (the admin console: personal data, AML, audit) and every route behind `PlayerAuth` (the signed-in player's own
 *    data): `private, no-store` — no browser, proxy or CDN keeps a copy of a response about a person;
 *  - the public JSON routes that sent no header at all: `no-cache` (a cache may keep the body but must revalidate it before use), so
 *    caching never depends on a heuristic;
 *  - everything else (static documents, the community boards, the marketing banners …) keeps what it already says.
 */
export const ADMIN_CACHE_CONTROL = 'private, no-store';
export const PLAYER_CACHE_CONTROL = 'private, no-store';
export const PUBLIC_CACHE_CONTROL = 'no-cache';

/** Public JSON routes that used to send no Cache-Control (Express route patterns, GET only). */
export const PUBLIC_NO_CACHE_ROUTES: readonly string[] = [
  '/public/status',
  '/public/restricted-countries',
  '/games',
  '/games/:slug',
  '/vip/programme',
  '/referrals/code/:code',
  '/config',
  '/auth/config',
  '/compliance/geo',
];

/** Express middleware: the default for every `/admin` request, answered or refused (a guard that throws never reaches an interceptor). */
export function adminNoStore(req: Request, res: Response, next: NextFunction): void {
  if (req.path === '/admin' || req.path.startsWith('/admin/')) res.setHeader('Cache-Control', ADMIN_CACHE_CONTROL);
  next();
}

@Injectable()
export class CacheControlInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    if (!res.getHeader('Cache-Control')) {
      const player = this.reflector.getAllAndOverride<unknown>(PLAYER_POLICY, [context.getHandler(), context.getClass()]) !== undefined;
      const route = (req as { route?: { path?: unknown } }).route;
      const routePath = typeof route?.path === 'string' ? route.path : '';
      if (player) res.setHeader('Cache-Control', PLAYER_CACHE_CONTROL);
      else if (req.method === 'GET' && PUBLIC_NO_CACHE_ROUTES.includes(routePath)) res.setHeader('Cache-Control', PUBLIC_CACHE_CONTROL);
    }
    return next.handle();
  }
}
