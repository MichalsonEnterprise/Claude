import type { MarketingItem, MarketingVersion } from '@prisma/client';
import {
  ANNOUNCEMENT_TYPE_LABEL,
  BANNER_PLACEMENT_LABEL,
  CMS_CATEGORY_LABEL,
  MARKETING_SEGMENT_LABEL,
  approvedPhase,
  contentSchedule,
  isEssentialAnnouncement,
  marketingRef,
  marketingTitle,
  type AnnouncementType,
  type BannerPlacement,
  type CmsCategory,
  type MarketingItemRow,
  type MarketingItemState,
  type MarketingKind,
  type VersionStatus,
} from '@gp/shared/schemas';

/** An item with its versions, newest first. */
export type ItemWithVersions = MarketingItem & { versions: MarketingVersion[] };

export const KIND_PERMISSION = {
  banner: 'marketing.promotions.manage',
  promotion: 'marketing.promotions.manage',
  announcement: 'marketing.promotions.manage',
  referral_campaign: 'marketing.promotions.manage',
  notification: 'notifications.send',
  cms_page: 'marketing.cms.manage',
} as const satisfies Record<MarketingKind, string>;

export const itemRef = (item: Pick<MarketingItem, 'kind' | 'number'>) =>
  marketingRef(item.kind as MarketingKind, item.number);

/** `PR-0012` → { kind: 'promotion', number: 12 }; null for anything else. */
export function parseRef(ref: string): { kind: MarketingKind; number: number } | null {
  const m = /^(BN|PR|AN|MK|RC|CMS)-(\d{1,9})$/.exec(ref.trim());
  if (!m) return null;
  const kind = (
    { BN: 'banner', PR: 'promotion', AN: 'announcement', MK: 'notification', RC: 'referral_campaign', CMS: 'cms_page' } as const
  )[m[1] as 'BN'];
  return { kind, number: Number(m[2]) };
}

export const versionOf = (item: ItemWithVersions, version: number | null | undefined) =>
  version == null ? null : (item.versions.find((v) => v.version === version) ?? null);

/**
 * What an item is right now. A retired item is retired. Otherwise an approved version in force decides (scheduled / live /
 * ended by its own real schedule); with none, the newest version's review status (draft / in review / changes requested).
 */
export function itemState(
  item: Pick<MarketingItem, 'kind' | 'retiredAt' | 'liveVersion' | 'latestVersion'>,
  versions: readonly Pick<MarketingVersion, 'version' | 'status' | 'content'>[],
  now: Date,
): MarketingItemState {
  if (item.retiredAt) return 'retired';
  const live = item.liveVersion != null ? versions.find((v) => v.version === item.liveVersion) : undefined;
  if (live) return approvedPhase(contentSchedule(item.kind as MarketingKind, live.content), now);
  const latest = versions.find((v) => v.version === item.latestVersion);
  const s = (latest?.status ?? 'draft') as VersionStatus;
  return s === 'in_review' ? 'in_review' : s === 'changes_requested' ? 'changes_requested' : 'draft';
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** One-line summary and detail of an item's content for the list rows. */
export function describeContent(kind: MarketingKind, content: unknown): { summary: string; detail: string | null; audience: string | null } {
  const c = (content ?? {}) as Record<string, unknown>;
  const audience = (a: unknown) => MARKETING_SEGMENT_LABEL[a as keyof typeof MARKETING_SEGMENT_LABEL] ?? null;
  switch (kind) {
    case 'banner': {
      const slot = typeof c.slot === 'number' ? ` · slot ${c.slot}` : '';
      return {
        summary: str(c.headline),
        detail: `${BANNER_PLACEMENT_LABEL[c.placement as BannerPlacement] ?? str(c.placement)}${slot} · ${str(c.linkedPromotionRef)}`,
        audience: audience(c.audience),
      };
    }
    case 'promotion': {
      const t = (c.keyTerms ?? {}) as Record<string, unknown>;
      return {
        summary: clip(str(t.amount) || str(c.headline), 140),
        detail: [str(t.wagering) && `wagering: ${str(t.wagering)}`, str(t.expiry)].filter(Boolean).join(' · ') || null,
        audience: audience(c.audience),
      };
    }
    case 'announcement':
      return {
        summary: ANNOUNCEMENT_TYPE_LABEL[c.type as AnnouncementType] ?? str(c.type),
        detail: clip(str(c.message), 90),
        // info notices are not essential: only the opted-in, never-excluded group; the other types reach every active account
        audience: isEssentialAnnouncement(c.type) ? 'All active accounts (service notice)' : 'Opted-in players only (info notice)',
      };
    case 'notification':
      return {
        summary: str(c.title),
        detail: 'In-app · marketing opt-in only',
        audience: audience(c.audience),
      };
    case 'referral_campaign':
      return { summary: str(c.headline), detail: `Share channel: ${str(c.shareChannel)}`, audience: null };
    case 'cms_page': {
      const tr = (c.translations ?? {}) as { pt?: unknown };
      return {
        summary: str(c.path),
        detail: `${CMS_CATEGORY_LABEL[c.category as CmsCategory] ?? str(c.category)} · ${tr.pt ? 'English + Português' : 'English'}`,
        audience: null,
      };
    }
  }
}

export function toRow(item: ItemWithVersions, now: Date): MarketingItemRow {
  const kind = item.kind as MarketingKind;
  const latest = item.versions.find((v) => v.version === item.latestVersion) ?? item.versions[0]!;
  const shown = versionOf(item, item.liveVersion) ?? latest;
  const d = describeContent(kind, shown.content);
  return {
    id: item.id,
    kind,
    ref: itemRef(item),
    title: marketingTitle(kind, shown.content),
    summary: d.summary,
    detail: d.detail,
    state: itemState(item, item.versions, now),
    latestVersion: item.latestVersion,
    liveVersion: item.liveVersion,
    schedule: contentSchedule(kind, shown.content),
    audience: d.audience,
    review: {
      status: latest.status as VersionStatus,
      by: latest.decidedByName,
      at: latest.decidedAt?.toISOString() ?? null,
      submittedAt: latest.submittedAt?.toISOString() ?? null,
    },
    author: latest.authorName,
    updatedAt: item.updatedAt.toISOString(),
  };
}

