'use client';

/**
 * Stage pieces shared by instant games whose result is a pick on a published table (Fortune Ring, Pool Keno, …):
 * the stage tile, the result banner for ANY net result (profit · bet back · nothing back) and the "Recent results"
 * strip of the player's last bets. Everything here states a settled bet only — the callers hand over the bet whose
 * animation has LANDED (no early reveal). DEMO credits only — no cash value.
 */
import { formatDateTimeUTC } from '@gp/shared/format';
import { formatAmount, money } from '@gp/shared/money';
import { CircleCheck, CircleMinus, CircleX, Info, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useGameBets, type GameBetView } from '@/lib/api/games';
import { cn } from '@/lib/utils';

import type { NetClass } from './instant-pages';
import { CreditsAmount, toneOfNet } from './parts';
import { useMemberPhase } from './use-member-phase';

/** One of the stage tiles ("Ring" · "Stake" · "Status" · "Previous spin"). */
export function StageTile({
  label,
  value,
  sub,
  tone,
  testId,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: string;
  testId?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-0.5 rounded-lg border border-border-subtle bg-bg-secondary px-2.5 py-2.5 tablet:px-4 tablet:py-3',
        className,
      )}
    >
      <dt className="truncate text-caption text-text-secondary">{label}</dt>
      <dd className={cn('text-body-s-strong text-text-primary tabular-nums tablet:text-h5', tone)} data-testid={testId}>
        {value}
      </dd>
      {sub && <dd className="text-caption tabular-nums">{sub}</dd>}
    </div>
  );
}

/** Text tone of a net result: profit brand-green · bet back neutral · nothing / less back red (words always say it too). */
export function netTone(net: string): string {
  const c = netClassOf(net);
  return c === 'profit' ? 'text-text-brand' : c === 'even' ? 'text-text-primary' : 'text-text-danger';
}

/** Net result in words that never call a partial return a "win": profit · bet back · less than / nothing back. */
export function netClassOf(net: string): NetClass {
  try {
    const n = money(net);
    return n.gt(0) ? 'profit' : n.isZero() ? 'even' : 'below';
  } catch {
    return 'below';
  }
}

/** "profit" · "bet back" · "no win" (nothing came back) · "less than the bet" (a part came back). */
export function netWord(bet: Pick<GameBetView, 'net' | 'payout'>): string {
  const c = netClassOf(bet.net);
  if (c === 'profit') return 'profit';
  if (c === 'even') return 'bet back';
  return money(bet.payout).isZero() ? 'no win' : 'less than the bet';
}

const BANNER: Record<NetClass | 'none', { box: string; icon: React.ReactNode; netLabel: string }> = {
  profit: {
    box: 'border-border-brand bg-brand-tint-subtle',
    icon: <CircleCheck aria-hidden className="size-6 shrink-0 text-icon-brand" />,
    netLabel: 'Net profit',
  },
  even: {
    box: 'border-border-default bg-surface-default',
    icon: <CircleMinus aria-hidden className="size-6 shrink-0 text-icon-muted" />,
    netLabel: 'Net result',
  },
  below: {
    box: 'border-status-warning bg-status-warning-tint',
    icon: <CircleMinus aria-hidden className="size-6 shrink-0 text-text-warning" />,
    netLabel: 'Net result',
  },
  none: {
    box: 'border-border-danger bg-status-danger-tint',
    icon: <CircleX aria-hidden className="size-6 shrink-0 text-text-danger" />,
    netLabel: 'Net loss',
  },
};

/**
 * Result of the LANDED bet: "You won 30.00 DEMO" · "Bet back" · "No win this spin" — icon + words + net (never colour
 * alone), reference, time and Verify. `noun` is the bet in the player's words ("spin", "draw").
 */
export function InstantResultBanner({
  bet,
  noun,
  detail,
  onVerify,
  className,
}: {
  bet: GameBetView;
  noun: string;
  detail: string;
  onVerify?: () => void;
  className?: string;
}) {
  const cls = netClassOf(bet.net);
  const nothing = cls === 'below' && money(bet.payout).isZero();
  const b = BANNER[nothing ? 'none' : cls];
  const headline =
    cls === 'profit' ? (
      <>
        You won <CreditsAmount value={bet.payout} />
      </>
    ) : cls === 'even' ? (
      <>
        Bet back — <CreditsAmount value={bet.payout} />
      </>
    ) : nothing ? (
      `No win this ${noun}`
    ) : (
      <>
        <CreditsAmount value={bet.payout} /> back — less than your bet
      </>
    );
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="result-banner"
      data-result={nothing ? 'none' : cls}
      className={cn('flex w-full flex-col gap-3 rounded-xl border p-4', b.box, className)}
    >
      <div className="flex items-start gap-3">
        {b.icon}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-body-m-strong text-text-primary">{headline}</p>
          <p className="text-caption text-text-secondary">{detail}</p>
        </div>
        <div className="flex flex-col items-end">
          <span className={cn('text-number-s', toneOfNet(bet.net))}>
            <CreditsAmount value={bet.net} signed />
          </span>
          <span className="text-caption text-text-tertiary">{b.netLabel}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-2 text-caption text-text-tertiary">
        <DemoBadge size="xs" />
        <span>
          {noun.charAt(0).toUpperCase() + noun.slice(1)} {bet.ref} · {formatDateTimeUTC(bet.settledAt ?? bet.createdAt)}
        </span>
        {onVerify && (
          <Button variant="link" size="s" className="ml-auto min-h-11 tablet:min-h-0" onClick={onVerify} leadingIcon={<ShieldCheck aria-hidden />}>
            Verify result
          </Button>
        )}
      </div>
    </div>
  );
}

