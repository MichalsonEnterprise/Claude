import type { AdminApproval } from '@prisma/client';

import type { Tx } from '../../infra/prisma/prisma.service';
import type { AuditService } from '../audit/audit.service';

/** Human reference for an approval request (AR-XXXXXX, derived from the UUID — display only). */
export const approvalRef = (id: string) => `AR-${id.replace(/-/g, '').slice(0, 6).toUpperCase()}`;

/**
 * Serialise PROPOSALS for one (action, target). "One open request per target" used to be check-then-insert, so two parallel
 * proposals could both pass the check (fx8, power#6). Every proposing transaction takes this transaction-scoped advisory lock
 * FIRST — before it expires stale rows, looks for an open request and inserts its own — so the second proposal waits, sees the
 * first one's row and answers 409. The lock is released at COMMIT / ROLLBACK.
 *
 * Lock order (never reversed, so no deadlock): proposal lock → approval rows (expiry UPDATE, insert) → audit-chain lock.
 * Decision transactions never take this lock (they start at the approval row), so they cannot form a cycle with it.
 * Nothing but the approval row is protected by it; it never touches a ledger, a balance or a result.
 */
export async function lockProposal(
  tx: Tx,
  action: string,
  targetType: string,
  targetId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`four-eyes-open:${action}:${targetType}:${targetId}`}, 0))`;
}

export interface ExpiredApproval {
  id: string;
  action: string;
  targetType: string;
  targetId: string;
}

const payloadOf = (a: Pick<AdminApproval, 'payload'>): Record<string, unknown> =>
  a.payload && typeof a.payload === 'object' && !Array.isArray(a.payload) ? a.payload : {};

/** `payload.expiresAt` of a request (null when it has none). */
export const payloadExpiry = (a: Pick<AdminApproval, 'payload'>): Date | null => {
  const v = payloadOf(a).expiresAt;
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Mark every lapsed pending request expired in ONE `UPDATE … RETURNING` (rows locked in id order) and write the system audit
 * rows AFTERWARDS, one per row in id order (fx8, power#16). Lock order is therefore "approval rows → audit chain" everywhere,
 * exactly like a decision transaction: the old loop took the audit lock after the FIRST expired row and then went on to lock the
 * next row, which a concurrent decision (row → audit) could turn into a deadlock.
 *
 * `actions` limits the sweep to the requests a module owns (omit it for "every request this caller may expire"); `expiryOf`
 * says when a row lapses (default `payload.expiresAt`; rows without one never expire here). Behaviour is unchanged: a
 * compare-and-set on `status = 'pending'`, nothing else is touched, and the audit row is the same `approval.expired`.
 */
export async function expireLapsedApprovals(
  tx: Tx,
  audit: AuditService,
  opts: {
    actions?: readonly string[];
    now?: Date;
    expiryOf?: (a: AdminApproval) => Date | null;
    /** Extra filter on the candidates (e.g. "only actions this service decides itself"). */
    accept?: (a: AdminApproval) => boolean;
  } = {},
): Promise<ExpiredApproval[]> {
  const now = opts.now ?? new Date();
  const expiryOf = opts.expiryOf ?? payloadExpiry;
  const candidates = await tx.adminApproval.findMany({
    where: { status: 'pending', ...(opts.actions ? { action: { in: [...opts.actions] } } : {}) },
  });
  const due = candidates
    .filter((a) => (opts.accept ? opts.accept(a) : true))
    .filter((a) => {
      const exp = expiryOf(a);
      return exp !== null && exp <= now;
    })
    .map((a) => a.id)
    .sort();
  if (due.length === 0) return [];
  const expired = await tx.$queryRaw<ExpiredApproval[]>`
    WITH due AS (
      SELECT id FROM admin_approvals
      WHERE id = ANY(${due}::uuid[]) AND status = 'pending'
      ORDER BY id
      FOR UPDATE
    )
    UPDATE admin_approvals a SET status = 'expired', updated_at = now()
    FROM due WHERE a.id = due.id
    RETURNING a.id::text AS id, a.action AS action, a.target_type AS "targetType", a.target_id AS "targetId"`;
  expired.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const a of expired) {
    await audit.record(
      {
        actorType: 'system',
        action: 'approval.expired',
        targetType: a.targetType,
        targetId: a.targetId,
        metadata: {
          approvalId: a.id,
          ref: approvalRef(a.id),
          requestedAction: a.action,
          expired: true,
        },
      },
      tx,
    );
  }
  return expired;
}

/**
 * Claim a PENDING request for a decision only while it has not lapsed — ONE compare-and-set (fx12, power#9). A decision used to
 * check the expiry first, then spend minutes on the fresh-code verification, and then claim on `status = 'pending'` alone, so a
 * request that lapsed in between could still be approved. The claim now carries the same expiry predicate the chain and the
 * Compliance / System modules already had: `payload.expiresAt` when the request has one, otherwise `created_at + ttlHours`.
 * Returns how many rows were claimed (1 = this caller decided it, 0 = it was decided, withdrawn or lapsed meanwhile).
 */
export async function claimUnexpiredApproval(
  tx: Tx,
  claim: {
    id: string;
    status: 'approved' | 'rejected';
    decidedByAdminId: string;
    decisionReason: string;
    ttlHours: number;
    now?: Date;
  },
): Promise<number> {
  const now = claim.now ?? new Date();
  return tx.$executeRaw`
    UPDATE admin_approvals
       SET status = ${claim.status}::"ApprovalStatus",
           decided_by_admin_id = ${claim.decidedByAdminId}::uuid,
           decision_reason = ${claim.decisionReason},
           decided_at = ${now.toISOString()}::timestamptz,
           updated_at = ${now.toISOString()}::timestamptz
     WHERE id = ${claim.id}::uuid
       AND status = 'pending'
       AND COALESCE((payload ->> 'expiresAt')::timestamptz, created_at + (${claim.ttlHours}::int * interval '1 hour')) > ${now.toISOString()}::timestamptz`;
}
