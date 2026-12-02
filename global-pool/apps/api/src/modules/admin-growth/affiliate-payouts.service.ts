import { Injectable } from '@nestjs/common';
import type { AdminApproval } from '@prisma/client';
import { Prisma } from '@prisma/client';
import {
  PAYOUT_EXECUTION_DISABLED,
  REFERRAL_PROGRAM,
  kycAtLeast,
  type KycLevelKey,
  type PayoutStatus,
} from '@gp/shared/referrals';
import {
  PAYOUT_REJECT_CATEGORIES,
  PAYOUT_REJECT_FALLBACK,
  type PayoutProposal,
  type PayoutProposalDecision,
  type PayoutRejectCategory,
} from '@gp/shared/schemas';

import { AppError, notFound } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { addHours } from '../../common/time';
import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { AdminSecurityService } from '../admin/admin-security.service';
import { approvalRef } from '../admin/four-eyes.service';
import {
  REQUESTER_NOTE,
  assertRequesterStillValid,
  claimUnexpiredApproval,
  expireLapsedApprovals,
  lockProposal,
  requesterStatesOf,
  type RequesterState,
} from '../admin/four-eyes-support';
import { AuditService } from '../audit/audit.service';
import { credits } from './growth-common';

export const PAYOUT_APPROVE_ACTION = 'affiliates.payout.approve';
export const PAYOUT_REJECT_ACTION = 'affiliates.payout.reject';
const ACTIONS = [PAYOUT_APPROVE_ACTION, PAYOUT_REJECT_ACTION];
export const PAYOUT_PROPOSAL_TTL_HOURS = 24;
const PERMISSION = 'affiliates.payouts.approve' as const;
/** One lock key for both decisions: a request has ONE open proposal, approve or reject. */
const PROPOSAL_LOCK = 'affiliates.payout.proposal';

type Dtext = { toString(): string } | null;
const PEOPLE = {
  requestedBy: {
    select: { id: true, name: true, title: true, roles: { select: { role: { select: { key: true } } } } },
  },
  decidedBy: { select: { id: true, name: true, title: true } },
} as const;
type ApprovalWithPeople = AdminApproval & {
  requestedBy: { id: string; name: string; title: string | null; roles: { role: { key: string } }[] };
  decidedBy: { id: string; name: string; title: string | null } | null;
};
const payloadOf = (a: AdminApproval): Record<string, unknown> =>
  a.payload && typeof a.payload === 'object' && !Array.isArray(a.payload) ? a.payload : {};

export interface Precheck {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
  /** What is wrong when `ok` is false, worded as the FAILURE ("a fraud case is open"), never as the requirement. */
  blocker: string | null;
}

interface PayoutRow {
  id: string;
  reference: string;
  user_id: string;
  amount: Dtext;
  status: string;
  kyc_at_request: string;
  created_at: Date;
  decided_at: Date | null;
  reason: string | null;
  is_demo: boolean;
  handle: string | null;
  public_id: string;
  kyc_now: string | null;
  aff_status: string;
  open_cases: number;
  excluded: boolean;
  suspended: boolean;
}

const PAYOUT_SELECT = Prisma.sql`
  SELECT p.id::text AS id, p.reference, p.user_id::text AS user_id, p.amount, p.status, p.kyc_level_at_request AS kyc_at_request,
         p.created_at, p.decided_at, p.reason, p.is_demo, u.handle, u.public_id, pr.kyc_level::text AS kyc_now,
         COALESCE(s.status, 'active') AS aff_status,
         (SELECT count(*)::int FROM referral_fraud_flags f JOIN affiliate_fraud_cases fc ON fc.flag_id = f.id
           WHERE f.referrer_user_id = p.user_id AND fc.status IN ('open', 'monitoring', 'escalated')) AS open_cases,
         EXISTS (SELECT 1 FROM responsible_gaming_self_exclusions x WHERE x.user_id = p.user_id AND x.starts_at <= (now() AT TIME ZONE 'UTC')
                   AND (x.ends_at IS NULL OR x.ends_at > (now() AT TIME ZONE 'UTC')
                        OR (x.duration IN ('6m', '1y', '5y') AND x.reopened_at IS NULL))) AS excluded,
         EXISTS (SELECT 1 FROM user_restrictions r WHERE r.user_id = p.user_id AND r.lifted_at IS NULL AND r.type = 'account_suspended') AS suspended
    FROM referral_payout_requests p
    JOIN users u ON u.id = p.user_id
    LEFT JOIN user_profiles pr ON pr.user_id = p.user_id
    LEFT JOIN affiliate_admin_states s ON s.user_id = p.user_id`;

