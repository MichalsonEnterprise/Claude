'use client';

import { Check, Copy, HeartHandshake, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { ArrowLinkText, Demo } from '@/components/account/primitives';
import { DashboardPage } from '@/components/account/page-shell';
import { Alert } from '@/components/ui/alert';
import { AgeBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CountBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { OnboardingPrompt, useOnboardingPending } from '@/components/states/onboarding-pending';
import { useReferralOverview } from '@/lib/api/referrals';
import { cn } from '@/lib/utils';
import type { ReferralEligibility } from '@gp/shared/referrals';

import { blockedCopy, fmt, niceScale } from './format';

/** Routes of the member referral area (the public programme page is `/affiliates`). */
export const REFERRAL_ROUTES = {
  overview: '/account/referrals',
  stats: '/account/referrals/statistics',
  invited: '/account/referrals/invited',
  earnings: '/account/referrals/earnings',
  payouts: '/account/referrals/payouts',
  program: '/affiliates',
  terms: '/affiliates#partner-terms',
} as const;

export type ReferralSection = 'overview' | 'stats' | 'invited' | 'earnings' | 'payouts';

const SECTIONS: { id: ReferralSection; label: string; short: string; href: string }[] = [
  { id: 'overview', label: 'Overview', short: 'Overview', href: REFERRAL_ROUTES.overview },
  { id: 'stats', label: 'Statistics', short: 'Stats', href: REFERRAL_ROUTES.stats },
  { id: 'invited', label: 'Invited users', short: 'Invited', href: REFERRAL_ROUTES.invited },
  { id: 'earnings', label: 'Earnings', short: 'Earnings', href: REFERRAL_ROUTES.earnings },
  { id: 'payouts', label: 'Payouts', short: 'Payouts', href: REFERRAL_ROUTES.payouts },
];

/** DEMO credit amount with its unit spoken as DEMO credits ("48.60 DEMO"). */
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
 * Frame of the five member pages (USR-R1…R5): the dashboard shell (breadcrumb, title, DEMO marker, dashboard sections)
 * plus the referral sub-nav — underline tabs on desktop, scrolling pills on phones. Guests get the dashboard's
 * sign-in prompt; every page body renders for members only.
 */
export function ReferralsPage({
  section,
  title,
  description,
  actions,
  banner,
  failure,
  children,
}: {
  section: ReferralSection;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  banner?: React.ReactNode;
  failure?: React.ComponentProps<typeof DashboardPage>['failure'];
  children: React.ReactNode;
}) {
  const current = SECTIONS.find((s) => s.id === section)!;
  // A member who has not finished onboarding has no referral data to show: the queries behind these pages stay off, so
  // the body is the shared finish-setup prompt, never an endless skeleton (verify3 runner#0). These pages normally
  // redirect such a member to /onboarding first.
  const onboardingPending = useOnboardingPending();
  return (
    <DashboardPage
      tab="referrals"
      demo
      crumbs={[
        { label: 'Dashboard', href: '/dashboard' },
        { label: 'Referrals', href: section === 'overview' ? undefined : REFERRAL_ROUTES.overview },
        ...(section === 'overview' ? [] : [{ label: current.label }]),
      ]}
      title={title}
      description={description}
      actions={actions}
      banner={banner}
      failure={failure}
    >
      <SubNav section={section} />
      {onboardingPending ? (
        <OnboardingPrompt
          what="referral link, invited players and earnings"
          open="the affiliate programme page and its terms are open to everyone"
          data-testid="referrals-onboarding"
        />
      ) : (
        children
      )}
    </DashboardPage>
  );
}

function SubNav({ section }: { section: ReferralSection }) {
  // The count comes from the overview the Overview page already loaded (shared cache); no count while it loads.
  const overview = useReferralOverview();
  const invited = overview.data?.kpis.signUps.total;
  return (
    <nav aria-label="Referral sections" className="-mt-2">
      <ul className="[scrollbar-width:none] [&::-webkit-scrollbar]:hidden flex gap-2 overflow-x-auto tablet:-mb-px tablet:gap-6 tablet:border-b tablet:border-border-subtle">
        {SECTIONS.map((s) => {
          const active = s.id === section;
          return (
            <li key={s.id} className="shrink-0">
              <Link
                href={s.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'inline-flex items-center gap-1.5 whitespace-nowrap transition-colors',
                  // mobile: pill; desktop: underline tab
                  'h-11 rounded-full border px-4 text-label-m tablet:relative tablet:h-11 tablet:rounded-none tablet:border-0 tablet:px-0.5 tablet:text-body-s-strong',
                  active
                    ? 'border-border-brand bg-brand-tint text-text-brand tablet:bg-transparent tablet:text-text-primary'
                    : 'border-border-default bg-surface-default text-text-secondary hover:text-text-primary tablet:bg-transparent',
                )}
              >
                <span className="tablet:hidden">{s.short}</span>
                <span className="max-tablet:hidden">{s.label}</span>
                {s.id === 'invited' && invited !== undefined && invited > 0 && (
                  <CountBadge
                    count={invited}
                    tone="neutral"
                    size="m"
                    aria-label={`${invited} invited players`}
                  />
                )}
                {active && (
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

/** Banner above the page when accrual / payout requests are paused (break, self-exclusion, region, hold…). */
export function BlockedBanner({ eligibility }: { eligibility: ReferralEligibility | undefined }) {
  if (!eligibility?.blocked) return null;
  const c = blockedCopy(eligibility.blocked.reason, eligibility.blocked.endsAt);
  return (
    <Alert
      type={c.type}
      title={c.title}
      data-testid="referral-blocked"
      actions={
        c.rg ? (
          <Button className="max-tablet:min-h-11" asChild variant="secondary" size="s" leadingIcon={<HeartHandshake aria-hidden />}>
            <Link href="/responsible-gaming">Responsible gaming</Link>
          </Button>
        ) : eligibility.blocked.reason === 'onboarding' ? (
          <Button className="max-tablet:min-h-11" asChild variant="secondary" size="s">
            <Link href="/onboarding">Finish setup</Link>
          </Button>
        ) : eligibility.blocked.reason === 'region' ? (
          <Button className="max-tablet:min-h-11" asChild variant="secondary" size="s">
            <Link href="/legal/restricted-countries">Restricted countries</Link>
          </Button>
        ) : (
          // "Contact support" would be a dead end: nobody reads the DEMO support inbox. The status page has the case reference.
          <Button className="max-tablet:min-h-11" asChild variant="secondary" size="s">
            <Link href="/restricted">View account status</Link>
          </Button>
        )
      }
    >
      {c.body}
    </Alert>
  );
}

/** Compliance footer of a referral page: DEMO + 18+ note, responsible gaming and the affiliate terms. */
export function ComplianceStrip({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-t border-border-subtle pt-4 tablet:flex-row tablet:items-center">
      <AgeBadge />
      <p className="flex-1 text-caption text-text-tertiary">{children}</p>
      <div className="flex flex-wrap gap-2">
        <Button className="max-tablet:min-h-11" asChild variant="ghost" size="s">
          <Link href="/responsible-gaming">Responsible gaming</Link>
        </Button>
        <Button className="max-tablet:min-h-11" asChild variant="ghost" size="s">
          <Link href={REFERRAL_ROUTES.terms}>Affiliate terms</Link>
        </Button>
      </div>
    </div>
  );
}

/** KPI tile: label with icon, big number, caption. */
export function Kpi({
  label,
  value,
  caption,
  icon: Icon,
  tone = 'default',
  unit,
  testId,
  className,
}: {
  label: string;
  value: React.ReactNode;
  caption?: React.ReactNode;
  icon?: LucideIcon;
  tone?: 'default' | 'brand' | 'available' | 'pending' | 'muted';
  unit?: string;
  testId?: string;
  className?: string;
}) {
  const color = {
    default: 'text-text-primary',
    brand: 'text-text-brand',
    available: 'text-balance-available',
    pending: 'text-balance-pending',
    muted: 'text-text-secondary',
  }[tone];
  return (
    <Card padding="m" className={cn('min-w-0 gap-1.5', className)} data-testid={testId}>
      <p className="flex items-center gap-1.5 text-caption text-text-tertiary">
        {Icon && <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />}
        <span className="min-w-0 truncate">{label}</span>
        <Demo size="xs" className="max-tablet:hidden" />
      </p>
      <p className={cn('flex items-baseline gap-1.5 text-number-l tabular-nums', color)}>
        {value}
        {unit && <span className="text-body-s text-text-tertiary">{unit}</span>}
      </p>
      {caption && <p className="text-caption text-text-tertiary">{caption}</p>}
    </Card>
  );
}

/** Row of loading placeholders for a page that has not answered yet. */
export function PageSkeleton({ kpis = 4 }: { kpis?: number }) {
  return (
    <div
      className="flex flex-col gap-4"
      aria-busy="true"
      aria-label="Loading your referral figures"
    >
      <div
        className={cn('grid gap-4', kpis === 4 ? 'grid-cols-2 laptop:grid-cols-4' : 'grid-cols-2')}
      >
        {Array.from({ length: kpis }, (_, i) => (
          <Skeleton key={i} className="h-[110px] rounded-lg" />
        ))}
      </div>
      <Skeleton className="h-64 w-full rounded-lg" />
      <Skeleton className="h-48 w-full rounded-lg" />
    </div>
  );
}

// ── copy to clipboard ──────────────────────────────────────────────────────────────────────────

/** Copies `text` (clipboard API, falling back to a hidden textarea). Resolves to whether it worked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the textarea fallback */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({
  text,
  label,
  copiedLabel = 'Copied',
  variant = 'primary',
  size = 'l',
  className,
  block,
  onCopied,
}: {
  text: string;
  label: string;
  copiedLabel?: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 's' | 'm' | 'l';
  className?: string;
  block?: boolean;
  onCopied?: () => void;
}) {
  const [state, setState] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  React.useEffect(() => {
    if (state === 'idle') return;
    const id = window.setTimeout(() => setState('idle'), 2500);
    return () => window.clearTimeout(id);
  }, [state]);
  return (
    <>
      <Button
        variant={variant}
        size={size}
        block={block}
        className={className}
        leadingIcon={state === 'copied' ? <Check aria-hidden /> : <Copy aria-hidden />}
        onClick={async () => {
          const ok = await copyText(text);
          setState(ok ? 'copied' : 'failed');
          if (ok) onCopied?.();
        }}
      >
        {state === 'copied' ? copiedLabel : state === 'failed' ? 'Copy failed — select it' : label}
      </Button>
      <span role="status" className="sr-only">
        {state === 'copied'
          ? 'Copied to the clipboard'
          : state === 'failed'
            ? 'Could not copy'
            : ''}
      </span>
    </>
  );
}

// ── bar chart ──────────────────────────────────────────────────────────────────────────────────

export interface Bar {
  label: string;
  /** Short axis label shown under the bar ('' = none). */
  tick?: string;
  /** GEOMETRY ONLY (the bar's height): never printed, never summed for a label. */
  value: number;
  /** A lighter segment stacked on top (pending, still open) — geometry only, like `value`. */
  pending?: number;
  /**
   * What the labels print, taken from the API's decimal strings with the site's truncating formatter (never `toFixed`,
   * never a float sum): the bar's tooltip and the screen-reader table. Without them a label falls back to `format()`.
   */
  text?: string;
  pendingText?: string;
  totalText?: string;
}

/**
 * Plain-CSS bar chart (tokens only) with an accessible table twin: the bars are decorative (`aria-hidden`) and the
 * same values are available to screen readers as a table.
 */
export function BarChart({
  bars,
  caption,
  format = (n) => n.toFixed(2),
  height = 180,
  className,
  testId,
}: {
  bars: Bar[];
  caption: string;
  format?: (n: number) => string;
  height?: number;
  className?: string;
  testId?: string;
}) {
  const max = Math.max(0, ...bars.map((b) => b.value + (b.pending ?? 0)));
  const { top, ticks: gridTicks } = niceScale(max);
  // Every grid line and its label sit at their TRUE height (value / top), with the zero baseline labelled: the bars
  // use the same scale, so a bar of 10 reaches the line labelled 10.
  const ticks = [0, ...gridTicks];
  const at = (t: number) => `${(t / top) * 100}%`;
  return (
    <figure className={cn('flex flex-col gap-2', className)} data-testid={testId}>
      <div className="flex gap-3">
        <div
          aria-hidden
          className="relative text-caption tabular-nums text-text-tertiary"
          style={{ height }}
          data-testid="chart-axis"
        >
          {/* in-flow, invisible: gives the axis the width of its widest label */}
          <span className="invisible block h-0 leading-none">{format(top)}</span>
          <div className="absolute inset-x-0 top-0 bottom-6">
            {ticks.map((t) => (
              <span
                key={t}
                className="absolute right-0 translate-y-1/2 leading-none"
                style={{ bottom: at(t) }}
                data-tick={t}
              >
                {format(t)}
              </span>
            ))}
          </div>
        </div>
        <div className="relative min-w-0 flex-1" style={{ height }}>
          <div aria-hidden className="absolute inset-x-0 top-0 bottom-6">
            {ticks.map((t) => (
              <div
                key={t}
                className="absolute inset-x-0 border-t border-border-subtle"
                style={{ bottom: at(t) }}
              />
            ))}
          </div>
          <div
            aria-hidden
            className="absolute inset-x-0 top-0 bottom-6 flex items-end gap-[3px] tablet:gap-1"
          >
            {bars.map((b) => {
              const total = b.value + (b.pending ?? 0);
              return (
                <div
                  key={b.label}
                  className="flex h-full min-w-0 flex-1 flex-col justify-end"
                  title={`${b.label}: ${b.totalText ?? format(total)}`}
                >
                  {b.pending ? (
                    <div
                      className="w-full rounded-t-sm border border-dashed border-border-brand bg-brand-tint"
                      style={{ height: `${(b.pending / top) * 100}%` }}
                    />
                  ) : null}
                  <div
                    className={cn(
                      'w-full bg-brand',
                      b.pending ? '' : 'rounded-t-sm',
                      b.value === 0 && 'bg-border-default',
                    )}
                    style={{
                      height: `${b.value === 0 ? 0.6 : (b.value / top) * 100}%`,
                      minHeight: b.value === 0 ? 2 : 3,
                    }}
                  />
                </div>
              );
            })}
          </div>
          <div
            aria-hidden
            className="absolute inset-x-0 bottom-0 flex h-6 items-end gap-[3px] tablet:gap-1"
          >
            {bars.map((b) => (
              <span
                key={b.label}
                className="relative h-4 min-w-0 flex-1 text-caption text-text-tertiary"
              >
                <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">
                  {b.tick ?? ''}
                </span>
              </span>
            ))}
          </div>
        </div>
      </div>
      <figcaption className="sr-only">{caption}</figcaption>
      <div className="sr-only">
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th scope="col">Period</th>
              <th scope="col">DEMO credits</th>
              <th scope="col">Pending</th>
            </tr>
          </thead>
          <tbody>
            {bars.map((b) => (
              <tr key={b.label}>
                <th scope="row">{b.label}</th>
                <td>{b.text ?? format(b.value)}</td>
                <td>{b.pendingText ?? format(b.pending ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

/** Small "DEMO" pill next to a card title (DEMO marker, only in DEMO builds). */
export function CardTitleRow({
  title,
  aside,
  as: Tag = 'h2',
}: {
  title: React.ReactNode;
  aside?: React.ReactNode;
  as?: 'h2' | 'h3';
}) {
  return (
    <div className="flex items-center gap-2">
      <Tag className="text-h5 text-text-primary">{title}</Tag>
      <Demo size="s" />
      {aside && <div className="ml-auto flex items-center gap-2">{aside}</div>}
    </div>
  );
}

export { ArrowLinkText };

/** Downloads `text` as a file (CSV export of rows the player can already see). Returns false when blocked. */
export function downloadText(
  filename: string,
  text: string,
  mime = 'text/csv;charset=utf-8',
): boolean {
  try {
    const blob = new Blob([`\uFEFF${text}`], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}
