'use client';

/**
 * ADM-C4 · Sanctions screening against a provider interface. NO live provider is connected in this build: the only
 * adapter is a clearly labelled DEMO list, every result says so, and "no match" is never presented as a clean screening
 * by a real provider. A potential match is dismissed (reason + 2FA) or confirmed through a four-eyes request; confirming
 * records the decision and never freezes an account.
 */
import type { SanctionsView, ScreeningRow } from '@gp/shared/schemas-lite';
import { Database, Lock, Play, Scale, ShieldAlert, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import {
  DataTable,
  FilterChips,
  KeyValues,
  KpiGrid,
  KpiTile,
  ModuleHeader,
  Pagination,
  PageStack,
  Panel,
  Pill,
  QueryView,
  RevealRegion,
  count,
  dt,
  useRevealToken,
  type Column,
} from '@/components/admin-b/primitives';
import { ReasonDialog, type ReasonValues } from '@/components/admin-b/reason-dialog';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input } from '@/components/ui/input';
import { SearchInput } from '@/components/ui/search-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';
import { useCan } from '@/lib/api/admin-b';
import {
  useDismissScreening,
  useRequestConfirm,
  useRunScreening,
  useSanctions,
} from '@/lib/api/admin-compliance';
import { newIdempotencyKey } from '@/lib/api/client';
import { PreflightError } from '@/components/admin-b/reason-logic';
import { useResetOnOpen } from '@/components/admin-b/use-open-reset';

import { SCREENING_STATUS_TONE } from './format';
import { FOUR_EYES_NOTICE, RequestList } from './shared';

export const SANCTIONS_VIEW_OPTIONS: { value: SanctionsView; label: string }[] = [
  { value: 'needs_review', label: 'Needs review' },
  { value: 'address_hits', label: 'Address hits' },
  { value: 'confirmed', label: 'Confirmed matches' },
  { value: 'dismissed', label: 'Dismissed' },
  { value: 'all', label: 'All screenings' },
];

/** A rule found before anything is sent: shown on the form, the typed authenticator code is kept (verify3 truth#10). */
const invalid = (message: string) => new PreflightError(message, 'form');

/** The shortest subject the screening accepts (the API refuses less). */
export const SCREENING_SUBJECT_MIN = 3;

/** Why the screening cannot run yet — known from the subject field alone, so the confirm button waits. */
export const screeningBlockedBecause = (subject: string): string | null =>
  subject.trim().length < SCREENING_SUBJECT_MIN ? `Enter at least ${SCREENING_SUBJECT_MIN} characters to screen.` : null;

function RunScreeningDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const run = useRunScreening();
  const [type, setType] = React.useState<'name' | 'address'>('name');
  const [subject, setSubject] = React.useState('');
  const [player, setPlayer] = React.useState('');
  const [idem, setIdem] = React.useState(() => newIdempotencyKey());
  useResetOnOpen(open, () => {
    setType('name');
    setSubject('');
    setPlayer('');
    setIdem(newIdempotencyKey());
  });
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      blockedBecause={screeningBlockedBecause(subject)}
      title="Run a screening"
      description="Checks ONE name or address against the DEMO list. A result of “no match in DEMO list” does not clear anyone — no live sanctions provider is connected."
      confirmLabel="Run screening"
      reasonPlaceholder="Why this screening is being run (for the audit log)."
      onSubmit={async (v: ReasonValues) => {
        const blocked = screeningBlockedBecause(subject);
        if (blocked) throw invalid(blocked);
        const res = await run.mutateAsync({
          subjectType: type,
          subject: subject.trim(),
          player: player.trim() || undefined,
          reason: v.reason,
          mfaCode: v.mfaCode ?? '',
          idempotencyKey: idem,
        });
        toast({
          type: res.screening.status === 'needs_review' ? 'warning' : 'info',
          title: `${res.screening.reference} · ${res.screening.statusLabel}`,
          description:
            res.screening.status === 'needs_review'
              ? 'A potential match needs review.'
              : 'Not found in the DEMO list. This is not a clean result from a real provider.',
        });
      }}
    >
      <Field label="What to screen">
        <Select value={type} onValueChange={(v) => setType(v as 'name' | 'address')}>
          <SelectTrigger aria-label="What to screen">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="name">A name (person or entity)</SelectItem>
            <SelectItem value="address">A wallet address</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field label={type === 'name' ? 'Name' : 'Address'} helper={type === 'name' ? 'As written on the document, in any order.' : '0x… address of a withdrawal destination.'}>
        <Input value={subject} onChange={(e) => setSubject(e.target.value)} autoComplete="off" spellCheck={false} maxLength={200} />
      </Field>
      <Field label="Link to a player (optional)" helper="@handle or GP- id. Only labels the result — the player is not changed.">
        <Input value={player} onChange={(e) => setPlayer(e.target.value)} autoComplete="off" spellCheck={false} maxLength={60} />
      </Field>
    </ReasonDialog>
  );
}

