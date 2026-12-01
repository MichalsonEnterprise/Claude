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
 * the numbers. Only a keyed hash is stored, never the address or user agent — and the hash is SALTED WITH THE UTC DAY AND
 * THE CODE (`Hasher.clickDevice`), so two rows of the same visitor on different days (or codes) cannot be linked. The rows
 * are append-only; how long they are kept is an owner decision (docs/REFERRALS.md, "Retention").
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
    const day = dayKey(now);
    const device =
      this.hasher.clickDevice(meta.ip, meta.userAgent, code, day) ??
      this.hasher.clickDevice('unknown', null, code, day);
    if (!device) return { counted: false };
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO referral_clicks (id, code, referrer_user_id, channel, device_hash, day_key, is_demo, created_at)
      VALUES (gen_random_uuid(), ${code}, ${owner.userId}::uuid, ${channel}, ${device}, ${day}, false, ${now})
      ON CONFLICT (code, device_hash, day_key) DO NOTHING
      RETURNING id::text AS id`;
    return { counted: rows.length > 0 };
  }
}
