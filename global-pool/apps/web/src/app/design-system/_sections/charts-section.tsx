'use client';

import { formatCount } from '@gp/shared/format';
import * as React from 'react';

import { Histogram, Sparkline } from '@/components/admin/games/charts';
import { BarChart, BarChartTable } from '@/components/design-system/charts/bar-chart';
import {
  chartCount,
  chartDelta,
  chartMoney,
  denseAggregate,
  foldSeries,
  seriesTokenFor,
  sharePercent,
  stackTotal,
  sumMoney,
} from '@/components/design-system/charts/chart-data';
import {
  ChartCard,
  ChartLegend,
  ChartStateFrame,
  ChartTooltip,
  DeltaChip,
  type ChartViewState,
} from '@/components/design-system/charts/chart-parts';
import {
  CANCELLED_ROUND,
  CRASH_CASHOUTS,
  DEPOSITS_BY_NETWORK,
  DEPOSITS_TOTAL,
  DEPOSIT_SERIES,
  DICE_BINS,
  DICE_STATS,
  FEES_COUNTS,
  FEES_PER_ROUND,
  FEES_TOTAL,
  LAST_50_SPINS,
  MULTI_TOOLTIP_DAY,
  NETWORK_TOTALS,
  POOL_DELTA,
  POOL_POINTS,
  PRIZE_SPLIT,
  poolOf,
  SPARK,
} from '@/components/design-system/charts/demo-data';
import { MultiplierChart } from '@/components/design-system/charts/multiplier-chart';
import {
  DonutChart,
  Gauge,
  HeatStrip,
  ProgressRing,
  RoundTimeline,
  type TimelineStatus,
} from '@/components/design-system/charts/ring-charts';
import { PoolBalanceChart } from '@/components/home/pool-chart';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { SwitchField } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

import { DsSection, Specimen } from './ds';
import { DEFERRED_SECTIONS } from './section-meta';

/**
 * CMP-11 Charts (Figma 25:17228). Each Chart/* component with its variants, composed ONLY from the chart components
 * (existing: PoolBalanceChart, Sparkline, Histogram; new in components/design-system/charts: Bar, Donut, Gauge, Progress
 * Ring, Heat Strip, Multiplier chart, Timeline, Legend, Tooltip). All values are DEMO.
 */

const DEPOSIT_ORDER = ['BNB Chain', 'Arbitrum', 'Ethereum', 'Polygon', 'Solana'];
const DEPOSIT_LEGEND = DEPOSIT_SERIES.map((s) => ({ key: s.key, label: s.label, token: s.token }));

function LineAreaSpecimens() {
  const [state, setState] = React.useState<ChartViewState>('default');
  const states: ChartViewState[] = ['default', 'refetch', 'loading', 'empty', 'error'];
  return (
    <div className="flex flex-col gap-3">
      <div
        role="group"
        aria-label="Chart state"
        className="flex flex-wrap gap-1 rounded-md border border-border-subtle bg-bg-secondary p-1 w-fit"
      >
        {states.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={state === s}
            onClick={() => setState(s)}
            className={cn(
              'h-8 min-w-11 rounded-sm px-3 text-label-m capitalize text-text-secondary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-border-focus max-tablet:min-h-11',
              state === s && 'bg-surface-raised text-text-primary shadow-elevation-1',
            )}
          >
            {s === 'refetch' ? 'Updating' : s}
          </button>
        ))}
      </div>
      <ChartCard
        title="Pool balance"
        subtitle="Closing pool per daily round · 14 – 27 Nov 2026 · USDT"
        headline={
          state === 'default' || state === 'refetch'
            ? { value: '186,400.00', unit: 'USDT', delta: chartDelta(POOL_DELTA, '#1,247') }
            : undefined
        }
        footnote="Keyboard: Tab focuses the chart, ← / → read each round, Esc closes. The cancelled round #1,245 is annotated, never shown as zero. No Live badge here: this series is static DEMO data (the badge is for a real-time series)."
      >
        <ChartStateFrame
          state={state}
          height={260}
          emptyTitle="No settled rounds in this range"
          emptyBody="Rounds appear here once they close. Round #1,248 closes 27 Nov, 20:00 UTC."
          errorWhat="the pool history"
          onRetry={() => setState('default')}
        >
          <PoolBalanceChart points={POOL_POINTS} minPool="50000.00" />
        </ChartStateFrame>
      </ChartCard>
    </div>
  );
}

