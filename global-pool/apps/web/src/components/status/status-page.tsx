'use client';

import { formatDateTimeUTC, formatTimeUTC } from '@gp/shared/format';
import { ExternalLink, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { useNow } from '@/components/auth/format';
import { BuildNote, PageSection, PublicPage } from '@/components/info/page-chrome';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { LoadingLabel, Skeleton } from '@/components/ui/skeleton';
import { usePublicStatus, type PublicStatus } from '@/lib/api/public-status';

import { chainFacts, componentByKey, startsIn, timeLeft } from './status-model';
import { BannerAlert, ComponentTable, IncidentCard, OverallPill } from './status-ui';

export const STATUS_REFRESH_MS = 60_000;

/** PUB-26 status page (also the destination of every platform banner): live component table from the API. */
export function StatusPage() {
  const q = usePublicStatus({ refetchMs: STATUS_REFRESH_MS });
  const now = useNow(30_000);
  return (
    <PublicPage
      crumb="Status"
      overline="Platform status"
      title="Is GLOBAL POOL working right now?"
      intro={
        <p>
          Every row below is computed from the live platform when you load this page: the API and database,
          the blockchain RPC, draw randomness and the operator switches for entries, deposits, withdrawals
          and games. Nothing here is a marketing claim.
        </p>
      }
      actions={
        <Button
          variant="secondary"
          size="m"
          leadingIcon={<RefreshCw aria-hidden />}
          loading={q.isFetching && !q.isLoading}
          onClick={() => void q.refetch()}
        >
          Refresh now
        </Button>
      }
    >
      {q.isLoading ? (
        <StatusSkeleton />
      ) : q.data ? (
        // A failed background refresh keeps the last good answer on screen (marked as such), like every other wave-2 page:
        // the error state is only for "failed and nothing to show".
        <StatusBody data={q.data} nowMs={now} stale={q.isError} />
      ) : (
        <ErrorState
          error={q.error}
          what="the platform status"
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
          note="If this page cannot load, the API itself may be unreachable — your balance and entries are not changed by that. In this DEMO build nobody answers support messages, so trying again is the only step."
        />
      )}
    </PublicPage>
  );
}

export function StatusSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy>
      <LoadingLabel>Loading platform status…</LoadingLabel>
      <Skeleton className="h-24 rounded-lg" />
      <Skeleton className="h-72 rounded-lg" />
      <Skeleton className="h-32 rounded-lg" />
    </div>
  );
}

