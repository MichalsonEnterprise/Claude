'use client';

import { MARKETING_KINDS, type MarketingKind } from '@gp/shared/schemas';
import { useParams, useSearchParams } from 'next/navigation';

import { useAdminSession } from '@/components/admin-a/session';
import { Panel } from '@/components/admin-b/primitives';
import { EmptyState } from '@/components/ui/empty-state';

import { MARKETING_TABS } from './nav';
import { AUTHOR_PERMISSION, MarketingHeader } from './shared';
import { CreateItem, ItemWorkspace } from './workspace';

/** `/admin/marketing/items/[id]`: the full editor + review page of one item. */
export function ItemRoute() {
  const params = useParams<{ id: string }>();
  return <ItemWorkspace id={params.id} />;
}

/** `/admin/marketing/items/new?kind=promotion`: a new draft. Roles that cannot author this kind get the explanation, not a form. */
export function NewItemRoute() {
  const params = useSearchParams();
  const session = useAdminSession();
  const raw = params.get('kind');
  const kind = (MARKETING_KINDS as readonly string[]).includes(raw ?? '') ? (raw as MarketingKind) : null;
  if (!kind) {
    return (
      <div className="flex flex-col gap-5">
        <MarketingHeader crumb="New item" title="New item" />
        <Panel title="Choose what to create">
          <EmptyState type="no-data" title="Choose a kind" description={`Open one of ${MARKETING_TABS.map((t) => t.label).join(', ')} and use its “New” button.`} />
        </Panel>
      </div>
    );
  }
  if (!session.can(AUTHOR_PERMISSION[kind] as never)) {
    return (
      <div className="flex flex-col gap-5">
        <MarketingHeader crumb="New item" title="New item" />
        <Panel title="Your role cannot author this">
          <EmptyState type="error" title="Your role can’t create this" description="Marketing content is authored by Marketing and reviewed by Compliance. Ask a Super Admin if you need the permission. Nothing was changed." />
        </Panel>
      </div>
    );
  }
  return <CreateItem kind={kind} />;
}
