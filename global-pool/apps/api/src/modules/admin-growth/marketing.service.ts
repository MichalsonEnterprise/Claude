import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { MarketingVersion } from '@prisma/client';
import {
  MARKETING_CONTENT_SCHEMAS,
  MARKETING_KINDS,
  REVIEW_CHECKLIST,
  contentSchedule,
  keyTermsLine,
  keyTermsSchema,
  programmeKeyTerms,
  runMarketingChecks,
  type CheckContext,
  type CommentView,
  type MarketingCheckReport,
  type MarketingCreate,
  type MarketingItemDetail,
  type MarketingItemRow,
  type MarketingKind,
  type MarketingReview,
  type MarketingSave,
  type MarketingSubmit,
  type MarketingSummary,
  type VersionStatus,
  type VersionView,
} from '@gp/shared/schemas';

import { AppError, notFound } from '../../common/errors';
import { toJson } from '../../common/money';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { PrismaService, type Db, type Tx } from '../../infra/prisma/prisma.service';
import { AdminSecurityService } from '../admin/admin-security.service';
import { AuditService } from '../audit/audit.service';
import { TotpService } from '../security/totp.service';
import {
  KIND_PERMISSION,
  itemRef,
  itemState,
  parseRef,
  toRow,
  versionOf,
  type ItemWithVersions,
} from './marketing-model';

const REVIEW_PERMISSION = 'marketing.promotions.review' as const;
const VERSIONS = { orderBy: { version: 'desc' as const } };

const view = (v: MarketingVersion): VersionView => ({
  version: v.version,
  status: v.status as VersionStatus,
  content: v.content as Record<string, unknown>,
  changeNote: v.changeNote,
  author: { id: v.authorAdminId, name: v.authorName },
  createdAt: v.createdAt.toISOString(),
  submittedAt: v.submittedAt?.toISOString() ?? null,
  submitNote: v.submitNote,
  decidedAt: v.decidedAt?.toISOString() ?? null,
  decidedBy: v.decidedByAdminId ? { id: v.decidedByAdminId, name: v.decidedByName ?? '—' } : null,
  decisionReason: v.decisionReason,
  findings: (v.findings as MarketingCheckReport | null) ?? null,
});

/**
 * Marketing workflow (ADM-M1…M6): banners, promotions, announcements, notification campaigns, referral campaigns and CMS pages
 * share one versioned lifecycle.
 *
 *   draft ──submit──▶ in review ──approve (a DIFFERENT admin with the compliance review permission, 2FA, full checklist)──▶ approved
 *                          └──request changes──▶ changes requested ──(author saves a NEW version)──▶ draft …
 *
 * A version that left `draft` is immutable (database guard); editing an approved item creates version n+1 and the version in
 * force stays in force until the new one is approved. The author can never approve their own version (service AND database
 * guard). Approval is refused while an automated check blocks (prohibited claim, missing key terms, hidden 18+ / terms link,
 * looping countdown, unapproved linked promotion …). Approved content goes live on its real schedule; retiring takes it down.
 * Nothing here is a mechanism — it cannot create a bonus, change odds, edit a balance, wagering progress, ranking or prize, or
 * message a player who has not opted in.
 */
