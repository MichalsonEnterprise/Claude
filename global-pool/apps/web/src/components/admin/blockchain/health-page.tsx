'use client';

/**
 * ADM-B6 Network health — the RPC probe, deposit-watcher lag, VRF state, signer nonces, recorded confirmation times and
 * throughput, per network. Measured by this API (no admin action can change a balance from here). Only Arbitrum Sepolia is
 * live in this build; the other networks are listed as "not enabled" and show no measurements.
 */
import type { ChainKey } from '@gp/shared/chains';
import type { ChainHealthResponse, ChainHealthRow } from '@gp/shared/schemas-lite';
import { Activity, ExternalLink, KeyRound, Megaphone, Siren } from 'lucide-react';
import Link from 'next/link';

import {
  ChartTwinTable,
  DataTable,
  KeyValues,
  KpiGrid,
  KpiTile,
  PageStack,
  Panel,
  Pill,
  QueryView,
  dt,
  time,
  type Column,
  type Tone,
} from '@/components/admin-b/primitives';
import { ChainMark } from '@/components/brand/chain-mark';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { useChainHealth } from '@/lib/api/admin-chain';

import { groupDigits, secondsLabel } from './format';
import { ChainHeader, RpcLine, RpcPill, SourceNote, useNow } from './primitives';

const COMPONENT_TONE: Record<string, Tone> = {
  operational: 'success',
  degraded: 'warning',
  paused: 'warning',
  maintenance: 'info',
  outage: 'danger',
  not_configured: 'neutral',
};

function HealthTable({ rows }: { rows: ChainHealthRow[] }) {
  const columns: Column<ChainHealthRow>[] = [
    {
      key: 'net',
      header: 'Network',
      cell: (r) => (
        <span className="flex items-center gap-2">
          <ChainMark chain={r.key as ChainKey} size={20} label="" />
          {r.name}
        </span>
      ),
    },
    { key: 'status', header: 'Status', cell: (r) => <RpcPill status={r.status} /> },
    {
      key: 'head',
      header: 'Block height',
      align: 'right',
      hideBelow: 'laptop',
      cell: (r) => (
        <span className="font-mono text-mono-s">
          {r.headBlock ? groupDigits(r.headBlock) : '—'}
        </span>
      ),
    },
    {
      key: 'lag',
      header: 'Watcher lag',
      align: 'right',
      cell: (r) =>
        r.indexerLagBlocks === null ? (
          <span className="text-text-tertiary">—</span>
        ) : (
          `${r.indexerLagBlocks} blocks`
        ),
    },
    {
      key: 'lat',
      header: 'RPC latency',
      align: 'right',
      cell: (r) =>
        r.rpcLatencyMs === null ? (
          <span className="text-text-tertiary">—</span>
        ) : (
          `${r.rpcLatencyMs} ms`
        ),
    },
    {
      key: 'prov',
      header: 'RPC providers',
      cell: (r) =>
        r.status === 'not_enabled' ? (
          <span className="text-text-tertiary">—</span>
        ) : r.providers === 0 ? (
          'none configured'
        ) : (
          `${r.providers} (no cross-check)`
        ),
    },
    {
      key: 'conf',
      header: 'Avg. send → mined',
      cell: (r) =>
        r.avgConfirmationSeconds === null ? (
          <span className="text-text-tertiary">
            {r.status === 'not_enabled' ? '—' : 'no sample'}
          </span>
        ) : (
          <span>
            {secondsLabel(r.avgConfirmationSeconds)}{' '}
            <span className="text-caption text-text-tertiary">
              ({r.confirmationSample} tx · 24 h)
            </span>
          </span>
        ),
    },
    {
      key: 'req',
      header: 'Confirmations to credit',
      align: 'right',
      hideBelow: 'desktop',
      cell: (r) => r.requiredConfirmations,
    },
  ];
  return (
    <DataTable
      caption="Per-network health"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.key}
      mobileVariant="cards"
      mobileCard={(r) => (
        <div className="flex flex-col gap-2">
          <span className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-label-m text-text-primary">
              <ChainMark chain={r.key as ChainKey} size={20} label="" />
              {r.name}
            </span>
            <RpcPill status={r.status} />
          </span>
          <KeyValues
            items={[
              { k: 'Block height', v: r.headBlock ? groupDigits(r.headBlock) : '—' },
              {
                k: 'Watcher lag',
                v: r.indexerLagBlocks === null ? '—' : `${r.indexerLagBlocks} blocks`,
              },
              { k: 'RPC latency', v: r.rpcLatencyMs === null ? '—' : `${r.rpcLatencyMs} ms` },
              {
                k: 'Avg. send → mined',
                v: r.avgConfirmationSeconds === null ? '—' : secondsLabel(r.avgConfirmationSeconds),
              },
            ]}
          />
        </div>
      )}
    />
  );
}

