/**
 * Public information endpoints (key public-b): `GET /public/status` (status page, platform banners, maintenance),
 * `GET /public/restricted-countries` (PUB-20) and `POST /public/contact` (PUB-15 / AUTH-19). All unauthenticated.
 * The types mirror `apps/api/src/modules/public-status/status.types.ts` — keep the two in step.
 */
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { apiRequest } from './client';

// ── status ────────────────────────────────────────────────────────────────────────────────────────

export type ComponentStatus =
  'operational' | 'degraded' | 'paused' | 'maintenance' | 'outage' | 'not_configured';
export type ComponentKey =
  'web' | 'api' | 'chain' | 'vrf' | 'pool' | 'deposits' | 'withdrawals' | 'games';
export type OverallStatus = 'operational' | 'degraded' | 'outage' | 'maintenance';
export type MaintenanceScope = 'games' | 'pool_entries' | 'deposits' | 'withdrawals' | 'sign_in';

export interface StatusComponent {
  key: ComponentKey;
  name: string;
  status: ComponentStatus;
  /** measured by the API now · derived from an operator control · reported by an operator */
  source: 'measured' | 'control' | 'reported';
  summary: string;
  metrics: Record<string, string | number | boolean | null>;
}

export interface StatusBanner {
  id: string;
  kind:
    | 'maintenance_active'
    | 'maintenance_scheduled'
    | 'entries_paused'
    | 'vrf_delayed'
    | 'chain_degraded'
    | 'chain_outage'
    | 'info';
  severity: 'info' | 'warning' | 'maintenance' | 'danger';
  title: string;
  message: string;
  startsAt: string | null;
  endsAt: string | null;
  components: ComponentKey[];
  source: 'computed' | 'operator';
  priority: number;
}

export interface MaintenanceState {
  active: boolean;
  title: string;
  message: string;
  startsAt: string | null;
  endsAt: string | null;
  affects: MaintenanceScope[];
  version: number;
  updatedAt: string;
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
  updates: { at: string; status: IncidentView['status']; message: string }[];
  isDemo: boolean;
}

export interface PublicStatus {
  status: OverallStatus;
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
  thresholds: { chainHeadStaleSeconds: number; vrfDelayedAfterMinutes: number; noticeLeadHours: number };
}

// ── restricted countries ─────────────────────────────────────────────────────────────────────────────

export interface RestrictedCountry {
  code: string;
  name: string;
  origin: 'rule' | 'default';
  since: string | null;
}

export interface RestrictedCountriesView {
  countries: RestrictedCountry[];
  updatedAt: string | null;
  checkedAt: string;
  isDemo: boolean;
  stillAvailable: string[];
  paused: string[];
}

// ── contact ───────────────────────────────────────────────────────────────────────────────────────────

export const CONTACT_TOPICS = [
  { value: 'account_security', label: 'Account & security' },
  { value: 'account_recovery', label: 'Account recovery' },
  { value: 'deposits', label: 'Deposits' },
  { value: 'withdrawals', label: 'Withdrawals' },
  { value: 'global_pool', label: 'Global Pool' },
  { value: 'games', label: 'Games' },
  { value: 'responsible_gaming', label: 'Responsible gaming' },
  { value: 'other', label: 'Something else' },
] as const;
export type ContactTopicValue = (typeof CONTACT_TOPICS)[number]['value'];

export const CONTACT_MESSAGE_MIN = 20;
export const CONTACT_MESSAGE_MAX = 4_000;

const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `At most ${max} characters` })
    .optional();

/** Same rules as the API's `contactMessageSchema` (apps/api/src/modules/public-status/contact.dto.ts). */
export const contactSchema = z.object({
  topic: z.enum(
    CONTACT_TOPICS.map((t) => t.value) as [ContactTopicValue, ...ContactTopicValue[]],
    { error: 'Choose a topic so we can route your message' },
  ),
  name: optional(80),
  email: z
    .string()
    .trim()
    .max(254)
    .pipe(z.email({ error: 'Enter a full email address, e.g. name@example.com' })),
  accountRef: optional(40),
  reference: optional(60),
  message: z
    .string()
    .trim()
    .min(CONTACT_MESSAGE_MIN, {
      error: `Add a little more detail — at least ${CONTACT_MESSAGE_MIN} characters`,
    })
    .max(CONTACT_MESSAGE_MAX, { error: `At most ${CONTACT_MESSAGE_MAX} characters` }),
});
export type ContactInput = z.infer<typeof contactSchema>;

export interface ContactReceipt {
  reference: string;
  topic: ContactTopicValue;
  status: 'received' | 'in_review' | 'answered' | 'closed';
  receivedAt: string;
  replayed: boolean;
  isDemo: boolean;
  notice: string;
}

export const publicKeys = {
  all: ['public'] as const,
  status: () => ['public', 'status'] as const,
  restrictedCountries: () => ['public', 'restricted-countries'] as const,
};

export const publicApi = {
  status: (signal?: AbortSignal) =>
    apiRequest<PublicStatus>('/public/status', { auth: 'none', signal }),
  restrictedCountries: (signal?: AbortSignal) =>
    apiRequest<RestrictedCountriesView>('/public/restricted-countries', { auth: 'none', signal }),
  /** One idempotency key per user intent: a resend of the same message returns the same reference. */
  sendContact: (input: ContactInput, idempotencyKey: string) =>
    apiRequest<ContactReceipt>('/public/contact', {
      method: 'POST',
      auth: 'none',
      body: { ...input, idempotencyKey },
    }),
};

/**
 * Live platform status. `refetchMs` keeps a status page / banner current (default 60 s, paused while the tab is
 * hidden by TanStack Query); `enabled: false` skips the request (e.g. builds on the mock data source).
 */
export function usePublicStatus(opts: { refetchMs?: number | false; enabled?: boolean } = {}) {
  const { refetchMs = 60_000, enabled = true } = opts;
  return useQuery({
    queryKey: publicKeys.status(),
    queryFn: ({ signal }) => publicApi.status(signal),
    enabled,
    staleTime: 30_000,
    refetchInterval: refetchMs,
  });
}

export function useRestrictedCountries() {
  return useQuery({
    queryKey: publicKeys.restrictedCountries(),
    queryFn: ({ signal }) => publicApi.restrictedCountries(signal),
    staleTime: 5 * 60_000,
  });
}