@Injectable()
export class MarketingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly security: AdminSecurityService,
    private readonly totp: TotpService,
    private readonly audit: AuditService,
  ) {}

  // ── helpers ──────────────────────────────────────────────────────────────────────────────────

  private canManage(admin: AuthAdmin, kind: MarketingKind) {
    return admin.permissions.includes(KIND_PERMISSION[kind]);
  }
  private assertManage(admin: AuthAdmin, kind: MarketingKind) {
    if (!this.canManage(admin, kind)) {
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', {
        missingPermissions: [KIND_PERMISSION[kind]],
      });
    }
  }

  /** Validate the content of a kind and add what only the server may decide (programme key terms, linked terms line). */
  async prepareContent(kind: MarketingKind, raw: unknown, db: Db = this.prisma): Promise<Record<string, unknown>> {
    const parsed = MARKETING_CONTENT_SCHEMAS[kind].safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
      const first = issues[0];
      throw new AppError('VALIDATION_FAILED', first ? `${first.field ? `${first.field}: ` : ''}${first.message}` : 'Some fields are not valid', {
        issues,
        field: issues[0]?.field,
      });
    }
    const content = parsed.data as Record<string, unknown>;
    if (kind === 'promotion') {
      // the author edits copy; the terms are the programme's own published terms (never typed)
      content.keyTerms = programmeKeyTerms(content.programme as Parameters<typeof programmeKeyTerms>[0]);
    }
    if (kind === 'banner') {
      const placement = content.placement as string;
      if (placement === 'lobby_hero' && content.slot == null) {
        throw new AppError('VALIDATION_FAILED', 'Choose a slot (1–3) for the lobby hero', { field: 'slot' });
      }
      if (placement !== 'lobby_hero') content.slot = null;
      const linked = await this.linkedPromotion(String(content.linkedPromotionRef), db);
      content.keyTermsLine = linked?.keyTerms ? keyTermsLine(linked.keyTerms) : null;
    }
    return content;
  }

  /** The promotion a banner / page links to: approved = a version of it was approved and it is not retired. */
  async linkedPromotion(ref: string | null | undefined, db: Db = this.prisma) {
    const parsed = ref ? parseRef(ref) : null;
    if (!parsed || parsed.kind !== 'promotion') return null;
    const item = await db.marketingItem.findUnique({
      where: { kind_number: { kind: 'promotion', number: parsed.number } },
      include: { versions: VERSIONS },
    });
    if (!item) return null;
    const shown = versionOf(item, item.liveVersion) ?? item.versions[0];
    const terms = keyTermsSchema.safeParse((shown?.content as Record<string, unknown> | undefined)?.keyTerms);
    return {
      id: item.id,
      ref: itemRef(item),
      title: String((shown?.content as { headline?: string } | undefined)?.headline ?? ref),
      approved: item.liveVersion != null && !item.retiredAt,
      keyTerms: terms.success ? terms.data : null,
    };
  }

  async report(kind: MarketingKind, content: unknown, now = new Date(), db: Db = this.prisma): Promise<MarketingCheckReport> {
    const c = (content ?? {}) as Record<string, unknown>;
    const ctx: CheckContext = { now };
    const ref = kind === 'banner' || kind === 'cms_page' ? (c.linkedPromotionRef as string | null | undefined) : null;
    if (ref) {
      const lp = await this.linkedPromotion(ref, db);
      ctx.linkedPromotion = lp ? { ref: lp.ref, approved: lp.approved, keyTerms: lp.keyTerms } : null;
    }
    return runMarketingChecks(kind, content, ctx);
  }

  private async load(id: string, db: Db = this.prisma): Promise<ItemWithVersions> {
    const item = await db.marketingItem.findUnique({ where: { id }, include: { versions: VERSIONS } });
    if (!item) throw notFound('Marketing item');
    return item;
  }

  private scheduleColumns(kind: MarketingKind, content: unknown) {
    const s = contentSchedule(kind, content);
    return {
      startsAt: s.startsAt ? new Date(s.startsAt) : null,
      endsAt: s.endsAt ? new Date(s.endsAt) : null,
    };
  }

  // ── reads ────────────────────────────────────────────────────────────────────────────────────

  async summary(now = new Date()): Promise<MarketingSummary> {
    const items = await this.prisma.marketingItem.findMany({ include: { versions: VERSIONS }, orderBy: { updatedAt: 'desc' }, take: 500 });
    const counts = Object.fromEntries(
      MARKETING_KINDS.map((k) => [k, { total: 0, live: 0, inReview: 0, changesRequested: 0 }]),
    ) as MarketingSummary['counts'];
    const queue: MarketingItemRow[] = [];
    for (const item of items) {
      const row = toRow(item, now);
      const c = counts[row.kind];
      c.total++;
      if (row.state === 'live') c.live++;
      if (row.review.status === 'in_review') {
        c.inReview++;
        queue.push(row);
      }
      // the LATEST version was sent back — also while an older approved version stays live
      if (row.review.status === 'changes_requested') c.changesRequested++;
    }
    queue.sort((a, b) => (a.review.submittedAt ?? '').localeCompare(b.review.submittedAt ?? ''));
    return { counts, reviewQueue: queue };
  }

  async list(kind: MarketingKind, state: string | undefined, now = new Date()): Promise<MarketingItemRow[]> {
    const items = await this.prisma.marketingItem.findMany({
      where: { kind },
      include: { versions: VERSIONS },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    const rows = items.map((i) => toRow(i, now));
    return state ? rows.filter((r) => r.state === state) : rows;
  }

  async detail(admin: AuthAdmin, id: string, now = new Date()): Promise<MarketingItemDetail> {
    const item = await this.load(id);
    const kind = item.kind as MarketingKind;
    const row = toRow(item, now);
    const latest = item.versions.find((v) => v.version === item.latestVersion)!;
    const [report, comments, trail, linked] = await Promise.all([
      this.report(kind, latest.content, now),
      this.prisma.marketingComment.findMany({ where: { itemId: id }, orderBy: { createdAt: 'asc' }, take: 200 }),
      this.prisma.auditLog.findMany({
        where: { targetType: 'marketing_item', targetId: id },
        orderBy: { seq: 'asc' },
        take: 100,
        select: { seq: true, action: true, actorLabel: true, reason: true, hash: true, createdAt: true },
      }),
      kind === 'banner' || kind === 'cms_page'
        ? this.linkedPromotion((latest.content as { linkedPromotionRef?: string }).linkedPromotionRef, this.prisma)
        : Promise.resolve(null),
    ]);
    const canManage = this.canManage(admin, kind);
    const canReviewPerm = admin.permissions.includes(REVIEW_PERMISSION);
    const inReview = latest.status === 'in_review' && !item.retiredAt;
    const isAuthor = latest.authorAdminId === admin.id;
    let reviewBlockedReason: string | null = null;
    if (inReview) {
      if (!canReviewPerm) reviewBlockedReason = 'Your role cannot review marketing content — it needs the compliance review permission.';
      else if (isAuthor) reviewBlockedReason = 'You wrote this version. A different admin with the compliance review permission must decide it.';
    }
    const commentViews: CommentView[] = comments.map((c) => ({
      id: c.id,
      version: c.version,
      body: c.body,
      author: { id: c.adminId, name: c.adminName },
      createdAt: c.createdAt.toISOString(),
    }));
    return {
      ...row,
      versions: item.versions.map(view),
      report,
      comments: commentViews,
      you: {
        canEdit: canManage && !item.retiredAt && latest.status !== 'in_review' && (latest.status !== 'draft' || isAuthor),
        canSubmit: canManage && !item.retiredAt && latest.status === 'draft' && isAuthor,
        canReview: inReview && canReviewPerm && !isAuthor,
        canRetire: canManage && !item.retiredAt,
        reviewBlockedReason,
      },
      linkedPromotion: linked ? { ref: linked.ref, title: linked.title, approved: linked.approved, keyTerms: linked.keyTerms } : null,
      auditTrail: trail.map((r) => ({
        seq: r.seq.toString(),
        action: r.action,
        actor: r.actorLabel,
        reason: r.reason,
        hash: r.hash,
        at: r.createdAt.toISOString(),
      })),
      retired: item.retiredAt
        ? { at: item.retiredAt.toISOString(), by: item.retiredByName, reason: item.retiredReason }
        : null,
    };
  }

  // ── writes ───────────────────────────────────────────────────────────────────────────────────

  async create(admin: AuthAdmin, input: MarketingCreate, meta: RequestMeta) {
    const kind = input.kind;
    this.assertManage(admin, kind);
    await this.security.assertSensitive(admin, KIND_PERMISSION[kind], { reason: input.reason });
    const content = await this.prepareContent(kind, input.content);
    return this.prisma.tx(async (tx) => {
      const [seq] = await tx.$queryRaw<{ n: number }[]>(
        Prisma.sql`SELECT nextval(${`marketing_${kind}_seq`}::regclass)::int AS n`,
      );
      const item = await tx.marketingItem.create({
        data: { kind, number: seq!.n, createdByAdminId: admin.id, createdByName: admin.name, latestVersion: 1 },
      });
      await tx.marketingVersion.create({
        data: {
          itemId: item.id,
          version: 1,
          status: 'draft',
          content: toJson(content),
          changeNote: input.reason,
          authorAdminId: admin.id,
          authorName: admin.name,
          ...this.scheduleColumns(kind, content),
        },
      });
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'marketing.created',
          targetType: 'marketing_item',
          targetId: item.id,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { kind, ref: itemRef(item), version: 1 },
        },
        tx,
      );
      return { id: item.id, ref: itemRef(item), kind, version: 1, status: 'draft' as const, auditSeq: entry.seq };
    });
  }

  async save(admin: AuthAdmin, id: string, input: MarketingSave, meta: RequestMeta) {
    const first = await this.load(id);
    const kind = first.kind as MarketingKind;
    this.assertManage(admin, kind);
    await this.security.assertSensitive(admin, KIND_PERMISSION[kind], { reason: input.reason });
    const content = await this.prepareContent(kind, input.content);
    return this.prisma.tx(async (tx) => {
      const item = await this.lock(tx, id);
      if (item.retiredAt) throw new AppError('CONFLICT', 'This item is retired', { reason: 'RETIRED' });
      if (input.baseVersion !== item.latestVersion) {
        throw new AppError(
          'CONFLICT',
          `This item changed while you were editing (now v${item.latestVersion}) — reload and try again`,
          { reason: 'STALE_BASE', currentVersion: item.latestVersion },
        );
      }
      const latest = item.versions.find((v) => v.version === item.latestVersion)!;
      if (latest.status === 'in_review') {
        throw new AppError('CONFLICT', 'A version is in review — it cannot be edited until the reviewer decides', { reason: 'IN_REVIEW' });
      }
      let version = latest.version;
      let created = false;
      if (latest.status === 'draft') {
        if (latest.authorAdminId !== admin.id) {
          throw new AppError(
            'CONFLICT',
            `This draft belongs to ${latest.authorName}. They continue it, or ask them to submit it first.`,
            { reason: 'NOT_AUTHOR' },
          );
        }
        const res = await tx.marketingVersion.updateMany({
          where: { id: latest.id, status: 'draft' },
          data: { content: toJson(content), changeNote: input.reason, ...this.scheduleColumns(kind, content) },
        });
        if (res.count !== 1) throw new AppError('CONFLICT', 'The draft was submitted in the meantime — reload');
      } else {
        // approved / changes requested / superseded: a NEW draft version; what was reviewed or is in force is never edited
        version = latest.version + 1;
        created = true;
        await tx.marketingVersion.create({
          data: {
            itemId: id,
            version,
            status: 'draft',
            content: toJson(content),
            changeNote: input.reason,
            authorAdminId: admin.id,
            authorName: admin.name,
            ...this.scheduleColumns(kind, content),
          },
        });
        await tx.marketingItem.update({ where: { id }, data: { latestVersion: version } });
      }
      await tx.marketingItem.update({ where: { id }, data: { updatedAt: new Date() } });
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: created ? 'marketing.version_created' : 'marketing.draft_saved',
          targetType: 'marketing_item',
          targetId: id,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { kind, ref: itemRef(item), version, newVersion: created },
        },
        tx,
      );
      return { id, ref: itemRef(item), version, newVersion: created, status: 'draft' as const, auditSeq: entry.seq };
    });
  }

  private async lock(tx: Tx, id: string): Promise<ItemWithVersions> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM marketing_items WHERE id = ${id}::uuid FOR UPDATE`);
    return this.load(id, tx);
  }

  async submit(admin: AuthAdmin, id: string, input: MarketingSubmit, meta: RequestMeta) {
    const first = await this.load(id);
    const kind = first.kind as MarketingKind;
    this.assertManage(admin, kind);
    await this.security.assertSensitive(admin, KIND_PERMISSION[kind], { reason: input.reason });
    return this.prisma.tx(async (tx) => {
      const item = await this.lock(tx, id);
      if (item.retiredAt) throw new AppError('CONFLICT', 'This item is retired', { reason: 'RETIRED' });
      const v = versionOf(item, input.version);
      if (!v || v.version !== item.latestVersion) throw new AppError('CONFLICT', 'Only the newest version can be submitted', { reason: 'STALE_BASE' });
      if (v.status !== 'draft') throw new AppError('CONFLICT', `v${v.version} is already ${v.status.replace('_', ' ')}`, { status: v.status });
      if (v.authorAdminId !== admin.id) {
        throw new AppError('FORBIDDEN', 'Only the author of a version can submit it', { reason: 'NOT_AUTHOR' });
      }
      const report = await this.report(kind, v.content, new Date(), tx);
      const res = await tx.marketingVersion.updateMany({
        where: { id: v.id, status: 'draft' },
        data: { status: 'in_review', submittedAt: new Date(), submitNote: input.reason, findings: toJson(report) },
      });
      if (res.count !== 1) throw new AppError('CONFLICT', 'The version changed in the meantime — reload');
      await tx.marketingItem.update({ where: { id }, data: { updatedAt: new Date() } });
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'marketing.submitted',
          targetType: 'marketing_item',
          targetId: id,
          reason: input.reason,
          outcome: 'pending_approval',
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { kind, ref: itemRef(item), version: v.version, blocking: report.blocking, warnings: report.warnings },
        },
        tx,
      );
      return {
        id,
        ref: itemRef(item),
        version: v.version,
        status: 'in_review' as const,
        blocking: report.blocking,
        warnings: report.warnings,
        auditSeq: entry.seq,
      };
    });
  }

  async review(admin: AuthAdmin, id: string, input: MarketingReview, meta: RequestMeta) {
    if (!admin.permissions.includes(REVIEW_PERMISSION)) {
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', { missingPermissions: [REVIEW_PERMISSION] });
    }
    await this.security.assertSensitive(admin, REVIEW_PERMISSION, { reason: input.reason });
    const first = await this.load(id);
    const kind = first.kind as MarketingKind;
    const target = versionOf(first, input.version);
    if (!target) throw notFound('Version');
    if (target.authorAdminId === admin.id) {
      throw new AppError('FORBIDDEN', 'Four-eyes rule: the author cannot review their own version', { reason: 'self_review' });
    }
    if (input.decision === 'approve') {
      const missing = REVIEW_CHECKLIST.filter((c) => !input.checklist.includes(c.key));
      if (missing.length > 0) {
        throw new AppError('VALIDATION_FAILED', `Tick every checklist item before approving (${missing.length} left)`, {
          field: 'checklist',
          missing: missing.map((m) => m.key),
        });
      }
      await this.totp.verifyActive({ adminUserId: admin.id }, input.mfaCode!, { allowBackup: false });
    }
    return this.prisma.tx(async (tx) => {
      const item = await this.lock(tx, id);
      if (item.retiredAt) throw new AppError('CONFLICT', 'This item is retired', { reason: 'RETIRED' });
      const v = versionOf(item, input.version);
      if (!v) throw notFound('Version');
      if (v.status !== 'in_review') throw new AppError('CONFLICT', `v${v.version} is ${v.status.replace('_', ' ')}, not in review`, { status: v.status });
      const report = await this.report(kind, v.content, new Date(), tx);
      if (input.decision === 'approve' && report.blocking > 0) {
        throw new AppError('CONFLICT', `${report.blocking} blocking finding${report.blocking === 1 ? '' : 's'} — request changes instead`, {
          reason: 'BLOCKING_FINDINGS',
          findings: report.findings.filter((f) => f.blocking),
        });
      }
      const now = new Date();
      const approve = input.decision === 'approve';
      const res = await tx.marketingVersion.updateMany({
        where: { id: v.id, status: 'in_review' },
        data: {
          status: approve ? 'approved' : 'changes_requested',
          decidedAt: now,
          decidedByAdminId: admin.id,
          decidedByName: admin.name,
          decisionReason: input.reason,
          checklist: toJson({ ticked: input.checklist }),
          findings: toJson(report),
        },
      });
      if (res.count !== 1) throw new AppError('CONFLICT', 'This version was decided in the meantime');
      if (approve) {
        if (item.liveVersion != null && item.liveVersion !== v.version) {
          await tx.marketingVersion.updateMany({
            where: { itemId: id, version: item.liveVersion, status: 'approved' },
            data: { status: 'superseded' },
          });
        }
        await tx.marketingItem.update({ where: { id }, data: { liveVersion: v.version, updatedAt: now } });
      } else {
        await tx.marketingItem.update({ where: { id }, data: { updatedAt: now } });
      }
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: approve ? 'marketing.approved' : 'marketing.changes_requested',
          targetType: 'marketing_item',
          targetId: id,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            kind,
            ref: itemRef(item),
            version: v.version,
            author: v.authorAdminId,
            fourEyes: true,
            blocking: report.blocking,
            warnings: report.warnings,
            schedule: contentSchedule(kind, v.content),
          },
        },
        tx,
      );
      return {
        id,
        ref: itemRef(item),
        version: v.version,
        decision: input.decision,
        status: (approve ? 'approved' : 'changes_requested') as VersionStatus,
        state: itemState({ ...item, liveVersion: approve ? v.version : item.liveVersion }, item.versions.map((x) => (x.version === v.version ? { ...x, status: approve ? 'approved' : 'changes_requested' } : x)), now),
        auditSeq: entry.seq,
      };
    });
  }

  async retire(admin: AuthAdmin, id: string, reason: string, meta: RequestMeta) {
    const first = await this.load(id);
    const kind = first.kind as MarketingKind;
    this.assertManage(admin, kind);
    await this.security.assertSensitive(admin, KIND_PERMISSION[kind], { reason });
    return this.prisma.tx(async (tx) => {
      const item = await this.lock(tx, id);
      if (item.retiredAt) throw new AppError('CONFLICT', 'This item is already retired');
      const now = new Date();
      await tx.marketingItem.update({
        where: { id },
        data: { retiredAt: now, retiredByAdminId: admin.id, retiredByName: admin.name, retiredReason: reason, updatedAt: now },
      });
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'marketing.retired',
          targetType: 'marketing_item',
          targetId: id,
          reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { kind, ref: itemRef(item), liveVersion: item.liveVersion },
        },
        tx,
      );
      return { id, ref: itemRef(item), status: 'retired' as const, auditSeq: entry.seq };
    });
  }

  async comment(admin: AuthAdmin, id: string, input: { version: number; body: string }) {
    const item = await this.load(id);
    const kind = item.kind as MarketingKind;
    if (!this.canManage(admin, kind) && !admin.permissions.includes(REVIEW_PERMISSION)) {
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', { missingPermissions: [KIND_PERMISSION[kind]] });
    }
    if (!versionOf(item, input.version)) throw notFound('Version');
    const row = await this.prisma.marketingComment.create({
      data: { itemId: id, version: input.version, body: input.body, adminId: admin.id, adminName: admin.name },
    });
    return {
      id: row.id,
      version: row.version,
      body: row.body,
      author: { id: admin.id, name: admin.name },
      createdAt: row.createdAt.toISOString(),
    };
  }
}
