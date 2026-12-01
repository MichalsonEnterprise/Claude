'use client';

import { FRAUD_CASE_STATUS_LABEL, type FraudAction } from '@gp/shared/schemas';
import { Fingerprint, Info, Lock, MessageSquarePlus, ScrollText } from 'lucide-react';
import * as React from 'react';

import { useAdminSession } from '@/components/admin-a/session';
import { DataTable, FilterChips, PageSkeleton, Pagination, Panel, Pill, QueryView, RevealRegion, useRevealToken, type Column } from '@/components/admin-b/primitives';
import { ReasonDialog } from '@/components/admin-b/reason-dialog';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { toast } from '@/components/ui/sonner';
import { useFraud, useFraudAction, useFraudCase, type FraudCaseItem } from '@/lib/api/admin-growth';
import { cn } from '@/lib/utils';

import { count, dt } from './format';
import { AffiliatesHeader, CaseStatusPill, DemoCreditsNote, ExportButton, GrowthKpi, PersonCell } from './shared';

const PAGE_SIZE = 8;
type Group = 'active' | 'closed' | 'all';

export function RiskPill({ risk }: { risk: 'high' | 'medium' }) {
  return <Pill tone={risk === 'high' ? 'danger' : 'warning'}>{risk === 'high' ? 'High · blocked' : 'Medium · held'}</Pill>;
}

/**
 * What each decision really does. "Escalate" is a STATUS only (verify wave 3, truth#6): nothing creates a Compliance case, a queue
 * item or a notification. Dismiss RELEASES a held referral (commission flows), so it needs the release permission and a fresh code.
 */
export const ESCALATE_HELP =
  'Mark as escalated. The referral stays held. Changes the case status and is written to the audit log; nobody is notified automatically.';
export const DISMISS_MISSING =
  'Dismissing a case releases the held referral, so commission can flow again. It needs the release permission (Compliance or Super Admin) and a fresh authenticator code. Your role can add notes, keep the hold, mark a case escalated and confirm fraud.';
const ACTION_COPY: Record<FraudAction, { title: string; confirm: string; help: string; mfa: boolean }> = {
  note: { title: 'Add a case note', confirm: 'Add note', help: 'Notes are append-only and visible to every reviewer.', mfa: false },
  keep_hold: { title: 'Keep the hold', confirm: 'Keep hold', help: 'The referral stays held and earns nothing; the case is monitored.', mfa: false },
  escalate: { title: 'Mark as escalated', confirm: 'Mark as escalated', help: ESCALATE_HELP, mfa: false },
  dismiss: { title: 'Dismiss with a reason', confirm: 'Dismiss', help: 'Releases the held referral (when no other flag holds it): it earns from the next accrual run. A release decision: needs your written reason and a fresh authenticator code.', mfa: true },
  confirm: { title: 'Confirm fraud', confirm: 'Confirm', help: 'Voids the referral: it never earns. Needs a fresh authenticator code. Player accounts are not touched here.', mfa: true },
};

