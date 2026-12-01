/**
 * Admin game configuration (ADM-G2) — the ONLY things an admin may change about a game, as pure rules shared by the
 * API (validation + enforcement) and the web (form hints).
 *
 * Configurable (every change is a new immutable version, applied only after a SECOND admin approves it):
 *   · minimum / maximum stake (roulette: per spot) and the roulette table maximum per spin — always INSIDE the engine's
 *     published hard limits (`FAIR_GAMES`), so a change can only narrow what the engine's published rules allow;
 *   · enabled / disabled (a disabled title is hidden from the lobby and refuses new bets);
 *   · regions where this title is switched off on top of the compliance geo rules.
 *
 * NOT configurable by anyone, by design: house edge, RTP, paytables, odds, seeds, outcomes, crash points, payout caps
 * and round timing. There is no per-user setting and no field that could influence a result.
 */
import { money, type Money } from '../money';
import { FAIR_GAMES, fairGame, type FairGameInfo } from './catalogue';

export interface GameSettings {
  /** DEMO credits, 2 decimals ("0.10"). Roulette: per spot. */
  minBet: string;
  /** DEMO credits, 2 decimals. Roulette: per spot. */
  maxBet: string;
  /** Roulette only: total stake per spin across the table; null for every other game. */
  tableMax: string | null;
  /** false = hidden from the lobby, refuses new bets (open rounds can still be finished). */
  enabled: boolean;
  /** ISO 3166-1 alpha-2 codes, upper case, sorted, no duplicates. */
  blockedRegions: string[];
}

export const GAME_SETTING_FIELDS = [
  'minBet',
  'maxBet',
  'tableMax',
  'enabled',
  'blockedRegions',
] as const;
export type GameSettingField = (typeof GAME_SETTING_FIELDS)[number];

export const GAME_SETTING_LABEL: Readonly<Record<GameSettingField, string>> = {
  minBet: 'Minimum bet',
  maxBet: 'Maximum bet',
  tableMax: 'Table maximum per spin',
  enabled: 'Offered to players',
  blockedRegions: 'Switched off in regions',
};

export interface GameSettingsBounds {
  minBet: { min: string; max: string };
  maxBet: { min: string; max: string };
  /** null = the game has no table maximum. */
  tableMax: { min: string; max: string } | null;
}

/** Most regions one version can switch off (the compliance geo rules are separate and unlimited). */
export const MAX_BLOCKED_REGIONS = 100;
export const REGION_CODE = /^[A-Z]{2}$/;

/**
 * The officially assigned ISO 3166-1 alpha-2 codes (249). A region switched off for a title (and a restricted country in
 * Compliance) must be one of them: "ZZ" or "XX" would be accepted by REGION_CODE and silently do nothing.
 */
export const ISO_3166_1_ALPHA2: readonly string[] = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ ' +
  'BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ ' +
  'DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY ' +
  'HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY ' +
  'MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
  'NA NC NE NF NG NI NL NO NP NR NU NZ OM ' +
  'PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
  'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ ' +
  'TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ ' +
  'VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ');
const ISO_SET: ReadonlySet<string> = new Set(ISO_3166_1_ALPHA2);

/** True for an officially assigned ISO 3166-1 alpha-2 code (case-insensitive). */
export function isIsoCountryCode(code: string): boolean {
  return ISO_SET.has(code.trim().toUpperCase());
}
const STAKE_PATTERN = /^\d{1,7}\.\d{2}$/;

/** What the engine publishes: the settings in force before any admin version exists ("version 0"). */
export function defaultGameSettings(slug: string): GameSettings {
  const info = requireGame(slug);
  return {
    minBet: info.minBet,
    maxBet: info.maxBet,
    tableMax: info.tableMax ?? null,
    enabled: true,
    blockedRegions: [],
  };
}

/** The engine's hard limits are the bounds: a version may only stay inside them. */
export function gameSettingsBounds(slug: string): GameSettingsBounds {
  const info = requireGame(slug);
  return {
    minBet: { min: info.minBet, max: info.maxBet },
    maxBet: { min: info.minBet, max: info.maxBet },
    tableMax: info.tableMax ? { min: info.minBet, max: info.tableMax } : null,
  };
}

