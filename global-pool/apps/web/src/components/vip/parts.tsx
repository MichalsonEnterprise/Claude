'use client';

import { ChevronLeft, ChevronRight, Crown, ShieldCheck, SlidersHorizontal, PauseCircle } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Alert } from '@/components/ui/alert';
import { AgeBadge, VipBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { OnboardingPrompt, useOnboardingPending } from '@/components/states/onboarding-pending';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import type { VipEligibility, VipTierKey } from '@gp/shared/vip';

import { TIER_STYLE, blockedCopy, claimErrorText, clockOffset, fmt, tierName } from './format';

/** Routes of the VIP Club: the public programme and the member pages inside the account dashboard. */
export const VIP_ROUTES = {
  programme: '/vip',
  terms: '/vip#terms',
  level: '/account/vip',
  points: '/account/vip/points',
  rewards: '/account/vip/rewards',
  benefits: '/account/vip/benefits',
  dashboard: '/dashboard',
  limits: '/responsible-gaming',
  breaks: '/responsible-gaming/cooling-off',
  promotions: '/promotions',
  rakeback: '/promotions/rakeback',
} as const;

// ── server-time countdowns ─────────────────────────────────────────────────────────────────────

/** `Date.now()` corrected to the API's clock, ticking (null on the server → no hydration drift). */
export function useServerNow(serverTimeIso: string | undefined, tickMs = 30_000): number | null {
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
  tier,
  className,
  size = 'm',
}: {
  percent: number;
  label: string;
  tier?: VipTierKey;
  className?: string;
  size?: 's' | 'm' | 'l';
}) {
  const p = Math.max(0, Math.min(100, percent));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(p)}
      className={cn(
        'w-full overflow-hidden rounded-full bg-surface-raised',
        size === 's' ? 'h-1.5' : size === 'm' ? 'h-2' : 'h-2.5',
        className,
      )}
    >
      <div
        className={cn('h-full rounded-full', tier ? TIER_STYLE[tier].bar : 'bg-brand')}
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
  signed = false,
}: {
  value: string;
  className?: string;
  unit?: boolean;
  signed?: boolean;
}) {
  return (
    <span className={cn('tabular-nums', className)}>
      {signed ? '+' : ''}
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

/** The tier pill (Badge/VIP) with the tier name only ("Gold"). */
export function TierPill({ tier, size = 's' }: { tier: VipTierKey; size?: 's' | 'm' }) {
  return <VipBadge tier={tier} size={size} label={tierName(tier)} />;
}

/** Terms link shown next to every call to action. */
export function TermsLink({ className }: { className?: string }) {
  return (
    <Link
      href={VIP_ROUTES.terms}
      className={cn(
        'inline-flex min-h-11 items-center rounded-xs text-label-s text-text-secondary underline underline-offset-2 hover:text-text-primary tablet:min-h-6',
        className,
      )}
    >
      Terms apply
    </Link>
  );
}

// ── blocked / error notes ──────────────────────────────────────────────────────────────────────

/** Why points and claims are paused (a break, region, hold …) — information only; the server enforces it on every claim. */
export function BlockedNotice({
  eligibility,
  className,
}: {
  eligibility: VipEligibility | undefined;
  className?: string;
}) {
  if (!eligibility?.blocked) return null;
  const copy = blockedCopy(eligibility.blocked);
  return (
    <Alert
      type={copy.type}
      title={copy.title}
      className={className}
      data-testid="vip-blocked"
      actions={
        copy.rgLinks ? (
          <Button className="max-tablet:min-h-11" asChild variant="secondary" size="s">
            <Link href={VIP_ROUTES.limits}>Responsible gaming</Link>
          </Button>
        ) : eligibility.blocked.reason === 'onboarding' ? (
          <Button className="max-tablet:min-h-11" asChild variant="secondary" size="s">
            <Link href="/onboarding">Finish setup</Link>
          </Button>
        ) : (
          <Button className="max-tablet:min-h-11" asChild variant="secondary" size="s">
            <Link href="/restricted">View account status</Link>
          </Button>
        )
      }
    >
      {copy.body}
    </Alert>
  );
}

/** Plain-language result of a failed claim; a lost answer says the (safe to repeat) request may have been applied. */
export function ClaimErrorNote({ error, className }: { error: unknown; className?: string }) {
  if (!error) return null;
  const t = claimErrorText(error);
  return (
    <p role="alert" className={cn('text-body-s text-text-danger', className)} data-testid="vip-claim-error">
      <span className="font-semibold">{t.title}.</span> {t.body}
      {t.unknown &&
        ' It may have been applied — check your balance, then try again; repeating the same request is safe.'}
    </p>
  );
}

/** Skeleton for a VIP page body while its query loads (never a blank area). */
export function VipSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1fr)_376px]">
        <Skeleton className="h-72 rounded-xl" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-28 rounded-lg" />
      ))}
    </div>
  );
}

