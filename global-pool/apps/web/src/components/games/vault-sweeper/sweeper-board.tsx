'use client';

import * as React from 'react';

import { GAME_MOTION } from '@/components/games/kit';
import type { MinesRoundView } from '@/lib/api/vault-sweeper';
import { cn } from '@/lib/utils';

import { TILES, moveFocus, tileLabel, tileState, type TileState } from './sweeper-math';

/** Original vault-gem glyph (a cut stone, not a third-party icon). Colour comes from `currentColor`. */
export function GemIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className} fill="currentColor">
      <path d="M9 5h14l6 8-13 15L3 13z" opacity=".95" />
      <path d="M3 13h26M12 13l4 15 4-15M9 5l3 8M23 5l-3 8" fill="none" stroke="var(--color-bg-secondary)" strokeWidth="1.4" strokeLinejoin="round" opacity=".55" />
    </svg>
  );
}

/** Original mine glyph: a ringed disc with a cross-hair. */
export function MineIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className} fill="currentColor">
      <circle cx="16" cy="16" r="8.5" />
      <circle cx="16" cy="16" r="12" fill="none" stroke="currentColor" strokeWidth="2" opacity=".55" />
      <path d="M16 1.5v6M16 24.5v6M1.5 16h6M24.5 16h6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="16" cy="16" r="3" fill="var(--color-bg-secondary)" opacity=".65" />
    </svg>
  );
}

const TILE_CLASS: Record<TileState, string> = {
  hidden:
    'border-border-default bg-surface-raised text-text-tertiary shadow-[0_3px_0_0_var(--color-border-default)] enabled:hover:bg-surface-overlay',
  gem: 'border-border-brand bg-brand-tint text-icon-brand shadow-[0_3px_0_0_var(--color-border-brand)]',
  hit: 'border-border-danger bg-status-danger-tint text-text-danger shadow-[0_3px_0_0_var(--color-border-danger)]',
  mine: 'border-border-subtle bg-surface-default text-text-danger opacity-60',
  'gem-dim': 'border-border-subtle bg-surface-default text-icon-brand opacity-45',
};

