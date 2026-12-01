import { Injectable } from '@nestjs/common';
import type { VipBlockedReason, VipEligibility } from '@gp/shared/vip';

import type { AuthUser, GpRequest } from '../../common/request';
import type { Db } from '../../infra/prisma/prisma.service';
import { GeoService } from '../compliance/geo.service';
import { ResponsibleGamingService } from '../compliance/responsible-gaming.service';
import { RestrictionsService } from '../compliance/restrictions.service';

const OK: VipEligibility = { canClaim: true, blocked: null };

/**
 * Whether the player may ACCRUE points and CLAIM rewards right now. Information for the pages (`eligibility`, so a
 * locked state can be explained) — every claim route enforces the same rules server-side (route policy GAMING_POLICY:
 * onboarding, permitted region, not on a break / self-excluded, no gaming hold or suspension) and re-checks
 * self-exclusion inside its transaction. A player on a break or self-excluded neither accrues nor claims.
 */
@Injectable()
export class VipEligibilityService {
  constructor(
    private readonly rg: ResponsibleGamingService,
    private readonly restrictions: RestrictionsService,
    private readonly geo: GeoService,
  ) {}

  async forUser(user: AuthUser, req?: GpRequest): Promise<VipEligibility> {
    const block = (reason: VipBlockedReason, endsAt: string | null = null): VipEligibility => ({
      canClaim: false,
      blocked: { reason, endsAt },
    });
    if (!user.onboarded) return block('onboarding');
    const active = await this.restrictions.active(user.id);
    if (active.includes('account_suspended')) return block('suspended');
    const ex = await this.rg.exclusion(user.id);
    if (ex.active)
      return block(ex.kind === 'cooling_off' ? 'cooling_off' : 'self_excluded', ex.endsAt);
    if (active.includes('gaming_blocked')) return block('gaming_blocked');
    if (req) {
      const check = await this.geo.checkRequest(req);
      if (!check.permitted) return block('region');
    }
    if (user.country && !(await this.geo.isPermitted(user.country))) return block('region');
    return OK;
  }

  /**
   * Accrual rule (no request needed, used by the background sync too): nothing accrues while a break / self-exclusion is
   * active or the account is suspended / on a gaming hold. Settled play of those periods earns no points at all.
   */
  async canAccrue(userId: string, db?: Db): Promise<boolean> {
    const active = await this.restrictions.active(userId, db);
    if (active.includes('account_suspended') || active.includes('gaming_blocked')) return false;
    const ex = await this.rg.exclusion(userId, db);
    return !ex.active;
  }
}
