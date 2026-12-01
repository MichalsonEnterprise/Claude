import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FRAUD_RULES, FRAUD_RULE_INFO, type FraudRule } from '@gp/shared/referrals';
import {
  FRAUD_ACTION_PERMISSION,
  FRAUD_CASE_STATUS_LABEL,
  type FraudCaseAction,
  type FraudCaseStatus,
} from '@gp/shared/schemas';

import { AppError, notFound } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { utcTs } from '../../infra/prisma/utc';
import { AdminSecurityService } from '../admin/admin-security.service';
import { AuditService } from '../audit/audit.service';
import { TotpService } from '../security/totp.service';
import { sharePct } from './growth-common';

export const caseRef = (n: number) => `FR-${String(n).padStart(4, '0')}`;
const ACTIVE: readonly FraudCaseStatus[] = ['open', 'monitoring', 'escalated'];

/** Evidence keys with a hash-like value are shortened: an admin sees that a match exists, not the whole pseudonymous hash. */
function safeDetails(details: unknown): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  if (!details || typeof details !== 'object' || Array.isArray(details)) return out;
  for (const [k, v] of Object.entries(details as Record<string, unknown>)) {
    if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[k] = v;
    else if (typeof v === 'string') out[k] = /hash|fingerprint|address/i.test(k) ? `${v.slice(0, 8)}…` : v;
  }
  return out;
}

const SEVERITY = (s: string) => (s === 'block' ? ('high' as const) : ('medium' as const));

/**
 * ADM-A5 Fraud detection. The rules run at attribution and record immutable flags; a database trigger opens one review CASE
 * per flag. An admin (`affiliates.manage`) reviews a case: notes, keep the hold, mark it escalated, or confirm (voids the
 * referral; needs a fresh authenticator code). DISMISSING a review-rule flag releases the held referral (so commission flows
 * when no other flag holds it): that is a RELEASE decision, so it needs `affiliates.release` (Compliance + Super Admin only)
 * AND a fresh authenticator code — Marketing can no longer dismiss, least of all a case that was escalated (verify wave 3,
 * power#2 / security#2). "Escalated" is a STATUS only: nothing creates a Compliance case, queue item or notification.
 * Every decision needs a written reason and writes an append-only note and a hash-chained audit row. Holding or voiding a
 * referral stops COMMISSION only — player balances, game results and accounts are never touched here (restrictions on
 * players are decided in User Management).
 */
