import { Injectable } from '@nestjs/common';
import {
  dayKey,
  normalizeReferralCode,
  type ClickResult,
  type ReferralChannel,
} from '@gp/shared/referrals';

import type { RequestMeta } from '../../common/request';
import { AppConfig } from '../../config/app-config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ReferralCodesService } from './referral-codes.service';
import { Hasher } from './referrals-common';

/**
 * Click statistics: one row per device per code per UTC day (unique key), so reloading the invite page cannot inflate
 * the numbers. Only pseudonymous hashes are stored, never the address or user agent.
 */
@Injectable()
export class ReferralClicksService {
  private readonly hasher: Hasher;
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: ReferralCodesService,
    config: AppConfig,
  ) {
    this.hasher = new Hasher(config.env.JWT_ACCESS_SECRET);
  }

  async record(
    rawCode: string,
    channel: ReferralChannel,
    meta: RequestMeta,
    now = new Date(),
  ): Promise<ClickResult> {
    const code = normalizeReferralCode(rawCode);
    const owner = code ? await this.codes.find(code) : null;
    if (!code || !owner) return { counted: false };
    const device = this.hasher.device(meta.ip, meta.userAgent) ?? this.hasher.ip('unknown');
    if (!device) return { counted: false };
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO referral_clicks (id, code, referrer_user_id, channel, device_hash, day_key, is_demo, created_at)
      VALUES (gen_random_uuid(), ${code}, ${owner.userId}::uuid, ${channel}, ${device}, ${dayKey(now)}, false, ${now})
      ON CONFLICT (code, device_hash, day_key) DO NOTHING
      RETURNING id::text AS id`;
    return { counted: rows.length > 0 };
  }
}
