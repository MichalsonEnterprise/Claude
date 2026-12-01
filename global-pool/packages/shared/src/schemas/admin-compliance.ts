import { z } from 'zod';

import { isIsoCountryCode } from '../fair/config';
import { totpCodeSchema } from './auth';
import type { ChangeRequestRow } from './admin-changes';
import { adminReasonSchema } from './admin-ops';
import { idempotencyKeySchema, paginationQuerySchema } from './common';

/**
 * Admin › Compliance contracts (key adm-compliance): ADM-C3 suspicious-transaction cases, ADM-C4 sanctions screening,
 * ADM-C5 restricted countries, ADM-C6 self-exclusion and cooling-off, ADM-C7 responsible-gaming reports.
 *
 * What does NOT exist, by design: no schema to freeze an account or move funds from a case, to shorten / end / edit a
 * self-exclusion or cooling-off, to claim a clean screening that did not happen, or to export personal data a role may
 * not see. A restricted-country change and a confirmed sanctions match are four-eyes REQUESTS.
 */

// ── ADM-C3 · suspicious transactions (cases on top of the AML alerts) ─────────────────────────────────────────

/** The rule-based flags the AML screening can raise (`aml_alerts.rule` is a comma list of these keys). */
export const AML_RULES = [
  {
    key: 'sanctions_screening',
    label: 'Sanctions list proximity',
    description:
      'The destination matched an entry of the sanctions list used by the screening (DEMO list in this build).',
  },
  {
    key: 'destination_history',
    label: 'New or unverified destination',
    description:
      'The destination address is not whitelisted or was never used for a completed withdrawal.',
  },
  {
    key: 'velocity',
    label: 'Withdrawal velocity',
    description: 'Five or more withdrawal requests from the same player in 24 hours.',
  },
  {
    key: 'amount_threshold',
    label: 'Large withdrawal',
    description: 'The amount reaches the manual-review threshold (10,000.00 USDT).',
  },
  {
    key: 'account_age',
    label: 'Very new account',
    description: 'The account is less than one day old.',
  },
  {
    key: 'address_format',
    label: 'Address format',
    description: 'The destination is not a well-formed address for the selected network.',
  },
  {
    key: 'manual_review',
    label: 'Manual review',
    description: 'Routed to a person without a specific rule hit.',
  },
] as const;
export type AmlRuleKey = (typeof AML_RULES)[number]['key'];

export const CASE_VIEWS = ['open', 'escalated', 'closed', 'all'] as const;
export type CaseView = (typeof CASE_VIEWS)[number];

export const adminCasesQuerySchema = paginationQuerySchema.extend({
  view: z.enum(CASE_VIEWS).default('open'),
  q: z.string().trim().max(80).optional(),
});
export type AdminCasesQuery = z.infer<typeof adminCasesQuerySchema>;

/**
 * A case note: appended to the case file, never edited or deleted. The note IS the written reason (`aml.note` = reason only), so
 * it has the same floor as every admin reason: 5 characters.
 */
export const caseNoteSchema = z.object({
  note: z
    .string()
    .trim()
    .min(5, { error: 'Write at least 5 characters' })
    .max(1000, { error: 'Keep the note under 1,000 characters' }),
});
export type CaseNoteInput = z.infer<typeof caseNoteSchema>;

export interface CaseFlag {
  key: string;
  label: string;
}

export interface CaseRow {
  id: string;
  /** AML-XXXX (same reference as the AML alerts list). */
  reference: string;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  /** Read-only score shown with the risk meter (never editable). */
  score: number;
  flags: CaseFlag[];
  status: 'open' | 'under_review' | 'resolved' | 'dismissed' | 'escalated';
  user: { id: string; handle: string | null; publicId: string } | null;
  subject: {
    type: 'withdrawal' | 'deposit';
    reference: string;
    amount: string;
    network: string;
    status: string;
  } | null;
  notes: number;
  ageHours: number;
  createdAt: string;
  resolvedAt: string | null;
  resolution: string | null;
  isDemo: boolean;
}

export interface CasesResponse {
  generatedAt: string;
  /** The tipping-off warning shown above every case view. */
  tippingOff: string;
  kpis: {
    open: number;
    escalated: number;
    closed30d: number;
    /** Withdrawals waiting for review that are linked to an open case (held, not seized). */
    heldWithdrawals: number;
    heldAmount: string;
  };
  counts: Record<CaseView, number>;
  items: CaseRow[];
  total: number;
  page: number;
  pageSize: number;
  rules: { key: string; label: string; description: string }[];
}

