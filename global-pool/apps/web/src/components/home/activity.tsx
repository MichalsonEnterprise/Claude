'use client';

import { Activity, Ban, ChevronLeft, ChevronRight, Clock, EyeOff } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import {
  GAME_TILE_GRADIENT,
  GameArt,
  TILE_GRADIENT_CLASS,
  isGameArtKey,
} from '@/components/brand/game-art';
import { GameTile } from '@/components/domain/game-tile';
import { isHiddenPlayer, publicPlayerLabel } from '@/components/pool/public-player';
import { IconButton } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { SCROLLER_FOCUS } from '@/components/ui/table-pin';
import { TableScrollAffordance } from '@/components/ui/table-scroll';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ROUTES } from '@/components/shell/nav-config';
import { feedUnit } from '@/lib/data/activity-feed';
import { useLiveBets, useRecentWins } from '@/lib/data/hooks';
import { DATA_SOURCE } from '@/lib/data/source';
import type { LiveBet, LiveBetTab, RecentWin } from '@/lib/data/types';
import { publicEnv } from '@/lib/env';
import { cn } from '@/lib/utils';

import { useHomeView, viewerIsDemoPlayer } from './home-context';
import { HomeSection, PlayerTag, TokenAmount } from './primitives';

/**
 * Where the numbers come from (verify3 truth#3). With the API (`NEXT_PUBLIC_DATA_SOURCE=api`) the strip and the table are the real
 * public feeds (the Winners Hall and the round history). The default mock build renders typed DEMO FIXTURES: they are never called
 * live, never carry a "Live" dot, and say so in plain words.
 */
const REAL_FEEDS = DATA_SOURCE === 'api';
export const EXAMPLE_FEED_NOTE =
  'Example activity — typed DEMO fixtures, not real players or results.';
export const REAL_FEED_NOTE =
  'Settled results from the Winners Hall. A player is named only if they opted in to the public boards; everyone else is “Hidden player”. Global Pool prizes are test USDT, game wins are DEMO credits with no cash value.';

function FeedNote({ className }: { className?: string }) {
  return (
    <p className={cn('text-caption text-text-tertiary', className)} data-testid="activity-feed-note">
      {REAL_FEEDS ? (
        <>
          {REAL_FEED_NOTE}{' '}
          <Link href={ROUTES.winners} className="text-text-brand hover:underline">
            Open the Winners Hall
          </Link>
        </>
      ) : (
        EXAMPLE_FEED_NOTE
      )}
    </p>
  );
}

// ── recent wins strip (Strip/Recent Wins) ───────────────────────────────────────────────────────

type WinsFilter = 'all' | 'pool' | 'game';

function WinItem({ win }: { win: RecentWin }) {
  if (!isGameArtKey(win.gameSlug)) return null;
  const ref = { handle: win.handle, hidden: win.hidden };
  const label = publicPlayerLabel(ref);
  return (
    <li className="flex w-[100px] shrink-0 snap-start flex-col gap-1.5">
      <GameTile
        game={win.gameSlug}
        name={win.gameName}
        size="s"
        href={win.gameSlug === 'global-pool' ? ROUTES.pool : ROUTES.game(win.gameSlug)}
        edgeLabel={`${win.gameName} win`}
        players={null}
        demo={win.isDemo}
      />
      <span
        className="flex min-w-0 items-center gap-1 text-caption text-text-secondary"
        title={label}
      >
        {isHiddenPlayer(ref) && <EyeOff aria-hidden className="size-3.5 shrink-0" />}
        <span className="truncate">{label}</span>
      </span>
      <TokenAmount
        value={win.amount}
        unit={feedUnit(win)}
        tone={win.kind === 'pool' ? 'gold' : 'success'}
        className="text-body-m"
        size={14}
      />
    </li>
  );
}

