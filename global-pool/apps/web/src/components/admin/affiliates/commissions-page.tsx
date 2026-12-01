'use client';

import { Calculator, ListChecks } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import * as React from 'react';

import { DataTable, KeyValues, PageSkeleton, Pagination, Panel, Pill, QueryView, RevealRegion, useRevealToken, type Column } from '@/components/admin-b/primitives';
import { EmptyState } from '@/components/ui/empty-state';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAccruals, useCommissions, type CommissionsResponse } from '@/lib/api/admin-growth';

import { count, credits, dt } from './format';
import { AffiliatesHeader, AffiliateStatusPill, DemoCreditsNote, ExportButton, PersonCell } from './shared';

const PAGE_SIZE = 10;

const SKIP_REASON: Record<string, string> = {
  referrer_on_break: 'Affiliate on a break / self-excluded',
  affiliate_suspended: 'Affiliate suspended',
};

/** The accrual rows of one affiliate (append-only ledger lines) and the recomputation of the newest one. */
function AccrualRows({ userId, month }: { userId: string; month: string }) {
  const q = useAccruals(userId, month);
  return (
    <QueryView query={q} skeleton={<PageSkeleton tiles={0} rows={4} />}>
      {(d) => (
        <div className="grid gap-4 laptop:grid-cols-[1fr_380px]">
          <Panel title={`Accrual rows · ${d.affiliate.handle ? `@${d.affiliate.handle}` : d.affiliate.publicId} · ${d.month}`} icon={ListChecks} demo description={d.note} flush>
            <DataTable
              caption="Accrual rows"
              columns={
                [
                  { key: 'round', header: 'Round', cell: (r) => `#${count(r.roundNumber)}` },
                  { key: 'invitee', header: 'Invited player', cell: (r) => r.invitee },
                  { key: 'entries', header: 'Entries', align: 'right', hideBelow: 'laptop', cell: (r) => count(r.entries) },
                  { key: 'fee', header: 'Platform fee', align: 'right', cell: (r) => credits(r.feeAmount) },
                  { key: 'rate', header: 'Rate', align: 'right', hideBelow: 'laptop', cell: (r) => `${r.ratePercent}%` },
                  {
                    key: 'amount',
                    header: 'Commission',
                    align: 'right',
                    cell: (r) =>
                      r.status === 'skipped' ? (
                        <Pill tone="neutral">Skipped · {SKIP_REASON[r.skipReason ?? ''] ?? r.skipReason ?? 'no reason recorded'}</Pill>
                      ) : (
                        <span className="tabular-nums">{credits(r.amount)}</span>
                      ),
                  },
                  { key: 'ok', header: 'Recomputed', hideBelow: 'laptop', cell: (r) => (r.status === 'skipped' ? '—' : r.matches ? <Pill tone="success">Matches fee × rate</Pill> : <Pill tone="danger">Differs</Pill>) },
                  { key: 'at', header: 'Settled (UTC)', hideBelow: 'desktop', cell: (r) => dt(r.settledAt) },
                ] as Column<(typeof d.items)[number]>[]
              }
              rows={d.items}
              rowKey={(r) => r.id}
              empty={<EmptyState type="no-data" title="No accrual rows in this month" description="Rows appear when a round with this affiliate’s invited players settles." />}
              mobileCard={(r) => (
                <div className="flex flex-col gap-1">
                  <div className="flex justify-between gap-2 text-label-m text-text-primary">
                    <span>Round #{count(r.roundNumber)} · {r.invitee}</span>
                    <span className="tabular-nums">{r.status === 'skipped' ? 'Skipped' : credits(r.amount)}</span>
                  </div>
                  <p className="text-caption text-text-tertiary">Fee {credits(r.feeAmount)} × {r.ratePercent}% · {dt(r.settledAt)}</p>
                </div>
              )}
            />
          </Panel>
          <Panel title="How a commission is computed" icon={Calculator} demo description="Recomputed from the platform-fee row — nobody types an amount">
            {d.example ? (
              <KeyValues
                items={[
                  { k: `Platform fee · round #${count(d.example.roundNumber)}`, v: `${d.example.feeAmount} DEMO` },
                  { k: 'Published rate', v: `× ${d.example.ratePercent}%` },
                  { k: 'Fee × rate, rounded down (6 decimals)', v: d.example.recomputed },
                  { k: 'Stored accrual row', v: d.example.stored },
                  { k: 'Result', v: d.example.recomputed === d.example.stored ? 'Identical' : 'DIFFERENT — investigate' },
                ]}
              />
            ) : (
              <p className="text-body-s text-text-secondary">No accrued row in this month to recompute.</p>
            )}
            <p className="mt-3 text-caption text-text-tertiary">Negative or missing rows do not exist: a round that earns nothing books a “skipped” line with the reason.</p>
          </Panel>
        </div>
      )}
    </QueryView>
  );
}

