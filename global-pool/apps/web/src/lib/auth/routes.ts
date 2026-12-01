/**
 * Paths a member who still has to onboard may stay on (everything else redirects to /onboarding): onboarding itself,
 * the gate / legal / sign-in pages and the public information pages (status, maintenance, FAQ, contact, how it works,
 * networks, about, security centre, official channels, account recovery) — information is never behind onboarding.
 */
export function onboardingExempt(pathname: string): boolean {
  return /^\/(onboarding|restricted|region-unavailable|age-restricted|legal|sign-in|sign-up|verify|design-system|admin|auth-preview|2fa|responsible-gaming|support|status|maintenance|faq|contact|how-it-works|networks|about|security|official-channels|account-recovery|reset-password)(\/|$)/.test(
    pathname,
  );
}
