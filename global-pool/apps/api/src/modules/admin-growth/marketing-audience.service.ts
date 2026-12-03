import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ANNOUNCEMENT_AUDIENCE_BY_TYPE,
  announcementAudienceTier,
  type AnnouncementAudienceTier,
  type MarketingSegment,
} from '@gp/shared/schemas';

import { AppConfig } from '../../config/app-config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { utcNow, utcTs } from '../../infra/prisma/utc';

/** A self-exclusion / break that is running now (long exclusions stay active until the player reopened the account). */
export const EXCLUDED_NOW = Prisma.sql`EXISTS (
  SELECT 1 FROM responsible_gaming_self_exclusions x
   WHERE x.user_id = u.id AND x.starts_at <= ${utcNow}
     AND (x.ends_at IS NULL OR x.ends_at > ${utcNow} OR (x.duration IN ('6m', '1y', '5y') AND x.reopened_at IS NULL)))`;
const RESTRICTED_ACCOUNT = Prisma.sql`EXISTS (
  SELECT 1 FROM user_restrictions r
   WHERE r.user_id = u.id AND r.lifted_at IS NULL AND r.type IN ('account_suspended', 'gaming_blocked'))`;
/**
 * The players in a restricted region = the EFFECTIVE list, built exactly like `GeoService.isPermitted`: an explicit `geo_rules` row
 * decides (`blocked` blocks, `allowed` permits — even a country of the default list), and a country WITHOUT a row falls back to the
 * platform default list (`RESTRICTED_COUNTRIES`). Reading only the `blocked` rows (fx12, security#8) left players declared in a
 * default-restricted country in the audiences of a database without explicit rows (a fresh deployment that skipped the seed).
 */
export const blockedRegionSql = (defaults: readonly string[]): Prisma.Sql => {
  const list = defaults.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c));
  return Prisma.sql`(p.country IS NOT NULL AND (
    upper(p.country::text) IN (SELECT upper(g.country_code::text) FROM geo_rules g WHERE g.status = 'blocked')
    OR (upper(p.country::text) = ANY(${list}::text[])
        AND upper(p.country::text) NOT IN (SELECT upper(g.country_code::text) FROM geo_rules g WHERE g.status = 'allowed'))))`;
};
/** The player's recorded opt-in: the account flag AND the in-app channel of "Offers & promotions" switched on by the player. */
/** COALESCE: a missing stored preference is "no consent" (false), never NULL — NULL would drop the account from the audience arithmetic. */
export const MARKETING_CONSENT = Prisma.sql`(p.marketing_opt_in = true AND COALESCE((p.preferences #>> '{notifications,categories,offers_promotions,inApp}') = 'true', false))`;

/**
 * The SQL of a segment. There is NO loyalty-tier segment (verify wave 3, security#8): `vip_members` is a RETIRED value that old
 * stored content may still carry, and — like any unknown value — it reaches NOBODY (fail closed).
 */
const segmentCondition = (segment: string, now: Date): Prisma.Sql => {
  switch (segment as MarketingSegment) {
    case 'new_players':
      return Prisma.sql`u.created_at > ${utcTs(new Date(now.getTime() - 30 * 86_400_000))}`;
    case 'opted_in_members':
      return Prisma.sql`p.marketing_opt_in = true`;
    case 'all_visitors':
    case 'members':
      return Prisma.sql`true`;
    default:
      return Prisma.sql`false`;
  }
};

/** Self-exclusion and cooling-off numbers are RG data: only roles that may read the register (rg.read AND aml.read) see them. */
export const canSeeSelfExclusion = (permissions: readonly string[]) =>
  permissions.includes('rg.read') && permissions.includes('aml.read');

/**
 * Who a marketing item can reach. The exclusions are fixed and cannot be switched off by an author or an admin: accounts that
 * did not finish onboarding / confirm 18+, self-excluded and cooling-off players, players in a restricted region, players with
 * a suspended or gaming-blocked account. Marketing (notifications, targeted placements) additionally needs the player's own
 * recorded opt-in. Service notices (announcements) split by TYPE (verify3 security#0; the author picks the type, so the type
 * decides how far a notice may travel):
 *   - REGULATORY: every active account, self-excluded and cooling-off players included (the only type that may reach them);
 *   - MAINTENANCE / WARNING: players who finished onboarding and are NOT self-excluded, cooling off, suspended or gaming-blocked —
 *     a player who cannot play has nothing to act on (restricted-region players are still reached: they can sign in and withdraw);
 *   - INFO: like marketing — only players with the recorded in-app opt-in who are not self-excluded or cooling off.
 */
