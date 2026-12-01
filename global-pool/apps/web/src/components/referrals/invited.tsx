'use client';

import { ChevronLeft, ChevronRight, Download, EyeOff, Flag, Info, UserPlus } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Demo, NoteBox } from '@/components/account/primitives';
import { Avatar } from '@/components/ui/avatar';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/sonner';
import { failedQueries } from '@/lib/api/errors';
import { useReferralInvited, type InvitedView } from '@/lib/api/referrals';
import {
  INVITED_FILTERS,
  REFERRAL_PROGRAM,
  type InvitedFilter,
  type InvitedRow,
} from '@gp/shared/referrals';

import {
  BlockedBanner,
  ComplianceStrip,
  Credits,
  PageSkeleton,
  REFERRAL_ROUTES,
  ReferralsPage,
  downloadText,
} from './parts';
import {
  EARN_KYC,
  FILTER_LABEL,
  INVITED_BADGE,
  fmt,
  fmtDate,
  fmtInt,
  invitedCsv,
  isPositive,
  kycText,
} from './format';

const PAGE_SIZE = 10;

/** USR-R3 — invited users: masked handles, activity totals only. */
export function ReferralInvitedPage() {
  const [filter, setFilter] = React.useState<InvitedFilter>('all');
  const [search, setSearch] = React.useState('');
  const [debounced, setDebounced] = React.useState('');
  const [page, setPage] = React.useState(1);
  React.useEffect(() => {
    const id = window.setTimeout(() => setDebounced(search.trim()), 250);
    return () => window.clearTimeout(id);
  }, [search]);
  React.useEffect(() => setPage(1), [filter, debounced]);

  const q = useReferralInvited({ filter, q: debounced, page, pageSize: PAGE_SIZE });
  const failure = failedQueries(q);
  const d = q.data;
  return (
    <ReferralsPage
      section="invited"
      title="Invited users"
      description="Everyone who joined with your link or code. Handles are masked to protect their privacy."
      actions={
        <>
          <SearchInput
            size="m"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onClear={() => setSearch('')}
            placeholder="Search by handle…"
            aria-label="Search invited players by their visible handle"
            groupClassName="w-full max-tablet:h-12 tablet:w-[240px]"
          />
          <Button
            className="max-tablet:min-h-11"
            variant="secondary"
            leadingIcon={<Download aria-hidden />}
            disabled={!d || d.items.length === 0}
            onClick={() => {
              if (d && !downloadText('invited-users.csv', invitedCsv(d.items))) {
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
        </>
      }
      banner={<BlockedBanner eligibility={d?.eligibility} />}
      failure={{
        failed: failure.failed && !d,
        error: failure.error,
        retry: failure.retry,
        retrying: failure.retrying,
        what: 'your invited players',
      }}
    >
      {!d ? (
        <PageSkeleton kpis={0} />
      ) : (
        <InvitedBody
          d={d}
          filter={filter}
          onFilter={setFilter}
          page={page}
          onPage={setPage}
          loading={q.isFetching && q.isPlaceholderData}
          searching={debounced.length > 0}
        />
      )}
    </ReferralsPage>
  );
}

function InvitedBody({
  d,
  filter,
  onFilter,
  page,
  onPage,
  loading,
  searching,
}: {
  d: InvitedView;
  filter: InvitedFilter;
  onFilter: (f: InvitedFilter) => void;
  page: number;
  onPage: (p: number) => void;
  loading: boolean;
  searching: boolean;
}) {
  const pages = Math.max(1, Math.ceil(d.total / d.pageSize));
  const from = d.total === 0 ? 0 : (page - 1) * d.pageSize + 1;
  const to = Math.min(d.total, page * d.pageSize);
  return (
    <div className="flex flex-col gap-4" aria-busy={loading}>
      <div className="flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between">
        <Tabs
          value={filter}
          onValueChange={(v) => onFilter(v as InvitedFilter)}
          className="min-w-0"
        >
          <TabsList variant="segmented" aria-label="Filter invited players" className="max-w-full">
            {INVITED_FILTERS.map((f) => (
              <TabsTrigger key={f} value={f} className="min-h-9 max-tablet:min-h-11">
                {FILTER_LABEL[f]} · {fmtInt(d.counts[f])}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <p className="text-caption text-text-tertiary">Sorted by your commission, highest first</p>
      </div>
      <NoteBox tone="info" icon={EyeOff} className="py-3">
        <span data-testid="privacy-note">
          You see activity totals only — never your friends’ balances, deposits, wins or losses.
          Commission runs for {REFERRAL_PROGRAM.earningMonths} months from each friend’s sign-up.
        </span>
      </NoteBox>

      {d.total === 0 ? (
        <Card>
          {d.counts.all === 0 ? (
            <EmptyState
              icon={<UserPlus aria-hidden />}
              title="Nobody has joined with your link yet"
              description="When a friend signs up with your link or code, they appear here with a masked handle. Share your link from the overview."
              actions={
                <Button className="max-tablet:min-h-11" asChild>
                  <Link href={REFERRAL_ROUTES.overview}>Get your link</Link>
                </Button>
              }
            />
          ) : (
            <EmptyState
              type="no-results"
              title={searching ? 'No player matches that search' : 'No players in this filter'}
              description="Try another filter, or clear the search. Search only matches the visible part of a handle."
              actions={
                <Button className="max-tablet:min-h-11" variant="secondary" onClick={() => onFilter('all')}>
                  Show everyone
                </Button>
              }
            />
          )}
        </Card>
      ) : (
        <>
          <DesktopTable d={d} />
          <MobileCards d={d} />
        </>
      )}

      {d.total > 0 && (
        <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-caption text-text-secondary" data-testid="invited-range">
            {from}–{to} of {fmtInt(d.total)}
          </p>
          <div className="flex items-center gap-2">
            <Button
              className="max-tablet:min-h-11"
              variant="secondary"
              size="m"
              disabled={page <= 1}
              onClick={() => onPage(page - 1)}
              leadingIcon={<ChevronLeft aria-hidden />}
            >
              Previous
            </Button>
            <span className="min-w-16 text-center text-caption text-text-tertiary">
              Page {page} of {pages}
            </span>
            <Button
              className="max-tablet:min-h-11"
              variant="secondary"
              size="m"
              disabled={page >= pages}
              onClick={() => onPage(page + 1)}
              trailingIcon={<ChevronRight aria-hidden />}
            >
              Next
            </Button>
          </div>
        </nav>
      )}

      <div className="flex flex-col gap-2 text-caption text-text-secondary tablet:flex-row tablet:gap-8">
        <p className="flex gap-2">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
          Unverified friends don’t earn you commission until they complete {EARN_KYC}. You see each friend masked
          (a few characters of the handle), when they joined, their verification level, and their qualifying
          entries, platform fees and your commission on them — never a name, e-mail, wallet or balance. They are
          told this on your invite link.
        </p>
        <p className="flex gap-2">
          <Flag aria-hidden className="mt-0.5 size-4 shrink-0 text-text-warning" />
          <span>
            Seeing a handle you don’t recognise? Self-referrals and fake accounts earn no commission. In this DEMO
            build nobody answers support messages, so there is nobody to report it to.
          </span>
        </p>
      </div>
      <ComplianceStrip>
        Counts and amounts are DEMO credits. Commission = {REFERRAL_PROGRAM.ratePercent}% of the{' '}
        {REFERRAL_PROGRAM.platformFeePerEntry} platform fee on referred qualifying entries (settled
        rounds). A player held by a fraud check earns nothing, and in this DEMO build nothing clears the hold.
      </ComplianceStrip>
    </div>
  );
}

function Player({ r }: { r: InvitedRow }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <Avatar initials={r.initials} size="m" />
      <span className="flex min-w-0 flex-col">
        <span className="flex items-center gap-2">
          <span
            className="truncate text-body-s-strong text-text-primary"
            data-testid="invited-handle"
          >
            {r.handleMasked}
          </span>
          <Demo show={r.isDemo} size="xs" />
        </span>
        <span className="text-caption text-text-tertiary">Joined {fmtDate(r.joinedAt)}</span>
      </span>
    </span>
  );
}

function KycBadge({ kyc }: { kyc: InvitedRow['kyc'] }) {
  return kyc === 'none' ? (
    <StatusBadge status="neutral" label="Not started" />
  ) : (
    <StatusBadge status="approved" label={kycText(kyc)} />
  );
}

function DesktopTable({ d }: { d: InvitedView }) {
  return (
    <TableContainer className="max-tablet:hidden" data-testid="invited-table">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Player</TableHead>
            <TableHead>KYC</TableHead>
            <TableHead>Status</TableHead>
            <TableHead align="right">Entries</TableHead>
            <TableHead align="right">Fees generated</TableHead>
            <TableHead align="right">Your {REFERRAL_PROGRAM.ratePercent}%</TableHead>
            <TableHead>Earning until</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {d.items.map((r) => (
            <TableRow key={r.id} data-testid="invited-row">
              <TableCell>
                <Player r={r} />
              </TableCell>
              <TableCell>
                <KycBadge kyc={r.kyc} />
              </TableCell>
              <TableCell>
                <StatusBadge
                  status={INVITED_BADGE[r.status].status}
                  label={INVITED_BADGE[r.status].label}
                />
              </TableCell>
              <TableCell align="right">{fmtInt(r.entries)}</TableCell>
              <TableCell align="right" className="text-text-secondary">
                {fmt(r.fees)}
              </TableCell>
              <TableCell
                align="right"
                className={isPositive(r.commission) ? 'text-text-success' : 'text-text-tertiary'}
              >
                {fmt(r.commission)}
              </TableCell>
              <TableCell className="text-text-secondary">
                {r.earningUntil ? fmtDate(r.earningUntil) : 'Starts after KYC'}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow className="bg-bg-secondary">
            <TableCell colSpan={3}>
              <span className="inline-flex items-center gap-2 text-body-s-strong">
                All {fmtInt(d.totals.players)} players <Demo size="xs" />
              </span>
            </TableCell>
            <TableCell align="right">{fmtInt(d.totals.entries)}</TableCell>
            <TableCell align="right">{fmt(d.totals.fees)}</TableCell>
            <TableCell align="right" className="text-text-success">
              {fmt(d.totals.commission)}
            </TableCell>
            <TableCell />
          </TableRow>
        </TableFooter>
      </Table>
    </TableContainer>
  );
}

function MobileCards({ d }: { d: InvitedView }) {
  return (
    <ul className="flex flex-col gap-3 tablet:hidden" data-testid="invited-cards">
      {d.items.map((r) => (
        <li key={r.id}>
          <Card padding="s" className="gap-3" data-testid="invited-card">
            <div className="flex items-start justify-between gap-2">
              <Player r={r} />
              <StatusBadge
                status={INVITED_BADGE[r.status].status}
                label={INVITED_BADGE[r.status].label}
              />
            </div>
            <dl className="grid grid-cols-3 gap-2">
              {[
                ['Entries', fmtInt(r.entries), 'text-text-primary'],
                ['Fees', fmt(r.fees), 'text-text-secondary'],
                [
                  `Your ${REFERRAL_PROGRAM.ratePercent}%`,
                  fmt(r.commission),
                  isPositive(r.commission) ? 'text-text-success' : 'text-text-tertiary',
                ],
              ].map(([k, v, c]) => (
                <div key={k}>
                  <dt className="text-caption text-text-tertiary">{k}</dt>
                  <dd className={`text-number-s tabular-nums ${c}`}>{v}</dd>
                </div>
              ))}
            </dl>
            <p className="flex flex-wrap items-center gap-x-2 text-caption text-text-tertiary">
              <KycBadge kyc={r.kyc} />
              {r.earningUntil
                ? `Earning until ${fmtDate(r.earningUntil)}`
                : 'Earning starts after KYC'}
            </p>
          </Card>
        </li>
      ))}
      <li className="flex items-center justify-between rounded-md bg-bg-secondary px-4 py-3 text-body-s">
        <span className="inline-flex items-center gap-2 text-body-s-strong">
          All {fmtInt(d.totals.players)} players · lifetime <Demo size="xs" />
        </span>
        <span className="text-text-success">
          <Credits value={d.totals.commission} />
        </span>
      </li>
    </ul>
  );
}
