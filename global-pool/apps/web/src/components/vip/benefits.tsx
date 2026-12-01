'use client';

import { VIP_NEVER_CHANGES, VIP_TIERS, nextTierOf, tierDef } from '@gp/shared/vip';
import type { VipSummaryView } from '@gp/shared/vip';
import { ArrowRight, CheckCircle2, History, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { ErrorState } from '@/components/ui/error-state';
import { failedQueries } from '@/lib/api/errors';
import { useVipSummary } from '@/lib/api/vip';

import { LEVEL_COUNT, fmt, fmtPts, tierBenefits, tierName } from './format';
import { BlockedNotice, ProgressBar, TierPill, VIP_ROUTES, VipFrame, VipSkeleton } from './parts';
import { ComparisonTable, TierCarousel } from './tiers';

/** What the NEXT tier adds, from the published table (never more than is paid). */
export function NextTierCard({ d }: { d: VipSummaryView }) {
  const next = nextTierOf(d.progress.tier);
  const p = d.progress;
  if (!next) {
    return (
      <Card variant="default" padding="m" className="gap-3" data-testid="vip-next-tier">
        <div className="flex items-center gap-2">
          <TierPill tier={p.tier} size="m" />
          <h2 className="text-h5">You are at the top tier</h2>
        </div>
        <p className="text-body-s text-text-secondary">
          Diamond is the highest tier. Levels keep paying a one-off reward up to Level {LEVEL_COUNT}; weekly and monthly rewards follow the
          published rates below.
        </p>
      </Card>
    );
  }
  const own = new Set(tierBenefits(p.tier));
  const adds = tierBenefits(next.tier).filter((b) => !own.has(b));
  return (
    <Card variant="default" padding="m" className="gap-3" data-testid="vip-next-tier">
      <div className="flex flex-wrap items-center gap-2">
        <TierPill tier={next.tier} size="m" />
        <h2 className="text-h5">What {next.name} adds for you</h2>
        <DemoBadge size="s" />
      </div>
      <ul className="flex flex-col gap-2">
        {(adds.length > 0 ? adds : tierBenefits(next.tier)).map((b) => (
          <li key={b} className="flex items-start gap-2 text-body-s text-text-primary">
            <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-status-success" />
            {b}
          </li>
        ))}
      </ul>
      <div className="flex items-baseline justify-between gap-3 border-t border-border-subtle pt-3 text-body-s">
        <span className="text-text-secondary">Your progress</span>
        <span className="tabular-nums" data-testid="vip-next-progress">
          {fmtPts(p.statusPoints)} / {fmtPts(next.minPoints)} pts
        </span>
      </div>
      <ProgressBar percent={p.tierPercent} tier={next.tier} size="l" label={`Progress to ${next.name}`} />
      <p className="text-caption text-text-tertiary">
        {fmtPts(next.minPoints - p.statusPoints)} points to go. Points come from your settled DEMO bets — there is no way to buy
        them. {tierDef(next.tier).weeklyPer1000 && `${next.name} pays ${fmt(tierDef(next.tier).weeklyPer1000!)} DEMO credits per 1,000 points each week.`}
      </p>
    </Card>
  );
}

export function NeverChangesCard() {
  return (
    <Card variant="default" padding="m" className="gap-3" data-testid="vip-never-changes">
      <div className="flex items-center gap-2">
        <ShieldCheck aria-hidden className="size-5 text-icon-brand" />
        <h2 className="text-h5">What VIP never changes</h2>
      </div>
      <ul className="flex flex-col gap-2">
        {VIP_NEVER_CHANGES.map((s) => (
          <li key={s} className="flex items-start gap-2 text-body-s text-text-primary">
            <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-status-info" />
            {s}
          </li>
        ))}
      </ul>
      <Button asChild variant="ghost" size="s" className="mt-auto self-start max-tablet:min-h-11" trailingIcon={<ArrowRight aria-hidden />}>
        <Link href={VIP_ROUTES.limits}>Responsible gaming tools</Link>
      </Button>
    </Card>
  );
}

/** USR-V4 — benefits and the tier comparison (public table, identical for everyone at a level). */
export function VipBenefitsPage() {
  const q = useVipSummary();
  const failure = failedQueries(q);
  const d = q.data;
  return (
    <VipFrame
      tab="benefits"
      title="Tiers & benefits"
      description={`${VIP_TIERS.length} tiers and ${LEVEL_COUNT} levels. Higher tiers add reward rates — never better odds or lighter security checks.`}
      mobileSub={`${VIP_TIERS.length} tiers · ${LEVEL_COUNT} levels · same odds for all`}
      rewardsCount={d?.rewards.claimableCount}
      actions={
        <Button className="max-tablet:min-h-11" asChild variant="secondary" size="m" leadingIcon={<History aria-hidden />}>
          <Link href={VIP_ROUTES.points}>Points history</Link>
        </Button>
      }
    >
      {failure.failed ? (
        <ErrorState error={failure.error} onRetry={failure.retry} retrying={failure.retrying} what="your VIP level" />
      ) : !d ? (
        <VipSkeleton rows={2} />
      ) : (
        <>
          <BlockedNotice eligibility={d.eligibility} />
          <TierCarousel current={d.progress.tier} />
          <section aria-label="Compare tiers" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-h4">Compare tiers</h2>
              <DemoBadge size="s" />
              <p className="text-caption text-text-tertiary tablet:ml-auto">
                Reward amounts in DEMO credits, paid to your play balance
              </p>
            </div>
            <ComparisonTable current={d.progress.tier} />
          </section>
          <div className="grid gap-4 laptop:grid-cols-2">
            <NextTierCard d={d} />
            <NeverChangesCard />
          </div>
          <p className="text-caption text-text-tertiary">
            Thresholds and reward rates are DEMO placeholder values. Terms are versioned: the version in force is {d.termsVersion}.
            Your own tier is {tierName(d.progress.tier)}.
          </p>
        </>
      )}
    </VipFrame>
  );
}
