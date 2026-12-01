import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, SanctionsScreening } from '@prisma/client';
import {
  type AddressHitRow,
  type AdminSanctionsQuery,
  type SanctionsConfirmRequestInput,
  type SanctionsDismissInput,
  type SanctionsResponse,
  type SanctionsRunInput,
  type SanctionsView,
  type ScreeningRow,
} from '@gp/shared/schemas';

import { AppError, notFound } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { TotpService } from '../security/totp.service';
import { ChangeRequestsService } from './change-requests.service';
import { SANCTIONS_PROVIDER, type SanctionsProvider } from './sanctions.provider';

export const SANCTIONS_CONFIRM_ACTION = 'compliance.sanctions.confirm';
const DAY = 86_400_000;

export const screeningRef = (n: number) => `SCR-${n}`;

const STATUS_LABEL: Record<ScreeningRow['status'], string> = {
  no_match: 'No match in DEMO list',
  needs_review: 'Needs review',
  confirmed: 'Match confirmed',
  dismissed: 'Dismissed — false positive',
};

/** Shown next to every result: what a screening in this build does and does not mean. */
export const SANCTIONS_HONESTY =
  'A screening here checks one name or address against a small FICTIONAL DEMO list. No live sanctions provider is connected, so “No match” only means “not found in the DEMO list” — it is not a clean result from a real provider and it clears nobody. Nothing here freezes an account; restrictions use the existing four-eyes flow.';

export function viewWhere(view: SanctionsView): Prisma.SanctionsScreeningWhereInput {
  switch (view) {
    case 'needs_review':
      return { status: 'needs_review' };
    case 'confirmed':
      return { status: 'confirmed' };
    case 'dismissed':
      return { status: 'dismissed' };
    case 'address_hits':
      return { id: { in: [] } }; // served from the AML alerts, not from manual screenings
    case 'all':
      return {};
  }
}

/**
 * ADM-C4 — sanctions screening workflow against a provider interface. The only adapter is the clearly labelled DEMO
 * list; every row says `provider_live = false`. A potential match is DISMISSED (reason + 2FA) or CONFIRMED (four-eyes
 * request: a second admin, own reason + 2FA). Confirming records the decision and nothing else — it never freezes an
 * account or moves funds; the existing restriction flow does that, with its own four-eyes.
 */
