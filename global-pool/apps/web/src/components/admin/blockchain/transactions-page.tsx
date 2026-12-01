'use client';

/**
 * ADM-B4 Transaction monitoring — every transfer the platform recorded in or out of its addresses (deposits, withdrawal
 * transfers, round-mirroring steps), with filters, a detail drawer and explorer links. Read-only: nothing here can send,
 * hold, edit or reverse a transfer. Values are MIRRORED from the chain by the watchers/signer; DEMO simulations are
 * listed (labelled) but have no chain transaction and are not counted in the KPIs.
 */
import type { ChainTxRow, ChainTransactionsResponse } from '@gp/shared/schemas';
import { ArrowDownLeft, ArrowUpRight, CircleDot, Eye, Link2 } from 'lucide-react';
import * as React from 'react';

import {
  CopyHash,
  DataTable,
  FilterChips,
  KeyValues,
  KpiGrid,
  KpiTile,
  PageSkeleton,
  PageStack,
  Pagination,
  Panel,
  Pill,
  QueryError,
  Timeline,
  count,
  dt,
  time,
  type Column,
} from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import { Skeleton } from '@/components/ui/skeleton';
import { useChainTransaction, useChainTransactions } from '@/lib/api/admin-chain';
import { cn } from '@/lib/utils';

import {
  TX_STATUS_TONE,
  confirmationsLabel,
  confirmationsPercent,
  plural,
  signedAmount,
} from './format';
import {
  ChainHeader,
  DetailSheet,
  ExplorerLink,
  LiveToggle,
  MonoWrap,
  RpcLine,
  SrHeader,
  SourceNote,
  useNow,
} from './primitives';

type TypeFilter = 'all' | ChainTxRow['kind'];
type StatusFilter = 'all' | ChainTxRow['status'];

function Direction({ row }: { row: ChainTxRow }) {
  const Icon =
    row.direction === 'in' ? ArrowDownLeft : row.direction === 'out' ? ArrowUpRight : CircleDot;
  return (
    <Icon
      aria-hidden
      className={cn(
        'size-4 shrink-0',
        row.direction === 'in'
          ? 'text-text-success'
          : row.direction === 'out'
            ? 'text-text-warning'
            : 'text-icon-muted',
      )}
    />
  );
}

export function TxStatus({
  row,
}: {
  row: Pick<ChainTxRow, 'status' | 'statusLabel' | 'isDemo' | 'onChain'>;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Pill tone={TX_STATUS_TONE[row.status]}>{row.statusLabel}</Pill>
      {row.isDemo ? <DemoBadge size="xs" /> : null}
    </span>
  );
}

