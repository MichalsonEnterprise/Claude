'use client';

import { type ReferralCampaignContent } from '@gp/shared/schemas';
import Link from 'next/link';
import * as React from 'react';

import { DataTable, PageSkeleton, Panel, QueryView, type Column } from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { useMarketingItem, useMarketingItems, useReferralCampaignStats, type ReferralCampaignStats } from '@/lib/api/admin-growth';
import { cn } from '@/lib/utils';

import { count, credits, dt } from '../affiliates/format';
import { DemoCreditsNote } from '../affiliates/shared';
import { ReferralPreview } from './previews';
import { ItemStatePill, MarketingHeader, NewItemButton, ScheduleText } from './shared';

function Results({ id }: { id: string }) {
  const item = useMarketingItem(id);
  const stats = useReferralCampaignStats(id);
  const top: Column<ReferralCampaignStats['top'][number]>[] = [
    { key: 'p', header: 'Affiliate', cell: (r) => r.handle ? `@${r.handle}` : r.publicId },
    { key: 's', header: 'Sign-ups', align: 'right', cell: (r) => count(r.signups) },
    { key: 'q', header: 'KYC L1', align: 'right', cell: (r) => count(r.qualified) },
    { key: 'c', header: 'Commission earned', align: 'right', cell: (r) => `${credits(r.commission)} DEMO` },
  ];
  return (
    <div className="grid gap-4 laptop:grid-cols-[1fr_380px]">
      <div className="flex min-w-0 flex-col gap-4">
        <Panel title="Funnel" demo description="Real counts for the campaign window and share channel · bars are scaled to the largest step">
          <QueryView query={stats} skeleton={<PageSkeleton tiles={0} rows={3} />}>
            {(s) => (
              <>
                <p className="mb-3 text-caption text-text-tertiary">{dt(s.window.from)} – {dt(s.window.to)} · {s.shareChannel === 'all' ? 'all channels' : `channel ${s.shareChannel}`}{s.window.open ? ' · open window' : s.window.ended ? ' · ended' : ''}</p>
                <ol className="flex flex-col gap-4">
                  {s.funnel.map((f) => (
                    <li key={f.key} className="flex flex-col gap-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="text-label-l text-text-primary">{f.label}</span><span className="flex items-baseline gap-3"><span className="text-caption text-text-tertiary">{f.note}</span><span className="text-h5 tabular-nums text-text-primary">{count(f.count)}</span></span></div>
                      <div role="presentation" className="h-2.5 overflow-hidden rounded-full bg-surface-raised"><div className={cn('h-full rounded-full', f.key === 'clicks' ? 'bg-status-info' : 'bg-brand')} style={{ width: `${f.barPct}%` }} /></div>
                    </li>
                  ))}
                </ol>
                <p className="mt-4 rounded-md bg-bg-secondary p-3 text-caption text-text-secondary">{count(s.blocked.held)} held for review and {count(s.blocked.voided)} voided sign-ups are counted above but earn nothing. Commission earned by this window’s sign-ups: <strong className="text-text-primary">{credits(s.commission)} DEMO credits</strong>.</p>
              </>
            )}
          </QueryView>
        </Panel>
        <Panel title="Top affiliates" demo description="Real accruals; names as the Affiliates screens show them" flush>
          <QueryView query={stats} skeleton={<PageSkeleton tiles={0} rows={3} />}>
            {(s) => <DataTable caption="Top affiliates of the campaign" columns={top} rows={s.top} rowKey={(r) => r.publicId} empty={<EmptyState type="no-data" title="No attributed sign-ups in the window yet" />} mobileCard={(r) => <div className="flex justify-between gap-2"><span className="text-label-m text-text-primary">{r.handle ? `@${r.handle}` : r.publicId}</span><span className="text-body-s text-text-secondary">{r.signups} / {r.qualified}</span></div>} />}
          </QueryView>
        </Panel>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <QueryView query={item} skeleton={<PageSkeleton tiles={0} rows={3} />}>
          {(d) => {
            const c = (d.versions.find((v) => v.version === (d.liveVersion ?? d.latestVersion)) ?? d.versions[0]!).content as unknown as ReferralCampaignContent;
            return (
              <Panel title={`${d.ref} · ${d.title}`} demo actions={<ItemStatePill state={d.state} />}>
                <ReferralPreview c={c} />
                <div className="mt-3"><Button asChild variant="secondary" size="s" className="max-tablet:min-h-11"><Link href={`/admin/marketing/items/${d.id}`}>Open · edit · review</Link></Button></div>
              </Panel>
            );
          }}
        </QueryView>
        <Panel title="Reward rules" demo>
          <QueryView query={stats} skeleton={<PageSkeleton tiles={0} rows={2} />}>
            {(s) => <p className="text-body-s text-text-secondary">{s.reward.rule} The invited player must reach KYC {s.reward.minKyc.replace('level_', 'level ')}; self-referrals, shared devices and shared wallets never qualify; a self-excluded or cooling-off referrer earns nothing.</p>}
          </QueryView>
          <div className="mt-3"><DemoCreditsNote /></div>
        </Panel>
      </div>
    </div>
  );
}

export function ReferralCampaignsPage() {
  const query = useMarketingItems('referral_campaign');
  const [selected, setSelected] = React.useState<string | null>(null);
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <MarketingHeader
        crumb="Referral campaigns"
        title="Referral campaigns"
        description="A tracked window and copy around the standard referral programme (20% of the platform fee, DEMO credits). A campaign adds no extra reward and changes no rate; self-referrals, shared devices and shared wallets never qualify."
        actions={<NewItemButton kind="referral_campaign" label="New campaign" />}
      />
      <QueryView query={query} skeleton={<PageSkeleton tiles={0} rows={4} />}>
        {(rows) => {
          const sel = rows.find((r) => r.id === selected) ?? rows[0] ?? null;
          return rows.length === 0 ? (
            <Panel title="Campaigns"><EmptyState type="no-data" title="No referral campaigns yet" description="Create one to track a share channel over a window. It needs a second admin’s approval before it is live." actions={<NewItemButton kind="referral_campaign" label="New campaign" />} /></Panel>
          ) : (
            <>
              <ul aria-label="Campaigns" className="grid gap-3 tablet:grid-cols-2 laptop:grid-cols-4">
                {rows.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => setSelected(r.id)} aria-pressed={sel?.id === r.id} className={cn('flex min-h-11 w-full flex-col gap-2 rounded-lg border p-4 text-left outline-none focus-visible:shadow-focus-ring', sel?.id === r.id ? 'border-border-brand bg-brand-tint/30' : 'border-border-subtle bg-surface-default hover:border-border-strong')}>
                      <span className="flex items-center justify-between gap-2"><span className="text-label-s text-text-tertiary">{r.ref}</span><ItemStatePill state={r.state} /></span>
                      <span className="text-h5 text-text-primary">{r.title}</span>
                      <span className="text-caption text-text-tertiary"><ScheduleText row={r} /></span>
                      <span className="text-body-s text-text-secondary">{r.detail}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {sel ? <Results key={sel.id} id={sel.id} /> : null}
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
