'use client';

import {
  HIDDEN_PLAYER_LABEL,
  nameInitials,
  type BoardPlayer,
  type WinProof,
} from '@gp/shared/community';
import { ChevronLeft, ChevronRight, EyeOff, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Avatar } from '@/components/ui/avatar';
import { AgeBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

import { clockOffset, pageCount, pageWindow } from './format';

/** Routes the boards link to (every one is a built page). */
export const COMMUNITY_ROUTES = {
  winners: '/winners',
  leaderboard: '/leaderboard',
  provablyFair: '/provably-fair',
  /** The opt-in switch lives in the notification / privacy preferences. */
  settings: '/account/notifications#public-boards',
  limits: '/responsible-gaming',
  promotions: '/promotions',
  tournament: '/promotions/tournament',
  poolHistory: '/pool/history',
  orbitRush: '/games/orbit-rush',
  games: '/games',
  round: (n: number) => `/pool/rounds/${n}`,
  verify: (n: number) => `/pool/rounds/${n}/verify`,
} as const;

// ── server-time ticking (countdowns follow the API's clock) ────────────────────────────────────

/** `Date.now()` corrected to the API's clock, ticking (null on the server → no hydration drift). */
export function useServerNow(serverTimeIso: string | undefined, tickMs = 1000): number | null {
  const [offset, setOffset] = React.useState<number>(0);
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (serverTimeIso) setOffset(clockOffset(serverTimeIso, Date.now()));
  }, [serverTimeIso]);
  React.useEffect(() => {
    const tick = () => setNow(Date.now() + offset);
    tick();
    const id = window.setInterval(tick, tickMs);
    return () => window.clearInterval(id);
  }, [offset, tickMs]);
  return now;
}

// ── players ─────────────────────────────────────────────────────────────────────────────────────

/** Avatar + name: an opted-in name, or the muted "Hidden player" with a neutral avatar. */
export function PlayerName({
  player,
  you = false,
  demo = false,
  size = 's',
  className,
  avatar = true,
}: {
  player: BoardPlayer;
  you?: boolean;
  demo?: boolean;
  size?: 'xs' | 's' | 'm';
  className?: string;
  /** `tablet` = no avatar below 768 (compact podium cards). */
  avatar?: boolean | 'tablet';
}) {
  return (
    <span
      className={cn('inline-flex min-w-0 items-center gap-2', className)}
      data-hidden={player.hidden || undefined}
    >
      {avatar !== false && (
        <Avatar
          aria-hidden
          size={size}
          initials={player.hidden ? '–' : nameInitials(player.name)}
          tone={player.hidden ? 'neutral' : undefined}
          className={avatar === 'tablet' ? 'hidden tablet:inline-flex' : undefined}
        />
      )}
      <span
        className={cn('truncate', player.hidden ? 'text-text-secondary' : 'text-text-primary')}
        data-testid="player-name"
      >
        {player.name}
        {you ? ' (you)' : ''}
      </span>
      {player.hidden && <EyeOff aria-hidden className="size-3.5 shrink-0 text-icon-muted" />}
      {demo && <DemoBadge size="xs" />}
    </span>
  );
}

// ── proof ───────────────────────────────────────────────────────────────────────────────────────

/** The proof of a win: the verify page of a Global Pool draw, the public Orbit Rush round check, or the seed commitment. */
export function ProofLink({ proof, compact = false }: { proof: WinProof; compact?: boolean }) {
  if (!proof.href) return null;
  return (
    <span className={cn('inline-flex flex-col gap-0.5', compact ? 'items-start' : 'items-end')}>
      <Link
        href={proof.href}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-sm text-label-m text-text-brand hover:underline"
        data-testid="proof-link"
      >
        <ShieldCheck aria-hidden className="size-3.5 shrink-0" />
        {proof.label}
      </Link>
      {proof.commitment && (
        <span
          className="font-mono text-mono-s text-text-tertiary"
          title="Seed commitment published before the bet"
        >
          seed {proof.commitment}
        </span>
      )}
      {proof.kind === 'round' && !proof.verifiable && (
        <span className="text-caption text-text-tertiary">DEMO snapshot — not re-computable</span>
      )}
      {proof.kind === 'round' && proof.verifiable && proof.provider === 'mock' && (
        <span className="text-caption text-text-tertiary">DEV mock randomness</span>
      )}
    </span>
  );
}

// ── frame ───────────────────────────────────────────────────────────────────────────────────────

