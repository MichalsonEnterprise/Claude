'use client';

import { formatDateTimeUTC, formatTimeUTC } from '@gp/shared/format';
import {
  Ban,
  CircleAlert,
  Clock,
  History,
  LogIn,
  PauseCircle,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { countryName } from '@/components/auth/countries';
import type { RegulatoryContext, RegulatoryKind } from '@/components/compliance/regulatory-copy';
import { RegulatoryNotice, RegulatoryState } from '@/components/compliance/regulatory-state';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { Skeleton } from '@/components/ui/skeleton';
import type { GameError } from '@/lib/api/games';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { CreditsAmount, credits as fmt } from './parts';
import {
  NEUTRAL_PAUSE_COPY,
  blockedNoticeCopy,
  exclusionKindUnknown,
  holdOf,
  lossLimitFunds,
  type BlockKind,
  type WithdrawalsHold,
} from './paused-copy';
import { GAMES_ROUTES } from './registry';
import { useWithdrawalsHold, type DemoLossLimit, type GameGateState } from './use-game-gate';

type Tone = 'info' | 'warning' | 'danger';

const TONE: Record<Tone, string> = {
  info: 'bg-status-info-tint text-text-info',
  warning: 'bg-status-warning-tint text-text-warning',
  danger: 'bg-status-danger-tint text-text-danger',
};

export interface NoticeFact {
  label: string;
  value: React.ReactNode;
  demo?: boolean;
}

/** Floating prompt card (DI-07): icon tile, title, body, facts, note, actions. */
export function PromptCard({
  icon: Icon,
  tone = 'info',
  title,
  body,
  facts,
  note,
  actions,
  className,
  live = 'polite',
  regulatoryState,
}: {
  icon: LucideIcon;
  tone?: Tone;
  title: string;
  body: React.ReactNode;
  facts?: NoticeFact[];
  note?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  live?: 'polite' | 'assertive';
  /** Marks an ERR-05-style card that has no shared RegulatoryState kind (`data-regulatory-state`, for tests). */
  regulatoryState?: string;
}) {
  return (
    <div
      role={live === 'assertive' ? 'alert' : 'status'}
      data-regulatory-state={regulatoryState}
      className={cn(
        'flex w-full max-w-[440px] flex-col gap-4 rounded-xl border border-border-subtle bg-surface-overlay p-5 shadow-elevation-4 tablet:p-6',
        className,
      )}
    >
      <span className={cn('flex size-12 items-center justify-center rounded-lg', TONE[tone])}>
        <Icon aria-hidden className="size-6" />
      </span>
      <div className="flex flex-col gap-2">
        <h2 className="text-h4 text-text-primary">{title}</h2>
        <div className="text-body-s text-text-secondary">{body}</div>
      </div>
      {facts && facts.length > 0 && (
        <dl className="flex flex-col gap-2 rounded-md bg-bg-secondary p-3">
          {facts.map((f) => (
            <div key={f.label} className="flex items-center justify-between gap-3 text-body-s">
              <dt className="text-text-secondary">{f.label}</dt>
              <dd className="flex items-center gap-1.5 text-body-s-strong text-text-primary tabular-nums">
                {f.value}
                {f.demo && <DemoBadge size="xs" />}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {note && <p className="text-caption text-text-tertiary">{note}</p>}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export type GameNoticeKind =
  | 'guest'
  | 'onboarding'
  | 'region'
  | 'self_excluded'
  | 'blocked'
  | 'time_limit'
  | 'loss_limit'
  | 'offline'
  | 'reconnecting';

export interface GameNoticeProps {
  kind: GameNoticeKind;
  gameName: string;
  regionName?: string | null;
  exclusionEndsAt?: string | null;
  /** From the gate: a cooling-off break or a self-exclusion (ERR-05 copy for each). */
  exclusionKind?: 'cooling_off' | 'self_exclusion' | null;
  /** From the gate: why `blocked` applies (suspension vs a gaming block) — the copy says only what is true. */
  blockedKind?: BlockKind | null;
  /**
   * From the gate (`gate.withdrawals`): what is known about an AML withdrawals hold. Only `clear` lets the copy say
   * withdrawals stay available / aren't affected; `held` and `unknown` (status still loading, failed, or the caller
   * forgot to pass it) never do — an absent prop is "unknown", not "no hold" (P5-COPY-b).
   */
  withdrawals?: WithdrawalsHold;
  /** Older boolean form of {@link GameNoticeProps.withdrawals} (known: `true` = held, `false` = clear). */
  withdrawalsPaused?: boolean;
  lossLimit?: DemoLossLimit | null;
  /** reconnecting: attempt n of max, bet ref / stake, retry handler. */
  reconnect?: { attempt: number; max: number; stake?: string; sentAt?: string | null; onRetry: () => void };
  onRetry?: () => void;
  className?: string;
}

const ACTION = 'min-h-11 tablet:min-h-10';

/** The gate fields every {@link GameNotice} needs — spread them (`<GameNotice kind=… {...gateNoticeProps(gate)} />`). */
export function gateNoticeProps(
  gate: Pick<
    GameGateState,
    | 'regionName'
    | 'exclusionEndsAt'
    | 'exclusionKind'
    | 'blockedKind'
    | 'withdrawals'
    | 'lossLimit'
  >,
): Pick<
  GameNoticeProps,
  | 'regionName'
  | 'exclusionEndsAt'
  | 'exclusionKind'
  | 'blockedKind'
  | 'withdrawals'
  | 'lossLimit'
> {
  return {
    regionName: gate.regionName,
    exclusionEndsAt: gate.exclusionEndsAt,
    exclusionKind: gate.exclusionKind,
    blockedKind: gate.blockedKind,
    withdrawals: gate.withdrawals,
    lossLimit: gate.lossLimit,
  };
}

/** ERR-05 card over the dimmed stage (same frame as {@link PromptCard}). */
const REGULATORY_CARD = 'w-full max-w-[520px] border-border-subtle bg-surface-overlay shadow-elevation-4 tablet:p-6';

/**
 * ERR-05 kind + context for a refused bet (451 region · SELF_EXCLUDED break / self-exclusion · REAL_MONEY_DISABLED
 * licence), else null. The copy then comes from the shared compliance set — never a bypass hint.
 */
export function regulatoryOfGameError(e: GameError): { kind: RegulatoryKind; ctx: RegulatoryContext } | null {
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  if (e.kind === 'region') {
    // the API sends the ISO code (`details.country`): show the country's name, never a reason or a workaround
    const code = str(e.details.country);
    const name = str(e.details.countryName) ?? (code && /^[A-Z]{2}$/.test(code) ? countryName(code) : null);
    return { kind: 'region', ctx: { countryName: name } };
  }
  if (e.kind === 'self_excluded')
    return {
      kind: e.details.kind === 'cooling_off' ? 'cooling_off' : 'self_excluded',
      ctx: { endsAt: str(e.details.endsAt) },
    };
  if (e.kind === 'real_money') return { kind: 'licence', ctx: { product: 'Real-money play' } };
  return null;
}

/**
 * Bet-panel notice for a refused bet: the ERR-05 regulatory notice for region / self-exclusion / licence refusals,
 * otherwise the kit's panel notice with the server's message and request reference.
 */
export function RefusalNotice({
  error,
  title,
  tone,
  note,
}: {
  error: GameError;
  /** e.g. "This roll wasn’t placed". */
  title: string;
  tone?: Tone;
  /** Appended after the message (e.g. "Nothing has been charged."). */
  note?: string;
}) {
  const hold = useWithdrawalsHold();
  const reg = regulatoryOfGameError(error);
  // The region notice says "your account and funds are not affected" unless a hold is passed: only with a KNOWN status
  // (a hold, or none) — while the account status is unknown the refusal shows the server's own message (P5-COPY-b).
  if (reg && !(reg.kind === 'region' && hold === 'unknown'))
    return <RegulatoryNotice kind={reg.kind} ctx={{ ...reg.ctx, withdrawalsPaused: hold === 'held' }} />;
  return (
    <PanelNotice
      tone={tone ?? (error.kind === 'loss_limit' || error.kind === 'self_excluded' ? 'warning' : 'danger')}
      title={title}
    >
      {error.message}
      {error.requestId ? ` · ref ${error.requestId}` : ''}
      {note ? ` ${note}` : ''}
    </PanelNotice>
  );
}

/** The blocking states every game shows over its stage (guest, region, self-exclusion, limits, connection). */
export function GameNotice({
  kind,
  gameName,
  regionName,
  exclusionEndsAt,
  exclusionKind,
  blockedKind,
  withdrawals,
  withdrawalsPaused,
  lossLimit,
  reconnect,
  onRetry,
  className,
}: GameNoticeProps) {
  const auth = useAuth();
  const here = typeof window !== 'undefined' ? window.location.pathname : '/games';
  const hold = withdrawals ?? holdOf(withdrawalsPaused);
  /**
   * "Play is paused on your account" — says only what is certain: used when the kind / end date of a break is not known
   * yet (P4-G04) and when the withdrawals-hold status is not known, so no card claims "Withdraw your balance" / "your
   * funds are not affected" next to a hold it has not checked (P5-COPY-b).
   */
  const neutralPause = (
    <PromptCard
      className={cn(REGULATORY_CARD, className)}
      icon={PauseCircle}
      tone="warning"
      live="assertive"
      title={NEUTRAL_PAUSE_COPY.title}
      body={NEUTRAL_PAUSE_COPY.body}
      actions={
        <>
          {onRetry && (
            <Button variant="secondary" className={ACTION} onClick={onRetry} leadingIcon={<RefreshCw aria-hidden />}>
              Check again
            </Button>
          )}
          <Button variant="ghost" asChild className={ACTION}>
            <Link href={GAMES_ROUTES.wallet}>Open your wallet</Link>
          </Button>
          <Button variant="ghost" asChild className={ACTION}>
            <Link href={GAMES_ROUTES.support}>Contact support</Link>
          </Button>
        </>
      }
      regulatoryState="paused_unknown"
    />
  );
  switch (kind) {
    case 'guest':
      return (
        <PromptCard
          className={className}
          icon={LogIn}
          title={`Sign in to play ${gameName}`}
          body="Signed-in players get 1,000.00 DEMO credits to try every original game. DEMO credits have no cash value — they can’t be bought, withdrawn or exchanged."
          note="18+ · permitted jurisdictions only · you can lose your stake."
          actions={
            <>
              <Button className={ACTION} onClick={() => (auth.openAuth ? auth.openAuth('sign-in', { next: here }) : auth.signIn())} leadingIcon={<LogIn aria-hidden />}>
                Sign in
              </Button>
              <Button variant="secondary" className={ACTION} onClick={() => (auth.openAuth ? auth.openAuth('sign-up', { next: here }) : auth.signUp())}>
                Create account
              </Button>
            </>
          }
        />
      );
    case 'onboarding':
      return (
        <PromptCard
          className={className}
          icon={UserCheck}
          title="Finish setting up your account"
          body="Confirm your age, jurisdiction and the terms before any game. Nothing is pre-ticked."
          actions={
            <Button asChild className={ACTION}>
              <Link href={`/onboarding?next=${encodeURIComponent(here)}`}>Continue setup</Link>
            </Button>
          }
        />
      );
    case 'region':
      // ERR-05 regional restriction (shared compliance copy: withdraw first, no bypass hints) — composed from the KNOWN
      // withdrawals state; the account-status call that proves the region also answers the hold, so unknown is a stopgap
      if (hold === 'unknown') return neutralPause;
      return (
        <RegulatoryState
          kind="region"
          ctx={{ countryName: regionName ?? null, withdrawalsPaused: hold === 'held' }}
          layout="card"
          className={cn(REGULATORY_CARD, className)}
        />
      );
    case 'self_excluded':
      // The gate knows play is paused for a break / self-exclusion but not (yet) which one, nor when it ends
      // (account-status / responsible-gaming still loading or failed) — or not whether a withdrawals hold applies
      // (account-status loading or failed: the gate shows the break from the credits before that answer): say only what is
      // known — never "Permanently", never "Withdraw your balance" (P4-G04, P5-COPY-b).
      if (exclusionKindUnknown(exclusionKind, exclusionEndsAt) || hold === 'unknown') return neutralPause;
      // ERR-05 self-exclusion / cooling-off break (the server refuses every new bet; withdrawals stay open)
      return (
        <RegulatoryState
          kind={exclusionKind === 'cooling_off' ? 'cooling_off' : 'self_excluded'}
          ctx={{ endsAt: exclusionEndsAt ?? null, withdrawalsPaused: hold === 'held' }}
          layout="card"
          className={cn(REGULATORY_CARD, className)}
        />
      );
    case 'blocked': {
      const copy = blockedNoticeCopy(blockedKind, hold);
      return (
        <PromptCard
          className={className}
          icon={Ban}
          tone="warning"
          live="assertive"
          title={copy.title}
          body={copy.body}
          actions={
            <>
              <Button variant="secondary" asChild className={ACTION}>
                <Link href="/restricted">See why</Link>
              </Button>
              <Button variant="ghost" asChild className={ACTION}>
                <Link href={GAMES_ROUTES.support}>Contact support</Link>
              </Button>
            </>
          }
        />
      );
    }
    case 'time_limit':
      return (
        <PromptCard
          className={className}
          icon={Clock}
          live="assertive"
          title="Your play-time limit is reached"
          body="New bets are paused by a time limit, session limit or quiet hours you set. Play resumes when the limit resets."
          actions={
            <>
              <Button variant="secondary" asChild className={ACTION}>
                <Link href={GAMES_ROUTES.responsibleGaming}>
                  <SlidersHorizontal aria-hidden />
                  View limits
                </Link>
              </Button>
              <Button variant="ghost" asChild className={ACTION}>
                <Link href={GAMES_ROUTES.coolingOff}>
                  <PauseCircle aria-hidden />
                  Take a break
                </Link>
              </Button>
            </>
          }
        />
      );
    case 'loss_limit':
      return (
        <PromptCard
          className={className}
          icon={ShieldCheck}
          live="assertive"
          title="You’ve reached your loss limit"
          body={`Play is paused in every game${lossLimit?.resetsAt ? ` until ${formatDateTimeUTC(lossLimit.resetsAt)}` : ''}. ${lossLimitFunds(hold)}`}
          facts={
            lossLimit
              ? [
                  ...(lossLimit.used !== null
                    ? [{ label: 'Lost in this period', value: <CreditsAmount value={lossLimit.used} />, demo: true }]
                    : []),
                  { label: 'Loss limit', value: <CreditsAmount value={lossLimit.limit} />, demo: true },
                ]
              : undefined
          }
          note="You can lower the limit now. Raising it only takes effect after a 24-hour cooling-off period. DEMO play is counted separately, in DEMO credits."
          actions={
            <>
              <Button variant="secondary" asChild className={ACTION}>
                <Link href={GAMES_ROUTES.responsibleGaming}>
                  <SlidersHorizontal aria-hidden />
                  View limits
                </Link>
              </Button>
              <Button variant="ghost" asChild className={ACTION}>
                <Link href={GAMES_ROUTES.coolingOff}>
                  <PauseCircle aria-hidden />
                  Take a break
                </Link>
              </Button>
            </>
          }
        />
      );
    case 'offline':
      return (
        <PromptCard
          className={className}
          icon={WifiOff}
          tone="warning"
          title="Connection lost"
          body="We can’t reach the game server. Nothing is staked while you’re offline — betting resumes when the connection is back."
          actions={
            onRetry && (
              <Button variant="secondary" className={ACTION} onClick={onRetry} leadingIcon={<RefreshCw aria-hidden />}>
                Retry now
              </Button>
            )
          }
        />
      );
    case 'reconnecting':
      return (
        <PromptCard
          className={className}
          icon={WifiOff}
          tone="warning"
          live="assertive"
          title="Connection lost — reconnecting"
          body={`Your ${gameName} bet reached the server or will be sent again with the same request key, so it settles exactly once whatever happens to your connection. The result appears here and in My bets.`}
          facts={[
            ...(reconnect ? [{ label: 'Reconnect attempt', value: `${reconnect.attempt} of ${reconnect.max}` }] : []),
            ...(reconnect?.stake
              ? [{ label: 'Stake', value: <><CreditsAmount value={reconnect.stake} /> · locked</>, demo: true }]
              : []),
            ...(reconnect?.sentAt ? [{ label: 'Sent', value: `${formatTimeUTC(reconnect.sentAt, { seconds: true })}` }] : []),
          ]}
          note="If we can’t reconnect, refresh the page — your balance and this bet are safe."
          actions={
            <>
              {reconnect && (
                <Button variant="secondary" className={ACTION} onClick={reconnect.onRetry} leadingIcon={<RefreshCw aria-hidden />}>
                  Retry now
                </Button>
              )}
              <Button variant="ghost" asChild className={ACTION}>
                <a href="#my-bets">
                  <History aria-hidden />
                  View my bets
                </a>
              </Button>
            </>
          }
        />
      );
  }
}

/** Inline notice in the bet panel (insufficient DEMO credits, bet limits, refusals). */
export function PanelNotice({
  tone = 'info',
  title,
  children,
  actions,
}: {
  tone?: Tone;
  title: string;
  children?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div
      role="status"
      className={cn(
        'flex flex-col gap-2 rounded-lg border p-3',
        tone === 'danger'
          ? 'border-border-danger bg-status-danger-tint'
          : tone === 'warning'
            ? 'border-status-warning bg-status-warning-tint'
            : 'border-sky-500/30 bg-status-info-tint',
      )}
    >
      <p className="flex items-start gap-2 text-body-s-strong text-text-primary">
        <CircleAlert
          aria-hidden
          className={cn(
            'mt-0.5 size-4 shrink-0',
            tone === 'danger' ? 'text-text-danger' : tone === 'warning' ? 'text-text-warning' : 'text-text-info',
          )}
        />
        {title}
      </p>
      {children && <div className="pl-6 text-caption text-text-secondary">{children}</div>}
      {actions && <div className="flex flex-wrap gap-2 pl-6">{actions}</div>}
    </div>
  );
}

/** Loading skeleton for a whole game screen (DI-07 "Loading game"). */
export function GameSkeleton({ label = 'Loading game…' }: { label?: string }) {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <span className="sr-only" role="status">
        {label}
      </span>
      <div className="flex items-center gap-4">
        <Skeleton className="size-12 rounded-lg" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-7 w-64" />
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        <Skeleton className="h-[520px] rounded-xl" />
        <Skeleton className="h-[520px] rounded-xl" />
      </div>
      <Skeleton className="h-20 rounded-xl" />
    </div>
  );
}

export function insufficientCopy(balance: string | null | undefined): string {
  return balance
    ? `Your DEMO balance is ${fmt(balance)}. Lower your bet, or reset your DEMO credits (once per hour). DEMO credits can’t be bought.`
    : 'Lower your bet, or reset your DEMO credits (once per hour). DEMO credits can’t be bought.';
}
