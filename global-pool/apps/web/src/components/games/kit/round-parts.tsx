'use client';

import { formatTimeUTC } from '@gp/shared/format';
import { CircleCheck, RefreshCw, ShieldCheck, WifiOff } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { cn } from '@/lib/utils';

import { CreditsAmount } from './parts';

/** One stat tile above the stage ("Current multiplier 1.71×"). Amounts carry the DEMO unit. */
export interface RoundStat {
  id: string;
  label: string;
  value: string;
  tone?: 'neutral' | 'brand' | 'danger';
  /** The value is a DEMO credit amount (a raw decimal string — formatted with the unit when rendered). */
  credits?: boolean;
  /** Show a +/− sign (net results). */
  signed?: boolean;
  /** Shorter value for < 768 ("1.99×" instead of "1.99× · 85.71%"). */
  short?: string;
}

/** The row of stat tiles (4 ≥ 768, the first 3 on mobile — the 390 frames). */
export function StatTiles({ tiles, className }: { tiles: RoundStat[]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-3 gap-2 tablet:grid-cols-4 tablet:gap-3', className)} data-testid="round-stats">
      {tiles.map((t, i) => (
        <div
          key={t.id}
          data-stat={t.id}
          className={cn(
            'flex min-w-0 flex-col gap-1 rounded-lg border border-border-subtle bg-surface-default px-3 py-2.5 tablet:px-4 tablet:py-3',
            i === 3 && 'hidden tablet:flex',
          )}
        >
          <dt className="text-caption text-text-secondary">{t.label}</dt>
          <dd
            className={cn(
              'line-clamp-2 text-number-s break-words',
              t.tone === 'brand' && 'text-text-brand',
              t.tone === 'danger' && 'text-text-danger',
              (!t.tone || t.tone === 'neutral') && 'text-text-primary',
            )}
          >
            {t.credits ? (
              <CreditsAmount value={t.value} signed={t.signed} />
            ) : t.short ? (
              <>
                <span className="tablet:hidden">{t.short}</span>
                <span className="hidden tablet:inline">{t.value}</span>
              </>
            ) : (
              t.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** "Round VS-30418 · nonce 418 · seeds committed" + Verify (the footer line of the bet panel). */
export function RoundRefLine({
  noun,
  refText,
  nonce,
  state,
  onVerify,
}: {
  noun: 'Round' | 'Run';
  /** The round reference ("VS-10001") — null before the first round. */
  refText: string | null;
  nonce: number | null;
  /** committed = still in play / secret · settled = ready to verify. */
  state: 'idle' | 'committed' | 'settled';
  onVerify?: () => void;
}) {
  const text =
    state === 'idle'
      ? nonce !== null
        ? `Next ${noun.toLowerCase()} uses nonce ${nonce} · seed hash committed`
        : 'Seeds are committed before every round'
      : `${noun} ${refText ?? ''} · nonce ${nonce ?? '—'} · ${state === 'settled' ? 'ready to verify' : 'seeds committed'}`;
  return (
    <div className="flex items-center gap-2 text-caption text-text-secondary" data-testid="round-ref">
      <ShieldCheck aria-hidden className="size-4 shrink-0 text-icon-brand" />
      <span className="min-w-0 flex-1">{text}</span>
      {state === 'settled' && onVerify && (
        <Button variant="link" size="s" className="min-h-11 shrink-0 tablet:min-h-8" onClick={onVerify}>
          Verify
        </Button>
      )}
    </div>
  );
}

/** "Reconnected — round VS-10001 restored" (an open round recovered from the server after a reload / another tab). */
export function RoundRestoredBanner({
  noun,
  refText,
  at,
  onDismiss,
}: {
  noun: 'round' | 'run';
  refText: string;
  at: string;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border-brand bg-brand-tint-subtle px-4 py-3"
      data-testid="round-restored"
    >
      <CircleCheck aria-hidden className="size-5 shrink-0 text-icon-brand" />
      <p className="min-w-0 flex-1 text-body-s text-text-primary">
        <strong className="font-semibold">
          Reconnected — {noun} {refText} restored.
        </strong>{' '}
        <span className="text-text-secondary">
          It was held on the server exactly as you left it (started {formatTimeUTC(at)}). It’s your move.
        </span>
      </p>
      <Button variant="ghost" size="s" className="min-h-11 tablet:min-h-8" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}

/** Next automatic retry countdown for the connection card (from the runner's back-off). */
export function useRetryIn(active: boolean, attempt: number): number | null {
  const [left, setLeft] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!active || attempt < 1) {
      setLeft(null);
      return;
    }
    const total = Math.min(8, 2 ** Math.max(0, attempt - 2));
    const started = Date.now();
    setLeft(total);
    const t = window.setInterval(() => setLeft(Math.max(0, total - Math.floor((Date.now() - started) / 1000))), 250);
    return () => window.clearInterval(t);
  }, [active, attempt]);
  return left;
}

/**
 * Connection lost — the round is safe (DI-07 / BJ-08 pattern): the request is sent again with the same key, so it is applied
 * at most once. `attempt` null = a request whose answer never arrived (offer "Reload round" instead of "Retry now").
 */
export function RoundConnectionCard({
  noun,
  refText,
  what,
  attempt,
  max,
  nextInSeconds,
  onRetry,
  retryLabel,
}: {
  noun: 'round' | 'run';
  refText: string | null;
  /** "3 gems found · 1.47× · bet 10.00 DEMO" */
  what: string | null;
  attempt: number | null;
  max: number;
  nextInSeconds: number | null;
  onRetry: () => void;
  retryLabel?: string;
}) {
  return (
    <div
      role="alert"
      className="flex w-full max-w-[460px] flex-col gap-4 rounded-xl border border-border-subtle bg-surface-overlay p-5 shadow-elevation-4"
      data-testid="round-connection-lost"
    >
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-lg bg-status-warning-tint text-text-warning">
          <WifiOff aria-hidden className="size-5" />
        </span>
        <h2 className="text-h4 text-text-primary">Connection lost — your {noun} is safe</h2>
      </div>
      <p className="text-body-s text-text-secondary">
        {refText
          ? `${noun === 'run' ? 'Run' : 'Round'} ${refText} is held on our server as of your last confirmed move${what ? `: ${what}` : ''}. Your latest request is sent again with the same key, so it is applied at most once.`
          : 'Your request is sent again with the same request key, so it is applied at most once whatever happens to your connection.'}
      </p>
      <dl className="flex flex-col gap-2 rounded-lg bg-bg-secondary p-3 text-body-s">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-text-secondary">Reconnecting</dt>
          <dd className="text-body-s-strong text-text-primary">
            {attempt ? `Attempt ${attempt} of ${max}` : 'Waiting for the network'}
            {nextInSeconds !== null ? ` · next try in ${nextInSeconds} s` : ''}
          </dd>
        </div>
        {refText && (
          <div className="flex items-center justify-between gap-3">
            <dt className="text-text-secondary">{noun === 'run' ? 'Run' : 'Round'}</dt>
            <dd className="flex items-center gap-1.5 text-body-s-strong text-text-primary">
              {refText} · waiting for your move <DemoBadge size="xs" />
            </dd>
          </div>
        )}
      </dl>
      <Button variant="secondary" size="l" className="min-h-12" onClick={onRetry} leadingIcon={<RefreshCw aria-hidden />}>
        {retryLabel ?? 'Retry now'}
      </Button>
      <p className="text-caption text-text-tertiary">
        Can’t reconnect? Reopen this game on any device to finish the {noun} — an open {noun} stays on the server until you
        finish it, and every move is checked against the published rules.
      </p>
    </div>
  );
}

// ── sub-page frame (My rounds · Fairness) ───────────────────────────────────────────────────────

export interface RoundTab {
  id: string;
  label: string;
  href: string;
  count?: number;
}

/** Play · My rounds · Fairness · Rules & payouts tab row of a game's sub-pages. */
export function RoundTabs({
  name,
  tabs,
  active,
  className,
}: {
  name: string;
  tabs: RoundTab[];
  active: string;
  className?: string;
}) {
  return (
    <nav aria-label={name} className={cn('no-scrollbar -mx-4 overflow-x-auto px-4 tablet:mx-0 tablet:px-0', className)}>
      <ul className="flex min-w-max gap-6 border-b border-border-subtle">
        {tabs.map((t) => (
          <li key={t.id}>
            <Link
              href={t.href}
              aria-current={t.id === active ? 'page' : undefined}
              className={cn(
                'relative inline-flex h-12 items-center gap-2 text-label-l text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-2 focus-visible:outline-border-focus',
                t.id === active &&
                  'text-text-primary after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-brand',
              )}
            >
              {t.label}
              {t.count !== undefined && t.count > 0 && (
                <span className="rounded-full bg-brand px-1.5 py-px text-[11px] font-semibold text-text-on-primary tabular-nums">
                  {t.count}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
