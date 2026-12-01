import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AFFILIATE_ACTION_TARGET,
  AFFILIATE_STATUS_LABEL,
  type AffiliateAdminStatus,
  type AffiliateStatusAction,
} from '@gp/shared/schemas';

import { AppError, notFound } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AdminSecurityService } from '../admin/admin-security.service';
import { AuditService } from '../audit/audit.service';

/** Allowed moves: approve releases a hold / lifts a suspension; review holds the commission; suspend stops accrual. */
const ALLOWED: Record<AffiliateStatusAction['action'], readonly AffiliateAdminStatus[]> = {
  approve: ['under_review', 'suspended'],
  review: ['active'],
  suspend: ['active', 'under_review'],
};

/**
 * ADM-A1 write: approve / put under review / suspend an affiliate (the owner of a referral code), with a written reason.
 * It changes ONLY the affiliate's admin state: a suspended affiliate accrues nothing (a `skipped` row records why), an
 * under-review affiliate's commission waits until an admin approves. It never changes an amount, a balance, a referral or a
 * round. The state row, its append-only event and the hash-chained audit row are written in one transaction.
 */
@Injectable()
export class AffiliatesAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly security: AdminSecurityService,
    private readonly audit: AuditService,
  ) {}

  async setStatus(
    admin: AuthAdmin,
    userId: string,
    input: AffiliateStatusAction,
    meta: RequestMeta,
  ) {
    await this.security.assertSensitive(admin, 'affiliates.manage', { reason: input.reason });
    const code = await this.prisma.referralCode.findUnique({
      where: { userId },
      select: { code: true, user: { select: { handle: true, publicId: true } } },
    });
    if (!code) throw notFound('Affiliate');
    const target = AFFILIATE_ACTION_TARGET[input.action];

    return this.prisma.tx(async (tx) => {
      // one row per affiliate, locked while the decision is made (two admins cannot both move the same affiliate)
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO affiliate_admin_states (user_id, status, updated_at)
        VALUES (${userId}::uuid, 'active', (now() AT TIME ZONE 'UTC')) ON CONFLICT (user_id) DO NOTHING`);
      const [locked] = await tx.$queryRaw<{ status: string }[]>(
        Prisma.sql`SELECT status FROM affiliate_admin_states WHERE user_id = ${userId}::uuid FOR UPDATE`,
      );
      const from = (locked?.status ?? 'active') as AffiliateAdminStatus;
      if (from === target) {
        throw new AppError('CONFLICT', `This affiliate is already ${AFFILIATE_STATUS_LABEL[from].toLowerCase()}`, {
          status: from,
        });
      }
      if (!ALLOWED[input.action].includes(from)) {
        throw new AppError(
          'CONFLICT',
          `An affiliate who is ${AFFILIATE_STATUS_LABEL[from].toLowerCase()} cannot be moved with “${input.action}”`,
          { status: from, action: input.action },
        );
      }
      const now = new Date();
      await tx.affiliateAdminState.update({
        where: { userId },
        data: {
          status: target,
          reason: input.reason,
          decidedByAdminId: admin.id,
          decidedByName: admin.name,
          decidedAt: now,
        },
      });
      await tx.affiliateAdminEvent.create({
        data: {
          userId,
          fromStatus: from,
          toStatus: target,
          reason: input.reason,
          adminId: admin.id,
          adminName: admin.name,
        },
      });
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: `affiliates.${input.action}`,
          targetType: 'affiliate',
          targetId: userId,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            from,
            to: target,
            code: code.code,
            handle: code.user.handle,
            effect:
              target === 'suspended'
                ? 'accrual stops (skipped rows)'
                : target === 'under_review'
                  ? 'accrual waits for a decision'
                  : 'accrual continues',
          },
        },
        tx,
      );
      return {
        userId,
        from,
        status: target,
        label: AFFILIATE_STATUS_LABEL[target],
        decidedBy: admin.name,
        decidedAt: now.toISOString(),
        auditSeq: entry.seq,
        note:
          target === 'suspended'
            ? 'Commission stops accruing for this affiliate. Existing accrual rows and balances are never changed.'
            : target === 'under_review'
              ? 'New commission waits until an admin approves the affiliate. Nothing already accrued changes.'
              : 'Commission accrues again from the next accrual run. Nothing already accrued changes.',
      };
    });
  }

  /** The history of one affiliate's status (append-only). */
  async history(userId: string) {
    const code = await this.prisma.referralCode.findUnique({
      where: { userId },
      select: { code: true, user: { select: { handle: true, publicId: true } } },
    });
    if (!code) throw notFound('Affiliate');
    const [state, events] = await Promise.all([
      this.prisma.affiliateAdminState.findUnique({ where: { userId } }),
      this.prisma.affiliateAdminEvent.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);
    return {
      affiliate: { userId, handle: code.user.handle, publicId: code.user.publicId, code: code.code },
      status: (state?.status ?? 'active') as AffiliateAdminStatus,
      events: events.map((e) => ({
        id: e.id,
        from: e.fromStatus as AffiliateAdminStatus,
        to: e.toStatus as AffiliateAdminStatus,
        reason: e.reason,
        admin: e.adminName,
        at: e.createdAt.toISOString(),
      })),
    };
  }
}
