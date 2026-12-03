/**
 * What a game TILE may claim (web#2 / games#6, wave-4 verification) — one rule for the home lobby, the /games lobby and the
 * "more games" rails, in the same place as `playStateOf`:
 *
 *  - a title that is not playable in this build is "Coming soon" — no player count, no LIVE / HOT / NEW tag;
 *  - a player count is printed only when a live feed backs it: the Global Pool round's participants (while a round is open)
 *    and the bets in Orbit Rush's current round. The catalogue's own `players` figure is a typed DEMO fixture and is never
 *    printed on a tile;
 *  - the LIVE tag appears only while that live source says so (an open pool round / a running Orbit Rush round) and never when the
 *    figures are the mock data source's fixtures (`exampleData`).
 *
 * Pure (no React, no data fetching) so a unit test pins it.
 */
import { GAMES_ROUTES, playStateOf } from './registry';

/** What the live sources said (all `null` / `false` while a feed has not answered or does not exist in this data source). */
export interface TileLive {
  /** Bets in Orbit Rush's current round (a real count, 0 included); null = no feed. */
  orbitRushBets: number | null;
  /** Orbit Rush has a current round. */
  orbitRushLive: boolean;
  /** A Global Pool round is open for entries. */
  poolOpen: boolean;
  /** Participants of the open Global Pool round; null = unknown. */
  poolParticipants: number | null;
  /**
   * The open round / counts above are typed DEMO fixtures (the default mock data source), not a live read: the tile may still
   * show the DEMO-labelled count but never the LIVE tag (fx25, web#17). Omitted = a real feed.
   */
  exampleData?: boolean;
}

export const NO_LIVE: TileLive = {
  orbitRushBets: null,
  orbitRushLive: false,
  poolOpen: false,
  poolParticipants: null,
};

export interface TileFacts {
  comingSoon: boolean;
  /** A count that a live feed backs, else null. */
  players: number | null;
  tag: 'live' | undefined;
  /** Where the tile goes: the play screen (the pool for the jackpot) or the details page. */
  href: string;
}

export function tileFacts(slug: string, live: TileLive = NO_LIVE): TileFacts {
  const pool = slug === 'global-pool';
  const comingSoon = !pool && playStateOf(slug) !== 'playable';
  const href = pool ? '/pool' : comingSoon ? GAMES_ROUTES.details(slug) : GAMES_ROUTES.play(slug);
  if (comingSoon) return { comingSoon, players: null, tag: undefined, href };
  if (pool) {
    return {
      comingSoon,
      players: live.poolOpen ? live.poolParticipants : null,
      tag: live.poolOpen && !live.exampleData ? 'live' : undefined,
      href,
    };
  }
  if (slug === 'orbit-rush') {
    return {
      comingSoon,
      players: live.orbitRushLive ? live.orbitRushBets : null,
      tag: live.orbitRushLive && !live.exampleData ? 'live' : undefined,
      href,
    };
  }
  return { comingSoon, players: null, tag: undefined, href };
}

/** Titles of a list that are playable in this build (Global Pool counts as playable: it has its own pool pages). */
export function playableSlugs(slugs: readonly string[]): string[] {
  return slugs.filter((s) => s === 'global-pool' || playStateOf(s) === 'playable');
}
