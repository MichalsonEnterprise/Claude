import {
  Injectable,
  UseGuards,
  createParamDecorator,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Response } from 'express';

import type { AuthUser, GpRequest } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { extractBearer } from '../auth/guards';
import { PrivyService } from '../auth/privy.service';

/**
 * Soft authentication for PUBLIC reads that flag the viewer's own rows (`mine: true`, verify2 privacy#0): a valid player
 * token of a KNOWN, active account attaches `req.user`; anything else — no token, an expired or bad token, an unknown DID, a
 * closed or suspended account, a signed-out session — leaves the request anonymous. The route never fails because of it.
 *
 * READ-ONLY by construction (verify3 runner#1): the lookup verifies the token and SELECTs the user and the session by key. It
 * never goes through `PlayerIdentityService.authenticate()` (which creates the user of an unknown DID, syncs linked accounts
 * and writes / refreshes the session row), so a public GET — also a poll every few seconds from a signed-in viewer — can
 * never create an account or write a session. Signing in stays the job of the authenticated routes (`/auth/session`, …).
 */
@Injectable()
export class OptionalPlayerGuard implements CanActivate {
  constructor(
    private readonly privy: PrivyService,
    private readonly prisma: PrismaService,
  ) {}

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
      const viewer = await this.lookup(token);
      if (viewer) req.user = viewer;
    } catch {
      // anonymous: a bad token (or a lookup that failed) never breaks a public page
    }
    return true;
  }

  /** The known, active account behind a valid token — or null. Only `verify` and two SELECTs: nothing is written. */
  private async lookup(token: string): Promise<AuthUser | null> {
    const verified = await this.privy.verify(token);
    const user = await this.prisma.user.findUnique({
      where: { privyUserId: verified.did },
      include: { profile: { select: { country: true } } },
    });
    if (!user || user.status !== 'active') return null;
    const session = await this.prisma.session.findUnique({
      where: { userId_privySessionId: { userId: user.id, privySessionId: verified.sessionId } },
      select: { id: true, revokedAt: true },
    });
    if (session?.revokedAt) return null; // a signed-out session is not a viewer
    return {
      id: user.id,
      privyUserId: verified.did,
      publicId: user.publicId,
      handle: user.handle,
      email: user.email,
      status: user.status,
      onboarded: user.onboardedAt !== null,
      country: user.profile?.country ?? null,
      // no session row is created here: a viewer whose session was never touched by an authenticated route has none yet
      sessionId: session?.id ?? '',
      privySessionId: verified.sessionId,
      isDemo: user.isDemo,
    };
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
