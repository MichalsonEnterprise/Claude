'use client';

import { VIP_EARNING, VIP_TIERS, levelByNumber, tierDef } from '@gp/shared/vip';
import type { VipRewardView, VipSummaryView } from '@gp/shared/vip';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Coins,
  Gamepad2,
  History,
  Lock,
  Spade,
  Target,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { ChipArt, CrownArt } from '@/components/home/art';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { ErrorState } from '@/components/ui/error-state';
import { toast } from '@/components/ui/sonner';
import { failedQueries } from '@/lib/api/errors';
import { useRgState } from '@/lib/api/rg-history';
import { useClaimMutation, useVipSummary } from '@/lib/api/vip';
import { cn } from '@/lib/utils';

import {
  EXPIRY,
  LEVEL_COUNT,
  compactRemaining,
  dateOnly,
  fmt,
  fmtPts,
  ladderTiles,
  levelOf,
  tierBenefits,
  tierName,
  weekdayDateTime,
  type LadderTile,
} from './format';
import {
  BlockedNotice,
  ClaimErrorNote,
  Credits,
  PlayWithinLimitsCard,
  ProgressBar,
  TierPill,
  VIP_ROUTES,
  VipFrame,
  VipSkeleton,
  useServerNow,
} from './parts';

/** The sentence under the status bar: points to the next level / tier and the next roll-off (all from the ledger). */
export function progressSentence(d: VipSummaryView): string {
  const p = d.progress;
  const parts: string[] = [];
  if (p.nextLevel) {
    parts.push(`${fmtPts(p.nextLevel.pointsToGo)} points to Level ${p.nextLevel.level} (${p.nextLevel.label})`);
  } else {
    parts.push('You are at the top level');
  }
  if (p.nextTier) parts.push(`${fmtPts(p.nextTier.pointsToGo)} points to ${p.nextTier.name}`);
  let sentence = `${parts.join(' · ')}.`;
  const first = d.rollOff.schedule[0];
  if (first) {
    sentence += ` Next roll-off: ${fmtPts(first.points)} pts from ${dateOnly(first.firstAt)}`;
    const min = tierDef(p.tier).minPoints;
    if (min > 0) {
      sentence += d.rollOff.tierHeldUntil
        ? ` — with no further play you keep ${tierName(p.tier)} until ${dateOnly(d.rollOff.tierHeldUntil.at)}.`
        : ` — you stay ${tierName(p.tier)} (minimum ${fmtPts(min)}).`;
    } else {
      sentence += '.';
    }
  } else if (d.progress.statusPoints === 0) {
    sentence += ' Points come from your settled DEMO bets — there is no way to buy them.';
  }
  return sentence;
}

// ── hero ───────────────────────────────────────────────────────────────────────────────────────

