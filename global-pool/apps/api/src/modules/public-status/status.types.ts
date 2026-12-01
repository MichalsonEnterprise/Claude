/**
 * Public status contract (`GET /public/status`). Mirrored by apps/web/src/lib/api/public-status.ts — keep the two in
 * step. Everything here is derived from real state (feature flags, chain RPC, randomness requests, operator-set
 * settings and incidents); nothing is invented, and a component that this deployment cannot measure says so.
 */

/**
 * `not_configured` = this environment has no such dependency (e.g. no RPC URL in local dev) — neutral, never counted
 * as a problem. `paused` = deliberately switched off by an operator control (circuit breaker / kill switch).
 */
export const COMPONENT_STATUSES = [
  'operational',
  'degraded',
  'paused',
  'maintenance',
  'outage',
  'not_configured',
] as const;
export type ComponentStatus = (typeof COMPONENT_STATUSES)[number];

export const COMPONENT_KEYS = [
  'web',
  'api',
  'chain',
  'vrf',
  'pool',
  'deposits',
  'withdrawals',
  'games',
] as const;
export type ComponentKey = (typeof COMPONENT_KEYS)[number];

/** How the status was obtained: measured by this API now, derived from an operator control, or operator-reported. */
export type ComponentSource = 'measured' | 'control' | 'reported';

export interface StatusComponent {
  key: ComponentKey;
  name: string;
  status: ComponentStatus;
  source: ComponentSource;
  /** One plain sentence for the table (never raw error text). */
  summary: string;
  /** Measured figures, when there are any (RPC lag, latency, pending request age …). */
  metrics: Record<string, string | number | boolean | null>;
}

export type OverallStatus = 'operational' | 'degraded' | 'outage' | 'maintenance';

export type BannerKind =
  | 'maintenance_active'
  | 'maintenance_scheduled'
  | 'entries_paused'
  | 'vrf_delayed'
  | 'chain_degraded'
  | 'chain_outage'
  | 'info';

export interface StatusBanner {
  id: string;
  kind: BannerKind;
  severity: 'info' | 'warning' | 'maintenance' | 'danger';
  title: string;
  message: string;
  /** Real, server-defined window (ISO UTC) — the only source of any countdown in the UI. */
  startsAt: string | null;
  endsAt: string | null;
  components: ComponentKey[];
  /** `computed` from live state, `operator` from an operator-set notice. */
  source: 'computed' | 'operator';
  /** Lower = shown first when only one banner fits. */
  priority: number;
}

export interface MaintenanceState {
  active: boolean;
  title: string;
  message: string;
  startsAt: string | null;
  endsAt: string | null;
  /** What the announcement names as possibly affected. Announced only: nothing is switched off by it. */
  affects: MaintenanceScope[];
  version: number;
  updatedAt: string;
}

/**
 * What an announced maintenance window may NAME. Withdrawals are deliberately absent (fx8, runner#0): the product never
 * obstructs a withdrawal, and maintenance mode only INFORMS — no sign-in, deposit, bet or withdrawal route reads it. A stored
 * value from before this rule that still lists `withdrawals` is read without it (settings.schemas.ts).
 */
export const MAINTENANCE_SCOPES = ['games', 'pool_entries', 'deposits', 'sign_in'] as const;
export type MaintenanceScope = (typeof MAINTENANCE_SCOPES)[number];

export interface IncidentUpdate {
  at: string;
  status: 'investigating' | 'identified' | 'monitoring' | 'resolved';
  message: string;
}

export interface IncidentView {
  id: string;
  reference: string;
  title: string;
  summary: string;
  status: 'investigating' | 'identified' | 'monitoring' | 'resolved';
  impact: 'none' | 'minor' | 'major' | 'critical';
  components: string[];
  startedAt: string;
  resolvedAt: string | null;
  updates: IncidentUpdate[];
  isDemo: boolean;
}

export interface PublicStatus {
  status: OverallStatus;
  /** One sentence for the headline of the status page. */
  headline: string;
  checkedAt: string;
  environment: {
    demoMode: boolean;
    chainEnv: string;
    network: string;
    chainId: number;
    realMoneyEnabled: boolean;
  };
  contract: {
    configured: boolean;
    address: string | null;
    network: string;
    chainId: number;
    onchainMirror: boolean;
    randomnessProvider: 'chainlink' | 'mock';
  };
  components: StatusComponent[];
  maintenance: MaintenanceState | null;
  banners: StatusBanner[];
  incidents: { active: IncidentView[]; recent: IncidentView[] };
  /** The thresholds behind the computed states, so the page can state them. */
  thresholds: { chainHeadStaleSeconds: number; vrfDelayedAfterMinutes: number; noticeLeadHours: number };
}
