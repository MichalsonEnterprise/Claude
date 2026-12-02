'use client';

/**
 * ADM-S5 · Security — who is signed in, MFA coverage, the failed sign-in log, the sign-in policy the platform really
 * enforces (anything it does not do is labelled "not configured") and the audit hash-chain integrity check. Read-only except
 * for the check, which recomputes the chain and records its own result; it never repairs or rewrites anything.
 */
import type { AuditChainCheck, FailedLoginRow, SecurityAdminRow, SecurityResponse, SecuritySessionRow } from '@gp/shared/schemas';
import { Activity, Fingerprint, KeyRound, Link2, Lock, ShieldAlert, ShieldCheck, Users } from 'lucide-react';
import * as React from 'react';

import {
  DataTable,
  KpiGrid,
  KpiTile,
  PageStack,
  Panel,
  Pill,
  QueryView,
  StatusLine,
  dt,
  type Column,
} from '@/components/admin-b/primitives';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { useVerifyChain, useSecurity } from '@/lib/api/admin-compliance';
import { describeError } from '@/lib/api/errors';

import { roleLabel } from '@/components/admin-a/primitives';

import { SystemHeader } from './header';

/** Role keys as the labels used everywhere else ("Super Admin", "Read-only auditor"), never raw `super_admin` / `read_only`. */
export const roleLabels = (roles: readonly string[]): string => roles.map((r) => roleLabel(r)).join(', ');

const KIND_TONE: Record<FailedLoginRow['kind'], 'warning' | 'danger' | 'neutral'> = {
  failed: 'warning',
  locked: 'danger',
  token_reuse: 'danger',
  idle_timeout: 'neutral',
};

/** When the shown result was COMPUTED (a cached answer keeps the time of the run it comes from). */
function computedAt(check: AuditChainCheck): string {
  return check.computedAt ?? check.at;
}

export function ChainCheckView({ check, fresh }: { check: AuditChainCheck | null; fresh?: boolean }) {
  if (!check)
    return <p className="text-body-s text-text-tertiary">The chain has not been checked from this console yet.</p>;
  const cached = check.cached === true;
  const when = fresh && !cached ? 'just now' : dt(computedAt(check));
  return (
    <div className="flex flex-col gap-2">
      <StatusLine
        ok={check.ok}
        label={check.ok ? 'Every row matches its hash and the previous row' : 'The chain is broken'}
        detail={
          check.ok
            ? `${check.checked.toLocaleString('en-US')} rows checked · head ${check.headHash.slice(0, 16)}… · computed ${when} by ${check.by}`
            : `First broken row #${check.firstBrokenSeq ?? '?'} — ${check.problem ?? 'unknown problem'} · computed ${when} by ${check.by}`
        }
      />
      {cached ? (
        <p role="status" className="text-caption text-text-tertiary">
          Cached result: this is the last run, returned as it was — nothing was recomputed now.
          {check.nextRunAt ? ` A new run is allowed after ${dt(check.nextRunAt)}.` : ''}
        </p>
      ) : null}
    </div>
  );
}

