import { Injectable } from '@nestjs/common';
import type { AdminApproval } from '@prisma/client';
import type { Permission } from '@gp/shared/enums';
import {
  CHANGE_REQUEST_TTL_HOURS,
  type ChangeCancel,
  type ChangeDecision,
  type ChangeRequestKind,
  type ChangeRequestRow,
  type ChangeRequestStatus,
} from '@gp/shared/schemas';

import { AppError, notFound } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { addHours } from '../../common/time';
import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { approvalRef } from '../admin/four-eyes.service';
import {
  REQUESTER_NOTE,
  assertRequesterStillValid,
  expireLapsedApprovals,
  lockProposal,
  requesterStatesOf,
  type RequesterState,
} from '../admin/four-eyes-support';
import { AuditService } from '../audit/audit.service';
import { TotpService } from '../security/totp.service';

type Payload = Record<string, unknown>;

export interface ChangeDescription {
  title: string;
  target: { key: string; label: string; from: string | null; to: string | null };
  /** What approving WILL do (shown while pending). */
  pendingEffect: string;
  /** What approving did, when nothing more specific was recorded at execution time. */
  appliedEffect: string;
  rollout?: 'waiting' | 'applied' | null;
}

export interface ChangeExecution {
  tx: Tx;
  approval: AdminApproval;
  payload: Payload;
  approver: AuthAdmin;
  requesterName: string;
  decisionReason: string;
  meta: RequestMeta;
}

/**
 * One kind of four-eyes change request. The generic service handles permission, MFA, expiry, idempotency, dedupe, the
 * second-admin rule and the audit trail; a definition says what the request is and what approving it does — inside the
 * decision transaction, so the change and its audit rows commit together or not at all.
 */
export interface ChangeActionDef {
  action: string;
  targetType: string;
  kind: ChangeRequestKind;
  /** Needed to REQUEST and to DECIDE (a second admin holding it). */
  permission: Permission;
  /** Where the inbox sends a decider. */
  decideAt: string;
  /** Audit action prefix: `<prefix>.requested|approved|declined|withdrawn`. */
  auditPrefix: string;
  describe(a: { targetId: string; payload: Payload; status: ChangeRequestStatus }): ChangeDescription;
  /**
   * An extra rule on WHO may APPROVE (declining is never blocked by it), e.g. "a different role than the requester". Return the
   * refusal, or null. Evaluated in the request rows (`canDecide` / `cannotDecideBecause`) and again in `decide`, BEFORE a
   * one-time authenticator code is consumed.
   */
  approvalBlock?(ctx: { payload: Payload; approver: AuthAdmin }): { message: string; details?: Record<string, unknown> } | null;
  /** Runs the approved change; may throw an AppError (the whole decision then rolls back and stays pending). */
  execute(ctx: ChangeExecution): Promise<{ effect: string; result?: Payload }>;
  /** Runs AFTER the decision transaction committed (e.g. drop an in-process cache). Never changes persisted state. */
  afterCommit?(approval: AdminApproval): void | Promise<void>;
}

export interface NewChangeRequest {
  targetId: string;
  reason: string;
  reasonCategory?: string;
  mfaCode: string;
  idempotencyKey: string;
  payload: Payload;
  /** Same action + target + discriminator → only one pending request at a time. */
  dedupeKey: string;
}

const INCLUDE = {
  requestedBy: { select: { name: true } },
  decidedBy: { select: { name: true } },
} as const;
type ApprovalWithNames = AdminApproval & {
  requestedBy: { name: string };
  decidedBy: { name: string } | null;
};