function BarSpecimens() {
  const [hidden, setHidden] = React.useState<string[]>([]);
  const [hover, setHover] = React.useState<string | null>(null);
  const [pattern, setPattern] = React.useState(false);
  const toggle = (k: string) =>
    setHidden((h) => (h.includes(k) ? h.filter((x) => x !== k) : [...h, k]));
  const fees = [{ key: 'fees', label: 'Platform fees', token: 'chart-series-1' }];
  return (
    <div className="grid gap-4 laptop:grid-cols-2">
      <ChartCard
        title="Platform fees per round"
        subtitle="0.05 USDT per qualifying entry · 14 – 27 Nov 2026 · USDT"
        headline={{
          value: chartMoney(FEES_TOTAL, '').trim(),
          unit: 'USDT',
          note: `${FEES_COUNTS.settled} settled rounds + #${formatCount(CANCELLED_ROUND.number)} cancelled (stakes refunded, fee kept) + #1,248 accruing · fees are never part of the pool`,
        }}
        legend={
          <ChartLegend
            label="Fees legend"
            items={[
              {
                key: 'settled',
                label: 'Settled or cancelled round — fee collected',
                token: 'chart-series-1',
              },
              { key: 'accruing', label: 'Accruing — round #1,248 open', token: 'chart-series-4' },
            ]}
          />
        }
        table={
          <BarChartTable data={FEES_PER_ROUND} series={fees} caption="Platform fees per round" />
        }
      >
        <BarChart
          data={FEES_PER_ROUND}
          series={fees}
          ariaLabel="Platform fees per round, 14 to 27 November"
          xLabelEvery={2}
        />
      </ChartCard>

      <ChartCard
        title="Deposits by network"
        subtitle="Credited deposits per day · 14 – 27 Nov 2026 (today to 18:42 UTC) · USDT"
        headline={{
          value: chartMoney(DEPOSITS_TOTAL, '').trim(),
          unit: 'USDT',
          delta: chartDelta('3.1', 'previous 14 days'),
        }}
        legend={
          <ChartLegend
            items={DEPOSIT_LEGEND}
            hidden={hidden}
            onToggle={toggle}
            onHover={setHover}
            label="Deposits legend — toggle a network"
          />
        }
        table={
          <BarChartTable
            data={DEPOSITS_BY_NETWORK}
            series={DEPOSIT_SERIES}
            mode="stacked"
            caption="Deposits by network"
          />
        }
        footnote={
          <>
            Order is fixed (BNB Chain → Arbitrum → Ethereum), Polygon + Solana fold into “Other”;
            hiding a network never repaints the others.
          </>
        }
      >
        <div className="mb-2 flex justify-end">
          <SwitchField
            label="Patterns"
            checked={pattern}
            onCheckedChange={setPattern}
            className="py-0"
          />
        </div>
        <BarChart
          data={DEPOSITS_BY_NETWORK}
          series={DEPOSIT_SERIES}
          mode="stacked"
          pattern={pattern}
          hiddenSeries={hidden}
          highlightSeries={hover}
          ariaLabel="Deposits by network per day, 14 to 27 November"
          height={260}
        />
      </ChartCard>
    </div>
  );
}