function RecentWinsStrip() {
  const wins = useRecentWins();
  const [filter, setFilter] = React.useState<WinsFilter>('all');
  const track = React.useRef<HTMLUListElement>(null);
  const items = (wins.data ?? []).filter((w) => filter === 'all' || w.kind === filter);
  const page = (dir: 1 | -1) =>
    track.current?.scrollBy({ left: dir * (track.current.clientWidth - 108), behavior: 'smooth' });
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border-subtle bg-surface-default p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="activity-title" className="flex items-center gap-2.5 text-h5 text-text-primary">
          Recent wins
        </h2>
        <Tabs value={filter} onValueChange={(v) => setFilter(v as WinsFilter)} className="min-w-0 max-w-full">
          <TabsList variant="segmented" aria-label="Filter recent wins">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="pool">Global Pool</TabsTrigger>
            <TabsTrigger value="game">Originals</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="ml-auto flex items-center gap-2">
          {(publicEnv.demoMode || wins.data?.some((w) => w.isDemo)) && <DemoBadge size="m" />}
          <IconButton
            variant="secondary"
            size="s"
            label="Previous wins"
            className="hidden tablet:inline-flex"
            onClick={() => page(-1)}
          >
            <ChevronLeft aria-hidden />
          </IconButton>
          <IconButton
            variant="secondary"
            size="s"
            label="Next wins"
            className="hidden tablet:inline-flex"
            onClick={() => page(1)}
          >
            <ChevronRight aria-hidden />
          </IconButton>
        </div>
      </div>
      <FeedNote />
      {wins.isError && !wins.data ? (
        // A failed feed (429, offline, 5xx) says so and can be retried — never 10 skeletons forever (verify3 runner#4).
        <div data-testid="recent-wins-error">
          <ErrorState
            variant="inline"
            error={wins.error}
            onRetry={() => wins.refetch()}
            retrying={wins.isFetching}
            what="the recent wins"
          />
        </div>
      ) : wins.data && items.length === 0 ? (
        <p className="text-body-s text-text-secondary" data-testid="recent-wins-empty">
          {REAL_FEEDS
            ? 'No settled wins in this period yet. Wins appear here once a round settles or a DEMO game bet pays more than its stake.'
            : 'No example wins for this filter.'}
        </p>
      ) : (
        <ul
          ref={track}
          aria-label="Recent wins"
          className="no-scrollbar relative flex snap-x snap-mandatory gap-2 overflow-x-auto"
        >
          {wins.data
            ? items.map((w) => <WinItem key={w.id} win={w} />)
            : Array.from({ length: 10 }, (_, i) => (
                <li key={i}>
                  <Skeleton className="h-[180px] w-[100px] rounded-md" />
                </li>
              ))}
        </ul>
      )}
    </div>
  );
}

// ── live bets table (Table/Live Bets) ───────────────────────────────────────────────────────────

function GameCell({ slug, name }: { slug: string; name: string }) {
  return (
    <span className="flex items-center gap-2.5">
      {isGameArtKey(slug) && (
        <span
          aria-hidden
          className={cn(
            'relative flex h-9 w-7 shrink-0 items-end justify-center overflow-hidden rounded-sm',
            TILE_GRADIENT_CLASS[GAME_TILE_GRADIENT[slug]],
          )}
        >
          <GameArt game={slug} className="absolute top-0.5 left-1/2 w-[120%] -translate-x-1/2" />
        </span>
      )}
      <span className="text-label-m whitespace-nowrap text-text-primary">{name}</span>
    </span>
  );
}

function ResultCell({ bet }: { bet: LiveBet }) {
  const r = bet.result;
  if (r.type === 'status') {
    const Icon = r.status === 'cancelled' ? Ban : Clock;
    return (
      <span
        className={cn(
          'inline-flex h-6 items-center gap-1 rounded-full px-2 text-[12px] font-medium whitespace-nowrap',
          r.status === 'awaiting_draw' && 'bg-status-pending-tint text-status-pending',
          r.status === 'settled' && 'bg-status-success-tint text-text-success',
          r.status === 'cancelled' && 'bg-surface-pressed text-text-secondary',
        )}
      >
        <Icon aria-hidden className="size-3.5" />
        {r.label}
      </span>
    );
  }
  return (
    <TokenAmount
      value={r.amount}
      unit={feedUnit(bet)}
      tone={r.win ? 'success' : 'muted'}
      className="text-body-l"
      size={16}
    />
  );
}

