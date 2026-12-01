import { formatDateTimeUTC } from '@gp/shared/format';
import {
  CircleCheck,
  CircleDashed,
  CircleX,
  Construction,
  CirclePause,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import * as React from 'react';

import { Alert, type AlertType } from '@/components/ui/alert';
import type {
  ComponentStatus,
  IncidentView,
  OverallStatus,
  StatusBanner,
  StatusComponent,
} from '@/lib/api/public-status';
import { cn } from '@/lib/utils';

import { OVERALL_LABEL, SOURCE_LABEL, STATUS_LABEL, formatWindow, type StatusTone } from './status-model';

const ICON: Record<ComponentStatus, LucideIcon> = {
  operational: CircleCheck,
  degraded: TriangleAlert,
  paused: CirclePause,
  maintenance: Construction,
  outage: CircleX,
  not_configured: CircleDashed,
};

const TONE_CLASS: Record<StatusTone, string> = {
  success: 'border-status-success/35 bg-status-success-tint text-text-success',
  warning: 'border-status-warning/35 bg-status-warning-tint text-text-warning',
  danger: 'border-status-danger/35 bg-status-danger-tint text-text-danger',
  info: 'border-status-info/35 bg-status-info-tint text-text-info',
  maintenance: 'border-status-pending/35 bg-status-pending-tint text-status-pending',
  neutral: 'border-border-default bg-surface-raised text-text-secondary',
};

/** Status = icon + label, never colour alone (ERR-06 rule). */
export function StatusPill({
  status,
  className,
}: {
  status: ComponentStatus;
  className?: string;
}) {
  const { label, tone } = STATUS_LABEL[status];
  const Icon = ICON[status];
  return (
    <span
      data-status={status}
      className={cn(
        'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-label-s whitespace-nowrap',
        TONE_CLASS[tone],
        className,
      )}
    >
      <Icon aria-hidden className="size-4" />
      {label}
    </span>
  );
}

export function OverallPill({ status }: { status: OverallStatus }) {
  const { label, tone } = OVERALL_LABEL[status];
  const Icon =
    status === 'operational'
      ? CircleCheck
      : status === 'outage'
        ? CircleX
        : status === 'maintenance'
          ? Construction
          : TriangleAlert;
  return (
    <span
      data-overall={status}
      className={cn(
        'inline-flex h-8 items-center gap-2 rounded-full border px-3 text-label-m',
        TONE_CLASS[tone],
      )}
    >
      <Icon aria-hidden className="size-4" />
      {label}
    </span>
  );
}

const SEVERITY_ALERT: Record<StatusBanner['severity'], AlertType> = {
  info: 'info',
  warning: 'warning',
  maintenance: 'maintenance',
  danger: 'warning',
};

/** One platform notice as an Alert — used inline on the status page and full-width in the shell. */
export function BannerAlert({
  banner,
  layout = 'inline',
  actions,
  onDismiss,
  children,
}: {
  banner: StatusBanner;
  layout?: 'inline' | 'full';
  actions?: React.ReactNode;
  onDismiss?: () => void;
  children?: React.ReactNode;
}) {
  const window = formatWindow(banner.startsAt, banner.endsAt);
  return (
    <Alert
      type={SEVERITY_ALERT[banner.severity]}
      layout={layout}
      title={banner.title}
      actions={actions}
      onDismiss={onDismiss}
      data-banner={banner.kind}
      data-testid="platform-banner"
      className={banner.severity === 'danger' ? 'border-status-danger/35 bg-status-danger-tint' : undefined}
    >
      {banner.message}
      {window && (
        <span className="mt-1 block text-text-primary">
          <span className="text-text-tertiary">Window: </span>
          {window}
        </span>
      )}
      {children}
    </Alert>
  );
}

function Metric({ k, v }: { k: string; v: string | number | boolean | null | undefined }) {
  if (v === null || v === undefined) return null;
  return (
    <span className="inline-flex items-baseline gap-1 text-caption text-text-tertiary">
      {k}
      <span className="font-mono text-mono-s text-text-secondary">{String(v)}</span>
    </span>
  );
}

const METRIC_LABELS: Record<string, string> = {
  headBlock: 'block',
  headAgeSeconds: 'age (s)',
  rpcLatencyMs: 'latency (ms)',
  watcherLagBlocks: 'watcher lag (blocks)',
  databaseLatencyMs: 'db latency (ms)',
  provider: 'provider',
  openRequestRound: 'open request, round',
  openRequestMinutes: 'waiting (min)',
};

/** The live component table (desktop: a real table; < 768: stacked rows). */
export function ComponentTable({ components }: { components: readonly StatusComponent[] }) {
  return (
    <div data-testid="component-table" className="overflow-hidden rounded-lg border border-border-subtle">
      <table className="hidden w-full border-collapse tablet:table">
        <caption className="sr-only">Platform components and their current status</caption>
        <thead className="bg-bg-secondary text-left text-overline uppercase text-text-tertiary">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              Component
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Status
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              What it means right now
            </th>
          </tr>
        </thead>
        <tbody>
          {components.map((c) => (
            <tr key={c.key} data-component={c.key} className="border-t border-border-subtle align-top">
              <th scope="row" className="w-[26%] px-4 py-4 text-left">
                <span className="block text-label-m text-text-primary">{c.name}</span>
                <span className="block text-caption text-text-tertiary">{SOURCE_LABEL[c.source]}</span>
              </th>
              <td className="w-[18%] px-4 py-4">
                <StatusPill status={c.status} />
              </td>
              <td className="px-4 py-4">
                <p className="text-body-s text-text-secondary">{c.summary}</p>
                <MetricsLine c={c} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="flex flex-col divide-y divide-border-subtle tablet:hidden">
        {components.map((c) => (
          <li key={c.key} data-component={c.key} className="flex flex-col gap-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-label-m text-text-primary">{c.name}</span>
              <StatusPill status={c.status} />
            </div>
            <p className="text-body-s text-text-secondary">{c.summary}</p>
            <MetricsLine c={c} />
            <span className="text-caption text-text-tertiary">{SOURCE_LABEL[c.source]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MetricsLine({ c }: { c: StatusComponent }) {
  const entries = Object.keys(METRIC_LABELS)
    .filter((k) => c.metrics[k] !== undefined && c.metrics[k] !== null)
    .map((k) => [k, c.metrics[k]] as const);
  if (entries.length === 0) return null;
  return (
    <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
      {entries.map(([k, v]) => (
        <Metric key={k} k={METRIC_LABELS[k]!} v={v} />
      ))}
    </p>
  );
}

const IMPACT_LABEL: Record<IncidentView['impact'], string> = {
  none: 'No impact',
  minor: 'Minor impact',
  major: 'Major impact',
  critical: 'Critical impact',
};
const INCIDENT_LABEL: Record<IncidentView['status'], string> = {
  investigating: 'Investigating',
  identified: 'Identified',
  monitoring: 'Monitoring',
  resolved: 'Resolved',
};

export function IncidentCard({ incident }: { incident: IncidentView }) {
  const resolved = incident.status === 'resolved';
  return (
    <article
      data-testid="incident"
      className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-default p-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="text-label-m text-text-primary">{incident.title}</h3>
          <p className="font-mono text-mono-s text-text-tertiary">
            {incident.reference} · started {formatDateTimeUTC(incident.startedAt)}
            {incident.resolvedAt ? ` · resolved ${formatDateTimeUTC(incident.resolvedAt)}` : ''}
          </p>
        </div>
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-caption text-text-tertiary">{IMPACT_LABEL[incident.impact]}</span>
          <span
            className={cn(
              'inline-flex h-6 items-center gap-1 rounded-full border px-2 text-label-s',
              resolved ? TONE_CLASS.success : TONE_CLASS.warning,
            )}
          >
            {resolved ? (
              <CircleCheck aria-hidden className="size-3.5" />
            ) : (
              <TriangleAlert aria-hidden className="size-3.5" />
            )}
            {INCIDENT_LABEL[incident.status]}
          </span>
        </span>
      </header>
      <p className="text-body-s text-text-secondary">{incident.summary}</p>
      {incident.updates.length > 0 && (
        <ol className="flex flex-col gap-2 border-l border-border-default pl-4">
          {incident.updates.map((u, i) => (
            <li key={`${u.at}-${i}`} className="flex flex-col gap-0.5">
              <span className="text-caption text-text-tertiary">
                {INCIDENT_LABEL[u.status]} · {formatDateTimeUTC(u.at)}
              </span>
              <span className="text-body-s text-text-secondary">{u.message}</span>
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}
