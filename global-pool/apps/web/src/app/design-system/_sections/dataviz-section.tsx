import { CircleCheck, CircleX, Eye, Layers, Scale, SlidersHorizontal } from 'lucide-react';
import type * as React from 'react';

import {
  FREE_SERIES,
  MISSING,
  PRIZE_RAMP,
  SERIES_SLOTS,
  axisDate,
  axisTick,
  chartCount,
  chartDelta,
  chartMoney,
  chartMultiplier,
  chartProbability,
  chartSeconds,
  cssVar,
  denseAggregate,
  sharePercent,
  tokenHex,
} from '@/components/design-system/charts/chart-data';
import { DemoBadge } from '@/components/ui/demo-badge';
import { StatusBadge } from '@/components/ui/badge';
import { CANCELLED_ROUND_LABEL } from '@/lib/copy/rounds';
import { cn } from '@/lib/utils';

import { regionAttrs } from '@/components/design-system/scroll-box';
import { DsSection } from './ds';

/**
 * DS-08 Data-viz style guide (Figma 32:22899): principles, the validated categorical palette, other colour roles,
 * anatomy, mark specs, do / don't, number formatting, accessibility and the DEMO rule. The specimens of the charts
 * themselves live in the CMP-11 section; this one is the guide behind them. Every example string below is produced by
 * the formatting functions the charts use (chart-data.ts), so the table cannot drift from the code.
 */

const PRINCIPLES: { icon: React.ElementType; title: string; body: string }[] = [
  {
    icon: Layers,
    title: 'Form first, colour last',
    body: 'Pick the chart from the data’s job: trend → line/area, comparison → bars, part-to-whole (≤ 4 parts) → donut or segmented bar, value vs target → gauge, completion → ring, ordered events → timeline. One number? A stat tile, not a chart.',
  },
  {
    icon: Scale,
    title: 'One axis, honest scales',
    body: 'Never two y-scales on one plot — use two charts or index to a common base. Bars start at zero. A zoomed scale (gauge 98 – 100 %) is labelled at both ends. Reference lines only for real values (min pool 50,000).',
  },
  {
    icon: SlidersHorizontal,
    title: 'Quiet chrome, thin marks',
    body: '1px solid chart/grid, Caption text/tertiary ticks, 2px lines, ≤ 24px bars with a 4px data end, 2px surface gaps instead of outlines. The data is the only loud thing on the card.',
  },
  {
    icon: Eye,
    title: 'Never colour alone',
    body: 'Legend for ≥ 2 series, selective direct labels, icon + text for every status, numbers printed in cells, 45° / 135° patterns on request and a table view behind every chart.',
  },
];

const VALIDATOR: { verdict: 'PASS' | 'FAIL' | 'ACCEPTED'; title: string; body: string }[] = [
  {
    verdict: 'PASS',
    title: 'Slots 1 → 3 (mint, sky, gold) in this order — PASS except the accepted lightness band',
    body: 'CVD separation worst adjacent ΔE 19.6 (deutan) · normal-vision floor 21.3 · chroma ≥ 0.10 · contrast ≥ 3:1 on surface/default. validate_palette.js’s overall verdict on these three slots is FAILED only because of the dark lightness band (next row, accepted).',
  },
  {
    verdict: 'FAIL',
    title: 'All five brand tokens as free categories',
    body: 'brand/primary ↔ brand/secondary ΔE 6.0 (normal vision) · brand/primary ↔ accent/gold ΔE 2.1 (protan) · status/success ↔ brand/secondary ΔE 11.8. → Slots 4 and 5 are role-restricted (table above).',
  },
  {
    verdict: 'ACCEPTED',
    title: 'Lightness band (dark 0.48 – 0.70)',
    body: 'Brand hues sit above the band (L 0.72 – 0.86: neon on charcoal). Accepted brand decision (decision 25 in design/figma-build/decisions.md), mitigated by ≥ 3:1 contrast, 2px surface gaps and labels.',
  },
  {
    verdict: 'PASS',
    title: 'Ordinal prize ramp chart/prize-1 → 4',
    body: 'gold/200 → accent/gold → accent/gold-strong → gold/600: monotone lightness, every step ΔL ≥ 0.06 (measured 0.084 – 0.095), single hue, lowest contrast on surface/default (gold/600) 4.3:1.',
  },
];

