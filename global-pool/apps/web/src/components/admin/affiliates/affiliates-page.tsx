'use client';

import { AFFILIATE_STATUS_LABEL, affiliateStatusEffect, type AffiliateAdminStatus } from '@gp/shared/schemas';
import { History, MoreHorizontal, Scale, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { useAdminSession } from '@/components/admin-a/session';
import {
  DataTable,
  FilterChips,
  PageSkeleton,
  Pagination,
  Panel,
  QueryView,
  type Column,
} from '@/components/admin-b/primitives';
import { ReasonDialog } from '@/components/admin-b/reason-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import { toast } from '@/components/ui/sonner';
import {
  useAffiliateHistory,
  useAffiliateStatus,
  useAffiliates,
  type AffiliateRow,
} from '@/lib/api/admin-growth';

import { credits, count, dt, monthShort } from './format';
import {
  AffiliatesHeader,
  AffiliateStatusPill,
  DemoCreditsNote,
  ExportButton,
  GrowthKpi,
  PersonCell,
} from './shared';

const PAGE_SIZE = 10;

type Action = 'approve' | 'review' | 'suspend';
const ACTIONS_FOR: Record<AffiliateAdminStatus, { action: Action; label: string }[]> = {
  active: [
    { action: 'review', label: 'Hold for review' },
    { action: 'suspend', label: 'Suspend' },
  ],
  under_review: [
    { action: 'approve', label: 'Approve (release the hold)' },
    { action: 'suspend', label: 'Suspend' },
  ],
  suspended: [{ action: 'approve', label: 'Approve (lift the suspension)' }],
};
/**
 * What the move really does to commission, by the CURRENT status (one source with the API: `affiliateStatusEffect`). Lifting a
 * suspension does NOT catch the skipped rounds up; releasing a hold does catch the held rounds up.
 */
const effectOf = (action: Action, from: AffiliateAdminStatus) => affiliateStatusEffect(action, from);
/** Why a role has no "Approve" control (shown instead of a button it cannot use). */
export const RELEASE_MISSING =
  'Releasing a hold or lifting a suspension lets commission flow again, so it needs the release permission (Compliance or Super Admin) and a fresh authenticator code. Your role can hold and suspend.';

/**
 * Hold / suspend need a written reason only (they only ever STOP commission). APPROVE (release a hold, lift a suspension)
 * lets commission flow again: it is a RELEASE decision — the release permission, a written reason AND a fresh authenticator
 * code. It changes accrual, never an amount.
 */
export function StatusActionDialog({
  row,
  action,
  onClose,
}: {
  row: AffiliateRow;
  action: Action;
  onClose: () => void;
}) {
  const mutation = useAffiliateStatus(row.userId);
  const label = ACTIONS_FOR[row.status].find((a) => a.action === action)?.label ?? action;
  return (
    <ReasonDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${label}: ${row.handle ? `@${row.handle}` : row.publicId}`}
      description={effectOf(action, row.status)}
      mfa={action === 'approve'}
      confirmLabel={label.split(' (')[0]!}
      confirmVariant={action === 'suspend' ? 'danger' : 'primary'}
      reasonPlaceholder="What did you check, and why does the affiliate change state?"
      summary={
        <div className="flex flex-col gap-1.5">
          <p className="text-body-s text-text-secondary">
            {row.code} · currently <strong className="text-text-primary">{AFFILIATE_STATUS_LABEL[row.status]}</strong> · {count(row.players)} invited {row.players === 1 ? 'player' : 'players'} · this month {credits(row.commissionMonth)} DEMO credits
          </p>
          {action === 'suspend' ? (
            <p className="text-caption text-text-warning" data-testid="suspend-caption">
              Permanent: every round that settles during the suspension is booked as a skipped row of 0.00. Lifting the suspension later does not catch them up.
            </p>
          ) : null}
        </div>
      }
      onSubmit={async (v) => {
        const res = await mutation.mutateAsync({ action, reason: v.reason, ...(action === 'approve' ? { mfaCode: v.mfaCode } : {}) });
        toast({ type: 'success', title: `${row.handle ? `@${row.handle}` : row.publicId}: ${res.label}`, description: `Audit #${res.auditSeq}` });
      }}
    />
  );
}

