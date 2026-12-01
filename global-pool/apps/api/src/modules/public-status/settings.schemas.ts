import { z } from 'zod';

import { COMPONENT_KEYS, MAINTENANCE_SCOPES } from './status.types';

/**
 * Operational settings read by the public status endpoint (table `system_settings`). Each value is validated on read:
 * a stored value that no longer matches its schema is ignored (and reported as `invalid`), never half-trusted.
 */
export const SETTING_KEYS = {
  /** `MaintenanceSetting` — maintenance mode flag + banner copy + real window. */
  maintenance: 'status.maintenance',
  /** `NoticesSetting` — scheduled maintenance announcements and info notices (real, server-defined windows). */
  notices: 'status.notices',
  /** `ComponentsSetting` — operator-reported state of components the API cannot measure itself (the web app). */
  components: 'status.components',
} as const;
export type SettingKey = (typeof SETTING_KEYS)[keyof typeof SETTING_KEYS];

const isoDate = z.iso.datetime({ offset: true });

export const maintenanceSettingSchema = z.object({
  active: z.boolean(),
  title: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(600),
  startsAt: isoDate.nullable().default(null),
  endsAt: isoDate.nullable().default(null),
  affects: z.array(z.enum(MAINTENANCE_SCOPES)).max(MAINTENANCE_SCOPES.length).default([]),
});
export type MaintenanceSetting = z.infer<typeof maintenanceSettingSchema>;

export const noticeSchema = z.object({
  id: z.string().trim().min(1).max(64),
  kind: z.enum(['scheduled_maintenance', 'info']),
  title: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(600),
  startsAt: isoDate.nullable().default(null),
  endsAt: isoDate.nullable().default(null),
  /** First moment the notice may be shown; default for scheduled maintenance: 72 h before it starts. */
  showFrom: isoDate.nullable().default(null),
  components: z.array(z.enum(COMPONENT_KEYS)).max(COMPONENT_KEYS.length).default([]),
});
export type Notice = z.infer<typeof noticeSchema>;

export const noticesSettingSchema = z.object({ notices: z.array(noticeSchema).max(20) });
export type NoticesSetting = z.infer<typeof noticesSettingSchema>;

export const componentsSettingSchema = z.object({
  web: z
    .object({
      status: z.enum(['operational', 'degraded', 'maintenance', 'outage']),
      note: z.string().trim().max(240).nullable().default(null),
    })
    .optional(),
});
export type ComponentsSetting = z.infer<typeof componentsSettingSchema>;

export const SETTING_SCHEMAS = {
  [SETTING_KEYS.maintenance]: maintenanceSettingSchema,
  [SETTING_KEYS.notices]: noticesSettingSchema,
  [SETTING_KEYS.components]: componentsSettingSchema,
} as const satisfies Record<SettingKey, z.ZodType>;

export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTING_SCHEMAS)[K]>;
