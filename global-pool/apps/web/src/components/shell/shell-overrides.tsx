'use client';

import * as React from 'react';

/**
 * Page → shell overrides. A page inside the (app) layout renders <ShellOverride …/> to tell the shell about
 * state the layout cannot know: the region gate (from GET /compliance/region) and the dev-only state preview
 * (`?state=member` shows the DEMO member chrome without signing in).
 */
export interface ShellOverrides {
  /** Region restricted: gating banner, Sign up / Deposit disabled. */
  restricted?: boolean;
  /** Country the region gate is about (shown in the banner); omitted → the banner names no country. */
  regionName?: string | null;
  /**
   * The account also has a withdrawals hold (`paused.withdrawals` of GET /auth/account-status): the region banner then
   * never says "you can still … withdraw funds" and swaps its Withdraw action for Contact support (P5-COPY-a).
   * Pages that did read the account status pass it (true or false). Pages that did not (games, Global Pool, …) leave it
   * out: the shell then reads the status itself while the region banner is shown, and a member whose status is not
   * known promises nothing (P6-GEO).
   */
  withdrawalsPaused?: boolean;
  /** Preview the shell as the DEMO member (dev-only state preview). */
  previewMember?: boolean;
  /** Preview the shell as a guest even when signed in (dev-only state preview). */
  previewGuest?: boolean;
  /**
   * Game pages (BC.GAME-style casino shell): the sidebar starts in its 72 px rail on every width ≥ 1024 so the
   * game gets the room. The burger still expands it for this visit (not saved).
   */
  collapseSidebar?: boolean;
  /**
   * Hide the global "DEMO DATA — every figure on this page is illustrative" bar. For a page whose every figure is MEASURED
   * live (/status): the bar would contradict the page; the page carries its own DEMO chip instead (web#10).
   */
  hideDemoBar?: boolean;
}

interface Ctx {
  overrides: ShellOverrides;
  setOverrides: (o: ShellOverrides) => void;
}

const ShellOverridesContext = React.createContext<Ctx | null>(null);

export function ShellOverridesProvider({ children }: { children: React.ReactNode }) {
  const [overrides, setOverrides] = React.useState<ShellOverrides>({});
  const value = React.useMemo(() => ({ overrides, setOverrides }), [overrides]);
  return <ShellOverridesContext value={value}>{children}</ShellOverridesContext>;
}

export function useShellOverrides(): ShellOverrides {
  return React.useContext(ShellOverridesContext)?.overrides ?? {};
}

const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;

/** Declarative override; cleared when the page unmounts. Renders nothing. */
export function ShellOverride({
  restricted,
  regionName,
  withdrawalsPaused,
  previewMember,
  previewGuest,
  collapseSidebar,
  hideDemoBar,
}: ShellOverrides) {
  const set = React.useContext(ShellOverridesContext)?.setOverrides;
  useIsomorphicLayoutEffect(() => {
    if (!set) return;
    set({
      restricted,
      regionName,
      withdrawalsPaused,
      previewMember,
      previewGuest,
      collapseSidebar,
      hideDemoBar,
    });
    return () => set({});
  }, [
    set,
    restricted,
    regionName,
    withdrawalsPaused,
    previewMember,
    previewGuest,
    collapseSidebar,
    hideDemoBar,
  ]);
  return null;
}
