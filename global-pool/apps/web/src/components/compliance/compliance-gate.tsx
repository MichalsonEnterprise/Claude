'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import type { GeoDecision } from '@/lib/api/compliance';
import { onboardingExempt, useAuth, useAuthUi } from '@/lib/auth';

import { AgeGateDialog } from './age-gate';
import { GeoBlockInterstitial } from './geo-block';
import {
  GATE_ROUTES,
  geoGateWaitsForQuery,
  holdsForAgeGate,
  isAgeGated,
  isGeoGated,
} from './routes';
import { markUnderAge, readAgeConfirmation, readUnderAge, saveAgeConfirmation } from './storage';
import { useGeoDecision } from './use-geo';

/**
 * Pure decision of the compliance gates for one render (unit-tested in test/gates.test.tsx):
 * - `geo`  — PUB-21 interstitial instead of the page: a gaming / financial page and the API says the location is
 *   restricted. While the decision loads on such a page the content is held (no gaming UI flashes first), and so is
 *   `/wallet/deposit` until its query string is read (the `?ref=DP-…` tracker is not gated); an unreachable API
 *   shows the page — the server refuses every gaming / deposit request anyway.
 * - `age`  — PUB-22 modal over the page: a gambling surface, a guest (a member's onboarding `ageConfirmed` consent
 *   is authoritative), no valid browser confirmation and a permitted (or unknown) location. A member who has finished
 *   onboarding never sees it. A member who is still onboarding is sent to /onboarding by the session layer — EXCEPT on the
 *   public programme pages that stay open before onboarding (`onboardingExempt`: VIP, Winners Hall, Leaderboard,
 *   affiliates, promotions, `/r/<code>`): there no 18+ consent has been recorded yet, so such a member is treated like a
 *   guest (`onboarding: true`) — modal, held invite landing, no click, no `gp_ref` cookie (verify3 privacy#0).
 * - `exit` — "I am under 18" was answered in this browser session: gambling surfaces go to the exit page.
 */
export type GateView = 'page' | 'hold' | 'geo' | 'age' | 'exit';

export function gateView(input: {
  pathname: string;
  /** Query string of the page (`null` = not known yet). `/wallet/deposit?ref=DP-…` tracks a sent deposit. */
  search?: string | null;
  geo: { status: 'pending' | 'error' | 'success'; permitted: boolean | null };
  auth: 'loading' | 'guest' | 'member';
  /**
   * A signed-in member who has NOT finished onboarding and is not redirected from this page (they stay on an
   * onboarding-exempt programme page). No 18+ consent exists for them yet, so the browser age gate applies exactly as for a
   * guest. `false` / absent for a member whose onboarding is done (their consent is authoritative).
   */
  onboarding?: boolean;
  ageConfirmed: boolean | null;
  underAge: boolean;
  /** The GLOBAL POOL sign-in dialog is open (the age question waits behind it). */
  authDialogOpen?: boolean;
}): GateView {
  const geoGated = isGeoGated(input.pathname, input.search);
  const ageGated = isAgeGated(input.pathname);
  if (geoGated) {
    if (input.geo.status === 'pending') return 'hold';
    if (input.geo.status === 'success' && input.geo.permitted === false) {
      // A cached restricted decision must not flash the interstitial over a deposit tracker whose query is unread.
      return geoGateWaitsForQuery(input.pathname, input.search) ? 'hold' : 'geo';
    }
  }
  const asGuest = input.auth === 'guest' || (input.auth === 'member' && input.onboarding === true);
  if (!ageGated || !asGuest) return 'page';
  if (input.underAge) return 'exit';
  // Storage not read yet (first client pass) or the location is still being decided: no flash of the modal.
  if (input.ageConfirmed === null || input.geo.status === 'pending') return 'page';
  if (input.ageConfirmed) return 'page';
  // A restricted location offers no gambling to confirm for (the homepage shows its own restricted variant).
  if (input.geo.status === 'success' && input.geo.permitted === false) return 'page';
  return input.authDialogOpen ? 'page' : 'age';
}

const GateContext = React.createContext<{ hold: boolean; view: GateView }>({
  hold: false,
  view: 'page',
});

/**
 * The gate decision of the page being rendered. A page that does something the moment it mounts for a visitor (the
 * invite landing records a click and saves `gp_ref`) must do it only when this is `page`: under `age` the 18+ modal is
 * still open over it, and `hold` / `exit` / `geo` mean the visitor is not (yet) allowed to see a gambling surface.
 */
