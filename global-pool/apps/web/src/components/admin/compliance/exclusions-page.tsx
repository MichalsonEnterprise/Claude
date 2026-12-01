'use client';

/**
 * ADM-C6 · Self-exclusion and cooling-off — READ and EXPORT only. No admin can end, shorten, pause or edit one (there is
 * no endpoint for it); an excluded account reopens only through the player's own flow after the lock period. Records here
 * come from the player's own requests — this build has no national register import and says so.
 */
import type { ExclusionRow, ExclusionView } from '@gp/shared/schemas';
import { Ban, CircleCheck, Download, HeartHandshake, Hourglass, ShieldOff, TimerReset } from 'lucide-react';
import * as React from 'react';

import {
  DataTable,
  FilterChips,
  KpiGrid,
  KpiTile,
  ModuleHeader,
  Pagination,
  PageStack,
  Panel,
  Pill,
  QueryView,
  count,
  dt,
  type Column,
} from '@/components/admin-b/primitives';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import { useExclusions, useExportExclusions } from '@/lib/api/admin-compliance';

import { exclusionTone } from './format';
import { ExportDialog } from './shared';

export const EXCLUSION_VIEW_OPTIONS: { value: ExclusionView; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'ending', label: 'Ending in 7 days' },
  { value: 'reinstatement', label: 'Reinstatement requests' },
  { value: 'ended', label: 'Ended · 90 days' },
];

const breakdown = (m: Record<string, number>, labels: Record<string, string>) =>
  Object.entries(m)
    .map(([k, n]) => `${labels[k] ?? k} ${count(n)}`)
    .join(' · ') || 'None right now';
const DURATION_SHORT: Record<string, string> = {
  '24h': '24 h',
  '7d': '7 d',
  '30d': '30 d',
  '6m': '6 months',
  '1y': '1 year',
  '5y': '5 years',
  permanent: 'permanent',
};