function SparkRow({
  name,
  sub,
  values,
  tone,
  delta,
  players,
}: {
  name: string;
  sub: string;
  values: readonly string[];
  tone: 'brand' | 'danger' | 'muted';
  delta: ReturnType<typeof chartDelta>;
  players: string;
}) {
  return (
    <li className="flex items-center gap-3 border-t border-border-subtle py-3 first:border-0">
      <div className="min-w-0 flex-1">
        <p className="text-label-m">{name}</p>
        <p className="text-caption text-text-tertiary">{sub}</p>
      </div>
      <div className="w-[120px] shrink-0">
        <Sparkline
          values={values}
          tone={tone}
          label={`${name} players, last 60 minutes`}
          className="h-9"
        />
      </div>
      <div className="w-16 text-right">
        <p className="text-number-s">{players}</p>
        <p className="text-caption text-text-tertiary">players</p>
      </div>
      <DeltaChip delta={delta} className="hidden tablet:inline-flex" />
    </li>
  );
}

/** Caption of the Cancelled timeline: every number is read from the shared DEMO round #1,245 (the fees chart prints the same ones). */
export function CancelledRoundNote() {
  const usdt = (v: string) => chartMoney(v, '').trim();
  const entries = chartCount(CANCELLED_ROUND.entries, 'entries');
  return (
    <p className="mt-3 text-caption text-text-tertiary" data-testid="cancelled-note">
      {`Cancelled ≠ zero: round #${formatCount(CANCELLED_ROUND.number)} had ${formatCount(CANCELLED_ROUND.participants)} of the ${formatCount(CANCELLED_ROUND.minParticipants)} players it needed (${usdt(CANCELLED_ROUND.stakes)} of ${usdt(CANCELLED_ROUND.minPool)} USDT, ${entries}). The stakes are refunded (300.00 USDT owed to @nova.k); the platform fee (${usdt(CANCELLED_ROUND.feeKept)} USDT, ${entries} × 0.05) is not refunded.`}
    </p>
  );
}

