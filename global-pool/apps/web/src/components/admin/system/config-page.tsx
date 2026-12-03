'use client';

/**
 * ADM-S6 · System configuration — the admin side of the operational settings store: maintenance mode (four-eyes), status
 * banner messages, the operator-reported web state, incidents and operational feature flags (four-eyes). Every write needs
 * a written reason and a fresh 2FA code; the store writes its own audit row. REAL_MONEY_ENABLED is displayed read-only and
 * has no control, request or endpoint: it can never be changed from here. Maintenance mode informs players — it does not stop
 * a server route by itself.
 */
import {
  INCIDENT_IMPACTS,
  INCIDENT_STATUSES,
  MAINTENANCE_AFFECTS,
  MAINTENANCE_AFFECT_LABEL,
  SYSTEM_COMPONENT_KEYS,
  SYSTEM_REASON_CATEGORIES,
  maintenanceValueSchema,
  noticeValueSchema,
  type FeatureFlagRow,
  type IncidentRowView,
  type MaintenanceAffect,
  type NoticeValue,
  type SystemConfigResponse,
} from '@gp/shared/schemas';
import { Construction, Flag, History, Lock, Megaphone, Plus, Siren, Trash2, Wrench } from 'lucide-react';
import * as React from 'react';

import {
  DataTable,
  PageStack,
  Panel,
  Pill,
  QueryView,
  Timeline,
  dt,
  type Column,
} from '@/components/admin-b/primitives';
import { ReasonDialog, type ReasonValues } from '@/components/admin-b/reason-dialog';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CheckboxField } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SwitchField } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import {
  useCreateIncident,
  useRequestFlag,
  useRequestMaintenance,
  useSystemConfig,
  useUpdateIncident,
  useWriteNotices,
  useWriteWebComponent,
} from '@/lib/api/admin-compliance';
import { PreflightError } from '@/components/admin-b/reason-logic';
import { useResetOnOpen } from '@/components/admin-b/use-open-reset';
import { newIdempotencyKey } from '@/lib/api/client';

import { isoToUtcInput, utcInputToIso } from '../compliance/format';
import { FOUR_EYES_NOTICE, RequestList } from '../compliance/shared';
import { SystemHeader } from './header';

/** A rule found before anything is sent: shown on the form, the typed authenticator code is kept (verify3 truth#10). */
const invalid = (_path: string, message: string) => new PreflightError(message, 'form');
const COMPONENT_LABEL: Record<string, string> = {
  web: 'Web app',
  api: 'API',
  chain: 'Chain RPC',
  vrf: 'Draw randomness',
  pool: 'Global Pool',
  deposits: 'Deposits',
  withdrawals: 'Withdrawals',
  games: 'Games',
};
const IMPACT_TONE = { none: 'neutral', minor: 'warning', major: 'danger', critical: 'danger' } as const;
const STATUS_LABEL = { investigating: 'Investigating', identified: 'Identified', monitoring: 'Monitoring', resolved: 'Resolved' } as const;

function ComponentChecks({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-label-m text-text-primary">Affected components</legend>
      <div className="grid grid-cols-2 gap-x-4">
        {SYSTEM_COMPONENT_KEYS.map((c) => (
          <CheckboxField
            key={c}
            label={COMPONENT_LABEL[c]}
            checked={value.includes(c)}
            onCheckedChange={(on) => onChange(on === true ? [...value, c] : value.filter((x) => x !== c))}
          />
        ))}
      </div>
    </fieldset>
  );
}

// ── maintenance (four-eyes) ────────────────────────────────────────────────────────────────────────