function ConfBar({ row }: { row: ChainTxRow }) {
  if (!row.confirmations) return <span className="text-text-tertiary">—</span>;
  const pct = confirmationsPercent(row.confirmations);
  return (
    <span className="inline-flex items-center gap-2">
      <span
        role="progressbar"
        aria-label={`Confirmations of ${row.ref}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-raised"
      >
        <span
          className={cn(
            'block h-full rounded-full',
            pct >= 100 ? 'bg-status-success' : 'bg-status-info',
          )}
          style={{ width: `${pct}%` }}
        />
      </span>
      <span className="font-mono text-mono-s text-text-secondary">
        {confirmationsLabel(row.confirmations)}
      </span>
    </span>
  );
}

function TxTable({
  data,
  onOpen,
}: {
  data: ChainTransactionsResponse;
  onOpen: (r: ChainTxRow) => void;
}) {
  const columns: Column<ChainTxRow>[] = [
    {
      key: 'time',
      header: 'Time (UTC)',
      cell: (r) => <span className="font-mono text-mono-s text-text-secondary">{time(r.at)}</span>,
    },
    {
      key: 'ref',
      header: 'Reference',
      cell: (r) => (
        <span className="flex items-center gap-2">
          <Direction row={r} />
          <span className="flex flex-col">
            <span className="font-mono text-mono-s text-text-primary">{r.ref}</span>
            <span className="text-caption text-text-tertiary">{r.typeLabel}</span>
          </span>
        </span>
      ),
    },
    {
      key: 'hash',
      header: 'Tx hash',
      hideBelow: 'laptop',
      cell: (r) =>
        r.txHash ? (
          <CopyHash value={r.txHash} label="transaction hash" />
        ) : (
          <span className="text-text-tertiary">—</span>
        ),
    },
    {
      key: 'party',
      header: 'Counterparty',
      hideBelow: 'desktop',
      cell: (r) =>
        r.counterparty ? (
          <CopyHash value={r.counterparty} label="address" />
        ) : (
          <span className="text-text-tertiary">—</span>
        ),
    },
    {
      key: 'amount',
      header: 'Amount (test USDT)',
      align: 'right',
      cell: (r) => (
        <span
          className={cn(
            'tabular-nums',
            r.direction === 'in'
              ? 'text-text-success'
              : r.direction === 'out'
                ? 'text-text-primary'
                : 'text-text-tertiary',
          )}
        >
          {signedAmount(r)}
        </span>
      ),
    },
    { key: 'conf', header: 'Confirmations', hideBelow: 'laptop', cell: (r) => <ConfBar row={r} /> },
    { key: 'status', header: 'Status', cell: (r) => <TxStatus row={r} /> },
    {
      key: 'act',
      header: <SrHeader>Details</SrHeader>,
      align: 'right',
      cell: (r) => (
        <Button
          size="s"
          className="max-tablet:min-h-11"
          variant="ghost"
          leadingIcon={<Eye aria-hidden />}
          onClick={(e) => {
            e.stopPropagation();
            onOpen(r);
          }}
          aria-label={`Open details of ${r.ref}`}
        >
          Details
        </Button>
      ),
    },
  ];
  return (
    <DataTable
      caption="Transfers"
      columns={columns}
      rows={data.items}
      rowKey={(r) => r.id}
      onRowClick={onOpen}
      rowAction="none"
      mobileVariant="list"
      mobileCard={(r) => (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <Direction row={r} />
              <span className="font-mono text-mono-s text-text-primary">{r.ref}</span>
            </span>
            <span className="text-body-s-strong tabular-nums">{signedAmount(r)}</span>
          </div>
          <span className="text-caption text-text-tertiary">
            {r.typeLabel} · {dt(r.at)}
          </span>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TxStatus row={r} />
            <ConfBar row={r} />
          </div>
        </div>
      )}
      empty={
        <EmptyState
          type="no-results"
          title="No transfers match"
          description="Change the filters, or check back after the next deposit, withdrawal or round step. Only transfers the platform recorded appear here."
        />
      }
    />
  );
}

function TxDrawerBody({ kind, id }: { kind: string; id: string }) {
  const q = useChainTransaction(kind, id);
  if (q.isPending)
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <span className="sr-only">Loading…</span>
        <Skeleton className="h-8" />
        <Skeleton className="h-40" />
        <Skeleton className="h-32" />
      </div>
    );
  if (q.isError || !q.data) return <QueryError error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <TxStatus row={d.row} />
        {!d.row.onChain ? <Pill tone="info">Not on any chain</Pill> : null}
      </div>
      <KeyValues
        items={d.fields.map((f) => ({ k: f.k, v: f.mono ? <MonoWrap value={f.v} /> : f.v }))}
      />
      <div className="flex flex-wrap items-center gap-3">
        <ExplorerLink
          href={d.row.explorerUrl}
          label="Open transaction in the explorer"
          none={
            d.row.onChain
              ? 'No public explorer (local devnet)'
              : 'DEMO simulation — no transaction exists'
          }
        />
      </div>
      <section aria-label="Timeline">
        <h3 className="mb-3 text-h6 text-text-primary">Timeline</h3>
        <Timeline
          items={d.timeline.map((t) => ({
            title: t.title,
            at: t.at,
            detail: t.detail,
            tone: t.tone === 'info' ? 'brand' : t.tone,
          }))}
        />
      </section>
      {d.outbox ? (
        <section aria-label="Signed-transaction outbox">
          <h3 className="mb-2 text-h6 text-text-primary">Signed transaction (outbox)</h3>
          <KeyValues
            items={[
              { k: 'Nonce', v: String(d.outbox.nonce) },
              { k: 'Outbox status', v: d.outbox.status },
              { k: 'Gas limit', v: d.outbox.gasLimit },
              { k: 'Fee cap', v: `${d.outbox.maxFeePerGasGwei} gwei` },
              { k: 'Gas used', v: d.outbox.gasUsed ?? 'not mined yet' },
              { k: 'Broadcast attempts', v: String(d.outbox.broadcastAttempts) },
              ...(d.outbox.error ? [{ k: 'Last error', v: d.outbox.error }] : []),
            ]}
          />
        </section>
      ) : null}
      <SourceNote icon={Link2}>{d.ledgerNote}</SourceNote>
      {d.links.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {d.links.map((l) => (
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

export function TransactionsPage() {
  const [type, setType] = React.useState<TypeFilter>('all');
  const [status, setStatus] = React.useState<StatusFilter>('all');
  const [q, setQ] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [auto, setAuto] = React.useState(true);
  const [open, setOpen] = React.useState<ChainTxRow | null>(null);
  const now = useNow();
  React.useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const tx = useChainTransactions(
    {
      page,
      pageSize: 20,
      type: type === 'all' ? undefined : type,
      status: status === 'all' ? undefined : status,
      q: query || undefined,
    },
    auto,
  );

  return (
    <PageStack>
      <ChainHeader
        title="Transaction monitoring"
        badges={auto ? <Pill tone="success">Auto-refresh · 15 s</Pill> : undefined}
        description="Every transfer the platform recorded in or out of its addresses — deposits, withdrawal transfers and round-mirroring steps — with its confirmations and explorer link. Read-only: nothing here can send, hold, edit or reverse a transfer. Times are UTC."
        actions={<LiveToggle on={auto} onChange={setAuto} />}
      />
      {tx.isPending ? (
        <PageSkeleton tiles={3} rows={8} />
      ) : tx.isError || !tx.data ? (
        <QueryError error={tx.error} onRetry={() => void tx.refetch()} />
      ) : (
        (() => {
          const data = tx.data;
          const s = data.summary;
          return (
            <>
              <KpiGrid className="grid-cols-1 min-[480px]:grid-cols-2 laptop:grid-cols-3">
                <KpiTile
                  label="In flight now"
                  value={count(s.inFlight)}
                  unit={s.inFlight === 1 ? 'transfer' : 'transfers'}
                  sub={`${plural(s.inFlightDeposits, 'deposit')} confirming · ${plural(s.inFlightWithdrawals, 'withdrawal')} broadcasting · ${plural(s.inFlightRoundOps, 'round step')}`}
                  subTone="info"
                />
                <KpiTile
                  label="Confirmed · 24 h"
                  value={count(s.confirmed24h)}
                  unit={s.confirmed24h === 1 ? 'transfer' : 'transfers'}
                  sub={`${plural(s.deposits24h, 'deposit')} credited · ${plural(s.withdrawals24h, 'withdrawal')} settled`}
                />
                <KpiTile
                  label="Failed or not credited"
                  value={count(s.failed24h)}
                  unit="in 24 h"
                  sub={`${plural(s.unsupportedDeposits, 'deposit')} never credited in total · see Failed`}
                  subTone={s.failed24h > 0 ? 'warning' : 'neutral'}
                />
              </KpiGrid>
              <SourceNote>
                KPIs count on-chain transfers only (DEMO simulations are listed with a DEMO badge
                but excluded). Rows are the platform’s own records, mirrored from the chain by the
                deposit watcher and the signer — not an independent indexer.
              </SourceNote>
              <RpcLine rpc={data.rpc} now={now} />

              <div className="flex flex-col gap-3">
                <div
                  role="search"
                  className="flex flex-col gap-3 tablet:flex-row tablet:items-center"
                >
                  <SearchInput
                    size="m"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    onClear={() => setQ('')}
                    placeholder="Search tx hash, address, DP- / WD- reference"
                    aria-label="Search transfers"
                    groupClassName="tablet:max-w-[420px] tablet:flex-1"
                  />
                  <p className="text-caption text-text-tertiary" aria-live="polite">
                    {count(data.total)} transfers match · newest first
                  </p>
                </div>
                <FilterChips<TypeFilter>
                  label="Transfer type"
                  value={type}
                  onChange={(v) => {
                    setType(v);
                    setPage(1);
                  }}
                  options={[
                    { value: 'all', label: 'All types' },
                    { value: 'deposit', label: 'Deposits' },
                    { value: 'withdrawal', label: 'Withdrawals' },
                    { value: 'round_op', label: 'Round steps' },
                  ]}
                />
                <FilterChips<StatusFilter>
                  label="Status"
                  value={status}
                  onChange={(v) => {
                    setStatus(v);
                    setPage(1);
                  }}
                  options={[
                    { value: 'all', label: 'Any status' },
                    { value: 'pending', label: 'Pending', count: s.inFlight },
                    { value: 'confirmed', label: 'Confirmed' },
                    { value: 'failed', label: 'Failed' },
                  ]}
                />
              </div>

              <Panel
                title="Transfers"
                flush
                mobileBare
                description="Block heights are the platform’s record; open a row for the timeline and explorer link."
              >
                <TxTable data={data} onOpen={setOpen} />
                <Pagination
                  page={data.page}
                  totalPages={data.totalPages}
                  total={data.total}
                  pageSize={data.pageSize}
                  onPage={setPage}
                  noun="transfers"
                />
              </Panel>
            </>
          );
        })()
      )}

      <DetailSheet
        open={open !== null}
        onOpenChange={(o) => !o && setOpen(null)}
        title={open ? `${open.ref} · ${open.typeLabel}` : 'Transfer'}
        description="Read-only detail. Nothing here changes the transfer or the ledger."
      >
        {open ? <TxDrawerBody kind={open.kind} id={open.id.split(':')[1] ?? ''} /> : null}
      </DetailSheet>
    </PageStack>
  );
}