const SEQUENTIAL = ['mint-800', 'mint-700', 'mint-600', 'mint-500', 'mint-300'] as const;
const DIVERGING = ['sky-400', 'sky-500', 'ink-400', 'gold-500', 'gold-600'] as const;

const STRUCTURE: { token: string; css: string; note: string }[] = [
  { token: 'chart/grid', css: 'chart-grid', note: '1px solid gridline (→ border/subtle)' },
  { token: 'chart/baseline', css: 'chart-baseline', note: 'Zero / baseline (→ border/default)' },
  { token: 'chart/crosshair', css: 'chart-crosshair', note: 'Hover crosshair, dashed reference (→ border/strong)' },
  { token: 'text/tertiary', css: 'text-tertiary', note: 'Axis ticks — Caption' },
  { token: 'surface/overlay', css: 'surface-overlay', note: 'Tooltip + border/subtle + Elevation/3' },
];

const ANATOMY: [string, string][] = [
  ['Title + subtitle', 'Label/L title; Caption subtitle names the measure, unit and range (“Closing pool per daily round · 14 – 27 Nov 2026 · USDT”).'],
  ['DEMO badge', 'Badge/DEMO S in every chart header (XS in tooltips) until the chart reads live data.'],
  ['Headline + delta', 'Number/M value, unit in Label/M, signed delta chip vs a NAMED period, Live badge for real-time series.'],
  ['Y axis ticks', 'Caption text/tertiary, right-aligned, compact K/M from 10,000 up, one format per axis.'],
  ['Gridlines', '1px solid chart/grid; baseline at zero in chart/baseline. Never dashed.'],
  ['Reference line', 'Dashed 4/4 chart/crosshair for a REAL value only, labelled in text (“Min pool 50K”).'],
  ['Series line', '2px chart/series-1, round caps, monotone curve (never overshoots the data).'],
  ['Area wash', 'Gradient from the series hue at 24 % to 0 — a wash, never a saturated block.'],
  ['End dot + direct label', '8px dot with a 2px surface ring; the latest value is labelled, nothing else.'],
  ['Annotation', `Outliers are explained in place with icon + text (round #1,245 ${CANCELLED_ROUND_LABEL}).`],
  ['X axis', 'Caption ticks every 2 days; the plot frame includes the axis band (no clipped labels, no nested scroll).'],
];

const MARKS: [string, string, string][] = [
  ['Line', '2px, round cap + join, monotone cubic interpolation; one series per hue.', 'chart/series-1…3'],
  ['Area', 'Linear gradient from the series hue at 24 % to 0 at the baseline (≈ 10 % average wash).', 'alpha/mint-24 → transparent'],
  ['Column / bar', '≤ 24px thick (never fill the slot), 4px rounded data end, square at a single zero baseline, 2px surface gap between touching bars and stacked segments.', 'radius/xs · chart/series-n · surface/default gap'],
  ['Histogram bin', 'Bins abut: full bin width minus the 2px surface gap.', 'chart/series-1'],
  ['Marker / end dot', '≥ 8px with a 2px surface ring; hover dot 10px; hit area ≥ 24px.', 'surface/default ring'],
  ['Gridline / baseline', '1px solid, recessive; baseline at zero one step stronger.', 'chart/grid · chart/baseline'],
  ['Reference / crosshair', 'Reference = 1px dashed 4/4 + text label, real values only. Crosshair = 1px solid, snaps to the nearest X, readout pill on the axis.', 'chart/crosshair · surface/raised'],
  ['Donut / ring / gauge', 'Donut 24px ring, 2px gaps, ≤ 4 parts. Ring 6px, gauge 16px, round caps, track = tint of the fill.', 'chart/prize-n · */-tint'],
  ['Axis text / labels', 'Caption, text/tertiary; direct labels Label/S text/primary. Text never wears the series colour.', 'Caption · Label/S · text/*'],
  ['Tooltip', 'surface/overlay, border/subtle, radius 10, padding 12, value first (Label/M), name second (Caption), line keys.', 'Chart/Tooltip · Elevation/3'],
];

