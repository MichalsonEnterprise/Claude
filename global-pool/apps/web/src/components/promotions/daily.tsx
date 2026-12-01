'use client';

import { formatDateTimeUTC, formatDateUTC, formatTimeUTC } from '@gp/shared/format';
import { DAILY_REWARD } from '@gp/shared/promotions';
import { ArrowRight, CalendarCheck, Check, ClipboardCheck, Coins, Gift, Lock } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { ErrorState } from '@/components/ui/error-state';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { failedQueries } from '@/lib/api/errors';
import {
  promotionsApi,
  useClaimMutation,
  useDailyView,
  type DailyView,
} from '@/lib/api/promotions';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { compactRemaining, fmt, instantLabelUTC, showPlayCta, windowEndLabel } from './format';
import {
  BlockedNotice,
  ClaimErrorNote,
  Credits,
  OnboardingPending,
  ProgressBar,
  PromoPage,
  PromoSkeleton,
  RgStrip,
  SignInPrompt,
  TermsLink,
  TermsTextLink,
  useOnboardingPending,
  useServerNow,
} from './parts';

/** PROMO-02 — daily reward (7-day streak, one claim per UTC day) and the weekly missions. */
export function DailyRewardsPage() {
  const auth = useAuth();
  const q = useDailyView();
  const member = auth.status === 'member';
  const pending = useOnboardingPending();
  const failure = failedQueries(q);
  const d = q.data;

  return (
    <PromoPage
      tab="daily"
      title="Rewards"
      description="Claim your daily reward and complete weekly missions. Rewards are DEMO credits added straight to your play balance — never withdrawable, never convertible."
      balances={member && !pending ? { play: d?.playBalance, loading: q.isPending } : undefined}
    >
      {auth.status === 'loading' ? (
        <PromoSkeleton />
      ) : !member ? (
        <>
          <SignInPrompt what="claim your daily reward" />
          <DailyGuestPreview />
        </>
      ) : pending ? (
        <>
          <OnboardingPending />
          <DailyGuestPreview />
        </>
      ) : failure.failed ? (
        <ErrorState
          error={failure.error}
          onRetry={failure.retry}
          retrying={failure.retrying}
          what="your rewards"
        />
      ) : !d ? (
        <PromoSkeleton />
      ) : (
        <DailyBody data={d} />
      )}
      <RgStrip />
    </PromoPage>
  );
}

/** What a guest can see without an account: the published streak (no personal state). */
function DailyGuestPreview() {
  return (
    <Card padding="m" className="gap-4">
      <CardHeader>
        <CardTitle>Daily rewards · 7-day streak</CardTitle>
        <DemoBadge size="s" />
      </CardHeader>
      <p className="text-body-s text-text-secondary">
        Claim once per UTC day. A missed day restarts the streak at day 1. Resets at{' '}
        {DAILY_REWARD.resetTimeUtc} UTC.
      </p>
      <ol className="grid grid-cols-4 gap-2 tablet:grid-cols-7">
        {DAILY_REWARD.streak.map((a, i) => (
          <li
            key={a}
            className="flex flex-col items-center gap-1 rounded-md border border-border-subtle bg-surface-raised px-2 py-3"
          >
            <span className="text-caption text-text-tertiary">Day {i + 1}</span>
            <Coins aria-hidden className="size-5 text-icon-gold" />
            <span className="text-body-s-strong tabular-nums">{a}</span>
          </li>
        ))}
      </ol>
      <p className="text-caption text-text-tertiary">
        7-day total {DAILY_REWARD.cycleTotal} DEMO credits · <TermsLink section="daily" />
      </p>
    </Card>
  );
}