export interface CaseNoteRow {
  id: string;
  admin: string;
  note: string;
  createdAt: string;
}

export interface CaseDetail {
  case: CaseRow;
  checks: { name: string; label: string; passed: boolean; detail: string | null }[];
  decision: string | null;
  provider: string | null;
  player: {
    kycLevel: string | null;
    country: string | null;
    accountAgeDays: number | null;
    restrictions: { type: string; label: string; since: string }[];
  } | null;
  linked: { type: 'withdrawal' | 'deposit'; reference: string; amount: string; address: string | null }[];
  notes: CaseNoteRow[];
  trail: { seq: string; action: string; actor: string | null; reason: string | null; at: string }[];
  /** What a case can and cannot do — it never freezes an account or moves funds. */
  controls: {
    canNote: boolean;
    canDecide: boolean;
    restrictionPath: string | null;
    note: string;
  };
  generatedAt: string;
}

// ── ADM-C4 · sanctions screening ───────────────────────────────────────────────────────────────────────────────

export const SANCTIONS_VIEWS = ['needs_review', 'address_hits', 'confirmed', 'dismissed', 'all'] as const;
export type SanctionsView = (typeof SANCTIONS_VIEWS)[number];

export const adminSanctionsQuerySchema = paginationQuerySchema.extend({
  view: z.enum(SANCTIONS_VIEWS).default('needs_review'),
  q: z.string().trim().max(80).optional(),
});
export type AdminSanctionsQuery = z.infer<typeof adminSanctionsQuerySchema>;

