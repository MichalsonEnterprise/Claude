'use client';

import { formatDateTimeUTC } from '@gp/shared/format';
import { formatAmount } from '@gp/shared/money';
import { CircleCheck, CircleMinus, Info, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { CreditsAmount, toneOfNet, useMemberPhase } from '@/components/games/kit';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useGameBets } from '@/lib/api/games';
import { cn } from '@/lib/utils';

import {
  RISK_LABEL,
  ballLabel,
  ballResult,
  bucketChance,
  isPinfallOutcome,
  returnedSummary,
  type BallResult,
  type PinfallBet,
} from './pinfall-math';
import { PINFALL_ROUTES } from './routes';

/** One of the four stage tiles (Board · Balls in play · Stake at risk · Previous / This ball). */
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
    <div className={cn('flex min-w-0 flex-col gap-0.5 rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2.5 tablet:px-4 tablet:py-3', className)}>
      <dt className="truncate text-caption text-text-secondary">{label}</dt>
      <dd className={cn('text-body-m-strong text-text-primary tabular-nums tablet:text-h5', tone)} data-testid={testId}>
        {value}
      </dd>
      {sub && <dd className="text-caption tabular-nums">{sub}</dd>}
    </div>
  );
}

const BANNER: Record<BallResult, { box: string; icon: React.ReactNode; netLabel: string }> = {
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
};

/**
 * Result of the LANDED ball (never shown before the ball rests). A bucket under 1× is not called a win: the banner
 * says what came back and that it is less than the bet.
 */
export function BallBanner({ bet, onVerify, className }: { bet: PinfallBet; onVerify?: () => void; className?: string }) {
  const result = ballResult(bet.net);
  const b = BANNER[result];
  const o = isPinfallOutcome(bet.outcome) ? bet.outcome : null;
  const headline =
    result === 'profit' ? (
      <>
        You won <CreditsAmount value={bet.payout} />
      </>
    ) : result === 'even' ? (
      <>
        Bet back — <CreditsAmount value={bet.payout} />
      </>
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
      data-result={result}
      className={cn('flex w-full flex-col gap-3 rounded-xl border p-4', b.box, className)}
    >
      <div className="flex items-start gap-3">
        {b.icon}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-body-m-strong text-text-primary">{headline}</p>
          <p className="text-caption text-text-secondary">
            {o
              ? `Pinfall · bucket ${o.bucket + 1} of ${o.rows + 1} · ${ballLabel(bet)} · chance ${bucketChance(o.rows, o.bucket)}%`
              : 'Pinfall'}
          </p>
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
          Ball {bet.ref} · {formatDateTimeUTC(bet.settledAt ?? bet.createdAt)}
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

const PILL: Record<BallResult, string> = {
  profit: 'border-border-brand bg-brand-tint text-text-brand',
  even: 'border-border-default bg-surface-raised text-text-primary',
  below: 'border-status-warning bg-status-warning-tint text-text-warning',
};

/** "Recent results": my last balls (newest first) coloured by net — profit · bet back · less than the bet. */
export function RecentBalls({ onSelect, className }: { onSelect?: (bet: PinfallBet) => void; className?: string }) {
  const q = useGameBets<PinfallBet>('pinfall', 1, 10);
  const phase = useMemberPhase(q);
  const items = (q.data?.items ?? []).filter((b) => isPinfallOutcome(b.outcome));
  const n = items.length;
  const same =
    n > 0 &&
    items.every(
      (b) =>
        isPinfallOutcome(b.outcome) &&
        isPinfallOutcome(items[0]!.outcome) &&
        b.outcome.rows === items[0]!.outcome.rows &&
        b.outcome.risk === items[0]!.outcome.risk &&
        b.stake === items[0]!.stake,
    );
  const first = items[0] && isPinfallOutcome(items[0].outcome) ? items[0].outcome : null;
  const sum = returnedSummary(items);
  return (
    <section aria-labelledby="pf-recent" className={cn('flex min-w-0 flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <h2 id="pf-recent" className="text-h5 text-text-primary">
            Recent results
          </h2>
          <p className="text-caption text-text-secondary">
            {phase === 'ready' && n > 0
              ? `Your last ${n} ball${n === 1 ? '' : 's'}${same && first ? ` · ${first.rows} rows · ${RISK_LABEL[first.risk]} · ${formatAmount(items[0]!.stake)} each` : ''}`
              : 'Your last balls'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <DemoBadge size="xs" />
          <Button variant="link" size="s" asChild className="min-h-11 tablet:min-h-0">
            <Link href={PINFALL_ROUTES.myBalls}>View all ›</Link>
          </Button>
        </div>
      </div>
      {phase === 'guest' ? (
        <p className="text-body-s text-text-tertiary">Sign in to see your results.</p>
      ) : phase === 'loading' ? (
        <Skeleton className="h-9 w-full" />
      ) : q.isError ? (
        <p className="text-body-s text-text-danger" role="alert">
          Couldn’t load your recent balls.{' '}
          <button type="button" className="underline" onClick={() => void q.refetch()}>
            Try again
          </button>
        </p>
      ) : n ? (
        <>
          <ul className="no-scrollbar flex gap-1.5 overflow-x-auto" aria-label="Your last balls, newest first">
            {items.map((b, i) => (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => onSelect?.(b)}
                  className={cn(
                    'inline-flex h-11 min-w-11 items-center rounded-full border px-3 text-label-s tabular-nums focus-visible:outline-2 focus-visible:outline-border-focus tablet:h-9',
                    PILL[ballResult(b.net)],
                    i === 0 && 'ring-2 ring-border-focus',
                  )}
                  aria-label={`${b.ref}: ${ballLabel(b)}, ${RESULT_WORD[ballResult(b.net)]} — verify`}
                >
                  {ballLabel(b)}
                </button>
              </li>
            ))}
          </ul>
          <p className="flex items-start gap-1.5 text-caption text-text-secondary" data-testid="pinfall-recent-note">
            <Info aria-hidden className="mt-px size-3.5 shrink-0" />
            {n} ball{n === 1 ? '' : 's'} returned {formatAmount(sum.returned)} DEMO on {formatAmount(sum.staked)} staked — each path is independent and set by your seeds.
          </p>
        </>
      ) : (
        <p className="text-body-s text-text-tertiary">No balls yet — drop one and it appears here.</p>
      )}
    </section>
  );
}

const RESULT_WORD: Record<BallResult, string> = { profit: 'profit', even: 'bet back', below: 'less than the bet' };