function MaintenanceDialog({
  open,
  onOpenChange,
  current,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  current: SystemConfigResponse['maintenance']['value'];
}) {
  const request = useRequestMaintenance();
  const [active, setActive] = React.useState(false);
  const [title, setTitle] = React.useState('');
  const [message, setMessage] = React.useState('');
  const [startsAt, setStartsAt] = React.useState('');
  const [endsAt, setEndsAt] = React.useState('');
  const [affects, setAffects] = React.useState<MaintenanceAffect[]>([]);
  const [idem, setIdem] = React.useState(() => newIdempotencyKey());
  useResetOnOpen(open, () => {
    setActive(current?.active ?? true);
    setTitle(current?.title ?? '');
    setMessage(current?.message ?? '');
    setStartsAt(isoToUtcInput(current?.startsAt));
    setEndsAt(isoToUtcInput(current?.endsAt));
    setAffects(current?.affects ?? []);
    setIdem(newIdempotencyKey());
  });
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Request a maintenance-mode change"
      description="Four-eyes: nothing changes until a second admin approves. Maintenance mode announces to players, on a banner and the status page, that the areas you tick may be affected; it does not stop any route by itself and it switches itself off at its end time."
      categories={SYSTEM_REASON_CATEGORIES}
      fourEyes={FOUR_EYES_NOTICE}
      confirmLabel="Send for approval"
      onSubmit={async (v: ReasonValues) => {
        const parsed = maintenanceValueSchema.safeParse({
          active,
          title,
          message,
          startsAt: utcInputToIso(startsAt),
          endsAt: utcInputToIso(endsAt),
          affects,
        });
        if (!parsed.success) throw invalid('/admin/system/config/maintenance-requests', parsed.error.issues[0]?.message ?? 'Check the form.');
        const res = await request.mutateAsync({
          value: parsed.data,
          reason: v.reason,
          reasonCategory: v.reasonCategory,
          mfaCode: v.mfaCode ?? '',
          idempotencyKey: idem,
        });
        toast({ type: 'success', title: `${res.request.ref} sent`, description: 'A different admin must approve it.' });
      }}
    >
      <SwitchField label="Maintenance mode on" checked={active} onCheckedChange={setActive} description="Off writes an inactive setting (the banner disappears)." />
      <Field label="Title (shown to players)">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
      </Field>
      <Field label="Message (shown to players)">
        <Textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={600} />
      </Field>
      <div className="grid gap-3 tablet:grid-cols-2">
        <Field label="Starts (UTC)" helper="Optional. Entered and shown in UTC, like every time in the console.">
          <Input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
        </Field>
        <Field label="Ends (UTC)" helper="Required while on — a real end time, in UTC.">
          <Input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
        </Field>
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-label-m text-text-primary">Announced as possibly affected</legend>
        <p className="text-caption text-text-tertiary">Announced to players; it does not stop any route by itself. The banner says these areas may be affected during the window — the real pauses are game statuses and the operational switches below. Withdrawals are never announced as affected.</p>
        <div className="grid grid-cols-2 gap-x-4">
          {MAINTENANCE_AFFECTS.map((a) => (
            <CheckboxField
              key={a}
              label={MAINTENANCE_AFFECT_LABEL[a]}
              checked={affects.includes(a)}
              onCheckedChange={(on) => setAffects(on === true ? [...affects, a] : affects.filter((x) => x !== a))}
            />
          ))}
        </div>
      </fieldset>
    </ReasonDialog>
  );
}

// ── banner messages ────────────────────────────────────────────────────────────────────────────────