@Injectable()
export class AffiliateFraudService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly security: AdminSecurityService,
    private readonly totp: TotpService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: { status?: FraudCaseStatus; group?: 'active' | 'closed'; page: number; pageSize: number },
    now = new Date(),
  ) {
    const where: Prisma.Sql[] = [];
    if (query.status) where.push(Prisma.sql`fc.status = ${query.status}`);
    else if (query.group === 'active') where.push(Prisma.sql`fc.status IN ('open', 'monitoring', 'escalated')`);
    else if (query.group === 'closed') where.push(Prisma.sql`fc.status IN ('dismissed', 'confirmed')`);
    const whereSql = where.length ? Prisma.sql`WHERE ${Prisma.join(where, ' AND ')}` : Prisma.empty;
    const d30 = new Date(now.getTime() - 30 * 86_400_000);
    const d90 = new Date(now.getTime() - 90 * 86_400_000);

    const [rows, total, kpi, outcomes, rules] = await Promise.all([
      this.prisma.$queryRaw<CaseRow[]>(Prisma.sql`
        ${CASE_SELECT}
        ${whereSql}
        ORDER BY (CASE WHEN fc.status IN ('dismissed', 'confirmed') THEN 1 ELSE 0 END), (CASE f.severity WHEN 'block' THEN 0 ELSE 1 END), fc.created_at DESC
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`),
      this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`
        SELECT count(*)::int AS n FROM affiliate_fraud_cases fc ${whereSql}`),
      this.prisma.$queryRaw<
        { open: number; high: number; medium: number; held: number; voided30: number; affiliates: number }[]
      >(Prisma.sql`
        SELECT count(*) FILTER (WHERE fc.status IN ('open', 'monitoring', 'escalated'))::int AS open,
               count(*) FILTER (WHERE fc.status IN ('open', 'monitoring', 'escalated') AND f.severity = 'block')::int AS high,
               count(*) FILTER (WHERE fc.status IN ('open', 'monitoring', 'escalated') AND f.severity <> 'block')::int AS medium,
               (SELECT count(*)::int FROM referrals WHERE status = 'under_review') AS held,
               (SELECT count(*)::int FROM referrals WHERE status = 'void' AND created_at >= ${utcTs(d30)}) AS voided30,
               count(DISTINCT f.referrer_user_id) FILTER (WHERE fc.status IN ('open', 'monitoring', 'escalated'))::int AS affiliates
          FROM affiliate_fraud_cases fc JOIN referral_fraud_flags f ON f.id = fc.flag_id`),
      this.prisma.$queryRaw<
        { confirmed: number; dismissed: number; escalated: number; median_hours: string | null }[]
      >(Prisma.sql`
        SELECT count(*) FILTER (WHERE status = 'confirmed' AND decided_at >= ${utcTs(d90)})::int AS confirmed,
               count(*) FILTER (WHERE status = 'dismissed' AND decided_at >= ${utcTs(d90)})::int AS dismissed,
               count(*) FILTER (WHERE status = 'escalated')::int AS escalated,
               (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (decided_at - created_at)) / 3600)
                  FILTER (WHERE status IN ('confirmed', 'dismissed') AND decided_at >= ${utcTs(d90)}))::text AS median_hours
          FROM affiliate_fraud_cases`),
      this.prisma.$queryRaw<{ rule: string; n: number; open: number }[]>(Prisma.sql`
        SELECT f.rule, count(*)::int AS n, count(*) FILTER (WHERE fc.status IN ('open', 'monitoring', 'escalated'))::int AS open
          FROM referral_fraud_flags f JOIN affiliate_fraud_cases fc ON fc.flag_id = f.id
         WHERE f.created_at >= ${utcTs(d30)} GROUP BY f.rule`),
    ]);
    const k = kpi[0]!;
    const o = outcomes[0]!;
    const byRule = new Map(rules.map((r) => [r.rule, r]));
    return {
      generatedAt: now.toISOString(),
      kpis: {
        open: k.open,
        high: k.high,
        medium: k.medium,
        heldReferrals: k.held,
        voided30: k.voided30,
        affiliatesWithCases: k.affiliates,
      },
      outcomes: {
        confirmed: o.confirmed,
        dismissed: o.dismissed,
        escalated: o.escalated,
        medianHours: o.median_hours ? Number(o.median_hours).toFixed(1) : null,
        since: d90.toISOString(),
      },
      rules: FRAUD_RULES.map((r) => ({
        rule: r,
        label: FRAUD_RULE_INFO[r].label,
        description: FRAUD_RULE_INFO[r].description,
        severity: FRAUD_RULE_INFO[r].severity,
        effect:
          FRAUD_RULE_INFO[r].severity === 'block'
            ? 'Voids the referral at sign-up: it never earns.'
            : 'Holds the referral: it earns nothing until a person clears it.',
        flags30: byRule.get(r)?.n ?? 0,
        open: byRule.get(r)?.open ?? 0,
        shareOfFlags30: sharePct(byRule.get(r)?.n ?? 0, rules.reduce((a, x) => a + x.n, 0)),
      })),
      total: total[0]?.n ?? 0,
      page: query.page,
      pageSize: query.pageSize,
      items: rows.map(toCaseItem),
    };
  }

  async detail(caseId: string) {
    const [row] = await this.prisma.$queryRaw<CaseRow[]>(Prisma.sql`
      ${CASE_SELECT} WHERE fc.id = ${caseId}::uuid`);
    if (!row) throw notFound('Fraud case');
    const [notes, siblings, referrerStats] = await Promise.all([
      this.prisma.affiliateFraudNote.findMany({
        where: { caseId },
        orderBy: { createdAt: 'asc' },
        take: 200,
      }),
      this.prisma.$queryRaw<{ id: string; number: number; rule: string; status: string; severity: string }[]>(Prisma.sql`
        SELECT fc.id::text AS id, fc.number, f.rule, fc.status, f.severity
          FROM affiliate_fraud_cases fc JOIN referral_fraud_flags f ON f.id = fc.flag_id
         WHERE f.referrer_user_id = ${row.referrer_user_id}::uuid AND fc.id <> ${caseId}::uuid
         ORDER BY fc.created_at DESC LIMIT 10`),
      this.prisma.$queryRaw<{ players: number; held: number; voided: number }[]>(Prisma.sql`
        SELECT count(*)::int AS players,
               count(*) FILTER (WHERE status = 'under_review')::int AS held,
               count(*) FILTER (WHERE status = 'void')::int AS voided
          FROM referrals WHERE referrer_user_id = ${row.referrer_user_id}::uuid`),
    ]);
    const item = toCaseItem(row);
    const s = referrerStats[0]!;
    const timeline = [
      {
        kind: 'system' as const,
        at: row.flag_created_at.toISOString(),
        by: 'Rule engine',
        text: `${FRAUD_RULE_INFO[row.rule as FraudRule]?.label ?? row.rule} fired at sign-up — ${
          row.severity === 'block' ? 'referral voided' : 'referral held for review'
        }.`,
      },
      ...notes.map((n) => ({
        kind: n.kind as 'note' | 'decision' | 'system',
        at: n.createdAt.toISOString(),
        by: n.adminName,
        text: n.body,
      })),
    ];
    return {
      ...item,
      evidence: safeDetails(row.details),
      ruleDescription: FRAUD_RULE_INFO[row.rule as FraudRule]?.description ?? '',
      decisionReason: row.decision_reason,
      decidedBy: row.decided_by_name,
      decidedAt: row.decided_at?.toISOString() ?? null,
      referrerSummary: { players: s.players, held: s.held, voided: s.voided },
      otherCases: siblings.map((c) => ({
        id: c.id,
        ref: caseRef(c.number),
        rule: c.rule,
        ruleLabel: FRAUD_RULE_INFO[c.rule as FraudRule]?.label ?? c.rule,
        status: c.status as FraudCaseStatus,
      })),
      timeline,
      closed: !ACTIVE.includes(item.status),
      canDismiss: row.severity !== 'block' && ACTIVE.includes(item.status),
      policy:
        'Holding or voiding a referral stops commission only. It never changes a player balance or a game result; restrictions on the player accounts are decided in User Management with a reason and 2FA.',
    };
  }

  async act(admin: AuthAdmin, caseId: string, input: FraudCaseAction, meta: RequestMeta) {
    const permission = FRAUD_ACTION_PERMISSION[input.action];
    // the permission first, then what cannot work BEFORE a code is consumed (a decided case, a blocking rule)
    if (!admin.permissions.includes(permission)) {
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', { missingPermissions: [permission] });
    }
    const [pre] = await this.prisma.$queryRaw<{ ref: number; status: string; severity: string }[]>(Prisma.sql`
      SELECT fc.number AS ref, fc.status, f.severity
        FROM affiliate_fraud_cases fc JOIN referral_fraud_flags f ON f.id = fc.flag_id WHERE fc.id = ${caseId}::uuid`);
    if (!pre) throw notFound('Fraud case');
    if (input.action !== 'note' && !ACTIVE.includes(pre.status as FraudCaseStatus)) {
      throw new AppError('CONFLICT', `${caseRef(pre.ref)} is already ${FRAUD_CASE_STATUS_LABEL[pre.status as FraudCaseStatus].toLowerCase()}`, {
        status: pre.status,
      });
    }
    if (input.action === 'dismiss' && pre.severity === 'block') {
      throw new AppError(
        'CONFLICT',
        'A blocking rule (self-referral, shared wallet) cannot be dismissed — the referral stays void',
        { reason: 'BLOCK_RULE' },
      );
    }
    // dismiss = release: reason + a fresh code under affiliates.release; confirm: reason (manage) + a fresh code
    await this.security.assertSensitive(admin, permission, {
      reason: input.reason,
      ...(input.action === 'dismiss' && input.mfaCode ? { mfaCode: input.mfaCode } : {}),
    });
    if (input.action === 'confirm') {
      await this.totp.verifyActive({ adminUserId: admin.id }, input.mfaCode!, { allowBackup: false });
    }
    return this.prisma.tx(async (tx) => {
      const [c] = await tx.$queryRaw<
        { id: string; number: number; status: string; flag_id: string; rule: string; severity: string; referral_id: string | null; referrer_user_id: string }[]
      >(Prisma.sql`
        SELECT fc.id::text AS id, fc.number, fc.status, fc.flag_id::text AS flag_id, f.rule, f.severity,
               f.referral_id::text AS referral_id, f.referrer_user_id::text AS referrer_user_id
          FROM affiliate_fraud_cases fc JOIN referral_fraud_flags f ON f.id = fc.flag_id
         WHERE fc.id = ${caseId}::uuid FOR UPDATE OF fc`);
      if (!c) throw notFound('Fraud case');
      const from = c.status as FraudCaseStatus;
      const active = ACTIVE.includes(from);
      const ref = caseRef(c.number);
      let to: FraudCaseStatus = from;
      let effect = 'Note added. Nothing else changed.';
      let referralAfter: string | null = null;

      if (input.action !== 'note') {
        if (!active) {
          throw new AppError('CONFLICT', `${ref} is already ${FRAUD_CASE_STATUS_LABEL[from].toLowerCase()}`, {
            status: from,
          });
        }
        if (input.action === 'keep_hold') {
          if (from === 'monitoring') throw new AppError('CONFLICT', `${ref} is already being monitored`, { status: from });
          to = 'monitoring';
          effect = 'The referral stays held; the case is monitored.';
        } else if (input.action === 'escalate') {
          if (from === 'escalated') throw new AppError('CONFLICT', `${ref} is already escalated`, { status: from });
          to = 'escalated';
          effect =
            'Marked as escalated. The referral stays held. Nobody was notified: this only changes the case status and is written to the audit log.';
        } else if (input.action === 'dismiss') {
          if (c.severity === 'block') {
            throw new AppError(
              'CONFLICT',
              'A blocking rule (self-referral, shared wallet) cannot be dismissed — the referral stays void',
              { reason: 'BLOCK_RULE' },
            );
          }
          to = 'dismissed';
          effect = 'Dismissed.';
        } else {
          to = 'confirmed';
          effect = 'Confirmed: the referral is void and never earns.';
        }
        if (to === 'dismissed' || to === 'confirmed') {
          const now = new Date();
          await tx.referralFraudFlag.update({
            where: { id: c.flag_id },
            data: {
              status: to === 'dismissed' ? 'cleared' : 'confirmed',
              reviewedAt: now,
              reviewedBy: admin.id,
              reviewNote: input.reason,
            },
          });
          if (c.referral_id) {
            if (to === 'confirmed') {
              await tx.referral.updateMany({
                where: { id: c.referral_id, status: { not: 'void' } },
                data: { status: 'void' },
              });
              referralAfter = 'void';
            } else {
              // released only when no OTHER flag still holds this referral
              const others = await tx.referralFraudFlag.count({
                where: { referralId: c.referral_id, status: 'open', id: { not: c.flag_id } },
              });
              if (others === 0) {
                const released = await tx.referral.updateMany({
                  where: { id: c.referral_id, status: 'under_review' },
                  data: { status: 'active' },
                });
                referralAfter = released.count > 0 ? 'active' : null;
                if (released.count > 0) effect = 'Dismissed: the referral is released and earns from the next accrual run.';
              } else {
                effect = 'Dismissed. Another open flag still holds the referral.';
              }
            }
          }
          await tx.affiliateFraudCase.update({
            where: { id: caseId },
            data: { status: to, decidedByAdminId: admin.id, decidedByName: admin.name, decisionReason: input.reason, decidedAt: now },
          });
        } else {
          await tx.affiliateFraudCase.update({ where: { id: caseId }, data: { status: to } });
        }
      }
      await tx.affiliateFraudNote.create({
        data: {
          caseId,
          adminId: admin.id,
          adminName: admin.name,
          kind: input.action === 'note' ? 'note' : 'decision',
          body: input.action === 'note' ? input.reason : `${decisionLabel(input.action)} — ${input.reason}`,
        },
      });
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: `affiliates.fraud.${input.action}`,
          targetType: 'affiliate_fraud_case',
          targetId: caseId,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { ref, rule: c.rule, from, to, referralAfter, referrer: c.referrer_user_id },
        },
        tx,
      );
      return { id: caseId, ref, from, status: to, effect, referralStatus: referralAfter, auditSeq: entry.seq };
    });
  }
}

