'use client';

import {
  VIP_CREDITS_LABEL,
  VIP_EARNING,
  VIP_FAQ,
  VIP_LEVEL_COUNT,
  VIP_PLACEHOLDER_NOTE,
  VIP_POINTS,
  VIP_REWARDS,
  VIP_TERMS_VERSION,
  VIP_TIERS,
  VIP_SAME_FOR_EVERYONE,
  tierDef,
  tierRewardRange,
  weeklyRewardAmount,
} from '@gp/shared/vip';
import {
  ArrowRight,
  Calendar,
  CalendarClock,
  ChevronRight,
  Coins,
  Gift,
  HeartHandshake,
  LifeBuoy,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { ChipArt, CrownArt } from '@/components/home/art';
import { VIP_TERMS_HREF } from '@/components/promotions/terms-anchors';
import { OnboardingPrompt, useOnboardingPending } from '@/components/states/onboarding-pending';
import { AgeBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { useVipSummary } from '@/lib/api/vip';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { EXPIRY, LEVEL_COUNT, REWARDED_LEVELS, fmt, fmtPts } from './format';
import { ComplianceFooter, ProgressBar, VIP_ROUTES } from './parts';
import { ComparisonTable, LevelsGrid, PointsLadderCard, TierCard } from './tiers';

function SectionHead({
  id,
  overline,
  title,
  body,
  right,
}: {
  id?: string;
  overline: string;
  title: string;
  body?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 tablet:flex-row tablet:items-end tablet:justify-between">
      <div className="flex max-w-[760px] flex-col gap-2">
        <p className="text-overline uppercase text-text-brand">{overline}</p>
        <h2 id={id} className="text-h3">
          {title}
        </h2>
        {body && <p className="text-body-m text-text-secondary">{body}</p>}
      </div>
      {right}
    </div>
  );
}

// ── hero ───────────────────────────────────────────────────────────────────────────────────────

function Hero() {
  const auth = useAuth();
  const member = auth.status === 'member';
  const summary = useVipSummary();
  // A member who has not finished onboarding keeps this page (information is open) but their level query is disabled:
  // the info line says so instead of "Loading your level…" (verify3 runner#0 / truth#0).
  const onboardingPending = useOnboardingPending();
  const mine = summary.data?.progress;
  // "Loading" only while something really is loading: the profile (it decides whether the query may run) or the query
  // itself — never for a disabled query, which is `isPending` forever.
  const loadingLevel = member && !mine && !summary.isError && (auth.syncing || summary.fetchStatus !== 'idle');
  const previewTier = mine?.tier ?? 'gold';
  const next = mine?.nextTier;
  return (
    <section
      aria-labelledby="vip-hero-title"
      className="relative overflow-hidden rounded-xl border border-border-subtle bg-surface-default"
      data-testid="vip-programme-hero"
    >
      <div aria-hidden className="absolute inset-y-0 right-0 hidden w-[44%] laptop:block">
        <span className="absolute -top-24 left-[22%] h-[640px] w-[240px] rotate-[14deg] bg-gold-tint-strong" />
        <span className="absolute -top-24 left-[8%] h-[640px] w-[44px] rotate-[14deg] bg-brand" />
      </div>
      <div className="relative grid gap-8 p-6 tablet:p-10 laptop:grid-cols-[minmax(0,1fr)_330px]">
        <div className="flex flex-col gap-5">
          <p className="flex items-center gap-2 text-overline uppercase text-text-brand">
            <CrownArt className="h-4 w-5" />
            VIP Club · {VIP_TIERS.length} tiers · {VIP_LEVEL_COUNT} levels
          </p>
          <h1 id="vip-hero-title" className="max-w-[640px] text-h2 tablet:text-h1">
            Every settled bet moves you closer to your next reward
          </h1>
          <p className="max-w-[600px] text-body-m text-text-secondary tablet:text-body-l">
            Earn {VIP_POINTS.perCredit} point for every 1.00 DEMO credit you wager on a settled game bet. Climb from Bronze to
            Diamond for weekly and monthly rewards and a reward for every level you reach after the first — all paid in DEMO
            credits with no cash value.
          </p>
          <p className="inline-flex max-w-fit items-center gap-2 rounded-lg bg-brand-tint-subtle px-3 py-2 text-body-s-strong">
            <ShieldCheck aria-hidden className="size-4 shrink-0 text-icon-brand" />
            VIP status never changes odds, payouts or results.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {onboardingPending ? (
              <Button asChild size="l" data-testid="vip-cta-onboarding">
                <Link href="/onboarding">Finish setup</Link>
              </Button>
            ) : member ? (
              <Button asChild size="l" data-testid="vip-cta-member">
                <Link href={VIP_ROUTES.level}>Open my VIP dashboard</Link>
              </Button>
            ) : (
              <Button
                size="l"
                disabled={auth.status === 'loading'}
                onClick={() => auth.signUp()}
                data-testid="vip-cta-guest"
              >
                Create free account
              </Button>
            )}
            <Button asChild variant="ghost" size="l" trailingIcon={<ArrowRight aria-hidden />}>
              <Link href="#how-it-works">How points work</Link>
            </Button>
          </div>
          <p className="flex flex-wrap items-center gap-2 text-caption text-text-tertiary">
            <Link
              href={VIP_TERMS_HREF}
              className="text-text-brand underline-offset-2 hover:underline max-tablet:inline-flex max-tablet:min-h-11 max-tablet:items-center"
            >
              Terms apply
            </Link>{' '}
            · VIP rewards are DEMO credits — no wagering, they {EXPIRY.many}
            <AgeBadge />
            <DemoBadge size="s" />
          </p>
        </div>
        <div className="flex flex-col gap-3" data-testid="vip-hero-preview">
          <TierCard
            tier={previewTier}
            current={Boolean(mine)}
            label={mine ? undefined : 'Example tier'}
            className="shadow-elevation-3"
          />
          {/* The chip sits in the flow, beside the info row (it used to float over it). */}
          <div className="flex items-center gap-3">
            <span aria-hidden data-testid="vip-hero-chip" className="pointer-events-none hidden shrink-0 laptop:block">
              <ChipArt value="100" tone="mint" className="size-12" />
            </span>
            {mine ? (
              <div className="flex min-w-0 flex-1 flex-col gap-2 rounded-lg border border-border-subtle bg-surface-raised p-3" data-testid="vip-hero-progress">
                <p className="flex items-baseline justify-between gap-2 text-body-s">
                  <strong className="tabular-nums">
                    {fmtPts(mine.statusPoints)}
                    {next ? ` / ${fmtPts(next.minPoints)}` : ''} pts
                  </strong>
                  <span className="text-caption text-text-tertiary">{next ? `to ${next.name}` : 'top tier'}</span>
                </p>
                <ProgressBar percent={mine.tierPercent} tier={mine.tier} label="Status points to the next tier" />
              </div>
            ) : (
              <div
                className="flex min-w-0 flex-1 flex-col items-start gap-2 rounded-lg border border-border-subtle bg-surface-raised p-3 text-caption text-text-secondary"
                data-testid="vip-hero-info"
                aria-busy={loadingLevel || undefined}
              >
                <p>
                  {onboardingPending
                    ? 'Example only — finish setting up your account to see your own tier and progress.'
                    : loadingLevel
                      ? 'Loading your level…'
                      : member && summary.isError
                        ? 'We could not load your level. Nothing about your account changed.'
                        : 'Example only — sign in to see your own tier and progress, computed from your settled DEMO bets.'}
                </p>
                {member && summary.isError && !mine && !onboardingPending && (
                  <Button
                    variant="secondary"
                    size="s"
                    className="max-tablet:min-h-11"
                    loading={summary.isFetching}
                    onClick={() => void summary.refetch()}
                  >
                    Try again
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

// ── facts ──────────────────────────────────────────────────────────────────────────────────────

function Facts() {
  const facts = [
    {
      icon: <TrendingUp aria-hidden />,
      title: `${VIP_TIERS.length} tiers · ${VIP_LEVEL_COUNT} levels`,
      body: 'Bronze → Silver → Gold → Platinum → Diamond, 5–6 levels per tier',
    },
    {
      icon: <Coins aria-hidden />,
      title: `${VIP_POINTS.perCredit} pt per 1.00 DEMO credit`,
      body: 'wagered on a settled bet in Originals and table games',
    },
    {
      icon: <Gift aria-hidden />,
      title: 'Weekly reward',
      body: `from Silver up — calculated Mondays ${String(VIP_REWARDS.weeklyCalcHourUtc).padStart(2, '0')}:00 UTC, claim whenever you like`,
    },
    {
      icon: <Calendar aria-hidden />,
      title: `Rolling ${VIP_POINTS.windowDays} days`,
      body: 'status points count your last 12 months of play; roll-off dates are shown in advance',
    },
  ];
  return (
    <ul className="grid gap-3 tablet:grid-cols-2 laptop:grid-cols-4 laptop:gap-4" data-testid="vip-facts">
      {facts.map((f) => (
        <li key={f.title}>
          <Card variant="default" padding="m" className="h-full gap-3 max-tablet:p-4">
            <div className="flex items-center justify-between">
              <span className="flex size-9 items-center justify-center rounded-md bg-brand-tint text-icon-brand [&_svg]:size-5">
                {f.icon}
              </span>
              <DemoBadge size="xs" />
            </div>
            <p className="text-h5">{f.title}</p>
            <p className="text-body-s text-text-secondary">{f.body}</p>
          </Card>
        </li>
      ))}
    </ul>
  );
}

// ── weekly reward worked example (from the published rate) ───────────────────────────────────────

function WeeklyExample() {
  const gold = tierDef('gold');
  const points = 1326;
  const amount = weeklyRewardAmount(points, 'gold') ?? '0.00';
  return (
    <Card variant="default" padding="m" className="gap-4" data-testid="weekly-example">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-h4">How the weekly reward is paid</h3>
        <DemoBadge size="s" />
      </div>
      <p className="text-body-s text-text-secondary">
        Every Monday at {String(VIP_REWARDS.weeklyCalcHourUtc).padStart(2, '0')}:00 UTC we calculate your tier’s reward for the
        week’s settled DEMO play: your points of that week × your tier’s published rate ÷ 1,000. It is added to your Rewards
        page — {EXPIRY.claim}. No wagering, no cash value, {EXPIRY.noun}.
      </p>
      <dl className="flex flex-col gap-2.5 rounded-lg bg-surface-raised p-4 text-body-s">
        <div className="flex justify-between gap-3">
          <dt className="text-text-secondary">Example (illustrative)</dt>
          <dd className="font-semibold">Gold member</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-text-secondary">Points earned Mon–Sun</dt>
          <dd className="tabular-nums">{fmtPts(points)} pts</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-text-secondary">Gold rate</dt>
          <dd className="tabular-nums">{fmt(gold.weeklyPer1000 ?? '0')} DEMO credits per 1,000 pts</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3 border-t border-border-subtle pt-2.5">
          <dt className="text-text-secondary">Weekly reward</dt>
          <dd className="text-number-m tabular-nums text-text-gold" data-testid="weekly-example-amount">
            {fmt(amount)} <span className="text-caption text-text-secondary">DEMO credits</span>
          </dd>
        </div>
      </dl>
      <p className="flex items-start gap-2 text-caption text-text-tertiary">
        <CalendarClock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        Rounded down to 0.01. The tier that counts is your tier at the end of the week.
      </p>
    </Card>
  );
}

// ── how points work ──────────────────────────────────────────────────────────────────────────────

function Steps() {
  const steps = [
    {
      n: '01',
      icon: <Coins aria-hidden />,
      title: 'Earn points',
      body: `${VIP_POINTS.perCredit} point for every 1.00 DEMO credit staked on a settled bet in Originals or table games. Open rounds earn nothing until they finish.`,
    },
    {
      n: '02',
      icon: <TrendingUp aria-hidden />,
      title: 'Level up',
      body: `${VIP_LEVEL_COUNT} levels across ${VIP_TIERS.length} tiers. Every level you reach after the first pays a one-off reward in DEMO credits — from ${tierRewardRange('bronze')!.min} at Bronze up to ${tierRewardRange('diamond')!.max} at Diamond.`,
    },
    {
      n: '03',
      icon: <Gift aria-hidden />,
      title: 'Collect rewards',
      body: `From Silver up, a weekly reward is calculated every Monday; Platinum and Diamond add a monthly one. ${EXPIRY.never ? 'Claim whenever you like — nothing expires.' : `Claim within ${EXPIRY.days} days of calculation.`}`,
    },
    {
      n: '04',
      icon: <Calendar aria-hidden />,
      title: 'Keep your tier',
      body: `Status points are a rolling ${VIP_POINTS.windowDays}-day total. Older points roll off — the dates are shown in your VIP points page well in advance.`,
    },
  ];
  return (
    <ol className="grid gap-3 tablet:grid-cols-2 laptop:grid-cols-4 laptop:gap-4" data-testid="vip-steps">
      {steps.map((s) => (
        <li key={s.n}>
          <Card variant="default" padding="m" className="h-full gap-3">
            <div className="flex items-center justify-between">
              <span className="flex size-10 items-center justify-center rounded-lg bg-brand-tint text-icon-brand [&_svg]:size-5">
                {s.icon}
              </span>
              <span className="text-number-m text-text-tertiary">{s.n}</span>
            </div>
            <h3 className="text-h5">{s.title}</h3>
            <p className="text-body-s text-text-secondary">{s.body}</p>
          </Card>
        </li>
      ))}
    </ol>
  );
}

function WorkedExample() {
  const rows: { activity: string; note?: string; amount: string; points: string }[] = [
    { activity: 'Orbit Rush — settled bets', amount: '250.00', points: '+250' },
    { activity: 'Twenty-One — settled hands', amount: '150.00', points: '+150' },
    { activity: 'Pool Dice — settled bets', amount: '100.00', points: '+100' },
    {
      activity: 'A bet that is still open',
      note: 'Points are added when it settles',
      amount: '50.00',
      points: '0',
    },
    {
      activity: 'Bets settled during a break',
      note: 'Nothing accrues while a break or self-exclusion is active',
      amount: '40.00',
      points: '0',
    },
    {
      activity: 'Reward and promotion credits',
      note: 'Credits you were given never count as wagering',
      amount: '5.00',
      points: '0',
    },
  ];
  return (
    <Card variant="default" padding="m" className="gap-6 laptop:flex-row" data-testid="worked-example">
      <div className="flex shrink-0 flex-col gap-3 laptop:w-[320px]">
        <div className="flex items-center gap-2">
          <h3 className="text-h5">Example week</h3>
          <DemoBadge size="s" />
        </div>
        <p className="text-body-s text-text-secondary">
          What counts and what doesn’t. Points are added when a bet settles and show on your VIP pages within a minute.
        </p>
      </div>
      <div className="min-w-0 flex-1 overflow-x-auto">
        <table className="w-full min-w-[420px] border-collapse text-body-s">
          <caption className="sr-only">Points earned in an example week</caption>
          <thead>
            <tr className="border-b border-border-subtle text-overline uppercase text-text-tertiary">
              <th scope="col" className="pb-2 text-left font-semibold">
                Activity
              </th>
              <th scope="col" className="pb-2 text-right font-semibold">
                Wagered (DEMO)
              </th>
              <th scope="col" className="pb-2 pl-4 text-right font-semibold">
                Points
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.activity} className="border-b border-border-subtle">
                <th scope="row" className="py-2.5 pr-3 text-left font-normal">
                  <span className="block text-text-primary">{r.activity}</span>
                  {r.note && <span className="block text-caption text-text-tertiary">{r.note}</span>}
                </th>
                <td className="py-2.5 text-right tabular-nums text-text-secondary">{r.amount}</td>
                <td className={cn('py-2.5 pl-4 text-right tabular-nums', r.points === '0' ? 'text-text-tertiary' : 'text-text-primary')}>
                  {r.points}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="pt-3 text-left text-body-m-strong">
                Points earned this week
              </th>
              <td />
              <td className="pt-3 text-right text-number-m tabular-nums text-text-brand" data-testid="worked-example-total">
                +500 pts
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

// ── promo + responsible play ─────────────────────────────────────────────────────────────────────

function PromoAndRg() {
  const auth = useAuth();
  const member = auth.status === 'member';
  const range = `${tierRewardRange('bronze')!.min}–${tierRewardRange('diamond')!.max}`;
  return (
    <div className="grid gap-4 laptop:grid-cols-2">
      <Card
        variant="gold"
        radius="xl"
        padding="l"
        className="relative min-h-[240px] justify-between overflow-hidden"
        data-testid="vip-promo"
      >
        <CrownArt className="pointer-events-none absolute -right-4 top-5 w-[132px] tablet:w-[168px]" />
        <div className="relative flex max-w-[62%] flex-col gap-3">
          <p className="flex items-center gap-2 text-overline uppercase text-text-gold">
            VIP level-up rewards <DemoBadge size="xs" />
          </p>
          <h3 className="text-h3">A reward for every level you reach after the first</h3>
          <p className="text-body-s text-text-secondary">
            {range} DEMO credits per level ({REWARDED_LEVELS} of the {LEVEL_COUNT} levels pay one), added to your play balance
            when you claim — no wagering, no cash value, {EXPIRY.never ? EXPIRY.one : EXPIRY.claim}.
          </p>
        </div>
        <div className="relative flex flex-wrap items-center gap-3">
          {member ? (
            <Button className="max-tablet:min-h-11" asChild>
              <Link href={VIP_ROUTES.rewards}>See my rewards</Link>
            </Button>
          ) : (
            <Button className="max-tablet:min-h-11" onClick={() => auth.signUp()}>Create free account</Button>
          )}
          <Link
            href="#levels"
            className="inline-flex min-h-11 items-center text-label-m text-text-secondary underline underline-offset-2 hover:text-text-primary tablet:min-h-0"
          >
            All levels
          </Link>
        </div>
      </Card>
      <Card variant="default" radius="xl" padding="l" className="gap-3" data-testid="vip-rg">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-lg bg-status-info-tint text-text-info">
            <HeartHandshake aria-hidden className="size-5" />
          </span>
          <h3 className="text-h5">Play for fun — never chase a level</h3>
        </div>
        <p className="text-body-s text-text-secondary">
          VIP rewards are never a reason to play more. We don’t raise your limits, send “almost there” nudges or VIP offers while
          a limit, break or self-exclusion is active — and nothing accrues or can be claimed during a break.
        </p>
        <div className="mt-auto flex flex-wrap items-center gap-2">
          <Button className="max-tablet:min-h-11" asChild variant="secondary" size="m">
            <Link href={VIP_ROUTES.limits}>Set limits</Link>
          </Button>
          <Button className="max-tablet:min-h-11" asChild variant="ghost" size="m" trailingIcon={<ArrowRight aria-hidden />}>
            <Link href="/responsible-gaming">Responsible gaming</Link>
          </Button>
          <AgeBadge />
        </div>
      </Card>
    </div>
  );
}

// ── FAQ + terms ──────────────────────────────────────────────────────────────────────────────────

function Faq() {
  return (
    <div className="grid gap-4 laptop:grid-cols-[minmax(0,1fr)_340px]" data-testid="vip-faq">
      <div className="flex flex-col gap-3">
        {VIP_FAQ.map((f, i) => (
          <details
            key={f.q}
            open={i === 0}
            className="group rounded-lg border border-border-subtle bg-surface-default px-5 py-1 open:bg-surface-default"
          >
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 text-body-m-strong marker:hidden [&::-webkit-details-marker]:hidden">
              {f.q}
              <ChevronRight aria-hidden className="size-5 shrink-0 text-icon-muted transition-transform group-open:rotate-90" />
            </summary>
            <p className="pb-4 text-body-s text-text-secondary">{f.a}</p>
          </details>
        ))}
      </div>
      <Card variant="default" padding="m" className="h-fit gap-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-lg bg-brand-tint text-icon-brand">
            <LifeBuoy aria-hidden className="size-5" />
          </span>
          <h3 className="text-h5">Questions about VIP?</h3>
        </div>
        <p className="text-body-s text-text-secondary">
          The rules are in the FAQ and the published terms on this page. In this DEMO build nobody answers support messages. We
          never ask for passwords, 2FA codes or seed phrases — and never pressure you to deposit or play.
        </p>
        <Button className="max-tablet:min-h-11" asChild variant="secondary" size="m">
          <Link href={VIP_ROUTES.terms}>Read the terms</Link>
        </Button>
      </Card>
    </div>
  );
}

function Terms() {
  const items = [
    `Status points: ${VIP_POINTS.perCredit} point per 1.00 DEMO credit wagered on a bet that has settled in a playable game (rounded down per bet), the same rate for every player. Points show on your VIP pages within a minute.`,
    `Your tier and level come from a rolling ${VIP_POINTS.windowDays}-day total of status points. A level is rewarded once, the first time you reach it.`,
    `Rewards are DEMO credits for your play balance: no cash value, they can’t be withdrawn, bought or exchanged, and they carry no wagering requirement.`,
    `Weekly reward (Silver and up): calculated Monday ${String(VIP_REWARDS.weeklyCalcHourUtc).padStart(2, '0')}:00 UTC for the previous Mon–Sun week at your tier’s published rate. Monthly reward (Platinum and Diamond): calculated on the 1st at ${String(VIP_REWARDS.monthlyCalcHourUtc).padStart(2, '0')}:00 UTC for the previous month. Rounded down to 0.01.`,
    VIP_REWARDS.claimWindowDays === null
      ? 'Calculated rewards never expire — claiming is optional and nothing is lost by waiting.'
      : `A calculated reward can be claimed for ${VIP_REWARDS.claimWindowDays} days.`,
    'Nothing accrues and nothing can be claimed while a break or self-exclusion is active, in a region where GLOBAL POOL is not available, or while your account is suspended or on a gaming hold. Bets settled in such a period earn no points.',
    'Global Pool entries are paid from the USDT balance, not DEMO credits, so they do not earn VIP points in this build.',
    'The tier table is public and identical for everyone at a level. There are no invite-only or hidden tiers and no per-player rates. VIP status never changes odds, outcomes, limits or security checks.',
  ];
  return (
    <Card variant="sunken" padding="l" className="scroll-mt-24 gap-3" id="terms" data-testid="vip-terms">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-h4">VIP programme terms</h2>
        <span className="text-caption text-text-tertiary">Version {VIP_TERMS_VERSION}</span>
        <DemoBadge size="s" />
      </div>
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-body-s text-text-secondary marker:text-text-tertiary">
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ol>
      <p className="text-caption text-text-tertiary">
        {VIP_PLACEHOLDER_NOTE} {VIP_CREDITS_LABEL}. Terms are versioned: the version in force is printed above, next to the title. 18+ only, in permitted jurisdictions.
      </p>
    </Card>
  );
}

/** PUB-10 — the VIP programme (public: guests and members). Everything on it is the published, identical-for-all tier table. */
export function VipProgrammePage() {
  const summary = useVipSummary();
  const onboardingPending = useOnboardingPending();
  const currentTier = summary.data?.progress.tier;
  const currentLevel = summary.data?.progress.level;
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-10 pb-8 tablet:gap-14">
      <div className="flex flex-col gap-5">
        <nav aria-label="Breadcrumb" className="text-body-s">
          <ol className="flex items-center gap-2">
            <li>
              <Link href="/" className="rounded-sm text-text-tertiary hover:text-text-primary">
                Home
              </Link>
            </li>
            <ChevronRight aria-hidden className="size-3.5 text-icon-muted" />
            <li aria-current="page" className="text-text-primary">
              VIP Club
            </li>
          </ol>
        </nav>
        <Hero />
        {onboardingPending && (
          <OnboardingPrompt
            what="level, points and rewards"
            open="the published tiers, levels and terms below are open to everyone"
            data-testid="vip-onboarding"
          />
        )}
      </div>
      <Facts />

      <section aria-labelledby="the-ladder" className="flex flex-col gap-6" id="tiers">
        <SectionHead
          id="the-ladder"
          overline="The ladder"
          title="Five tiers, one rulebook"
          body="Points needed to unlock each tier and what it adds. Benefits stack as you climb — odds, house edge and results are identical for every player."
          right={<DemoBadge size="m" label="Demo data" />}
        />
        <div className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-3">
          {VIP_TIERS.map((t) => (
            <TierCard key={t.tier} tier={t.tier} current={t.tier === currentTier} />
          ))}
          <PointsLadderCard className="h-fit" />
          <div className="tablet:col-span-2 laptop:col-span-3">
            <WeeklyExample />
          </div>
        </div>
      </section>

      <section aria-labelledby="how-points" className="flex scroll-mt-24 flex-col gap-6" id="how-it-works">
        <SectionHead
          id="how-points"
          overline="How points work"
          title="Earn, level up, keep your tier"
          body="Points follow your settled DEMO bets only, so your status tracks what you actually play — never deposits, rewards or bets that are still open."
        />
        <Steps />
        <WorkedExample />
        <Card variant="default" padding="m" className="gap-2" data-testid="vip-earning">
          <h3 className="text-h5">Where points come from</h3>
          <ul className="grid gap-3 tablet:grid-cols-2">
            {VIP_EARNING.earns.map((e) => (
              <li key={e.key} className="text-body-s text-text-secondary">
                <strong className="text-text-primary">{e.title}.</strong> {e.body}
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <section aria-labelledby="compare-title" className="flex scroll-mt-24 flex-col gap-6" id="compare">
        <SectionHead
          id="compare-title"
          overline="Compare tiers"
          title="Benefits side by side"
          body="Everything each tier adds, in one table — and the things no tier can change."
          right={<DemoBadge size="m" label="Demo data" />}
        />
        <ComparisonTable current={currentTier} />
        <p className="flex items-start gap-2 text-caption text-text-tertiary">
          Reward amounts are DEMO terms. Every VIP reward is paid in DEMO credits to your play balance — no wagering, no cash
          value and {EXPIRY.noun}. {VIP_SAME_FOR_EVERYONE.length} protections are identical at every tier.
        </p>
      </section>

      <section aria-labelledby="all-levels" className="flex scroll-mt-24 flex-col gap-6" id="levels">
        <SectionHead
          id="all-levels"
          overline="Every level"
          title={`${VIP_LEVEL_COUNT} levels, a reward for each level after the first`}
          body="Status points needed for each level and the one-off reward it pays in DEMO credits. Level 1 is where everyone starts and pays nothing."
        />
        <LevelsGrid currentLevel={currentLevel} />
      </section>

      <PromoAndRg />

      <section aria-labelledby="faq-title" className="flex scroll-mt-24 flex-col gap-6" id="faq">
        <SectionHead id="faq-title" overline="VIP FAQ" title="Questions players ask about VIP" />
        <Faq />
      </section>

      <Terms />

      <ComplianceFooter>
        VIP status, points and rewards never change odds, outcomes, limits or security checks. All values are DEMO credits with
        no cash value. 18+ only, in permitted jurisdictions.
      </ComplianceFooter>
    </div>
  );
}
