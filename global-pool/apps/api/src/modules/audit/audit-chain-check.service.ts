import { Injectable } from '@nestjs/common';
import type { AuditChainCheck } from '@gp/shared/schemas';

import type { RequestMeta } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from './audit.service';

export const CHAIN_CHECK_ACTION = 'audit.chain.verified';

/**
 * WHO ran the last chain check is a staff fact like a sign-in (`audit.chain*` rows, see `staff-actions.ts`): a reader without
 * `system.config.manage` sees that a check ran, when and with what result, not which administrator ran it (fx18, verify4 runner#0 — the
 * name is the actor label of the same row the audit feed redacts). His own run keeps his own name.
 */
export function redactChainCheck<T extends { by: string }>(
  reader: { permissions: readonly string[]; name?: string },
  check: T,
): T {
  if (reader.permissions.includes('system.config.manage')) return check;
  if (check.by === 'nobody' || check.by === 'system' || (reader.name !== undefined && check.by === reader.name)) return check;
  return { ...check, by: 'an administrator' };
}

/**
 * One full recomputation of the audit hash chain per cool-down, shared by everybody (fx8, power#9 / security#5): the cost is
 * O(rows of audit_logs) and every run appends an audit row, so an unlimited trigger was both a load lever and a way for a read
 * role to fill the log. The last run is read back from the audit log itself (`audit.chain.verified`), so the rule holds across
 * instances and restarts without any extra state.
 */
export const CHAIN_VERIFY_COOLDOWN_MS = 5 * 60_000;
/**
 * After a run that FOUND a break the cool-down is short (verify3 runner#7): a headline "intact" must never outlive a tamper by minutes,
 * and a failed result must be re-checkable at once after the cause is looked at. Bounded: one O(N) run per 30 s, and only for
 * administrators who may run a check at all ({@link canRunChainCheck}).
 */
export const CHAIN_VERIFY_FAILED_COOLDOWN_MS = 30_000;

/**
 * Running a recomputation needs MORE than reading the log: `audit.read` + `system.read` (Super Admin, Read-only auditor). The two GET
 * routes (`/admin/audit-logs/verify`, the finance ledger integrity panel) use the same rule: a caller WITHOUT it only reads the last
 * recorded result (verify3 power#1) — a read-only role can no longer make the system append an `audit.chain.verified` row under its name.
 */
export function canRunChainCheck(admin: { permissions: readonly string[] }): boolean {
  return admin.permissions.includes('audit.read') && admin.permissions.includes('system.read');
}

/**
 * Is a new recomputation allowed at `now` given when the last one ran (and whether it found the chain intact)? Pure (unit-tested).
 * A run that found a break is shown for 30 s only; an intact result for the full cool-down.
 */
export function chainCheckCooldown(
  lastRunAt: Date | null,
  now: Date,
  cooldownMs = CHAIN_VERIFY_COOLDOWN_MS,
  lastOk = true,
): { allowed: boolean; nextRunAt: Date | null } {
  if (!lastRunAt) return { allowed: true, nextRunAt: null };
  const next = new Date(lastRunAt.getTime() + (lastOk ? cooldownMs : Math.min(cooldownMs, CHAIN_VERIFY_FAILED_COOLDOWN_MS)));
  return next > now ? { allowed: false, nextRunAt: next } : { allowed: true, nextRunAt: null };
}

/**
 * THE gate for a full-chain recomputation (fx12, verify wave 3 pass 2, power#2 / security#4). Every route that wants "is the audit
 * chain intact" — the S5 button, `GET /admin/audit-logs/verify`, the finance ledger integrity panel — goes through
 * {@link check}: inside the cool-down the last result comes back unchanged (`cached: true`, its `computedAt`, the time the next run
 * is allowed), no recomputation and no new audit row; concurrent callers on one instance share the run in flight; a real run
 * appends exactly one `audit.chain.verified` row naming the admin who triggered it. Nothing here repairs, rewrites or deletes
 * anything. (`AuditService.verify()` stays the raw O(N) primitive and must not be called from a request path.)
 */