const PILL: Record<NetClass, string> = {
  profit: 'border-border-brand bg-brand-tint text-text-brand',
  even: 'border-border-default bg-surface-raised text-text-primary',
  below: 'border-border-danger bg-status-danger-tint text-text-danger',
};

/**
 * "Recent results": the player's last bets (newest first) as pills coloured by NET result, a one-line note and a
 * "View all" link. Members only (guests see a sign-in line, never a skeleton). `include` drops rows that are not in the
 * game's published format (legacy DEMO records) so no pill is drawn for something that cannot be replayed.
 */
export function RecentStrip<B extends GameBetView>({
  slug,
  id,
  noun,
  nounPlural,
  subtitle,
  pill,
  note,
  include,
  viewAllHref,
  onSelect,
  className,
}: {
  slug: string;
  /** Unique id of the section heading (aria-labelledby) — a page may render the strip twice (mobile / desktop). */
  id: string;
  noun: string;
  nounPlural: string;
  /** "Your last 7 spins · Medium · 30 segments · 10.00 each" (receives the rows shown). */
  subtitle: (items: B[]) => string;
  /** Pill text of one bet ("1.50×", "3 hits · 2.50×"). */
  pill: (bet: B) => string;
  /** One-line note under the pills. */
  note: (items: B[]) => string;
  include?: (bet: B) => boolean;
  viewAllHref: string;
  onSelect?: (bet: B) => void;
  className?: string;
}) {
  const q = useGameBets<B>(slug, 1, 10);
  const phase = useMemberPhase(q);
  const items = (q.data?.items ?? []).filter((b) => (include ? include(b) : true));
  const n = items.length;
  return (
    <section
      aria-labelledby={id}
      data-testid="recent-strip"
      className={cn('flex min-w-0 flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5', className)}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <h2 id={id} className="text-h5 text-text-primary">
            Recent results
          </h2>
          <p className="text-caption text-text-secondary">
            {phase === 'ready' && n > 0 ? subtitle(items) : `Your last ${nounPlural}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <DemoBadge size="xs" />
          <Button variant="link" size="s" asChild className="min-h-11 tablet:min-h-0">
            <Link href={viewAllHref}>View all ›</Link>
          </Button>
        </div>
      </div>
      {phase === 'guest' ? (
        <p className="text-body-s text-text-tertiary">Sign in to see your results.</p>
      ) : phase === 'loading' ? (
        <Skeleton className="h-9 w-full" />
      ) : q.isError ? (
        <p className="text-body-s text-text-danger" role="alert">
          Couldn’t load your recent {nounPlural}.{' '}
          <button type="button" className="min-h-11 underline tablet:min-h-0" onClick={() => void q.refetch()}>
            Try again
          </button>
        </p>
      ) : n ? (
        <>
          <ul className="no-scrollbar flex gap-1.5 overflow-x-auto" aria-label={`Your last ${nounPlural}, newest first`}>
            {items.map((b, i) => (
              <li key={b.id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => onSelect?.(b)}
                  className={cn(
                    'inline-flex h-11 min-w-11 items-center whitespace-nowrap rounded-full border px-3 text-label-s tabular-nums focus-visible:outline-2 focus-visible:outline-border-focus tablet:h-9',
                    PILL[netClassOf(b.net)],
                    i === 0 && 'ring-2 ring-border-focus',
                  )}
                  aria-label={`${b.ref}: ${pill(b)}, ${netWord(b)} — verify`}
                >
                  {pill(b)}
                </button>
              </li>
            ))}
          </ul>
          <p className="flex items-start gap-1.5 text-caption text-text-secondary" data-testid="recent-note">
            <Info aria-hidden className="mt-px size-3.5 shrink-0" />
            {note(items)}
          </p>
        </>
      ) : (
        <p className="text-body-s text-text-tertiary">No {nounPlural} yet — play one {noun} and it appears here.</p>
      )}
    </section>
  );
}

/** Sum of stakes / payouts of the bets shown (decimal strings), for "7 draws returned 7.20 on 7.00 staked". */
export function returnedOf(bets: readonly Pick<GameBetView, 'stake' | 'payout'>[]): { staked: string; returned: string } {
  let staked = money(0);
  let returned = money(0);
  for (const b of bets) {
    staked = staked.plus(money(b.stake));
    returned = returned.plus(money(b.payout));
  }
  return { staked: formatAmount(staked.toFixed(2)), returned: formatAmount(returned.toFixed(2)) };
}
