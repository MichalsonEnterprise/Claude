/**
 * Pure helpers for the status surfaces (status page, platform banners, maintenance page). Everything that reads a
 * time takes it as an argument — countdowns come ONLY from server-defined end times (never a looping fake timer).
 */
import { formatDateUTC, formatDateTimeUTC, formatTimeUTC } from '@gp/shared/format';

import type {
  ComponentKey,
  ComponentStatus,
  MaintenanceScope,
  OverallStatus,
  StatusBanner,
  StatusComponent,
} from '@/lib/api/public-status';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'maintenance';

export const STATUS_LABEL: Record<ComponentStatus, { label: string; tone: StatusTone }> = {
  operational: { label: 'Operational', tone: 'success' },
  degraded: { label: 'Degraded', tone: 'warning' },
  paused: { label: 'Paused', tone: 'warning' },
  maintenance: { label: 'Maintenance', tone: 'maintenance' },
  outage: { label: 'Outage', tone: 'danger' },
  not_configured: { label: 'Not configured here', tone: 'neutral' },
};

export const OVERALL_LABEL: Record<OverallStatus, { label: string; tone: StatusTone }> = {
  operational: { label: 'All systems operational', tone: 'success' },
  degraded: { label: 'Partial service', tone: 'warning' },
  outage: { label: 'Service disruption', tone: 'danger' },
  maintenance: { label: 'Maintenance in progress', tone: 'maintenance' },
};

export const SOURCE_LABEL: Record<StatusComponent['source'], string> = {
  measured: 'Measured by the API now',
  control: 'Operator control',
  reported: 'Operator-reported',
};

export const SCOPE_LABEL: Record<MaintenanceScope, string> = {
  games: 'Games',
  pool_entries: 'New Global Pool entries',
  deposits: 'Deposits',
  withdrawals: 'Withdrawals',
  sign_in: 'Sign-in',
};

export const ALL_SCOPES: MaintenanceScope[] = [
  'games',
  'pool_entries',
  'deposits',
  'withdrawals',
  'sign_in',
];

/** '1 Dec 2026, 02:00–02:30 UTC' (same day) or '1 Dec 2026, 23:30 UTC → 2 Dec 2026, 00:10 UTC'. */
export function formatWindow(startsAt: string | null, endsAt: string | null): string | null {
  if (!startsAt && !endsAt) return null;
  if (startsAt && endsAt) {
    if (formatDateUTC(startsAt) === formatDateUTC(endsAt)) {
      return `${formatDateUTC(startsAt)}, ${formatTimeUTC(startsAt).replace(' UTC', '')}–${formatTimeUTC(endsAt)}`;
    }
    return `${formatDateTimeUTC(startsAt)} → ${formatDateTimeUTC(endsAt)}`;
  }
  return startsAt ? `From ${formatDateTimeUTC(startsAt)}` : `Until ${formatDateTimeUTC(endsAt!)}`;
}

/** '18 min left' / '2 h 05 min left' / 'ended' — derived from a real end time only. */
export function timeLeft(endsAt: string | null, nowMs: number): string | null {
  if (!endsAt) return null;
  const ms = new Date(endsAt).getTime() - nowMs;
  if (Number.isNaN(ms)) return null;
  if (ms <= 0) return 'ended';
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes} min left`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h >= 48 ? `${Math.floor(h / 24)} days left` : `${h} h ${String(m).padStart(2, '0')} min left`;
}

/** 'starts in 3 h 20 min' / 'starts in 2 days' / 'started'. */
export function startsIn(startsAt: string | null, nowMs: number): string | null {
  if (!startsAt) return null;
  const ms = new Date(startsAt).getTime() - nowMs;
  if (Number.isNaN(ms)) return null;
  if (ms <= 0) return 'started';
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `starts in ${minutes} min`;
  const h = Math.floor(minutes / 60);
  if (h >= 48) return `starts in ${Math.floor(h / 24)} days`;
  return `starts in ${h} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/** One full-width banner at a time: the highest priority (lowest number); the rest collapse into "N more". */
export function pickBanner(
  banners: readonly StatusBanner[],
  dismissed: ReadonlySet<string> = new Set(),
): { top: StatusBanner | null; more: number } {
  const visible = [...banners]
    .filter((b) => !dismissed.has(b.id))
    .sort((a, b) => a.priority - b.priority);
  return { top: visible[0] ?? null, more: Math.max(0, visible.length - 1) };
}

/** Only notices that are not safety-relevant may be dismissed (maintenance announcements ahead of time, info). */
export function isDismissible(b: Pick<StatusBanner, 'kind'>): boolean {
  return b.kind === 'maintenance_scheduled' || b.kind === 'info';
}

/** What a maintenance window pauses / leaves running, for the "What works" list. */
export function scopeRows(affects: readonly MaintenanceScope[]): {
  scope: MaintenanceScope;
  label: string;
  paused: boolean;
}[] {
  return ALL_SCOPES.map((scope) => ({
    scope,
    label: SCOPE_LABEL[scope],
    paused: affects.includes(scope),
  }));
}

export function componentByKey(
  components: readonly StatusComponent[],
  key: ComponentKey,
): StatusComponent | undefined {
  return components.find((c) => c.key === key);
}

/** Chain metrics for the detail card, formatted; missing values stay "—" (never invented). */
export function chainFacts(chain: StatusComponent | undefined): { label: string; value: string }[] {
  const m = chain?.metrics ?? {};
  const num = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('en-US') : null);
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  return [
    { label: 'Latest block', value: str(m.headBlock) ?? '—' },
    {
      label: 'Block age',
      value: typeof m.headAgeSeconds === 'number' ? `${m.headAgeSeconds} s` : '—',
    },
    {
      label: 'RPC latency',
      value: typeof m.rpcLatencyMs === 'number' ? `${m.rpcLatencyMs} ms` : '—',
    },
    {
      label: 'Deposit watcher lag',
      value: num(m.watcherLagBlocks) !== null ? `${num(m.watcherLagBlocks)} blocks` : '—',
    },
  ];
}