export function CommissionsPage() {
  const params = useSearchParams();
  const [month, setMonth] = React.useState<string | undefined>(undefined);
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<string | null>(params.get('affiliate'));
  const [revealTick, bumpReveal] = useRevealToken();
  React.useEffect(() => setPage(1), [month]);
  const query = useCommissions({ month, page, pageSize: PAGE_SIZE });

  const cols: Column<CommissionsResponse['items'][number]>[] = [
    { key: 'affiliate', header: 'Affiliate', cell: (r) => <PersonCell handle={r.handle} publicId={r.publicId} sub={`code ${r.code}`} /> },
    { key: 'refs', header: 'Referrals', align: 'right', hideBelow: 'laptop', cell: (r) => count(r.referrals) },
    { key: 'entries', header: 'Entries', align: 'right', hideBelow: 'laptop', cell: (r) => count(r.entries) },
    { key: 'fees', header: 'Platform fees', align: 'right', cell: (r) => credits(r.feeBasis) },
    {
      key: 'calc',
      header: 'Calculation',
      hideBelow: 'desktop',
      className: 'whitespace-normal',
      cell: () => <span className="text-caption text-text-secondary">fees × 20%, rounded down</span>,
    },
    { key: 'commission', header: 'Commission', align: 'right', cell: (r) => <span className="tabular-nums">{credits(r.commission)} <span className="text-caption text-text-tertiary">DEMO</span></span> },
    {
      key: 'status',
      header: 'Status',
      className: 'whitespace-normal',
      cell: (r) => (
        <span className="flex flex-col items-start gap-0.5">
          <AffiliateStatusPill status={r.status} />
          {r.skipped > 0 ? <span className="text-caption text-text-tertiary">{r.skipped} skipped round{r.skipped === 1 ? '' : 's'}</span> : null}
        </span>
      ),
    },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AffiliatesHeader
        crumb="Commissions"
        title="Commissions"
        description={
          <>
            Commission accruals per affiliate for a UTC month. This is a read-only view of the append-only ledger of accruals: no admin can edit an amount, and the plan is the
            published one for everybody — there is nothing to “adjust”.
          </>
        }
        actions={<ExportButton dataset="commissions" {...(month ? { month } : {})} noun="commission statement" />}
      />
      <QueryView query={query} skeleton={<PageSkeleton tiles={4} rows={8} />}>
        {(d) => (
          <>
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border-subtle bg-border-subtle laptop:grid-cols-5">
              {[
                { l: 'Period', v: d.period.name, s: `${d.period.isCurrent ? 'Accruing since' : 'From'} ${dt(d.period.startsAt)}`, demo: false },
                { l: 'Accrued to date', v: `${credits(d.summary.accrued)} DEMO`, s: `${count(d.summary.affiliates)} affiliates accruing`, demo: true },
                { l: 'Platform-fee basis', v: `${credits(d.summary.feeBasis)} DEMO`, s: `${count(d.summary.rows)} accrual rows`, demo: true },
                { l: 'Held / not accruing', v: `${count(d.summary.heldReferrals)} held referrals`, s: `${count(d.summary.underReviewAffiliates)} affiliates under review · ${count(d.summary.suspendedAffiliates)} suspended`, demo: false },
                { l: 'Period closes', v: dt(d.period.locksAt), s: d.summary.lastSettledAt ? `Last settled round ${dt(d.summary.lastSettledAt)}` : 'No settled round yet', demo: false },
              ].map((c) => (
                <div key={c.l} className="flex min-w-0 flex-col gap-1 bg-surface-default p-4">
                  <p className="text-overline uppercase text-text-tertiary">{c.l}</p>
                  <p className="break-words text-h5 text-text-primary tabular-nums">{c.v}</p>
                  <p className="text-caption text-text-tertiary">{c.s}</p>
                </div>
              ))}
            </div>

            <Panel
              title={`Accruals · ${d.period.name}`}
              demo
              description="Select an affiliate for the accrual rows · commission = fee rows of the invited players’ entries in settled rounds × the published rate"
              actions={
                <div className="w-[190px]">
                  <Select value={month ?? d.period.month} onValueChange={(v) => setMonth(v)}>
                    <SelectTrigger aria-label="Month">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[...new Set([d.period.month, ...d.period.months])].map((m) => (
                        <SelectItem key={m} value={m}>
                          {m}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              }
              flush
            >
              <DataTable
                caption={`Commission accruals ${d.period.month}`}
                columns={cols}
                rows={d.items}
                rowKey={(r) => r.userId}
                selectedKey={selected}
                onRowClick={(r) => {
                  setSelected(r.userId);
                  bumpReveal();
                }}
                empty={<EmptyState type="no-data" title={`Nothing accrued in ${d.period.name}`} description="Commission is booked when a round with an invited player’s entries settles." />}
                mobileCard={(r) => (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <PersonCell handle={r.handle} publicId={r.publicId} sub={`code ${r.code}`} />
                      <span className="text-label-l tabular-nums text-text-primary">{credits(r.commission)} DEMO</span>
                    </div>
                    <p className="text-caption text-text-tertiary">Fees {credits(r.feeBasis)} · {count(r.entries)} entries</p>
                  </div>
                )}
                footer={<Pagination page={d.page} pageSize={d.pageSize} total={d.total} totalPages={Math.max(1, Math.ceil(d.total / d.pageSize))} onPage={setPage} noun="affiliates" demo />}
              />
              <div className="flex items-center justify-between gap-3 border-t border-border-subtle bg-bg-secondary/60 px-4 py-3 tablet:px-5">
                <span className="text-body-s text-text-secondary">Total accrued · {d.period.name} · {count(d.summary.affiliates)} affiliates</span>
                <span className="text-label-l tabular-nums text-text-primary">{credits(d.summary.accrued)} DEMO credits</span>
              </div>
            </Panel>

            {selected ? <RevealRegion label="Accrual rows of the selected affiliate" token={revealTick}><AccrualRows userId={selected} month={d.period.month} /></RevealRegion> : (
              <Panel title="Rule" demo>
                <p className="text-body-s text-text-secondary">{d.rate.rule}</p>
                <p className="mt-2 text-body-s text-text-secondary">Earning window: {d.rate.months} months from the invited player’s sign-up. Rate: {d.rate.percent}% — the same for every affiliate.</p>
              </Panel>
            )}
            <DemoCreditsNote />
          </>
        )}
      </QueryView>
    </div>
  );
}
