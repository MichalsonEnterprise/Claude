/**
 * Admin sidebar (Nav/Admin Sidebar) — the 10 groups of the brief, in order. Access is derived from the signed-in
 * admin's live permissions (RBAC from the API); groups without access show the lock ("No access") state and lead to
 * the no-permission page instead of the module. The API enforces every permission again — this is only a hint.
 *
 * Other admin modules (admin-b: Finance, Global Pool, Compliance, Blockchain, Games …) add their child pages here
 * additively — keep `href` values under /admin and pages under app/admin/(console)/.
 */
import type { Permission } from '@gp/shared/enums';
import {
  BadgePercent,
  Blocks,
  Coins,
  Gamepad2,
  LayoutDashboard,
  Megaphone,
  Settings,
  ShieldCheck,
  Users,
  Waves,
  type LucideIcon,
} from 'lucide-react';

export interface AdminNavChild {
  label: string;
  href: string;
  /** Any of these permissions grants the page. */
  anyOf: readonly Permission[];
  /**
   * ALSO needed (every one of them), on top of `anyOf` — for a page whose API route requires several permissions at
   * once (Self-exclusion register: `rg.read` AND `aml.read`). Absent for every other page.
   */
  allOf?: readonly Permission[];
  /** Live count key shown as a badge (from the topbar/sidebar data). */
  countKey?: 'approvals' | 'alerts' | 'kycPending' | 'amlOpen' | 'underReview';
}

export interface AdminNavGroup {
  key: string;
  label: string;
  icon: LucideIcon;
  href: string;
  anyOf: readonly Permission[];
  countKey?: AdminNavChild['countKey'];
  children?: AdminNavChild[];
  /** Built by admin-a in this batch (other groups are owned by other modules). */
  owner?: 'admin-a' | 'admin-b';
  /**
   * Module not in this build yet: the sidebar shows it as "Soon" (never as an open, clickable module) and the command
   * palette leaves it out — its URL only reaches the honest "not in this build" state (Q13).
   */
  planned?: true;
}

