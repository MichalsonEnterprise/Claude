import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import {
  GAME_SETTING_LABEL,
  defaultGameSettings,
  describeChanges,
  diffGameSettings,
  fixedGameFacts,
  fairGame,
  gameSettingsBounds,
  normalizeGameSettings,
  validateGameSettings,
  type GameSettings,
  type SettingChange,
} from '@gp/shared/fair';
import {
  GAME_STATUS_MAX_AHEAD_DAYS,
  GAME_STATUS_MAX_OPEN_WINDOWS,
  type GameConfigChange,
  type GameRequestDecision,
  type GameStatusRequest,
  publicTextProblem,
} from '@gp/shared/schemas';
import type { AdminApproval } from '@prisma/client';

import { AppError, notFound } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { toJson } from '../../common/money';
import { addHours } from '../../common/time';
import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { AdminSecurityService } from '../admin/admin-security.service';
import { approvalRef } from '../admin/four-eyes.service';
import {
  REQUESTER_NOTE,
  assertRequesterStillValid,
  claimUnexpiredApproval,
  expireLapsedApprovals,
  lockProposal,
  requesterStatesOf,
  type RequesterState,
} from '../admin/four-eyes-support';
import { AuditService } from '../audit/audit.service';
import {
  GameConfigService,
  configRef,
  statusRef,
  type GameStatusState,
} from './game-config.service';
import { fixedTiming, toTitle, type Title } from './titles';

/** A game configuration / status request expires (and changes nothing) if no second admin decides it in time. */
export const GAME_REQUEST_TTL_HOURS = 24;
export const CONFIG_ACTION = 'games.config.change';
export const STATUS_ACTION = 'games.status.change';
const ACTIONS = [CONFIG_ACTION, STATUS_ACTION];

type ApprovalWithPeople = AdminApproval & {
  requestedBy: {
    id: string;
    name: string;
    title: string | null;
    roles: { role: { key: string } }[];
  };
  decidedBy: { id: string; name: string; title: string | null } | null;
};

const PEOPLE = {
  requestedBy: {
    select: {
      id: true,
      name: true,
      title: true,
      roles: { select: { role: { select: { key: true } } } },
    },
  },
  decidedBy: { select: { id: true, name: true, title: true } },
} as const;

const payloadOf = (a: AdminApproval): Record<string, unknown> =>
  a.payload && typeof a.payload === 'object' && !Array.isArray(a.payload) ? a.payload : {};
const expiresAtOf = (a: AdminApproval): Date | null => {
  const v = payloadOf(a).expiresAt;
  return typeof v === 'string' ? new Date(v) : null;
};

/** What the page shows for a pending request (config change or status change). */
export interface RequestView {
  approvalId: string;
  approvalRef: string;
  kind: 'config' | 'status';
  game: { slug: string; name: string };
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired';
  /** GC-0418 for a configuration version; null for a status request (the event gets GS-… when it is applied). */
  ref: string | null;
  version: number | null;
  baseVersion: number | null;
  /** Config: what changes; status: the requested action. */
  summary: string;
  changes: SettingChange[];
  settings: GameSettings | null;
  statusAction: {
    action: string;
    startsAt: string | null;
    endsAt: string | null;
    publicMessage: string | null;
  } | null;
  reason: string;
  reasonCategory: string | null;
  requestedBy: { id: string; name: string; title: string | null; roles: string[] };
  requestedAt: string;
  expiresAt: string | null;
  decidedBy: { id: string; name: string; title: string | null } | null;
  decisionReason: string | null;
  decidedAt: string | null;
  /** requester | can_decide | not_eligible | decided */
  yourRole: 'requester' | 'can_decide' | 'not_eligible' | 'decided';
  /**
   * Is the admin who asked still active and still holding `games.configure`? (fx14, verify3 power#3.) A request whose requester is
   * `disabled` or `lost_permission` cannot be APPROVED (409 REQUESTER_DISABLED | REQUESTER_LOST_PERMISSION); it can still be declined.
   */
  requesterState: RequesterState;
  /** The sentence the page shows for a requester who is not active; null when they are. */
  requesterNote: string | null;
  /** Takes effect: configuration limits apply to bets placed after approval. */
  effectNote: string;
}

/**
 * ADM-G2 / ADM-G3 writes: a configuration CHANGE REQUEST (a new immutable version) and a STATUS request (pause new bets,
 * resume, maintenance window). Both follow the same dual control as the pool circuit breaker, in the shape of the
 * four-eyes inbox (`admin_approvals`): the requester needs `games.configure` + a written reason + a fresh 2FA code; a
 * SECOND, DIFFERENT admin with `games.configure` approves or rejects with their own reason and 2FA code; only then the
 * version / status event is activated, inside the decision transaction together with its hash-chained audit row. The
 * requester can withdraw; a request nobody decides expires and changes nothing.
 *
 * What a request can contain is a closed list (shared `GameSettings`: stake limits, enabled, switched-off regions; or a
 * status). There is no field for odds, house edge, paytables, seeds, outcomes, payouts or per-player settings, and
 * nothing here touches a bet, a round, a seed or a balance.
 */
