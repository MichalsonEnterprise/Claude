'use client';

import { formatDateTimeUTC } from '@gp/shared/format';
import { CircleCheck, Construction, CirclePause } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { useNow } from '@/components/auth/format';
import {
  byWithdrawals,
  useWithdrawalsState,
  type WithdrawalsState,
} from '@/components/compliance/withdrawals-state';
import { BuildNote, PageSection, PublicPage } from '@/components/info/page-chrome';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { LoadingLabel, Skeleton } from '@/components/ui/skeleton';
import { usePublicStatus, type PublicStatus } from '@/lib/api/public-status';
import { cn } from '@/lib/utils';

import { formatWindow, scopeRows, startsIn, timeLeft } from './status-model';

/** What the withdrawals row says during maintenance — composed from the viewer's own account gate (P5/P6). */
export function withdrawalsRowCopy(paused: boolean, state: WithdrawalsState): string {
  if (paused) return 'Withdrawals are paused during this window. Your balance is not changed.';
  return byWithdrawals(state, {
    open: 'Withdrawal requests are not paused by this notice.',
    held: 'Withdrawals on your account are on hold for a separate reason — see your account status. In this DEMO build nobody reads the contact form, so there is no one to write to.',
    unknown: 'Withdrawals are not paused by this notice. Sign in to see the status of your own account.',
  });
}

/** PUB-26 maintenance page: the live maintenance state, what is paused and what keeps working. */
export function MaintenancePage() {
  const q = usePublicStatus({ refetchMs: 60_000 });
  const now = useNow(30_000);
  const withdrawals = useWithdrawalsState();
  return (
    <PublicPage
      crumb="Maintenance"
      overline="Maintenance"
      title="Maintenance and planned work"
      intro={
        <p>
          When operators pause part of the platform, this page says what is paused, what keeps working and
          until when. Times are real, server-defined UTC times — there are no countdowns without an end
          time.
        </p>
      }
    >
      {q.isLoading ? (
        <div className="flex flex-col gap-4" aria-busy>
          <LoadingLabel>Loading maintenance status…</LoadingLabel>
          <Skeleton className="h-40 rounded-lg" />
          <Skeleton className="h-56 rounded-lg" />
        </div>
      ) : q.isError || !q.data ? (
        <ErrorState
          error={q.error}
          what="the maintenance status"
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
          note="Your balance and entries are not changed if this page cannot load."
        />
      ) : (
        <MaintenanceBody data={q.data} nowMs={now} withdrawals={withdrawals} />
      )}
    </PublicPage>
  );
}