/**
 * What the engine PUBLISHES about its edge, worded the way docs/GAMES.md states it (no external certificate is on record, so
 * nothing here is called "certified"): Twenty-One is an approximation that assumes basic strategy; Pool Dice and Pinfall return
 * slightly less than the nominal 99.00 % once multipliers are truncated; Keno is a range per table.
 */
export function publishedEdgeText(info: Pick<FairGameInfo, 'slug' | 'houseEdgePercent' | 'rtpPercent'>): string {
  const base = `${info.houseEdgePercent}% / ${info.rtpPercent}%`;
  switch (info.slug) {
    case 'twenty-one':
      return `≈ ${info.houseEdgePercent}% / ≈ ${info.rtpPercent}% (with basic strategy; depends on the player's decisions)`;
    case 'pool-dice':
      return `${base} nominal (exact RTP 98.98–99.00% after the multiplier is truncated to 4 decimals)`;
    case 'pinfall':
      return `${base} nominal (exact RTP 98.98–99.00% per board; the designed 16-row Medium board returns 99.016%)`;
    case 'pool-keno':
      return `${base} nominal (exact RTP 98.65–99.00% per payout table)`;
    default:
      return base;
  }
}

/** Facts of a game that are read-only here (shown as locked rows next to the editable ones). */
export function fixedGameFacts(slug: string): { label: string; value: string }[] {
  const info = requireGame(slug);
  const facts = [
    { label: 'House edge / RTP', value: publishedEdgeText(info) },
    { label: 'Rules version', value: info.rulesVersion },
    { label: 'Randomness', value: 'HMAC-SHA256 over a committed server seed + client seed + nonce' },
  ];
  if (info.maxPayout) facts.splice(2, 0, { label: 'Max payout per bet', value: info.maxPayout });
  return facts;
}

export interface ConfigIssue {
  field: GameSettingField;
  message: string;
}

const fmt = (m: Money) => m.toFixed(2);

/** Canonical form: money strings with 2 decimals, regions upper-cased, sorted and de-duplicated. */
export function normalizeGameSettings(input: GameSettings): GameSettings {
  const norm = (v: string) => {
    try {
      return fmt(money(v));
    } catch {
      return v;
    }
  };
  return {
    minBet: norm(input.minBet),
    maxBet: norm(input.maxBet),
    tableMax: input.tableMax === null ? null : norm(input.tableMax),
    enabled: input.enabled,
    blockedRegions: [...new Set(input.blockedRegions.map((r) => r.trim().toUpperCase()))].sort(),
  };
}

/** Check a candidate version against the bounds. Empty list = valid. Pure; the API repeats it before storing. */
export function validateGameSettings(slug: string, input: GameSettings): ConfigIssue[] {
  const info = requireGame(slug);
  const bounds = gameSettingsBounds(slug);
  const issues: ConfigIssue[] = [];
  const amount = (field: 'minBet' | 'maxBet' | 'tableMax', value: string | null): Money | null => {
    if (value === null) return null;
    if (!STAKE_PATTERN.test(value)) {
      issues.push({ field, message: 'Enter an amount with 2 decimals, for example 10.00' });
      return null;
    }
    return money(value);
  };
  const min = amount('minBet', input.minBet);
  const max = amount('maxBet', input.maxBet);
  const table = amount('tableMax', input.tableMax);

  if (min && (min.lt(bounds.minBet.min) || min.gt(bounds.minBet.max))) {
    issues.push({
      field: 'minBet',
      message: `Must be between ${bounds.minBet.min} and ${bounds.minBet.max} (the engine's limits)`,
    });
  }
  if (max && (max.lt(bounds.maxBet.min) || max.gt(bounds.maxBet.max))) {
    issues.push({
      field: 'maxBet',
      message: `Must be between ${bounds.maxBet.min} and ${bounds.maxBet.max} (the engine's limits)`,
    });
  }
  if (min && max && min.gt(max)) {
    issues.push({ field: 'minBet', message: 'The minimum bet cannot be above the maximum bet' });
  }
  if (bounds.tableMax) {
    if (table === null) {
      if (input.tableMax === null) {
        issues.push({ field: 'tableMax', message: 'This game needs a table maximum per spin' });
      }
    } else {
      if (table.lt(bounds.tableMax.min) || table.gt(bounds.tableMax.max)) {
        issues.push({
          field: 'tableMax',
          message: `Must be between ${bounds.tableMax.min} and ${bounds.tableMax.max} (the engine's limits)`,
        });
      }
      if (max && table.lt(max)) {
        issues.push({
          field: 'tableMax',
          message: 'The table maximum cannot be below the maximum bet per spot',
        });
      }
    }
  } else if (input.tableMax !== null) {
    issues.push({ field: 'tableMax', message: `${info.name} has no table maximum` });
  }
  if (typeof input.enabled !== 'boolean') {
    issues.push({ field: 'enabled', message: 'Choose whether the title is offered' });
  }
  const regions = input.blockedRegions;
  if (!Array.isArray(regions) || regions.length > MAX_BLOCKED_REGIONS) {
    issues.push({
      field: 'blockedRegions',
      message: `At most ${MAX_BLOCKED_REGIONS} regions can be switched off here`,
    });
  } else {
    const bad = regions.filter((r) => !REGION_CODE.test(r) || !isIsoCountryCode(r));
    if (bad.length > 0) {
      issues.push({
        field: 'blockedRegions',
        message: `Use ISO 3166-1 country codes such as PT or DE (not: ${bad.slice(0, 3).join(', ')})`,
      });
    }
  }
  return issues;
}

