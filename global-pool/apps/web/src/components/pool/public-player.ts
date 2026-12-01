/**
 * How a player is named on a PUBLIC surface: the Global Pool round / draw / history / prizes pages, the live feed, the home
 * lobby strips and the Orbit Rush live bets. One place, one rule (verify2 privacy#0, API.md "Public identity"):
 *
 *  - The server decides who may be named (`PreferencesService.playersOf()`: the "Show me on public boards" opt-in, default
 *    OFF). A player who is not named arrives as `hidden: true` with NO name (`handle: null`; Orbit Rush: the label
 *    `Hidden player`). The account handle and the internal `GP-xxxxx` id are never a fallback, so there is nothing to guess.
 *  - An opted-in player is named in their chosen style: a handle (`nova.k`, printed `@nova.k`) or a MASKED name (`n****k`).
 *    A masked name is not a handle: it gets no `@`, and no initials are derived from the hidden middle.
 *  - A hidden row has no link, no `@`, a neutral avatar and the label "Hidden player".
 *  - "You" comes from the server's `mine` flag (and, where the page also knows its own entry / bet ids, from those).
 *
 * Pure and unit-tested; the components only render what these functions return.
 */

export const HIDDEN_PLAYER = 'Hidden player';

/** The part of a public row that names a player. `handle` is the BARE name (no `@`); null when hidden. */
export interface PublicPlayerRef {
  handle?: string | null;
  hidden?: boolean | null;
  /** The row belongs to the signed-in viewer (server flag; never present on a broadcast event). */
  mine?: boolean | null;
}

/** A masked name (`n****k`) is recognisable by the stars the server puts in it. */
export const isMaskedName = (name: string): boolean => name.includes('*');

/** True when the row must not show a name: the server said so, or there is no name to show (never guess one). */
export const isHiddenPlayer = (p: PublicPlayerRef): boolean => p.hidden === true || !p.handle;

/** 'Hidden player' · '@nova.k' (handle style) · 'n****k' (masked style, no '@'). */
export function publicPlayerLabel(p: PublicPlayerRef): string {
  if (isHiddenPlayer(p)) return HIDDEN_PLAYER;
  const name = p.handle!.replace(/^@/, '');
  return isMaskedName(name) ? name : `@${name}`;
}

/** Avatar text: '–' for a hidden player (rendered with the neutral avatar), the first letter of a masked name, else 2 letters. */
export function publicPlayerInitials(p: PublicPlayerRef): string {
  if (isHiddenPlayer(p)) return '–';
  const name = p.handle!.replace(/^@/, '');
  if (isMaskedName(name)) return (name.match(/[A-Za-z0-9]/)?.[0] ?? '·').toUpperCase();
  const parts = name
    .split(/[._-]/)
    .map((x) => x.replace(/\d+/g, ''))
    .filter(Boolean);
  const raw = parts.length >= 2 ? `${parts[0]![0]}${parts[1]![0]}` : (parts[0] ?? name).slice(0, 2);
  return raw.toUpperCase();
}

/** CSV / export cell: the bare name, EMPTY when hidden (a column of "Hidden player" would read as a name). */
export const publicPlayerCsv = (p: PublicPlayerRef): string =>
  isHiddenPlayer(p) ? '' : p.handle!.replace(/^@/, '');

/**
 * Orbit Rush rows carry the label in `player` (`@nova.k` · `n****k` · `Hidden player`) plus `hidden`. Normalises one into a
 * `PublicPlayerRef` so the same helpers apply (the label stays what the server sent).
 */
export function crashPlayerRef(b: { player: string; hidden?: boolean; mine?: boolean }): PublicPlayerRef {
  const hidden = b.hidden === true || b.player === HIDDEN_PLAYER;
  return { handle: hidden ? null : b.player.replace(/^@/, ''), hidden, mine: b.mine };
}