/** The selected case: evidence, timeline and the five decisions (each with a written reason). */
export function CaseDetail({ id, canManage, canRelease }: { id: string; canManage: boolean; canRelease: boolean }) {
  const q = useFraudCase(id);
  const [action, setAction] = React.useState<FraudAction | null>(null);
  const act = useFraudAction(id);
  return (
    <QueryView query={q} skeleton={<PageSkeleton tiles={0} rows={5} />}>
      {(c) => (
        <section aria-label={`Case ${c.ref}`} className="flex flex-col gap-4 rounded-lg border border-border-subtle bg-surface-default p-4 tablet:p-5">
          <header className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <h3 className="text-h5 text-text-primary">Case {c.ref}</h3>
              <p className="text-caption text-text-tertiary">Opened {dt(c.openedAt)} by the rule engine</p>
            </div>
            <CaseStatusPill status={c.status} />
          </header>

          <div className="rounded-md border border-border-subtle bg-bg-secondary p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-label-m text-text-primary"><Fingerprint aria-hidden className="size-4 text-icon-muted" />{c.ruleLabel}</p>
              <RiskPill risk={c.risk} />
            </div>
            <p className="mt-1 text-body-s text-text-secondary">{c.ruleDescription}</p>
            {/* one column: the case panel is narrow (420 px) and handles are long — two columns overlapped them */}
            <dl className="mt-3 grid grid-cols-1 gap-y-1 text-body-s [&_dd]:min-w-0 [&_dd]:break-all [&_dd]:text-right [&_dt]:shrink-0">
              <div className="flex justify-between gap-3"><dt className="text-text-tertiary">Affiliate</dt><dd className="text-text-primary">{c.affiliate.handle ? `@${c.affiliate.handle}` : c.affiliate.publicId}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-text-tertiary">Invited player</dt><dd className="text-text-primary">{c.referred.handle ? `@${c.referred.handle}` : c.referred.publicId}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-text-tertiary">Referral</dt><dd className="text-text-primary">{c.referralStatus === 'under_review' ? 'Held' : c.referralStatus === 'void' ? 'Void' : 'Active'}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-text-tertiary">Affiliate’s referrals</dt><dd className="text-text-primary">{c.referrerSummary.players} · {c.referrerSummary.held} held · {c.referrerSummary.voided} void</dd></div>
              {Object.entries(c.evidence).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3"><dt className="text-text-tertiary">{k.replace(/[_-]+/g, ' ').replace(/([A-Z])/g, ' $1').toLowerCase()}</dt><dd className="font-mono text-mono-s text-text-primary">{String(v)}</dd></div>
              ))}
            </dl>
          </div>

          <div>
            <h4 className="mb-2 text-label-m text-text-primary">Timeline</h4>
            <ol className="flex flex-col gap-2.5">
              {c.timeline.map((e, i) => (
                <li key={i} className="flex flex-col gap-0.5 border-l-2 border-border-default pl-3">
                  <p className="text-body-s text-text-primary">{e.text}</p>
                  <p className="text-caption text-text-tertiary">{e.by} · {dt(e.at)}</p>
                </li>
              ))}
            </ol>
          </div>

          {c.otherCases.length > 0 ? (
            <p className="text-caption text-text-tertiary">Other cases of this affiliate: {c.otherCases.map((o) => `${o.ref} (${FRAUD_CASE_STATUS_LABEL[o.status].toLowerCase()})`).join(' · ')}</p>
          ) : null}

          <p className="flex items-start gap-2 rounded-md bg-status-info-tint p-3 text-caption text-text-info"><Info aria-hidden className="mt-0.5 size-4 shrink-0" />{c.policy}</p>

          {canManage ? (
            <div className="flex flex-col gap-2">
              {!c.closed ? (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="secondary" onClick={() => setAction('keep_hold')} disabled={c.status === 'monitoring'} className="max-tablet:min-h-11">Keep hold</Button>
                    <Button variant="secondary" onClick={() => setAction('escalate')} disabled={c.status === 'escalated'} className="max-tablet:min-h-11">Mark as escalated</Button>
                  </div>
                  <p className="text-caption text-text-tertiary" data-testid="escalate-help">{ESCALATE_HELP}</p>
                  {canRelease ? (
                    <Button variant="secondary" onClick={() => setAction('dismiss')} disabled={!c.canDismiss} title={!c.canDismiss ? 'A blocking rule cannot be dismissed' : undefined} className="max-tablet:min-h-11">Dismiss with reason · release the hold</Button>
                  ) : (
                    <p role="note" className="flex items-start gap-2 rounded-md bg-bg-secondary p-3 text-caption text-text-secondary" data-testid="dismiss-missing"><Lock aria-hidden className="mt-0.5 size-4 shrink-0" />{DISMISS_MISSING}</p>
                  )}
                  <Button variant="danger" onClick={() => setAction('confirm')} className="max-tablet:min-h-11">Confirm fraud · void the referral</Button>
                </>
              ) : (
                <p className="text-body-s text-text-secondary">Closed by {c.decidedBy ?? '—'} on {dt(c.decidedAt)}: “{c.decisionReason}”. A closed case takes notes only.</p>
              )}
              <Button variant="ghost" onClick={() => setAction('note')} leadingIcon={<MessageSquarePlus aria-hidden />} className="max-tablet:min-h-11">Add a note</Button>
              <p className="text-caption text-text-tertiary">Every decision needs a reason and is written to the audit log.{!c.canDismiss && !c.closed ? ' Blocking rules (self-referral, shared wallet) can be confirmed, never dismissed.' : ''}</p>
            </div>
          ) : (
            <p className="flex items-start gap-2 text-body-s text-text-secondary"><Lock aria-hidden className="mt-0.5 size-4 shrink-0" />Your role can read fraud cases but not decide them.</p>
          )}

          {action ? (
            <ReasonDialog
              open
              onOpenChange={(o) => !o && setAction(null)}
              title={`${ACTION_COPY[action].title} · ${c.ref}`}
              description={ACTION_COPY[action].help}
              mfa={ACTION_COPY[action].mfa}
              confirmLabel={ACTION_COPY[action].confirm}
              confirmVariant={action === 'confirm' ? 'danger' : 'primary'}
              reasonPlaceholder="What did you check? Written to the case and the audit log."
              onSubmit={async (v) => {
                const res = await act.mutateAsync({ action, reason: v.reason, ...(v.mfaCode ? { mfaCode: v.mfaCode } : {}) });
                toast({ type: 'success', title: `${res.ref}: ${FRAUD_CASE_STATUS_LABEL[res.status]}`, description: res.effect });
              }}
            />
          ) : null}
        </section>
      )}
    </QueryView>
  );
}

