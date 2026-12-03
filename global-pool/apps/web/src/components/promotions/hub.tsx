'use client';

import { formatCount } from '@gp/shared/format';
import {
  DAILY_REWARD,
  MISSIONS,
  RAKEBACK,
  CASHBACK,
  TOURNAMENT,
  WELCOME_OFFER,
} from '@gp/shared/promotions';
import {
  ArrowRight,
  CalendarCheck,
  ClipboardCheck,
  Coins,
  Crown,
  Gift,
  Lock,
  RotateCcw,
  ShieldCheck,
  Target,
  Trophy,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { AgeBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { CheckboxField } from '@/components/ui/checkbox';
import { DemoBadge } from '@/components/ui/demo-badge';
import { ErrorState } from '@/components/ui/error-state';
import { CHECKBOX_FIELD_TOUCH } from '@/components/states/touch';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/sonner';
import { useSetPublicBoardsFromPromotions } from '@/lib/api/community';
import { failedQueries } from '@/lib/api/errors';
import {
  promotionsApi,
  useClaimMutation,
  usePromoSummary,
  type HubView,
} from '@/lib/api/promotions';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import {
  CASHBACK_CLAIM_TIME,
  PUBLIC_BOARDS_HELP,
  compactRemaining,
  fmt,
  isPositive,
  publicBoardsPreview,
  showPlayCta,
  windowEndLabel,
} from './format';
import {
  BlockedNotice,
  ClaimErrorNote,
  OnboardingPending,
  PROMO_ROUTES,
  ProgressBar,
  PromoPage,
  PromoSkeleton,
  RgStrip,
  TermsLink,
  TermsTextLink,
  useOnboardingPending,
  useServerNow,
} from './parts';
import type { PromoTermsSection } from './terms-anchors';
import { VIP_TERMS_HREF } from './terms-anchors';

/** A promotion banner: overline status, big title, key terms right next to the call to action, original art. */
function PromoBanner({
  id,
  overline,
  title,
  terms,
  termsSection,
  cta,
  href,
  icon,
  tone = 'brand',
  disabled,
}: {
  id: string;
  overline: React.ReactNode;
  title: string;
  terms: string;
  /** "Terms apply" opens THIS promotion's section of the terms (`'vip'` = the VIP Club's own published terms). */
  termsSection: PromoTermsSection;
  cta: string;
  href: string;
  icon: React.ReactNode;
  tone?: 'brand' | 'gold' | 'violet' | 'sky';
  disabled?: boolean;
}) {
  const block = {
    brand: 'from-green-500 to-green-950',
    gold: 'from-gold-400 to-gold-900',
    violet: 'from-violet-500 to-violet-950',
    sky: 'from-sky-500 to-sky-950',
  }[tone];
  return (
    <li id={id} className="scroll-mt-28">
      <Card
        padding="none"
        variant="raised"
        className="relative h-full min-h-[220px] overflow-hidden"
        data-testid={`offer-${id}`}
      >
        <div
          aria-hidden
          className={cn(
            'absolute inset-y-0 right-0 w-[34%] skew-x-[-8deg] bg-gradient-to-br',
            block,
          )}
        />
        <span
          aria-hidden
          className="absolute right-[7%] top-1/2 -translate-y-1/2 text-text-primary/90 [&_svg]:size-[72px] [&_svg]:stroke-[1.5]"
        >
          {icon}
        </span>
        <div className="relative flex h-full max-w-[68%] flex-col gap-3 p-5">
          <p className="flex flex-wrap items-center gap-2 text-overline uppercase text-text-brand">
            {overline}
            <DemoBadge size="s" />
          </p>
          <h3 className="text-h4">{title}</h3>
          <p className="text-caption text-text-secondary">{terms}</p>
          <div className="mt-auto flex flex-wrap items-center gap-3 pt-1">
            <Button asChild size="m" className="max-tablet:min-h-11" disabled={disabled}>
              <Link href={href}>{cta}</Link>
            </Button>
            <TermsLink
              section={termsSection}
              href={termsSection === 'vip' ? VIP_TERMS_HREF : undefined}
            />
            <AgeBadge />
          </div>
        </div>
      </Card>
    </li>
  );
}

/** PROMO-01 — the promotions hub. Guests see every offer with its terms; members also see their live status. */
export function PromotionsHubPage() {
  const auth = useAuth();
  const q = usePromoSummary();
  const member = auth.status === 'member';
  const pending = useOnboardingPending();
  const failure = failedQueries(q);
  const d = q.data;
  const name = auth.profile?.handle ?? null;
  return (
    <PromoPage
      tab="hub"
      bare
      crumb="Promotions"
      title="Promotions"
      description={
        member
          ? `Welcome back${name ? `, ${name}` : ''}. Here is what you can claim today and every offer you can join — each with its key terms up front.`
          : 'Every offer with its key terms up front. Rewards are DEMO credits with no cash value, optional, and never pre-selected. Sign in to see what you can claim.'
      }
      balances={
        member && !pending
          ? { play: d?.playBalance, bonus: d?.welcome.bonusBalance, loading: q.isPending }
          : undefined
      }
      actions={
        <Button
          asChild
          variant="secondary"
          size="m"
          className="max-tablet:min-h-11"
          leadingIcon={<Gift aria-hidden />}
        >
          <Link href={PROMO_ROUTES.daily}>Open Rewards</Link>
        </Button>
      }
    >
      {auth.status === 'loading' ? (
        <PromoSkeleton />
      ) : !member ? (
        <GuestHub />
      ) : pending ? (
        <>
          <OnboardingPending />
          <OffersGrid />
        </>
      ) : failure.failed ? (
        <ErrorState
          error={failure.error}
          onRetry={failure.retry}
          retrying={failure.retrying}
          what="your promotions"
        />
      ) : !d ? (
        <PromoSkeleton />
      ) : (
        <MemberHub data={d} />
      )}
      <RgStrip>
        Promotions never change odds or outcomes. Your limits apply to bonus play too. DEMO credits
        have no cash value. 18+ only.
      </RgStrip>
    </PromoPage>
  );
}

function GuestHub() {
  const auth = useAuth();
  return (
    <>
      <Card
        padding="m"
        className="flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between"
      >
        <div className="flex flex-col gap-1">
          <p className="text-h5">Sign in to see what you can claim</p>
          <p className="text-body-s text-text-secondary">
            Your streak, missions, rakeback and tournament rank are computed from your own settled
            DEMO bets.
          </p>
        </div>
        <Button className="max-tablet:min-h-11" onClick={() => auth.signIn()}>
          Sign in
        </Button>
      </Card>
      <OffersGrid />
    </>
  );
}

function OffersGrid({ data }: { data?: HubView }) {
  const w = data?.welcome;
  const top = MISSIONS[1]!;
  return (
    <section aria-labelledby="all-offers" className="flex flex-col gap-4" id="other-promotions">
      <div className="flex flex-col gap-1 tablet:flex-row tablet:items-end tablet:justify-between">
        <div>
          <h2 id="all-offers" className="text-h3">
            All offers
          </h2>
          <p className="text-body-s text-text-secondary">
            {data ? 'Your status is shown on each card. ' : ''}Terms apply to every offer — open
            them before you opt in.
          </p>
        </div>
        <TermsTextLink className="shrink-0">
          Compare all terms <ArrowRight aria-hidden className="size-4" />
        </TermsTextLink>
      </div>
      <ul className="grid gap-4 laptop:grid-cols-2">
        <PromoBanner
          id="welcome-offer"
          overline={
            w?.status === 'active'
              ? `Welcome offer · active · ${w.wageredPercent}% wagered`
              : w && w.status !== 'available'
                ? `Welcome offer · ${w.status}`
                : 'Welcome offer'
          }
          title={`${fmt(WELCOME_OFFER.bonus)} DEMO credits when you opt in`}
          terms={`${WELCOME_OFFER.wageringMultiple}× wagering on the bonus · ${WELCOME_OFFER.durationDays} days to complete · max opening bet ${fmt(WELCOME_OFFER.maxBet)} · opt-in, never pre-ticked`}
          termsSection="welcome"
          cta={
            w?.status === 'active'
              ? 'View bonus progress'
              : w?.status === 'available' || !w
                ? 'Read the terms & opt in'
                : 'View bonus'
          }
          href={PROMO_ROUTES.welcome}
          icon={<Gift aria-hidden />}
          tone="violet"
        />
        <PromoBanner
          id="rakeback"
          overline={
            data && isPositive(data.rakeback.claimable)
              ? `Rakeback · ${fmt(data.rakeback.claimable)} DEMO ready`
              : 'Rakeback'
          }
          title={`Get ${RAKEBACK.sharePercent}% of the house edge back on every bet`}
          terms="Accrues on every settled bet · credited to your play balance when you claim · no wagering · shown before you claim"
          termsSection="rakeback"
          cta="See rakeback"
          href={PROMO_ROUTES.rakeback}
          icon={<Target aria-hidden />}
          tone="gold"
        />
        <PromoBanner
          id="missions"
          overline={
            data ? `Weekly missions · ${data.missions.readyCount} ready` : 'Weekly missions'
          }
          title={`${top.title}, earn ${fmt(top.reward)} DEMO`}
          terms="Settled rounds only · paid in DEMO credits · progress resets Mon 00:00 UTC"
          termsSection="missions"
          cta="View missions"
          href={PROMO_ROUTES.daily}
          icon={<ClipboardCheck aria-hidden />}
          tone="sky"
        />
        <PromoBanner
          id="cashback"
          overline={
            data && isPositive(data.cashback.claimable)
              ? `Weekly cashback · ${fmt(data.cashback.claimable)} DEMO ready${data.cashback.weeks > 1 ? ` · ${data.cashback.weeks} weeks` : ''}`
              : 'Weekly cashback'
          }
          title={`${CASHBACK.percent}% of your net losses back every week`}
          terms={`Net losses Mon–Sun · claimable from Monday ${CASHBACK_CLAIM_TIME} · never expires · the calculation is shown in Rewards`}
          termsSection="cashback"
          cta="View cashback"
          href={PROMO_ROUTES.rakeback}
          icon={<RotateCcw aria-hidden />}
          tone="brand"
        />
        <PromoBanner
          id="tournament"
          overline={
            data?.tournament.rank
              ? `Weekly tournament · you are #${data.tournament.rank}`
              : 'Weekly tournament'
          }
          title={`${fmt(TOURNAMENT.prizePool)} DEMO prize pool — top ${TOURNAMENT.topPaid} paid`}
          terms={`${data ? `Ends ${windowEndLabel(data.tournament.endsAt)} · ` : 'Runs Mon 00:00 – Sun 23:59 UTC · '}1 point per 1.00 wagered on Orbit Rush`}
          termsSection="tournament"
          cta="View leaderboard"
          href={PROMO_ROUTES.tournament}
          icon={<Trophy aria-hidden />}
          tone="gold"
        />
        <PromoBanner
          id="vip"
          overline="VIP Club"
          title="Level up and earn a reward for every level you reach after the first"
          terms="Levels and their rewards are published in the VIP Club — it never changes odds, outcomes or limits"
          termsSection="vip"
          cta="View VIP Club"
          href={PROMO_ROUTES.vip}
          icon={<Crown aria-hidden />}
          tone="violet"
        />
      </ul>
    </section>
  );
}

function MemberHub({ data }: { data: HubView }) {
  const now = useServerNow(data.serverTime);
  const claim = useClaimMutation((_: void, key) => promotionsApi.claimDaily(key));
  const setPref = useSetPublicBoardsFromPromotions();
  const handle = useAuth().profile?.handle ?? null;
  const blocked = !data.eligibility.canClaim;
  const w = data.welcome;
  const t = data.tournament;
  const r = now === null ? null : { ...splitRemaining(t.endsAt, now) };
  const dailyReady = !data.daily.claimedToday;

  return (
    <>
      <BlockedNotice eligibility={data.eligibility} />
      <section
        aria-label="Your rewards at a glance"
        className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-4"
      >
        <Card padding="m" className="gap-2" data-testid="stat-ready">
          <p className="flex items-center justify-between text-body-s text-text-secondary">
            <span className="flex items-center gap-2">
              <Gift aria-hidden className="size-4 text-icon-brand" /> Ready to claim
            </span>
            <DemoBadge size="s" />
          </p>
          <p className="text-number-xl tabular-nums" data-testid="ready-total">
            {fmt(data.ready.total)} <span className="text-body-s text-text-secondary">DEMO</span>
          </p>
          <p className="text-caption text-text-tertiary">
            {data.ready.items.length === 0
              ? 'Nothing to claim right now — it accrues as you play.'
              : data.ready.items
                  .map((i) => `${i.label.split(' — ')[0]} ${fmt(i.amount)}`)
                  .join(' + ') + ' (added to your play balance)'}
          </p>
          <Button
            asChild
            size="s"
            className="self-start max-tablet:min-h-11"
            variant={data.ready.items.length ? 'primary' : 'secondary'}
          >
            <Link href={PROMO_ROUTES.daily}>Claim in Rewards</Link>
          </Button>
        </Card>
        <Card padding="m" className="gap-2" data-testid="stat-welcome">
          <p className="flex items-center justify-between text-body-s text-text-secondary">
            <span className="flex items-center gap-2">
              <Lock aria-hidden className="size-4 text-icon-muted" /> Welcome bonus
            </span>
            <DemoBadge size="s" />
          </p>
          <p
            className={cn(
              'tabular-nums',
              w.status === 'active' ? 'text-number-xl' : 'text-h3 leading-[48px]',
            )}
          >
            {w.status === 'active'
              ? fmt(w.bonusBalance)
              : w.status === 'available'
                ? 'Not claimed'
                : '0.00'}
            {w.status === 'active' && (
              <span className="text-body-s text-text-secondary"> DEMO</span>
            )}
          </p>
          {w.status === 'active' && w.wageredPercent ? (
            <>
              <ProgressBar
                percent={Number(w.wageredPercent)}
                label={`Welcome bonus wagering ${w.wageredPercent}%`}
              />
              <p className="text-caption text-text-tertiary">
                {fmt(w.wagered ?? '0')} / {fmt(w.required ?? '0')} wagered
                {w.expiresAt
                  ? ` · expires ${windowEndLabel(new Date(new Date(w.expiresAt).getTime() + 1000).toISOString()).replace(/, 23:59 UTC$/, '')}`
                  : ''}
              </p>
            </>
          ) : (
            <p className="text-caption text-text-tertiary">
              {w.status === 'available'
                ? 'Opt-in only — read the key terms first.'
                : `Welcome offer ${w.status}.`}
            </p>
          )}
        </Card>
        <Card padding="m" className="gap-2" data-testid="stat-tournament">
          <p className="flex items-center justify-between text-body-s text-text-secondary">
            <span className="flex items-center gap-2">
              <Trophy aria-hidden className="size-4 text-icon-gold" /> {t.title}
            </span>
            <DemoBadge size="s" />
          </p>
          {/* a state, not a number: display size wrapped it onto two lines and made the tile taller (runner#12) */}
          <p
            className={cn(
              'tabular-nums',
              t.rank
                ? 'text-number-xl text-text-gold'
                : 'text-h3 leading-[48px] text-text-secondary',
            )}
            data-testid="tournament-rank"
          >
            {t.rank ? `#${t.rank}` : 'Not ranked'}
          </p>
          <p className="text-caption text-text-tertiary">
            {t.rank
              ? `${formatCount(t.points)} pts · currently ${fmt(t.prizeNow)} DEMO · `
              : showPlayCta(data.eligibility)
                ? 'Play Orbit Rush to enter · '
                : ''}
            ends {windowEndLabel(t.endsAt)}
          </p>
        </Card>
        <Card padding="m" className="gap-2" data-testid="stat-streak">
          <p className="flex items-center justify-between text-body-s text-text-secondary">
            <span className="flex items-center gap-2">
              <CalendarCheck aria-hidden className="size-4 text-icon-brand" /> Daily streak
            </span>
            <DemoBadge size="s" />
          </p>
          <p className="text-number-xl tabular-nums">
            Day {data.daily.day}{' '}
            <span className="text-body-s text-text-secondary">of {DAILY_REWARD.streak.length}</span>
          </p>
          <ProgressBar
            percent={
              (data.daily.claimedToday ? data.daily.day : data.daily.day - 1) *
              (100 / DAILY_REWARD.streak.length)
            }
            label="Daily streak"
          />
          <p className="text-caption text-text-tertiary">
            {data.daily.claimedToday ? 'Claimed today · ' : 'Ready to claim · '}resets in{' '}
            {now === null ? '—' : compactRemaining(data.daily.resetsAt, now)}
          </p>
        </Card>
      </section>

      <section aria-labelledby="today" className="flex flex-col gap-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 id="today" className="text-h3">
              Today
            </h2>
            <p className="text-body-s text-text-secondary">
              Your streak resets at 00:00 UTC — claim once per UTC day. Missions count settled
              rounds only.
            </p>
          </div>
          <Link
            href={PROMO_ROUTES.daily}
            className="inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap text-label-m text-text-brand hover:underline"
          >
            All rewards <ArrowRight aria-hidden className="size-4" />
          </Link>
        </div>
        <div className="grid gap-4 laptop:grid-cols-2 laptop:gap-6">
          <Card padding="m" className="gap-4" aria-labelledby="hub-daily">
            <CardHeader>
              <div className="flex items-center gap-3">
                <span className="flex size-9 items-center justify-center rounded-md bg-brand-tint text-icon-brand">
                  <CalendarCheck aria-hidden className="size-5" />
                </span>
                <CardTitle as="h3" id="hub-daily">
                  Daily rewards
                </CardTitle>
              </div>
              <span className="rounded-full bg-brand-tint px-2.5 py-1 text-label-s text-text-brand">
                Day {data.daily.day} of {DAILY_REWARD.streak.length}
              </span>
            </CardHeader>
            <p className="text-body-s text-text-secondary">
              Claim once a day. Rewards are DEMO credits for your play balance — no wagering, no
              cash value. Missing a day restarts the streak at day 1.
            </p>
            <ol className="grid grid-cols-7 gap-1.5" aria-label="7-day streak">
              {DAILY_REWARD.streak.map((a, i) => {
                const day = i + 1;
                const claimed =
                  day < data.daily.day || (day === data.daily.day && data.daily.claimedToday);
                const today = day === data.daily.day && !data.daily.claimedToday;
                return (
                  <li
                    key={day}
                    aria-current={today ? 'step' : undefined}
                    className={cn(
                      'flex flex-col items-center gap-0.5 rounded-md border px-1 py-2 text-center',
                      today
                        ? 'border-border-brand bg-brand-tint'
                        : 'border-border-subtle bg-surface-raised',
                    )}
                  >
                    <span className="text-[11px] text-text-tertiary">Day {day}</span>
                    {claimed ? (
                      <ShieldCheck aria-hidden className="size-4 text-icon-brand" />
                    ) : today ? (
                      <Coins aria-hidden className="size-4 text-icon-brand" />
                    ) : (
                      <Lock aria-hidden className="size-4 text-icon-muted" />
                    )}
                    <span className="text-label-s tabular-nums">{a}</span>
                  </li>
                );
              })}
            </ol>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-caption text-text-tertiary">
                Resets 00:00 UTC · 7-day total {DAILY_REWARD.cycleTotal} DEMO credits ·{' '}
                <TermsLink section="daily" />
              </p>
              <Button
                size="m"
                className="max-tablet:min-h-11"
                loading={claim.isPending}
                disabled={!dailyReady || blocked || claim.isPending}
                data-testid="hub-claim-daily"
                onClick={() =>
                  claim.mutate(undefined, {
                    onSuccess: (res) =>
                      toast({
                        type: 'success',
                        title: 'Daily reward claimed',
                        description: `+${fmt(res.claim.amount)} DEMO credits added to your play balance.`,
                      }),
                  })
                }
              >
                {data.daily.claimedToday
                  ? 'Claimed today'
                  : blocked
                    ? 'Claims are paused'
                    : `Claim ${fmt(data.daily.amount)} DEMO`}
              </Button>
            </div>
            <ClaimErrorNote error={claim.error} />
          </Card>
          <Card
            padding="m"
            className={cn('gap-3', data.missions.readyCount > 0 && 'border-border-brand')}
            aria-labelledby="hub-missions"
          >
            <CardHeader>
              <div className="flex items-center gap-3">
                <span className="flex size-9 items-center justify-center rounded-md bg-brand-tint text-icon-brand">
                  <ClipboardCheck aria-hidden className="size-5" />
                </span>
                <CardTitle as="h3" id="hub-missions">
                  Weekly missions
                </CardTitle>
              </div>
              <DemoBadge size="s" />
            </CardHeader>
            <p className="text-body-s text-text-secondary">
              {data.missions.readyCount > 0
                ? `${data.missions.readyCount} mission${data.missions.readyCount === 1 ? '' : 's'} ready to claim.`
                : 'Progress counts settled rounds only. Rewards are DEMO credits for your play balance.'}
            </p>
            <ul className="flex flex-col gap-2.5" data-testid="hub-mission-list">
              {data.missions.items.map((m) => (
                <li key={m.key} className="flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-body-s">
                    <span
                      className={cn(m.status === 'claimed' && 'text-text-tertiary line-through')}
                    >
                      {m.title}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 tabular-nums text-caption',
                        m.status === 'ready' ? 'text-text-brand' : 'text-text-secondary',
                      )}
                    >
                      {m.status === 'claimed'
                        ? 'Claimed'
                        : m.status === 'ready'
                          ? `Ready · +${fmt(m.reward)}`
                          : `${m.value} / ${m.target}`}
                    </span>
                  </div>
                  <ProgressBar percent={m.percent} label={`${m.title}: ${m.percent}%`} />
                </li>
              ))}
            </ul>
            <div className="mt-auto flex justify-end">
              <Button
                asChild
                size="m"
                className="max-tablet:min-h-11"
                variant={data.missions.readyCount > 0 ? 'primary' : 'secondary'}
              >
                <Link href={PROMO_ROUTES.daily}>View missions</Link>
              </Button>
            </div>
          </Card>
        </div>
      </section>

      <section
        aria-labelledby="hub-tournament"
        className="flex flex-col gap-3 rounded-xl border border-border-gold bg-surface-default p-5 tablet:flex-row tablet:items-center tablet:justify-between"
        data-testid="hub-tournament"
      >
        <div className="flex min-w-0 items-center gap-4">
          <span className="flex size-12 items-center justify-center rounded-lg bg-gold-tint text-icon-gold">
            <Trophy aria-hidden className="size-6" />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <p className="flex items-center gap-2 text-overline uppercase text-text-gold">
              Weekly tournament{' '}
              <span className="rounded-full bg-brand-tint px-2 py-0.5 text-[10px] text-text-brand">
                Live
              </span>
            </p>
            <h2 id="hub-tournament" className="text-h4">
              {t.title} <span className="text-text-gold">{fmt(t.prizePool)} DEMO prize pool</span>{' '}
              <DemoBadge size="s" />
            </h2>
            <p className="text-body-s text-text-secondary">
              {t.rank
                ? `You: #${t.rank} · ${formatCount(t.points)} pts · `
                : 'You are not ranked yet · '}
              1 point per 1.00 wagered on Orbit Rush
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {r && (
            <div
              role="timer"
              aria-label={`Ends in ${r.days} days ${r.hours} hours ${r.minutes} minutes`}
              className="flex items-center gap-1.5"
            >
              {[
                [r.days, 'days'],
                [r.hours, 'hrs'],
                [r.minutes, 'min'],
              ].map(([v, l], i) => (
                <React.Fragment key={l as string}>
                  {i > 0 && (
                    <span aria-hidden className="text-text-tertiary">
                      :
                    </span>
                  )}
                  <span className="flex min-w-12 flex-col items-center rounded-md border border-border-default bg-bg-secondary px-2 py-1">
                    <span suppressHydrationWarning className="text-number-s tabular-nums">
                      {String(v).padStart(2, '0')}
                    </span>
                    <span className="text-[11px] text-text-tertiary">{l as string}</span>
                  </span>
                </React.Fragment>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {/* HIDDEN (not disabled) while claims are closed — break, self-exclusion, hold, region … (truth#6) */}
            {showPlayCta(data.eligibility) && (
              <Button asChild size="m" className="max-tablet:min-h-11">
                <Link href="/games/orbit-rush">Play Orbit Rush</Link>
              </Button>
            )}
            <Button asChild size="m" variant="ghost" className="max-tablet:min-h-11">
              <Link href={PROMO_ROUTES.tournament}>
                View leaderboard <ArrowRight aria-hidden />
              </Link>
            </Button>
          </div>
        </div>
      </section>

      <OffersGrid data={data} />

      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] laptop:gap-6">
        <Card padding="l" className="gap-4" aria-labelledby="balances-title">
          <CardHeader>
            <CardTitle as="h2" id="balances-title">
              Your balances, kept apart
            </CardTitle>
            <DemoBadge size="m" />
          </CardHeader>
          <div className="grid gap-3 tablet:grid-cols-2">
            <div className="flex flex-col gap-1 rounded-lg bg-surface-raised p-4">
              <span className="flex items-center gap-2 text-body-s text-text-secondary">
                <Wallet aria-hidden className="size-4 text-icon-brand" /> Play balance
              </span>
              <span className="text-number-l tabular-nums">
                {fmt(data.playBalance)}{' '}
                <span className="text-caption text-text-secondary">DEMO</span>
              </span>
              <span className="text-caption text-text-tertiary">
                Rewards are added here. DEMO credits have no cash value and cannot be withdrawn.
              </span>
            </div>
            <div className="flex flex-col gap-1 rounded-lg bg-surface-raised p-4">
              <span className="flex items-center gap-2 text-body-s text-text-secondary">
                <Lock aria-hidden className="size-4 text-icon-muted" /> Bonus balance
              </span>
              <span className="text-number-l tabular-nums">
                {fmt(w.bonusBalance)} <span className="text-caption text-text-secondary">DEMO</span>
              </span>
              <span className="text-caption text-text-tertiary">
                Locked until wagering is met. Forfeiting removes only the bonus.
              </span>
            </div>
          </div>
        </Card>
        <Card padding="l" className="gap-3" aria-labelledby="prefs-title">
          <CardTitle as="h2" id="prefs-title">
            Promotion preferences
          </CardTitle>
          <CheckboxField
            className={CHECKBOX_FIELD_TOUCH}
            label="Show me on public boards"
            description={PUBLIC_BOARDS_HELP}
            checked={data.preferences.leaderboardPublic}
            disabled={setPref.isPending}
            onCheckedChange={(v) => setPref.mutate(v === true)}
            data-testid="hub-public-display"
          />
          <p
            role="status"
            className="text-caption text-text-secondary"
            data-testid="hub-public-preview"
          >
            {publicBoardsPreview(data.preferences, handle)}
          </p>
          {setPref.isError && <ClaimErrorNote error={setPref.error} />}
          <Link
            href={`${data.preferences.managedAt}#public-boards`}
            className="inline-flex min-h-11 shrink-0 items-center gap-1 text-label-m text-text-brand hover:underline"
            data-testid="public-boards-link"
          >
            Choose masked name or @handle · Account → Notifications → Public boards{' '}
            <ArrowRight aria-hidden className="size-4" />
          </Link>
          <Link
            href="/account/notifications"
            className="inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap text-label-m text-text-brand hover:underline"
          >
            Promotional emails &amp; notifications (opt-in){' '}
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        </Card>
      </div>
    </>
  );
}

function splitRemaining(targetIso: string, nowMs: number) {
  const ms = Math.max(0, new Date(targetIso).getTime() - nowMs);
  const total = Math.floor(ms / 1000);
  return {
    days: Math.floor(total / 86_400),
    hours: Math.floor((total % 86_400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
  };
}

export { PromoSkeleton, Skeleton };