@Injectable()
export class AuditChainCheckService {
  private inflight: Promise<AuditChainCheck> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The last recorded run (read from the audit log itself), or null when the chain was never checked. */
  async last(): Promise<AuditChainCheck | null> {
    const row = await this.prisma.auditLog.findFirst({
      where: { action: CHAIN_CHECK_ACTION },
      orderBy: { seq: 'desc' },
    });
    if (!row) return null;
    const m = (row.metadata ?? {}) as Record<string, unknown>;
    return {
      at: row.createdAt.toISOString(),
      by: row.actorLabel ?? 'system',
      ok: m.ok === true,
      checked: typeof m.checked === 'number' ? m.checked : 0,
      headHash: typeof m.headHash === 'string' ? m.headHash : '',
      firstBrokenSeq: typeof m.firstBrokenSeq === 'string' ? m.firstBrokenSeq : null,
      problem: typeof m.problem === 'string' ? m.problem : null,
    };
  }

  /**
   * The READ-ONLY answer for a caller who may not run a check: the last recorded result flagged `cached: true` (with when it ran and
   * when the next run is allowed), or — when the chain was never checked — an honest "not checked yet" (`state: 'never_checked'`,
   * `ok: false`, `checked: 0`). It never recomputes and never writes an audit row (verify3 power#1).
   */
  async lastReadOnly(now = new Date()): Promise<AuditChainCheck> {
    const last = await this.last();
    if (!last) {
      return {
        at: now.toISOString(),
        by: 'nobody',
        ok: false,
        checked: 0,
        headHash: '',
        firstBrokenSeq: null,
        problem:
          'The audit chain has not been checked yet. An administrator with the System permission verifies it on the Security page.',
        cached: true,
        state: 'never_checked',
      };
    }
    const gate = chainCheckCooldown(new Date(last.at), now, CHAIN_VERIFY_COOLDOWN_MS, last.ok);
    return {
      ...last,
      computedAt: last.at,
      cached: true,
      state: 'checked',
      ...(gate.nextRunAt ? { nextRunAt: gate.nextRunAt.toISOString() } : {}),
    };
  }

  /** A fresh result when the cool-down allows one, otherwise the last result flagged `cached: true`. Callers check {@link canRunChainCheck} first. */
  async check(
    admin: { id: string; name: string },
    meta: RequestMeta,
    now = new Date(),
  ): Promise<AuditChainCheck> {
    const last = await this.last();
    const gate = chainCheckCooldown(last ? new Date(last.at) : null, now, CHAIN_VERIFY_COOLDOWN_MS, last?.ok ?? true);
    if (!gate.allowed && last) {
      return {
        ...last,
        computedAt: last.at,
        cached: true,
        state: 'checked',
        nextRunAt: gate.nextRunAt!.toISOString(),
      };
    }
    if (this.inflight) return { ...(await this.inflight), cached: true };
    this.inflight = this.run(admin, meta, now).finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async run(
    admin: { id: string; name: string },
    meta: RequestMeta,
    now: Date,
  ): Promise<AuditChainCheck> {
    const result = await this.audit.verify();
    const entry = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      actorLabel: admin.name,
      action: CHAIN_CHECK_ACTION,
      targetType: 'audit_chain',
      targetId: 'audit_logs',
      outcome: result.ok ? 'success' : 'failure',
      ip: meta.ip,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
      metadata: {
        ok: result.ok,
        checked: result.checked,
        headHash: result.headHash,
        firstBrokenSeq: result.firstBrokenSeq,
        problem: result.problem,
      },
    });
    const at = await this.prisma.auditLog.findUnique({
      where: { seq: BigInt(entry.seq) },
      select: { createdAt: true },
    });
    const computedAt = (at?.createdAt ?? now).toISOString();
    return {
      at: computedAt,
      computedAt,
      cached: false,
      state: 'checked',
      nextRunAt: new Date(
        new Date(computedAt).getTime() + (result.ok ? CHAIN_VERIFY_COOLDOWN_MS : CHAIN_VERIFY_FAILED_COOLDOWN_MS),
      ).toISOString(),
      by: admin.name,
      ok: result.ok,
      checked: result.checked,
      headHash: result.headHash,
      firstBrokenSeq: result.firstBrokenSeq,
      problem: result.problem,
    };
  }
}