export const ADMIN_NAV: readonly AdminNavGroup[] = [
  {
    key: 'overview',
    label: 'Overview',
    icon: LayoutDashboard,
    href: '/admin',
    anyOf: ['dashboard.read'],
    owner: 'admin-a',
    children: [
      { label: 'Dashboard', href: '/admin', anyOf: ['dashboard.read'] },
      {
        label: 'Approvals',
        href: '/admin/approvals',
        anyOf: ['dashboard.read'],
        countKey: 'approvals',
      },
      { label: 'Alerts', href: '/admin/alerts', anyOf: ['dashboard.read'], countKey: 'alerts' },
    ],
  },
  {
    key: 'users',
    label: 'User Management',
    icon: Users,
    href: '/admin/users',
    anyOf: ['users.read'],
    owner: 'admin-a',
    children: [{ label: 'Users', href: '/admin/users', anyOf: ['users.read'] }],
  },
  {
    key: 'finance',
    label: 'Finance',
    icon: Coins,
    href: '/admin/finance',
    anyOf: ['ledger.read', 'deposits.read', 'withdrawals.read'],
    owner: 'admin-b',
    // admin-b (ADM-F1…F8; F9 Export CSV is a modal on these pages)
    children: [
      { label: 'Deposits', href: '/admin/finance/deposits', anyOf: ['deposits.read'] },
      {
        label: 'Withdrawals',
        href: '/admin/finance/withdrawals',
        anyOf: ['withdrawals.read'],
        countKey: 'underReview',
      },
      { label: 'Platform fees', href: '/admin/finance/fees', anyOf: ['ledger.read'] },
      { label: 'Pool accounting', href: '/admin/finance/pool-accounting', anyOf: ['ledger.read'] },
      { label: 'Ledger', href: '/admin/finance/ledger', anyOf: ['ledger.read'] },
      {
        label: 'Reconciliation',
        href: '/admin/finance/reconciliation',
        anyOf: ['reconciliation.read'],
      },
      { label: 'Refunds', href: '/admin/finance/refunds', anyOf: ['ledger.read'] },
      { label: 'Reports', href: '/admin/finance/reports', anyOf: ['ledger.read'] },
    ],
  },
  {
    key: 'games',
    label: 'Game Management',
    icon: Gamepad2,
    href: '/admin/games',
    anyOf: ['games.read'],
    // adm-games (ADM-G1…G7); the same sections as the page tabs (components/admin/games/nav.ts)
    children: [
      { label: 'Games list', href: '/admin/games', anyOf: ['games.read'] },
      { label: 'Configuration', href: '/admin/games/config', anyOf: ['games.read'] },
      { label: 'Game status', href: '/admin/games/status', anyOf: ['games.read'] },
      { label: 'Statistics', href: '/admin/games/stats', anyOf: ['games.read'] },
      { label: 'Round management', href: '/admin/games/rounds', anyOf: ['games.read'] },
      { label: 'Game history', href: '/admin/games/history', anyOf: ['games.read'] },
      { label: 'Provably fair logs', href: '/admin/games/pf-logs', anyOf: ['games.read'] },
    ],
  },
  {
    key: 'pool',
    label: 'Global Pool Management',
    icon: Waves,
    href: '/admin/pool',
    anyOf: ['rounds.read'],
    owner: 'admin-b',
    // admin-b (ADM-P1…P10)
    children: [
      { label: 'Overview', href: '/admin/pool', anyOf: ['rounds.read'] },
      { label: 'Pool balance', href: '/admin/pool/balance', anyOf: ['rounds.read'] },
      { label: 'Active round', href: '/admin/pool/active', anyOf: ['rounds.read'] },
      { label: 'Historical rounds', href: '/admin/pool/rounds', anyOf: ['rounds.read'] },
      { label: 'Participants', href: '/admin/pool/participants', anyOf: ['rounds.read'] },
      { label: 'Prize distribution', href: '/admin/pool/prizes', anyOf: ['rounds.read'] },
      { label: 'VRF status', href: '/admin/pool/vrf', anyOf: ['rounds.read'] },
      { label: 'Settlement', href: '/admin/pool/settlement', anyOf: ['rounds.read'] },
      { label: 'Refunds', href: '/admin/pool/refunds', anyOf: ['rounds.read'] },
      { label: 'Policy & breaker', href: '/admin/pool/policy', anyOf: ['rounds.read'] },
    ],
  },
  {
    key: 'blockchain',
    label: 'Blockchain Management',
    icon: Blocks,
    href: '/admin/blockchain',
    anyOf: ['system.read', 'deposits.read'],
    // adm-chain (ADM-B1…B8)
    children: [
      { label: 'Supported networks', href: '/admin/blockchain/networks', anyOf: ['system.read', 'deposits.read'] },
      { label: 'Smart contracts', href: '/admin/blockchain/contracts', anyOf: ['system.read', 'deposits.read'] },
      { label: 'Contract addresses', href: '/admin/blockchain/addresses', anyOf: ['system.read', 'deposits.read'] },
      { label: 'Transaction monitoring', href: '/admin/blockchain/transactions', anyOf: ['system.read', 'deposits.read'] },
      { label: 'Blockchain events', href: '/admin/blockchain/events', anyOf: ['system.read', 'deposits.read'] },
      { label: 'Network health', href: '/admin/blockchain/health', anyOf: ['system.read', 'deposits.read'] },
      { label: 'Failed transactions', href: '/admin/blockchain/failed', anyOf: ['system.read', 'deposits.read'] },
      { label: 'Gas statistics', href: '/admin/blockchain/gas', anyOf: ['system.read', 'deposits.read'] },
    ],
  },
  {
    key: 'compliance',
    label: 'Compliance',
    icon: ShieldCheck,
    href: '/admin/compliance',
    anyOf: ['kyc.read', 'aml.read', 'rg.read'],
    countKey: 'kycPending',
    owner: 'admin-b',
    // admin-b (ADM-C1, ADM-C2)
    children: [
      {
        label: 'KYC queue',
        href: '/admin/compliance/kyc',
        anyOf: ['kyc.read'],
        countKey: 'kycPending',
      },
      {
        label: 'AML alerts',
        href: '/admin/compliance/aml',
        anyOf: ['aml.read'],
        countKey: 'amlOpen',
      },
      // adm-compliance (ADM-C3…C7)
      { label: 'Suspicious transactions', href: '/admin/compliance/cases', anyOf: ['aml.read'] },
      { label: 'Sanctions screening', href: '/admin/compliance/sanctions', anyOf: ['aml.read'] },
      {
        label: 'Restricted countries',
        href: '/admin/compliance/restricted-countries',
        anyOf: ['aml.read', 'kyc.read', 'compliance.geo_rules.manage'],
      },
      // the register names players: the API needs rg.read AND aml.read (Support holds only rg.read and gets no link)
      {
        label: 'Self-exclusion',
        href: '/admin/compliance/self-exclusion',
        anyOf: ['aml.read'],
        allOf: ['rg.read'],
      },
      { label: 'RG reports', href: '/admin/compliance/rg-reports', anyOf: ['rg.read'] },
    ],
  },
  {
    key: 'affiliates',
    label: 'Affiliate Management',
    icon: BadgePercent,
    href: '/admin/affiliates',
    anyOf: ['affiliates.read'],
    // adm-growth (ADM-A1…A5)
    children: [
      { label: 'Affiliates', href: '/admin/affiliates', anyOf: ['affiliates.read'] },
      { label: 'Referral statistics', href: '/admin/affiliates/statistics', anyOf: ['affiliates.read'] },
      { label: 'Commissions', href: '/admin/affiliates/commissions', anyOf: ['affiliates.read'] },
      { label: 'Payouts', href: '/admin/affiliates/payouts', anyOf: ['affiliates.read'] },
      { label: 'Fraud detection', href: '/admin/affiliates/fraud', anyOf: ['affiliates.read'] },
    ],
  },
  {
    key: 'marketing',
    label: 'Marketing',
    icon: Megaphone,
    href: '/admin/marketing',
    anyOf: ['marketing.promotions.read'],
    // adm-growth (ADM-M1…M6)
    children: [
      { label: 'Banners', href: '/admin/marketing/banners', anyOf: ['marketing.promotions.read'] },
      { label: 'Promotions', href: '/admin/marketing/promotions', anyOf: ['marketing.promotions.read'] },
      { label: 'Announcements', href: '/admin/marketing/announcements', anyOf: ['marketing.promotions.read'] },
      { label: 'Notifications', href: '/admin/marketing/notifications', anyOf: ['marketing.promotions.read'] },
      { label: 'Referral campaigns', href: '/admin/marketing/referral-campaigns', anyOf: ['marketing.promotions.read'] },
      { label: 'CMS', href: '/admin/marketing/cms', anyOf: ['marketing.promotions.read'] },
    ],
  },
  {
    key: 'system',
    label: 'System',
    icon: Settings,
    href: '/admin/audit',
    anyOf: ['system.read', 'audit.read', 'system.config.manage'],
    owner: 'admin-a',
    children: [
      { label: 'Admin roles', href: '/admin/roles', anyOf: ['system.read'] },
      { label: 'Permissions', href: '/admin/permissions', anyOf: ['system.read'] },
      { label: 'Audit logs', href: '/admin/audit', anyOf: ['audit.read'] },
      // adm-compliance (ADM-S4…S6)
      { label: 'API settings', href: '/admin/system/api-settings', anyOf: ['system.read', 'system.config.manage'] },
      { label: 'Security', href: '/admin/system/security', anyOf: ['system.read', 'audit.read'] },
      { label: 'System configuration', href: '/admin/system/config', anyOf: ['system.read', 'system.config.manage'] },
    ],
  },
];

