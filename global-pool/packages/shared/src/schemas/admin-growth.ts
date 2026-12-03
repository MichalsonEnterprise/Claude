import { z } from 'zod';

import { adminReasonSchema } from './admin-ops';
import { totpCodeSchema } from './auth';
import { paginationQuerySchema } from './common';
import {
  MARKETING_KINDS,
  MARKETING_SEGMENTS,
  type KeyTerms,
  type MarketingCheckReport,
  type MarketingKind,
  type Schedule,
  type VersionStatus,
} from './marketing';

/**
 * Admin Affiliates (ADM-A1…A5) and Marketing (ADM-M1…M6).
 *
 * Affiliates: the referral programme is the published, flat DEMO-credit commission of `@gp/shared/referrals`. Admins can
 * approve / suspend an affiliate and review fraud cases (reason, notes); commissions are a read-only ledger of accruals;
 * a payout request is decided by TWO admins (reason + fresh 2FA each) and approval only marks the request approved —
 * execution stays disabled while REAL_MONEY_ENABLED=false.
 *
 * Marketing: drafts → compliance review (a second admin) → approved, versioned. There is deliberately NO schema that edits a
 * player's balance, wagering progress, ranking or prize, creates a bonus, changes odds, or sends marketing to a player who
 * has not opted in.
 */

// ── affiliates ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const AFFILIATE_ADMIN_STATUSES = ['active', 'under_review', 'suspended'] as const;
export type AffiliateAdminStatus = (typeof AFFILIATE_ADMIN_STATUSES)[number];
export const AFFILIATE_STATUS_LABEL: Record<AffiliateAdminStatus, string> = {
  active: 'Active',
  under_review: 'Under review',
  suspended: 'Suspended',
};
export const AFFILIATE_ACTIONS = ['approve', 'review', 'suspend'] as const;
export type AffiliateAction = (typeof AFFILIATE_ACTIONS)[number];
export const AFFILIATE_ACTION_TARGET: Record<AffiliateAction, AffiliateAdminStatus> = {
  approve: 'active',
  review: 'under_review',
  suspend: 'suspended',
};

export const affiliatesListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(60).optional(),
  status: z.enum(AFFILIATE_ADMIN_STATUSES).optional(),
  sort: z.enum(['commission', 'signups', 'joined']).default('commission'),
});
export type AffiliatesListQuery = z.infer<typeof affiliatesListQuerySchema>;

/**
 * POST /admin/affiliates/:userId/status — approve (release a hold / lift a suspension), put under review (hold) or suspend.
 * Every move needs a written reason. APPROVE is the one that lets commission flow again, so it is a RELEASE decision
 * (`affiliates.release`: Compliance + Super Admin only) and needs a fresh authenticator code; hold and suspend stay a
 * reason-only decision of `affiliates.manage` (they only ever STOP commission). The code is accepted only where it is used.
 */
export const affiliateStatusActionSchema = z
  .strictObject({
    action: z.enum(AFFILIATE_ACTIONS),
    reason: adminReasonSchema,
    mfaCode: totpCodeSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.action === 'approve' && !v.mfaCode) {
      ctx.addIssue({
        code: 'custom',
        path: ['mfaCode'],
        message: 'Approving an affiliate needs a fresh authenticator code',
      });
    }
  });
export type AffiliateStatusAction = z.infer<typeof affiliateStatusActionSchema>;
/** Who may do what: hold and suspend need `affiliates.manage`; approve (release) needs `affiliates.release` + a fresh code. */
export const AFFILIATE_ACTION_PERMISSION: Record<AffiliateAction, 'affiliates.manage' | 'affiliates.release'> = {
  approve: 'affiliates.release',
  review: 'affiliates.manage',
  suspend: 'affiliates.manage',
};
/**
 * What an affiliate status move really does to commission (shown in the dialogs, returned by the API, written in the audit
 * row). Suspension books a permanent zero `skipped` row for every round that settles while it lasts; lifting it does NOT
 * catch those up. A hold (`under_review`) books nothing, so the held rounds ARE caught up when the hold is released.
 */
