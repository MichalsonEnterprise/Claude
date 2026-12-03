'use client';

/**
 * ADM-C7 · Responsible-gaming reports — aggregated, anonymised indicators computed from what the platform recorded. Counts
 * only (no player identities); never used to target players with marketing. Indicators this build does not measure are
 * listed as such, not invented.
 */
import type { RgReportResponse, RgWeekBucket } from '@gp/shared/schemas-lite';
import { BarChart3, Download, Gauge, HeartPulse, Hourglass, ShieldCheck } from 'lucide-react';
import * as React from 'react';

import {
  FilterChips,
  KeyValues,
  KpiGrid,
  KpiTile,
  ModuleHeader,
  PageStack,
  Panel,
  QueryView,
  count,
} from '@/components/admin-b/primitives';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useExportRgReport, useRgReport } from '@/lib/api/admin-compliance';
import { cn } from '@/lib/utils';

import { barHeights, maskedCount, num, pctOf, sumMasked } from './format';
import { ExportDialog } from './shared';

const SERIES_BG = ['bg-brand', 'bg-gold', 'bg-status-info', 'bg-status-pending'] as const;
const DAYS = [7, 30, 90] as const;

/** Grouped bars from CSS (no chart library): one group per week, one bar per series. Values are counts. */
export function GroupedBars({
  title,
  subtitle,
  series,
  weeks,
}: {
  title: string;
  subtitle: string;
  series: { key: string; label: string }[];
  weeks: RgWeekBucket[];
}) {
  const keys = series.map((s) => s.key);
  const { max, ticks } = barHeights(weeks, keys);
  // a masked cell (null) is 1 to 4: not empty, and never drawn as zero
  const empty = weeks.every((w) => keys.every((k) => w.values[k] === 0 || w.values[k] === undefined));
  return (
    <Panel title={title} icon={BarChart3} description={subtitle} demo>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1" aria-label="Legend">
        {series.map((s, i) => (
          <li key={s.key} className="flex items-center gap-1.5 text-caption text-text-secondary">
            <span aria-hidden className={cn('size-2.5 rounded-xs', SERIES_BG[i % SERIES_BG.length])} />
            {s.label}
          </li>
        ))}
      </ul>
      {empty ? (
        <p className="rounded-md bg-surface-raised p-4 text-body-s text-text-tertiary">
          Nothing was recorded in this period.
        </p>
      ) : (
        <div className="flex gap-3" role="img" aria-label={`${title}: ${weeks.map((w) => `${w.label} ${keys.map((k) => (w.values[k] === null ? '< 5' : `${w.values[k] ?? 0}`)).join('/')}`).join('; ')}`}>
          <div aria-hidden className="flex h-40 flex-col-reverse justify-between text-right text-caption text-text-tertiary tabular-nums">
            {ticks.map((t) => (
              <span key={t}>{num(t)}</span>
            ))}
          </div>
          <div className="grid min-w-0 flex-1 gap-2" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
            {weeks.map((w) => (
              <div key={w.weekStart} className="flex min-w-0 flex-col items-center gap-2">
                <div className="flex h-40 w-full items-end justify-center gap-1 border-b border-border-subtle">
                  {series.map((s, i) => (
                    <span
                      key={s.key}
                      title={`${s.label}: ${w.values[s.key] === null ? '< 5' : num(w.values[s.key] ?? 0)}`}
                      className={cn('w-3 max-w-[22%] rounded-t-xs tablet:w-4', SERIES_BG[i % SERIES_BG.length], w.values[s.key] === null && 'opacity-60')}
                      // a masked cell (1 to 4) is drawn at the height of 4, never at the height of a guess
                      style={{ height: `${pctOf(w.values[s.key] === null ? 4 : (w.values[s.key] ?? 0), max)}%` }}
                    />
                  ))}
                </div>
                <span className="w-full truncate text-center text-caption text-text-tertiary">{w.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Panel>
  );
}

export function RgReportBody({ d }: { d: RgReportResponse }) {
  const k = d.kpis;
  const ra = k.realityCheckAnswers;
  return (
    <>
      {d.suppression.applied ? (
        <Alert type="info" data-testid="rg-suppression-note">
          Small counts are hidden for your role: a cell of 1 to {d.suppression.threshold - 1} players is shown as “&lt; {d.suppression.threshold}”
          ({d.suppression.maskedCells} {d.suppression.maskedCells === 1 ? 'cell is' : 'cells are'} masked in this view), because a count that small could identify a player.
        </Alert>
      ) : null}
      <KpiGrid>
        <KpiTile
          label="Players with a limit"
          icon={ShieldCheck}
          value={k.playersWithLimit.pct === null ? '—' : `${k.playersWithLimit.pct}%`}
          sub={`${maskedCount(k.playersWithLimit.count)} of ${count(k.playersWithLimit.of)} active players have at least one limit`}
          demo
        />
        <KpiTile label="Pending limit changes" icon={Hourglass} value={maskedCount(k.playersWithPendingChange)} unit="players" sub="Increases and removals waiting out the 24 h cool-down" demo />
        <KpiTile
          label="Breaks started"
          icon={HeartPulse}
          value={(() => {
            const total = sumMasked(k.breaksStarted.coolingOff, k.breaksStarted.selfExclusion);
            return total === null ? '—' : count(total);
          })()}
          unit="breaks"
          sub={`Cooling-off ${maskedCount(k.breaksStarted.coolingOff)} · self-exclusion ${maskedCount(k.breaksStarted.selfExclusion)} in ${d.period.days} days`}
          demo
        />
        <KpiTile
          label="Reality-check answers"
          icon={Gauge}
          value={ra.total === null ? '—' : count(ra.total)}
          unit="answers"
          sub={ra.total === 0 ? 'No reminders answered in this period' : `Continue ${maskedCount(ra.continue)} · history ${maskedCount(ra.history)} · break ${maskedCount(ra.break)}`}
          demo
        />
      </KpiGrid>
      <div className="grid gap-5 laptop:grid-cols-2">
        <GroupedBars title="Limits set per week" subtitle="New or lowered limits by type. Increases are excluded (they wait 24 h)." series={d.limitsSet.series} weeks={d.limitsSet.weeks} />
        <GroupedBars title="Breaks started per week" subtitle={`Cooling-off ${maskedCount(d.kpis.breaksStarted.coolingOff)} and self-exclusion ${maskedCount(d.kpis.breaksStarted.selfExclusion)} in the period.`} series={d.breaks.series} weeks={d.breaks.weeks} />
      </div>
      <div className="grid gap-5 laptop:grid-cols-2">
        <Panel title="Limits in force" description="Players who currently have each kind of limit set." demo>
          <KeyValues items={d.limitStock.map((s) => ({ k: s.label, v: `${maskedCount(s.players)} players` }))} />
        </Panel>
        <Panel title="Not measured in this build" description="Stated plainly — nothing here is estimated or made up.">
          <ul className="flex flex-col gap-3">
            {d.notMeasured.map((n) => (
              <li key={n.indicator}>
                <p className="text-body-s-strong text-text-primary">{n.indicator}</p>
                <p className="text-caption text-text-tertiary">{n.why}</p>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <Alert type="regulatory">{d.note}</Alert>
    </>
  );
}

export function RgReportsPage() {
  const [days, setDays] = React.useState<(typeof DAYS)[number]>(30);
  const [exportOpen, setExportOpen] = React.useState(false);
  const report = useRgReport(days);
  const exporter = useExportRgReport();
  return (
    <PageStack>
      <ModuleHeader
        module="Compliance"
        title="Responsible gaming reports"
        description="Aggregated, anonymised indicators for the compliance team and the regulator. Never used to target players with marketing."
        actions={
          <Button size="s" variant="secondary" leadingIcon={<Download aria-hidden />} onClick={() => setExportOpen(true)} disabled={!report.data?.controls.canExport}>
            Export CSV
          </Button>
        }
      />
      <FilterChips
        label="Report period"
        value={String(days) as '7' | '30' | '90'}
        onChange={(v) => setDays(Number(v) as (typeof DAYS)[number])}
        options={DAYS.map((d) => ({ value: String(d) as '7' | '30' | '90', label: `Last ${d} days` }))}
      />
      <ExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        title="Export the RG report"
        description="Aggregates only — no player identities. Watermarked, SHA-256 and recorded in the audit log."
        onExport={(v) => exporter.mutateAsync({ reason: v.reason, includePersonalData: false, days })}
      />
      <QueryView query={report}>{(d) => <RgReportBody d={d} />}</QueryView>
    </PageStack>
  );
}
