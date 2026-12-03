import { Injectable } from '@nestjs/common';
import type { PromoBlockedReason, PromoEligibility } from '@gp/shared/promotions';

import type { AuthUser, GpRequest } from '../../common/request';
import { PrismaService, type Db } from '../../infra/prisma/prisma.service';
import { GeoService } from '../compliance/geo.service';
import { ResponsibleGamingService } from '../compliance/responsible-gaming.service';
import { RestrictionsService } from '../compliance/restrictions.service';

const OK: PromoEligibility = { canClaim: true, blocked: null };

/**
 * Whether the player may CLAIM or be PAID a promotion right now. Two entry points, ONE rule set (onboarding, suspension,
 * break / self-exclusion, gaming hold, permitted region):
 *  - `forUser` — the request's player; shown to the web as `eligibility` so every page can explain a locked state. Every
 *    claim route enforces the same rules server-side (route policy GAMING_POLICY, plus self-exclusion re-checked inside
 *    its transaction).
 *  - `forUserId` — the SYSTEM-paid paths that run without a request (tournament prize distribution, welcome-bonus
 *    release): a prize / release for a player who cannot receive it right now is HELD exactly as for a break, and is
 *    credited later through the claim path once the player is eligible again. It uses the declared country (no request
 *    location exists there).
 */
@Injectable()
export class PromoEligibilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rg: ResponsibleGamingService,
    private readonly restrictions: RestrictionsService,
    private readonly geo: GeoService,
  ) {}

  async forUser(user: AuthUser, req?: GpRequest): Promise<PromoEligibility> {
    return this.evaluate(
      { id: user.id, onboarded: user.onboarded, country: user.country, active: true },
      this.prisma,
      new Date(),
      req,
    );
  }

  /** Eligibility of a player by id, inside the caller's transaction (system-paid paths). */
  async forUserId(
    userId: string,
    db: Db = this.prisma,
    now = new Date(),
  ): Promise<PromoEligibility> {
    const u = await db.user.findUnique({
      where: { id: userId },
      select: { onboardedAt: true, status: true, profile: { select: { country: true } } },
    });
    if (!u) return { canClaim: false, blocked: { reason: 'onboarding', endsAt: null } };
    return this.evaluate(
      {
        id: userId,
        onboarded: u.onboardedAt !== null,
        country: u.profile?.country ?? null,
        active: u.status === 'active',
      },
      db,
      now,
    );
  }

  private async evaluate(
    who: { id: string; onboarded: boolean; country: string | null; active: boolean },
    db: Db,
    now: Date,
    req?: GpRequest,
  ): Promise<PromoEligibility> {
    const block = (reason: PromoBlockedReason, endsAt: string | null = null): PromoEligibility => ({
      canClaim: false,
      blocked: { reason, endsAt },
    });
    if (!who.onboarded) return block('onboarding');
    const active = await this.restrictions.active(who.id, db);
    if (!who.active || active.includes('account_suspended')) return block('suspended');
    const ex = await this.rg.exclusion(who.id, db, now);
    if (ex.active)
      return block(ex.kind === 'cooling_off' ? 'cooling_off' : 'self_excluded', ex.endsAt);
    if (active.includes('gaming_blocked')) return block('gaming_blocked');
    if (req) {
      const check = await this.geo.checkRequest(req, db);
      if (!check.permitted) return block('region');
    }
    if (who.country && !(await this.geo.isPermitted(who.country, db))) return block('region');
    return OK;
  }
}