const decisionLabel = (a: FraudCaseAction['action']) =>
  a === 'keep_hold' ? 'Keep hold' : a === 'escalate' ? 'Marked escalated' : a === 'dismiss' ? 'Dismissed' : 'Confirmed';

interface CaseRow {
  id: string;
  number: number;
  status: string;
  decided_by_name: string | null;
  decided_at: Date | null;
  decision_reason: string | null;
  created_at: Date;
  rule: string;
  severity: string;
  details: unknown;
  referral_id: string | null;
  referrer_user_id: string;
  referred_user_id: string;
  referrer_handle: string | null;
  referrer_public: string;
  referred_handle: string | null;
  referred_public: string;
  referral_status: string | null;
  aff_status: string;
  flag_created_at: Date;
}

const CASE_SELECT = Prisma.sql`
  SELECT fc.id::text AS id, fc.number, fc.status, fc.decided_by_name, fc.decided_at, fc.decision_reason, fc.created_at,
         f.rule, f.severity, f.details, f.referral_id::text AS referral_id,
         f.referrer_user_id::text AS referrer_user_id, f.referred_user_id::text AS referred_user_id,
         ru.handle AS referrer_handle, ru.public_id AS referrer_public,
         du.handle AS referred_handle, du.public_id AS referred_public,
         r.status AS referral_status, COALESCE(s.status, 'active') AS aff_status, f.created_at AS flag_created_at
    FROM affiliate_fraud_cases fc
    JOIN referral_fraud_flags f ON f.id = fc.flag_id
    JOIN users ru ON ru.id = f.referrer_user_id
    JOIN users du ON du.id = f.referred_user_id
    LEFT JOIN referrals r ON r.id = f.referral_id
    LEFT JOIN affiliate_admin_states s ON s.user_id = f.referrer_user_id`;

function toCaseItem(r: CaseRow) {
  const info = FRAUD_RULE_INFO[r.rule as FraudRule];
  return {
    id: r.id,
    ref: caseRef(r.number),
    rule: r.rule as FraudRule,
    ruleLabel: info?.label ?? r.rule,
    signal: info?.description ?? '',
    severity: r.severity as 'block' | 'review',
    risk: SEVERITY(r.severity),
    status: r.status as FraudCaseStatus,
    affiliate: { userId: r.referrer_user_id, handle: r.referrer_handle, publicId: r.referrer_public, status: r.aff_status },
    referred: { userId: r.referred_user_id, handle: r.referred_handle, publicId: r.referred_public },
    referralStatus: r.referral_status,
    openedAt: r.created_at.toISOString(),
    decidedAt: r.decided_at?.toISOString() ?? null,
  };
}
