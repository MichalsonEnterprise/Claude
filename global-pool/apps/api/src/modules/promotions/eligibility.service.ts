import { Injectable } from '@nestjs/common';
import type { PromoBlockedReason, PromoEligibility } from '@gp/shared/promotions';

import type { AuthUser, GpRequest } from '../../common/request';
import { GeoService } from '../compliance/geo.service';
import { ResponsibleGamingService } from '../compliance/responsible-gaming.service';
import { RestrictionsService } from '../compliance/restrictions.service';

const OK: PromoEligibility = { canClaim: true, blocked: null };

/**
 * Whether the player may CLAIM or accrue promotions right now — shown to the web as `eligibility` so every page
 * can explain a locked state. This is information only: every claim route enforces the same rules server-side
 * (route policy GAMING_POLICY: onboarding, permitted region, not on a break / self-excluded, no gaming hold or
 * suspension) and re-checks self-exclusion inside its transaction.
 */
@Injectable()
export class PromoEligibilityService {
  constructor(
    private readonly rg: ResponsibleGamingService,
    private readonly restrictions: RestrictionsService,
    private readonly geo: GeoService,
  ) {}

  async forUser(user: AuthUser, req?: GpRequest): Promise<PromoEligibility> {
    const block = (reason: PromoBlockedReason, endsAt: string | null = null): PromoEligibility => ({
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
}