const FORMAT_ROWS: [string, string, string, string][] = [
  ['Money', '2 decimals, comma thousands, unit after a space. Never rounded in headlines, tooltips or tables.', chartMoney('186400'), 'Number/M · Label/M'],
  ['Axis ticks ≥ 10,000', 'Compact K / M, clean steps, one format per axis.', [0, 50_000, 100_000, 200_000].map(axisTick).join(' · '), 'Caption'],
  ['Axis ticks < 10,000', 'Full value with comma thousands.', [0, 250, 500, 1000].map(axisTick).join(' · '), 'Caption'],
  ['Dense aggregates', 'One decimal + K / M + unit in stacked totals and multi-series tooltips; full value in the table view.', denseAggregate('469400'), 'Label/M'],
  ['Shares', 'Integers in legends and donuts, rounded by largest remainder so the labels of one chart add up to 100%. A chart with a part under 10% prints every label with one decimal. One share on its own: one decimal under 10%.', [sharePercent('50', '100'), sharePercent('20', '100'), sharePercent('46', '1000')].join(' · '), 'Label/S'],
  ['Probabilities, odds, SLOs', 'Exactly 2 decimals, never rounded up; odds shown with “≈” when approximate.', `${chartProbability('49.5')} · ${chartProbability('2.449', true)} · ${chartProbability('99.97')}`, 'Number/S · Number/L'],
  ['Deltas', 'Signed with + or a true minus (U+2212), 1 decimal, a NAMED comparison period, icon + colour.', `${chartDelta('7.8', '#1,247').text} · ${chartDelta('-2.4', '30 d').text}`, 'Label/S'],
  ['Multipliers', '2 decimals followed by × (U+00D7), no space.', `${chartMultiplier('2.47')} · ${chartMultiplier('1000')}`, 'Number/XL · Label/S'],
  ['Counts', 'Integers with comma thousands and a unit word.', `${chartCount(18640, 'entries')} · ${chartCount(3412, 'players')}`, 'Label/M'],
  ['Dates & times', 'Axis “14 Nov”; tooltip “23 Nov 2026 · Round #1,244”; full “27 Nov 2026, 18:42 UTC”. Always UTC, 24 h.', `${axisDate('2026-11-14T08:00:00Z')} · 20:00:04 UTC`, 'Caption'],
  ['Durations', 'Game ticks in seconds with 1 decimal; round countdowns hh : mm : ss derived from the real close time.', `${chartSeconds(8.1)} · 03:17:42`, 'Number/S'],
  ['Hashes & IDs', 'Monospace, first 6 + last 4 with an ellipsis, copy action + explorer link.', '0x9f2c…e71a', 'Mono/S'],
  ['Missing / n/a', 'Em dash in text/tertiary — never 0, never blank. Cancelled ≠ zero: label it (“Stakes refunded · fee kept”).', MISSING, 'Caption'],
];

const A11Y: { title: string; body: string }[] = [
  {
    title: 'Legends + direct labels',
    body: 'A legend for ≥ 2 series (none for one — the title names it). Up to 4 series are also labelled at the line end or bar tip; lines that converge use leader lines or small multiples, never stacked labels.',
  },
  {
    title: 'Patterns on request',
    body: 'Accessibility setting, print or forced-colours switch series 2+ to tone-on-tone hatching at 45° / 135° only (never horizontal or vertical). Off by default.',
  },
  {
    title: 'Status = icon + label',
    body: 'Health, settlement, crash and wins always pair the status colour with an icon and a word. Heat-strip cells print their number; ring 100 % swaps to a check.',
  },
  {
    title: 'Contrast',
    body: 'Every series hue clears 3:1 on surface/default (validated). All text uses text tokens at ≥ 4.5:1 — axis ticks text/tertiary 5.1:1. Focus = a 2px border/focus outline on legend items, bars, donut chips, chart state tabs and replay tracks (checked in a real browser by e2e/fx21-focus-ring.spec.ts).',
  },
  {
    title: 'Keyboard & screen readers',
    body: 'Tab focuses the chart; ← / → move point-to-point or bar-to-bar and show the same tooltip as hover; Home / End jump; Esc closes. role="img" or a labelled group + an aria-label summary. A “View as table” toggle renders the same data with Table/*.',
  },
  {
    title: 'Motion & targets',
    body: 'Draw-in 400 ms ease-out once; live values tween 200 ms; head pulse for live series only. prefers-reduced-motion: no draw-in, no pulse, values swap instantly. Hit areas ≥ 24px around marks (44px on mobile).',
  },
];

