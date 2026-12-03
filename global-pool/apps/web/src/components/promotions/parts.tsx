'use client';

import { ChevronRight, Lock, ShieldCheck, SlidersHorizontal, PauseCircle } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Alert } from '@/components/ui/alert';
import { AgeBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { OnboardingPrompt, useOnboardingPending } from '@/components/states/onboarding-pending';
import { describeError } from '@/lib/api/errors';
import { usePromoSummary } from '@/lib/api/promotions';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { blockedCopy, claimErrorText, clockOffset, fmt, isPositive } from './format';
import { promoTermsHref, type PromoTermsSection } from './terms-anchors';
import type { PromoEligibility } from '@gp/shared/promotions';

/** Routes of the promotions area (the hub keeps the full terms at /promotions/terms). */
export const PROMO_ROUTES = {
  hub: '/promotions',
  daily: '/promotions/daily',
  rakeback: '/promotions/rakeback',
  tournament: '/promotions/tournament',
  welcome: '/promotions/welcome',
  terms: '/promotions/terms',
  vip: '/vip',
} as const;

export const NO_CASH_VALUE = 'DEMO credits · no cash value';

// ── server-time countdowns ─────────────────────────────────────────────────────────────────────

/** `Date.now()` corrected to the API's clock, ticking every second (null on the server → no hydration drift). */
export function useServerNow(serverTimeIso: string | undefined, tickMs = 1000): number | null {
  const [offset, setOffset] = React.useState<number | null>(null);
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!serverTimeIso) return;
    setOffset(clockOffset(serverTimeIso, Date.now()));
  }, [serverTimeIso]);
  React.useEffect(() => {
    const tick = () => setNow(Date.now() + (offset ?? 0));
    tick();
    const id = window.setInterval(tick, tickMs);
    return () => window.clearInterval(id);
  }, [offset, tickMs]);
  return now;
}

// ── small building blocks ──────────────────────────────────────────────────────────────────────

/** 0–100 progress bar (role=progressbar) in a token colour. */
export function ProgressBar({
  percent,
  label,
  tone = 'brand',
  className,
}: {
  percent: number;
  label: string;
  tone?: 'brand' | 'gold';
  className?: string;
}) {
  const p = Math.max(0, Math.min(100, percent));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(p)}
      className={cn('h-2 w-full overflow-hidden rounded-full bg-surface-raised', className)}
    >
      <div
        className={cn('h-full rounded-full', tone === 'gold' ? 'bg-gold' : 'bg-brand')}
        style={{ width: `${p}%` }}
      />
    </div>
  );
}

/** "1,234.50 DEMO" with the unit spoken as DEMO credits. */
export function Credits({
  value,
  className,
  unit = true,
}: {
  value: string;
  className?: string;
  unit?: boolean;
}) {
  return (
    <span className={cn('tabular-nums', className)}>
      {fmt(value)}
      {unit && (
        <>
          {' '}
          <span
            aria-hidden
            className="text-[0.62em] font-semibold tracking-[0.04em] text-text-secondary"
          >
            DEMO
          </span>
          <span className="sr-only"> DEMO credits</span>
        </>
      )}
    </span>
  );
}

/**
 * "Terms apply" next to a call to action: a real link to the section of the promotion's OWN terms
 * (`/promotions/terms#<section>`), 44 px tall on touch widths.
 */
export function TermsLink({
  className,
  section,
  href,
}: {
  className?: string;
  /** The promotion this link belongs to (`/promotions/terms#<its section>`); omitted = the top of the terms page. */
  section?: PromoTermsSection;
  /** A promotion that publishes its terms elsewhere (the VIP Club: `/vip#terms`). */
  href?: string;
}) {
  return (
    <Link
      href={href ?? promoTermsHref(section)}
      className={cn(
        'inline-flex min-h-11 items-center rounded-xs text-label-s text-text-secondary underline underline-offset-2 hover:text-text-primary tablet:min-h-6',
        className,
      )}
    >
      Terms apply
    </Link>
  );
}

