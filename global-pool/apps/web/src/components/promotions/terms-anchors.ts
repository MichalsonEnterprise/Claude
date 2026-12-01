/**
 * Where the published promotion terms live: ONE page (`/promotions/terms`), one anchored section per promotion.
 * Every "Terms apply" / "Rules" / "Full terms" link points at the section of ITS promotion (verify2 truth#15), never at
 * the top of the page. Server- and client-safe (no React); the page itself is `PromotionsPage` in
 * `components/legal/support-promotions.tsx`, which renders each section with the id listed here.
 */
export const PROMO_TERMS_ROUTE = '/promotions/terms';

export const PROMO_TERMS_SECTIONS = {
  /** What applies to every promotion (DEMO credits, no cash value, eligibility, terms version). */
  general: 'general',
  daily: 'daily-reward',
  missions: 'missions',
  rakeback: 'rakeback',
  cashback: 'cashback',
  tournament: 'tournament',
  welcome: 'welcome-offer',
  vip: 'vip',
  affiliates: 'affiliates',
  responsible: 'responsible-gaming',
} as const;

export type PromoTermsSection = keyof typeof PROMO_TERMS_SECTIONS;

/** `/promotions/terms#<section id>` (the bare page for no section). */
export function promoTermsHref(section?: PromoTermsSection): string {
  return section ? `${PROMO_TERMS_ROUTE}#${PROMO_TERMS_SECTIONS[section]}` : PROMO_TERMS_ROUTE;
}

/** The VIP Club and affiliate programmes publish their own terms on their own pages. */
export const VIP_TERMS_HREF = '/vip#terms';
export const AFFILIATE_TERMS_HREF = '/affiliates#partner-terms';
