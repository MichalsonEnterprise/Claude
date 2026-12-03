'use client';

import {
  MIN_PRIZE_LABELS,
  MIN_PRIZE_OPTIONS,
  WIN_GAME_FILTERS,
  WIN_PERIODS,
  WIN_PERIOD_LABELS,
  WIN_SCOPES,
  WIN_SCOPE_LABELS,
  WIN_SORT_LABELS,
  type MinPrize,
  type WinPeriod,
  type WinRowView,
  type WinScope,
  type WinSort,
  type WinnersSummaryView,
} from '@gp/shared/community';
import {
  ArrowRight,
  Calendar,
  CircleDollarSign,
  EyeOff,
  Gamepad2,
  HelpCircle,
  Hash,
  Link2,
  ShieldCheck,
  SlidersHorizontal,
  Trophy,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';

import { PRIMARY_NAV } from '@/components/shell/nav-config';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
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
import { useWinners, useWinnersSummary, type WinnersFilters } from '@/lib/api/community';
import { useAuth } from '@/lib/auth';
import { CANCELLED_ROUND_LABEL } from '@/lib/copy/rounds';
import { cn } from '@/lib/utils';

import {
  PAGE_SIZES,
  activeFilterCount,
  amountSpoken,
  dateOnly,
  dateTime,
  defaultSort,
  fmt,
  fmtCount,
  gameName,
  noMatchText,
  parseWinnersFilters,
  rangeLabel,
  roundLabel,
  timeOnly,
  unitText,
  winDetails,
  winnersSearch,
} from './format';
import {
  COMMUNITY_ROUTES,
  CommunityFooter,
  CommunityFrame,
  ListSkeleton,
  Pagination,
  PlayerName,
  ProofLink,
} from './parts';

// ── game icons (from the shell navigation — original names and icons) ─────────────────────────────

const GAME_ICONS = new Map<
  string,
  React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
>([
  ['global-pool', CircleDollarSign],
  ...(PRIMARY_NAV.find((n) => n.id === 'originals')?.children ?? []).map(
    (c) => [c.id, c.icon] as const,
  ),
]);

function GameBadge({ slug, reference }: { slug: string; reference: string }) {
  const Icon = GAME_ICONS.get(slug) ?? Gamepad2;
  return (
    <span className="inline-flex min-w-0 items-center gap-3">
      <span
        aria-hidden
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-md border',
          slug === 'global-pool'
            ? 'border-border-gold bg-gold-tint text-icon-gold'
            : 'border-border-brand bg-brand-tint text-icon-brand',
        )}
      >
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-label-m text-text-primary">{gameName(slug)}</span>
        <span className="truncate text-caption text-text-tertiary">{reference}</span>
      </span>
    </span>
  );
}

function Amount({ row, className }: { row: WinRowView; className?: string }) {
  return (
    <span className={cn('inline-flex items-baseline gap-1 tabular-nums', className)}>
      <span className="sr-only">{amountSpoken(row.amount, row.unit)}</span>
      <span
        aria-hidden
        className={cn('text-number-s', row.kind === 'pool' ? 'text-text-gold' : 'text-text-brand')}
        data-testid="win-amount"
      >
        {fmt(row.amount)}
      </span>
      <span aria-hidden className="text-caption text-text-tertiary">
        {row.unit === 'DEMO' ? 'DEMO' : 'USDT'}
      </span>
    </span>
  );
}

// ── hero: latest settled round ───────────────────────────────────────────────────────────────────

const PODIUM = [
  { place: 2, block: 'h-[112px] bg-vip-silver', order: 'order-1' },
  { place: 1, block: 'h-[160px] bg-vip-gold', order: 'order-2' },
  { place: 3, block: 'h-[80px] bg-vip-bronze', order: 'order-3' },
] as const;