export function affiliateStatusEffect(action: AffiliateAction, from: AffiliateAdminStatus): string {
  if (action === 'suspend') {
    return 'Commission stops accruing. Every round that settles while the affiliate is suspended is booked as a skipped row of 0.00 for good: lifting the suspension later does not catch those rounds up. Existing accrual rows and balances are never changed.';
  }
  if (action === 'review') {
    return 'New commission waits until the hold is released. Rounds that settle meanwhile are not booked yet and are caught up when the affiliate is released. Nothing already accrued changes.';
  }
  return from === 'suspended'
    ? 'Commission accrues again from the next accrual run. Rounds that settled during the suspension stay skipped at 0.00: they are not caught up. Nothing already accrued changes.'
    : 'The hold is released: rounds that settled while the affiliate was under review are caught up at the next accrual run. Nothing already accrued changes.';
}

export const affiliateStatsQuerySchema = z.object({
  range: z.enum(['7d', '30d', '90d']).default('30d'),
});

export const affiliateCommissionsQuerySchema = paginationQuerySchema.extend({
  /** UTC month, 2026-11. Default: the current month. */
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
});

export const PAYOUT_QUERY_STATUSES = ['requested', 'approved', 'rejected', 'cancelled', 'paid'] as const;
export const affiliatePayoutsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(PAYOUT_QUERY_STATUSES).optional(),
});

/**
 * What a REJECTED request tells the player. The player sees exactly the category the admin chose (never the admin's written
 * reason, which is for admins only). There is NO default and no free text: the proposer must pick one. An approval has no
 * player-visible reason (the player only sees "Approved"), so it takes no category.
 */
export const PAYOUT_REJECT_CATEGORIES = ['Minimum or KYC not met', 'Affiliate review open', 'Other'] as const;
export type PayoutRejectCategory = (typeof PAYOUT_REJECT_CATEGORIES)[number];
/** What the player is told when an old proposal carries no valid category (never an admin-typed string). */
export const PAYOUT_REJECT_FALLBACK = 'Declined after review';
/** The first admin proposes the decision (reason + fresh 2FA); a different admin must confirm it. */
export const payoutProposalSchema = z
  .strictObject({
    decision: z.enum(['approve', 'reject']),
    /** Admin-only written reason (audit log, four-eyes inbox). Never shown to the player. */
    reason: adminReasonSchema,
    /** Reject only: the player-visible category. Required for a rejection, refused for an approval. */
    reasonCategory: z.enum(PAYOUT_REJECT_CATEGORIES).optional(),
    mfaCode: totpCodeSchema,
  })
  .superRefine((v, ctx) => {
    if (v.decision === 'reject' && !v.reasonCategory) {
      ctx.addIssue({ code: 'custom', path: ['reasonCategory'], message: 'Choose why the player is told' });
    }
    if (v.decision === 'approve' && v.reasonCategory) {
      ctx.addIssue({
        code: 'custom',
        path: ['reasonCategory'],
        message: 'An approval has no player-visible reason category',
      });
    }
  });
export type PayoutProposal = z.infer<typeof payoutProposalSchema>;
/** The second admin confirms (`approve`) or declines (`reject`) the proposal, with their own reason + fresh 2FA. */
export const payoutProposalDecisionSchema = z.strictObject({
  decision: z.enum(['approve', 'reject']),
  reason: adminReasonSchema,
  mfaCode: totpCodeSchema,
});
export type PayoutProposalDecision = z.infer<typeof payoutProposalDecisionSchema>;
export const payoutProposalWithdrawSchema = z.strictObject({ reason: adminReasonSchema });