function LiveBetsTable() {
  const { scenario, viewer } = useHomeView();
  const [tab, setTab] = React.useState<LiveBetTab>('latest');
  const [rows, setRows] = React.useState('10');
  const bets = useLiveBets(tab, scenario);
  const data = (bets.data ?? []).slice(0, Number(rows));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onValueChange={(v) => setTab(v as LiveBetTab)} className="min-w-0 max-w-full">
          <TabsList variant="segmented" aria-label="Activity view">
            <TabsTrigger value="latest">{REAL_FEEDS ? 'Latest wins' : 'Latest entries'}</TabsTrigger>
            <TabsTrigger value="big">Big wins</TabsTrigger>
            <TabsTrigger value="rounds">Round history</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-3">
          {(publicEnv.demoMode || bets.data?.some((b) => b.isDemo)) && <DemoBadge size="m" />}
          <span className="text-caption text-text-tertiary" id="rows-label">
            Rows
          </span>
          <Select value={rows} onValueChange={setRows}>
            <SelectTrigger size="s" aria-labelledby="rows-label" className="w-[72px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="5">5</SelectItem>
              <SelectItem value="10">10</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="rounded-xl border border-border-subtle bg-surface-default px-2 pt-2 pb-4">
        <p className="px-2 pt-1 text-caption text-text-tertiary lg:hidden">
          Swipe the table sideways to see amounts and payouts →
        </p>
        <div className={cn('no-scrollbar relative overflow-x-auto', SCROLLER_FOCUS)}>
          {/* MOB-12: while the table really overflows the box is a focusable, named region (keyboard users can scroll it) */}
          <TableScrollAffordance label="Live bets and wins" />
          <table className="w-full min-w-[760px] border-separate border-spacing-0 text-body-s">
            <caption className="sr-only">
              {tab === 'latest'
                ? REAL_FEEDS
                  ? 'Latest settled wins'
                  : 'Example latest bets and Global Pool entries (typed DEMO fixtures)'
                : tab === 'big'
                  ? REAL_FEEDS
                    ? 'Biggest Global Pool prizes of the last 30 days'
                    : 'Example big wins (typed DEMO fixtures)'
                  : REAL_FEEDS
                    ? 'Global Pool round history'
                    : 'Example round history (typed DEMO fixtures)'}
            </caption>
            <thead>
              <tr className="text-left text-caption text-text-tertiary">
                <th scope="col" className="h-11 px-4 font-normal">
                  Game
                </th>
                <th scope="col" className="h-11 px-4 font-normal">
                  Player
                </th>
                <th scope="col" className="h-11 px-4 font-normal">
                  Amount
                </th>
                <th scope="col" className="h-11 px-4 font-normal">
                  Multiplier / Round
                </th>
                <th scope="col" className="h-11 px-4 text-right font-normal">
                  Payout / Result
                </th>
              </tr>
            </thead>
            <tbody>
              {bets.data
                ? data.map((b, i) => {
                    const mine = viewerIsDemoPlayer(viewer) && b.handle === 'nova.k';
                    const lost = b.result.type === 'payout' && !b.result.win;
                    return (
                      <tr
                        key={b.id}
                        className={cn(
                          '[&>td]:h-[52px] [&>td]:px-4 [&>td:first-child]:rounded-l-md [&>td:last-child]:rounded-r-md',
                          i % 2 === 0 && '[&>td]:bg-surface-raised/60',
                          mine && '[&>td]:bg-brand-tint-subtle',
                        )}
                      >
                        <td>
                          <GameCell slug={b.gameSlug} name={b.gameName} />
                        </td>
                        <td>
                          <span className="flex items-center gap-2">
                            <PlayerTag
                              handle={b.handle}
                              hidden={b.hidden}
                              none={b.noPlayer}
                              nameClassName={b.handle ? 'text-text-secondary' : undefined}
                              className="text-body-s"
                            />
                            {mine && (
                              <span className="rounded-full bg-brand-tint px-1.5 text-[10px] font-semibold text-text-brand uppercase">
                                You
                              </span>
                            )}
                          </span>
                        </td>
                        <td>
                          <TokenAmount
                            value={b.amount}
                            unit={feedUnit(b)}
                            className="text-body-l"
                          />
                        </td>
                        <td
                          className={cn(
                            'tabular-nums',
                            b.detail.startsWith('Round')
                              ? 'text-body-s text-text-secondary'
                              : lost
                                ? 'text-text-tertiary'
                                : 'font-semibold text-text-primary',
                          )}
                        >
                          {b.detail}
                        </td>
                        <td className="text-right">
                          <span className="inline-flex items-center gap-2">
                            <ResultCell bet={b} />
                            {b.isDemo && <DemoBadge size="s" />}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                : bets.isError
                  ? (
                      <tr>
                        <td colSpan={5} className="px-2 py-3">
                          <ErrorState
                            variant="inline"
                            error={bets.error}
                            onRetry={() => bets.refetch()}
                            retrying={bets.isFetching}
                            what="the latest wins"
                          />
                        </td>
                      </tr>
                    )
                  : Array.from({ length: 6 }, (_, i) => (
                      <tr key={i}>
                        <td colSpan={5} className="px-2 py-1.5">
                          <Skeleton className="h-10 w-full" />
                        </td>
                      </tr>
                    ))}
            </tbody>
          </table>
        </div>
        {/* the sentence counts rows: it is not rendered at all for a feed that failed to load (it would say "0 settled wins") */}
        {bets.isError && !bets.data ? null : (
          <p className="mt-3 flex items-start gap-2 px-4 text-caption text-text-tertiary">
            <Activity aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" />
            <span data-testid="activity-table-note">
              {!REAL_FEEDS
                ? EXAMPLE_FEED_NOTE
                : tab === 'rounds'
                  ? 'The latest settled and cancelled Global Pool rounds · a cancelled round refunds the stakes to Owed and keeps the platform fee.'
                  : tab === 'big'
                    ? `The biggest Global Pool prizes of the last 30 days (test USDT, DEMO rounds). “Hidden player” = not named publicly.`
                    : `The latest ${data.length} settled wins of the last 7 days. “Hidden player” = not named publicly.`}
            </span>
          </p>
        )}
      </div>
    </div>
  );
}

/** H4 Recent winners: wins strip + live bets table. Hidden in restricted regions. */
export function ActivitySection() {
  const { restricted } = useHomeView();
  if (restricted) return null;
  return (
    <HomeSection id="activity" className="gap-6">
      <RecentWinsStrip />
      <LiveBetsTable />
    </HomeSection>
  );
}
