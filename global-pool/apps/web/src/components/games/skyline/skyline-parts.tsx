'use client';

import { formatAmount } from '@gp/shared/money';
import { Info, Percent } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { CreditsAmount, KitChip, useMemberPhase } from '@/components/games/kit';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useGameBets } from '@/lib/api/games';
import { cn } from '@/lib/utils';

import { INFO, isSkylineOutcome, multLabel, resultLabel, winChanceLabel, winTally, type SkylineBet } from './skyline-math';
import { SKYLINE_ROUTES } from './routes';

/** Win chance · Multiplier · Payout on win — the odds of the target in the panel (live, before you bet). */
export function LiveOdds({
  target,
  chance,
  payout,
  stake,
  className,
}: {
  /** Canonical target ('2.00') or null while it is invalid. */
  target: string | null;
  chance: string | null;
  payout: string | null;
  stake: string | null;
  className?: string;
}) {
  const tiles: [string, React.ReactNode, React.ReactNode][] = [
    ['Win chance', chance ? `${chance}%` : '—', target ? `Result ≥ ${multLabel(target)}` : 'Set a valid target'],
    ['Multiplier', target ? multLabel(target) : '—', `House edge ${INFO.houseEdgePercent}%`],
    [
      'Payout on win',
      payout ? <CreditsAmount value={payout} unit={false} /> : '—',
      stake ? `DEMO · bet ${formatAmount(stake)}` : 'DEMO credits',
    ],
  ];
  return (
    <section
      aria-label="Live odds"
      className={cn('flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary p-3 tablet:p-4', className)}
      data-testid="skyline-odds"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-label-m text-text-secondary">
          Skyline · {target ? `target ${multLabel(target)}` : 'no valid target'}
          {stake ? ` · bet ${formatAmount(stake)}` : ''}
        </p>
        <span className="flex items-center gap-2">
          <KitChip icon={Percent}>Live odds</KitChip>
          <DemoBadge size="xs" />
        </span>
      </div>
      <dl className="grid grid-cols-3 gap-2">
        {tiles.map(([l, v, sub]) => (
          <div key={l} className="flex min-w-0 flex-col gap-1 rounded-md border border-border-subtle bg-surface-default p-2.5 tablet:p-3">
            <dt className="text-[10px] font-semibold tracking-[0.06em] uppercase text-text-tertiary tablet:text-overline">{l}</dt>
            <dd className="text-body-s-strong break-words text-text-primary tablet:text-number-m">{v}</dd>
            <dd className="truncate text-caption text-text-tertiary">{sub}</dd>
          </div>
        ))}
      </dl>
      <p className="flex items-start gap-1.5 text-caption text-text-tertiary">
        <Info aria-hidden className="mt-px size-3.5 shrink-0" />
        Payout = bet × target. Win chance = 99 ÷ target. Every result is provably fair.
      </p>
    </section>
  );
}

/** The three header tiles of the mobile frame: Target · Win chance · Payout. */
export function MobileOddsTiles({ target, chance, payout }: { target: string | null; chance: string | null; payout: string | null }) {
  const tiles: [string, React.ReactNode][] = [
    ['Target', target ? multLabel(target) : '—'],
    ['Win chance', chance ? `${chance}%` : '—'],
    ['Payout', payout ? <CreditsAmount value={payout} unit={false} /> : '—'],
  ];
  return (
    <dl className="grid grid-cols-3 gap-2 tablet:hidden" data-testid="skyline-mobile-tiles">
      {tiles.map(([l, v]) => (
        <div key={l} className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2.5">
          <dt className="truncate text-caption text-text-secondary">{l}</dt>
          <dd className="truncate text-body-m-strong text-text-primary tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "Recent results": my last rounds (newest first), green when the result reached the target. */
export function RecentRounds({ onSelect, className }: { onSelect?: (bet: SkylineBet) => void; className?: string }) {
  const q = useGameBets<SkylineBet>('skyline', 1, 10);
  const phase = useMemberPhase(q);
  const items = (q.data?.items ?? []).filter((b) => isSkylineOutcome(b.outcome));
  const n = items.length;
  const tally = winTally(items);
  const sameBet = n > 0 && items.every((b) => b.stake === items[0]!.stake);
  const target = tally.target;
  return (
    <section aria-labelledby="sk-recent" className={cn('flex min-w-0 flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <h2 id="sk-recent" className="text-h5 text-text-primary">
            Recent results
          </h2>
          <p className="text-caption text-text-secondary">
            {phase === 'ready' && n > 0
              ? `Your last ${n} round${n === 1 ? '' : 's'}${target ? ` · target ${multLabel(target)}` : ''}${sameBet ? ` · bet ${formatAmount(items[0]!.stake)}` : ''}`
              : 'Your last rounds'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <DemoBadge size="xs" />
          <Button variant="link" size="s" asChild className="min-h-11 tablet:min-h-0">
            <Link href={SKYLINE_ROUTES.myRounds}>View all ›</Link>
          </Button>
        </div>
      </div>
      {phase === 'guest' ? (
        <p className="text-body-s text-text-tertiary">Sign in to see your results.</p>
      ) : phase === 'loading' ? (
        <Skeleton className="h-9 w-full" />
      ) : q.isError ? (
        <p className="text-body-s text-text-danger" role="alert">
          Couldn’t load your recent rounds.{' '}
          <button type="button" className="underline" onClick={() => void q.refetch()}>
            Try again
          </button>
        </p>
      ) : n ? (
        <>
          <ul className="no-scrollbar flex gap-1.5 overflow-x-auto" aria-label="Your last rounds, newest first">
            {items.map((b, i) => (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => onSelect?.(b)}
                  className={cn(
                    'inline-flex h-11 min-w-11 items-center rounded-full border px-3 text-label-s tabular-nums focus-visible:outline-2 focus-visible:outline-border-focus tablet:h-9',
                    b.win ? 'border-border-brand bg-brand-tint text-text-brand' : 'border-border-danger bg-status-danger-tint text-text-danger',
                    i === 0 && 'ring-2 ring-border-focus',
                  )}
                  aria-label={`${b.ref}: ${resultLabel(b)}, ${b.win ? 'win' : 'no win'} — verify`}
                >
                  {resultLabel(b)}
                </button>
              </li>
            ))}
          </ul>
          <p className="flex items-start gap-1.5 text-caption text-text-secondary" data-testid="skyline-recent-note">
            <Info aria-hidden className="mt-px size-3.5 shrink-0" />
            {target
              ? `Won ${tally.wins} of ${tally.total} at a ${multLabel(target)} target (${winChanceLabel(target)}% each time) — results are independent and set by your seeds.`
              : `Won ${tally.wins} of ${tally.total} — every round is independent and set by your seeds.`}
          </p>
        </>
      ) : (
        <p className="text-body-s text-text-tertiary">No rounds yet — place a bet and it appears here.</p>
      )}
    </section>
  );
}
