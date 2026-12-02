import { FAIR_GAMES, crash, fairGame, type FairGameInfo } from '@gp/shared/fair';
import type { Game } from '@prisma/client';

/**
 * The catalogue as the admin Games section sees it: every `games` row (33 titles in the DEMO catalogue) plus, for the
 * titles that have engine rules in this build, the published rules. A title without engine rules is a catalogue entry
 * only — it cannot take a bet here, has no statistics, no configuration, no house edge and no provider; it is shown as
 * such (`null`), never with invented figures. Nothing is called "certified": no external certificate is on record.
 */
export interface Title {
  slug: string;
  name: string;
  category: string;
  categoryLabel: string;
  /** 'Platform (in-house)' for engine titles and the pool; null for catalogue-only titles (there is no provider data model). */
  provider: string | null;
  mechanic: string;
  edgeLabel: string;
  mode: string;
  dbEnabled: boolean;
  /** Engine rules exist in this build (the title can be played with DEMO credits). */
  engine: FairGameInfo | null;
  /** The pool is managed under Global Pool Management, never configured here. */
  managedElsewhere: boolean;
}

export const CATEGORY_LABEL: Readonly<Record<string, string>> = {
  jackpot: 'Jackpot',
  originals: 'Originals',
  table: 'Table',
  slots: 'Slots',
  live: 'Live',
  draws: 'Draws',
  bingo: 'Bingo',
};

/** The only provider the platform has: itself. Catalogue-only titles have none on record (fx8, truth#14). */
export const IN_HOUSE_PROVIDER = 'Platform (in-house)';

export function toTitle(
  g: Pick<Game, 'slug' | 'name' | 'category' | 'mechanic' | 'edgeLabel' | 'mode' | 'enabled'>,
): Title {
  const engine = g.mode === 'simulation' ? fairGame(g.slug) : null;
  const managedElsewhere = g.mode === 'pool' || g.category === 'jackpot';
  return {
    slug: g.slug,
    name: g.name,
    category: g.category,
    categoryLabel: CATEGORY_LABEL[g.category] ?? g.category,
    provider: engine || managedElsewhere ? IN_HOUSE_PROVIDER : null,
    mechanic: g.mechanic,
    edgeLabel: g.edgeLabel,
    mode: g.mode,
    dbEnabled: g.enabled,
    engine,
    managedElsewhere,
  };
}

export const ENGINE_SLUGS = Object.keys(FAIR_GAMES);

/** Page-friendly state of a title: what the admin sees in the Status column. */
export type TitleState =
  | 'live'
  | 'paused'
  /** The global games switch (S6 "Switch off Games") is OFF: every title that would be live refuses NEW stakes (fx14, verify3 power#2). */
  | 'paused_global'
  | 'maintenance'
  | 'disabled'
  | 'catalogue_only'
  | 'managed_elsewhere';

export const STATE_LABEL: Readonly<Record<TitleState, string>> = {
  live: 'Live',
  paused: 'Paused · new bets',
  paused_global: 'Paused · global switch',
  maintenance: 'Maintenance',
  disabled: 'Disabled',
  catalogue_only: 'Catalogue only',
  managed_elsewhere: 'Managed separately',
};

export function titleState(
  title: Title,
  enabled: boolean,
  status: 'live' | 'paused' | 'maintenance',
  /** The S6 global switch is off: a title that would be "live" is `paused_global` (its own pause / maintenance / disabled state stays). */
  switchedOff = false,
): TitleState {
  if (title.managedElsewhere) return 'managed_elsewhere';
  if (!title.engine) return 'catalogue_only';
  if (!enabled) return 'disabled';
  if (switchedOff && status === 'live') return 'paused_global';
  return status;
}

/**
 * The banner the Games console shows while the global switch is off (fx14, verify3 power#2). `null` when games are on. The console
 * cannot flip the switch (it is a four-eyes request in System > Configuration); it only says what the switch does.
 */
export function globalSwitchBanner(switchedOff: boolean) {
  if (!switchedOff) return null;
  return {
    tone: 'warning' as const,
    flag: 'games.simulation.enabled',
    title: 'All games are paused by the global switch',
    detail:
      'New stakes are refused for every title (503 GAMES_PAUSED). Rounds already in progress can be finished and history stays available. The switch is changed in System > Configuration with a second approver.',
  };
}

/**
 * Published edge text for the House edge column — what the engine rules state (docs/GAMES.md §3), not a certificate:
 *  · Pool Dice and Pinfall return slightly under 99.00 % once multipliers are truncated (exact RTP 98.98–99.00 %), Keno 98.65–99.00 %;
 *  · Twenty-One is an approximation that assumes basic strategy;
 *  · a catalogue-only title has NO edge on record: `kind: 'none'`, `display: null` (the web shows a dash).
 */
export function edgeDisplay(title: Title): {
  kind: 'edge' | 'approx' | 'none';
  display: string | null;
  detail: string | null;
} {
  const e = title.engine;
  if (!e) return { kind: 'none', display: null, detail: null };
  switch (e.slug) {
    case 'twenty-one':
      return {
        kind: 'approx',
        display: `≈${e.houseEdgePercent}%`,
        detail: 'About 0.50 % with basic strategy; the real return depends on the player’s decisions.',
      };
    case 'pool-dice':
      return {
        kind: 'approx',
        display: '1.00–1.02%',
        detail: 'Nominal 1.00 %; exact RTP 98.98–99.00 % because multipliers are truncated to 4 decimals.',
      };
    case 'pinfall':
      return {
        kind: 'approx',
        display: '0.98–1.02%',
        detail: 'Exact RTP 98.98–99.02 % per board; the designed 16-row Medium board returns 99.016 %.',
      };
    case 'pool-keno':
      return {
        kind: 'approx',
        display: '1.00–1.35%',
        detail: 'Exact RTP 98.65–99.00 % per payout table.',
      };
    default:
      return { kind: 'edge', display: `${e.houseEdgePercent}%`, detail: null };
  }
}

/** The read-only engine facts of a round-based game (shown next to the editable settings, never editable). */
export function fixedTiming(slug: string): { label: string; value: string; note: string }[] {
  if (slug === 'orbit-rush') {
    return [
      {
        label: 'Betting window',
        value: `${crash.CRASH_RULES.bettingMs / 1000} s`,
        note: 'before take-off',
      },
      {
        label: 'Pause between rounds',
        value: `${crash.CRASH_RULES.crashedPauseMs / 1000} s`,
        note: 'after the crash',
      },
      {
        label: 'Auto cash-out range',
        value: `${crash.CRASH_RULES.minTarget}× – ${Number(crash.CRASH_RULES.maxTarget).toLocaleString('en-US', { minimumFractionDigits: 2 })}×`,
        note: 'player setting',
      },
      { label: 'Bets per round', value: '1', note: 'per player' },
    ];
  }
  return [];
}
