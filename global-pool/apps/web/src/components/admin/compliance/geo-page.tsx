'use client';

/**
 * ADM-C5 · Restricted countries. The list the server enforces on every gaming and deposit route (platform default list +
 * explicit rules). Adding or removing a country is a four-eyes REQUEST with a written reason and a fresh 2FA code from
 * both admins; it takes effect on approval and is fully audited. Copy never hints at evading a restriction.
 */
import {
  GEO_PERMIT_REASON_CATEGORIES,
  GEO_REASON_CATEGORIES,
  type CountryRow,
  type GeoResponse,
  type GeoView,
} from '@gp/shared/schemas';
import { CircleCheck, Ban, Globe2, MapPin, Plus, Users } from 'lucide-react';
import * as React from 'react';

import {
  DataTable,
  FilterChips,
  KpiGrid,
  KpiTile,
  ModuleHeader,
  PageStack,
  Panel,
  Pill,
  QueryView,
  count,
  dt,
  type Column,
} from '@/components/admin-b/primitives';
import { ReasonDialog, type ReasonValues } from '@/components/admin-b/reason-dialog';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input } from '@/components/ui/input';
import { SearchInput } from '@/components/ui/search-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';
import { useGeo, useProposeGeo } from '@/lib/api/admin-compliance';
import { ApiRequestError, newIdempotencyKey } from '@/lib/api/client';
import { cn } from '@/lib/utils';

import { ORIGIN_LABEL } from './format';
import { FOUR_EYES_NOTICE, RequestList } from './shared';

export const GEO_VIEW_OPTIONS: { value: GeoView; label: string }[] = [
  { value: 'all', label: 'All listed' },
  { value: 'restricted', label: 'Restricted' },
  { value: 'permitted', label: 'Explicitly permitted' },
  { value: 'pending', label: 'Pending changes' },
];

const invalid = (message: string) =>
  new ApiRequestError(400, '/admin/compliance/restricted-countries/changes', message, 'VALIDATION_FAILED', undefined, undefined, {
    field: 'countryCode',
  });

function ProposeDialog({
  open,
  onOpenChange,
  initial,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial: { code: string; change: 'restrict' | 'permit' } | null;
}) {
  const propose = useProposeGeo();
  const [code, setCode] = React.useState('');
  const [change, setChange] = React.useState<'restrict' | 'permit'>('restrict');
  const [idem, setIdem] = React.useState(() => newIdempotencyKey());
  React.useEffect(() => {
    if (open) {
      setCode(initial?.code ?? '');
      setChange(initial?.change ?? 'restrict');
      setIdem(newIdempotencyKey());
    }
  }, [open, initial]);
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Propose a change to the restricted countries"
      description="Creates a request for a second admin. Nothing changes until it is approved; then the server applies it to every gaming and deposit route."
      categories={GEO_REASON_CATEGORIES}
      fourEyes={FOUR_EYES_NOTICE}
      confirmLabel="Send for approval"
      onSubmit={async (v: ReasonValues) => {
        const c = code.trim().toUpperCase();
        if (!/^[A-Z]{2}$/.test(c)) throw invalid('Enter a two-letter ISO country code (for example PT).');
        const category = (GEO_REASON_CATEGORIES as readonly string[]).includes(v.reasonCategory ?? '')
          ? (v.reasonCategory as (typeof GEO_REASON_CATEGORIES)[number])
          : undefined;
        // The server refuses to lift a restriction without a documented legal basis (same list); say it before the request.
        if (change === 'permit' && !(GEO_PERMIT_REASON_CATEGORIES as readonly string[]).includes(category ?? ''))
          throw invalid(`Removing a restriction needs a legal basis: choose ${GEO_PERMIT_REASON_CATEGORIES.join(' or ')} as the reason category.`);
        const res = await propose.mutateAsync({
          countryCode: c,
          change,
          reason: v.reason,
          ...(category ? { reasonCategory: category } : {}),
          mfaCode: v.mfaCode ?? '',
          idempotencyKey: idem,
        });
        toast({ type: 'success', title: `${res.request.ref} sent`, description: 'A different admin must approve it.' });
      }}
    >
      <Field label="Country (ISO code)" helper="Two letters, for example PT, BR or NZ.">
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value.slice(0, 2).toUpperCase())}
          autoComplete="off"
          spellCheck={false}
          maxLength={2}
          className="font-mono uppercase"
        />
      </Field>
      <Field label="Change">
        <Select value={change} onValueChange={(v) => setChange(v as 'restrict' | 'permit')}>
          <SelectTrigger aria-label="Change">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="restrict">Restrict — block play, entries and new deposits</SelectItem>
            <SelectItem value="permit">Permit — allow play, entries and deposits again</SelectItem>
          </SelectContent>
        </Select>
      </Field>
    </ReasonDialog>
  );
}