export function useGateView(): GateView {
  return React.useContext(GateContext).view;
}

/**
 * PUB-21 / PUB-22 gate controller for the player app (`app/(app)/layout.tsx`): renders the geo interstitial INSTEAD
 * of the casino shell + page for a restricted location on gaming / financial pages, and the age gate over gambling
 * surfaces for guests. A courtesy layer only — the API enforces region, age (onboarding) and RG on every request.
 */
export function ComplianceGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '/';
  const router = useRouter();
  const auth = useAuth();
  const ui = useAuthUi();
  // The query string comes from <SearchProbe> (inside Suspense, so static pages still prerender); null until read.
  const [search, setSearch] = React.useState<string | null>(null);
  const gated = isGeoGated(pathname, search) || isAgeGated(pathname);
  const geo = useGeoDecision({ enabled: gated });

  // Browser memory is read after mount (cookie / localStorage, try/catch inside) so SSR and hydration match.
  const [memory, setMemory] = React.useState<{ confirmed: boolean | null; underAge: boolean }>({
    confirmed: null,
    underAge: false,
  });
  React.useEffect(() => {
    setMemory({ confirmed: readAgeConfirmation() !== null, underAge: readUnderAge() });
  }, [pathname]);

  const decision: GeoDecision | undefined = geo.data;
  const view = gateView({
    pathname,
    search,
    geo: {
      status: !gated ? 'success' : geo.isError ? 'error' : decision ? 'success' : 'pending',
      permitted: decision ? decision.permitted : null,
    },
    auth: auth.status,
    // Still onboarding AND allowed to stay on this page (an onboarding-exempt programme page): no 18+ consent yet.
    onboarding:
      auth.status === 'member' &&
      !auth.syncing &&
      auth.profile?.onboardingRequired === true &&
      onboardingExempt(pathname),
    ageConfirmed: memory.confirmed,
    underAge: memory.underAge,
    authDialogOpen: ui.dialog !== null,
  });

  React.useEffect(() => {
    if (view === 'exit') router.replace(GATE_ROUTES.ageRestricted);
  }, [view, router]);

  const probe = (
    <React.Suspense fallback={null}>
      <SearchProbe onChange={setSearch} />
    </React.Suspense>
  );
  if (view === 'geo' && decision) {
    return (
      <>
        {probe}
        <GeoBlockInterstitial decision={decision} />
      </>
    );
  }

  return (
    <GateContext.Provider
      value={{
        hold: view === 'hold' || view === 'exit' || (view === 'age' && holdsForAgeGate(pathname)),
        view,
      }}
    >
      {probe}
      {children}
      <AgeGateDialog
        open={view === 'age'}
        detected={decision}
        onEnter={(country) => {
          saveAgeConfirmation(country);
          setMemory({ confirmed: true, underAge: false });
        }}
        onUnderAge={() => {
          markUnderAge();
          setMemory({ confirmed: false, underAge: true });
        }}
        // "Already a member? Sign in" is for visitors who are signed out; a signed-in member who is still onboarding has
        // nothing to sign in to.
        onSignIn={
          auth.status === 'member'
            ? undefined
            : () => (auth.openAuth ? auth.openAuth('sign-in', { next: pathname }) : auth.signIn())
        }
      />
    </GateContext.Provider>
  );
}

/** Reports the page's query string to the gate (re-renders on every search change, renders nothing). */
function SearchProbe({ onChange }: { onChange: (search: string) => void }) {
  const search = useSearchParams()?.toString() ?? '';
  React.useEffect(() => onChange(search), [search, onChange]);
  return null;
}

/**
 * Inside the shell's content area: holds a gaming / financial page while the geo decision loads (skeleton, never
 * the gaming UI first) and while an under-18 answer redirects to the exit page.
 */
export function GateContent({ children }: { children: React.ReactNode }) {
  const { hold } = React.useContext(GateContext);
  if (!hold) return <>{children}</>;
  return (
    <div className="flex flex-col gap-6" aria-busy="true" data-gate="hold">
      <p className="sr-only" role="status">
        Checking where GLOBAL POOL is available…
      </p>
      <Skeleton className="h-10 w-72 max-w-full" />
      <div className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-48" />
        ))}
      </div>
      <Skeleton className="h-32" />
    </div>
  );
}