export const FRAUD_CASE_STATUSES = ['open', 'monitoring', 'escalated', 'dismissed', 'confirmed'] as const;
export type FraudCaseStatus = (typeof FRAUD_CASE_STATUSES)[number];
export const FRAUD_CASE_STATUS_LABEL: Record<FraudCaseStatus, string> = {
  open: 'Open',
  monitoring: 'Monitoring',
  escalated: 'Escalated',
  dismissed: 'Dismissed',
  confirmed: 'Confirmed',
};
export const fraudCasesQuerySchema = paginationQuerySchema.extend({
  status: z.enum(FRAUD_CASE_STATUSES).optional(),
  /** `closed` = dismissed + confirmed; `active` = open + monitoring + escalated. */
  group: z.enum(['active', 'closed']).optional(),
});
export const FRAUD_ACTIONS = ['note', 'keep_hold', 'escalate', 'dismiss', 'confirm'] as const;
export type FraudAction = (typeof FRAUD_ACTIONS)[number];
/**
 * Every decision needs a reason. The two decisions that CLOSE a case need a fresh authenticator code as well: confirming
 * (voids the referral) and dismissing (releases the held referral, so commission flows). Dismissing is a RELEASE decision
 * (`affiliates.release`: Compliance + Super Admin); note / keep hold / escalate stay `affiliates.manage` with a reason.
 */
export const fraudCaseActionSchema = z
  .strictObject({
    action: z.enum(FRAUD_ACTIONS),
    reason: adminReasonSchema,
    mfaCode: totpCodeSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.action === 'confirm' && !v.mfaCode) {
      ctx.addIssue({ code: 'custom', path: ['mfaCode'], message: 'Confirming a case needs a fresh authenticator code' });
    }
    if (v.action === 'dismiss' && !v.mfaCode) {
      ctx.addIssue({ code: 'custom', path: ['mfaCode'], message: 'Dismissing a case releases the hold and needs a fresh authenticator code' });
    }
  });
/** Which permission each fraud action needs (dismiss = release). */
export const FRAUD_ACTION_PERMISSION: Record<FraudAction, 'affiliates.manage' | 'affiliates.release'> = {
  note: 'affiliates.manage',
  keep_hold: 'affiliates.manage',
  escalate: 'affiliates.manage',
  dismiss: 'affiliates.release',
  confirm: 'affiliates.manage',
};
export type FraudCaseAction = z.infer<typeof fraudCaseActionSchema>;

export const GROWTH_EXPORT_DATASETS = ['affiliates', 'commissions', 'payouts', 'fraud', 'consent'] as const;
export const growthExportSchema = z.strictObject({
  dataset: z.enum(GROWTH_EXPORT_DATASETS),
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  reason: adminReasonSchema,
});
export type GrowthExport = z.infer<typeof growthExportSchema>;

// ── marketing ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const MARKETING_ITEM_STATES = [
  'draft',
  'in_review',
  'changes_requested',
  'scheduled',
  'live',
  'ended',
  'retired',
] as const;
export type MarketingItemState = (typeof MARKETING_ITEM_STATES)[number];
export const MARKETING_STATE_LABEL: Record<MarketingItemState, string> = {
  draft: 'Draft',
  in_review: 'In review',
  changes_requested: 'Changes requested',
  scheduled: 'Scheduled',
  live: 'Live',
  ended: 'Ended',
  retired: 'Retired',
};

export const marketingListQuerySchema = z.object({
  kind: z.enum(MARKETING_KINDS),
  state: z.enum(MARKETING_ITEM_STATES).optional(),
});

/** POST /admin/marketing/items — a new item starts as draft v1. `content` is validated per kind by the API. */
export const marketingCreateSchema = z.strictObject({
  kind: z.enum(MARKETING_KINDS),
  content: z.record(z.string(), z.unknown()),
  /** Change note (audit). */
  reason: adminReasonSchema,
});
export type MarketingCreate = z.infer<typeof marketingCreateSchema>;

/**
 * POST /admin/marketing/items/:id/versions — save content. While the latest version is a draft it is updated in place;
 * after it was submitted (or approved) a NEW draft version is created from it. `baseVersion` guards against two editors.
 */
export const marketingSaveSchema = z.strictObject({
  content: z.record(z.string(), z.unknown()),
  baseVersion: z.number().int().min(1),
  reason: adminReasonSchema,
});
export type MarketingSave = z.infer<typeof marketingSaveSchema>;

export const marketingSubmitSchema = z.strictObject({
  version: z.number().int().min(1),
  /** Note to the reviewer. */
  reason: adminReasonSchema,
});
export type MarketingSubmit = z.infer<typeof marketingSubmitSchema>;