export function ChartsBody() {
  const [timeline, setTimeline] = React.useState<TimelineStatus>('settled');
  const prizeSum = '186400.00';
  // the same per-network totals the stacked chart sums (Polygon + Solana fold into "Other" = the chart's own Other series)
  const folded = foldSeries(
    NETWORK_TOTALS.map((n) => ({ key: n.key, value: n.value })),
    DEPOSIT_ORDER,
  );
  const foldedTotal = sumMoney(folded.rows.map((r) => r.value));
  return (
    <>
      <div className="flex items-center gap-2">
        <DemoBadge size="m" />
        <span className="text-body-s text-text-secondary">
          DEMO data — 14 – 27 Nov 2026, one daily round (#1,235 … #1,248).
        </span>
      </div>

      <Specimen
        label="Chart/Line-Area — Default · Updating · Loading · Empty · Error (the real PoolBalanceChart)"
        bodyClassName="block"
      >
        <LineAreaSpecimens />
      </Specimen>

      <Specimen
        label="Chart/Bar — Vertical (fees per round) and Stacked (deposits by network, legend toggles, Pattern, table view)"
        bodyClassName="block"
      >
        <BarSpecimens />
      </Specimen>

      <Specimen
        label="Chart/Donut — Default · Hover (hover or focus a prize; the ring centre swaps)"
        bodyClassName="block"
      >
        <div className="grid gap-4 laptop:grid-cols-2">
          <ChartCard
            title="Prize distribution"
            subtitle="Round #1,248 · if the pool closes at 186,400.00 USDT · fixed by contract"
            footnote="In the product the shares are fixed in the round rules when the round opens and no admin can change them. Platform fees (932.00 USDT) are not part of the pool. The amounts follow the pool until close (20:00 UTC); on this page they are fixed DEMO values."
          >
            <DonutChart
              parts={PRIZE_SPLIT.map((p) => ({ ...p }))}
              totalLabel="Prize distribution"
              centreCaption="pool · #1,248"
              ariaLabel={`Prize distribution of the ${chartMoney(prizeSum)} pool: 1st 50 %, 2nd 20 %, 3rd 10 %, runners-up 20 %`}
            />
          </ChartCard>
          <ChartCard
            title="Fold the tail"
            subtitle="Deposits, 14 days · slots 1 → 3 keep their hue, the 4th+ category folds into Other"
            demo
          >
            <div
              role="img"
              aria-label={`Share of ${chartMoney(foldedTotal)} by network: ${folded.rows.map((r) => `${r.key} ${sharePercent(r.value, foldedTotal)}`).join(', ')}`}
              className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full"
              data-testid="fold-share-bar"
            >
              {folded.rows.map((r) => (
                <span
                  key={r.key}
                  className="h-full"
                  style={{
                    flexGrow: Number(
                      r.value,
                    ) /* number-ok: flex weight (geometry), the printed values stay decimal strings */,
                    backgroundColor: `var(--gp-${seriesTokenFor(r.key, DEPOSIT_ORDER)})`,
                  }}
                />
              ))}
            </div>
            <ChartLegend
              layout="vertical"
              label="Folded legend"
              items={folded.rows.map((r) => ({
                key: r.key,
                label: `${r.key === 'Other' ? (folded.otherLabel ?? 'Other') : r.key} · ${sharePercent(r.value, foldedTotal)}`,
                token: seriesTokenFor(r.key, DEPOSIT_ORDER),
                value: denseAggregate(r.value),
              }))}
            />
            <p className="text-caption text-text-tertiary">
              Same 14 days and the same totals as the stacked chart above ({chartMoney(foldedTotal)}{' '}
              in all).
            </p>
          </ChartCard>
        </div>
      </Specimen>

      <Specimen
        label="Chart/Sparkline — Trend Up · Down · Neutral × Size M 120×36 · S 80×24 (always a signed delta + icon beside it)"
        bodyClassName="block"
      >
        <div className="grid gap-4 laptop:grid-cols-2">
          <ChartCard
            title="Players now"
            subtitle="Originals · DEMO player counts · trend over the last 60 min"
          >
            <ul>
              <SparkRow
                name="Orbit Rush"
                sub="Crash · 1.00% edge"
                values={SPARK.up}
                tone="brand"
                delta={chartDelta('12.4', '1 h')}
                players="1,062"
              />
              <SparkRow
                name="Pool Dice"
                sub="Dice · 1.00% edge"
                values={SPARK.down}
                tone="danger"
                delta={chartDelta('-8.3', '1 h')}
                players="66"
              />
              <SparkRow
                name="Fortune Ring"
                sub="Wheel · 1.00% edge"
                values={SPARK.flat}
                tone="muted"
                delta={chartDelta('0', '1 h')}
                players="34"
              />
            </ul>
          </ChartCard>
          <ChartCard title="Sizes" subtitle="M 120×36 and S 80×24 — no axes, one end dot" demo>
            <div className="flex flex-wrap items-center gap-6">
              {(['brand', 'danger', 'muted'] as const).map((tone) => (
                <div key={tone} className="flex items-center gap-3">
                  <div className="w-[120px]">
                    <Sparkline
                      values={
                        tone === 'brand' ? SPARK.up : tone === 'danger' ? SPARK.down : SPARK.flat
                      }
                      tone={tone}
                      label={`${tone} trend, medium`}
                      className="h-9"
                    />
                  </div>
                  <div className="w-20">
                    <Sparkline
                      values={
                        tone === 'brand' ? SPARK.up : tone === 'danger' ? SPARK.down : SPARK.flat
                      }
                      tone={tone}
                      label={`${tone} trend, small`}
                      className="h-6"
                    />
                  </div>
                </div>
              ))}
            </div>
          </ChartCard>
        </div>
      </Specimen>

      <Specimen
        label="Chart/Multiplier Curve — Running · Cashed out · Crashed (Orbit Rush, the game’s own m(t))"
        bodyClassName="block"
      >
        <div className="grid gap-4 laptop:grid-cols-2">
          <ChartCard title="Multiplier curve" subtitle="Orbit Rush · round #88,214 · running" demo>
            <MultiplierChart state="running" headMultiplier="2.47" />
          </ChartCard>
          <ChartCard
            title="Multiplier curve"
            subtitle="Orbit Rush · round #88,214 · you cashed out"
            demo
          >
            <MultiplierChart
              state="cashed-out"
              headMultiplier="2.47"
              cashOuts={[CRASH_CASHOUTS[0]]}
            />
          </ChartCard>
          <ChartCard
            title="Multiplier curve"
            subtitle="Orbit Rush · round #88,214 · crashed"
            demo
            className="laptop:col-span-2"
          >
            <MultiplierChart state="crashed" crashPoint="4.12" cashOuts={CRASH_CASHOUTS} />
          </ChartCard>
        </div>
      </Specimen>

      <Specimen
        label="Chart/Heat Strip — Strip · Grid (Pool Roulette, last 50 spins; independence footnote mandatory)"
        bodyClassName="block"
      >
        <div className="grid gap-4 laptop:grid-cols-2">
          <ChartCard
            title="Last 50 results"
            subtitle="Pool Roulette (European, single zero) · newest first · spins #88,141 – #88,190"
          >
            <HeatStrip
              spins={LAST_50_SPINS}
              layout="strip"
              ariaLabel="Last 50 roulette results, newest first"
            />
          </ChartCard>
          <ChartCard title="Last 50 results — grid" subtitle="Same data, 10 per row">
            <HeatStrip
              spins={LAST_50_SPINS}
              layout="grid"
              ariaLabel="Last 50 roulette results as a grid, newest first"
            />
          </ChartCard>
        </div>
      </Specimen>

      <Specimen
        label="Chart/Histogram — Default (the real Histogram; 20 bins, expected 50 per bin, counts add up to the 1,000 rolls)"
        bodyClassName="block"
      >
        <ChartCard
          title="Roll distribution"
          subtitle={`Pool Dice · last ${formatCount(DICE_STATS.rolls)} rolls · ${DICE_BINS.length} bins of 5.00 · results 0.00 – 99.99`}
          headline={{
            value: formatCount(DICE_STATS.rolls),
            unit: 'rolls',
            note: `Min ${DICE_STATS.min} · max ${DICE_STATS.max} per bin — a fair roll is uniform (≈ ${DICE_STATS.expected} per bin)`,
          }}
          footnote="Every roll is generated from a committed server seed + your client seed + nonce — verify any roll in Provably fair. House edge 1.00%; roll over 50.50 pays 2.0000×. You can lose your stake."
        >
          <Histogram
            bins={DICE_BINS}
            expected={DICE_STATS.expected}
            label={`Pool Dice roll distribution, last ${DICE_STATS.total} rolls in ${DICE_BINS.length} bins`}
          />
        </ChartCard>
      </Specimen>

      <Specimen
        label="Chart/Gauge — Operational · Degraded · Outage (zoomed 98 – 100 % scale, SLO tick, icon + label)"
        bodyClassName="block"
      >
        <div className="grid gap-4 tablet:grid-cols-3">
          <ChartCard title="System health" subtitle="Uptime · last 30 days · SLO 99.90%">
            <Gauge
              value="99.97"
              status="operational"
              caption="0 incidents in 30 days · all networks operational"
            />
          </ChartCard>
          <ChartCard title="System health" subtitle="Uptime · last 30 days · SLO 99.90%">
            <Gauge
              value="99.62"
              status="degraded"
              caption="Below SLO · see the status page for open incidents"
            />
          </ChartCard>
          <ChartCard title="System health" subtitle="Uptime · last 30 days · SLO 99.90%">
            <Gauge
              value="98.40"
              status="outage"
              caption="Outage in the last 30 days · see the status page"
            />
          </ChartCard>
        </div>
        <ChartCard
          title="Scale positions"
          subtitle="Geometry check · the same gauge on a 0 – 100 scale at 20 · 60 · 81 · 99.97 — the value arc always stays on its track"
          className="mt-4"
        >
          <ul
            className="grid grid-cols-1 gap-4 tablet:grid-cols-2 laptop:grid-cols-4"
            data-testid="gauge-scale-positions"
          >
            {(
              [
                ['20.00', 'outage'],
                ['60.00', 'degraded'],
                ['81.00', 'degraded'],
                ['99.97', 'operational'],
              ] as const
            ).map(([v, status]) => (
              <li key={v} className="flex justify-center">
                <Gauge
                  value={v}
                  status={status}
                  min="0"
                  max="100"
                  slo="99.90"
                  className="max-w-[220px]"
                />
              </li>
            ))}
          </ul>
        </ChartCard>
      </Specimen>

      <Specimen
        label="Chart/Progress Ring — Type VIP · KYC × Value 25 · 50 · 75 · 100 (label + exact figures always beside it)"
        bodyClassName="block"
      >
        <div className="grid gap-4 laptop:grid-cols-2">
          {(['kyc', 'vip'] as const).map((type) => (
            <ChartCard
              key={type}
              title={type === 'kyc' ? 'KYC progress' : 'VIP progress'}
              subtitle={
                type === 'kyc'
                  ? 'Level 3 — enhanced (optional) · 2 of 4 steps'
                  : 'DEMO points toward the next tier · no cash value'
              }
            >
              <ul className="grid grid-cols-2 gap-4 tablet:grid-cols-4">
                {[25, 50, 75, 100].map((v) => (
                  <li key={v} className="flex flex-col items-center gap-2 text-center">
                    <ProgressRing
                      percent={v}
                      type={type}
                      label={`${type === 'kyc' ? 'KYC' : 'VIP'} progress ${v} percent`}
                    />
                    <p className="text-label-s text-text-primary">
                      {v === 100 ? 'Complete' : `${v}% done`}
                    </p>
                    <p className="text-caption text-text-tertiary">
                      {type === 'kyc'
                        ? `${v / 25} of 4 steps`
                        : `${chartCount(v * 200)} / ${chartCount(20000, 'pts')}`}
                    </p>
                  </li>
                ))}
              </ul>
            </ChartCard>
          ))}
        </div>
      </Specimen>

      <Specimen
        label="Chart/Timeline — Open · Drawing · Settled · Cancelled (Global Pool round #1,248; the cancelled example is #1,245)"
        bodyClassName="block"
      >
        <ChartCard
          title="Round lifecycle"
          subtitle="Round #1,248 · Chainlink VRF on Arbitrum · 27 Nov 2026"
          footnote="DEMO round: the request id and the settlement are placeholder values, not a transaction you can look up. In the product the draw is requested from the round contract on Arbitrum Sepolia (testnet) and its proof is on the round’s verify page."
        >
          <div
            role="group"
            aria-label="Timeline status"
            className="mb-4 flex w-fit flex-wrap gap-1 rounded-md border border-border-subtle bg-bg-secondary p-1"
          >
            {(['open', 'drawing', 'settled', 'cancelled'] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={timeline === s}
                onClick={() => setTimeline(s)}
                className={cn(
                  'h-8 min-w-11 rounded-sm px-3 text-label-m capitalize text-text-secondary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-border-focus max-tablet:min-h-11',
                  timeline === s && 'bg-surface-raised text-text-primary shadow-elevation-1',
                )}
              >
                {s}
              </button>
            ))}
          </div>
          <RoundTimeline
            status={timeline}
            cancelledAt="20:00:00 UTC"
            cancelledNote={`${formatCount(CANCELLED_ROUND.participants)} / ${formatCount(CANCELLED_ROUND.minParticipants)} players · stakes refunded`}
          />
          {timeline === 'cancelled' && <CancelledRoundNote />}
        </ChartCard>
      </Specimen>

      <Specimen
        label="Chart/Tooltip — Single · Delta · Multi · Bin (Badge/DEMO XS in the header; same content on hover and keyboard focus)"
        bodyClassName="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-4 items-start"
      >
        <ChartTooltip
          type="single"
          header="23 Nov 2026 · Round #1,244"
          rows={[
            {
              key: 'pool',
              name: 'Closing pool',
              value: chartMoney(poolOf(1244), 'USDT'),
              token: 'chart-series-1',
            },
          ]}
        />
        <ChartTooltip
          type="delta"
          header="27 Nov 2026 · Round #1,248"
          rows={[
            {
              key: 'pool',
              name: 'Pool (DEMO)',
              value: chartMoney(poolOf(1248), 'USDT'),
              token: 'chart-series-1',
            },
          ]}
          delta={chartDelta(POOL_DELTA, '#1,247')}
        />
        <ChartTooltip
          type="multi"
          header={MULTI_TOOLTIP_DAY.header}
          rows={DEPOSIT_SERIES.map((s) => ({
            key: s.key,
            name: s.label.split(' — ')[0]!,
            value: denseAggregate(MULTI_TOOLTIP_DAY.parts.find((p) => p.key === s.key)!.value),
            token: s.token,
            shape: 'rect' as const,
          }))}
          total={{ name: 'Total', value: denseAggregate(stackTotal(MULTI_TOOLTIP_DAY.parts)) }}
        />
        <ChartTooltip
          type="bin"
          header={DICE_STATS.tooltip.header}
          rows={[
            {
              key: 'bin',
              name: 'Rolls in bin',
              value: DICE_STATS.tooltip.value,
              token: 'chart-series-1',
              shape: 'rect',
            },
          ]}
        />
      </Specimen>

      <Specimen
        label="Chart/Legend — Horizontal · Vertical · Item states Default · Hover · Focus · Off (Key Line · Rect · Dot)"
        bodyClassName="grid gap-6 laptop:grid-cols-2 items-start"
      >
        <div className="flex flex-col gap-4">
          <ChartLegend items={DEPOSIT_LEGEND} label="Horizontal legend (deposits by network)" />
          <ChartLegend
            items={[
              { key: 'l', label: 'Line key', token: 'chart-series-1', shape: 'line' },
              { key: 'r', label: 'Rect key', token: 'chart-series-2', shape: 'rect' },
              { key: 'd', label: 'Dot key', token: 'chart-series-3', shape: 'dot' },
            ]}
            label="Key shapes"
            onToggle={() => undefined}
          />
          <ChartLegend
            items={DEPOSIT_LEGEND}
            hidden={['arbitrum']}
            label="Item Off state (struck through)"
            onToggle={() => undefined}
          />
        </div>
        <ChartLegend
          layout="vertical"
          label="Vertical legend with values (prize distribution)"
          items={PRIZE_SPLIT.map((p) => ({
            key: p.key,
            label: p.label,
            token: p.token,
            value: chartMoney(p.value, '').trim(),
          }))}
          className="max-w-[300px]"
        />
      </Specimen>

      <div className="flex flex-wrap items-center gap-3 text-caption text-text-tertiary">
        <Button size="s" variant="ghost" asChild>
          <a href="#dataviz">Style guide (DS-08)</a>
        </Button>
        Charts are DEMO until they bind to live data; the pool chart on the homepage and the games
        statistics pages use the same components.
      </div>
    </>
  );
}

/** The section as the catalogue shows it: the heading (server-rendered anchor) + the body. */
export function ChartsSection() {
  return (
    <DsSection {...DEFERRED_SECTIONS['charts']}>
      <ChartsBody />
    </DsSection>
  );
}
