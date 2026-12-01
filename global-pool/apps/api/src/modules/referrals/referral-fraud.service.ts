import { Injectable } from '@nestjs/common';
import {
  FRAUD_RULE_INFO,
  type AdminFraudFlagView,
  type FraudRule,
  type FraudStatus,
  type ReferralStatus,
} from '@gp/shared/referrals';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { iso } from './referrals-common';

/**
 * Admin review (read-only for now): the fraud flags the rules recorded at attribution. Deciding on a flag (clear /
 * confirm, which releases or voids the referral) is a four-eyes action built in the admin wave; nothing here edits a
 * referral, a commission or a payout.
 */
@Injectable()
export class ReferralFraudService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: { status?: FraudStatus; page: number; pageSize: number }) {
    const where = query.status ? { status: query.status } : {};
    const [rows, total, open] = await Promise.all([
      this.prisma.referralFraudFlag.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.referralFraudFlag.count({ where }),
      this.prisma.referralFraudFlag.count({ where: { status: 'open' } }),
    ]);
    const ids = [...new Set(rows.flatMap((r) => [r.referrerUserId, r.referredUserId]))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, handle: true, publicId: true },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    const refs = await this.prisma.referral.findMany({
      where: { id: { in: rows.map((r) => r.referralId).filter((x): x is string => !!x) } },
      select: { id: true, status: true },
    });
    const refStatus = new Map(refs.map((r) => [r.id, r.status as ReferralStatus]));
    const person = (id: string) => {
      const u = byId.get(id);
      return { id, handle: u?.handle ?? null, publicId: u?.publicId ?? '—' };
    };
    const items: AdminFraudFlagView[] = rows.map((r) => ({
      id: r.id,
      rule: r.rule as FraudRule,
      severity: FRAUD_RULE_INFO[r.rule as FraudRule]?.severity ?? r.severity,
      status: r.status as FraudStatus,
      referrer: person(r.referrerUserId),
      referred: person(r.referredUserId),
      referralStatus: r.referralId ? (refStatus.get(r.referralId) ?? null) : null,
      details: (r.details ?? {}) as Record<string, unknown>,
      createdAt: r.createdAt.toISOString(),
      reviewedAt: iso(r.reviewedAt),
    }));
    return { items, total, page: query.page, pageSize: query.pageSize, open };
  }
}
