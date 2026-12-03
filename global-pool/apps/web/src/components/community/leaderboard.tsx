'use client';

import {
  BOARD_METRICS,
  BOARD_METRIC_HELP,
  BOARD_METRIC_LABELS,
  BOARD_PERIODS,
  BOARD_PERIOD_LABELS,
  type BoardMetric,
  type BoardPeriod,
  type BoardRowView,
  type LeaderboardView,
} from '@gp/shared/community';
import {
  ArrowRight,
  Check,
  Clock,
  EyeOff,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Trophy,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';

import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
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
import { readUnderAge } from '@/components/compliance/storage';
import { useGeoDecision } from '@/components/compliance/use-geo';
import { OnboardingPrompt, useOnboardingPending } from '@/components/states/onboarding-pending';
import { useLeaderboard, useMyStanding } from '@/lib/api/community';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import {
  BOARD_PAGE_SIZE,
  NO_CASH_VALUE,
  RESET_RULE,
  boardSearch,
  boardTitle,
  countdownParts,
  fmt,
  fmtCount,
  fmtMult,
  metricText,
  parseBoardParams,
  playBlocked,
  PLAY_BLOCKED_COPY,
  standingNote,
  two,
  windowEndLabel,
  windowLabel,
} from './format';
import {
  COMMUNITY_ROUTES,
  CommunityFooter,
  CommunityFrame,
  ListSkeleton,
  Pagination,
  PlayerName,
  useServerNow,
} from './parts';
import { useAccountStatus } from '@/lib/api/account';

// ── trophy art (token colours; a concrete object, not a decorative halo) ──────────────────────────

function TrophyArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 180" aria-hidden className={className}>
      <rect x="10" y="118" width="58" height="62" rx="4" className="fill-ink-700" />
      <rect x="132" y="132" width="58" height="48" rx="4" className="fill-ink-700" />
      <rect x="68" y="98" width="64" height="82" rx="4" className="fill-ink-900" />
      <path d="M72 16h56v38a28 28 0 0 1-56 0z" className="fill-gold" />
      <path
        d="M72 26H52a14 14 0 0 0 0 28h22M128 26h20a14 14 0 0 1 0 28h-22"
        fill="none"
        strokeWidth="6"
        className="stroke-gold-300"
      />
      <rect x="92" y="80" width="16" height="12" className="fill-gold-600" />
      <rect x="80" y="90" width="40" height="8" rx="2" className="fill-gold-600" />
      <rect x="86" y="22" width="8" height="34" rx="4" className="fill-gold-300" opacity="0.8" />
      <text
        x="100"
        y="150"
        textAnchor="middle"
        className="fill-gold-300"
        fontSize="30"
        fontWeight="600"
      >
        1
      </text>
      <text x="39" y="156" textAnchor="middle" className="fill-text-tertiary" fontSize="22">
        2
      </text>
      <text x="161" y="164" textAnchor="middle" className="fill-text-tertiary" fontSize="22">
        3
      </text>
    </svg>
  );
}

// ── controls ─────────────────────────────────────────────────────────────────────────────────────

