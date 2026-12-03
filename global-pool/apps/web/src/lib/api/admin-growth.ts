/**
 * Admin Affiliates (ADM-A1…A5) and Marketing (ADM-M1…M6) wrappers over the shared `apiRequest()` client (admin bearer token).
 * Response types mirror apps/api/src/modules/admin-growth/*. Amounts are DEMO credits (decimal strings, no cash value) —
 * never USDT, never floats.
 *
 * Writes are limited to: approving / holding / suspending an affiliate, fraud-case review, payout PROPOSALS and their second-admin
 * decision (approval only marks a request approved — execution is disabled), exports, and the marketing workflow (save a draft,
 * submit, review, retire, comment). There is no wrapper that edits a balance, a commission amount, wagering progress, a
 * ranking or a prize, creates a bonus, pays out, or messages a chosen player.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AffiliateAdminStatus,
  FraudAction,
  FraudCaseStatus,
  GrowthExport,
  MarketingItemDetail,
  MarketingItemRow,
  MarketingKind,
  MarketingSegment,
  MarketingSummary,
  PayoutProposal,
  PayoutProposalDecision,
} from '@gp/shared/schemas';
import type { KeyTerms, PromotionProgramme } from '@gp/shared/schemas';

import { apiRequest } from './client';

type Q = Record<string, string | number | boolean | undefined | null>;
const admin = <T>(path: string, query?: Q) => apiRequest<T>(path, { auth: 'admin', query });
const post = <T>(path: string, body: unknown) =>
  apiRequest<T>(path, { auth: 'admin', method: 'POST', body });

export type { AffiliateAdminStatus, FraudCaseStatus, MarketingItemDetail, MarketingItemRow, MarketingKind, MarketingSummary };

// ── shared shapes ─────────────────────────────────────────────────────────────────────────────

export interface Series {
  points: { day: string; value: string }[];
}
export interface Kpi {
  value: string;
  unit: string | null;
  deltaPct: string | null;
  versus: string;
  spark: Series | null;
  note: string;
}
export interface Person {
  userId: string;
  handle: string | null;
  publicId: string;
  status?: string;
}
export interface Paged {
  total: number;
  page: number;
  pageSize: number;
}

// ── A1 ────────────────────────────────────────────────────────────────────────────────────────

export interface AffiliateRow {
  userId: string;
  handle: string | null;
  publicId: string;
  code: string;
  joinedAt: string;
  status: AffiliateAdminStatus;
  statusReason: string | null;
  statusBy: string | null;
  statusAt: string | null;
  players: number;
  qualified30: number;
  feesMonth: string;
  commissionMonth: string;
  commissionTotal: string;
  heldReferrals: number;
  openCases: number;
  isDemo: boolean;
}
export interface AffiliatesResponse extends Paged {
  currency: 'DEMO';
  label: string;
  generatedAt: string;
  month: { label: string; name: string };
  plan: { key: string; label: string; detail: string };
  kpis: { active: Kpi; qualified: Kpi; commission: Kpi; payouts: Kpi };
  allTotal: number;
  byStatus: Partial<Record<AffiliateAdminStatus, number>>;
  items: AffiliateRow[];
}
export interface AffiliateHistory {
  affiliate: { userId: string; handle: string | null; publicId: string; code: string };
  status: AffiliateAdminStatus;
  events: { id: string; from: AffiliateAdminStatus; to: AffiliateAdminStatus; reason: string; admin: string; at: string }[];
}

// ── A2 ────────────────────────────────────────────────────────────────────────────────────────

export interface StatsKpi {
  value: string;
  deltaPct: string | null;
  note: string;
  spark: Series | null;
}
export interface StatsResponse {
  currency: 'DEMO';
  label: string;
  generatedAt: string;
  range: '7d' | '30d' | '90d';
  days: number;
  from: string;
  to: string;
  kpis: { clicks: StatsKpi; signups: StatsKpi; verified: StatsKpi; firstEntry: StatsKpi };
  funnel: { key: string; label: string; count: number; shareOfSignups: string; shareOfPrevious: string | null; barPct: number }[];
  channels: { channel: string; label: string; count: number; share: string; barPct: number }[];
  totalSignups: number;
  excluded: { voided: number; held: number; note: string };
  daily: { day: string; clicks: number; signups: number }[];
  top: (Person & { rank: number; code: string; status: AffiliateAdminStatus; clicks: number; signups: number; qualified: number; conversion: string })[];
  rules: { rate: string; months: number; minKycToEarn: string };
}

// ── A3 ────────────────────────────────────────────────────────────────────────────────────────

export interface CommissionsResponse extends Paged {
  currency: 'DEMO';
  label: string;
  generatedAt: string;
  period: { month: string; name: string; isCurrent: boolean; startsAt: string; locksAt: string; months: string[] };
  summary: {
    accrued: string;
    feeBasis: string;
    affiliates: number;
    rows: number;
    skipped: number;
    lastSettledAt: string | null;
    heldReferrals: number;
    suspendedAffiliates: number;
    underReviewAffiliates: number;
  };
  rate: { bps: number; percent: string; months: number; rule: string };
  items: (Person & { code: string; status: AffiliateAdminStatus; referrals: number; entries: number; feeBasis: string; commission: string; skipped: number })[];
}
export interface AccrualsResponse {
  affiliate: { userId: string; handle: string | null; publicId: string };
  month: string;
  items: {
    id: string;
    roundNumber: number;
    invitee: string;
    entries: number;
    feeAmount: string;
    ratePercent: string;
    amount: string;
    status: 'accrued' | 'skipped';
    skipReason: string | null;
    settledAt: string;
    matches: boolean;
    isDemo: boolean;
  }[];
  example: { roundNumber: number; feeAmount: string; ratePercent: string; recomputed: string; stored: string } | null;
  note: string;
}

// ── A4 ────────────────────────────────────────────────────────────────────────────────────────

export interface Precheck {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
  /** What is wrong when `ok` is false, worded as the failure ("a fraud case is open"). */
  blocker?: string | null;
}
export interface ProposalView {
  approvalId: string;
  approvalRef: string;
  decision: 'approve' | 'reject';
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired';
  reason: string;
  reasonCategory: string | null;
  requestedBy: { id: string; name: string; title: string | null };
  requestedAt: string;
  expiresAt: string | null;
  decidedBy: { id: string; name: string; title: string | null } | null;
  decisionReason: string | null;
  decidedAt: string | null;
  yourRole: 'requester' | 'can_decide' | 'not_eligible' | 'decided';
  /**
   * Is the admin who proposed still active and still holding `affiliates.payouts.approve`? (fx14, verify3 power#3.) `disabled` /
   * `lost_permission`: the proposal can be declined but not confirmed (409 REQUESTER_DISABLED | REQUESTER_LOST_PERMISSION).
   * Absent on an older server: read it as `active`.
   */
  requesterState?: 'active' | 'disabled' | 'lost_permission';
  requesterNote?: string | null;
}
export interface PayoutRow {
  id: string;
  reference: string;
  amount: string;
  status: 'requested' | 'approved' | 'rejected' | 'cancelled' | 'paid';
  requestedAt: string;
  decidedAt: string | null;
  kycAtRequest: string;
  affiliate: Person;
  prechecks: Precheck[];
  canApprove: boolean;
  isDemo: boolean;
  proposal: ProposalView | null;
  history: ProposalView[];
}
export interface PayoutsResponse extends Paged {
  currency: 'DEMO';
  label: string;
  generatedAt: string;
  executionDisabled: true;
  executionNote: string;
  kpis: {
    toDecide: { count: number; amount: string };
    approved: { count: number; amount: string };
    awaitingSecond: number;
    onHold: { count: number; amount: string };
    rejected30: number;
    lastDecisionAt: string | null;
  };
  eligibleApprovers: { id: string; name: string; title: string | null }[];
  rules: string[];
  items: PayoutRow[];
}