/** Run ONE screening against the configured provider (the DEMO list adapter in this build). */
export const sanctionsRunSchema = z.object({
  subjectType: z.enum(['name', 'address']),
  subject: z
    .string()
    .trim()
    .min(3, { error: 'Enter at least 3 characters' })
    .max(200, { error: 'Keep it under 200 characters' }),
  /** Optional: link the result to a player by @handle or GP- id. The screening never changes the player by itself. */
  player: z.string().trim().max(60).optional(),
  reason: adminReasonSchema,
  /** fx8: a screening run is `aml.screen` = reason + a fresh authenticator code (policy and route now agree). */
  mfaCode: totpCodeSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type SanctionsRunInput = z.infer<typeof sanctionsRunSchema>;

/** Dismiss a potential match as a false positive (written reason + fresh 2FA). */
export const sanctionsDismissSchema = z.object({
  reason: adminReasonSchema,
  mfaCode: totpCodeSchema,
});
export type SanctionsDismissInput = z.infer<typeof sanctionsDismissSchema>;

/** Ask for a potential match to be recorded as CONFIRMED (four-eyes). Never freezes anything by itself. */
export const sanctionsConfirmRequestSchema = z.object({
  reason: adminReasonSchema,
  mfaCode: totpCodeSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type SanctionsConfirmRequestInput = z.infer<typeof sanctionsConfirmRequestSchema>;

export interface SanctionsProviderInfo {
  key: string;
  name: string;
  /** false: no live sanctions provider is connected in this build. */
  live: boolean;
  statusLabel: string;
  note: string;
}

export interface SanctionsListInfo {
  name: string;
  version: string;
  entries: number;
  updatedAt: string;
  demo: true;
}

export interface ScreeningRow {
  id: string;
  /** SCR-n */
  reference: string;
  subjectType: 'name' | 'address';
  subject: string;
  user: string | null;
  provider: string;
  providerLive: boolean;
  list: string | null;
  matchedEntry: string | null;
  basis: string | null;
  score: number | null;
  outcome: 'no_match_in_list' | 'potential_match';
  status: 'no_match' | 'needs_review' | 'confirmed' | 'dismissed';
  statusLabel: string;
  decisionReason: string | null;
  decidedAt: string | null;
  requestedBy: string;
  createdAt: string;
  isDemo: boolean;
  pendingRequest: string | null;
  canDismiss: boolean;
  canRequestConfirm: boolean;
}

export interface AddressHitRow {
  id: string;
  reference: string;
  user: string | null;
  riskLevel: string;
  status: string;
  withdrawal: string | null;
  createdAt: string;
}

export interface SanctionsResponse {
  generatedAt: string;
  provider: SanctionsProviderInfo;
  lists: SanctionsListInfo[];
  kpis: {
    screened30d: number;
    needsReview: number;
    confirmed: number;
    dismissed30d: number;
    addressHits: number;
  };
  counts: Record<SanctionsView, number>;
  items: ScreeningRow[];
  total: number;
  page: number;
  pageSize: number;
  addressHits: AddressHitRow[];
  requests: ChangeRequestRow[];
  /** What a screening in this build does and does not mean — shown next to every result. */
  honesty: string;
  controls: { canRun: boolean };
}

// ── ADM-C5 · restricted countries (four-eyes) ──────────────────────────────────────────────────────────────

export const GEO_VIEWS = ['all', 'restricted', 'permitted', 'pending'] as const;
export type GeoView = (typeof GEO_VIEWS)[number];

export const adminGeoQuerySchema = z.object({
  view: z.enum(GEO_VIEWS).default('all'),
  q: z.string().trim().max(60).optional(),
});
export type AdminGeoQuery = z.infer<typeof adminGeoQuerySchema>;

export const GEO_REASON_CATEGORIES = [
  'New national rules',
  'Licence condition',
  'Legal advice',
  'Correcting a mistake',
  'Other',
] as const;

/**
 * Categories that may justify REMOVING a restriction ('permit'). A permit overrides even the platform default list, so only a
 * documented legal basis counts; "Correcting a mistake" / "Other" / "New national rules" are not accepted for it.
 * (Owner question: allow "Correcting a mistake" for a country that is NOT on the default list.)
 */
export const GEO_PERMIT_REASON_CATEGORIES = ['Licence condition', 'Legal advice'] as const;

/** Propose a restricted-country change. Creates a four-eyes request; nothing changes by itself. */
export const geoChangeRequestSchema = z
  .object({
    countryCode: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/, { error: 'Enter a two-letter ISO country code (for example PT)' })
      .transform((v) => v.toUpperCase())
      .refine(isIsoCountryCode, { error: 'Not an ISO 3166-1 country code (for example PT)' }),
    change: z.enum(['restrict', 'permit']),
    reason: adminReasonSchema,
    /** Optional for restrict; REQUIRED for permit (see GEO_PERMIT_REASON_CATEGORIES). Always one of GEO_REASON_CATEGORIES. */
    reasonCategory: z.enum(GEO_REASON_CATEGORIES).optional(),
    mfaCode: totpCodeSchema,
    idempotencyKey: idempotencyKeySchema,
  })
  .superRefine((v, ctx) => {
    if (v.change !== 'permit') return;
    if (!v.reasonCategory || !(GEO_PERMIT_REASON_CATEGORIES as readonly string[]).includes(v.reasonCategory)) {
      ctx.addIssue({
        code: 'custom',
        path: ['reasonCategory'],
        message: `Removing a restriction needs a legal basis: choose ${GEO_PERMIT_REASON_CATEGORIES.join(' or ')}`,
      });
    }
  });
export type GeoChangeRequestInput = z.infer<typeof geoChangeRequestSchema>;

export interface CountryRow {
  code: string;
  name: string;
  status: 'restricted' | 'permitted';
  /** rule: an explicit admin rule · default: the platform default list · default_overridden: default list, explicitly permitted · none: no rule (permitted) */
  origin: 'rule' | 'default' | 'default_overridden' | 'none';
  since: string | null;
  /** Admin's own note on the rule — never shown to players or on the public list. */
  ruleReason: string | null;
  /** Players whose declared country (onboarding) is this one. */
  players: number;
  pendingRef: string | null;
}

export interface GeoResponse {
  generatedAt: string;
  kpis: { restricted: number; permittedOverrides: number; playersInRestricted: number; pending: number };
  counts: Record<GeoView, number>;
  items: CountryRow[];
  requests: ChangeRequestRow[];
  /** What a restricted player can and cannot do — server-enforced on every route. */
  restrictedPlayers: { canDo: string[]; cannotDo: string[] };
  /** How the server decides a region (factual, no hints on evading it). */
  howDecided: { title: string; detail: string }[];
  /** The message a restricted player sees (the same copy as the player gate). */
  playerMessage: { title: string; body: string };
  controls: { canPropose: boolean };
}

// ── ADM-C6 · self-exclusion and cooling-off (read + regulator export only) ─────────────────────────────────

export const EXCLUSION_VIEWS = ['active', 'ending', 'reinstatement', 'ended'] as const;
export type ExclusionView = (typeof EXCLUSION_VIEWS)[number];

export const adminExclusionsQuerySchema = paginationQuerySchema.extend({
  view: z.enum(EXCLUSION_VIEWS).default('active'),
  q: z.string().trim().max(60).optional(),
});
export type AdminExclusionsQuery = z.infer<typeof adminExclusionsQuerySchema>;

export interface ExclusionRow {
  id: string;
  player: { publicId: string; handle: string | null };
  kind: 'cooling_off' | 'self_exclusion';
  duration: string;
  durationLabel: string;
  startsAt: string;
  /** null = permanent */
  endsAt: string | null;
  source: string;
  status:
    | 'active'
    | 'ended'
    | 'awaiting_reopen_request'
    | 'cooling_down'
    | 'ready_to_reopen'
    | 'reopened';
  statusLabel: string;
  reopenRequestedAt: string | null;
  reopenAvailableAt: string | null;
}

export interface ExclusionsResponse {
  generatedAt: string;
  kpis: {
    activeSelfExclusions: number;
    selfExclusionByDuration: Record<string, number>;
    activeCoolingOff: number;
    coolingOffByDuration: Record<string, number>;
    reinstatementRequests: number;
    endingIn7d: number;
  };
  counts: Record<ExclusionView, number>;
  items: ExclusionRow[];
  total: number;
  page: number;
  pageSize: number;
  /** What admins can and cannot do — the cannot list is enforced by the absence of any such endpoint. */
  adminRules: { can: string[]; cannot: string[] };
  /** Honest scope note: only the player's own requests exist in this build (no national register import). */
  sourceNote: string;
  controls: { canExport: boolean; canSeePersonalData: boolean };
}

export const rgExportSchema = z.object({
  reason: adminReasonSchema,
  /** Exclusions only: include @handles (needs `users.pii.read`). Never emails, names or birth dates. */
  includePersonalData: z.boolean().default(false),
  view: z.enum(EXCLUSION_VIEWS).optional(),
  days: z.coerce.number().int().min(7).max(365).optional(),
});
export type RgExportInput = z.infer<typeof rgExportSchema>;

export interface RgExportResult {
  fileName: string;
  dataset: 'self_exclusions' | 'rg_report';
  rows: number;
  bytes: number;
  sha256: string;
  includePersonalData: boolean;
  generatedAt: string;
  auditSeq: string;
  contentType: string;
  csv: string;
}

// ── ADM-C7 · responsible-gaming reports (aggregates only) ────────────────────────────────────────────────

export const adminRgReportQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(90).default(30),
});
export type AdminRgReportQuery = z.infer<typeof adminRgReportQuerySchema>;

/**
 * Aggregate cells below this size identify a player ("1 player started a self-exclusion this week"). For every role WITHOUT
 * `aml.read` (Support holds `rg.read` only) a cell of 1 to 4 is masked: its value is `null` and the screen says "< 5" (fx12, security#15).
 * Zero is never masked. A total that would let a masked cell be recovered by subtraction is masked with it.
 */
export const RG_SMALL_CELL_THRESHOLD = 5;

export interface RgWeekBucket {
  weekStart: string;
  label: string;
  /** `null` = masked small cell (1 to 4, see `RG_SMALL_CELL_THRESHOLD`). */
  values: Record<string, number | null>;
}

export interface RgReportResponse {
  generatedAt: string;
  period: { from: string; to: string; days: number };
  kpis: {
    playersWithLimit: { count: number | null; of: number; pct: number | null };
    playersWithPendingChange: number | null;
    breaksStarted: { coolingOff: number | null; selfExclusion: number | null };
    realityCheckAnswers: { continue: number | null; history: number | null; break: number | null; total: number | null };
  };
  limitsSet: { series: { key: string; label: string }[]; weeks: RgWeekBucket[]; total: number | null };
  breaks: { series: { key: string; label: string }[]; weeks: RgWeekBucket[]; total: number | null };
  limitStock: { type: string; label: string; players: number | null }[];
  /** Indicators the compliance team may expect that this build does NOT measure — stated, never invented. */
  notMeasured: { indicator: string; why: string }[];
  note: string;
  controls: { canExport: boolean };
  /**
   * Small-cell suppression (fx12, security#15): `applied` = this reader holds no `aml.read`, so every cell of 1 to `threshold - 1`
   * is `null` (the screen prints "< 5"); `maskedCells` says how many were masked. Roles with `aml.read` see exact counts.
   */
  suppression: { applied: boolean; threshold: number; maskedCells: number };
}
