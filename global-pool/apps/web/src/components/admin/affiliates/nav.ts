/** Affiliate Management sections (ADM-A1…A5). `/admin/affiliates` is the list; every other section is its own page. */
export interface GrowthTab {
  href: string;
  label: string;
  /** Pages under this prefix keep the tab active. */
  prefix?: boolean;
  /** Which live count the tab shows. */
  badge?: 'affiliates' | 'payouts' | 'fraud';
}

export const AFFILIATE_TABS: readonly GrowthTab[] = [
  { href: '/admin/affiliates', label: 'Affiliates', badge: 'affiliates' },
  { href: '/admin/affiliates/statistics', label: 'Referral statistics' },
  { href: '/admin/affiliates/commissions', label: 'Commissions' },
  { href: '/admin/affiliates/payouts', label: 'Payouts', badge: 'payouts' },
  { href: '/admin/affiliates/fraud', label: 'Fraud detection', badge: 'fraud' },
];

/** Sidebar children of the Affiliate Management group (same order / hrefs as the tabs). */
export const AFFILIATE_SIDEBAR_CHILDREN = AFFILIATE_TABS.map((t) => ({ label: t.label, href: t.href }));
