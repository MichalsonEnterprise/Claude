'use client';

import { MARKETING_CONSENT_NOTE, MARKETING_SEGMENT_LABEL, type NotificationContent } from '@gp/shared/schemas';
import { ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { DataTable, KeyValues, PageSkeleton, Panel, Pill, QueryView, type Column } from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { useAudience, useConsentReport, useMarketingItem, useMarketingItems, useTemplates, type TemplatesResponse } from '@/lib/api/admin-growth';

import { count } from '../affiliates/format';
import { ExportButton } from '../affiliates/shared';
import { CountStrip, ItemsTable, StateChips, applyFilter, type StateFilter } from './lists';
import { ComplianceChecksList, ItemStatePill, MarketingHeader, NewItemButton } from './shared';
import { NotificationPreview } from './previews';

const GUARDRAILS = [
  'Marketing only with a recorded opt-in that the player switched on themselves (never pre-ticked)',
  'Never sent to self-excluded or cooling-off players, restricted regions, suspended or gaming-blocked accounts',
  'A campaign is one send: players who opt in or sign up later do not receive an old campaign',
  'Variables are filled from live data (round, close time, handle) — never a per-player amount typed by hand',
  'No “you’re due a win”, near-miss or loss-chasing language: the wording scan flags it and blocks approval, but a scan is advisory — a compliance reviewer reads every campaign',
  'Transactional, security and safer-gambling messages are separate: they always go out and are not editable here',
];

function AudiencePanel({ id }: { id: string }) {
  const item = useMarketingItem(id);
  return (
    <QueryView query={item} skeleton={<PageSkeleton tiles={0} rows={3} />}>
      {(d) => {
        const c = (d.versions.find((v) => v.version === (d.liveVersion ?? d.latestVersion)) ?? d.versions[0]!).content as unknown as NotificationContent;
        return (
          <div className="flex flex-col gap-4">
            <Panel title={`${d.ref} · ${d.title}`} demo actions={<ItemStatePill state={d.state} />} description={c.sendAt ? `Send ${c.sendAt.slice(0, 16).replace('T', ' ')} UTC` : 'Sent right after approval'}>
              <NotificationPreview c={c} />
              <div className="mt-3"><Button asChild variant="secondary" size="s" className="max-tablet:min-h-11"><Link href={`/admin/marketing/items/${d.id}`}>Open · edit · review</Link></Button></div>
            </Panel>
            <AudienceBreakdownPanel segment={c.audience} />
          </div>
        );
      }}
    </QueryView>
  );
}

/** Recipients with every exclusion counted separately, so the total is explainable line by line. */
/** A deduction: "−12", or "0" when nothing is removed (never "−0"). */
const minus = (n: number): string => (n > 0 ? `−${count(n)}` : '0');

export function AudienceBreakdownPanel({ segment }: { segment: NotificationContent['audience'] }) {
  const q = useAudience(segment, true);
  return (
    <Panel title="Recipients" demo description={`${MARKETING_SEGMENT_LABEL[segment]} · marketing opt-in only`}>
      <QueryView query={q} skeleton={<PageSkeleton tiles={0} rows={3} />}>
        {(a) => (
          <>
            <KeyValues
              items={[
                { k: 'Active accounts', v: count(a.accounts) },
                { k: 'Not onboarded / 18+ not confirmed', v: minus(a.notOnboarded) },
                // roles that may not read the self-exclusion register see ONE combined line (and the number cannot be recovered by subtraction)
                ...(a.selfExcludedOrCoolingOff === null
                  ? [{ k: 'Excluded by safeguards (self-exclusion, cooling-off, restricted region, suspended or blocked)', v: minus(a.excludedBySafeguards) }]
                  : [
                      { k: 'Self-excluded or cooling-off', v: minus(a.selfExcludedOrCoolingOff) },
                      { k: 'Restricted region', v: minus(a.restrictedRegion ?? 0) },
                      { k: 'Suspended or gaming-blocked', v: minus(a.suspendedOrBlocked ?? 0) },
                    ]),
                { k: 'Outside the segment', v: minus(a.outsideSegment) },
                { k: 'No marketing opt-in', v: minus(a.noConsent) },
                { k: 'Recipients', v: <strong className="text-text-primary">{count(a.recipients)}</strong> },
              ]}
            />
            <p className="mt-3 text-caption text-text-tertiary">{a.note}</p>
          </>
        )}
      </QueryView>
    </Panel>
  );
}

const RULE_TONE: Record<string, 'neutral' | 'danger' | 'info'> = { always_sent: 'neutral', cannot_disable: 'danger', player_sets_interval: 'info' };

export function NotificationsPage() {
  const consent = useConsentReport();
  const templates = useTemplates();
  const campaigns = useMarketingItems('notification');
  const [filter, setFilter] = React.useState<StateFilter>('all');
  const [selected, setSelected] = React.useState<string | null>(null);

  const cols: Column<TemplatesResponse['system'][number]>[] = [
    { key: 'title', header: 'Template', cell: (r) => <span className="flex flex-col"><span className="text-label-m text-text-primary">{r.title}</span><span className="font-mono text-mono-s text-text-tertiary">{r.key}</span></span> },
    { key: 'cat', header: 'Category', cell: (r) => r.category },
    { key: 'ch', header: 'Channels', hideBelow: 'laptop', cell: (r) => r.channels },
    { key: 'rule', header: 'Delivery rule', cell: (r) => <Pill tone={RULE_TONE[r.ruleKey] ?? 'neutral'}>{r.rule}</Pill> },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <MarketingHeader
        crumb="Notifications"
        title="Notifications"
        description="Templates and scheduled sends. Transactional and security messages always go out; marketing messages need the player’s opt-in and are never sent to self-excluded or cooling-off players."
        actions={
          <>
            <ExportButton dataset="consent" label="Consent report" noun="the consent report (counts only)" />
            <NewItemButton kind="notification" label="New campaign" />
          </>
        }
      />
      <QueryView query={consent} skeleton={<PageSkeleton tiles={0} rows={1} />}>
        {(c) => (
          <CountStrip
            items={[
              { label: 'Marketing opt-in', value: `${c.optedInPct}%`, sub: `${count(c.optedIn)} of ${count(c.accounts)} accounts` },
              { label: 'In-app marketing on', value: count(c.channels.inApp), sub: 'the only connected channel' },
              { label: 'Email · push marketing', value: `${count(c.channels.email)} · ${count(c.channels.push)}`, sub: 'chosen by players; delivery not connected in this build' },
              c.selfExcludedButOptedIn === null
                ? { label: 'Opted in but excluded', value: '—', sub: 'self-exclusion data is not shown to your role; excluded players are never sent to' }
                : { label: 'Opted in but excluded', value: count(c.selfExcludedButOptedIn), sub: 'self-excluded or cooling-off: never sent to', tone: c.selfExcludedButOptedIn ? 'warning' : undefined },
              { label: 'Frequency', value: 'One send', sub: 'per campaign and player' },
            ]}
          />
        )}
      </QueryView>

      <div className="grid gap-4 laptop:grid-cols-[1fr_440px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Marketing campaigns" demo description="Drafts → compliance review → sent once, on schedule · select one for the preview and its recipients" flush>
            <QueryView query={campaigns} skeleton={<PageSkeleton tiles={0} rows={4} />}>
              {(rows) => (
                <>
                  <div className="px-4 pt-1 pb-3 tablet:px-5"><StateChips rows={rows} value={filter} onChange={setFilter} /></div>
                  <ItemsTable rows={applyFilter(rows, filter)} kind="notification" selectedId={selected ?? rows[0]?.id} onSelect={(r) => setSelected(r.id)} noun="campaign" caption="Notification campaigns" compact />
                </>
              )}
            </QueryView>
          </Panel>
          <Panel title="System templates" demo description="Sent by the platform itself — read-only here" flush>
            <QueryView query={templates} skeleton={<PageSkeleton tiles={0} rows={4} />}>
              {(t) => (
                <>
                  <DataTable caption="System templates" columns={cols} rows={t.system} rowKey={(r) => r.key} mobileCard={(r) => <div className="flex items-center justify-between gap-2"><span className="text-label-m text-text-primary">{r.title}</span><Pill tone={RULE_TONE[r.ruleKey] ?? 'neutral'}>{r.rule}</Pill></div>} />
                  <p className="border-t border-border-subtle px-4 py-3 text-caption text-text-tertiary tablet:px-5">{t.note}</p>
                </>
              )}
            </QueryView>
          </Panel>
        </div>
        <div className="min-w-0">
          <QueryView query={campaigns} skeleton={<PageSkeleton tiles={0} rows={4} />}>
            {(rows) => {
              const id = selected ?? rows[0]?.id ?? null;
              return id ? <AudiencePanel id={id} /> : <Panel title="Campaign"><p className="text-body-s text-text-secondary">Create a campaign to see its preview and recipients here. {MARKETING_CONSENT_NOTE}</p></Panel>;
            }}
          </QueryView>
        </div>
      </div>

      <Panel title="Guardrails for every send" icon={ShieldCheck} description="Policies applied when a campaign is sent (the audience rules) and checked before it is approved (the wording) — a word-list scan cannot catch every phrasing, so a reviewer decides">
        <ComplianceChecksList items={GUARDRAILS} />
      </Panel>
    </div>
  );
}