const DEMO_RULES = [
  'Chart header: Badge/DEMO S next to the title actions — built into every CMP-11 chart (ChartCard).',
  'Tooltip header: Badge/DEMO XS; legends with values and sparkline tiles inherit the badge of their card.',
  'Screen level: Notice/Demo Data as the first child of every screen frame (the DEMO bar above).',
  'Data comes from the shared DEMO set (round #1,248, pool 186,400.00, fees 932.00) so charts, cards and tables reconcile.',
  'Never crop the badge out of screenshots or marketing; remove it only when the chart binds to live production data (the `demo` prop).',
];

// ── Mini charts for Do / Don't ────────────────────────────────────────────────────────────────────────────────

function Mini({ kind }: { kind: string }) {
  const grid = (dashed = false, heavy = false) =>
    [10, 28, 46].map((y) => (
      <line
        key={y}
        x1="6"
        x2="114"
        y1={y}
        y2={y}
        strokeWidth={heavy ? 1.5 : 1}
        strokeDasharray={dashed ? '4 3' : undefined}
        style={{ stroke: cssVar(heavy ? 'chart-crosshair' : 'chart-grid') }}
      />
    ));
  const line = (d: string, token: string, w = 2) => (
    <path d={d} fill="none" strokeWidth={w} strokeLinecap="round" style={{ stroke: cssVar(token) }} />
  );
  return (
    <svg viewBox="0 0 120 56" aria-hidden className="h-24 w-full rounded-md bg-bg-secondary">
      {kind === 'one-axis' && (<>{grid()}{line('M6 46 C40 42 80 34 114 22', 'chart-series-1')}{line('M6 46 C40 44 80 38 114 30', 'chart-series-2')}</>)}
      {kind === 'dual-axis' && (<>{grid()}{line('M6 46 L114 12', 'chart-series-1')}{line('M6 12 L114 46', 'chart-series-2')}</>)}
      {kind === 'hairline' && (<>{grid()}{line('M6 44 C40 44 60 22 114 16', 'chart-series-1')}</>)}
      {kind === 'heavy' && (<>{grid(true, true)}{line('M6 44 C40 44 60 22 114 16', 'chart-series-1', 5)}</>)}
      {kind === 'selective' && (<>{grid()}{line('M6 46 L30 40 L56 42 L84 32 L114 20', 'chart-series-1')}<text x="112" y="14" textAnchor="end" className="fill-text-primary text-[8px]">186.4K</text></>)}
      {kind === 'every-point' && (<>{grid()}{line('M6 46 L30 40 L56 42 L84 32 L114 20', 'chart-series-1')}{[['6', '44', '151K'], ['30', '36', '159K'], ['56', '38', '149K'], ['84', '28', '163K'], ['114', '16', '186K']].map(([x, y, t]) => (<text key={t} x={x} y={y} textAnchor="middle" className="fill-text-primary text-[6px]">{t}</text>))}</>)}
      {kind === 'three-hues' && [10, 28, 46, 64, 82, 100].map((x) => (
        <g key={x}>
          {([['chart-series-1', 30, 18], ['chart-series-2', 20, 10], ['chart-series-3', 12, 8], ['chart-other', 6, 6]] as const).reduce<React.ReactNode[]>((acc, [t, h], i, arr) => {
            const below = arr.slice(0, i).reduce((s, a) => s + a[1] + 1, 0);
            acc.push(<rect key={t} x={x - 5} y={50 - below - h} width="10" height={h} style={{ fill: cssVar(t) }} />);
            return acc;
          }, [])}
        </g>
      ))}
      {kind === 'rainbow' && [10, 28, 46, 64, 82, 100].map((x) => (
        <g key={x}>
          {['status-danger', 'status-warning', 'chart-series-3', 'chart-series-1', 'chart-series-2', 'status-pending', 'chart-series-4', 'chart-other'].map((t, i) => (
            <rect key={t} x={x - 5} y={50 - (i + 1) * 5.5} width="10" height="4.5" style={{ fill: `var(--gp-${t})` }} />
          ))}
        </g>
      ))}
      {kind === 'text-tokens' && ([['chart-series-1', 'BNB Chain', 14], ['chart-series-2', 'Arbitrum', 28], ['chart-series-3', 'Ethereum', 42]] as const).map(([t, l, y]) => (
        <g key={l}><circle cx="14" cy={y} r="3" style={{ fill: cssVar(t) }} /><text x="22" y={y + 3} className="fill-text-secondary text-[8px]">{l}</text></g>
      ))}
      {kind === 'coloured-text' && ([['chart-series-1', 'BNB Chain', 14], ['chart-series-2', 'Arbitrum', 28], ['chart-series-3', 'Ethereum', 42]] as const).map(([t, l, y]) => (
        <text key={l} x="14" y={y + 3} className="text-[8px]" style={{ fill: cssVar(t) }}>{l}</text>
      ))}
      {kind === 'zero-bars' && (<>{grid()}{[18, 36, 54, 72, 90].map((x, i) => (<rect key={x} x={x} y={50 - [30, 34, 28, 36, 32][i]!} width="12" height={[30, 34, 28, 36, 32][i]} style={{ fill: cssVar('chart-series-1') }} />))}</>)}
      {kind === 'truncated' && (<>{grid()}{[18, 36, 54, 72, 90].map((x, i) => (<rect key={x} x={x} y={50 - [6, 36, 2, 40, 14][i]!} width="12" height={[6, 36, 2, 40, 14][i]} style={{ fill: cssVar('chart-series-1') }} />))}<text x="8" y="52" className="fill-text-tertiary text-[6px]">150K</text></>)}
    </svg>
  );
}

