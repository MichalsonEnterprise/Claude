import { Injectable } from '@nestjs/common';
import type { AdminApproval } from '@prisma/client';
import {
  FOUR_EYES_ACTION_LABEL,
  FOUR_EYES_ACTION_PERMISSION,
  FOUR_EYES_EXPIRY_HOURS,
  RESTRICTION_LABEL,
  type FourEyesAction,
  type Permission,
  type RestrictionType,
} from '@gp/shared/enums';
import type { AdminApprovalView } from '@gp/shared/schemas';

import { AppError, notFound } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { addHours } from '../../common/time';
import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { WithdrawalsService } from '../withdrawals/withdrawals.service';
import { AdminSecurityService } from './admin-security.service';
import {
  REQUESTER_NOTE,
  approvalRef,
  assertRequesterStillValid,
  claimUnexpiredApproval,
  expireLapsedApprovals,
  lockProposal,
  payloadExpiry,
  requesterStatesOf,
  type RequesterRequirement,
  type RequesterState,
} from './four-eyes-support';
import { canReadPersonRequestText } from './user-visibility';

export { approvalRef };

type Approver = { id: string; name: string; title: string | null; roles: string[] };
type ApprovalRow = AdminApproval & {
  requestedBy: {
    id: string;
    name: string;
    title: string | null;
    roles: { role: { key: string } }[];
  };
  decidedBy: { id: string; name: string; title: string | null } | null;
};

const MODULE_OF: Record<string, string> = {
  withdrawal: 'Finance',
  user: 'Users',
  admin_role: 'System',
  feature_flag: 'Global Pool',
  game_config: 'Games',
  game_status: 'Games',
  chain_config: 'Blockchain',
  chain_withdrawal: 'Blockchain',
  // adm-compliance
  geo_rule: 'Compliance',
  sanctions_screening: 'Compliance',
  system_setting: 'System',
  system_flag: 'System',
  api_setting: 'System',
  // adm-growth
  referral_payout: 'Affiliates',
};

/**
 * Requests owned by other modules (e.g. admin-b's NEW-entries circuit breaker, `pool.entries.pause|resume`) are
 * listed in the inbox but decided only at their own endpoint (`payload.decideAt`); this service never executes or
 * expires them.
 */
const EXTERNAL_ACTION_LABEL: Record<string, string> = {
  'pool.entries.pause': 'Pause new pool entries (circuit breaker)',
  'pool.entries.resume': 'Resume new pool entries (circuit breaker)',
  // adm-games: decided at /admin/games/requests/:id/decision (payload.decideAt)
  'games.config.change': 'Change game configuration',
  'games.status.change': 'Change game status (pause / resume / maintenance)',
  'chain.address.change': 'Change a chain address (configuration proposal)',
  'chain.broadcast.retry': 'Retry broadcast of a stuck withdrawal',
  // adm-compliance: decided at the page named in payload.decideAt
  'compliance.geo_rule.change': 'Change a restricted country',
  'compliance.sanctions.confirm': 'Confirm a sanctions screening match',
  'system.maintenance.change': 'Change maintenance mode',
  'system.flag.change': 'Change an operational feature flag',
  'system.api_setting.change': 'Change an API setting (decision recorded)',
  // adm-growth: decided at /admin/affiliates/payouts (payload.decideAt); approval only marks the request approved
  'affiliates.payout.approve': 'Approve an affiliate payout request (execution disabled)',
  'affiliates.payout.reject': 'Reject an affiliate payout request',
};
const isOwnAction = (action: string) => action in FOUR_EYES_ACTION_PERMISSION;

/**
 * Read permission of the module a request belongs to: a request (target, payload, reasons, audit trail) is shown
 * only to admins who may read that module anyway — the same gate as the module's own list (e.g. GET
 * /admin/approvals = withdrawals.read). Unknown actions fall back to system.read.
 */
