'use client';

/**
 * ADM-C5 · Restricted countries. The list the server enforces on every gaming and deposit route (platform default list +
 * explicit rules). Adding or removing a country is a four-eyes REQUEST with a written reason and a fresh 2FA code from
 * both admins; it takes effect on approval and is fully audited. Copy never hints at evading a restriction.
 */
import { isIsoCountryCode } from '@gp/shared/fair';
import {
  GEO_PERMIT_REASON_CATEGORIES,
  GEO_REASON_CATEGORIES,
  type CountryRow,
  type GeoResponse,
  type GeoView,
} from '@gp/shared/schemas-lite';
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
import { regulatoryCopy } from '@/components/compliance/regulatory-copy';
import { useGeo, useProposeGeo } from '@/lib/api/admin-compliance';
import { newIdempotencyKey } from '@/lib/api/client';
import { PreflightError } from '@/components/admin-b/reason-logic';
import { useResetOnOpen } from '@/components/admin-b/use-open-reset';
import { cn } from '@/lib/utils';

import { ORIGIN_LABEL } from './format';
import { FOUR_EYES_NOTICE, FOUR_EYES_PERMIT_NOTICE, RequestList } from './shared';

export const GEO_VIEW_OPTIONS: { value: GeoView; label: string }[] = [
  { value: 'all', label: 'All listed' },
  { value: 'restricted', label: 'Restricted' },
  { value: 'permitted', label: 'Explicitly permitted' },
  { value: 'pending', label: 'Pending changes' },
];

/** A rule found before anything is sent: shown on the form, the typed authenticator code is kept (verify3 truth#10). */
const invalid = (message: string) => new PreflightError(message, 'form');

/** Why the proposal cannot be sent yet — known from the country field alone, so the confirm button waits (no code is typed in vain). */
export function geoBlockedBecause(code: string): string | null {
  const c = code.trim().toUpperCase();
  if (c.length !== 2) return 'Type a two-letter ISO country code (for example PT) to continue.';
  if (!isIsoCountryCode(c)) return `“${c}” is not an officially assigned ISO 3166-1 country code.`;
  return null;
}

/** The reason categories a proposal offers: removing a restriction needs a documented legal basis, so only those are listed. */
export const geoCategoriesFor = (change: 'restrict' | 'permit'): readonly string[] =>
  change === 'permit' ? GEO_PERMIT_REASON_CATEGORIES : GEO_REASON_CATEGORIES;

/** English name of a region code (client ICU data); the code itself when the runtime has no name for it. */
export function regionName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/**
 * What a proposal is about, said before it is sent (truth#16): the country NAME (not only its two letters), the direction, what
 * the rules say about it today and how many players declared it. The player count comes from the list the API serves, which
 * covers the countries that are listed (default list, explicit rules, pending requests); for any other country the API serves
 * no count, and this says so instead of showing 0.
 */
