import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import {
  approvedPhase,
  contentSchedule,
  isAnnouncementLinkAllowed,
  keyTermsSchema,
  type AnnouncementContent,
  type BannerContent,
  type CmsPageContent,
  type MarketingKind,
  type MarketingSegment,
} from '@gp/shared/schemas';

import { notFound } from '../../common/errors';
import type { AuthUser } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { utcTs } from '../../infra/prisma/utc';
import { GeoService } from '../compliance/geo.service';
import { MarketingAudienceService } from './marketing-audience.service';
import { itemRef, servedHref, servedTextProblem } from './marketing-model';

const VERDICT_CACHE_MAX = 5_000;

type LiveRow = { id: string; kind: string; number: number; version: number; content: unknown; approved_at: Date | null };

/**
 * What players are shown: the APPROVED version of an item that is in force right now (real schedule, not retired). Public,
 * read-only. Banners (promotional) are withheld from restricted regions, from players who are self-excluded / on a break /
 * suspended / not onboarded, and from anyone outside the banner's audience; a banner is shown only while the promotion it
 * links to is itself approved and in force. Announcements and CMS pages are not promotional and are shown to everyone.
 */
@Injectable()
export class MarketingPublicService {
  private readonly logger = new Logger(MarketingPublicService.name);
  /** `ref v<n>` already reported: a withheld item is logged once per version, not once per request. */
  private readonly reported = new Set<string>();
  /** `itemId:version` → the public-text problem of that (immutable) version, or null when it is clean. */
  private readonly verdicts = new Map<string, string | null>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoService,
    private readonly audience: MarketingAudienceService,
  ) {}

  private live(kind: MarketingKind, now: Date) {
    return this.prisma.$queryRaw<LiveRow[]>(Prisma.sql`
      SELECT i.id::text AS id, i.kind, i.number, v.version, v.content, v.decided_at AS approved_at
        FROM marketing_items i JOIN marketing_versions v ON v.item_id = i.id AND v.version = i.live_version
       WHERE i.kind = ${kind} AND i.retired_at IS NULL AND v.status = 'approved'
         AND (v.starts_at IS NULL OR v.starts_at <= ${utcTs(now)})
         AND (v.ends_at IS NULL OR v.ends_at > ${utcTs(now)})
       ORDER BY v.starts_at NULLS FIRST, i.number`);
  }

  /**
   * Live rows whose served text passes the public-text guard (fx16, verify4 security#0): content that was approved before the guard
   * existed, or written by hand, is withheld instead of served. Logged once per version at warn level with the problem (no text).
   * An approved version's content is immutable (database guard), so the verdict is remembered per (item, version): these routes are
   * public and the guard is a stack of regular expressions, so a request must not re-scan every live page.
   */
  private async liveClean(kind: MarketingKind, now: Date): Promise<LiveRow[]> {
    const rows = await this.live(kind, now);
    return rows.filter((r) => {
      const key = `${r.id}:${r.version}`;
      let problem = this.verdicts.get(key);
      if (problem === undefined) {
        problem = servedTextProblem(kind, r.content);
        if (this.verdicts.size >= VERDICT_CACHE_MAX) this.verdicts.clear();
        this.verdicts.set(key, problem);
      }
      if (!problem) return true;
      const label = `${itemRef(r)} v${r.version}`;
      if (!this.reported.has(label)) {
        this.reported.add(label);
        this.logger.warn(`${label} is live but its text fails the public-text guard (${problem}): withheld from the public routes`);
      }
      return false;
    });
  }

  async announcements(now = new Date()) {
    const rows = await this.liveClean('announcement', now);
    return {
      items: rows
        .map((r) => ({ r, c: r.content as AnnouncementContent }))
        .filter(({ c }) => c.channels?.siteBanner)
        .map(({ r, c }) => ({
          ref: itemRef(r),
          type: c.type,
          title: c.title,
          message: c.message,
          // a link outside the informational allow-list (old content approved before the rule) is never rendered
          statusHref: c.statusHref && isAnnouncementLinkAllowed(c.statusHref) ? c.statusHref : null,
          startsAt: c.schedule?.startsAt ?? null,
          endsAt: c.schedule?.endsAt ?? null,
          /** Info notices can be dismissed; maintenance, warnings and regulatory notices stay until the window ends. */
          dismissible: c.type === 'info',
        })),
    };
  }

  async page(path: string, lang: 'en' | 'pt', now = new Date()) {
    // a page that fails the guard is not served (404), whatever its path: markup, a link, a wallet address or a credential request
    // never leaves this route (verify4 security#0, defence in depth)
    const rows = await this.liveClean('cms_page', now);
    const row = rows.find((r) => (r.content as CmsPageContent).path === path);
    if (!row) throw notFound('Page');
    const c = row.content as CmsPageContent;
    const tr = lang === 'pt' && c.translations.pt ? c.translations.pt : c.translations.en;
    let keyTerms = null;
    if (c.linkedPromotionRef) {
      const linked = await this.promotionLive(c.linkedPromotionRef, now);
      keyTerms = linked?.keyTerms ?? null;
    }
    return {
      ref: itemRef(row),
      version: row.version,
      path: c.path,
      category: c.category,
      language: lang === 'pt' && c.translations.pt ? 'pt' : 'en',
      title: tr.title,
      body: tr.body,
      keyTerms,
      showAgeBadge: c.showAgeBadge,
      showTermsLink: c.showTermsLink,
      termsHref: servedHref(c.termsHref),
      approvedAt: row.approved_at?.toISOString() ?? null,
    };
  }

  private async promotionLive(ref: string, now: Date) {
    // a promotion whose served text (its key terms included) fails the guard is not in force for a banner or a page that links it
    const rows = await this.liveClean('promotion', now);
    const row = rows.find((r) => itemRef(r) === ref);
    if (!row) return null;
    const terms = keyTermsSchema.safeParse((row.content as { keyTerms?: unknown }).keyTerms);
    return { endsAt: contentSchedule('promotion', row.content).endsAt, keyTerms: terms.success ? terms.data : null };
  }

  /** Segments a signed-in viewer belongs to; null = not eligible for any promotional content at all. */
  private async viewerSegments(userId: string, now: Date): Promise<Set<MarketingSegment> | null> {
    const [base] = await this.prisma.$queryRaw<{ ok: boolean; new_player: boolean; opted_in: boolean }[]>(Prisma.sql`
      SELECT (${this.audience.eligibleWhere('members', { marketing: false }, now)}) AS ok,
             u.created_at > ${utcTs(new Date(now.getTime() - 30 * 86_400_000))} AS new_player,
             p.marketing_opt_in AS opted_in
        FROM users u JOIN user_profiles p ON p.user_id = u.id WHERE u.id = ${userId}::uuid`);
    if (!base || !base.ok) return null;
    const set = new Set<MarketingSegment>(['all_visitors', 'members']);
    if (base.new_player) set.add('new_players');
    if (base.opted_in) set.add('opted_in_members');
    return set;
  }

  async banners(req: Request, viewer: AuthUser | null, placement: string | undefined, now = new Date()) {
    const region = await this.geo.checkRequest(req);
    if (!region.permitted) return { items: [], withheld: 'region' as const };
    let segments: Set<MarketingSegment> | null = new Set<MarketingSegment>(['all_visitors']);
    if (viewer) {
      segments = await this.viewerSegments(viewer.id, now);
      if (!segments) return { items: [], withheld: 'account' as const };
    }
    const rows = await this.liveClean('banner', now);
    const items = [];
    for (const r of rows) {
      const c = r.content as BannerContent;
      if (placement && c.placement !== placement) continue;
      if (!segments.has(c.audience)) continue;
      const promo = await this.promotionLive(c.linkedPromotionRef, now);
      if (!promo) continue; // the promotion behind a banner must be in force too
      items.push({
        ref: itemRef(r),
        placement: c.placement,
        slot: c.slot,
        eyebrow: c.eyebrow,
        headline: c.headline,
        body: c.body,
        ctaLabel: c.ctaLabel,
        ctaHref: servedHref(c.ctaHref),
        promotionRef: c.linkedPromotionRef,
        keyTermsLine: c.keyTermsLine ?? null,
        showAgeBadge: c.showAgeBadge,
        showTermsLink: c.showTermsLink,
        termsHref: servedHref(c.termsHref),
        /** A countdown exists only for a real end time of the schedule (never a looping timer). */
        countdownEndsAt:
          c.countdown === 'promotion_end' ? (promo.endsAt ?? contentSchedule('banner', c).endsAt) : null,
        phase: approvedPhase(contentSchedule('banner', c), now),
      });
    }
    return { items, withheld: null };
  }
}
