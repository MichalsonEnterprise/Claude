'use client';

/**
 * ADM-C3 · Suspicious transactions — cases on top of the AML alerts (rule-based flags from the withdrawal screening).
 * A case adds append-only notes and the existing escalate / dismiss / close decision (reason + 2FA, audited). Nothing here
 * freezes an account, holds or moves funds, or tells the player: a restriction is the existing four-eyes flow.
 */
import { caseNoteSchema, type CaseDetail, type CaseRow, type CaseView } from '@gp/shared/schemas-lite';
import { CircleHelp, EyeOff, Flag, Gauge, ShieldAlert, ShieldCheck, Wallet } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import {
  DataTable,
  FilterChips,
  KeyValues,
  KpiGrid,
  KpiTile,
  MoneyText,
  Pagination,
  Panel,
  PageStack,
  Pill,
  QueryView,
  RiskMeter,
  RevealRegion,
  RiskPill,
  StatusLine,
  Timeline,
  dt,
  count,
  useRevealToken,
  type Column,
} from '@/components/admin-b/primitives';
import { ModuleHeader } from '@/components/admin-b/primitives';
import { ReasonDialog } from '@/components/admin-b/reason-dialog';
import { Alert } from '@/components/ui/alert';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Textarea } from '@/components/ui/input';
import { SearchInput } from '@/components/ui/search-input';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { toast } from '@/components/ui/sonner';
import { useCan } from '@/lib/api/admin-b';
import { writeOutcomeUnknown } from '@/components/admin-b/reason-logic';
import {
  useAddCaseNote,
  useCaseDetail,
  useCases,
  useResolveCase,
} from '@/lib/api/admin-compliance';
import { MQ, useMediaQuery } from '@/lib/hooks/use-media-query';

import { ageLabel } from './format';

const STATUS_BADGE = {
  open: 'pending',
  under_review: 'under_review',
  escalated: 'restricted',
  resolved: 'approved',
  dismissed: 'expired',
} as const;
const STATUS_LABEL: Record<CaseRow['status'], string> = {
  open: 'Open',
  under_review: 'Under review',
  escalated: 'Escalated',
  resolved: 'Closed — no issue',
  dismissed: 'Dismissed',
};

export const CASE_VIEW_OPTIONS: { value: CaseView; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'escalated', label: 'Escalated' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
];

function FlagPills({ flags }: { flags: CaseRow['flags'] }) {
  if (flags.length === 0) return <span className="text-caption text-text-tertiary">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {flags.map((f) => (
        <Pill key={f.key} tone="warning">
          {f.label}
        </Pill>
      ))}
    </span>
  );
}

/**
 * The note floor comes from the shared schema the API validates with (`caseNoteSchema`, min 5): the button enables exactly when
 * the API would accept the text, so a 3-4 character note is never sent just to answer 400 (verify3 truth#11).
 */
export const caseNoteAccepted = (note: string): boolean => caseNoteSchema.safeParse({ note }).success;
export const CASE_NOTE_MIN = 5;

