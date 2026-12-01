import { Injectable } from '@nestjs/common';
import type { AmlAlertStatus, Prisma } from '@prisma/client';
import { RESTRICTION_LABEL } from '@gp/shared/enums';
import { sum } from '@gp/shared/money';
import {
  AML_RULES,
  type AdminCasesQuery,
  type CaseDetail,
  type CaseFlag,
  type CaseNoteInput,
  type CaseRow,
  type CasesResponse,
  type CaseView,
} from '@gp/shared/schemas';

import { AppError, notFound } from '../../common/errors';
import { usdt } from '../../common/money';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { riskScore } from '../admin-ops/admin-compliance.service';
import { AuditService } from '../audit/audit.service';

const OPEN: AmlAlertStatus[] = ['open', 'under_review'];
const CLOSED: AmlAlertStatus[] = ['resolved', 'dismissed'];
const LIVE: AmlAlertStatus[] = ['open', 'under_review', 'escalated'];
const DAY = 86_400_000;

export const caseRef = (id: string) => `AML-${id.slice(0, 4).toUpperCase()}`;

/** The warning shown above every case view (design: "Tipping-off is prohibited"). */
export const TIPPING_OFF =
  'Do not tell a player that a case or report is being considered, and do not change their experience in a way that reveals it. Use the neutral “Under review” account status only.';

const RULE_BY_KEY = new Map<string, { key: string; label: string; description: string }>(
  AML_RULES.map((r) => [r.key, r]),
);

/** Rule-based flags of an alert: `aml_alerts.rule` is a comma list of check names (labelled from the rule catalogue). */
export function flagsOf(rule: string): CaseFlag[] {
  return rule
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => ({ key: k, label: RULE_BY_KEY.get(k)?.label ?? k.replace(/_/g, ' ') }));
}

export function whereForView(view: CaseView): Prisma.AmlAlertWhereInput {
  switch (view) {
    case 'open':
      return { status: { in: OPEN } };
    case 'escalated':
      return { status: 'escalated' };
    case 'closed':
      return { status: { in: CLOSED } };
    case 'all':
      return {};
  }
}

/**
 * ADM-C3 — suspicious-transaction cases, built ON the existing AML alerts (rule-based flags from the withdrawal
 * screening). A case adds a read model (flags, linked money movement, the player's restrictions) and append-only case
 * notes; escalating / dismissing / resolving stays the existing `POST /admin/aml/alerts/:id/resolve` (reason + 2FA,
 * audited). Nothing here freezes an account, holds or moves funds, or tells the player: a restriction is the existing
 * four-eyes flow on the player's Restrictions tab.
 */
