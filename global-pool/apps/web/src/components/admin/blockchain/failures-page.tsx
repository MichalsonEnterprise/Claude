'use client';

/**
 * ADM-B7 Failed transactions — what failed or got stuck on-chain, and what the platform already did about it.
 * Money never moves from here: when a transfer fails the LEDGER returns the funds to the player's Available balance
 * automatically. The only action is a four-eyes request to run the existing broadcaster once more for ONE stuck withdrawal —
 * it runs INLINE when the second admin approves (the API process signs and sends there; nothing is queued), with the same
 * amount to the same destination (neither can be edited). There is no "return to player" and no manual payout.
 */
import type { ChainFailureRow, ChainFailuresResponse, ChainFailureView } from '@gp/shared/schemas-lite';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import * as React from 'react';

import {
  CopyHash,
  DataTable,
  FilterChips,
  KeyValues,
  KpiGrid,
  KpiTile,
  MoneyText,
  PageSkeleton,
  PageStack,
  Pagination,
  Panel,
  Pill,
  QueryView,
  count,
  type Column,
} from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import { useChainFailures } from '@/lib/api/admin-chain';

import { ChangeRequestCard, RetryRequestDialog } from './change-requests';
import { FAILURE_KIND_LABEL, ageLabel, durationLabel } from './format';
import { ChainHeader, DetailSheet, ExplorerLink, SourceNote, SrHeader, useNow } from './primitives';

function RowStatus({ r }: { r: ChainFailureRow }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Pill tone={r.status === 'open' ? 'warning' : 'neutral'}>{r.statusLabel}</Pill>
      {r.isDemo ? <DemoBadge size="xs" /> : null}
    </span>
  );
}

function FailureTable({
  rows,
  now,
  onOpen,
  empty,
}: {
  rows: ChainFailureRow[];
  now: number;
  onOpen: (r: ChainFailureRow) => void;
  empty: React.ReactNode;
}) {
  const columns: Column<ChainFailureRow>[] = [
    {
      key: 'ref',
      header: 'Reference',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-mono text-mono-s text-text-primary">{r.ref}</span>
          <span className="text-caption text-text-tertiary">{FAILURE_KIND_LABEL[r.kind]}</span>
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Amount (test USDT)',
      align: 'right',
      cell: (r) =>
        r.amount ? (
          <MoneyText value={r.amount} unit={false} />
        ) : (
          <span className="text-text-tertiary">—</span>
        ),
    },
    {
      key: 'reason',
      header: 'Failure',
      cell: (r) => (
        <span className="block max-w-[420px] whitespace-normal text-body-s text-text-secondary">
          {r.reason}
        </span>
      ),
    },
    {
      key: 'att',
      header: 'Attempts',
      align: 'right',
      hideBelow: 'desktop',
      cell: (r) =>
        r.attempts === null ? <span className="text-text-tertiary">—</span> : r.attempts,
    },
    {
      key: 'since',
      header: 'Since',
      cell: (r) => <span className="text-text-secondary">{ageLabel(r.since, now)}</span>,
    },
    { key: 'status', header: 'Status', cell: (r) => <RowStatus r={r} /> },
    {
      key: 'act',
      header: <SrHeader>Actions</SrHeader>,
      align: 'right',
      cell: (r) => (
        <Button
          size="s"
          className="max-tablet:min-h-11"
          variant="ghost"
          aria-label={`Open details of ${r.ref}`}
          onClick={(e) => {
            e.stopPropagation();
            onOpen(r);
          }}
        >
          Details
        </Button>
      ),
    },
  ];
  return (
    <DataTable
      caption="Failed and stuck transactions"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      onRowClick={onOpen}
      rowAction="none"
      density="comfortable"
      mobileCard={(r) => (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-mono-s text-text-primary">{r.ref}</span>
            {r.amount ? <MoneyText value={r.amount} /> : null}
          </div>
          <span className="text-body-s text-text-secondary">{r.reason}</span>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <RowStatus r={r} />
            <span className="text-caption text-text-tertiary">{ageLabel(r.since, now)}</span>
          </div>
        </div>
      )}
      empty={empty}
    />
  );
}

