'use client';

import { GAME_STATS_PERIODS, type GameStatsPeriod } from '@gp/shared/schemas';
import { CircleCheck, ShieldCheck, TriangleAlert, Info } from 'lucide-react';
import * as React from 'react';

import { Panel, PageSkeleton, Pill, QueryView, ScrollX } from '@/components/admin-b/primitives';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { useStats, type StatsResponse } from '@/lib/api/admin-games';
import { cn } from '@/lib/utils';

import { Histogram, Sparkline } from './charts';
import { ExportButton } from './export-dialog';
import {
  CHECK_LABEL,
  CHECK_TONE,
  changeText,
  count,
  credits,
  dt,
  percent,
  deviationText,
  pp,
  signedCredits,
} from './format';
import { GameThumb, GamesHeader, OutcomesNote } from './shared';

const PERIOD_LABEL: Record<GameStatsPeriod, string> = { '24h': '24h', '7d': '7d', '30d': '30d' };

export function PeriodSwitch({
  value,
  onChange,
}: {
  value: GameStatsPeriod;
  onChange: (p: GameStatsPeriod) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Period"
      className="inline-flex h-11 overflow-hidden rounded-md border border-border-default bg-surface-default tablet:h-10"
    >
      {GAME_STATS_PERIODS.map((p) => (
        <button
          key={p}
          type="button"
          role="radio"
          aria-checked={p === value}
          onClick={() => onChange(p)}
          className={cn(
            'min-w-14 px-4 text-label-m outline-none focus-visible:shadow-focus-ring',
            p === value
              ? 'bg-brand-tint text-text-primary'
              : 'text-text-secondary hover:text-text-primary',
          )}
        >
          {PERIOD_LABEL[p]}
        </button>
      ))}
    </div>
  );
}

function CheckPill({ state }: { state: StatsResponse['checks'][number]['state'] }) {
  return (
    <Pill
      tone={CHECK_TONE[state]}
      icon={state === 'in_tolerance' ? CircleCheck : state === 'review' ? TriangleAlert : Info}
    >
      {CHECK_LABEL[state]}
    </Pill>
  );
}

function Delta({ value, goodWhenUp = true }: { value: string | null; goodWhenUp?: boolean }) {
  if (value === null)
    return <span className="text-caption text-text-tertiary">no previous period</span>;
  const negative = value.startsWith('-');
  const good = negative ? !goodWhenUp : goodWhenUp;
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-sm px-1.5 py-0.5 text-label-s',
        Number(value) === 0
          ? 'bg-surface-raised text-text-secondary'
          : good
            ? 'bg-status-success-tint text-text-success'
            : 'bg-status-danger-tint text-text-danger',
      )}
    >
      {changeText(value)}
    </span>
  );
}