const payloadOf = (a: AdminApproval): Payload =>
  a.payload && typeof a.payload === 'object' && !Array.isArray(a.payload) ? a.payload : {};
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/**
 * Generic four-eyes change requests for the admin Compliance and System sections (restricted countries, confirmed
 * sanctions matches, maintenance mode, feature flags, API-setting proposals). Requests live in `admin_approvals`
 * (listed in the four-eyes inbox with their `decideAt` page) and are DECIDED here — `POST /admin/approvals/:id/approve`
 * refuses them. Nothing changes until a different admin who holds the action's permission approves with their own
 * reason and a fresh 2FA code; a request lapses after `CHANGE_REQUEST_TTL_HOURS` and then changes nothing.
 */
@Injectable()
export class ChangeRequestsService {
  private readonly defs = new Map<string, ChangeActionDef>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly totp: TotpService,
  ) {}

  register(def: ChangeActionDef): void {
    this.defs.set(def.action, def);
  }

  private def(action: string): ChangeActionDef {
    const d = this.defs.get(action);
    if (!d) throw new AppError('INTERNAL_ERROR', `No handler for change request "${action}"`);
    return d;
  }

  isOwn(action: string): boolean {
    return this.defs.has(action);
  }

  private expiryOf(a: AdminApproval): Date {
    const v = str(payloadOf(a).expiresAt);
    return v ? new Date(v) : addHours(a.createdAt, CHANGE_REQUEST_TTL_HOURS);
  }

  private statusOf(a: AdminApproval, now = new Date()): ChangeRequestStatus {
    return a.status === 'pending' && this.expiryOf(a) <= now ? 'expired' : a.status;
  }

  // ── views ────────────────────────────────────────────────────────────────────────────────────

  toRow(
    a: ApprovalWithNames,
    admin: AuthAdmin | null,
    now = new Date(),
    requesterState: RequesterState = 'active',
  ): ChangeRequestRow {
    const def = this.def(a.action);
    const p = payloadOf(a);
    const status = this.statusOf(a, now);
    const d = def.describe({ targetId: a.targetId, payload: p, status });
    const requestedByMe = admin ? a.requestedByAdminId === admin.id : false;
    let cannot: string | null = null;
    if (status !== 'pending') cannot = `This request is ${status}.`;
    else if (admin && requestedByMe) cannot = 'You requested this change, so you can’t approve it.';
    else if (admin && !admin.permissions.includes(def.permission))
      cannot = 'Your role does not hold the permission needed to decide this request.';
    else if (admin) cannot = def.approvalBlock?.({ payload: p, approver: admin })?.message ?? null;
    const exec = p.execution && typeof p.execution === 'object' ? (p.execution as Payload) : null;
    const effect =
      status === 'pending'
        ? d.pendingEffect
        : status === 'approved'
          ? (str(exec?.effect) ?? d.appliedEffect)
          : status === 'expired'
            ? 'The request lapsed. Nothing was changed.'
            : 'Nothing was changed.';
    return {
      id: a.id,
      ref: approvalRef(a.id),
      kind: def.kind,
      status,
      title: d.title,
      target: d.target,
      requestedBy: a.requestedBy.name,
      requestedByMe,
      reason: a.requestReason,
      reasonCategory: str(p.reasonCategory),
      createdAt: a.createdAt.toISOString(),
      expiresAt: this.expiryOf(a).toISOString(),
      decidedBy: a.decidedBy?.name ?? null,
      decisionReason: a.decisionReason,
      decidedAt: a.decidedAt?.toISOString() ?? null,
      effect,
      rollout: d.rollout ?? null,
      canDecide: status === 'pending' && admin !== null && cannot === null,
      cannotDecideBecause: admin ? cannot : null,
      requesterState,
      requesterNote: requesterState === 'active' ? null : REQUESTER_NOTE[requesterState],
    };
  }

  async list(
    admin: AuthAdmin | null,
    actions: string[],
    opts: { take?: number; sinceDays?: number; pendingOnly?: boolean } = {},
  ): Promise<ChangeRequestRow[]> {
    const rows = await this.prisma.adminApproval.findMany({
      where: {
        action: { in: actions },
        ...(opts.pendingOnly ? { status: 'pending' } : {}),
        ...(opts.sinceDays
          ? { createdAt: { gte: new Date(Date.now() - opts.sinceDays * 86_400_000) } }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: opts.take ?? 30,
      include: INCLUDE,
    });
    const states = await requesterStatesOf(this.prisma, rows, (a) => ({ permission: this.def(a.action).permission }));
    return rows.map((a) => this.toRow(a, admin, new Date(), states.get(a.id) ?? 'active'));
  }

  /** target id → reference of the live pending request for it (for table rows). */
  async pendingRefs(action: string): Promise<Map<string, string>> {
    const rows = await this.prisma.adminApproval.findMany({
      where: { action, status: 'pending' },
      orderBy: { createdAt: 'asc' },
    });
    const now = new Date();
    return new Map(
      rows.filter((a) => this.expiryOf(a) > now).map((a) => [a.targetId, approvalRef(a.id)]),
    );
  }

  // ── guards ───────────────────────────────────────────────────────────────────────────────────

  private assertPermission(admin: AuthAdmin, def: ChangeActionDef, verb: 'request' | 'decide') {
    if (!admin.permissions.includes(def.permission)) {
      throw new AppError('FORBIDDEN', `Your role does not allow you to ${verb} this change`, {
        missingPermissions: [def.permission],
      });
    }
  }

  private async verifyMfa(admin: AuthAdmin, code: string) {
    await this.totp.verifyActive({ adminUserId: admin.id }, code, { allowBackup: false });
  }

  /** Mark a lapsed request expired (compare-and-set while still pending) with its system audit row. */
  private async expire(tx: Tx, a: AdminApproval): Promise<boolean> {
    const res = await tx.adminApproval.updateMany({
      where: { id: a.id, status: 'pending' },
      data: { status: 'expired' },
    });
    if (res.count !== 1) return false;
    await this.audit.record(
      {
        actorType: 'system',
        action: 'approval.expired',
        targetType: a.targetType,
        targetId: a.targetId,
        metadata: { approvalId: a.id, ref: approvalRef(a.id), requestedAction: a.action, expired: true },
      },
      tx,
    );
    return true;
  }

  // ── create ───────────────────────────────────────────────────────────────────────────────────

  async request(
    admin: AuthAdmin,
    action: string,
    input: NewChangeRequest,
    meta: RequestMeta,
  ): Promise<{ request: ChangeRequestRow; replayed: boolean }> {
    const def = this.def(action);
    this.assertPermission(admin, def, 'request');
    const replay = await this.prisma.adminApproval.findFirst({
      where: {
        action,
        requestedByAdminId: admin.id,
        payload: { path: ['idempotencyKey'], equals: input.idempotencyKey },
      },
      include: INCLUDE,
    });
    if (replay) {
      if (replay.targetId !== input.targetId || payloadOf(replay).dedupeKey !== input.dedupeKey)
        throw new AppError('IDEMPOTENCY_CONFLICT', 'This idempotency key was used for a different request');
      return { request: this.toRow(replay, admin), replayed: true };
    }
    const now = new Date();
    // Early, cheap refusal BEFORE a one-time authenticator code is consumed (re-checked under the lock below).
    const early = await this.prisma.adminApproval.findMany({
      where: { action, targetType: def.targetType, targetId: input.targetId, status: 'pending' },
    });
    const liveEarly = early.find(
      (e) => payloadOf(e).dedupeKey === input.dedupeKey && this.expiryOf(e) > now,
    );
    if (liveEarly)
      throw new AppError('CONFLICT', 'An identical request is already waiting for a second admin', {
        ref: approvalRef(liveEarly.id),
      });
    await this.verifyMfa(admin, input.mfaCode);
    const expiresAt = addHours(now, CHANGE_REQUEST_TTL_HOURS);
    const outcome = await this.prisma.tx(async (tx) => {
      // fx8 (power#6): one open request per (action, target) was check-then-insert. Serialise proposals first, then look again.
      await lockProposal(tx, action, def.targetType, input.targetId);
      const replayed = await tx.adminApproval.findFirst({
        where: {
          action,
          requestedByAdminId: admin.id,
          payload: { path: ['idempotencyKey'], equals: input.idempotencyKey },
        },
        include: INCLUDE,
      });
      if (replayed) {
        if (replayed.targetId !== input.targetId || payloadOf(replayed).dedupeKey !== input.dedupeKey)
          throw new AppError('IDEMPOTENCY_CONFLICT', 'This idempotency key was used for a different request');
        return { approval: replayed, replayed: true as const };
      }
      await expireLapsedApprovals(tx, this.audit, {
        actions: [action],
        now,
        expiryOf: (e) => this.expiryOf(e),
      });
      const pending = await tx.adminApproval.findMany({
        where: { action, targetType: def.targetType, targetId: input.targetId, status: 'pending' },
      });
      const live = pending.find(
        (e) => payloadOf(e).dedupeKey === input.dedupeKey && this.expiryOf(e) > now,
      );
      if (live)
        throw new AppError('CONFLICT', 'An identical request is already waiting for a second admin', {
          ref: approvalRef(live.id),
        });
      const approval = await tx.adminApproval.create({
        data: {
          action,
          targetType: def.targetType,
          targetId: input.targetId,
          requestedByAdminId: admin.id,
          requestReason: input.reason,
          payload: {
            ...input.payload,
            dedupeKey: input.dedupeKey,
            idempotencyKey: input.idempotencyKey,
            reasonCategory: input.reasonCategory ?? null,
            expiresAt: expiresAt.toISOString(),
            decideAt: def.decideAt,
          },
        },
        include: INCLUDE,
      });
      const d = def.describe({ targetId: approval.targetId, payload: payloadOf(approval), status: 'pending' });
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: `${def.auditPrefix}.requested`,
          targetType: def.targetType,
          targetId: input.targetId,
          reason: input.reason,
          outcome: 'pending_approval',
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: approval.id,
            ref: approvalRef(approval.id),
            title: d.title,
            from: d.target.from,
            to: d.target.to,
            expiresAt: expiresAt.toISOString(),
            effect: `none until a second admin approves — ${d.pendingEffect}`,
          },
        },
        tx,
      );
      return { approval, replayed: false as const };
    });
    return { request: this.toRow(outcome.approval, admin), replayed: outcome.replayed };
  }

  // ── decide / withdraw ────────────────────────────────────────────────────────────────────────

  /** `scope`: only requests of these kinds may be decided through the calling route (others answer 404). */
  async decide(
    admin: AuthAdmin,
    id: string,
    input: ChangeDecision,
    meta: RequestMeta,
    scope?: readonly ChangeRequestKind[],
  ) {
    const approval = await this.prisma.adminApproval.findUnique({ where: { id } });
    if (!approval || !this.defs.has(approval.action)) throw notFound('Change request');
    const def = this.def(approval.action);
    if (scope && !scope.includes(def.kind)) throw notFound('Change request');
    this.assertPermission(admin, def, 'decide');
    if (approval.status !== 'pending') throw new AppError('CONFLICT', `This request is ${approval.status}`);
    if (approval.requestedByAdminId === admin.id)
      throw new AppError('FORBIDDEN', 'Four-eyes rule: a different admin must decide this request', {
        reason: 'self_approval',
      });
    if (this.expiryOf(approval) <= new Date()) {
      await this.prisma.tx((tx) => this.expire(tx, approval));
      throw new AppError('CONFLICT', 'This request expired — ask for a new one');
    }
    if (input.decision === 'approve') {
      const block = def.approvalBlock?.({ payload: payloadOf(approval), approver: admin });
      if (block) throw new AppError('FORBIDDEN', block.message, { reason: 'approval_blocked', ...block.details });
    }
    // verify3 power#3: approving needs a requester who is still active and still holds the action's permission (declining stays open)
    if (input.decision === 'approve') await assertRequesterStillValid(this.prisma, approval, { permission: def.permission });
    await this.verifyMfa(admin, input.mfaCode);
    const approve = input.decision === 'approve';
    const cutoff = addHours(new Date(), -CHANGE_REQUEST_TTL_HOURS);
    const done = await this.prisma.tx(async (tx) => {
      if (approve) await assertRequesterStillValid(tx, approval, { permission: def.permission });
      const claimed = await tx.adminApproval.updateMany({
        where: { id: approval.id, status: 'pending', createdAt: { gt: cutoff } },
        data: {
          status: approve ? 'approved' : 'rejected',
          decidedByAdminId: admin.id,
          decisionReason: input.reason,
          decidedAt: new Date(),
        },
      });
      if (claimed.count !== 1) {
        const now = await tx.adminApproval.findUnique({ where: { id: approval.id }, select: { status: true } });
        throw new AppError(
          'CONFLICT',
          now?.status === 'pending' ? 'This request expired — ask for a new one' : 'This request was already decided',
        );
      }
      const requester = await tx.adminUser.findUniqueOrThrow({
        where: { id: approval.requestedByAdminId },
        select: { name: true },
      });
      let effect = 'Nothing was changed.';
      let result: Payload | undefined;
      if (approve) {
        const out = await def.execute({
          tx,
          approval,
          payload: payloadOf(approval),
          approver: admin,
          requesterName: requester.name,
          decisionReason: input.reason,
          meta,
        });
        effect = out.effect;
        result = out.result;
        await tx.adminApproval.update({
          where: { id: approval.id },
          data: {
            payload: {
              ...payloadOf(approval),
              execution: { at: new Date().toISOString(), effect, result: result ?? null },
            } as never,
          },
        });
      }
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: `${def.auditPrefix}.${approve ? 'approved' : 'declined'}`,
          targetType: def.targetType,
          targetId: approval.targetId,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: approval.id,
            ref: approvalRef(approval.id),
            requestedByAdminId: approval.requestedByAdminId,
            requestedBy: requester.name,
            requestReason: approval.requestReason,
            effect,
          },
        },
        tx,
      );
      return tx.adminApproval.findUniqueOrThrow({ where: { id: approval.id }, include: INCLUDE });
    });
    if (approve) await def.afterCommit?.(approval);
    return { request: this.toRow(done, admin) };
  }

  async cancel(
    admin: AuthAdmin,
    id: string,
    input: ChangeCancel,
    meta: RequestMeta,
    scope?: readonly ChangeRequestKind[],
  ) {
    const approval = await this.prisma.adminApproval.findUnique({ where: { id } });
    if (!approval || !this.defs.has(approval.action)) throw notFound('Change request');
    const def = this.def(approval.action);
    if (scope && !scope.includes(def.kind)) throw notFound('Change request');
    if (approval.requestedByAdminId !== admin.id)
      throw new AppError('FORBIDDEN', 'Only the requester can withdraw a request');
    if (approval.status !== 'pending') throw new AppError('CONFLICT', `This request is ${approval.status}`);
    const row = await this.prisma.tx(async (tx) => {
      const claimed = await tx.adminApproval.updateMany({
        where: { id: approval.id, status: 'pending' },
        data: {
          status: 'cancelled',
          decidedByAdminId: admin.id,
          decisionReason: input.reason,
          decidedAt: new Date(),
        },
      });
      if (claimed.count !== 1) throw new AppError('CONFLICT', 'This request was already decided');
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: `${def.auditPrefix}.withdrawn`,
          targetType: def.targetType,
          targetId: approval.targetId,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { approvalId: approval.id, ref: approvalRef(approval.id), requestedAction: approval.action },
        },
        tx,
      );
      return tx.adminApproval.findUniqueOrThrow({ where: { id: approval.id }, include: INCLUDE });
    });
    return { request: this.toRow(row, admin) };
  }
}