@Injectable()
export class SanctionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly totp: TotpService,
    private readonly changes: ChangeRequestsService,
    @Inject(SANCTIONS_PROVIDER) private readonly provider: SanctionsProvider,
  ) {
    this.changes.register({
      action: SANCTIONS_CONFIRM_ACTION,
      targetType: 'sanctions_screening',
      kind: 'sanctions_confirm',
      permission: 'aml.resolve',
      decideAt: '/admin/compliance/sanctions',
      auditPrefix: 'compliance.sanctions_confirm',
      describe: ({ targetId, payload }) => {
        const ref = typeof payload.reference === 'string' ? payload.reference : targetId;
        return {
          title: `Confirm sanctions match ${ref}`,
          target: {
            key: targetId,
            label: ref,
            from: typeof payload.matchedEntry === 'string' ? payload.matchedEntry : null,
            to: 'Match confirmed',
          },
          pendingEffect:
            'Approving records the screening as a confirmed match. No account is frozen and no funds move — a restriction needs its own four-eyes request.',
          appliedEffect: 'Recorded as a confirmed match. No restriction was applied automatically.',
        };
      },
      execute: async ({ tx, approval, approver, decisionReason, meta }) => {
        const claimed = await tx.sanctionsScreening.updateMany({
          where: { id: approval.targetId, status: 'needs_review' },
          data: {
            status: 'confirmed',
            decisionReason,
            decidedByAdminId: approver.id,
            decidedAt: new Date(),
          },
        });
        if (claimed.count !== 1)
          throw new AppError('CONFLICT', 'This screening is no longer waiting for review', {
            reason: 'not_reviewable',
          });
        await this.audit.record(
          {
            actorType: 'admin',
            actorId: approver.id,
            actorLabel: approver.name,
            action: 'sanctions.screening.confirmed',
            targetType: 'sanctions_screening',
            targetId: approval.targetId,
            reason: decisionReason,
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
            metadata: { approvalId: approval.id, effect: 'recorded only — no restriction applied' },
          },
          tx,
        );
        return {
          effect:
            'Recorded as a confirmed match. No account was frozen automatically — open the player’s Restrictions tab to start the existing four-eyes flow.',
        };
      },
    });
  }

  private row(
    s: SanctionsScreening,
    admin: AuthAdmin,
    pending: Map<string, string>,
  ): ScreeningRow {
    const reviewable = s.status === 'needs_review';
    return {
      id: s.id,
      reference: screeningRef(s.number),
      subjectType: s.subjectType === 'address' ? 'address' : 'name',
      subject: s.subjectValue,
      user: s.userLabel,
      provider: s.provider,
      providerLive: s.providerLive,
      list: s.listName,
      matchedEntry: s.matchedEntry,
      basis: s.basis,
      score: s.score,
      outcome: s.outcome === 'potential_match' ? 'potential_match' : 'no_match_in_list',
      status: s.status as ScreeningRow['status'],
      statusLabel: STATUS_LABEL[s.status as ScreeningRow['status']] ?? s.status,
      decisionReason: s.decisionReason,
      decidedAt: s.decidedAt?.toISOString() ?? null,
      requestedBy: s.requestedByName,
      createdAt: s.createdAt.toISOString(),
      isDemo: s.isDemo,
      pendingRequest: pending.get(s.id) ?? null,
      canDismiss: reviewable && admin.permissions.includes('aml.resolve') && !pending.has(s.id),
      canRequestConfirm: reviewable && admin.permissions.includes('aml.resolve') && !pending.has(s.id),
    };
  }

  async overview(admin: AuthAdmin, query: AdminSanctionsQuery, now = new Date()): Promise<SanctionsResponse> {
    const q = query.q?.trim();
    const search: Prisma.SanctionsScreeningWhereInput = q
      ? {
          OR: [
            { subjectValue: { contains: q, mode: 'insensitive' } },
            { userLabel: { contains: q, mode: 'insensitive' } },
            { matchedEntry: { contains: q, mode: 'insensitive' } },
          ],
        }
      : {};
    const where: Prisma.SanctionsScreeningWhereInput = { AND: [viewWhere(query.view), search] };
    const since = new Date(now.getTime() - 30 * DAY);
    const [rows, total, byStatus, screened30, dismissed30, hits, pending, requests] = await Promise.all([
      query.view === 'address_hits'
        ? Promise.resolve([] as SanctionsScreening[])
        : this.prisma.sanctionsScreening.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
          }),
      query.view === 'address_hits' ? Promise.resolve(0) : this.prisma.sanctionsScreening.count({ where }),
      this.prisma.sanctionsScreening.groupBy({ by: ['status'], _count: true }),
      this.prisma.sanctionsScreening.count({ where: { createdAt: { gte: since } } }),
      this.prisma.sanctionsScreening.count({ where: { status: 'dismissed', decidedAt: { gte: since } } }),
      this.prisma.amlAlert.findMany({
        where: { rule: { contains: 'sanctions_screening' }, status: { in: ['open', 'under_review', 'escalated'] } },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: {
          user: { select: { handle: true, publicId: true } },
          withdrawal: { select: { number: true } },
        },
      }),
      this.changes.pendingRefs(SANCTIONS_CONFIRM_ACTION),
      this.changes.list(admin, [SANCTIONS_CONFIRM_ACTION], { take: 20 }),
    ]);
    const s = (k: string) => byStatus.find((b) => b.status === k)?._count ?? 0;
    const addressHits: AddressHitRow[] = hits.map((a) => ({
      id: a.id,
      reference: `AML-${a.id.slice(0, 4).toUpperCase()}`,
      user: a.user ? `@${a.user.handle ?? a.user.publicId}` : null,
      riskLevel: a.riskLevel,
      status: a.status,
      withdrawal: a.withdrawal ? `WD-${a.withdrawal.number}` : null,
      createdAt: a.createdAt.toISOString(),
    }));
    const lists = this.provider.lists().map((l) => ({ ...l, demo: true as const }));
    return {
      generatedAt: now.toISOString(),
      provider: {
        key: this.provider.key,
        name: this.provider.name,
        live: this.provider.live,
        statusLabel: this.provider.live ? 'Live provider connected' : 'No live provider connected',
        note: 'The screening runs against a fictional DEMO list adapter. A real provider plugs into the same interface; none is configured in this build.',
      },
      lists,
      kpis: {
        screened30d: screened30,
        needsReview: s('needs_review'),
        confirmed: s('confirmed'),
        dismissed30d: dismissed30,
        addressHits: addressHits.length,
      },
      counts: {
        needs_review: s('needs_review'),
        address_hits: addressHits.length,
        confirmed: s('confirmed'),
        dismissed: s('dismissed'),
        all: byStatus.reduce((a, b) => a + b._count, 0),
      },
      items: rows.map((r) => this.row(r, admin, pending)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      addressHits,
      requests,
      honesty: SANCTIONS_HONESTY,
      controls: { canRun: admin.permissions.includes('aml.screen') },
    };
  }

  /** Resolve an optional "@handle" / "GP-12345" to a player (never changes the player). */
  private async findPlayer(ref: string | undefined) {
    if (!ref) return null;
    const v = ref.trim().replace(/^@/, '');
    if (!v) return null;
    const user = await this.prisma.user.findFirst({
      where: { OR: [{ handle: v.toLowerCase() }, { publicId: v.toUpperCase() }] },
      select: { id: true, handle: true, publicId: true },
    });
    if (!user) throw new AppError('VALIDATION_FAILED', 'No player with that @handle or GP- id', { field: 'player' });
    return user;
  }

  /** Run ONE screening (idempotent per key). The provider is the DEMO list adapter; the result says so. */
  async run(admin: AuthAdmin, input: SanctionsRunInput, meta: RequestMeta) {
    // fx8 (runner#2): a run is `aml.screen` = reason + a fresh authenticator code, exactly as the policy table says
    if (!admin.permissions.includes('aml.screen'))
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', { missingPermissions: ['aml.screen'] });
    const existing = await this.prisma.sanctionsScreening.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    const pending = await this.changes.pendingRefs(SANCTIONS_CONFIRM_ACTION);
    if (existing) {
      // a replay of an already authorised run: the one-time code was used by the first request, so it is not asked again
      if (existing.subjectValue !== input.subject || existing.subjectType !== input.subjectType)
        throw new AppError('IDEMPOTENCY_CONFLICT', 'This idempotency key was used for a different screening');
      return { screening: this.row(existing, admin, pending), replayed: true };
    }
    await this.totp.verifyActive({ adminUserId: admin.id }, input.mfaCode, { allowBackup: false });
    const player = await this.findPlayer(input.player);
    const match =
      input.subjectType === 'address'
        ? this.provider.screenAddress(input.subject)
        : this.provider.screenName(input.subject);
    const lists = this.provider.lists()[0];
    const created = await this.prisma.tx(async (tx) => {
      const row = await tx.sanctionsScreening.create({
        data: {
          subjectType: input.subjectType,
          subjectValue: input.subject,
          userId: player?.id ?? null,
          userLabel: player ? `@${player.handle ?? player.publicId} · ${player.publicId}` : null,
          provider: this.provider.key,
          providerLive: this.provider.live,
          listName: match?.list ?? lists?.name ?? null,
          listVersion: match?.version ?? lists?.version ?? null,
          matchedEntry: match?.entry ?? null,
          basis: match?.basis ?? null,
          score: match?.score ?? null,
          outcome: match ? 'potential_match' : 'no_match_in_list',
          status: match ? 'needs_review' : 'no_match',
          requestedByAdminId: admin.id,
          requestedByName: admin.name,
          idempotencyKey: input.idempotencyKey,
          isDemo: !this.provider.live,
        },
      });
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'sanctions.screening.run',
          targetType: 'sanctions_screening',
          targetId: row.id,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          // the screened value is personal data: the audit row keeps only what was screened and the outcome
          metadata: {
            reference: screeningRef(row.number),
            subjectType: input.subjectType,
            provider: this.provider.key,
            providerLive: this.provider.live,
            outcome: row.outcome,
            score: row.score,
          },
        },
        tx,
      );
      return row;
    });
    return { screening: this.row(created, admin, pending), replayed: false };
  }

  /** Dismiss a potential match as a false positive: reason + fresh 2FA, one admin. */
  async dismiss(admin: AuthAdmin, id: string, input: SanctionsDismissInput, meta: RequestMeta) {
    if (!admin.permissions.includes('aml.resolve'))
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', { missingPermissions: ['aml.resolve'] });
    const s = await this.prisma.sanctionsScreening.findUnique({ where: { id } });
    if (!s) throw notFound('Screening');
    if (s.status !== 'needs_review')
      throw new AppError('CONFLICT', `This screening is already ${s.status.replace('_', ' ')}`, { status: s.status });
    const open = (await this.changes.pendingRefs(SANCTIONS_CONFIRM_ACTION)).get(id);
    if (open)
      throw new AppError('CONFLICT', 'A request to confirm this match is waiting for a second admin', { ref: open });
    await this.totp.verifyActive({ adminUserId: admin.id }, input.mfaCode, { allowBackup: false });
    const updated = await this.prisma.tx(async (tx) => {
      const claimed = await tx.sanctionsScreening.updateMany({
        where: { id, status: 'needs_review' },
        data: {
          status: 'dismissed',
          decisionReason: input.reason,
          decidedByAdminId: admin.id,
          decidedAt: new Date(),
        },
      });
      if (claimed.count !== 1) throw new AppError('CONFLICT', 'This screening was already decided');
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'sanctions.screening.dismissed',
          targetType: 'sanctions_screening',
          targetId: id,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { reference: screeningRef(s.number) },
        },
        tx,
      );
      return tx.sanctionsScreening.findUniqueOrThrow({ where: { id } });
    });
    return { screening: this.row(updated, admin, new Map()) };
  }

  /** Ask for a potential match to be recorded as confirmed (four-eyes). */
  async requestConfirm(admin: AuthAdmin, id: string, input: SanctionsConfirmRequestInput, meta: RequestMeta) {
    const s = await this.prisma.sanctionsScreening.findUnique({ where: { id } });
    if (!s) throw notFound('Screening');
    if (s.status !== 'needs_review')
      throw new AppError('CONFLICT', `This screening is already ${s.status.replace('_', ' ')}`, { status: s.status });
    return this.changes.request(
      admin,
      SANCTIONS_CONFIRM_ACTION,
      {
        targetId: id,
        reason: input.reason,
        mfaCode: input.mfaCode,
        idempotencyKey: input.idempotencyKey,
        dedupeKey: 'confirm',
        payload: {
          reference: screeningRef(s.number),
          matchedEntry: s.matchedEntry,
          score: s.score,
          provider: s.provider,
          providerLive: s.providerLive,
        },
      },
      meta,
    );
  }
}
