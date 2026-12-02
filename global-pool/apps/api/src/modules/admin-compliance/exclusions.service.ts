import { Injectable } from '@nestjs/common';
import type { Prisma, RgSelfExclusion } from '@prisma/client';
import type {
  AdminExclusionsQuery,
  ExclusionRow,
  ExclusionsResponse,
  RgExportInput,
  RgExportResult,
} from '@gp/shared/schemas';

import { AppError } from '../../common/errors';
import type { AuthAdmin, RequestMeta } from '../../common/request';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { sha256Hex, toCsv } from '../admin-ops/csv';
import { AuditService } from '../audit/audit.service';
import {
  durationLabel,
  exclusionStatus,
  exclusionViewWhere,
  isBreak,
} from './rg-logic';

const EXPORT_ROW_LIMIT = 50_000;
/** Source of every record in this build: the player's own request (there is no register import). */
export const EXCLUSION_SOURCE = 'Player request';

export const ADMIN_RULES = {
  can: [
    'View self-exclusions and cooling-off breaks',
    'Export them for the regulator (watermarked CSV, audited)',
    'See reinstatement requests the player started themselves',
  ],
  cannot: [
    'End, shorten or pause an exclusion or a cooling-off break',
    'Edit start or end dates, or delete a record',
    'Reopen an account — only the player can, after the end date, a 24-hour cool-down and deposit + loss limits',
    'Send bonuses, promotions or win-back messages to an excluded player',
  ],
};

/** Export permission: regulator-facing exports are audited reads for roles that hold both (Compliance, auditors, Super Admin). */
export function canExportRg(admin: AuthAdmin): boolean {
  return admin.permissions.includes('rg.read') && admin.permissions.includes('audit.read');
}

/**
 * ADM-C6 — self-exclusion and cooling-off: READ and EXPORT only. No admin can end, shorten, pause or edit one; there
 * is no endpoint for it (those paths answer 404, covered by e2e). The only way an excluded account reopens is the
 * player's own flow in the RG module, after the lock period.
 */