// ── A5 ────────────────────────────────────────────────────────────────────────────────────────

export interface FraudCaseItem {
  id: string;
  ref: string;
  rule: string;
  ruleLabel: string;
  signal: string;
  severity: 'block' | 'review';
  risk: 'high' | 'medium';
  status: FraudCaseStatus;
  affiliate: Person;
  referred: Person;
  referralStatus: string | null;
  openedAt: string;
  decidedAt: string | null;
}
export interface FraudResponse extends Paged {
  generatedAt: string;
  kpis: { open: number; high: number; medium: number; heldReferrals: number; voided30: number; affiliatesWithCases: number };
  outcomes: { confirmed: number; dismissed: number; escalated: number; medianHours: string | null; since: string };
  rules: { rule: string; label: string; description: string; severity: 'block' | 'review'; effect: string; flags30: number; open: number; shareOfFlags30: string }[];
  items: FraudCaseItem[];
}
export interface FraudDetail extends FraudCaseItem {
  evidence: Record<string, string | number | boolean | null>;
  ruleDescription: string;
  decisionReason: string | null;
  decidedBy: string | null;
  referrerSummary: { players: number; held: number; voided: number };
  otherCases: { id: string; ref: string; rule: string; ruleLabel: string; status: FraudCaseStatus }[];
  timeline: { kind: 'system' | 'note' | 'decision'; at: string; by: string; text: string }[];
  closed: boolean;
  canDismiss: boolean;
  policy: string;
}

