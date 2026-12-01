import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { isFairGameSlug } from '@gp/shared/fair';
import type { Request } from 'express';

import { GameConfigService } from './game-config.service';

/** The routes that open a NEW bet / round: `POST /games/:slug/bets`, Twenty-One hands, Vault Sweeper and High Card rounds. */
const NEW_BET = /^\/games\/([a-z0-9-]+)\/bets\/?$/;
const NEW_ROUND =
  /^\/games\/(twenty-one)\/hands\/?$|^\/games\/(vault-sweeper|high-card)\/rounds\/?$/;

/**
 * The path as Express routes it: Express matches paths case-insensitively and tolerates a trailing slash, and a proxy may
 * leave doubled slashes, so `/GAMES/pool-dice/Bets`, `//games/pool-dice/bets` and `/games/pool-dice/bets/` are all the same
 * route. The guard matches the NORMALISED path (fx8, power#0); the rule itself is also enforced inside the bet transaction
 * (`GameConfigService.assertAcceptsNewBets`), so a spelling this function misses still cannot place a bet.
 */
export function normalisePath(path: string): string {
  const collapsed = path.toLowerCase().replace(/\/{2,}/g, '/');
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed;
}

/** Which game a request opens a new bet / round for (null = any other request). */
export function newBetSlug(method: string, path: string): string | null {
  if (method !== 'POST') return null;
  path = normalisePath(path);
  const m = NEW_BET.exec(path);
  const r = NEW_ROUND.exec(path);
  const slug = m?.[1] ?? r?.[1] ?? r?.[2] ?? null;
  return slug && isFairGameSlug(slug) ? slug : null;
}

/**
 * EARLY refusal at the edge for a title that an admin switched off in some regions (ADM-G2): the REQUEST location (CDN country
 * header, only trusted with TRUST_PROXY) against the version in force. The authoritative check is inside the bet transaction
 * (`GameConfigService.assertAcceptsNewBets`, which receives the request); this guard only rejects sooner, before any work. It
 * runs only on the routes that open a new bet / round and does nothing for any other request. The declared country, the paused / maintenance / disabled state and the stake limits are
 * checked by the games services inside the bet transaction (so a replay of an accepted bet is never refused). Compliance geo
 * rules stay in GeoService / the route policy and are never weakened by this guard.
 */
@Injectable()
export class GameRegionGuard implements CanActivate {
  constructor(private readonly config: GameConfigService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<Request>();
    const slug = newBetSlug(req.method, req.path);
    if (slug) await this.config.assertRequestRegion(slug, req);
    return true;
  }
}
