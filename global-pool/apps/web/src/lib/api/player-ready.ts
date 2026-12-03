/**
 * When may a page fire the signed-in player's onboarding-gated queries (wallet, history, pool/me, …)?
 *
 * The session layer sends a member who still has to onboard to /onboarding (except on exempt pages such as
 * /responsible-gaming), but only once `GET /me` has answered — and children render (and fire their queries) before
 * that redirect. Those requests can only come back 403 ONBOARDING_REQUIRED (Q12). So player data waits while the
 * profile is still syncing, and stays off while the redirect is pending. Responsible-gaming, 2FA and the account
 * gate are open before onboarding on the API and keep using `status === 'member'`.
 */
import { usePathname } from 'next/navigation';

import { useAuth, type AuthContextValue } from '@/lib/auth';
import { memberDataOpenBeforeOnboarding } from '@/lib/auth/routes';

export function playerDataReady(
  auth: Pick<AuthContextValue, 'status' | 'profile' | 'syncing'>,
  pathname: string | null,
): boolean {
  if (auth.status !== 'member') return false;
  // Profile still loading: the onboarding redirect may be about to happen. A failed load lets queries run (and show
  // their own errors) instead of waiting forever.
  if (auth.syncing) return false;
  if (auth.profile?.onboardingRequired && !memberDataOpenBeforeOnboarding(pathname ?? '/')) return false;
  return true;
}

/** Hook form of `playerDataReady` for the current page. */
export function usePlayerDataReady(): boolean {
  const auth = useAuth();
  const pathname = usePathname();
  return playerDataReady(auth, pathname);
}

/**
 * Strict form for chrome that is on every page (the shell's balance pill, unread count and entries chip, the
 * homepage's member data): a member whose profile has answered and who has finished onboarding — on EVERY path,
 * including the pages `playerDataReady` exempts. Before that a member only gets 403 ONBOARDING_REQUIRED back
 * (Global Pool `my-entries`, `/kyc/*`, …) or has nothing to show (P3-Q12). A failed profile load lets the queries
 * run (and show their own errors) instead of waiting forever, exactly like `playerDataReady`.
 */
export function playerOnboarded(
  auth: Pick<AuthContextValue, 'status' | 'profile' | 'syncing'>,
): boolean {
  if (auth.status !== 'member') return false;
  if (auth.syncing) return false;
  return !auth.profile?.onboardingRequired;
}

/** Hook form of `playerOnboarded`. */
export function usePlayerOnboarded(): boolean {
  return playerOnboarded(useAuth());
}