/**
 * Self-exclusion and cooling-off are the player's most private protective facts: the register is read by `rg.read` AND `aml.read`
 * only (fx8). A payout pre-check names a PLAYER, so it must not leak the register to the other holders of `affiliates.read` (Marketing,
 * Finance, the Read-only auditor): they see a neutral eligibility row; Compliance and Super Admin keep the detail (fx12, security#2).
 */
export const canSeeRgDetail = (admin: Pick<AuthAdmin, 'permissions'>): boolean =>
  admin.permissions.includes('rg.read') && admin.permissions.includes('aml.read');

/**
 * The checks an APPROVAL needs (a rejection needs none). Evaluated again inside the confirming transaction.
 * `rgDetail` = the reader may see WHY. A reader WITHOUT it (Marketing, Finance, the Read-only auditor) gets ONE combined row,
 * "Payout eligibility", that folds the self-exclusion / cooling-off fact together with the open-fraud-case and suspended-account
 * facts (fx14, verify3 security#1): when that row fails nobody can tell which of the three it is — a separate row existing only for
 * the self-exclusion fact told a reader that a failure there meant "this affiliate is self-excluded". The server-side refusal does
 * not depend on who asks, and its message for such a reader is the same neutral sentence.
 */
export function prechecks(
  r: Pick<PayoutRow, 'status' | 'aff_status' | 'kyc_now' | 'open_cases' | 'excluded' | 'suspended'>,
  rgDetail: boolean,
): Precheck[] {
  const kyc = (r.kyc_now ?? 'none') as KycLevelKey;
  const kycLevel = REFERRAL_PROGRAM.minKycToPayout.replace('level_', 'level ');
  const check = (key: string, label: string, ok: boolean, detail: string, blocker: string): Precheck => ({
    key,
    label,
    ok,
    detail,
    blocker: ok ? null : blocker,
  });
  const head = [
    check('open', 'Request is open', r.status === 'requested', r.status === 'requested' ? 'requested' : r.status, `the request is already ${r.status}`),
    check(
      'affiliate',
      'Affiliate active',
      r.aff_status === 'active',
      r.aff_status === 'active' ? 'active' : r.aff_status.replace('_', ' '),
      `the affiliate is ${r.aff_status.replace('_', ' ')}`,
    ),
    check('kyc', `KYC ${kycLevel}`, kycAtLeast(kyc, REFERRAL_PROGRAM.minKycToPayout), kyc.replace('_', ' '), `the affiliate's KYC is below ${kycLevel}`),
  ];
  if (!rgDetail) {
    const eligible = r.open_cases === 0 && !r.excluded && !r.suspended;
    return [
      ...head,
      check('eligibility', 'Payout eligibility', eligible, eligible ? 'clear' : 'Eligibility check failed', 'the affiliate is not eligible for payout'),
    ];
  }
  return [
    ...head,
    check('cases', 'No open fraud case', r.open_cases === 0, r.open_cases === 0 ? 'none' : `${r.open_cases} open`, 'a fraud case is open'),
    check('rg', 'Not self-excluded or cooling off', !r.excluded, r.excluded ? 'excluded' : 'clear', 'the affiliate is self-excluded or cooling off'),
    check('account', 'Account not suspended', !r.suspended, r.suspended ? 'suspended' : 'clear', 'the account is suspended'),
  ];
}

