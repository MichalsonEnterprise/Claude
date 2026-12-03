/**
 * Pure mappers from REAL public feeds to the homepage "Recent wins" strip and the activity table (verify3 truth#3).
 *
 *  - `GET /community/winners` (the Winners Hall: settled Global Pool prizes and settled DEMO-credit game wins, a player is named only
 *    when they opted in to the public boards) → `RecentWin` / `LiveBet` rows;
 *  - `GET /pool/rounds?status=settled,cancelled` (the public round history) → the "Round history" rows.
 *
 * Nothing here invents a row, a name or an amount; a hidden player stays hidden (`handle: null`, `hidden: true`) and is printed by
 * `publicPlayerLabel()` as "Hidden player". The name field keeps the BARE public name (no `@`): the component prints it through
 * the shared public-player helpers, never by hand.
 */
import type { WinRowView } from '@gp/shared/community';
import { formatCount, formatRoundNumber } from '@gp/shared/format';

import type { PoolRoundView } from '@/lib/api/pool';
import { CANCELLED_ROUND_LABEL_CAP } from '@/lib/copy/rounds';

import type { LiveBet, RecentWin } from './types';

/** `'@nova.k'` → `'nova.k'`; `'n****k'` stays; hidden → null. */
export function bareName(player: { name: string; hidden: boolean }): string | null {
  if (player.hidden) return null;
  const name = player.name.replace(/^@/, '').trim();
  return name.length > 0 ? name : null;
}

/** The unit of a feed amount: what the row says, else test USDT for Global Pool and DEMO credits for every game. */
export const feedUnit = (x: { unit?: 'USDT' | 'DEMO'; gameSlug: string }): 'USDT' | 'DEMO' =>
  x.unit ?? (x.gameSlug === 'global-pool' ? 'USDT' : 'DEMO');

const ordinal = (n: number): string => {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
};

/** A winners-hall row → a tile of the "Recent wins" strip. */
export function winnerToRecentWin(r: WinRowView): RecentWin {
  const handle = bareName(r.player);
  return {
    id: r.id,
    gameSlug: r.game.slug,
    gameName: r.game.name,
    handle,
    hidden: handle === null,
    amount: r.amount,
    kind: r.kind,
    unit: r.unit,
    isDemo: r.isDemo,
  };
}

/** A winners-hall row → a row of the activity table (stake · multiplier · payout for a game win; pool · round · prize for a pool prize). */
export function winnerToLiveBet(r: WinRowView): LiveBet {
  const handle = bareName(r.player);
  const pool = r.kind === 'pool';
  return {
    id: r.id,
    gameSlug: r.game.slug,
    gameName: r.game.name,
    handle,
    hidden: handle === null,
    amount: pool ? (r.pool?.poolAmount ?? r.amount) : (r.stake ?? '0.00'),
    detail: pool
      ? `Round ${formatRoundNumber(r.pool?.roundNumber ?? 0)} · ${ordinal(r.pool?.place ?? 1)} prize`
      : r.multiplier
        ? `${r.multiplier}×`
        : '—',
    result: { type: 'payout', amount: r.amount, win: true },
    unit: r.unit,
    isDemo: r.isDemo,
  };
}

/** A settled / cancelled round of the public history → a "Round history" row (first prize, or the cancelled-round label: stakes refunded, fee kept). */
export function roundToLiveBet(r: PoolRoundView): LiveBet {
  const cancelled = r.status === 'cancelled';
  const first = r.winners.find((w) => w.place === 1) ?? r.winners[0];
  const named = first && !first.hidden && first.handle ? first.handle.replace(/^@/, '') : null;
  return {
    id: r.id,
    gameSlug: 'global-pool',
    gameName: 'Global Pool',
    handle: cancelled ? null : named,
    hidden: !cancelled && named === null,
    // A cancelled round has no winner: the cell shows a dash, never "Hidden player".
    noPlayer: cancelled || !first,
    amount: r.poolBalance,
    detail: `Round ${formatRoundNumber(r.number)} · ${formatCount(r.entries)} entries`,
    result: cancelled
      ? { type: 'status', status: 'cancelled', label: CANCELLED_ROUND_LABEL_CAP }
      : { type: 'payout', amount: first?.amount ?? '0.00', win: true },
    unit: 'USDT',
    isDemo: r.isDemo,
  };
}
