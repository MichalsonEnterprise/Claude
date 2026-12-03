'use client';

import { VIP_EARNING, tierDef, type VipHistoryFilter, type VipHistoryItem, type VipPointsView } from '@gp/shared/vip';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Crown,
  Download,
  Gamepad2,
  Info,
  Lock,
  Spade,
  Target,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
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
import { vipApi, useVipPoints } from '@/lib/api/vip';
import { cn } from '@/lib/utils';

import {
  HISTORY_FILTERS,
  WINDOW_DAYS,
  chartMax,
  dateOnly,
  dateTime,
  fmtPts,
  fmtSignedPts,
  historyCsv,
  monthShort,
  tierName,
  weekAxis,
} from './format';
import { BlockedNotice, VipFrame, VipSkeleton } from './parts';

const PAGE_SIZE = 8;
/** Export is capped (pages of 100) so one click never pulls an unbounded history. */
const EXPORT_MAX_ROWS = 2000;

// ── KPIs ─────────────────────────────────────────────────────────────────────────────────────────

function Kpi({
  label,
  value,
  caption,
  icon,
  tone,
  testId,
}: {
  label: string;
  value: string;
  caption: string;
  icon: React.ReactNode;
  tone?: 'success';
  testId: string;
}) {
  return (
    <Card variant="default" padding="m" className="gap-1.5 max-tablet:p-3.5" data-testid={testId}>
      <p className="flex items-center gap-2 text-overline uppercase text-text-tertiary">
        <span className="text-icon-muted [&_svg]:size-4">{icon}</span>
        {label}
      </p>
      <p className="flex items-baseline gap-1.5">
        <span className={cn('text-number-l tabular-nums max-tablet:text-number-m', tone === 'success' && 'text-text-success')}>{value}</span>
        <span className="text-body-s text-text-tertiary">pts</span>
      </p>
      <p className="text-caption text-text-tertiary">{caption}</p>
    </Card>
  );
}

function Kpis({ d }: { d: VipPointsView }) {
  const monthLabel = monthShort(d.monthStart.slice(0, 7));
  return (
    <div className="grid grid-cols-2 gap-3 laptop:grid-cols-4 laptop:gap-4">
      <Kpi
        testId="kpi-status"
        label="Status points"
        value={fmtPts(d.statusPoints)}
        caption={`Rolling ${WINDOW_DAYS} days · ${d.levelLabel}, Level ${d.level}`}
        icon={<Crown aria-hidden />}
      />
      <Kpi
        testId="kpi-week"
        label="This week"
        value={fmtSignedPts(d.weekPoints)}
        tone={d.weekPoints > 0 ? 'success' : undefined}
        caption={`From Mon ${weekAxis(d.weekStart)}, so far`}
        icon={<TrendingUp aria-hidden />}
      />
      <Kpi
        testId="kpi-month"
        label="This month"
        value={fmtPts(d.monthPoints)}
        caption={`${monthLabel} · month to date`}
        icon={<Calendar aria-hidden />}
      />
      <Kpi
        testId="kpi-next"
        label={d.nextTier ? `To ${d.nextTier.name}` : 'Top tier'}
        value={d.nextTier ? fmtPts(d.nextTier.pointsToGo) : '—'}
        caption={
          d.nextTier
            ? `${d.tierPercent}% of the way from ${tierName(d.tier)} to ${d.nextTier.name} (${fmtPts(d.nextTier.minPoints)} pts)`
            : 'You are at the highest tier'
        }
        icon={<Target aria-hidden />}
      />
    </div>
  );
}

// ── history ──────────────────────────────────────────────────────────────────────────────────────

function ActivityIcon({ item }: { item: VipHistoryItem }) {
  const cls = 'flex size-9 shrink-0 items-center justify-center rounded-md [&_svg]:size-4';
  if (item.kind === 'level_up')
    return (
      <span className={cn(cls, 'bg-gold-tint text-icon-gold')}>
        <Crown aria-hidden />
      </span>
    );
  return (
    <span className={cn(cls, 'bg-surface-raised text-icon-default')}>
      {item.group === 'table' ? <Spade aria-hidden /> : <Gamepad2 aria-hidden />}
    </span>
  );
}

function PointsCell({ item }: { item: VipHistoryItem }) {
  return (
    <span
      className={cn(
        'tabular-nums',
        item.points > 0 ? 'text-text-success' : 'text-text-tertiary',
      )}
    >
      {fmtSignedPts(item.points)}
    </span>
  );
}

