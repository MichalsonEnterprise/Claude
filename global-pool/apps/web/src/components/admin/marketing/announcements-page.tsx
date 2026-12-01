'use client';

import { useSearchParams } from 'next/navigation';
import * as React from 'react';

import { PageSkeleton, Panel, QueryView } from '@/components/admin-b/primitives';
import { useMarketingItems } from '@/lib/api/admin-growth';

import { ItemsTable, StateChips, applyFilter, type StateFilter } from './lists';
import { DemoNote, MarketingHeader, NewItemButton } from './shared';
import { ItemWorkspace } from './workspace';

export function AnnouncementsPage() {
  const params = useSearchParams();
  const query = useMarketingItems('announcement');
  const [filter, setFilter] = React.useState<StateFilter>('all');
  const [selected, setSelected] = React.useState<string | null>(params.get('item'));
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <MarketingHeader
        crumb="Announcements"
        title="Announcements"
        description="Service and regulatory messages — maintenance windows, network delays, policy changes. Maintenance, warning and regulatory notices reach every active account, self-excluded players included. An info notice is not essential: in-app it reaches only players with a recorded opt-in who are not self-excluded or cooling off. The site banner is shown to every visitor. Every announcement passes compliance review."
        actions={<NewItemButton kind="announcement" label="New announcement" />}
      />
      <QueryView query={query} skeleton={<PageSkeleton tiles={0} rows={6} />}>
        {(rows) => {
          const sel = rows.find((r) => r.id === selected) ?? applyFilter(rows, filter)[0] ?? null;
          return (
            <>
              <StateChips rows={rows} value={filter} onChange={setFilter} />
              <Panel title="Announcements" demo description="Newest first · players can dismiss info notices; maintenance, warning and regulatory notices stay until the window ends" flush>
                <ItemsTable rows={applyFilter(rows, filter)} kind="announcement" selectedId={sel?.id} onSelect={(r) => setSelected(r.id)} noun="announcement" caption="Announcements" />
              </Panel>
              {sel ? <ItemWorkspace id={sel.id} embedded /> : null}
              <DemoNote>Service notices cannot include offers, calls to play or deposit, or a link to a game, the pool, deposits or a promotion — only informational pages (status, maintenance, legal, responsible gaming, support, security). Channels: site banner and in-app notification — email and push are not connected in this build.</DemoNote>
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