export function StatsPageView() {
  const [period, setPeriod] = React.useState<GameStatsPeriod>('30d');
  const query = useStats(period);
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <QueryView
        query={query}
        skeleton={
          <>
            <GamesHeader crumb="Statistics" title="Game statistics" />
            <PageSkeleton tiles={4} rows={6} />
          </>
        }
      >
        {(d) => {
          const maxGgr = Math.max(
            ...d.ggrByTitle.items.map((i) => Math.abs(Number(i.ggr))),
            d.ggrByTitle.other ? Math.abs(Number(d.ggrByTitle.other.ggr)) : 0,
            1,
          );
          const noBets = d.totals.bets === 0;
          const publishedDiceEdge = d.perTitle.find((p) => p.slug === 'pool-dice')?.certifiedEdge;
          return (
            <>
              <GamesHeader
                crumb="Statistics"
                title="Game statistics"
                badges={undefined}
                description={`Wagering, gross gaming revenue (GGR) and realised edge per title for ${dt(d.range.from)} – ${dt(d.range.to)}, compared with the published house edge. Statistics are for monitoring and reporting only — they never feed back into odds, seeds or results. Amounts are DEMO credits.`}
                actions={
                  <>
                    <PeriodSwitch value={period} onChange={setPeriod} />
                    <ExportButton
                      dataset="statistics"
                      filters={{ period }}
                      label="Export CSV"
                      noun="statistics"
                    />
                  </>
                }
              />

              <div className="grid grid-cols-2 gap-3 laptop:grid-cols-4">
                <StatTile
                  label={`Wagered · ${period}`}
                  value={credits(d.kpis.wagered.value)}
                  unit="DEMO"
                  delta={<Delta value={d.kpis.wagered.change} />}
                  deltaSuffix={d.kpis.wagered.change === null ? null : undefined}
                  series={d.kpis.wagered.series.map((s) => s.value)}
                  foot="Σ accepted stakes · settled bets"
                />
                <StatTile
                  label={`GGR · ${period}`}
                  value={signedPlain(d.kpis.ggr.value)}
                  unit="DEMO"
                  delta={<Delta value={d.kpis.ggr.change} />}
                  deltaSuffix={d.kpis.ggr.change === null ? null : undefined}
                  series={d.kpis.ggr.series.map((s) => s.value)}
                  foot="Stakes − payouts, settled bets"
                />
                <StatTile
                  label="Realised edge"
                  value={percent(d.kpis.realisedEdge.value)}
                  delta={
                    <span className="inline-flex items-center rounded-sm bg-surface-raised px-1.5 py-0.5 text-label-s text-text-secondary">
                      {pp(d.kpis.realisedEdge.deviationPp)}
                    </span>
                  }
                  deltaSuffix={
                    d.kpis.realisedEdge.certified
                      ? `vs ${percent(d.kpis.realisedEdge.certified)} published`
                      : undefined
                  }
                  foot="GGR ÷ wagered"
                />
                <StatTile
                  label="Players who bet"
                  value={count(d.kpis.players.value)}
                  unit="players"
                  delta={<Delta value={d.kpis.players.change} />}
                  deltaSuffix={d.kpis.players.change === null ? null : 'vs previous period'}
                  foot={`of ${count(d.kpis.players.ofActive)} active accounts`}
                />
              </div>

              {noBets ? (
                <div className="rounded-lg border border-border-subtle bg-surface-default">
                  <EmptyState
                    type="no-data"
                    title={`No settled bets in the last ${period}`}
                    description="Figures appear here as soon as players settle bets. Nothing is estimated or filled in."
                  />
                </div>
              ) : null}

              <div className="grid min-w-0 gap-4 laptop:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
                <Panel
                  title={`GGR by title · ${period}`}
                  description="Sorted by GGR · bar = GGR · caption = wagered (DEMO credits)"
                  demo
                >
                  {d.ggrByTitle.items.length === 0 ? (
                    <p className="text-body-s text-text-secondary">
                      No titles with settled bets in this period.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-4">
                      {d.ggrByTitle.items.map((i) => (
                        <li key={i.slug}>
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-label-l text-text-primary">{i.name}</span>
                            <span className="text-label-l tabular-nums text-text-primary">
                              {signedPlain(i.ggr)}
                            </span>
                          </div>
                          <Bar
                            value={Math.abs(Number(i.ggr))}
                            max={maxGgr}
                            negative={Number(i.ggr) < 0}
                          />
                          <p className="text-caption text-text-tertiary">
                            Wagered {credits(i.wagered)}
                          </p>
                        </li>
                      ))}
                      {d.ggrByTitle.other ? (
                        <li>
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-label-l text-text-primary">
                              Other {d.ggrByTitle.other.count} titles
                            </span>
                            <span className="text-label-l tabular-nums text-text-primary">
                              {signedPlain(d.ggrByTitle.other.ggr)}
                            </span>
                          </div>
                          <Bar
                            value={Math.abs(Number(d.ggrByTitle.other.ggr))}
                            max={maxGgr}
                            negative={Number(d.ggrByTitle.other.ggr) < 0}
                            muted
                          />
                          <p className="text-caption text-text-tertiary">
                            Wagered {credits(d.ggrByTitle.other.wagered)}
                          </p>
                        </li>
                      ) : null}
                    </ul>
                  )}
                </Panel>

                <div className="flex min-w-0 flex-col gap-4">
                  <Panel
                    title="Roll distribution"
                    description={`Pool Dice · last ${count(d.distribution.n)} rolls · 20 bins of 5.00 · results 0.00 – 99.99`}
                    demo
                  >
                    {d.distribution.n === 0 ? (
                      <p className="text-body-s text-text-secondary">No Pool Dice rolls yet.</p>
                    ) : (
                      <div className="flex flex-col gap-3">
                        <p className="flex flex-wrap items-baseline gap-x-3 text-body-s text-text-secondary">
                          <span className="text-h3 text-text-primary tabular-nums">
                            {count(d.distribution.n)}
                          </span>{' '}
                          rolls
                          <span>
                            Min {d.distribution.min} · max {d.distribution.max} per bin — a fair
                            roll is uniform (≈ {d.distribution.expected} per bin)
                          </span>
                        </p>
                        <Histogram
                          bins={d.distribution.histogram}
                          expected={d.distribution.expected}
                          label={`Pool Dice roll distribution: ${d.distribution.n} rolls in 20 bins, expected ${d.distribution.expected} per bin`}
                        />
                        <p className="flex items-start gap-2 text-caption text-text-tertiary">
                          <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
                          <span>
                            Rolls come from the committed server seed, the player’s client seed and
                            a nonce; any revealed roll can be re-derived in Provably fair logs.
                            {publishedDiceEdge
                              ? ` Published house edge ${percent(publishedDiceEdge)} (nominal).`
                              : ''}
                          </span>
                        </p>
                      </div>
                    )}
                  </Panel>
                  <Panel
                    title="Automated fairness checks"
                    description="Computed from stored results on each load · they describe results and never reach the game engine"
                    demo
                  >
                    <ul className="flex flex-col gap-3">
                      {d.checks.map((c) => (
                        <li key={c.key} className="flex items-start gap-3">
                          <CheckPill state={c.state} />
                          <span className="min-w-0">
                            <span className="block text-label-l text-text-primary">{c.label}</span>
                            <span className="block text-caption text-text-tertiary">
                              {c.detail}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Panel>
                </div>
              </div>

              <Panel
                title={`Per-title performance · ${period}`}
                description="Sorted by wagered · realised vs published edge · deviation in percentage points"
                demo
                flush
              >
                <ScrollX label="Per-title performance">
                  <table className="w-full min-w-[860px] border-collapse text-body-s">
                    <caption className="sr-only">Per-title performance</caption>
                    <thead className="bg-bg-secondary/60">
                      <tr className="border-b border-border-subtle text-overline uppercase text-text-tertiary">
                        <th scope="col" className="h-10 px-5 text-left">
                          Title
                        </th>
                        <th scope="col" className="h-10 px-3 text-right">
                          Wagered
                        </th>
                        <th scope="col" className="h-10 px-3 text-right">
                          GGR
                        </th>
                        <th scope="col" className="h-10 px-3 text-right">
                          Published
                        </th>
                        <th scope="col" className="h-10 px-3 text-right">
                          Realised
                        </th>
                        <th scope="col" className="h-10 px-3 text-right">
                          Deviation
                        </th>
                        <th scope="col" className="h-10 px-3 text-right">
                          Bets
                        </th>
                        <th scope="col" className="h-10 px-3 text-left">
                          Trend
                        </th>
                        <th scope="col" className="h-10 px-5 text-left">
                          Check
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.perTitle.map((p) => (
                        <tr key={p.slug} className="border-b border-border-subtle last:border-0">
                          <th scope="row" className="px-5 py-2.5 text-left font-normal">
                            <span className="flex items-center gap-3">
                              <GameThumb slug={p.slug} name={p.name} />
                              <span>
                                <span className="block text-label-l text-text-primary">
                                  {p.name}
                                </span>
                                <span className="block text-caption text-text-tertiary">
                                  {p.category} · {p.mechanic}
                                </span>
                              </span>
                            </span>
                          </th>
                          <td className="px-3 text-right tabular-nums">{credits(p.wagered)}</td>
                          <td className="px-3 text-right tabular-nums">{signedPlain(p.ggr)}</td>
                          <td className="px-3 text-right tabular-nums text-text-secondary">
                            {p.certifiedApprox ? '≈' : ''}
                            {percent(p.certifiedEdge)}
                          </td>
                          <td className="px-3 text-right tabular-nums">
                            {percent(p.realisedEdge)}
                          </td>
                          <td className="px-3 text-right whitespace-nowrap tabular-nums">
                            {deviationText(p.deviationPp, p.check)}
                          </td>
                          <td className="px-3 text-right tabular-nums">{count(p.bets)}</td>
                          <td className="w-[110px] px-3">
                            <Sparkline
                              values={p.trend.map((t) => t.ggr)}
                              tone={Number(p.ggr) < 0 ? 'danger' : p.bets === 0 ? 'muted' : 'brand'}
                              label={`${p.name} GGR trend`}
                            />
                          </td>
                          <td className="px-5">
                            <CheckPill state={p.check} />
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-bg-secondary/60 text-label-l">
                        <th scope="row" className="px-5 py-3 text-left whitespace-nowrap">
                          All {d.perTitle.length} playable titles
                        </th>
                        <td className="px-3 text-right tabular-nums">
                          {credits(d.totals.wagered)}
                        </td>
                        <td className="px-3 text-right tabular-nums">
                          {signedPlain(d.totals.ggr)}
                        </td>
                        <td className="px-3 text-right tabular-nums">
                          {percent(d.totals.certifiedEdge)}
                        </td>
                        <td className="px-3 text-right tabular-nums">
                          {percent(d.totals.realisedEdge)}
                        </td>
                        <td className="px-3 text-right whitespace-nowrap tabular-nums">{pp(d.totals.deviationPp)}</td>
                        <td className="px-3 text-right tabular-nums">{count(d.totals.bets)}</td>
                        <td />
                        <td />
                      </tr>
                    </tbody>
                  </table>
                </ScrollX>
              </Panel>
              <p className="text-caption text-text-tertiary">
                {d.method} Twenty-One is not compared: its realised edge depends on the players'
                decisions. Published edges are the nominal figures of the engine rules; the exact
                edge of Pool Dice, Pinfall and Pool Keno differs slightly (ranges in the Games
                list).
              </p>

              <OutcomesNote linkLabel="Read the monitoring policy" href="/provably-fair">
                These figures describe results that already happened. A deviation is a prompt for
                the compliance team to follow up outside this console (for example an engine audit
                or a seed verification); there is no Compliance queue behind this page. It never
                adjusts odds, seeds, payouts or future results, and no admin can tune a game to hit
                a revenue target.
              </OutcomesNote>
            </>
          );
        }}
      </QueryView>
    </div>
  );
}

function signedPlain(v: string): string {
  return signedCredits(v) === '0.00' ? '0.00' : signedCredits(v).replace(/^\+/, '');
}

function Bar({
  value,
  max,
  negative,
  muted,
}: {
  value: number;
  max: number;
  negative?: boolean;
  muted?: boolean;
}) {
  return (
    <div className="my-1.5 h-2 overflow-hidden rounded-full bg-surface-raised" aria-hidden>
      <div
        className={cn(
          'h-full rounded-full',
          negative ? 'bg-status-danger' : muted ? 'bg-text-tertiary' : 'bg-brand',
        )}
        style={{ width: `${Math.max(2, (value / max) * 100)}%` }}
      />
    </div>
  );
}

function StatTile({
  label,
  value,
  unit,
  delta,
  deltaSuffix,
  series,
  foot,
}: {
  label: string;
  value: string;
  unit?: string;
  delta?: React.ReactNode;
  /** `null` = no suffix (the delta already says there is no previous period). */
  deltaSuffix?: string | null;
  series?: string[];
  foot?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border-subtle bg-surface-default p-4">
      <p className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1 text-label-s text-text-tertiary">
        <span className="min-w-0 max-w-full break-words">{label}</span>
        <DemoBadge size="xs" className="ml-auto shrink-0" />
      </p>
      <p className="flex flex-wrap items-baseline gap-x-1 gap-y-0 text-number-m text-text-primary tabular-nums">
        <span className="min-w-0 break-words">{value}</span>
        {unit ? <span className="text-label-s text-text-tertiary">{unit}</span> : null}
      </p>
      <p className="flex flex-wrap items-center gap-2 text-caption text-text-tertiary">
        {delta}
        {deltaSuffix === null ? null : <span>{deltaSuffix ?? 'vs previous period'}</span>}
      </p>
      {series ? <Sparkline values={series} label={`${label} trend`} /> : null}
      {foot ? <p className="text-caption text-text-tertiary">{foot}</p> : null}
    </div>
  );
}