const DO_DONT: { do: boolean; mini: string; text: string }[] = [
  { do: true, mini: 'one-axis', text: 'One axis. Two measures of different scale → two charts, or index both to 100 at the start.' },
  { do: false, mini: 'dual-axis', text: 'Dual y-axes — the crossing point is an artefact of two arbitrary scales.' },
  { do: true, mini: 'hairline', text: 'Hairline solid grid, 2px line — the data is the loudest thing.' },
  { do: false, mini: 'heavy', text: 'Dashed, heavy grid and thick strokes — noise reads as data.' },
  { do: true, mini: 'selective', text: 'Label selectively: the latest value (or the one that matters) — axis + tooltip carry the rest.' },
  { do: false, mini: 'every-point', text: 'A number on every point — nothing stands out, nothing gets read.' },
  { do: true, mini: 'three-hues', text: '≤ 3 hues + a neutral “Other”, in the fixed slot order, legend always present.' },
  { do: false, mini: 'rainbow', text: 'A rainbow of 8 generated hues — indistinguishable under colour-vision deficiency.' },
  { do: true, mini: 'text-tokens', text: 'Labels in text tokens; identity comes from the colour key beside them.' },
  { do: false, mini: 'coloured-text', text: 'Text coloured in the series hue — light gold / sky text fails contrast and reads as links.' },
  { do: true, mini: 'zero-bars', text: 'Bars start at zero; a zoomed scale is only for meters and is labelled at both ends.' },
  { do: false, mini: 'truncated', text: 'Truncated bar axis (starts at 150K) — a 5% difference looks like 5×.' },
];

function Swatch({ token, className }: { token: string; className?: string }) {
  return <span aria-hidden className={cn('inline-block size-7 rounded-sm border border-border-subtle', className)} style={{ background: cssVar(token) }} />;
}

