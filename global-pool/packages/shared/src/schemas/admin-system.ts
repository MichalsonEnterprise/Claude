import { z } from 'zod';

import { totpCodeSchema } from './auth';
import type { ChangeRequestRow } from './admin-changes';
import { adminReasonSchema } from './admin-ops';
import { idempotencyKeySchema } from './common';
import { plainPublicText } from './public-text';

/**
 * Admin › System contracts (key adm-compliance): ADM-S4 API settings, ADM-S5 security, ADM-S6 system configuration.
 *
 * S6 is the admin write side of the `system_settings` / `platform_incidents` store of the public status module: every
 * write needs `system.config.manage`, a written reason and a fresh 2FA code, maintenance mode (and feature flags and
 * API-setting proposals) also a SECOND admin. The service writes the hash-chained audit row itself, inside the same
 * transaction. `REAL_MONEY_ENABLED` is displayed read-only and can never be changed from here.
 */

const isoDate = z.iso.datetime({ offset: true });

export const SYSTEM_COMPONENT_KEYS = [
  'web',
  'api',
  'chain',
  'vrf',
  'pool',
  'deposits',
  'withdrawals',
  'games',
] as const;
export type SystemComponentKey = (typeof SYSTEM_COMPONENT_KEYS)[number];

/**
 * What a maintenance announcement may NAME. Withdrawals are deliberately not in the list: the product never obstructs a
 * withdrawal, and maintenance mode only INFORMS (no route reads it), so it must not announce one. A value stored before this
 * rule that still contains `withdrawals` is rendered without it (see `public-status/settings.schemas.ts`).
 */
export const MAINTENANCE_AFFECTS = ['games', 'pool_entries', 'deposits', 'sign_in'] as const;
export type MaintenanceAffect = (typeof MAINTENANCE_AFFECTS)[number];

export const MAINTENANCE_AFFECT_LABEL: Readonly<Record<MaintenanceAffect, string>> = {
  games: 'Games',
  pool_entries: 'Global Pool entries',
  deposits: 'Deposits',
  sign_in: 'Sign-in',
};

// Public status text is typed by ONE admin (reason + fresh code) and shown to every visitor: the shared best-effort guard
// (links, handles, e-mail and wallet addresses, after normalisation) lives in `public-text.ts` and is also applied to the public
// message of a game status request (verify wave 3 pass 2, security#5).
export { publicTextProblem, publicTextIssue, normalizePublicText, plainPublicText, type PublicTextIssue } from './public-text';

export const maintenanceValueSchema = z
  .object({
    active: z.boolean(),
    title: plainPublicText(z.string().trim().min(1, { error: 'A title is required' }).max(120)),
    message: plainPublicText(z.string().trim().min(1, { error: 'A message is required' }).max(600)),
    startsAt: isoDate.nullable().default(null),
    endsAt: isoDate.nullable().default(null),
    affects: z.array(z.enum(MAINTENANCE_AFFECTS)).max(MAINTENANCE_AFFECTS.length).default([]),
  })
  .refine((v) => !v.active || v.endsAt !== null, {
    error: 'Maintenance mode needs a real end time — it switches itself off then',
    path: ['endsAt'],
  })
  .refine((v) => !v.startsAt || !v.endsAt || new Date(v.endsAt) > new Date(v.startsAt), {
    error: 'The end must be after the start',
    path: ['endsAt'],
  });
export type MaintenanceValue = z.infer<typeof maintenanceValueSchema>;

