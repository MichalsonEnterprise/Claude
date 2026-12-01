'use client';

/**
 * ADM-B5 Blockchain events — the contract events and token transfers the platform recorded, decoded. Read-only: events
 * cannot be edited, hidden or re-ordered here. They are the platform's own rows (round steps with their receipts,
 * fulfilled randomness requests, deposit / withdrawal transfers) mirrored from the chain, not a separate indexer.
 */
import type { ChainEventCategory, ChainEventRow, ChainEventsResponse } from '@gp/shared/schemas';
import { Download, Eye, Radio } from 'lucide-react';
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
  count,
  time,
  type Column,
} from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import { Skeleton } from '@/components/ui/skeleton';
import { useChainEvent, useChainEvents } from '@/lib/api/admin-chain';

import { EVENT_CATEGORY_LABEL, TX_STATUS_TONE, ageLabel, eventsCsv, groupDigits } from './format';
import {
  ChainHeader,
  DetailSheet,
  ExplorerLink,
  LiveToggle,
  MonoWrap,
  RpcLine,
  SrHeader,
  downloadText,
  SourceNote,
  useNow,
} from './primitives';

type Filter = 'all' | ChainEventCategory;

function EventStatus({ row }: { row: ChainEventRow }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Pill tone={TX_STATUS_TONE[row.status]}>{row.statusLabel}</Pill>
      {row.isDemo ? <DemoBadge size="xs" /> : null}
    </span>
  );
}