export function TargetSummary({ code, change }: { code: string; change: 'restrict' | 'permit' }) {
  const geo = useGeo({ view: 'all' });
  const c = code.trim().toUpperCase();
  if (c.length !== 2) return null;
  if (!isIsoCountryCode(c))
    return (
      <p role="status" className="text-body-s text-text-danger">
        “{c}” is not an ISO 3166-1 country code.
      </p>
    );
  const row = geo.data?.items.find((r) => r.code === c) ?? null;
  const name = row?.name ?? regionName(c);
  return (
    <div role="status" className="flex flex-col gap-0.5">
      <p className="text-label-m text-text-primary">
        {change === 'restrict' ? 'Restrict' : 'Permit'} · {name} ({c})
      </p>
      <p className="text-caption text-text-secondary">
        {row
          ? `Today: ${row.status === 'restricted' ? 'restricted' : 'permitted'} (${ORIGIN_LABEL[row.origin].toLowerCase()}) · ${count(row.players)} ${row.players === 1 ? 'player has' : 'players have'} declared this country`
          : geo.isPending
            ? 'Checking the current rules…'
            : 'Not on the list today, so it is permitted. No player count is shown for a country that is not listed.'}
      </p>
    </div>
  );
}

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
  // Re-initialised when the dialog OPENS, never because the parent handed in a new `initial` object.
  useResetOnOpen(open, () => {
    setCode(initial?.code ?? '');
    setChange(initial?.change ?? 'restrict');
    setIdem(newIdempotencyKey());
  });
  return (
    <ReasonDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Propose a change to the restricted countries"
      description="Creates a request for a second admin. Nothing changes until it is approved; then the server applies it to every gaming and deposit route."
      // no empty box until a two-letter code is typed (TargetSummary renders nothing before that)
      summary={code.trim().length === 2 ? <TargetSummary code={code} change={change} /> : undefined}
      categories={geoCategoriesFor(change)}
      blockedBecause={geoBlockedBecause(code)}
      fourEyes={change === 'permit' ? FOUR_EYES_PERMIT_NOTICE : FOUR_EYES_NOTICE}
      confirmLabel="Send for approval"
      onSubmit={async (v: ReasonValues) => {
        const c = code.trim().toUpperCase();
        if (!isIsoCountryCode(c)) throw invalid('Enter a two-letter ISO country code (for example PT) that is officially assigned (ISO 3166-1).');
        const category = (GEO_REASON_CATEGORIES as readonly string[]).includes(v.reasonCategory ?? '')
          ? (v.reasonCategory as (typeof GEO_REASON_CATEGORIES)[number])
          : undefined;
        // The server refuses to lift a restriction without a documented legal basis (same list). The dialog only OFFERS those
        // categories for a permit, so this is a backstop that keeps the typed code if it is ever reached.
        if (change === 'permit' && !(GEO_PERMIT_REASON_CATEGORIES as readonly string[]).includes(category ?? ''))
          throw invalid(
            `Removing a restriction needs a legal basis: choose ${GEO_PERMIT_REASON_CATEGORIES.join(' or ')} as the reason category. A second admin of a different role must approve it.`,
          );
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
      {change === 'permit' ? (
        <p data-testid="geo-permit-basis" className="rounded-md bg-surface-raised p-3 text-body-s text-text-secondary">
          Removing a restriction needs a documented legal basis, so only{' '}
          <span className="text-text-primary">{GEO_PERMIT_REASON_CATEGORIES.join(' or ')}</span> can be chosen as the reason
          category. A second admin of a different role must approve it.
        </p>
      ) : null}
    </ReasonDialog>
  );
}

function CapabilityCell({ status }: { status: CountryRow['status'] }) {
  const open = status === 'permitted';
  return (
    <span className="flex max-w-[320px] flex-col gap-0.5 whitespace-normal text-caption">
      <span className={cn('flex items-center gap-1', open ? 'text-text-secondary' : 'text-text-danger')}>
        {open ? <CircleCheck aria-hidden className="size-3 text-text-success" /> : <Ban aria-hidden className="size-3" />}
        Play, entries and new deposits: {open ? 'allowed' : 'blocked'}
      </span>
      <span className="flex items-center gap-1 text-text-tertiary">
        <CircleCheck aria-hidden className="size-3 text-text-success" />
        Can sign in, see balances and request withdrawals (the normal withdrawal checks still apply)
      </span>
    </span>
  );
}

/**
 * The gate a player in a restricted region really sees — rendered from the player app's own copy
 * (`regulatoryCopy('region', …)`), so this panel can never promise something the gate does not (verify2 truth#4). The gate names
 * the player's country; the example uses the first restricted country of the list.
 */
export function PlayerGatePreview({ country }: { country: string | null }) {
  const copy = regulatoryCopy('region', { countryName: country, signedIn: true });
  return (
    <div className="flex flex-col gap-3" data-testid="player-gate-preview">
      <Alert type="restricted" title={copy.title}>
        {copy.body}
      </Alert>
      <p className="text-caption text-text-tertiary">
        {country
          ? `Example for a player whose declared country is ${country}; every restricted country shows its own name.`
          : 'Shown without a country name, as when the region cannot be confirmed.'}
      </p>
      <div className="grid gap-3 tablet:grid-cols-2">
        <div>
          <p className="mb-1 text-label-m text-text-primary">Still available</p>
          <ul className="flex flex-col gap-1.5 text-body-s text-text-secondary">
            {copy.stillWorks.map((t) => (
              <li key={t.title} className="flex items-start gap-1.5">
                <CircleCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-text-success" />
                <span>
                  <span className="text-text-primary">{t.title}.</span> {t.body}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="mb-1 text-label-m text-text-primary">Paused</p>
          <ul className="flex flex-col gap-1.5 text-body-s text-text-secondary">
            {copy.paused.map((t) => (
              <li key={t.title} className="flex items-start gap-1.5">
                <Ban aria-hidden className="mt-0.5 size-3.5 shrink-0 text-text-danger" />
                <span>
                  <span className="text-text-primary">{t.title}.</span> {t.body}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="text-caption text-text-tertiary">
        The player’s page ends with a short travel note and a Terms reminder, which are not repeated here.
      </p>
    </div>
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
    { key: 'cap', header: 'What a player there can do', hideBelow: 'laptop', className: 'whitespace-normal', cell: (c) => <CapabilityCell status={c.status} /> },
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
        <KpiTile label="Players in restricted regions" icon={Users} value={count(d.kpis.playersInRestricted)} unit="players" sub="By declared country (sign-in, balances and withdrawal requests only)" demo />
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
        <Panel
          title="What restricted players see"
          icon={Globe2}
          description="The player app’s own text for a restricted region, not a summary written here."
        >
          <PlayerGatePreview country={d.items.find((c) => c.status === 'restricted')?.name ?? null} />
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
        description="Where GLOBAL POOL may be offered. Players in a restricted region can sign in, see balances and request withdrawals (the normal withdrawal checks still apply) — they cannot play, enter rounds or make new deposits. Changes need a second admin and take effect on the server when approved."
        actions={
          <Button size="s" leadingIcon={<Plus aria-hidden />} onClick={() => setDialog('new')} disabled={!geo.data?.controls.canPropose}>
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