export function CommunityFrame({
  crumbs,
  title,
  description,
  actions,
  aside,
  children,
}: {
  crumbs: { label: string; href?: string }[];
  title: string;
  description: React.ReactNode;
  actions?: React.ReactNode;
  /** Right side of the header (period control). */
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 pb-8 tablet:gap-6"
      data-testid="community-page"
    >
      <header className="flex flex-col gap-4">
        <nav aria-label="Breadcrumb" className="text-body-s">
          <ol className="flex flex-wrap items-center gap-2">
            {crumbs.map((c, i) => (
              <React.Fragment key={c.label}>
                {i > 0 && <ChevronRight aria-hidden className="size-3.5 text-icon-muted" />}
                <li aria-current={i === crumbs.length - 1 ? 'page' : undefined}>
                  {c.href && i < crumbs.length - 1 ? (
                    <Link
                      href={c.href}
                      className="rounded-sm text-text-tertiary hover:text-text-primary"
                    >
                      {c.label}
                    </Link>
                  ) : (
                    <span className="text-text-primary">{c.label}</span>
                  )}
                </li>
              </React.Fragment>
            ))}
          </ol>
        </nav>
        <div className="flex flex-col gap-4 laptop:flex-row laptop:items-end laptop:justify-between">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-h3 tablet:text-h1">{title}</h1>
              <DemoBadge size="m" label="Demo data" className="hidden tablet:inline-flex" />
              <DemoBadge size="s" className="tablet:hidden" />
            </div>
            <p className="max-w-[720px] text-body-s text-text-secondary tablet:text-body-l">
              {description}
            </p>
          </div>
          {(actions || aside) && (
            <div className="flex flex-wrap items-center gap-2 laptop:shrink-0 laptop:justify-end">
              {actions}
              {aside}
            </div>
          )}
        </div>
      </header>
      {children}
    </div>
  );
}

/** Footer line of both boards: what the boards are, DEMO, 18+ and the way out. */
export function CommunityFooter({ children }: { children?: React.ReactNode }) {
  return (
    <footer className="flex flex-col gap-3 border-t border-border-subtle pt-4">
      <div className="flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <AgeBadge />
          <p className="text-caption text-text-tertiary">
            {children ?? (
              <>
                Boards show settled results only and never change odds, outcomes or limits. Game
                amounts are DEMO credits with no cash value; Global Pool prizes are test-USDT of
                DEMO rounds. 18+ only, in permitted jurisdictions. Play only with money you can
                afford to lose.
              </>
            )}
          </p>
        </div>
        <Button
          asChild
          variant="ghost"
          size="m"
          className="min-h-11 shrink-0"
          leadingIcon={<ShieldCheck aria-hidden />}
        >
          <Link href={COMMUNITY_ROUTES.limits}>Responsible gaming</Link>
        </Button>
      </div>
    </footer>
  );
}

export function ListSkeleton({ rows = 6, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div
      className="flex flex-col gap-2"
      aria-busy="true"
      aria-label={label}
      data-testid="community-skeleton"
    >
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-14 rounded-md" />
      ))}
    </div>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
  onSize,
  sizes,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
  /** With `sizes`: the "Rows per page" select. */
  onSize?: (n: number) => void;
  sizes?: readonly number[];
}) {
  const pages = pageCount(total, pageSize);
  if (total <= (sizes?.[0] ?? pageSize) && page === 1) return null;
  return (
    <nav
      aria-label="Pagination"
      className="flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between"
      data-testid="pagination"
    >
      {sizes && onSize ? (
        <div className="flex items-center gap-2 text-body-s text-text-secondary">
          <span id="rows-label">Rows per page</span>
          <Select value={String(pageSize)} onValueChange={(v) => onSize(Number(v))}>
            <SelectTrigger aria-labelledby="rows-label" size="l" className="w-[88px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sizes.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <p className="text-caption text-text-tertiary" aria-live="polite">
          Page {page} of {pages}
        </p>
      )}
      <ul className="flex flex-wrap items-center gap-1">
        <li>
          <Button
            variant="secondary"
            size="m"
            className="size-11 px-0"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
          >
            <ChevronLeft aria-hidden />
          </Button>
        </li>
        {pageWindow(page, pages).map((p, i) =>
          p === 'gap' ? (
            <li key={`g${i}`} aria-hidden className="px-1 text-text-tertiary">
              …
            </li>
          ) : (
            <li key={p}>
              <Button
                variant={p === page ? 'primary' : 'ghost'}
                size="m"
                className="size-11 px-0"
                aria-label={`Page ${p}`}
                aria-current={p === page ? 'page' : undefined}
                onClick={() => onPage(p)}
              >
                {p}
              </Button>
            </li>
          ),
        )}
        <li>
          <Button
            variant="secondary"
            size="m"
            className="size-11 px-0"
            aria-label="Next page"
            disabled={page >= pages}
            onClick={() => onPage(page + 1)}
          >
            <ChevronRight aria-hidden />
          </Button>
        </li>
      </ul>
    </nav>
  );
}

export { HIDDEN_PLAYER_LABEL };
