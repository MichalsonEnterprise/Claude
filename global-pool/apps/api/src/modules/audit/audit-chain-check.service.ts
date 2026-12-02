import { Injectable } from '@nestjs/common';
import type { AuditChainCheck, ConfigReconciliation, ReconciliationTable } from '@gp/shared/schemas';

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
      ...(isReconciliation(m.reconciliation) ? { reconciliation: m.reconciliation } : {}),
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
    const reconciliation = await this.reconcile();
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
        reconciliation,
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
      reconciliation,
    };
  }

  /**
   * READ-ONLY reconciliation of the four guarded config tables (verify5 power#0). The hash chain proves the audit rows were not
   * rewritten; it says nothing about a `game_status_events`, `game_config_activations`, `feature_flags` or `geo_rules` row written by
   * someone who owns the tables and switched the triggers off. Every such row must be backed by what the approval path writes:
   *  - a status event / config activation: an APPROVED four-eyes request for that very title (and version), decided by the admin the row
   *    names and not by its requester, AND the `games.status.applied` / `games.config.applied` audit row of that approval;
   *  - a feature flag: the latest audit row for its key (`system.flag.changed` or `pool.circuit_breaker.applied`, by an admin) says the
   *    value the row holds — or, for a flag that is ON (the default of every flag), no audit row at all;
   *  - a restricted-country rule: the latest `compliance.geo_rule.applied|seeded` audit row for the country says what the rule says.
   * It reports; it never repairs, rewrites or deletes anything, and it does not change `ok` (the chain itself).
   */
  async reconcile(): Promise<ConfigReconciliation> {
    const status = await this.prisma.$queryRaw<{ label: string }[]>`
      SELECT e.game_slug || ' #' || e.ref_number::text AS label
        FROM game_status_events e
        LEFT JOIN admin_approvals ap
          ON ap.id = e.approval_id AND ap.action = 'games.status.change' AND ap.target_type = 'game_status'
         AND ap.target_id = e.game_slug AND ap.status = 'approved'
         AND ap.decided_by_admin_id = e.approved_by_admin_id AND ap.requested_by_admin_id = e.requested_by_admin_id
         AND ap.decided_by_admin_id <> ap.requested_by_admin_id
       WHERE ap.id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM audit_logs al
             WHERE al.action = 'games.status.applied' AND al.target_type = 'game_status' AND al.target_id = e.game_slug
               AND al.actor_type::text = 'admin' AND al.actor_id = e.approved_by_admin_id::text
               AND al.metadata ->> 'approvalId' = e.approval_id::text)
       ORDER BY e.ref_number DESC LIMIT 5`;
    const statusUnmatched = await this.prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM game_status_events e
       WHERE NOT EXISTS (
               SELECT 1 FROM admin_approvals ap
                WHERE ap.id = e.approval_id AND ap.action = 'games.status.change' AND ap.target_type = 'game_status'
                  AND ap.target_id = e.game_slug AND ap.status = 'approved'
                  AND ap.decided_by_admin_id = e.approved_by_admin_id AND ap.requested_by_admin_id = e.requested_by_admin_id
                  AND ap.decided_by_admin_id <> ap.requested_by_admin_id)
          OR NOT EXISTS (
               SELECT 1 FROM audit_logs al
                WHERE al.action = 'games.status.applied' AND al.target_type = 'game_status' AND al.target_id = e.game_slug
                  AND al.actor_type::text = 'admin' AND al.actor_id = e.approved_by_admin_id::text
                  AND al.metadata ->> 'approvalId' = e.approval_id::text)`;
    const [statusRows] = await this.prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM game_status_events`;

    const activations = await this.prisma.$queryRaw<{ label: string }[]>`
      SELECT c.game_slug || ' v' || c.version::text AS label
        FROM game_config_activations c
       WHERE NOT EXISTS (
               SELECT 1 FROM game_config_versions v JOIN admin_approvals ap ON ap.id = v.approval_id
                WHERE v.id = c.version_id AND v.game_slug = c.game_slug AND v.version = c.version
                  AND ap.action = 'games.config.change' AND ap.target_type = 'game_config' AND ap.target_id = c.game_slug
                  AND ap.status = 'approved' AND ap.decided_by_admin_id = c.approved_by_admin_id
                  AND ap.requested_by_admin_id = v.requested_by_admin_id AND ap.decided_by_admin_id <> ap.requested_by_admin_id
                  AND EXISTS (
                    SELECT 1 FROM audit_logs al
                     WHERE al.action = 'games.config.applied' AND al.target_type = 'game_config' AND al.target_id = c.game_slug
                       AND al.actor_type::text = 'admin' AND al.actor_id = c.approved_by_admin_id::text
                       AND al.metadata ->> 'approvalId' = v.approval_id::text))
       ORDER BY c.created_at DESC`;
    const [activationRows] = await this.prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM game_config_activations`;

    const flags = await this.prisma.$queryRaw<{ label: string }[]>`
      SELECT f.key AS label
        FROM feature_flags f
        LEFT JOIN LATERAL (
          SELECT CASE WHEN al.action = 'system.flag.changed' THEN al.metadata ->> 'to'
                      WHEN al.metadata ->> 'action' = 'resume_new_entries' THEN 'true' ELSE 'false' END AS v
            FROM audit_logs al
           WHERE al.target_id = f.key AND al.actor_type::text = 'admin'
             AND ((al.action = 'system.flag.changed' AND al.target_type = 'system_flag')
               OR (al.action = 'pool.circuit_breaker.applied' AND al.target_type = 'feature_flag'))
           ORDER BY al.seq DESC LIMIT 1
        ) l ON true
       WHERE f.key <> 'real_money.enabled'
         AND ((l.v IS NULL AND NOT f.enabled) OR (l.v IS NOT NULL AND l.v <> f.enabled::text))
       ORDER BY f.key`;
    const [flagRows] = await this.prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM feature_flags`;

    const geo = await this.prisma.$queryRaw<{ label: string }[]>`
      SELECT g.country_code::text AS label
        FROM geo_rules g
        LEFT JOIN LATERAL (
          SELECT al.metadata ->> 'after' AS v FROM audit_logs al
           WHERE al.target_type = 'geo_rule' AND al.target_id = g.country_code::text
             AND al.action IN ('compliance.geo_rule.applied', 'compliance.geo_rule.seeded') AND al.actor_type::text = 'admin'
           ORDER BY al.seq DESC LIMIT 1
        ) l ON true
       WHERE l.v IS DISTINCT FROM (CASE WHEN g.status::text = 'blocked' THEN 'restricted' ELSE 'permitted' END)
       ORDER BY g.country_code`;
    const [geoRows] = await this.prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM geo_rules`;

    const table = (rows: number | undefined, unmatched: number, labels: { label: string }[]): ReconciliationTable => ({
      rows: rows ?? 0,
      unmatched,
      sample: labels.slice(0, 5).map((l) => l.label),
    });
    const out = {
      gameStatusEvents: table(statusRows?.n, statusUnmatched[0]?.n ?? 0, status),
      gameConfigActivations: table(activationRows?.n, activations.length, activations),
      featureFlags: table(flagRows?.n, flags.length, flags),
      geoRules: table(geoRows?.n, geo.length, geo),
    };
    return {
      ok: Object.values(out).every((t) => t.unmatched === 0),
      ...out,
    };
  }
}

function isReconciliation(v: unknown): v is ConfigReconciliation {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  const t = (x: unknown) => !!x && typeof x === 'object' && typeof (x as ReconciliationTable).unmatched === 'number' && Array.isArray((x as ReconciliationTable).sample);
  return typeof o.ok === 'boolean' && t(o.gameStatusEvents) && t(o.gameConfigActivations) && t(o.featureFlags) && t(o.geoRules);
}