// ── marketing helpers ─────────────────────────────────────────────────────────────────────────

export interface AudienceBreakdown {
  segment: MarketingSegment;
  marketing: boolean;
  accounts: number;
  notOnboarded: number;
  /** null = not shown to your role (self-exclusion data): use `excludedBySafeguards`, the one combined line. */
  selfExcludedOrCoolingOff: number | null;
  restrictedRegion: number | null;
  suspendedOrBlocked: number | null;
  /** self-excluded + cooling-off + restricted region + suspended / blocked, always present. */
  excludedBySafeguards: number;
  outsideSegment: number;
  noConsent: number;
  recipients: number;
  note: string;
}
export interface ConsentReport {
  generatedAt: string;
  accounts: number;
  optedIn: number;
  optedInPct: string;
  channels: { inApp: number; email: number; push: number };
  /** null = not shown to your role (roles that may not read the self-exclusion register). */
  selfExcludedOrCoolingOff: number | null;
  selfExcludedButOptedIn: number | null;
  note: string;
}
export interface ProgrammeInfo {
  programme: PromotionProgramme;
  label: string;
  type: string;
  href: string;
  keyTerms: KeyTerms;
}
export interface TemplatesResponse {
  system: { key: string; title: string; category: string; channels: string; rule: string; ruleKey: string }[];
  note: string;
}
export interface ReferralCampaignStats {
  id: string;
  ref: string;
  name: string;
  shareChannel: string;
  window: { from: string; to: string; ended: boolean; open: boolean };
  currency: 'DEMO';
  label: string;
  reward: { rule: string; minKyc: string };
  funnel: { key: string; label: string; count: number; note: string; barPct: number }[];
  commission: string;
  blocked: { held: number; voided: number };
  top: { handle: string | null; publicId: string; masked: string; signups: number; qualified: number; commission: string }[];
}
export interface ExportResult {
  filename: string;
  contentType: string;
  rows: number;
  /** The real size of the dataset; larger than `rows` only when the file was cut at `rowCap`. */
  totalRows?: number;
  truncated?: boolean;
  rowCap?: number;
  sha256: string;
  auditSeq: string;
  watermark: string;
  content: string;
}

// ── queries ───────────────────────────────────────────────────────────────────────────────────

const root = ['admin', 'growth'] as const;
export const growthKeys = {
  all: root,
  affiliates: (q: Q) => [...root, 'affiliates', q] as const,
  stats: (range: string) => [...root, 'stats', range] as const,
  commissions: (q: Q) => [...root, 'commissions', q] as const,
  accruals: (id: string, month: string) => [...root, 'accruals', id, month] as const,
  payouts: (q: Q) => [...root, 'payouts', q] as const,
  fraud: (q: Q) => [...root, 'fraud', q] as const,
  fraudCase: (id: string) => [...root, 'fraud', 'case', id] as const,
  history: (id: string) => [...root, 'history', id] as const,
  summary: () => [...root, 'marketing', 'summary'] as const,
  items: (kind: string, state: string) => [...root, 'marketing', 'items', kind, state] as const,
  item: (id: string) => [...root, 'marketing', 'item', id] as const,
  audience: (segment: string, marketing: boolean) => [...root, 'marketing', 'audience', segment, marketing] as const,
  consent: () => [...root, 'marketing', 'consent'] as const,
  programmes: () => [...root, 'marketing', 'programmes'] as const,
  templates: () => [...root, 'marketing', 'templates'] as const,
  referralStats: (id: string) => [...root, 'marketing', 'referral-stats', id] as const,
};