function HistoryDialog({ row, onClose }: { row: AffiliateRow; onClose: () => void }) {
  const q = useAffiliateHistory(row.userId);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="m">
        <DialogHeader>
          <DialogTitle>Status history · {row.handle ? `@${row.handle}` : row.publicId}</DialogTitle>
          <DialogDescription>Append-only: every change has a reason, the admin and the time.</DialogDescription>
        </DialogHeader>
        <DialogBody className="overflow-y-auto">
          <QueryView query={q} skeleton={<PageSkeleton tiles={0} rows={3} />}>
            {(d) =>
              d.events.length === 0 ? (
                <p className="py-6 text-center text-body-s text-text-secondary">No admin decision yet — this affiliate is active by default.</p>
              ) : (
                <ol className="flex flex-col gap-3">
                  {d.events.map((e) => (
                    <li key={e.id} className="rounded-md border border-border-subtle bg-bg-secondary p-3">
                      <p className="text-label-m text-text-primary">
                        {AFFILIATE_STATUS_LABEL[e.from]} → {AFFILIATE_STATUS_LABEL[e.to]}
                      </p>
                      <p className="text-body-s text-text-secondary">{e.reason}</p>
                      <p className="text-caption text-text-tertiary">{e.admin} · {dt(e.at)}</p>
                    </li>
                  ))}
                </ol>
              )
            }
          </QueryView>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function RowMenu({ row, canManage, canRelease, onAction, onHistory }: { row: AffiliateRow; canManage: boolean; canRelease: boolean; onAction: (a: Action) => void; onHistory: () => void }) {
  const actions = canManage ? ACTIONS_FOR[row.status] : [];
  // a role without the release permission gets no "Approve" item, and is told why
  const missingRelease = canManage && !canRelease && actions.some((a) => a.action === 'approve');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="s" className="max-tablet:min-h-11 max-tablet:min-w-11" aria-label={`Actions for ${row.handle ? `@${row.handle}` : row.publicId}`}>
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions
          .filter((a) => a.action !== 'approve' || canRelease)
          .map((a) => (
            <DropdownMenuItem key={a.action} onSelect={() => onAction(a.action)}>
              {a.label}
            </DropdownMenuItem>
          ))}
        {missingRelease ? (
          <p role="note" className="max-w-[260px] px-2 py-1.5 text-caption text-text-tertiary" data-testid="release-missing">
            {RELEASE_MISSING}
          </p>
        ) : null}
        <DropdownMenuItem onSelect={onHistory}>
          <History aria-hidden className="mr-2 size-4" />
          Status history
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href={`/admin/affiliates/commissions?affiliate=${row.userId}`}>Accrual rows</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const RULES = [
  'Commission accrues only for invited players who reached KYC level 1, from settled rounds, inside their 12 months.',
  'Sign-ups from restricted regions record nothing: the invite page is geo-gated and never commissioned.',
  'Self-excluded and cooling-off affiliates accrue nothing while they are away; so does a suspended one.',
  'Self-referrals and shared wallets void the referral; shared addresses and clusters hold it for review.',
  'Commission is read from platform-fee rows only — Global Pool balances, entries and prizes are never touched.',
];

export function AffiliatesPage() {
  const session = useAdminSession();
  const canManage = session.can('affiliates.manage');
  const canRelease = session.can('affiliates.release');
  const [q, setQ] = React.useState('');
  const [debounced, setDebounced] = React.useState('');
  const [status, setStatus] = React.useState<'any' | AffiliateAdminStatus>('any');
  const [page, setPage] = React.useState(1);
  const [pending, setPending] = React.useState<{ row: AffiliateRow; action: Action } | null>(null);
  const [history, setHistory] = React.useState<AffiliateRow | null>(null);
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  React.useEffect(() => setPage(1), [debounced, status]);

  const query = useAffiliates({ page, pageSize: PAGE_SIZE, q: debounced || undefined, status: status === 'any' ? undefined : status, sort: 'commission' });

  const cols: Column<AffiliateRow>[] = [
    {
      key: 'affiliate',
      header: 'Affiliate',
      cell: (r) => <PersonCell handle={r.handle} publicId={r.publicId} sub={`${r.publicId} · code ${r.code}`} />,
    },
    {
      key: 'plan',
      header: 'Plan',
      hideBelow: 'laptop',
      className: 'min-w-[176px] whitespace-normal',
      cell: () => (
        <span className="flex flex-col">
          <span className="text-label-m text-text-primary">Standard programme</span>
          <span className="text-caption text-text-tertiary">20% of platform fee</span>
        </span>
      ),
    },
    { key: 'players', header: 'Players', align: 'right', hideBelow: 'desktop', cell: (r) => count(r.players) },
    { key: 'q30', header: 'KYC L1 · 30 d', align: 'right', hideBelow: 'laptop', cell: (r) => count(r.qualified30) },
    { key: 'fees', header: 'Platform fees · month', align: 'right', hideBelow: 'laptop', cell: (r) => credits(r.feesMonth) },
    {
      key: 'commission',
      header: 'Commission · month',
      align: 'right',
      cell: (r) => (
        <span className="tabular-nums">
          {credits(r.commissionMonth)} <span className="text-caption text-text-tertiary">DEMO</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      className: 'whitespace-normal',
      cell: (r) => (
        <span className="flex flex-col items-start gap-0.5">
          <AffiliateStatusPill status={r.status} held={r.heldReferrals} />
          {r.status !== 'active' && r.statusBy ? <span className="text-caption text-text-tertiary">{r.statusBy} · {dt(r.statusAt)}</span> : null}
        </span>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      className: 'relative',
      cell: (r) => <RowMenu row={r} canManage={canManage} canRelease={canRelease} onAction={(a) => setPending({ row: r, action: a })} onHistory={() => setHistory(r)} />,
    },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AffiliatesHeader
        crumb="Affiliates"
        title="Affiliates"
        description={
          <>
            Players who invite players to GLOBAL POOL with their referral code. Commission accrues only on KYC-verified invitees from permitted jurisdictions and is
            read from platform fees — never from the Global Pool. Amounts are DEMO credits.
          </>
        }
        actions={<ExportButton dataset="affiliates" noun="affiliates" />}
      />
      <QueryView query={query} skeleton={<PageSkeleton tiles={4} rows={8} />}>
        {(d) => (
          <>
            <div className="grid grid-cols-2 gap-3 laptop:grid-cols-4">
              <GrowthKpi label="Active affiliates · 30 d" value={d.kpis.active.value} unit={d.kpis.active.unit} delta={d.kpis.active.deltaPct} versus={d.kpis.active.versus} series={d.kpis.active.spark} note={d.kpis.active.note} />
              <GrowthKpi label="KYC-verified invitees · 30 d" value={d.kpis.qualified.value} unit={d.kpis.qualified.unit} delta={d.kpis.qualified.deltaPct} versus={d.kpis.qualified.versus} series={d.kpis.qualified.spark} note={d.kpis.qualified.note} />
              <GrowthKpi label={`Commission · ${monthShort(d.month.label)}`} value={credits(d.kpis.commission.value)} unit={d.kpis.commission.unit} delta={d.kpis.commission.deltaPct} versus={d.kpis.commission.versus} series={d.kpis.commission.spark} note={d.kpis.commission.note} />
              <GrowthKpi label="Payout requests to decide" value={credits(d.kpis.payouts.value)} unit={d.kpis.payouts.unit} versus={d.kpis.payouts.versus} note={d.kpis.payouts.note} />
            </div>

            <div className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-default p-4">
              <div className="flex flex-col gap-3 laptop:flex-row laptop:items-center">
                <div className="laptop:w-[320px]">
                  <SearchInput value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ('')} placeholder="Search handle, public id or referral code" aria-label="Search affiliates by handle, public id or referral code" />
                </div>
                <div className="min-w-0 flex-1">
                  <FilterChips
                    label="Status"
                    value={status}
                    onChange={setStatus}
                    options={[
                      { value: 'any', label: 'All', count: d.allTotal },
                      { value: 'active', label: 'Active', count: d.byStatus.active ?? 0 },
                      { value: 'under_review', label: 'Under review', count: d.byStatus.under_review ?? 0 },
                      { value: 'suspended', label: 'Suspended', count: d.byStatus.suspended ?? 0 },
                    ]}
                  />
                </div>
              </div>
              <p className="text-caption text-text-tertiary">
                {count(d.total)} affiliates · sorted by commission ({d.month.name}), high to low · exports are watermarked with your admin ID and recorded in the audit log
              </p>
            </div>

            <Panel title="Affiliates" demo description="Every player has a referral code on first view; there is no partner application. Commission and fees are month-to-date, DEMO credits." flush>
              <DataTable
                caption="Affiliates"
                columns={cols}
                rows={d.items}
                rowKey={(r) => r.userId}
                empty={
                  <EmptyState
                    type={debounced || status !== 'any' ? 'no-results' : 'no-data'}
                    title={debounced || status !== 'any' ? 'No affiliate matches' : 'No affiliates yet'}
                    description={debounced || status !== 'any' ? 'Try another search or clear the status filter.' : 'A player becomes an affiliate the first time they open their referral page.'}
                    actions={
                      debounced || status !== 'any' ? (
                        <Button variant="secondary" size="s" onClick={() => { setQ(''); setStatus('any'); }}>
                          Clear filters
                        </Button>
                      ) : undefined
                    }
                  />
                }
                mobileCard={(r) => (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <PersonCell handle={r.handle} publicId={r.publicId} sub={`code ${r.code}`} />
                      <RowMenu row={r} canManage={canManage} canRelease={canRelease} onAction={(a) => setPending({ row: r, action: a })} onHistory={() => setHistory(r)} />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <AffiliateStatusPill status={r.status} held={r.heldReferrals} />
                      <span className="text-label-m tabular-nums text-text-primary">{credits(r.commissionMonth)} DEMO</span>
                    </div>
                    <p className="text-caption text-text-tertiary">{count(r.players)} players · {count(r.qualified30)} KYC L1 in 30 d</p>
                  </div>
                )}
                footer={<Pagination page={d.page} pageSize={d.pageSize} total={d.total} totalPages={Math.max(1, Math.ceil(d.total / d.pageSize))} onPage={setPage} noun="affiliates" demo />}
              />
            </Panel>

            <div className="grid gap-4 laptop:grid-cols-2">
              <Panel title="Commission plan" icon={Scale} demo description="One published plan, identical for every affiliate: no per-affiliate rate, no hidden term, no admin override.">
                <div className="flex flex-col gap-3">
                  <div className="rounded-md border border-border-subtle bg-bg-secondary p-4">
                    <p className="text-label-l text-text-primary">{d.plan.label}</p>
                    <p className="text-body-s text-text-secondary">{d.plan.detail}. Starts when the invited player reaches KYC level 1; only the player who invited them earns — nobody above them.</p>
                  </div>
                  <p className="text-body-s text-text-secondary">Media-partner plans (revenue share, CPA, hybrid) and tiers are not offered in this DEMO build.</p>
                  <Link href="/admin/affiliates/commissions" className="inline-flex min-h-11 items-center text-label-m text-text-brand hover:underline tablet:min-h-6">
                    Open commissions →
                  </Link>
                </div>
              </Panel>
              <Panel title="Affiliate compliance rules" icon={ShieldCheck} description="Enforced by the platform; an admin decision can only make them stricter for one affiliate.">
                <ul className="flex flex-col gap-2.5">
                  {RULES.map((r) => (
                    <li key={r} className="flex items-start gap-2 text-body-s text-text-primary">
                      <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-text-success" />
                      {r}
                    </li>
                  ))}
                </ul>
                <div className="mt-3">
                  <DemoCreditsNote>Status changes need a written reason and are written to the hash-chained audit log (System → Audit logs).</DemoCreditsNote>
                </div>
              </Panel>
            </div>
          </>
        )}
      </QueryView>
      {pending ? <StatusActionDialog row={pending.row} action={pending.action} onClose={() => setPending(null)} /> : null}
      {history ? <HistoryDialog row={history} onClose={() => setHistory(null)} /> : null}
    </div>
  );
}
