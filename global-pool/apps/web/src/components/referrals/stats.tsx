'use client';

import {
  Copy,
  Download,
  ExternalLink,
  Info,
  Mail,
  MousePointerClick,
  Send,
  ShieldCheck,
  TriangleAlert,
  Clock,
  UserPlus,
  Coins,
  ChevronRight,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { money } from '@gp/shared/money';
import * as React from 'react';

import { Meter } from '@/components/account/primitives';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/sonner';
import { failedQueries } from '@/lib/api/errors';
import { useReferralStats, type StatsView } from '@/lib/api/referrals';
import {
  STATS_RANGES,
  STATS_RANGE_LABEL,
  type ReferralChannel,
  type StatsRange,
} from '@gp/shared/referrals';

import {
  BarChart,
  BlockedBanner,
  ComplianceStrip,
  CardTitleRow,
  Credits,
  Kpi,
  PageSkeleton,
  ReferralsPage,
  downloadText,
} from './parts';
import { changeCaption, fmt, fmtDate, fmtInt, pct, showDayTick, statsCsv } from './format';

const CHANNEL_ICON: Record<ReferralChannel, LucideIcon> = {
  link: Copy,
  telegram: Send,
  x: ExternalLink,
  email: Mail,
  qr: MousePointerClick,
};

const day = (iso: string): string => fmtDate(iso).replace(/ \d{4}$/, '');

/** USR-R2 — referral statistics: funnel, daily earnings, channels, active players. */
export function ReferralStatsPage() {
  const [range, setRange] = React.useState<StatsRange>('30d');
  const q = useReferralStats(range);
  const failure = failedQueries(q);
  const d = q.data;
  const lastDay = d ? fmtDate(new Date(new Date(d.to).getTime() - 1).toISOString()) : '';
  return (
    <ReferralsPage
      section="stats"
      title="Referral statistics"
      description={
        d
          ? `How your link performs, from click to active player. Showing the last ${STATS_RANGE_LABEL[range]}: ${fmtDate(d.from)} – ${lastDay}.`
          : 'How your link performs, from click to active player.'
      }
      actions={
        <>
          <Tabs value={range} onValueChange={(v) => setRange(v as StatsRange)}>
            <TabsList variant="segmented" aria-label="Period">
              {STATS_RANGES.map((r) => (
                <TabsTrigger key={r} value={r} className="min-h-9 min-w-[72px] max-tablet:min-h-11">
                  {STATS_RANGE_LABEL[r]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Button
            className="max-tablet:min-h-11"
            variant="secondary"
            leadingIcon={<Download aria-hidden />}
            disabled={!d}
            onClick={() => {
              if (d && !downloadText(`referral-statistics-${range}.csv`, statsCsv(d))) {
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
        what: 'your referral statistics',
      }}
    >
      {!d ? <PageSkeleton /> : <StatsBody d={d} fetching={q.isFetching && q.isPlaceholderData} />}
    </ReferralsPage>
  );
}

function StatsBody({ d, fetching }: { d: StatsView; fetching: boolean }) {
  const r = d.range;
  return (
    <div className="flex flex-col gap-4 tablet:gap-5" aria-busy={fetching}>
      <div className="grid grid-cols-2 gap-3 tablet:gap-4 laptop:grid-cols-4">
        <Kpi
          label="Link clicks"
          icon={MousePointerClick}
          value={fmtInt(Number(d.kpis.clicks.value))}
          caption={changeCaption(d.kpis.clicks.changePercent, r)}
          testId="stat-clicks"
        />
        <Kpi
          label="Sign-ups"
          icon={UserPlus}
          value={fmtInt(Number(d.kpis.signUps.value))}
          caption={`${pct(d.signUpsOfClicksPercent)} of clicks · ${fmtInt(Number(d.kpis.signUps.previous))} in the previous period`}
          testId="stat-signups"
        />
        <Kpi
          label="Verified"
          icon={ShieldCheck}
          value={fmtInt(Number(d.kpis.verified.value))}
          caption={`${pct(d.verifiedOfSignUpsPercent)} of sign-ups completed KYC`}
          testId="stat-verified"
        />
        <Kpi
          label="Earned"
          icon={Coins}
          tone="brand"
          value={fmt(d.kpis.earned.value)}
          unit="DEMO"
          caption={`${changeCaption(d.kpis.earned.changePercent, r)}${money(d.pendingTotal).gt(0) ? ` · ${fmt(d.pendingTotal)} pending` : ''}`}
          testId="stat-earned"
        />
      </div>

      <Card className="gap-4" data-testid="funnel">
        <CardTitleRow title="From click to player" />
        <ol className="grid gap-3 tablet:grid-cols-4 tablet:gap-0">
          {d.funnel.map((s, i) => (
            <li key={s.key} className="flex items-stretch tablet:items-center">
              <div
                className={`flex min-w-0 flex-1 flex-col gap-1 rounded-md border p-4 ${
                  i === d.funnel.length - 1
                    ? 'border-border-brand bg-surface-selected'
                    : 'border-border-subtle bg-surface-raised'
                }`}
              >
                <span className="text-overline uppercase text-text-tertiary">Step {i + 1}</span>
                <span className="text-number-l tabular-nums text-text-primary">
                  {fmtInt(s.value)}
                </span>
                <span className="text-body-s-strong text-text-primary">{s.label}</span>
                <span className="text-caption text-text-tertiary">{s.note}</span>
              </div>
              {i < d.funnel.length - 1 && (
                <ChevronRight
                  aria-hidden
                  className="mx-1 hidden size-5 shrink-0 text-icon-muted tablet:block"
                />
              )}
            </li>
          ))}
        </ol>
        <p className="text-caption text-text-tertiary">
          Sign-ups, verified players and first entries count the players who signed up in this
          period.
        </p>
      </Card>

      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1fr)_376px] laptop:items-start">
        <Card className="min-w-0 gap-4" data-testid="daily-earnings">
          <CardTitleRow
            title="Earnings per day"
            aside={
              <span className="text-number-s tabular-nums text-text-primary">
                <Credits value={d.dailyTotal} />
              </span>
            }
          />
          <BarChart
            caption={`Commission accrued per day in DEMO credits, ${fmtDate(d.from)} to ${fmtDate(d.to)}`}
            bars={d.daily.map((x, i) => ({
              label: fmtDate(x.date),
              // ≤ 5 labels so they never touch at 390 px; the last day is labelled only if it is far enough from the previous one
              tick: showDayTick(i, d.daily.length) ? day(x.date) : '',
              // geometry only (Number is fine for a bar height); every printed figure comes from the decimal strings
              value: Number(x.amount),
              pending: Number(x.pending),
              text: fmt(x.amount),
              pendingText: fmt(x.pending),
              totalText: fmt(money(x.amount).plus(x.pending).toString()),
            }))}
            // axis labels only: the scale's own steps (0, 0.5, 1 …), not an amount
            format={(n) => String(Number(n.toFixed(2)))}
            height={190}
          />
          {money(d.dailyTotal).isZero() && money(d.pendingTotal).isZero() && (
            <p className="flex gap-2 text-caption text-text-secondary">
              <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
              No commission yet in this period. Commission accrues after a round settles, for
              invited players who finished KYC.
            </p>
          )}
          {d.notes.length > 0 && (
            <ul className="flex flex-col gap-2" data-testid="stat-notes">
              {d.notes.map((n) => (
                <li
                  key={`${n.date}-${n.kind}-${n.text}`}
                  className="flex gap-2 text-caption text-text-secondary"
                >
                  {n.kind === 'cancelled' ? (
                    <TriangleAlert
                      aria-hidden
                      className="mt-0.5 size-4 shrink-0 text-text-warning"
                    />
                  ) : (
                    <Clock aria-hidden className="mt-0.5 size-4 shrink-0 text-balance-pending" />
                  )}
                  <span>
                    {day(n.date)}: {n.text}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <Card padding="none" className="overflow-hidden" data-testid="channels">
            <div className="p-4 pb-3">
              <CardTitleRow title="Clicks by channel" as="h3" />
            </div>
            {d.channels.length === 0 ? (
              <p className="px-4 pb-4 text-body-s text-text-secondary">
                No clicks in this period. Each share button adds its own channel to your link.
              </p>
            ) : (
              <TableContainer className="rounded-none border-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="px-3 tablet:px-4">Channel</TableHead>
                      <TableHead className="px-2 text-right tablet:px-4">Clicks</TableHead>
                      <TableHead className="px-2 text-right tablet:px-4">Sign-ups</TableHead>
                      <TableHead className="px-3 text-right tablet:px-4">Conv.</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.channels.map((c) => {
                      const Icon = CHANNEL_ICON[c.channel];
                      return (
                        <TableRow key={c.channel}>
                          <TableCell className="px-3 tablet:px-4">
                            <span className="inline-flex items-center gap-2">
                              <Icon aria-hidden className="size-4 text-icon-muted" />
                              {c.label}
                            </span>
                          </TableCell>
                          <TableCell className="px-2 text-right tabular-nums tablet:px-4">
                            {fmtInt(c.clicks)}
                          </TableCell>
                          <TableCell className="px-2 text-right tabular-nums tablet:px-4">
                            {fmtInt(c.signUps)}
                          </TableCell>
                          <TableCell className="px-3 text-right tabular-nums text-text-secondary tablet:px-4">
                            {pct(c.conversionPercent)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Card>

          <Card className="gap-3" data-testid="active-players">
            <CardTitleRow title="Active players" as="h3" />
            <p className="flex items-baseline gap-2 text-number-m tabular-nums text-text-primary">
              {fmtInt(d.active.count)} of {fmtInt(d.active.verified)}
              <span className="text-body-s text-text-tertiary">verified players</span>
            </p>
            <Meter
              value={d.active.verified > 0 ? (d.active.count / d.active.verified) * 100 : 0}
              label={`${d.active.count} of ${d.active.verified} verified players are active`}
            />
            <p className="text-caption text-text-tertiary">
              Active = made at least one qualifying Global Pool entry in the last 30 days.
            </p>
          </Card>

          <Card padding="s" variant="sunken" className="gap-2">
            <h3 className="sr-only">How statistics are counted</h3>
            {[
              'Counted live from your referral records — no sampling, no estimates.',
              'Repeat clicks from one device on the same UTC day count once.',
              'Sign-ups from restricted countries are blocked at sign-up, so they are never counted.',
            ].map((t) => (
              <p key={t} className="flex gap-2 text-caption text-text-secondary">
                <Users aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
                {t}
              </p>
            ))}
          </Card>
        </div>
      </div>
      <ComplianceStrip>
        Statistics are DEMO credits. You only see aggregate numbers — never personal data about the
        players you invite.
      </ComplianceStrip>
    </div>
  );
}
