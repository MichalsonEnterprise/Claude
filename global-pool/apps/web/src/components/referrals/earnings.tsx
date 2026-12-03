'use client';

import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  Coins,
  Download,
  Info,
  Receipt,
  Scale,
  TriangleAlert,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Demo } from '@/components/account/primitives';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { toast } from '@/components/ui/sonner';
import { failedQueries } from '@/lib/api/errors';
import { useReferralEarnings, type EarningsView } from '@/lib/api/referrals';
import { CANCELLED_NO_COMMISSION } from '@/lib/copy/rounds';
import { REFERRAL_PROGRAM, type RoundEarning } from '@gp/shared/referrals';

import {
  BarChart,
  BlockedBanner,
  CardTitleRow,
  ComplianceStrip,
  Credits,
  Kpi,
  PageSkeleton,
  REFERRAL_ROUTES,
  ReferralsPage,
  downloadText,
} from './parts';
import { ROUND_STATE_LABEL, compositionLine, earningsCsv, fmt, fmtInt, isPositive } from './format';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthShort = (key: string): string => MONTHS[Number(key.slice(5, 7)) - 1] ?? key;
const monthLong = (key: string): string => `${monthShort(key)} ${key.slice(0, 4)}`;

const STATE_BADGE: Record<
  RoundEarning['state'],
  { status: 'pending' | 'confirmed' | 'expired' | 'neutral'; tone: string }
> = {
  pending: { status: 'pending', tone: 'text-text-secondary' },
  available: { status: 'confirmed', tone: 'text-text-success' },
  cancelled: { status: 'expired', tone: 'text-text-tertiary' },
  skipped: { status: 'neutral', tone: 'text-text-tertiary' },
  paused: { status: 'neutral', tone: 'text-text-tertiary' },
};

/** USR-R4 — affiliate earnings: reconciled totals, monthly chart, worked example, earnings by round. */
export function ReferralEarningsPage() {
  const [page, setPage] = React.useState(1);
  const q = useReferralEarnings(page);
  const failure = failedQueries(q);
  const d = q.data;
  return (
    <ReferralsPage
      section="earnings"
      title="Affiliate earnings"
      description={`Your ${REFERRAL_PROGRAM.ratePercent}% share of the platform fees paid by players you invited. Calculated per round and settled after each draw — in DEMO credits.`}
      actions={
        <>
          <Button
            className="max-tablet:min-h-11"
            variant="secondary"
            leadingIcon={<Download aria-hidden />}
            disabled={!d || d.rounds.items.length === 0}
            onClick={() => {
              if (d && !downloadText('affiliate-earnings.csv', earningsCsv(d.rounds.items))) {
                toast({
                  type: 'error',
                  title: 'Export blocked',
                  description: 'Your browser blocked the download.',
                });
              }
            }}
          >
            Export CSV
          </Button>
          <Button className="max-tablet:min-h-11" asChild leadingIcon={<ArrowUpRight aria-hidden />}>
            <Link href={REFERRAL_ROUTES.payouts}>Request payout</Link>
          </Button>
        </>
      }
      banner={<BlockedBanner eligibility={d?.eligibility} />}
      failure={{
        failed: failure.failed && !d,
        error: failure.error,
        retry: failure.retry,
        retrying: failure.retrying,
        what: 'your affiliate earnings',
      }}
    >
      {!d ? (
        <PageSkeleton />
      ) : (
        <EarningsBody
          d={d}
          page={page}
          onPage={setPage}
          loading={q.isFetching && q.isPlaceholderData}
        />
      )}
    </ReferralsPage>
  );
}

