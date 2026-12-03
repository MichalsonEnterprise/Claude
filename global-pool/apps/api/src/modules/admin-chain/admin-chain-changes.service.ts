import { Injectable, Logger } from '@nestjs/common';
import type { AdminApproval } from '@prisma/client';
import type {
  ChainAddressChangeRequest,
  ChainAddressKey,
  ChainBroadcastRetryRequest,
  ChainChangeCancel,
  ChainChangeDecision,
  ChainChangeRow,
  ChainChangeStatus,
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
import { errorSummary } from '../blockchain/chain-errors';
import { TotpService } from '../security/totp.service';
import { WithdrawalBroadcasterService } from '../withdrawals/withdrawal-broadcaster.service';
import { AddressBookService } from './address-book.service';
import { entryDef } from './chain-catalog';
import {
  APPROVAL_ACTION,
  APPROVAL_TARGET,
  AUDIT_TARGET_WITHDRAWAL,
  CHAIN_CONFIG_ROLES,
  CHAIN_CONFIG_ROLE_LABEL,
  CHANGE_REQUEST_TTL_HOURS,
  checkAddressProposal,
  chainConfigRolesOf,
  retryEligibility,
  rolloutState,
} from './chain-view';

const OWN_ACTIONS: string[] = [APPROVAL_ACTION.addressChange, APPROVAL_ACTION.broadcastRetry];

type Payload = Record<string, unknown>;
const payloadOf = (a: AdminApproval): Payload =>
  a.payload && typeof a.payload === 'object' && !Array.isArray(a.payload) ? a.payload : {};
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const expiryOf = (a: AdminApproval): Date => {
  const v = str(payloadOf(a).expiresAt);
  return v ? new Date(v) : addHours(a.createdAt, CHANGE_REQUEST_TTL_HOURS);
};

type ApprovalWithNames = AdminApproval & {
  requestedBy: { name: string };
  decidedBy: { name: string } | null;
};

/**
 * Change requests of the Blockchain section — the ONLY two writes it has, and neither acts alone:
 *
 *  1. PROPOSE an address change (pool contract, test token, VRF coordinator, signer address). A request records WHAT
 *     (entry, current, proposed public address), WHO and WHY; a DIFFERENT person holding a DIFFERENT one of
 *     Super Admin / Finance / Compliance decides it with their own reason and a fresh 2FA code. Approving records the
 *     decision in the audit chain and nothing else: the address changes only through the normal configuration path
 *     (the deployment's environment / key store), never from this console, and no key or secret is ever entered here.
 *  2. Ask for ONE stuck withdrawal to go through the existing withdrawal broadcaster again. APPROVING runs the broadcaster
 *     (`broadcast(id)` / `trackOne(id)`) INLINE, in the approver's own request — the API process signs and sends there; nothing is
 *     queued for a later job (verify5 power#8). The broadcaster reads amount and destination from the stored withdrawal —
 *     nothing can be edited, no other transfer can be built.
 *
 * Requests lapse after CHANGE_REQUEST_TTL_HOURS and then change nothing. Every step writes a hash-chained audit row
 * inside the same transaction as the state change.
 */
@Injectable()
export class AdminChainChangesService {
  private readonly logger = new Logger(AdminChainChangesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly totp: TotpService,
    private readonly book: AddressBookService,
    private readonly broadcaster: WithdrawalBroadcasterService,
  ) {}

  // ── views ───────────────────────────────────────────────────────────────────────────────────

  rules() {
    return {
      roles: CHAIN_CONFIG_ROLES.map((r) => CHAIN_CONFIG_ROLE_LABEL[r]),
      secondApprover: 'A different person holding a different role',
      reauth: 'Written reason and a fresh 2FA code from both admins',
      ttlHours: CHANGE_REQUEST_TTL_HOURS,
      takesEffect:
        'Approving only records the decision. The address changes through the normal configuration path (deployment environment) — never from this console.',
    };
  }

  /** Effective status: a pending request past its expiry reads as expired (the transition is recorded on next write). */
  private statusOf(a: AdminApproval, now = new Date()): ChainChangeStatus {
    if (a.status === 'pending' && expiryOf(a) <= now) return 'expired';
    return a.status;
  }

  toRow(
    a: ApprovalWithNames,
    admin: AuthAdmin | null,
    now = new Date(),
    requesterState: RequesterState = 'active',
  ): ChainChangeRow {
    const p = payloadOf(a);
    const status = this.statusOf(a, now);
    const kind = a.action === APPROVAL_ACTION.addressChange ? 'address_change' : 'broadcast_retry';
    const requestedByMe = admin ? a.requestedByAdminId === admin.id : false;
    const entryKey = str(p.entryKey);
    const to = str(p.newAddress);
    const current =
      kind === 'address_change' && entryKey ? this.book.current(entryKey as ChainAddressKey) : null;
    const reference = str(p.reference);
    const label = str(p.label) ?? reference ?? a.targetId;
    const title =
      kind === 'address_change'
        ? `Change ${label} address`
        : `Retry broadcast · ${reference ?? a.targetId}${str(p.amount) ? ` · ${str(p.amount)} USDT` : ''}`;
    const requesterRoles = Array.isArray(p.requesterRoles) ? (p.requesterRoles as string[]) : [];
    const myRoles = admin ? chainConfigRolesOf(admin.roles) : [];
    let cannot: string | null = null;
    if (status !== 'pending') cannot = `This request is ${status}.`;
    else if (!admin) cannot = null;
    else if (requestedByMe) cannot = 'You requested this change, so you can’t approve it.';
    else if (myRoles.length === 0)
      cannot = 'Only Super Admin, Finance or Compliance can decide chain change requests.';
    else if (myRoles.every((r) => requesterRoles.includes(r)))
      cannot = 'Dual control: the second approver must hold a different role than the requester.';
    const exec = p.execution && typeof p.execution === 'object' ? (p.execution as Payload) : null;
    return {
      id: a.id,
      ref: approvalRef(a.id),
      kind,
      status,
      rollout: kind === 'address_change' ? rolloutState(status === 'approved', current, to) : null,
      title,
      target: {
        key: entryKey ?? a.targetId,
        label,
        from: str(p.currentAddress) ?? current,
        to,
        configKey: str(p.configKey),
      },
      requestedBy: a.requestedBy.name,
      requestedByMe,
      reason: a.requestReason,
      reasonCategory: str(p.reasonCategory),
      createdAt: a.createdAt.toISOString(),
      expiresAt: expiryOf(a).toISOString(),
      decidedBy: a.decidedBy?.name ?? null,
      decisionReason: a.decisionReason,
      decidedAt: a.decidedAt?.toISOString() ?? null,
      execution: exec
        ? {
            at: str(exec.at) ?? '',
            outcome: str(exec.outcome) ?? 'unknown',
            detail: str(exec.detail) ?? '',
          }
        : null,
      canDecide: status === 'pending' && admin !== null && cannot === null,
      cannotDecideBecause: cannot,
      requesterState,
      requesterNote: requesterState === 'active' ? null : REQUESTER_NOTE[requesterState],
    };
  }

  async list(
    admin: AuthAdmin | null,
    opts: { kind?: 'address_change' | 'broadcast_retry'; take?: number; sinceDays?: number } = {},
  ): Promise<ChainChangeRow[]> {
    const action =
      opts.kind === 'address_change'
        ? [APPROVAL_ACTION.addressChange]
        : opts.kind === 'broadcast_retry'
          ? [APPROVAL_ACTION.broadcastRetry]
          : OWN_ACTIONS;
    const rows = await this.prisma.adminApproval.findMany({
      where: {
        action: { in: action },
        ...(opts.sinceDays
          ? { createdAt: { gte: new Date(Date.now() - opts.sinceDays * 86_400_000) } }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: opts.take ?? 30,
      include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
    });
    const states = await requesterStatesOf(this.prisma, rows, () => ({ anyRole: CHAIN_CONFIG_ROLES }));
    return rows.map((a) => this.toRow(a, admin, new Date(), states.get(a.id) ?? 'active'));
  }

  async countRetryRequests(sinceDays: number): Promise<number> {
    return this.prisma.adminApproval.count({
      where: {
        action: APPROVAL_ACTION.broadcastRetry,
        createdAt: { gte: new Date(Date.now() - sinceDays * 86_400_000) },
      },
    });
  }

  async pendingRetryFor(
    withdrawalId: string,
    admin: AuthAdmin | null,
  ): Promise<ChainChangeRow | null> {
    const a = await this.prisma.adminApproval.findFirst({
      where: {
        action: APPROVAL_ACTION.broadcastRetry,
        targetType: APPROVAL_TARGET.withdrawal,
        targetId: withdrawalId,
        status: 'pending',
      },
      orderBy: { createdAt: 'desc' },
      include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
    });
    if (!a || expiryOf(a) <= new Date()) return null;
    return this.toRow(a, admin);
  }

  // ── guards ──────────────────────────────────────────────────────────────────────────────────

  private assertRole(admin: AuthAdmin): string[] {
    const mine = chainConfigRolesOf(admin.roles);
    if (mine.length === 0)
      throw new AppError(
        'FORBIDDEN',
        'Only Super Admin, Finance or Compliance can request or decide chain changes',
        { allowedRoles: [...CHAIN_CONFIG_ROLES] },
      );
    return mine;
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
        metadata: { approvalId: a.id, requestedAction: a.action, expired: true },
      },
      tx,
    );
    return true;
  }

  private async existingByKey(admin: AuthAdmin, action: string, idempotencyKey: string) {
    return this.prisma.adminApproval.findFirst({
      where: {
        action,
        requestedByAdminId: admin.id,
        payload: { path: ['idempotencyKey'], equals: idempotencyKey },
      },
      include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
    });
  }

  // ── 1. address change proposal ──────────────────────────────────────────────────────────────

  async requestAddressChange(
    admin: AuthAdmin,
    input: ChainAddressChangeRequest,
    meta: RequestMeta,
  ) {
    const roles = this.assertRole(admin);
    const replay = await this.existingByKey(
      admin,
      APPROVAL_ACTION.addressChange,
      input.idempotencyKey,
    );
    if (replay) {
      const p = payloadOf(replay);
      if (
        p.entryKey !== input.entryKey ||
        str(p.newAddress)?.toLowerCase() !== input.newAddress.toLowerCase()
      )
        throw new AppError(
          'IDEMPOTENCY_CONFLICT',
          'This idempotency key was used for a different request',
        );
      return { request: this.toRow(replay, admin), replayed: true as const };
    }
    const def = entryDef(input.entryKey);
    const current = this.book.current(input.entryKey);
    const check = checkAddressProposal({
      entryKey: input.entryKey,
      newAddress: input.newAddress,
      currentAddress: current,
      otherAddresses: this.book.othersOf(input.entryKey),
    });
    if (!check.ok)
      throw new AppError('VALIDATION_FAILED', check.message, {
        field: 'newAddress',
        code: check.code,
      });
    const now = new Date();
    const existing = await this.prisma.adminApproval.findFirst({
      where: {
        action: APPROVAL_ACTION.addressChange,
        targetType: APPROVAL_TARGET.config,
        targetId: input.entryKey,
        status: 'pending',
      },
    });
    if (existing && expiryOf(existing) > now)
      throw new AppError(
        'CONFLICT',
        'A change for this address is already waiting for a second admin',
        {
          ref: approvalRef(existing.id),
        },
      );
    await this.verifyMfa(admin, input.mfaCode);
    const expiresAt = addHours(now, CHANGE_REQUEST_TTL_HOURS);
    const created = await this.prisma.tx(async (tx) => {
      // fx8 (power#6): serialise proposals for this entry, then look again (the lookup above was only an early refusal)
      await lockProposal(tx, APPROVAL_ACTION.addressChange, APPROVAL_TARGET.config, input.entryKey);
      const open = await tx.adminApproval.findFirst({
        where: {
          action: APPROVAL_ACTION.addressChange,
          targetType: APPROVAL_TARGET.config,
          targetId: input.entryKey,
          status: 'pending',
        },
      });
      if (open && expiryOf(open) > now)
        throw new AppError(
          'CONFLICT',
          'A change for this address is already waiting for a second admin',
          { ref: approvalRef(open.id) },
        );
      if (open)
        await expireLapsedApprovals(tx, this.audit, {
          actions: [APPROVAL_ACTION.addressChange],
          now,
          expiryOf,
        });
      const approval = await tx.adminApproval.create({
        data: {
          action: APPROVAL_ACTION.addressChange,
          targetType: APPROVAL_TARGET.config,
          targetId: input.entryKey,
          requestedByAdminId: admin.id,
          requestReason: input.reason,
          payload: {
            entryKey: input.entryKey,
            label: def.label,
            configKey: def.configKey,
            currentAddress: current,
            newAddress: check.normalized,
            reasonCategory: input.reasonCategory ?? null,
            idempotencyKey: input.idempotencyKey,
            requesterRoles: roles,
            expiresAt: expiresAt.toISOString(),
            decideAt: '/admin/blockchain/addresses',
          },
        },
        include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
      });
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'chain.address_change.requested',
          targetType: APPROVAL_TARGET.config,
          targetId: input.entryKey,
          reason: input.reason,
          outcome: 'pending_approval',
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: approval.id,
            ref: approvalRef(approval.id),
            entry: input.entryKey,
            configKey: def.configKey,
            from: current,
            to: check.normalized,
            expiresAt: expiresAt.toISOString(),
            effect:
              'none until a second admin approves; then only recorded — configuration is rolled out separately',
          },
        },
        tx,
      );
      return approval;
    });
    return { request: this.toRow(created, admin), replayed: false as const };
  }

  // ── 2. broadcast retry request ──────────────────────────────────────────────────────────────

  async requestRetry(
    admin: AuthAdmin,
    withdrawalId: string,
    input: ChainBroadcastRetryRequest,
    meta: RequestMeta,
  ) {
    const roles = this.assertRole(admin);
    const replay = await this.existingByKey(
      admin,
      APPROVAL_ACTION.broadcastRetry,
      input.idempotencyKey,
    );
    if (replay) {
      if (replay.targetId !== withdrawalId)
        throw new AppError(
          'IDEMPOTENCY_CONFLICT',
          'This idempotency key was used for a different request',
        );
      return { request: this.toRow(replay, admin), replayed: true as const };
    }
    const w = await this.prisma.withdrawal.findUnique({ where: { id: withdrawalId } });
    if (!w) throw notFound('Withdrawal');
    const elig = retryEligibility(
      {
        status: w.status,
        isDemo: w.isDemo,
        network: w.network,
        sinceAt: (w.status === 'broadcast' ? w.broadcastAt : null) ?? w.updatedAt,
      },
      new Date(),
      this.broadcaster.enabled,
    );
    if (!elig.available)
      throw new AppError(
        'CONFLICT',
        elig.unavailableBecause ?? 'This withdrawal cannot be retried',
        {
          reason: 'retry_unavailable',
        },
      );
    const now = new Date();
    const existing = await this.prisma.adminApproval.findFirst({
      where: {
        action: APPROVAL_ACTION.broadcastRetry,
        targetType: APPROVAL_TARGET.withdrawal,
        targetId: w.id,
        status: 'pending',
      },
    });
    if (existing && expiryOf(existing) > now)
      throw new AppError(
        'CONFLICT',
        'A retry for this withdrawal is already waiting for a second admin',
        {
          ref: approvalRef(existing.id),
        },
      );
    await this.verifyMfa(admin, input.mfaCode);
    const expiresAt = addHours(now, CHANGE_REQUEST_TTL_HOURS);
    const reference = `WD-${w.number}`;
    const created = await this.prisma.tx(async (tx) => {
      await lockProposal(tx, APPROVAL_ACTION.broadcastRetry, APPROVAL_TARGET.withdrawal, w.id);
      const open = await tx.adminApproval.findFirst({
        where: {
          action: APPROVAL_ACTION.broadcastRetry,
          targetType: APPROVAL_TARGET.withdrawal,
          targetId: w.id,
          status: 'pending',
        },
      });
      if (open && expiryOf(open) > now)
        throw new AppError(
          'CONFLICT',
          'A retry for this withdrawal is already waiting for a second admin',
          { ref: approvalRef(open.id) },
        );
      if (open)
        await expireLapsedApprovals(tx, this.audit, {
          actions: [APPROVAL_ACTION.broadcastRetry],
          now,
          expiryOf,
        });
      const approval = await tx.adminApproval.create({
        data: {
          action: APPROVAL_ACTION.broadcastRetry,
          targetType: APPROVAL_TARGET.withdrawal,
          targetId: w.id,
          requestedByAdminId: admin.id,
          requestReason: input.reason,
          payload: {
            reference,
            label: reference,
            amount: w.netAmount.toFixed(),
            network: w.network,
            statusAtRequest: w.status,
            reasonCategory: input.reasonCategory ?? null,
            idempotencyKey: input.idempotencyKey,
            requesterRoles: roles,
            expiresAt: expiresAt.toISOString(),
            decideAt: '/admin/blockchain/failed',
          },
        },
        include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
      });
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'chain.broadcast_retry.requested',
          targetType: AUDIT_TARGET_WITHDRAWAL,
          targetId: w.id,
          reason: input.reason,
          outcome: 'pending_approval',
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: approval.id,
            ref: approvalRef(approval.id),
            reference,
            statusAtRequest: w.status,
            expiresAt: expiresAt.toISOString(),
            effect:
              'none until a second admin approves; amount and destination can never be edited',
          },
        },
        tx,
      );
      return approval;
    });
    return { request: this.toRow(created, admin), replayed: false as const };
  }

  // ── decision / cancel ───────────────────────────────────────────────────────────────────────

  async decide(
    admin: AuthAdmin,
    approvalId: string,
    input: ChainChangeDecision,
    meta: RequestMeta,
  ) {
    const myRoles = this.assertRole(admin);
    const approval = await this.prisma.adminApproval.findUnique({ where: { id: approvalId } });
    if (!approval || !OWN_ACTIONS.includes(approval.action)) throw notFound('Change request');
    if (approval.status !== 'pending')
      throw new AppError('CONFLICT', `This request is ${approval.status}`);
    if (approval.requestedByAdminId === admin.id)
      throw new AppError(
        'FORBIDDEN',
        'Four-eyes rule: a different admin must decide this request',
        {
          reason: 'self_approval',
        },
      );
    const p = payloadOf(approval);
    const requesterRoles = Array.isArray(p.requesterRoles) ? (p.requesterRoles as string[]) : [];
    if (myRoles.every((r) => requesterRoles.includes(r)))
      throw new AppError(
        'FORBIDDEN',
        'Dual control: the second approver must hold a different role than the requester',
        { requesterRoles },
      );
    if (expiryOf(approval) <= new Date()) {
      await this.prisma.tx((tx) => this.expire(tx, approval));
      throw new AppError('CONFLICT', 'This request expired — ask for a new one');
    }
    const isRetry = approval.action === APPROVAL_ACTION.broadcastRetry;
    if (isRetry && input.decision === 'approve') {
      // Re-checked at decision time: the withdrawal may have confirmed, failed or been sent meanwhile.
      const w = await this.prisma.withdrawal.findUnique({ where: { id: approval.targetId } });
      if (!w) throw notFound('Withdrawal');
      const refuse = (message: string) =>
        new AppError('CONFLICT', message, { reason: 'retry_unavailable' });
      if (w.isDemo || w.network !== 'arbitrum')
        throw refuse('Only a real Arbitrum Sepolia test transfer can be retried.');
      if (w.status !== 'queued' && w.status !== 'broadcast')
        throw refuse(`The withdrawal is ${w.status} now; there is nothing to retry any more.`);
      if (!this.broadcaster.enabled)
        throw refuse('The withdrawal broadcaster is switched off in this environment.');
    }
    // verify3 power#3: approving needs a requester who is still active and still holds a chain-change role (declining stays open)
    if (input.decision === 'approve') await assertRequesterStillValid(this.prisma, approval, { anyRole: CHAIN_CONFIG_ROLES });
    await this.verifyMfa(admin, input.mfaCode);
    const approve = input.decision === 'approve';
    const cutoff = addHours(new Date(), -CHANGE_REQUEST_TTL_HOURS);
    const done = await this.prisma.tx(async (tx) => {
      if (approve) await assertRequesterStillValid(tx, approval, { anyRole: CHAIN_CONFIG_ROLES });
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
        const now = await tx.adminApproval.findUnique({
          where: { id: approval.id },
          select: { status: true },
        });
        throw new AppError(
          'CONFLICT',
          now?.status === 'pending'
            ? 'This request expired — ask for a new one'
            : 'This request was already decided',
        );
      }
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: isRetry
            ? approve
              ? 'chain.broadcast_retry.approved'
              : 'chain.broadcast_retry.declined'
            : approve
              ? 'chain.address_change.approved'
              : 'chain.address_change.declined',
          targetType: isRetry ? AUDIT_TARGET_WITHDRAWAL : approval.targetType,
          targetId: approval.targetId,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: approval.id,
            ref: approvalRef(approval.id),
            requestedByAdminId: approval.requestedByAdminId,
            ...(isRetry
              ? {
                  reference: p.reference,
                  effect: approve
                    ? 'existing broadcaster is run once for this withdrawal'
                    : 'nothing changed',
                }
              : {
                  entry: p.entryKey,
                  configKey: p.configKey,
                  from: p.currentAddress,
                  to: p.newAddress,
                  effect: approve
                    ? 'decision recorded only — the address changes when the configuration is rolled out through the normal path'
                    : 'nothing changed',
                }),
          },
        },
        tx,
      );
      if (isRetry && approve) {
        // fx8 (power#10): the broadcaster runs AFTER this transaction commits, so the record that an execution is about to be
        // attempted is written HERE, atomically with the approval. An error after the broadcaster call can no longer lose it;
        // `chain.broadcast_retry.executed` (below) still records the outcome.
        await this.audit.record(
          {
            actorType: 'admin',
            actorId: admin.id,
            actorLabel: admin.name,
            action: 'chain.broadcast_retry.started',
            targetType: AUDIT_TARGET_WITHDRAWAL,
            targetId: approval.targetId,
            reason: input.reason,
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
            metadata: {
              approvalId: approval.id,
              ref: approvalRef(approval.id),
              reference: p.reference,
              effect:
                'the existing broadcaster is about to run once for this withdrawal (amount and destination are read from the stored withdrawal)',
            },
          },
          tx,
        );
      }
      return tx.adminApproval.findUniqueOrThrow({
        where: { id: approval.id },
        include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
      });
    });
    let latest = done;
    if (isRetry && approve) latest = await this.executeRetry(admin, done, meta);
    return { request: this.toRow(latest, admin) };
  }

  /** Run the EXISTING withdrawal broadcaster once for the approved withdrawal (it reads amount and destination itself). */
  private async executeRetry(
    admin: AuthAdmin,
    approval: ApprovalWithNames,
    meta: RequestMeta,
  ): Promise<ApprovalWithNames> {
    const id = approval.targetId;
    let outcome = 'unchanged';
    let detail = '';
    try {
      const w = await this.prisma.withdrawal.findUnique({ where: { id } });
      if (!w) {
        outcome = 'not_found';
        detail = 'The withdrawal no longer exists.';
      } else if (w.status === 'queued') {
        const after = await this.broadcaster.broadcast(id);
        outcome = after === 'broadcast' ? 'sent' : 'unchanged';
        detail =
          after === 'broadcast'
            ? 'The broadcaster signed and sent the transfer; the tracker confirms it.'
            : `The broadcaster could not send it yet (status ${after}) — usually hot-wallet liquidity or an unreachable RPC; it keeps retrying.`;
      } else if (w.status === 'broadcast') {
        const after = await this.broadcaster.trackOne(id);
        outcome = after;
        detail =
          after === 'confirmed'
            ? 'The transfer is mined with the required confirmations and was settled.'
            : after === 'failed'
              ? 'The transfer failed on-chain; the funds went back to the player’s Available balance through the ledger.'
              : 'The stored transaction was re-checked (and re-sent unchanged if the node had dropped it); it is still pending.';
      } else {
        outcome = 'not_needed';
        detail = `The withdrawal is ${w.status}; nothing was sent.`;
      }
    } catch (err) {
      outcome = 'error';
      detail = errorSummary(err);
      this.logger.warn(`broadcast retry ${approval.id} failed: ${detail}`);
    }
    const at = new Date().toISOString();
    return this.prisma.tx(async (tx) => {
      const p = payloadOf(approval);
      const updated = await tx.adminApproval.update({
        where: { id: approval.id },
        data: { payload: { ...p, execution: { at, outcome, detail } } },
        include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
      });
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'chain.broadcast_retry.executed',
          targetType: AUDIT_TARGET_WITHDRAWAL,
          targetId: approval.targetId,
          reason: approval.decisionReason,
          outcome: outcome === 'error' ? 'failure' : 'success',
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { approvalId: approval.id, ref: approvalRef(approval.id), outcome, detail },
        },
        tx,
      );
      return updated;
    });
  }

  async cancel(admin: AuthAdmin, approvalId: string, input: ChainChangeCancel, meta: RequestMeta) {
    const approval = await this.prisma.adminApproval.findUnique({ where: { id: approvalId } });
    if (!approval || !OWN_ACTIONS.includes(approval.action)) throw notFound('Change request');
    if (approval.requestedByAdminId !== admin.id)
      throw new AppError('FORBIDDEN', 'Only the requester can withdraw a request');
    if (approval.status !== 'pending')
      throw new AppError('CONFLICT', `This request is ${approval.status}`);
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
          action: 'chain.change_request.withdrawn',
          targetType:
            approval.action === APPROVAL_ACTION.broadcastRetry
              ? AUDIT_TARGET_WITHDRAWAL
              : approval.targetType,
          targetId: approval.targetId,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: approval.id,
            ref: approvalRef(approval.id),
            requestedAction: approval.action,
          },
        },
        tx,
      );
      return tx.adminApproval.findUniqueOrThrow({
        where: { id: approval.id },
        include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
      });
    });
    return { request: this.toRow(row, admin) };
  }
}