function EventTable({
  data,
  onOpen,
}: {
  data: ChainEventsResponse;
  onOpen: (r: ChainEventRow) => void;
}) {
  const columns: Column<ChainEventRow>[] = [
    {
      key: 'time',
      header: 'Time (UTC)',
      cell: (r) => <span className="font-mono text-mono-s text-text-secondary">{time(r.at)}</span>,
    },
    {
      key: 'event',
      header: 'Event',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-mono text-mono-s text-text-primary">{r.name}</span>
          <span className="text-caption text-text-tertiary">
            {EVENT_CATEGORY_LABEL[r.category]}
          </span>
        </span>
      ),
    },
    {
      key: 'summary',
      header: 'Details',
      hideBelow: 'laptop',
      cell: (r) => (
        <span className="block max-w-[420px] whitespace-normal text-body-s text-text-secondary">
          {r.summary}
        </span>
      ),
    },
    {
      key: 'tx',
      header: 'Transaction',
      cell: (r) =>
        r.txHash ? (
          <span className="flex flex-col items-start">
            <CopyHash value={r.txHash} label="transaction hash" />
            <ExplorerLink href={r.explorerUrl} label="Explorer" none="no public explorer" />
          </span>
        ) : (
          <span className="text-text-tertiary">—</span>
        ),
    },
    {
      key: 'block',
      header: 'Block',
      align: 'right',
      hideBelow: 'desktop',
      cell: (r) => (
        <span className="font-mono text-mono-s text-text-secondary">
          {r.blockNumber ? groupDigits(r.blockNumber) : '—'}
        </span>
      ),
    },
    { key: 'status', header: 'Status', cell: (r) => <EventStatus row={r} /> },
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
          aria-label={`Open decoded fields of ${r.name}${r.roundNumber ? ` for round ${r.roundNumber}` : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onOpen(r);
          }}
        >
          Decode
        </Button>
      ),
    },
  ];
  return (
    <DataTable
      caption="Event stream"
      columns={columns}
      rows={data.items}
      rowKey={(r) => r.id}
      onRowClick={onOpen}
      rowAction="none"
      mobileCard={(r) => (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-mono-s text-text-primary">{r.name}</span>
            <span className="font-mono text-mono-s text-text-tertiary">{time(r.at)}</span>
          </div>
          <span className="text-body-s text-text-secondary">{r.summary}</span>
          <EventStatus row={r} />
        </div>
      )}
      empty={
        <EmptyState
          type="no-data"
          title="No contract events recorded"
          description="Round steps, randomness fulfilments and token transfers appear here once the platform has sent or seen them on a chain. In an environment without a deployed contract or RPC there is nothing to show — nothing is invented."
        />
      }
    />
  );
}

function EventDrawerBody({ id }: { id: string }) {
  const q = useChainEvent(id);
  if (q.isPending)
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <span className="sr-only">Loading…</span>
        <Skeleton className="h-8" />
        <Skeleton className="h-48" />
      </div>
    );
  if (q.isError || !q.data) return <QueryError error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  return (
    <div className="flex flex-col gap-4">
      <EventStatus row={d.row} />
      <KeyValues
        items={d.fields.map((f) => ({
          k: f.k,
          v: f.mono ? <MonoWrap value={f.v} /> : f.v,
          mono: false,
        }))}
      />
      <ExplorerLink
        href={d.row.explorerUrl}
        label="Open transaction in the explorer"
        none="No public explorer (local devnet or DEMO)"
      />
      <SourceNote>{d.note}</SourceNote>
    </div>
  );
}

export function EventsPage() {
  const [cat, setCat] = React.useState<Filter>('all');
  const [q, setQ] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [auto, setAuto] = React.useState(true);
  const [open, setOpen] = React.useState<ChainEventRow | null>(null);
  const now = useNow();
  React.useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const ev = useChainEvents(
    { page, pageSize: 20, category: cat === 'all' ? undefined : cat, q: query || undefined },
    auto,
  );

  return (
    <PageStack>
      <ChainHeader
        title="Blockchain events"
        crumb="Events"
        badges={auto ? <Pill tone="success">Auto-refresh · 15 s</Pill> : undefined}
        description="Decoded events of the GLOBAL POOL contract and the token transfers the platform recorded. Read-only — events can’t be edited, hidden or re-ordered here. They are the platform’s own rows mirrored from the chain; verify the raw log on the block explorer."
        actions={
          <>
            <Button
              variant="secondary"
              size="s"
              className="max-tablet:min-h-11"
              leadingIcon={<Download aria-hidden />}
              disabled={!ev.data || ev.data.items.length === 0}
              onClick={() =>
                ev.data && downloadText('global-pool-chain-events.csv', eventsCsv(ev.data.items))
              }
            >
              Export this page (CSV)
            </Button>
            <LiveToggle on={auto} onChange={setAuto} />
          </>
        }
      />
      {ev.isPending ? (
        <PageSkeleton tiles={4} rows={8} />
      ) : ev.isError || !ev.data ? (
        <QueryError error={ev.error} onRetry={() => void ev.refetch()} />
      ) : (
        (() => {
          const data = ev.data;
          const i = data.indexer;
          return (
            <>
              <KpiGrid className="grid-cols-1 min-[480px]:grid-cols-2">
                <KpiTile
                  label="Watcher head block"
                  value={i.rpc.watcherBlock ? groupDigits(i.rpc.watcherBlock) : '—'}
                  sub={
                    i.rpc.watcherUpdatedAt
                      ? `Deposit watcher cursor · ${ageLabel(i.rpc.watcherUpdatedAt, now)}`
                      : 'The deposit watcher has not run here'
                  }
                />
                <KpiTile
                  label="Watcher lag"
                  value={i.rpc.watcherLagBlocks === null ? '—' : String(i.rpc.watcherLagBlocks)}
                  unit={i.rpc.watcherLagBlocks === null ? undefined : 'blocks'}
                  sub={
                    i.rpc.headBlock
                      ? `Chain head ${groupDigits(i.rpc.headBlock)}`
                      : 'No chain head available'
                  }
                  subTone={
                    i.rpc.watcherLagBlocks !== null && i.rpc.watcherLagBlocks > 40
                      ? 'warning'
                      : 'neutral'
                  }
                />
                <KpiTile
                  label="RPC providers"
                  value={String(i.providers)}
                  sub={
                    i.providers === 1
                      ? 'One provider — no cross-check between providers'
                      : i.providers === 0
                        ? 'No RPC configured'
                        : 'Cross-checked'
                  }
                  subTone={i.providers === 1 ? 'warning' : 'neutral'}
                />
                <KpiTile
                  label="Re-orgs · 24 h"
                  value={String(i.reorgs24h)}
                  sub="Deposits seen missing from the canonical chain"
                  subTone={i.reorgs24h > 0 ? 'warning' : 'neutral'}
                />
              </KpiGrid>
              <RpcLine rpc={i.rpc} now={now} />
              <SourceNote icon={Radio}>{i.note}</SourceNote>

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
                    placeholder="Search event, round, tx hash"
                    aria-label="Search events"
                    groupClassName="tablet:max-w-[420px] tablet:flex-1"
                  />
                  <p className="text-caption text-text-tertiary" aria-live="polite">
                    {count(data.total)} events match · newest first
                  </p>
                </div>
                <FilterChips<Filter>
                  label="Event category"
                  value={cat}
                  onChange={(v) => {
                    setCat(v);
                    setPage(1);
                  }}
                  options={(
                    [
                      'all',
                      'rounds',
                      'vrf',
                      'settlement',
                      'refunds',
                      'deposits',
                      'withdrawals',
                    ] as const
                  ).map((c) => ({
                    value: c,
                    label: EVENT_CATEGORY_LABEL[c],
                    count: data.counts[c],
                  }))}
                />
              </div>

              <Panel
                title="Event stream"
                flush
                mobileBare
                description="Newest first · open a row for the decoded fields"
              >
                <EventTable data={data} onOpen={setOpen} />
                <Pagination
                  page={data.page}
                  totalPages={data.totalPages}
                  total={data.total}
                  pageSize={data.pageSize}
                  onPage={setPage}
                  noun="events"
                />
              </Panel>
            </>
          );
        })()
      )}
      <DetailSheet
        open={open !== null}
        onOpenChange={(o) => !o && setOpen(null)}
        title={
          open ? `${open.name}${open.roundNumber ? ` · round #${open.roundNumber}` : ''}` : 'Event'
        }
        description="Decoded fields — read-only."
      >
        {open ? <EventDrawerBody id={open.id} /> : null}
      </DetailSheet>
    </PageStack>
  );
}
