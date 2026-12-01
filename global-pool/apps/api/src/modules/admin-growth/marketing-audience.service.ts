import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { MarketingSegment } from '@gp/shared/schemas';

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
const BLOCKED_REGION = Prisma.sql`(p.country IS NOT NULL AND p.country::text IN (SELECT g.country_code::text FROM geo_rules g WHERE g.status = 'blocked'))`;
/** The player's recorded opt-in: the account flag AND the in-app channel of "Offers & promotions" switched on by the player. */
/** COALESCE: a missing stored preference is "no consent" (false), never NULL — NULL would drop the account from the audience arithmetic. */
export const MARKETING_CONSENT = Prisma.sql`(p.marketing_opt_in = true AND COALESCE((p.preferences #>> '{notifications,categories,offers_promotions,inApp}') = 'true', false))`;

const segmentCondition = (segment: MarketingSegment, now: Date): Prisma.Sql => {
  switch (segment) {
    case 'new_players':
      return Prisma.sql`u.created_at > ${utcTs(new Date(now.getTime() - 30 * 86_400_000))}`;
    case 'opted_in_members':
      return Prisma.sql`p.marketing_opt_in = true`;
    case 'vip_members':
      return Prisma.sql`p.vip_tier::text <> 'bronze'`;
    case 'all_visitors':
    case 'members':
      return Prisma.sql`true`;
  }
};

/**
 * Who a marketing item can reach. The exclusions are fixed and cannot be switched off by an author or an admin: accounts that
 * did not finish onboarding / confirm 18+, self-excluded and cooling-off players, players in a restricted region, players with
 * a suspended or gaming-blocked account. Marketing (notifications, targeted placements) additionally needs the player's own
 * recorded opt-in. Service notices (announcements) ignore consent and the self-exclusion rule — they are not promotional.
 */
@Injectable()
export class MarketingAudienceService {
  constructor(private readonly prisma: PrismaService) {}

  /** `WHERE` fragment (aliases u = users, p = user_profiles) of the players who may receive MARKETING of a segment. */
  eligibleWhere(segment: MarketingSegment, opts: { marketing: boolean }, now = new Date()): Prisma.Sql {
    return Prisma.sql`u.status = 'active' AND u.onboarded_at IS NOT NULL AND p.age_confirmed_at IS NOT NULL
      AND NOT ${EXCLUDED_NOW} AND NOT ${BLOCKED_REGION} AND NOT ${RESTRICTED_ACCOUNT}
      AND ${segmentCondition(segment, now)} ${opts.marketing ? Prisma.sql`AND ${MARKETING_CONSENT}` : Prisma.empty}`;
  }

  /** Accounts a SERVICE notice reaches: every active account (self-excluded and cooling-off players included). */
  serviceWhere(): Prisma.Sql {
    return Prisma.sql`u.status = 'active'`;
  }

  /** The numbers behind "Recipients": every exclusion counted separately, so the total is explainable line by line. */
  async breakdown(segment: MarketingSegment, marketing: boolean, now = new Date()) {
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
               ${EXCLUDED_NOW} AS excluded, ${BLOCKED_REGION} AS region, ${RESTRICTED_ACCOUNT} AS restricted,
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
      selfExcludedOrCoolingOff: r!.excluded,
      restrictedRegion: r!.region,
      suspendedOrBlocked: r!.restricted,
      outsideSegment: r!.outside_segment,
      noConsent: marketing ? r!.no_consent : 0,
      recipients: r!.recipients,
      note: marketing
        ? 'Only players with a recorded marketing opt-in are counted. Signed-out visitors are never counted.'
        : 'Signed-in accounts only. Visitors are served by placement rules, not counted here.',
    };
  }

  /** M4 "Marketing opt-in" tile and the consent report: aggregates only, no individual. */
  async consentReport(now = new Date()) {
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
      selfExcludedOrCoolingOff: r!.excluded,
      selfExcludedButOptedIn: r!.opted_in_excluded,
      note: 'Aggregates only. A player is counted as opted in only when they switched marketing on themselves (never pre-ticked). Email and push delivery are not connected in this build.',
    };
  }
}
