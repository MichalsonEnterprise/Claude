'use client';

import Link from 'next/link';
import * as React from 'react';

import { ShellOverride } from '@/components/shell/shell-overrides';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { usePlayerOnboarded } from '@/lib/api/player-ready';
import { useAccountGate } from '@/lib/api/wallet';
import { useAuth } from '@/lib/auth';
import {
  useMyEntries,
  usePoolSnapshot,
  useRegion,
  useServerNow,
  useViewerBalance,
} from '@/lib/data/hooks';
import { DATA_SOURCE } from '@/lib/data/source';
import { HOME_PREVIEW_FLAGS, type HomePreview } from '@/lib/home-preview';
import { cn } from '@/lib/utils';

import { ActivitySection } from './activity';
import { FairnessSection } from './fairness';
import { FaqSection } from './faq';
import { GamesSection } from './games';
import { HeroSection } from './hero';
import {
  HomeViewProvider,
  homeGamingState,
  homeWithdrawalsState,
  type HomeView,
} from './home-context';
import { HowItWorksSection, NetworksSection, SecuritySection } from './info-sections';
import { PoolLiveSection } from './pool-live';
import { AffiliateSection, VipSection } from './programs';

/**
 * PUB-01 Homepage (public lobby). Sections H1–H11 here; H12 is the shell's FooterMega.
 * State: viewer from auth (or the dev `?state=` preview), region gate from GET /compliance/region,
 * round scenario from the pool snapshot. See src/lib/home-preview.ts for the preview flags.
 */
export function HomePage({
  preview,
  previewEnabled,
}: {
  preview: HomePreview;
  previewEnabled: boolean;
}) {
  const auth = useAuth();
  const scenario = preview.scenario;
  const viewer: HomeView['viewer'] =
    preview.viewer ?? (auth.status === 'member' ? 'member' : 'guest');
  const region = useRegion(scenario);
  const restricted = region.data ? !region.data.permitted : false;
  const snapshotQuery = usePoolSnapshot(scenario);
  const snapshot = snapshotQuery.data;
  const roundNumber = snapshot?.current?.number ?? 0;
  // API mode: the viewer's own entries and balance (player token) — only for a real session, never a preview, and not
  // before the member has finished onboarding (my-entries answers 403 ONBOARDING_REQUIRED until then — P3-Q12).
  const onboarded = usePlayerOnboarded();
  const playerData = DATA_SOURCE !== 'api' || onboarded;
  const myEntries = useMyEntries(
    roundNumber,
    viewer === 'member' && roundNumber > 0 && playerData,
    snapshot?.current?.id,
  );
  const balance = useViewerBalance(viewer === 'member' && playerData);
  const now = useServerNow(snapshot?.serverNow, snapshotQuery.dataUpdatedAt);
  // P4-Q15b: a signed-in member's gambling CTAs stay neutral until GET /auth/account-status has answered (and for an
  // account whose gaming is paused) — the lobby never offers "Enter round" to a player on a break for the second the
  // check takes. A failed check keeps the documented behaviour: the page renders, the API refuses gaming.
  const accountGate = useAccountGate();
  const checkAccount = DATA_SOURCE === 'api' && preview.viewer === null;
  const gaming = homeGamingState({
    viewer,
    checkAccount,
    status: accountGate.data,
    failed: accountGate.isError,
  });
  // P6-GEO: the restricted-region variant's lines about withdrawing follow the same status.
  const withdrawals = homeWithdrawalsState({ viewer, checkAccount, status: accountGate.data });

  const shellOverride = (
    <ShellOverride
      restricted={restricted}
      regionName={region.data?.countryName ?? null}
      previewMember={preview.viewer === 'member'}
      previewGuest={preview.viewer === 'guest'}
    />
  );

  if (!snapshot && snapshotQuery.isError) {
    // ERR-03: the server prefetch and the client fetch both failed (API down) — an error with Try again, never an
    // endless skeleton.
    return (
      <div className="flex flex-col gap-4">
        {shellOverride}
        <div className="rounded-xl border border-border-subtle bg-surface-default">
          <ErrorState
            error={snapshotQuery.error}
            onRetry={() => void snapshotQuery.refetch()}
            retrying={snapshotQuery.isFetching}
            what="the live pool"
            note="Your balance and entries are safe."
          />
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        {shellOverride}
        <Skeleton className="h-[344px] rounded-xl" />
        <Skeleton className="h-[152px] rounded-xl" />
      </div>
    );
  }

  const view: HomeView = {
    viewer,
    gaming,
    withdrawals,
    restricted,
    countryName: region.data?.countryName ?? null,
    scenario,
    snapshot,
    // Real clock in both data sources: the API serves (shifted) real close times and the mock is shifted to the
    // next 20:00 UTC (lib/data/demo-clock.ts), so countdowns never anchor to a fixed DEMO moment.
    demoNow: undefined,
    now,
    myEntries: myEntries.data ?? undefined,
    balance: balance.data,
    signIn: auth.signIn,
    signUp: auth.signUp,
  };

  return (
    <HomeViewProvider value={view}>
      {shellOverride}
      {snapshotQuery.isError && (
        // ERR-02: the figures below come from the last successful load — say that live updates are paused instead
        // of keeping a silent "LIVE" badge on stale numbers.
        <ErrorState
          variant="inline"
          error={snapshotQuery.error}
          onRetry={() => void snapshotQuery.refetch()}
          retrying={snapshotQuery.isFetching}
          title="Live pool updates are paused"
          description={`We couldn’t refresh the live pool${
            snapshotQuery.dataUpdatedAt
              ? ` — figures below are from ${new Date(snapshotQuery.dataUpdatedAt).toISOString().slice(11, 16)} UTC`
              : ''
          }. We’ll keep trying.`}
          className="mb-6"
        />
      )}
      <div className="flex flex-col gap-14 laptop:gap-16">
        <HeroSection />
        <PoolLiveSection />
        <GamesSection />
        <ActivitySection />
        <HowItWorksSection />
        <NetworksSection />
        <FairnessSection />
        <SecuritySection />
        <VipSection />
        <AffiliateSection />
        <FaqSection />
        {previewEnabled && <PreviewSwitcher active={preview.flags} />}
      </div>
    </HomeViewProvider>
  );
}

/** Dev-only: links to every homepage state (see src/lib/home-preview.ts). Not rendered in production. */
function PreviewSwitcher({ active }: { active: readonly string[] }) {
  const options: { label: string; state: string | null }[] = [
    { label: 'Default', state: null },
    ...HOME_PREVIEW_FLAGS.map((f) => ({ label: f, state: f })),
    { label: 'member,no-round', state: 'member,no-round' },
  ];
  const current = active.join(',');
  return (
    <nav
      aria-label="Dev state preview"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border-strong p-3 text-caption text-text-tertiary"
    >
      <span className="font-mono">dev · ?state=</span>
      {options.map((o) => (
        <Link
          key={o.label}
          href={o.state ? `/?state=${o.state}` : '/'}
          aria-current={(o.state ?? '') === current ? 'page' : undefined}
          className={cn(
            'rounded-full border border-border-default px-2.5 py-1 font-mono hover:text-text-primary',
            (o.state ?? '') === current && 'border-border-brand text-text-brand',
          )}
        >
          {o.label}
        </Link>
      ))}
    </nav>
  );
}
