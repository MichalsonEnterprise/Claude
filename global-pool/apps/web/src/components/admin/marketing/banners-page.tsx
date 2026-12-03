'use client';

import { ALWAYS_EXCLUDED, BANNER_PLACEMENT_LABEL, MARKETING_SEGMENT_LABEL, type BannerContent } from '@gp/shared/schemas';
import { Ban, ListChecks } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { KeyValues, PageSkeleton, Panel, QueryView } from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { useMarketingItem, useMarketingItems } from '@/lib/api/admin-growth';

import { ScheduleText, ItemStatePill, MarketingHeader, NewItemButton, DemoNote } from './shared';
import { ItemsTable, StateChips, applyFilter, type StateFilter } from './lists';
import { BannerPreview } from './previews';

const BEFORE_LIVE = [
  'The linked promotion is approved by Compliance — its author cannot approve it',
  'Key terms of that promotion and a “Terms apply” link and the 18+ badge are visible on the banner',
  'Dates and countdowns come from the real schedule — never a looping timer',
  'Copy scan: no “risk-free”, “guaranteed”, “can’t lose” or similar claims',
  'A banner is shown only while its promotion is approved and in force',
];

export function BannersPage() {
  const query = useMarketingItems('banner');
  const [filter, setFilter] = React.useState<StateFilter>('all');
  const [selected, setSelected] = React.useState<string | null>(null);
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <MarketingHeader
        crumb="Banners"
        title="Banners"
        description="Promotional placements in the player app. A banner can only go live when its linked promotion has passed compliance review; audiences that must never see promotions are excluded automatically."
        actions={<NewItemButton kind="banner" label="New banner" />}
      />
      <QueryView query={query} skeleton={<PageSkeleton tiles={0} rows={6} />}>
        {(rows) => {
          const shown = applyFilter(rows, filter);
          const sel = rows.find((r) => r.id === selected) ?? shown[0] ?? null;
          return (
            <>
              {sel ? <SelectedBanner id={sel.id} /> : null}
              <StateChips rows={rows} value={filter} onChange={setFilter} />
              <Panel title="All banners" demo description={`${rows.length} banner${rows.length === 1 ? '' : 's'} · select one to preview it · a live banner is replaced only by an approved new version`} flush>
                <ItemsTable rows={shown} kind="banner" selectedId={sel?.id} onSelect={(r) => setSelected(r.id)} noun="banner" caption="Banners" />
              </Panel>
              <div className="grid gap-4 laptop:grid-cols-2">
                <Panel title="Before a banner can go live" icon={ListChecks} description="Checked automatically on submit and again at approval; any failure blocks publishing">
                  <ul className="flex flex-col gap-2.5">
                    {BEFORE_LIVE.map((c) => (
                      <li key={c} className="flex items-start gap-2 text-body-s text-text-primary"><ListChecks aria-hidden className="mt-0.5 size-4 shrink-0 text-text-success" />{c}</li>
                    ))}
                  </ul>
                </Panel>
                <Panel title="Always excluded audiences" icon={Ban} description="Cannot be overridden per banner">
                  <ul className="flex flex-col gap-2.5">
                    {ALWAYS_EXCLUDED.map((c) => (
                      <li key={c} className="flex items-start gap-2 text-body-s text-text-primary"><Ban aria-hidden className="mt-0.5 size-4 shrink-0 text-text-danger" />{c}</li>
                    ))}
                  </ul>
                  <div className="mt-3"><DemoNote>Publishing, retiring and every edit are recorded in the audit log with the admin and the reason.</DemoNote></div>
                </Panel>
              </div>
            </>
          );
        }}
      </QueryView>
    </div>
  );
}

function SelectedBanner({ id }: { id: string }) {
  const q = useMarketingItem(id);
  return (
    <QueryView query={q} skeleton={<PageSkeleton tiles={0} rows={3} />}>
      {(d) => {
        const shown = d.versions.find((v) => v.version === (d.liveVersion ?? d.latestVersion)) ?? d.versions[0]!;
        const c = shown.content as unknown as BannerContent;
        return (
          <div className="grid gap-4 laptop:grid-cols-[1fr_420px]">
            <Panel title={`Preview · ${BANNER_PLACEMENT_LABEL[c.placement]}${c.slot ? ` · slot ${c.slot}` : ''}`} demo description={`${d.ref} v${shown.version}`}>
              <BannerPreview c={c} />
            </Panel>
            <Panel
              title={`${d.ref} · ${d.title}`}
              demo
              actions={<ItemStatePill state={d.state} />}
              description={d.linkedPromotion ? `Linked promotion ${d.linkedPromotion.ref} · ${d.linkedPromotion.approved ? 'approved' : 'not approved yet'}` : undefined}
            >
              <KeyValues
                items={[
                  { k: 'Schedule (UTC)', v: <ScheduleText row={d} /> },
                  { k: 'Countdown source', v: c.countdown === 'promotion_end' ? 'The promotion’s real end time' : 'No countdown' },
                  { k: 'Audience', v: MARKETING_SEGMENT_LABEL[c.audience] },
                  { k: 'Call to action', v: `${c.ctaLabel} → ${c.ctaHref}` },
                  { k: 'Compliance', v: d.review.status === 'approved' ? `Approved${d.review.by ? ` · ${d.review.by}` : ''}` : d.review.status.replace('_', ' ') },
                ]}
              />
              <div className="mt-3 flex flex-wrap gap-2">
                <Button asChild variant="secondary" size="s" className="max-tablet:min-h-11"><Link href={`/admin/marketing/items/${d.id}`}>Open · edit · review</Link></Button>
              </div>
            </Panel>
          </div>
        );
      }}
    </QueryView>
  );
}