const VIEW_PERMISSION_BY_ACTION: Record<string, Permission> = {
  'withdrawal.approve': 'withdrawals.read',
  'user.restriction.apply': 'users.read',
  'admin.role.permissions.change': 'system.read',
  'pool.entries.pause': 'rounds.read',
  'pool.entries.resume': 'rounds.read',
  'chain.address.change': 'deposits.read',
  'chain.broadcast.retry': 'deposits.read',
  'compliance.geo_rule.change': 'aml.read',
  'compliance.sanctions.confirm': 'aml.read',
  'system.maintenance.change': 'system.config.manage',
  'system.flag.change': 'system.config.manage',
  'system.api_setting.change': 'system.config.manage',
  'affiliates.payout.approve': 'affiliates.read',
  'affiliates.payout.reject': 'affiliates.read',
};
const VIEW_PERMISSION_BY_TARGET: Record<string, Permission> = {
  withdrawal: 'withdrawals.read',
  user: 'users.read',
  admin_role: 'system.read',
  feature_flag: 'rounds.read',
  game_config: 'games.read',
  game_status: 'games.read',
};
export function approvalViewPermission(a: { action: string; targetType: string }): Permission {
  return (
    VIEW_PERMISSION_BY_ACTION[a.action] ?? VIEW_PERMISSION_BY_TARGET[a.targetType] ?? 'system.read'
  );
}
const canView = (admin: AuthAdmin, a: { action: string; targetType: string }) =>
  admin.permissions.includes(approvalViewPermission(a));

/**
 * The free text of a request ABOUT A PERSON (`targetType` 'user': the reason an agent wrote for a restriction, the sentence of the
 * decision, the category field) is read by the personal-data right or the own read right of the restriction family only — the rule of
 * the audit feed (`redactAuditRow`). `users.read` opens the request, not the sentence about the player (re-verification api#major).
 */
export const canReadRequestText = (admin: Pick<AuthAdmin, 'permissions'>, a: { targetType: string }) =>
  a.targetType !== 'user' || canReadPersonRequestText(admin);
/** Payload keys that hold text an agent typed (the category is a free field of up to 80 characters). */
export const PAYLOAD_FREE_TEXT_KEYS = ['reasonCategory', 'reason', 'note', 'notes', 'comment', 'message'];

const startOfUtcDay = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

function payloadOf(a: AdminApproval): Record<string, unknown> {
  return a.payload && typeof a.payload === 'object' && !Array.isArray(a.payload) ? a.payload : {};
}

const expiresAtOf = payloadExpiry;

/**
 * Who may DECIDE a request that another module owns (`payload.decideAt`) — only used to tell each admin whether to expect a
 * "Decide in its module" link, "You requested" or "Not your role" in the inbox; the owning module enforces its own rule.
 */
const MODULE_DECISION_PERMISSION: Readonly<Record<string, Permission>> = {
  'games.config.change': 'games.configure',
  'games.status.change': 'games.configure',
  'compliance.geo_rule.change': 'compliance.geo_rules.manage',
  'compliance.sanctions.confirm': 'aml.resolve',
  'system.maintenance.change': 'system.config.manage',
  'system.flag.change': 'system.config.manage',
  'system.api_setting.change': 'system.config.manage',
  'affiliates.payout.approve': 'affiliates.payouts.approve',
  'affiliates.payout.reject': 'affiliates.payouts.approve',
};
/** Dual control by ROLE (a different person holding a different role among these): the circuit breaker and the chain console. */
const ROLE_DUAL_CONTROL_ROLES = ['super_admin', 'finance', 'compliance'] as const;
const ROLE_DUAL_CONTROL_ACTIONS = new Set([
  'pool.entries.pause',
  'pool.entries.resume',
  'chain.address.change',
  'chain.broadcast.retry',
]);

/**
 * Requests that a module decides AND withdraws at its own endpoints (their own audit action and bookkeeping run there). The
 * generic withdraw refuses them with 400 + `details.decideAt` / `withdrawAt`, like approve / reject (fx8, power#5). The
 * circuit breaker has no withdraw endpoint of its own, so the generic route stays its withdraw.
 */
const MODULE_WITHDRAW_ENDPOINT: ReadonlyArray<readonly [prefix: string, path: (id: string) => string]> = [
  ['games.', (id) => `/admin/games/requests/${id}/withdraw`],
  ['chain.', (id) => `/admin/blockchain/changes/${id}/withdraw`],
  ['compliance.', (id) => `/admin/compliance/changes/${id}/withdraw`],
  ['system.', (id) => `/admin/system/requests/${id}/withdraw`],
  ['affiliates.', (id) => `/admin/affiliates/payouts/proposals/${id}/withdraw`],
];
const moduleWithdrawEndpoint = (a: Pick<AdminApproval, 'id' | 'action'>): string | null =>
  MODULE_WITHDRAW_ENDPOINT.find(([prefix]) => a.action.startsWith(prefix))?.[1](a.id) ?? null;

