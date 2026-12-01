/**
 * The published welcome-offer terms as short display strings — derived from `@gp/shared/promotions` (the config the API
 * enforces) so the sign-up panel, the sign-in dialog card, the dashboard card and the promotions pages can never drift
 * from it again (verify2 runner#1 / truth#0: four surfaces advertised a legacy "100% match up to 500 USDT").
 * Server- and client-safe (no React).
 */
import { formatAmount } from '@gp/shared/money';
import { PROMO_TERMS_VERSION, WELCOME_OFFER, welcomeWageringRequired } from '@gp/shared/promotions';

import { promoTermsHref } from './terms-anchors';

export interface WelcomeOfferFacts {
  /** '50.00' */
  bonus: string;
  /** '50.00 DEMO credits when you opt in' */
  headline: string;
  /** '30× wagering = 1,500.00 DEMO credits' */
  wagering: string;
  /** '14 days to complete' */
  days: string;
  /** 'max opening bet 5.00' */
  maxBet: string;
  /** 'Originals 100% · table games 10% · Global Pool 0%' */
  contribution: string;
  /** 'No deposit · opt-in only, never pre-ticked' */
  optIn: string;
  version: string;
  /** '/promotions/terms#welcome-offer' */
  termsHref: string;
  /** '/promotions/welcome' */
  offerHref: string;
}

export function welcomeOfferFacts(): WelcomeOfferFacts {
  const c = WELCOME_OFFER.contributionPercent;
  const bonus = formatAmount(WELCOME_OFFER.bonus);
  return {
    bonus,
    headline: `${bonus} DEMO credits when you opt in`,
    wagering: `${WELCOME_OFFER.wageringMultiple}× wagering = ${formatAmount(welcomeWageringRequired())} DEMO credits`,
    days: `${WELCOME_OFFER.durationDays} days to complete`,
    maxBet: `max opening bet ${formatAmount(WELCOME_OFFER.maxBet)}`,
    contribution: `Originals ${c.originals}% · table games ${c.table}% · Global Pool ${c.globalPool}%`,
    optIn: 'No deposit · opt-in only, never pre-ticked',
    version: PROMO_TERMS_VERSION,
    termsHref: promoTermsHref('welcome'),
    offerHref: '/promotions/welcome',
  };
}
