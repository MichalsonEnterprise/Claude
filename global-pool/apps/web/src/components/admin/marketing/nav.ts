import type { MarketingKind } from '@gp/shared/schemas';

/** Marketing sections (ADM-M1…M6). `/admin/marketing` redirects to the first. */
export interface MarketingTab {
  href: string;
  label: string;
  kind: MarketingKind;
  /** Singular noun for buttons: "New banner". */
  noun: string;
}

export const MARKETING_TABS: readonly MarketingTab[] = [
  { href: '/admin/marketing/banners', label: 'Banners', kind: 'banner', noun: 'banner' },
  { href: '/admin/marketing/promotions', label: 'Promotions', kind: 'promotion', noun: 'promotion' },
  { href: '/admin/marketing/announcements', label: 'Announcements', kind: 'announcement', noun: 'announcement' },
  { href: '/admin/marketing/notifications', label: 'Notifications', kind: 'notification', noun: 'campaign' },
  { href: '/admin/marketing/referral-campaigns', label: 'Referral campaigns', kind: 'referral_campaign', noun: 'campaign' },
  { href: '/admin/marketing/cms', label: 'CMS', kind: 'cms_page', noun: 'page' },
];

export const tabOf = (kind: MarketingKind): MarketingTab => MARKETING_TABS.find((t) => t.kind === kind)!;

/** Sidebar children of the Marketing group (same order / hrefs as the tabs). */
export const MARKETING_SIDEBAR_CHILDREN = MARKETING_TABS.map((t) => ({ label: t.label, href: t.href }));
