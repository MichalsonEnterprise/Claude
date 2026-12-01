import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../infra/prisma/prisma.service';

/** Affiliate partner roster (admin read-only). The player referral programme lives in the referrals module. */
@Injectable()
export class AffiliatesService {
  constructor(private readonly prisma: PrismaService) {}

  async listAffiliates() {
    const rows = await this.prisma.affiliate.findMany({ orderBy: { code: 'asc' } });
    return rows.map((a) => ({
      id: a.id,
      code: a.code,
      name: a.name,
      plan: a.plan,
      status: a.status,
      isDemo: a.isDemo,
    }));
  }
}
