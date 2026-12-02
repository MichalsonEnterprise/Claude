import { Injectable } from '@nestjs/common';
import type { TotpSecret } from '@prisma/client';
import { generateSecret, generateURI, verify } from 'otplib';
import { randomInt } from 'node:crypto';

import { decryptSecret, encryptSecret, sha256Hex } from '../../common/crypto';
import { AppError } from '../../common/errors';
import { addMinutes } from '../../common/time';
import { AppConfig } from '../../config/app-config';
import { PrismaService } from '../../infra/prisma/prisma.service';

const BACKUP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const BACKUP_CODE_COUNT = 10;
/** ±30 s clock-drift tolerance (one step either side). */
const EPOCH_TOLERANCE_SECONDS = 30;

export type TotpOwner = { userId: string } | { adminUserId: string };

export interface VerifyOutcome {
  ok: boolean;
  method: 'totp' | 'backup_code' | null;
  attemptsRemaining: number;
  lockedUntil: Date | null;
}

const normalizeBackup = (code: string) => code.trim().toUpperCase().replace(/-/g, '');

/**
 * RFC 6238 TOTP (otplib) for player step-up 2FA and mandatory admin MFA. Seeds are AES-256-GCM encrypted at rest;
 * each accepted time step is remembered (`last_used_step`) so a code can never be replayed; repeated failures lock
 * the factor for STEP_UP_LOCK_MINUTES.
 */