export function SecurityBody({ d }: { d: SecurityResponse }) {
  const verify = useVerifyChain();
  const [error, setError] = React.useState<string | null>(null);
  const result = verify.data ?? null;
  const shown = result ?? d.kpis.auditChain;
  const sessionCols: Column<SecuritySessionRow>[] = [
    {
      key: 'admin',
      header: 'Admin',
      cell: (s) => (
        <span className="flex flex-col">
          <span className="text-body-s-strong">{s.admin}</span>
          <span className="text-caption text-text-tertiary">{roleLabels(s.roles)}</span>
        </span>
      ),
    },
    { key: 'device', header: 'Device', cell: (s) => s.device },
    { key: 'ip', header: 'IP', hideBelow: 'laptop', cell: (s) => <span className="font-mono text-mono-s">{s.ip ?? '—'}</span> },
    { key: 'in', header: 'Signed in (UTC)', hideBelow: 'laptop', cell: (s) => <span className="text-caption text-text-secondary">{dt(s.signedInAt)}</span> },
    { key: 'seen', header: 'Last seen', cell: (s) => <span className="text-caption text-text-secondary">{dt(s.lastSeenAt)}</span> },
    { key: 'cur', header: '', align: 'right', cell: (s) => (s.current ? <Pill tone="brand">This session</Pill> : null) },
  ];
  const failedCols: Column<FailedLoginRow>[] = [
    { key: 'at', header: 'When (UTC)', cell: (f) => <span className="text-caption text-text-secondary">{dt(f.at)}</span> },
    { key: 'kind', header: 'Event', cell: (f) => <Pill tone={KIND_TONE[f.kind]}>{f.label}</Pill> },
    { key: 'who', header: 'Account', cell: (f) => f.who },
    { key: 'reason', header: 'Reason', hideBelow: 'laptop', cell: (f) => <span className="text-caption text-text-tertiary">{f.reason?.replace(/_/g, ' ') ?? '—'}</span> },
    { key: 'ip', header: 'IP', hideBelow: 'laptop', cell: (f) => <span className="font-mono text-mono-s">{f.ip ?? '—'}</span> },
  ];
  const adminCols: Column<SecurityAdminRow>[] = [
    { key: 'name', header: 'Admin', cell: (a) => <span className="flex flex-col"><span className="text-body-s-strong">{a.name}</span><span className="text-caption text-text-tertiary">{a.email}</span></span> },
    { key: 'roles', header: 'Roles', hideBelow: 'laptop', cell: (a) => roleLabels(a.roles) },
    { key: 'mfa', header: 'Authenticator', cell: (a) => <Pill tone={a.mfa === 'active' ? 'success' : 'danger'}>{a.mfa === 'active' ? 'Active' : 'Missing'}</Pill> },
    { key: 'lock', header: 'Lock', cell: (a) => (a.locked ? <Pill tone="danger">Locked</Pill> : <span className="text-caption text-text-tertiary">—</span>) },
    { key: 'login', header: 'Last sign-in', hideBelow: 'laptop', cell: (a) => <span className="text-caption text-text-secondary">{a.lastLoginAt ? dt(a.lastLoginAt) : '—'}</span> },
  ];
  const k = d.kpis;
  return (
    <>
      <KpiGrid className="laptop:grid-cols-5">
        <KpiTile label="2FA coverage" icon={Fingerprint} value={k.mfaCoverage.pct === null ? '—' : `${k.mfaCoverage.pct}%`} sub={`${k.mfaCoverage.enrolled} of ${k.mfaCoverage.total} active admins`} subTone={k.mfaCoverage.pct === 100 ? 'success' : 'danger'} demo />
        <KpiTile label="Active sessions" icon={Users} value={String(k.activeSessions)} sub="Not idle, not expired" demo />
        <KpiTile label="Failed sign-ins" icon={ShieldAlert} value={String(k.failedLogins24h)} sub={`Last 24 h · ${k.lockedAdmins} account(s) locked`} subTone={k.failedLogins24h > 0 ? 'warning' : 'neutral'} demo />
        <KpiTile label="Locked accounts" icon={Lock} value={String(k.lockedAdmins)} sub="Unlock automatically after the lockout" demo />
        <KpiTile label="Audit chain" icon={Link2} value={k.auditChain ? (k.auditChain.ok ? 'Intact' : 'BROKEN') : 'Not checked'} sub={k.auditChain ? `${k.auditChain.checked.toLocaleString('en-US')} rows · ${dt(k.auditChain.at)}` : 'Run the check below'} subTone={k.auditChain ? (k.auditChain.ok ? 'success' : 'danger') : 'neutral'} demo />
      </KpiGrid>
      <div className="grid gap-5 laptop:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Panel title="Sign-in policy" icon={ShieldCheck} description="Only what the platform really enforces — anything else is labelled “not configured”." demo>
          <ul className="flex flex-col divide-y divide-border-subtle">
            {d.policies.map((p) => (
              <li
                key={p.key}
                data-testid="policy-row"
                className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                {/* The text column may shrink (min-w-0) and wraps normally; a long value sits UNDER the description instead of
                    competing with the title for the row's width (verify2 runner#0), and only the status pill is pinned right. */}
                <span className="flex min-w-0 flex-1 basis-0 flex-col gap-0.5">
                  <span className="flex items-center gap-1.5 text-body-s-strong text-text-primary">
                    {p.locked ? <Lock aria-label="Locked platform rule" className="size-3.5 shrink-0 text-icon-muted" /> : null}
                    {p.label}
                  </span>
                  <span className="text-caption text-text-tertiary">{p.detail}</span>
                  {p.value ? (
                    <span data-testid="policy-value" className="mt-0.5 text-body-s break-words text-text-secondary">
                      {p.value}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0">
                  <Pill tone={p.state === 'enforced' ? 'success' : 'neutral'}>{p.state === 'enforced' ? 'Enforced' : 'Not configured'}</Pill>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 rounded-md bg-bg-secondary p-3 text-caption text-text-tertiary">
            Locked rules are platform rules and cannot be turned off from any screen. Policy values come from the deployment configuration.
          </p>
        </Panel>
        <Panel title="Audit chain integrity" icon={Link2} description="Recomputes every hash from the first row to the last." demo>
          <div className="flex flex-col gap-3">
            <ChainCheckView check={shown} fresh={result !== null} />
            {error ? <Alert type="warning">{error}</Alert> : null}
            {d.controls.canVerifyChain ? (
              <div>
                <Button
                  size="s"
                  variant="secondary"
                  loading={verify.isPending}
                  onClick={() => {
                    setError(null);
                    verify.mutate(undefined, { onError: (e) => setError(describeError(e).description) });
                  }}
                >
                  Verify audit chain
                </Button>
              </div>
            ) : (
              <p className="text-caption text-text-tertiary">Your role cannot run the check (needs audit.read and system.read).</p>
            )}
            <p className="text-caption text-text-tertiary">
              The check only reads. It never repairs, rewrites or deletes a row, and each new run is recorded as an audit entry. One run is shared by everybody: a repeat inside the cool-down shows the last result instead of recomputing.
            </p>
          </div>
        </Panel>
      </div>
      <Panel flush title="Active admin sessions" icon={Activity} description="Read-only. A session ends after the idle timeout or when its sign-in expires." demo>
        <DataTable
          caption="Active admin sessions"
          columns={sessionCols}
          rows={d.sessions}
          rowKey={(s) => s.id}
          empty={
            d.controls.canSeePeople ? (
              <EmptyState type="no-data" title="No active sessions" description="Admins appear here while they are signed in." className="py-10" />
            ) : (
              <EmptyState type="no-data" title="Not shown to your role" description="Live sessions (device, address) are served only to roles that hold system.config.manage (Compliance, Super Admin). Your own role has the counts above." className="py-10" />
            )
          }
          mobileCard={(s) => (
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-body-s-strong">{s.admin}</span>
                {s.current ? <Pill tone="brand">This session</Pill> : null}
              </div>
              <p className="text-caption text-text-tertiary">{s.device} · last seen {dt(s.lastSeenAt)}</p>
            </div>
          )}
        />
      </Panel>
      <Panel flush title="Failed sign-in log" icon={ShieldAlert} description="Last 7 days · failed attempts are never hidden by filters." demo>
        <DataTable
          caption="Failed admin sign-ins"
          columns={failedCols}
          rows={d.failedLogins}
          rowKey={(f) => `${f.at}-${f.who}-${f.kind}`}
          empty={
            d.controls.canSeePeople ? (
              <EmptyState type="no-data" title="No failed sign-ins" description="Nothing was recorded in the last 7 days." className="py-10" />
            ) : (
              // the rows (which account, from which address) are served with the people lists: an empty table here would read as "none"
              <EmptyState type="no-data" title="Not shown to your role" description="The rows of the failed sign-in log (account, address) are served only to roles that hold system.config.manage. Your own role has the count above." className="py-10" />
            )
          }
          mobileCard={(f) => (
            <div className="flex flex-col gap-0.5">
              <Pill tone={KIND_TONE[f.kind]}>{f.label}</Pill>
              <p className="text-caption text-text-tertiary">{f.who} · {dt(f.at)}</p>
            </div>
          )}
        />
      </Panel>
      <Panel flush title="Admins and authenticators" icon={KeyRound} description="Every admin must have an active authenticator to sign in." demo>
        {d.controls.canSeePeople ? null : (
          <EmptyState type="no-data" title="Not shown to your role" description="The admin list (e-mail, roles, authenticator state) is served only to roles that hold system.config.manage (Compliance, Super Admin)." className="py-10" />
        )}
        <DataTable
          caption="Admins"
          columns={adminCols}
          rows={d.controls.canSeePeople ? d.admins : []}
          rowKey={(a) => a.id}
          mobileCard={(a) => (
            <div className="flex items-center justify-between gap-2">
              <span className="flex flex-col"><span className="text-body-s-strong">{a.name}</span><span className="text-caption text-text-tertiary">{roleLabels(a.roles)}</span></span>
              <Pill tone={a.mfa === 'active' ? 'success' : 'danger'}>{a.mfa === 'active' ? '2FA active' : '2FA missing'}</Pill>
            </div>
          )}
        />
      </Panel>
    </>
  );
}

export function SecurityPage() {
  const q = useSecurity();
  return (
    <PageStack>
      <SystemHeader
        title="Security"
        description="How admins sign in and stay signed in. Approvals, restrictions and configuration changes ask for a fresh authenticator code; exports ask for a written reason and are audited; high-impact changes also need a second admin."
      />
      <QueryView query={q}>{(d) => <SecurityBody d={d} />}</QueryView>
    </PageStack>
  );
}