@Injectable()
export class ExclusionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * `canSeeHandle`: the @handle names a person and is shown only to a holder of `users.pii.read` (verify4 security#6). Everybody else
   * who may read the register (Compliance, the Read-only auditor, Support …) sees the platform GP- id only (an internal identifier that is linkable to the person through the user record, NOT anonymised data); the handle is `null`.
   */
  private row(
    r: RgSelfExclusion & { user: { publicId: string; handle: string | null } },
    now: Date,
    canSeeHandle: boolean,
  ): ExclusionRow {
    const st = exclusionStatus(r, now);
    return {
      id: r.id,
      player: { publicId: r.user.publicId, handle: canSeeHandle ? r.user.handle : null },
      kind: isBreak(r.duration) ? 'cooling_off' : 'self_exclusion',
      duration: r.duration,
      durationLabel: durationLabel(r.duration),
      startsAt: r.startsAt.toISOString(),
      endsAt: r.endsAt?.toISOString() ?? null,
      source: EXCLUSION_SOURCE,
      status: st.status,
      statusLabel: st.label,
      reopenRequestedAt: r.reopenRequestedAt?.toISOString() ?? null,
      reopenAvailableAt: st.reopenAvailableAt?.toISOString() ?? null,
    };
  }

  /**
   * Search the register. By the GP- id (an internal, linkable identifier, not anonymised) for everybody; by @handle (substring) ONLY with `users.pii.read`: otherwise a reader
   * could learn whether a NAMED person is self-excluded by typing the name (verify4 security#6). Without the right a handle search
   * simply finds nothing — the same answer as for a name that is not in the register.
   */
  private searchWhere(q: string | undefined, canSearchHandle: boolean): Prisma.RgSelfExclusionWhereInput {
    const v = q?.trim().replace(/^@/, '');
    if (!v) return {};
    const byId = { publicId: { equals: v.toUpperCase() } };
    return { user: canSearchHandle ? { OR: [{ handle: { contains: v.toLowerCase() } }, byId] } : byId };
  }

  async list(admin: AuthAdmin, query: AdminExclusionsQuery, now = new Date()): Promise<ExclusionsResponse> {
    const canSeeHandle = admin.permissions.includes('users.pii.read');
    const where: Prisma.RgSelfExclusionWhereInput = {
      AND: [exclusionViewWhere(query.view, now), this.searchWhere(query.q, canSeeHandle)],
    };
    const [rows, total, active, ending, reinstatement, ended] = await Promise.all([
      this.prisma.rgSelfExclusion.findMany({
        where,
        orderBy: [{ startsAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { user: { select: { publicId: true, handle: true } } },
      }),
      this.prisma.rgSelfExclusion.count({ where }),
      this.prisma.rgSelfExclusion.findMany({
        where: exclusionViewWhere('active', now),
        select: { userId: true, duration: true, endsAt: true },
        take: EXPORT_ROW_LIMIT,
      }),
      this.prisma.rgSelfExclusion.count({ where: exclusionViewWhere('ending', now) }),
      this.prisma.rgSelfExclusion.count({ where: exclusionViewWhere('reinstatement', now) }),
      this.prisma.rgSelfExclusion.count({ where: exclusionViewWhere('ended', now) }),
    ]);
    // one count per player and kind (a player with two overlapping records counts once)
    const seen = { se: new Set<string>(), co: new Set<string>() };
    const selfExclusionByDuration: Record<string, number> = {};
    const coolingOffByDuration: Record<string, number> = {};
    for (const a of active) {
      if (isBreak(a.duration)) {
        if (a.endsAt && a.endsAt > now && !seen.co.has(`${a.userId}:${a.duration}`)) {
          seen.co.add(`${a.userId}:${a.duration}`);
          coolingOffByDuration[a.duration] = (coolingOffByDuration[a.duration] ?? 0) + 1;
        }
      } else if (!seen.se.has(`${a.userId}:${a.duration}`)) {
        seen.se.add(`${a.userId}:${a.duration}`);
        selfExclusionByDuration[a.duration] = (selfExclusionByDuration[a.duration] ?? 0) + 1;
      }
    }
    const playersWith = (s: Set<string>) => new Set([...s].map((k) => k.split(':')[0])).size;
    return {
      generatedAt: now.toISOString(),
      kpis: {
        activeSelfExclusions: playersWith(seen.se),
        selfExclusionByDuration,
        activeCoolingOff: playersWith(seen.co),
        coolingOffByDuration,
        reinstatementRequests: reinstatement,
        endingIn7d: ending,
      },
      counts: { active: active.length, ending, reinstatement, ended },
      items: rows.map((r) => this.row(r, now, canSeeHandle)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      adminRules: ADMIN_RULES,
      sourceNote:
        'Every record here was created by the player in the app. This build has no national self-exclusion register import, so nothing is shown as coming from one.',
      controls: {
        canExport: canExportRg(admin),
        canSeePersonalData: canSeeHandle,
      },
    };
  }

  /**
   * Regulator export (CSV): who (internal GP- id, linkable to the person; the @handle only with `users.pii.read` and an explicit flag),
   * what, when, status. Never names, emails or birth dates. Reason required, watermarked, SHA-256, audited.
   */
  async export(admin: AuthAdmin, input: RgExportInput, meta: RequestMeta, now = new Date()): Promise<RgExportResult> {
    if (!canExportRg(admin))
      throw new AppError('FORBIDDEN', 'Regulator exports need rg.read and audit.read', {
        missingPermissions: ['rg.read', 'audit.read'].filter((p) => !admin.permissions.includes(p)),
      });
    if (input.includePersonalData && !admin.permissions.includes('users.pii.read'))
      throw new AppError('FORBIDDEN', 'Including @handles needs the users.pii.read permission', {
        missingPermissions: ['users.pii.read'],
        field: 'includePersonalData',
      });
    const view = input.view ?? 'active';
    const where = exclusionViewWhere(view, now);
    const count = await this.prisma.rgSelfExclusion.count({ where });
    if (count > EXPORT_ROW_LIMIT)
      throw new AppError('BAD_REQUEST', `This export has ${count} rows — the limit is ${EXPORT_ROW_LIMIT}.`, {
        reason: 'export_too_large',
      });
    const rows = await this.prisma.rgSelfExclusion.findMany({
      where,
      orderBy: [{ startsAt: 'asc' }],
      include: { user: { select: { publicId: true, handle: true } } },
    });
    const pii = input.includePersonalData;
    const header = [
      'player_ref',
      ...(pii ? ['handle'] : []),
      'kind',
      'duration',
      'started_at_utc',
      'ends_at_utc',
      'status',
      'source',
    ];
    const data = rows.map((r) => {
      const x = this.row(r, now, pii);
      return [
        r.user.publicId,
        ...(pii ? [r.user.handle ? `@${r.user.handle}` : ''] : []),
        x.kind,
        r.duration,
        r.startsAt.toISOString(),
        r.endsAt?.toISOString() ?? 'permanent',
        x.status,
        x.source,
      ];
    });
    const watermark = `# GLOBAL POOL (DEMO / testnet) · self-exclusions (${view}) · exported by ${admin.name} · ${now.toISOString()} · handles ${pii ? 'included' : 'not included'}`;
    const csv = `${watermark}\r\n${toCsv(header, data)}`;
    const sha256 = sha256Hex(csv);
    const entry = await this.audit.record({
      actorType: 'admin',
      actorId: admin.id,
      actorLabel: admin.name,
      action: 'compliance.rg_exported',
      targetType: 'report',
      targetId: 'self_exclusions',
      reason: input.reason,
      ip: meta.ip,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
      metadata: { dataset: 'self_exclusions', view, rows: data.length, includePersonalData: pii, sha256 },
    });
    return {
      fileName: `globalpool-self-exclusions-${view}-${now.toISOString().slice(0, 10)}.csv`,
      dataset: 'self_exclusions',
      rows: data.length,
      bytes: Buffer.byteLength(csv, 'utf8'),
      sha256,
      includePersonalData: pii,
      generatedAt: now.toISOString(),
      auditSeq: entry.seq,
      contentType: 'text/csv; charset=utf-8',
      csv,
    };
  }
}
