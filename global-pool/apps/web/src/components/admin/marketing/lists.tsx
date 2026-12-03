'use client';

import type { MarketingItemRow, MarketingItemState, MarketingKind } from '@gp/shared/schemas';
import { MARKETING_STATE_LABEL } from '@gp/shared/schemas';
import Link from 'next/link';
import * as React from 'react';

import { DataTable, FilterChips, type Column } from '@/components/admin-b/primitives';
import { EmptyState } from '@/components/ui/empty-state';
import { cn } from '@/lib/utils';

import { ItemStatePill, NewItemButton, ReviewPill, ScheduleText } from './shared';

export type StateFilter = 'all' | MarketingItemState;

/** Items table shared by the marketing lists: reference + name, key facts, schedule, audience, compliance, status. */
export function ItemsTable({
  rows,
  kind,
  selectedId,
  onSelect,
  noun,
  caption,
  compact = false,
}: {
  rows: MarketingItemRow[];
  kind: MarketingKind;
  selectedId?: string | null;
  onSelect?: (r: MarketingItemRow) => void;
  noun: string;
  caption: string;
  /** Narrow column next to a side panel: the summary moves under the name and the wide columns are dropped. */
  compact?: boolean;
}) {
  const all: Column<MarketingItemRow>[] = [
    {
      key: 'name',
      header: 'Name',
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <Link href={`/admin/marketing/items/${r.id}`} className="truncate text-label-l text-text-primary hover:underline focus-visible:shadow-focus-ring" onClick={(e) => e.stopPropagation()}>
            {r.title}
          </Link>
          <span className="truncate text-caption text-text-tertiary">{r.ref} · v{r.latestVersion}{r.liveVersion && r.liveVersion !== r.latestVersion ? ` (v${r.liveVersion} live)` : ''}</span>
          {compact && r.summary ? <span className="mt-0.5 line-clamp-1 text-caption text-text-secondary" title={r.summary}>{r.summary}</span> : null}
        </span>
      ),
    },
    {
      key: 'facts',
      header: kind === 'promotion' ? 'Key terms' : 'Details',
      hideBelow: 'laptop',
      className: 'max-w-[320px] whitespace-normal',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="line-clamp-2 py-0.5 text-body-s text-text-primary" title={r.summary}>{r.summary || '—'}</span>
          {r.detail ? <span className="line-clamp-1 text-caption text-text-tertiary" title={r.detail}>{r.detail}</span> : null}
        </span>
      ),
    },
    { key: 'schedule', header: kind === 'notification' ? 'Send' : 'Schedule (UTC)', hideBelow: 'desktop', className: 'whitespace-normal', cell: (r) => <ScheduleText row={r} /> },
    ...(kind === 'cms_page' || kind === 'announcement' || kind === 'referral_campaign'
      ? []
      : [{ key: 'audience', header: 'Audience', hideBelow: 'desktop' as const, className: 'whitespace-normal', cell: (r: MarketingItemRow) => <span className="text-text-secondary">{r.audience ?? '—'}</span> }]),
    { key: 'review', header: 'Compliance', className: 'whitespace-normal', cell: (r) => <ReviewPill row={r} /> },
    { key: 'state', header: 'Status', cell: (r) => <ItemStatePill state={r.state} /> },
  ];
  const cols = compact ? all.filter((c) => c.key !== 'facts' && c.key !== 'audience') : all;
  return (
    <DataTable
      caption={caption}
      columns={cols}
      rows={rows}
      rowKey={(r) => r.id}
      selectedKey={selectedId ?? null}
      onRowClick={onSelect}
      // the phone card carries its own "Open →" link: it is a plain card, not a <button> around a link (verify3 truth#4)
      mobileRowAction="none"
      empty={<EmptyState type="no-data" title={`No ${noun}s yet`} description={`Create the first ${noun}: it starts as a draft and needs a second admin’s approval before players see it.`} actions={<NewItemButton kind={kind} />} />}
      mobileCard={(r) => (
        <div className="flex flex-col gap-2">
          <div className="flex items-start justify-between gap-2">
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-label-l text-text-primary">{r.title}</span>
              <span className="text-caption text-text-tertiary">{r.ref} · v{r.latestVersion}</span>
            </span>
            <ItemStatePill state={r.state} />
          </div>
          <p className="text-body-s text-text-secondary">{r.summary}</p>
          <div className="flex flex-wrap items-center gap-2"><ReviewPill row={r} /><Link href={`/admin/marketing/items/${r.id}`} className="inline-flex min-h-11 items-center text-label-m text-text-brand">Open →</Link></div>
        </div>
      )}
    />
  );
}

/** State filter chips with counts. */
export function StateChips({ rows, value, onChange }: { rows: MarketingItemRow[]; value: StateFilter; onChange: (v: StateFilter) => void }) {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.state, (counts.get(r.state) ?? 0) + 1);
  const present = (Object.keys(MARKETING_STATE_LABEL) as MarketingItemState[]).filter((s) => counts.has(s));
  return (
    <FilterChips<StateFilter>
      label="Status"
      value={value}
      onChange={onChange}
      options={[{ value: 'all', label: 'All', count: rows.length }, ...present.map((s) => ({ value: s, label: MARKETING_STATE_LABEL[s], count: counts.get(s) ?? 0 }))]}
    />
  );
}

export const applyFilter = (rows: MarketingItemRow[], f: StateFilter) => (f === 'all' ? rows : rows.filter((r) => r.state === f));

/** A small count tile row used above the lists. */
export function CountStrip({ items }: { items: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'danger' | 'warning' | 'success' }[] }) {
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border-subtle bg-border-subtle laptop:grid-cols-[repeat(auto-fit,minmax(0,1fr))]">
      {items.map((c) => (
        <div key={c.label} className="flex min-w-0 flex-col gap-1 bg-surface-default p-4">
          <p className="text-overline uppercase text-text-tertiary">{c.label}</p>
          <p className={cn('break-words text-h4 tabular-nums', c.tone === 'danger' ? 'text-text-danger' : c.tone === 'warning' ? 'text-text-warning' : c.tone === 'success' ? 'text-text-success' : 'text-text-primary')}>{c.value}</p>
          {c.sub ? <p className="text-caption text-text-tertiary">{c.sub}</p> : null}
        </div>
      ))}
    </div>
  );
}
