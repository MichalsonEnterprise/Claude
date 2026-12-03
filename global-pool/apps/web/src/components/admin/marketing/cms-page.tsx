'use client';

import { CMS_CATEGORIES, CMS_CATEGORY_LABEL, type MarketingItemRow } from '@gp/shared/schemas';
import { FileText } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import * as React from 'react';

import { PageSkeleton, Panel, QueryView } from '@/components/admin-b/primitives';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import { useMarketingItems } from '@/lib/api/admin-growth';
import { cn } from '@/lib/utils';

import { ItemStatePill, MarketingHeader, NewItemButton } from './shared';
import { ItemWorkspace } from './workspace';

/** Page tree grouped by category (legal · promotions · help), each page with its status. */
export function PageTree({ rows, selectedId, onSelect }: { rows: MarketingItemRow[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const [q, setQ] = React.useState('');
  const norm = q.trim().toLowerCase();
  const filtered = rows.filter((r) => !norm || `${r.title} ${r.summary} ${r.ref}`.toLowerCase().includes(norm));
  return (
    <nav aria-label="CMS pages" className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-default p-3">
      <SearchInput value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ('')} placeholder="Search pages" aria-label="Search pages" />
      {filtered.length === 0 ? <p className="px-2 py-4 text-body-s text-text-secondary">{rows.length ? 'No page matches.' : 'No pages yet.'}</p> : null}
      {CMS_CATEGORIES.map((cat) => {
        const items = filtered.filter((r) => (r.detail ?? '').startsWith(CMS_CATEGORY_LABEL[cat]));
        if (items.length === 0) return null;
        return (
          <div key={cat} className="flex flex-col gap-1">
            <p className="px-2 text-overline uppercase text-text-tertiary">{CMS_CATEGORY_LABEL[cat]}</p>
            <ul className="flex flex-col">
              {items.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(r.id)}
                    aria-current={r.id === selectedId ? 'true' : undefined}
                    className={cn('flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left outline-none focus-visible:shadow-focus-ring tablet:min-h-10', r.id === selectedId ? 'bg-brand-tint text-text-primary' : 'text-text-secondary hover:bg-surface-hover')}
                  >
                    <span className="flex min-w-0 items-center gap-2"><FileText aria-hidden className="size-4 shrink-0 text-icon-muted" /><span className="truncate text-body-s">{r.title}</span></span>
                    <ItemStatePill state={r.state} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

export function CmsPage() {
  const params = useSearchParams();
  const query = useMarketingItems('cms_page');
  const [selected, setSelected] = React.useState<string | null>(params.get('item'));
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <MarketingHeader
        crumb="CMS"
        title="CMS"
        description="Player-facing pages, help articles and promotional copy. Promotional and legal content cannot be published without a compliance review; key terms are structured fields that render the same everywhere."
        actions={<NewItemButton kind="cms_page" label="New page" />}
      />
      <QueryView query={query} skeleton={<PageSkeleton tiles={0} rows={6} />}>
        {(rows) => {
          const sel = rows.find((r) => r.id === selected) ?? rows[0] ?? null;
          return (
            <div className="grid gap-4 laptop:grid-cols-[280px_1fr]">
              <PageTree rows={rows} selectedId={sel?.id ?? null} onSelect={setSelected} />
              <div className="min-w-0">
                {sel ? (
                  <ItemWorkspace id={sel.id} embedded />
                ) : (
                  <Panel title="Pages">
                    <EmptyState type="no-data" title="No CMS pages yet" description="Create a page: it starts as a draft and a second admin must approve it before it is published." actions={<NewItemButton kind="cms_page" label="New page" />} />
                  </Panel>
                )}
              </div>
            </div>
          );
        }}
      </QueryView>
    </div>
  );
}
