'use client';

import { formatDateTimeUTC, formatTimeUTC } from '@gp/shared/format';
import {
  DAILY_REWARD,
  PROMO_TERMS_VERSION,
  RAKEBACK,
  WELCOME_OFFER,
  welcomeConsent,
  welcomeContribution,
  welcomeWageringRequired,
} from '@gp/shared/promotions';
import {
  CalendarClock,
  Check,
  CircleCheck,
  FileText,
  Gamepad2,
  Gift,
  Lock,
  Scale,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { CheckboxField } from '@/components/ui/checkbox';
import { CHECKBOX_FIELD_TOUCH } from '@/components/states/touch';
import { DemoBadge } from '@/components/ui/demo-badge';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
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
import { failedQueries } from '@/lib/api/errors';
import {
  promotionsApi,
  useClaimMutation,
  useWelcomeView,
  type WelcomeView,
} from '@/lib/api/promotions';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { WELCOME_BREAK_NOTE } from './break-copy';
import { fmt, isPositive, remaining, showPlayCta, welcomeStatusLabel } from './format';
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

/** The stake of the worked examples ("a 10.00 bet counts …") — the contribution itself comes from the published terms. */
const EXAMPLE_STAKE = '10.00';

/** The published key terms (guests read them too — they come from the same config the API enforces). */
function publishedTerms(): WelcomeView['terms'] {
  const required = welcomeWageringRequired();
  return {
    bonus: WELCOME_OFFER.bonus,
    wageringMultiple: WELCOME_OFFER.wageringMultiple,
    wageringRequired: required,
    durationDays: WELCOME_OFFER.durationDays,
    maxBet: WELCOME_OFFER.maxBet,
    maxBetRule: WELCOME_OFFER.maxBetRule,
    contribution: { ...WELCOME_OFFER.contributionPercent },
    consentText: welcomeConsent(),
  };
}

/** PROMO-05 — welcome offer: key terms, opt-in, bonus balance (apart from the play balance) and wagering progress. */
export function WelcomePage() {
  const auth = useAuth();
  const q = useWelcomeView();
  const member = auth.status === 'member';
  const pending = useOnboardingPending();
  const failure = failedQueries(q);
  const d = q.data;
  return (
    <PromoPage
      tab="welcome"
      title="Rewards"
      description="Your welcome offer, its full key terms and — once active — live wagering progress. The bonus is always kept apart from your play balance."
      balances={
        member && !pending
          ? { play: d?.playBalance, bonus: d?.bonusBalance, loading: q.isPending }
          : undefined
      }
    >
      {auth.status === 'loading' ? (
        <PromoSkeleton />
      ) : !member ? (
        <>
          <OfferHero terms={publishedTerms()} cta={<SignInInline />} />
          <KeyTerms terms={publishedTerms()} />
        </>
      ) : pending ? (
        <>
          <OnboardingPending />
          <OfferHero
            terms={publishedTerms()}
            cta={
              <Button asChild size="l" className="max-tablet:min-h-11">
                <Link href="/onboarding">Finish setup</Link>
              </Button>
            }
          />
          <KeyTerms terms={publishedTerms()} />
        </>
      ) : failure.failed ? (
        <ErrorState
          error={failure.error}
          onRetry={failure.retry}
          retrying={failure.retrying}
          what="your welcome offer"
        />
      ) : !d ? (
        <PromoSkeleton />
      ) : d.status === 'available' ? (
        <OfferBody data={d} />
      ) : d.status === 'active' ? (
        <ActiveBody data={d} />
      ) : (
        <ClosedBody data={d} />
      )}
      <RgStrip>
        Bonuses are optional and never pre-selected. A bonus never changes odds or outcomes. Bonus
        play counts toward your loss and time limits. DEMO credits have no cash value. 18+ only.
      </RgStrip>
    </PromoPage>
  );
}

function SignInInline() {
  const auth = useAuth();
  return (
    <Button size="l" className="max-tablet:min-h-11" onClick={() => auth.signIn()}>
      Sign in to opt in
    </Button>
  );
}

function GiftArt({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 260 260" className={className} fill="none">
      <rect x="40" y="110" width="180" height="120" rx="6" className="fill-violet-600" />
      <rect x="28" y="84" width="204" height="40" rx="6" className="fill-violet-500" />
      <rect x="116" y="84" width="28" height="146" className="fill-gold" />
      <path d="M130 84c-30-44-76-18-48 0zM130 84c30-44 76-18 48 0z" className="fill-gold" />
      <circle cx="130" cy="84" r="12" className="fill-gold-600" />
      <circle cx="30" cy="206" r="26" className="fill-gold-300" />
      <circle cx="30" cy="206" r="17" className="stroke-gold-600" strokeWidth="5" />
    </svg>
  );
}

function OfferHero({
  terms,
  cta,
  status = 'Not yet claimed',
}: {
  terms: WelcomeView['terms'];
  cta: React.ReactNode;
  status?: string;
}) {
  return (
    <section
      aria-labelledby="offer-title"
      className="relative overflow-hidden rounded-xl border border-border-default bg-surface-default"
      id="welcome-offer"
    >
      <div
        aria-hidden
        className="absolute inset-y-0 right-0 hidden w-[40%] skew-x-[-8deg] bg-gradient-to-br from-green-500 to-green-950 tablet:block"
      />
      <GiftArt className="absolute right-8 bottom-4 hidden h-[78%] tablet:block" />
      <div className="relative flex flex-col gap-5 p-6 tablet:max-w-[58%] tablet:p-10">
        <p className="flex items-center gap-2 text-overline uppercase text-text-brand">
          Welcome offer · {status}
          <DemoBadge size="s" />
        </p>
        <h2 id="offer-title" className="text-h1">
          {fmt(terms.bonus)} DEMO credits bonus when you opt in
        </h2>
        <ul className="grid gap-x-6 gap-y-2 text-body-s tablet:grid-cols-2">
          {[
            [Scale, `${terms.wageringMultiple}× wagering on the bonus`],
            [CalendarClock, `${terms.durationDays} days to complete`],
            [Gamepad2, `Max opening bet ${fmt(terms.maxBet)} while active`],
            [Wallet, 'No deposit — DEMO credits, no cash value'],
          ].map(([Icon, text]) => {
            const I = Icon as typeof Scale;
            return (
              <li key={text as string} className="flex items-center gap-2">
                <I aria-hidden className="size-4 text-icon-brand" />
                {text as string}
              </li>
            );
          })}
        </ul>
        <p className="text-body-s text-text-secondary">
          You opt in yourself — the box is never pre-ticked — and you can skip the offer and just
          play. The bonus is a locked balance shown apart from your play balance.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {cta}
          <TermsLink section="welcome" />
        </div>
      </div>
    </section>
  );
}

function KeyTerms({ terms }: { terms: WelcomeView['terms'] }) {
  const items = termsList(terms);
  return (
    <section aria-labelledby="key-terms" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 tablet:flex-row tablet:items-end tablet:justify-between">
        <div>
          <h2 id="key-terms" className="text-h3">
            Key terms
          </h2>
          <p className="text-body-s text-text-secondary">
            Everything that decides whether the bonus is released — in plain words, before you opt
            in. Terms version {PROMO_TERMS_VERSION}.
          </p>
        </div>
        <TermsTextLink section="welcome">Full bonus terms &amp; conditions</TermsTextLink>
      </div>
      <ul className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-4">
        {items.map((i) => (
          <li key={i.title}>
            <Card padding="m" className="h-full gap-3">
              <span className="flex size-10 items-center justify-center rounded-md bg-brand-tint text-icon-brand">
                {i.icon}
              </span>
              <h3 className="text-label-l">{i.title}</h3>
              <p className="text-body-s text-text-secondary">{i.body}</p>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}

function termsList(t: WelcomeView['terms']) {
  const ic = (el: React.ReactNode) => el;
  return [
    {
      icon: ic(<Gift aria-hidden className="size-5" />),
      title: `Bonus: ${fmt(t.bonus)} DEMO credits`,
      body: 'Added as a locked bonus balance next to your play balance and always shown separately. No deposit or purchase is needed.',
    },
    {
      icon: ic(<Scale aria-hidden className="size-5" />),
      title: `Wagering: ${t.wageringMultiple}× the bonus`,
      body: `${fmt(t.bonus)} DEMO bonus needs ${fmt(t.wageringRequired)} DEMO credits in settled bets before it is released to your play balance.`,
    },
    {
      icon: ic(<CalendarClock aria-hidden className="size-5" />),
      title: `Time limit: ${t.durationDays} days`,
      body: `An unfinished bonus expires at the stated UTC time. Your play balance is never affected. ${WELCOME_BREAK_NOTE}`,
    },
    {
      icon: ic(<Gamepad2 aria-hidden className="size-5" />),
      title: 'Game contribution',
      body: `Originals ${t.contribution.originals}% · table games (Pool Roulette, Twenty-One) ${t.contribution.table}% · Global Pool entries ${t.contribution.globalPool}% (they are not DEMO bets).`,
    },
    {
      icon: ic(<Lock aria-hidden className="size-5" />),
      title: `Max opening bet with a bonus: ${fmt(t.maxBet)}`,
      body: `A larger opening bet is blocked before it is placed — never voided afterwards. ${t.maxBetRule} Forfeit the bonus to lift the cap.`,
    },
    {
      icon: ic(<XCircle aria-hidden className="size-5" />),
      title: 'Forfeit or expiry',
      body: 'You can forfeit at any time. Forfeiting or letting it expire removes only the bonus — your play balance is never reduced.',
    },
    {
      icon: ic(<Wallet aria-hidden className="size-5" />),
      title: 'DEMO credits only',
      body: 'No cash value: DEMO credits cannot be bought, withdrawn or exchanged for USDT or anything else.',
    },
    {
      icon: ic(<ShieldCheck aria-hidden className="size-5" />),
      title: 'Responsible gaming · 18+',
      body: 'Set limits or take a break any time. New offers and claims pause during a break or self-exclusion.',
    },
  ];
}

function TermsDialog({
  open,
  onOpenChange,
  terms,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  terms: WelcomeView['terms'];
}) {
  const items = termsList(terms);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-hidden sm:max-w-[560px]">
        <DialogHeader>
          <p className="text-overline uppercase text-text-brand">Bonus terms</p>
          <DialogTitle>Welcome offer — key terms</DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-2">
            <DemoBadge size="s" /> Opt-in · unticked by default · terms version{' '}
            {PROMO_TERMS_VERSION}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="max-h-[60dvh] overflow-y-auto" aria-label="Welcome offer key terms">
          <ul className="flex flex-col gap-4">
            {items.map((i) => (
              <li key={i.title} className="flex gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-tint text-icon-brand">
                  {i.icon}
                </span>
                <div className="flex flex-col gap-0.5">
                  <p className="text-label-l">{i.title}</p>
                  <p className="text-body-s text-text-secondary">{i.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </DialogBody>
        <DialogFooter>
          <TermsTextLink section="welcome" className="mr-auto">
            Full bonus terms &amp; conditions
          </TermsTextLink>
          <Button className="max-tablet:min-h-11" onClick={() => onOpenChange(false)}>
            Got it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── state: offer (not yet claimed) ─────────────────────────────────────────────────────────────

function OfferBody({ data }: { data: WelcomeView }) {
  const [ticked, setTicked] = React.useState(false); // NEVER pre-ticked
  const [termsOpen, setTermsOpen] = React.useState(false);
  const optIn = useClaimMutation((_: void, key) => promotionsApi.optIn(data.termsVersion, key));
  const blocked = !data.canOptIn;
  const t = data.terms;
  return (
    <>
      <BlockedNotice eligibility={data.eligibility} />
      <OfferHero
        terms={t}
        cta={
          <>
            <Button
              asChild
              size="l"
              className="max-tablet:min-h-11"
              leadingIcon={<Gift aria-hidden />}
            >
              <a href="#opt-in">Opt in below</a>
            </Button>
            <Button
              size="l"
              variant="secondary"
              className="max-tablet:min-h-11"
              leadingIcon={<FileText aria-hidden />}
              onClick={() => setTermsOpen(true)}
            >
              Read all terms
            </Button>
          </>
        }
      />
      <KeyTerms terms={t} />
      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] laptop:gap-6">
        <Card padding="l" className="gap-4" id="opt-in" aria-labelledby="optin-title">
          <CardTitle as="h2" id="optin-title">
            How to claim
          </CardTitle>
          <ol className="flex flex-col gap-3">
            {[
              [
                'Read the key terms',
                'Wagering, time limit, max opening bet and how the bonus is released are listed above and in the full terms.',
              ],
              [
                'Tick the box yourself',
                'It is never pre-ticked. Leave it empty to play without a bonus.',
              ],
              [
                'The bonus appears as a locked balance',
                'Shown next to your play balance with a live wagering bar and the expiry time.',
              ],
            ].map(([a, b], i) => (
              <li key={a} className="flex gap-3">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-tint text-label-m text-text-brand">
                  {i + 1}
                </span>
                <div className="flex flex-col gap-0.5">
                  <p className="text-label-l">{a}</p>
                  <p className="text-body-s text-text-secondary">{b}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="flex flex-col gap-3 rounded-lg bg-surface-raised p-4">
            <CheckboxField
              className={CHECKBOX_FIELD_TOUCH}
              label={t.consentText}
              description={`Unticked by default · terms version ${data.termsVersion}. You can play without a bonus.`}
              checked={ticked}
              onCheckedChange={(v) => setTicked(v === true)}
              disabled={blocked}
              data-testid="welcome-consent"
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                size="l"
                className="max-tablet:min-h-11"
                loading={optIn.isPending}
                disabled={!ticked || blocked || optIn.isPending}
                leadingIcon={<CircleCheck aria-hidden />}
                data-testid="welcome-opt-in"
                onClick={() =>
                  optIn.mutate(undefined, {
                    onSuccess: () =>
                      toast({
                        type: 'success',
                        title: 'Welcome bonus active',
                        description: `${fmt(t.bonus)} DEMO bonus credits added as a locked bonus balance. Your play balance did not change.`,
                      }),
                  })
                }
              >
                {blocked ? 'Opt-in is paused' : 'Opt in and claim the bonus'}
              </Button>
              <TermsLink section="welcome" />
            </div>
            <ClaimErrorNote error={optIn.error} />
          </div>
        </Card>
        <Card padding="l" className="gap-3" aria-labelledby="example-title">
          <CardHeader>
            <CardTitle as="h2" id="example-title">
              Worked example
            </CardTitle>
            <DemoBadge size="s" />
          </CardHeader>
          <dl className="flex flex-col gap-2.5 text-body-s">
            {[
              ['Bonus (locked)', `${fmt(t.bonus)} DEMO`],
              ['Your play balance', 'unchanged'],
              [
                'Wagering needed',
                `${t.wageringMultiple} × ${fmt(t.bonus)} = ${fmt(t.wageringRequired)} DEMO`,
              ],
              [
                `On Twenty-One (${t.contribution.table}%)`,
                `${fmt(EXAMPLE_STAKE)} bet counts ${fmt(welcomeContribution('twenty-one', EXAMPLE_STAKE))}`,
              ],
              [
                `On Originals (${t.contribution.originals}%)`,
                `${fmt(EXAMPLE_STAKE)} bet counts ${fmt(welcomeContribution('orbit-rush', EXAMPLE_STAKE))}`,
              ],
              ['Max opening bet while active', `${fmt(t.maxBet)} DEMO`],
              ['Deadline', `${t.durationDays} days after opting in`],
            ].map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3">
                <dt className="text-text-secondary">{k}</dt>
                <dd className="text-right tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <Alert type="warning">
            You can lose DEMO credits you bet from your play balance. A bonus never changes odds or
            outcomes.
          </Alert>
        </Card>
      </div>
      <TermsDialog open={termsOpen} onOpenChange={setTermsOpen} terms={t} />
    </>
  );
}

// ── state: active ──────────────────────────────────────────────────────────────────────────────

function ActiveBody({ data }: { data: WelcomeView }) {
  const [termsOpen, setTermsOpen] = React.useState(false);
  const [forfeitOpen, setForfeitOpen] = React.useState(false);
  const now = useServerNow(data.serverTime);
  const w = data.wagering!;
  const g = data.grant!;
  const r = now === null ? null : remaining(g.expiresAt, now);
  const pct = Number(w.percent);
  const forfeit = useClaimMutation((_: void, key) => promotionsApi.forfeit(key));
  return (
    <>
      <BlockedNotice eligibility={data.eligibility} />
      {w.releasePaused && (
        <Alert
          type="info"
          title="Wagering is complete — the release is paused"
          data-testid="release-paused"
        >
          Your bonus is released to your play balance as soon as your account can receive it again:
          when a break or self-exclusion ends, a restriction or gaming hold is lifted, or you are in
          a permitted region. Nothing is claimed until then.
        </Alert>
      )}
      {w.releasePending && !w.releasePaused && (
        <Alert
          type="info"
          title="Wagering is complete — your bonus is being released"
          data-testid="release-pending"
        >
          The {fmt(g.bonusAmount)} DEMO bonus moves to your play balance within about a minute (a
          background job does it; reading this page never changes anything).
        </Alert>
      )}
      <Card
        padding="l"
        className="gap-5 border-border-brand"
        aria-labelledby="active-title"
        data-testid="welcome-active"
      >
        <CardHeader>
          <div className="flex items-center gap-4">
            <span className="flex size-12 items-center justify-center rounded-lg bg-brand-tint text-icon-brand">
              <Gift aria-hidden className="size-6" />
            </span>
            <div className="flex flex-col gap-1">
              <p className="flex items-center gap-2 text-overline uppercase text-text-brand">
                Welcome bonus · {welcomeStatusLabel(data.status)}
                <span className="rounded-full bg-status-info-tint px-2 py-0.5 text-[10px] normal-case text-text-info">
                  Wagering in progress
                </span>
              </p>
              <h2 id="active-title" className="text-h3">
                Wagering{' '}
                <span className="tabular-nums" data-testid="wagered">
                  {fmt(w.wagered)}
                </span>{' '}
                of {fmt(w.required)} DEMO credits
              </h2>
            </div>
          </div>
          <DemoBadge size="s" />
        </CardHeader>
        <div className="flex flex-col gap-2">
          <ProgressBar percent={pct} label={`Wagering ${w.percent}% complete`} />
          <div className="flex flex-wrap items-center justify-between gap-2 text-body-s">
            <span>
              {w.percent}% complete · {data.terms.wageringMultiple}× of {fmt(g.bonusAmount)} DEMO
              bonus
            </span>
            <span className="tabular-nums text-text-brand">{fmt(w.remaining)} DEMO to go</span>
          </div>
        </div>
        <div className="grid gap-4 tablet:grid-cols-3">
          <div className="flex flex-col gap-1 rounded-lg bg-surface-raised p-4">
            <span className="flex items-center gap-2 text-body-s text-text-secondary">
              <CircleCheck aria-hidden className="size-4 text-icon-brand" /> Play balance
            </span>
            <span className="text-number-l tabular-nums">
              {fmt(data.playBalance)} <span className="text-caption text-text-secondary">DEMO</span>
            </span>
            <span className="text-caption text-text-tertiary">
              Every bet is placed from this balance. The locked bonus is never spent — it is
              released here when wagering is complete.
            </span>
          </div>
          <div className="flex flex-col gap-1 rounded-lg bg-surface-raised p-4">
            <span className="flex items-center gap-2 text-body-s text-text-secondary">
              <Lock aria-hidden className="size-4 text-icon-muted" /> Bonus balance
            </span>
            <span className="text-number-l tabular-nums" data-testid="bonus-balance">
              {fmt(data.bonusBalance)}{' '}
              <span className="text-caption text-text-secondary">DEMO</span>
            </span>
            <span className="text-caption text-text-tertiary">
              Locked until wagering is met — released to your play balance then.
            </span>
          </div>
          <div className="flex flex-col gap-2 rounded-lg bg-surface-raised p-4">
            <span className="flex items-center gap-2 text-body-s text-text-secondary">
              <CalendarClock aria-hidden className="size-4 text-icon-muted" /> Bonus expires in
            </span>
            <div
              role="timer"
              aria-label={
                r
                  ? `Expires in ${r.days} days ${r.hours} hours ${r.minutes} minutes`
                  : 'Expiry countdown'
              }
              className="flex items-center gap-1.5"
              data-testid="bonus-countdown"
            >
              {[
                [r?.days, 'days'],
                [r?.hours, 'hrs'],
                [r?.minutes, 'min'],
              ].map(([v, l], i) => (
                <React.Fragment key={l as string}>
                  {i > 0 && (
                    <span aria-hidden className="text-text-tertiary">
                      :
                    </span>
                  )}
                  <span className="flex min-w-12 flex-col items-center rounded-md border border-border-default bg-bg-secondary px-2 py-1">
                    <span suppressHydrationWarning className="text-number-s tabular-nums">
                      {v === undefined ? '--' : String(v).padStart(2, '0')}
                    </span>
                    <span className="text-[11px] text-text-tertiary">{l as string}</span>
                  </span>
                </React.Fragment>
              ))}
            </div>
            <span className="text-caption text-text-tertiary">
              {formatDateTimeUTC(g.expiresAt)}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* HIDDEN (not disabled) while claims are closed: a break, self-exclusion, hold, region … (truth#6). */}
          {showPlayCta(data.eligibility) && (
            <Button
              asChild
              size="l"
              className="max-tablet:min-h-11"
              leadingIcon={<Gamepad2 aria-hidden />}
            >
              <Link href="/games">Play Originals</Link>
            </Button>
          )}
          <Button
            size="l"
            variant="secondary"
            className="max-tablet:min-h-11"
            leadingIcon={<FileText aria-hidden />}
            onClick={() => setTermsOpen(true)}
          >
            Bonus terms
          </Button>
          <Button
            size="l"
            variant="ghost"
            className="max-tablet:min-h-11"
            leadingIcon={<XCircle aria-hidden />}
            onClick={() => setForfeitOpen(true)}
            data-testid="forfeit-open"
          >
            Forfeit bonus
          </Button>
          <p className="text-caption text-text-tertiary tablet:ml-auto" data-testid="max-bet-rule">
            Max opening bet while active: {fmt(g.maxBet)} DEMO — a larger opening bet is blocked
            before it is placed, never voided. {data.terms.maxBetRule}
          </p>
        </div>
      </Card>

      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] laptop:gap-6">
        <ActivityCard data={data} />
        <ContributionCard data={data} />
      </div>
      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] laptop:gap-6">
        <Card padding="l" className="gap-3" aria-labelledby="out-title">
          <CardTitle as="h2" id="out-title">
            Want out before wagering is done?
          </CardTitle>
          <p className="text-body-s text-text-secondary">
            You can forfeit the bonus at any time. Forfeiting removes only the locked{' '}
            {fmt(g.bonusAmount)} DEMO bonus — your play balance ({fmt(data.playBalance)} DEMO) is
            never reduced, the {fmt(g.maxBet)} max opening bet cap is lifted, and the offer cannot
            be taken again. DEMO credits have no cash value and cannot be withdrawn either way.
          </p>
          <div>
            <Button
              className="max-tablet:min-h-11"
              variant="secondary"
              size="m"
              leadingIcon={<XCircle aria-hidden />}
              onClick={() => setForfeitOpen(true)}
            >
              Forfeit bonus
            </Button>
          </div>
        </Card>
        <TimelineCard data={data} />
      </div>
      <TermsDialog open={termsOpen} onOpenChange={setTermsOpen} terms={data.terms} />
      <Dialog open={forfeitOpen} onOpenChange={setForfeitOpen}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>Forfeit the welcome bonus?</DialogTitle>
            <DialogDescription>
              You lose the locked {fmt(g.bonusAmount)} DEMO bonus credits and the {fmt(w.wagered)}{' '}
              DEMO of wagering you built. Your play balance is not changed. This cannot be undone
              and the offer cannot be taken again.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <ClaimErrorNote error={forfeit.error} />
          </DialogBody>
          <DialogFooter>
            <Button className="max-tablet:min-h-11" variant="secondary" onClick={() => setForfeitOpen(false)}>
              Keep the bonus
            </Button>
            <Button
              className="max-tablet:min-h-11"
              variant="danger"
              loading={forfeit.isPending}
              data-testid="forfeit-confirm"
              onClick={() =>
                forfeit.mutate(undefined, {
                  onSuccess: () => {
                    setForfeitOpen(false);
                    toast({
                      type: 'success',
                      title: 'Bonus forfeited',
                      description: 'Only the bonus was removed. Your play balance did not change.',
                    });
                  },
                })
              }
            >
              Forfeit bonus
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ActivityCard({ data }: { data: WelcomeView }) {
  const rows = data.activity;
  return (
    <Card padding="none" className="overflow-hidden" aria-labelledby="activity-title">
      <CardHeader className="p-5 pb-3">
        <CardTitle as="h2" id="activity-title">
          Wagering activity
        </CardTitle>
        <DemoBadge size="m" />
      </CardHeader>
      {rows.length === 0 ? (
        <EmptyState
          title="No settled bets yet"
          description="Only bets placed after you opted in, and only once they settle, count toward wagering."
          actions={
            <Button className="max-tablet:min-h-11" asChild size="m">
              <Link href="/games">Browse games</Link>
            </Button>
          }
        />
      ) : (
        <TableContainer className="rounded-none border-x-0 border-b-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time (UTC)</TableHead>
                <TableHead>Game</TableHead>
                <TableHead className="text-right">Bet</TableHead>
                <TableHead className="text-right">Counts</TableHead>
                <TableHead className="text-right">Toward wagering</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((a, i) => (
                <TableRow key={`${a.at}-${i}`}>
                  <TableCell className="whitespace-nowrap text-text-secondary">
                    {formatTimeUTC(a.at).replace(' UTC', '')}
                  </TableCell>
                  <TableCell>{a.game}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(a.stake)}</TableCell>
                  <TableCell className="text-right tabular-nums">{a.countsPercent}%</TableCell>
                  <TableCell
                    className={cn(
                      'text-right tabular-nums',
                      isPositive(a.toward) && 'text-text-success',
                    )}
                  >
                    {isPositive(a.toward) ? `+${fmt(a.toward)}` : '0.00'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <p className="p-5 pt-3 text-caption text-text-tertiary">
        Latest {rows.length} of {data.wagering?.settledBets ?? 0} settled bets since the bonus was
        credited ({data.grant ? formatDateTimeUTC(data.grant.creditedAt) : '—'}). Only settled bets
        count.
      </p>
    </Card>
  );
}

function ContributionCard({ data }: { data: WelcomeView }) {
  const c = data.terms.contribution;
  return (
    <Card padding="l" className="gap-4" aria-labelledby="contrib-title">
      <CardTitle as="h2" id="contrib-title">
        Game contribution
      </CardTitle>
      {[
        ['Originals', c.originals],
        ['Table games', c.table],
        ['Global Pool entries', c.globalPool],
      ].map(([label, pct]) => (
        <div key={label as string} className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between text-body-s">
            <span>{label as string}</span>
            <span className="tabular-nums">{pct as number}%</span>
          </div>
          <ProgressBar
            percent={pct as number}
            label={`${label as string} counts ${pct as number}%`}
          />
        </div>
      ))}
      <p className="text-caption text-text-tertiary">
        Example: a {fmt(EXAMPLE_STAKE)} DEMO hand of Twenty-One counts{' '}
        {fmt(welcomeContribution('twenty-one', EXAMPLE_STAKE))} toward wagering;{' '}
        {fmt(EXAMPLE_STAKE)} on Orbit Rush counts{' '}
        {fmt(welcomeContribution('orbit-rush', EXAMPLE_STAKE))}. Global Pool entries are not DEMO
        bets.
      </p>
    </Card>
  );
}

function TimelineCard({ data }: { data: WelcomeView }) {
  return (
    <Card padding="l" className="gap-4" aria-labelledby="timeline-title">
      <CardHeader>
        <CardTitle as="h2" id="timeline-title">
          Bonus timeline
        </CardTitle>
        <DemoBadge size="s" />
      </CardHeader>
      <ol className="flex flex-col gap-4">
        {data.timeline.map((e, i) => (
          <li key={`${e.label}-${i}`} className="flex gap-3">
            {e.tone === 'done' ? (
              <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-icon-brand" />
            ) : e.tone === 'live' ? (
              <Check aria-hidden className="mt-0.5 size-5 shrink-0 text-icon-brand" />
            ) : (
              <CalendarClock aria-hidden className="mt-0.5 size-5 shrink-0 text-icon-muted" />
            )}
            <div className="flex flex-col gap-0.5">
              <p className="text-label-l">{e.label}</p>
              <p className="text-caption text-text-tertiary">
                {formatDateTimeUTC(e.at)}
                {e.note ? ` · ${e.note}` : ''}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}

// ── state: completed / forfeited / expired ──────────────────────────────────────────────────────

function ClosedBody({ data }: { data: WelcomeView }) {
  const g = data.grant!;
  const w = data.wagering;
  const completed = data.status === 'completed';
  return (
    <>
      <Card
        padding="l"
        className={cn('gap-4', completed && 'border-border-brand')}
        aria-labelledby="closed-title"
        data-testid="welcome-closed"
      >
        <CardHeader>
          <div className="flex items-center gap-4">
            <span
              className={cn(
                'flex size-12 items-center justify-center rounded-lg',
                completed ? 'bg-brand text-text-on-primary' : 'bg-surface-raised text-icon-muted',
              )}
            >
              {completed ? (
                <Check aria-hidden className="size-6" />
              ) : (
                <XCircle aria-hidden className="size-6" />
              )}
            </span>
            <div className="flex flex-col gap-1">
              <p className="text-overline uppercase text-text-brand">
                Welcome bonus · {welcomeStatusLabel(data.status)}
              </p>
              <h2 id="closed-title" className="text-h3">
                {completed
                  ? `Wagering complete — ${fmt(g.releasedAmount)} DEMO credits moved to your play balance`
                  : data.status === 'forfeited'
                    ? `Bonus forfeited — ${fmt(g.bonusAmount)} DEMO bonus credits removed`
                    : `Bonus expired — ${fmt(g.bonusAmount)} DEMO bonus credits removed`}
              </h2>
            </div>
          </div>
          <DemoBadge size="s" />
        </CardHeader>
        {w && <ProgressBar percent={Number(w.percent)} label={`Wagering ${w.percent}% complete`} />}
        <p className="text-body-s text-text-secondary">
          {w ? `${fmt(w.wagered)} / ${fmt(w.required)} DEMO credits wagered · ${w.percent}%. ` : ''}
          {completed
            ? 'No further conditions apply to the released credits. Any new bonus is opt-in and shows its own terms before you accept.'
            : 'Only the bonus was removed — your play balance was not changed. The welcome offer can be taken once per player.'}
        </p>
      </Card>
      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] laptop:gap-6">
        <Card padding="l" className="gap-3" aria-labelledby="bal-title">
          <CardHeader>
            <CardTitle as="h2" id="bal-title">
              Your balances now
            </CardTitle>
            <DemoBadge size="s" />
          </CardHeader>
          <div className="grid gap-3 tablet:grid-cols-2">
            <div className="flex flex-col gap-1 rounded-lg bg-surface-raised p-4">
              <span className="text-body-s text-text-secondary">Play balance</span>
              <span className="text-number-l tabular-nums">
                {fmt(data.playBalance)}{' '}
                <span className="text-caption text-text-secondary">DEMO</span>
              </span>
              {completed && (
                <span className="text-caption text-text-success">
                  +{fmt(g.releasedAmount)} released
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1 rounded-lg bg-surface-raised p-4">
              <span className="text-body-s text-text-secondary">Bonus balance</span>
              <span className="text-number-l tabular-nums">
                0.00 <span className="text-caption text-text-secondary">DEMO</span>
              </span>
              <span className="text-caption text-text-tertiary">
                No active bonus. Nothing is locked.
              </span>
            </div>
          </div>
        </Card>
        <TimelineCard data={data} />
      </div>
      <section aria-labelledby="keep-going" className="flex flex-col gap-4">
        <h2 id="keep-going" className="text-h4">
          Keep it going — on your terms
        </h2>
        <p className="-mt-2 text-body-s text-text-secondary">
          Other rewards you can use today. Each has its own key terms; none are required to play.
        </p>
        <ul className="grid gap-4 tablet:grid-cols-2">
          {[
            [
              'Daily rewards',
              `Claim up to ${fmt(DAILY_REWARD.streak[DAILY_REWARD.streak.length - 1]!)} DEMO credits every day — a ${DAILY_REWARD.streak.length}-day streak.`,
              PROMO_ROUTES.daily,
              'Open calendar',
              'daily',
            ],
            [
              'Rakeback',
              `${RAKEBACK.sharePercent}% of the house edge accrues on every settled bet — credited when you claim, any time.`,
              PROMO_ROUTES.rakeback,
              'See rakeback',
              'rakeback',
            ],
          ].map(([t, b, href, cta, section]) => (
            <li key={t}>
              <Card padding="m" className="h-full gap-2">
                <h3 className="text-label-l">{t}</h3>
                <p className="text-body-s text-text-secondary">{b}</p>
                <div className="mt-auto flex items-center gap-3 pt-2">
                  <Button asChild size="m" className="max-tablet:min-h-11">
                    <Link href={href!}>{cta}</Link>
                  </Button>
                  <TermsLink section={section as PromoTermsSection} />
                </div>
              </Card>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
