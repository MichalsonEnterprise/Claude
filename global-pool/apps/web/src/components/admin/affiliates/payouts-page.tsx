'use client';

import { Check, CircleX, Lock, Users, X } from 'lucide-react';
import * as React from 'react';

import { useAdminSession } from '@/components/admin-a/session';
import { DataTable, FilterChips, KeyValues, PageSkeleton, Pagination, Panel, Pill, QueryView, RequesterNotice, RevealRegion, requesterBlocksApproval, useRevealToken, type Column } from '@/components/admin-b/primitives';
import { ReasonDialog } from '@/components/admin-b/reason-dialog';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { toast } from '@/components/ui/sonner';
import {
  useDecideProposal,
  useProposePayout,
  usePayouts,
  useWithdrawProposal,
  type PayoutRow,
  type ProposalView,
} from '@/lib/api/admin-growth';
import { cn } from '@/lib/utils';

import { ago, count, credits, dt } from './format';
import { ProposalDialog, PlayerReasonLine } from './proposal-dialog';
import { AffiliatesHeader, DemoCreditsNote, ExportButton, GrowthKpi, PersonCell } from './shared';

const PAGE_SIZE = 10;
type Filter = 'all' | 'requested' | 'approved' | 'rejected';

export function PayoutStatusPill({ status, proposal }: { status: PayoutRow['status']; proposal: ProposalView | null }) {
  if (status === 'requested' && proposal) {
    return (
      <Pill tone="info" icon={Users}>
        {proposal.decision === 'approve' ? 'Approval' : 'Rejection'} proposed · awaiting 2nd admin
      </Pill>
    );
  }
  const map: Record<PayoutRow['status'], { tone: 'info' | 'success' | 'danger' | 'neutral'; label: string }> = {
    requested: { tone: 'info', label: 'Requested' },
    approved: { tone: 'success', label: 'Approved · not executed' },
    rejected: { tone: 'danger', label: 'Rejected' },
    cancelled: { tone: 'neutral', label: 'Cancelled by the player' },
    paid: { tone: 'success', label: 'Paid' },
  };
  return <Pill tone={map[status].tone}>{map[status].label}</Pill>;
}

function Prechecks({ items }: { items: PayoutRow['prechecks'] }) {
  return (
    <ul aria-label="Pre-checks" className="flex flex-col gap-1">
      {items.map((c) => (
        <li key={c.key} className={cn('flex items-center gap-1.5 text-caption', c.ok ? 'text-text-secondary' : 'text-text-danger')}>
          {c.ok ? <Check aria-hidden className="size-3.5 text-text-success" /> : <CircleX aria-hidden className="size-3.5" />}
          <span>{c.label}{!c.ok ? ` — ${c.detail}` : ''}</span>
        </li>
      ))}
    </ul>
  );
}

const FOUR_EYES = 'Four-eyes: this decision only takes effect after a DIFFERENT admin with the same permission confirms it with their own reason and a fresh authenticator code.';

