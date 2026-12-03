/**
 * Where the auth dialog sends a member after a successful sign-in (AUTH-04 success → onboarding / lobby / AUTH-18).
 * Pure and unit-tested (test/closeout-pass2-web.test.tsx).
 *
 * - Consents still missing → /onboarding (with `next`).
 * - Gaming paused by the account gate (self-exclusion or cooling-off, suspension, region, gaming hold) and the
 *   destination is a gambling surface (the lobby, Global Pool, games, promotions, new deposits) → the matching
 *   /restricted/* page instead, so the player never lands on Participate / Enter round CTAs (Q15). Non-gambling
 *   destinations (withdraw, wallet, history, account, RG, support, legal) are honoured: withdrawals stay available.
 * - Otherwise `next`, then the page the dialog returns to; null = stay where the dialog opened.
 *
 * `gateGuardTarget()` is the other half of Q15 (P3-Q15): the landing above only covers the dialog's own Continue /
 * X buttons. Escape, an outside click, the topbar's Sign in, a member opening /sign-in, an OAuth return and the Privy
 * wallet modal all end on the lobby without going through it — so the session layer also runs this guard on the lobby
 * itself, whatever the way in.
 */
import { isAgeGated } from '@/components/compliance/routes';
import { routeForGate, type AccountGate, type AccountStatus } from '@/lib/api/auth';

export interface LandingInput {
  needsOnboarding: boolean;
  /** Validated `?next=` (safeNext) the dialog was opened with. */
  next?: string | null;
  /** Page the dialog returns to when it closes (the /sign-in route's lobby behind). */
  returnTo?: string | null;
  /** Page the dialog is open on. */
  pathname: string;
  /** GET /auth/account-status; undefined when it could not be loaded (the API still refuses gaming). */
  status?: Pick<AccountStatus, 'gate' | 'paused'> | null;
}

export type Landing = { to: string; mode: 'push' | 'replace' } | null;

/** /restricted/* page for an account whose gaming is paused by the gate (null = gaming is not paused). */
function gamingGateRoute(status?: Pick<AccountStatus, 'gate' | 'paused'> | null): string | null {
  const to = status?.paused.gaming ? routeForGate(status.gate) : null;
  return to && to !== '/onboarding' ? to : null;
}

export function postSignInLanding({
  needsOnboarding,
  next,
  returnTo,
  pathname,
  status,
}: LandingInput): Landing {
  if (needsOnboarding)
    return { to: `/onboarding${next ? `?next=${encodeURIComponent(next)}` : ''}`, mode: 'push' };
  const destination = next ?? returnTo ?? pathname;
  const restricted = gamingGateRoute(status);
  if (restricted && isAgeGated(destination)) return { to: restricted, mode: 'replace' };
  if (next) return { to: next, mode: 'push' };
  if (returnTo) return { to: returnTo, mode: 'replace' };
  return null;
}

/**
 * Gates the lobby sends a member away from. A restricted REGION is not one of them: the lobby has its own restricted
 * variant (PUB-01: gating banner, disabled CTAs, withdraw / self-exclusion still available) and the geo interstitial
 * covers the gaming pages. A withdrawals-only hold (`under_review` with gaming not paused) never blocks the lobby.
 */
const GUARDED_GATES: readonly AccountGate[] = ['self_excluded', 'suspended', 'under_review'];

/**
 * Pages the account gate guards: the lobby, which shows gambling CTAs ("Add entries", "Enter round") and has no
 * account-gate state of its own. Global Pool, the games and the deposit flow already render their own pause for a
 * restricted account (break banner + disabled CTAs, ERR-05, "deposits are paused"), so they stay reachable.
 */
export function isGateGuarded(pathname: string): boolean {
  const p = pathname.split(/[?#]/)[0] ?? '';
  return p === '' || p === '/';
}

export interface GateGuardInput {
  pathname: string;
  /** GET /auth/account-status; undefined while loading / when it could not be loaded (the API still refuses gaming). */
  status?: Pick<AccountStatus, 'gate' | 'paused'> | null;
}

/**
 * Where a signed-in, onboarded member who is on a guarded page must go instead (a /restricted/* page), or null to
 * stay. Independent of how the member got here (P3-Q15).
 */
export function gateGuardTarget({ pathname, status }: GateGuardInput): string | null {
  if (!isGateGuarded(pathname) || !status || !GUARDED_GATES.includes(status.gate)) return null;
  return gamingGateRoute(status);
}
