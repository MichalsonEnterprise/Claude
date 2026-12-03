import { Injectable } from '@nestjs/common';
import type { IncidentImpact, IncidentStatus, PlatformIncident, Prisma } from '@prisma/client';

import { AppError, notFound } from '../../common/errors';
import type { RequestMeta } from '../../common/request';
import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SETTING_REASON_MIN } from './system-settings.service';
import { COMPONENT_KEYS, type IncidentUpdate } from './status.types';

export const INCIDENT_AUDIT_TARGET = 'platform_incident';
export const INCIDENT_AUDIT_ACTIONS = {
  created: 'platform.incident.created',
  updated: 'platform.incident.updated',
  resolved: 'platform.incident.resolved',
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Actor {
  /** The id of a real, ACTIVE admin. */
  adminId: string;
  reason: string;
  meta?: Partial<RequestMeta>;
}

export interface CreateIncidentInput extends Actor {
  title: string;
  summary: string;
  status: Exclude<IncidentStatus, 'resolved'>;
  impact: IncidentImpact;
  components: string[];
  /** The first public timeline message. */
  message: string;
  startedAt?: Date;
  isDemo?: boolean;
}

export interface UpdateIncidentInput extends Actor {
  status: IncidentStatus;
  impact?: IncidentImpact;
  message: string;
}

/**
 * Platform incidents (status page) — create / update / resolve. Like `SystemSettingsService.put()`, the SERVICE writes
 * the hash-chained audit row inside the same transaction (a constraint trigger refuses to commit an incident change
 * without it), the actor must be a real active admin and the reason a written one. No other module writes this table.
 */
@Injectable()
export class PlatformIncidentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async actor(tx: Tx, a: Actor) {
    if (typeof a.adminId !== 'string' || !UUID.test(a.adminId)) {
      throw new AppError('BAD_REQUEST', 'An incident change needs the id of the admin who makes it');
    }
    if (typeof a.reason !== 'string' || a.reason.trim().length < SETTING_REASON_MIN) {
      throw new AppError(
        'BAD_REQUEST',
        `An incident change needs a written reason (min. ${SETTING_REASON_MIN} characters)`,
      );
    }
    const admin = await tx.adminUser.findUnique({
      where: { id: a.adminId },
      select: { id: true, name: true, status: true },
    });
    if (!admin || admin.status !== 'active') {
      throw new AppError('FORBIDDEN', 'Incidents can only be changed by an active admin', {
        reason: 'not_an_active_admin',
      });
    }
    return admin;
  }

  private cleanComponents(components: string[]): string[] {
    const allowed = new Set<string>(COMPONENT_KEYS);
    const out = [...new Set(components)];
    const bad = out.find((c) => !allowed.has(c));
    if (bad) throw new AppError('VALIDATION_FAILED', `Unknown status component "${bad}"`);
    return out;
  }

  async create(input: CreateIncidentInput, outerTx?: Tx): Promise<PlatformIncident> {
    const run = async (tx: Tx) => {
      const admin = await this.actor(tx, input);
      const now = new Date();
      const startedAt = input.startedAt ?? now;
      const updates: IncidentUpdate[] = [
        { at: now.toISOString(), status: input.status, message: input.message.trim() },
      ];
      const row = await tx.platformIncident.create({
        data: {
          title: input.title.trim(),
          summary: input.summary.trim(),
          status: input.status,
          impact: input.impact,
          components: this.cleanComponents(input.components),
          updates: updates as unknown as Prisma.InputJsonArray,
          startedAt,
          createdBy: admin.id,
          isDemo: input.isDemo ?? false,
        },
      });
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: INCIDENT_AUDIT_ACTIONS.created,
          targetType: INCIDENT_AUDIT_TARGET,
          targetId: row.id,
          reason: input.reason.trim(),
          ip: input.meta?.ip ?? null,
          userAgent: input.meta?.userAgent ?? null,
          requestId: input.meta?.requestId ?? null,
          metadata: {
            reference: `INC-${row.number}`,
            status: row.status,
            impact: row.impact,
            components: row.components,
          },
        },
        tx,
      );
      return row;
    };
    return outerTx ? run(outerTx) : this.prisma.tx(run);
  }

  /** Add a timeline update (and optionally move the status / impact). `status: 'resolved'` resolves the incident. */
  async update(id: string, input: UpdateIncidentInput, outerTx?: Tx): Promise<PlatformIncident> {
    const run = async (tx: Tx) => {
      const admin = await this.actor(tx, input);
      await tx.$executeRaw`SELECT 1 FROM "platform_incidents" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const current = await tx.platformIncident.findUnique({ where: { id } });
      if (!current) throw notFound('Incident');
      if (current.status === 'resolved') {
        throw new AppError('CONFLICT', 'This incident is already resolved', { reference: `INC-${current.number}` });
      }
      const now = new Date();
      const prior = Array.isArray(current.updates) ? (current.updates as unknown as IncidentUpdate[]) : [];
      const updates: IncidentUpdate[] = [
        ...prior,
        { at: now.toISOString(), status: input.status, message: input.message.trim() },
      ];
      const resolving = input.status === 'resolved';
      const row = await tx.platformIncident.update({
        where: { id },
        data: {
          status: input.status,
          ...(input.impact ? { impact: input.impact } : {}),
          updates: updates as unknown as Prisma.InputJsonArray,
          ...(resolving ? { resolvedAt: now } : {}),
        },
      });
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: resolving ? INCIDENT_AUDIT_ACTIONS.resolved : INCIDENT_AUDIT_ACTIONS.updated,
          targetType: INCIDENT_AUDIT_TARGET,
          targetId: row.id,
          reason: input.reason.trim(),
          ip: input.meta?.ip ?? null,
          userAgent: input.meta?.userAgent ?? null,
          requestId: input.meta?.requestId ?? null,
          metadata: {
            reference: `INC-${row.number}`,
            from: { status: current.status, impact: current.impact },
            to: { status: row.status, impact: row.impact },
          },
        },
        tx,
      );
      return row;
    };
    return outerTx ? run(outerTx) : this.prisma.tx(run);
  }

  resolve(id: string, input: Omit<UpdateIncidentInput, 'status'>, outerTx?: Tx) {
    return this.update(id, { ...input, status: 'resolved' }, outerTx);
  }

  /** Read side for the admin console (the public status page reads through `PublicStatusService`). */
  async list(): Promise<PlatformIncident[]> {
    const since = new Date(Date.now() - 30 * 86_400_000);
    return this.prisma.platformIncident.findMany({
      where: { OR: [{ status: { not: 'resolved' } }, { resolvedAt: { gte: since } }] },
      orderBy: { startedAt: 'desc' },
      take: 60,
    });
  }
}
