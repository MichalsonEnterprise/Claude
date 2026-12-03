'use client';

import { formatCount, formatDateTimeUTC, formatTimeUTC } from '@gp/shared/format';
import { money } from '@gp/shared/money';
import { TOURNAMENT } from '@gp/shared/promotions';
import { CalendarDays, Check, HelpCircle, Play, Trophy } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { CheckboxField } from '@/components/ui/checkbox';
import { DemoBadge } from '@/components/ui/demo-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { CHECKBOX_FIELD_TOUCH } from '@/components/states/touch';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useCommunityPreferences, useSetPublicBoardsFromPromotions } from '@/lib/api/community';
import { failedQueries } from '@/lib/api/errors';
import {
  promotionsApi,
  useClaimMutation,
  useTournamentMe,
  useTournamentView,
  type TournamentMeView,
  type TournamentView,
} from '@/lib/api/promotions';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { ClaimErrorNote, fmtRank } from './tournament-parts';
import {
  PUBLIC_BOARDS_HELP,
  fmt,
  isPositive,
  publicBoardsPreview,
  remaining,
  showPlayCta,
  weekLabel,
  windowEndLabel,
} from './format';
import {
  BlockedNotice,
  OnboardingPending,
  PromoPage,
  RgStrip,
  SignInPrompt,
  TermsLink,
  TermsTextLink,
  useOnboardingPending,
  useServerNow,
} from './parts';

/** PROMO-04 — the weekly Orbit Rush Sprint: ranking from settled bets, prizes in DEMO credits, public display opt-in. */
export function TournamentPage() {
  const auth = useAuth();
  const [week, setWeek] = React.useState<string | undefined>(undefined);
  const view = useTournamentView(week);
  const me = useTournamentMe(week);
  const member = auth.status === 'member';
  const pending = useOnboardingPending();
  const failure = failedQueries(view);
  const t = view.data;

  return (
    <PromoPage
      tab="tournament"
      title="Tournaments"
      crumb={t?.tournament.title ?? 'Tournaments'}
      description="One weekly tournament on Orbit Rush. The ranking is computed from settled rounds with a published metric; prizes are DEMO credits, paid once from the final ranking."
      balances={
        member && !pending ? { play: me.data?.playBalance, loading: me.isPending } : undefined
      }
    >
      {failure.failed ? (
        <ErrorState
          error={failure.error}
          onRetry={failure.retry}
          retrying={failure.retrying}
          what="the tournament"
        />
      ) : !t ? (
        <TournamentSkeleton />
      ) : (
        <TournamentBody
          t={t}
          me={member ? me.data : undefined}
          meLoading={member && !pending && me.isLoading}
          meFailure={
            member && !pending && me.isError && !me.data
              ? { error: me.error, retry: () => void me.refetch(), retrying: me.isFetching }
              : null
          }
          member={member}
          onboardingPending={pending}
          onWeek={setWeek}
          isPast={week !== undefined}
        />
      )}
      <RgStrip>
        Tournaments never change odds or outcomes — every Orbit Rush round stays provably fair.
        Prizes are DEMO credits with no cash value. 18+ only.
      </RgStrip>
    </PromoPage>
  );
}

function TournamentSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-72 rounded-xl" />
      <div className="grid gap-6 laptop:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Skeleton className="h-[640px] rounded-lg" />
        <Skeleton className="h-[640px] rounded-lg" />
      </div>
    </div>
  );
}

function Podium({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 280 220" className={className} fill="none">
      <rect x="20" y="150" width="70" height="60" rx="4" className="fill-ink-600" />
      <rect x="190" y="170" width="70" height="40" rx="4" className="fill-ink-600" />
      <rect x="95" y="110" width="90" height="100" rx="4" className="fill-gold" />
      <path
        d="M140 124l6 12 13 2-9.5 9 2.5 13-12-6.5-12 6.5 2.5-13-9.5-9 13-2z"
        className="fill-text-on-gold"
      />
      <path d="M100 30h80v40a40 40 0 0 1-80 0z" className="fill-gold-300" />
      <path
        d="M100 38H70c0 24 12 40 32 44M180 38h30c0 24-12 40-32 44"
        className="stroke-gold-300"
        strokeWidth="8"
        strokeLinecap="round"
      />
      <rect x="125" y="100" width="30" height="10" rx="2" className="fill-gold-600" />
    </svg>
  );
}