/** The refusal sentence of a failed approval pre-check: "PO-1006 cannot be approved while a fraud case is open". */
export function approvalBlockedMessage(reference: string, checks: readonly Precheck[]): string {
  const blockers = checks.filter((c) => !c.ok).map((c) => c.blocker ?? c.label.toLowerCase());
  return `${reference} cannot be approved while ${blockers.join(' and ')}`;
}

/**
 * ADM-A4 Payouts. A payout request (player side) is a record that reserves DEMO credits of commission. An admin with
 * `affiliates.payouts.approve` PROPOSES a decision (approve or reject) with a written reason and a fresh authenticator code;
 * a SECOND, DIFFERENT admin with the same permission confirms or declines the proposal with their own reason and code.
 * Only the confirmed decision moves the request (requested → approved | rejected; this service writes nothing else, and the database refuses `paid` unless a session opts in with `gp.real_money_payouts`, which nothing here sets).
 * APPROVAL ONLY MARKS THE REQUEST APPROVED: nothing is transferred, credited or converted — execution is disabled while
 * REAL_MONEY_ENABLED=false and there is no route that marks a request paid or edits an amount. A proposal nobody decides
 * expires and changes nothing.
 */
@Injectable()
export class AffiliatePayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly security: AdminSecurityService,
    private readonly audit: AuditService,
  ) {}

  // ── reads ────────────────────────────────────────────────────────────────────────────────────

  async list(admin: AuthAdmin, query: { status?: PayoutStatus; page: number; pageSize: number }, now = new Date()) {
    await this.prisma.tx((tx) => this.expireStale(tx, now));
    const where = query.status ? Prisma.sql`WHERE p.status = ${query.status}` : Prisma.empty;
    const [rows, total, kpi] = await Promise.all([
      this.prisma.$queryRaw<PayoutRow[]>(Prisma.sql`
        ${PAYOUT_SELECT} ${where}
        ORDER BY (CASE p.status WHEN 'requested' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END), p.created_at DESC
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`),
      this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM referral_payout_requests p ${where}`),
      this.prisma.$queryRaw<
        { requested_n: number; requested_amt: Dtext; approved_n: number; approved_amt: Dtext; rejected_n: number; decided_at: Date | null }[]
      >(Prisma.sql`
        SELECT count(*) FILTER (WHERE status = 'requested')::int AS requested_n,
               COALESCE(sum(amount) FILTER (WHERE status = 'requested'), 0) AS requested_amt,
               count(*) FILTER (WHERE status = 'approved')::int AS approved_n,
               COALESCE(sum(amount) FILTER (WHERE status = 'approved'), 0) AS approved_amt,
               count(*) FILTER (WHERE status = 'rejected' AND decided_at >= ((now() AT TIME ZONE 'UTC') - interval '30 days'))::int AS rejected_n,
               max(decided_at) AS decided_at
          FROM referral_payout_requests`),
    ]);
    const ids = rows.map((r) => r.id);
    const approvals: ApprovalWithPeople[] = ids.length
      ? await this.prisma.adminApproval.findMany({
          where: { action: { in: ACTIONS }, targetId: { in: ids } },
          include: PEOPLE,
          orderBy: { createdAt: 'desc' },
        })
      : [];
    const byTarget = new Map<string, ApprovalWithPeople[]>();
    for (const a of approvals) byTarget.set(a.targetId, [...(byTarget.get(a.targetId) ?? []), a]);
    // verify3 power#3: is the admin who proposed each decision still active and still holding the payout permission?
    const requesterStates = await requesterStatesOf(this.prisma, approvals, () => ({ permission: PERMISSION }));
    const [pendingCount, eligible] = await Promise.all([
      this.prisma.adminApproval.count({ where: { status: 'pending', action: { in: ACTIONS } } }),
      this.eligibleApprovers(),
    ]);
    const held = await this.prisma.$queryRaw<{ n: number; amt: Dtext }[]>(Prisma.sql`
      SELECT count(*)::int AS n, COALESCE(sum(p.amount), 0) AS amt
        FROM referral_payout_requests p
        LEFT JOIN affiliate_admin_states s ON s.user_id = p.user_id
       WHERE p.status = 'requested'
         AND (COALESCE(s.status, 'active') <> 'active'
              OR EXISTS (SELECT 1 FROM referral_fraud_flags f JOIN affiliate_fraud_cases fc ON fc.flag_id = f.id
                          WHERE f.referrer_user_id = p.user_id AND fc.status IN ('open', 'monitoring', 'escalated')))`);
    const k = kpi[0]!;
    return {
      currency: 'DEMO' as const,
      label: 'DEMO credits · no cash value',
      generatedAt: now.toISOString(),
      executionDisabled: true,
      executionNote: `${PAYOUT_EXECUTION_DISABLED} Approval only marks a request approved; nothing is transferred, credited or converted.`,
      kpis: {
        toDecide: { count: k.requested_n, amount: credits(k.requested_amt) },
        approved: { count: k.approved_n, amount: credits(k.approved_amt) },
        awaitingSecond: pendingCount,
        onHold: { count: held[0]!.n, amount: credits(held[0]!.amt) },
        rejected30: k.rejected_n,
        lastDecisionAt: k.decided_at?.toISOString() ?? null,
      },
      eligibleApprovers: eligible,
      rules: [
        `Minimum request ${REFERRAL_PROGRAM.minimumPayout} DEMO credits and KYC ${REFERRAL_PROGRAM.minKycToPayout.replace('level_', 'level ')} are enforced when the player asks.`,
        'Two different admins decide every request, each with a written reason and a fresh authenticator code.',
        'An open fraud case, a suspended or under-review affiliate, a self-exclusion or a suspended account blocks an approval; a rejection is always possible.',
        'Approval only marks the request approved. Execution is disabled in this DEMO build and there is no route that pays out.',
      ],
      total: total[0]?.n ?? 0,
      page: query.page,
      pageSize: query.pageSize,
      items: rows.map((r) => {
        const list = byTarget.get(r.id) ?? [];
        const pending = list.find((a) => a.status === 'pending' && !this.lapsed(a, now));
        const checks = prechecks(r, canSeeRgDetail(admin));
        return {
          id: r.id,
          reference: r.reference,
          amount: credits(r.amount),
          status: r.status as PayoutStatus,
          requestedAt: r.created_at.toISOString(),
          decidedAt: r.decided_at?.toISOString() ?? null,
          kycAtRequest: r.kyc_at_request,
          affiliate: { userId: r.user_id, handle: r.handle, publicId: r.public_id, status: r.aff_status },
          prechecks: checks,
          canApprove: checks.every((c) => c.ok),
          isDemo: r.is_demo,
          proposal: pending ? this.view(pending, admin, now, requesterStates.get(pending.id)) : null,
          history: list
            .filter((a) => a.id !== pending?.id)
            .slice(0, 4)
            .map((a) => this.view(a, admin, now, requesterStates.get(a.id))),
        };
      }),
    };
  }

  private lapsed(a: AdminApproval, now: Date) {
    const v = payloadOf(a).expiresAt;
    return a.status === 'pending' && typeof v === 'string' && new Date(v) <= now;
  }

  private view(a: ApprovalWithPeople, admin: AuthAdmin, now: Date, requesterState: RequesterState = 'active') {
    const p = payloadOf(a);
    const lapsed = this.lapsed(a, now);
    const isRequester = a.requestedByAdminId === admin.id;
    const canDecide = !isRequester && admin.permissions.includes(PERMISSION);
    return {
      approvalId: a.id,
      approvalRef: approvalRef(a.id),
      decision: (a.action === PAYOUT_APPROVE_ACTION ? 'approve' : 'reject'),
      status: (lapsed ? 'expired' : a.status),
      reason: a.requestReason,
      reasonCategory: typeof p.reasonCategory === 'string' ? p.reasonCategory : null,
      requestedBy: { id: a.requestedBy.id, name: a.requestedBy.name, title: a.requestedBy.title },
      requestedAt: a.createdAt.toISOString(),
      expiresAt: typeof p.expiresAt === 'string' ? p.expiresAt : null,
      decidedBy: a.decidedBy,
      decisionReason: a.decisionReason,
      decidedAt: a.decidedAt?.toISOString() ?? null,
      yourRole: (a.status !== 'pending' || lapsed
        ? 'decided'
        : isRequester
          ? 'requester'
          : canDecide
            ? 'can_decide'
            : 'not_eligible'),
      /** fx14 (power#3): `disabled` / `lost_permission` = the proposal can be declined but not approved (409 REQUESTER_*). */
      requesterState,
      requesterNote: requesterState === 'active' ? null : REQUESTER_NOTE[requesterState],
    };
  }

  async eligibleApprovers() {
    return this.prisma.adminUser.findMany({
      where: {
        status: 'active',
        roles: { some: { role: { permissions: { some: { permission: { key: PERMISSION } } } } } },
      },
      select: { id: true, name: true, title: true },
      orderBy: { name: 'asc' },
    });
  }

  /**
   * Lazy expiry of this module's proposals (a proposal nobody decides changes nothing): one UPDATE … RETURNING, audit rows
   * afterwards (fx8's lock order: approval rows → audit chain, so a concurrent decision cannot deadlock with it).
   */
  async expireStale(tx: Tx, now = new Date()): Promise<void> {
    await expireLapsedApprovals(tx, this.audit, { actions: ACTIONS, now });
  }

  // ── proposals ────────────────────────────────────────────────────────────────────────────────

  async propose(admin: AuthAdmin, payoutId: string, input: PayoutProposal, meta: RequestMeta) {
    const [row] = await this.prisma.$queryRaw<PayoutRow[]>(Prisma.sql`${PAYOUT_SELECT} WHERE p.id = ${payoutId}::uuid`);
    if (!row) throw notFound('Payout request');
    if (row.status !== 'requested') {
      throw new AppError('CONFLICT', `${row.reference} is already ${row.status}`, { status: row.status });
    }
    if (input.decision === 'approve') this.assertApprovable(row, admin);
    // the player is only ever told a category the proposer CHOSE from the list (the schema refuses the rest; this is the backstop)
    if (input.decision === 'reject' && !(PAYOUT_REJECT_CATEGORIES as readonly string[]).includes(input.reasonCategory ?? '')) {
      throw new AppError('VALIDATION_FAILED', 'Choose why the player is told', { field: 'reasonCategory' });
    }
    if (input.decision === 'approve' && input.reasonCategory) {
      throw new AppError('VALIDATION_FAILED', 'An approval has no player-visible reason category', { field: 'reasonCategory' });
    }
    // an open proposal is refused BEFORE a code is consumed (the same check runs again inside the transaction for races)
    const open = await this.prisma.adminApproval.findFirst({
      where: { status: 'pending', action: { in: ACTIONS }, targetType: 'referral_payout', targetId: payoutId },
    });
    if (open && !this.lapsed(open, new Date())) {
      throw new AppError('CONFLICT', 'A proposal for this request already waits for a second admin', {
        approvalId: open.id,
        ref: approvalRef(open.id),
      });
    }
    await this.security.assertSensitive(admin, PERMISSION, { reason: input.reason, mfaCode: input.mfaCode });
    const now = new Date();
    const expiresAt = addHours(now, PAYOUT_PROPOSAL_TTL_HOURS);
    return this.prisma.tx(async (tx) => {
      // one open proposal per request, whichever decision it proposes: serialise the proposers FIRST (fx8 four-eyes-support)
      await lockProposal(tx, PROPOSAL_LOCK, 'referral_payout', payoutId);
      await this.expireStale(tx, now);
      const open = await tx.adminApproval.findFirst({
        where: { status: 'pending', action: { in: ACTIONS }, targetType: 'referral_payout', targetId: payoutId },
      });
      if (open) {
        throw new AppError('CONFLICT', 'A proposal for this request already waits for a second admin', {
          approvalId: open.id,
          ref: approvalRef(open.id),
        });
      }
      const approval = await tx.adminApproval.create({
        data: {
          action: input.decision === 'approve' ? PAYOUT_APPROVE_ACTION : PAYOUT_REJECT_ACTION,
          targetType: 'referral_payout',
          targetId: payoutId,
          requestedByAdminId: admin.id,
          requestReason: input.reason,
          payload: {
            decision: input.decision,
            reference: row.reference,
            amount: credits(row.amount),
            userId: row.user_id,
            handle: row.handle,
            reasonCategory: input.reasonCategory ?? null,
            expiresAt: expiresAt.toISOString(),
            decideAt: '/admin/affiliates/payouts',
            executes: false,
          },
        },
      });
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'affiliates.payout.proposed',
          targetType: 'referral_payout',
          targetId: payoutId,
          reason: input.reason,
          outcome: 'pending_approval',
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: approval.id,
            approvalRef: approvalRef(approval.id),
            decision: input.decision,
            reference: row.reference,
            amount: credits(row.amount),
            reasonCategory: input.reasonCategory ?? null,
          },
        },
        tx,
      );
      return {
        status: 'pending_approval' as const,
        approvalId: approval.id,
        approvalRef: approvalRef(approval.id),
        expiresAt: expiresAt.toISOString(),
        auditSeq: entry.seq,
        note: 'Nothing changes until a second admin confirms. The request stays as it is.',
      };
    });
  }

  private assertApprovable(row: PayoutRow, admin: AuthAdmin) {
    const checks = prechecks(row, canSeeRgDetail(admin));
    const failed = checks.filter((c) => !c.ok);
    if (failed.length > 0) {
      throw new AppError('CONFLICT', approvalBlockedMessage(row.reference, checks), {
        reason: 'PRECHECK_FAILED',
        failed: failed.map((f) => f.key),
      });
    }
  }

  async decide(admin: AuthAdmin, approvalId: string, input: PayoutProposalDecision, meta: RequestMeta) {
    if (!admin.permissions.includes(PERMISSION)) {
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', { missingPermissions: [PERMISSION] });
    }
    await this.prisma.tx((tx) => this.expireStale(tx));
    const approval = await this.loadOwn(approvalId);
    if (approval.status === 'expired') throw new AppError('CONFLICT', 'This proposal expired — nothing was changed', { status: 'expired' });
    if (approval.status !== 'pending') throw new AppError('CONFLICT', `This proposal is already ${approval.status}`, { status: approval.status });
    if (approval.requestedByAdminId === admin.id) {
      throw new AppError('FORBIDDEN', 'Four-eyes rule: a different admin must decide this proposal', { reason: 'self_approval' });
    }
    // verify3 power#3: applying a proposal needs a proposer who is still active and still holds the payout permission (declining stays open)
    if (input.decision === 'approve') await assertRequesterStillValid(this.prisma, approval, { permission: PERMISSION });
    await this.security.assertSensitive(admin, PERMISSION, { reason: input.reason, mfaCode: input.mfaCode });
    const p = payloadOf(approval);
    const proposed = (approval.action === PAYOUT_APPROVE_ACTION ? 'approve' : 'reject');
    const now = new Date();
    return this.prisma.tx(async (tx) => {
      if (input.decision === 'approve') await assertRequesterStillValid(tx, approval, { permission: PERMISSION });
      // the claim carries the expiry predicate too (fx12, power#9), like the chain and Compliance modules
      const claimed = await claimUnexpiredApproval(tx, {
        id: approval.id,
        status: input.decision === 'approve' ? 'approved' : 'rejected',
        decidedByAdminId: admin.id,
        decisionReason: input.reason,
        ttlHours: PAYOUT_PROPOSAL_TTL_HOURS,
        now,
      });
      if (claimed !== 1) {
        const current = await tx.adminApproval.findUnique({ where: { id: approval.id }, select: { status: true } });
        throw new AppError(
          'CONFLICT',
          current?.status === 'pending' ? 'This proposal expired — nothing was changed' : 'This proposal was already decided',
          current?.status === 'pending' ? { status: 'expired' } : undefined,
        );
      }
      let applied: Record<string, unknown> = { applied: false };
      if (input.decision === 'approve') {
        // lock the request, re-check everything, then move it (this service only ever writes requested → approved | rejected; the database
        // would also allow approved → rejected, and approved → paid only with the explicit `gp.real_money_payouts` opt-in that nothing here sets)
        await tx.$queryRaw(Prisma.sql`SELECT id FROM referral_payout_requests WHERE id = ${approval.targetId}::uuid FOR UPDATE`);
        const [row] = await tx.$queryRaw<PayoutRow[]>(Prisma.sql`${PAYOUT_SELECT} WHERE p.id = ${approval.targetId}::uuid`);
        if (!row) throw notFound('Payout request');
        if (row.status !== 'requested') {
          throw new AppError('CONFLICT', `${row.reference} is already ${row.status}`, { status: row.status });
        }
        if (proposed === 'approve') this.assertApprovable(row, admin);
        // what the player sees: exactly the category the proposer chose from the list (an old proposal with anything else
        // falls back to a neutral sentence — an admin-typed string never reaches the player)
        const playerReason =
          proposed === 'approve'
            ? 'Approved — execution is disabled in this DEMO build'
            : (PAYOUT_REJECT_CATEGORIES as readonly string[]).includes(String(p.reasonCategory))
              ? (p.reasonCategory as PayoutRejectCategory)
              : PAYOUT_REJECT_FALLBACK;
        await tx.referralPayoutRequest.update({
          where: { id: row.id },
          data: {
            status: proposed === 'approve' ? 'approved' : 'rejected',
            decidedAt: now,
            decidedByAdminId: admin.id,
            reason: playerReason,
          },
        });
        applied = { applied: true, requestStatus: proposed === 'approve' ? 'approved' : 'rejected', reference: row.reference, executed: false };
      }
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action:
            input.decision === 'approve'
              ? proposed === 'approve'
                ? 'affiliates.payout.approved'
                : 'affiliates.payout.rejected'
              : 'affiliates.payout.proposal_declined',
          targetType: 'referral_payout',
          targetId: approval.targetId,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: approval.id,
            approvalRef: approvalRef(approval.id),
            proposedBy: approval.requestedByAdminId,
            proposedReason: approval.requestReason,
            proposed,
            fourEyes: true,
            ...applied,
          },
        },
        tx,
      );
      return {
        decision: input.decision,
        proposed,
        approvalId: approval.id,
        approvalRef: approvalRef(approval.id),
        ...applied,
        auditSeq: entry.seq,
        note:
          input.decision === 'approve' && proposed === 'approve'
            ? `Marked approved. ${PAYOUT_EXECUTION_DISABLED} Nothing was paid.`
            : input.decision === 'approve'
              ? 'The request was rejected. The reserved amount is released.'
              : 'The proposal was declined. The request stays requested.',
      };
    });
  }

  async withdraw(admin: AuthAdmin, approvalId: string, reason: string, meta: RequestMeta) {
    const a = await this.loadOwn(approvalId);
    if (a.requestedByAdminId !== admin.id) throw new AppError('FORBIDDEN', 'Only the proposer can withdraw a proposal');
    return this.prisma.tx(async (tx) => {
      const claimed = await tx.adminApproval.updateMany({
        where: { id: a.id, status: 'pending' },
        data: { status: 'cancelled', decidedByAdminId: admin.id, decisionReason: reason, decidedAt: new Date() },
      });
      if (claimed.count !== 1) throw new AppError('CONFLICT', 'This proposal is no longer pending');
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'affiliates.payout.proposal_withdrawn',
          targetType: a.targetType,
          targetId: a.targetId,
          reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { approvalId: a.id, approvalRef: approvalRef(a.id), requestedAction: a.action },
        },
        tx,
      );
      return { status: 'cancelled' as const, approvalId: a.id, approvalRef: approvalRef(a.id), auditSeq: entry.seq };
    });
  }

  private async loadOwn(id: string): Promise<ApprovalWithPeople> {
    const a: ApprovalWithPeople | null = await this.prisma.adminApproval.findUnique({ where: { id }, include: PEOPLE });
    if (!a || !ACTIONS.includes(a.action)) throw notFound('Payout proposal');
    return a;
  }
}