/** The decision panel of one request: propose, confirm / decline, withdraw — never an amount, never a transfer. */
export function DecisionPanel({ row, canDecide }: { row: PayoutRow; canDecide: boolean }) {
  const [dialog, setDialog] = React.useState<'approve' | 'reject' | 'confirm' | 'decline' | 'withdraw' | null>(null);
  const propose = useProposePayout(row.id);
  const decide = useDecideProposal(row.proposal?.approvalId ?? 'none');
  const withdraw = useWithdrawProposal(row.proposal?.approvalId ?? 'none');
  const p = row.proposal;
  const summary = (
    <p className="text-body-s text-text-secondary">
      {row.reference} · {row.affiliate.handle ? `@${row.affiliate.handle}` : row.affiliate.publicId} · <strong className="text-text-primary">{credits(row.amount)} DEMO credits</strong> · KYC at request {row.kycAtRequest.replace('_', ' ')}
    </p>
  );
  return (
    <section aria-label={`Decision for ${row.reference}`} className="flex flex-col gap-4 rounded-lg border border-border-brand bg-surface-default p-4 tablet:p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-h5 text-text-primary">{row.reference} · {p ? 'second approval' : 'decision'}</h3>
        <PayoutStatusPill status={row.status} proposal={p} />
      </header>
      <Prechecks items={row.prechecks} />
      {row.status === 'approved' ? (
        <Alert type="info" title="Approved — and nothing was paid">
          Approval only marks this request approved. Execution is disabled in this DEMO build (REAL_MONEY_ENABLED=false): nothing is transferred, credited or converted, and there is no route that marks a request paid.
        </Alert>
      ) : null}
      {row.status === 'requested' && !p ? (
        canDecide ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => setDialog('approve')} disabled={!row.canApprove} className="max-tablet:min-h-11 max-tablet:flex-1">
                Propose approval
              </Button>
              <Button variant="secondary" onClick={() => setDialog('reject')} className="max-tablet:min-h-11 max-tablet:flex-1">
                Propose rejection
              </Button>
            </div>
            {!row.canApprove ? <p className="text-caption text-text-danger">Approval is blocked until every pre-check passes. A rejection is always possible.</p> : null}
            <p className="text-caption text-text-tertiary">A rejection asks you, in the next step, why the player is told — there is no default. An approval has no player-visible reason.</p>
            <p className="text-caption text-text-tertiary">{FOUR_EYES}</p>
          </div>
        ) : (
          <p className="flex items-start gap-2 text-body-s text-text-secondary"><Lock aria-hidden className="mt-0.5 size-4 shrink-0" />Your role can read payout requests but cannot decide them (Finance and Super Admin hold the permission).</p>
        )
      ) : null}
      {p && p.status === 'pending' ? (
        <div className="flex flex-col gap-3">
          <KeyValues
            items={[
              { k: 'Proposed', v: `${p.decision === 'approve' ? 'Approve' : 'Reject'} — ${p.approvalRef}` },
              { k: 'Proposed by', v: `${p.requestedBy.name} · ${ago(p.requestedAt)}` },
              { k: 'Reason (admins only)', v: p.reason },
              ...(p.decision === 'reject' ? [{ k: 'The player will be told', v: p.reasonCategory ? `“${p.reasonCategory}”` : 'a neutral sentence (“Declined after review”)' }] : []),
              { k: 'Expires', v: p.expiresAt ? dt(p.expiresAt) : '—' },
            ]}
          />
          <RequesterNotice state={p.requesterState} note={p.requesterNote} />
          {p.yourRole === 'can_decide' ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => setDialog('confirm')} disabled={requesterBlocksApproval(p.requesterState)} className="max-tablet:min-h-11 max-tablet:flex-1">
                Confirm {p.decision === 'approve' ? 'approval' : 'rejection'}
              </Button>
              <Button variant="secondary" onClick={() => setDialog('decline')} className="max-tablet:min-h-11 max-tablet:flex-1">
                Decline the proposal
              </Button>
            </div>
          ) : p.yourRole === 'requester' ? (
            <div className="flex flex-col gap-2">
              <p className="text-body-s text-text-secondary">You proposed this — a different admin must confirm it. Nothing changes until then.</p>
              <div>
                <Button variant="secondary" size="s" onClick={() => setDialog('withdraw')} className="max-tablet:min-h-11">
                  Withdraw my proposal
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-body-s text-text-secondary">Waiting for an admin with the payout-approval permission other than {p.requestedBy.name}.</p>
          )}
        </div>
      ) : null}
      {row.history.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-label-s text-text-tertiary">Earlier proposals</p>
          <ul className="flex flex-col gap-1.5">
            {row.history.map((h) => (
              <li key={h.approvalId} className="text-caption text-text-secondary">
                {h.approvalRef} · {h.decision === 'approve' ? 'approval' : 'rejection'} proposed by {h.requestedBy.name} — {h.status}
                {h.decidedBy ? ` (${h.decidedBy.name}: ${h.decisionReason ?? '—'})` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <ProposalDialog
        open={dialog === 'approve' || dialog === 'reject'}
        onOpenChange={(o) => !o && setDialog(null)}
        decision={dialog === 'reject' ? 'reject' : 'approve'}
        title={dialog === 'approve' ? `Propose approving ${row.reference}` : `Propose rejecting ${row.reference}`}
        summary={summary}
        fourEyes={FOUR_EYES}
        onSubmit={async (v) => {
          const res = await propose.mutateAsync({
            decision: dialog === 'reject' ? 'reject' : 'approve',
            reason: v.reason,
            ...(v.reasonCategory ? { reasonCategory: v.reasonCategory } : {}),
            mfaCode: v.mfaCode,
          });
          toast({ type: 'success', title: `Proposal ${res.approvalRef} sent`, description: 'Waiting for a second admin.' });
        }}
      />
      <ReasonDialog
        open={dialog === 'confirm' || dialog === 'decline'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog === 'confirm' ? `Confirm ${p?.decision === 'approve' ? 'approval' : 'rejection'} of ${row.reference}` : `Decline the proposal for ${row.reference}`}
        description={dialog === 'confirm' && p?.decision === 'approve' ? 'The request becomes approved. Execution is disabled: nothing is paid.' : undefined}
        summary={
          <div className="flex flex-col gap-1.5">
            {summary}
            {/* the second admin sees exactly what the player will be told before confirming a rejection */}
            {dialog === 'confirm' && p?.decision === 'reject' ? <PlayerReasonLine category={p.reasonCategory} /> : null}
          </div>
        }
        fourEyes="Your own reason and a fresh authenticator code are recorded next to the proposer’s."
        confirmLabel={dialog === 'confirm' ? 'Confirm' : 'Decline'}
        confirmVariant={dialog === 'confirm' && p?.decision === 'reject' ? 'danger' : 'primary'}
        onSubmit={async (v) => {
          const res = await decide.mutateAsync({ decision: dialog === 'confirm' ? 'approve' : 'reject', reason: v.reason, mfaCode: v.mfaCode! });
          toast({ type: 'success', title: dialog === 'confirm' ? 'Decision applied' : 'Proposal declined', description: res.note });
        }}
      />
      <ReasonDialog
        open={dialog === 'withdraw'}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Withdraw your proposal"
        mfa={false}
        summary={summary}
        confirmLabel="Withdraw"
        onSubmit={async (v) => {
          await withdraw.mutateAsync({ reason: v.reason });
          toast({ type: 'success', title: 'Proposal withdrawn', description: 'The request is unchanged.' });
        }}
      />
    </section>
  );
}

export function PayoutsPage() {
  const session = useAdminSession();
  const canDecide = session.can('affiliates.payouts.approve');
  const [filter, setFilter] = React.useState<Filter>('all');
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [revealTick, bumpReveal] = useRevealToken();
  React.useEffect(() => setPage(1), [filter]);
  const query = usePayouts({ page, pageSize: PAGE_SIZE, status: filter === 'all' ? undefined : filter });

  const cols: Column<PayoutRow>[] = [
    { key: 'ref', header: 'Payout', cell: (r) => <PersonCell handle={r.affiliate.handle} publicId={r.affiliate.publicId} sub={`${r.reference} · requested ${ago(r.requestedAt)}`} /> },
    { key: 'amount', header: 'Amount', align: 'right', cell: (r) => <span className="tabular-nums">{credits(r.amount)} <span className="text-caption text-text-tertiary">DEMO</span></span> },
    { key: 'kyc', header: 'KYC at request', hideBelow: 'laptop', cell: (r) => r.kycAtRequest.replace('_', ' ') },
    {
      key: 'pre',
      header: 'Pre-checks',
      hideBelow: 'laptop',
      className: 'whitespace-normal',
      cell: (r) =>
        r.status === 'requested' ? (
          r.canApprove ? <Pill tone="success" icon={Check}>All pass</Pill> : <Pill tone="danger" icon={X}>{r.prechecks.filter((c) => !c.ok).length} blocking</Pill>
        ) : (
          <span className="text-text-tertiary">—</span>
        ),
    },
    { key: 'status', header: 'Status', className: 'whitespace-normal', cell: (r) => <PayoutStatusPill status={r.status} proposal={r.proposal} /> },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AffiliatesHeader
        crumb="Payouts"
        title="Payouts"
        description={
          <>
            Payout requests from affiliates. Two different admins decide every request, each with a written reason and a fresh authenticator code. Approval only marks a request
            approved — <strong className="text-text-primary">execution is disabled in this DEMO build</strong>; nothing is transferred or credited.
          </>
        }
        actions={<ExportButton dataset="payouts" noun="payout requests" />}
      />
      <QueryView query={query} skeleton={<PageSkeleton tiles={4} rows={6} />}>
        {(d) => {
          // nothing is pre-selected: a decision panel opens only for a request somebody chose
          const row = d.items.find((r) => r.id === selected) ?? null;
          return (
            <>
              <div className="grid grid-cols-2 gap-3 laptop:grid-cols-5">
                <GrowthKpi label="To decide" value={credits(d.kpis.toDecide.amount)} unit="DEMO" note={`${d.kpis.toDecide.count} request${d.kpis.toDecide.count === 1 ? '' : 's'}`} />
                <GrowthKpi label="Awaiting a second admin" value={count(d.kpis.awaitingSecond)} unit="proposals" note="A proposal expires after 24 h and changes nothing" demo={false} />
                <GrowthKpi label="Approved" value={credits(d.kpis.approved.amount)} unit="DEMO" note={`${d.kpis.approved.count} request${d.kpis.approved.count === 1 ? '' : 's'} · not executed`} />
                <GrowthKpi label="On hold" value={credits(d.kpis.onHold.amount)} unit="DEMO" note={`${d.kpis.onHold.count} blocked by a suspension, review or open fraud case`} />
                <div className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border-brand bg-brand-tint/30 p-4">
                  <p className="flex items-center gap-1.5 text-label-s text-text-tertiary"><Lock aria-hidden className="size-3.5" />Execution</p>
                  <p className="text-h5 text-text-primary">Disabled</p>
                  <p className="text-caption text-text-secondary">DEMO build · REAL_MONEY_ENABLED=false</p>
                </div>
              </div>

              <FilterChips
                label="Status"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'requested', label: 'To decide' },
                  { value: 'approved', label: 'Approved' },
                  { value: 'rejected', label: 'Rejected' },
                ]}
              />

              <Panel title="Payout requests" demo description="Select a request to propose, confirm or withdraw a decision · amounts are DEMO credits that were reserved from the affiliate’s commission" flush>
                <DataTable
                  caption="Payout requests"
                  columns={cols}
                  rows={d.items}
                  rowKey={(r) => r.id}
                  selectedKey={row?.id ?? null}
                  onRowClick={(r) => {
                    setSelected(r.id);
                    bumpReveal();
                  }}
                  empty={<EmptyState type="no-data" title="No payout requests" description="A request appears when an affiliate with KYC level 2 and 2FA asks for a payout of at least the published minimum." />}
                  mobileCard={(r) => (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <PersonCell handle={r.affiliate.handle} publicId={r.affiliate.publicId} sub={r.reference} />
                        <span className="text-label-l tabular-nums text-text-primary">{credits(r.amount)} DEMO</span>
                      </div>
                      <PayoutStatusPill status={r.status} proposal={r.proposal} />
                    </div>
                  )}
                  footer={<Pagination page={d.page} pageSize={d.pageSize} total={d.total} totalPages={Math.max(1, Math.ceil(d.total / d.pageSize))} onPage={setPage} noun="requests" demo />}
                />
              </Panel>

              <div className="grid gap-4 laptop:grid-cols-[1fr_380px]">
                {row ? <RevealRegion label={`Payout request ${row.reference} decision`} token={revealTick}><DecisionPanel key={row.id + (row.proposal?.approvalId ?? '')} row={row} canDecide={canDecide} /></RevealRegion> : <Panel title="Decision"><EmptyState type="no-data" title="Select a request" description={d.items.length ? 'Choose a request in the table to propose, confirm or withdraw a decision.' : 'Nothing to decide yet: a request appears here once an affiliate files one.'} /></Panel>}
                <Panel title="Payout rules" icon={Lock}>
                  <ul className="flex flex-col gap-2.5">
                    {d.rules.map((r) => (
                      <li key={r} className="flex items-start gap-2 text-body-s text-text-primary">
                        <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-text-success" />
                        {r}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3">
                    <DemoCreditsNote>{d.executionNote}</DemoCreditsNote>
                  </div>
                </Panel>
              </div>
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