function PeriodControl({
  value,
  onChange,
}: {
  value: BoardPeriod;
  onChange: (p: BoardPeriod) => void;
}) {
  return (
    <Tabs value={value} onValueChange={(v) => onChange(v as BoardPeriod)}>
      <TabsList variant="segmented" aria-label="Board period" className="max-w-full">
        {BOARD_PERIODS.map((p) => (
          <TabsTrigger key={p} value={p} className="min-h-11 px-3 tablet:min-h-10 tablet:px-4">
            {BOARD_PERIOD_LABELS[p]}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

function MetricTabs({
  value,
  onChange,
}: {
  value: BoardMetric;
  onChange: (m: BoardMetric) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Tabs value={value} onValueChange={(v) => onChange(v as BoardMetric)}>
        <TabsList
          variant="pill"
          aria-label="Ranked by"
          className="-mx-4 px-4 tablet:mx-0 tablet:px-0"
        >
          {BOARD_METRICS.map((m) => (
            <TabsTrigger
              key={m}
              value={m}
              className="min-h-11 rounded-full border border-border-default bg-surface-default px-4 data-[state=active]:border-border-brand data-[state=active]:bg-brand-tint data-[state=active]:text-text-brand"
            >
              {BOARD_METRIC_LABELS[m]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <p className="text-caption text-text-tertiary" data-testid="metric-help">
        {BOARD_METRIC_HELP[value]} {NO_CASH_VALUE}.
      </p>
    </div>
  );
}

// ── hero ─────────────────────────────────────────────────────────────────────────────────────────

function Countdown({
  resetsAt,
  nowMs,
  onDone,
}: {
  resetsAt: string;
  nowMs: number | null;
  onDone: () => void;
}) {
  const parts = nowMs === null ? null : countdownParts(resetsAt, nowMs);
  const done = parts?.done ?? false;
  React.useEffect(() => {
    if (done) onDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);
  if (!parts) return <Skeleton className="h-16 w-64 rounded-md" />;
  const boxes: [string, string][] = [
    [two(parts.days), 'days'],
    [two(parts.hours), 'hrs'],
    [two(parts.minutes), 'min'],
    [two(parts.seconds), 'sec'],
  ];
  return (
    <div className="flex items-center gap-3" data-testid="countdown">
      <span className="text-caption text-text-tertiary">Resets in</span>
      <div
        role="timer"
        aria-label={`Resets in ${parts.days} days ${parts.hours} hours ${parts.minutes} minutes`}
        className="flex items-center gap-2"
      >
        {boxes.map(([v, u]) => (
          <span
            key={u}
            className="flex min-w-12 flex-col items-center rounded-md bg-surface-raised px-2 py-1.5 tablet:min-w-14"
          >
            <span className="tabular-nums text-number-s text-text-primary">{v}</span>
            <span className="text-caption text-text-tertiary">{u}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function BoardHero({
  board,
  period,
  playOk,
  refetch,
}: {
  board: LeaderboardView;
  period: BoardPeriod;
  playOk: boolean;
  refetch: () => void;
}) {
  const nowMs = useServerNow(board.serverTime);
  const w = board.window;
  return (
    <Card
      padding="none"
      variant="raised"
      className="relative overflow-hidden border-border-gold"
      data-testid="board-hero"
    >
      <div
        aria-hidden
        className="absolute inset-y-0 right-[24%] hidden w-[14%] skew-x-[-12deg] bg-gradient-gold-tint tablet:block"
      />
      <TrophyArt className="absolute -bottom-1 right-3 hidden h-[170px] w-auto tablet:block" />
      <div className="relative flex flex-col gap-3 p-5 tablet:max-w-[68%] tablet:p-8">
        <p className="flex flex-wrap items-center gap-2 text-overline uppercase text-text-gold">
          <Trophy aria-hidden className="size-4" />
          {BOARD_PERIOD_LABELS[period]} board · {windowLabel(w)}
          <DemoBadge size="s" />
        </p>
        <h2 className="text-h3 tablet:text-h2">{boardTitle(period)}</h2>
        <p className="flex flex-wrap items-baseline gap-2">
          <span className="tabular-nums text-number-l text-gold" data-testid="hero-wagered">
            {fmt(board.totals.wagered)}
          </span>
          <span className="text-body-s text-text-secondary">
            DEMO credits wagered by the {fmtCount(board.listedPlayers)}{' '}
            {board.listedPlayers === 1 ? 'player' : 'players'} listed
          </span>
        </p>
        {w.resetsAt ? (
          <>
            <Countdown resetsAt={w.resetsAt} nowMs={nowMs} onDone={refetch} />
            <p className="text-caption text-text-tertiary">
              Counts bets settled up to {windowEndLabel(w.resetsAt)} · {RESET_RULE[period]}
            </p>
          </>
        ) : (
          <p className="text-caption text-text-tertiary">{RESET_RULE.all}.</p>
        )}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {playOk ? (
            <Button asChild size="l" leadingIcon={<Play aria-hidden />}>
              <Link href={COMMUNITY_ROUTES.orbitRush}>Play Orbit Rush</Link>
            </Button>
          ) : null}
          <Link
            href={period === 'week' ? COMMUNITY_ROUTES.tournament : COMMUNITY_ROUTES.promotions}
            className="inline-flex min-h-11 items-center gap-1.5 text-label-m text-text-brand hover:underline"
          >
            {period === 'week'
              ? 'Weekly tournament · prizes in DEMO credits'
              : 'Promotions and their terms'}
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        </div>
      </div>
    </Card>
  );
}

// ── podium + standings ───────────────────────────────────────────────────────────────────────────

const MEDAL = ['bg-vip-gold', 'bg-vip-silver', 'bg-vip-bronze'] as const;

function Podium({
  rows,
  metric,
  meRank,
}: {
  rows: BoardRowView[];
  metric: BoardMetric;
  meRank: number | null;
}) {
  const top = rows.slice(0, 3);
  if (top.length === 0) return null;
  return (
    <ol aria-label="Top three" className="grid grid-cols-3 gap-2 tablet:gap-3" data-testid="podium">
      {top.map((r, i) => (
        <li key={r.rank}>
          <Card
            padding="none"
            className={cn(
              'h-full items-center gap-1.5 p-3 text-center tablet:items-stretch tablet:gap-2 tablet:p-4 tablet:text-left',
              i === 0 && 'border-border-gold bg-gold-tint',
            )}
          >
            <div className="flex min-w-0 flex-col items-center gap-1.5 tablet:flex-row tablet:gap-2">
              <span
                className={cn(
                  'inline-flex size-7 shrink-0 items-center justify-center rounded-full text-label-s text-text-on-gold',
                  MEDAL[i],
                )}
              >
                {r.rank}
              </span>
              <PlayerName
                player={r.player}
                you={meRank === r.rank}
                demo={r.isDemo === true}
                avatar="tablet"
                className="max-w-full text-label-s tablet:text-label-m"
              />
            </div>
            <p className="flex flex-col items-center gap-0.5 tablet:flex-row tablet:items-baseline tablet:justify-between tablet:gap-2">
              <span className="hidden text-caption text-text-tertiary tablet:inline">
                {BOARD_METRIC_LABELS[metric]}
              </span>
              <span className="text-label-m text-text-gold tabular-nums tablet:text-number-s">
                {metricText(r, metric)}
              </span>
            </p>
            <p className="flex flex-col items-center text-caption text-text-tertiary tablet:flex-row tablet:justify-between">
              <span>
                {fmtCount(r.bets)} {r.bets === 1 ? 'bet' : 'bets'}
              </span>
              <span className="hidden tablet:inline">DEMO credits</span>
            </p>
          </Card>
        </li>
      ))}
    </ol>
  );
}

function Standings({
  board,
  metric,
  meRank,
  page,
  onPage,
}: {
  board: LeaderboardView;
  metric: BoardMetric;
  meRank: number | null;
  page: number;
  onPage: (p: number) => void;
}) {
  const col = (m: BoardMetric) => (m === metric ? 'text-text-primary' : 'text-text-secondary');
  return (
    <Card padding="none" className="overflow-hidden" data-testid="standings">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 tablet:px-5">
        <h2 className="flex items-center gap-2 text-h5">
          Standings
          <span className="inline-flex items-center gap-1 rounded-full bg-brand-tint px-2 py-0.5 text-[10px] font-semibold uppercase text-text-brand">
            <Clock aria-hidden className="size-3" /> Live
          </span>
          <DemoBadge size="xs" />
        </h2>
        <p className="text-caption text-text-tertiary">
          Ranked by {BOARD_METRIC_LABELS[metric].toLowerCase()} · DEMO credits, no cash value ·
          updates about once a minute
        </p>
      </div>
      {/* ≥ 768 table */}
      <TableContainer className="hidden rounded-none border-x-0 tablet:block">
        <Table>
          <caption className="sr-only">
            {boardTitle(board.period)} ranked by {BOARD_METRIC_LABELS[metric].toLowerCase()}
          </caption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="w-16">
                Rank
              </TableHead>
              <TableHead scope="col">Player</TableHead>
              <TableHead scope="col" align="right">
                Wagered
              </TableHead>
              <TableHead scope="col" align="right">
                Best multiplier
              </TableHead>
              <TableHead scope="col" align="right">
                Best win
              </TableHead>
              <TableHead scope="col" align="right">
                Bets
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {board.rows.map((r) => {
              const you = meRank === r.rank;
              return (
                <TableRow
                  key={r.rank}
                  data-state={you ? 'selected' : undefined}
                  data-testid="board-row"
                >
                  <TableCell className="tabular-nums text-text-secondary">{r.rank}</TableCell>
                  <TableCell className="max-w-[240px]">
                    <PlayerName player={r.player} you={you} demo={r.isDemo === true} />
                  </TableCell>
                  <TableCell className={cn('text-right tabular-nums', col('wagered'))}>
                    {fmt(r.wagered)}
                  </TableCell>
                  <TableCell className={cn('text-right tabular-nums', col('multiplier'))}>
                    {fmtMult(r.bestMultiplier)}
                  </TableCell>
                  <TableCell className={cn('text-right tabular-nums', col('win'))}>
                    {fmt(r.bestWin)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-text-secondary">
                    {fmtCount(r.bets)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
      {/* < 768 stacked rows */}
      <ol className="flex flex-col gap-1 px-2 pb-2 tablet:hidden">
        {board.rows.map((r) => {
          const you = meRank === r.rank;
          return (
            <li
              key={r.rank}
              data-testid="board-row-mobile"
              className={cn(
                'flex items-center gap-3 rounded-lg px-3 py-2.5',
                you && 'border border-border-brand bg-surface-selected',
              )}
            >
              <span className="inline-flex h-7 w-9 shrink-0 items-center justify-center rounded-full bg-surface-raised text-label-s text-text-secondary">
                {r.rank}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <PlayerName player={r.player} you={you} demo={r.isDemo === true} className="text-body-s-strong" />
                <span className="text-caption text-text-tertiary">
                  {fmtCount(r.bets)} {r.bets === 1 ? 'bet' : 'bets'} · best{' '}
                  {fmtMult(r.bestMultiplier)}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end">
                <span className="tabular-nums text-label-m text-text-primary">
                  {metricText(r, metric)}
                </span>
                <span className="text-caption text-text-tertiary">
                  {metric === 'multiplier' ? 'multiplier' : 'DEMO credits'}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
      <div className="border-t border-border-subtle p-3 tablet:p-4">
        <p className="mb-2 text-caption text-text-tertiary" data-testid="board-range">
          Showing {fmtCount((page - 1) * board.pageSize + 1)}–
          {fmtCount(Math.min(board.listedPlayers, page * board.pageSize))} of{' '}
          {fmtCount(board.listedPlayers)} {board.listedPlayers === 1 ? 'player' : 'players'} listed
        </p>
        <Pagination
          page={page}
          pageSize={board.pageSize}
          total={board.listedPlayers}
          onPage={onPage}
        />
      </div>
    </Card>
  );
}

// ── right rail ───────────────────────────────────────────────────────────────────────────────────

function YourStanding({ period, metric }: { period: BoardPeriod; metric: BoardMetric }) {
  const auth = useAuth();
  const q = useMyStanding(period, metric);
  // A member who has not finished onboarding keeps this page (the boards are public) but "my standing" is onboarding-gated
  // on the API, so its query is DISABLED — and a disabled query with no data is `isPending` forever (verify3 runner#0).
  const onboardingPending = useOnboardingPending();
  const base = 'gap-3 border-border-brand bg-surface-selected';
  if (auth.status === 'loading') return <Skeleton className="h-52 rounded-xl" />;
  if (auth.status !== 'member') {
    return (
      <Card padding="l" className="gap-3" data-testid="standing-guest">
        <h2 className="text-h5">Your standing</h2>
        <p className="text-body-s text-text-secondary">
          Sign in to see your own numbers for this window. You appear on the public boards only if
          you choose to — it is off by default.
        </p>
        <Button size="l" onClick={() => auth.signIn()}>
          Sign in
        </Button>
      </Card>
    );
  }
  if (onboardingPending) {
    return (
      <Card padding="l" className="gap-3" data-testid="standing-onboarding">
        <h2 className="text-h5">Your standing</h2>
        <OnboardingPrompt
          what="standing"
          open="the boards below are open to everyone"
          data-testid="onboarding-pending"
          className="border-0 bg-transparent p-0"
        />
      </Card>
    );
  }
  if (q.isError && !q.data) {
    return (
      <Card padding="m" data-testid="standing-error">
        <ErrorState
          error={q.error}
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
          what="your standing"
          variant="inline"
        />
      </Card>
    );
  }
  const s = q.data;
  if (!s) {
    // A skeleton only while something really loads (the profile that decides whether the query may run, or the query
    // itself) — never for a query that is disabled (`fetchStatus` 'idle' with no data), which is `isPending` forever.
    return auth.syncing || q.fetchStatus !== 'idle' ? (
      <Skeleton className="h-52 rounded-xl" aria-busy="true" />
    ) : null;
  }
  const enabled = s.publicDisplay.enabled;
  return (
    <Card padding="l" className={enabled ? base : 'gap-3'} data-testid="standing">
      <div className="flex items-center gap-2">
        <Avatar
          aria-hidden
          size="m"
          initials={enabled ? '✓' : '–'}
          tone={enabled ? 'brand' : 'neutral'}
        />
        <h2 className="text-h5">Your standing</h2>
        <DemoBadge size="xs" />
      </div>
      <p className="flex items-baseline gap-2">
        <span className="tabular-nums text-number-l" data-testid="standing-rank">
          {s.rank !== null ? `#${fmtCount(s.rank)}` : '—'}
        </span>
        <span className="text-body-s text-text-secondary">
          {s.rank !== null
            ? `of ${fmtCount(s.listedPlayers)} listed`
            : enabled
              ? 'not ranked yet'
              : 'not on the public board'}
        </span>
      </p>
      <dl className="grid grid-cols-2 gap-2 text-body-s">
        {[
          ['Wagered', `${fmt(s.stats.wagered)}`],
          ['Best multiplier', fmtMult(s.stats.bestMultiplier)],
          ['Best win', fmt(s.stats.bestWin)],
          ['Bets', fmtCount(s.stats.bets)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-md bg-surface-raised px-3 py-2">
            <dt className="text-caption text-text-tertiary">{k}</dt>
            <dd className="tabular-nums text-label-m text-text-primary">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-body-s text-text-secondary">
        {standingNote({ enabled, rank: s.rank, bets: s.stats.bets, metric })}
      </p>
      <Button
        asChild
        variant={enabled ? 'secondary' : 'primary'}
        size="l"
        leadingIcon={enabled ? <SlidersHorizontal aria-hidden /> : <EyeOff aria-hidden />}
      >
        <Link href={COMMUNITY_ROUTES.settings}>
          {enabled ? 'Change or switch off' : 'Choose whether to appear'}
        </Link>
      </Button>
    </Card>
  );
}

function RulesCard({ period }: { period: BoardPeriod }) {
  const rules = [
    'Only settled DEMO-credit bets count — Global Pool entries never do.',
    'Wagered = DEMO credits staked. Multiplier and win come from your best winning bet (payout includes the stake).',
    `${RESET_RULE[period]}. Windows are UTC.`,
    'Ties go to the player with more DEMO credits wagered, then to whoever bet first.',
    'Only players who switched on “Show me on public boards” are listed; ranks are among them.',
  ];
  return (
    <Card padding="l" className="gap-3" data-testid="board-rules">
      <h2 className="text-h5">How the boards work</h2>
      <ul className="flex flex-col gap-2">
        {rules.map((r) => (
          <li key={r} className="flex gap-2 text-body-s text-text-secondary">
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" />
            {r}
          </li>
        ))}
      </ul>
      <Link
        href={COMMUNITY_ROUTES.winners}
        className="inline-flex min-h-11 items-center gap-1.5 text-label-m text-text-brand hover:underline"
      >
        See the Winners Hall
        <ArrowRight aria-hidden className="size-4" />
      </Link>
    </Card>
  );
}

function OptionalCard({
  blockedReason,
}: {
  blockedReason: 'break' | 'region' | 'hold' | 'onboarding' | null;
}) {
  return (
    <Card padding="l" className="gap-3" variant="raised" data-testid="board-optional">
      <h2 className="flex items-center gap-2 text-h5">
        <ShieldCheck aria-hidden className="size-5 text-icon-brand" />
        Boards are optional
      </h2>
      <p className="text-body-s text-text-secondary">
        Boards never change game odds, house edge or your Global Pool chances. Set a loss or
        participation limit before you chase a place.
      </p>
      {blockedReason && (
        <p className="text-body-s text-text-secondary">{PLAY_BLOCKED_COPY[blockedReason]}</p>
      )}
      <Button asChild variant="secondary" size="l" leadingIcon={<SlidersHorizontal aria-hidden />}>
        <Link href={COMMUNITY_ROUTES.limits}>Set limits</Link>
      </Button>
    </Card>
  );
}

// ── the page ─────────────────────────────────────────────────────────────────────────────────────

/** PUB-06 — Leaderboards: real aggregates of opted-in players for day / week / month / all time. */
export function LeaderboardPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { period, metric } = React.useMemo(
    () => parseBoardParams(new URLSearchParams(params?.toString() ?? '')),
    [params],
  );
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [period, metric]);
  const go = (next: { period: BoardPeriod; metric: BoardMetric }) =>
    router.replace(`${pathname}${boardSearch(next)}`, { scroll: false });

  const first = useLeaderboard(period, metric, 1, BOARD_PAGE_SIZE);
  const current = useLeaderboard(period, metric, page, BOARD_PAGE_SIZE);
  const me = useMyStanding(period, metric);
  const account = useAccountStatus();
  const auth = useAuth();
  const geo = useGeoDecision();
  const gate = playBlocked(account.data);
  // The account status is not requested before onboarding, so the "Finish setting up" line of the optional card comes from
  // the profile instead (the play link stays hidden for such a member).
  const onboardingPending = useOnboardingPending();
  // A play link is shown only when something POSITIVE says play is open here (verify2 truth#5): a member's account status
  // has answered "ok", or a guest's location check says permitted — never because a check has not answered / failed, and never
  // for a visitor who answered "under 18". (The compliance gate also covers this page; this does not depend on it.)
  const playChecked =
    !readUnderAge() && (auth.status === 'member' ? account.data !== undefined : geo.data?.permitted === true);
  const meRank = me.data?.rank ?? null;
  const board = current.data ?? first.data;
  const refetchAll = () => {
    void first.refetch();
    if (page !== 1) void current.refetch();
  };

  return (
    <CommunityFrame
      crumbs={[
        { label: 'Promotions', href: COMMUNITY_ROUTES.promotions },
        { label: 'Leaderboards' },
      ]}
      title="Leaderboards"
      description="Climb the daily, weekly, monthly and all-time boards. Rankings come from real settled DEMO-credit bets of players who chose to appear — Global Pool entries never count, and boards never change your odds."
      aside={<PeriodControl value={period} onChange={(p) => go({ period: p, metric })} />}
    >
      <MetricTabs value={metric} onChange={(m) => go({ period, metric: m })} />

      <div className="grid gap-5 laptop:grid-cols-[minmax(0,1fr)_360px] laptop:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          {first.isPending ? (
            <>
              <Skeleton
                className="h-[260px] rounded-xl"
                aria-busy="true"
                data-testid="community-skeleton"
              />
              <ListSkeleton rows={6} label="Loading standings" />
            </>
          ) : first.isError && !first.data ? (
            <Card padding="none">
              <ErrorState
                error={first.error}
                onRetry={() => void first.refetch()}
                retrying={first.isFetching}
                what="the leaderboard"
              />
            </Card>
          ) : first.data ? (
            <>
              <BoardHero
                board={first.data}
                period={period}
                playOk={!gate.blocked && playChecked}
                refetch={refetchAll}
              />
              {first.data.rows.length === 0 ? (
                <Card padding="none" data-testid="board-empty">
                  <EmptyState
                    title="Nobody is listed for this window yet"
                    description={
                      metric === 'wagered'
                        ? 'The board fills as players who chose to appear settle bets in this window. We never add placeholder players.'
                        : 'This board needs a settled winning bet from a player who chose to appear. We never add placeholder players.'
                    }
                    actions={
                      <>
                        {period !== 'all' && (
                          <Button variant="secondary" onClick={() => go({ period: 'all', metric })}>
                            Show all time
                          </Button>
                        )}
                        {metric !== 'wagered' && (
                          <Button
                            variant="secondary"
                            onClick={() => go({ period, metric: 'wagered' })}
                          >
                            Rank by wagered
                          </Button>
                        )}
                      </>
                    }
                  />
                </Card>
              ) : (
                <>
                  <Podium rows={first.data.rows} metric={metric} meRank={meRank} />
                  {board && (
                    <div aria-busy={current.isFetching} className="flex flex-col gap-3">
                      {current.isError && !current.data && page !== 1 ? (
                        <Card padding="none">
                          <ErrorState
                            error={current.error}
                            onRetry={() => void current.refetch()}
                            retrying={current.isFetching}
                            what="this page"
                          />
                        </Card>
                      ) : (
                        <Standings
                          board={board}
                          metric={metric}
                          meRank={meRank}
                          page={page}
                          onPage={setPage}
                        />
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          ) : null}
        </div>
        <aside aria-label="Your standing and rules" className="flex flex-col gap-5">
          <YourStanding period={period} metric={metric} />
          <RulesCard period={period} />
          <OptionalCard blockedReason={gate.reason ?? (onboardingPending ? 'onboarding' : null)} />
        </aside>
      </div>

      <CommunityFooter>
        Boards count settled DEMO-credit bets only and never change odds, outcomes or limits. DEMO
        credits have no cash value and can’t be bought, withdrawn or converted. 18+ only, in
        permitted jurisdictions. Play only with money you can afford to lose — and nothing here is a
        reason to play.
      </CommunityFooter>
    </CommunityFrame>
  );
}
