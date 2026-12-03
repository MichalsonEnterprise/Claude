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
  /**
   * The code was refused because it is a VALID code of this factor for a step that was already accepted (a double submit, two tabs, a
   * retry), not a wrong guess. It cost nothing: the lockout counter is untouched. Callers that keep a counter of their own (the admin
   * sign-in) use it to give their own attempt back (verify4 security#5).
   */
  replay?: boolean;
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
   * READ-ONLY (verify5 runner#3 / power#7): is `code` a valid code of this factor for a step that was ALREADY accepted — a double click,
   * two tabs, a retry — and not a guess? It changes nothing and takes no lock, so a caller that keeps a lockout counter of its own (the
   * admin sign-in) can recognise a repeat BEFORE it reserves an attempt: a repeat then never touches the counter and can never trip the
   * lock, however many arrive at once. A code that is valid for a NEW step, a wrong code, a locked factor and a factor that has never
   * accepted a code are all "not a replay" (the caller's normal path, counting included, decides). `verifyRow` stays the authority when
   * the first use and its repeats really are simultaneous: it recognises the loser there too (`replay: true`).
   */
  async isAcceptedReplay(row: TotpSecret, code: string): Promise<boolean> {
    const trimmed = code.trim();
    if (row.status !== 'active' || row.lastUsedStep === null || !/^\d{6}$/.test(trimmed)) return false;
    if (row.lockedUntil && row.lockedUntil > new Date()) return false;
    const secret = decryptSecret(row.secretEnc, this.config.totpKey);
    const fresh = await verify({ secret, token: trimmed, epochTolerance: EPOCH_TOLERANCE_SECONDS, afterTimeStep: row.lastUsedStep });
    if (fresh.valid) return false;
    const again = await verify({ secret, token: trimmed, epochTolerance: EPOCH_TOLERANCE_SECONDS });
    return again.valid && 'timeStep' in again && again.timeStep <= row.lastUsedStep;
  }

  /**
   * Low-level check with replay protection + lockout bookkeeping. Never throws for a wrong code or a locked factor:
   * a locked factor comes back as `{ ok: false, lockedUntil }` (callers that surface it use `throwInvalid`).
   *
   * ONE transaction holds the row lock of the factor from the lock check to the bookkeeping (fx16, verify4 security#5 / power#0). The
   * check between them is CPU only (decrypt the seed, a few HMACs), so the lock is held for milliseconds, and because every request
   * for the same factor takes its turn there is nothing to reserve and nothing to give back:
   *   · locked → refused WITHOUT looking at the code (a correct code cannot clear a lock, a burst cannot test more than the budget);
   *   · a correct code → the step is remembered (replay protection) and the counter reset;
   *   · a REPLAY (a valid code of an already accepted step) → refused as `invalid_code`, counter and lock untouched — however many
   *     arrive at once, no 423 and no counted attempt (the earlier reserve-then-refund pair left 4 of 5 attempts used and answered 423
   *     to the 6th simultaneous replay);
   *   · a wrong code → counted; the STEP_UP_MAX_ATTEMPTS-th wrong code sets the lock and resets the counter.
   * The attempt that trips the lock is still checked first, so a correct code in that slot still succeeds.
   */
  async verifyRow(
    row: TotpSecret,
    code: string,
    options: { allowBackup: boolean },
  ): Promise<VerifyOutcome> {
    const { STEP_UP_MAX_ATTEMPTS: max, STEP_UP_LOCK_MINUTES: lockMinutes } = this.config.env;
    const now = new Date();
    const trimmed = code.trim();
    return this.prisma.tx(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM totp_secrets WHERE id = ${row.id}::uuid FOR UPDATE`;
        const fresh = await tx.totpSecret.findUniqueOrThrow({ where: { id: row.id } });
        if (fresh.lockedUntil && fresh.lockedUntil > now) {
          return { ok: false, method: null, attemptsRemaining: 0, lockedUntil: fresh.lockedUntil } satisfies VerifyOutcome;
        }
        let method: VerifyOutcome['method'] = null;
        let step: number | null = null;
        /** A valid code of this factor for a step that was already accepted: a repeat, not a guess. */
        let replay = false;
        if (/^\d{6}$/.test(trimmed)) {
          const secret = decryptSecret(fresh.secretEnc, this.config.totpKey);
          const result = await verify({
            secret,
            token: trimmed,
            epochTolerance: EPOCH_TOLERANCE_SECONDS,
            ...(fresh.lastUsedStep !== null ? { afterTimeStep: fresh.lastUsedStep } : {}),
          });
          step = result.valid && 'timeStep' in result ? result.timeStep : null;
          if (step !== null) method = 'totp';
          else if (fresh.lastUsedStep !== null) {
            // `afterTimeStep` refused it: is it a valid code of an already accepted step (a replay) or just a wrong code?
            const again = await verify({ secret, token: trimmed, epochTolerance: EPOCH_TOLERANCE_SECONDS });
            replay = again.valid && 'timeStep' in again && again.timeStep <= fresh.lastUsedStep;
          }
        } else if (options.allowBackup && /^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$/.test(trimmed)) {
          const used = await tx.backupCode.updateMany({
            where: { totpSecretId: row.id, codeHash: sha256Hex(normalizeBackup(trimmed)), usedAt: null },
            data: { usedAt: now },
          });
          if (used.count === 1) method = 'backup_code';
        }
        if (method) {
          await tx.totpSecret.update({
            where: { id: row.id },
            data: { failedAttempts: 0, lockedUntil: null, ...(step !== null ? { lastUsedStep: step } : {}) },
          });
          return { ok: true, method, attemptsRemaining: max, lockedUntil: null } satisfies VerifyOutcome;
        }
        if (replay) {
          // verify3 runner#8 / verify4 security#5: a replay is recognised only after the code proved valid for THIS factor, so it carries no
          // information a guesser could use; it is refused and costs nothing
          return { ok: false, method: null, attemptsRemaining: Math.max(0, max - fresh.failedAttempts), lockedUntil: null, replay: true } satisfies VerifyOutcome;
        }
        const attempts = fresh.failedAttempts + 1;
        if (attempts >= max) {
          const lockedUntil = addMinutes(now, lockMinutes);
          await tx.totpSecret.update({ where: { id: row.id }, data: { failedAttempts: 0, lockedUntil } });
          return { ok: false, method: null, attemptsRemaining: 0, lockedUntil } satisfies VerifyOutcome;
        }
        await tx.totpSecret.update({ where: { id: row.id }, data: { failedAttempts: attempts, lockedUntil: null } });
        return { ok: false, method: null, attemptsRemaining: max - attempts, lockedUntil: null } satisfies VerifyOutcome;
      },
      { timeoutMs: 15_000 },
    );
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