/** Ask for a maintenance-mode change. Four-eyes: nothing changes until a second admin approves. */
export const maintenanceRequestSchema = z.object({
  value: maintenanceValueSchema,
  reason: adminReasonSchema,
  reasonCategory: z.string().trim().max(60).optional(),
  mfaCode: totpCodeSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type MaintenanceRequestInput = z.infer<typeof maintenanceRequestSchema>;

export const noticeValueSchema = z.object({
  id: z.string().trim().min(1).max(64),
  kind: z.enum(['scheduled_maintenance', 'info']),
  title: plainPublicText(z.string().trim().min(1, { error: 'A title is required' }).max(120)),
  message: plainPublicText(z.string().trim().min(1, { error: 'A message is required' }).max(600)),
  startsAt: isoDate.nullable().default(null),
  endsAt: isoDate.nullable().default(null),
  showFrom: isoDate.nullable().default(null),
  components: z.array(z.enum(SYSTEM_COMPONENT_KEYS)).max(SYSTEM_COMPONENT_KEYS.length).default([]),
});
export type NoticeValue = z.infer<typeof noticeValueSchema>;

/** Replace the status banner messages (the whole list, with the version the admin saw). */
export const noticesWriteSchema = z.object({
  notices: z.array(noticeValueSchema).max(20),
  expectedVersion: z.number().int().min(1).nullable(),
  reason: adminReasonSchema,
  mfaCode: totpCodeSchema,
});
export type NoticesWriteInput = z.infer<typeof noticesWriteSchema>;

export const webComponentWriteSchema = z.object({
  status: z.enum(['operational', 'degraded', 'maintenance', 'outage']),
  note: plainPublicText(z.string().trim().max(240)).nullable().default(null),
  expectedVersion: z.number().int().min(1).nullable(),
  reason: adminReasonSchema,
  mfaCode: totpCodeSchema,
});
export type WebComponentWriteInput = z.infer<typeof webComponentWriteSchema>;

export const INCIDENT_STATUSES = ['investigating', 'identified', 'monitoring', 'resolved'] as const;
export type IncidentStatusValue = (typeof INCIDENT_STATUSES)[number];
export const INCIDENT_IMPACTS = ['none', 'minor', 'major', 'critical'] as const;
export type IncidentImpactValue = (typeof INCIDENT_IMPACTS)[number];

export const incidentCreateSchema = z.object({
  title: plainPublicText(z.string().trim().min(3, { error: 'A title is required' }).max(140)),
  summary: plainPublicText(z.string().trim().min(3, { error: 'A summary is required' }).max(600)),
  status: z.enum(['investigating', 'identified', 'monitoring']).default('investigating'),
  impact: z.enum(INCIDENT_IMPACTS),
  components: z.array(z.enum(SYSTEM_COMPONENT_KEYS)).max(SYSTEM_COMPONENT_KEYS.length).default([]),
  /** The first timeline message shown on the public status page. */
  message: plainPublicText(z.string().trim().min(3, { error: 'A first public update is required' }).max(600)),
  reason: adminReasonSchema,
  mfaCode: totpCodeSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type IncidentCreateInput = z.infer<typeof incidentCreateSchema>;

export const incidentUpdateSchema = z.object({
  status: z.enum(INCIDENT_STATUSES),
  impact: z.enum(INCIDENT_IMPACTS).optional(),
  message: plainPublicText(z.string().trim().min(3, { error: 'An update message is required' }).max(600)),
  reason: adminReasonSchema,
  mfaCode: totpCodeSchema,
});
export type IncidentUpdateInput = z.infer<typeof incidentUpdateSchema>;

/** Ask for an operational feature flag to be switched. Four-eyes. */
export const flagRequestSchema = z.object({
  key: z.string().trim().min(3).max(80),
  enabled: z.boolean(),
  reason: adminReasonSchema,
  reasonCategory: z.string().trim().max(60).optional(),
  mfaCode: totpCodeSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type FlagRequestInput = z.infer<typeof flagRequestSchema>;

/** Non-secret API / platform settings that may be PROPOSED for change (four-eyes). Secrets are never listed. */
export const API_SETTING_KEYS = [
  'THROTTLE_LIMIT',
  'THROTTLE_TTL_SECONDS',
  'ADMIN_LOGIN_THROTTLE_LIMIT',
  'CORS_ORIGINS',
] as const;
export type ApiSettingKey = (typeof API_SETTING_KEYS)[number];

export const apiSettingChangeSchema = z.object({
  settingKey: z.string().trim().min(2).max(60),
  /** Plain text: a whole number, or a comma-separated list of origins for CORS_ORIGINS. Never a secret. */
  newValue: z.string().trim().min(1, { error: 'Enter the new value' }).max(1000),
  reason: adminReasonSchema,
  reasonCategory: z.string().trim().max(60).optional(),
  mfaCode: totpCodeSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type ApiSettingChangeInput = z.infer<typeof apiSettingChangeSchema>;

export const SYSTEM_REASON_CATEGORIES = [
  'Planned maintenance',
  'Incident response',
  'Capacity or abuse protection',
  'Correcting a mistake',
  'Other',
] as const;

// ── ADM-S4 · API settings (read-only; proposals are four-eyes) ─────────────────────────────────────────────

export interface ApiSettingRow {
  key: string;
  label: string;
  value: string;
  unit: string | null;
  source: string;
  /** Can be proposed for change (four-eyes); the deployment configuration still has to roll it out. */
  proposable: boolean;
  pending: string | null;
}

export interface ApiSettingsResponse {
  generatedAt: string;
  environment: { nodeEnv: string; demoMode: boolean; realMoneyEnabled: false };
  kpis: {
    rateLimitPerMinute: string;
    corsOrigins: number;
    webhooks: number;
    apiKeys: number;
  };
  rateLimits: ApiSettingRow[];
  cors: { origins: string[]; source: string; proposable: boolean; pending: string | null };
  /** No outbound webhook endpoint exists in this build — said plainly instead of listing invented ones. */
  webhooks: { configured: boolean; endpoints: { url: string; events: string[] }[]; note: string };
  /** Machine API keys do not exist in this build. */
  apiKeys: { supported: boolean; note: string };
  /** Secrets are never returned: only whether each one is configured, and always masked. */
  secrets: { key: string; label: string; state: 'configured' | 'not_set'; masked: string }[];
  integrations: { key: string; label: string; state: string; detail: string }[];
  requests: ChangeRequestRow[];
  scopePolicy: string[];
  controls: { canPropose: boolean };
}

// ── ADM-S5 · security ─────────────────────────────────────────────────────────────────────────────────────

export interface SecurityPolicyRow {
  key: string;
  label: string;
  detail: string;
  state: 'enforced' | 'not_configured';
  /** A platform rule that cannot be turned off from any screen. */
  locked: boolean;
  value: string | null;
}

export interface SecuritySessionRow {
  id: string;
  admin: string;
  roles: string[];
  device: string;
  ip: string | null;
  signedInAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  current: boolean;
}

export interface FailedLoginRow {
  at: string;
  kind: 'failed' | 'locked' | 'token_reuse' | 'idle_timeout';
  label: string;
  who: string;
  reason: string | null;
  ip: string | null;
}

export interface SecurityAdminRow {
  id: string;
  name: string;
  email: string;
  roles: string[];
  mfa: 'active' | 'missing';
  locked: boolean;
  lastLoginAt: string | null;
}

/**
 * fx19 (verify5 power#0): the audit chain recomputes AUDIT rows only; it cannot see a guarded config row that was written without its
 * approval or its audit row (the application role owns the tables and can disable the database triggers). The S5 check therefore also
 * reconciles, read-only, every row of the four guarded config tables against the approval and audit rows that must exist for it.
 * `unmatched` counts rows with NO approved four-eyes request or NO audit row of the same approval / the same value; `sample` names up to 5
 * of them (a game slug + version, a flag key, a country code — never free text).
 */
export interface ReconciliationTable {
  rows: number;
  unmatched: number;
  sample: string[];
}
export interface ConfigReconciliation {
  ok: boolean;
  gameStatusEvents: ReconciliationTable;
  gameConfigActivations: ReconciliationTable;
  featureFlags: ReconciliationTable;
  geoRules: ReconciliationTable;
}

export interface AuditChainCheck {
  /** When the chain was recomputed (= `computedAt`). */
  at: string;
  by: string;
  ok: boolean;
  checked: number;
  headHash: string;
  firstBrokenSeq: string | null;
  problem: string | null;
  /**
   * fx8 (power#9 / security#5): a full recomputation is O(rows), so one run per cool-down is shared by everybody. `cached: true`
   * means this answer is the last run, returned as is (no new computation, no new audit row); `computedAt` says when it ran and
   * `nextRunAt` when a new run is allowed again. Absent on a result read from older rows (treat as cached: false).
   */
  computedAt?: string;
  cached?: boolean;
  nextRunAt?: string;
  /**
   * fx14 (verify3 power#1): `never_checked` = nobody has run a check yet and THIS caller may not run one (it only reads); `ok` is
   * then `false` and `checked` 0 — read it as "not checked", never as "broken". Absent / `checked` on every real result.
   */
  state?: 'checked' | 'never_checked';
  /**
   * fx19 (verify5 power#0): the reconciliation of the guarded config tables, run with the chain check and recorded with it. `ok` above is
   * the HASH CHAIN only; this says whether every game status event / config activation / feature-flag value / restricted-country rule has
   * the approval and audit row it needs. Absent on a result recorded before the reconciliation existed and on `never_checked`.
   */
  reconciliation?: ConfigReconciliation;
}

export interface SecurityResponse {
  generatedAt: string;
  kpis: {
    mfaCoverage: { enrolled: number; total: number; pct: number | null };
    activeSessions: number;
    failedLogins24h: number;
    lockedAdmins: number;
    auditChain: AuditChainCheck | null;
  };
  policies: SecurityPolicyRow[];
  sessions: SecuritySessionRow[];
  failedLogins: FailedLoginRow[];
  admins: SecurityAdminRow[];
  controls: {
    /** `audit.read` + `system.read` (Super Admin, Read-only auditor); the result is cached for the cool-down. */
    canVerifyChain: boolean;
    /**
     * `system.config.manage` (Compliance, Super Admin): the admin list (e-mail, roles, MFA state), the live sessions (IP, device) and
     * the failed sign-in rows are served only to it; every other reader gets the counts of `kpis` only (fx12, security#7).
     */
    canSeePeople: boolean;
  };
}

// ── ADM-S6 · system configuration ─────────────────────────────────────────────────────────────────────────

export interface SettingMeta {
  version: number | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface IncidentRowView {
  id: string;
  reference: string;
  title: string;
  summary: string;
  status: IncidentStatusValue;
  impact: IncidentImpactValue;
  components: string[];
  startedAt: string;
  resolvedAt: string | null;
  updates: { at: string; status: IncidentStatusValue; message: string }[];
  isDemo: boolean;
}

export interface FeatureFlagRow {
  key: string;
  label: string;
  enabled: boolean;
  description: string | null;
  /** Who owns the switch: another flow (circuit breaker / game status), a locked rule, or this page (four-eyes). */
  controlledBy: 'circuit_breaker' | 'game_status' | 'locked' | 'not_editable' | 'config';
  note: string;
  editable: boolean;
  pending: string | null;
}

export interface SystemHistoryRow {
  seq: string;
  at: string;
  action: string;
  label: string;
  actor: string | null;
  reason: string | null;
  target: string | null;
}

export interface SystemConfigResponse {
  generatedAt: string;
  /** REAL_MONEY_ENABLED is shown here and can never be changed from any screen or endpoint. */
  realMoney: { enabled: false; lockedBy: string; note: string };
  maintenance: {
    value: MaintenanceValue | null;
    meta: SettingMeta;
    effectiveActive: boolean;
    informsOnly: string;
  };
  notices: { value: NoticeValue[]; meta: SettingMeta };
  webComponent: {
    status: string;
    note: string | null;
    meta: SettingMeta;
    /** true = nobody ever wrote it: "operational" is the default, not a report (meta.version is null). */
    neverSet: boolean;
    /** "Operator-reported · never set …" / "Operator-reported by <name> · <time> UTC" — the honest source line. */
    sourceLabel: string;
  };
  incidents: { active: IncidentRowView[]; recent: IncidentRowView[] };
  featureFlags: FeatureFlagRow[];
  requests: ChangeRequestRow[];
  history: SystemHistoryRow[];
  controls: { canManage: boolean };
}
