'use client';

import { GAME_STATUS_FILTERS } from '@gp/shared/schemas';
import { ArrowRight, Eye, MoreHorizontal, UserCheck } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import {
  DataTable,
  FilterChips,
  KpiTile,
  PageSkeleton,
  Pagination,
  Panel,
  QueryView,
  liveCaption,
  liveState,
  type Column,
} from '@/components/admin-b/primitives';
import { useAdminSession } from '@/components/admin-a/session';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  reviewRequestsHref,
  useCatalogue,
  useRequestList,
  type CatalogueItem,
} from '@/lib/api/admin-games';
import { cn } from '@/lib/utils';

import { ExportButton } from './export-dialog';
import {
  STATE_LABEL,
  clockUtc,
  count,
  edgeText,
  limitsText,
  providerText,
  relativeTime,
} from './format';
import { GameThumb, GamesHeader, GlobalSwitchNotice, OutcomesNote, StatePill } from './shared';

const PAGE_SIZE = 12;

/** What the Config column says for a title: "v14 · in force" (+ its open request), or the published rules. */
export function configCaption(
  item: CatalogueItem,
): { main: string; sub: string | null; tone: 'normal' | 'pending' } | null {
  if (!item.config) return null;
  if (item.config.pending) {
    return {
      main: item.config.label,
      sub: `${item.config.pending.ref} · in approval`,
      tone: 'pending',
    };
  }
  return { main: item.config.label, sub: null, tone: 'normal' };
}

/** What the Status column's caption says (window end / since). */
export function statusCaption(item: CatalogueItem): string | null {
  if (item.status.state === 'maintenance' && item.status.until) {
    return `${item.status.ref ?? 'window'} · until ${clockUtc(item.status.until)}`;
  }
  if (item.status.state === 'paused' && item.status.since)
    return `${item.status.ref ?? ''} · since ${clockUtc(item.status.since)}`.trim();
  if (item.status.pending) return `${item.status.pending} · request open`;
  return null;
}

