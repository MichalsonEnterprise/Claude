'use client';

import * as React from 'react';

import {
  withdrawalsStateOf,
  type WithdrawalsState,
} from '@/components/compliance/withdrawals-state';
import type { AccountStatus } from '@/lib/api/auth';
import { DATA_SOURCE } from '@/lib/data/source';
import type { HomeScenario, MyEntriesView, PoolSnapshot, ViewerBalance } from '@/lib/data/types';

/**
 * True when the member figures that are still mock-only (live-bets "YOU" row, rakeback amount, VIP tier) describe this
 * viewer: only in the mock data source, where the signed-in viewer IS the DEMO player @nova.k. With the API those
 * feeds are not the member's own, so they are never shown as theirs (R37 / Q02).
 */
export function viewerIsDemoPlayer(viewer: 'guest' | 'member'): boolean {
  return viewer === 'member' && DATA_SOURCE !== 'api';
}

/**
 * Whether the lobby's gambling CTAs ("Add entries", "Enter round", "Participate") may be offered to the viewer (P4-Q15b):
 *  - `open`     — guests, and members whose account allows gaming (or whose status could not be loaded: the page renders
 *                 and the API still refuses gaming);
 *  - `checking` — a signed-in member whose `GET /auth/account-status` has not answered yet: neutral, never enabled, so a
 *                 player on a break / self-exclusion never sees an enabled CTA while the check is in flight;
 *  - `paused`   — a member whose account status says gaming is paused (break, self-exclusion, suspension, gaming hold).
 */
export type HomeGaming = 'open' | 'checking' | 'paused';

export function homeGamingState(input: {
  viewer: 'guest' | 'member';
  /** False for the dev `?state=` preview and the mock data source: no API session, nothing to check. */
  checkAccount: boolean;
  /** GET /auth/account-status (undefined until it answers). */
  status: Pick<AccountStatus, 'paused'> | null | undefined;
  /** The status request failed and nothing is cached. */
  failed: boolean;
}): HomeGaming {
  if (input.viewer !== 'member' || !input.checkAccount) return 'open';
  if (input.status) return input.status.paused.gaming ? 'paused' : 'open';
  return input.failed ? 'open' : 'checking';
}

/**
 * What the lobby's restricted-region variant may say about withdrawals (P6-GEO): a guest, the mock data source and the dev
 * `?state=` preview have no account to hold (`open` — the product wording applies); a member follows
 * `GET /auth/account-status` and is `unknown` until it answers (the variant then promises nothing).
 */
export function homeWithdrawalsState(input: {
  viewer: 'guest' | 'member';
  /** False for the dev `?state=` preview and the mock data source: no API session, nothing to check. */
  checkAccount: boolean;
  /** GET /auth/account-status (undefined until it answers). */
  status: Pick<AccountStatus, 'paused'> | null | undefined;
}): WithdrawalsState {
  if (input.viewer !== 'member' || !input.checkAccount) return 'open';
  return withdrawalsStateOf(input.status);
}

/** Resolved homepage view state shared by every section (viewer, region gate, round scenario, clock). */
export interface HomeView {
  viewer: 'guest' | 'member';
  /** Account-status gate for the member CTAs (see HomeGaming); omitted = `open`. */
  gaming?: HomeGaming;
  /** Withdrawals state for the restricted-region wording (see `homeWithdrawalsState`); omitted = `open`. */
  withdrawals?: WithdrawalsState;
  /** Region gate: gaming / deposit CTAs disabled, promotions hidden, withdraw stays available. */
  restricted: boolean;
  countryName: string | null;
  scenario: HomeScenario;
  snapshot: PoolSnapshot;
  /** DEMO clock anchor for countdowns (mock data); undefined → real clock. */
  demoNow: string | undefined;
  /** Server-clock estimate in epoch ms (ticks every second). */
  now: number | null;
  myEntries: MyEntriesView | undefined;
  balance: ViewerBalance | undefined;
  signIn: () => void;
  signUp: () => void;
}

const HomeViewContext = React.createContext<HomeView | null>(null);

export function HomeViewProvider({
  value,
  children,
}: {
  value: HomeView;
  children: React.ReactNode;
}) {
  return <HomeViewContext value={value}>{children}</HomeViewContext>;
}

export function useHomeView(): HomeView {
  const v = React.useContext(HomeViewContext);
  if (!v) throw new Error('useHomeView must be used inside <HomeViewProvider>');
  return v;
}