export const marketingReviewSchema = z
  .strictObject({
    version: z.number().int().min(1),
    decision: z.enum(['approve', 'request_changes']),
    reason: adminReasonSchema,
    /** Approval: every checklist key ticked. */
    checklist: z.array(z.string().max(40)).max(20).default([]),
    /** Approval needs a fresh authenticator code. */
    mfaCode: totpCodeSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.decision === 'approve' && !v.mfaCode) {
      ctx.addIssue({ code: 'custom', path: ['mfaCode'], message: 'Approving needs a fresh authenticator code' });
    }
  });
export type MarketingReview = z.infer<typeof marketingReviewSchema>;

export const marketingRetireSchema = z.strictObject({ reason: adminReasonSchema });
export const marketingCommentSchema = z.strictObject({
  version: z.number().int().min(1),
  body: z.string().trim().min(2).max(500),
});
export const marketingAudienceQuerySchema = z.object({
  segment: z.enum(MARKETING_SEGMENTS),
  /** Notification campaigns count the opted-in group only. */
  marketing: z.enum(['true', 'false']).default('false'),
});

// ── view types (API ⇄ web) ──────────────────────────────────────────────────────────────────────────────────────────

export interface VersionView {
  version: number;
  status: VersionStatus;
  content: Record<string, unknown>;
  changeNote: string;
  author: { id: string; name: string };
  createdAt: string;
  submittedAt: string | null;
  submitNote: string | null;
  decidedAt: string | null;
  decidedBy: { id: string; name: string } | null;
  decisionReason: string | null;
  /** Report stored when the version was submitted / decided (the live report is on the item). */
  findings: MarketingCheckReport | null;
}

export interface CommentView {
  id: string;
  version: number;
  body: string;
  author: { id: string; name: string };
  createdAt: string;
}

export interface MarketingItemRow {
  id: string;
  kind: MarketingKind;
  ref: string;
  title: string;
  /** Kind-specific one-liners (key terms, schedule, audience …) for the list. */
  summary: string;
  detail: string | null;
  state: MarketingItemState;
  /** The version shown in the row: the latest. */
  latestVersion: number;
  liveVersion: number | null;
  schedule: Schedule;
  audience: string | null;
  review: { status: VersionStatus; by: string | null; at: string | null; submittedAt: string | null };
  author: string;
  updatedAt: string;
}

export interface MarketingItemDetail extends MarketingItemRow {
  versions: VersionView[];
  /** Live checks of the latest version (recomputed on every read). */
  report: MarketingCheckReport;
  comments: CommentView[];
  /**
   * The checklist the reviewer must tick in full to approve THIS kind of item (the server's own list: an announcement has one item
   * more than the other kinds — "this really is a service notice, not a promotion"). Older servers omit it: use `REVIEW_CHECKLIST`.
   */
  reviewChecklist?: { key: string; label: string }[];
  /** What this admin can do with the latest version right now. */
  you: {
    canEdit: boolean;
    canSubmit: boolean;
    canReview: boolean;
    canRetire: boolean;
    /** Why a review action is unavailable (self-review, missing permission …). */
    reviewBlockedReason: string | null;
  };
  linkedPromotion: { ref: string; title: string; approved: boolean; keyTerms: KeyTerms | null } | null;
  auditTrail: { seq: string; action: string; actor: string | null; reason: string | null; hash: string; at: string }[];
  retired: { at: string; by: string | null; reason: string | null } | null;
}

export interface MarketingSummary {
  counts: Record<MarketingKind, { total: number; live: number; inReview: number; changesRequested: number }>;
  /** The reviewer queue, oldest submission first, CAPPED at `reviewQueueLimit` rows (retired items are not in it). */
  reviewQueue: MarketingItemRow[];
  /** How many items wait for review in all (the queue below shows `min(total, limit)` of them: "showing 50 of N"). */
  reviewQueueTotal: number;
  reviewQueueLimit: number;
  /** `reviewQueueTotal > reviewQueue.length`: newer submissions are NOT in the list yet. */
  reviewQueueTruncated: boolean;
}