// ── page frame (USR-V1…V4) ─────────────────────────────────────────────────────────────────────

const TABS = [
  { id: 'level', label: 'Level & progress', short: 'Level', href: VIP_ROUTES.level },
  { id: 'points', label: 'Points', short: 'Points', href: VIP_ROUTES.points },
  { id: 'rewards', label: 'Rewards', short: 'Rewards', href: VIP_ROUTES.rewards },
  { id: 'benefits', label: 'Benefits', short: 'Benefits', href: VIP_ROUTES.benefits },
] as const;

export type VipTab = (typeof TABS)[number]['id'];

/** Underline tabs ≥ 768, scrolling pills below (the active one scrolled into view). `count` = rewards ready to claim. */
export function VipTabs({ active, rewardsCount }: { active: VipTab; rewardsCount?: number }) {
  const ref = React.useRef<HTMLUListElement>(null);
  React.useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[aria-current="page"]');
    // jsdom / older engines have no scrollIntoView options: a no-op there
    el?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
  }, [active]);
  return (
    <nav aria-label="VIP sections" className="-mx-4 tablet:mx-0">
      <ul
        ref={ref}
        className="flex items-center gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden tablet:gap-6 tablet:border-b tablet:border-border-subtle tablet:px-0 tablet:pb-0"
      >
        {TABS.map((t) => {
          const on = t.id === active;
          const count = t.id === 'rewards' ? rewardsCount : undefined;
          return (
            <li key={t.id} className="shrink-0">
              <Link
                href={t.href}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'relative inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full px-4 text-label-l transition-colors tablet:rounded-none tablet:px-0',
                  on
                    ? 'bg-brand-tint text-text-brand tablet:bg-transparent tablet:text-text-primary'
                    : 'bg-surface-default text-text-secondary hover:text-text-primary tablet:bg-transparent',
                )}
              >
                <span className="tablet:hidden">{t.short}</span>
                <span className="hidden tablet:inline">{t.label}</span>
                {count ? (
                  <span className="inline-flex size-[18px] items-center justify-center rounded-full bg-brand text-[11px] font-bold text-text-on-primary">
                    <span aria-hidden>{count}</span>
                    <span className="sr-only">{`${count} ready to claim`}</span>
                  </span>
                ) : null}
                {on && (
                  <span
                    aria-hidden
                    className="absolute inset-x-0 -bottom-px hidden h-0.5 rounded-full bg-brand tablet:block"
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

/** Guests see this where their personal VIP state would be (the public programme stays open to everyone). */
export function SignInGate({ what }: { what: string }) {
  const auth = useAuth();
  return (
    <Card
      padding="l"
      className="items-start gap-4 tablet:flex-row tablet:items-center tablet:justify-between"
      data-testid="vip-signin-gate"
    >
      <div className="flex flex-col gap-1">
        <p className="text-h4">Sign in to see {what}</p>
        <p className="max-w-[560px] text-body-s text-text-secondary">
          Your tier, level and rewards are computed from your own settled DEMO bets. Everything in the
          VIP Club is DEMO credits with no cash value, and the tier table is public.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button className="max-tablet:min-h-11" onClick={() => auth.signIn()}>Sign in</Button>
        <Button className="max-tablet:min-h-11" variant="secondary" asChild>
          <Link href={VIP_ROUTES.programme}>See the programme</Link>
        </Button>
      </div>
    </Card>
  );
}

export function VipFrame({
  tab,
  title,
  description,
  actions,
  rewardsCount,
  mobileSub,
  children,
}: {
  tab: VipTab;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  /** Rewards ready to claim (count next to the Rewards tab). */
  rewardsCount?: number;
  /** One short line under the title on phones (Figma: 'Gold III · Level 14 of 29'). */
  mobileSub?: React.ReactNode;
  children: React.ReactNode;
}) {
  const auth = useAuth();
  const crumb = TABS.find((t) => t.id === tab)!;
  const member = auth.status === 'member';
  // A member who has not finished onboarding has no VIP data to show (the queries behind these pages stay off): say so
  // instead of an endless skeleton (verify3 runner#0). /account/vip* normally redirects such a member to /onboarding first.
  const onboardingPending = useOnboardingPending();
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 pb-8 tablet:gap-6">
      <header className="flex flex-col gap-4">
        <nav aria-label="Breadcrumb" className="hidden text-body-s tablet:block">
          <ol className="flex flex-wrap items-center gap-2">
            <li>
              <Link href={VIP_ROUTES.dashboard} className="rounded-sm text-text-tertiary hover:text-text-primary">
                Dashboard
              </Link>
            </li>
            <ChevronRight aria-hidden className="size-3.5 text-icon-muted" />
            <li>
              <Link href={VIP_ROUTES.level} className="rounded-sm text-text-tertiary hover:text-text-primary">
                VIP Club
              </Link>
            </li>
            <ChevronRight aria-hidden className="size-3.5 text-icon-muted" />
            <li aria-current="page" className="text-text-primary">
              {crumb.label}
            </li>
          </ol>
        </nav>
        <div className="flex flex-col gap-4 laptop:flex-row laptop:items-end laptop:justify-between">
          <div className="flex min-w-0 items-center gap-2 tablet:items-start">
            <Link
              href={VIP_ROUTES.dashboard}
              aria-label="Back to dashboard"
              className="-ml-2 inline-flex size-11 shrink-0 items-center justify-center rounded-md text-text-secondary hover:text-text-primary tablet:hidden"
            >
              <ChevronLeft aria-hidden className="size-5" />
            </Link>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-h4 tablet:text-h2">{title}</h1>
                <DemoBadge size="m" label="Demo data" className="hidden tablet:inline-flex" />
              </div>
              {mobileSub && <p className="text-caption text-text-tertiary tablet:hidden">{mobileSub}</p>}
              {description && (
                <p className="hidden max-w-[720px] text-body-m text-text-secondary tablet:block">
                  {description}
                </p>
              )}
            </div>
            <DemoBadge size="s" className="tablet:hidden" />
          </div>
          {actions && (
            <div className="hidden flex-wrap items-center gap-2 tablet:flex laptop:shrink-0 laptop:justify-end">
              {actions}
            </div>
          )}
        </div>
        <VipTabs active={tab} rewardsCount={member ? rewardsCount : undefined} />
      </header>
      {auth.status === 'loading' ? (
        <VipSkeleton />
      ) : !member ? (
        <SignInGate what={tab === 'benefits' ? 'your place in the tiers' : 'your VIP level'} />
      ) : onboardingPending ? (
        <OnboardingPrompt
          what={tab === 'benefits' ? 'place in the tiers' : 'VIP level, points and rewards'}
          open="the published tiers, levels and terms on the VIP Club page are open to everyone"
          data-testid="vip-onboarding"
        />
      ) : (
        children
      )}
      <ComplianceFooter />
    </div>
  );
}

/** Footer line of every VIP page: what VIP never changes, DEMO, 18+, RG and terms. */
export function ComplianceFooter({ children }: { children?: React.ReactNode }) {
  return (
    <footer className="flex flex-col gap-3 border-t border-border-subtle pt-4">
      <div className="flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <AgeBadge />
          <p className="text-caption text-text-tertiary">
            {children ?? (
              <>
                VIP status, points and rewards never change odds, outcomes, limits or security checks.
                All values are DEMO credits with no cash value. 18+ only, in permitted jurisdictions.
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button className="max-tablet:min-h-11" asChild variant="ghost" size="s" leadingIcon={<ShieldCheck aria-hidden />}>
            <Link href={VIP_ROUTES.limits}>Responsible gaming</Link>
          </Button>
          <Button className="max-tablet:min-h-11" asChild variant="ghost" size="s">
            <Link href={VIP_ROUTES.terms}>Terms apply</Link>
          </Button>
        </div>
      </div>
      <p className="flex items-start gap-2 text-caption text-text-tertiary">
        <Crown aria-hidden className="mt-px size-3.5 shrink-0" />
        DEMO build: the VIP Club uses DEMO credits only — no real money, nothing can be withdrawn or
        exchanged. Play responsibly.
      </p>
    </footer>
  );
}

/** "Play within your limits" card (USR-V1 / PUB-10 responsible-play): the tools, never a nudge to play more. */
export function PlayWithinLimitsCard({
  limitsSet,
  className,
}: {
  /** Limits the player has set (undefined while unknown / for guests). */
  limitsSet?: number;
  className?: string;
}) {
  return (
    <Card padding="m" className={cn('gap-3', className)} data-testid="vip-rg-card">
      <div className="flex items-center gap-2">
        <ShieldCheck aria-hidden className="size-5 text-icon-brand" />
        <h3 className="text-h5">Play within your limits</h3>
      </div>
      <p className="text-body-s text-text-secondary">
        Levels reward play you were going to do anyway — never chase a level. VIP status never changes
        odds or outcomes.
      </p>
      {limitsSet !== undefined && (
        <p className="text-body-s text-text-primary" data-testid="vip-limits-set">
          {limitsSet > 0
            ? `You have ${limitsSet} limit${limitsSet === 1 ? '' : 's'} set.`
            : 'You have not set any limit yet.'}
        </p>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-2">
        <Button className="max-tablet:min-h-11" asChild variant="secondary" size="s" leadingIcon={<SlidersHorizontal aria-hidden />}>
          <Link href={VIP_ROUTES.limits}>Set limits</Link>
        </Button>
        <Button className="max-tablet:min-h-11" asChild variant="ghost" size="s" leadingIcon={<PauseCircle aria-hidden />}>
          <Link href={VIP_ROUTES.breaks}>Take a break</Link>
        </Button>
      </div>
    </Card>
  );
}
