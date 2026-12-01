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
import { utcTs } from '../../infra/prisma/utc';
import { ReferralCodesService } from './referral-codes.service';
import { Hasher } from './referrals-common';

/**
 * Click statistics: ONE counted row per network address per code per UTC day (unique key), so reloading the invite page —
 * or sending a different User-Agent each time — cannot inflate the numbers. Only a keyed hash is stored, never the address
 * (and the User-Agent is not read at all) — the hash is SALTED WITH THE UTC DAY AND THE CODE (`Hasher.clickVisitor`), so two
 * rows of the same visitor on different days (or codes) cannot be linked. A request from a location the platform treats as
 * restricted records nothing (the same decision the web client already makes before it calls this). The rows are
 * append-only; how long they are kept is an owner decision (docs/REFERRALS.md, "Retention").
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

  /**
   * @param permitted false for a request `GeoService` treats as restricted: nothing is recorded and the answer is the same
   *   `{ counted: false }` as for a duplicate or an unknown code (no hint about why).
   */
  async record(
    rawCode: string,
    channel: ReferralChannel,
    meta: RequestMeta,
    now = new Date(),
    permitted = true,
  ): Promise<ClickResult> {
    if (!permitted) return { counted: false };
    const code = normalizeReferralCode(rawCode);
    const owner = code ? await this.codes.find(code) : null;
    if (!code || !owner) return { counted: false };
    const day = dayKey(now);
    const device =
      this.hasher.clickVisitor(meta.ip, code, day) ?? this.hasher.clickVisitor('unknown', code, day);
    if (!device) return { counted: false };
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO referral_clicks (id, code, referrer_user_id, channel, device_hash, day_key, is_demo, created_at)
      VALUES (gen_random_uuid(), ${code}, ${owner.userId}::uuid, ${channel}, ${device}, ${day}, false, ${utcTs(now)})
      ON CONFLICT (code, device_hash, day_key) DO NOTHING
      RETURNING id::text AS id`;
    return { counted: rows.length > 0 };
  }
}
