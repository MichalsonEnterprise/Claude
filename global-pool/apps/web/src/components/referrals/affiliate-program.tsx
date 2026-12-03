'use client';

import {
  ArrowRight,
  Ban,
  Calendar,
  CircleCheck,
  CircleX,
  FileText,
  IdCard,
  Lock,
  Megaphone,
  Info,
  Receipt,
  Scale,
  Shield,
  ShieldCheck,
  Ticket,
  UserX,
  Users,
  Wallet,
  Activity,
  Undo2,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Demo, IconTile } from '@/components/account/primitives';
import { AFFILIATE_TERMS_HREF } from '@/components/promotions/terms-anchors';
import { AgeBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import {
  CALCULATOR,
  PAYOUT_EXECUTION_DISABLED,
  REFERRAL_PROGRAM,
  REFERRAL_TERMS_VERSION,
  estimateCommission,
  parseCountInput,
} from '@gp/shared/referrals';
import { CANCELLED_NO_COMMISSION } from '@/lib/copy/rounds';
import { cn } from '@/lib/utils';

import { PAYOUT_KYC, fmt, fmtInt } from './format';
import { REFERRAL_ROUTES } from './parts';

/**
 * PUB-11 — Affiliate Program (public). Plain, truthful terms: the rate and the calculator come from the same published
 * config the API enforces (`@gp/shared/referrals`). Commission is DEMO credits; payout execution is disabled in this build.
 */
export function AffiliateProgramPage() {
  return (
    <div className="flex flex-col gap-12 tablet:gap-16" data-testid="affiliate-page">
      <Hero />
      <CommissionModel />
      <Calculator />
      <Payouts />
      <Terms />
      <ApplyBand />
      <p className="flex flex-wrap items-center gap-3 border-t border-border-subtle pt-4 text-caption text-text-tertiary">
        <AgeBadge />
        <span className="min-w-0 flex-1">
          GLOBAL POOL runs as a DEMO / testnet build: DEMO credits have no cash value, no payout is
          executed and no real-money activity is possible. Referral programme terms version{' '}
          {REFERRAL_TERMS_VERSION}. 18+ only; players can lose their stake.
        </span>
        <Button className="max-tablet:min-h-11" asChild variant="ghost" size="s">
          <Link href="/responsible-gaming">Responsible gaming</Link>
        </Button>
      </p>
    </div>
  );
}

function SectionHead({
  overline,
  title,
  body,
  aside,
}: {
  overline: string;
  title: string;
  body?: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-2 tablet:flex-row tablet:items-end tablet:justify-between">
      <div className="flex max-w-[720px] flex-col gap-2">
        <p className="flex items-center gap-2 text-overline uppercase text-text-brand">
          {overline} <Demo size="s" />
        </p>
        <h2 className="text-h3 text-text-primary tablet:text-h2">{title}</h2>
        {body && <p className="text-body-m text-text-secondary">{body}</p>}
      </div>
      {aside}
    </header>
  );
}

// ── hero ───────────────────────────────────────────────────────────────────────────────────────

function Hero() {
  const e = estimateCommission(CALCULATOR.defaults);
  return (
    <section
      aria-labelledby="aff-hero"
      className="relative overflow-hidden rounded-xl border border-border-subtle bg-surface-default"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 hidden w-[46%] overflow-hidden laptop:block"
      >
        <div className="absolute -top-40 left-[40px] h-[900px] w-[560px] -rotate-[14deg] bg-brand-tint" />
        <div className="absolute -top-40 left-[0px] h-[900px] w-16 -rotate-[14deg] bg-brand" />
      </div>
      <div className="relative z-10 grid gap-8 p-5 tablet:p-10 laptop:grid-cols-[minmax(0,1fr)_420px] laptop:gap-12 laptop:p-12">
        <div className="flex flex-col gap-5">
          <p className="flex items-center gap-2 text-overline uppercase text-text-brand">
            <Users aria-hidden className="size-4" />
            Affiliate program · referrals
          </p>
          <h1
            id="aff-hero"
            className="text-h2 text-text-primary tablet:text-h1 laptop:max-w-[560px]"
          >
            Earn {REFERRAL_PROGRAM.ratePercent}% of the platform fees your players pay
          </h1>
          <p className="text-body-m text-text-secondary tablet:text-body-l laptop:max-w-[560px]">
            Share your link. When players you refer buy Global Pool entries, you earn{' '}
            {REFERRAL_PROGRAM.ratePercent}% of the {REFERRAL_PROGRAM.platformFeePerEntry} platform
            fee on every qualifying entry for {REFERRAL_PROGRAM.earningMonths} months — credited as
            DEMO credits in this build.
          </p>
          <p className="inline-flex w-fit max-w-full items-center gap-2 rounded-full bg-brand-tint-subtle py-1.5 pl-2.5 pr-3 text-body-s-strong text-text-primary">
            <ShieldCheck aria-hidden className="size-4 shrink-0 text-icon-brand" />
            Never a share of player losses, deposits or stakes.
          </p>
          <div className="flex flex-col gap-3 tablet:flex-row tablet:items-center">
            <Button asChild size="l">
              <Link href={REFERRAL_ROUTES.overview} data-testid="aff-cta-primary">
                Get your referral link
              </Link>
            </Button>
            <Button asChild variant="ghost" size="l" trailingIcon={<ArrowRight aria-hidden />}>
              <a href="#partner-terms">Read the terms</a>
            </Button>
          </div>
          <p className="flex flex-wrap items-center gap-2 text-caption text-text-tertiary">
            You must be 18+ and in a permitted jurisdiction ·{' '}
            <a
              href={AFFILIATE_TERMS_HREF}
              className="text-text-brand underline-offset-2 hover:underline max-tablet:inline-flex max-tablet:min-h-11 max-tablet:items-center"
            >
              Terms apply
            </a>{' '}
            <AgeBadge />{' '}
            <Demo size="s" />
          </p>
        </div>
        <Card
          variant="raised"
          className="gap-4 shadow-elevation-3 laptop:self-center"
          data-testid="aff-preview"
        >
          <div className="flex items-center gap-2">
            <p className="text-label-l text-text-primary">Example dashboard</p>
            <Demo size="xs" />
            <span className="ml-auto text-caption text-text-tertiary">Not a real account</span>
          </div>
          <div className="flex items-center gap-2 rounded-md bg-surface-default px-3 py-2.5">
            <span className="min-w-0 flex-1 truncate font-mono text-mono-s text-text-primary">
              globalpool.example/r/YOURCODE
            </span>
          </div>
          <dl className="grid grid-cols-2 gap-2.5">
            {[
              ['Referred players', fmtInt(e.players), 'text-text-primary'],
              ['Qualifying entries', fmtInt(e.entries), 'text-text-primary'],
              ['Platform fees paid', `${e.fees}`, 'text-text-primary'],
              [
                `Your commission · ${REFERRAL_PROGRAM.ratePercent}%`,
                e.commission,
                'text-text-brand',
              ],
            ].map(([k, v, c]) => (
              <div key={k} className="flex flex-col gap-1 rounded-md bg-surface-default p-3">
                <dt className="text-caption text-text-tertiary">{k}</dt>
                <dd className={cn('text-number-m tabular-nums', c)}>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="flex items-center gap-2 text-caption text-text-secondary">
            <Calendar aria-hidden className="size-4 text-icon-muted" />
            Per month, DEMO credits — the calculator below shows the working.
          </p>
        </Card>
      </div>
    </section>
  );
}

// ── commission model ───────────────────────────────────────────────────────────────────────────

function CommissionModel() {
  const flow = [
    {
      k: 'PLAYER PAYS',
      v: '10.05',
      sub: 'for one entry: 10.00 entry price + 0.05 platform fee',
      tone: 'bg-surface-raised',
      c: 'text-text-primary',
    },
    {
      k: 'PRIZE POOL',
      v: '10.00',
      sub: '100% of the entry price goes to the prize pool',
      tone: 'bg-gold-tint',
      c: 'text-text-gold',
    },
    {
      k: 'PLATFORM FEE',
      v: REFERRAL_PROGRAM.platformFeePerEntry,
      sub: 'pays for verifiable draws, settlement and operations',
      tone: 'bg-surface-raised',
      c: 'text-text-primary',
    },
    {
      k: 'YOUR COMMISSION',
      v: REFERRAL_PROGRAM.commissionPerEntry,
      sub: `${REFERRAL_PROGRAM.ratePercent}% of the fee · GLOBAL POOL keeps 0.04`,
      tone: 'bg-brand-tint',
      c: 'text-text-brand',
    },
  ];
  const rules: { title: string; icon: typeof CircleCheck; good: boolean; items: string[] }[] = [
    {
      title: 'You earn on',
      icon: CircleCheck,
      good: true,
      items: [
        `The ${REFERRAL_PROGRAM.platformFeePerEntry} platform fee on qualifying Global Pool entries`,
        `Players who sign up with your code, for ${REFERRAL_PROGRAM.earningMonths} months from their sign-up`,
        'Entries in rounds that close, draw and settle',
      ],
    },
    {
      title: 'You never earn on',
      icon: CircleX,
      good: false,
      items: [
        'Player losses, net revenue or the house edge',
        'Deposits, withdrawals or network fees',
        'Refunds, cancelled rounds, or anything before the player’s KYC',
      ],
    },
    {
      title: 'Your players always get',
      icon: Users,
      good: true,
      items: [
        'The same odds, fees and limits as everyone else',
        'A visible “invited by” line, with the code attached once at sign-up',
        'Limits, reality checks and self-exclusion from day one',
      ],
    },
  ];
  return (
    <section aria-labelledby="aff-model" className="flex flex-col gap-6">
      <SectionHead
        overline="How commission works"
        title="One rate, on one transparent fee"
        body="Every Global Pool entry costs 10.00 plus a 0.05 platform fee shown as its own line. The full entry price goes to the prize pool — you earn a share of the fee only."
      />
      <h3 id="aff-model" className="sr-only">
        Per-entry breakdown
      </h3>
      <Card className="gap-4" padding="l">
        <ol className="grid gap-3 tablet:grid-cols-2 laptop:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] laptop:items-stretch">
          {flow.map((f, i) => (
            <React.Fragment key={f.k}>
              <li className={cn('flex flex-col gap-1.5 rounded-lg p-5', f.tone)}>
                <span className="text-overline uppercase text-text-tertiary">{f.k}</span>
                <span className={cn('text-number-l tabular-nums', f.c)}>{f.v}</span>
                <span className="text-caption text-text-secondary">{f.sub}</span>
              </li>
              {i < flow.length - 1 && (
                <li aria-hidden className="hidden items-center justify-center laptop:flex">
                  <ArrowRight className="size-5 text-icon-muted" />
                </li>
              )}
            </React.Fragment>
          ))}
        </ol>
        <p className="flex gap-2 text-caption text-text-tertiary">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
          Entries are paid from the platform balance, so there is no network fee on entries. In this
          DEMO build commission is credited as DEMO credits.
        </p>
      </Card>
      <div className="grid gap-4 laptop:grid-cols-3">
        {rules.map((r) => (
          <Card key={r.title} className="gap-3.5">
            <h3 className="flex items-center gap-2.5 text-h5 text-text-primary">
              <r.icon
                aria-hidden
                className={cn('size-5', r.good ? 'text-icon-brand' : 'text-text-danger')}
              />
              {r.title}
            </h3>
            <ul className="flex flex-col gap-2.5">
              {r.items.map((t) => (
                <li key={t} className="flex gap-2 text-body-s text-text-secondary">
                  {r.good ? (
                    <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" />
                  ) : (
                    <CircleX aria-hidden className="mt-0.5 size-4 shrink-0 text-text-danger" />
                  )}
                  {t}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </section>
  );
}

// ── calculator ─────────────────────────────────────────────────────────────────────────────────

function Calculator() {
  const [players, setPlayers] = React.useState(String(CALCULATOR.defaults.players));
  const [entries, setEntries] = React.useState(String(CALCULATOR.defaults.entriesPerPlayer));
  const p = parseCountInput(players, 0);
  const n = parseCountInput(entries, 0);
  const e = estimateCommission({ players: p, entriesPerPlayer: n });
  const capped = p > CALCULATOR.max.players || n > CALCULATOR.max.entriesPerPlayer;
  const working: [string, string][] = [
    [
      `${fmtInt(e.players)} players × ${fmtInt(e.entriesPerPlayer)} entries`,
      `${fmtInt(e.entries)} entries`,
    ],
    [`${fmtInt(e.entries)} × ${REFERRAL_PROGRAM.platformFeePerEntry} platform fee`, fmt(e.fees)],
    [`${fmt(e.fees)} × ${REFERRAL_PROGRAM.ratePercent}% commission`, fmt(e.commission)],
    [`${REFERRAL_PROGRAM.earningMonths} months at this pace`, `≈ ${fmt(e.yearly)}`],
  ];
  return (
    <section aria-labelledby="aff-calc" className="flex flex-col gap-6">
      <SectionHead
        overline="Commission calculator"
        title="Estimate your monthly commission"
        body="Change the inputs to see exactly how commission is worked out. It is an illustration, not a forecast or a promise of income."
      />
      <h3 id="aff-calc" className="sr-only">
        Calculator
      </h3>
      <Card
        padding="none"
        className="overflow-hidden laptop:grid laptop:grid-cols-[minmax(0,1fr)_440px]"
        data-testid="aff-calculator"
      >
        <div className="flex flex-col gap-5 p-5 tablet:p-8">
          <h4 className="text-h5 text-text-primary">Your numbers</h4>
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Try a scenario"
          >
            <span className="text-label-m text-text-secondary">Try a scenario</span>
            {CALCULATOR.scenarios.map((s) => {
              const active = p === s.players && n === s.entriesPerPlayer;
              return (
                <button
                  key={s.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setPlayers(String(s.players));
                    setEntries(String(s.entriesPerPlayer));
                  }}
                  className={cn(
                    'inline-flex min-h-11 items-center rounded-full border px-4 text-label-m tablet:min-h-9',
                    active
                      ? 'border-border-brand bg-brand-tint text-text-brand'
                      : 'border-border-default bg-surface-raised text-text-secondary hover:border-border-strong hover:text-text-primary',
                  )}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
          <div className="grid gap-4 tablet:grid-cols-2">
            <Field
              label="Active referred players"
              helper="Players who bought at least one entry this month"
            >
              <Input
                size="l"
                inputMode="numeric"
                autoComplete="off"
                value={players}
                onChange={(ev) => setPlayers(ev.target.value.replace(/[^\d,\s]/g, '').slice(0, 9))}
                data-testid="calc-players"
              />
            </Field>
            <Field
              label="Qualifying entries per player, per month"
              helper="Average across your players — about 4 entries a day"
            >
              <Input
                size="l"
                inputMode="numeric"
                autoComplete="off"
                value={entries}
                onChange={(ev) => setEntries(ev.target.value.replace(/[^\d,\s]/g, '').slice(0, 9))}
                data-testid="calc-entries"
              />
            </Field>
          </div>
          <div className="grid gap-3 tablet:grid-cols-2">
            {[
              [
                'Platform fee per qualifying entry',
                REFERRAL_PROGRAM.platformFeePerEntry,
                'The same for every player and every round',
              ],
              [
                'Your commission rate',
                `${REFERRAL_PROGRAM.ratePercent}%`,
                'Published, fixed, identical for every player',
              ],
            ].map(([k, v, note]) => (
              <div key={k} className="flex flex-col gap-1 rounded-md bg-surface-raised p-4">
                <span className="flex items-center gap-1.5 text-label-m text-text-secondary">
                  <Lock aria-hidden className="size-3.5 text-icon-muted" />
                  {k}
                </span>
                <span className="text-number-m tabular-nums text-text-primary">{v}</span>
                <span className="text-caption text-text-tertiary">{note}</span>
              </div>
            ))}
          </div>
          <p className="text-caption text-text-tertiary">
            An entry qualifies when its round settles and the player has finished KYC.{' '}
            {CANCELLED_NO_COMMISSION}
            {capped
              ? ` The calculator caps inputs at ${fmtInt(CALCULATOR.max.players)} players and ${fmtInt(CALCULATOR.max.entriesPerPlayer)} entries.`
              : ''}
          </p>
        </div>
        <div
          className="flex flex-col gap-4 border-t border-border-subtle bg-surface-raised p-5 tablet:p-8 laptop:border-l laptop:border-t-0"
          aria-live="polite"
        >
          <p className="flex items-center gap-2 text-overline uppercase text-text-tertiary">
            Estimated commission · per month <Demo size="s" />
          </p>
          <p className="text-number-xl tabular-nums text-text-brand" data-testid="calc-result">
            {fmt(e.commission)} <span className="text-body-m text-text-tertiary">DEMO credits</span>
          </p>
          <dl className="flex flex-col">
            {working.map(([k, v]) => (
              <div
                key={k}
                className="flex items-baseline gap-3 border-b border-border-subtle py-2.5"
              >
                <dt className="flex-1 text-body-s text-text-secondary">{k}</dt>
                <dd className="text-number-s tabular-nums text-text-primary">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="flex gap-2 rounded-md bg-status-info-tint p-3 text-caption text-text-secondary">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-text-info" />
            <span data-testid="calc-disclaimer">
              Illustration only. Not a forecast or an income promise, DEMO credits only. Commission depends on
              real qualifying entries and is never based on what players lose.
            </span>
          </p>
          <Button asChild size="l" block>
            <Link href={REFERRAL_ROUTES.overview}>Get your referral link</Link>
          </Button>
        </div>
      </Card>
    </section>
  );
}

// ── payouts ────────────────────────────────────────────────────────────────────────────────────

function Payouts() {
  const cycle: { icon: typeof Activity; title: string; body: string; when: string }[] = [
    {
      icon: Activity,
      title: 'Accrues round by round',
      body: `Added after each round draws and settles. ${CANCELLED_NO_COMMISSION}`,
      when: 'Per round',
    },
    {
      icon: Receipt,
      title: 'Itemised by round',
      body: 'Every commission line names its round number, so you can verify each amount. Export it as CSV from your dashboard.',
      when: 'Any time',
    },
    {
      icon: Wallet,
      title: 'Request a payout',
      body: `From ${REFERRAL_PROGRAM.minimumPayout} DEMO credits, with ${PAYOUT_KYC} and 2FA. Smaller amounts simply keep accruing — commission never expires.`,
      when: 'Any time',
    },
    {
      icon: Shield,
      title: 'Reviewed by two admins; never paid in this DEMO build',
      body: `A request reserves its amount and two admins review it, each with a written reason. An approval only marks it approved; nothing is paid. You can cancel it only while it is still Requested. ${PAYOUT_EXECUTION_DISABLED}`,
      when: 'Request',
    },
  ];
  return (
    <section aria-labelledby="aff-pay" className="flex flex-col gap-6">
      <SectionHead
        overline="Payouts"
        title="Requested by you, reviewed by two admins, never paid in this DEMO build"
        body={`Commission is added round by round after each draw settles. You can request a payout once you have ${REFERRAL_PROGRAM.minimumPayout} DEMO credits or more. A request reserves its amount and waits for a two-admin review in the DEMO admin console; an approved request is only marked approved and nothing is paid. DEMO credits have no cash value.`}
      />
      <h3 id="aff-pay" className="sr-only">
        Payout cycle
      </h3>
      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1fr)_400px]">
        <Card className="gap-0" padding="l">
          <ol>
            {cycle.map((c, i) => (
              <li
                key={c.title}
                className={cn(
                  'flex gap-4 py-4',
                  i < cycle.length - 1 && 'border-b border-border-subtle',
                )}
              >
                <IconTile icon={c.icon} tone="brand" size={40} />
                <div className="min-w-0 flex-1">
                  <p className="text-body-m-strong text-text-primary">{c.title}</p>
                  <p className="text-body-s text-text-secondary">{c.body}</p>
                </div>
                <span className="hidden shrink-0 text-label-m text-text-tertiary tablet:block">
                  {c.when}
                </span>
              </li>
            ))}
          </ol>
        </Card>
        <div className="flex flex-col gap-4">
          <Card variant="outline" className="gap-2 border-border-brand bg-brand-tint-subtle">
            <p className="flex items-center gap-2 text-overline uppercase text-text-brand">
              Payout requirements <Demo size="xs" />
            </p>
            <ul className="flex flex-col gap-2 text-body-s text-text-primary">
              {[
                `Minimum ${REFERRAL_PROGRAM.minimumPayout} DEMO credits per request`,
                `${PAYOUT_KYC} and 2FA on your account`,
                'You confirm the affiliate terms (never pre-ticked)',
                'One open request at a time',
              ].map((t) => (
                <li key={t} className="flex gap-2">
                  <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" />
                  {t}
                </li>
              ))}
            </ul>
          </Card>
          <Card className="gap-2">
            <p className="text-label-l text-text-primary">A request’s life</p>
            <ol className="flex flex-col gap-1.5 text-body-s text-text-secondary">
              <li>Requested — the amount is reserved and waits for a two-admin review</li>
              <li>Cancelled — by you, only while it is Requested: the amount is released</li>
              <li>
                Approved or Rejected — decided by two admins in the DEMO console. Approved only marks the
                request (the amount stays reserved); Rejected releases the amount
              </li>
              <li className="text-text-tertiary">
                Paid — not available in this DEMO build (payout execution is disabled)
              </li>
            </ol>
          </Card>
        </div>
      </div>
    </section>
  );
}

// ── terms ──────────────────────────────────────────────────────────────────────────────────────

function Terms() {
  const items: { icon: typeof IdCard; title: string; body: string }[] = [
    {
      icon: IdCard,
      title: 'Eligibility',
      body: `18+, based in a permitted jurisdiction. ${PAYOUT_KYC} and 2FA are needed before your first payout request.`,
    },
    {
      icon: Calendar,
      title: 'Commission period',
      body: `${REFERRAL_PROGRAM.earningMonths} months from each referred player’s sign-up. The rate is published here, identical for everyone, and changes only as a new terms version you confirm at your next request.`,
    },
    {
      icon: Megaphone,
      title: 'Responsible marketing',
      body: 'Show 18+ and responsible-gaming links. No “guaranteed win”, “risk-free” or get-rich claims.',
    },
    {
      icon: Ban,
      title: 'Restricted regions',
      body: 'Never promote in restricted countries or suggest ways around geo-blocks. Sign-ups from restricted countries cannot register.',
    },
    {
      icon: UserX,
      title: 'No self-referral',
      body: 'Your own accounts and shared wallets void a referral at sign-up. A shared network address or device holds it: it earns nothing until an admin releases the hold, and if an admin confirms the fraud the referral is voided and never earns.',
    },
    {
      icon: Shield,
      title: 'Player protection first',
      body: 'A player who self-excludes or closes their account cannot enter rounds, so no new commission accrues on them. Your own break pauses accrual too.',
    },
    {
      icon: Undo2,
      title: 'Corrections',
      body: 'Accruals are append-only: a row is never edited. In a live service a mistake would be corrected by a new, visible line; in this DEMO build nothing is corrected by hand.',
    },
    {
      icon: Users,
      title: 'What you see about the people you invite',
      body: 'Each invited player is masked (a few characters of the handle) with their join date, verification level, qualifying entries, platform fees and your commission on them. Never a name, e-mail, wallet address or balance. Players are told this on your invite link.',
    },
    {
      icon: Scale,
      title: 'Checkable statements',
      body: 'Every commission line names its round, so you can verify each amount against the public round page.',
    },
  ];
  return (
    <section
      id="partner-terms"
      aria-labelledby="aff-terms"
      className="flex scroll-mt-24 flex-col gap-6"
    >
      <SectionHead
        overline="Affiliate terms"
        title="Key terms in plain language"
        body="This summary is part of the affiliate programme terms. Read it before you share your link."
        aside={
          <Button className="max-tablet:min-h-11" asChild variant="secondary" trailingIcon={<FileText aria-hidden />}>
            <Link href="/legal/terms">Terms of Service</Link>
          </Button>
        }
      />
      <h3 id="aff-terms" className="sr-only">
        Terms
      </h3>
      <ul className="grid gap-4 tablet:grid-cols-2" data-testid="aff-terms">
        {items.map((t) => (
          <li key={t.title}>
            <Card className="h-full flex-row gap-4">
              <IconTile icon={t.icon} tone="brand" size={40} />
              <div className="min-w-0">
                <p className="text-body-m-strong text-text-primary">{t.title}</p>
                <p className="text-body-s text-text-secondary">{t.body}</p>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ApplyBand() {
  return (
    <section aria-labelledby="aff-apply">
      <Card
        variant="outline"
        padding="l"
        className="gap-4 border-border-brand tablet:flex-row tablet:items-center"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h2 id="aff-apply" className="text-h4 text-text-primary tablet:text-h3">
            Ready to start sharing?
          </h2>
          <p className="max-w-[560px] text-body-m text-text-secondary">
            Every player gets a referral code of their own — sign in, open your dashboard and copy
            your link. Media-partner plans (revenue share, CPA) are not offered in this DEMO build.
            Questions first? In this DEMO build nobody answers messages, so the terms above are the whole
            programme.
          </p>
        </div>
        <Demo size="s" />
        <div className="flex flex-col gap-3 tablet:flex-row">
          <Button asChild size="l" leadingIcon={<Ticket aria-hidden />}>
            <Link href={REFERRAL_ROUTES.overview}>Get your referral link</Link>
          </Button>
        </div>
      </Card>
    </section>
  );
}