export function Throughput({ data }: { data: ChainHealthResponse['throughput'] }) {
  const max = Math.max(1, ...data.buckets.map((b) => b.deposits + b.withdrawals + b.roundOps));
  const total = data.totals.deposits + data.totals.withdrawals + data.totals.roundOps;
  return (
    <figure className="flex flex-col gap-3">
      <ul className="flex flex-wrap gap-4 text-label-s text-text-secondary" aria-label="Legend">
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-xs bg-brand" /> Deposits detected ·{' '}
          {data.totals.deposits}
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-xs bg-status-info" /> Withdrawals sent ·{' '}
          {data.totals.withdrawals}
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-xs bg-gold" /> Round steps ·{' '}
          {data.totals.roundOps}
        </li>
      </ul>
      {total === 0 ? (
        <p className="text-body-s text-text-tertiary">
          No on-chain activity was recorded in the last {data.windowMinutes} minutes.
        </p>
      ) : null}
      <div
        className="flex h-28 items-end gap-1"
        role="img"
        aria-label={`Recorded transfers per ${data.bucketMinutes} minutes over the last ${data.windowMinutes} minutes: ${total} in total`}
      >
        {data.buckets.map((b) => {
          const sum = b.deposits + b.withdrawals + b.roundOps;
          return (
            <div
              key={b.at}
              className="flex h-full min-w-0 flex-1 flex-col justify-end"
              title={`${time(b.at)} UTC · ${sum}`}
            >
              <span
                className="block w-full bg-gold"
                style={{ height: `${(b.roundOps / max) * 100}%` }}
              />
              <span
                className="block w-full bg-status-info"
                style={{ height: `${(b.withdrawals / max) * 100}%` }}
              />
              <span
                className="block w-full rounded-t-xs bg-brand"
                style={{ height: `${(b.deposits / max) * 100}%` }}
              />
              {sum === 0 ? <span className="block h-px w-full bg-border-subtle" /> : null}
            </div>
          );
        })}
      </div>
      <div
        aria-hidden
        className="flex justify-between border-t border-border-default pt-1 text-caption text-text-tertiary"
      >
        <span>{time(data.buckets[0]?.at)} UTC</span>
        <span>now</span>
      </div>
      <ChartTwinTable
        testId="throughput-table"
        caption={`Recorded transfers per ${data.bucketMinutes} minutes over the last ${data.windowMinutes} minutes — one row per bucket (UTC)`}
        columns={['Bucket starts (UTC)', 'Deposits detected', 'Withdrawals sent', 'Round steps', 'Total']}
        rows={data.buckets.map((b) => [
          time(b.at),
          b.deposits,
          b.withdrawals,
          b.roundOps,
          b.deposits + b.withdrawals + b.roundOps,
        ])}
      />
      <figcaption className="text-caption text-text-tertiary">
        Counts of recorded rows per {data.bucketMinutes}-minute bucket (DEMO simulations excluded) —
        the platform’s records, not a live chain feed.
      </figcaption>
    </figure>
  );
}

