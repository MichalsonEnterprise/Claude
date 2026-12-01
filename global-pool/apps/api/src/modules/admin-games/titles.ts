import { FAIR_GAMES, crash, fairGame, type FairGameInfo } from '@gp/shared/fair';
import type { Game } from '@prisma/client';

/**
 * The catalogue as the admin Games section sees it: every `games` row (33 titles in the DEMO catalogue) plus, for the
 * titles that have certified engine rules in this build, the published rules. A title without engine rules is a
 * catalogue entry only — it cannot take a bet here, has no statistics and no configuration; it is shown as such, never
 * with invented figures.
 */
export interface Title {
  slug: string;
  name: string;
  category: string;
  categoryLabel: string;
  provider: string;
  mechanic: string;
  edgeLabel: string;
  mode: string;
  dbEnabled: boolean;
  /** Certified engine rules exist in this build (the title can be played with DEMO credits). */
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

const PROVIDER: Readonly<Record<string, string>> = {
  jackpot: 'Global Pool',
  originals: 'GP Originals',
  table: 'GP Originals',
  slots: 'GP Studios',
  live: 'GP Live',
  draws: 'GP Draws',
  bingo: 'GP Bingo',
};

export function toTitle(
  g: Pick<Game, 'slug' | 'name' | 'category' | 'mechanic' | 'edgeLabel' | 'mode' | 'enabled'>,
): Title {
  return {
    slug: g.slug,
    name: g.name,
    category: g.category,
    categoryLabel: CATEGORY_LABEL[g.category] ?? g.category,
    provider: PROVIDER[g.category] ?? 'GLOBAL POOL',
    mechanic: g.mechanic,
    edgeLabel: g.edgeLabel,
    mode: g.mode,
    dbEnabled: g.enabled,
    engine: g.mode === 'simulation' ? fairGame(g.slug) : null,
    managedElsewhere: g.mode === 'pool' || g.category === 'jackpot',
  };
}

export const ENGINE_SLUGS = Object.keys(FAIR_GAMES);

/** Page-friendly state of a title: what the admin sees in the Status column. */
export type TitleState =
  'live' | 'paused' | 'maintenance' | 'disabled' | 'catalogue_only' | 'managed_elsewhere';

export const STATE_LABEL: Readonly<Record<TitleState, string>> = {
  live: 'Live',
  paused: 'Paused · new bets',
  maintenance: 'Maintenance',
  disabled: 'Disabled',
  catalogue_only: 'Catalogue only',
  managed_elsewhere: 'Managed separately',
};

export function titleState(
  title: Title,
  enabled: boolean,
  status: 'live' | 'paused' | 'maintenance',
): TitleState {
  if (title.managedElsewhere) return 'managed_elsewhere';
  if (!title.engine) return 'catalogue_only';
  if (!enabled) return 'disabled';
  return status;
}

/** Published edge / RTP text for the House edge column. */
export function edgeDisplay(title: Title): { kind: 'edge' | 'approx' | 'label'; display: string } {
  if (title.engine) {
    const approx = title.engine.slug === 'twenty-one';
    return {
      kind: approx ? 'approx' : 'edge',
      display: `${approx ? '≈' : ''}${title.engine.houseEdgePercent}%`,
    };
  }
  return { kind: 'label', display: title.edgeLabel };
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