/** Reveal motion: the tile settles from slightly small to full size (fast token); skipped under reduced motion. */
function useReveal(ref: React.RefObject<HTMLElement | null>, state: TileState, animate: boolean) {
  const was = React.useRef(state);
  React.useLayoutEffect(() => {
    const el = ref.current;
    const turned = was.current === 'hidden' && state !== 'hidden';
    was.current = state;
    if (!turned || !animate || !el || typeof el.animate !== 'function') return;
    const a = el.animate(
      [
        { transform: 'scale(0.82)', opacity: 0.55 },
        { transform: 'scale(1)', opacity: 1 },
      ],
      { duration: GAME_MOTION.base, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' },
    );
    return () => a.cancel();
  }, [state, animate, ref]);
}

function Tile({
  tile,
  state,
  playable,
  focusable,
  animate,
  onPick,
  onKeyNav,
  innerRef,
}: {
  tile: number;
  state: TileState;
  /** A tap reveals this tile (round open, tile hidden, nothing in flight). */
  playable: boolean;
  /** Roving tab stop. */
  focusable: boolean;
  animate: boolean;
  onPick: (tile: number) => void;
  /** Arrow / Home / End on this tile. */
  onKeyNav: (tile: number, e: React.KeyboardEvent) => void;
  innerRef: (el: HTMLButtonElement | null) => void;
}) {
  const local = React.useRef<HTMLButtonElement | null>(null);
  useReveal(local, state, animate);
  return (
    <button
      ref={(el) => {
        local.current = el;
        innerRef(el);
      }}
      type="button"
      tabIndex={focusable ? 0 : -1}
      aria-label={tileLabel(tile, state)}
      aria-disabled={!playable || undefined}
      data-tile={tile}
      data-state={state}
      onClick={() => playable && onPick(tile)}
      onKeyDown={(e) => onKeyNav(tile, e)}
      className={cn(
        'relative flex aspect-square min-h-11 min-w-11 items-center justify-center rounded-lg border-2 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus',
        TILE_CLASS[state],
        state === 'hidden' && !playable && 'cursor-default',
        state === 'hidden' && playable && 'cursor-pointer',
      )}
    >
      {(state === 'gem' || state === 'gem-dim') && <GemIcon className="size-[58%]" />}
      {(state === 'hit' || state === 'mine') && <MineIcon className="size-[62%]" />}
    </button>
  );
}

/**
 * The 5 × 5 board (GM-03). Tiles are buttons in a roving tab stop: Tab enters the board once, arrows / Home / End move
 * between tiles, Enter / Space reveals. A tile only reveals what the SERVER says — the mine layout is `null` until the round is
 * settled, so a hidden tile never knows what is under it.
 */
export function SweeperBoard({
  round,
  playable,
  animate,
  onPick,
  label = 'Vault board, 5 by 5',
}: {
  round: Pick<MinesRoundView, 'revealed' | 'hitMine' | 'board'> | null;
  /** Round open and nothing in flight: hidden tiles can be revealed. */
  playable: boolean;
  animate: boolean;
  onPick: (tile: number) => void;
  label?: string;
}) {
  const [focus, setFocus] = React.useState(0);
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyNav = (tile: number, e: React.KeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const next = moveFocus(tile, e.key);
    setFocus(next);
    refs.current[next]?.focus();
  };
  return (
    <div className="mx-auto w-full max-w-[560px] rounded-xl border border-border-subtle bg-bg-secondary p-3 tablet:p-4">
      <div
        role="group"
        aria-label={label}
        className="grid grid-cols-5 gap-2 tablet:gap-3"
        data-testid="sweeper-board"
      >
        {Array.from({ length: TILES }, (_, tile) => (
          <Tile
            key={tile}
            tile={tile}
            state={tileState(tile, round)}
            playable={playable && tileState(tile, round) === 'hidden'}
            focusable={focus === tile}
            animate={animate}
            onPick={(t) => {
              setFocus(t);
              onPick(t);
            }}
            onKeyNav={onKeyNav}
            innerRef={(el) => {
              refs.current[tile] = el;
            }}
          />
        ))}
      </div>
    </div>
  );
}

/** Gem / mine / lock legend under the board. */
export function BoardLegend({ className }: { className?: string }) {
  return (
    <ul className={cn('flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-caption text-text-secondary', className)}>
      <li className="flex items-center gap-1.5">
        <GemIcon className="size-4 text-icon-brand" />
        Gem — safe, multiplier rises
      </li>
      <li className="flex items-center gap-1.5">
        <MineIcon className="size-4 text-text-danger" />
        Mine — round ends, stake lost
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="inline-block size-3.5 rounded-xs border border-border-default bg-surface-raised" />
        Mines are locked by your seeds before the first pick
      </li>
    </ul>
  );
}

/** Read-only miniature of a board (the verifier's proof: the mine positions re-derived from the revealed seed). */
export function SweeperMiniBoard({
  round,
  label,
}: {
  round: Pick<MinesRoundView, 'revealed' | 'hitMine' | 'board'>;
  label: string;
}) {
  return (
    <div role="img" aria-label={label} className="grid w-fit grid-cols-5 gap-1.5 rounded-lg border border-border-subtle bg-bg-secondary p-2" data-testid="sweeper-miniboard">
      {Array.from({ length: TILES }, (_, tile) => {
        const state = tileState(tile, round);
        return (
          <span
            key={tile}
            data-tile={tile}
            data-state={state}
            className={cn('flex size-8 items-center justify-center rounded-md border tablet:size-9', TILE_CLASS[state === 'hidden' ? 'hidden' : state])}
          >
            {(state === 'gem' || state === 'gem-dim') && <GemIcon className="size-4" />}
            {(state === 'hit' || state === 'mine') && <MineIcon className="size-4" />}
          </span>
        );
      })}
    </div>
  );
}