/** Whether a role may open a child page: any of `anyOf`, and — when the page lists `allOf` — every one of those too. */
export function navChildAllowed(
  child: Pick<AdminNavChild, 'anyOf' | 'allOf'>,
  has: (permission: Permission) => boolean,
): boolean {
  return child.anyOf.some(has) && (child.allOf ?? []).every(has);
}

/** The group (and child) that owns a pathname — most specific href wins. */
export function resolveAdminNav(pathname: string): {
  group: AdminNavGroup | null;
  child: AdminNavChild | null;
} {
  let best: { group: AdminNavGroup | null; child: AdminNavChild | null; len: number } = {
    group: null,
    child: null,
    len: -1,
  };
  const matches = (href: string) =>
    href === '/admin'
      ? pathname === '/admin'
      : pathname === href || pathname.startsWith(`${href}/`);
  for (const g of ADMIN_NAV) {
    if (matches(g.href) && g.href.length > best.len)
      best = { group: g, child: null, len: g.href.length };
    for (const c of g.children ?? []) {
      if (matches(c.href) && c.href.length >= best.len)
        best = { group: g, child: c, len: c.href.length };
    }
  }
  return { group: best.group, child: best.child };
}

/** Command-palette destinations (pages) — filtered by permission at runtime. */
export function adminDestinations(): {
  label: string;
  group: string;
  href: string;
  anyOf: readonly Permission[];
  /** Permissions that must ALL be held on top of `anyOf` (e.g. the self-exclusion register: rg.read AND aml.read). */
  allOf?: readonly Permission[];
}[] {
  return ADMIN_NAV.filter((g) => !g.planned).flatMap((g) =>
    g.children && g.children.length > 0
      ? g.children.map((c) => ({
          label: c.label,
          group: g.label,
          href: c.href,
          anyOf: c.anyOf,
          ...(c.allOf ? { allOf: c.allOf } : {}),
        }))
      : [{ label: g.label, group: g.label, href: g.href, anyOf: g.anyOf }],
  );
}

