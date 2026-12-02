import { Injectable } from '@nestjs/common';
import type { PlatformIncident } from '@prisma/client';
import { ZodError } from 'zod';
import {
  type FeatureFlagRow,
  type FlagRequestInput,
  type IncidentCreateInput,
  type IncidentRowView,
  type IncidentUpdateInput,
  type MaintenanceRequestInput,
  type NoticesWriteInput,
  type SettingMeta,
  type SystemConfigResponse,
  type SystemHistoryRow,
  type WebComponentWriteInput,
  publicTextProblem,
} from '@gp/shared/schemas';

import { AppError, notFound } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ChangeRequestsService } from '../admin-compliance/change-requests.service';
import { AuditService } from '../audit/audit.service';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { PlatformIncidentsService } from '../public-status/platform-incidents.service';
import { PublicStatusService } from '../public-status/public-status.service';
import { SETTING_KEYS, type MaintenanceSetting } from '../public-status/settings.schemas';
import { SystemSettingsService } from '../public-status/system-settings.service';
import { TotpService } from '../security/totp.service';

export const MAINTENANCE_ACTION = 'system.maintenance.change';
export const FLAG_ACTION = 'system.flag.change';

/** Who owns each operational switch. Only the first group can be changed here, and only with a second admin. */
const FLAG_POLICY: Record<
  string,
  { controlledBy: FeatureFlagRow['controlledBy']; label: string; note: string; editable: boolean }
> = {
  'pool.entries.enabled': {
    controlledBy: 'circuit_breaker',
    label: 'Global Pool entries',
    note: 'Changed only through the dual-approved circuit breaker (Global Pool → Policy & breaker).',
    editable: false,
  },
  'deposits.enabled': {
    controlledBy: 'config',
    label: 'New deposits',
    note: 'Pauses NEW deposits only; deposits already detected are still credited and withdrawals are untouched.',
    editable: true,
  },
  'games.simulation.enabled': {
    controlledBy: 'config',
    label: 'Games (DEMO credits)',
    note: 'Global switch for the DEMO-credit games, enforced by the server: when off, every NEW bet, hand or round is refused (503 GAMES_PAUSED); rounds already in progress can be finished and history stays readable. Per-title pauses and maintenance windows live in Game Management → Game status.',
    editable: true,
  },
  'withdrawals.enabled': {
    controlledBy: 'not_editable',
    label: 'Withdrawals',
    note: 'Not editable here: a player’s ability to withdraw is never switched from this page. Holds on individual accounts use the restriction flow (four-eyes).',
    editable: false,
  },
  'real_money.enabled': {
    controlledBy: 'locked',
    label: 'Real money',
    note: 'Locked off. REAL_MONEY_ENABLED is a deployment kill switch that the platform refuses to start without being false — it cannot be changed from any screen or endpoint.',
    editable: false,
  },
};

export const HISTORY_ACTIONS = [
  'system.setting.updated',
  'platform.incident.created',
  'platform.incident.updated',
  'platform.incident.resolved',
  'system.maintenance.approved',
  'system.maintenance.declined',
  'system.flag.changed',
  'system.flag.approved',
  'system.flag.declined',
];

const HISTORY_LABEL: Record<string, string> = {
  'system.setting.updated': 'Setting updated',
  'platform.incident.created': 'Incident opened',
  'platform.incident.updated': 'Incident updated',
  'platform.incident.resolved': 'Incident resolved',
  'system.maintenance.approved': 'Maintenance change approved',
  'system.maintenance.declined': 'Maintenance change declined',
  'system.flag.changed': 'Feature flag changed',
  'system.flag.approved': 'Feature flag change approved',
  'system.flag.declined': 'Feature flag change declined',
};