export function ExclusionsPage() {
  const [view, setView] = React.useState<ExclusionView>('active');
  const [q, setQ] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [exportOpen, setExportOpen] = React.useState(false);
  const exporter = useExportExclusions();
  React.useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const data = useExclusions({ view, q: query || undefined, page, pageSize: 20 });
  const cols: Column<ExclusionRow>[] = [
    {
      key: 'player',
      header: 'Player',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="text-body-s-strong">{r.player.handle ? `@${r.player.handle}` : r.player.publicId}</span>
          <span className="font-mono text-mono-s text-text-tertiary">{r.player.publicId}</span>
        </span>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      cell: (r) => (
        <span className="flex flex-col">
          <span>{r.kind === 'cooling_off' ? 'Cooling-off' : 'Self-exclusion'}</span>
          <span className="text-caption text-text-tertiary">{r.durationLabel}</span>
        </span>
      ),
    },
    { key: 'start', header: 'Started (UTC)', hideBelow: 'laptop', cell: (r) => <span className="text-caption text-text-secondary">{dt(r.startsAt)}</span> },
    { key: 'end', header: 'Ends (UTC)', cell: (r) => <span className="text-caption text-text-secondary">{r.endsAt ? dt(r.endsAt) : 'No end date'}</span> },
    { key: 'source', header: 'Source', hideBelow: 'desktop', cell: (r) => <span className="text-caption text-text-tertiary">{r.source}</span> },
    {
      key: 'status',
      header: 'Status',
      className: 'whitespace-normal',
      cell: (r) => (
        <span className="flex flex-col items-start gap-1">
          <Pill tone={exclusionTone(r)}>{r.statusLabel}</Pill>
          {r.reopenAvailableAt ? <span className="text-caption text-text-tertiary">Cool-down ends {dt(r.reopenAvailableAt)} — cannot be shortened</span> : null}
        </span>
      ),
    },
  ];
  return (
    <PageStack>
      <ModuleHeader
        module="Compliance"
        title="Self-exclusion & cooling-off"
        description="Breaks and exclusions the players started themselves. While one is active the player can still sign in and withdraw; play, entries, deposits and promotions stop. Admins can only view and export."
        actions={
          <Button
            size="s"
            variant="secondary"
            leadingIcon={<Download aria-hidden />}
            onClick={() => setExportOpen(true)}
            disabled={data.data ? !data.data.controls.canExport : false}
          >
            Export for regulator
          </Button>
        }
      />
      <QueryView query={data}>
        {(d) => (
          <>
            <ExportDialog
              open={exportOpen}
              onOpenChange={setExportOpen}
              title="Export for the regulator"
              description="A watermarked CSV of the current view: pseudonymous player reference, kind, dates and status. Never names, emails or birth dates."
              canIncludePersonalData={d.controls.canSeePersonalData}
              includeLabel="Include @handles"
              onExport={(v) => exporter.mutateAsync({ ...v, view })}
            />
            <div className="grid gap-5 rounded-lg border border-border-brand bg-brand-tint-subtle p-4 tablet:grid-cols-2 tablet:p-5">
              <div className="flex flex-col gap-2">
                <p className="flex items-center gap-2 text-label-l text-text-primary">
                  <CircleCheck aria-hidden className="size-4.5 text-text-success" /> Admins can
                </p>
                <ul className="flex flex-col gap-1.5 text-body-s text-text-secondary">
                  {d.adminRules.can.map((t) => (
                    <li key={t} className="flex gap-2">
                      <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-border-strong" />
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-col gap-2">
                <p className="flex items-center gap-2 text-label-l text-text-primary">
                  <Ban aria-hidden className="size-4.5 text-text-danger" /> Admins cannot
                </p>
                <ul className="flex flex-col gap-1.5 text-body-s text-text-secondary">
                  {d.adminRules.cannot.map((t) => (
                    <li key={t} className="flex gap-2">
                      <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-border-strong" />
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <KpiGrid>
              <KpiTile label="Active self-exclusions" icon={ShieldOff} value={count(d.kpis.activeSelfExclusions)} unit="players" sub={breakdown(d.kpis.selfExclusionByDuration, DURATION_SHORT)} demo />
              <KpiTile label="Active cooling-off" icon={Hourglass} value={count(d.kpis.activeCoolingOff)} unit="players" sub={`${breakdown(d.kpis.coolingOffByDuration, DURATION_SHORT)} · ends on its date`} demo />
              <KpiTile label="Reinstatement requests" icon={TimerReset} value={count(d.kpis.reinstatementRequests)} unit="requests" sub="Started by the player · 24 h cool-down" demo />
              <KpiTile label="Ending in 7 days" icon={HeartHandshake} value={count(d.kpis.endingIn7d)} unit="records" sub="Nothing reopens automatically after a long exclusion" demo />
            </KpiGrid>
            <Panel flush title="Breaks and exclusions" demo>
              <div className="flex flex-col gap-3 px-4 pb-3 tablet:px-5">
                <SearchInput value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ('')} placeholder="Search @handle or GP- id" aria-label="Search players" />
                <FilterChips
                  label="Exclusion view"
                  value={view}
                  onChange={(v) => {
                    setView(v);
                    setPage(1);
                  }}
                  options={EXCLUSION_VIEW_OPTIONS.map((o) => ({ ...o, count: d.counts[o.value] }))}
                />
              </div>
              <DataTable
                caption="Self-exclusions and cooling-off breaks"
                columns={cols}
                rows={d.items}
                rowKey={(r) => r.id}
                empty={<EmptyState type="no-results" title="Nothing in this view" description="Records appear here when a player starts a break or a self-exclusion." className="py-10" />}
                mobileCard={(r) => (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-body-s-strong">{r.player.handle ? `@${r.player.handle}` : r.player.publicId}</span>
                      <Pill tone={exclusionTone(r)}>{r.statusLabel}</Pill>
                    </div>
                    <p className="text-caption text-text-tertiary">
                      {r.kind === 'cooling_off' ? 'Cooling-off' : 'Self-exclusion'} · {r.durationLabel} · {r.endsAt ? `ends ${dt(r.endsAt)}` : 'no end date'}
                    </p>
                  </div>
                )}
                footer={<Pagination page={d.page} totalPages={Math.max(1, Math.ceil(d.total / d.pageSize))} total={d.total} pageSize={d.pageSize} onPage={setPage} noun="records" demo />}
              />
            </Panel>
            <Alert type="info">{d.sourceNote}</Alert>
          </>
        )}
      </QueryView>
    </PageStack>
  );
}