export function HealthPage() {
  const q = useChainHealth();
  const now = useNow();
  return (
    <PageStack>
      <ChainHeader
        title="Network health"
        description="RPC state, deposit-watcher lag, randomness, signer nonces and recorded confirmation times per network. No admin action here can change a balance; when a network degrades, players see a notice automatically on the public status page."
        actions={
          <Button
            asChild
            variant="secondary"
            size="s"
            className="max-tablet:min-h-11"
            trailingIcon={<ExternalLink aria-hidden />}
          >
            <Link href="/status">Public status page</Link>
          </Button>
        }
      />
      <QueryView query={q}>
        {(data) => {
          const live = data.rows.find((r) => r.status !== 'not_enabled');
          return (
            <>
              <KpiGrid className="grid-cols-1 min-[480px]:grid-cols-2">
                <KpiTile
                  label="RPC"
                  value={<RpcPill status={data.rpc.status} />}
                  sub={data.rpc.summary}
                  subTone={data.rpc.status === 'operational' ? 'neutral' : 'warning'}
                />
                <KpiTile
                  label="Head block"
                  value={data.rpc.headBlock ? groupDigits(data.rpc.headBlock) : '—'}
                  sub={
                    data.rpc.headAgeSeconds === null
                      ? 'No head read'
                      : `latest block is ${data.rpc.headAgeSeconds} s old`
                  }
                />
                <KpiTile
                  label="RPC latency"
                  value={data.rpc.latencyMs === null ? '—' : String(data.rpc.latencyMs)}
                  unit={data.rpc.latencyMs === null ? undefined : 'ms'}
                  sub="One probe of this API → RPC"
                />
                <KpiTile
                  label="Avg. send → mined · 24 h"
                  value={
                    live?.avgConfirmationSeconds == null
                      ? '—'
                      : secondsLabel(live.avgConfirmationSeconds)
                  }
                  sub={`${live?.confirmationSample ?? 0} transactions this API signed`}
                />
              </KpiGrid>
              <RpcLine rpc={data.rpc} now={now} />

              {data.incidents.active.length > 0 ? (
                <Panel
                  title="Active incidents"
                  icon={Siren}
                  actions={<Pill tone="warning">{data.incidents.active.length} active</Pill>}
                >
                  <ul className="flex flex-col divide-y divide-border-subtle">
                    {data.incidents.active.map((i) => (
                      <li
                        key={i.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                      >
                        <span className="text-body-s-strong text-text-primary">
                          <span className="font-mono text-mono-s text-text-brand">{i.ref}</span> ·{' '}
                          {i.title}
                        </span>
                        <span className="text-caption text-text-tertiary">
                          {i.status} · {i.impact} impact · since {dt(i.startedAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Panel>
              ) : (
                <Panel
                  title="Incidents"
                  icon={Megaphone}
                  description="Platform incidents that name the chain or the randomness"
                >
                  <p className="text-body-s text-text-tertiary">
                    No incident touching the chain or randomness is open. Publishing incident
                    updates is done in the status tooling, not here.
                  </p>
                  {data.incidents.recent.length > 0 ? (
                    <ul className="mt-3 flex flex-col gap-1.5 text-caption text-text-tertiary">
                      {data.incidents.recent.map((i) => (
                        <li key={i.id}>
                          <span className="font-mono">{i.ref}</span> · {i.title} · resolved{' '}
                          {dt(i.resolvedAt)}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </Panel>
              )}

              <Panel
                title="Per-network health"
                icon={Activity}
                description="Only Arbitrum Sepolia is live; others are not enabled in this build."
                flush
                mobileBare
              >
                <HealthTable rows={data.rows} />
              </Panel>

              <div className="grid gap-4 laptop:grid-cols-2">
                <Panel
                  title="Platform components"
                  description="From the same probe that feeds the public status page"
                  flush
                  mobileBare
                >
                  <ul className="flex flex-col divide-y divide-border-subtle max-tablet:rounded-lg max-tablet:border max-tablet:border-border-subtle max-tablet:bg-surface-default">
                    {data.components.map((c) => (
                      <li key={c.key} className="flex flex-col gap-1 px-4 py-3 tablet:px-5">
                        <span className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-body-s-strong text-text-primary">{c.name}</span>
                          <Pill tone={COMPONENT_TONE[c.status] ?? 'neutral'}>
                            {c.status.replace(/_/g, ' ')}
                          </Pill>
                        </span>
                        <span className="text-caption text-text-tertiary">{c.summary}</span>
                      </li>
                    ))}
                  </ul>
                </Panel>
                <Panel
                  title="Signers and nonces"
                  icon={KeyRound}
                  description="Public addresses only — keys are never shown"
                >
                  <ul className="flex flex-col divide-y divide-border-subtle">
                    {data.signers.map((s) => (
                      <li
                        key={s.role}
                        className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0"
                      >
                        <span className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-body-s-strong text-text-primary">{s.label}</span>
                          <Pill tone={s.configured ? 'success' : 'neutral'}>
                            {s.configured ? 'configured' : 'not configured'}
                          </Pill>
                        </span>
                        <span className="text-caption text-text-tertiary">
                          {s.configured
                            ? `next nonce ${s.nextNonce ?? '—'} · ${s.inFlight} transaction${s.inFlight === 1 ? '' : 's'} in flight`
                            : 'No key slot is filled for this role in this environment.'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Panel>
              </div>

              <Panel
                title="Recorded throughput · last 60 min"
                description="Transfers and round steps the platform recorded"
              >
                <Throughput data={data.throughput} />
              </Panel>
              <SourceNote>{data.note}</SourceNote>
              {data.rows.every((r) => r.status === 'not_enabled') ? (
                <EmptyState
                  type="no-data"
                  title="No network is enabled"
                  description="Enable a network in the deployment configuration."
                />
              ) : null}
            </>
          );
        }}
      </QueryView>
    </PageStack>
  );
}