function ComparePanel({ s, canRequest }: { s: ScreeningRow; canRequest: boolean }) {
  const dismiss = useDismissScreening(s.id);
  const confirm = useRequestConfirm(s.id);
  const [dialog, setDialog] = React.useState<'dismiss' | 'confirm' | null>(null);
  const [idem, setIdem] = React.useState(() => newIdempotencyKey());
  React.useEffect(() => {
    if (dialog === 'confirm') setIdem(newIdempotencyKey());
  }, [dialog]);
  return (
    <Panel
      title={`${s.reference} · ${s.subjectType === 'address' ? 'Address' : 'Name'} screening`}
      icon={Scale}
      demo={s.isDemo}
      className="border-border-brand"
    >
      <div className="grid gap-5 laptop:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          <KeyValues
            items={[
              { k: 'Screened', v: <span className="break-all">{s.subject}</span> },
              { k: 'Matched entry', v: s.matchedEntry ? <span className="break-all">{s.matchedEntry}</span> : 'None found' },
              { k: 'Basis', v: s.basis ?? '—' },
              { k: 'Similarity', v: s.score === null ? '—' : `${s.score} %` },
              { k: 'List', v: s.list ?? '—' },
              { k: 'Provider', v: `${s.provider} · ${s.providerLive ? 'live' : 'no live provider connected'}` },
              { k: 'Player', v: s.user ?? '—' },
              { k: 'Run by', v: `${s.requestedBy} · ${dt(s.createdAt)}` },
            ]}
          />
          {s.decisionReason ? (
            <p className="text-body-s text-text-secondary">
              <span className="text-text-tertiary">Decision ({dt(s.decidedAt)}): </span>
              {s.decisionReason}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-2 rounded-md border border-border-subtle bg-surface-raised p-4">
          <p className="text-h5 text-text-primary">Decision</p>
          {s.status === 'needs_review' ? (
            s.pendingRequest ? (
              <p className="text-body-s text-text-secondary">
                A request to confirm this match ({s.pendingRequest}) is waiting for a second admin.
              </p>
            ) : canRequest ? (
              <>
                <Button variant="secondary" onClick={() => setDialog('dismiss')}>
                  Dismiss as false positive
                </Button>
                <Button variant="danger" onClick={() => setDialog('confirm')}>
                  Request confirmation (four-eyes)
                </Button>
                <p className="text-caption text-text-tertiary">
                  Both need a written reason and your 2FA code. Confirming needs a second admin and only records the
                  decision — it does not freeze the account; a restriction is a separate four-eyes request.
                </p>
              </>
            ) : (
              <p className="text-caption text-text-tertiary">Your role can view screenings but not decide them.</p>
            )
          ) : (
            <p className="text-body-s text-text-secondary">{s.statusLabel}.</p>
          )}
          {s.status === 'no_match' ? (
            <p className="text-caption text-text-tertiary">
              Not found in the DEMO list. No live provider is connected, so this is not a clean screening by a real
              provider.
            </p>
          ) : null}
        </div>
      </div>
      <ReasonDialog
        open={dialog === 'dismiss'}
        onOpenChange={(o) => setDialog(o ? 'dismiss' : null)}
        title={`Dismiss ${s.reference}`}
        description="Records the match as a false positive. Policy: dismiss only when at least one strong identifier clearly differs."
        confirmLabel="Dismiss match"
        onSubmit={async (v) => {
          await dismiss.mutateAsync({ reason: v.reason, mfaCode: v.mfaCode ?? '' });
          toast({ type: 'success', title: `${s.reference} dismissed`, description: 'Recorded in the audit log.' });
        }}
      />
      <ReasonDialog
        open={dialog === 'confirm'}
        onOpenChange={(o) => setDialog(o ? 'confirm' : null)}
        title={`Confirm ${s.reference} as a match`}
        description="Sends a request for a second admin. Approving records the match as confirmed; it does not freeze the account or move funds."
        fourEyes={FOUR_EYES_NOTICE}
        confirmLabel="Send for approval"
        confirmVariant="danger"
        onSubmit={async (v) => {
          await confirm.mutateAsync({ reason: v.reason, mfaCode: v.mfaCode ?? '', idempotencyKey: idem });
          toast({ type: 'success', title: 'Request sent', description: 'A different admin must approve it.' });
        }}
      />
    </Panel>
  );
}

export function SanctionsPage() {
  const [view, setView] = React.useState<SanctionsView>('needs_review');
  const [q, setQ] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [runOpen, setRunOpen] = React.useState(false);
  // Dismiss and "request confirmation" are aml.resolve routes; running a screening is aml.screen (verify2 truth#22).
  const canResolve = useCan('aml.resolve');
  const [revealTick, bumpReveal] = useRevealToken();
  React.useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const data = useSanctions({ view, q: query || undefined, page, pageSize: 20 });
  const cols: Column<ScreeningRow>[] = [
    { key: 'ref', header: 'Ref', cell: (s) => <span className="font-mono text-mono-s">{s.reference}</span> },
    {
      key: 'subject',
      header: 'Screened',
      className: 'max-w-64 truncate',
      cell: (s) => (
        <span className="flex flex-col">
          <span className="truncate">{s.subject}</span>
          {s.user ? <span className="text-caption text-text-tertiary">{s.user}</span> : null}
        </span>
      ),
    },
    { key: 'match', header: 'Matched against', hideBelow: 'laptop', cell: (s) => s.matchedEntry ?? <span className="text-text-tertiary">—</span> },
    { key: 'score', header: 'Score', align: 'right', cell: (s) => (s.score === null ? '—' : `${s.score} %`) },
    {
      key: 'status',
      header: 'Status',
      cell: (s) => <Pill tone={SCREENING_STATUS_TONE[s.status]}>{s.statusLabel}</Pill>,
    },
    { key: 'at', header: 'Run (UTC)', hideBelow: 'desktop', cell: (s) => <span className="text-caption text-text-tertiary">{dt(s.createdAt)}</span> },
  ];
  return (
    <PageStack>
      <ModuleHeader
        module="Compliance"
        title="Sanctions screening"
        description="Screening workflow against a provider interface. Confirming a match is a four-eyes request and never freezes an account by itself."
        actions={
          // Only offered when the API says this role may run one (aml.screen): unknown (not loaded yet) counts as "no".
          data.data?.controls.canRun ? (
            <Button size="s" leadingIcon={<Play aria-hidden />} onClick={() => setRunOpen(true)}>
              Run a screening
            </Button>
          ) : undefined
        }
      />
      <RunScreeningDialog open={runOpen} onOpenChange={setRunOpen} />
      <QueryView query={data}>
        {(d) => {
          const current = d.items.find((s) => s.id === selected) ?? null;
          return (
            <>
              <Alert type="warning" title={d.provider.statusLabel}>
                {d.provider.note} {d.honesty}
              </Alert>
              {d.controls.canRun ? null : (
                <p className="flex items-center gap-1.5 text-caption text-text-tertiary" data-testid="screening-run-note">
                  <Lock aria-hidden className="size-3.5 shrink-0" />
                  Your role can view screenings but not run one: running a screening needs the “Run sanctions screenings” permission.
                </p>
              )}
              <div className="grid gap-3 tablet:grid-cols-2 laptop:grid-cols-4">
                {d.lists.map((l) => (
                  <div key={l.name} className="flex flex-col gap-1.5 rounded-lg border border-border-subtle bg-surface-default p-4">
                    <p className="flex items-center gap-2 text-body-s-strong text-text-primary">
                      <Database aria-hidden className="size-4 text-icon-muted" />
                      <span className="min-w-0">{l.name}</span>
                      <DemoBadge size="xs" />
                    </p>
                    <p className="text-caption text-text-tertiary">
                      Version {l.version} · {count(l.entries)} entries · updated {dt(l.updatedAt)}
                    </p>
                    <p className="text-caption text-text-warning">Fictional entries — not a real sanctions list.</p>
                  </div>
                ))}
              </div>
              <KpiGrid>
                <KpiTile label="Screenings run (30 days)" icon={ShieldCheck} value={count(d.kpis.screened30d)} unit="runs" sub="Manual runs against the DEMO list" demo />
                <KpiTile label="Potential matches to review" icon={ShieldAlert} value={count(d.kpis.needsReview)} unit="matches" subTone={d.kpis.needsReview > 0 ? 'warning' : 'neutral'} sub="Waiting for a decision" demo />
                <KpiTile label="Confirmed matches" icon={Scale} value={count(d.kpis.confirmed)} unit="matches" sub="Recorded after four-eyes approval" demo />
                <KpiTile label="Address hits (open alerts)" icon={Database} value={count(d.kpis.addressHits)} unit="alerts" sub="From withdrawal screening — see Cases" demo />
              </KpiGrid>
              <Panel flush title="Screening results" demo>
                <div className="flex flex-col gap-3 px-4 pb-3 tablet:px-5">
                  <SearchInput value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ('')} placeholder="Search screened value, player or entry" aria-label="Search screenings" />
                  <FilterChips
                    label="Screening view"
                    value={view}
                    onChange={(v) => {
                      setView(v);
                      setPage(1);
                      setSelected(null);
                    }}
                    options={SANCTIONS_VIEW_OPTIONS.map((o) => ({ ...o, count: d.counts[o.value] }))}
                  />
                </div>
                {view === 'address_hits' ? (
                  d.addressHits.length === 0 ? (
                    <EmptyState type="no-results" title="No open address hits" description="A sanctions-list hit on a withdrawal destination raises an AML alert." className="py-10" />
                  ) : (
                    <ul className="divide-y divide-border-subtle">
                      {d.addressHits.map((a) => (
                        <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 tablet:px-5">
                          <span className="flex flex-col">
                            <span className="text-body-s-strong text-text-primary">
                              {a.reference} · {a.user ?? 'unknown player'}
                            </span>
                            <span className="text-caption text-text-tertiary">
                              {a.withdrawal ?? 'no withdrawal'} · risk {a.riskLevel} · {a.status.replace('_', ' ')} · {dt(a.createdAt)}
                            </span>
                          </span>
                          <Button asChild size="s" variant="ghost">
                            <Link href="/admin/compliance/cases">Open in Cases</Link>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )
                ) : (
                  <DataTable
                    caption="Sanctions screenings"
                    columns={cols}
                    rows={d.items}
                    rowKey={(s) => s.id}
                    selectedKey={current?.id ?? null}
                    onRowClick={(s) => {
                      setSelected(s.id);
                      bumpReveal();
                    }}
                    rowLabel={(s) => `Open sanctions screening ${s.reference}`}
                    empty={
                      <EmptyState
                        type="no-results"
                        title={view === 'needs_review' ? 'Nothing waiting for review' : 'No screenings match'}
                        description="Run a screening to check a name or an address against the DEMO list."
                        className="py-10"
                      />
                    }
                    mobileCard={(s) => (
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-mono-s">{s.reference}</span>
                          <Pill tone={SCREENING_STATUS_TONE[s.status]}>{s.statusLabel}</Pill>
                        </div>
                        <p className="truncate text-caption text-text-secondary">{s.subject}</p>
                      </div>
                    )}
                    footer={<Pagination page={d.page} totalPages={Math.max(1, Math.ceil(d.total / d.pageSize))} total={d.total} pageSize={d.pageSize} onPage={setPage} noun="screenings" demo />}
                  />
                )}
              </Panel>
              {current ? (
                <RevealRegion label={`Screening ${current.reference} detail`} token={revealTick}>
                  <ComparePanel s={current} canRequest={canResolve} />
                </RevealRegion>
              ) : null}
              <Panel title="Confirmation requests" description="Four-eyes: a different admin must approve each one." demo>
                <RequestList rows={d.requests} scope="compliance" empty="No confirmation requests yet." />
              </Panel>
            </>
          );
        }}
      </QueryView>
    </PageStack>
  );
}