/** A longer terms link ("Full promotion terms", "Compare all terms") to a promotion's section of the terms page. */
export function TermsTextLink({
  section,
  children,
  className,
}: {
  section?: PromoTermsSection;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={promoTermsHref(section)}
      className={cn(
        'inline-flex min-h-11 items-center gap-1 whitespace-nowrap text-label-m text-text-brand hover:underline',
        className,
      )}
    >
      {children}
    </Link>
  );
}

// ── balances ───────────────────────────────────────────────────────────────────────────────────

/** "Play balance" (DEMO credits) and the separate locked "Bonus balance" — never mixed. */
export function BalanceChips({
  play,
  bonus,
  loading,
}: {
  play?: string;
  bonus?: string;
  loading?: boolean;
}) {
  // The bonus balance is only in the hub summary / welcome view: pages that do not carry it read the (cached) summary,
  // so a locked bonus is never shown as 0.00 just because the page's own query does not include it.
  const summary = usePromoSummary();
  const playValue = play ?? summary.data?.playBalance;
  const bonusValue = bonus ?? summary.data?.welcome.bonusBalance;
  const chip = (
    label: string,
    value: string | undefined,
    pending: boolean,
    icon: React.ReactNode,
  ) => (
    <div className="flex min-w-0 flex-1 items-center gap-3 rounded-lg border border-border-subtle bg-surface-default px-4 py-2.5 tablet:flex-none">
      <span className="text-icon-brand [&_svg]:size-5">{icon}</span>
      <div className="flex min-w-0 flex-col">
        <span className="text-caption text-text-tertiary">{label}</span>
        {pending ? (
          <Skeleton className="mt-0.5 h-5 w-20" />
        ) : value === undefined ? (
          <span className="text-body-m-strong text-text-tertiary" aria-label="unavailable">
            —
          </span>
        ) : (
          <span className="text-body-m-strong tabular-nums">
            {fmt(value)} <span className="text-caption text-text-secondary">DEMO</span>
          </span>
        )}
      </div>
    </div>
  );
  return (
    <div className="flex w-full items-center gap-2 tablet:w-auto" data-testid="promo-balances">
      {chip(
        'Play balance',
        playValue,
        playValue === undefined && (loading ?? summary.isPending),
        <ShieldCheck aria-hidden />,
      )}
      {chip(
        'Bonus balance',
        bonusValue,
        bonusValue === undefined && summary.isPending,
        <Lock aria-hidden />,
      )}
      <DemoBadge size="s" className="hidden tablet:inline-flex" />
    </div>
  );
}

// ── page frame ─────────────────────────────────────────────────────────────────────────────────

const TABS = [
  { id: 'daily', label: 'Daily & missions', href: PROMO_ROUTES.daily },
  { id: 'rakeback', label: 'Rakeback & cashback', href: PROMO_ROUTES.rakeback },
  { id: 'welcome', label: 'Welcome bonus', href: PROMO_ROUTES.welcome },
  { id: 'tournament', label: 'Tournaments', href: PROMO_ROUTES.tournament },
  { id: 'vip', label: 'VIP Club', href: PROMO_ROUTES.vip },
] as const;

export type PromoTab = (typeof TABS)[number]['id'] | 'hub';

