import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { MarketingItem, MarketingVersion } from '@prisma/client';
import {
  MARKETING_CONTENT_SCHEMAS,
  MARKETING_KINDS,
  contentSchedule,
  keyTermsLine,
  keyTermsSchema,
  programmeKeyTerms,
  reviewChecklistFor,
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
import { utcTs } from '../../infra/prisma/utc';
import { AdminSecurityService } from '../admin/admin-security.service';
import { assertAuthorStillActive } from '../admin/four-eyes-support';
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
/** At most this many rows in the review queue and in one list (the newest by update time). */
const QUEUE_LIMIT = 50;
const LIST_LIMIT = 200;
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

  /**
   * Items with ONLY the two versions a row needs (the newest and the one in force) — never every version's JSON. A list row shows
   * the live version's content (else the newest), and its state is decided by those two, so the rest is not read.
   */
  private async withRowVersions(items: MarketingItem[]): Promise<ItemWithVersions[]> {
    const need = items.flatMap((i) =>
      [i.latestVersion, i.liveVersion]
        .filter((v): v is number => v != null)
        .map((version) => ({ itemId: i.id, version })),
    );
    const versions = need.length ? await this.prisma.marketingVersion.findMany({ where: { OR: need } }) : [];
    const byItem = new Map<string, MarketingVersion[]>();
    for (const v of versions) byItem.set(v.itemId, [...(byItem.get(v.itemId) ?? []), v]);
    return items.map((i) => ({
      ...i,
      versions: (byItem.get(i.id) ?? []).sort((a, b) => b.version - a.version),
    }));
  }

  /**
   * Tab badges and the compliance queue. Counts and states are computed IN SQL (one grouped query over items joined to their
   * newest and live version, no JSON read); the queue lists at most QUEUE_LIMIT rows, oldest submission first, loaded with
   * their two row versions only (verify wave 3, security#10: it used to load 500 items with every version's content).
   * An item retired while its newest version waited for review is not in the queue: a reviewer cannot decide it.
   */
  async summary(now = new Date(), limit = QUEUE_LIMIT): Promise<MarketingSummary> {
    const at = utcTs(now);
    const [grouped, queued] = await Promise.all([
      this.prisma.$queryRaw<{ kind: string; total: number; live: number; in_review: number; changes_requested: number }[]>(Prisma.sql`
        SELECT i.kind,
               count(*)::int AS total,
               count(*) FILTER (WHERE i.retired_at IS NULL AND lv.status = 'approved'
                                  AND (lv.starts_at IS NULL OR lv.starts_at <= ${at})
                                  AND (lv.ends_at IS NULL OR lv.ends_at > ${at}))::int AS live,
               count(*) FILTER (WHERE i.retired_at IS NULL AND v.status = 'in_review')::int AS in_review,
               count(*) FILTER (WHERE i.retired_at IS NULL AND v.status = 'changes_requested')::int AS changes_requested
          FROM marketing_items i
          JOIN marketing_versions v ON v.item_id = i.id AND v.version = i.latest_version
          LEFT JOIN marketing_versions lv ON lv.item_id = i.id AND lv.version = i.live_version
         GROUP BY i.kind`),
      this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT i.id::text AS id
          FROM marketing_items i
          JOIN marketing_versions v ON v.item_id = i.id AND v.version = i.latest_version
         WHERE i.retired_at IS NULL AND v.status = 'in_review'
         ORDER BY v.submitted_at ASC NULLS LAST, i.number ASC
         LIMIT ${limit}`),
    ]);
    const counts = Object.fromEntries(
      MARKETING_KINDS.map((k) => [k, { total: 0, live: 0, inReview: 0, changesRequested: 0 }]),
    ) as MarketingSummary['counts'];
    for (const g of grouped) {
      const c = counts[g.kind as MarketingKind];
      if (c) {
        c.total = g.total;
        c.live = g.live;
        c.inReview = g.in_review;
        c.changesRequested = g.changes_requested;
      }
    }
    const ids = queued.map((q) => q.id);
    const items = ids.length ? await this.prisma.marketingItem.findMany({ where: { id: { in: ids } } }) : [];
    const rows = (await this.withRowVersions(items)).map((i) => toRow(i, now));
    // a plain sort of at most QUEUE_LIMIT rows: oldest submission first
    rows.sort((a, b) => (a.review.submittedAt ?? '').localeCompare(b.review.submittedAt ?? ''));
    // the queue is capped: say how many wait in all, so the reviewer sees "showing 50 of N" instead of a silently short list (fx12, runner#6)
    const reviewQueueTotal = Object.values(counts).reduce((n, c) => n + c.inReview, 0);
    return { counts, reviewQueue: rows, reviewQueueTotal, reviewQueueLimit: limit, reviewQueueTruncated: reviewQueueTotal > rows.length };
  }

  /** The newest LIST_LIMIT items of a kind (most recently updated first). The list is capped, not paged: see docs/API.md. */
  async list(kind: MarketingKind, state: string | undefined, now = new Date()): Promise<MarketingItemRow[]> {
    const items = await this.prisma.marketingItem.findMany({
      where: { kind },
      orderBy: { updatedAt: 'desc' },
      take: LIST_LIMIT,
    });
    const rows = (await this.withRowVersions(items)).map((i) => toRow(i, now));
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
      reviewChecklist: [...reviewChecklistFor(kind)],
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
      // the public-text rule is not advisory wording: a draft whose copy holds a link, an address, markup or a request for credentials
      // (stored before the schema refused them, or written by hand) cannot enter the review queue at all (verify4 security#0); the
      // author edits the draft. Every other blocking finding still blocks APPROVAL only.
      if (report.checks.some((c) => c.key === 'public_text' && c.state === 'fail')) {
        const found = report.findings.filter((f) => f.check === 'public_text');
        throw new AppError('VALIDATION_FAILED', `The text is not plain public text: ${found[0]?.detail ?? 'a link, contact detail, markup or request for credentials was found'}`, {
          reason: 'PUBLIC_TEXT',
          field: found[0]?.field,
          issues: found.map((f) => ({ field: f.field, message: f.title })),
        });
      }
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
      const missing = reviewChecklistFor(kind).filter((c) => !input.checklist.includes(c.key));
      if (missing.length > 0) {
        throw new AppError('VALIDATION_FAILED', `Tick every checklist item before approving (${missing.length} left)`, {
          field: 'checklist',
          missing: missing.map((m) => m.key),
        });
      }
      // the author must still be an active admin (verify4 runner#7): refused BEFORE the fresh code is spent; declining stays open
      await assertAuthorStillActive(this.prisma, target.authorAdminId);
      await this.totp.verifyActive({ adminUserId: admin.id }, input.mfaCode!, { allowBackup: false });
    }
    return this.prisma.tx(async (tx) => {
      const item = await this.lock(tx, id);
      if (item.retiredAt) throw new AppError('CONFLICT', 'This item is retired', { reason: 'RETIRED' });
      const v = versionOf(item, input.version);
      if (!v) throw notFound('Version');
      if (v.status !== 'in_review') throw new AppError('CONFLICT', `v${v.version} is ${v.status.replace('_', ' ')}, not in review`, { status: v.status });
      // …and again inside the decision transaction (an admin disabled between the two reads)
      if (input.decision === 'approve') await assertAuthorStillActive(tx, v.authorAdminId);
      const report = await this.report(kind, v.content, new Date(), tx);
      if (input.decision === 'approve' && report.blocking > 0) {
        throw new AppError('CONFLICT', `${report.blocking} blocking finding${report.blocking === 1 ? '' : 's'} — request changes instead`, {
          reason: 'BLOCKING_FINDINGS',
          findings: report.findings.filter((f) => f.blocking),
        });
      }
      const now = new Date();
      const approve = input.decision === 'approve';
      if (approve && kind === 'cms_page') await this.assertPathFree(tx, id, (v.content as { path?: string } | null)?.path ?? '', now);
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

  /**
   * ONE live CMS page per path (fx12, security#12). `GET /marketing/pages?path=` used to take the first of several live rows
   * (arbitrary). The check runs inside the approving transaction under a lock on the path, so two approvals of two different pages
   * for the same path cannot both pass. A page whose live version has ended, or that is retired, no longer holds its path.
   */
  private async assertPathFree(tx: Tx, itemId: string, path: string, now: Date) {
    if (!path) return;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`cms-path:${path}`}, 0))`;
    const clash = await tx.$queryRaw<{ kind: string; number: number }[]>(Prisma.sql`
      SELECT i.kind, i.number FROM marketing_items i
        JOIN marketing_versions lv ON lv.item_id = i.id AND lv.version = i.live_version
       WHERE i.kind = 'cms_page' AND i.retired_at IS NULL AND i.id <> ${itemId}::uuid AND lv.status = 'approved'
         AND (lv.ends_at IS NULL OR lv.ends_at > ${utcTs(now)}) AND lv.content ->> 'path' = ${path}
       LIMIT 1`);
    const other = clash[0];
    if (other) {
      const ref = itemRef({ kind: other.kind, number: other.number });
      throw new AppError('CONFLICT', `${path} is already the live page ${ref} — retire it first, or choose another path`, {
        reason: 'PATH_IN_USE',
        path,
        ref,
      });
    }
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

  /**
   * Add a comment (append-only). It is a record of what a reviewer or an author said about a version, so it is audited too: the
   * row `marketing.commented` is written in the SAME transaction (the author, the item, the version and the comment id — never
   * the text, which stays in the comment row) and the database refuses a comment without it.
   */
  async comment(admin: AuthAdmin, id: string, input: { version: number; body: string }, meta?: RequestMeta) {
    const item = await this.load(id);
    const kind = item.kind as MarketingKind;
    if (!this.canManage(admin, kind) && !admin.permissions.includes(REVIEW_PERMISSION)) {
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', { missingPermissions: [KIND_PERMISSION[kind]] });
    }
    if (!versionOf(item, input.version)) throw notFound('Version');
    return this.prisma.tx(async (tx) => {
      const row = await tx.marketingComment.create({
        data: { itemId: id, version: input.version, body: input.body, adminId: admin.id, adminName: admin.name },
      });
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'marketing.commented',
          targetType: 'marketing_item',
          targetId: id,
          ...(meta ? { ip: meta.ip, userAgent: meta.userAgent, requestId: meta.requestId } : {}),
          metadata: { kind, ref: itemRef(item), version: input.version, commentId: row.id, length: input.body.length },
        },
        tx,
      );
      return {
        id: row.id,
        version: row.version,
        body: row.body,
        author: { id: admin.id, name: admin.name },
        createdAt: row.createdAt.toISOString(),
      };
    });
  }
}
