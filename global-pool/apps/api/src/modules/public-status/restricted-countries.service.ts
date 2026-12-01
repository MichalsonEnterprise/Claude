import { Injectable } from '@nestjs/common';

import { AppConfig } from '../../config/app-config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { GeoService } from '../compliance/geo.service';

export interface RestrictedCountry {
  code: string;
  name: string;
  /** `rule` = a `geo_rules` row (status blocked); `default` = the deployment's `RESTRICTED_COUNTRIES` list. */
  origin: 'rule' | 'default';
  /** When the rule was added; null for the deployment default list. */
  since: string | null;
}

export interface RestrictedCountriesView {
  /** Same decision the server applies on every gaming / deposit request (geo_rules first, then the default list). */
  countries: RestrictedCountry[];
  /** Latest change among the rules (ISO); null when only the default list applies. */
  updatedAt: string | null;
  checkedAt: string;
  isDemo: boolean;
  /** What a restricted visitor can still do — mirrors `GET /compliance/geo`. */
  stillAvailable: readonly string[];
  paused: readonly string[];
}

/**
 * `GET /public/restricted-countries`: the countries the server blocks, read from the SAME sources the geo guard
 * uses — `geo_rules` (blocked rows; an `allowed` row overrides the default list) plus `RESTRICTED_COUNTRIES`.
 * The admin's free-text rule reason is NOT exposed (it can contain internal notes).
 */
@Injectable()
export class RestrictedCountriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly geo: GeoService,
  ) {}

  async list(now: Date = new Date()): Promise<RestrictedCountriesView> {
    const rules = await this.prisma.geoRule.findMany({
      select: { countryCode: true, status: true, createdAt: true, updatedAt: true },
    });
    const allowed = new Set(
      rules.filter((r) => r.status === 'allowed').map((r) => r.countryCode.toUpperCase()),
    );
    const byCode = new Map<string, RestrictedCountry>();
    for (const r of rules) {
      if (r.status !== 'blocked') continue;
      const code = r.countryCode.toUpperCase();
      byCode.set(code, {
        code,
        name: this.geo.countryName(code) ?? code,
        origin: 'rule',
        since: r.createdAt.toISOString(),
      });
    }
    for (const code of this.config.env.RESTRICTED_COUNTRIES) {
      if (allowed.has(code) || byCode.has(code)) continue;
      byCode.set(code, {
        code,
        name: this.geo.countryName(code) ?? code,
        origin: 'default',
        since: null,
      });
    }
    const updated = rules.reduce<Date | null>(
      (max, r) => (!max || r.updatedAt > max ? r.updatedAt : max),
      null,
    );
    return {
      countries: [...byCode.values()].sort((a, b) => a.name.localeCompare(b.name, 'en')),
      updatedAt: updated?.toISOString() ?? null,
      checkedAt: now.toISOString(),
      isDemo: this.config.env.DEMO_MODE,
      stillAvailable: ['sign_in', 'withdraw', 'history', 'responsible_gaming', 'support'],
      paused: ['games', 'pool_entries', 'deposits', 'promotions'],
    };
  }
}