function SeedMark({ item }: { item: VipHistoryItem }) {
  return item.source === 'demo_seed' ? <DemoBadge size="xs" label="Demo history" className="ml-1.5" /> : null;
}

function HistoryTable({ items }: { items: VipHistoryItem[] }) {
  return (
    <TableContainer className="hidden rounded-none border-0 border-t tablet:block">
      <Table data-testid="vip-history-table">
        <TableHeader>
          <TableRow>
            <TableHead>Date</TableHead>
            <TableHead>Activity</TableHead>
            <TableHead align="right">Points</TableHead>
            <TableHead align="right">Balance</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((i) => (
            <TableRow
              key={`${i.kind}-${i.id}`}
              data-testid="vip-history-row"
              className={i.kind === 'level_up' ? 'bg-gold-tint/40' : undefined}
            >
              <TableCell className="text-text-secondary">{dateTime(i.at)}</TableCell>
              <TableCell className="whitespace-normal py-3">
                <span className="flex items-center gap-3">
                  <ActivityIcon item={i} />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-body-s-strong">
                      {i.title}
                      <SeedMark item={i} />
                    </span>
                    <span className="text-caption text-text-tertiary">
                      {i.kind === 'level_up' ? 'VIP' : i.group === 'table' ? 'Table games' : 'Originals'} · {i.detail}
                    </span>
                  </span>
                </span>
              </TableCell>
              <TableCell align="right">
                <PointsCell item={i} />
              </TableCell>
              <TableCell align="right">{fmtPts(i.balance)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function HistoryList({ items }: { items: VipHistoryItem[] }) {
  return (
    <ul className="flex flex-col border-t border-border-subtle tablet:hidden" data-testid="vip-history-list">
      {items.map((i) => (
        <li
          key={`${i.kind}-${i.id}`}
          data-testid="vip-history-item"
          className={cn(
            'flex items-center gap-3 border-b border-border-subtle px-4 py-3 last:border-0',
            i.kind === 'level_up' && 'bg-gold-tint/40',
          )}
        >
          <ActivityIcon item={i} />
          <div className="flex min-w-0 flex-1 flex-col">
            <p className="truncate text-body-s-strong">
              {i.title}
              <SeedMark item={i} />
            </p>
            <p className="text-caption text-text-tertiary">
              {dateOnly(i.at)} · {i.detail}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end">
            <PointsCell item={i} />
            <span className="text-caption text-text-tertiary tabular-nums">{fmtPts(i.balance)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Pager({
  page,
  pageSize,
  total,
  onPage,
  busy,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
  busy: boolean;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between gap-3 border-t border-border-subtle px-4 py-3">
      <p className="text-caption text-text-tertiary" data-testid="vip-history-range" aria-live="polite">
        {fmtPts(from)}–{fmtPts(to)} of {fmtPts(total)}
      </p>
      <div className="flex items-center gap-2">
        <Button
          className="max-tablet:min-h-11"
          variant="secondary"
          size="m"
          disabled={page <= 1 || busy}
          onClick={() => onPage(page - 1)}
          leadingIcon={<ChevronLeft aria-hidden />}
          aria-label="Previous page"
        >
          <span className="max-tablet:sr-only">Previous</span>
        </Button>
        <span className="text-caption text-text-secondary tabular-nums">
          {page} / {fmtPts(pages)}
        </span>
        <Button
          className="max-tablet:min-h-11"
          variant="secondary"
          size="m"
          disabled={page >= pages || busy}
          onClick={() => onPage(page + 1)}
          trailingIcon={<ChevronRight aria-hidden />}
          aria-label="Next page"
        >
          <span className="max-tablet:sr-only">Next</span>
        </Button>
      </div>
    </div>
  );
}

function FilterChips({
  value,
  onChange,
}: {
  value: VipHistoryFilter;
  onChange: (v: VipHistoryFilter) => void;
}) {
  return (
    <div role="group" aria-label="Filter points history" className="flex flex-wrap gap-1.5">
      {HISTORY_FILTERS.map((f) => (
        <button
          key={f.id}
          type="button"
          aria-pressed={value === f.id}
          data-testid={`vip-filter-${f.id}`}
          onClick={() => onChange(f.id)}
          className={cn(
            'inline-flex min-h-11 items-center rounded-full border px-3.5 text-label-m transition-colors tablet:min-h-9',
            value === f.id
              ? 'border-border-brand bg-brand-tint text-text-brand'
              : 'border-border-subtle bg-surface-raised text-text-secondary hover:text-text-primary',
          )}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}

function HistoryCard({
  filter,
  onFilter,
  page,
  onPage,
}: {
  filter: VipHistoryFilter;
  onFilter: (f: VipHistoryFilter) => void;
  page: number;
  onPage: (p: number) => void;
}) {
  const q = useVipPoints(filter, page, PAGE_SIZE);
  const h = q.data?.history;
  return (
    <Card variant="default" padding="none" className="min-w-0 overflow-hidden" data-testid="vip-history">
      <div className="flex flex-col gap-3 p-4 tablet:p-5">
        <div className="flex items-center gap-3">
          <h2 className="text-h4">Points history</h2>
          <DemoBadge size="s" />
        </div>
        <FilterChips value={filter} onChange={onFilter} />
      </div>
      {q.isError && !h ? (
        <ErrorState
          error={q.error}
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
          what="your points history"
          variant="inline"
          className="m-4"
        />
      ) : !h ? (
        <div className="flex flex-col gap-2 p-4" aria-busy="true" aria-label="Loading points history">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-12 rounded-md" />
          ))}
        </div>
      ) : h.total === 0 ? (
        filter === 'all' ? (
          <EmptyState
            type="no-data"
            title="No points yet"
            description="Points are added when a DEMO bet settles — 1 point per 1.00 DEMO credit staked. Open rounds earn nothing until they finish."
            actions={
              <Button className="max-tablet:min-h-11" asChild size="m">
                <Link href="/games">Browse games</Link>
              </Button>
            }
          />
        ) : (
          <EmptyState
            type="no-results"
            title="Nothing in this view yet"
            description="No entries match this filter. Try All to see every entry."
            actions={
              <Button className="max-tablet:min-h-11" variant="secondary" size="m" onClick={() => onFilter('all')}>
                Show all
              </Button>
            }
          />
        )
      ) : (
        <>
          <div className={cn(q.isPlaceholderData && 'opacity-60 transition-opacity')} aria-busy={q.isPlaceholderData}>
            <HistoryTable items={h.items} />
            <HistoryList items={h.items} />
          </div>
          <Pager page={h.page} pageSize={h.pageSize} total={h.total} onPage={onPage} busy={q.isFetching} />
        </>
      )}
    </Card>
  );
}

// ── side column ──────────────────────────────────────────────────────────────────────────────────

function WeeklyChart({ d }: { d: VipPointsView }) {
  const max = chartMax(d.weekly);
  const peak = d.weekly.filter((w) => !w.current).reduce((a, b) => (b.points > a.points ? b : a), d.weekly[0]!);
  return (
    <Card variant="default" padding="m" className="gap-3" data-testid="vip-weekly-chart">
      <div className="flex items-center gap-2">
        <h3 className="text-h5">Points by week</h3>
        <DemoBadge size="s" />
      </div>
      <ol className="flex h-36 items-end gap-2" aria-label="Status points per week, oldest first">
        {d.weekly.map((w) => (
          <li key={w.weekStart} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
            <span className="text-[10px] leading-none text-text-tertiary tabular-nums">
              {w.points >= 1000 ? `${(Math.floor(w.points / 100) / 10).toFixed(1)}k` : w.points}
            </span>
            <span
              role="img"
              aria-label={`Week of ${weekAxis(w.weekStart)}: ${fmtPts(w.points)} points${w.current ? ' (running)' : ''}`}
              className={cn('w-full rounded-t-sm', w.current ? 'bg-brand/50' : 'bg-brand')}
              style={{ height: `${Math.max(2, Math.round((w.points * 100) / max))}%`, minHeight: 2 }}
            />
            <span className="text-[10px] leading-none text-text-tertiary">{weekAxis(w.weekStart)}</span>
          </li>
        ))}
      </ol>
      <p className="text-caption text-text-tertiary">
        The week of {weekAxis(d.weekStart)} is still running (lighter bar).
        {peak && peak.points > 0 ? ` Peak: ${fmtPts(peak.points)} pts in the week of ${weekAxis(peak.weekStart)}.` : ''}
      </p>
    </Card>
  );
}

function RollOffCard({ d }: { d: VipPointsView }) {
  const tn = tierName(d.tier);
  const min = tierDef(d.tier).minPoints;
  const held = d.rollOff.tierHeldUntil;
  return (
    <Card variant="default" padding="m" className="gap-3" data-testid="vip-rolloff">
      <h3 className="text-h5">Roll-off schedule</h3>
      {d.rollOff.schedule.length === 0 ? (
        <p className="text-body-s text-text-secondary">
          Nothing rolls off yet: every point you have is less than 365 days old.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {d.rollOff.schedule.map((r) => (
            <li key={r.month} className="flex items-center justify-between gap-3 text-body-s">
              <span className="text-text-secondary">
                {monthShort(r.month)} <span className="text-caption text-text-tertiary">from {dateOnly(r.firstAt)}</span>
              </span>
              <span className="tabular-nums text-text-secondary">−{fmtPts(r.points)} pts</span>
            </li>
          ))}
        </ul>
      )}
      <p className="flex items-start gap-2 text-caption text-text-secondary" data-testid="vip-tier-hold">
        <Info aria-hidden className="mt-0.5 size-3.5 shrink-0 text-text-info" />
        {min === 0
          ? 'Bronze is the starting tier — you cannot drop below it.'
          : held
            ? `With no further play you keep ${tn} until ${dateOnly(held.at)}; after that your status points fall below ${fmtPts(min)}.`
            : `Nothing that rolls off would take you below ${tn} (minimum ${fmtPts(min)}).`}
      </p>
    </Card>
  );
}

function NotCountedCard() {
  return (
    <Card variant="default" padding="m" className="gap-2.5" data-testid="vip-not-counted">
      <h3 className="text-h5">What doesn’t earn points</h3>
      <ul className="flex flex-col gap-2">
        {VIP_EARNING.never.map((s) => (
          <li key={s} className="flex items-start gap-2 text-body-s text-text-secondary">
            <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0 text-icon-muted" />
            {s}
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ── export ───────────────────────────────────────────────────────────────────────────────────────

async function exportHistoryCsv(filter: VipHistoryFilter): Promise<number> {
  const all: VipHistoryItem[] = [];
  for (let page = 1; all.length < EXPORT_MAX_ROWS; page++) {
    const res = await vipApi.points({ filter, page, pageSize: 100 });
    all.push(...res.history.items);
    if (all.length >= res.history.total || res.history.items.length === 0) break;
  }
  const blob = new Blob([historyCsv(all)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `globalpool_vip_points_${filter}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return all.length;
}

// ── page ─────────────────────────────────────────────────────────────────────────────────────────

/** USR-V2 — status points and the points history. */
export function VipPointsPage() {
  const [filter, setFilter] = React.useState<VipHistoryFilter>('all');
  const [page, setPage] = React.useState(1);
  const [exporting, setExporting] = React.useState(false);
  // The KPI / side data come from the first page of the unfiltered view (same query the history card shares).
  const head = useVipPoints('all', 1, PAGE_SIZE);
  const failure = failedQueries(head);
  const d = head.data;
  const changeFilter = (f: VipHistoryFilter) => {
    setFilter(f);
    setPage(1);
  };
  const onExport = async () => {
    setExporting(true);
    try {
      const n = await exportHistoryCsv(filter);
      toast({ type: 'success', title: 'Points history exported', description: `${fmtPts(n)} rows (UTC times).` });
    } catch {
      toast({
        type: 'error',
        title: 'Export failed',
        description: 'We could not export your points history. Check your connection and try again.',
      });
    } finally {
      setExporting(false);
    }
  };
  return (
    <VipFrame
      tab="points"
      title="Status points"
      description="Every point from the last 365 days: where it came from, your running balance and when older points roll off."
      mobileSub={d ? `${fmtPts(d.statusPoints)} pts · rolling 365 days` : undefined}
      actions={
        <Button
          className="max-tablet:min-h-11"
          variant="secondary"
          size="m"
          leadingIcon={<Download aria-hidden />}
          loading={exporting}
          disabled={!d || exporting}
          onClick={() => void onExport()}
          data-testid="vip-export"
        >
          Export CSV
        </Button>
      }
    >
      {failure.failed ? (
        <ErrorState error={failure.error} onRetry={failure.retry} retrying={failure.retrying} what="your VIP points" />
      ) : !d ? (
        <VipSkeleton rows={2} />
      ) : (
        <>
          <BlockedNotice eligibility={d.eligibility} />
          <Kpis d={d} />
          <div className="grid items-start gap-4 laptop:grid-cols-[minmax(0,1fr)_376px]">
            <HistoryCard filter={filter} onFilter={changeFilter} page={page} onPage={setPage} />
            <div className="flex flex-col gap-4">
              <WeeklyChart d={d} />
              <RollOffCard d={d} />
              <NotCountedCard />
            </div>
          </div>
        </>
      )}
    </VipFrame>
  );
}