function DailyBody({ data }: { data: DailyView }) {
  const now = useServerNow(data.serverTime);
  const { daily } = data;
  const claim = useClaimMutation((_: void, key) => promotionsApi.claimDaily(key));
  const canClaim = daily.claimable && !claim.isPending;
  const blocked = !data.eligibility.canClaim;
  const resetIn = now === null ? '—' : compactRemaining(daily.resetsAt, now);

  const onClaim = () =>
    claim.mutate(undefined, {
      onSuccess: (r) =>
        toast({
          type: 'success',
          title: `Day ${daily.day} reward claimed`,
          description: `+${fmt(r.claim.amount)} DEMO credits added to your play balance. DEMO credits have no cash value.`,
        }),
    });

  return (
    <>
      <BlockedNotice eligibility={data.eligibility} />
      <div className="grid gap-4 laptop:grid-cols-2 laptop:gap-6">
        <Card padding="m" className="gap-4" aria-labelledby="daily-title">
          <CardHeader>
            <div className="flex items-center gap-3">
              <span className="flex size-9 items-center justify-center rounded-md bg-brand-tint text-icon-brand">
                <CalendarCheck aria-hidden className="size-5" />
              </span>
              <CardTitle as="h2" id="daily-title">
                Daily rewards
              </CardTitle>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-brand-tint px-2.5 py-1 text-label-s text-text-brand">
                Day {daily.day} of {daily.calendar.length}
              </span>
              <DemoBadge size="s" />
            </div>
          </CardHeader>
          <p className="text-body-s text-text-secondary">
            Claim once a day. Rewards are DEMO credits for your play balance (see terms). Missing a
            day restarts the streak at day 1.
          </p>
          <ol
            className="grid grid-cols-4 gap-2 tablet:grid-cols-7"
            aria-label="7-day streak calendar"
          >
            {daily.calendar.map((c) => (
              <li
                key={c.day}
                aria-current={c.status === 'today' ? 'step' : undefined}
                className={cn(
                  'flex min-h-[88px] flex-col items-center justify-center gap-1 rounded-md border px-1 py-2.5',
                  c.status === 'today'
                    ? 'border-border-brand bg-brand-tint'
                    : 'border-border-subtle bg-surface-raised',
                  c.status === 'locked' && 'opacity-80',
                )}
              >
                <span className="text-caption text-text-secondary">Day {c.day}</span>
                {c.status === 'claimed' ? (
                  <Check
                    aria-hidden
                    className="size-[18px] rounded-full bg-brand p-0.5 text-text-on-primary"
                  />
                ) : c.status === 'today' ? (
                  <Coins aria-hidden className="size-[18px] text-icon-brand" />
                ) : (
                  <Lock aria-hidden className="size-[18px] text-icon-muted" />
                )}
                <span className="text-body-s-strong tabular-nums">{c.amount}</span>
                <span
                  className={cn(
                    'text-[11px]',
                    c.status === 'today' ? 'text-text-brand' : 'text-text-tertiary',
                  )}
                >
                  {c.status === 'claimed' ? 'Claimed' : c.status === 'today' ? 'Today' : 'Locked'}
                </span>
              </li>
            ))}
          </ol>
          <div className="mt-auto flex flex-col gap-3 tablet:flex-row tablet:items-end tablet:justify-between">
            <p className="text-caption text-text-tertiary">
              <span className="text-body-s text-text-secondary">
                Resets {daily.resetTimeUtc} UTC
              </span>
              <br />
              7-day total {daily.cycleTotal} DEMO credits · <TermsLink section="daily" />
            </p>
            <Button
              size="l"
              className="w-full max-tablet:min-h-11 tablet:w-auto"
              loading={claim.isPending}
              disabled={!canClaim}
              leadingIcon={<Gift aria-hidden />}
              onClick={onClaim}
              data-testid="claim-daily-calendar"
            >
              {daily.claimedToday ? 'Claimed today' : `Claim ${daily.amount} DEMO`}
            </Button>
          </div>
        </Card>

        <Card
          padding="l"
          variant={daily.claimable ? 'gold' : 'default'}
          className={cn('gap-4', daily.claimable && 'border-border-brand bg-none')}
          aria-labelledby="today-title"
        >
          <CardHeader>
            <div className="flex items-center gap-4">
              <span className="flex size-12 items-center justify-center rounded-lg bg-brand-tint text-icon-brand">
                <CalendarCheck aria-hidden className="size-6" />
              </span>
              <div className="flex flex-col gap-1">
                <p className="text-overline uppercase text-text-brand">
                  Day {daily.day} of {daily.calendar.length} ·{' '}
                  {daily.claimedToday ? 'Claimed today' : blocked ? 'Paused' : 'Ready to claim'}
                </p>
                <h2 id="today-title" className="text-h4">
                  Today’s reward
                </h2>
              </div>
            </div>
            <DemoBadge size="s" />
          </CardHeader>
          <p className="flex items-baseline gap-3" data-testid="daily-amount">
            <span className="text-display-xl tabular-nums">{fmt(daily.amount)}</span>
            <span className="text-h5 text-text-secondary">DEMO credits</span>
          </p>
          <p className="text-caption text-text-tertiary">
            No wagering · added to your play balance when you claim · no deposit or purchase needed
            · DEMO credits have no cash value · <TermsLink section="daily" />
          </p>
          <Button
            size="l"
            block
            className="max-tablet:min-h-11"
            loading={claim.isPending}
            disabled={!canClaim}
            leadingIcon={<Gift aria-hidden />}
            onClick={onClaim}
            data-testid="claim-daily"
          >
            {daily.claimedToday
              ? 'Already claimed today'
              : blocked
                ? 'Claims are paused'
                : `Claim ${fmt(daily.amount)} DEMO credits`}
          </Button>
          <ClaimErrorNote error={claim.error} />
          <p className="text-body-s text-text-secondary" data-testid="daily-reset">
            <CalendarCheck
              aria-hidden
              className="mr-2 inline size-4 align-text-bottom text-icon-muted"
            />
            Daily reset in <span className="tabular-nums text-text-primary">{resetIn}</span> ·{' '}
            {formatDateUTC(daily.resetsAt)}, {formatTimeUTC(daily.resetsAt)} (server time)
          </p>
        </Card>
      </div>

      <MissionsSection data={data} blocked={blocked} />

      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] laptop:gap-6">
        <RecentRewards data={data} />
        <Card padding="m" className="gap-3" aria-labelledby="how-daily">
          <CardTitle as="h2" id="how-daily">
            How daily rewards work
          </CardTitle>
          <ul className="flex flex-col gap-3 text-body-s text-text-secondary">
            {[
              `Claim once per UTC day — the day resets at ${DAILY_REWARD.resetTimeUtc} UTC (server time, shown above).`,
              `Claim on consecutive days to climb the 7-day streak: ${DAILY_REWARD.streak[0]} → ${DAILY_REWARD.streak[6]} DEMO credits (${DAILY_REWARD.cycleTotal} in total), then a new cycle starts.`,
              'Miss a day and the streak restarts at day 1 — also during a break or self-exclusion, because the UTC day does not pause. Nothing you already claimed is lost.',
              'Rewards are DEMO credits for your play balance: no wagering and no expiry — they have no cash value and cannot be withdrawn or exchanged.',
              'No deposit or purchase needed. Claims pause automatically during a break or self-exclusion.',
            ].map((t) => (
              <li key={t} className="flex gap-2.5">
                <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" />
                {t}
              </li>
            ))}
          </ul>
          <TermsTextLink section="daily" className="self-start">
            Full promotion terms <ArrowRight aria-hidden className="size-4" />
          </TermsTextLink>
        </Card>
      </div>
    </>
  );
}

