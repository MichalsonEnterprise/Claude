import {
  Injectable,
  UseGuards,
  createParamDecorator,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Response } from 'express';

import { requestIdOf, type AuthUser, type GpRequest } from '../../common/request';
import { extractBearer } from '../auth/guards';
import { PlayerIdentityService } from '../auth/player-identity.service';

/**
 * Soft authentication for PUBLIC reads that flag the viewer's own rows (`mine: true`, verify2 privacy#0): a valid player
 * token attaches `req.user`; a missing, expired or bad token simply leaves the request anonymous — the route never fails
 * because of it and nothing is created or changed for an anonymous caller.
 */
@Injectable()
export class OptionalPlayerGuard implements CanActivate {
  constructor(private readonly identity: PlayerIdentityService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<GpRequest>();
    // rows depend on WHO asks: no shared cache may keep or reuse the answer. `vary()` appends (the CORS middleware's
    // `Vary: Origin` must survive); a `@Header('Vary', …)` decorator would replace it.
    const res = http.getResponse<Response>();
    res.setHeader('Cache-Control', 'private, no-cache');
    res.vary('Authorization');
    res.vary('Cookie');
    const token = extractBearer(req);
    if (!token) return true;
    try {
      const { user } = await this.identity.authenticate(token, {
        ip: req.ip ?? null,
        userAgent: req.get('user-agent') ?? null,
        requestId: requestIdOf(req),
      });
      req.user = user;
    } catch {
      // anonymous: a bad token never breaks a public page
    }
    return true;
  }
}

/** The signed-in viewer of a `@ViewerAwareRead()` route, or null. */
export const OptionalViewer = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser | null =>
    ctx.switchToHttp().getRequest<GpRequest>().user ?? null,
);

/**
 * A public GET whose rows depend on WHO asks (the viewer's own rows carry `mine`): soft auth + a response that no shared
 * cache may store or serve to anybody else (`Cache-Control: private, no-cache`, `Vary: Authorization, Cookie` + CORS's Origin).
 */
export const ViewerAwareRead = () => UseGuards(OptionalPlayerGuard);