/** Underline tab nav of the Rewards area (counts = what is claimable now, from the hub summary). */
export function PromoTabs({ active }: { active: PromoTab }) {
  const auth = useAuth();
  const summary = usePromoSummary();
  const data = summary.data;
  const counts: Partial<Record<PromoTab, number>> =
    auth.status === 'member' && data
      ? {
          daily: (data.daily.claimedToday ? 0 : 1) + data.missions.readyCount,
          rakeback:
            isPositive(data.rakeback.claimable) || isPositive(data.cashback.claimable) ? 1 : 0,
        }
      : {};
  return (
    <nav
      aria-label="Rewards sections"
      className="-mx-4 overflow-x-auto border-b border-border-subtle px-4 tablet:mx-0 tablet:px-0"
    >
      <ul className="flex min-w-max items-center gap-1 tablet:gap-3">
        {TABS.map((t) => {
          const on = t.id === active;
          const count = counts[t.id];
          return (
            <li key={t.id}>
              <Link
                href={t.href}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'relative inline-flex min-h-11 items-center gap-2 rounded-sm px-3 text-label-l transition-colors',
                  on ? 'text-text-primary' : 'text-text-secondary hover:text-text-primary',
                )}
              >
                {t.label}
                {count ? (
                  <>
                    <span
                      aria-hidden
                      className="inline-flex size-[18px] items-center justify-center rounded-full bg-brand text-[11px] font-bold text-text-on-primary"
                    >
                      {count}
                    </span>
                    <span className="sr-only">{`${count} ready to claim`}</span>
                  </>
                ) : null}
                {on && (
                  <span
                    aria-hidden
                    className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-brand"
                  />
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Frame of every promotions page: breadcrumb, title row with the two separate balances, the section tabs, the
 * content and the responsible-gaming strip. `balances` is omitted for guests.
 */
export function PromoPage({
  tab,
  title,
  description,
  crumb = 'Rewards',
  balances,
  actions,
  children,
  bare = false,
}: {
  tab: PromoTab;
  title: string;
  description?: React.ReactNode;
  crumb?: string;
  balances?: { play?: string; bonus?: string; loading?: boolean };
  actions?: React.ReactNode;
  children: React.ReactNode;
  /** The hub has no tab row. */
  bare?: boolean;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 pb-8 tablet:gap-8">
      <header className="flex flex-col gap-4">
        <nav aria-label="Breadcrumb" className="text-body-s">
          <ol className="flex flex-wrap items-center gap-2">
            <li>
              <Link href="/" className="rounded-sm text-text-tertiary hover:text-text-primary">
                Home
              </Link>
            </li>
            <ChevronRight aria-hidden className="size-3.5 text-icon-muted" />
            {tab === 'hub' ? (
              <li aria-current="page" className="text-text-primary">
                {crumb}
              </li>
            ) : (
              <>
                <li>
                  <Link
                    href={PROMO_ROUTES.hub}
                    className="rounded-sm text-text-tertiary hover:text-text-primary"
                  >
                    Promotions
                  </Link>
                </li>
                <ChevronRight aria-hidden className="size-3.5 text-icon-muted" />
                <li aria-current="page" className="text-text-primary">
                  {crumb}
                </li>
              </>
            )}
          </ol>
        </nav>
        <div className="flex flex-col gap-4 laptop:flex-row laptop:items-end laptop:justify-between">
          <div className="flex min-w-0 flex-col gap-2">
            <h1 className="text-h2 tablet:text-h1">{title}</h1>
            {description && (
              <p className="max-w-[640px] text-body-m text-text-secondary">{description}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {actions}
            {balances && <BalanceChips {...balances} />}
          </div>
        </div>
        {!bare && <PromoTabs active={tab} />}
      </header>
      {children}
    </div>
  );
}

/** Responsible-gaming strip under every promotions page. */
export function RgStrip({ children }: { children?: React.ReactNode }) {
  return (
    <>
      <Card
        padding="s"
        className="flex-col gap-3 tablet:flex-row tablet:items-center"
        data-testid="promo-rg-strip"
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <AgeBadge />
          <p className="text-body-s text-text-secondary">
            {children ?? (
              <>
                Rewards never change odds or outcomes. Claiming is optional and never required to
                play. They are DEMO credits with no cash value. 18+ only.
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button className="max-tablet:min-h-11" asChild variant="secondary" size="m">
            <Link href="/responsible-gaming">
              <SlidersHorizontal aria-hidden /> Set limits
            </Link>
          </Button>
          <Button className="max-tablet:min-h-11" asChild variant="ghost" size="m">
            <Link href="/responsible-gaming/cooling-off">
              <PauseCircle aria-hidden /> Take a break
            </Link>
          </Button>
        </div>
      </Card>
      <p className="flex items-start gap-2 text-caption text-text-tertiary">
        <ShieldCheck aria-hidden className="mt-px size-3.5 shrink-0" />
        DEMO build: promotions use DEMO credits only — no real money, no cash value, nothing can be
        withdrawn or exchanged. 18+ only. Play responsibly.
      </p>
    </>
  );
}

/** Why claiming is locked (a break, region, hold …) — information only; the server enforces it on every claim. */
export function BlockedNotice({
  eligibility,
  className,
}: {
  eligibility: PromoEligibility | undefined;
  className?: string;
}) {
  if (!eligibility?.blocked) return null;
  const copy = blockedCopy(eligibility.blocked);
  return (
    <Alert
      type={copy.type}
      title={copy.title}
      className={className}
      data-testid="promo-blocked"
      actions={
        copy.rgLinks ? (
          <Button asChild variant="secondary" size="s" className="max-tablet:min-h-11">
            <Link href="/responsible-gaming">Responsible gaming</Link>
          </Button>
        ) : copy.action ? (
          <Button asChild variant="secondary" size="s" className="max-tablet:min-h-11">
            <Link href={copy.action.href}>{copy.action.label}</Link>
          </Button>
        ) : undefined
      }
    >
      {copy.body}
    </Alert>
  );
}

/**
 * A signed-in member who has not finished onboarding. The public promotion pages stay visible to them
 * (`onboardingExempt`), but their own data needs an onboarded account: no request is sent, nothing is claimable, and
 * this says why instead of an endless skeleton or a 403 panel. The hook and the prompt are the shared ones
 * (`components/states/onboarding-pending.tsx`) — the VIP, community and referral pages use the same state.
 */
export { useOnboardingPending };

export function OnboardingPending({ className }: { className?: string }) {
  return (
    <OnboardingPrompt
      what="rewards, missions and claims"
      open="every offer and its full terms stay open to read; nothing can be claimed until then"
      className={className}
      data-testid="promo-onboarding"
    />
  );
}

/** Guests see the public content and this prompt where a personal state would be. */
export function SignInPrompt({ what, className }: { what: string; className?: string }) {
  const auth = useAuth();
  return (
    <Card
      padding="m"
      className={cn(
        'flex-col items-start gap-3 tablet:flex-row tablet:items-center tablet:justify-between',
        className,
      )}
    >
      <div className="flex flex-col gap-1">
        <p className="text-h5">Sign in to {what}</p>
        <p className="text-body-s text-text-secondary">
          Everything shown here is computed from your own settled DEMO bets. Rewards are optional
          and never pre-selected.
        </p>
      </div>
      <Button className="max-tablet:min-h-11" onClick={() => auth.signIn()}>Sign in</Button>
    </Card>
  );
}

/**
 * A failed READ (a list that could not be loaded). Nothing was claimed or booked by a read, so — unlike `ClaimErrorNote` —
 * it never says "it may have been applied" (verify3 truth#6). The text comes from `describeError()`.
 */
export function ReadErrorNote({
  error,
  what,
  className,
}: {
  error: unknown;
  /** What was being loaded ("older weeks"). */
  what: string;
  className?: string;
}) {
  if (!error) return null;
  const d = describeError(error, what);
  return (
    <p
      role="alert"
      className={cn('text-body-s text-text-danger', className)}
      data-testid="read-error"
    >
      <span className="font-semibold">Could not load {what}.</span> Nothing was claimed. {d.description}
    </p>
  );
}

/** Skeleton for a promotions page body while its query loads (never a blank area). */
export function PromoSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading">
      <div className="grid gap-4 laptop:grid-cols-2">
        <Skeleton className="h-64 rounded-lg" />
        <Skeleton className="h-64 rounded-lg" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-24 rounded-lg" />
      ))}
    </div>
  );
}

/** Plain-language result of a failed claim; a lost answer says the (safe to repeat) request may have been applied. */
export function ClaimErrorNote({ error, className }: { error: unknown; className?: string }) {
  if (!error) return null;
  const t = claimErrorText(error);
  return (
    <p role="alert" className={cn('text-body-s text-text-danger', className)}>
      <span className="font-semibold">{t.title}.</span> {t.body}
      {t.unknown &&
        ' It may have been applied — check your balance, then try again; repeating the same request is safe.'}
    </p>
  );
}