function CapabilityCell({ status }: { status: CountryRow['status'] }) {
  const open = status === 'permitted';
  return (
    <span className="flex flex-col gap-0.5 text-caption">
      <span className={cn('flex items-center gap-1', open ? 'text-text-secondary' : 'text-text-danger')}>
        {open ? <CircleCheck aria-hidden className="size-3 text-text-success" /> : <Ban aria-hidden className="size-3" />}
        Play, entries and new deposits: {open ? 'allowed' : 'blocked'}
      </span>
      <span className="flex items-center gap-1 text-text-tertiary">
        <CircleCheck aria-hidden className="size-3 text-text-success" />
        Sign-in and withdrawals: always available
      </span>
    </span>
  );
}

export function GeoPageView({ d, onPropose, view, setView, q, setQ }: {
  d: GeoResponse;
  onPropose: (init: { code: string; change: 'restrict' | 'permit' } | null) => void;
  view: GeoView;
  setView: (v: GeoView) => void;
  q: string;
  setQ: (q: string) => void;
}) {
  const cols: Column<CountryRow>[] = [
    {
      key: 'country',
      header: 'Country',
      cell: (c) => (
        <span className="flex items-center gap-2">
          <Globe2 aria-hidden className="size-4 text-icon-muted" />
          <span className="text-body-s-strong">{c.name}</span>
          <span className="font-mono text-mono-s text-text-tertiary">{c.code}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (c) =>
        c.pendingRef ? (
          <span className="flex flex-col gap-1">
            <Pill tone={c.status === 'restricted' ? 'danger' : 'success'}>{c.status === 'restricted' ? 'Restricted' : 'Permitted'}</Pill>
            <Pill tone="warning">Change pending · {c.pendingRef}</Pill>
          </span>
        ) : (
          <Pill tone={c.status === 'restricted' ? 'danger' : 'success'}>{c.status === 'restricted' ? 'Restricted' : 'Permitted'}</Pill>
        ),
    },
    { key: 'cap', header: 'What a player there can do', hideBelow: 'laptop', cell: (c) => <CapabilityCell status={c.status} /> },
    { key: 'origin', header: 'Origin', hideBelow: 'desktop', cell: (c) => <span className="text-caption text-text-secondary">{ORIGIN_LABEL[c.origin]}</span> },
    { key: 'players', header: 'Players', align: 'right', cell: (c) => count(c.players) },
    { key: 'since', header: 'Rule changed', hideBelow: 'desktop', cell: (c) => <span className="text-caption text-text-tertiary">{c.since ? dt(c.since) : '—'}</span> },
    {
      key: 'act',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      cell: (c) =>
        d.controls.canPropose && !c.pendingRef ? (
          <Button size="s" variant="ghost" className="max-tablet:min-h-11" onClick={() => onPropose({ code: c.code, change: c.status === 'restricted' ? 'permit' : 'restrict' })}>
            {c.status === 'restricted' ? 'Propose permit' : 'Propose restrict'}
          </Button>
        ) : null,
    },
  ];
  return (
    <>
      <KpiGrid>
        <KpiTile label="Restricted countries" icon={Ban} value={count(d.kpis.restricted)} unit="countries" sub="Default list + admin rules" demo />
        <KpiTile label="Explicit permits" icon={CircleCheck} value={count(d.kpis.permittedOverrides)} unit="rules" sub="Permitted on purpose (an explicit rule beats the default list)" demo />
        <KpiTile label="Players in restricted regions" icon={Users} value={count(d.kpis.playersInRestricted)} unit="players" sub="By declared country · withdraw-only access" demo />
        <KpiTile label="Pending changes" icon={MapPin} value={count(d.kpis.pending)} unit="requests" sub="Waiting for a second admin" subTone={d.kpis.pending > 0 ? 'warning' : 'neutral'} demo />
      </KpiGrid>
      <Panel flush title="Jurisdictions" demo actions={<span className="text-caption text-text-tertiary">Every country not listed here is permitted</span>}>
        <div className="flex flex-col gap-3 px-4 pb-3 tablet:px-5">
          <SearchInput value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ('')} placeholder="Search country or ISO code" aria-label="Search countries" />
          <FilterChips label="Jurisdiction view" value={view} onChange={setView} options={GEO_VIEW_OPTIONS.map((o) => ({ ...o, count: d.counts[o.value] }))} />
        </div>
        <DataTable
          caption="Restricted and permitted countries"
          columns={cols}
          rows={d.items}
          rowKey={(c) => c.code}
          empty={<EmptyState type="no-results" title="No countries match" description="Try another view or search term." className="py-10" />}
          mobileCard={(c) => (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-body-s-strong">
                  {c.name} <span className="font-mono text-mono-s text-text-tertiary">{c.code}</span>
                </span>
                <Pill tone={c.status === 'restricted' ? 'danger' : 'success'}>{c.status === 'restricted' ? 'Restricted' : 'Permitted'}</Pill>
              </div>
              <p className="text-caption text-text-tertiary">
                {ORIGIN_LABEL[c.origin]} · {count(c.players)} players{c.pendingRef ? ` · change pending ${c.pendingRef}` : ''}
              </p>
            </div>
          )}
        />
      </Panel>
      <Panel title="Change requests" description="Four-eyes: a different admin must approve each one. Newest first." demo>
        <RequestList rows={d.requests} scope="compliance" empty="No change requests yet." />
      </Panel>
      <div className="grid gap-5 laptop:grid-cols-2">
        <Panel title="How a player’s region is determined" icon={MapPin}>
          <ul className="flex flex-col gap-2">
            {d.howDecided.map((h) => (
              <li key={h.title} className="rounded-md bg-surface-raised p-3">
                <p className="text-body-s-strong text-text-primary">{h.title}</p>
                <p className="text-caption text-text-tertiary">{h.detail}</p>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="What restricted players see" icon={Globe2} description="Shown on every gambling surface · not dismissible">
          <Alert type="restricted" title={d.playerMessage.title}>
            {d.playerMessage.body}
          </Alert>
          <div className="mt-3 grid gap-3 tablet:grid-cols-2">
            <div>
              <p className="mb-1 text-label-m text-text-primary">Still available</p>
              <ul className="flex flex-col gap-1 text-body-s text-text-secondary">
                {d.restrictedPlayers.canDo.map((t) => (
                  <li key={t} className="flex items-start gap-1.5">
                    <CircleCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-text-success" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <p className="mb-1 text-label-m text-text-primary">Paused</p>
              <ul className="flex flex-col gap-1 text-body-s text-text-secondary">
                {d.restrictedPlayers.cannotDo.map((t) => (
                  <li key={t} className="flex items-start gap-1.5">
                    <Ban aria-hidden className="mt-0.5 size-3.5 shrink-0 text-text-danger" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}

export function GeoPage() {
  const [view, setView] = React.useState<GeoView>('all');
  const [q, setQ] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [dialog, setDialog] = React.useState<{ code: string; change: 'restrict' | 'permit' } | null | 'new'>(null);
  React.useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const geo = useGeo({ view, q: query || undefined });
  return (
    <PageStack>
      <ModuleHeader
        module="Compliance"
        title="Restricted countries"
        description="Where GLOBAL POOL may be offered. Players in a restricted region can always sign in, see balances and withdraw — they cannot play, enter rounds or make new deposits. Changes need a second admin and take effect on the server when approved."
        actions={
          <Button size="s" leadingIcon={<Plus aria-hidden />} onClick={() => setDialog('new')} disabled={geo.data ? !geo.data.controls.canPropose : false}>
            Propose change
          </Button>
        }
      />
      <ProposeDialog open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)} initial={dialog === 'new' ? null : dialog} />
      <QueryView query={geo}>
        {(d) => <GeoPageView d={d} onPropose={(init) => setDialog(init ?? 'new')} view={view} setView={setView} q={q} setQ={setQ} />}
      </QueryView>
    </PageStack>
  );
}