export const useAffiliates = (q: Q) =>
  useQuery({
    queryKey: growthKeys.affiliates(q),
    queryFn: () => admin<AffiliatesResponse>('/admin/affiliates/overview', q),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
export const useAffiliateHistory = (id: string | null) =>
  useQuery({
    queryKey: growthKeys.history(id ?? ''),
    queryFn: () => admin<AffiliateHistory>(`/admin/affiliates/${id}/history`),
    enabled: Boolean(id),
  });
export const useAffiliateStats = (range: '7d' | '30d' | '90d') =>
  useQuery({
    queryKey: growthKeys.stats(range),
    queryFn: () => admin<StatsResponse>('/admin/affiliates/stats', { range }),
    placeholderData: keepPreviousData,
  });
export const useCommissions = (q: Q) =>
  useQuery({
    queryKey: growthKeys.commissions(q),
    queryFn: () => admin<CommissionsResponse>('/admin/affiliates/commissions', q),
    placeholderData: keepPreviousData,
  });
export const useAccruals = (userId: string | null, month: string) =>
  useQuery({
    queryKey: growthKeys.accruals(userId ?? '', month),
    queryFn: () => admin<AccrualsResponse>(`/admin/affiliates/commissions/${userId}`, { month }),
    enabled: Boolean(userId),
  });
export const usePayouts = (q: Q) =>
  useQuery({
    queryKey: growthKeys.payouts(q),
    queryFn: () => admin<PayoutsResponse>('/admin/affiliates/payouts', q),
    placeholderData: keepPreviousData,
    refetchInterval: 15_000,
  });
export const useFraud = (q: Q) =>
  useQuery({
    queryKey: growthKeys.fraud(q),
    queryFn: () => admin<FraudResponse>('/admin/affiliates/fraud', q),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
export const useFraudCase = (id: string | null) =>
  useQuery({
    queryKey: growthKeys.fraudCase(id ?? ''),
    queryFn: () => admin<FraudDetail>(`/admin/affiliates/fraud/${id}`),
    enabled: Boolean(id),
  });

export const useMarketingSummary = (enabled = true) =>
  useQuery({
    queryKey: growthKeys.summary(),
    queryFn: () => admin<MarketingSummary>('/admin/marketing/summary'),
    refetchInterval: 30_000,
    enabled,
  });
export const useMarketingItems = (kind: MarketingKind, state = '') =>
  useQuery({
    queryKey: growthKeys.items(kind, state),
    queryFn: () => admin<MarketingItemRow[]>('/admin/marketing/items', { kind, state: state || undefined }),
    refetchInterval: 30_000,
  });
export const useMarketingItem = (id: string | null) =>
  useQuery({
    queryKey: growthKeys.item(id ?? ''),
    queryFn: () => admin<MarketingItemDetail>(`/admin/marketing/items/${id}`),
    enabled: Boolean(id),
  });
export const useAudience = (segment: MarketingSegment, marketing: boolean) =>
  useQuery({
    queryKey: growthKeys.audience(segment, marketing),
    queryFn: () => admin<AudienceBreakdown>('/admin/marketing/audience', { segment, marketing }),
  });
export const useConsentReport = () =>
  useQuery({ queryKey: growthKeys.consent(), queryFn: () => admin<ConsentReport>('/admin/marketing/consent') });
export const useProgrammes = () =>
  useQuery({
    queryKey: growthKeys.programmes(),
    queryFn: () => admin<{ items: ProgrammeInfo[] }>('/admin/marketing/programmes'),
    staleTime: 600_000,
  });
export const useTemplates = () =>
  useQuery({
    queryKey: growthKeys.templates(),
    queryFn: () => admin<TemplatesResponse>('/admin/marketing/templates'),
    staleTime: 600_000,
  });
export const useReferralCampaignStats = (id: string | null) =>
  useQuery({
    queryKey: growthKeys.referralStats(id ?? ''),
    queryFn: () => admin<ReferralCampaignStats>(`/admin/marketing/referral-campaigns/${id}/stats`),
    enabled: Boolean(id),
  });

// ── mutations ─────────────────────────────────────────────────────────────────────────────────

function useInvalidating<TVars, TRes>(fn: (v: TVars) => Promise<TRes>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: growthKeys.all }),
        qc.invalidateQueries({ queryKey: ['admin', 'approvals'] }),
      ]);
    },
  });
}