/** Admin Tab Bar (< 768): Overview · Approvals · KYC · Alerts (+ More). */
export const ADMIN_TABS: readonly { label: string; href: string; anyOf: readonly Permission[] }[] =
  [
    { label: 'Overview', href: '/admin', anyOf: ['dashboard.read'] },
    { label: 'Approvals', href: '/admin/approvals', anyOf: ['dashboard.read'] },
    { label: 'KYC', href: '/admin/compliance/kyc', anyOf: ['kyc.read'] },
    { label: 'Alerts', href: '/admin/alerts', anyOf: ['dashboard.read'] },
  ];

/** The tabs this admin's role can open — permission-aware like the sidebar (Q11: no KYC tab for Finance). */
export function visibleAdminTabs(canAny: (permissions: readonly Permission[]) => boolean) {
  return ADMIN_TABS.filter((t) => canAny(t.anyOf));
}

/**
 * What a locked page (or module) needs, in words that stay true: a page with `allOf` needs ALL of its permissions, a group needs
 * any of its. A child page prints its OWN permissions — never its group's (the role may open other pages of the group).
 * Used by `/admin/no-access` AND by a direct 403 on the page itself (`lockedPageNeeds`, verify4 runner#12): one wording.
 */
export function needsLines(target: {
  anyOf: readonly Permission[];
  allOf?: readonly Permission[];
}): { lead: string; perms: readonly Permission[] }[] {
  const all = target.allOf ?? [];
  if (all.length === 0) return [{ lead: 'Needs any of:', perms: target.anyOf }];
  if (target.anyOf.length === 1) return [{ lead: 'Needs all of:', perms: [...target.anyOf, ...all] }];
  return [
    { lead: 'Needs any of:', perms: target.anyOf },
    { lead: 'and all of:', perms: all },
  ];
}

/**
 * A direct 403 on the page the person is looking at: the page's own permission list — the same sentence `/admin/no-access` prints —
 * when the role's permissions (`GET /admin/auth/me`) really do not open it. A role that holds the page's permissions gets `null`: its
 * 403 comes from something else (a secondary request, a stale session) and naming the page's permissions would be wrong. A pathname
 * without a child page falls back to its group; an unknown path or unknown permissions gets `null`.
 */
export function lockedPageNeeds(
  pathname: string | null | undefined,
  permissions: readonly string[] | undefined,
): { page: string; lines: { lead: string; perms: readonly Permission[] }[] } | null {
  if (!pathname || !permissions) return null;
  const { group, child } = resolveAdminNav(pathname);
  const target = child ?? group;
  if (!target) return null;
  if (navChildAllowed(target, (p) => permissions.includes(p))) return null;
  return { page: target.label, lines: needsLines(target) };
}