/** The loaded page body (exported for tests and screenshots with fixtures). */
export function StatusBody({
  data,
  nowMs,
  stale = false,
}: {
  data: PublicStatus;
  nowMs: number;
  stale?: boolean;
}) {
  const chain = componentByKey(data.components, 'chain');
  const maintenance = data.maintenance;
  const maintenanceWindow =
    maintenance?.active && maintenance.endsAt ? timeLeft(maintenance.endsAt, nowMs) : null;
  return (
    <div className="flex flex-col gap-10" data-testid="status-body">
      <Card padding="l" className="gap-4" data-overall-card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <OverallPill status={data.status} />
          <p className="text-caption text-text-tertiary" aria-live="polite">
            Checked {formatDateTimeUTC(data.checkedAt)} · refreshes every {STATUS_REFRESH_MS / 1000} s
            {stale ? ' · showing the last answer' : ''}
          </p>
        </div>
        <h2 className="text-h4 text-text-primary">{data.headline}</h2>
        <dl className="grid gap-4 tablet:grid-cols-3">
          <Fact
            label="Environment"
            value={
              data.environment.demoMode
                ? `DEMO · ${data.environment.chainEnv}`
                : data.environment.chainEnv
            }
          />
          <Fact
            label="Network"
            value={`${data.environment.network} (chain ${data.environment.chainId})`}
          />
          <Fact
            label="Real money"
            value={data.environment.realMoneyEnabled ? 'Enabled' : 'Disabled — test funds only'}
          />
        </dl>
      </Card>

      {data.banners.length > 0 && (
        <section aria-label="Platform notices" className="flex flex-col gap-3">
          {data.banners.map((b) => (
            <BannerAlert key={b.id} banner={b}>
              {b.kind === 'maintenance_scheduled' && b.startsAt && (
                <span className="mt-1 block text-text-tertiary">{startsIn(b.startsAt, nowMs)}</span>
              )}
              {b.kind === 'maintenance_active' && b.endsAt && (
                <span className="mt-1 block text-text-tertiary">{timeLeft(b.endsAt, nowMs)}</span>
              )}
            </BannerAlert>
          ))}
        </section>
      )}

      <PageSection
        id="components"
        title="Components"
        intro="Status is always an icon plus a label. “Not configured here” means this environment has no such dependency, which is not a fault."
      >
        <ComponentTable components={data.components} />
      </PageSection>

      <div className="grid gap-6 laptop:grid-cols-2">
        <Card padding="l" className="gap-3" data-testid="chain-card">
          <h2 className="text-h5 text-text-primary">Blockchain connection</h2>
          <p className="text-body-s text-text-secondary">
            {chain?.summary ?? 'Chain health is not available.'}
          </p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            {chainFacts(chain).map((f) => (
              <Fact key={f.label} label={f.label} value={f.value} />
            ))}
          </dl>
          <p className="text-caption text-text-tertiary">
            The backend is never the authority for on-chain balances: chain state is read from the RPC,
            never edited. Finance runs a ledger reconciliation on demand; no scheduled reconciliation job runs in this
            DEMO build.
          </p>
        </Card>
        <Card padding="l" className="gap-3" data-testid="contract-card">
          <h2 className="text-h5 text-text-primary">Pool contract and randomness</h2>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Fact
              label="Pool contract"
              value={
                data.contract.configured
                  ? 'Configured'
                  : `Not deployed on ${data.contract.network} in this environment`
              }
            />
            <Fact
              label="Randomness provider"
              value={
                data.contract.randomnessProvider === 'chainlink'
                  ? 'Chainlink VRF v2.5'
                  : 'DEV mock (not Chainlink)'
              }
            />
            <Fact label="On-chain round mirror" value={data.contract.onchainMirror ? 'On' : 'Off'} />
            {data.contract.address && (
              <Fact label="Contract address" value={data.contract.address} mono />
            )}
          </dl>
          <p className="text-caption text-text-tertiary">
            Winners come only from verifiable randomness; no operator control can choose or change a draw.{' '}
            <Link href="/security" className="text-text-brand hover:underline">
              Security Center
            </Link>
          </p>
        </Card>
      </div>

      {maintenance && (
        <PageSection id="maintenance" title="Maintenance">
          <Card padding="l" className="gap-2">
            <p className="text-label-m text-text-primary">
              {maintenance.active ? 'In progress: ' : 'Last set: '}
              {maintenance.title}
            </p>
            <p className="text-body-s text-text-secondary">{maintenance.message}</p>
            {maintenanceWindow && (
              <p className="text-caption text-text-tertiary">{maintenanceWindow}</p>
            )}
            <Button variant="link" asChild className="w-fit">
              <Link href="/maintenance">What works during maintenance</Link>
            </Button>
          </Card>
        </PageSection>
      )}

      <PageSection
        id="incidents"
        title="Incidents"
        intro="Incidents published to this page: open ones first, then those resolved in the last 30 days."
      >
        {data.incidents.active.length === 0 && data.incidents.recent.length === 0 ? (
          <Card padding="none">
            <EmptyState
              type="no-data"
              title="No incidents published"
              description="Nothing has been published to this page in the last 30 days. Only incidents posted here are listed — the table above is the live view."
            />
          </Card>
        ) : (
          <div className="flex flex-col gap-3">
            {data.incidents.active.map((i) => (
              <IncidentCard key={i.id} incident={i} />
            ))}
            {data.incidents.recent.length > 0 && (
              <>
                <h3 className="mt-2 text-label-m text-text-secondary">Resolved in the last 30 days</h3>
                {data.incidents.recent.map((i) => (
                  <IncidentCard key={i.id} incident={i} />
                ))}
              </>
            )}
          </div>
        )}
      </PageSection>

      <PageSection id="how" title="How statuses are decided">
        <ul className="grid gap-3 text-body-s text-text-secondary tablet:grid-cols-2">
          <li>
            <strong className="text-text-primary">Blockchain:</strong> degraded when the latest block the
            RPC returns is older than {data.thresholds.chainHeadStaleSeconds} s; an outage when it does not
            answer, or answers for another chain.
          </li>
          <li>
            <strong className="text-text-primary">Randomness:</strong> delayed when a draw request has been
            waiting {data.thresholds.vrfDelayedAfterMinutes} min or more.
          </li>
          <li>
            <strong className="text-text-primary">Paused</strong> means an operator switch (the circuit
            breaker for new entries, or a deposits / withdrawals / games kill switch) is off — a deliberate
            restriction, not a fault.
          </li>
          <li>
            <strong className="text-text-primary">Scheduled maintenance</strong> is announced{' '}
            {data.thresholds.noticeLeadHours} h ahead with a real start and end time; times are UTC.
          </li>
        </ul>
        <BuildNote>
          The web app row is operator-reported because it is deployed separately from the API. Staff can
          publish notices and incidents, but nobody can change a draw, a result or a balance from a status
          setting.
        </BuildNote>
        <p className="flex flex-wrap items-center gap-4 text-body-s">
          <Link href="/contact" className="text-text-brand hover:underline">
            Contact form (not answered in this DEMO)
          </Link>
          <Link href="/faq" className="text-text-brand hover:underline">
            FAQ
          </Link>
          <Link href="/networks" className="inline-flex items-center gap-1 text-text-brand hover:underline">
            Supported networks <ExternalLink aria-hidden className="size-3" />
          </Link>
        </p>
        <p className="text-caption text-text-tertiary">
          Latest answer received at {formatTimeUTC(data.checkedAt)}.
        </p>
      </PageSection>
    </div>
  );
}

function Fact({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-caption text-text-tertiary">{label}</dt>
      <dd
        className={
          mono
            ? 'break-all font-mono text-mono-s text-text-primary'
            : 'text-body-s text-text-primary'
        }
      >
        {value}
      </dd>
    </div>
  );
}