export function FailureDrawer({
  row,
  now,
  onRetry,
}: {
  row: ChainFailureRow;
  now: number;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <RowStatus r={row} />
      <KeyValues
        items={[
          { k: 'Reference', v: row.ref, mono: true },
          { k: 'What happened', v: FAILURE_KIND_LABEL[row.kind] },
          { k: 'Amount', v: row.amount ? <MoneyText value={row.amount} /> : '—' },
          { k: 'Failure', v: row.reason },
          { k: 'Since', v: `${ageLabel(row.since, now)}` },
          ...(row.attempts !== null ? [{ k: 'Attempts', v: String(row.attempts) }] : []),
          {
            k: 'Transaction',
            v: row.txHash ? <CopyHash value={row.txHash} label="transaction hash" /> : '—',
          },
        ]}
      />
      <ExplorerLink
        href={row.explorerUrl}
        label="Open transaction in the explorer"
        none={row.txHash ? 'No public explorer (local devnet or DEMO)' : 'No transaction hash'}
      />
      <SourceNote icon={ShieldCheck}>{row.ledgerNote}</SourceNote>
      {row.retry.pending ? <ChangeRequestCard row={row.retry.pending} /> : null}
      <section
        aria-label="Retry"
        className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-bg-secondary p-4"
      >
        <h3 className="text-h6 text-text-primary">Retry through the broadcaster</h3>
        {row.retry.available ? (
          <>
            <p className="text-body-s text-text-secondary">
              Asks for the existing broadcaster to run once more for this ONE withdrawal. It runs when the second admin
              approves, inside that admin’s own request — the platform signs and sends the transfer at that moment; nothing
              is queued for later. It sends the same amount to the same destination, read from the stored withdrawal. Needs a
              reason, 2FA and a second admin of a different role.
            </p>
            <Button
              size="s"
              className="w-fit max-tablet:min-h-11"
              leadingIcon={<RefreshCw aria-hidden />}
              onClick={onRetry}
            >
              Request retry
            </Button>
          </>
        ) : (
          <p className="text-body-s text-text-secondary">{row.retry.unavailableBecause}</p>
        )}
      </section>
      {row.links.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {row.links.map((l) => (
            <li key={l.href}>
              <Button asChild variant="secondary" size="s" className="max-tablet:min-h-11">
                <a href={l.href}>{l.label}</a>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function FailuresPage() {
  const [view, setView] = React.useState<ChainFailureView>('needs_action');
  const [q, setQ] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [open, setOpen] = React.useState<ChainFailureRow | null>(null);
  const [retryFor, setRetryFor] = React.useState<ChainFailureRow | null>(null);
  const now = useNow();
  React.useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const f = useChainFailures({ view, page, pageSize: 20, q: query || undefined });

  return (
    <PageStack>
      <ChainHeader
        title="Failed transactions"
        crumb="Failed transactions"
        description="On-chain operations that failed, got stuck or arrived in an unsupported form. When a transfer fails, the ledger returns the full amount to the player’s Available balance by itself — no admin can return, redirect or pay out funds. The one action is a request (reason, 2FA, second admin) to run the existing broadcaster once more for ONE stuck withdrawal — it runs when the second admin approves, not later; amounts and destinations can’t be edited."
      />
      <QueryView query={f} skeleton={<PageSkeleton tiles={3} rows={5} />}>
        {(data: ChainFailuresResponse) => {
          const current = open ? (data.items.find((r) => r.id === open.id) ?? open) : null;
          return (
            <>
              <KpiGrid className="grid-cols-1 min-[480px]:grid-cols-2 laptop:grid-cols-3">
                <KpiTile
                  label="Needs attention"
                  value={count(data.kpis.openCount)}
                  unit={data.kpis.openCount === 1 ? 'item' : 'items'}
                  sub={
                    data.kpis.oldestOpenMinutes === null
                      ? 'Nothing is waiting'
                      : `Oldest ${durationLabel(data.kpis.oldestOpenMinutes)} · target ${durationLabel(data.kpis.slaMinutes)}`
                  }
                  subTone={data.kpis.openCount > 0 ? 'warning' : 'neutral'}
                />
                <KpiTile
                  label="Handled by the system · 24 h"
                  value={count(data.kpis.systemHandled24h)}
                  unit={data.kpis.systemHandled24h === 1 ? 'item' : 'items'}
                  sub="Failed transfers whose funds the ledger already returned"
                />
                <KpiTile
                  label="Amount in open items"
                  value={<MoneyText value={data.kpis.valueAtRisk} unit={false} />}
                  unit="test USDT"
                  sub="Still held in the ledger (Locked) or not credited yet — open each item for its state"
                />
              </KpiGrid>
              {!data.broadcaster.enabled ? (
                <p
                  role="status"
                  className="rounded-md border border-border-subtle bg-status-info-tint p-3 text-body-s text-text-primary"
                >
                  {data.broadcaster.note}
                </p>
              ) : null}
              <div className="flex flex-col gap-3">
                <FilterChips<ChainFailureView>
                  label="Failure view"
                  value={view}
                  onChange={(v) => {
                    setView(v);
                    setPage(1);
                  }}
                  options={[
                    {
                      value: 'needs_action',
                      label: 'Needs attention',
                      count: data.counts.needsAction,
                    },
                    {
                      value: 'system_handled',
                      label: 'Handled by the system · 30 d',
                      count: data.counts.systemHandled30d,
                    },
                    {
                      value: 'retry_requests',
                      label: 'Retry requests · 30 d',
                      count: data.counts.retryRequests30d,
                    },
                  ]}
                />
                {view !== 'retry_requests' ? (
                  <SearchInput
                    size="m"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    onClear={() => setQ('')}
                    placeholder="Search WD-, DP-, tx hash or failure text"
                    aria-label="Search failed transactions"
                    groupClassName="tablet:max-w-[420px]"
                  />
                ) : null}
              </div>

              {view === 'retry_requests' ? (
                <section aria-label="Retry requests" className="flex flex-col gap-3">
                  {data.retryRequests.length === 0 ? (
                    <EmptyState
                      type="no-data"
                      title="No retry request in the last 30 days"
                      description="A request appears here when an admin asks for the broadcaster to run again for a stuck withdrawal."
                    />
                  ) : (
                    data.retryRequests.map((r) => <ChangeRequestCard key={r.id} row={r} />)
                  )}
                  <Pagination
                    page={data.page}
                    totalPages={data.totalPages}
                    total={data.total}
                    pageSize={data.pageSize}
                    onPage={setPage}
                    noun="requests"
                  />
                </section>
              ) : (
                <Panel
                  title={view === 'needs_action' ? 'Needs attention' : 'Handled by the system'}
                  description={
                    view === 'needs_action'
                      ? `Oldest first · a withdrawal counts as stuck after ${data.rules.stuckAfterMinutes} min`
                      : 'The transfer failed and the ledger returned the funds; round steps are re-created by the lifecycle'
                  }
                  flush
                  mobileBare
                >
                  <FailureTable
                    rows={data.items}
                    now={now}
                    onOpen={setOpen}
                    empty={
                      <EmptyState
                        type={query ? 'no-results' : 'no-data'}
                        title={
                          query
                            ? 'No failed transaction matches'
                            : view === 'needs_action'
                              ? 'Nothing needs attention'
                              : 'Nothing handled in the last 30 days'
                        }
                        description={
                          view === 'needs_action'
                            ? 'No withdrawal is stuck, no deposit was left uncredited and no round step has failed. The list is computed from the platform’s records on every load.'
                            : 'Failed withdrawals and reverted round transactions of the last 30 days appear here.'
                        }
                      />
                    }
                  />
                  <Pagination
                    page={data.page}
                    totalPages={data.totalPages}
                    total={data.total}
                    pageSize={data.pageSize}
                    onPage={setPage}
                    noun="items"
                  />
                </Panel>
              )}
              <SourceNote>
                {data.rules.retryNote} {data.rules.returnNote}
              </SourceNote>

              <DetailSheet
                open={current !== null}
                onOpenChange={(o) => !o && setOpen(null)}
                title={current ? `${current.ref} · ${FAILURE_KIND_LABEL[current.kind]}` : 'Failure'}
                description="Read-only detail. Funds are never moved from here."
              >
                {current ? (
                  <FailureDrawer row={current} now={now} onRetry={() => setRetryFor(current)} />
                ) : null}
              </DetailSheet>
              {retryFor ? (
                <RetryRequestDialog
                  open
                  onOpenChange={(o) => !o && setRetryFor(null)}
                  withdrawalId={retryFor.id.split(':')[1] ?? ''}
                  reference={retryFor.ref}
                  amount={retryFor.amount}
                />
              ) : null}
            </>
          );
        }}
      </QueryView>
    </PageStack>
  );
}