function NotesBox({ detail }: { detail: CaseDetail }) {
  const add = useAddCaseNote(detail.case.id);
  const [note, setNote] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await add.mutateAsync({ note });
      setNote('');
      toast({ type: 'success', title: 'Note added', description: 'Appended to the case file.' });
    } catch (err) {
      // A note is append-only: after a lost answer it may already be in the file, so say that instead of "try again".
      setError(
        writeOutcomeUnknown(err)
          ? 'We did not get an answer, so the note may already be in the case file. Check the notes above before adding it again.'
          : err instanceof Error
            ? err.message
            : 'The note could not be added.',
      );
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-h5 text-text-primary">Case notes</p>
      {detail.notes.length === 0 ? (
        <p className="text-body-s text-text-tertiary">No notes yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {detail.notes.map((n) => (
            <li key={n.id} className="rounded-md border border-border-subtle bg-bg-secondary p-3">
              <p className="text-body-s whitespace-pre-wrap text-text-primary">{n.note}</p>
              <p className="mt-1 text-caption text-text-tertiary">
                {n.admin} · {dt(n.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {detail.controls.canNote ? (
        <form onSubmit={submit} className="flex flex-col gap-2" noValidate>
          <Field
            label="Add a note"
            helper={`At least ${CASE_NOTE_MIN} characters. Notes are appended to the case file and can never be edited or deleted. The note text is not copied into the audit log.`}
            error={error ?? undefined}
          >
            <Textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              placeholder="What you checked, who you spoke to, what you found."
            />
          </Field>
          <div>
            <Button type="submit" size="s" loading={add.isPending} disabled={!caseNoteAccepted(note)}>
              Add note
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-caption text-text-tertiary">Your role can read case notes but not add them.</p>
      )}
    </div>
  );
}

function Decisions({ detail }: { detail: CaseDetail }) {
  const resolve = useResolveCase(detail.case.id);
  const [dialog, setDialog] = React.useState<'resolved' | 'dismissed' | 'escalated' | null>(null);
  const c = detail.case;
  const open = c.status === 'open' || c.status === 'under_review' || c.status === 'escalated';
  return (
    <div className="flex flex-col gap-2">
      <p className="text-h5 text-text-primary">Decision</p>
      {open && detail.controls.canDecide ? (
        <>
          {c.status !== 'escalated' ? (
            <Button leadingIcon={<Flag aria-hidden />} onClick={() => setDialog('escalated')}>
              Mark as escalated
            </Button>
          ) : null}
          <Button variant="secondary" leadingIcon={<ShieldCheck aria-hidden />} onClick={() => setDialog('resolved')}>
            Close — no issue
          </Button>
          <Button variant="ghost" onClick={() => setDialog('dismissed')}>
            Dismiss as false positive
          </Button>
        </>
      ) : open ? (
        <p className="text-caption text-text-tertiary">Your role can view cases but not decide them.</p>
      ) : (
        <p className="text-body-s text-text-secondary">
          This case is closed ({STATUS_LABEL[c.status]}
          {c.resolution ? ` — “${c.resolution}”` : ''}).
        </p>
      )}
      <p className="rounded-md bg-bg-secondary p-3 text-caption text-text-tertiary">{detail.controls.note}</p>
      {detail.controls.restrictionPath ? (
        <Button asChild variant="ghost" size="s">
          <Link href={detail.controls.restrictionPath}>Open the player’s restrictions</Link>
        </Button>
      ) : null}
      <ReasonDialog
        open={dialog !== null}
        onOpenChange={(o) => setDialog(o ? dialog : null)}
        title={
          dialog === 'escalated'
            ? `Mark ${c.reference} as escalated`
            : `${dialog === 'resolved' ? 'Close' : 'Dismiss'} ${c.reference}`
        }
        description={
          dialog === 'escalated'
            ? 'This only changes the case status and writes the audit log; no MLRO queue exists and nobody is notified. Do not tell the player (tipping-off). Nothing is frozen and no funds move.'
            : 'Closes the case. The linked withdrawal still needs its own Finance decision; nothing is released or frozen here.'
        }
        confirmVariant={dialog === 'escalated' ? 'danger' : 'primary'}
        confirmLabel={
          dialog === 'resolved' ? 'Close case' : dialog === 'dismissed' ? 'Dismiss case' : 'Mark as escalated'
        }
        onSubmit={async (v) => {
          const res = await resolve.mutateAsync({
            resolution: dialog ?? 'resolved',
            reason: v.reason,
            mfaCode: v.mfaCode ?? '',
          });
          toast({ type: 'success', title: `${c.reference} ${res.status}`, description: 'Recorded in the audit log.' });
        }}
      />
    </div>
  );
}

export function CaseDetailView({ id, wide }: { id: string; wide?: boolean }) {
  const detail = useCaseDetail(id);
  return (
    <QueryView query={detail} skeleton={<p className="text-body-s text-text-tertiary">Loading the case…</p>}>
      {(d) => {
        const c = d.case;
        return (
          <div className={wide ? 'grid gap-5 laptop:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.9fr)]' : 'flex flex-col gap-5'}>
            <div className="flex min-w-0 flex-col gap-3">
              <p className="text-h5 text-text-primary">Why this case exists</p>
              <FlagPills flags={c.flags} />
              <div className="flex flex-col">
                {d.checks.length === 0 ? (
                  <p className="text-body-s text-text-tertiary">
                    No individual rule checks were recorded for this alert.
                  </p>
                ) : (
                  d.checks.map((k) => (
                    <StatusLine key={k.name} ok={k.passed} label={k.label} detail={k.passed ? 'Passed' : (k.detail ?? 'Flagged')} />
                  ))
                )}
              </div>
              <KeyValues
                items={[
                  {
                    k: 'Player',
                    v: c.user ? (
                      <Link className="hover:underline" href={`/admin/users/${c.user.id}`}>
                        {c.user.handle ? `@${c.user.handle}` : c.user.publicId}
                      </Link>
                    ) : (
                      '—'
                    ),
                  },
                  { k: 'KYC level', v: d.player?.kycLevel?.replace('level_', 'Level ') ?? '—' },
                  { k: 'Declared country', v: d.player?.country ?? '—' },
                  { k: 'Account age', v: d.player?.accountAgeDays === null || d.player?.accountAgeDays === undefined ? '—' : `${d.player.accountAgeDays} d` },
                  { k: 'Raised', v: dt(c.createdAt) },
                  { k: 'Screening provider', v: d.provider ?? '—' },
                ]}
              />
              {d.player && d.player.restrictions.length > 0 ? (
                <p className="text-caption text-text-secondary">
                  Active restrictions: {d.player.restrictions.map((r) => r.label).join(', ')}
                </p>
              ) : (
                <p className="text-caption text-text-tertiary">No account restriction is active for this player.</p>
              )}
              {d.linked.map((l) => (
                <div key={l.reference} className="flex items-center justify-between gap-2 rounded-md border border-border-gold bg-gold-tint/20 p-3 text-body-s">
                  <span className="flex min-w-0 flex-col">
                    <span className="text-label-m text-text-primary">
                      {l.type === 'withdrawal' ? 'Withdrawal request' : 'Deposit'} {l.reference}
                    </span>
                    {l.address ? (
                      <span className="font-mono text-mono-s break-all text-text-tertiary">{l.address}</span>
                    ) : null}
                  </span>
                  <MoneyText value={l.amount} />
                </div>
              ))}
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <div className="flex flex-col gap-2 rounded-md border border-border-subtle bg-bg-secondary p-4">
                <p className="flex items-center justify-between text-caption text-text-secondary">
                  AML risk score {c.isDemo ? <DemoBadge size="xs" /> : null}
                </p>
                <RiskMeter score={c.score} level={c.riskLevel} factors={c.flags.map((f) => f.label)} />
              </div>
              <NotesBox detail={d} />
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <Decisions detail={d} />
              <div className="flex flex-col gap-2">
                <p className="text-h5 text-text-primary">Audit trail</p>
                {d.trail.length === 0 ? (
                  <p className="text-body-s text-text-tertiary">No decision has been recorded yet.</p>
                ) : (
                  <Timeline
                    items={d.trail.map((t) => ({
                      title: t.action.replace(/[._]/g, ' '),
                      at: dt(t.at),
                      detail: [t.actor, t.reason].filter(Boolean).join(' · ') || undefined,
                    }))}
                  />
                )}
              </div>
            </div>
          </div>
        );
      }}
    </QueryView>
  );
}

export function CasesPage() {
  const [view, setView] = React.useState<CaseView>('open');
  const [q, setQ] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<string | null>(null);
  const isLaptop = useMediaQuery(MQ.laptop, true);
  // Each control follows the permission its route needs: notes = aml.note, decisions = aml.resolve (verify2 truth#22).
  const canNote = useCan('aml.note');
  const canDecide = useCan('aml.resolve');
  const [revealTick, bumpReveal] = useRevealToken();
  React.useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const cases = useCases({ view, q: query || undefined, page, pageSize: 20 });
  const cols: Column<CaseRow>[] = [
    { key: 'ref', header: 'Case', cell: (c) => <span className="font-mono text-mono-s">{c.reference}</span> },
    {
      key: 'user',
      header: 'Player',
      cell: (c) => (
        <span className="flex items-center gap-1.5">
          {c.user ? (c.user.handle ? `@${c.user.handle}` : c.user.publicId) : '—'}
          {c.isDemo ? <DemoBadge size="xs" /> : null}
        </span>
      ),
    },
    { key: 'flags', header: 'Rule-based flags', className: 'whitespace-normal', cell: (c) => <FlagPills flags={c.flags} /> },
    {
      key: 'subject',
      header: 'Subject',
      hideBelow: 'desktop',
      cell: (c) =>
        c.subject ? (
          <span className="text-caption">
            {c.subject.reference} · <MoneyText value={c.subject.amount} unit={false} />
          </span>
        ) : (
          '—'
        ),
    },
    {
      key: 'risk',
      header: 'Risk',
      cell: (c) => (
        <span className="flex items-center gap-1.5">
          <RiskPill level={c.riskLevel} />
          <span className="text-caption text-text-tertiary">{c.score}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (c) => <StatusBadge status={STATUS_BADGE[c.status]} label={STATUS_LABEL[c.status]} size="s" />,
    },
    { key: 'notes', header: 'Notes', align: 'right', hideBelow: 'laptop', cell: (c) => <span className="text-caption text-text-secondary">{c.notes}</span> },
    { key: 'age', header: 'Age', align: 'right', hideBelow: 'laptop', cell: (c) => <span className="text-caption text-text-secondary">{ageLabel(c.createdAt)}</span> },
  ];
  return (
    <PageStack>
      <ModuleHeader
        module="Compliance"
        title="Suspicious transactions"
        description="Cases built on the AML alerts: rule-based flags from the withdrawal screening, case notes, and the escalate / dismiss decision. A case never freezes an account, holds or moves funds — those stay in the existing restriction and Finance flows."
      />
      <Alert type="security" title="Tipping-off is prohibited">
        Do not tell a player that a case or report is being considered, and do not change their experience in a way that
        reveals it. Use the neutral “Under review” account status only.
      </Alert>
      <QueryView query={cases}>
        {(d) => {
          const current = d.items.find((c) => c.id === selected) ?? d.items[0] ?? null;
          return (
            <>
              <KpiGrid>
                <KpiTile label="Open cases" icon={ShieldAlert} value={count(d.kpis.open)} unit="cases" sub={`${count(d.kpis.escalated)} escalated`} subTone={d.kpis.escalated > 0 ? 'warning' : 'neutral'} demo />
                <KpiTile label="Marked escalated" icon={Flag} value={count(d.kpis.escalated)} unit="cases" sub="Marked escalated, no further workflow in this build" demo />
                <KpiTile label="Closed (30 days)" icon={Gauge} value={count(d.kpis.closed30d)} unit="cases" sub="Closed or dismissed" demo />
                <KpiTile
                  label="Withdrawals held for review"
                  icon={Wallet}
                  value={<MoneyText value={d.kpis.heldAmount} unit />}
                  sub={`${count(d.kpis.heldWithdrawals)} withdrawal(s) linked to open cases — held, not seized`}
                  demo
                />
              </KpiGrid>
              <Panel flush title="Cases" demo actions={<span className="text-caption text-text-tertiary">Newest first</span>}>
                <div className="flex flex-col gap-3 px-4 pb-3 tablet:px-5">
                  <SearchInput
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    onClear={() => setQ('')}
                    placeholder="Search @handle, GP- id or rule"
                    aria-label="Search cases"
                  />
                  <FilterChips
                    label="Case view"
                    value={view}
                    onChange={(v) => {
                      setView(v);
                      setPage(1);
                      setSelected(null);
                    }}
                    options={CASE_VIEW_OPTIONS.map((o) => ({ ...o, count: d.counts[o.value] }))}
                  />
                </div>
                <DataTable
                  caption="Suspicious-transaction cases"
                  columns={cols}
                  rows={d.items}
                  rowKey={(c) => c.id}
                  selectedKey={current?.id ?? null}
                  onRowClick={(c) => {
                    setSelected(c.id);
                    bumpReveal();
                  }}
                  rowLabel={(c) => `Open case ${c.reference}`}
                  empty={
                    <EmptyState
                      type="no-results"
                      title={view === 'open' ? 'No open cases' : 'No cases match'}
                      description="A case appears when the withdrawal screening raises an AML alert."
                      className="py-10"
                    />
                  }
                  mobileCard={(c) => (
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-mono-s">{c.reference}</span>
                        <RiskPill level={c.riskLevel} />
                      </div>
                      <p className="text-caption text-text-secondary">
                        {c.user ? (c.user.handle ? `@${c.user.handle}` : c.user.publicId) : '—'} ·{' '}
                        {c.flags.map((f) => f.label).join(', ') || 'no rule'}
                      </p>
                      <StatusBadge status={STATUS_BADGE[c.status]} label={STATUS_LABEL[c.status]} size="s" />
                    </div>
                  )}
                  footer={<Pagination page={d.page} totalPages={Math.max(1, Math.ceil(d.total / d.pageSize))} total={d.total} pageSize={d.pageSize} onPage={setPage} noun="cases" demo />}
                />
              </Panel>
              {isLaptop && current ? (
                <RevealRegion label={`Case ${current.reference} detail`} token={revealTick}>
                  <Panel
                    title={`${current.reference} · ${current.user ? (current.user.handle ? `@${current.user.handle}` : current.user.publicId) : '—'}`}
                    icon={ShieldAlert}
                    demo={current.isDemo}
                    className="border-border-brand"
                  >
                    <CaseDetailView id={current.id} wide />
                  </Panel>
                </RevealRegion>
              ) : null}
              {!isLaptop ? (
                <Sheet open={selected !== null} onOpenChange={(o) => !o && setSelected(null)}>
                  <SheetContent side="bottom" className="max-h-[92dvh]">
                    <SheetHeader>
                      <SheetTitle>Case detail</SheetTitle>
                    </SheetHeader>
                    <SheetBody className="overflow-y-auto">{selected ? <CaseDetailView id={selected} /> : null}</SheetBody>
                  </SheetContent>
                </Sheet>
              ) : null}
              <Panel title="Rule-based flags" icon={CircleHelp} description="What each flag means. Flags come from the withdrawal screening; they are never edited here.">
                <ul className="grid gap-3 tablet:grid-cols-2">
                  {d.rules.map((r) => (
                    <li key={r.key} className="flex flex-col gap-0.5">
                      <span className="text-body-s-strong text-text-primary">{r.label}</span>
                      <span className="text-caption text-text-tertiary">{r.description}</span>
                    </li>
                  ))}
                </ul>
                {canNote && canDecide ? null : (
                  <p className="mt-3 flex items-center gap-1.5 text-caption text-text-tertiary">
                    <EyeOff aria-hidden className="size-3.5" />{' '}
                    {!canNote && !canDecide
                      ? 'Read-only: your role can view cases but not decide or add notes.'
                      : !canNote
                        ? 'Your role can decide cases but not add notes.'
                        : 'Your role can add notes but not decide cases.'}
                  </p>
                )}
              </Panel>
            </>
          );
        }}
      </QueryView>
    </PageStack>
  );
}