@Injectable()
export class TotpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  /** Start (or restart) enrolment: a new pending secret. An ACTIVE factor must be disabled first. */
  async enroll(
    owner: TotpOwner,
    label: string,
  ): Promise<{ secret: string; otpauthUrl: string; issuer: string }> {
    const existing = await this.find(owner);
    if (existing?.status === 'active') {
      throw new AppError('CONFLICT', 'Two-factor authentication is already enabled');
    }
    const secret = generateSecret();
    const secretEnc = encryptSecret(secret, this.config.totpKey);
    if (existing) {
      await this.prisma.totpSecret.update({
        where: { id: existing.id },
        data: {
          secretEnc,
          status: 'pending',
          failedAttempts: 0,
          lockedUntil: null,
          lastUsedStep: null,
        },
      });
    } else {
      await this.prisma.totpSecret.create({ data: { ...owner, secretEnc, status: 'pending' } });
    }
    const issuer = this.config.env.TOTP_ISSUER;
    return { secret, otpauthUrl: generateURI({ issuer, label, secret }), issuer };
  }

  /** Confirm enrolment with the first code → active + fresh backup codes (shown once). */
  async confirm(owner: TotpOwner, code: string): Promise<{ backupCodes: string[] }> {
    const row = await this.find(owner);
    if (!row) throw new AppError('BAD_REQUEST', 'Start two-factor enrolment first');
    if (row.status === 'active')
      throw new AppError('CONFLICT', 'Two-factor authentication is already enabled');
    const outcome = await this.verifyRow(row, code, { allowBackup: false });
    if (!outcome.ok) this.throwInvalid(outcome);
    await this.prisma.totpSecret.update({
      where: { id: row.id },
      data: { status: 'active', confirmedAt: new Date() },
    });
    return { backupCodes: await this.regenerateBackupCodes(row.id) };
  }

  async regenerateBackupCodes(totpSecretId: string): Promise<string[]> {
    const codes = Array.from({ length: BACKUP_CODE_COUNT }, () => {
      const raw = Array.from(
        { length: 8 },
        () => BACKUP_ALPHABET[randomInt(BACKUP_ALPHABET.length)],
      ).join('');
      return `${raw.slice(0, 4)}-${raw.slice(4)}`;
    });
    await this.prisma.$transaction([
      this.prisma.backupCode.deleteMany({ where: { totpSecretId } }),
      this.prisma.backupCode.createMany({
        data: codes.map((c) => ({ totpSecretId, codeHash: sha256Hex(normalizeBackup(c)) })),
      }),
    ]);
    return codes;
  }

  async disable(owner: TotpOwner): Promise<void> {
    const row = await this.find(owner);
    if (row) await this.prisma.totpSecret.delete({ where: { id: row.id } });
  }

  async status(owner: TotpOwner) {
    const row = await this.find(owner);
    const remaining = row
      ? await this.prisma.backupCode.count({ where: { totpSecretId: row.id, usedAt: null } })
      : 0;
    return {
      enabled: row?.status === 'active',
      pending: row?.status === 'pending',
      method: row?.status === 'active' ? ('authenticator_app' as const) : null,
      backupCodesRemaining: remaining,
      lockedUntil:
        row?.lockedUntil && row.lockedUntil > new Date() ? row.lockedUntil.toISOString() : null,
    };
  }

  find(owner: TotpOwner) {
    return this.prisma.totpSecret.findUnique({
      where: 'userId' in owner ? { userId: owner.userId } : { adminUserId: owner.adminUserId },
    });
  }

  /** Verify a code for an ACTIVE factor (TOTP, or a single-use backup code when allowed). Throws on failure. */
  async verifyActive(
    owner: TotpOwner,
    code: string,
    options: { allowBackup?: boolean } = {},
  ): Promise<VerifyOutcome> {
    const row = await this.find(owner);
    if (!row || row.status !== 'active') {
      throw new AppError('STEP_UP_REQUIRED', 'Set up two-factor authentication first', {
        reason: 'enroll_2fa',
      });
    }
    const outcome = await this.verifyRow(row, code, { allowBackup: options.allowBackup ?? true });
    if (!outcome.ok) this.throwInvalid(outcome);
    return outcome;
  }

  /**
   * Low-level check with replay protection + lockout bookkeeping. Never throws for a wrong code or a locked factor:
   * a locked factor comes back as `{ ok: false, lockedUntil }` (callers that surface it use `throwInvalid`).
   */
  async verifyRow(
    row: TotpSecret,
    code: string,
    options: { allowBackup: boolean },
  ): Promise<VerifyOutcome> {
    const { STEP_UP_MAX_ATTEMPTS: max } = this.config.env;
    const now = new Date();
    const slot = await this.reserveAttempt(row.id, now);
    if (slot.lockedUntil && !slot.lockedNow) {
      return { ok: false, method: null, attemptsRemaining: 0, lockedUntil: slot.lockedUntil };
    }
    const trimmed = code.trim();
    let method: VerifyOutcome['method'] = null;
    /** The code is a VALID one of this factor for a step that was already accepted: a repeat (double submit, two tabs), not a guess. */
    let replay = false;
    if (/^\d{6}$/.test(trimmed)) {
      const secret = decryptSecret(row.secretEnc, this.config.totpKey);
      const result = await verify({
        secret,
        token: trimmed,
        epochTolerance: EPOCH_TOLERANCE_SECONDS,
        ...(row.lastUsedStep !== null ? { afterTimeStep: row.lastUsedStep } : {}),
      });
      const step = result.valid && 'timeStep' in result ? result.timeStep : null;
      if (step !== null) {
        // Conditional update = atomic replay protection under concurrency.
        const claimed = await this.prisma.totpSecret.updateMany({
          where: {
            id: row.id,
            OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }],
          },
          data: { lastUsedStep: step, failedAttempts: 0, lockedUntil: null },
        });
        if (claimed.count === 1) method = 'totp';
        else replay = true; // another request accepted this very step between our read and our claim
      } else if (row.lastUsedStep !== null) {
        // `afterTimeStep` refused it: is it a valid code of an already accepted step (a replay) or just a wrong code?
        const again = await verify({ secret, token: trimmed, epochTolerance: EPOCH_TOLERANCE_SECONDS });
        replay = again.valid && 'timeStep' in again && again.timeStep <= row.lastUsedStep;
      }
    } else if (options.allowBackup && /^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$/.test(trimmed)) {
      const used = await this.prisma.backupCode.updateMany({
        where: {
          totpSecretId: row.id,
          codeHash: sha256Hex(normalizeBackup(trimmed)),
          usedAt: null,
        },
        data: { usedAt: now },
      });
      if (used.count === 1) {
        method = 'backup_code';
        await this.prisma.totpSecret.update({
          where: { id: row.id },
          data: { failedAttempts: 0, lockedUntil: null },
        });
      }
    }
    if (method) return { ok: true, method, attemptsRemaining: max, lockedUntil: null };

    // verify3 runner#8: a REPLAY of a step this admin already used (two parallel requests with the same valid code: one wins, the other
    // is refused) is still answered `invalid_code`, but it is not a wrong guess: the slot it reserved is given back, so a double
    // submit cannot walk the admin toward the lockout. Wrong codes are counted exactly as before (a replay is only recognised after the
    // code proved valid for THIS factor, so it carries no information a guesser could use).
    if (replay) {
      const remaining = await this.refundAttempt(row.id, slot);
      return { ok: false, method: null, attemptsRemaining: remaining, lockedUntil: null };
    }

    // The failure was already counted by the reservation (and a lock, if this was the last attempt).
    return {
      ok: false,
      method: null,
      attemptsRemaining: slot.lockedNow ? 0 : Math.max(0, max - slot.attempts),
      lockedUntil: slot.lockedNow ? slot.lockedUntil : null,
    };
  }

  /**
   * Count one attempt BEFORE the code is checked, under a row lock on the fresh row: concurrent guesses each take
   * their own slot, the lock lands on the STEP_UP_MAX_ATTEMPTS-th slot, nothing is checked while a lock is active,
   * and a slow request can never clear a lock another request set (no stale read-modify-write). A correct code
   * resets the counter afterwards.
   */
  private reserveAttempt(
    id: string,
    now: Date,
  ): Promise<{ attempts: number; lockedUntil: Date | null; lockedNow: boolean }> {
    const { STEP_UP_MAX_ATTEMPTS: max, STEP_UP_LOCK_MINUTES: lockMinutes } = this.config.env;
    return this.prisma.tx(async (tx) => {
      await tx.$queryRaw`SELECT id FROM totp_secrets WHERE id = ${id}::uuid FOR UPDATE`;
      const fresh = await tx.totpSecret.findUniqueOrThrow({
        where: { id },
        select: { failedAttempts: true, lockedUntil: true },
      });
      if (fresh.lockedUntil && fresh.lockedUntil > now) {
        return { attempts: 0, lockedUntil: fresh.lockedUntil, lockedNow: false };
      }
      const attempts = fresh.failedAttempts + 1;
      const lockedUntil = attempts >= max ? addMinutes(now, lockMinutes) : null;
      await tx.totpSecret.update({
        where: { id },
        data: lockedUntil
          ? { failedAttempts: 0, lockedUntil }
          : { failedAttempts: attempts, lockedUntil: null },
      });
      return { attempts, lockedUntil, lockedNow: lockedUntil !== null };
    });
  }

  /**
   * Give back the slot THIS attempt reserved (see `reserveAttempt`), under the same row lock. If the reservation was the one that
   * tripped the lock, the lock is lifted again (only while it is still the lock this attempt set); otherwise the counter goes down
   * by one (never below zero: a concurrent success already reset it). Returns the attempts the admin has left.
   */
  private refundAttempt(
    id: string,
    slot: { lockedUntil: Date | null; lockedNow: boolean },
  ): Promise<number> {
    const { STEP_UP_MAX_ATTEMPTS: max } = this.config.env;
    return this.prisma.tx(async (tx) => {
      await tx.$queryRaw`SELECT id FROM totp_secrets WHERE id = ${id}::uuid FOR UPDATE`;
      const fresh = await tx.totpSecret.findUniqueOrThrow({
        where: { id },
        select: { failedAttempts: true, lockedUntil: true },
      });
      if (slot.lockedNow) {
        if (fresh.lockedUntil && slot.lockedUntil && fresh.lockedUntil.getTime() === slot.lockedUntil.getTime()) {
          await tx.totpSecret.update({ where: { id }, data: { lockedUntil: null, failedAttempts: Math.max(0, max - 1) } });
          return 1;
        }
        return 0;
      }
      const next = Math.max(0, fresh.failedAttempts - 1);
      if (next !== fresh.failedAttempts) await tx.totpSecret.update({ where: { id }, data: { failedAttempts: next } });
      return Math.max(0, max - next);
    });
  }

  private throwInvalid(outcome: VerifyOutcome): never {
    if (outcome.lockedUntil) {
      throw new AppError('STEP_UP_LOCKED', 'Too many incorrect codes — try again later', {
        lockedUntil: outcome.lockedUntil.toISOString(),
      });
    }
    throw new AppError('STEP_UP_REQUIRED', 'Incorrect or expired code', {
      reason: 'invalid_code',
      attemptsRemaining: outcome.attemptsRemaining,
    });
  }
}