function TierTrack({ d }: { d: VipSummaryView }) {
  const p = d.progress;
  const max = p.nextTier ? p.nextTier.minPoints : levelByNumber(LEVEL_COUNT)!.minPoints;
  const percent = Math.min(100, Math.floor((p.statusPoints * 100) / max));
  const ticks = VIP_TIERS.filter((t) => t.minPoints > 0 && t.minPoints <= max);
  return (
    <div className="flex flex-col gap-2" data-testid="vip-track">
      <div className="relative pt-1">
        <ProgressBar
          percent={percent}
          tier={p.tier}
          size="l"
          label={`Status points ${fmtPts(p.statusPoints)} of ${fmtPts(max)}`}
        />
        {ticks.map((t) => (
          <span
            key={t.tier}
            aria-hidden
            className="absolute top-0 h-4 w-0.5 -translate-x-1/2 rounded-full bg-border-strong"
            style={{ left: `${Math.min(99, (t.minPoints * 100) / max)}%` }}
          />
        ))}
      </div>
      <ul className="relative hidden h-5 text-caption text-text-tertiary tablet:block" aria-label="Tier thresholds">
        {ticks.map((t, i) => (
          <li
            key={t.tier}
            className={cn('absolute whitespace-nowrap', i === ticks.length - 1 && 'right-0')}
            style={i === ticks.length - 1 ? undefined : { left: `${(t.minPoints * 100) / max}%`, transform: 'translateX(-50%)' }}
          >
            {t.name} {fmtPts(t.minPoints)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function StatusHero({ d }: { d: VipSummaryView }) {
  const p = d.progress;
  const nextName = p.nextTier?.name ?? null;
  return (
    <Card
      variant="default"
      radius="xl"
      padding="none"
      className="min-h-[300px] overflow-hidden tablet:flex-row"
      data-testid="vip-hero"
    >
      <div className="relative flex min-w-0 flex-1 flex-col gap-4 p-5 tablet:p-8">
        <CrownArt className="pointer-events-none absolute -right-3 -top-1 w-[96px] tablet:hidden" />
        <div className="flex flex-wrap items-center gap-2.5 max-tablet:pr-20">
          <TierPill tier={p.tier} size="m" />
          <span className="text-label-m text-text-secondary">{levelOf(p.level)}</span>
          <DemoBadge size="s" />
        </div>
        <h2 className="text-h2 tablet:text-h1" data-testid="vip-level-label">
          {p.levelLabel}
        </h2>
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-number-l tablet:text-number-xl tabular-nums" data-testid="vip-status-points">
            {fmtPts(p.statusPoints)}
          </span>
          <span className="text-body-m text-text-tertiary">
            {p.nextTier
              ? `/ ${fmtPts(p.nextTier.minPoints)} status points to ${nextName}`
              : 'status points · top tier'}
          </span>
        </p>
        <TierTrack d={d} />
        <p className="max-w-[460px] text-body-s text-text-secondary" data-testid="vip-progress-text">
          {progressSentence(d)}
        </p>
        <div className="mt-auto flex flex-wrap items-center gap-3 pt-1">
          <Button className="max-tablet:min-h-11" asChild size="m" trailingIcon={<ArrowRight aria-hidden />}>
            <Link href={VIP_ROUTES.benefits}>
              {nextName ? `See what ${nextName} unlocks` : 'See all tiers'}
            </Link>
          </Button>
          <Button className="max-tablet:min-h-11" asChild variant="ghost" size="m" leadingIcon={<History aria-hidden />}>
            <Link href={VIP_ROUTES.points}>Points history</Link>
          </Button>
        </div>
      </div>
      <div aria-hidden className="relative hidden w-[240px] shrink-0 overflow-hidden tablet:block">
        <span className="absolute -top-20 left-7 h-[640px] w-[300px] -rotate-[14deg] bg-gold-tint-strong" />
        <span className="absolute -top-16 left-[190px] h-[640px] w-[70px] -rotate-[14deg] bg-gold" />
        <CrownArt className="absolute left-5 top-10 w-[250px]" />
        <ChipArt value="500" tone="violet" className="absolute -left-2 bottom-4 size-[110px]" />
      </div>
    </Card>
  );
}

// ── this week's reward card ──────────────────────────────────────────────────────────────────────

function ClaimButton({
  reward,
  canClaim,
}: {
  reward: VipRewardView;
  canClaim: boolean;
}) {
  const claim = useClaimMutation();
  return (
    <>
      <Button
        size="l"
        block
        loading={claim.isPending}
        disabled={!canClaim || claim.isPending}
        data-testid="vip-claim-weekly"
        onClick={() =>
          claim.mutate(
            { id: reward.id },
            {
              onSuccess: (res) =>
                toast({
                  type: 'success',
                  title: 'Weekly reward claimed',
                  description: `${fmt(res.total)} DEMO credits added to your play balance (${fmt(res.playBalance)}).`,
                }),
            },
          )
        }
      >
        Claim {fmt(reward.amount)} DEMO credits
      </Button>
      <ClaimErrorNote error={claim.error} />
    </>
  );
}

function WeeklyCard({ d }: { d: VipSummaryView }) {
  const now = useServerNow(d.serverTime);
  const w = d.weeklyReward;
  const est = d.weeklyEstimate;
  const def = tierDef(d.progress.tier);
  const ready = d.rewards.claimableCount;
  return (
    <Card variant="default" radius="xl" padding="m" className="gap-3.5" data-testid="vip-weekly-card">
      <p className="flex items-center gap-2 text-overline uppercase text-text-tertiary">
        {w ? 'This week’s VIP reward' : 'Your weekly reward'} <DemoBadge size="xs" />
      </p>
      {w ? (
        <>
          <p className="flex items-center gap-2 text-number-l text-text-gold">
            <Coins aria-hidden className="size-7" />
            <Credits value={w.amount} className="text-number-l" />
          </p>
          <p className="text-body-s text-text-secondary">
            {w.title.replace('Weekly reward — ', '')} weekly reward for your play {w.detail.replace('Your play ', '')}. It
            waits for you in your rewards — {EXPIRY.nothing}.
          </p>
          <p className="flex items-start gap-2 text-body-s text-text-secondary">
            <Clock aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
            Calculated {weekdayDateTime(w.availableAt)} at your tier’s published rate.
          </p>
          <ClaimButton reward={w} canClaim={d.eligibility.canClaim} />
          <p className="text-caption text-text-tertiary">
            Optional — claiming adds it to your DEMO play balance. No wagering, no cash value, {EXPIRY.nothing}.
          </p>
        </>
      ) : def.weeklyPer1000 ? (
        <>
          <p className="flex items-center gap-2 text-number-l text-text-primary">
            <Coins aria-hidden className="size-7 text-icon-gold" />
            {est.amount ? <Credits value={est.amount} className="text-number-l" /> : <span className="tabular-nums">0.00</span>}
          </p>
          <p className="text-body-s text-text-secondary">
            So far this week: <strong className="text-text-primary">{fmtPts(est.points)} points</strong> at {tierName(est.tier)}’s
            published rate ({fmt(est.per1000 ?? '0')} DEMO credits per 1,000 points). The final amount follows your tier at the
            end of the week.
          </p>
          <p className="flex items-start gap-2 text-body-s text-text-secondary">
            <Clock aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
            <span>
              Calculated {weekdayDateTime(est.calculatedAt)}
              {now !== null && <> · in {compactRemaining(est.calculatedAt, now)}</>}
            </span>
          </p>
          {ready > 0 ? (
            <Button asChild variant="secondary" size="l" block>
              <Link href={VIP_ROUTES.rewards}>
                {ready} reward{ready === 1 ? '' : 's'} ready in Rewards
              </Link>
            </Button>
          ) : (
            <p className="text-caption text-text-tertiary">
              Nothing to claim yet. When a week’s reward is calculated it appears here and in Rewards — optional, {EXPIRY.never ? 'never expiring' : EXPIRY.claim}.
            </p>
          )}
        </>
      ) : (
        <>
          <p className="text-h4">Weekly rewards start at Silver</p>
          <p className="text-body-s text-text-secondary">
            At {fmtPts(tierDef('silver').minPoints)} status points you earn a weekly reward at the published rate —{' '}
            {fmtPts(Math.max(0, tierDef('silver').minPoints - d.progress.statusPoints))} points to go. Points come from your
            settled DEMO bets; there is no way to buy them.
          </p>
          {ready > 0 ? (
            <Button asChild variant="secondary" size="l" block>
              <Link href={VIP_ROUTES.rewards}>
                {ready} reward{ready === 1 ? '' : 's'} ready in Rewards
              </Link>
            </Button>
          ) : (
            <Button asChild variant="secondary" size="l" block trailingIcon={<ArrowRight aria-hidden />}>
              <Link href={VIP_ROUTES.benefits}>See the tier table</Link>
            </Button>
          )}
        </>
      )}
    </Card>
  );
}

// ── level ladder ─────────────────────────────────────────────────────────────────────────────────

function LadderIcon({ tile }: { tile: LadderTile }) {
  if (tile.state === 'done' || tile.state === 'now')
    return <CheckCircle2 aria-hidden className="size-4 text-status-success" />;
  if (tile.state === 'next') return <Target aria-hidden className="size-4 text-icon-brand" />;
  return <Lock aria-hidden className="size-4 text-icon-muted" />;
}

function Ladder({ d }: { d: VipSummaryView }) {
  const tiles = ladderTiles(d.progress.level, d.progress.statusPoints, d.levels);
  const tn = tierName(d.progress.tier);
  return (
    <Card variant="default" radius="xl" padding="m" className="gap-5" data-testid="vip-ladder">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-h4">Your path through {tn}</h2>
          <p className="max-w-[640px] text-body-s text-text-secondary">
            Every level after the first pays a one-off reward in DEMO credits when you reach it — no wagering, no cash value.
            Claim it in Rewards{EXPIRY.never ? ', whenever you like' : `: ${EXPIRY.claim}`}.
          </p>
        </div>
        <DemoBadge size="s" />
      </div>
      <ol className="grid gap-2 max-tablet:-mx-1 laptop:grid-cols-7 tablet:grid-cols-4">
        {tiles.map((t) => (
          <li
            key={t.level}
            data-testid={`ladder-${t.level}`}
            data-state={t.state}
            aria-current={t.state === 'now' ? 'step' : undefined}
            className={cn(
              'flex items-center gap-3 rounded-lg border p-3 tablet:flex-col tablet:items-stretch tablet:gap-2 tablet:p-4',
              t.state === 'now'
                ? 'border-border-brand bg-surface-selected'
                : 'border-border-subtle bg-surface-raised',
            )}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 tablet:flex-none">
              <div className="hidden items-center justify-between tablet:flex">
                <span className={cn('text-overline uppercase', t.state === 'now' ? 'text-text-brand' : 'text-text-tertiary')}>
                  Level {t.level}
                </span>
                <LadderIcon tile={t} />
              </div>
              <p className={cn('text-h5', t.state === 'locked' && 'text-text-secondary')}>
                {t.label}
                <span className="text-caption text-text-tertiary tablet:hidden"> · Level {t.level}</span>
              </p>
              <p className="text-caption text-text-tertiary">{fmtPts(t.minPoints)} pts</p>
              {t.percent !== null && (
                <ProgressBar percent={t.percent} size="s" label={`Progress to ${t.label}`} className="mt-1" />
              )}
              <p
                className={cn(
                  'text-caption',
                  t.state === 'now'
                    ? 'text-text-brand'
                    : t.rewardState === 'claimed'
                      ? 'text-text-success'
                      : 'text-text-tertiary',
                )}
              >
                {t.note}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2 tablet:justify-start">
              <span className="tablet:hidden">
                <LadderIcon tile={t} />
              </span>
              {t.reward ? (
                <Credits
                  value={t.reward}
                  className={cn('text-number-s', t.state === 'locked' && 'text-text-secondary')}
                />
              ) : (
                <span className="text-caption text-text-tertiary">No reward</span>
              )}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}

// ── info cards ───────────────────────────────────────────────────────────────────────────────────

function BenefitsCard({ d }: { d: VipSummaryView }) {
  const lines = tierBenefits(d.progress.tier);
  return (
    <Card variant="default" padding="m" className="gap-3" data-testid="vip-benefits-card">
      <h3 className="text-h5">Your {tierName(d.progress.tier)} benefits</h3>
      <ul className="flex flex-col gap-2.5">
        {lines.map((l) => (
          <li key={l} className="flex items-start gap-2 text-body-s text-text-primary">
            <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-status-success" />
            {l}
          </li>
        ))}
        <li className="flex items-start gap-2 text-body-s text-text-primary">
          <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-status-success" />
          The same odds, limits and security checks as every tier
        </li>
      </ul>
      <Button asChild variant="ghost" size="s" className="mt-auto self-start max-tablet:min-h-11" trailingIcon={<ArrowRight aria-hidden />}>
        <Link href={VIP_ROUTES.benefits}>Compare all tiers</Link>
      </Button>
    </Card>
  );
}

const EARN_ICON: Record<string, React.ReactNode> = {
  originals: <Gamepad2 aria-hidden />,
  table: <Spade aria-hidden />,
};

function EarnCard() {
  return (
    <Card variant="default" padding="m" className="gap-3" data-testid="vip-earn-card">
      <h3 className="text-h5">How you earn status points</h3>
      <ul className="flex flex-col gap-3">
        {VIP_EARNING.earns.map((e) => (
          <li key={e.key} className="flex items-start gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-raised text-icon-default [&_svg]:size-4">
              {EARN_ICON[e.key]}
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <p className="text-body-s-strong">{e.title}</p>
              <p className="text-caption text-text-tertiary">{e.body}</p>
            </div>
          </li>
        ))}
        <li className="flex items-start gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-raised text-icon-muted [&_svg]:size-4">
            <Lock aria-hidden />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="text-body-s-strong">What does not earn points</p>
            <p className="text-caption text-text-tertiary">{VIP_EARNING.never[0]}.</p>
          </div>
        </li>
      </ul>
      <p className="mt-auto flex flex-wrap items-center gap-1.5 text-caption text-text-secondary">
        Example: a settled 36.00 DEMO credit bet = 36 pts <DemoBadge size="xs" />
      </p>
    </Card>
  );
}

// ── page ─────────────────────────────────────────────────────────────────────────────────────────

/** USR-V1 — current level and progress. */
export function VipLevelPage() {
  const q = useVipSummary();
  const rg = useRgState();
  const failure = failedQueries(q);
  const d = q.data;
  const limitsSet = rg.data
    ? rg.data.limits.filter((l) => l.limit !== null || l.minutes !== null).length
    : undefined;
  return (
    <VipFrame
      tab="level"
      title="VIP Club"
      description="Your tier, level and the rewards you have unlocked. Status points count your settled DEMO play from the last 365 days."
      mobileSub={d ? `${d.progress.levelLabel} · ${levelOf(d.progress.level)}` : undefined}
      rewardsCount={d?.rewards.claimableCount}
      actions={
        <>
          <Button className="max-tablet:min-h-11" asChild variant="ghost" size="m">
            <Link href={`${VIP_ROUTES.programme}#how-it-works`}>How VIP works</Link>
          </Button>
          <Button className="max-tablet:min-h-11" asChild variant="secondary" size="m" trailingIcon={<ArrowRight aria-hidden />}>
            <Link href={VIP_ROUTES.benefits}>Compare tiers</Link>
          </Button>
        </>
      }
    >
      {failure.failed ? (
        <ErrorState
          error={failure.error}
          onRetry={failure.retry}
          retrying={failure.retrying}
          what="your VIP level"
        />
      ) : !d ? (
        <VipSkeleton rows={2} />
      ) : (
        <>
          <BlockedNotice eligibility={d.eligibility} />
          <div className="grid items-stretch gap-4 laptop:grid-cols-[minmax(0,1fr)_376px]">
            <StatusHero d={d} />
            <WeeklyCard d={d} />
          </div>
          <Ladder d={d} />
          <div className="grid gap-4 laptop:grid-cols-3 laptop:items-start">
            <BenefitsCard d={d} />
            <EarnCard />
            <PlayWithinLimitsCard limitsSet={limitsSet} />
          </div>
        </>
      )}
    </VipFrame>
  );
}

