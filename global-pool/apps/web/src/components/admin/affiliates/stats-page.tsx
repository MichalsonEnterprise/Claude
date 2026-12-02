'use client';

import { Filter, Globe2, Hash, ShieldOff } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { ChartTwinTable, DataTable, PageSkeleton, Panel, QueryView, type Column } from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { useAffiliateStats, type StatsResponse } from '@/lib/api/admin-growth';
import { cn } from '@/lib/utils';

import { count, dt } from './format';
import { AffiliatesHeader, AffiliateStatusPill, ExportButton, GrowthKpi, PersonCell } from './shared';

const RANGES = [
  { value: '7d', label: '7 d' },
  { value: '30d', label: '30 d' },
  { value: '90d', label: '90 d' },
] as const;

/** Two bars per day (referral clicks, sign-ups) on one count axis; a visually hidden table twin right below carries the exact value of every day. */
export function DailyChart({ daily }: { daily: StatsResponse['daily'] }) {
  const max = Math.max(1, ...daily.flatMap((d) => [d.clicks, d.signups]));
  const W = 720;
  const H = 150;
  const slot = W / Math.max(1, daily.length);
  const bw = Math.max(2, Math.min(10, slot / 2.6));
  const y = (n: number) => H - Math.max(n > 0 ? 2 : 0, (n / max) * (H - 6));
  return (
    <div className="flex flex-col gap-2">
      <svg role="img" aria-label={`Daily referral clicks and sign-ups, ${daily.length} UTC days, highest day ${max}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[170px] w-full">
        {daily.map((d, i) => {
          const x = i * slot + slot / 2;
          return (
            <g key={d.day}>
              <title>{`${d.day}: ${d.clicks} clicks, ${d.signups} sign-ups`}</title>
              <rect x={x - bw - 0.5} y={y(d.clicks)} width={bw} height={H - y(d.clicks)} rx="1.5" className="fill-status-info" />
              <rect x={x + 0.5} y={y(d.signups)} width={bw} height={H - y(d.signups)} rx="1.5" className="fill-brand" />
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-caption text-text-secondary">
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-xs bg-status-info" />Referral clicks</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-xs bg-brand" />Sign-ups</span>
        <span className="text-text-tertiary">Highest day: {max}</span>
      </div>
      <ChartTwinTable
        testId="daily-clicks-table"
        caption="Daily referral clicks and sign-ups — one row per UTC day"
        columns={['Day (UTC)', 'Referral clicks', 'Sign-ups']}
        rows={daily.map((d) => [d.day, d.clicks, d.signups])}
      />
    </div>
  );
}

function Bar({ pct, tone = 'brand' }: { pct: number; tone?: 'brand' | 'info' }) {
  return (
    <div role="presentation" className="h-2.5 w-full overflow-hidden rounded-full bg-surface-raised">
      <div className={cn('h-full rounded-full', tone === 'brand' ? 'bg-brand' : 'bg-status-info')} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
    </div>
  );
}

export function StatsPage() {
  const [range, setRange] = React.useState<'7d' | '30d' | '90d'>('30d');
  const query = useAffiliateStats(range);
  const cols: Column<StatsResponse['top'][number]>[] = [
    { key: 'rank', header: '#', cell: (r) => <span className="text-text-tertiary">{r.rank}</span> },
    { key: 'affiliate', header: 'Affiliate', cell: (r) => <PersonCell handle={r.handle} publicId={r.publicId} sub={`code ${r.code}`} /> },
    { key: 'clicks', header: 'Clicks', align: 'right', hideBelow: 'laptop', cell: (r) => count(r.clicks) },
    { key: 'signups', header: 'Sign-ups', align: 'right', cell: (r) => count(r.signups) },
    { key: 'qualified', header: 'KYC L1', align: 'right', cell: (r) => count(r.qualified) },
    { key: 'conv', header: 'Click → KYC L1', align: 'right', hideBelow: 'laptop', cell: (r) => `${r.conversion}%` },
    { key: 'status', header: 'Status', cell: (r) => <AffiliateStatusPill status={r.status} /> },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AffiliatesHeader
        crumb="Referral statistics"
        title="Referral statistics"
        description={
          <>
            Attribution funnel of referral traffic over the last {query.data?.days ?? 30} days (UTC). Traffic that was blocked or held is listed so nothing is hidden from
            the numbers; what is never recorded is said so.
          </>
        }
        actions={
          <>
            <div role="radiogroup" aria-label="Period" className="inline-flex rounded-md border border-border-default bg-surface-default p-0.5">
              {RANGES.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  role="radio"
                  aria-checked={range === r.value}
                  onClick={() => setRange(r.value)}
                  className={cn(
                    'inline-flex h-10 min-w-12 items-center justify-center rounded-sm px-3 text-label-m outline-none focus-visible:shadow-focus-ring tablet:h-8',
                    range === r.value ? 'bg-brand-tint text-text-primary' : 'text-text-secondary hover:text-text-primary',
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <ExportButton dataset="affiliates" noun="affiliates" />
          </>
        }
      />
      <QueryView query={query} skeleton={<PageSkeleton tiles={4} rows={6} />}>
        {(d) => (
          <>
            <div className="grid grid-cols-2 gap-3 laptop:grid-cols-4">
              <GrowthKpi label={`Referral clicks · ${d.range}`} value={count(Number(d.kpis.clicks.value))} unit="clicks" delta={d.kpis.clicks.deltaPct} versus={`vs previous ${d.range}`} series={d.kpis.clicks.spark} note={d.kpis.clicks.note} />
              <GrowthKpi label={`Sign-ups · ${d.range}`} value={count(Number(d.kpis.signups.value))} unit="accounts" delta={d.kpis.signups.deltaPct} versus={`vs previous ${d.range}`} series={d.kpis.signups.spark} note={d.kpis.signups.note} />
              <GrowthKpi label={`KYC level 1 verified · ${d.range}`} value={count(Number(d.kpis.verified.value))} unit="players" note={d.kpis.verified.note} />
              <GrowthKpi label={`First qualifying entry · ${d.range}`} value={count(Number(d.kpis.firstEntry.value))} unit="players" note={d.kpis.firstEntry.note} />
            </div>

            <div className="grid gap-4 laptop:grid-cols-[1fr_380px]">
              <Panel title="Attribution funnel" icon={Filter} demo description={`Share of sign-ups reaching each step · ${count(d.funnel[0]?.count ?? 0)} referral clicks produced ${count(d.funnel[1]?.count ?? 0)} sign-ups`}>
                <ol className="flex flex-col gap-4">
                  {d.funnel.map((s) => (
                    <li key={s.key} className="flex flex-col gap-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-label-l text-text-primary">{s.label}</span>
                        <span className="flex items-baseline gap-3">
                          {s.key !== 'clicks' ? (
                            <span className="text-caption text-text-tertiary">
                              {s.shareOfSignups}% of sign-ups{s.shareOfPrevious ? ` · ${s.shareOfPrevious}% of previous step` : ''}
                            </span>
                          ) : null}
                          <span className="text-h5 tabular-nums text-text-primary">{count(s.count)}</span>
                        </span>
                      </div>
                      <Bar pct={s.barPct} tone={s.key === 'clicks' ? 'info' : 'brand'} />
                    </li>
                  ))}
                </ol>
                <div className="mt-5 rounded-md border border-border-subtle bg-bg-secondary p-4">
                  <p className="mb-2 flex items-center gap-2 text-label-m text-text-primary">
                    <ShieldOff aria-hidden className="size-4 text-icon-muted" />
                    Excluded from commission, listed so nothing is hidden
                  </p>
                  <ul className="flex flex-col gap-1.5 text-body-s text-text-secondary">
                    <li>{count(d.excluded.voided)} sign-ups voided (self-referral or shared wallet) — they never earn</li>
                    <li>{count(d.excluded.held)} sign-ups held for review (shared address, cluster, duplicate device) — they earn nothing until a person clears them</li>
                    <li className="flex items-start gap-1.5"><Globe2 aria-hidden className="mt-0.5 size-4 shrink-0" />{d.excluded.note}</li>
                  </ul>
                </div>
              </Panel>

              <Panel title="Sign-ups by channel" demo description="Share channel of the invite link (the ?src= value) · bars are scaled to the largest channel">
                {d.channels.length === 0 ? (
                  <EmptyState type="no-data" title="No sign-ups in this period" description="Sign-ups appear here with the channel of the link they came from." />
                ) : (
                  <ul className="flex flex-col gap-3.5">
                    {d.channels.map((c) => (
                      <li key={c.channel} className="flex flex-col gap-1.5">
                        <div className="flex items-baseline justify-between gap-2 text-body-s">
                          <span className="text-text-primary">{c.label}</span>
                          <span className="tabular-nums text-text-secondary">{count(c.count)} · {c.share}%</span>
                        </div>
                        <Bar pct={c.barPct} />
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-4 text-caption text-text-tertiary">Total {count(d.totalSignups)} sign-ups.</p>
              </Panel>
            </div>

            <Panel title="Daily referral clicks and sign-ups" icon={Hash} demo description={`${dt(d.from)} – ${dt(d.to)} · UTC days · one shared count axis`}>
              <DailyChart daily={d.daily} />
            </Panel>

            <Panel title="Top affiliates by sign-ups" demo description="Click → KYC L1 = verified sign-ups ÷ referral clicks of the period" flush>
              <DataTable
                caption="Top affiliates by sign-ups"
                columns={cols}
                rows={d.top}
                rowKey={(r) => r.userId}
                empty={<EmptyState type="no-data" title="No attributed sign-ups yet" description="Affiliates with sign-ups in this period are ranked here." />}
                mobileCard={(r) => (
                  <div className="flex items-center justify-between gap-3">
                    <PersonCell handle={r.handle} publicId={r.publicId} sub={`#${r.rank} · ${count(r.signups)} sign-ups · ${count(r.qualified)} KYC L1`} />
                    <AffiliateStatusPill status={r.status} />
                  </div>
                )}
              />
              <div className="border-t border-border-subtle px-4 py-3 tablet:px-5">
                <Button asChild variant="link" size="s">
                  <Link href="/admin/affiliates">All affiliates →</Link>
                </Button>
              </div>
            </Panel>
          </>
        )}
      </QueryView>
    </div>
  );
}
