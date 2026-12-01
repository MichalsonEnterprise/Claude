import type { SubNavItem } from '@/components/admin-b/primitives';

export interface SystemNavItem extends SubNavItem {
  /** Any of these permissions opens the page (the API enforces them again). */
  anyOf: readonly string[];
}

/** System section tabs (the Figma System tab row): the admin-a pages plus API settings, Security and Configuration. */
export const SYSTEM_NAV: SystemNavItem[] = [
  { href: '/admin/roles', label: 'Admin roles', anyOf: ['system.read'] },
  { href: '/admin/permissions', label: 'Permissions', anyOf: ['system.read'] },
  { href: '/admin/audit', label: 'Audit logs', anyOf: ['audit.read'] },
  { href: '/admin/system/api-settings', label: 'API settings', anyOf: ['system.read', 'system.config.manage'] },
  { href: '/admin/system/security', label: 'Security', anyOf: ['system.read', 'audit.read'] },
  { href: '/admin/system/config', label: 'System configuration', anyOf: ['system.read', 'system.config.manage'] },
];

/** The tabs a role can open (the rest are hidden, not shown as dead links). */
export function visibleSystemNav(can: (permissions: readonly string[]) => boolean): SystemNavItem[] {
  return SYSTEM_NAV.filter((i) => can(i.anyOf));
}