function RowMenu({ item }: { item: CatalogueItem }) {
  if (!item.engine) {
    return item.state === 'managed_elsewhere' ? (
      <Button asChild variant="ghost" size="s" className="max-tablet:min-h-11">
        <Link href="/admin/pool" aria-label={`${item.name}: open Global Pool Management`}>
          <ArrowRight aria-hidden />
        </Link>
      </Button>
    ) : null;
  }
  const links = [
    { href: `/admin/games/config?game=${item.slug}`, label: 'Configuration' },
    { href: `/admin/games/status#${item.slug}`, label: 'Status' },
    { href: `/admin/games/history?game=${item.slug}`, label: 'History' },
    { href: `/admin/games/pf-logs?game=${item.slug}`, label: 'Provably fair logs' },
  ];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="s"
          className="max-tablet:min-h-11 max-tablet:min-w-11"
          aria-label={`Actions for ${item.name}`}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {links.map((l) => (
          <DropdownMenuItem key={l.href} asChild>
            <Link href={l.href}>{l.label}</Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The sub-line of the "Paused for new bets" tile: the titles paused one by one, and — while the global switch is off — how many
 * more refuse new stakes because of it (fx14, verify3 power#2). Never "None" while the switch holds titles back.
 */
export function pausedSub(k: { pausedTitles: string[]; pausedByGlobalSwitch?: number }): string {
  const own = k.pausedTitles.length ? k.pausedTitles.join(' · ') : null;
  const global = k.pausedByGlobalSwitch ?? 0;
  if (global > 0) {
    const g = `${global} ${global === 1 ? 'title' : 'titles'} paused by the global switch`;
    return own ? `${own} · ${g}` : g;
  }
  return own ?? 'None';
}

/** "the 11 engine titles" once the count is known, "the engine titles" until then — never a dash standing in for a number (verify3 runner#6). */
export const engineTitlesPhrase = (playable: number | null | undefined): string =>
  typeof playable === 'number' ? `the ${playable} engine titles` : 'the engine titles';

export function GamesListPage() {
  // Deciding a change request is `games.configure`; a role that can only read gets a secondary "View" link (verify2 truth#7).
  const { can } = useAdminSession();
  const canDecide = can('games.configure');
  const [q, setQ] = React.useState('');
  const [debounced, setDebounced] = React.useState('');
  const [category, setCategory] = React.useState('all');
  const [status, setStatus] = React.useState('any');
  const [page, setPage] = React.useState(1);
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  React.useEffect(() => setPage(1), [debounced, category, status]);

  const query = useCatalogue({
    page,
    pageSize: PAGE_SIZE,
    q: debounced || undefined,
    category: category === 'all' ? undefined : category,
    status: status === 'any' ? undefined : status,
  });
  const requests = useRequestList();

  const cols: Column<CatalogueItem>[] = [
    {
      key: 'game',
      header: 'Game',
      cell: (r) => (
        <span className="flex items-center gap-3">
          <GameThumb slug={r.slug} name={r.name} />
          <span className="flex min-w-0 flex-col">
            <span className="text-label-l text-text-primary">{r.name}</span>
            <span className="max-w-[250px] truncate text-caption text-text-tertiary">
              {r.categoryLabel} · {r.mechanic}
            </span>
          </span>
        </span>
      ),
    },
    {
      key: 'provider',
      header: 'Provider',
      hideBelow: 'desktop',
      cell: (r) => <span className="text-text-secondary">{providerText(r.provider)}</span>,
    },
    {
      key: 'edge',
      header: 'House edge / RTP',
      align: 'right',
      className: 'whitespace-normal',
      cell: (r) => (
        <span className="flex min-w-[130px] flex-col items-end gap-0.5 text-right">
          <span
            title={r.houseEdge.detail ?? undefined}
            className={cn(r.houseEdge.kind === 'none' && 'text-caption text-text-tertiary')}
          >
            {edgeText(r.houseEdge, r.state)}
          </span>
          {r.houseEdge.kind === 'approx' ? (
            <span className="text-caption text-text-tertiary">approx. · see Configuration</span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'limits',
      header: 'Bet limits (DEMO credits)',
      hideBelow: 'laptop',
      className: 'whitespace-normal',
      cell: (r) => <span className="tabular-nums">{limitsText(r.limits)}</span>,
    },
    {
      key: 'players',
      header: 'Players (24 h)',
      align: 'right',
      hideBelow: 'laptop',
      className: 'whitespace-normal',
      cell: (r) =>
        r.players24h === null ? <span className="text-text-tertiary">—</span> : count(r.players24h),
    },
    {
      key: 'config',
      header: 'Config',
      cell: (r) => {
        const c = configCaption(r);
        if (!c) return <span className="text-text-tertiary">—</span>;
        return (
          <span className="flex flex-col">
            <span className="text-label-m text-text-primary">{c.main}</span>
            {c.sub ? (
              <span
                className={cn(
                  'text-caption',
                  c.tone === 'pending' ? 'text-text-gold' : 'text-text-tertiary',
                )}
              >
                {c.sub}
              </span>
            ) : null}
          </span>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      cell: (r) => (
        <span className="flex flex-col items-start gap-0.5">
          <StatePill
            state={r.state}
            label={r.state === 'paused' ? 'Paused · new bets' : undefined}
          />
          {statusCaption(r) ? (
            <span className="text-caption text-text-tertiary">{statusCaption(r)}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      // `sr-only` is absolutely positioned: without a positioned ancestor it escapes the table's scroll container and
      // widens the whole page. `relative` keeps it inside.
      className: 'relative',
      cell: (r) => <RowMenu item={r} />,
    },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <GamesHeader
        crumb="Games list"
        title="Games"
        description={
          <>
            Live status, published house edge and bet limits for {engineTitlesPhrase(query.data?.kpis.playable)}; other titles are catalogue entries
            without an engine (Global Pool is managed separately). Limits are changed in
            Configuration and need a second approver; house edge, RNG and paytables are the engine’s
            published rules and read-only.
          </>
        }
        actions={
          <>
            <ExportButton dataset="catalogue" label="Export CSV" noun="games list" />
            {/* "Review" is the primary action only for a role that can DECIDE (games.configure); everyone else may look. */}
            <Button asChild variant={canDecide ? 'primary' : 'secondary'} size="m">
              <Link href={reviewRequestsHref(requests.data)}>
                <UserCheck aria-hidden />
                {canDecide ? 'Review change requests' : 'View change requests'}
                {query.data && query.data.kpis.pendingRequests > 0
                  ? ` (${query.data.kpis.pendingRequests})`
                  : ''}
              </Link>
            </Button>
          </>
        }
      />
      <QueryView query={query} skeleton={<PageSkeleton tiles={4} rows={8} />}>
        {(d) => (
          <>
            <GlobalSwitchNotice banner={d.banner} />
            <div className="grid grid-cols-2 gap-3 laptop:grid-cols-4">
              <KpiTile
                label="Titles live"
                demo
                value={
                  <>
                    {d.kpis.live}
                    <span className="ml-1.5 text-body-s text-text-tertiary">
                      {' '}
                      of {d.kpis.titles}
                    </span>
                  </>
                }
                sub={`Accepting new bets · ${d.kpis.catalogueOnly + d.kpis.managedElsewhere} catalogue-only or managed elsewhere`}
              />
              <KpiTile
                label="Paused for new bets"
                demo
                value={
                  <>
                    {d.kpis.paused}
                    <span className="ml-1.5 text-body-s text-text-tertiary">
                      {d.kpis.paused === 1 ? 'title' : 'titles'}
                    </span>
                  </>
                }
                sub={pausedSub(d.kpis)}
              />
              <KpiTile
                label="In maintenance"
                demo
                value={
                  <>
                    {d.kpis.maintenance}
                    <span className="ml-1.5 text-body-s text-text-tertiary">
                      {d.kpis.maintenance === 1 ? 'title' : 'titles'}
                    </span>
                  </>
                }
                sub={
                  d.kpis.maintenanceTitles.length ? d.kpis.maintenanceTitles.join(' · ') : 'None'
                }
              />
              <KpiTile
                label="Change requests"
                demo
                value={
                  <>
                    {d.kpis.pendingRequests}
                    <span className="ml-1.5 text-body-s text-text-tertiary">awaiting approver</span>
                  </>
                }
                sub={d.kpis.pendingRefs.length ? d.kpis.pendingRefs.join(' · ') : 'None open'}
              />
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-3 laptop:flex-row laptop:items-center">
                <div className="laptop:w-[280px]">
                  <SearchInput
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    onClear={() => setQ('')}
                    placeholder="Search game, provider or version"
                    aria-label="Search games by name, provider or version"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <FilterChips
                    label="Category"
                    value={category}
                    onChange={setCategory}
                    options={[
                      { value: 'all', label: 'All', count: d.kpis.titles },
                      ...d.categories.map((c) => ({
                        value: c.key,
                        label: c.label,
                        count: c.count,
                      })),
                    ]}
                  />
                </div>
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger aria-label="Filter by status" className="laptop:w-[170px]">
                    <SelectValue placeholder="Status: Any" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">Status: Any</SelectItem>
                    {GAME_STATUS_FILTERS.map((s) => (
                      <SelectItem key={s} value={s}>
                        {STATE_LABEL[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <Panel
              title="Catalogue · sorted by category"
              demo
              actions={
                <span className="text-caption text-text-tertiary" data-testid="live-caption">
                  {liveCaption(liveState(query), clockUtc(d.generatedAt))}
                </span>
              }
              flush
            >
              <DataTable
                caption="Game catalogue"
                columns={cols}
                rows={d.items}
                rowKey={(r) => r.slug}
                empty={
                  <EmptyState
                    type="no-results"
                    title="No titles match these filters"
                    description="Clear the search or the category and status filters to see the whole catalogue."
                    actions={
                      <Button
                        variant="secondary"
                        size="s"
                        onClick={() => {
                          setQ('');
                          setCategory('all');
                          setStatus('any');
                        }}
                      >
                        Clear filters
                      </Button>
                    }
                  />
                }
                mobileCard={(r) => (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-3">
                        <GameThumb slug={r.slug} name={r.name} />
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-label-l text-text-primary">{r.name}</span>
                          <span className="truncate text-caption text-text-tertiary">
                            {r.categoryLabel} · {r.mechanic}
                          </span>
                        </span>
                      </span>
                      <RowMenu item={r} />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatePill state={r.state} />
                      <span className="text-caption text-text-secondary">
                        {r.engine
                          ? `House edge ${edgeText(r.houseEdge)}`
                          : edgeText(r.houseEdge, r.state)}
                      </span>
                      {r.limits ? (
                        <span className="text-caption tabular-nums text-text-tertiary">
                          {limitsText(r.limits)}
                        </span>
                      ) : null}
                      {r.config ? (
                        <span className="text-caption text-text-tertiary">{r.config.label}</span>
                      ) : null}
                    </div>
                  </div>
                )}
                footer={
                  <Pagination
                    page={d.page}
                    totalPages={d.totalPages}
                    total={d.total}
                    pageSize={d.pageSize}
                    onPage={setPage}
                    noun="titles"
                  />
                }
              />
            </Panel>

            <div className="grid gap-4 laptop:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
              <OutcomesNote linkLabel="Read the fairness policy" href="/provably-fair">
                Results come from committed server seeds plus player client seeds (Originals,
                Table), or Chainlink VRF (Global Pool). No admin role can view an unrevealed seed,
                set a result, pick a winner or edit a payout. Every change in Game Management is
                versioned and written to the immutable audit log.
              </OutcomesNote>
              <Panel
                title="Global Pool is managed separately"
                description="Rules, fees and prize split are fixed in the pool contract."
              >
                <Link
                  href="/admin/pool"
                  className="inline-flex min-h-11 items-center gap-1.5 text-label-m text-text-brand outline-none hover:underline focus-visible:shadow-focus-ring"
                >
                  Open Global Pool Management
                  <ArrowRight aria-hidden className="size-4" />
                </Link>
                <p className="mt-2 flex items-center gap-2 text-caption text-text-tertiary">
                  <Eye aria-hidden className="size-3.5" />
                  <DemoBadge size="xs" />
                  DEMO · testnet only
                </p>
              </Panel>
            </div>
          </>
        )}
      </QueryView>
    </div>
  );
}

export { relativeTime };
