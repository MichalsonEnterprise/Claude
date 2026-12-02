'use client';

import type { AdminRole, Permission } from '@gp/shared/enums';
import {
  Ban,
  Check,
  Construction,
  KeyRound,
  Lock,
  Minus,
  ShieldCheck,
  User,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { cn } from '@/lib/utils';

import { ADMIN_NAV, resolveAdminNav } from './nav-config';
import { AdminPageHeader, NoPermission, Panel, RoleChip, roleLabel } from './primitives';
import { useAdminSession } from './session';

/** The roles that may open and decide chain change requests and pool circuit-breaker requests (dual control BY ROLE, not by a permission key). */
export const DUAL_CONTROL_ROLES = ['super_admin', 'finance', 'compliance'] as const;

/** What a module's "act" / "approve" column needs: any of these permissions, or (when listed) any of these roles. */
export interface ModuleRule {
  perms: readonly Permission[];
  /** Granted by ROLE: the API checks the admin's role, not a permission key (chain change requests, the pool breaker). */
  roles?: readonly AdminRole[];
}

/**
 * What "act" / "approve" mean per module — checked against `ROLE_PERMISSIONS` in `@gp/shared/enums` and the API routes
 * (`test/fx15-admin-ui.test.tsx` pins every row against the matrix). An empty rule is "N/A".
 */
export const MODULE_ACTIONS: Record<string, { act: ModuleRule; approve: ModuleRule }> = {
  overview: { act: { perms: [] }, approve: { perms: [] } },
  users: { act: { perms: ['users.restrict', 'users.pii.read'] }, approve: { perms: ['users.restrict'] } },
  finance: {
    act: { perms: ['withdrawals.reject', 'reports.export'] },
    approve: { perms: ['withdrawals.approve'] },
  },
  // a game configuration or status change is decided by a SECOND admin who holds games.configure (Super Admin, Compliance)
  games: { act: { perms: ['games.configure'] }, approve: { perms: ['games.configure'] } },
  // the new-entries circuit breaker: proposed and decided by Super Admin, Finance or Compliance (a different person, a different role)
  pool: {
    act: { perms: ['rounds.schedule'], roles: DUAL_CONTROL_ROLES },
    approve: { perms: [], roles: DUAL_CONTROL_ROLES },
  },
  // address changes and broadcast retries: proposed and decided by role (Super Admin, Finance, Compliance), never by a permission key
  blockchain: {
    act: { perms: [], roles: DUAL_CONTROL_ROLES },
    approve: { perms: [], roles: DUAL_CONTROL_ROLES },
  },
  compliance: {
    act: { perms: ['kyc.review', 'aml.resolve'] },
    approve: { perms: ['compliance.geo_rules.manage', 'aml.resolve'] },
  },
  affiliates: { act: { perms: ['affiliates.manage'] }, approve: { perms: ['affiliates.payouts.approve'] } },
  marketing: {
    act: { perms: ['marketing.promotions.manage', 'marketing.cms.manage'] },
    approve: { perms: ['marketing.promotions.review'] },
  },
  // role changes need admins.manage; maintenance mode, operational flags and API-setting proposals need a second admin with system.config.manage
  system: {
    act: { perms: ['system.config.manage'] },
    approve: { perms: ['admins.manage', 'system.config.manage'] },
  },
};

export type ModuleCellState = 'allowed' | 'approval' | 'denied' | 'na';

/** One cell of the "Your access by module" table. */
export function moduleCellState(
  rule: ModuleRule,
  kind: 'act' | 'approve',
  me: { can: (p: Permission) => boolean; roles: readonly string[] },
): ModuleCellState {
  const hasRoles = (rule.roles?.length ?? 0) > 0;
  if (rule.perms.length === 0 && !hasRoles) return 'na';
  const ok = rule.perms.some((p) => me.can(p)) || (rule.roles ?? []).some((r) => me.roles.includes(r));
  return ok ? (kind === 'approve' ? 'approval' : 'allowed') : 'denied';
}

/**
 * What a locked page (or module) needs, in words that stay true: a page with `allOf` needs ALL of its permissions, a group needs
 * any of its. A child page prints its OWN permissions — never its group's (the role may open other pages of the group).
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

function Cell({ state, byRole }: { state: ModuleCellState; byRole?: readonly AdminRole[] }) {
  const spec = {
    allowed: { icon: Check, label: 'Allowed', cls: 'text-text-success' },
    approval: { icon: Users, label: 'Needs approval', cls: 'text-text-warning' },
    denied: { icon: Ban, label: 'Denied', cls: 'text-text-danger' },
    na: { icon: Minus, label: 'N/A', cls: 'text-text-tertiary' },
  }[state];
  return (
    <span className="flex flex-col gap-0.5">
      <span className={cn('inline-flex items-center gap-1.5 text-label-s', spec.cls)}>
        <spec.icon aria-hidden className="size-3.5" />
        {spec.label}
      </span>
      {byRole && byRole.length > 0 && state !== 'na' ? (
        <span className="text-caption text-text-tertiary">By role: {byRole.map((r) => roleLabel(r)).join(', ')}</span>
      ) : null}
    </span>
  );
}

/** ADM-00 "No permission": a locked sidebar group or page was opened. Nothing of the module is loaded. */
export function NoAccessPage() {
  const params = useSearchParams();
  const { admin, canAny, can } = useAdminSession();
  const area = params.get('area');
  const page = params.get('page');
  const group =
    ADMIN_NAV.find((g) => g.key === area) ?? (page ? resolveAdminNav(page).group : null);
  const child = page ? resolveAdminNav(page).child : null;
  const name = child?.label ?? group?.label ?? 'this area';
  const role = admin?.roles[0] ?? 'read_only';
  const roles = admin?.roles ?? [];
  // A locked CHILD page names itself and its own permissions: the role may well open other pages of the group (verify3 truth#6).
  const needs = needsLines(child ?? group ?? { anyOf: [] });
  const opensOtherPages = Boolean(child && group && canAny(group.anyOf));
  return (
    <div className="flex flex-col gap-5" data-testid="admin-no-access">
      <AdminPageHeader
        crumbs={[
          { label: 'Admin', href: '/admin' },
          { label: group?.label ?? 'Restricted' },
          ...(child ? [{ label: child.label }] : []),
        ]}
        title={name}
        description="Role-based access: what you can open depends on your role. The API checks every request again."
        demo={false}
      />
      <section className="flex flex-col items-center gap-4 rounded-lg border border-border-subtle bg-surface-default px-6 py-12 text-center">
        <span className="flex size-16 items-center justify-center rounded-lg bg-gold-tint-strong text-icon-gold">
          <Lock aria-hidden className="size-7" />
        </span>
        <h2 className="text-h3 text-text-primary">You don&apos;t have access to {name}</h2>
        <p className="max-w-[640px] text-body-m text-text-secondary">
          Your role, {roleLabel(role)}, doesn&apos;t include {name}
          {opensOtherPages && group ? ` — it can open other pages of ${group.label}` : ''}. Nothing of this page was
          loaded for you — its figures, players and actions stay out of your screen.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild leadingIcon={<User aria-hidden />}>
            <Link href="/admin">Back to overview</Link>
          </Button>
          <Button asChild variant="secondary" leadingIcon={<KeyRound aria-hidden />}>
            <Link href="/admin/permissions">Role permissions</Link>
          </Button>
        </div>
        {(child ?? group) &&
          needs.map((n) => (
            <p
              key={n.lead}
              data-testid="no-access-needs"
              className="flex flex-wrap items-center justify-center gap-2 text-caption text-text-tertiary"
            >
              {n.lead}
              {n.perms.map((p) => (
                <code
                  key={p}
                  className="rounded-xs bg-surface-raised px-1.5 py-0.5 font-mono text-mono-s text-text-secondary"
                >
                  {p}
                </code>
              ))}
            </p>
          ))}
      </section>
      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel
          title={`Your access — ${roleLabel(role)}`}
          icon={ShieldCheck}
          demo
          actions={<RoleChip role={role} />}
        >
          <div className="overflow-x-auto rounded-md border border-border-subtle">
            <table className="w-full min-w-[520px] text-body-s" aria-label="Your access by module">
              <thead className="bg-bg-secondary">
                <tr>
                  {['Module', 'View', 'Act', 'Approve'].map((h) => (
                    <th
                      key={h}
                      scope="col"
                      className="px-3 py-2.5 text-left text-overline uppercase text-text-tertiary"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ADMIN_NAV.map((g) => {
                  const view = canAny(g.anyOf);
                  const a = MODULE_ACTIONS[g.key] ?? { act: { perms: [] }, approve: { perms: [] } };
                  const me = { can, roles };
                  const act = moduleCellState(a.act, 'act', me);
                  const approve = moduleCellState(a.approve, 'approve', me);
                  const current = g.key === group?.key;
                  return (
                    <tr key={g.key} className="border-t border-border-subtle">
                      <th
                        scope="row"
                        className={cn(
                          'px-3 py-2.5 text-left text-label-m',
                          current
                            ? 'bg-gold-tint text-text-gold'
                            : view
                              ? 'text-text-primary'
                              : 'text-text-tertiary',
                        )}
                      >
                        {g.label}
                      </th>
                      <td className="px-3 py-2.5">
                        <Cell state={view ? 'allowed' : 'denied'} />
                      </td>
                      <td className="px-3 py-2.5">
                        <Cell state={view ? act : act === 'na' ? 'na' : 'denied'} byRole={a.act.roles} />
                      </td>
                      <td className="px-3 py-2.5">
                        <Cell
                          state={view ? approve : approve === 'na' ? 'na' : 'denied'}
                          byRole={a.approve.roles}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-caption text-text-tertiary">
            “Approve” means taking part in four-eyes decisions — always as the second admin, never
            on your own request.
          </p>
        </Panel>
        <Panel title="Who can grant access" icon={KeyRound}>
          <p className="text-body-s text-text-secondary">
            Role changes are made by a Super Admin in System › Permissions and need a second Super
            Admin to approve them (four-eyes). Every change is hash-chained in the audit log.
          </p>
          <ul className="mt-3 flex flex-col gap-2 text-body-s text-text-secondary">
            {[
              'The module and scope you need (e.g. Finance › Withdrawals, view only)',
              'A reason linked to a ticket',
              'How long you need it',
            ].map((t) => (
              <li key={t} className="flex items-start gap-2">
                <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-text-success" />
                {t}
              </li>
            ))}
          </ul>
          <DemoBadge size="xs" className="mt-3" />
        </Panel>
      </div>
    </div>
  );
}

/** Honest state for admin modules that are not part of this build (no fake screens). */
export function ModuleNotBuilt() {
  const path = usePathname() ?? '/admin';
  const { canAny, admin } = useAdminSession();
  const { group } = resolveAdminNav(path);
  if (group && !canAny(group.anyOf)) {
    return (
      <NoPermission
        title={`Your role doesn't include ${group.label}`}
        permissions={group.anyOf}
        role={admin?.roles[0] ?? null}
      />
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <AdminPageHeader
        crumbs={[{ label: 'Admin', href: '/admin' }, { label: group?.label ?? 'Not found' }]}
        title={group?.label ?? 'Page not found'}
        demo={false}
      />
      <div
        role="status"
        className="flex flex-col items-start gap-4 rounded-lg border border-border-subtle bg-surface-default p-8"
      >
        <span className="flex size-12 items-center justify-center rounded-md bg-surface-raised text-icon-muted">
          <Construction aria-hidden className="size-6" />
        </span>
        <div className="flex max-w-[640px] flex-col gap-1.5">
          <p className="text-h5 text-text-primary">
            {group
              ? `${group.label} isn't available in this build yet`
              : 'This admin page does not exist'}
          </p>
          <p className="text-body-s text-text-secondary">
            <code className="font-mono text-mono-s">{path}</code> has no screen in this build.
            Nothing is shown in its place — the console never fills gaps with illustrative figures.
          </p>
        </div>
        <Button asChild variant="secondary" size="s">
          <Link href="/admin">Back to overview</Link>
        </Button>
      </div>
    </div>
  );
}
