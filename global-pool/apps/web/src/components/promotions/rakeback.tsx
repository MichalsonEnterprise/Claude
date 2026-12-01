'use client';

import { formatDateTimeUTC, formatDateUTC } from '@gp/shared/format';
import { money } from '@gp/shared/money';
import { CASHBACK, RAKEBACK } from '@gp/shared/promotions';
import { Info, Percent, RotateCcw, Target, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { toast } from '@/components/ui/sonner';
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
import { failedQueries } from '@/lib/api/errors';
import {
  promotionsApi,
  useClaimMutation,
  useRakebackView,
  type CashbackOlderView,
  type RakebackView,
} from '@/lib/api/promotions';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import {
  CASHBACK_CLAIM_TIME,
  compactRemaining,
  fmt,
  fmtSigned,
  isNegative,
  isPositive,
  weekLabel,
} from './format';
import {
  BlockedNotice,
  ClaimErrorNote,
  OnboardingPending,
  PromoPage,
  PromoSkeleton,
  RgStrip,
  SignInPrompt,
  TermsLink,
  ReadErrorNote,
  TermsTextLink,
  useOnboardingPending,
  useServerNow,
} from './parts';

/** PROMO-03 — rakeback (share of the published house edge on your settled wagers) and weekly cashback. */
export function RakebackPage() {
  const auth = useAuth();
  const q = useRakebackView();
  const member = auth.status === 'member';
  const pending = useOnboardingPending();
  const failure = failedQueries(q);
  const d = q.data;
  return (
    <PromoPage
      tab="rakeback"
      title="Rewards"
      description={`Rakeback returns ${RAKEBACK.sharePercent}% of the house edge on every settled bet; cashback returns ${CASHBACK.percent}% of a week’s net losses. Both are DEMO credits for your play balance — no wagering.`}
      balances={member && !pending ? { play: d?.playBalance, loading: q.isPending } : undefined}
    >
      {auth.status === 'loading' ? (
        <PromoSkeleton />
      ) : !member ? (
        <>
          <SignInPrompt what="see your rakeback and cashback" />
          <HowItWorks />
        </>
      ) : pending ? (
        <>
          <OnboardingPending />
          <HowItWorks />
        </>
      ) : failure.failed ? (
        <ErrorState
          error={failure.error}
          onRetry={failure.retry}
          retrying={failure.retrying}
          what="your rakeback and cashback"
        />
      ) : !d ? (
        <PromoSkeleton />
      ) : (
        <RakebackBody data={d} />
      )}
      <RgStrip>
        Rakeback and cashback never change odds or outcomes, and they do not make losses profitable.
        They are DEMO credits with no cash value. 18+ only.
      </RgStrip>
    </PromoPage>
  );
}

function RakebackBody({ data }: { data: RakebackView }) {
  const { rakeback, cashback } = data;
  const blocked = !data.eligibility.canClaim;
  const now = useServerNow(data.serverTime);
  const claim = useClaimMutation((_: void, key) => promotionsApi.claimRakeback(key));
  const empty = rakeback.lines.length === 0;
  const cannot = blocked || !rakeback.canClaim;

  return (
    <>
      <BlockedNotice eligibility={data.eligibility} />
      <section aria-labelledby="rakeback-title" className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h2 id="rakeback-title" className="text-h3">
            Rakeback
          </h2>
          <p className="max-w-[720px] text-body-s text-text-secondary">
            {RAKEBACK.sharePercent}% of the published house edge on your settled bets accrues on
            every settled bet and is credited to your play balance when you claim. Claim any time —
            no minimum, no expiry, no wagering. The same rate for every player.
          </p>
        </div>
        <div className="grid gap-4 laptop:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] laptop:gap-6">
          <Card
            padding="l"
            variant="default"
            className={cn('gap-4', !empty && 'border-border-brand')}
            aria-labelledby="claimable-title"
          >
            <CardHeader>
              <div className="flex items-center gap-3">
                <span className="flex size-11 items-center justify-center rounded-lg bg-brand-tint text-icon-brand">
                  <Target aria-hidden className="size-6" />
                </span>
                <div className="flex flex-col gap-0.5">
                  <p className="text-overline uppercase text-text-brand">
                    Rakeback · {rakeback.sharePercent}% of house edge
                  </p>
                  <h3 id="claimable-title" className="text-h5">
                    {empty ? 'Nothing accrued yet' : 'Claimable now'}
                  </h3>
                </div>
              </div>
              <DemoBadge size="s" />
            </CardHeader>
            <p className="flex items-baseline gap-2" data-testid="rakeback-amount">
              <span className="text-display-xl tabular-nums">{fmt(rakeback.claimable)}</span>
              <span className="text-h5 text-text-secondary">DEMO</span>
            </p>
            <p className="text-body-s text-text-secondary">
              {empty
                ? 'A new period has started: play a settled bet and its share of the house edge appears here.'
                : 'Added to your play balance — no wagering. DEMO credits have no cash value.'}
            </p>
            <Button
              size="l"
              block
              className="max-tablet:min-h-11"
              loading={claim.isPending}
              disabled={cannot || claim.isPending}
              leadingIcon={<Percent aria-hidden />}
              data-testid="claim-rakeback"
              onClick={() =>
                claim.mutate(undefined, {
                  onSuccess: (r) =>
                    toast({
                      type: 'success',
                      title: 'Rakeback claimed',
                      description: `+${fmt(r.claim.amount)} DEMO credits added to your play balance.`,
                    }),
                })
              }
            >
              {blocked
                ? 'Claims are paused'
                : empty || !rakeback.canClaim
                  ? 'Nothing to claim yet'
                  : `Claim ${fmt(rakeback.claimable)} DEMO`}
            </Button>
            <ClaimErrorNote error={claim.error} />
            <dl className="flex flex-col gap-2 text-body-s">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-text-secondary">Last claim</dt>
                <dd className="text-right tabular-nums">
                  {rakeback.lastClaim
                    ? `${formatDateTimeUTC(rakeback.lastClaim.at)} · ${fmt(rakeback.lastClaim.amount)} DEMO`
                    : 'No claim yet'}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-text-secondary">Accruing since</dt>
                <dd className="text-right tabular-nums">
                  {rakeback.since ? formatDateTimeUTC(rakeback.since) : 'your first bet'}
                </dd>
              </div>
            </dl>
          </Card>

          <Card padding="none" className="overflow-hidden" aria-labelledby="calc-title">
            <CardHeader className="p-5 pb-3">
              <CardTitle as="h3" id="calc-title">
                How {fmt(rakeback.claimable)} DEMO was calculated
              </CardTitle>
              <DemoBadge size="m" />
            </CardHeader>
            <p className="px-5 pb-3 text-body-s text-text-secondary">
              Settled bets{' '}
              {rakeback.since
                ? `since your last claim (${formatDateTimeUTC(rakeback.since)})`
                : 'since your first bet'}
              . Amounts in DEMO credits.
            </p>
            {empty ? (
              <EmptyState
                title="No settled bets in this period"
                description="Rakeback is computed from your own settled DEMO bets and the published house edge of each game."
                actions={
                  <Button asChild variant="secondary" size="m" className="max-tablet:min-h-11">
                    <Link href="/games">Browse games</Link>
                  </Button>
                }
              />
            ) : (
              <TableContainer className="rounded-none border-x-0 border-b-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Game</TableHead>
                      <TableHead className="text-right">Wagered (settled)</TableHead>
                      <TableHead className="text-right">House edge</TableHead>
                      <TableHead className="text-right">Edge amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rakeback.lines.map((l) => (
                      <TableRow key={l.slug}>
                        <TableCell>{l.name}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmt(l.wagered)}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {l.edgePercent === null ? '—' : `${l.edgePercent}%`}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {l.edgePercent === null ? 'Not eligible' : fmt(l.edgeAmount)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell>Total house edge × {rakeback.sharePercent}%</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmt(rakeback.totalWagered)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmt(rakeback.totalEdge)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-text-success">
                        = {fmt(rakeback.claimable)} DEMO
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              </TableContainer>
            )}
            <p className="flex items-start gap-2 p-5 pt-3 text-caption text-text-tertiary">
              <Info aria-hidden className="mt-px size-4 shrink-0" />
              Global Pool entries are not DEMO bets and earn no rakeback. Each game’s house edge is
              the published one, identical for every player; the result is rounded down to 0.01.
            </p>
          </Card>
        </div>
      </section>

      <section aria-labelledby="cashback-title" className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h2 id="cashback-title" className="text-h3">
            Weekly cashback
          </h2>
          <p className="max-w-[720px] text-body-s text-text-secondary">
            {cashback.percent}% of your net DEMO losses from Monday 00:00 to Sunday 23:59 UTC,
            calculated on settled bets. Claimable from Monday {CASHBACK_CLAIM_TIME} for the week
            before — it never expires. Nothing is returned for a winning week.
          </p>
        </div>
        <div className="grid gap-4 laptop:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] laptop:gap-6">
          <div className="flex flex-col gap-4">
            <Card padding="m" className="gap-3" aria-labelledby="cb-card">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <RotateCcw aria-hidden className="size-5 text-icon-brand" />
                  <CardTitle as="h3" id="cb-card">
                    Weekly cashback
                  </CardTitle>
                </div>
                <DemoBadge size="s" />
              </CardHeader>
              <dl className="flex flex-col gap-2 text-body-s">
                {[
                  ['Rate', `${cashback.percent}% of net losses`],
                  ['This week', weekLabel(cashback.thisWeek.week)],
                  [
                    'Next claimable',
                    `Mon ${formatDateUTC(cashback.thisWeek.claimableAt)}, ${CASHBACK_CLAIM_TIME}`,
                  ],
                  [
                    'Claimable now',
                    cashback.claimableCount > 0
                      ? `${fmt(cashback.claimableTotal)} DEMO · ${cashback.claimableCount} ${cashback.claimableCount === 1 ? 'week' : 'weeks'}`
                      : 'Nothing yet',
                  ],
                  [
                    'Last claimed',
                    cashback.lastPaid
                      ? `${fmt(cashback.lastPaid.amount)} DEMO · ${formatDateUTC(cashback.lastPaid.at)}`
                      : 'Nothing yet',
                  ],
                ].map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between gap-3">
                    <dt className="text-text-secondary">{k}</dt>
                    <dd className="text-right tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-caption text-text-tertiary">
                You see the amount before you claim it. <TermsLink section="cashback" />
              </p>
            </Card>
            <Card padding="m" className="gap-3" aria-labelledby="week-so-far">
              <CardHeader>
                <CardTitle as="h3" id="week-so-far">
                  This week so far
                </CardTitle>
                <DemoBadge size="s" />
              </CardHeader>
              <div className="flex items-baseline justify-between text-body-s">
                <span className="text-text-secondary">Net result · Mon – today</span>
                <span
                  className={cn(
                    'tabular-nums',
                    isNegative(cashback.thisWeek.net)
                      ? 'text-text-danger'
                      : isPositive(cashback.thisWeek.net)
                        ? 'text-text-success'
                        : '',
                  )}
                >
                  {fmtSigned(cashback.thisWeek.net)} DEMO
                </span>
              </div>
              <div className="flex items-baseline justify-between text-body-s">
                <span className="text-text-secondary">
                  Estimated cashback ({cashback.percent}%)
                </span>
                <span className="tabular-nums text-text-success">
                  {fmt(cashback.thisWeek.amount)} DEMO
                </span>
              </div>
              <p className="text-caption text-text-tertiary" data-testid="cashback-week-end">
                Week ends in {now === null ? '—' : compactRemaining(cashback.thisWeek.endsAt, now)}{' '}
                ({formatDateTimeUTC(cashback.thisWeek.endsAt)}). Estimate only — the final amount is
                calculated on settled bets. Cashback softens losses; it never makes them profitable.
              </p>
            </Card>
          </div>
          <CashbackHistory data={data} blocked={blocked} />
        </div>
      </section>

      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] laptop:items-start laptop:gap-6">
        <HowItWorks />
        <Alert
          type="warning"
          title="Don’t chase losses"
          data-testid="chase-warning"
          actions={
            <div className="flex flex-wrap gap-2">
              <Button className="max-tablet:min-h-11" asChild variant="secondary" size="s">
                <Link href="/responsible-gaming">Set limits</Link>
              </Button>
              <Button className="max-tablet:min-h-11" asChild variant="ghost" size="s">
                <Link href="/responsible-gaming/cooling-off">Take a break</Link>
              </Button>
            </div>
          }
        >
          Cashback returns {cashback.percent}% — the other{' '}
          {money(100).minus(cashback.percent).toString()}% of a loss is still lost. Your loss limits
          and time limits apply to DEMO play too.
        </Alert>
      </div>
    </>
  );
}

function CashbackHistory({ data, blocked }: { data: RakebackView; blocked: boolean }) {
  // One idempotency key PER WEEK: a lost answer for week A must never be reused for week B (truth#13).
  const claim = useClaimMutation(
    ({ week }: { week: string }, key) => promotionsApi.claimCashback(week, key),
    ({ week }) => week,
  );
  const [active, setActive] = React.useState<string | null>(null);
  const claimWeek = (week: string) => {
    setActive(week);
    claim.mutate(
      { week },
      {
        onSuccess: (r) =>
          toast({
            type: 'success',
            title: 'Cashback claimed',
            description: `+${fmt(r.claim.amount)} DEMO credits added to your play balance.`,
          }),
      },
    );
  };
  const claimButton = (w: RakebackView['cashback']['weeks'][number]) => (
    <Button
      size="s"
      className="max-tablet:min-h-11"
      loading={claim.isPending && active === w.week}
      disabled={blocked || claim.isPending}
      onClick={() => claimWeek(w.week)}
    >
      Claim {fmt(w.amount)}
    </Button>
  );
  const statusCell = (w: RakebackView['cashback']['weeks'][number]) => {
    switch (w.status) {
      case 'accruing':
        return <span className="text-text-secondary">Pays {shortPay(w.claimableAt)}</span>;
      case 'pending':
        return <span className="text-text-secondary">Pays {shortPay(w.claimableAt)}</span>;
      case 'claimed':
        return (
          <span className="text-text-success">
            Claimed {w.claimedAt ? formatDateUTC(w.claimedAt) : ''}
          </span>
        );
      case 'no_loss':
        return <span className="text-text-tertiary">No net loss</span>;
      case 'claimable':
        return claimButton(w);
    }
  };
  return (
    <Card padding="none" className="overflow-hidden" aria-labelledby="cb-history">
      <CardHeader className="p-5 pb-3">
        <CardTitle as="h3" id="cb-history">
          Cashback history
        </CardTitle>
        <DemoBadge size="m" />
      </CardHeader>
      <TableContainer className="rounded-none border-x-0 border-b-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Period</TableHead>
              <TableHead className="text-right">Net result</TableHead>
              <TableHead className="text-right">Cashback {data.cashback.percent}%</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.cashback.weeks.map((w) => (
              <TableRow key={w.week} data-testid={`cashback-week-${w.week}`}>
                <TableCell className="whitespace-nowrap">
                  {weekLabel(w.week)}
                  {w.status === 'accruing' ? ' (this week)' : ''}
                </TableCell>
                <TableCell
                  className={cn(
                    'text-right tabular-nums',
                    isNegative(w.net)
                      ? 'text-text-danger'
                      : isPositive(w.net)
                        ? 'text-text-success'
                        : '',
                  )}
                >
                  {fmtSigned(w.net)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {w.status === 'accruing' ? `≈${fmt(w.amount)}` : fmt(w.amount)}
                </TableCell>
                {/* wraps instead of being clipped at the card edge ("Pays Mon 7 Dec, 10:00 UTC", verify2 runner#12) */}
                <TableCell className="min-w-[9rem] whitespace-normal">{statusCell(w)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <OlderWeeks
        older={data.cashback.older}
        percent={data.cashback.percent}
        renderClaim={claimButton}
      />
      <div className="flex flex-col gap-2 p-5 pt-3">
        {active && <ClaimErrorNote error={claim.error} />}
        <p className="flex items-start gap-2 text-caption text-text-tertiary">
          <Info aria-hidden className="mt-px size-4 shrink-0" />
          Net result = returned − staked on settled DEMO bets for the week. Global Pool entries are
          not included.
        </p>
      </div>
    </Card>
  );
}

/**
 * Cashback never expires, so EVERY unclaimed week with a loss stays claimable — not only the four of the table. The first
 * page ships with the rakeback view; "Show older weeks" fetches the next bounded pages (`nextBefore`).
 */
function OlderWeeks({
  older,
  percent,
  renderClaim,
}: {
  older: CashbackOlderView;
  percent: string;
  renderClaim: (w: RakebackView['cashback']['weeks'][number]) => React.ReactNode;
}) {
  const [extra, setExtra] = React.useState<CashbackOlderView['weeks']>([]);
  const [nextBefore, setNextBefore] = React.useState<string | null>(older.nextBefore);
  const [loading, setLoading] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  // A claim refreshes the view: its first page is the truth again, so the pages fetched on top of it start over.
  const signature = `${older.total}|${older.totalAmount}|${older.nextBefore ?? ''}`;
  React.useEffect(() => {
    setExtra([]);
    setNextBefore(older.nextBefore);
    setFailed(null);
  }, [signature, older.nextBefore]);
  if (older.total === 0) return null;
  const weeks = [...older.weeks, ...extra];
  const more = async () => {
    if (!nextBefore || loading) return;
    setLoading(true);
    setFailed(null);
    try {
      const page = await promotionsApi.cashbackOlder(nextBefore, older.pageSize);
      setExtra((e) => [...e, ...page.weeks]);
      setNextBefore(page.nextBefore);
    } catch (err) {
      setFailed(err);
    } finally {
      setLoading(false);
    }
  };
  return (
    <section
      aria-labelledby="cb-older"
      className="flex flex-col gap-2 border-t border-border-subtle"
      data-testid="cashback-older"
    >
      <div className="flex flex-col gap-1 px-5 pt-4">
        <h4 id="cb-older" className="text-label-l">
          Older weeks · never expire
        </h4>
        <p className="text-caption text-text-tertiary">
          {older.total} older {older.total === 1 ? 'week is' : 'weeks are'} still claimable —{' '}
          {fmt(older.totalAmount)} DEMO in total at {percent}% of each week’s net loss.
        </p>
      </div>
      <TableContainer className="rounded-none border-x-0 border-b-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Period</TableHead>
              <TableHead className="text-right">Net result</TableHead>
              <TableHead className="text-right">Cashback {percent}%</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {weeks.map((w) => (
              <TableRow key={w.week} data-testid={`cashback-older-${w.week}`}>
                <TableCell className="whitespace-nowrap">{weekLabel(w.week)}</TableCell>
                <TableCell className="text-right tabular-nums text-text-danger">
                  {fmtSigned(w.net)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{fmt(w.amount)}</TableCell>
                <TableCell className="min-w-[9rem] whitespace-normal">{renderClaim(w)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {(nextBefore || failed !== null) && (
        <div className="flex flex-col items-start gap-2 px-5 pt-1 pb-1">
          {failed !== null && <ReadErrorNote error={failed} what="older weeks" />}
          {nextBefore && (
            <Button
              variant="secondary"
              size="m"
              className="max-tablet:min-h-11"
              loading={loading}
              onClick={() => void more()}
              data-testid="cashback-older-more"
            >
              {failed !== null ? 'Try again' : 'Show older weeks'}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

const shortPay = (iso: string) => {
  const d = new Date(iso);
  return `Mon ${d.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]}, ${CASHBACK_CLAIM_TIME}`;
};

function HowItWorks() {
  return (
    <Card padding="m" className="gap-4" aria-labelledby="rb-vs-cb">
      <CardTitle as="h2" id="rb-vs-cb">
        Rakeback vs cashback
      </CardTitle>
      <div className="grid gap-3 tablet:grid-cols-2">
        {[
          {
            icon: <Target aria-hidden className="size-5 text-icon-brand" />,
            title: 'Rakeback',
            lines: [
              'Based on how much you wager',
              'Win or lose, every settled bet counts',
              'Accrues as bets settle · credited when you claim, any time',
            ],
          },
          {
            icon: <RotateCcw aria-hidden className="size-5 text-icon-brand" />,
            title: 'Cashback',
            lines: [
              'Based on net losses over a week',
              'Nothing is returned for a winning week',
              `Claimable from Monday ${CASHBACK_CLAIM_TIME}`,
            ],
          },
        ].map((c) => (
          <div key={c.title} className="flex flex-col gap-2 rounded-md bg-surface-raised p-4">
            <p className="flex items-center gap-2 text-label-l">
              {c.icon}
              {c.title}
            </p>
            <ul className="flex flex-col gap-1 text-body-s text-text-secondary">
              {c.lines.map((l) => (
                <li key={l}>· {l}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="flex items-start gap-2 text-caption text-text-tertiary">
        <TriangleAlert aria-hidden className="mt-px size-4 shrink-0" />
        Rates are published, identical for every player and cannot be changed per account.{' '}
        <TermsTextLink section="rakeback" className="whitespace-normal underline">
          Promotion terms
        </TermsTextLink>
      </p>
    </Card>
  );
}