@Injectable()
export class CasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: AdminCasesQuery, now = new Date()): Promise<CasesResponse> {
    const q = query.q?.replace(/^@/, '').toLowerCase();
    const search: Prisma.AmlAlertWhereInput = q
      ? {
          OR: [
            { user: { handle: { contains: q } } },
            { user: { publicId: { equals: q.toUpperCase() } } },
            { rule: { contains: q } },
          ],
        }
      : {};
    const where: Prisma.AmlAlertWhereInput = { AND: [whereForView(query.view), search] };
    const [rows, total, byStatus, closed30, heldRows] = await Promise.all([
      this.prisma.amlAlert.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          user: { select: { id: true, handle: true, publicId: true } },
          withdrawal: { select: { number: true, amount: true, network: true, status: true } },
          deposit: { select: { number: true, amount: true, network: true, status: true } },
        },
      }),
      this.prisma.amlAlert.count({ where }),
      this.prisma.amlAlert.groupBy({ by: ['status'], _count: true }),
      this.prisma.amlAlert.count({
        where: { status: { in: CLOSED }, resolvedAt: { gte: new Date(now.getTime() - 30 * DAY) } },
      }),
      this.prisma.amlAlert.findMany({
        where: { status: { in: LIVE }, withdrawal: { is: { status: 'under_review' } } },
        select: { withdrawal: { select: { id: true, amount: true } } },
      }),
    ]);
    const noteCounts = await this.prisma.amlCaseNote.groupBy({
      by: ['alertId'],
      where: { alertId: { in: rows.map((r) => r.id) } },
      _count: true,
    });
    const s = (k: AmlAlertStatus) => byStatus.find((b) => b.status === k)?._count ?? 0;
    const held = new Map<string, string>();
    for (const h of heldRows) if (h.withdrawal) held.set(h.withdrawal.id, h.withdrawal.amount.toFixed());
    const counts = {
      open: s('open') + s('under_review'),
      escalated: s('escalated'),
      closed: s('resolved') + s('dismissed'),
      all: byStatus.reduce((a, b) => a + b._count, 0),
    };
    return {
      generatedAt: now.toISOString(),
      tippingOff: TIPPING_OFF,
      kpis: {
        open: counts.open,
        escalated: counts.escalated,
        closed30d: closed30,
        heldWithdrawals: held.size,
        heldAmount: usdt(sum([...held.values()])),
      },
      counts,
      items: rows.map((a) =>
        this.row(
          a,
          noteCounts.find((n) => n.alertId === a.id)?._count ?? 0,
          now,
        ),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
      rules: AML_RULES.map((r) => ({ key: r.key, label: r.label, description: r.description })),
    };
  }

  private row(
    a: Prisma.AmlAlertGetPayload<{
      include: {
        user: { select: { id: true; handle: true; publicId: true } };
        withdrawal: { select: { number: true; amount: true; network: true; status: true } };
        deposit: { select: { number: true; amount: true; network: true; status: true } };
      };
    }>,
    notes: number,
    now: Date,
  ): CaseRow {
    return {
      id: a.id,
      reference: caseRef(a.id),
      riskLevel: a.riskLevel,
      score: riskScore(a.riskLevel),
      flags: flagsOf(a.rule),
      status: a.status,
      user: a.user ? { id: a.user.id, handle: a.user.handle, publicId: a.user.publicId } : null,
      subject: a.withdrawal
        ? {
            type: 'withdrawal',
            reference: `WD-${a.withdrawal.number}`,
            amount: usdt(a.withdrawal.amount),
            network: a.withdrawal.network,
            status: a.withdrawal.status,
          }
        : a.deposit
          ? {
              type: 'deposit',
              reference: `DP-${a.deposit.number}`,
              amount: usdt(a.deposit.amount),
              network: a.deposit.network,
              status: a.deposit.status,
            }
          : null,
      notes,
      ageHours: Math.max(0, Math.floor((now.getTime() - a.createdAt.getTime()) / 3_600_000)),
      createdAt: a.createdAt.toISOString(),
      resolvedAt: a.resolvedAt?.toISOString() ?? null,
      resolution: a.resolution,
      isDemo: a.isDemo,
    };
  }

  async detail(admin: AuthAdmin, id: string, now = new Date()): Promise<CaseDetail> {
    const a = await this.prisma.amlAlert.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, handle: true, publicId: true, createdAt: true, profile: { select: { country: true, kycLevel: true } } } },
        withdrawal: { select: { number: true, amount: true, network: true, status: true, toAddress: true } },
        deposit: { select: { number: true, amount: true, network: true, status: true } },
      },
    });
    if (!a) throw notFound('Case');
    const [notes, restrictions, trail] = await Promise.all([
      this.prisma.amlCaseNote.findMany({ where: { alertId: id }, orderBy: { createdAt: 'asc' } }),
      a.userId
        ? this.prisma.userRestriction.findMany({
            where: { userId: a.userId, liftedAt: null },
            orderBy: { appliedAt: 'desc' },
          })
        : Promise.resolve([]),
      this.prisma.auditLog.findMany({
        where: { targetType: 'aml_alert', targetId: id },
        orderBy: { seq: 'asc' },
        take: 50,
        select: { seq: true, action: true, actorLabel: true, reason: true, createdAt: true },
      }),
    ]);
    const details = (a.details ?? {}) as Record<string, unknown>;
    const checks = Array.isArray(details.checks)
      ? (details.checks as { name?: unknown; passed?: unknown; detail?: unknown }[])
          .filter((c) => typeof c.name === 'string')
          .map((c) => ({
            name: c.name as string,
            label: RULE_BY_KEY.get(c.name as string)?.label ?? (c.name as string).replace(/_/g, ' '),
            passed: c.passed === true,
            detail: typeof c.detail === 'string' ? c.detail : null,
          }))
      : [];
    const row = this.row(
      {
        ...a,
        user: a.user ? { id: a.user.id, handle: a.user.handle, publicId: a.user.publicId } : null,
      },
      notes.length,
      now,
    );
    return {
      case: row,
      checks,
      decision: typeof details.decision === 'string' ? details.decision : null,
      provider: typeof details.provider === 'string' ? details.provider : null,
      player: a.user
        ? {
            kycLevel: a.user.profile?.kycLevel ?? null,
            country: a.user.profile?.country ?? null,
            accountAgeDays: Math.floor((now.getTime() - a.user.createdAt.getTime()) / DAY),
            restrictions: restrictions.map((r) => ({
              type: r.type,
              label: RESTRICTION_LABEL[r.type],
              since: r.appliedAt.toISOString(),
            })),
          }
        : null,
      linked: [
        ...(a.withdrawal
          ? [
              {
                type: 'withdrawal' as const,
                reference: `WD-${a.withdrawal.number}`,
                amount: usdt(a.withdrawal.amount),
                address: a.withdrawal.toAddress,
              },
            ]
          : []),
        ...(a.deposit
          ? [
              {
                type: 'deposit' as const,
                reference: `DP-${a.deposit.number}`,
                amount: usdt(a.deposit.amount),
                address: null,
              },
            ]
          : []),
      ],
      notes: notes.map((n) => ({
        id: n.id,
        admin: n.adminName,
        note: n.note,
        createdAt: n.createdAt.toISOString(),
      })),
      trail: trail.map((t) => ({
        seq: t.seq.toString(),
        action: t.action,
        actor: t.actorLabel,
        reason: t.reason,
        at: t.createdAt.toISOString(),
      })),
      controls: {
        canNote: admin.permissions.includes('aml.resolve'),
        canDecide: admin.permissions.includes('aml.resolve') && LIVE.includes(a.status),
        restrictionPath: a.userId ? `/admin/users/${a.userId}/restrictions` : null,
        note: 'A case never freezes an account or moves funds. To restrict a player, use the existing restriction flow (reason + 2FA, four-eyes for withdrawal holds and suspensions).',
      },
      generatedAt: now.toISOString(),
    };
  }

  /** Append a case note (never edited or deleted) — audited; the note text itself stays out of the audit metadata. */
  async addNote(admin: AuthAdmin, id: string, input: CaseNoteInput, meta: RequestMeta) {
    if (!admin.permissions.includes('aml.resolve')) {
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', {
        missingPermissions: ['aml.resolve'],
      });
    }
    const alert = await this.prisma.amlAlert.findUnique({ where: { id }, select: { id: true } });
    if (!alert) throw notFound('Case');
    return this.prisma.tx(async (tx) => {
      const note = await tx.amlCaseNote.create({
        data: { alertId: id, adminId: admin.id, adminName: admin.name, note: input.note },
      });
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'aml.case.note_added',
          targetType: 'aml_alert',
          targetId: id,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { noteId: note.id, length: input.note.length },
        },
        tx,
      );
      return {
        id: note.id,
        admin: note.adminName,
        note: note.note,
        createdAt: note.createdAt.toISOString(),
      };
    });
  }
}