export function DataVizSection() {
  return (
    <DsSection
      id="dataviz"
      title="Data visualisation — style guide (DS-08)"
      description="One chart language for the Global Pool, wallet, games and admin: choose the form from the data’s job, assign colour last, keep the chrome quiet and never encode anything by colour alone. Every chart carries Badge/DEMO until it reads live data. Specimens: Charts (CMP-11)."
    >
      <div className="flex items-center gap-2">
        <DemoBadge size="m" />
        <span className="text-body-s text-text-secondary">All figures on these cards are DEMO values.</span>
      </div>

      <div data-testid="dataviz-principles" className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-4">
        {PRINCIPLES.map(({ icon: Icon, title, body }) => (
          <article key={title} className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-surface-default p-4">
            <span className="flex size-10 items-center justify-center rounded-md bg-brand-tint text-icon-brand">
              <Icon aria-hidden className="size-5" />
            </span>
            <h3 className="text-label-l">{title}</h3>
            <p className="text-body-s text-text-secondary">{body}</p>
          </article>
        ))}
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-h5">Categorical palette — validated order</h3>
        <p className="max-w-3xl text-body-s text-text-secondary">
          Series colours are assigned in this fixed order and follow the entity, never its rank: a filter that hides a series must not repaint the others.
          Slots 1 → 3 are the only free categorical hues. Slots 4 and 5 are role-restricted because the brand greens are too close to each other; a
          4th+ category folds into chart/other (“Other”), or the chart becomes small multiples.
        </p>
        <div className="max-w-full overflow-x-auto rounded-lg border border-border-subtle bg-surface-default" {...regionAttrs('Categorical palette table')}>
          <table className="w-full min-w-[820px] border-collapse text-body-s" data-testid="series-table">
            <thead className="bg-bg-secondary/60">
              <tr className="text-left text-overline uppercase text-text-tertiary">
                {['Slot', 'Token', 'Alias', 'Hex', 'Use', 'Rule'].map((h) => (
                  <th key={h} className="h-10 px-4 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {SERIES_SLOTS.map((s) => (
                <tr key={s.token} className="border-t border-border-subtle align-top">
                  <td className="px-4 py-3"><Swatch token={s.name} /><span className="sr-only">Slot {s.slot}</span></td>
                  <td className="px-4 py-3 font-mono text-mono-s">{s.token}</td>
                  <td className="px-4 py-3 font-mono text-mono-s text-text-secondary">{s.alias}</td>
                  <td className="px-4 py-3 font-mono text-mono-s text-text-secondary">{tokenHex(s.name)}</td>
                  <td className="px-4 py-3 text-text-secondary">{s.use}</td>
                  <td className="px-4 py-3 text-text-secondary">{s.rule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-caption text-text-tertiary">Free slots in code: {FREE_SERIES.join(' → ')}. Prize ramp: {PRIZE_RAMP.join(' → ')}.</p>
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5">
        <h3 className="text-label-l">Validator results — dataviz six checks, dark mode, surface/default #2B2F30</h3>
        <ul className="flex flex-col gap-3">
          {VALIDATOR.map((v) => (
            <li key={v.title} className="flex flex-col gap-1 tablet:flex-row tablet:gap-4">
              <span
                className={cn(
                  'inline-flex h-6 w-fit shrink-0 items-center gap-1 rounded-full px-2.5 text-label-s tablet:w-24',
                  v.verdict === 'PASS' && 'bg-status-success-tint text-text-success',
                  v.verdict === 'FAIL' && 'bg-status-danger-tint text-text-danger',
                  v.verdict === 'ACCEPTED' && 'bg-status-warning-tint text-text-warning',
                )}
              >
                {v.verdict === 'PASS' ? <CircleCheck aria-hidden className="size-3.5" /> : v.verdict === 'FAIL' ? <CircleX aria-hidden className="size-3.5" /> : <span aria-hidden>!</span>}
                {v.verdict}
              </span>
              <div className="min-w-0">
                <p className="text-label-m">{v.title}</p>
                <p className="text-body-s text-text-secondary">{v.body}</p>
              </div>
            </li>
          ))}
        </ul>
        <p className="text-caption text-text-tertiary">
          Figma DS-08 numbers, reproduced with the dataviz skill’s validate_palette.js (dark mode, surface #2B2F30). Re-run it whenever a brand token changes: any failing check other than the accepted lightness band is a reason to change the palette before it ships.
        </p>
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-h5">Other colour roles</h3>
        <div className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-3">
          <article className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4">
            <h4 className="text-label-l">Ordinal — ranked prizes</h4>
            <p className="text-body-s text-text-secondary">Ordered categories (1st → runner-up, VIP tiers) use one hue stepping in lightness: chart/prize-1 → 4. Lightest = most emphasis on dark.</p>
            <div className="flex overflow-hidden rounded-sm" role="img" aria-label="Prize ramp, lightest first">
              {PRIZE_RAMP.map((t) => <span key={t} className="h-8 flex-1" style={{ background: cssVar(t) }} />)}
            </div>
            <div className="flex justify-between text-caption text-text-tertiary"><span>1st</span><span>2nd</span><span>3rd</span><span>Runner-up</span></div>
          </article>
          <article className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4">
            <h4 className="text-label-l">Sequential — magnitude</h4>
            <p className="text-body-s text-text-secondary">Heat maps and density: one hue, dark (low) → light (high) on charcoal. Never a rainbow; always with a scale legend.</p>
            <div className="flex overflow-hidden rounded-sm" role="img" aria-label="Sequential ramp, low to high">
              {SEQUENTIAL.map((t) => <span key={t} className="h-8 flex-1" style={{ background: `var(--gp-${t})` }} />)}
            </div>
            <div className="flex justify-between text-caption text-text-tertiary"><span>Low</span><span>High</span></div>
          </article>
          <article className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4">
            <h4 className="text-label-l">Diverging — polarity</h4>
            <p className="text-body-s text-text-secondary">Signed values around a real zero (net flow = deposits − withdrawals): cool sky ↔ neutral midpoint ↔ warm amber. The midpoint is always grey.</p>
            <div className="flex overflow-hidden rounded-sm" role="img" aria-label="Diverging ramp, inflow to outflow">
              {DIVERGING.map((t) => <span key={t} className="h-8 flex-1" style={{ background: `var(--gp-${t})` }} />)}
            </div>
            <div className="flex justify-between text-caption text-text-tertiary"><span>+ inflow</span><span>0</span><span>− outflow</span></div>
          </article>
          <article className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4">
            <h4 className="text-label-l">Status — reserved</h4>
            <p className="text-body-s text-text-secondary">Only when colour MEANS good / warning / bad (health, settlement, crash). Always icon + label; never reused as “series 4”.</p>
            <div className="flex flex-wrap gap-2">
              <StatusBadge status="confirmed" label="Operational" />
              <StatusBadge status="under_review" label="Degraded" />
              <StatusBadge status="failed" label="Outage" />
            </div>
          </article>
          <article className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4 laptop:col-span-2">
            <h4 className="text-label-l">Structure — chrome</h4>
            <p className="text-body-s text-text-secondary">Recessive by design: gridlines, baseline, crosshair and reference lines, axis text and the tooltip surface.</p>
            <ul className="flex flex-col gap-2">
              {STRUCTURE.map((s) => (
                <li key={s.token} className="flex items-center gap-3">
                  <Swatch token={s.css} />
                  <code className="w-36 shrink-0 font-mono text-mono-s">{s.token}</code>
                  <span className="text-caption text-text-secondary">{s.note}</span>
                </li>
              ))}
            </ul>
          </article>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-h5">Anatomy</h3>
        <p className="max-w-3xl text-body-s text-text-secondary">
          Every chart card has the same skeleton. The numbers map to Chart/Line-Area (Default) in the Charts section below; the same parts exist on every CMP-11 chart.
        </p>
        <ol data-testid="anatomy-list" className="grid gap-x-8 gap-y-3 tablet:grid-cols-2">
          {ANATOMY.map(([t, d], i) => (
            <li key={t} className="flex gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-gold text-label-s text-text-on-gold">{i + 1}</span>
              <div>
                <p className="text-label-m">{t}</p>
                <p className="text-body-s text-text-secondary">{d}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-h5">Mark specs</h3>
        <p className="text-body-s text-text-secondary">Fixed across every chart. Engineering maps each row 1 : 1 to the chart components.</p>
        <div className="max-w-full overflow-x-auto rounded-lg border border-border-subtle bg-surface-default" {...regionAttrs('Mark specs table')}>
          <table className="w-full min-w-[720px] border-collapse text-body-s">
            <thead className="bg-bg-secondary/60"><tr className="text-left text-overline uppercase text-text-tertiary">{['Mark', 'Spec', 'Tokens / styles'].map((h) => <th key={h} className="h-10 px-4 font-semibold">{h}</th>)}</tr></thead>
            <tbody>
              {MARKS.map(([m, s, t]) => (
                <tr key={m} className="border-t border-border-subtle align-top">
                  <td className="px-4 py-3 text-label-m">{m}</td>
                  <td className="px-4 py-3 text-text-secondary">{s}</td>
                  <td className="px-4 py-3 font-mono text-mono-s text-text-tertiary">{t}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-h5">Do / Don’t</h3>
        <p className="text-body-s text-text-secondary">The six mistakes we see most often in crypto and casino dashboards — and what we do instead.</p>
        <div className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-4" data-testid="do-dont">
          {DO_DONT.map((c) => (
            <article key={c.mini} className={cn('flex flex-col gap-2 rounded-xl border bg-surface-default p-3', c.do ? 'border-border-success' : 'border-border-danger')}>
              <Mini kind={c.mini} />
              <p className={cn('flex items-center gap-1.5 text-label-s', c.do ? 'text-text-success' : 'text-text-danger')}>
                {c.do ? <CircleCheck aria-hidden className="size-4" /> : <CircleX aria-hidden className="size-4" />}
                {c.do ? 'Do' : 'Don’t'}
              </p>
              <p className="text-caption text-text-secondary">{c.text}</p>
            </article>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-h5">Number formatting</h3>
        <p className="max-w-3xl text-body-s text-text-secondary">
          Numbers are the product. Money is never rounded where a user acts on it; compact forms are for axes and dense summaries only, and the full value is
          always one hover or one table view away. Columns that align use tabular figures; hero numbers keep proportional figures. Examples are produced by the
          formatting functions the charts use.
        </p>
        <div className="max-w-full overflow-x-auto rounded-lg border border-border-subtle bg-surface-default" {...regionAttrs('Number formatting table')}>
          <table className="w-full min-w-[760px] border-collapse text-body-s" data-testid="format-table">
            <thead className="bg-bg-secondary/60"><tr className="text-left text-overline uppercase text-text-tertiary">{['Context', 'Rule', 'Example', 'Style'].map((h) => <th key={h} className="h-10 px-4 font-semibold">{h}</th>)}</tr></thead>
            <tbody>
              {FORMAT_ROWS.map(([c, r, e, s]) => (
                <tr key={c} className="border-t border-border-subtle align-top">
                  <td className="px-4 py-3 text-label-m">{c}</td>
                  <td className="px-4 py-3 text-text-secondary">{r}</td>
                  <td className="px-4 py-3 text-body-m tabular-nums">{e}</td>
                  <td className="px-4 py-3 font-mono text-mono-s text-text-tertiary">{s}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-h5">Accessibility — never colour alone</h3>
        <p className="text-body-s text-text-secondary">WCAG 2.2 AA: 1.4.1 use of colour, 1.4.3 / 1.4.11 contrast, 2.1.1 keyboard, 2.3.3 animation. Each rule is built into the CMP-11 components.</p>
        <div className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-3">
          {A11Y.map((a) => (
            <article key={a.title} className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-surface-default p-4">
              <h4 className="text-label-l">{a.title}</h4>
              <p className="text-body-s text-text-secondary">{a.body}</p>
            </article>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5">
        <h3 className="text-h5">DEMO rule</h3>
        <p className="text-body-s text-text-secondary">Every number in the design file is illustrative. A chart that shows demo data must say so — in the header, in its tooltip and at screen level.</p>
        <ul className="flex flex-col gap-2">
          {DEMO_RULES.map((r) => (
            <li key={r} className="flex gap-2 text-body-s text-text-secondary"><CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" />{r}</li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-3 text-caption text-text-tertiary">
          <DemoBadge size="xs" /><DemoBadge size="s" /><DemoBadge size="m" />
          <span>XS tooltip / table cell · S chart header · M section header</span>
        </div>
      </div>
    </DsSection>
  );
}
