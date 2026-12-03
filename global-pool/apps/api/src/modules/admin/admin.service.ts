import { Injectable } from '@nestjs/common';
import type { Prisma, RestrictionType, WithdrawalStatus } from '@prisma/client';
import { RESTRICTION_REQUIRES_FOUR_EYES } from '@gp/shared/enums';
import { paginate, type AdminUsersQuery, type PaginationQuery } from '@gp/shared/schemas';

import { AppError, notFound } from '../../common/errors';
import { usdt } from '../../common/money';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { STAFF_ACTION, STAFF_ACTION_PREFIXES, STAFF_PUBLIC_METADATA_KEYS } from '../audit/staff-actions';
import { LedgerService } from '../ledger/ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import { maskEmail } from '../users/users.service';
import { WithdrawalsService } from '../withdrawals/withdrawals.service';
import { AdminSecurityService } from './admin-security.service';
import { approvalViewPermission, canReadRequestText, FourEyesService, PAYLOAD_FREE_TEXT_KEYS } from './four-eyes.service';
import {
  RESTRICTION_TEXT_PERMISSIONS,
  USER_PII_PERMISSION,
  canReadAmlData,
  canReadKycRecords,
  canReadRestrictionText,
  canSearchUserEmail,
  looksLikeEmail,
} from './user-visibility';

/**
 * Admin back-office. By design there is NO capability to edit round results, choose winners, move funds
 * arbitrarily, edit ledger rows or silently adjust balances — only reviewed, audited workflow actions.
 */
/**
 * The audit feed is read by every role with `audit.read` (Finance, Compliance, Read-only, Super Admin), but some rows carry data that
 * the dedicated screens keep behind a narrower right (verify3 security#2, widened by fx16 / verify4 security#7). Rows are NEVER dropped
 * (the chain and its counts stay whole); a reader without the narrower right gets the row with those fields emptied:
 *  - sanctions and AML rows (`compliance.sanctions*`, `sanctions.*`, `aml.*`): the matched list entry (`from`, `title`), the free-text
 *    reasons (`reason`, `requestReason`) and the effect text need `aml.read`;
 *  - staff sign-in and session rows (`admin.login*`, `admin.session*`, `audit.chain*`): who signed in from where — the admin's id and
 *    name, the IP address, the request id and the session reference — need `system.config.manage`, the S5 rule: everybody else sees that
 *    it happened, not who/where. The id went too (fx16: joined to the names of other rows it gave the name back), and so did EVERY other
 *    field that could be joined back to a person (fx18, verify4 runner#0): the request id, the session reference in the target id, and
 *    every metadata key but a small allow-list (`adminId`, `email`, `emailHash`, `lastSeenAt` … are gone). The `actorId` / `targetId`
 *    FILTERS of the feed never match a staff row for such a reader (else `?actorId=<id>&action=admin.login` would answer "did this
 *    admin sign in"), and the row hash covers a random `nonce` the reader never sees, so it cannot be used to test a guess;
 *  - FREE TEXT about a player's gambling, restrictions or identity checks (`user.restriction.*` needs users.restrict, aml.read or rg.read;
 *    `kyc.*` needs kyc.read or kyc.review; `user.rg.*`, `rg.*`, `compliance.rg*` need rg.read): the reason and the note fields. A
 *    Finance reader sees THAT a restriction was applied and by whom, not the sentence an agent wrote about the player;
 *  - the per-type DELIVERED COUNTS of a `marketing.dispatched` row need rg.read AND aml.read: regulatory (every active account) minus
 *    maintenance (active players) is the number of excluded / blocked / not-onboarded accounts, which Marketing and Finance may not read;
 *  - the SOURCE IP of every row written by an ADMIN needs system.config.manage (staff reconnaissance, the S5 rule). The admin's NAME stays
 *    on ordinary action rows: accountability ("who approved this withdrawal") is what the audit feed is for — whether the Read-only
 *    auditor may also see staff names on every row is an OWNER DECISION (docs/API.md), the safer half is applied.
 */
