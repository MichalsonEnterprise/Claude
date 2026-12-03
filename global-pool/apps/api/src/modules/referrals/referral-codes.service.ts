import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  codeBaseFromHandle,
  initialsOf,
  maskHandle,
  normalizeReferralCode,
  referralPath,
  type CodeCheckView,
  type ReferralCodeView,
} from '@gp/shared/referrals';
import { randomInt } from 'node:crypto';

import { AppConfig } from '../../config/app-config';
import { PrismaService, type Db } from '../../infra/prisma/prisma.service';

/** One referral code per player: generated once ('NOVAK27'), never changed, never re-assigned. */
@Injectable()
export class ReferralCodesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  linkOf(code: string): { link: string; path: string } {
    const path = referralPath(code);
    return { link: `${this.config.env.APP_URL.replace(/\/$/, '')}${path}`, path };
  }

  view(row: { code: string; createdAt: Date }): ReferralCodeView {
    return { code: row.code, ...this.linkOf(row.code), createdAt: row.createdAt.toISOString() };
  }

  /** The player's code, created on first use (idempotent; safe under concurrent calls). Do not call inside a transaction. */
  async ensure(userId: string, db: Db = this.prisma): Promise<ReferralCodeView> {
    const existing = await db.referralCode.findUnique({ where: { userId } });
    if (existing) return this.view(existing);
    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { handle: true, publicId: true, isDemo: true },
    });
    const base = codeBaseFromHandle(user.handle ?? user.publicId);
    for (let attempt = 0; attempt < 40; attempt++) {
      const digits = attempt < 15 ? 2 : attempt < 30 ? 3 : 4;
      const code = `${base}${String(randomInt(0, 10 ** digits)).padStart(digits, '0')}`;
      try {
        const row = await db.referralCode.create({
          data: { userId, code, isDemo: user.isDemo },
        });
        return this.view(row);
      } catch (err) {
        if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002')
          throw err;
        const t = (err.meta as { target?: unknown } | undefined)?.target;
        const target = Array.isArray(t) ? t.join(',') : typeof t === 'string' ? t : '';
        if (target.includes('user_id')) {
          // a concurrent request created it first
          const row = await db.referralCode.findUniqueOrThrow({ where: { userId } });
          return this.view(row);
        }
        // code collision → try another suffix
      }
    }
    throw new Error('Could not allocate a referral code');
  }

  /** The owner of a code (enabled code, active account) or null. */
  async find(rawCode: string, db: Db = this.prisma) {
    const code = normalizeReferralCode(rawCode);
    if (!code) return null;
    const row = await db.referralCode.findUnique({
      where: { code },
      include: { user: { select: { id: true, handle: true, status: true, onboardedAt: true } } },
    });
    if (!row || row.disabledAt || row.user.status !== 'active' || !row.user.onboardedAt)
      return null;
    return { code: row.code, userId: row.user.id, handle: row.user.handle };
  }

  /** Public check used by the invite landing page and the onboarding field — only a masked handle is ever returned. */
  async check(rawCode: string): Promise<CodeCheckView> {
    const code = normalizeReferralCode(rawCode);
    const owner = code ? await this.find(code) : null;
    if (!code || !owner) {
      return {
        valid: false,
        code: code ?? rawCode.trim().toUpperCase().slice(0, 16),
        inviterMasked: null,
        inviterInitials: null,
      };
    }
    return {
      valid: true,
      code,
      inviterMasked: `@${maskHandle(owner.handle)}`,
      inviterInitials: initialsOf(owner.handle),
    };
  }
}