export function MaintenanceBody({
  data,
  nowMs,
  withdrawals,
}: {
  data: PublicStatus;
  nowMs: number;
  withdrawals: WithdrawalsState;
}) {
  const m = data.maintenance;
  const active = Boolean(m?.active);
  const scheduled = data.banners.filter((b) => b.kind === 'maintenance_scheduled' || (b.kind === 'maintenance_active' && b.id.startsWith('notice:')));
  return (
    <div className="flex flex-col gap-10" data-testid="maintenance-body" data-active={active}>
      {active && m ? (
        <Card variant="raised" radius="xl" padding="l" className="gap-4 border-status-pending/40">
          <p className="flex items-center gap-2 text-overline uppercase text-status-pending">
            <Construction aria-hidden className="size-4" />
            In progress
          </p>
          <h2 className="text-h3 text-text-primary">{m.title}</h2>
          <p className="max-w-[720px] text-body-m text-text-secondary">{m.message}</p>
          <dl className="grid gap-4 tablet:grid-cols-3">
            <Fact label="Window" value={formatWindow(m.startsAt, m.endsAt) ?? 'No end time has been set'} />
            <Fact label="Time left" value={timeLeft(m.endsAt, nowMs) ?? 'No end time has been set'} />
            <Fact label="Last updated" value={formatDateTimeUTC(m.updatedAt)} />
          </dl>
          {!m.endsAt && (
            <p className="text-body-s text-text-secondary">
              No end time has been set, so no countdown is shown — check the{' '}
              <Link href="/status" className="text-text-brand hover:underline">
                status page
              </Link>{' '}
              for updates.
            </p>
          )}
        </Card>
      ) : scheduled.length > 0 ? (
        <section aria-label="Scheduled maintenance" className="flex flex-col gap-3">
          {scheduled.map((b) => (
            <Card key={b.id} variant="raised" padding="l" className="gap-2 border-status-pending/40">
              <p className="text-overline uppercase text-status-pending">
                {b.kind === 'maintenance_active' ? 'In progress' : 'Scheduled'}
              </p>
              <h2 className="text-h4 text-text-primary">{b.title}</h2>
              <p className="text-body-s text-text-secondary">{b.message}</p>
              <p className="text-body-s text-text-primary">
                {formatWindow(b.startsAt, b.endsAt)}
                <span className="text-text-tertiary">
                  {' · '}
                  {b.kind === 'maintenance_active' ? timeLeft(b.endsAt, nowMs) : startsIn(b.startsAt, nowMs)}
                </span>
              </p>
            </Card>
          ))}
        </section>
      ) : (
        <Card padding="none">
          <EmptyState
            type="no-data"
            icon={<CircleCheck aria-hidden />}
            title="No maintenance is in progress or scheduled"
            description="Nothing has been announced. If something is paused for another reason (the new-entries circuit breaker, a degraded blockchain connection), the status page says so."
            actions={
              <Button asChild variant="secondary">
                <Link href="/status">Open the status page</Link>
              </Button>
            }
          />
        </Card>
      )}

      <PageSection
        id="what-works"
        title="What works during maintenance"
        intro={
          active
            ? 'Only what a notice lists is paused; everything else keeps working.'
            : 'Shown for the last maintenance setting. Only what a notice lists is ever paused.'
        }
      >
        <ul className="grid gap-3 tablet:grid-cols-2" data-testid="scope-list">
          {scopeRows(m?.active ? m.affects : []).map((row) => (
            <li
              key={row.scope}
              data-scope={row.scope}
              data-paused={row.paused}
              className="flex gap-3 rounded-lg border border-border-subtle bg-surface-default p-4"
            >
              {row.paused ? (
                <CirclePause aria-hidden className="mt-0.5 size-5 shrink-0 text-text-warning" />
              ) : (
                <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-text-success" />
              )}
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="text-label-m text-text-primary">
                  {row.label} · {row.paused ? 'paused' : 'running'}
                </p>
                <p className={cn('text-body-s', 'text-text-secondary')}>
                  {row.scope === 'withdrawals'
                    ? withdrawalsRowCopy(row.paused, withdrawals)
                    : row.paused
                      ? `${row.label} are paused during this window. Your balance is not changed.`
                      : `${row.label} ${row.scope === 'sign_in' ? 'is' : 'are'} not paused by this notice.`}
                </p>
              </div>
            </li>
          ))}
        </ul>
        <BuildNote>
          Maintenance notices are published by operators and shown here and in the banner under the top bar.
          In this build a notice informs; the server-side switches that actually pause things (new entries,
          deposits, withdrawals, games) are the operator controls listed on the status page.
        </BuildNote>
      </PageSection>

      <p className="flex flex-wrap gap-x-5 gap-y-2 text-body-s">
        <Link href="/status" className="text-text-brand hover:underline">
          Status page
        </Link>
        <Link href="/support" className="text-text-brand hover:underline">
          Support
        </Link>
        <Link href="/responsible-gaming" className="text-text-brand hover:underline">
          Responsible gaming tools
        </Link>
      </p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-text-tertiary">{label}</dt>
      <dd className="text-body-s text-text-primary">{value}</dd>
    </div>
  );
}