/** The failed own-rank read, as the YouCard needs it. */
export interface MeFailure {
  error: unknown;
  retry: () => void;
  retrying: boolean;
}

function TournamentBody({
  t,
  me,
  meLoading,
  meFailure = null,
  member,
  onboardingPending = false,
  onWeek,
  isPast,
}: {
  t: TournamentView;
  me: TournamentMeView | undefined;
  meLoading: boolean;
  meFailure?: MeFailure | null;
  member: boolean;
  /** A signed-in member who has not finished onboarding: the board is public, their own data is not requested. */
  onboardingPending?: boolean;
  onWeek: (w: string | undefined) => void;
  isPast: boolean;
}) {
  const tour = t.tournament;
  const now = useServerNow(t.serverTime);
  const live = tour.status === 'live';
  const r = now === null ? null : remaining(tour.endsAt, now);
  const units: [number | undefined, string][] = [
    [r?.days, 'days'],
    [r?.hours, 'hrs'],
    [r?.minutes, 'min'],
    [r?.seconds, 'sec'],
  ];
  const myRank = me?.rank ?? null;
  const inTop = myRank !== null && t.leaderboard.some((x) => x.rank === myRank);
  // A Play CTA is offered to a guest (the geo / 18+ gates already cover this page) and to a member the server has
  // ANSWERED for with claims open. A break, self-exclusion, suspension, hold, region, unfinished onboarding — or a status
  // that has not arrived yet — HIDES it (hidden, not disabled: verify2 truth#6).
  const canPlay = !member || showPlayCta(me?.eligibility);

  return (
    <>
      {onboardingPending ? <OnboardingPending /> : <BlockedNotice eligibility={me?.eligibility} />}
      <section
        aria-labelledby="tour-title"
        className="relative overflow-hidden rounded-xl border border-border-default bg-surface-default"
      >
        <div
          aria-hidden
          className="absolute inset-y-0 right-0 hidden w-[42%] skew-x-[-8deg] bg-gradient-gold-tint tablet:block"
        />
        <Podium className="absolute right-6 bottom-0 hidden h-[88%] tablet:block" />
        <div className="relative flex flex-col gap-5 p-6 tablet:max-w-[62%] tablet:p-10">
          <p className="flex flex-wrap items-center gap-2 text-overline uppercase text-text-gold">
            Weekly tournament · {weekLabel(tour.week)}
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px]',
                live ? 'bg-brand-tint text-text-brand' : 'bg-surface-raised text-text-secondary',
              )}
            >
              {live && <span className="size-1.5 rounded-full bg-brand" />}
              {live
                ? 'Live'
                : tour.status === 'settled'
                  ? 'Final · standings locked'
                  : 'Ended · settling'}
            </span>
          </p>
          <h2 id="tour-title" className="text-h1">
            {tour.title}
          </h2>
          <p className="flex flex-wrap items-baseline gap-3">
            <span
              className="text-h1 tabular-nums text-text-gold tablet:text-display-xl"
              data-testid="prize-pool"
            >
              {fmt(tour.prizePool)}
            </span>
            <span className="text-body-l text-text-secondary">DEMO credits prize pool</span>
            <DemoBadge size="s" />
          </p>
          {live ? (
            <div className="flex flex-wrap items-center gap-3">
              <div
                role="timer"
                aria-label={
                  r ? `Ends in ${r.days} days ${r.hours} hours ${r.minutes} minutes` : 'Countdown'
                }
                className="flex items-center gap-1.5"
                data-testid="tour-countdown"
              >
                {units.map(([v, label], i) => (
                  <React.Fragment key={label}>
                    {i > 0 && (
                      <span aria-hidden className="text-h5 text-text-tertiary">
                        :
                      </span>
                    )}
                    <span className="flex min-w-14 flex-col items-center rounded-md border border-border-default bg-bg-secondary px-2.5 py-1.5">
                      <span suppressHydrationWarning className="text-number-m tabular-nums">
                        {v === undefined ? '--' : String(v).padStart(2, '0')}
                      </span>
                      <span className="text-caption text-text-tertiary">{label}</span>
                    </span>
                  </React.Fragment>
                ))}
              </div>
              <p className="text-body-s text-text-secondary">
                Ends {windowEndLabel(tour.endsAt)}
                <br />
                <span className="text-caption text-text-tertiary">
                  The countdown follows the real server end time.
                </span>
              </p>
            </div>
          ) : (
            <p className="text-body-m text-text-secondary" data-testid="tour-ended">
              This tournament ended {windowEndLabel(tour.endsAt)}.{' '}
              {tour.status === 'settled'
                ? `Final standings were locked${tour.settledAt ? ` on ${formatDateTimeUTC(tour.settledAt)}` : ''}. ${PRIZES_DISTRIBUTION_NOTE}`
                : 'Final standings are being locked; prizes are credited once the standings are locked.'}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {live && !isPast && canPlay && (
              <Button
                asChild
                size="l"
                className="max-tablet:min-h-11"
                leadingIcon={<Play aria-hidden />}
              >
                <Link href="/games/orbit-rush">Play Orbit Rush</Link>
              </Button>
            )}
            <Button
              asChild
              variant="secondary"
              size="l"
              className="max-tablet:min-h-11"
              leadingIcon={<HelpCircle aria-hidden />}
            >
              <a href="#how-points">How points work</a>
            </Button>
            <TermsLink section="tournament" />
            {isPast ? (
              <Button
                variant="ghost"
                size="m"
                className="max-tablet:min-h-11"
                onClick={() => onWeek(undefined)}
              >
                Back to the current tournament
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="m"
                className="max-tablet:min-h-11"
                onClick={() => onWeek(tour.previousWeek)}
                data-testid="previous-tournament"
              >
                Last week’s results
              </Button>
            )}
          </div>
        </div>
      </section>

      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] laptop:gap-6">
        <Leaderboard t={t} myRank={myRank} inTop={inTop} me={me} canPlay={canPlay} />
        <div className="flex flex-col gap-4">
          <YouCard
            t={t}
            me={me}
            meLoading={meLoading}
            meFailure={meFailure}
            member={member}
            onboardingPending={onboardingPending}
            isPast={isPast}
          />
          <PrizeTiers t={t} />
          <HowPoints tieBreak={t.tournament.tieBreak ?? TOURNAMENT.tieBreak} />
          <Alert type="warning" title="Leaderboards can make sessions longer than planned">
            Your loss limits and time limits still apply to DEMO play.{' '}
            <Link href="/responsible-gaming" className="underline">
              Review my limits
            </Link>
          </Alert>
        </div>
      </div>

      <Card
        padding="m"
        className="flex-col gap-3 tablet:flex-row tablet:items-center"
        data-testid="next-tournament"
      >
        <span className="flex size-11 items-center justify-center rounded-lg bg-brand-tint text-icon-brand">
          <CalendarDays aria-hidden className="size-6" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-label-l">
            {live
              ? `Next ${TOURNAMENT.title} starts ${windowEndLabel(new Date(new Date(tour.endsAt).getTime() + 60_000).toISOString()).replace(/, 23:59 UTC$/, '')}, ${formatTimeUTC(tour.endsAt)}`
              : `The next ${TOURNAMENT.title} runs ${weekLabel(utcWeek(tour.nextStartsAt))}`}
          </p>
          <p className="text-body-s text-text-secondary">
            Same rules, {fmt(TOURNAMENT.prizePool)} DEMO credit prize pool, top {TOURNAMENT.topPaid}{' '}
            paid. A new tournament opens every Monday 00:00 UTC.
          </p>
        </div>
      </Card>
    </>
  );
}