export function FraudPage() {
  const session = useAdminSession();
  const canManage = session.can('affiliates.manage');
  const canRelease = session.can('affiliates.release');
  const [group, setGroup] = React.useState<Group>('active');
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [revealTick, bumpReveal] = useRevealToken();
  React.useEffect(() => setPage(1), [group]);
  const query = useFraud({ page, pageSize: PAGE_SIZE, group: group === 'all' ? undefined : group });

  const cols: Column<FraudCaseItem>[] = [
    { key: 'ref', header: 'Case', cell: (r) => <PersonCell handle={r.affiliate.handle} publicId={r.affiliate.publicId} sub={r.ref} /> },
    { key: 'signal', header: 'Signal', className: 'whitespace-normal', cell: (r) => <span className="flex flex-col"><span className="text-label-m text-text-primary">{r.ruleLabel}</span><span className="text-caption text-text-tertiary">{r.referred.handle ? `@${r.referred.handle}` : r.referred.publicId} · {r.referralStatus === 'under_review' ? 'held' : r.referralStatus === 'void' ? 'void' : 'active'}</span></span> },
    { key: 'risk', header: 'Risk', hideBelow: 'laptop', cell: (r) => <RiskPill risk={r.risk} /> },
    { key: 'status', header: 'Status', cell: (r) => <CaseStatusPill status={r.status} /> },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AffiliatesHeader
        crumb="Fraud detection"
        title="Fraud detection"
        description={
          <>
            Signals that suggest manipulated referrals: self-referrals, shared wallets, network-address and device clusters. A case holds <em>commission</em> only — player balances,
            accounts and game results are never changed here. Decisions are made by a person, with a reason.
          </>
        }
        actions={<ExportButton dataset="fraud" noun="fraud cases" />}
      />
      <QueryView query={query} skeleton={<PageSkeleton tiles={4} rows={6} />}>
        {(d) => {
          // nothing is selected until a person picks a case: no decision panel is pre-opened for a case nobody chose
          const row = d.items.find((r) => r.id === selected) ?? null;
          return (
            <>
              <div className="grid grid-cols-2 gap-3 laptop:grid-cols-4">
                <GrowthKpi label="Open cases" value={d.kpis.open} unit="cases" demo={false} note={`${d.kpis.high} high (blocked) · ${d.kpis.medium} medium (held)`} />
                <GrowthKpi label="Referrals on hold" value={d.kpis.heldReferrals} unit="referrals" demo={false} note="Earn nothing until a person clears them" />
                <GrowthKpi label="Referrals voided · 30 d" value={d.kpis.voided30} unit="referrals" demo={false} note="Self-referral or shared wallet at sign-up" />
                <GrowthKpi label="Affiliates with open cases" value={d.kpis.affiliatesWithCases} unit="affiliates" demo={false} note="Their payout requests cannot be approved" />
              </div>

              <div className="grid gap-4 laptop:grid-cols-[1fr_420px]">
                <div className="flex min-w-0 flex-col gap-4">
                  <FilterChips
                    label="Cases"
                    value={group}
                    onChange={setGroup}
                    options={[
                      { value: 'active', label: 'Open', count: d.kpis.open },
                      { value: 'closed', label: 'Closed' },
                      { value: 'all', label: 'All' },
                    ]}
                  />
                  <Panel title="Cases" demo description="Sorted by severity — a rule fires, a person decides" flush>
                    <DataTable
                      caption="Fraud cases"
                      columns={cols}
                      rows={d.items}
                      rowKey={(r) => r.id}
                      selectedKey={row?.id ?? null}
                      onRowClick={(r) => {
                        setSelected(r.id);
                        bumpReveal();
                      }}
                      empty={<EmptyState type="no-data" title={group === 'closed' ? 'No closed cases yet' : 'No open cases'} description="A case opens automatically when a referral fraud rule fires at sign-up." />}
                      mobileCard={(r) => (
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-start justify-between gap-2"><PersonCell handle={r.affiliate.handle} publicId={r.affiliate.publicId} sub={`${r.ref} · ${r.ruleLabel}`} /><CaseStatusPill status={r.status} /></div>
                          <RiskPill risk={r.risk} />
                        </div>
                      )}
                      footer={<Pagination page={d.page} pageSize={d.pageSize} total={d.total} totalPages={Math.max(1, Math.ceil(d.total / d.pageSize))} onPage={setPage} noun="cases" demo />}
                    />
                  </Panel>
                  <Panel title="Case outcomes · last 90 days" demo description={`Median time to a decision ${d.outcomes.medianHours ? `${d.outcomes.medianHours} h` : '—'}`}>
                    <div className="grid grid-cols-3 gap-3">
                      {[
                        { l: 'Confirmed', n: d.outcomes.confirmed, s: 'referral voided', tone: 'text-text-danger' },
                        { l: 'Dismissed', n: d.outcomes.dismissed, s: 'released in full', tone: 'text-text-success' },
                        { l: 'Escalated', n: d.outcomes.escalated, s: 'marked escalated, still open', tone: 'text-text-warning' },
                      ].map((o) => (
                        <div key={o.l} className="rounded-md border border-border-subtle bg-bg-secondary p-3">
                          <p className="text-overline uppercase text-text-tertiary">{o.l}</p>
                          <p className={cn('text-h4 tabular-nums', o.tone)}>{count(o.n)}</p>
                          <p className="text-caption text-text-tertiary">{o.s}</p>
                        </div>
                      ))}
                    </div>
                  </Panel>
                </div>
                <div className="min-w-0">{row ? <RevealRegion label={`Fraud case ${row.ref} detail`} token={revealTick}><CaseDetail key={row.id + row.status} id={row.id} canManage={canManage} canRelease={canRelease} /></RevealRegion> : <Panel title="Case"><EmptyState type="no-data" title="No case selected" description="Select a case to see its evidence and timeline." /></Panel>}</div>
              </div>

              <Panel title="Detection rules" icon={ScrollText} description="Rules open cases; none of them penalises a player by itself. Rules are an engineering change, not an admin setting: nobody can switch one off here.">
                <ul className="grid gap-x-8 gap-y-4 laptop:grid-cols-2">
                  {d.rules.map((r) => (
                    <li key={r.rule} className="flex flex-col gap-0.5">
                      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-label-l text-text-primary">{r.label}</span><Pill tone={r.severity === 'block' ? 'danger' : 'warning'}>{r.severity === 'block' ? 'Blocks' : 'Holds'}</Pill></div>
                      <p className="text-body-s text-text-secondary">{r.description}</p>
                      <p className="text-caption text-text-tertiary">{r.effect} · {count(r.flags30)} flag{r.flags30 === 1 ? '' : 's'} in 30 d · {count(r.open)} open</p>
                    </li>
                  ))}
                </ul>
                <div className="mt-4"><DemoCreditsNote>Holding or voiding a referral changes commission only. A decision on a player account is made in User Management with a reason and 2FA.</DemoCreditsNote></div>
              </Panel>
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