const SANCTIONS_ACTION = /^(?:compliance\.sanctions|sanctions\.|aml\.)/u;
const SANCTIONS_METADATA_KEYS = ['from', 'title', 'requestReason', 'effect', 'reason', 'subject', 'query', 'match', 'matchedEntry', 'name', 'handle', 'note'];
/** Rows whose reason / note describe a player's gambling, restrictions or identity checks → the permissions of which ANY one unlocks them. */
const FREE_TEXT_RULES: readonly { re: RegExp; anyOf: readonly string[] }[] = [
  { re: /^user\.restriction\./u, anyOf: RESTRICTION_TEXT_PERMISSIONS },
  { re: /^kyc\./u, anyOf: ['kyc.read', 'kyc.review'] },
  { re: /^(?:user\.rg\.|rg\.|compliance\.rg)/u, anyOf: ['rg.read'] },
];
/** The four-eyes rows (`approval.requested|approved|rejected|withdrawn`) about a person carry the requester's / decider's reason: the restriction family. */
const APPROVAL_ACTION = /^approval\./u;
const FREE_TEXT_METADATA_KEYS = ['reason', 'reasonCategory', 'note', 'notes', 'requestReason', 'decisionReason', 'rejectionReason', 'comment', 'comments', 'message', 'text', 'explanation', 'details', 'context', 'narrative', 'summary'];
const DISPATCH_COUNT_KEYS = ['delivered', 'batch'];

function withoutKeys(metadata: unknown, keys: readonly string[]): unknown {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return metadata;
  return Object.fromEntries(Object.entries(metadata as Record<string, unknown>).filter(([k]) => !keys.includes(k)));
}

/** An ALLOW-list: only these keys survive (a key added later stays private by default). */
function onlyKeys(metadata: unknown, keys: readonly string[]): unknown {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
  return Object.fromEntries(Object.entries(metadata as Record<string, unknown>).filter(([k]) => keys.includes(k)));
}

export function redactAuditRow<
  T extends {
    action: string;
    actorLabel: string | null;
    reason: string | null;
    ip: string | null;
    metadata: unknown;
    actorType?: string;
    actorId?: string | null;
    requestId?: string | null;
    targetType?: string | null;
    targetId?: string | null;
  },