function incidentView(i: PlatformIncident): IncidentRowView {
  const updates = Array.isArray(i.updates)
    ? (i.updates as unknown as IncidentRowView['updates']).filter((u) => u && typeof u.message === 'string')
    : [];
  return {
    id: i.id,
    reference: `INC-${i.number}`,
    title: i.title,
    summary: i.summary,
    status: i.status,
    impact: i.impact,
    components: i.components,
    startedAt: i.startedAt.toISOString(),
    resolvedAt: i.resolvedAt?.toISOString() ?? null,
    updates,
    isDemo: i.isDemo,
  };
}

/**
 * ADM-S6 — system configuration: the admin side of the `system_settings` / `platform_incidents` store. Every write
 * needs `system.config.manage`, a written reason and a fresh 2FA code; maintenance mode and feature-flag changes also
 * need a SECOND admin. The stores write their own hash-chained audit rows (see `SystemSettingsService`), so no path
 * here can skip the audit. REAL_MONEY_ENABLED is displayed read-only and has no write path at all. Maintenance mode
 * informs (status page, banner); the switches that really pause things are the feature flags and game statuses.
 */
@Injectable()
export class SystemConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SystemSettingsService,
    private readonly incidents: PlatformIncidentsService,
    private readonly flags: FeatureFlagsService,
    private readonly changes: ChangeRequestsService,
    private readonly totp: TotpService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
    private readonly publicStatus: PublicStatusService,
  ) {
    this.changes.register({
      action: MAINTENANCE_ACTION,
      targetType: 'system_setting',
      kind: 'maintenance',
      permission: 'system.config.manage',
      decideAt: '/admin/system/config',
      auditPrefix: 'system.maintenance',
      describe: ({ targetId, payload }) => {
        const to = payload.value as MaintenanceSetting | undefined;
        return {
          title: to?.active ? `Maintenance mode ON · ${to.title}` : 'Maintenance mode OFF',
          target: {
            key: targetId,
            label: 'Maintenance mode',
            from: typeof payload.currentSummary === 'string' ? payload.currentSummary : null,
            to: to ? (to.active ? `On until ${to.endsAt ?? '—'}` : 'Off') : null,
          },
          pendingEffect:
            'Approving writes the maintenance setting (banner, /maintenance page, public status). It informs players; it does not stop any server route by itself.',
          appliedEffect: 'The maintenance setting was written and is shown on the status page.',
        };
      },
      execute: async ({ tx, approval, approver, requesterName, decisionReason, meta }) => {
        const p = approval.payload as { value: MaintenanceSetting; expectedVersion: number | null };
        // The public text is re-checked at approval (verify5 security#2): a request stored before the guard was hardened lives 24 h, and
        // the guard of the request body ran only when it was created. Same refusal as a blocking finding: nothing is applied and the
        // request stays pending (reject it and ask for a new one with plain text).
        const textProblem = publicTextProblem(p.value.title) ?? publicTextProblem(p.value.message);
        if (textProblem) {
          throw new AppError('CONFLICT', `${textProblem} — reject this request and ask for a new one with plain text`, {
            reason: 'BLOCKING_FINDINGS',
            field: publicTextProblem(p.value.title) ? 'title' : 'message',
          });
        }
        const rec = await this.settings.put(
          {
            key: SETTING_KEYS.maintenance,
            value: p.value,
            updatedBy: approver.id,
            reason: decisionReason,
            expectedVersion: p.expectedVersion,
            meta,
            context: { approvalId: approval.id, requestedBy: requesterName, requestReason: approval.requestReason },
          },
          tx,
        );
        return {
          effect: `Maintenance setting written (version ${rec.version}) and shown on the status page. It informs players; servers keep their own switches.`,
          result: { version: rec.version },
        };
      },
      // the public status page reads a few-second cache: show the operator change at once
      afterCommit: () => this.publicStatus.invalidate(),
    });
    this.changes.register({
      action: FLAG_ACTION,
      targetType: 'system_flag',
      kind: 'feature_flag',
      permission: 'system.config.manage',
      decideAt: '/admin/system/config',
      auditPrefix: 'system.flag',
      describe: ({ targetId, payload }) => {
        const label = FLAG_POLICY[targetId]?.label ?? targetId;
        const to = payload.enabled === true;
        return {
          title: `${to ? 'Switch on' : 'Switch off'} · ${label}`,
          target: { key: targetId, label, from: to ? 'off' : 'on', to: to ? 'on' : 'off' },
          pendingEffect: `Approving switches “${label}” ${to ? 'on' : 'off'} on the server at once (cached for up to 15 seconds).`,
          appliedEffect: `“${label}” was switched ${to ? 'on' : 'off'}.`,
        };
      },
      execute: async ({ tx, approval, approver, decisionReason, meta }) => {
        const key = approval.targetId;
        const policy = FLAG_POLICY[key];
        if (!policy?.editable) throw new AppError('FORBIDDEN', 'This flag cannot be changed here', { flag: key });
        const enabled = (approval.payload as { enabled?: boolean }).enabled === true;
        const cur = await tx.featureFlag.findUnique({ where: { key } });
        const current = cur?.enabled ?? true;
        if (current === enabled)
          throw new AppError('CONFLICT', `“${policy.label}” is already ${enabled ? 'on' : 'off'}`, {
            reason: 'already_in_state',
          });
        await tx.featureFlag.upsert({
          where: { key },
          create: { key, enabled, description: policy.label },
          update: { enabled },
        });
        await this.audit.record(
          {
            actorType: 'admin',
            actorId: approver.id,
            actorLabel: approver.name,
            action: 'system.flag.changed',
            targetType: 'system_flag',
            targetId: key,
            reason: decisionReason,
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
            metadata: { approvalId: approval.id, from: current, to: enabled, requestReason: approval.requestReason },
          },
          tx,
        );
        return { effect: `“${policy.label}” is now ${enabled ? 'on' : 'off'}.`, result: { key, enabled } };
      },
      afterCommit: () => {
        this.flags.invalidate();
        this.publicStatus.invalidate();
      },
    });
  }

  private async assertWrite(admin: AuthAdmin, mfaCode: string) {
    if (!admin.permissions.includes('system.config.manage'))
      throw new AppError('FORBIDDEN', 'Your role does not allow this action', {
        missingPermissions: ['system.config.manage'],
      });
    await this.totp.verifyActive({ adminUserId: admin.id }, mfaCode, { allowBackup: false });
  }

  private async metaOf(
    rec: { version: number; updatedBy: string | null; updatedAt: Date } | null,
  ): Promise<SettingMeta> {
    if (!rec) return { version: null, updatedBy: null, updatedAt: null };
    const by = rec.updatedBy
      ? await this.prisma.adminUser.findUnique({ where: { id: rec.updatedBy }, select: { name: true } })
      : null;
    return { version: rec.version, updatedBy: by?.name ?? null, updatedAt: rec.updatedAt.toISOString() };
  }

  async overview(admin: AuthAdmin, now = new Date()): Promise<SystemConfigResponse> {
    const [maintenance, notices, components, incidentRows, flagRows, requests, pending, history] = await Promise.all([
      this.settings.get(SETTING_KEYS.maintenance),
      this.settings.get(SETTING_KEYS.notices),
      this.settings.get(SETTING_KEYS.components),
      this.incidents.list(),
      this.flags.list(),
      this.changes.list(admin, [MAINTENANCE_ACTION, FLAG_ACTION], { take: 30 }),
      this.changes.pendingRefs(FLAG_ACTION),
      this.prisma.auditLog.findMany({
        where: { action: { in: HISTORY_ACTIONS } },
        orderBy: { seq: 'desc' },
        take: 25,
      }),
    ]);
    const m = maintenance?.value ?? null;
    const effectiveActive =
      m !== null &&
      m.active &&
      (m.endsAt === null || new Date(m.endsAt) > now) &&
      (m.startsAt === null || new Date(m.startsAt) <= now);
    const incidentViews = incidentRows.map(incidentView);
    const historyRows: SystemHistoryRow[] = history.map((r) => ({
      seq: r.seq.toString(),
      at: r.createdAt.toISOString(),
      action: r.action,
      label: HISTORY_LABEL[r.action] ?? r.action,
      actor: r.actorLabel,
      reason: r.reason,
      target: r.targetId,
    }));
    const featureFlags: FeatureFlagRow[] = flagRows.map((f) => {
      const p = FLAG_POLICY[f.key];
      return {
        key: f.key,
        label: p?.label ?? f.key,
        enabled: f.enabled,
        description: f.description ?? null,
        controlledBy: p?.controlledBy ?? 'not_editable',
        note: p?.note ?? 'Not editable from this page.',
        editable: p?.editable ?? false,
        pending: pending.get(f.key) ?? null,
      };
    });
    return {
      generatedAt: now.toISOString(),
      realMoney: {
        enabled: false,
        lockedBy: 'REAL_MONEY_ENABLED (deployment configuration)',
        note: 'Real money is off and the platform refuses to start with it on. This value is shown for information only — there is no control, request or endpoint that can change it.',
      },
      maintenance: {
        value: m
          ? {
              active: m.active,
              title: m.title,
              message: m.message,
              startsAt: m.startsAt,
              endsAt: m.endsAt,
              affects: m.affects,
            }
          : null,
        meta: await this.metaOf(maintenance),
        effectiveActive,
        informsOnly:
          'Maintenance mode informs players (status page, banner, /maintenance). It does not stop a server route by itself — the real pauses are the feature flags and game statuses. It switches itself off at its end time.',
      },
      notices: {
        value: notices?.value.notices ?? [],
        meta: await this.metaOf(notices),
      },
      webComponent: await (async () => {
        const wmeta = await this.metaOf(components);
        // fx8 (truth#17): the web app cannot be measured by the API, so its row is OPERATOR-REPORTED. Until somebody wrote it,
        // "operational" is only the default — say so (`neverSet`), never present it as a confirmed state.
        const neverSet = components?.value.web === undefined;
        return {
          status: components?.value.web?.status ?? 'operational',
          note: components?.value.web?.note ?? null,
          meta: wmeta,
          neverSet,
          sourceLabel: neverSet
            ? 'Operator-reported · never set (the default is "operational", not a measurement)'
            : `Operator-reported${wmeta.updatedBy ? ` by ${wmeta.updatedBy}` : ''}${wmeta.updatedAt ? ` · ${wmeta.updatedAt.slice(0, 16).replace('T', ' ')} UTC` : ''}`,
        };
      })(),
      incidents: {
        active: incidentViews.filter((i) => i.status !== 'resolved'),
        recent: incidentViews.filter((i) => i.status === 'resolved').slice(0, 10),
      },
      featureFlags,
      requests,
      history: historyRows,
      controls: { canManage: admin.permissions.includes('system.config.manage') },
    };
  }

  // ── status banner messages and the web component state (reason + 2FA, no second admin) ────────

  async writeNotices(admin: AuthAdmin, input: NoticesWriteInput, meta: RequestMeta) {
    await this.assertWrite(admin, input.mfaCode);
    try {
      const rec = await this.settings.put({
        key: SETTING_KEYS.notices,
        value: { notices: input.notices },
        updatedBy: admin.id,
        reason: input.reason,
        expectedVersion: input.expectedVersion,
        meta,
      });
      this.publicStatus.invalidate();
      return { version: rec.version, notices: rec.value.notices };
    } catch (err) {
      if (err instanceof ZodError)
        throw new AppError('VALIDATION_FAILED', 'A banner message is not valid', { issues: err.issues.length });
      throw err;
    }
  }

  async writeWebComponent(admin: AuthAdmin, input: WebComponentWriteInput, meta: RequestMeta) {
    await this.assertWrite(admin, input.mfaCode);
    const rec = await this.settings.put({
      key: SETTING_KEYS.components,
      value: { web: { status: input.status, note: input.note } },
      updatedBy: admin.id,
      reason: input.reason,
      expectedVersion: input.expectedVersion,
      meta,
    });
    this.publicStatus.invalidate();
    return { version: rec.version, web: rec.value.web ?? null };
  }

  // ── maintenance mode: a four-eyes request ─────────────────────────────────────────────────────

  async requestMaintenance(admin: AuthAdmin, input: MaintenanceRequestInput, meta: RequestMeta) {
    const current = await this.settings.get(SETTING_KEYS.maintenance);
    return this.changes.request(
      admin,
      MAINTENANCE_ACTION,
      {
        targetId: SETTING_KEYS.maintenance,
        reason: input.reason,
        reasonCategory: input.reasonCategory,
        mfaCode: input.mfaCode,
        idempotencyKey: input.idempotencyKey,
        dedupeKey: 'maintenance',
        payload: {
          value: input.value,
          expectedVersion: current?.version ?? null,
          currentSummary: current ? (current.value.active ? `On · ${current.value.title}` : 'Off') : 'Not set',
        },
      },
      meta,
    );
  }

  // ── feature flags: a four-eyes request ────────────────────────────────────────────────────────

  async requestFlag(admin: AuthAdmin, input: FlagRequestInput, meta: RequestMeta) {
    const policy = FLAG_POLICY[input.key];
    if (!policy) throw new AppError('VALIDATION_FAILED', `Unknown flag “${input.key}”`, { field: 'key' });
    if (!policy.editable)
      throw new AppError('FORBIDDEN', `“${policy.label}” cannot be changed from this page`, {
        reason: policy.controlledBy,
        flag: input.key,
      });
    const current = await this.flags.isEnabled(input.key);
    if (current === input.enabled)
      throw new AppError('CONFLICT', `“${policy.label}” is already ${current ? 'on' : 'off'}`, {
        reason: 'already_in_state',
      });
    return this.changes.request(
      admin,
      FLAG_ACTION,
      {
        targetId: input.key,
        reason: input.reason,
        reasonCategory: input.reasonCategory,
        mfaCode: input.mfaCode,
        idempotencyKey: input.idempotencyKey,
        dedupeKey: `flag:${input.enabled}`,
        payload: { enabled: input.enabled, current },
      },
      meta,
    );
  }

  // ── incidents (reason + 2FA) ──────────────────────────────────────────────────────────────────

  async createIncident(admin: AuthAdmin, input: IncidentCreateInput, meta: RequestMeta) {
    await this.assertWrite(admin, input.mfaCode);
    const out = await this.idempotency.run(
      {
        scope: 'admin.incident.create',
        ownerId: admin.id,
        key: input.idempotencyKey,
        request: { title: input.title, summary: input.summary, impact: input.impact, components: input.components },
      },
      async (tx) => {
        const row = await this.incidents.create(
          {
            adminId: admin.id,
            reason: input.reason,
            meta,
            title: input.title,
            summary: input.summary,
            status: input.status,
            impact: input.impact,
            components: input.components,
            message: input.message,
          },
          tx,
        );
        return { id: row.id };
      },
    );
    this.publicStatus.invalidate();
    const row = await this.prisma.platformIncident.findUniqueOrThrow({ where: { id: out.value.id } });
    return { incident: incidentView(row), replayed: out.replayed };
  }

  async updateIncident(admin: AuthAdmin, id: string, input: IncidentUpdateInput, meta: RequestMeta) {
    await this.assertWrite(admin, input.mfaCode);
    const exists = await this.prisma.platformIncident.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw notFound('Incident');
    const row = await this.incidents.update(id, {
      adminId: admin.id,
      reason: input.reason,
      meta,
      status: input.status,
      impact: input.impact,
      message: input.message,
    });
    this.publicStatus.invalidate();
    return { incident: incidentView(row) };
  }
}