export const useAffiliateStatus = (userId: string) =>
  useInvalidating((v: { action: 'approve' | 'review' | 'suspend'; reason: string; mfaCode?: string }) =>
    post<{ status: AffiliateAdminStatus; label: string; note: string; auditSeq: string }>(`/admin/affiliates/${userId}/status`, v),
  );
export const useProposePayout = (payoutId: string) =>
  useInvalidating((v: PayoutProposal) =>
    post<{ approvalRef: string; expiresAt: string; note: string; auditSeq: string }>(`/admin/affiliates/payouts/${payoutId}/proposals`, v),
  );
export const useDecideProposal = (approvalId: string) =>
  useInvalidating((v: PayoutProposalDecision) =>
    post<{ decision: 'approve' | 'reject'; proposed: 'approve' | 'reject'; applied: boolean; note: string; auditSeq: string }>(
      `/admin/affiliates/payouts/proposals/${approvalId}/decision`,
      v,
    ),
  );
export const useWithdrawProposal = (approvalId: string) =>
  useInvalidating((v: { reason: string }) =>
    post<{ status: 'cancelled'; approvalRef: string; auditSeq: string }>(`/admin/affiliates/payouts/proposals/${approvalId}/withdraw`, v),
  );
export const useFraudAction = (caseId: string) =>
  useInvalidating((v: { action: FraudAction; reason: string; mfaCode?: string }) =>
    post<{ ref: string; status: FraudCaseStatus; effect: string; referralStatus: string | null; auditSeq: string }>(
      `/admin/affiliates/fraud/${caseId}/actions`,
      v,
    ),
  );
export const useGrowthExport = () =>
  useMutation({ mutationFn: (v: GrowthExport) => post<ExportResult>('/admin/affiliates/exports', v) });

export interface SaveResult {
  id: string;
  ref: string;
  version: number;
  newVersion?: boolean;
  status: string;
}
export const useCreateItem = () =>
  useInvalidating((v: { kind: MarketingKind; content: Record<string, unknown>; reason: string }) =>
    post<SaveResult>('/admin/marketing/items', v),
  );
export const useSaveItem = (id: string) =>
  useInvalidating((v: { content: Record<string, unknown>; baseVersion: number; reason: string }) =>
    post<SaveResult>(`/admin/marketing/items/${id}/versions`, v),
  );
export const useSubmitItem = (id: string) =>
  useInvalidating((v: { version: number; reason: string }) =>
    post<{ ref: string; version: number; status: string; blocking: number; warnings: number }>(`/admin/marketing/items/${id}/submit`, v),
  );
export const useReviewItem = (id: string) =>
  useInvalidating((v: { version: number; decision: 'approve' | 'request_changes'; reason: string; checklist: string[]; mfaCode?: string }) =>
    post<{ ref: string; version: number; decision: string; status: string; state: string }>(`/admin/marketing/items/${id}/review`, v),
  );
export const useRetireItem = (id: string) =>
  useInvalidating((v: { reason: string }) => post<{ ref: string; status: 'retired' }>(`/admin/marketing/items/${id}/retire`, v));
export const useCommentItem = (id: string) =>
  useInvalidating((v: { version: number; body: string }) => post<{ id: string }>(`/admin/marketing/items/${id}/comments`, v));