const utcWeek = (iso: string) => iso.slice(0, 10);

/**
 * `settled` means the RANKING is frozen, not that every prize is credited: distribution is a second step (docs/PROMOTIONS.md
 * §4) and a prize for a player on a break, self-excluded, suspended, on a hold or in a restricted region is held until it is
 * claimed. Only the player's own YouCard line is exact about their prize (`me.final.paid`) (verify3 truth#5).
 */
const PRIZES_DISTRIBUTION_NOTE =
  'Prizes are credited to every player who can receive them; a prize held for a break, exclusion, hold or restricted region is claimed afterwards.';

function Leaderboard({
  t,
  myRank,
  inTop,
  me,
  canPlay,
}: {
  t: TournamentView;
  myRank: number | null;
  inTop: boolean;
  me: TournamentMeView | undefined;
  canPlay: boolean;
}) {
  const rows = t.leaderboard;
  const auth = useAuth();
  const myHandle = auth.profile?.handle ?? null;
  return (
    <Card padding="none" className="overflow-hidden" aria-labelledby="lb-title">
      <CardHeader className="p-5 pb-3">
        <div className="flex items-center gap-2">
          <Trophy aria-hidden className="size-5 text-icon-gold" />
          <CardTitle as="h2" id="lb-title">
            Leaderboard · {t.tournament.title}
          </CardTitle>
        </div>
        <DemoBadge size="m" />
      </CardHeader>
      {rows.length === 0 ? (
        <EmptyState
          title="No ranked players yet"
          description="Points come from settled Orbit Rush rounds — 1 point per 1.00 DEMO credit wagered. Be the first on the board."
          actions={
            t.tournament.status === 'live' && canPlay ? (
              <Button asChild size="m" className="max-tablet:min-h-11">
                <Link href="/games/orbit-rush">Play Orbit Rush</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        /* At 390 px this is a real table, not cards: it FITS the card (tight cell padding, a 48 px rank column, a player name that truncates
            at 9.5 rem) and, should a long number still push it wider, the rank column is pinned (`pinFirstColumn="mobile"`) with a
            "more columns" cue — it used to be 14 px wider than its card with the Prize column cut off and nothing pinned (fx26, runner#8). */
        <TableContainer className="rounded-none border-x-0 border-b-0" pinFirstColumn="mobile" scrollLabel="Leaderboard">
          <Table density="compact" data-testid="leaderboard">
            <TableHeader>
              <TableRow>
                <TableHead className="w-16 max-tablet:w-12 max-tablet:px-2!">Rank</TableHead>
                <TableHead className="max-tablet:px-2!">Player</TableHead>
                <TableHead className="text-right max-tablet:px-2!">Points</TableHead>
                <TableHead className="text-right max-tablet:px-2!">Prize</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const you = myRank === r.rank;
                return (
                  <TableRow
                    key={r.rank}
                    className={cn(you && 'bg-brand-tint')}
                    data-testid={`lb-row-${r.rank}`}
                    aria-current={you ? 'true' : undefined}
                  >
                    <TableCell className="max-tablet:px-2!">
                      <span
                        className={cn(
                          'inline-flex size-7 items-center justify-center rounded-full text-label-m tabular-nums',
                          r.rank === 1
                            ? 'bg-gold text-text-on-gold'
                            : r.rank === 2
                              ? 'bg-ink-300 text-text-on-gold'
                              : r.rank === 3
                                ? 'bg-amber-500 text-text-on-gold'
                                : 'text-text-secondary',
                        )}
                      >
                        {r.rank}
                      </span>
                    </TableCell>
                    <TableCell className="max-tablet:px-2!">
                      {/* names come from the ONE public-boards opt-in (`player`); never the raw handle */}
                      <div className="max-w-[9.5rem] tablet:max-w-none">
                        <RowName
                          name={you ? (myHandle ? `@${myHandle}` : 'You') : r.player.name}
                          hidden={!you && r.player.hidden}
                          you={you}
                          demo={r.isDemo}
                        />
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums max-tablet:px-2!">
                      {formatCount(r.points)}
                    </TableCell>
                    <TableCell
                      className={cn('text-right tabular-nums max-tablet:px-2!', r.rank <= 3 && 'text-text-gold')}
                    >
                      {fmt(r.prize)}
                    </TableCell>
                  </TableRow>
                );
              })}
              {me && myRank !== null && !inTop && (
                <TableRow className="bg-brand-tint" data-testid="lb-row-you">
                  <TableCell className="max-tablet:px-2!">
                    <span className="text-label-m tabular-nums">{fmtRank(myRank)}</span>
                  </TableCell>
                  <TableCell className="max-tablet:px-2!">
                    <div className="max-w-[9.5rem] tablet:max-w-none">
                      <RowName name={myHandle ? `@${myHandle}` : 'You'} hidden={false} you />
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums max-tablet:px-2!">
                    {formatCount(me.points)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums max-tablet:px-2!">{fmt(me.prizeNow)}</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <p className="p-5 pt-3 text-caption text-text-tertiary">
        Points = DEMO credits wagered on {t.tournament.gameName} (settled rounds) · refreshes every
        60 s · ends {windowEndLabel(t.tournament.endsAt)} · prizes total{' '}
        {fmt(t.tournament.prizePool)} DEMO credits · {t.participants} ranked{' '}
        {t.participants === 1 ? 'player' : 'players'} · players are named only if they opted in to
        public boards, everyone else is “Hidden player” · a DEMO tag marks fictional DEMO players.
      </p>
    </Card>
  );
}

/** A player on the board: the name the opt-in allows ('@handle' / 'n****k' / 'Hidden player') and a DEMO tag for seeded personas. */
function RowName({
  name,
  hidden,
  you = false,
  demo = false,
}: {
  name: string;
  hidden: boolean;
  you?: boolean;
  demo?: boolean;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2" data-hidden={hidden || undefined}>
      <span
        className={cn('truncate', hidden ? 'text-text-tertiary' : 'text-text-primary')}
        data-testid="player-name"
      >
        {name}
        {you ? ' (you)' : ''}
      </span>
      {demo && <DemoBadge size="xs" />}
    </span>
  );
}

function YouCard({
  t,
  me,
  meLoading,
  meFailure = null,
  member,
  onboardingPending = false,
  isPast,
}: {
  t: TournamentView;
  me: TournamentMeView | undefined;
  meLoading: boolean;
  /** `GET /promotions/tournament/me` failed and there is no earlier answer to show: the card says so, with a retry. */
  meFailure?: MeFailure | null;
  member: boolean;
  onboardingPending?: boolean;
  isPast: boolean;
}) {
  const auth = useAuth();
  const setPref = useSetPublicBoardsFromPromotions();
  // The name style comes from the server (the community preferences), never from what the card remembers.
  const boards = useCommunityPreferences();
  const claim = useClaimMutation((_: void, key) => promotionsApi.claimTournament(key));
  if (!member) return <SignInPrompt what="see your rank" />;
  // The board is public information; a member's own rank needs an onboarded account (nothing is requested before it).
  if (onboardingPending) return null;
  // A failed read is an error with a retry, never a skeleton that never resolves (verify3 truth#4).
  if (meFailure && !me) {
    return (
      <Card padding="m" data-testid="you-error">
        <ErrorState
          variant="inline"
          error={meFailure.error}
          onRetry={meFailure.retry}
          retrying={meFailure.retrying}
          what="your rank"
        />
      </Card>
    );
  }
  if (meLoading || !me) return <Skeleton className="h-64 rounded-lg" />;
  const ranked = me.rank !== null;
  const settled = t.tournament.status === 'settled';
  return (
    <Card
      padding="m"
      className={cn('gap-4', ranked && 'border-border-brand')}
      aria-labelledby="you-title"
      data-testid="you-card"
    >
      <CardHeader>
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-9 items-center justify-center rounded-full bg-brand-tint text-label-m text-text-brand">
            {(auth.profile?.handle ?? 'You').slice(0, 2).toUpperCase()}
          </span>
          <div className="flex min-w-0 flex-col">
            <h3 id="you-title" className="truncate text-label-l">
              {auth.profile?.handle ? `@${auth.profile.handle} (you)` : 'You'}
            </h3>
            <p className="text-caption text-text-tertiary">
              Updated {formatTimeUTC(t.updatedAt)} · refreshes every 60 s
            </p>
          </div>
        </div>
        <DemoBadge size="s" />
      </CardHeader>
      <div className="grid grid-cols-3 gap-2">
        {[
          ['Rank', ranked ? `#${me.rank}` : '—'],
          ['Points', ranked ? formatCount(me.points) : '0'],
          [settled ? 'Prize' : 'Prize now', fmt(me.final?.prize ?? me.prizeNow)],
        ].map(([k, v], i) => (
          <div key={k} className="flex flex-col gap-1 rounded-md bg-surface-raised px-3 py-2">
            <span className="text-caption text-text-tertiary">{k}</span>
            <span className={cn('text-number-s tabular-nums', i === 2 && 'text-text-gold')}>
              {v}
            </span>
          </div>
        ))}
      </div>
      {!ranked && (
        <p className="text-body-s text-text-secondary">
          {t.tournament.status === 'live'
            ? 'You are not ranked yet. Play an Orbit Rush round — 1 point per 1.00 DEMO credit wagered, settled rounds only.'
            : 'You had no counted rounds in this tournament.'}
        </p>
      )}
      {!settled && me.toReachTier && ranked && (
        <p className="text-body-s text-text-secondary" data-testid="to-tier">
          Next prize tier: top {me.toReachTier.topRank} pays {fmt(me.toReachTier.prize)} DEMO — you
          need{' '}
          <span className="tabular-nums text-text-primary">+{formatCount(me.toReachTier.gap)}</span>{' '}
          pts.
        </p>
      )}
      {!settled && me.toPass && (
        <p className="flex items-baseline justify-between gap-3 text-body-s" data-testid="to-pass">
          <span className="text-text-secondary">
            To pass #{me.toPass.rank}
            {me.toPass.player.hidden ? '' : ` (${me.toPass.player.name})`}
          </span>
          <span className="tabular-nums">+{formatCount(me.toPass.gap)} pts</span>
        </p>
      )}
      {me.final && (
        <p className="text-body-s text-text-secondary">
          Final: rank #{me.final.rank} with {formatCount(me.final.points)} points —{' '}
          {isPositive(me.final.prize)
            ? me.final.paid
              ? `${fmt(me.final.prize)} DEMO credits were added to your play balance.`
              : `${fmt(me.final.prize)} DEMO credits are held (see below).`
            : 'outside the paid ranks.'}
        </p>
      )}
      {me.heldPrizes.count > 0 && (
        <div
          className="flex flex-col gap-2 rounded-md border border-border-default bg-surface-raised p-3"
          data-testid="held-prizes"
        >
          <p className="text-body-s">
            {fmt(me.heldPrizes.amount)} DEMO credits of prize money are held — they could not be
            credited while a break, self-exclusion, suspension, gaming hold or restricted region was
            in place. Claim them once you can receive them again.
          </p>
          <Button
            size="m"
            className="max-tablet:min-h-11"
            loading={claim.isPending}
            disabled={!me.eligibility.canClaim || claim.isPending}
            onClick={() =>
              claim.mutate(undefined, {
                onSuccess: (r) =>
                  toast({
                    type: 'success',
                    title: 'Prize credited',
                    description: `+${fmt(r.claim.amount)} DEMO credits added to your play balance.`,
                  }),
              })
            }
          >
            {me.eligibility.canClaim
              ? `Claim ${fmt(me.heldPrizes.amount)} DEMO`
              : 'Claims are paused'}
          </Button>
          <ClaimErrorNote error={claim.error} />
        </div>
      )}
      {/* HIDDEN, not disabled, while claims are closed (break, self-exclusion, hold, region …) — truth#6 */}
      {t.tournament.status === 'live' && !isPast && showPlayCta(me.eligibility) && (
        <Button
          asChild
          size="l"
          block
          className="max-tablet:min-h-11"
          leadingIcon={<Play aria-hidden />}
        >
          <Link href="/games/orbit-rush">Play Orbit Rush</Link>
        </Button>
      )}
      <div className="flex flex-col gap-1 border-t border-border-subtle pt-3">
        <CheckboxField
          className={CHECKBOX_FIELD_TOUCH}
          label="Show me on public boards"
          description={PUBLIC_BOARDS_HELP}
          checked={me.publicDisplay}
          disabled={setPref.isPending}
          onCheckedChange={(v) => setPref.mutate(v === true)}
          data-testid="public-display"
        />
        <p
          role="status"
          className="text-caption text-text-secondary"
          data-testid="public-display-preview"
        >
          {publicBoardsPreview(
            boards.data
              ? { leaderboardPublic: me.publicDisplay, nameStyle: boards.data.nameStyle }
              : undefined,
            auth.profile?.handle ?? null,
          )}
        </p>
        {setPref.isError && <ClaimErrorNote error={setPref.error} />}
        <Link
          href="/account/notifications#public-boards"
          className="inline-flex min-h-11 items-center text-label-m text-text-brand hover:underline"
          data-testid="public-boards-link"
        >
          Choose masked name or @handle · Account → Notifications → Public boards
        </Link>
      </div>
      <p className="text-caption text-text-tertiary">
        {me.heldPrizes.count === 0 &&
          'Prizes are credited to your play balance once the standings are locked. '}
        <TermsLink section="tournament" />
      </p>
    </Card>
  );
}

function PrizeTiers({ t }: { t: TournamentView }) {
  const rows = t.tournament.tiers.map((x) => ({
    label: x.from === x.to ? ordinal(x.from) : `${ordinal(x.from)}–${ordinal(x.to)}`,
    sub: x.from === x.to ? '' : ` · ${fmt(x.prize)} each`,
    // exact decimal maths (never a JS float): prize × number of ranks in the tier
    total: fmt(
      money(x.prize)
        .times(x.to - x.from + 1)
        .toFixed(2),
    ),
    single: x.from === x.to,
  }));
  return (
    <Card padding="m" className="gap-3" aria-labelledby="tiers-title">
      <CardHeader>
        <CardTitle as="h3" id="tiers-title">
          Prize tiers
        </CardTitle>
        <DemoBadge size="s" />
      </CardHeader>
      <dl className="flex flex-col gap-2 text-body-s">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-3">
            <dt className="text-text-secondary">
              {r.label}
              {r.sub}
            </dt>
            <dd className={cn('tabular-nums', r.single && 'text-text-gold')}>{r.total} DEMO</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-3 border-t border-border-subtle pt-2">
          <dt>Total prize pool</dt>
          <dd className="tabular-nums text-text-gold">{fmt(t.tournament.prizePool)} DEMO</dd>
        </div>
      </dl>
    </Card>
  );
}

function HowPoints({ tieBreak }: { tieBreak: readonly string[] }) {
  return (
    <Card padding="m" className="gap-3" id="how-points" aria-labelledby="how-title">
      <CardTitle as="h3" id="how-title">
        How points work
      </CardTitle>
      <ul className="flex flex-col gap-2.5 text-body-s text-text-secondary">
        {[
          '1 point per 1.00 DEMO credit wagered on Orbit Rush — settled rounds only, rounded down.',
          'The leaderboard refreshes every 60 seconds; final standings lock at the end time.',
          'Prizes are DEMO credits, credited once to your play balance after the standings lock — no wagering. A prize that cannot be credited yet (a break, exclusion, hold or restricted region) is held and claimed afterwards.',
          'Leaving the tournament never affects your balance. A break or self-exclusion pauses claims; a prize earned before it is held and can be claimed afterwards.',
        ].map((x) => (
          <li key={x} className="flex gap-2.5">
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" />
            {x}
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-1.5" data-testid="tie-break">
        <p className="text-label-m">Ties are decided in this order</p>
        <ol className="flex flex-col gap-1 text-body-s text-text-secondary">
          {tieBreak.map((x, i) => (
            <li key={x} className="flex gap-2.5">
              <span className="w-4 shrink-0 text-text-tertiary tabular-nums">{i + 1}.</span>
              {x}
            </li>
          ))}
        </ol>
        <p className="text-caption text-text-tertiary">
          Tied prizes are not split: each rank is paid by its own place in this order.
        </p>
      </div>
      <TermsTextLink section="tournament">Full tournament terms</TermsTextLink>
    </Card>
  );
}

const ordinal = (n: number): string => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};