@Injectable()
export class MarketingAudienceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  private blockedRegion(): Prisma.Sql {
    return blockedRegionSql(this.config.env.RESTRICTED_COUNTRIES);
  }

  /** `WHERE` fragment (aliases u = users, p = user_profiles) of the players who may receive MARKETING of a segment. */
  eligibleWhere(segment: string, opts: { marketing: boolean }, now = new Date()): Prisma.Sql {
    return Prisma.sql`u.status = 'active' AND u.onboarded_at IS NOT NULL AND p.age_confirmed_at IS NOT NULL
      AND NOT ${EXCLUDED_NOW} AND NOT ${this.blockedRegion()} AND NOT ${RESTRICTED_ACCOUNT}
      AND ${segmentCondition(segment, now)} ${opts.marketing ? Prisma.sql`AND ${MARKETING_CONSENT}` : Prisma.empty}`;
  }

  /** Accounts a REGULATORY notice reaches: every active account (self-excluded and cooling-off players included). */
  serviceWhere(): Prisma.Sql {
    return Prisma.sql`u.status = 'active'`;
  }

  /**
   * Accounts a MAINTENANCE / WARNING notice reaches: active, onboarded and 18+ confirmed accounts that are not self-excluded or
   * cooling off and have no suspension or gaming block. The region rule of marketing does NOT apply (a restricted-region player
   * can still sign in and withdraw, so an operational notice about that matters to them) — owner question.
   */
  operationalWhere(): Prisma.Sql {
    return Prisma.sql`u.status = 'active' AND u.onboarded_at IS NOT NULL AND p.age_confirmed_at IS NOT NULL
      AND NOT ${EXCLUDED_NOW} AND NOT ${RESTRICTED_ACCOUNT}`;
  }

  /** Accounts an in-app announcement of `type` reaches (see the class comment): an unknown type gets the narrowest rule. */
  announcementWhere(type: string, now = new Date()): Prisma.Sql {
    switch (announcementAudienceTier(type)) {
      case 'every_account':
        return this.serviceWhere();
      case 'active_players':
        return this.operationalWhere();
      case 'opted_in':
        return this.eligibleWhere('members', { marketing: true }, now);
    }
  }

  /**
   * "Who gets which type" for the audience preview: the four announcement types with their tier, the exact sentence, and — only for
   * roles that may read the self-exclusion register — how many accounts each reaches NOW. A role without that right gets the
   * sentences but no counts: regulatory minus maintenance would give the number of excluded accounts by subtraction.
   */
  async announcementReach(opts: { seeSelfExclusion?: boolean } = {}, now = new Date()) {
    const see = opts.seeSelfExclusion ?? false;
    const counts = new Map<AnnouncementAudienceTier, number>();
    if (see) {
      const count = async (where: Prisma.Sql) => {
        const [r] = await this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`
          SELECT count(*)::int AS n FROM users u JOIN user_profiles p ON p.user_id = u.id WHERE ${where}`);
        return r?.n ?? 0;
      };
      counts.set('every_account', await count(this.serviceWhere()));
      counts.set('active_players', await count(this.operationalWhere()));
      counts.set('opted_in', await count(this.eligibleWhere('members', { marketing: true }, now)));
    }
    return ANNOUNCEMENT_AUDIENCE_BY_TYPE.map((t) => ({
      type: t.type,
      tier: t.tier,
      who: t.label,
      note: t.note,
      recipients: see ? (counts.get(t.tier) ?? 0) : null,
    }));
  }

  /** The numbers behind "Recipients": every exclusion counted separately, so the total is explainable line by line. */
  async breakdown(
    segment: MarketingSegment,
    marketing: boolean,
    opts: { seeSelfExclusion?: boolean } = {},
    now = new Date(),
  ) {
    const see = opts.seeSelfExclusion ?? false;
    const [r] = await this.prisma.$queryRaw<
      {
        accounts: number;
        not_onboarded: number;
        excluded: number;
        region: number;
        restricted: number;
        in_scope: number;
        outside_segment: number;
        no_consent: number;
        recipients: number;
      }[]
    >(Prisma.sql`
      WITH b AS (
        SELECT (u.onboarded_at IS NOT NULL AND p.age_confirmed_at IS NOT NULL) AS onboarded,
               ${EXCLUDED_NOW} AS excluded, ${this.blockedRegion()} AS region, ${RESTRICTED_ACCOUNT} AS restricted,
               ${segmentCondition(segment, now)} AS in_segment, ${MARKETING_CONSENT} AS consent
          FROM users u JOIN user_profiles p ON p.user_id = u.id WHERE u.status = 'active')
      SELECT count(*)::int AS accounts,
             count(*) FILTER (WHERE NOT onboarded)::int AS not_onboarded,
             count(*) FILTER (WHERE onboarded AND excluded)::int AS excluded,
             count(*) FILTER (WHERE onboarded AND NOT excluded AND region)::int AS region,
             count(*) FILTER (WHERE onboarded AND NOT excluded AND NOT region AND restricted)::int AS restricted,
             count(*) FILTER (WHERE onboarded AND NOT excluded AND NOT region AND NOT restricted)::int AS in_scope,
             count(*) FILTER (WHERE onboarded AND NOT excluded AND NOT region AND NOT restricted AND NOT in_segment)::int AS outside_segment,
             count(*) FILTER (WHERE onboarded AND NOT excluded AND NOT region AND NOT restricted AND in_segment AND NOT consent)::int AS no_consent,
             count(*) FILTER (WHERE onboarded AND NOT excluded AND NOT region AND NOT restricted AND in_segment ${marketing ? Prisma.sql`AND consent` : Prisma.empty})::int AS recipients
        FROM b`);
    return {
      segment,
      marketing,
      accounts: r!.accounts,
      notOnboarded: r!.not_onboarded,
      // Marketing may not see how many players are self-excluded or cooling off (RG data): the three exclusion lines are then
      // ONE line, so the count cannot be recovered by subtraction either.
      selfExcludedOrCoolingOff: see ? r!.excluded : null,
      restrictedRegion: see ? r!.region : null,
      suspendedOrBlocked: see ? r!.restricted : null,
      excludedBySafeguards: r!.excluded + r!.region + r!.restricted,
      outsideSegment: r!.outside_segment,
      noConsent: marketing ? r!.no_consent : 0,
      recipients: r!.recipients,
      announcements: await this.announcementReach({ seeSelfExclusion: see }, now),
      note: marketing
        ? 'Only players with a recorded marketing opt-in are counted. Signed-out visitors are never counted.'
        : 'Signed-in accounts only. Visitors are served by placement rules, not counted here.',
    };
  }

  /** M4 "Marketing opt-in" tile and the consent report: aggregates only, no individual. */
  async consentReport(opts: { seeSelfExclusion?: boolean } = {}, now = new Date()) {
    const see = opts.seeSelfExclusion ?? false;
    const [r] = await this.prisma.$queryRaw<
      { accounts: number; opted_in: number; in_app: number; email: number; push: number; excluded: number; opted_in_excluded: number }[]
    >(Prisma.sql`
      SELECT count(*)::int AS accounts,
             count(*) FILTER (WHERE p.marketing_opt_in)::int AS opted_in,
             count(*) FILTER (WHERE ${MARKETING_CONSENT})::int AS in_app,
             count(*) FILTER (WHERE (p.preferences #>> '{notifications,categories,offers_promotions,email}') = 'true')::int AS email,
             count(*) FILTER (WHERE (p.preferences #>> '{notifications,categories,offers_promotions,push}') = 'true')::int AS push,
             count(*) FILTER (WHERE ${EXCLUDED_NOW})::int AS excluded,
             count(*) FILTER (WHERE ${EXCLUDED_NOW} AND p.marketing_opt_in)::int AS opted_in_excluded
        FROM users u JOIN user_profiles p ON p.user_id = u.id WHERE u.status = 'active'`);
    const pct = (n: number) => (r!.accounts > 0 ? ((n * 1000) / r!.accounts / 10).toFixed(1) : '0.0');
    return {
      generatedAt: now.toISOString(),
      accounts: r!.accounts,
      optedIn: r!.opted_in,
      optedInPct: pct(r!.opted_in),
      channels: {
        inApp: r!.in_app,
        email: r!.email,
        push: r!.push,
      },
      selfExcludedOrCoolingOff: see ? r!.excluded : null,
      selfExcludedButOptedIn: see ? r!.opted_in_excluded : null,
      note: 'Aggregates only. A player is counted as opted in only when they switched marketing on themselves (never pre-ticked). Email and push delivery are not connected in this build.',
    };
  }
}
