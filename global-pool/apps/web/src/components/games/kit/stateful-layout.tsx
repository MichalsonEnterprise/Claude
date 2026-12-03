'use client';

import type { LucideIcon } from 'lucide-react';
import * as React from 'react';

import { ShellOverride } from '@/components/shell/shell-overrides';
import { cn } from '@/lib/utils';

import { DemoCreditsChip } from './credits';
import { GameHeader, noticeKindOf } from './game-layout';
import { LicenceLine } from './parts';
import { GameSessionBar } from './session-bar';
import { GameNotice, gateNoticeProps, type GameNoticeKind, type GameNoticeProps } from './states';
import type { GameGateState } from './use-game-gate';

/**
 * Shell of the server-held round games (Vault Sweeper, High Card — GM-03 / GM-08 frames): collapsed sidebar, header,
 * [bet panel 340 | stage] card ≥ 1024, the GM-01 session bar under it, `below` / `aside` columns, licence line and the
 * mobile sticky bar. Unlike {@link GameLayout} the stage comes FIRST on mobile and the session bar sits under the bet panel
 * (the 390 frames: header → stat tiles → board → recent → bet panel → Before you bet → session bar → round line).
 *
 * `blocking` is the notice over the dimmed, inert stage (guest, region, self-exclusion, limits, offline). It is `null`
 * while a round is open: an open round can always be finished (the server only refuses NEW rounds in those states).
 */
export function StatefulGameLayout({
  slug,
  title,
  mechanic,
  icon,
  gate,
  blocking,
  notice,
  panel,
  stage,
  stageFoot,
  mobileBar,
  below,
  aside,
  children,
  banner,
  busy = false,
  onFairness,
  headerChips,
}: {
  slug: string;
  title: string;
  mechanic: string;
  icon: LucideIcon;
  /** The gate as presented (frozen while an intent is in flight). */
  gate: GameGateState;
  /** The kind of notice that blocks NEW rounds (null = none, or a round is open). */
  blocking: GameNoticeKind | null;
  notice?: Partial<GameNoticeProps>;
  panel: React.ReactNode;
  stage: React.ReactNode;
  /** Under the stage on mobile only (recent results strip). */
  stageFoot?: React.ReactNode;
  mobileBar?: React.ReactNode;
  below?: React.ReactNode;
  aside?: React.ReactNode;
  children?: React.ReactNode;
  /** Full-width strip under the header ("Reconnected — round restored"). */
  banner?: React.ReactNode;
  /** A round is in play (locks the DEMO credits reset). */
  busy?: boolean;
  onFairness?: () => void;
  headerChips?: React.ReactNode;
}) {
  const sessionBar =
    gate.gate !== 'guest' ? (
      <GameSessionBar
        data={gate.credits}
        lossLimit={gate.lossLimit}
        loading={gate.gate === 'loading'}
        withdrawals={gate.withdrawals}
      />
    ) : null;
  return (
    <div className={cn('flex flex-col gap-5 tablet:gap-6', mobileBar && 'pb-48 tablet:pb-0')}>
      <ShellOverride collapseSidebar restricted={gate.gate === 'region'} />
      <GameHeader slug={slug} title={title} mechanic={mechanic} icon={icon} onFairness={onFairness} chips={headerChips} />
      {banner}

      <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-0 lg:overflow-hidden lg:rounded-xl lg:border lg:border-border-subtle lg:bg-bg-secondary">
        <div
          className={cn(
            'order-2 flex min-w-0 flex-col gap-5 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5 lg:order-1 lg:rounded-none lg:border-0 lg:border-r',
            blocking && 'opacity-60',
          )}
          inert={blocking ? true : undefined}
          data-testid="round-panel"
        >
          {gate.gate !== 'guest' && <DemoCreditsChip data={gate.credits} loading={gate.gate === 'loading'} disabled={busy} compact />}
          {panel}
        </div>
        <div className={cn('relative order-1 flex min-w-0 flex-col gap-4 lg:order-2 lg:p-6', blocking && 'min-h-[460px]')}>
          <div
            className={cn('flex min-w-0 flex-1 flex-col gap-4', blocking && 'opacity-25')}
            inert={blocking ? true : undefined}
            aria-hidden={blocking ? true : undefined}
          >
            {stage}
          </div>
          {blocking && (
            <div className="absolute inset-0 flex items-start justify-center overflow-y-auto p-3 tablet:items-center tablet:p-6">
              <GameNotice kind={blocking} gameName={title} {...gateNoticeProps(gate)} onRetry={gate.refetch} {...notice} />
            </div>
          )}
          {stageFoot && <div className="tablet:hidden">{stageFoot}</div>}
        </div>
      </div>

      {sessionBar && <div className="flex flex-col">{sessionBar}</div>}

      {(below ?? aside) && (
        <div className="grid gap-5 tablet:gap-6 laptop:grid-cols-[minmax(0,1fr)_400px]">
          <div className="flex min-w-0 flex-col gap-5">{below}</div>
          <div className="flex min-w-0 flex-col gap-5">{aside}</div>
        </div>
      )}

      {children}

      <LicenceLine className="rounded-lg border border-border-subtle px-4 py-3" />
      {mobileBar}
    </div>
  );
}

/** The blocking notice kind for NEW rounds: none while a round is open (it can always be finished) — guest/onboarding still block. */
export function roundBlockingKind(gate: GameGateState['gate'], roundOpen: boolean): GameNoticeKind | null {
  const kind = noticeKindOf(gate);
  if (!roundOpen) return kind;
  return kind === 'guest' || kind === 'onboarding' ? kind : null;
}
