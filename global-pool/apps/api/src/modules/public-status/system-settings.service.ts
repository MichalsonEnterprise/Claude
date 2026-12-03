import { Injectable, Logger } from '@nestjs/common';

import { AppError } from '../../common/errors';
import type { RequestMeta } from '../../common/request';
import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SETTING_SCHEMAS, type SettingKey, type SettingValue } from './settings.schemas';

export interface SettingRecord<K extends SettingKey> {
  key: K;
  value: SettingValue<K>;
  version: number;
  updatedBy: string | null;
  updatedAt: Date;
}

/** Audit action written by `put()` — the Postgres constraint trigger looks for exactly this row in the same transaction. */
export const SETTING_AUDIT_ACTION = 'system.setting.updated';
export const SETTING_AUDIT_TARGET = 'system_setting';

/** Minimum length of the written reason (the same floor as every admin action, `adminReasonSchema`). */
export const SETTING_REASON_MIN = 5;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PutSettingInput<K extends SettingKey> {
  key: K;
  value: SettingValue<K>;
  /** The id of a real, ACTIVE admin (`admin_users.id`). Free text and system labels are refused. */
  updatedBy: string;
  /** Why (stored in the audit row). Required, at least `SETTING_REASON_MIN` characters. */
  reason: string;
  /** Compare-and-set: the version the caller saw (`null` = the setting must not exist yet). */
  expectedVersion: number | null;
  /** Request metadata for the audit row (ip, user agent, request id). */
  meta?: Partial<RequestMeta>;
  /** Extra facts for the audit row, e.g. the four-eyes approval that authorised this write (stored under `context`). */
  context?: Record<string, unknown>;
}

/**
 * `system_settings` access. The READ side serves the public status endpoint. The WRITE side (`put`) is the ONLY way
 * a setting changes, and its audit is unskippable (round-2 finding privacy#3):
 *
 *  - the SERVICE writes the hash-chained audit row itself, in the same transaction as the setting — a caller cannot
 *    pass a no-op hook (there is no hook any more; a stray `audit` property is ignored);
 *  - `updatedBy` must be a real, active admin id and `reason` a real written reason — no free text;
 *  - a deferred constraint trigger in Postgres (`system_settings_require_audit`) refuses to COMMIT any row that
 *    changed without a matching audit row of the same transaction, so even raw SQL or another service cannot
 *    change a setting silently.
 *
 * Pass `outerTx` to make the write part of a bigger transaction (the four-eyes decision) — the audit row then lives
 * in that same transaction. NOTHING exposes `put` over HTTP except the admin-system module (RBAC + reason + MFA, and
 * a second admin for maintenance mode); no code path lets a setting change a draw, a result or a balance.
 */
@Injectable()
export class SystemSettingsService {
  private readonly logger = new Logger(SystemSettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The validated setting, or `null` when it does not exist or no longer matches its schema. */
  async get<K extends SettingKey>(key: K): Promise<SettingRecord<K> | null> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key } });
    if (!row) return null;
    const parsed = SETTING_SCHEMAS[key].safeParse(row.value);
    if (!parsed.success) {
      this.logger.warn(`system_settings "${key}" v${row.version} ignored: value does not match its schema`);
      return null;
    }
    return {
      key,
      value: parsed.data as SettingValue<K>,
      version: row.version,
      updatedBy: row.updatedBy,
      updatedAt: row.updatedAt,
    };
  }

  async put<K extends SettingKey>(
    input: PutSettingInput<K>,
    outerTx?: Tx,
  ): Promise<SettingRecord<K>> {
    const { key, updatedBy, reason, expectedVersion } = input;
    if (typeof updatedBy !== 'string' || !UUID.test(updatedBy)) {
      throw new AppError('BAD_REQUEST', 'A setting change needs the id of the admin who makes it');
    }
    if (typeof reason !== 'string' || reason.trim().length < SETTING_REASON_MIN) {
      throw new AppError(
        'BAD_REQUEST',
        `A setting change needs a written reason (min. ${SETTING_REASON_MIN} characters)`,
      );
    }
    const value = SETTING_SCHEMAS[key].parse(input.value) as SettingValue<K>;
    const run = async (tx: Tx): Promise<SettingRecord<K>> => {
      const admin = await tx.adminUser.findUnique({
        where: { id: updatedBy },
        select: { id: true, name: true, status: true },
      });
      if (!admin || admin.status !== 'active') {
        throw new AppError('FORBIDDEN', 'Settings can only be changed by an active admin', {
          reason: 'not_an_active_admin',
        });
      }
      // Row lock so two writers with the same expected version cannot both win.
      await tx.$executeRaw`SELECT 1 FROM "system_settings" WHERE "key" = ${key} FOR UPDATE`;
      const current = await tx.systemSetting.findUnique({ where: { key } });
      const currentVersion = current?.version ?? null;
      if (currentVersion !== expectedVersion) {
        throw new AppError('CONFLICT', 'The setting changed since you loaded it — reload and retry', {
          key,
          expectedVersion,
          currentVersion,
        });
      }
      const version = (currentVersion ?? 0) + 1;
      const row = current
        ? await tx.systemSetting.update({
            where: { key },
            data: { value, version, updatedBy },
          })
        : await tx.systemSetting.create({ data: { key, value, version, updatedBy } });
      await this.audit.record(
        {
          actorType: 'admin',
          actorId: admin.id,
          actorLabel: admin.name,
          action: SETTING_AUDIT_ACTION,
          targetType: SETTING_AUDIT_TARGET,
          targetId: key,
          reason: reason.trim(),
          ip: input.meta?.ip ?? null,
          userAgent: input.meta?.userAgent ?? null,
          requestId: input.meta?.requestId ?? null,
          metadata: {
            key,
            version,
            before: current ? { value: current.value, version: current.version } : null,
            after: { value, version },
            ...(input.context ? { context: input.context } : {}),
          },
        },
        tx,
      );
      return { key, value, version: row.version, updatedBy: row.updatedBy, updatedAt: row.updatedAt };
    };
    return outerTx ? run(outerTx) : this.prisma.tx(run);
  }
}
