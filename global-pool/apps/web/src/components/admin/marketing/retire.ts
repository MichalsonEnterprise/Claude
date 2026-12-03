/**
 * What retiring a marketing item takes away, and from whom — said in the Retire dialog before the reason is typed (wave-3
 * verify3 truth#9). Pure and unit-tested. Retiring needs a reason only: no second admin reviews it in this build, so the copy
 * says exactly that instead of presenting "removing content never needs a review" as a policy.
 */
import {
  ANNOUNCEMENT_AUDIENCE_NOTE,
  ANNOUNCEMENT_TYPE_LABEL,
  CMS_CATEGORY_LABEL,
  isEssentialAnnouncement,
  type AnnouncementType,
  type CmsCategory,
  type MarketingItemDetail,
  type MarketingKind,
} from '@gp/shared/schemas';

export interface RetireImpact {
  /** "Regulatory notice announcement", "CMS page · Legal (/legal/terms)" … */
  what: string;
  /** Whether players see it right now (a live version exists). */
  live: boolean;
  /** Who sees it today (or "nobody: not live"). */
  who: string;
  /** A service or regulatory notice, or a legal CMS page: taking it down removes information players may need. */
  essential: boolean;
}

const KIND_NOUN: Record<MarketingKind, string> = {
  banner: 'banner',
  promotion: 'promotion',
  announcement: 'announcement',
  notification: 'notification campaign',
  referral_campaign: 'referral campaign',
  cms_page: 'CMS page',
};

type RetireInput = Pick<MarketingItemDetail, 'kind' | 'state' | 'liveVersion' | 'audience' | 'versions'>;

export function retireImpact(d: RetireInput): RetireImpact {
  const live = d.state === 'live' && d.liveVersion !== null;
  const version = d.versions.find((v) => v.version === d.liveVersion) ?? d.versions[0];
  const content = version?.content ?? {};
  const noun = KIND_NOUN[d.kind];

  if (d.kind === 'announcement') {
    const type = (typeof content.type === 'string' ? content.type : 'info') as AnnouncementType;
    const essential = isEssentialAnnouncement(type);
    const label = ANNOUNCEMENT_TYPE_LABEL[type] ?? type;
    return {
      what: `${label} ${noun}`,
      live,
      essential,
      who: live
        ? essential
          ? ANNOUNCEMENT_AUDIENCE_NOTE.essential
          : ANNOUNCEMENT_AUDIENCE_NOTE.info
        : 'Nobody sees it now: it is not live.',
    };
  }
  if (d.kind === 'cms_page') {
    const category = (typeof content.category === 'string' ? content.category : 'help') as CmsCategory;
    const path = typeof content.path === 'string' ? content.path : null;
    return {
      what: `${CMS_CATEGORY_LABEL[category] ?? category} ${noun}${path ? ` (${path})` : ''}`,
      live,
      // a legal page is information players may be relying on; help and promotion pages are not
      essential: category === 'legal',
      who: live ? 'Everyone who opens this page on the player site.' : 'Nobody sees it now: it is not live.',
    };
  }
  return {
    what: noun,
    live,
    essential: false,
    who: live
      ? `${d.audience ? `Players in the audience “${d.audience}”` : 'The players it is targeted at'} (self-excluded, cooling-off, restricted-region and under-18 players are never shown marketing).`
      : 'Nobody sees it now: it is not live.',
  };
}
