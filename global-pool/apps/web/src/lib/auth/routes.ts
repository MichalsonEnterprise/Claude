/**
 * Paths a member who still has to onboard may stay on (everything else redirects to /onboarding).
 *
 * Two lists, because "may be looked at" and "may call the member API" are different questions:
 *
 * - `OPEN_API_PAGES`: onboarding itself, the gate / legal / sign-in pages, the public information pages (status,
 *   maintenance, FAQ, contact, how it works, networks, about, security centre, official channels, account recovery)
 *   and the responsible-gaming / 2FA tools — pages whose member requests the API ALSO answers before onboarding.
 * - `INFO_PAGES` (verify2 runner#6 / truth#14b): the public programme pages that guests read — VIP, Winners Hall,
 *   Leaderboard, affiliates, every promotion page (the full terms included) and the invite landing `/r/<code>`.
 *   Information is never behind onboarding, so these are reachable too. Their MEMBER requests (own level, own claims,
 *   own rank) are onboarding-gated on the API, so `memberDataOpenBeforeOnboarding()` stays false for them: a member
 *   who has not onboarded sees the published information and a "finish setting up" prompt, never a 403 error panel.
 *
 * Money-moving screens (wallet, withdrawals, claims, the account pages) stay gated.
 */
const OPEN_API_PAGES =
  /^\/(onboarding|restricted|region-unavailable|age-restricted|legal|sign-in|sign-up|verify|design-system|admin|auth-preview|2fa|responsible-gaming|support|status|maintenance|faq|contact|how-it-works|networks|about|security|official-channels|account-recovery|reset-password)(\/|$)/;

const INFO_PAGES = /^\/(vip|winners|leaderboard|affiliates|promotions|r)(\/|$)/;

/** May a member who has not onboarded yet stay on this page (no redirect to /onboarding)? */
export function onboardingExempt(pathname: string): boolean {
  return OPEN_API_PAGES.test(pathname) || INFO_PAGES.test(pathname);
}

/**
 * On this page, may the member-only API calls run before onboarding? Only where the API itself answers them
 * (responsible gaming, 2FA, the account gate …) — NOT on the public information pages above, whose member data needs
 * an onboarded player. `lib/api/player-ready.ts` should ask this (not `onboardingExempt`) before it enables a member
 * query; the promotions hooks use the strict `usePlayerOnboarded()` for the same effect.
 */
export function memberDataOpenBeforeOnboarding(pathname: string): boolean {
  return OPEN_API_PAGES.test(pathname);
}
