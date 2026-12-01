import { ADMIN_NAV } from '@/components/admin-a/nav-config';

import type { SubNavItem } from './primitives';

/** Finance module (ADM-F1…F8; F9 export is a modal on these pages). */
export const FINANCE_NAV: SubNavItem[] = [
  { href: '/admin/finance/deposits', label: 'Deposits' },
  { href: '/admin/finance/withdrawals', label: 'Withdrawals', prefix: true },
  { href: '/admin/finance/fees', label: 'Platform fees' },
  { href: '/admin/finance/pool-accounting', label: 'Pool accounting' },
  { href: '/admin/finance/ledger', label: 'Ledger' },
  { href: '/admin/finance/reconciliation', label: 'Reconciliation' },
  { href: '/admin/finance/refunds', label: 'Refunds' },
  { href: '/admin/finance/reports', label: 'Reports' },
];

/** Global Pool management (ADM-P1…P10). */
export const POOL_NAV: SubNavItem[] = [
  { href: '/admin/pool', label: 'Overview' },
  { href: '/admin/pool/balance', label: 'Balance' },
  { href: '/admin/pool/active', label: 'Active round' },
  { href: '/admin/pool/rounds', label: 'History' },
  { href: '/admin/pool/participants', label: 'Participants' },
  { href: '/admin/pool/prizes', label: 'Prizes' },
  { href: '/admin/pool/vrf', label: 'VRF' },
  { href: '/admin/pool/settlement', label: 'Settlement' },
  { href: '/admin/pool/refunds', label: 'Refunds' },
  { href: '/admin/pool/policy', label: 'Policy & breaker' },
];

/**
 * Compliance (ADM-C1 KYC … ADM-C7 RG reports). The tab row is the sidebar group's children (admin-a `ADMIN_NAV`), so the
 * permission list of every tab — and the order — has ONE source; the row shows only the tabs a role can open
 * (`permittedNav`), like the System row (truth#23).
 */
const COMPLIANCE_GROUP = ADMIN_NAV.find((g) => g.key === 'compliance');
export const COMPLIANCE_NAV: PermissionedNavItem[] = (COMPLIANCE_GROUP?.children ?? []).map((c) => ({
  href: c.href,
  label: c.label,
  anyOf: c.anyOf,
  ...(c.allOf ? { allOf: c.allOf } : {}),
  // the KYC queue has detail pages under it (/admin/compliance/kyc/<id>)
  ...(c.href === '/admin/compliance/kyc' ? { prefix: true } : {}),
}));

/** A tab / link with the permissions that open it (the API enforces them again — this only hides dead links). */
export interface PermissionedNavItem extends SubNavItem {
  anyOf: readonly string[];
  /** Also required (every one), for a page whose API route needs several permissions at once. */
  allOf?: readonly string[];
}

/** The items a role can open (`permissions` = the role's live permission keys). */
export function permittedNav<T extends { anyOf: readonly string[]; allOf?: readonly string[] }>(
  items: readonly T[],
  permissions: readonly string[],
): T[] {
  return items.filter(
    (i) =>
      i.anyOf.some((p) => permissions.includes(p)) &&
      (i.allOf ?? []).every((p) => permissions.includes(p)),
  );
}

/** Where a section index (`/admin/compliance`, `/admin/system`) should land: its FIRST item the role can open, or null. */
export function firstPermittedHref(
  items: readonly PermissionedNavItem[],
  permissions: readonly string[],
): string | null {
  return permittedNav(items, permissions)[0]?.href ?? null;
}
