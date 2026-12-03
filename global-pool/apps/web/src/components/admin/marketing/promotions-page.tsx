'use client';

import { ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { PageSkeleton, Panel, QueryView } from '@/components/admin-b/primitives';
import { Button } from '@/components/ui/button';
import { useMarketingItems, useMarketingSummary, useProgrammes } from '@/lib/api/admin-growth';

import { dt } from '../affiliates/format';
import { CountStrip, ItemsTable, StateChips, applyFilter, type StateFilter } from './lists';
import { COMPLIANCE_CHECKS, ComplianceChecksList, DemoNote, MarketingHeader, NewItemButton, ReviewPill } from './shared';

/** The compliance review queue: every submitted version of any kind, oldest first, each linking to its review page. */
export function ReviewQueue() {
  const q = useMarketingSummary();
  return (
    <Panel title="Compliance review queue" icon={ShieldCheck} demo description="Reviewed by admins with the compliance review permission — never by the author">
      <QueryView query={q} skeleton={<PageSkeleton tiles={0} rows={2} />}>
        {(s) =>
          s.reviewQueue.length === 0 ? (
            <p className="py-4 text-body-s text-text-secondary">Nothing is waiting for review.</p>
          ) : (
            <>
            {/* The list is capped (oldest first); the counts are not. Say so instead of implying it is the whole queue. */}
            {queueTotal(s) > s.reviewQueue.length ? (
              <p className="pb-2 text-caption text-text-warning" data-testid="queue-truncated">
                Showing the oldest {s.reviewQueue.length} of {queueTotal(s)} items in review. The rest are in the lists of
                each kind (Banners, Promotions, Announcements, Notifications, Referral campaigns, Pages).
              </p>
            ) : null}
            <ul className="flex flex-col divide-y divide-border-subtle">
              {s.reviewQueue.map((r) => (
                <li key={r.id} className="flex flex-col gap-1 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={`/admin/marketing/items/${r.id}`} className="text-label-l text-text-primary hover:underline focus-visible:shadow-focus-ring">{r.ref} · {r.title}</Link>
                    <ReviewPill row={r} />
                  </div>
                  <p className="text-caption text-text-tertiary">Submitted by {r.author} · {dt(r.review.submittedAt)} · v{r.latestVersion}</p>
                </li>
              ))}
            </ul>
            </>
          )
        }
      </QueryView>
    </Panel>
  );
}

/** Items in review across all kinds, from the counts (which are exact even when the queue list is capped). */
export function queueTotal(s: { counts: Record<string, { inReview: number }> }): number {
  return Object.values(s.counts).reduce((n, c) => n + c.inReview, 0);
}

export function PromotionsPage() {
  const query = useMarketingItems('promotion');
  const programmes = useProgrammes();
  const [filter, setFilter] = React.useState<StateFilter>('all');
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <MarketingHeader
        crumb="Promotions"
        title="Promotions"
        description="Every promotion is versioned and must pass compliance review before it goes live. Key terms are the published terms of the programme it promotes — they are never typed, so a page can never advertise terms that differ from what is enforced."
        actions={<NewItemButton kind="promotion" label="New promotion" />}
      />
      <QueryView query={query} skeleton={<PageSkeleton tiles={4} rows={6} />}>
        {(rows) => {
          const n = (s: string) => rows.filter((r) => r.state === s).length;
          // the LATEST version was sent back — also while an older approved version stays live
          const changes = rows.filter((r) => r.review.status === 'changes_requested').length;
          const review = rows.filter((r) => r.review.status === 'in_review');
          return (
            <>
              <CountStrip
                items={[
                  { label: 'Live', value: n('live'), sub: 'promotions in the player app', tone: 'success' },
                  { label: 'In compliance review', value: review.length, sub: review[0] ? `${review[0].ref} · submitted ${dt(review[0].review.submittedAt)}` : 'none waiting', tone: review.length ? 'warning' : undefined },
                  { label: 'Changes requested', value: changes, sub: 'the author saves a new version', tone: changes ? 'danger' : undefined },
                  { label: 'Scheduled', value: n('scheduled'), sub: 'approved, starting on their date' },
                  { label: 'Drafts', value: n('draft'), sub: 'not submitted yet' },
                ]}
              />
              <StateChips rows={rows} value={filter} onChange={setFilter} />
              <Panel title="All promotions" demo description="Key terms come from structured fields — the same values render in banners, pages and the player app" flush>
                <ItemsTable rows={applyFilter(rows, filter)} kind="promotion" noun="promotion" caption="Promotions" />
              </Panel>
            </>
          );
        }}
      </QueryView>
      <div className="grid gap-4 laptop:grid-cols-2">
        <ReviewQueue />
        <Panel title="What Compliance checks" icon={ShieldCheck} description="Promotions are welcome; misleading ones are not">
          <ComplianceChecksList items={COMPLIANCE_CHECKS} />
          <div className="mt-3"><DemoNote>Authors cannot approve their own promotion. Approval, rejection and every edit after approval create a new version and an audit-log entry.</DemoNote></div>
        </Panel>
      </div>
      <Panel title="Programmes you can promote" demo description="The published key terms of each programme — read from the same configuration the engine enforces">
        <QueryView query={programmes} skeleton={<PageSkeleton tiles={0} rows={3} />}>
          {(d) => (
            <ul className="grid gap-3 laptop:grid-cols-2">
              {d.items.map((p) => (
                <li key={p.programme} className="flex flex-col gap-1 rounded-md border border-border-subtle bg-bg-secondary p-3">
                  <p className="flex items-baseline justify-between gap-2"><span className="text-label-l text-text-primary">{p.label}</span><span className="text-caption text-text-tertiary">{p.type}</span></p>
                  <p className="text-body-s text-text-secondary">{p.keyTerms.amount}</p>
                  <p className="text-caption text-text-tertiary">Wagering: {p.keyTerms.wagering} · {p.keyTerms.expiry}</p>
                </li>
              ))}
            </ul>
          )}
        </QueryView>
        <p className="mt-3 text-caption text-text-tertiary">A promotion record publishes content and its terms. It does not create a bonus, grant credits or change odds, house edge or outcomes — new mechanics are an engineering change.</p>
        <div className="mt-3"><Button asChild variant="link" size="s"><Link href="/promotions/terms">Player-facing terms →</Link></Button></div>
      </Panel>
    </div>
  );
}
