import { Injectable, Logger } from '@nestjs/common';

import { AppError } from '../../common/errors';
import { PrismaService, type Tx } from '../../infra/prisma/prisma.service';
import { SETTING_SCHEMAS, type SettingKey, type SettingValue } from './settings.schemas';

export interface SettingRecord<K extends SettingKey> {
  key: K;
  value: SettingValue<K>;
  version: number;
  updatedBy: string | null;
  updatedAt: Date;
}

/** What an audit hook receives (inside the write transaction). */
export interface SettingChange<K extends SettingKey = SettingKey> {
  key: K;
  before: { value: unknown; version: number } | null;
  after: { value: SettingValue<K>; version: number };
  updatedBy: string;
  reason: string;
}

/**
 * The admin module's hash-chained audit write — runs INSIDE the same transaction as the setting write, so a setting
 * can never change without its audit row (and a failing audit row rolls the change back).
 * e.g. `(tx, c) => audit.record({ actorType: 'admin', actorId: c.updatedBy, action: 'system.setting.updated',
 * targetType: 'system_setting', targetId: c.key, reason: c.reason, metadata: { before, after } }, tx)`.
 */
export type SettingAuditHook<K extends SettingKey = SettingKey> = (
  tx: Tx,
  change: SettingChange<K>,
) => Promise<void>;

export interface PutSettingInput<K extends SettingKey> {
  key: K;
  value: SettingValue<K>;
  /** Admin user id (or a system label). Required — settings never change anonymously. */
  updatedBy: string;
  /** Why (shown in the audit log). Required. */
  reason: string;
  /** Compare-and-set: the version the caller saw (`null` = the setting must not exist yet). */
  expectedVersion: number | null;
  /** Required audit hook (see `SettingAuditHook`). */
  audit: SettingAuditHook<K>;
}

/**
 * `system_settings` access. READ side is used by the public status endpoint. The WRITE side (`put`) exists so the
 * admin write path (built later by the compliance / system admin work, behind RBAC + reason + MFA + audit) has a
 * safe primitive: optimistic `version` compare-and-set, schema validation of the value and a mandatory audit hook in
 * the same transaction. NOTHING in this build exposes `put` over HTTP.
 */
@Injectable()
export class SystemSettingsService {
  private readonly logger = new Logger(SystemSettingsService.name);

  constructor(private readonly prisma: PrismaService) {}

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

  async put<K extends SettingKey>(input: PutSettingInput<K>): Promise<SettingRecord<K>> {
    const { key, updatedBy, reason, expectedVersion, audit } = input;
    if (typeof audit !== 'function') {
      throw new AppError('INTERNAL_ERROR', 'A setting cannot be written without an audit hook');
    }
    if (!updatedBy.trim() || !reason.trim()) {
      throw new AppError('BAD_REQUEST', 'A setting change needs the actor and a reason');
    }
    const value = SETTING_SCHEMAS[key].parse(input.value) as SettingValue<K>;
    return this.prisma.tx(async (tx) => {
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
      await audit(tx, {
        key,
        before: current ? { value: current.value, version: current.version } : null,
        after: { value, version },
        updatedBy,
        reason,
      });
      return { key, value, version: row.version, updatedBy: row.updatedBy, updatedAt: row.updatedAt };
    });
  }
}