/**
 * Four-eyes approvals (ADM-X1). A request stores WHAT was asked (action + target + payload), WHO asked and WHY. A
 * second, different admin holding the action's permission decides it with their own reason and a fresh 2FA code;
 * only then the requested action runs — inside the same DB transaction as the decision and its hash-chained audit
 * rows. Requests expire after FOUR_EYES_EXPIRY_HOURS and then change nothing. The requester can withdraw a request.
 *
 * Executable actions are a closed list (FOUR_EYES_ACTION_PERMISSION): releasing a flagged withdrawal (delegated to
 * the withdrawals service), applying an account restriction and changing a role's permissions. None of them can
 * edit results, choose winners, pay out, edit ledger rows or adjust balances.
 */
@Injectable()
export class FourEyesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly security: AdminSecurityService,
    private readonly notifications: NotificationsService,
    private readonly withdrawals: WithdrawalsService,
  ) {}

  // ── create ────────────────────────────────────────────────────────────────────────────────────

  /**
   * Create a request. The caller has already checked the requester's permission, reason and MFA
   * (AdminSecurityService.assertSensitive) before calling this.
   */
  async request(
    admin: AuthAdmin,
    input: {
      action: Exclude<FourEyesAction, 'withdrawal.approve'>;
      targetType: string;
      targetId: string;
      reason: string;
      reasonCategory?: string;
      payload: Record<string, unknown>;
      /** Same target + action + discriminator → only one pending request at a time. */
      dedupeKey: string;
    },
    meta: RequestMeta,
  ) {
    return this.prisma.tx(async (tx) => {
      // one open request per (action, target): serialise proposals BEFORE the lookup (fx8, power#6)
      await lockProposal(tx, input.action, input.targetType, input.targetId);
      await this.expireStale(tx);
      const pending = await tx.adminApproval.findMany({
        where: {
          action: input.action,
          targetType: input.targetType,
          targetId: input.targetId,
          status: 'pending',
        },
      });
      const dup = pending.find((p) => payloadOf(p).dedupeKey === input.dedupeKey);
      if (dup) {
        throw new AppError(
          'CONFLICT',
          'An identical request is already waiting for a second admin',
          {
            approvalId: dup.id,
            ref: approvalRef(dup.id),
          },
        );
      }
      const now = new Date();
      const expiresAt = addHours(now, FOUR_EYES_EXPIRY_HOURS);
      const approval = await tx.adminApproval.create({
        data: {
          action: input.action,
          targetType: input.targetType,
          targetId: input.targetId,
          requestedByAdminId: admin.id,
          requestReason: input.reason,
          payload: {
            ...input.payload,
            dedupeKey: input.dedupeKey,
            reasonCategory: input.reasonCategory ?? null,
            expiresAt: expiresAt.toISOString(),
          },
        },
      });
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'approval.requested',
          targetType: input.targetType,
          targetId: input.targetId,
          reason: input.reason,
          outcome: 'pending_approval',
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: approval.id,
            ref: approvalRef(approval.id),
            requestedAction: input.action,
            reasonCategory: input.reasonCategory ?? null,
            ...input.payload,
          },
        },
        tx,
      );
      return {
        status: 'pending_approval' as const,
        approval: {
          id: approval.id,
          ref: approvalRef(approval.id),
          action: input.action,
          expiresAt: expiresAt.toISOString(),
          auditSeq: entry.seq,
        },
      };
    });
  }

  // ── read ──────────────────────────────────────────────────────────────────────────────────────

  async inbox(admin: AuthAdmin, view: AdminApprovalView = 'open') {
    await this.prisma.tx((tx) => this.expireStale(tx));
    const now = new Date();
    const today = startOfUtcDay(now);
    const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
    const include = {
      requestedBy: {
        select: {
          id: true,
          name: true,
          title: true,
          roles: { select: { role: { select: { key: true } } } },
        },
      },
      decidedBy: { select: { id: true, name: true, title: true } },
    } as const;
    const [pending, decidedToday, expired] = await Promise.all([
      this.prisma.adminApproval.findMany({
        where: { status: 'pending' },
        include,
        orderBy: { createdAt: 'asc' },
        take: 200,
      }),
      this.prisma.adminApproval.findMany({
        where: { status: { in: ['approved', 'rejected', 'cancelled'] }, decidedAt: { gte: today } },
        include,
        orderBy: { decidedAt: 'desc' },
        take: 100,
      }),
      this.prisma.adminApproval.findMany({
        where: { status: 'expired', updatedAt: { gte: weekAgo } },
        include,
        orderBy: { updatedAt: 'desc' },
        take: 100,
      }),
    ]);
    const visible = <T extends { action: string; targetType: string }>(rows: T[]) =>
      rows.filter((a) => canView(admin, a));
    const visiblePending = visible(pending);
    const requesterStates = await requesterStatesOf(this.prisma, visiblePending, (a) => this.requirementOf(a));
    const pendingViews = visiblePending.map((a) => this.view(a, admin, requesterStates.get(a.id) ?? 'active'));
    const views = {
      open: pendingViews.filter((a) => a.status === 'pending'),
      decided_today: visible(decidedToday).map((a) => this.view(a, admin)),
      expired: [
        ...pendingViews.filter((a) => a.status === 'expired'),
        ...visible(expired).map((a) => this.view(a, admin)),
      ],
    };
    const waiting = views.open.filter((a) => a.yourRole === 'can_decide');
    const mine = views.open.filter((a) => a.yourRole === 'requester');
    const byView = {
      open: views.open,
      waiting_for_me: waiting,
      created_by_me: mine,
      decided_today: views.decided_today,
      expired: views.expired,
    } satisfies Record<AdminApprovalView, unknown>;
    // Soonest expiry first (no-expiry items last), like the inbox design.
    const items = [...byView[view]];
    if (view === 'open' || view === 'waiting_for_me' || view === 'created_by_me') {
      items.sort((a, b) => (a.expiresAt ?? '9999').localeCompare(b.expiresAt ?? '9999'));
    }
    return {
      view,
      items,
      counts: {
        open: views.open.length,
        waiting_for_me: waiting.length,
        created_by_me: mine.length,
        decided_today: views.decided_today.length,
        expired: views.expired.length,
      },
      generatedAt: now.toISOString(),
    };
  }

  async detail(admin: AuthAdmin, id: string) {
    await this.prisma.tx((tx) => this.expireStale(tx));
    const a = await this.load(id);
    const needed = approvalViewPermission(a);
    if (!admin.permissions.includes(needed)) {
      throw new AppError('FORBIDDEN', 'Your role does not allow viewing this request', {
        missingPermissions: [needed],
      });
    }
    const eligible = await this.eligibleApprovers(a);
    const auditTrail = await this.prisma.auditLog.findMany({
      where: { metadata: { path: ['approvalId'], equals: a.id } },
      orderBy: { seq: 'asc' },
      select: {
        seq: true,
        action: true,
        actorLabel: true,
        reason: true,
        createdAt: true,
        hash: true,
      },
    });
    return {
      ...this.view(
        a,
        admin,
        (await requesterStatesOf(this.prisma, [a], (x) => this.requirementOf(x))).get(a.id) ?? 'active',
      ),
      eligibleApprovers: eligible.filter((e) => e.id !== a.requestedByAdminId),
      auditTrail: auditTrail.map((r) => ({
        seq: r.seq.toString(),
        action: r.action,
        actor: r.actorLabel,
        reason: canReadRequestText(admin, a) ? r.reason : null,
        hash: r.hash,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  // ── decide ────────────────────────────────────────────────────────────────────────────────────

  async approve(
    admin: AuthAdmin,
    id: string,
    input: { reason: string; mfaCode: string; reasonCategory?: string },
    meta: RequestMeta,
  ) {
    const a = await this.assertDecidable(admin, id);
    const action = a.action as FourEyesAction;
    // verify3 power#3: the requester must still be active and still hold the action's permission when the request is APPROVED
    // (declining stays open); checked before the fresh code is spent and again inside the decision transaction
    await assertRequesterStillValid(this.prisma, a, this.requirementOf(a));
    if (action === 'withdrawal.approve') {
      // Same path as POST /admin/withdrawals/:id/approve (its own four-eyes bookkeeping and audit rows).
      await this.security.assertSensitive(admin, 'withdrawals.approve', input);
      const res = await this.withdrawals.adminApprove(admin, a.targetId, input.reason, meta);
      return { status: 'approved' as const, approvalId: a.id, ref: approvalRef(a.id), result: res };
    }
    await this.security.assertSensitive(admin, FOUR_EYES_ACTION_PERMISSION[action], input);
    return this.prisma.tx(async (tx) => {
      await assertRequesterStillValid(tx, a, this.requirementOf(a));
      // the claim carries the expiry predicate (fx14, power#6): a request that lapsed while the fresh code was being verified is not decided
      const claimed = await claimUnexpiredApproval(tx, {
        id: a.id,
        status: 'approved',
        decidedByAdminId: admin.id,
        decisionReason: input.reason,
        ttlHours: FOUR_EYES_EXPIRY_HOURS,
      });
      if (claimed !== 1) throw await this.claimFailure(tx, a.id);
      const result = await this.execute(tx, a, admin, meta);
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'approval.approved',
          targetType: a.targetType,
          targetId: a.targetId,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: a.id,
            ref: approvalRef(a.id),
            requestedAction: a.action,
            requestedBy: a.requestedBy.name,
            requestReason: a.requestReason,
            reasonCategory: input.reasonCategory ?? null,
          },
        },
        tx,
      );
      return {
        status: 'approved' as const,
        approvalId: a.id,
        ref: approvalRef(a.id),
        auditSeq: entry.seq,
        result,
      };
    });
  }

  async reject(
    admin: AuthAdmin,
    id: string,
    input: { reason: string; mfaCode: string; reasonCategory?: string },
    meta: RequestMeta,
  ) {
    const a = await this.assertDecidable(admin, id);
    const action = a.action as FourEyesAction;
    if (action === 'withdrawal.approve') {
      // Declining a flagged release rejects the withdrawal: funds return to the player's Available balance.
      await this.security.assertSensitive(admin, 'withdrawals.reject', input);
      const res = await this.withdrawals.adminReject(admin, a.targetId, input.reason, meta);
      return { status: 'rejected' as const, approvalId: a.id, ref: approvalRef(a.id), result: res };
    }
    await this.security.assertSensitive(admin, FOUR_EYES_ACTION_PERMISSION[action], input);
    return this.prisma.tx(async (tx) => {
      const claimed = await claimUnexpiredApproval(tx, {
        id: a.id,
        status: 'rejected',
        decidedByAdminId: admin.id,
        decisionReason: input.reason,
        ttlHours: FOUR_EYES_EXPIRY_HOURS,
      });
      if (claimed !== 1) throw await this.claimFailure(tx, a.id);
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'approval.rejected',
          targetType: a.targetType,
          targetId: a.targetId,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: a.id,
            ref: approvalRef(a.id),
            requestedAction: a.action,
            requestedBy: a.requestedBy.name,
            reasonCategory: input.reasonCategory ?? null,
          },
        },
        tx,
      );
      return {
        status: 'rejected' as const,
        approvalId: a.id,
        ref: approvalRef(a.id),
        auditSeq: entry.seq,
      };
    });
  }

  /** The requester withdraws their own pending request. Nothing else changes (no MFA needed). */
  async withdraw(admin: AuthAdmin, id: string, input: { reason: string }, meta: RequestMeta) {
    const a = await this.load(id);
    // A module request is withdrawn at its own endpoint (its own audit action and bookkeeping) — same scoping as approve / reject.
    const moduleEndpoint = !isOwnAction(a.action) ? moduleWithdrawEndpoint(a) : null;
    if (moduleEndpoint) {
      const decideAt = payloadOf(a).decideAt;
      throw new AppError(
        'BAD_REQUEST',
        `This request is withdrawn in its own module (${moduleEndpoint})`,
        {
          ...(typeof decideAt === 'string' ? { decideAt } : {}),
          withdrawAt: moduleEndpoint,
        },
      );
    }
    if (a.requestedByAdminId !== admin.id) {
      throw new AppError('FORBIDDEN', 'Only the requester can withdraw a request');
    }
    return this.prisma.tx(async (tx) => {
      const claimed = await tx.adminApproval.updateMany({
        where: { id: a.id, status: 'pending' },
        data: {
          status: 'cancelled',
          decidedByAdminId: admin.id,
          decisionReason: input.reason,
          decidedAt: new Date(),
        },
      });
      if (claimed.count !== 1) throw new AppError('CONFLICT', 'This request is no longer pending');
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'approval.withdrawn',
          targetType: a.targetType,
          targetId: a.targetId,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { approvalId: a.id, ref: approvalRef(a.id), requestedAction: a.action },
        },
        tx,
      );
      return {
        status: 'cancelled' as const,
        approvalId: a.id,
        ref: approvalRef(a.id),
        auditSeq: entry.seq,
      };
    });
  }

  // ── internals ─────────────────────────────────────────────────────────────────────────────────

  /**
   * Lazy expiry: pending requests past their expiry become `expired` (system audit row), changing nothing. One
   * `UPDATE … RETURNING`, audit rows afterwards (row → audit lock order, like every decision; fx8 power#16).
   */
  async expireStale(tx: Tx, now = new Date()) {
    await expireLapsedApprovals(tx, this.audit, { now, accept: (a) => isOwnAction(a.action) }); // other modules expire their own requests
  }

  private async load(id: string): Promise<ApprovalRow> {
    const a = await this.prisma.adminApproval.findUnique({
      where: { id },
      include: {
        requestedBy: {
          select: {
            id: true,
            name: true,
            title: true,
            roles: { select: { role: { select: { key: true } } } },
          },
        },
        decidedBy: { select: { id: true, name: true, title: true } },
      },
    });
    if (!a) throw notFound('Approval request');
    return a;
  }

  /** Cheap checks BEFORE an MFA code is consumed: pending, not expired, not the requester, right permission. */
  private async assertDecidable(admin: AuthAdmin, id: string): Promise<ApprovalRow> {
    await this.prisma.tx((tx) => this.expireStale(tx));
    const a = await this.load(id);
    if (a.status === 'expired') {
      throw new AppError('CONFLICT', 'This request expired — nothing was changed', {
        status: a.status,
      });
    }
    if (a.status !== 'pending') {
      throw new AppError('CONFLICT', `This request is already ${a.status}`, { status: a.status });
    }
    if (a.requestedByAdminId === admin.id) {
      throw new AppError(
        'FORBIDDEN',
        'Four-eyes rule: a different admin must decide this request',
        {
          reason: 'self_approval',
        },
      );
    }
    const permission = this.permissionFor(a.action);
    if (!permission) {
      const decideAt = payloadOf(a).decideAt;
      throw new AppError(
        'BAD_REQUEST',
        typeof decideAt === 'string'
          ? `This request is decided in its own module (${decideAt})`
          : `Unknown request action ${a.action}`,
        typeof decideAt === 'string' ? { decideAt } : undefined,
      );
    }
    if (!admin.permissions.includes(permission)) {
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', {
        missingPermissions: [permission],
      });
    }
    return a;
  }

  /** Why a claim matched no row: lapsed meanwhile (still pending, past its expiry) or decided / withdrawn by somebody else. */
  private async claimFailure(tx: Tx, id: string): Promise<AppError> {
    const now = await tx.adminApproval.findUnique({ where: { id }, select: { status: true } });
    return now?.status === 'pending'
      ? new AppError('CONFLICT', 'This request expired — nothing was changed', { status: 'expired' })
      : new AppError('CONFLICT', 'This request was already decided');
  }

  /** What the requester had to hold to ask: the role rule of chain changes, otherwise the action's permission. */
  private requirementOf(a: Pick<AdminApproval, 'action'>): RequesterRequirement {
    if (ROLE_DUAL_CONTROL_ACTIONS.has(a.action)) return { anyRole: ROLE_DUAL_CONTROL_ROLES };
    return { permission: this.permissionFor(a.action) ?? MODULE_DECISION_PERMISSION[a.action] ?? null };
  }

  private permissionFor(action: string): Permission | null {
    return (FOUR_EYES_ACTION_PERMISSION as Record<string, Permission>)[action] ?? null;
  }

  private async eligibleApprovers(
    a: AdminApproval,
  ): Promise<(Approver & { lastLoginAt: string | null })[]> {
    const permission = this.permissionFor(a.action);
    if (!permission) return [];
    const admins = await this.prisma.adminUser.findMany({
      where: {
        status: 'active',
        roles: { some: { role: { permissions: { some: { permission: { key: permission } } } } } },
      },
      select: {
        id: true,
        name: true,
        title: true,
        lastLoginAt: true,
        roles: { select: { role: { select: { key: true } } } },
      },
      orderBy: { name: 'asc' },
    });
    return admins.map((x) => ({
      id: x.id,
      name: x.name,
      title: x.title,
      roles: x.roles.map((r) => r.role.key),
      lastLoginAt: x.lastLoginAt?.toISOString() ?? null,
    }));
  }

  /** Runs the approved action inside the decision transaction. */
  private async execute(tx: Tx, a: ApprovalRow, approver: AuthAdmin, meta: RequestMeta) {
    const p = payloadOf(a);
    switch (a.action as FourEyesAction) {
      case 'user.restriction.apply': {
        const type = p.type as RestrictionType;
        const user = await tx.user.findUnique({ where: { id: a.targetId } });
        if (!user) throw notFound('User');
        const existing = await tx.userRestriction.findFirst({
          where: { userId: a.targetId, type, liftedAt: null },
        });
        if (existing) throw new AppError('CONFLICT', `Restriction ${type} is already active`);
        const restriction = await tx.userRestriction.create({
          data: {
            userId: a.targetId,
            type,
            reason: a.requestReason,
            appliedByAdminId: a.requestedByAdminId,
          },
        });
        await this.audit.record(
          {
            actorType: 'admin',
            actorId: approver.id,
            actorLabel: approver.name,
            action: 'user.restriction.applied',
            targetType: 'user',
            targetId: a.targetId,
            reason: a.requestReason,
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
            metadata: {
              restrictionId: restriction.id,
              type,
              approvalId: a.id,
              ref: approvalRef(a.id),
              requestedBy: a.requestedBy.name,
              approvedBy: approver.name,
              fourEyes: true,
            },
          },
          tx,
        );
        await this.notifications.notify(tx, {
          userId: a.targetId,
          type: 'account.restriction',
          title: 'Account restriction applied',
          body: 'Some actions on your account are restricted. Contact support for details.',
          data: { type },
        });
        return {
          restriction: {
            id: restriction.id,
            type,
            label: RESTRICTION_LABEL[type],
            appliedAt: restriction.appliedAt.toISOString(),
          },
        };
      }
      case 'admin.role.permissions.change': {
        const roleKey = String(p.roleKey);
        const grant = (Array.isArray(p.grant) ? p.grant : []) as string[];
        const revoke = (Array.isArray(p.revoke) ? p.revoke : []) as string[];
        const role = await tx.adminRole.findUnique({ where: { key: roleKey } });
        if (!role) throw notFound('Role');
        if (role.key === 'super_admin') {
          throw new AppError('FORBIDDEN', 'The Super Admin role is fixed and cannot be changed');
        }
        const perms = await tx.adminPermission.findMany({
          where: { key: { in: [...grant, ...revoke] } },
        });
        const idOf = (k: string) => perms.find((x) => x.key === k)?.id;
        for (const k of grant) {
          const pid = idOf(k);
          if (!pid) throw notFound(`Permission ${k}`);
          await tx.adminRolePermission.upsert({
            where: { roleId_permissionId: { roleId: role.id, permissionId: pid } },
            create: { roleId: role.id, permissionId: pid },
            update: {},
          });
        }
        for (const k of revoke) {
          const pid = idOf(k);
          if (!pid) continue;
          await tx.adminRolePermission.deleteMany({
            where: { roleId: role.id, permissionId: pid },
          });
        }
        await this.audit.record(
          {
            actorType: 'admin',
            actorId: approver.id,
            actorLabel: approver.name,
            action: 'admin.role.permissions.changed',
            targetType: 'admin_role',
            targetId: role.key,
            reason: a.requestReason,
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
            metadata: {
              grant,
              revoke,
              approvalId: a.id,
              ref: approvalRef(a.id),
              requestedBy: a.requestedBy.name,
              approvedBy: approver.name,
              fourEyes: true,
            },
          },
          tx,
        );
        return { role: role.key, granted: grant, revoked: revoke };
      }
      case 'withdrawal.approve':
      default:
        throw new AppError('BAD_REQUEST', `Action ${a.action} cannot be executed here`);
    }
  }

  private view(a: ApprovalRow, admin: AuthAdmin, requesterState: RequesterState = 'active') {
    const p = payloadOf(a);
    const permission = this.permissionFor(a.action);
    const expiresAt = expiresAtOf(a);
    const textHidden = !canReadRequestText(admin, a);
    const isRequester = a.requestedByAdminId === admin.id;
    const canDecide = !isRequester && permission !== null && admin.permissions.includes(permission);
    const decideAt = !isOwnAction(a.action) && typeof p.decideAt === 'string' ? p.decideAt : null;
    const moduleEligible = decideAt ? this.moduleEligible(a, admin) : false;
    // A foreign request past its expiry is shown as expired (its module records the real transition).
    const lapsed = a.status === 'pending' && expiresAt !== null && expiresAt <= new Date();
    return {
      id: a.id,
      ref: approvalRef(a.id),
      action: a.action,
      actionLabel:
        (FOUR_EYES_ACTION_LABEL as Record<string, string>)[a.action] ??
        EXTERNAL_ACTION_LABEL[a.action] ??
        a.action.replace(/[._]/g, ' '),
      decideAt,
      module: MODULE_OF[a.targetType] ?? 'System',
      targetType: a.targetType,
      targetId: a.targetId,
      summary: this.summary(a, p),
      status: lapsed ? ('expired' as const) : a.status,
      requiredPermission: permission,
      requestedBy: {
        id: a.requestedBy.id,
        name: a.requestedBy.name,
        title: a.requestedBy.title,
        roles: a.requestedBy.roles.map((r) => r.role.key),
      },
      // `null` (never '') where the text is not this admin's to read: "no reason" and "not yours to see" must differ; `textHidden` says which
      requestReason: textHidden ? null : a.requestReason,
      requestCategory: !textHidden && typeof p.reasonCategory === 'string' ? p.reasonCategory : null,
      decidedBy: a.decidedBy
        ? { id: a.decidedBy.id, name: a.decidedBy.name, title: a.decidedBy.title }
        : null,
      decisionReason: textHidden ? null : a.decisionReason,
      textHidden,
      payload: Object.fromEntries(
        Object.entries(p).filter(([k]) => k !== 'dedupeKey' && !(textHidden && PAYLOAD_FREE_TEXT_KEYS.includes(k))),
      ),
      createdAt: a.createdAt.toISOString(),
      expiresAt: expiresAt?.toISOString() ?? null,
      decidedAt: a.decidedAt?.toISOString() ?? null,
      /** fx14 (verify3 power#3): `disabled` / `lost_permission` = the request can be declined but not approved (409 REQUESTER_*). */
      requesterState,
      requesterNote: requesterState === 'active' ? null : REQUESTER_NOTE[requesterState],
      // fx8 (truth#19): the requester of a module request sees "You requested", an admin whose role cannot decide it "Not your
      // role"; only an ELIGIBLE approver is sent on to "Decide in its module" (`external`).
      yourRole:
        a.status !== 'pending' || lapsed
          ? ('decided' as const)
          : isRequester
            ? ('requester' as const)
            : decideAt
              ? moduleEligible
                ? ('external' as const)
                : ('not_eligible' as const)
              : canDecide
                ? ('can_decide' as const)
                : ('not_eligible' as const),
    };
  }

  /** Would this admin be allowed to decide a request another module owns? (display only; the module re-checks.) */
  private moduleEligible(a: ApprovalRow, admin: AuthAdmin): boolean {
    if (ROLE_DUAL_CONTROL_ACTIONS.has(a.action)) {
      const mine = admin.roles.filter((r) => (ROLE_DUAL_CONTROL_ROLES as readonly string[]).includes(r));
      if (mine.length === 0) return false;
      const requester = a.requestedBy.roles.map((r) => r.role.key);
      return !mine.every((r) => requester.includes(r));
    }
    const needed = MODULE_DECISION_PERMISSION[a.action];
    return needed ? admin.permissions.includes(needed) : true;
  }

  private summary(a: AdminApproval, p: Record<string, unknown>): string {
    switch (a.action) {
      case 'withdrawal.approve': {
        const ref = typeof p.reference === 'string' ? p.reference : 'withdrawal';
        const amount = typeof p.amount === 'string' ? ` · ${p.amount} USDT` : '';
        return `Release flagged withdrawal ${ref}${amount}`;
      }
      case 'user.restriction.apply': {
        const label = RESTRICTION_LABEL[p.type as RestrictionType] ?? String(p.type);
        const who =
          typeof p.userHandle === 'string'
            ? `@${p.userHandle}`
            : ((p.userPublicId as string | undefined) ?? 'user');
        return `${label} · ${who}`;
      }
      case 'admin.role.permissions.change': {
        const g = Array.isArray(p.grant) ? p.grant.length : 0;
        const r = Array.isArray(p.revoke) ? p.revoke.length : 0;
        return `Role ${String(p.roleLabel ?? p.roleKey)} · +${g} / −${r} permissions`;
      }
      default: {
        const label = EXTERNAL_ACTION_LABEL[a.action];
        return label ? `${label} · ${a.targetId}` : a.action;
      }
    }
  }
}