function LatestRound({ summary }: { summary: WinnersSummaryView }) {
  const r = summary.latestRound;
  if (!r) return null;
  const next = summary.nextRound;
  return (
    <Card
      padding="none"
      variant="raised"
      className="relative overflow-hidden border-border-gold"
      data-testid="latest-round"
    >
      <div
        aria-hidden
        className="absolute inset-y-0 right-[22%] hidden w-[18%] skew-x-[-12deg] bg-gradient-gold-tint laptop:block"
      />
      <div className="relative grid gap-6 p-5 tablet:p-8 laptop:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
        <div className="flex min-w-0 flex-col gap-3">
          <p className="flex flex-wrap items-center gap-2 text-overline uppercase text-text-gold">
            Latest settled round · {roundLabel(r.number)}
            {r.isDemo && <DemoBadge size="s" />}
          </p>
          <p className="flex flex-wrap items-baseline gap-2 text-gold">
            <span className="text-number-l tablet:text-number-xl" data-testid="latest-paid">
              {fmt(r.paidTotal)}
            </span>
            <span className="text-body-s text-text-secondary">USDT</span>
          </p>
          <p className="max-w-[520px] text-body-s text-text-secondary tablet:text-body-m">
            Paid to {fmtCount(r.winnersCount)} {r.winnersCount === 1 ? 'winner' : 'winners'}.
            Settled {dateTime(r.settledAt)}
            {r.provider === 'chainlink'
              ? ' after a Chainlink VRF draw'
              : r.provider === 'mock'
                ? ' (DEV mock randomness)'
                : ''}
            . The whole pool goes to winners; platform fees are never part of it.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              asChild
              variant="secondary"
              size="m"
              className="min-h-11"
              leadingIcon={<ShieldCheck aria-hidden />}
            >
              <Link href={COMMUNITY_ROUTES.verify(r.number)}>
                {r.verifiable ? 'Verify draw' : 'Draw details'}
              </Link>
            </Button>
            <Button
              asChild
              variant="ghost"
              size="m"
              className="min-h-11"
              trailingIcon={<ArrowRight aria-hidden />}
            >
              <Link href={COMMUNITY_ROUTES.round(r.number)}>
                See all {fmtCount(r.winnersCount)} winners
              </Link>
            </Button>
          </div>
          {!r.verifiable && (
            <p className="text-caption text-text-tertiary">
              This round is a DEMO snapshot: its draw record is not published, so it cannot be
              re-computed.
            </p>
          )}
          {next && (
            <p className="text-caption text-text-tertiary">
              Next draw: round {roundLabel(next.number)}{' '}
              {next.status === 'open' ? 'closes' : 'is scheduled to close'}{' '}
              {dateTime(next.closesAt)}.
            </p>
          )}
        </div>
        {r.podium.length > 0 && (
          <>
            {/* ≥ 768: podium blocks */}
            <ol
              aria-label="Podium"
              className="hidden items-end justify-center gap-3 tablet:flex"
              data-testid="podium"
            >
              {PODIUM.map((p) => {
                const w = r.podium.find((x) => x.place === p.place);
                if (!w) return null;
                return (
                  <li
                    key={p.place}
                    className={cn('flex w-[132px] flex-col items-center gap-1', p.order)}
                  >
                    <PlayerName
                      player={w.player}
                      size="m"
                      className="max-w-full flex-col !gap-1 text-center text-label-m"
                    />
                    <span className="tabular-nums text-number-s text-text-gold">
                      {fmt(w.amount)} <span className="text-caption text-text-tertiary">USDT</span>
                    </span>
                    <span
                      className={cn(
                        'flex w-full items-start justify-center rounded-t-md pt-3 text-h2 text-text-on-gold',
                        p.block,
                      )}
                    >
                      {p.place}
                    </span>
                  </li>
                );
              })}
            </ol>
            {/* < 768: podium list */}
            <ol aria-label="Podium" className="flex flex-col gap-2 tablet:hidden">
              {r.podium.map((w) => (
                <li key={w.place} className="flex items-center gap-3">
                  <span className="w-8 text-label-s text-text-tertiary">
                    {['1st', '2nd', '3rd'][w.place - 1]}
                  </span>
                  <PlayerName player={w.player} className="flex-1 text-label-m" />
                  <span className="tabular-nums text-number-s text-text-gold">{fmt(w.amount)}</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </Card>
  );
}

// ── stats strip ──────────────────────────────────────────────────────────────────────────────────

function Stat({
  label,
  value,
  unit,
  note,
  testId,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  note: React.ReactNode;
  testId: string;
}) {
  return (
    <Card padding="m" className="gap-2" data-testid={testId}>
      <p className="flex items-center justify-between gap-2 text-label-s text-text-secondary">
        {label}
        <DemoBadge size="xs" />
      </p>
      <p className="flex items-baseline gap-2 tabular-nums">
        <span className="text-number-m text-text-primary">{value}</span>
        {unit && <span className="text-caption text-text-tertiary">{unit}</span>}
      </p>
      <p className="text-caption text-text-tertiary">{note}</p>
    </Card>
  );
}

function StatsStrip({ summary }: { summary: WinnersSummaryView }) {
  const lr = summary.lastRounds;
  const big = summary.biggestPrize7d;
  const split = summary.split;
  const v = summary.verifiableRounds;
  return (
    <section
      aria-label="Global Pool at a glance"
      className="grid gap-3 tablet:grid-cols-2 laptop:grid-cols-4"
      data-testid="stats-strip"
    >
      <Stat
        testId="stat-paid"
        label={
          lr
            ? `Paid by the last ${lr.count} settled ${lr.count === 1 ? 'round' : 'rounds'}`
            : 'Paid by settled rounds'
        }
        value={lr ? fmt(lr.totalPaid) : '—'}
        unit={lr ? 'USDT' : undefined}
        note={
          lr ? (
            <>
              Rounds {lr.numbers.map(roundLabel).join(', ')}
              {lr.cancelledNumbers.length > 0 &&
                ` · ${lr.cancelledNumbers.map(roundLabel).join(', ')} ${CANCELLED_ROUND_LABEL}`}
            </>
          ) : (
            'No round has been settled yet.'
          )
        }
      />
      <Stat
        testId="stat-biggest"
        label="Biggest prize this week"
        value={big ? fmt(big.amount) : '—'}
        unit={big ? 'USDT' : undefined}
        note={
          big
            ? `${big.player.name} · ${big.place === 1 ? '1st prize' : big.place === 2 ? '2nd prize' : big.place === 3 ? '3rd prize' : 'runner-up'} · round ${roundLabel(big.roundNumber)}`
            : 'No round was settled in the last 7 days.'
        }
      />
      <Stat
        testId="stat-split"
        label="Winners per Global Pool round"
        value={split ? fmtCount(split.winners) : '—'}
        unit={split ? 'winners' : undefined}
        note={
          split
            ? split.tiers
                .map(
                  (t) =>
                    `${t.label === 'Runner-up' ? `${t.winners} × ` : `${t.label} `}${bpsPercent(t.bps)}`,
                )
                .join(' · ')
            : 'Published with each round.'
        }
      />
      <Stat
        testId="stat-verifiable"
        label="Draws you can re-compute"
        value={`${fmtCount(v.verifiable)} of ${fmtCount(v.settled)}`}
        note="Settled rounds that publish their random word and entry list. The others are DEMO snapshots."
      />
    </section>
  );
}

/** 5000 → '50%', 200 → '2%' (integer arithmetic on basis points). */
const bpsPercent = (bps: number): string =>
  `${bps % 100 === 0 ? bps / 100 : (bps / 100).toFixed(2).replace(/0$/, '')}%`;

// ── filters ──────────────────────────────────────────────────────────────────────────────────────

const SCOPE_ICON = { all: Trophy, pool: CircleDollarSign, games: Gamepad2 } as const;

function sortOptions(scope: WinScope): WinSort[] {
  return scope === 'all'
    ? ['newest']
    : scope === 'pool'
      ? ['win', 'newest']
      : ['win', 'multiplier', 'newest'];
}

function GameChips({
  filters,
  onChange,
}: {
  filters: WinnersFilters;
  onChange: (p: Partial<WinnersFilters>) => void;
}) {
  const chip = (active: boolean) =>
    cn(
      'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-label-m transition-colors',
      active
        ? 'border-border-brand bg-brand-tint text-text-brand'
        : 'border-border-default bg-surface-default text-text-secondary hover:border-border-strong hover:text-text-primary',
    );
  return (
    <div role="group" aria-label="Game" className="flex flex-wrap gap-2" data-testid="game-chips">
      <button
        type="button"
        aria-pressed={!filters.game}
        className={chip(!filters.game)}
        onClick={() => onChange({ game: undefined, scope: filters.scope })}
      >
        All games
      </button>
      {WIN_GAME_FILTERS.map((g) => (
        <button
          key={g.slug}
          type="button"
          aria-pressed={filters.game === g.slug}
          className={chip(filters.game === g.slug)}
          onClick={() => onChange({ game: g.slug })}
        >
          {g.name}
        </button>
      ))}
    </div>
  );
}

function PeriodTabs({ value, onChange }: { value: WinPeriod; onChange: (v: WinPeriod) => void }) {
  return (
    <Tabs value={value} onValueChange={(v) => onChange(v as WinPeriod)}>
      <TabsList variant="segmented" aria-label="Period">
        {WIN_PERIODS.map((p) => (
          <TabsTrigger key={p} value={p} className={cn('min-h-11 px-3 tablet:min-h-10')}>
            {WIN_PERIOD_LABELS[p]}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

function AmountSelect({
  value,
  onChange,
  label = 'Minimum amount',
}: {
  value: MinPrize;
  onChange: (v: MinPrize) => void;
  label?: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as MinPrize)}>
      <SelectTrigger aria-label={label} size="l">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {MIN_PRIZE_OPTIONS.map((m) => (
          <SelectItem key={m} value={m}>
            {MIN_PRIZE_LABELS[m]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function SortSelect({
  filters,
  onChange,
}: {
  filters: WinnersFilters;
  onChange: (v: WinSort) => void;
}) {
  const opts = sortOptions(filters.scope);
  const value = filters.sort ?? defaultSort(filters.scope);
  return (
    <Select
      value={value}
      onValueChange={(v) => onChange(v as WinSort)}
      disabled={opts.length === 1}
    >
      <SelectTrigger aria-label="Sort by" size="l">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {opts.map((s) => (
          <SelectItem key={s} value={s}>
            {WIN_SORT_LABELS[s]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ScopeTabs({ value, onChange }: { value: WinScope; onChange: (v: WinScope) => void }) {
  return (
    <Tabs value={value} onValueChange={(v) => onChange(v as WinScope)}>
      <TabsList variant="segmented" aria-label="What to show">
        {WIN_SCOPES.map((s) => {
          const Icon = SCOPE_ICON[s];
          return (
            <TabsTrigger key={s} value={s} className="min-h-11 gap-1.5 px-3 tablet:min-h-10">
              <Icon aria-hidden className="size-4" />
              {WIN_SCOPE_LABELS[s]}
            </TabsTrigger>
          );
        })}
      </TabsList>
    </Tabs>
  );
}

function FilterBar({
  filters,
  setFilters,
  total,
  clear,
}: {
  filters: WinnersFilters;
  setFilters: (p: Partial<WinnersFilters>) => void;
  total: number | null;
  clear: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const count = activeFilterCount(filters);
  // the scope tabs also set the game filter's scope; a game chip implies its scope (parseWinnersFilters)
  const setScope = (scope: WinScope) => setFilters({ scope, game: undefined, sort: undefined });
  const setGame = (p: Partial<WinnersFilters>) =>
    setFilters(
      p.game
        ? { game: p.game, scope: p.game === 'global-pool' ? 'pool' : 'games', sort: undefined }
        : { game: undefined },
    );
  return (
    <section aria-label="Filters" className="flex flex-col gap-3" data-testid="filters">
      {/* ≥ 768 — everything inline */}
      <Card padding="m" className="hidden gap-4 tablet:flex">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ScopeTabs value={filters.scope} onChange={setScope} />
          <PeriodTabs value={filters.period} onChange={(period) => setFilters({ period })} />
        </div>
        <GameChips filters={filters} onChange={setGame} />
        <div className="flex flex-wrap items-center gap-3 border-t border-border-subtle pt-4">
          <div className="w-[180px]">
            <AmountSelect
              value={filters.minPrize}
              onChange={(minPrize) => setFilters({ minPrize })}
            />
          </div>
          <div className="w-[220px]">
            <SortSelect filters={filters} onChange={(sort) => setFilters({ sort })} />
          </div>
          {count > 0 && (
            <Button variant="ghost" size="m" className="min-h-11" onClick={clear}>
              Clear all filters
            </Button>
          )}
          {filters.scope === 'all' && (
            <p className="text-caption text-text-tertiary">
              Global Pool prizes (USDT) and game wins (DEMO credits) are different units, so “All
              wins” is shown newest first. Pick one to sort by amount.
            </p>
          )}
        </div>
      </Card>

      {/* < 768 — scope + a Filters button that opens a bottom sheet */}
      <div className="flex flex-col gap-3 tablet:hidden">
        <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <ScopeTabs value={filters.scope} onChange={setScope} />
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="m"
            className="min-h-11"
            leadingIcon={<SlidersHorizontal aria-hidden />}
            onClick={() => setOpen(true)}
            aria-haspopup="dialog"
          >
            Filters{count > 0 ? ` · ${count}` : ''}
          </Button>
          <span className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border-default bg-surface-default px-3 text-label-m text-text-secondary">
            <Calendar aria-hidden className="size-3.5" />
            {WIN_PERIOD_LABELS[filters.period]}
          </span>
          {count > 0 && (
            <Button variant="ghost" size="m" className="min-h-11" onClick={clear}>
              Clear all
            </Button>
          )}
        </div>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" data-testid="filters-sheet">
          <SheetHeader>
            <SheetTitle>Filter wins</SheetTitle>
            <SheetDescription>Results update when you tap Show.</SheetDescription>
          </SheetHeader>
          <SheetBody className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <p className="text-overline uppercase text-text-tertiary">Game</p>
              <GameChips filters={filters} onChange={setGame} />
            </div>
            <div className="flex flex-col gap-2">
              <p className="text-overline uppercase text-text-tertiary">Period</p>
              <PeriodTabs value={filters.period} onChange={(period) => setFilters({ period })} />
            </div>
            <div className="flex flex-col gap-2">
              <p className="text-overline uppercase text-text-tertiary">Minimum amount</p>
              <AmountSelect
                value={filters.minPrize}
                onChange={(minPrize) => setFilters({ minPrize })}
              />
            </div>
            <div className="flex flex-col gap-2">
              <p className="text-overline uppercase text-text-tertiary">Sort by</p>
              <SortSelect filters={filters} onChange={(sort) => setFilters({ sort })} />
            </div>
          </SheetBody>
          <SheetFooter className="flex-row gap-3">
            <Button variant="ghost" size="l" onClick={clear}>
              Clear all
            </Button>
            <Button size="l" className="flex-1" onClick={() => setOpen(false)}>
              {total === null
                ? 'Show wins'
                : `Show ${fmtCount(total)} ${total === 1 ? 'win' : 'wins'}`}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </section>
  );
}

// ── results ──────────────────────────────────────────────────────────────────────────────────────

function RankBadge({ n, top }: { n: number; top: boolean }) {
  if (top && n <= 3) {
    return (
      <span
        aria-label={`Rank ${n}`}
        className={cn(
          'inline-flex size-7 items-center justify-center rounded-full text-label-s text-text-on-gold',
          n === 1 ? 'bg-vip-gold' : n === 2 ? 'bg-vip-silver' : 'bg-vip-bronze',
        )}
      >
        {n}
      </span>
    );
  }
  return <span className="text-label-m text-text-secondary">#{n}</span>;
}

function WinsTable({
  rows,
  offset,
  ranked,
}: {
  rows: WinRowView[];
  offset: number;
  ranked: boolean;
}) {
  return (
    <TableContainer className="hidden desktop:block" data-testid="wins-table">
      <Table>
        <caption className="sr-only">Settled wins</caption>
        <TableHeader>
          <TableRow>
            {ranked && <TableHead scope="col">#</TableHead>}
            <TableHead scope="col">Player</TableHead>
            <TableHead scope="col">Game</TableHead>
            <TableHead scope="col" align="right">
              Win
            </TableHead>
            <TableHead scope="col">Details</TableHead>
            <TableHead scope="col">Date</TableHead>
            <TableHead scope="col" align="right">
              Proof
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => {
            const d = winDetails(r);
            return (
              <TableRow key={r.id} data-testid="win-row">
                {ranked && (
                  <TableCell className="w-14">
                    <RankBadge n={offset + i + 1} top={offset === 0} />
                  </TableCell>
                )}
                <TableCell className="max-w-[220px]">
                  <PlayerName player={r.player} demo={r.isDemo} />
                </TableCell>
                <TableCell>
                  <GameBadge slug={r.game.slug} reference={r.reference} />
                </TableCell>
                <TableCell className="text-right">
                  <Amount row={r} />
                </TableCell>
                <TableCell>
                  <p className="text-body-s text-text-primary">{d.primary}</p>
                  <p className="text-caption text-text-tertiary">{d.secondary}</p>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <p className="text-body-s text-text-primary">{dateOnly(r.at)}</p>
                  <p className="text-caption text-text-tertiary">{timeOnly(r.at)}</p>
                </TableCell>
                <TableCell className="text-right">
                  <ProofLink proof={r.proof} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function GameIcon({ slug }: { slug: string }) {
  const Icon = GAME_ICONS.get(slug) ?? Gamepad2;
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-md border',
        slug === 'global-pool'
          ? 'border-border-gold bg-gold-tint text-icon-gold'
          : 'border-border-brand bg-brand-tint text-icon-brand',
      )}
    >
      <Icon className="size-5" aria-hidden />
    </span>
  );
}

/** < 1440 (the table needs the full 1200 px content width): one compact row per win (game icon · who and what · amount and proof), like the Figma mobile list. */
function WinsCards({
  rows,
  offset,
  ranked,
}: {
  rows: WinRowView[];
  offset: number;
  ranked: boolean;
}) {
  return (
    <Card padding="none" className="overflow-hidden desktop:hidden" data-testid="wins-cards">
      <ul className="divide-y divide-border-subtle">
        {rows.map((r, i) => {
          const d = winDetails(r);
          return (
            <li key={r.id} data-testid="win-card" className="flex items-start gap-3 p-3">
              <span className="relative shrink-0">
                <GameIcon slug={r.game.slug} />
                {ranked && offset === 0 && i < 3 && (
                  <span className="absolute -left-1.5 -top-1.5">
                    <RankBadge n={i + 1} top />
                  </span>
                )}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex items-start justify-between gap-2">
                  <PlayerName
                    player={r.player}
                    demo={r.isDemo}
                    avatar={false}
                    className="text-label-m"
                  />
                  <Amount row={r} className="shrink-0" />
                </div>
                <p className="truncate text-caption text-text-secondary">
                  {gameName(r.game.slug)} · {r.reference}
                </p>
                <p className="text-caption text-text-secondary">
                  {d.primary}
                  {d.secondary ? ` · ${d.secondary}` : ''}
                </p>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-caption text-text-tertiary">{dateTime(r.at)}</p>
                  <ProofLink proof={r.proof} compact />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

// ── the page ─────────────────────────────────────────────────────────────────────────────────────

/** PUB-05 — Winners Hall: real settled wins only, names by consent, proof link on every row. */
export function WinnersPage() {
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = React.useMemo(
    () => parseWinnersFilters(new URLSearchParams(params?.toString() ?? '')),
    [params],
  );
  const go = React.useCallback(
    (next: WinnersFilters) =>
      router.replace(`${pathname}${winnersSearch(next)}`, { scroll: false }),
    [router, pathname],
  );
  const setFilters = (patch: Partial<WinnersFilters>) =>
    go(
      parseWinnersFilters(
        new URLSearchParams(winnersSearch({ ...filters, page: 1, ...patch }).slice(1)),
      ),
    );
  const clear = () =>
    go({
      ...filters,
      scope: 'all',
      game: undefined,
      period: '7d',
      minPrize: '0',
      sort: undefined,
      page: 1,
    });

  const summary = useWinnersSummary();
  const list = useWinners(filters);
  const member = auth.status === 'member';
  const sort = filters.sort ?? defaultSort(filters.scope);
  const ranked = sort === 'win' || sort === 'multiplier';
  const data = list.data;
  const refreshed = data ? timeOnly(data.serverTime) : null;

  return (
    <CommunityFrame
      crumbs={[{ label: 'Home', href: '/' }, { label: 'Winners Hall' }]}
      title="Winners Hall"
      description="Every prize paid on GLOBAL POOL — Global Pool rounds and Originals — with a link to check the draw or game result yourself. Only settled results are listed; nothing is added, edited or hidden by us."
      actions={
        <>
          {member && (
            <Button
              asChild
              variant="ghost"
              size="m"
              className="min-h-11"
              leadingIcon={<EyeOff aria-hidden />}
            >
              <Link href={COMMUNITY_ROUTES.settings}>Privacy settings</Link>
            </Button>
          )}
          <Button
            asChild
            variant="secondary"
            size="m"
            className="min-h-11"
            leadingIcon={<HelpCircle aria-hidden />}
          >
            <Link href={COMMUNITY_ROUTES.provablyFair}>How winners are chosen</Link>
          </Button>
        </>
      }
    >
      {/* banner + stats */}
      {summary.isPending ? (
        <>
          <Skeleton
            className="h-[320px] rounded-xl"
            aria-busy="true"
            data-testid="community-skeleton"
          />
          <div className="grid gap-3 tablet:grid-cols-2 laptop:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-28 rounded-lg" />
            ))}
          </div>
        </>
      ) : summary.isError && !summary.data ? (
        <ErrorState
          error={summary.error}
          onRetry={() => void summary.refetch()}
          retrying={summary.isFetching}
          what="the latest round"
          variant="inline"
        />
      ) : summary.data ? (
        <>
          {summary.data.latestRound ? (
            <LatestRound summary={summary.data} />
          ) : (
            <Card padding="l">
              <EmptyState
                title="No round has been settled yet"
                description="Prizes appear here once a Global Pool round has been drawn and settled. Nothing is shown until then."
                actions={
                  <Button asChild variant="secondary">
                    <Link href="/pool">Open the current round</Link>
                  </Button>
                }
              />
            </Card>
          )}
          <StatsStrip summary={summary.data} />
        </>
      ) : null}

      <FilterBar
        filters={filters}
        setFilters={setFilters}
        total={data?.total ?? null}
        clear={clear}
      />

      {/* results */}
      <section
        aria-label="Wins"
        aria-busy={list.isFetching && !!data}
        className="flex flex-col gap-3"
        data-testid="wins"
      >
        <div className="flex flex-col gap-1 tablet:flex-row tablet:items-center tablet:justify-between">
          <p
            className="flex flex-wrap items-center gap-2 text-label-m text-text-primary"
            data-testid="wins-range"
          >
            {data ? rangeLabel(data.page, data.pageSize, data.total) : 'Wins'}
            <DemoBadge size="xs" />
          </p>
          <p className="text-caption text-text-tertiary">
            Times in UTC · amounts are payouts including the stake · pool prizes in USDT (DEMO
            rounds), game wins in DEMO credits — no cash value
          </p>
        </div>

        {list.isError && data && (
          <Alert
            type="warning"
            title="Couldn’t refresh the wins"
            actions={
              <Button
                variant="secondary"
                size="s"
                className="min-h-11"
                onClick={() => void list.refetch()}
              >
                Try again
              </Button>
            }
          >
            Showing the last results we loaded{refreshed ? ` (${refreshed})` : ''}. The list itself
            is unchanged.
          </Alert>
        )}

        {list.isPending ? (
          <ListSkeleton rows={8} label="Loading wins" />
        ) : list.isError && !data ? (
          <Card padding="none">
            <ErrorState
              error={list.error}
              onRetry={() => void list.refetch()}
              retrying={list.isFetching}
              what="the wins"
            />
          </Card>
        ) : data && data.rows.length === 0 ? (
          <Card padding="none" data-testid="wins-empty">
            {activeFilterCount(filters) > 0 ? (
              <EmptyState
                type="no-results"
                title="No wins match these filters"
                description={noMatchText(filters)}
                actions={
                  <>
                    <Button onClick={clear}>Clear all filters</Button>
                    {filters.period !== '30d' && filters.period !== 'all' && (
                      <Button variant="secondary" onClick={() => setFilters({ period: '30d' })}>
                        Show last 30 days
                      </Button>
                    )}
                  </>
                }
              />
            ) : (
              <EmptyState
                title="No settled wins in this period yet"
                description="Wins appear here as soon as a Global Pool round settles or a DEMO game bet pays more than its stake. We never add placeholder rows."
                actions={
                  filters.period !== 'all' ? (
                    <Button variant="secondary" onClick={() => setFilters({ period: 'all' })}>
                      Show all time
                    </Button>
                  ) : undefined
                }
              />
            )}
          </Card>
        ) : data ? (
          <>
            <WinsTable rows={data.rows} offset={(data.page - 1) * data.pageSize} ranked={ranked} />
            <WinsCards rows={data.rows} offset={(data.page - 1) * data.pageSize} ranked={ranked} />
            <Pagination
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onPage={(p) => go({ ...filters, page: p })}
              onSize={(n) => go({ ...filters, pageSize: n, page: 1 })}
              sizes={PAGE_SIZES}
            />
          </>
        ) : null}
      </section>

      {/* how it works */}
      <section aria-label="How the Winners Hall works" className="grid gap-3 laptop:grid-cols-3">
        <InfoCard
          icon={<ShieldCheck aria-hidden className="size-6" />}
          title="Drawn by verifiable randomness"
          href={COMMUNITY_ROUTES.provablyFair}
          cta="How the draw works"
        >
          Global Pool winners are picked by verifiable randomness requested when a round closes.
          Nobody — including GLOBAL POOL staff — can choose or change a winner. Game results come
          from a seed committed before the bet.
        </InfoCard>
        <InfoCard
          icon={<Hash aria-hidden className="size-6" />}
          title="Check a win yourself"
          href={COMMUNITY_ROUTES.provablyFair}
          cta="Open the verifier"
        >
          Rows link to the draw (Global Pool) or the public round check (Orbit Rush). Games with
          private seed pairs publish only the seed commitment here — the player can reveal the pair
          and verify it. Rounds that are DEMO snapshots say so.
        </InfoCard>
        <InfoCard
          icon={<EyeOff aria-hidden className="size-6" />}
          title="Your name, your choice"
          href={member ? COMMUNITY_ROUTES.settings : '/sign-in'}
          cta={member ? 'Privacy settings' : 'Sign in to choose'}
          id="privacy-note"
        >
          Players appear by name only if they switch on “Show me on public boards” (off by default)
          — masked like n****k, or by their handle if they choose it. Everyone else is shown as
          “Hidden player”; the amount and the proof stay public. Switching it off hides you again on
          the next refresh, history included.
        </InfoCard>
      </section>

      <section
        aria-label="Trust"
        className="flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-surface-default p-3 tablet:gap-3 tablet:p-4"
      >
        {[
          [Link2, 'Verifiable randomness'],
          [CircleDollarSign, 'Testnet only — DEMO'],
          [ShieldCheck, 'Provably fair seeds'],
        ].map(([Icon, label]) => {
          const I = Icon as typeof Link2;
          return (
            <span
              key={label as string}
              className="inline-flex min-h-9 items-center gap-2 rounded-full border border-border-default px-3 text-label-m text-text-secondary"
            >
              <I aria-hidden className="size-4" />
              {label as string}
            </span>
          );
        })}
      </section>

      <CommunityFooter />
    </CommunityFrame>
  );
}

function InfoCard({
  icon,
  title,
  href,
  cta,
  children,
  id,
}: {
  icon: React.ReactNode;
  title: string;
  href: string;
  cta: string;
  children: React.ReactNode;
  id?: string;
}) {
  return (
    <Card padding="l" className="gap-3" id={id}>
      <span className="flex size-12 items-center justify-center rounded-lg bg-brand-tint text-icon-brand">
        {icon}
      </span>
      <h2 className="text-h5">{title}</h2>
      <p className="text-body-s text-text-secondary">{children}</p>
      <Link
        href={href}
        className="mt-auto inline-flex min-h-11 items-center gap-1.5 text-label-m text-text-brand hover:underline"
      >
        {cta}
        <ArrowRight aria-hidden className="size-4" />
      </Link>
    </Card>
  );
}

export { unitText };