>(admin: Pick<AuthAdmin, 'permissions'>, row: T): T {
  const has = (p: string) => admin.permissions.includes(p);
  let out = row;
  if (SANCTIONS_ACTION.test(out.action) && !has('aml.read')) {
    out = { ...out, reason: null, metadata: withoutKeys(out.metadata, SANCTIONS_METADATA_KEYS) };
  }
  if (STAFF_ACTION.test(out.action) && !has('system.config.manage')) {
    // the admin id goes too (verify4 runner#0): with it a reader joined the id to the name on every other row of the same feed, so
    // "everybody sees THAT a sign-in happened, only Compliance and Super Admin see who" was not true. So do the request id, the session
    // reference that the idle-timeout / reuse rows carry as their target, and every metadata key outside the allow-list (`adminId`,
    // `email`, `emailHash`, `lastSeenAt`, `nonce` …).
    out = {
      ...out,
      actorId: out.actorId === undefined ? undefined : null,
      actorLabel: null,
      ip: null,
      requestId: out.requestId === undefined ? undefined : null,
      targetId: out.targetId === undefined || out.targetType !== 'session' ? out.targetId : null,
      metadata: onlyKeys(out.metadata, STAFF_PUBLIC_METADATA_KEYS),
    };
  }
  for (const rule of FREE_TEXT_RULES) {
    if (rule.re.test(out.action) && !rule.anyOf.some(has)) {
      out = { ...out, reason: null, metadata: withoutKeys(out.metadata, FREE_TEXT_METADATA_KEYS) };
    }
  }
  // verify5 security#5: the reason of ANY row about a person (`targetType` 'user': `user.pii.revealed`, the four-eyes rows of a
  // restriction, …) is free text about a named player. A reader needs the personal-data right OR the own read right of the row's
  // family (the family rules above already decided those; a row without a family needs `users.pii.read`).
  if (out.targetType === 'user') {
    const family = FREE_TEXT_RULES.find((r) => r.re.test(out.action))?.anyOf ?? (APPROVAL_ACTION.test(out.action) ? RESTRICTION_TEXT_PERMISSIONS : []);
    if (!has(USER_PII_PERMISSION) && !family.some(has)) {
      out = { ...out, reason: null, metadata: withoutKeys(out.metadata, FREE_TEXT_METADATA_KEYS) };
    }
  }
  if (out.action === 'marketing.dispatched' && !(has('rg.read') && has('aml.read'))) {
    out = { ...out, metadata: withoutKeys(out.metadata, DISPATCH_COUNT_KEYS) };
  }
  if (out.actorType === 'admin' && out.ip !== null && !has('system.config.manage')) {
    out = { ...out, ip: null };
  }
  return out;
}

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly security: AdminSecurityService,
    private readonly withdrawals: WithdrawalsService,
    private readonly notifications: NotificationsService,
    private readonly fourEyes: FourEyesService,
  ) {}

  /**
   * The user list. WHAT A SEARCH MAY MATCH is what the row already shows the reader (verify5 security#1): the handle (contains) and the
   * public id (equals). The e-mail address is shown masked, so it is never matched by a substring (`contains` rebuilt an address
   * one query at a time, with no reveal and no audit row). A holder of `users.pii.read` may confirm ONE address by exact lower-case
   * equality; every such search writes one `user.pii.search` audit row (the number of hits, never the searched text).
   * AML data (`amlOpenAlerts`, `amlRiskLevel`) needs `aml.read` and is `null` otherwise (verify5 security#0).
   */
  async listUsers(
    admin: Pick<AuthAdmin, 'id' | 'name' | 'permissions'>,
    query: PaginationQuery & Partial<Omit<AdminUsersQuery, 'page' | 'pageSize'>>,
    meta?: RequestMeta,
  ) {
    const and: Prisma.UserWhereInput[] = [];
    let emailSearch = false;
    if (query.q) {
      const term = query.q.trim().toLowerCase();
      const or: Prisma.UserWhereInput[] = [
        { handle: { contains: term.replace(/^@/, '') } },
        { publicId: { equals: query.q.trim().toUpperCase() } },
      ];
      if (canSearchUserEmail(admin) && looksLikeEmail(term)) {
        or.push({ email: { equals: term } });
        emailSearch = true;
      }
      and.push({ OR: or });
    }
    if (query.status) and.push({ status: query.status });
    if (query.kycLevel) {
      and.push(
        query.kycLevel === 'none'
          ? { OR: [{ profile: { is: null } }, { profile: { kycLevel: 'none' } }] }
          : { profile: { kycLevel: query.kycLevel } },
      );
    }
    if (query.restricted === 'yes') and.push({ restrictions: { some: { liftedAt: null } } });
    if (query.restricted === 'no') and.push({ restrictions: { none: { liftedAt: null } } });
    const where: Prisma.UserWhereInput = and.length > 0 ? { AND: and } : {};
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          profile: true,
          restrictions: { where: { liftedAt: null } },
          amlAlerts: {
            where: { status: { in: ['open', 'under_review', 'escalated'] } },
            select: { riskLevel: true },
          },
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    if (emailSearch) {
      // one row per search that was allowed to match an address: who, when, how many hits. NEVER the searched text.
      await this.audit.record({
        actorType: 'admin',
        actorId: admin.id,
        actorLabel: admin.name,
        action: 'user.pii.search',
        ip: meta?.ip ?? null,
        userAgent: meta?.userAgent ?? null,
        requestId: meta?.requestId ?? null,
        metadata: { field: 'email', hits: total },
      });
    }
    // Ledger-derived totals (read-only) for the page — one query per row, page size ≤ 100.
    const balances = await Promise.all(rows.map((u) => this.ledger.userBalances(u.id)));
    const RANK = { low: 1, medium: 2, high: 3, critical: 4 } as const;
    const showAml = canReadAmlData(admin);
    return paginate(
      rows.map((u, i) => ({
        id: u.id,
        publicId: u.publicId,
        handle: u.handle,
        emailMasked: maskEmail(u.email),
        country: u.profile?.country ?? null,
        kycLevel: u.profile?.kycLevel ?? 'none',
        vipTier: u.profile?.vipTier ?? 'bronze',
        status: u.status,
        onboarded: u.onboardedAt !== null,
        restrictions: u.restrictions.map((r) => r.type),
        createdAt: u.createdAt.toISOString(),
        lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
        totalBalance: balances[i]?.total ?? '0.00',
        // `null` = "not yours to see" (no `aml.read`), never 0: "no alerts" and "hidden" must stay different facts
        amlOpenAlerts: showAml ? u.amlAlerts.length : null,
        amlRiskLevel: showAml
          ? (u.amlAlerts.reduce<keyof typeof RANK | null>(
              (acc, a) => (acc === null || RANK[a.riskLevel] > RANK[acc] ? a.riskLevel : acc),
              null,
            ) ?? null)
          : null,
        isDemo: u.isDemo,
      })),
      total,
      query,
    );
  }

  async userDetail(admin: Pick<AuthAdmin, 'permissions'>, id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        profile: true,
        restrictions: { orderBy: { appliedAt: 'desc' } },
        kycRecords: { orderBy: { createdAt: 'desc' }, take: 5 },
        amlAlerts: { orderBy: { createdAt: 'desc' }, take: 10 },
        totpSecret: { select: { status: true } },
      },
    });
    if (!user) throw notFound('User');
    const [balances, transactions, sessions] = await Promise.all([
      this.ledger.userBalances(id),
      this.prisma.transaction.findMany({
        where: { userId: id },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.prisma.session.count({ where: { userId: id, revokedAt: null } }),
    ]);
    const showAml = canReadAmlData(admin);
    const showRestrictionText = canReadRestrictionText(admin);
    const showKyc = canReadKycRecords(admin);
    return {
      id: user.id,
      publicId: user.publicId,
      handle: user.handle,
      emailMasked: maskEmail(user.email),
      status: user.status,
      country: user.profile?.country ?? null,
      kycLevel: user.profile?.kycLevel ?? 'none',
      vip: { tier: user.profile?.vipTier ?? 'bronze', level: user.profile?.vipLevel ?? 1 },
      twoFactorEnabled: user.totpSecret?.status === 'active',
      onboardedAt: user.onboardedAt?.toISOString() ?? null,
      balances,
      activeSessions: sessions,
      restrictions: user.restrictions.map((r) => ({
        id: r.id,
        type: r.type,
        // the sentence an agent wrote about the person: `users.restrict`, `aml.read` or `rg.read` (the audit feed's rule, one helper)
        reason: showRestrictionText ? r.reason : null,
        appliedAt: r.appliedAt.toISOString(),
        liftedAt: r.liftedAt?.toISOString() ?? null,
        liftReason: showRestrictionText ? r.liftReason : null,
      })),
      // the per-record identity-check history (status, provider) is the KYC screen's data: `kyc.read` or `kyc.review`; the level above stays
      // with `users.read`. `null` = not yours to see, `[]` = no record (re-verification api#minor)
      kyc: showKyc
        ? user.kycRecords.map((k) => ({
            id: k.id,
            level: k.level,
            status: k.status,
            provider: k.provider,
            createdAt: k.createdAt.toISOString(),
          }))
        : null,
      // `null` without `aml.read` (the AML routes answer 403 to those roles); `[]` means "no alerts"
      amlAlerts: showAml
        ? user.amlAlerts.map((a) => ({
            id: a.id,
            riskLevel: a.riskLevel,
            rule: a.rule,
            status: a.status,
            createdAt: a.createdAt.toISOString(),
          }))
        : null,
      recentTransactions: transactions.map((t) => ({
        reference: t.reference,
        type: t.type,
        status: t.status,
        amount: usdt(t.amount),
        netAmount: usdt(t.netAmount),
        createdAt: t.createdAt.toISOString(),
      })),
      isDemo: user.isDemo,
    };
  }

  async applyRestriction(
    admin: AuthAdmin,
    userId: string,
    input: { type: RestrictionType; reason: string; mfaCode: string; reasonCategory?: string },
    meta: RequestMeta,
  ) {
    await this.security.assertSensitive(admin, 'users.restrict', input);
    if (RESTRICTION_REQUIRES_FOUR_EYES[input.type]) {
      // Withdrawal holds and account suspensions need a second admin (ADM-X1): store a request, change nothing yet.
      const target = await this.prisma.user.findUnique({ where: { id: userId } });
      if (!target) throw notFound('User');
      const active = await this.prisma.userRestriction.findFirst({
        where: { userId, type: input.type, liftedAt: null },
      });
      if (active) throw new AppError('CONFLICT', `Restriction ${input.type} is already active`);
      return this.fourEyes.request(
        admin,
        {
          action: 'user.restriction.apply',
          targetType: 'user',
          targetId: userId,
          reason: input.reason,
          reasonCategory: input.reasonCategory,
          payload: {
            type: input.type,
            userHandle: target.handle,
            userPublicId: target.publicId,
          },
          dedupeKey: input.type,
        },
        meta,
      );
    }
    return this.prisma.tx(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) throw notFound('User');
      const existing = await tx.userRestriction.findFirst({
        where: { userId, type: input.type, liftedAt: null },
      });
      if (existing) throw new AppError('CONFLICT', `Restriction ${input.type} is already active`);
      const restriction = await tx.userRestriction.create({
        data: { userId, type: input.type, reason: input.reason, appliedByAdminId: admin.id },
      });
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'user.restriction.applied',
          targetType: 'user',
          targetId: userId,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            restrictionId: restriction.id,
            type: input.type,
            reasonCategory: input.reasonCategory ?? null,
            fourEyes: false,
          },
        },
        tx,
      );
      await this.notifications.notify(tx, {
        userId,
        type: 'account.restriction',
        title: 'Account restriction applied',
        body: 'Some actions on your account are restricted. Contact support for details.',
        data: { type: input.type },
      });
      return {
        status: 'active' as const,
        id: restriction.id,
        type: restriction.type,
        appliedAt: restriction.appliedAt.toISOString(),
      };
    });
  }

  async liftRestriction(
    admin: AuthAdmin,
    userId: string,
    restrictionId: string,
    input: { reason: string; mfaCode: string; reasonCategory?: string },
    meta: RequestMeta,
  ) {
    await this.security.assertSensitive(admin, 'users.restrict', input);
    return this.prisma.tx(async (tx) => {
      const r = await tx.userRestriction.findFirst({
        where: { id: restrictionId, userId, liftedAt: null },
      });
      if (!r) throw notFound('Active restriction');
      const lifted = await tx.userRestriction.update({
        where: { id: r.id },
        data: { liftedAt: new Date(), liftedByAdminId: admin.id, liftReason: input.reason },
      });
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'user.restriction.lifted',
          targetType: 'user',
          targetId: userId,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { restrictionId, type: r.type, reasonCategory: input.reasonCategory ?? null },
        },
        tx,
      );
      return { id: lifted.id, type: lifted.type, liftedAt: lifted.liftedAt!.toISOString() };
    });
  }

  async withdrawalQueue(query: PaginationQuery & { status?: WithdrawalStatus }) {
    const where: Prisma.WithdrawalWhereInput = {
      status: query.status ?? {
        in: ['under_review', 'queued', 'requested', 'risk_check', 'broadcast'],
      },
    };
    const [rows, total] = await Promise.all([
      this.prisma.withdrawal.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          user: { select: { publicId: true, handle: true } },
          events: { orderBy: { createdAt: 'asc' } },
        },
      }),
      this.prisma.withdrawal.count({ where }),
    ]);
    const approvals = await this.prisma.adminApproval.findMany({
      where: {
        targetType: 'withdrawal',
        targetId: { in: rows.map((r) => r.id) },
        status: 'pending',
      },
    });
    return paginate(
      rows.map((w) => ({
        ...this.withdrawals.view(w),
        user: { publicId: w.user.publicId, handle: w.user.handle },
        riskFlags: w.riskFlags,
        pendingApproval: approvals.find((a) => a.targetId === w.id)
          ? {
              approvals: 1,
              of: 2,
              requestedByAdminId: approvals.find((a) => a.targetId === w.id)!.requestedByAdminId,
            }
          : null,
      })),
      total,
      query,
    );
  }

  async approveWithdrawal(
    admin: AuthAdmin,
    id: string,
    input: { reason: string; mfaCode: string },
    meta: RequestMeta,
  ) {
    // Four-eyes pre-check before consuming an MFA code: the first approver can never give the second approval.
    const mine = await this.prisma.adminApproval.findFirst({
      where: {
        targetType: 'withdrawal',
        targetId: id,
        action: 'withdrawal.approve',
        status: 'pending',
        requestedByAdminId: admin.id,
      },
    });
    if (mine)
      throw new AppError(
        'FORBIDDEN',
        'Four-eyes rule: a different admin must give the second approval',
      );
    await this.security.assertSensitive(admin, 'withdrawals.approve', input);
    return this.withdrawals.adminApprove(admin, id, input.reason, meta);
  }

  async rejectWithdrawal(
    admin: AuthAdmin,
    id: string,
    input: { reason: string; mfaCode: string },
    meta: RequestMeta,
  ) {
    await this.security.assertSensitive(admin, 'withdrawals.reject', input);
    return this.withdrawals.adminReject(admin, id, input.reason, meta);
  }

  /**
   * Four-eyes requests of the modules this admin may read — the same per-request rule as the inbox and the detail
   * (withdrawals → withdrawals.read, restrictions → users.read, role changes → system.read, breaker →
   * rounds.read): reasons and payloads (player handles, restriction types) never reach other roles.
   */
  async approvals(
    admin: Pick<AuthAdmin, 'permissions'>,
    status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired' = 'pending',
  ) {
    const rows = await this.prisma.adminApproval.findMany({
      where: { status },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { requestedBy: { select: { name: true } }, decidedBy: { select: { name: true } } },
    });
    const visible = rows.filter((a) => admin.permissions.includes(approvalViewPermission(a)));
    return visible.map((a) => {
      // a request about a player: the sentence an agent wrote is read by the personal-data or a restriction-family right only (the rule of
      // the audit feed and of the inbox; re-verification api#major). `null` = not yours to see, `textHidden` says so.
      const textHidden = !canReadRequestText(admin, a);
      const payload =
        textHidden && a.payload && typeof a.payload === 'object' && !Array.isArray(a.payload)
          ? Object.fromEntries(Object.entries(a.payload).filter(([k]) => !PAYLOAD_FREE_TEXT_KEYS.includes(k)))
          : a.payload;
      return {
        id: a.id,
        action: a.action,
        targetType: a.targetType,
        targetId: a.targetId,
        status: a.status,
        requestedBy: a.requestedBy.name,
        requestReason: textHidden ? null : a.requestReason,
        decidedBy: a.decidedBy?.name ?? null,
        decisionReason: textHidden ? null : a.decisionReason,
        textHidden,
        payload,
        createdAt: a.createdAt.toISOString(),
        decidedAt: a.decidedAt?.toISOString() ?? null,
      };
    });
  }

  async auditLogs(
    admin: Pick<AuthAdmin, 'permissions'>,
    query: PaginationQuery & {
      action?: string;
      actorId?: string;
      targetType?: string;
      targetId?: string;
    },
  ) {
    const where: Prisma.AuditLogWhereInput = {
      ...(query.action ? { action: { startsWith: query.action } } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.targetType ? { targetType: query.targetType } : {}),
      ...(query.targetId ? { targetId: query.targetId } : {}),
      // a reader who may not see WHO signed in must not be able to ask: "did admin <id> sign in?" (`?actorId=<id>&action=admin.login`),
      // "which rows belong to this session?" (`?targetId=<session ref>`) or to count them. The staff rows are simply outside those two
      // filters for him; they stay in the unfiltered feed, redacted (fx18, verify4 runner#0).
      ...((query.actorId || query.targetId) && !admin.permissions.includes('system.config.manage')
        ? { NOT: STAFF_ACTION_PREFIXES.map((action) => ({ action: { startsWith: action } })) }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { seq: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return paginate(
      rows.map((r) =>
        redactAuditRow(admin, {
          id: r.id,
          seq: r.seq.toString(),
          actorType: r.actorType,
          actorId: r.actorId,
          actorLabel: r.actorLabel,
          action: r.action,
          targetType: r.targetType,
          targetId: r.targetId,
          reason: r.reason,
          outcome: r.outcome,
          ip: r.ip,
          requestId: r.requestId,
          metadata: r.metadata,
          prevHash: r.prevHash,
          hash: r.hash,
          createdAt: r.createdAt.toISOString(),
        }),
      ),
      total,
      query,
    );
  }
}