export interface SettingChange {
  field: GameSettingField;
  from: GameSettings[GameSettingField];
  to: GameSettings[GameSettingField];
}

/** The fields that differ (both sides normalised). Empty = nothing to change. */
export function diffGameSettings(prev: GameSettings, next: GameSettings): SettingChange[] {
  const a = normalizeGameSettings(prev);
  const b = normalizeGameSettings(next);
  const out: SettingChange[] = [];
  for (const field of GAME_SETTING_FIELDS) {
    if (JSON.stringify(a[field]) !== JSON.stringify(b[field])) {
      out.push({ field, from: a[field], to: b[field] });
    }
  }
  return out;
}

/** One-line description of a change set ("Max bet 1,000.00 → 500.00 · Offered: yes → no"). */
export function describeChanges(changes: readonly SettingChange[]): string {
  if (changes.length === 0) return 'No change';
  const show = (c: SettingChange, v: unknown): string => {
    if (c.field === 'enabled') return v ? 'yes' : 'no';
    if (c.field === 'blockedRegions') {
      const list = v as string[];
      return list.length === 0 ? 'none' : list.join(', ');
    }
    if (v === null || v === undefined) return '—';
    return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v);
  };
  return changes
    .map((c) => `${GAME_SETTING_LABEL[c.field]} ${show(c, c.from)} → ${show(c, c.to)}`)
    .join(' · ');
}

/** Does a stake sit inside the configured per-bet limits? (`spots` = roulette amounts, checked one by one.) */
export function checkStakeAgainstSettings(
  settings: Pick<GameSettings, 'minBet' | 'maxBet' | 'tableMax'>,
  stake: string,
  spots?: readonly string[],
): { ok: true } | { ok: false; reason: 'BET_BELOW_MIN' | 'BET_ABOVE_MAX'; limit: string } {
  const amounts = spots && spots.length > 0 ? spots : [stake];
  for (const a of amounts) {
    if (money(a).lt(settings.minBet)) {
      return { ok: false, reason: 'BET_BELOW_MIN', limit: settings.minBet };
    }
    if (money(a).gt(settings.maxBet)) {
      return { ok: false, reason: 'BET_ABOVE_MAX', limit: settings.maxBet };
    }
  }
  if (settings.tableMax && money(stake).gt(settings.tableMax)) {
    return { ok: false, reason: 'BET_ABOVE_MAX', limit: settings.tableMax };
  }
  return { ok: true };
}

function requireGame(slug: string): FairGameInfo {
  const info = fairGame(slug);
  if (!info) throw new Error(`No engine rules for game "${slug}"`);
  return info;
}

/** Slugs a configuration version can exist for (the games with engine rules in this build). */
export const CONFIGURABLE_GAME_SLUGS = Object.keys(FAIR_GAMES);