function EarningsBody({
  d,
  page,
  onPage,
  loading,
}: {
  d: EarningsView;
  page: number;
  onPage: (p: number) => void;
  loading: boolean;
}) {
  const s = d.summary;
  const w = d.worked;
  const pages = Math.max(1, Math.ceil(d.rounds.total / d.rounds.pageSize));
  const from = d.rounds.total === 0 ? 0 : (page - 1) * d.rounds.pageSize + 1;
  const to = Math.min(d.rounds.total, page * d.rounds.pageSize);
  return (
    <div className="flex flex-col gap-4 tablet:gap-5" aria-busy={loading}>
      <div className="grid grid-cols-2 gap-3 tablet:gap-4 laptop:grid-cols-4">
        <Kpi
          label="Lifetime earned"
          icon={Coins}
          value={fmt(s.lifetime)}
          unit="DEMO"
          caption="From settled and pending rounds"
          testId="earn-lifetime"
        />
        <Kpi
          label="Available for payout"
          icon={CircleCheck}
          tone="available"
          value={fmt(s.available)}
          unit="DEMO"
          caption="Settled and not yet in a request"
          testId="earn-available"
        />
        <Kpi
          label="Pending"
          icon={Clock}
          tone="pending"
          value={fmt(s.pending)}
          unit="DEMO"
          caption={
            s.pendingRounds[0]
              ? `Round #${fmtInt(s.pendingRounds[0].number)} — settles after its draw`
              : 'No open rounds with commission'
          }
          testId="earn-pending"
        />
        <Kpi
          label="Paid out"
          icon={Receipt}
          tone="muted"
          value={fmt(s.paidOut)}
          unit="DEMO"
          caption="Payout execution is disabled in this DEMO build"
          testId="earn-paidout"
        />
      </div>
      <p
        className="flex flex-wrap items-center gap-2 text-caption text-text-tertiary"
        data-testid="reconciliation"
      >
        <Scale aria-hidden className="size-4 text-icon-muted" />
        {compositionLine(s)}
        <Demo size="xs" />
      </p>

      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1fr)_376px]">
        <Card className="min-w-0 gap-4" data-testid="monthly-chart">
          <CardTitleRow
            title="Monthly earnings"
            aside={
              <span className="text-caption text-text-tertiary">
                {monthLong(d.monthly[0]!.month)} –{' '}
                {monthLong(d.monthly[d.monthly.length - 1]!.month)} · DEMO credits
              </span>
            }
          />
          <BarChart
            caption="Settled commission per month in DEMO credits"
            bars={d.monthly.map((m) => ({
              label: monthLong(m.month),
              tick: monthShort(m.month),
              value: Number(m.amount), // geometry only
              text: fmt(m.amount),
              pendingText: fmt('0'),
              totalText: fmt(m.amount),
            }))}
            // axis labels only: the scale's own steps, not an amount
            format={(n) => (Number.isInteger(n) ? String(n) : n.toFixed(2))}
            height={200}
          />
          <p className="flex gap-2 text-caption text-text-tertiary">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
            Months show commission of rounds that settled in that month (
            {monthShort(d.monthly[d.monthly.length - 1]!.month)} is still running).
          </p>
        </Card>

        <Card className="gap-3" data-testid="worked-example">
          <CardTitleRow title={`How your ${REFERRAL_PROGRAM.ratePercent}% is calculated`} as="h3" />
          <dl className="flex flex-col gap-2 text-body-s">
            {[
              [`Referred qualifying entries (${monthLong(w.month)})`, fmtInt(w.entries)],
              ['× platform fee per entry', w.feePerEntry],
              ['= platform fees', fmt(w.fees)],
              ['× your share', `${w.ratePercent}%`],
            ].map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3">
                <dt className="text-text-secondary">{k}</dt>
                <dd className="tabular-nums text-text-primary">{v}</dd>
              </div>
            ))}
            <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-border-subtle pt-3">
              <dt className="text-body-s-strong text-text-primary">= your commission</dt>
              <dd className="text-number-m tabular-nums text-text-primary">
                <Credits value={w.commission} />
              </dd>
            </div>
          </dl>
          <p className="text-caption text-text-tertiary">
            Settled rounds of {monthLong(w.month)} only. Calculated on platform fees — never on
            deposits, stakes, wins or losses.
          </p>
          <p className="flex gap-2 text-caption text-text-secondary">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-text-warning" />
            {CANCELLED_NO_COMMISSION}
          </p>
        </Card>
      </div>

      <Card padding="none" className="overflow-hidden" data-testid="rounds-table">
        <div className="flex items-center gap-2 p-4 pb-3 tablet:p-5 tablet:pb-4">
          <h2 className="text-h5 text-text-primary">Earnings by round</h2>
          <Demo size="s" />
        </div>
        {d.rounds.total === 0 ? (
          <EmptyState
            title="No rounds with commission yet"
            description="Commission is booked when a round settles and an invited player who finished KYC took part. Share your link to get started."
            actions={
              <Button className="max-tablet:min-h-11" asChild variant="secondary">
                <Link href={REFERRAL_ROUTES.overview}>Get your link</Link>
              </Button>
            }
          />
        ) : (
          <>
            <TableContainer className="rounded-none border-0 border-t max-tablet:hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Round</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead align="right">Entries</TableHead>
                    <TableHead align="right">Platform fees</TableHead>
                    <TableHead align="right">Your {REFERRAL_PROGRAM.ratePercent}%</TableHead>
                    <TableHead>Settlement</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.rounds.items.map((r) => (
                    <TableRow
                      key={r.roundNumber}
                      data-testid="round-row"
                      className={r.state === 'pending' ? 'bg-surface-selected' : undefined}
                    >
                      <TableCell>
                        <span className="inline-flex items-center gap-2 font-medium">
                          Round #{fmtInt(r.roundNumber)} <Demo show={r.isDemo} size="xs" />
                        </span>
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          status={STATE_BADGE[r.state].status}
                          label={ROUND_STATE_LABEL[r.state]}
                        />
                      </TableCell>
                      <TableCell align="right">{fmtInt(r.entries)}</TableCell>
                      <TableCell align="right" className="text-text-secondary">
                        {fmt(r.fees)}
                      </TableCell>
                      <TableCell
                        align="right"
                        className={
                          isPositive(r.commission) ? 'text-text-primary' : 'text-text-tertiary'
                        }
                      >
                        {fmt(r.commission)}
                      </TableCell>
                      <TableCell
                        className={`max-w-[360px] whitespace-normal text-body-s ${STATE_BADGE[r.state].tone}`}
                      >
                        {r.note}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <ul className="flex flex-col tablet:hidden" data-testid="round-cards">
              {d.rounds.items.map((r) => (
                <li
                  key={r.roundNumber}
                  className={`flex items-center gap-3 border-t border-border-subtle px-4 py-3 ${r.state === 'pending' ? 'bg-surface-selected' : ''}`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-body-s-strong text-text-primary">
                      Round #{fmtInt(r.roundNumber)} · {fmtInt(r.entries)} entries
                    </p>
                    <p className={`text-caption ${STATE_BADGE[r.state].tone}`}>{r.note}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span
                      className={`text-number-s tabular-nums ${isPositive(r.commission) ? 'text-text-primary' : 'text-text-tertiary'}`}
                    >
                      {fmt(r.commission)}
                    </span>
                    <StatusBadge
                      status={STATE_BADGE[r.state].status}
                      label={ROUND_STATE_LABEL[r.state]}
                    />
                  </div>
                </li>
              ))}
            </ul>
            <nav
              aria-label="Pagination"
              className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle p-4"
            >
              <p className="text-caption text-text-secondary" data-testid="rounds-range">
                {from}–{to} of {fmtInt(d.rounds.total)} rounds
              </p>
              <div className="flex items-center gap-2">
                <Button
                  className="max-tablet:min-h-11"
                  variant="secondary"
                  disabled={page <= 1}
                  onClick={() => onPage(page - 1)}
                  leadingIcon={<ChevronLeft aria-hidden />}
                >
                  Previous
                </Button>
                <Button
                  className="max-tablet:min-h-11"
                  variant="secondary"
                  disabled={page >= pages}
                  onClick={() => onPage(page + 1)}
                  trailingIcon={<ChevronRight aria-hidden />}
                >
                  Next
                </Button>
              </div>
            </nav>
          </>
        )}
      </Card>
      <ComplianceStrip>
        Earnings are DEMO credits. Commission applies to Global Pool platform fees only (
        {REFERRAL_PROGRAM.platformFeePerEntry} per qualifying entry); games carry no platform fee.
        Accruals are append-only: a row is never edited. In this DEMO build nothing is corrected by hand.
      </ComplianceStrip>
    </div>
  );
}