@Injectable()
export class GameConfigAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly security: AdminSecurityService,
    private readonly config: GameConfigService,
  ) {}

  // ── helpers ──────────────────────────────────────────────────────────────────────────────────

  private async titleOf(slug: string): Promise<Title> {
    const game = await this.prisma.game.findUnique({ where: { slug } });
    if (!game) throw notFound('Game');
    const title = toTitle(game);
    if (title.managedElsewhere) {
      throw new AppError(
        'BAD_REQUEST',
        'Global Pool is managed under Global Pool Management, not here',
        { reason: 'MANAGED_ELSEWHERE' },
      );
    }
    if (!title.engine) {
      throw new AppError(
        'BAD_REQUEST',
        `${title.name} has no engine rules in this build, so it has nothing to configure`,
        { reason: 'CATALOGUE_ONLY' },
      );
    }
    return title;
  }

  private assertCanConfigure(admin: AuthAdmin) {
    if (!admin.permissions.includes('games.configure')) {
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', {
        missingPermissions: ['games.configure'],
      });
    }
  }

  /**
   * Lazy expiry of this module's requests: past `expiresAt` and still pending → expired (system audit row). One
   * `UPDATE … RETURNING`, audit rows afterwards (row → audit lock order; fx8 power#16).
   */
  async expireStale(tx: Tx, now = new Date()): Promise<void> {
    await expireLapsedApprovals(tx, this.audit, { actions: ACTIONS, now });
  }

  private effectNoteOf(kind: 'config' | 'status'): string {
    return kind === 'config'
      ? 'Applies to bets placed after approval. Bets already accepted and rounds in progress keep the terms they were placed under.'
      : 'Applies to NEW bets only. Bets and rounds already accepted are never cancelled, altered or re-run.';
  }

  private view(
    a: ApprovalWithPeople,
    admin: AuthAdmin,
    names: Map<string, string>,
    now = new Date(),
    requesterState: RequesterState = 'active',
  ): RequestView {
    const p = payloadOf(a);
    const kind = a.action === CONFIG_ACTION ? 'config' : 'status';
    const exp = expiresAtOf(a);
    const lapsed = a.status === 'pending' && exp !== null && exp <= now;
    const isRequester = a.requestedByAdminId === admin.id;
    const canDecide = !isRequester && admin.permissions.includes('games.configure');
    const changes = (Array.isArray(p.changes) ? p.changes : []) as SettingChange[];
    const statusAction =
      kind === 'status'
        ? {
            action: typeof p.action === 'string' ? p.action : '',
            startsAt: typeof p.startsAt === 'string' ? p.startsAt : null,
            endsAt: typeof p.endsAt === 'string' ? p.endsAt : null,
            publicMessage: typeof p.publicMessage === 'string' ? p.publicMessage : null,
          }
        : null;
    const slug = a.targetId;
    return {
      approvalId: a.id,
      approvalRef: approvalRef(a.id),
      kind,
      game: { slug, name: names.get(slug) ?? slug },
      status: lapsed ? 'expired' : a.status,
      ref: typeof p.ref === 'string' ? p.ref : null,
      version: typeof p.version === 'number' ? p.version : null,
      baseVersion: typeof p.baseVersion === 'number' ? p.baseVersion : null,
      summary:
        kind === 'config'
          ? describeChanges(changes)
          : describeStatusRequest(
              statusAction!.action,
              statusAction!.startsAt,
              statusAction!.endsAt,
            ),
      changes,
      settings: kind === 'config' ? ((p.settings as GameSettings | undefined) ?? null) : null,
      statusAction,
      reason: a.requestReason,
      reasonCategory: typeof p.reasonCategory === 'string' ? p.reasonCategory : null,
      requestedBy: {
        id: a.requestedBy.id,
        name: a.requestedBy.name,
        title: a.requestedBy.title,
        roles: a.requestedBy.roles.map((r) => r.role.key),
      },
      requestedAt: a.createdAt.toISOString(),
      expiresAt: exp?.toISOString() ?? null,
      decidedBy: a.decidedBy,
      decisionReason: a.decisionReason,
      decidedAt: a.decidedAt?.toISOString() ?? null,
      yourRole:
        a.status !== 'pending' || lapsed
          ? 'decided'
          : isRequester
            ? 'requester'
            : canDecide
              ? 'can_decide'
              : 'not_eligible',
      requesterState,
      requesterNote: requesterState === 'active' ? null : REQUESTER_NOTE[requesterState],
      effectNote: this.effectNoteOf(kind),
    };
  }

  private async gameNames(): Promise<Map<string, string>> {
    const rows = await this.prisma.game.findMany({ select: { slug: true, name: true } });
    return new Map(rows.map((r) => [r.slug, r.name]));
  }

  /** Requests of this module (newest first): pending ones, optionally for one game, plus recent decided ones. */
  async requests(
    admin: AuthAdmin,
    opts: { slug?: string; status?: 'pending' | 'decided'; take?: number } = {},
  ): Promise<RequestView[]> {
    await this.prisma.tx((tx) => this.expireStale(tx));
    const rows: ApprovalWithPeople[] = await this.prisma.adminApproval.findMany({
      where: {
        action: { in: ACTIONS },
        ...(opts.slug ? { targetId: opts.slug } : {}),
        ...(opts.status === 'pending'
          ? { status: 'pending' }
          : opts.status === 'decided'
            ? { status: { not: 'pending' } }
            : {}),
      },
      include: PEOPLE,
      orderBy: { createdAt: 'desc' },
      take: opts.take ?? 50,
    });
    const names = await this.gameNames();
    const states = await requesterStatesOf(this.prisma, rows, () => ({ permission: 'games.configure' }));
    return rows.map((a) => this.view(a, admin, names, new Date(), states.get(a.id) ?? 'active'));
  }

  async eligibleApprovers(excludeAdminId?: string) {
    const admins = await this.prisma.adminUser.findMany({
      where: {
        status: 'active',
        roles: {
          some: { role: { permissions: { some: { permission: { key: 'games.configure' } } } } },
        },
        ...(excludeAdminId ? { id: { not: excludeAdminId } } : {}),
      },
      select: { id: true, name: true, title: true },
      orderBy: { name: 'asc' },
    });
    return admins;
  }

  // ── configuration page data (G2) ──────────────────────────────────────────────────────────────

  async configPage(admin: AuthAdmin, slug: string) {
    const title = await this.titleOf(slug);
    const [effective, status, requests, versions, activations, games, pendingAll] =
      await Promise.all([
        this.config.effective(slug),
        this.config.status(slug),
        this.requests(admin, { slug, take: 20 }),
        this.prisma.gameConfigVersion.findMany({
          where: { gameSlug: slug },
          orderBy: { version: 'desc' },
          take: 50,
        }),
        this.prisma.gameConfigActivation.findMany({ where: { gameSlug: slug } }),
        this.prisma.game.findMany({
          select: { slug: true, name: true, category: true, mode: true },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        }),
        this.requests(admin, { status: 'pending', take: 100 }),
      ]);
    const pending = requests.find((r) => r.kind === 'config' && r.status === 'pending') ?? null;
    const pendingStatus =
      requests.find((r) => r.kind === 'status' && r.status === 'pending') ?? null;
    const activeByVersion = new Map(activations.map((a) => [a.version, a]));
    const approvalIds = versions.map((v) => v.approvalId);
    const approvals: ApprovalWithPeople[] = approvalIds.length
      ? await this.prisma.adminApproval.findMany({
          where: { id: { in: approvalIds } },
          include: PEOPLE,
        })
      : [];
    const approvalById = new Map(approvals.map((a) => [a.id, a]));
    const now = new Date();
    const history = versions.map((v) => {
      const a = approvalById.get(v.approvalId);
      const act = activeByVersion.get(v.version);
      const lapsed = a?.status === 'pending' && (expiresAtOf(a) ?? now) <= now;
      let state: 'in_force' | 'superseded' | 'proposed' | 'rejected' | 'withdrawn' | 'expired';
      if (act) state = v.version === effective.version ? 'in_force' : 'superseded';
      else if (!a) state = 'expired';
      else if (a.status === 'pending') state = lapsed ? 'expired' : 'proposed';
      else if (a.status === 'rejected') state = 'rejected';
      else if (a.status === 'cancelled') state = 'withdrawn';
      else state = 'expired';
      return {
        version: v.version,
        ref: configRef(v.refNumber),
        state,
        summary: describeChanges((v.changes as unknown as SettingChange[]) ?? []),
        changes: (v.changes as unknown as SettingChange[]) ?? [],
        settings: normalizeGameSettings(v.settings as unknown as GameSettings),
        reason: v.reason,
        requestedBy: v.requestedByName,
        requestedAt: v.createdAt.toISOString(),
        approvedBy: act?.approvedByName ?? null,
        decidedBy: a?.decidedBy?.name ?? null,
        decidedAt: a?.decidedAt?.toISOString() ?? null,
        effectiveFrom: act?.effectiveFrom.toISOString() ?? null,
      };
    });
    const blockedReason = !admin.permissions.includes('games.configure')
      ? 'Your role cannot propose configuration changes.'
      : pending
        ? `${pending.ref ?? pending.approvalRef} is waiting for a second approver — one open change request per game.`
        : null;
    const regionRules = await this.prisma.geoRule.count({ where: { status: 'blocked' } });
    return {
      game: {
        slug,
        name: title.name,
        category: title.categoryLabel,
        provider: title.provider,
        mechanic: title.mechanic,
        mode: title.engine!.mode,
        rulesVersion: title.engine!.rulesVersion,
      },
      status,
      inForce: {
        version: effective.version,
        ref: effective.ref,
        settings: effective.settings,
        effectiveFrom: effective.effectiveFrom,
        published: effective.version === 0,
      },
      defaults: defaultGameSettings(slug),
      bounds: gameSettingsBounds(slug),
      labels: GAME_SETTING_LABEL,
      fixed: fixedGameFacts(slug),
      timing: fixedTiming(slug),
      pending,
      pendingStatus,
      history,
      otherOpen: pendingAll.filter((r) => r.game.slug !== slug && r.kind === 'config'),
      games: games
        .filter((g) => g.mode === 'simulation' && fairGame(g.slug))
        .map((g) => ({ slug: g.slug, name: g.name, category: g.category })),
      availability: {
        complianceBlockedCountries: regionRules,
        note: 'Region, age and self-exclusion rules are enforced by Compliance before any bet is accepted. A version can only switch a title off in more regions — it can never open one.',
      },
      canPropose: blockedReason === null,
      proposeBlockedReason: blockedReason,
      eligibleApprovers: await this.eligibleApprovers(pending?.requestedBy.id ?? admin.id),
      limits: { requestTtlHours: GAME_REQUEST_TTL_HOURS },
      generatedAt: now.toISOString(),
    };
  }

  // ── propose a configuration change ────────────────────────────────────────────────────────────

  async proposeConfig(admin: AuthAdmin, slug: string, input: GameConfigChange, meta: RequestMeta) {
    this.assertCanConfigure(admin);
    const title = await this.titleOf(slug);
    const next = normalizeGameSettings(input.settings);
    const issues = validateGameSettings(slug, next);
    if (issues.length > 0) {
      throw new AppError('VALIDATION_FAILED', 'Some values are outside the allowed bounds', {
        issues,
        field: issues[0]!.field,
      });
    }
    const current = await this.config.effective(slug, undefined, this.prisma);
    if (input.baseVersion !== current.version) {
      throw new AppError(
        'CONFLICT',
        `The configuration changed while you were editing (now v${current.version}) — reload and try again`,
        { reason: 'STALE_BASE', currentVersion: current.version },
      );
    }
    const changes = diffGameSettings(current.settings, next);
    if (changes.length === 0) {
      throw new AppError(
        'BAD_REQUEST',
        'Nothing to change — the values equal the version in force',
        {
          reason: 'NO_CHANGE',
        },
      );
    }
    await this.assertNoOpenRequest(slug, CONFIG_ACTION, 'configuration change');
    await this.security.assertSensitive(admin, 'games.configure', {
      reason: input.reason,
      mfaCode: input.mfaCode,
    });
    const now = new Date();
    const expiresAt = addHours(now, GAME_REQUEST_TTL_HOURS);
    const versionId = randomUUID();
    const result = await this.prisma.tx(async (tx) => {
      // serialise proposals for this game BEFORE the open-request lookup (fx8 power#6: two parallel proposals -> 201 + 409)
      await lockProposal(tx, CONFIG_ACTION, 'game_config', slug);
      await this.expireStale(tx, now);
      await this.assertNoOpenRequest(slug, CONFIG_ACTION, 'configuration change', tx);
      const last = await tx.gameConfigVersion.findFirst({
        where: { gameSlug: slug },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const version = (last?.version ?? 0) + 1;
      const approval = await tx.adminApproval.create({
        data: {
          action: CONFIG_ACTION,
          targetType: 'game_config',
          targetId: slug,
          requestedByAdminId: admin.id,
          requestReason: input.reason,
          payload: {
            reasonCategory: input.reasonCategory ?? null,
            versionId,
            version,
            baseVersion: current.version,
            changes: toJson(changes),
            settings: toJson(next),
            expiresAt: expiresAt.toISOString(),
            decideAt: `/admin/games/config?game=${slug}`,
          },
        },
      });
      const created = await tx.gameConfigVersion.create({
        data: {
          id: versionId,
          gameSlug: slug,
          version,
          baseVersion: current.version,
          settings: toJson(next),
          changes: toJson(changes),
          reason: input.reason,
          reasonCategory: input.reasonCategory ?? null,
          requestedByAdminId: admin.id,
          requestedByName: admin.name,
          approvalId: approval.id,
        },
      });
      const ref = configRef(created.refNumber);
      await tx.adminApproval.update({
        where: { id: approval.id },
        data: { payload: { ...(approval.payload as object), ref } },
      });
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'games.config.requested',
          targetType: 'game_config',
          targetId: slug,
          reason: input.reason,
          outcome: 'pending_approval',
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: approval.id,
            approvalRef: approvalRef(approval.id),
            ref,
            game: title.name,
            version,
            baseVersion: current.version,
            changes,
            reasonCategory: input.reasonCategory ?? null,
          },
        },
        tx,
      );
      return { approval, ref, version, auditSeq: entry.seq };
    });
    return {
      status: 'pending_approval' as const,
      approvalId: result.approval.id,
      approvalRef: approvalRef(result.approval.id),
      ref: result.ref,
      version: result.version,
      expiresAt: expiresAt.toISOString(),
      auditSeq: result.auditSeq,
      note: 'Nothing changes until a second admin approves. The values in force stay as they are.',
    };
  }

  /**
   * A maintenance window may start at most GAME_STATUS_MAX_AHEAD_DAYS ahead and a title may have at most GAME_STATUS_MAX_OPEN_WINDOWS
   * windows waiting to start (fx16, verify4 power#1). The status reading no longer depends on either number (it asks for the one event
   * in force and the next window), so these are limits on what two admins can pile up, not a correctness condition. Checked when the
   * request is made and again inside the approving transaction.
   */
  private async assertWindowAllowed(slug: string, name: string, startsAt: Date, now: Date, db: Tx | PrismaService) {
    if (startsAt.getTime() - now.getTime() > GAME_STATUS_MAX_AHEAD_DAYS * 86_400_000) {
      throw new AppError('CONFLICT', `A maintenance window can start at most ${GAME_STATUS_MAX_AHEAD_DAYS} days ahead`, {
        reason: 'WINDOW_TOO_FAR',
        maxDays: GAME_STATUS_MAX_AHEAD_DAYS,
      });
    }
    if (startsAt.getTime() <= now.getTime()) return; // a window that starts now is not "waiting"
    const waiting = await db.gameStatusEvent.count({ where: { gameSlug: slug, state: 'maintenance', startsAt: { gt: now } } });
    if (waiting >= GAME_STATUS_MAX_OPEN_WINDOWS) {
      throw new AppError(
        'CONFLICT',
        `${name} already has ${waiting} maintenance windows waiting to start (at most ${GAME_STATUS_MAX_OPEN_WINDOWS}) — wait for one to start or ask for it to be replaced`,
        { reason: 'TOO_MANY_WINDOWS', waiting, max: GAME_STATUS_MAX_OPEN_WINDOWS },
      );
    }
  }

  private async assertNoOpenRequest(
    slug: string,
    action: string,
    what: string,
    db: Tx | PrismaService = this.prisma,
  ) {
    const now = new Date();
    const open = await db.adminApproval.findFirst({
      where: { action, targetId: slug, status: 'pending' },
      orderBy: { createdAt: 'desc' },
    });
    if (open && (expiresAtOf(open) ?? now) > now) {
      throw new AppError(
        'CONFLICT',
        `A ${what} for this game is already waiting for a second approver — one open request per game`,
        { reason: 'OPEN_REQUEST', approvalId: open.id, approvalRef: approvalRef(open.id) },
      );
    }
  }

  // ── propose a status change (pause new bets / resume / maintenance) ───────────────────────────

  async proposeStatus(admin: AuthAdmin, slug: string, input: GameStatusRequest, meta: RequestMeta) {
    this.assertCanConfigure(admin);
    const title = await this.titleOf(slug);
    const [{ settings }, status] = await Promise.all([
      this.config.effective(slug),
      this.config.status(slug),
    ]);
    if (!settings.enabled) {
      throw new AppError(
        'CONFLICT',
        `${title.name} is disabled in its configuration — enable it first`,
        {
          reason: 'GAME_DISABLED',
        },
      );
    }
    if (input.action === 'pause' && status.state !== 'live') {
      throw new AppError(
        'CONFLICT',
        `${title.name} is already ${status.state === 'paused' ? 'paused' : 'in maintenance'}`,
        {
          reason: 'ALREADY_NOT_LIVE',
        },
      );
    }
    if (input.action === 'maintenance' && status.state !== 'live') {
      throw new AppError(
        'CONFLICT',
        `${title.name} is already ${status.state === 'paused' ? 'paused' : 'in maintenance'}`,
        {
          reason: 'ALREADY_NOT_LIVE',
        },
      );
    }
    if (input.action === 'resume' && status.state === 'live') {
      throw new AppError('CONFLICT', `${title.name} is already accepting new bets`, {
        reason: 'ALREADY_LIVE',
      });
    }
    if (input.action === 'maintenance') {
      // checked BEFORE the code is spent. A window that is already over (`endsAt` in the past) could never be approved — the approver
      // would get this very 409 after spending a fresh code, with the title's single open request slot held for 24 h — so it is refused
      // here, with the same reason (verify5 power#5).
      if (input.endsAt && new Date(input.endsAt).getTime() <= Date.now()) {
        throw new AppError('CONFLICT', 'The maintenance window already ended — ask for a new one', { reason: 'WINDOW_PAST' });
      }
      // how far ahead a window may start and how many may wait (verify4 power#1)
      await this.assertWindowAllowed(slug, title.name, input.startsAt ? new Date(input.startsAt) : new Date(), new Date(), this.prisma);
    }
    await this.assertNoOpenRequest(slug, STATUS_ACTION, 'status request');
    await this.security.assertSensitive(admin, 'games.configure', {
      reason: input.reason,
      mfaCode: input.mfaCode,
    });
    const now = new Date();
    const startsAt =
      input.action === 'maintenance' && input.startsAt ? new Date(input.startsAt) : now;
    const endsAt = input.action === 'maintenance' && input.endsAt ? new Date(input.endsAt) : null;
    const expiresAt = addHours(now, GAME_REQUEST_TTL_HOURS);
    return this.prisma.tx(async (tx) => {
      await lockProposal(tx, STATUS_ACTION, 'game_status', slug);
      await this.expireStale(tx, now);
      await this.assertNoOpenRequest(slug, STATUS_ACTION, 'status request', tx);
      const approval = await tx.adminApproval.create({
        data: {
          action: STATUS_ACTION,
          targetType: 'game_status',
          targetId: slug,
          requestedByAdminId: admin.id,
          requestReason: input.reason,
          payload: {
            action: input.action,
            startsAt: input.action === 'maintenance' ? startsAt.toISOString() : null,
            endsAt: endsAt?.toISOString() ?? null,
            publicMessage: input.publicMessage ?? null,
            reasonCategory: input.reasonCategory ?? null,
            expiresAt: expiresAt.toISOString(),
            decideAt: `/admin/games/status?game=${slug}`,
          },
        },
      });
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'games.status.requested',
          targetType: 'game_status',
          targetId: slug,
          reason: input.reason,
          outcome: 'pending_approval',
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: approval.id,
            approvalRef: approvalRef(approval.id),
            game: title.name,
            action: input.action,
            startsAt: input.action === 'maintenance' ? startsAt.toISOString() : null,
            endsAt: endsAt?.toISOString() ?? null,
          },
        },
        tx,
      );
      return {
        status: 'pending_approval' as const,
        approvalId: approval.id,
        approvalRef: approvalRef(approval.id),
        expiresAt: expiresAt.toISOString(),
        auditSeq: entry.seq,
        note: 'Nothing changes until a second admin approves. Bets already accepted are never affected.',
      };
    });
  }

  // ── decisions ─────────────────────────────────────────────────────────────────────────────────

  async decide(
    admin: AuthAdmin,
    approvalId: string,
    input: GameRequestDecision,
    meta: RequestMeta,
  ) {
    this.assertCanConfigure(admin);
    const approval = await this.loadOwn(approvalId);
    await this.prisma.tx((tx) => this.expireStale(tx));
    const fresh = await this.loadOwn(approvalId);
    if (fresh.status === 'expired') {
      throw new AppError('CONFLICT', 'This request expired — nothing was changed', {
        status: 'expired',
      });
    }
    if (fresh.status !== 'pending') {
      throw new AppError('CONFLICT', `This request is already ${fresh.status}`, {
        status: fresh.status,
      });
    }
    if (approval.requestedByAdminId === admin.id) {
      throw new AppError(
        'FORBIDDEN',
        'Four-eyes rule: a different admin must decide this request',
        {
          reason: 'self_approval',
        },
      );
    }
    // verify3 power#3: the requester must still be active and hold `games.configure` when the request is APPROVED (declining stays open);
    // checked before the fresh code is spent and again inside the decision transaction
    if (input.decision === 'approve')
      await assertRequesterStillValid(this.prisma, fresh, { permission: 'games.configure' });
    await this.security.assertSensitive(admin, 'games.configure', {
      reason: input.reason,
      mfaCode: input.mfaCode,
    });
    const now = new Date();
    const slug = fresh.targetId;
    const p = payloadOf(fresh);
    const result = await this.prisma.tx(async (tx) => {
      if (input.decision === 'approve')
        await assertRequesterStillValid(tx, fresh, { permission: 'games.configure' });
      // the claim carries the expiry predicate too (fx12, power#9): a request that lapsed while the fresh code was being verified
      // can no longer be approved
      const claimed = await claimUnexpiredApproval(tx, {
        id: fresh.id,
        status: input.decision === 'approve' ? 'approved' : 'rejected',
        decidedByAdminId: admin.id,
        decisionReason: input.reason,
        ttlHours: GAME_REQUEST_TTL_HOURS,
      });
      if (claimed !== 1) {
        const current = await tx.adminApproval.findUnique({ where: { id: fresh.id }, select: { status: true } });
        throw new AppError(
          'CONFLICT',
          current?.status === 'pending' ? 'This request expired — nothing was changed' : 'This request was already decided',
          current?.status === 'pending' ? { status: 'expired' } : undefined,
        );
      }
      let applied: Record<string, unknown> = {};
      let action = '';
      if (fresh.action === CONFIG_ACTION) {
        action = input.decision === 'approve' ? 'games.config.applied' : 'games.config.rejected';
        if (input.decision === 'approve')
          applied = await this.activateVersion(tx, p, admin, input.reason, now);
      } else {
        action = input.decision === 'approve' ? 'games.status.applied' : 'games.status.rejected';
        if (input.decision === 'approve')
          applied = await this.activateStatus(tx, fresh, p, admin, now);
      }
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action,
          targetType: fresh.targetType,
          targetId: slug,
          reason: input.reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: {
            approvalId: fresh.id,
            approvalRef: approvalRef(fresh.id),
            requestedBy: fresh.requestedByAdminId,
            requestReason: fresh.requestReason,
            fourEyes: true,
            ...applied,
          },
        },
        tx,
      );
      return { auditSeq: entry.seq, applied };
    });
    this.config.invalidate(slug);
    return {
      decision: input.decision,
      approvalId: fresh.id,
      approvalRef: approvalRef(fresh.id),
      game: slug,
      ...result.applied,
      auditSeq: result.auditSeq,
    };
  }

  private async activateVersion(
    tx: Tx,
    p: Record<string, unknown>,
    admin: AuthAdmin,
    reason: string,
    now: Date,
  ) {
    const versionId = String(p.versionId);
    const version = await tx.gameConfigVersion.findUnique({ where: { id: versionId } });
    if (!version) throw notFound('Configuration version');
    const current = await tx.gameConfigActivation.findFirst({
      where: { gameSlug: version.gameSlug },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    if ((current?.version ?? 0) !== version.baseVersion) {
      throw new AppError(
        'CONFLICT',
        'The configuration changed since this request was made — ask for a new one',
        {
          reason: 'STALE_BASE',
        },
      );
    }
    await tx.gameConfigActivation.create({
      data: {
        versionId,
        gameSlug: version.gameSlug,
        version: version.version,
        effectiveFrom: now,
        approvedByAdminId: admin.id,
        approvedByName: admin.name,
        decisionReason: reason,
      },
    });
    // `settings.enabled` is NOT mirrored into `games.enabled` any more (fx12, power#1): the configuration in force is the one source
    // of truth, read by `GameConfigService.assertAcceptsNewBets` (a switched-off title answers 503 GAME_DISABLED for a NEW stake)
    // and by the lobby list. `games.enabled` stays the catalogue's own flag (a retired title is gone everywhere), so a title that
    // is "not offered" keeps its history, seeds and open-round recovery routes working.
    return {
      version: version.version,
      ref: configRef(version.refNumber),
      effectiveFrom: now.toISOString(),
      changes: version.changes,
      requestedByName: version.requestedByName,
      approvedByName: admin.name,
    };
  }

  private async activateStatus(
    tx: Tx,
    a: AdminApproval,
    p: Record<string, unknown>,
    admin: AuthAdmin,
    now: Date,
  ) {
    const action = String(p.action);
    const state: GameStatusState =
      action === 'resume' ? 'live' : action === 'pause' ? 'paused' : 'maintenance';
    const startsAt =
      action === 'maintenance' && typeof p.startsAt === 'string' ? new Date(p.startsAt) : now;
    const endsAt =
      action === 'maintenance' && typeof p.endsAt === 'string' ? new Date(p.endsAt) : null;
    // The public message is re-checked at approval (verify5 security#2): a request stored before the guard was hardened lives 24 h, and
    // the guard of the request body ran only when it was created. Same refusal as a blocking finding: nothing is applied, the request
    // stays pending (reject it and ask for a new one with plain text).
    const messageProblem = typeof p.publicMessage === 'string' ? publicTextProblem(p.publicMessage) : null;
    if (messageProblem) {
      throw new AppError('CONFLICT', `${messageProblem} — reject this request and ask for a new one with plain text`, {
        reason: 'BLOCKING_FINDINGS',
        field: 'publicMessage',
      });
    }
    // A window that is already over by the time it is approved changes nothing — refuse instead of recording a no-op.
    if (endsAt && endsAt <= now) {
      throw new AppError('CONFLICT', 'The maintenance window already ended — ask for a new one', {
        reason: 'WINDOW_PAST',
      });
    }
    if (state === 'maintenance') await this.assertWindowAllowed(a.targetId, a.targetId, startsAt, now, tx);
    const requester = await tx.adminUser.findUniqueOrThrow({
      where: { id: a.requestedByAdminId },
      select: { name: true },
    });
    const event = await tx.gameStatusEvent.create({
      data: {
        gameSlug: a.targetId,
        state,
        startsAt: startsAt < now ? now : startsAt,
        endsAt,
        publicMessage: typeof p.publicMessage === 'string' ? p.publicMessage : null,
        reason: a.requestReason,
        requestedByAdminId: a.requestedByAdminId,
        requestedByName: requester.name,
        approvedByAdminId: admin.id,
        approvedByName: admin.name,
        approvalId: a.id,
      },
    });
    return {
      state,
      ref: statusRef(event.refNumber),
      startsAt: event.startsAt.toISOString(),
      endsAt: event.endsAt?.toISOString() ?? null,
      requestedByName: requester.name,
      approvedByName: admin.name,
    };
  }

  async withdraw(admin: AuthAdmin, approvalId: string, reason: string, meta: RequestMeta) {
    const a = await this.loadOwn(approvalId);
    if (a.requestedByAdminId !== admin.id) {
      throw new AppError('FORBIDDEN', 'Only the requester can withdraw a request');
    }
    return this.prisma.tx(async (tx) => {
      const claimed = await tx.adminApproval.updateMany({
        where: { id: a.id, status: 'pending' },
        data: {
          status: 'cancelled',
          decidedByAdminId: admin.id,
          decisionReason: reason,
          decidedAt: new Date(),
        },
      });
      if (claimed.count !== 1) throw new AppError('CONFLICT', 'This request is no longer pending');
      const entry = await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: 'games.request.withdrawn',
          targetType: a.targetType,
          targetId: a.targetId,
          reason,
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId,
          metadata: { approvalId: a.id, approvalRef: approvalRef(a.id), requestedAction: a.action },
        },
        tx,
      );
      return {
        status: 'cancelled' as const,
        approvalId: a.id,
        approvalRef: approvalRef(a.id),
        auditSeq: entry.seq,
      };
    });
  }

  private async loadOwn(id: string): Promise<ApprovalWithPeople> {
    const a: ApprovalWithPeople | null = await this.prisma.adminApproval.findUnique({
      where: { id },
      include: PEOPLE,
    });
    if (!a || !ACTIONS.includes(a.action)) throw notFound('Game request');
    return a;
  }

  /** One request with its approvers and its audit trail (the detail the page shows next to the buttons). */
  async requestDetail(admin: AuthAdmin, id: string) {
    const a = await this.loadOwn(id);
    const names = await this.gameNames();
    const trail = await this.prisma.auditLog.findMany({
      where: { metadata: { path: ['approvalId'], equals: a.id } },
      orderBy: { seq: 'asc' },
      select: {
        seq: true,
        action: true,
        actorLabel: true,
        reason: true,
        hash: true,
        createdAt: true,
      },
    });
    return {
      ...this.view(
        a,
        admin,
        names,
        new Date(),
        (await requesterStatesOf(this.prisma, [a], () => ({ permission: 'games.configure' }))).get(a.id) ?? 'active',
      ),
      eligibleApprovers: await this.eligibleApprovers(a.requestedByAdminId),
      auditTrail: trail.map((r) => ({
        seq: r.seq.toString(),
        action: r.action,
        actor: r.actorLabel,
        reason: r.reason,
        hash: r.hash,
        at: r.createdAt.toISOString(),
      })),
    };
  }
}

export function describeStatusRequest(
  action: string,
  startsAt: string | null,
  endsAt: string | null,
): string {
  switch (action) {
    case 'pause':
      return 'Pause NEW bets';
    case 'resume':
      return 'Resume accepting new bets';
    case 'maintenance':
      return `Maintenance window${startsAt ? ` ${startsAt.slice(11, 16)}` : ''}${endsAt ? ` – ${endsAt.slice(11, 16)} UTC` : ''}`;
    default:
      return action;
  }
}
