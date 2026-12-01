import { Injectable } from '@nestjs/common';
import type { AuditChainCheck } from '@gp/shared/schemas';

import type { RequestMeta } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from './audit.service';

export const CHAIN_CHECK_ACTION = 'audit.chain.verified';

/**
 * One full recomputation of the audit hash chain per cool-down, shared by everybody (fx8, power#9 / security#5): the cost is
 * O(rows of audit_logs) and every run appends an audit row, so an unlimited trigger was both a load lever and a way for a read
 * role to fill the log. The last run is read back from the audit log itself (`audit.chain.verified`), so the rule holds across
 * instances and restarts without any extra state.
 */
export const CHAIN_VERIFY_COOLDOWN_MS = 5 * 60_000;

/** Is a new recomputation allowed at `now` given when the last one ran? Pure (unit-tested). */
export function chainCheckCooldown(
  lastRunAt: Date | null,
  now: Date,
  cooldownMs = CHAIN_VERIFY_COOLDOWN_MS,
): { allowed: boolean; nextRunAt: Date | null } {
  if (!lastRunAt) return { allowed: true, nextRunAt: null };
  const next = new Date(lastRunAt.getTime() + cooldownMs);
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

  /** A fresh result when the cool-down allows one, otherwise the last result flagged `cached: true`. */
  async check(
    admin: { id: string; name: string },
    meta: RequestMeta,
    now = new Date(),
  ): Promise<AuditChainCheck> {
    const last = await this.last();
    const gate = chainCheckCooldown(last ? new Date(last.at) : null, now);
    if (!gate.allowed && last) {
      return {
        ...last,
        computedAt: last.at,
        cached: true,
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
      nextRunAt: new Date(new Date(computedAt).getTime() + CHAIN_VERIFY_COOLDOWN_MS).toISOString(),
      by: admin.name,
      ok: result.ok,
      checked: result.checked,
      headHash: result.headHash,
      firstBrokenSeq: result.firstBrokenSeq,
      problem: result.problem,
    };
  }
}