function MissionsSection({ data, blocked }: { data: DailyView; blocked: boolean }) {
  const { missions } = data;
  // One idempotency key PER MISSION: a lost answer for mission A must never be reused for mission B (truth#13).
  const claim = useClaimMutation(
    ({ key: missionKey }: { key: string }, key) => promotionsApi.claimMission(missionKey, key),
    ({ key: missionKey }) => missionKey,
  );
  const [active, setActive] = React.useState<string | null>(null);
  return (
    <section aria-labelledby="missions-title" className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 tablet:flex-row tablet:items-end tablet:justify-between">
        <div className="flex flex-col gap-1">
          <h2 id="missions-title" className="text-h3">
            Weekly missions
          </h2>
          <p className="max-w-[640px] text-body-s text-text-secondary">
            Progress counts settled rounds only. Missions reset{' '}
            <span data-testid="missions-reset">{instantLabelUTC(missions.resetsAt)}</span>. Rewards
            are DEMO credits added to your play balance. <TermsLink section="missions" />
          </p>
        </div>
        {missions.readyCount > 0 && (
          <span className="inline-flex items-center gap-2 self-start rounded-full border border-border-default bg-surface-default px-3.5 py-1.5 text-label-m tablet:self-auto">
            <Check aria-hidden className="size-4 text-icon-brand" />
            {missions.readyCount} ready to claim
          </span>
        )}
      </div>
      <ul className="grid gap-4 laptop:grid-cols-3">
        {missions.items.map((m) => {
          const ready = m.status === 'ready';
          const claimed = m.status === 'claimed';
          return (
            <li key={m.key}>
              <Card
                padding="m"
                className={cn('h-full gap-4', ready && 'border-border-brand')}
                data-testid={`mission-${m.key}`}
              >
                <div className="flex items-start gap-3">
                  <span
                    className={cn(
                      'flex size-11 shrink-0 items-center justify-center rounded-lg',
                      ready || claimed
                        ? 'bg-brand text-text-on-primary'
                        : 'bg-brand-tint text-icon-brand',
                    )}
                  >
                    {ready || claimed ? (
                      <Check aria-hidden className="size-6" />
                    ) : (
                      <ClipboardCheck aria-hidden className="size-6" />
                    )}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <h3 className="text-label-l">{m.title}</h3>
                    <p className="text-caption text-text-tertiary">
                      Weekly · ends {windowEndLabel(m.endsAt)}
                    </p>
                  </div>
                  <DemoBadge size="s" />
                </div>
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between text-caption">
                    <span
                      className={cn(ready || claimed ? 'text-text-brand' : 'text-text-secondary')}
                    >
                      {claimed ? 'Claimed' : ready ? 'Completed' : 'Progress'}
                    </span>
                    <span className="tabular-nums text-text-secondary">
                      {m.metric === 'wagered'
                        ? `${fmt(m.progress.value)} / ${fmt(m.progress.target)}`
                        : `${m.progress.value} / ${m.progress.target}`}{' '}
                      {m.unit}
                    </span>
                  </div>
                  <ProgressBar
                    percent={m.progress.percent}
                    label={`${m.title}: ${m.progress.percent}%`}
                  />
                </div>
                <div className="mt-auto flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-raised px-3 py-1.5 text-caption">
                    <Gift aria-hidden className="size-4 text-icon-brand" />+{fmt(m.reward)} DEMO
                    credits
                  </span>
                  {ready ? (
                    <Button
                      size="m"
                      className="max-tablet:min-h-11"
                      loading={claim.isPending && active === m.key}
                      disabled={blocked || claim.isPending}
                      onClick={() => {
                        setActive(m.key);
                        claim.mutate(
                          { key: m.key },
                          {
                            onSuccess: (r) =>
                              toast({
                                type: 'success',
                                title: 'Mission reward claimed',
                                description: `+${fmt(r.claim.amount)} DEMO credits added to your play balance.`,
                              }),
                          },
                        );
                      }}
                    >
                      Claim {fmt(m.reward)}
                    </Button>
                  ) : claimed ? (
                    <span className="text-label-m text-text-tertiary">Claimed</span>
                  ) : showPlayCta(data.eligibility) ? (
                    <Button asChild variant="secondary" size="m" className="max-tablet:min-h-11">
                      <Link href={m.href}>
                        Continue <ArrowRight aria-hidden />
                      </Link>
                    </Button>
                  ) : (
                    // HIDDEN, not disabled, while claims are closed (break, hold, region …): no way to "continue" playing.
                    <span className="text-label-m text-text-tertiary" data-testid="mission-paused">
                      Paused
                    </span>
                  )}
                </div>
                {active === m.key && <ClaimErrorNote error={claim.error} />}
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function RecentRewards({ data }: { data: DailyView }) {
  return (
    <Card padding="none" className="overflow-hidden" aria-labelledby="recent-rewards">
      <CardHeader className="p-5 pb-4">
        <CardTitle as="h2" id="recent-rewards">
          Recent rewards <span className="text-body-s text-text-secondary">(DEMO credits)</span>
        </CardTitle>
        <DemoBadge size="m" />
      </CardHeader>
      {data.recent.length === 0 ? (
        <EmptyState
          title="No rewards claimed yet"
          description="Your first daily reward, mission or rakeback claim shows up here with its date and amount."
        />
      ) : (
        <TableContainer className="rounded-none border-x-0 border-b-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Reward</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.recent.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap text-text-secondary">
                    {formatDateTimeUTC(r.createdAt)}
                  </TableCell>
                  <TableCell>{r.label}</TableCell>
                  <TableCell className="text-right tabular-nums text-text-success">
                    +<Credits value={r.amount} unit={false} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Card>
  );
}

export { DailyBody };
export function DailyLoading() {
  return <Skeleton className="h-64 rounded-lg" />;
}