function NoticesDialog({
  open,
  onOpenChange,
  current,
  version,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  current: NoticeValue[];
  version: number | null;
}) {
  const write = useWriteNotices();
  const [rows, setRows] = React.useState<NoticeValue[]>([]);
  // Re-initialised when the dialog OPENS, not whenever the status data refreshes (a new `current` array).
  useResetOnOpen(open, () => setRows(current.map((n) => ({ ...n }))));
  const update = (i: number, patch: Partial<NoticeValue>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Edit the status banner messages"
      description="These messages appear on the public status page and as a banner. One admin saves them (reason + fresh code, no second admin), so keep to plain text: links and wallet addresses are refused. Scheduled maintenance is shown only inside its announcement window; countdowns exist only for real start and end times."
      categories={SYSTEM_REASON_CATEGORIES}
      confirmLabel="Save messages"
      onSubmit={async (v: ReasonValues) => {
        for (const n of rows) {
          const ok = noticeValueSchema.safeParse(n);
          if (!ok.success) throw invalid('/admin/system/config/notices', `Message “${n.title || 'untitled'}”: ${ok.error.issues[0]?.message ?? 'check the fields'}`);
        }
        await write.mutateAsync({ notices: rows, expectedVersion: version, reason: v.reason, mfaCode: v.mfaCode ?? '' });
        toast({ type: 'success', title: 'Banner messages saved', description: 'Recorded in the audit log.' });
      }}
    >
      <div className="flex flex-col gap-4">
        {rows.length === 0 ? <p className="text-body-s text-text-tertiary">No banner messages. Add one below, or save to keep the list empty.</p> : null}
        {rows.map((n, i) => (
          <div key={n.id} className="flex flex-col gap-2 rounded-md border border-border-subtle p-3">
            <div className="grid gap-2 tablet:grid-cols-[minmax(0,1fr)_minmax(0,12rem)]">
              <Field label={`Message ${i + 1} · title`}>
                <Input value={n.title} onChange={(e) => update(i, { title: e.target.value })} maxLength={120} />
              </Field>
              <Field label="Kind">
                <Select value={n.kind} onValueChange={(v) => update(i, { kind: v as NoticeValue['kind'] })}>
                  <SelectTrigger aria-label={`Kind of message ${i + 1}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="info">Information</SelectItem>
                    <SelectItem value="scheduled_maintenance">Scheduled maintenance</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field label="Text">
              <Textarea rows={2} value={n.message} onChange={(e) => update(i, { message: e.target.value })} maxLength={600} />
            </Field>
            {n.kind === 'scheduled_maintenance' ? (
              <div className="grid gap-2 tablet:grid-cols-2">
                <Field label="Starts (UTC)">
                  <Input type="datetime-local" value={isoToUtcInput(n.startsAt)} onChange={(e) => update(i, { startsAt: utcInputToIso(e.target.value) })} />
                </Field>
                <Field label="Ends (UTC)">
                  <Input type="datetime-local" value={isoToUtcInput(n.endsAt)} onChange={(e) => update(i, { endsAt: utcInputToIso(e.target.value) })} />
                </Field>
              </div>
            ) : null}
            <div>
              <Button type="button" size="s" variant="ghost" leadingIcon={<Trash2 aria-hidden />} onClick={() => setRows((r) => r.filter((_, j) => j !== i))}>
                Remove message
              </Button>
            </div>
          </div>
        ))}
        <div>
          <Button
            type="button"
            size="s"
            variant="secondary"
            leadingIcon={<Plus aria-hidden />}
            disabled={rows.length >= 20}
            onClick={() =>
              setRows((r) => [
                ...r,
                { id: `n-${Math.random().toString(36).slice(2, 10)}`, kind: 'info', title: '', message: '', startsAt: null, endsAt: null, showFrom: null, components: [] },
              ])
            }
          >
            Add a message
          </Button>
        </div>
      </div>
    </ReasonDialog>
  );
}

// ── web component state ───────────────────────────────────────────────────────────────────────────

function WebStateDialog({ open, onOpenChange, current, version }: { open: boolean; onOpenChange: (o: boolean) => void; current: { status: string; note: string | null }; version: number | null }) {
  const write = useWriteWebComponent();
  const [status, setStatus] = React.useState('operational');
  const [note, setNote] = React.useState('');
  useResetOnOpen(open, () => {
    setStatus(current.status);
    setNote(current.note ?? '');
  });
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Set the web app state on the status page"
      description="The API cannot measure the web app itself, so its state on the public status page is reported by an operator — it is an announcement, not a measurement. One admin sets it (reason + fresh code, no second admin); the note is plain text (no links or wallet addresses)."
      categories={SYSTEM_REASON_CATEGORIES}
      confirmLabel="Save state"
      onSubmit={async (v) => {
        await write.mutateAsync({
          status: status as 'operational' | 'degraded' | 'maintenance' | 'outage',
          note: note.trim() || null,
          expectedVersion: version,
          reason: v.reason,
          mfaCode: v.mfaCode ?? '',
        });
        toast({ type: 'success', title: 'State saved', description: 'Recorded in the audit log.' });
      }}
    >
      <Field label="State">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger aria-label="Web app state">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="operational">Operational</SelectItem>
            <SelectItem value="degraded">Degraded</SelectItem>
            <SelectItem value="maintenance">Maintenance</SelectItem>
            <SelectItem value="outage">Outage</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field label="Note (optional, public)">
        <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={240} />
      </Field>
    </ReasonDialog>
  );
}

// ── incidents ──────────────────────────────────────────────────────────────────────────────────────

function IncidentCreateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const create = useCreateIncident();
  const [title, setTitle] = React.useState('');
  const [summary, setSummary] = React.useState('');
  const [message, setMessage] = React.useState('');
  const [impact, setImpact] = React.useState<(typeof INCIDENT_IMPACTS)[number]>('minor');
  const [components, setComponents] = React.useState<string[]>([]);
  const [idem, setIdem] = React.useState(() => newIdempotencyKey());
  useResetOnOpen(open, () => {
    setTitle('');
    setSummary('');
    setMessage('');
    setImpact('minor');
    setComponents([]);
    setIdem(newIdempotencyKey());
  });
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Open an incident"
      description="Publishes an incident on the public status page. Describe what players see — never internal details. One admin opens it (reason + fresh code, no second admin) and no one reviews the text first: plain text only, links and wallet addresses are refused."
      categories={SYSTEM_REASON_CATEGORIES}
      confirmLabel="Open incident"
      onSubmit={async (v) => {
        if (title.trim().length < 3 || summary.trim().length < 3 || message.trim().length < 3)
          throw invalid('/admin/system/config/incidents', 'Title, summary and the first public update are required.');
        const res = await create.mutateAsync({
          title,
          summary,
          message,
          status: 'investigating',
          impact,
          components: components as never,
          reason: v.reason,
          mfaCode: v.mfaCode ?? '',
          idempotencyKey: idem,
        });
        toast({ type: 'success', title: `${res.incident.reference} opened`, description: 'Visible on the status page.' });
      }}
    >
      <Field label="Title">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} />
      </Field>
      <Field label="Summary">
        <Input value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={600} />
      </Field>
      <Field label="Impact">
        <Select value={impact} onValueChange={(v) => setImpact(v as (typeof INCIDENT_IMPACTS)[number])}>
          <SelectTrigger aria-label="Impact">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {INCIDENT_IMPACTS.map((i) => (
              <SelectItem key={i} value={i}>
                {i[0]!.toUpperCase() + i.slice(1)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <ComponentChecks value={components} onChange={setComponents} />
      <Field label="First public update">
        <Textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={600} />
      </Field>
    </ReasonDialog>
  );
}

function IncidentUpdateDialog({ incident, open, onOpenChange }: { incident: IncidentRowView; open: boolean; onOpenChange: (o: boolean) => void }) {
  const update = useUpdateIncident(incident.id);
  const [status, setStatus] = React.useState<(typeof INCIDENT_STATUSES)[number]>('monitoring');
  const [message, setMessage] = React.useState('');
  useResetOnOpen(open, () => {
    setStatus(incident.status === 'resolved' ? 'monitoring' : incident.status);
    setMessage('');
  });
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Update ${incident.reference}`}
      description="Adds a message to the public timeline. Choose “Resolved” to close the incident."
      categories={SYSTEM_REASON_CATEGORIES}
      confirmLabel={status === 'resolved' ? 'Resolve incident' : 'Post update'}
      onSubmit={async (v) => {
        if (message.trim().length < 3) throw invalid(`/admin/system/config/incidents/${incident.id}/updates`, 'Write the public update message.');
        await update.mutateAsync({ status, message, reason: v.reason, mfaCode: v.mfaCode ?? '' });
        toast({ type: 'success', title: `${incident.reference} ${status === 'resolved' ? 'resolved' : 'updated'}`, description: 'Recorded in the audit log.' });
      }}
    >
      <Field label="Status">
        <Select value={status} onValueChange={(v) => setStatus(v as (typeof INCIDENT_STATUSES)[number])}>
          <SelectTrigger aria-label="Incident status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {INCIDENT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label="Public update">
        <Textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={600} />
      </Field>
    </ReasonDialog>
  );
}

function IncidentCard({ incident, canManage }: { incident: IncidentRowView; canManage: boolean }) {
  const [open, setOpen] = React.useState(false);
  return (
    <article aria-label={`${incident.reference} ${incident.title}`} className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-default p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="text-h6 text-text-primary">
            <span className="font-mono text-mono-s text-text-brand">{incident.reference}</span> · {incident.title}
          </h3>
          <p className="text-caption text-text-tertiary">
            {incident.summary} · started {dt(incident.startedAt)}
            {incident.components.length ? ` · ${incident.components.map((c) => COMPONENT_LABEL[c] ?? c).join(', ')}` : ''}
          </p>
        </div>
        <span className="flex items-center gap-1.5">
          <Pill tone={IMPACT_TONE[incident.impact]}>{incident.impact} impact</Pill>
          <Pill tone={incident.status === 'resolved' ? 'success' : 'warning'}>{STATUS_LABEL[incident.status]}</Pill>
        </span>
      </header>
      <Timeline items={[...incident.updates].reverse().map((u) => ({ title: STATUS_LABEL[u.status], at: dt(u.at), detail: u.message }))} />
      {canManage && incident.status !== 'resolved' ? (
        <div>
          <Button size="s" variant="secondary" className="max-tablet:min-h-11" onClick={() => setOpen(true)}>
            Post update or resolve
          </Button>
          <IncidentUpdateDialog incident={incident} open={open} onOpenChange={setOpen} />
        </div>
      ) : null}
    </article>
  );
}

// ── feature flags (four-eyes) ──────────────────────────────────────────────────────────────────────

function FlagDialog({ flag, open, onOpenChange }: { flag: FeatureFlagRow | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const request = useRequestFlag();
  const [idem, setIdem] = React.useState(() => newIdempotencyKey());
  useResetOnOpen(open, () => setIdem(newIdempotencyKey()));
  if (!flag) return null;
  const to = !flag.enabled;
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`${to ? 'Switch on' : 'Switch off'} · ${flag.label}`}
      description={flag.note}
      categories={SYSTEM_REASON_CATEGORIES}
      fourEyes={FOUR_EYES_NOTICE}
      confirmLabel="Send for approval"
      confirmVariant={to ? 'primary' : 'danger'}
      onSubmit={async (v) => {
        const res = await request.mutateAsync({
          key: flag.key,
          enabled: to,
          reason: v.reason,
          reasonCategory: v.reasonCategory,
          mfaCode: v.mfaCode ?? '',
          idempotencyKey: idem,
        });
        toast({ type: 'success', title: `${res.request.ref} sent`, description: 'A different admin must approve it.' });
      }}
    />
  );
}

const OWNER_LABEL: Record<FeatureFlagRow['controlledBy'], string> = {
  circuit_breaker: 'Circuit breaker',
  game_status: 'Game status',
  locked: 'Locked',
  not_editable: 'Not editable here',
  config: 'This page (four-eyes)',
};

export function ConfigBody({ d }: { d: SystemConfigResponse }) {
  const [maintOpen, setMaintOpen] = React.useState(false);
  const [noticesOpen, setNoticesOpen] = React.useState(false);
  const [webOpen, setWebOpen] = React.useState(false);
  const [incidentOpen, setIncidentOpen] = React.useState(false);
  const [flag, setFlag] = React.useState<FeatureFlagRow | null>(null);
  const can = d.controls.canManage;
  const m = d.maintenance;
  // Nobody ever wrote the web component: "operational" is the default, not a report (fx8 serves `neverSet`; version null is the same fact).
  const webNeverSet = d.webComponent.neverSet || d.webComponent.meta.version === null;
  const flagCols: Column<FeatureFlagRow>[] = [
    { key: 'label', header: 'Switch', cell: (f) => <span className="flex flex-col"><span className="text-body-s-strong">{f.label}</span><span className="font-mono text-mono-s text-text-tertiary">{f.key}</span></span> },
    { key: 'state', header: 'State', cell: (f) => <Pill tone={f.enabled ? 'success' : 'warning'}>{f.enabled ? 'On' : 'Off'}</Pill> },
    { key: 'owner', header: 'Controlled by', hideBelow: 'laptop', cell: (f) => <span className="text-caption text-text-secondary">{OWNER_LABEL[f.controlledBy]}</span> },
    { key: 'note', header: 'Note', hideBelow: 'desktop', className: 'max-w-80 whitespace-normal', cell: (f) => <span className="text-caption text-text-tertiary">{f.note}</span> },
    {
      key: 'act',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (f) =>
        f.pending ? (
          <Pill tone="warning">Change pending · {f.pending}</Pill>
        ) : f.editable && can ? (
          <Button size="s" variant="ghost" className="max-tablet:min-h-11" onClick={() => setFlag(f)}>
            {f.enabled ? 'Request off' : 'Request on'}
          </Button>
        ) : f.controlledBy === 'locked' ? (
          <Lock aria-label="Locked" className="size-4 text-icon-muted" />
        ) : null,
    },
  ];
  const historyCols: Column<SystemConfigResponse['history'][number]>[] = [
    { key: 'at', header: 'When (UTC)', cell: (h) => <span className="text-caption text-text-secondary">{dt(h.at)}</span> },
    { key: 'what', header: 'Change', cell: (h) => <span className="flex flex-col"><span className="text-body-s-strong">{h.label}</span><span className="font-mono text-mono-s text-text-tertiary">{h.target ?? ''}</span></span> },
    { key: 'who', header: 'Admin', cell: (h) => h.actor ?? 'system' },
    { key: 'why', header: 'Reason', hideBelow: 'laptop', className: 'max-w-96 whitespace-normal', cell: (h) => <span className="text-caption text-text-secondary">{h.reason ?? '—'}</span> },
  ];
  return (
    <>
      <MaintenanceDialog open={maintOpen} onOpenChange={setMaintOpen} current={m.value} />
      <NoticesDialog open={noticesOpen} onOpenChange={setNoticesOpen} current={d.notices.value} version={d.notices.meta.version} />
      <WebStateDialog open={webOpen} onOpenChange={setWebOpen} current={d.webComponent} version={d.webComponent.meta.version} />
      <IncidentCreateDialog open={incidentOpen} onOpenChange={setIncidentOpen} />
      <FlagDialog flag={flag} open={flag !== null} onOpenChange={(o) => !o && setFlag(null)} />

      <Alert type="regulatory" title="Real money is off — read-only">
        <span className="flex flex-wrap items-center gap-2">
          <Lock aria-hidden className="size-4" />
          <span>
            REAL_MONEY_ENABLED = <strong className="text-text-primary">false</strong> · locked by {d.realMoney.lockedBy}. {d.realMoney.note}
          </span>
        </span>
      </Alert>

      {d.requests.some((r) => r.status === 'pending') ? (
        <Panel title="Waiting for a second admin" icon={Flag} demo>
          <RequestList rows={d.requests} scope="system" onlyOpen empty="" />
        </Panel>
      ) : null}

      <div className="grid gap-5 laptop:grid-cols-2">
        <Panel
          title="Maintenance mode"
          icon={Wrench}
          description={`Version ${m.meta.version ?? '—'}${m.meta.updatedBy ? ` · updated by ${m.meta.updatedBy}` : ''}${m.meta.updatedAt ? ` · ${dt(m.meta.updatedAt)}` : ''}`}
          demo
          actions={can ? <Button size="s" variant="secondary" className="max-tablet:min-h-11" onClick={() => setMaintOpen(true)}>Request a change</Button> : null}
        >
          <div className="flex flex-col gap-3">
            <p className="flex items-center gap-2">
              <Pill tone={m.effectiveActive ? 'warning' : 'success'} icon={Construction}>
                {m.effectiveActive ? 'On right now' : m.value?.active ? 'Set, not in its window' : 'Off'}
              </Pill>
              {m.value?.endsAt ? (
                <span className="text-caption text-text-tertiary">{windowEndLabel(m.effectiveActive, m.value.endsAt)}</span>
              ) : null}
            </p>
            {m.value ? (
              <div className="rounded-md bg-surface-raised p-3" data-testid="maintenance-setting">
                {m.effectiveActive ? null : (
                  <p className="mb-1 text-overline uppercase text-text-tertiary">Last setting (not announced now)</p>
                )}
                <p className="text-body-s-strong text-text-primary">{m.value.title}</p>
                <p className="text-body-s text-text-secondary">{m.value.message}</p>
                {m.value.affects.length ? (
                  <p className="mt-1 text-caption text-text-tertiary">Announced as possibly affected (nothing is switched off by it): {m.value.affects.map((a) => MAINTENANCE_AFFECT_LABEL[a]).join(', ')}</p>
                ) : null}
              </div>
            ) : (
              <p className="text-body-s text-text-tertiary">No maintenance setting has been written yet.</p>
            )}
            <p className="text-caption text-text-tertiary">{m.informsOnly}</p>
            {!can ? <p className="text-caption text-text-tertiary">Your role can view this but not change it.</p> : null}
          </div>
        </Panel>
        <Panel
          title="Status banner messages"
          icon={Megaphone}
          description={`Version ${d.notices.meta.version ?? '—'}${d.notices.meta.updatedBy ? ` · updated by ${d.notices.meta.updatedBy}` : ''}`}
          demo
          actions={can ? <Button size="s" variant="secondary" className="max-tablet:min-h-11" onClick={() => setNoticesOpen(true)}>Edit messages</Button> : null}
        >
          {d.notices.value.length === 0 ? (
            <p className="text-body-s text-text-tertiary">No banner messages are set.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {d.notices.value.map((n) => (
                <li key={n.id} className="rounded-md bg-surface-raised p-3">
                  <p className="flex items-center gap-2 text-body-s-strong text-text-primary">
                    {n.title}
                    <Pill tone="neutral">{n.kind === 'scheduled_maintenance' ? 'Scheduled maintenance' : 'Information'}</Pill>
                  </p>
                  <p className="text-body-s text-text-secondary">{n.message}</p>
                  {n.startsAt ? <p className="text-caption text-text-tertiary">{dt(n.startsAt)}{n.endsAt ? ` → ${dt(n.endsAt)}` : ''}</p> : null}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
            <p className="text-body-s text-text-secondary">
              Web app on the status page: <strong className="text-text-primary">{d.webComponent.status}</strong>
              <span className="text-text-tertiary"> ({webNeverSet ? 'operator-reported; never set' : 'operator-reported'})</span>
              {d.webComponent.note ? ` · ${d.webComponent.note}` : ''}
              <span className="block text-caption text-text-tertiary">{d.webComponent.sourceLabel}</span>
            </p>
            {can ? (
              <Button size="s" variant="ghost" className="max-tablet:min-h-11" onClick={() => setWebOpen(true)}>
                Set web state
              </Button>
            ) : null}
          </div>
        </Panel>
      </div>

      <Panel
        title="Incidents"
        icon={Siren}
        description="Shown on the public status page. Active first, then resolved in the last 30 days."
        demo
        actions={can ? <Button size="s" leadingIcon={<Plus aria-hidden />} className="max-tablet:min-h-11" onClick={() => setIncidentOpen(true)}>Open an incident</Button> : null}
      >
        {d.incidents.active.length === 0 && d.incidents.recent.length === 0 ? (
          <EmptyState type="no-data" title="No incidents" description="Nothing is open and nothing was resolved in the last 30 days." className="py-8" />
        ) : (
          <div className="flex flex-col gap-3">
            {[...d.incidents.active, ...d.incidents.recent].map((i) => (
              <IncidentCard key={i.id} incident={i} canManage={can} />
            ))}
          </div>
        )}
      </Panel>

      <Panel flush title="Operational feature flags" icon={Flag} description="Kill switches the server enforces. Some belong to other flows; real money and withdrawals are not editable here." demo>
        <DataTable
          caption="Feature flags"
          columns={flagCols}
          rows={d.featureFlags}
          rowKey={(f) => f.key}
          mobileCard={(f) => (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-body-s-strong">{f.label}</span>
                <Pill tone={f.enabled ? 'success' : 'warning'}>{f.enabled ? 'On' : 'Off'}</Pill>
              </div>
              <p className="text-caption text-text-tertiary">{OWNER_LABEL[f.controlledBy]} · {f.note}</p>
              {f.pending ? (
                <Pill tone="warning" className="self-start">Change pending · {f.pending}</Pill>
              ) : f.editable && can ? (
                <Button size="s" variant="secondary" className="min-h-11 self-start" onClick={() => setFlag(f)}>
                  {f.enabled ? 'Request off' : 'Request on'}
                </Button>
              ) : null}
            </div>
          )}
        />
      </Panel>

      <Panel flush title="Change history" icon={History} description="Every write is recorded by the store itself, with the admin and the reason." demo>
        <DataTable
          caption="System configuration history"
          columns={historyCols}
          rows={d.history}
          rowKey={(h) => h.seq}
          empty={<EmptyState type="no-data" title="No changes recorded yet" description="Configuration changes appear here with their reason." className="py-8" />}
          mobileCard={(h) => (
            <div className="flex flex-col gap-0.5">
              <span className="text-body-s-strong">{h.label}</span>
              <p className="text-caption text-text-tertiary">{h.actor ?? 'system'} · {dt(h.at)}</p>
              {h.reason ? <p className="text-caption text-text-secondary">{h.reason}</p> : null}
            </div>
          )}
        />
      </Panel>
    </>
  );
}

/**
 * "until 18:22" is only true while the maintenance notice is live. A finished (or switched-off) window is history: it says
 * "ended …", and a window that has not started yet says when it ends as "ends …" (verify2 truth#8).
 */
export function windowEndLabel(effectiveActive: boolean, endsAt: string, now: number = Date.now()): string {
  if (effectiveActive) return `until ${dt(endsAt)}`;
  return new Date(endsAt).getTime() <= now ? `ended ${dt(endsAt)}` : `would end ${dt(endsAt)}`;
}

export function ConfigPage() {
  const q = useSystemConfig();
  return (
    <PageStack>
      <SystemHeader
        title="System configuration"
        description="Maintenance mode, status banner messages, incidents and operational switches. Every change needs a written reason and a fresh 2FA code; maintenance mode and operational switches also need a second admin, while banner messages, the web app state and incidents are applied by one admin. Real money can never be changed here."
      />
      <QueryView query={q}>{(d) => <ConfigBody d={d} />}</QueryView>
    </PageStack>
  );
}
