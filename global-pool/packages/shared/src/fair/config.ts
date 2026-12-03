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
 * The edge a title PUBLISHES, with its exact range (verify5 games#3). Several titles truncate a multiplier (Pool Dice 4 decimals, Vault
 * Sweeper and High Card 2 decimals, Pinfall and Keno tables are rounded by design), so their exact return is NOT the flat nominal figure:
 * a tile or a rules page that says "1.00 % house edge, RTP 99.00 %" for them overstates the return. The ranges below are the exact
 * enumerations of `test/fair/rtp.test.ts` and `test/fx19-games.test.ts`, rounded OUTWARD (the lower RTP down, the upper RTP up):
 *
 *  · Pool Dice      RTP 98.99–99.00 %   (edge 1.00–1.01 %; the exact minimum is 98.9903 %, at a 97.24 % win chance)
 *  · Vault Sweeper  RTP 98.28–99.00 %   (edge 1.00–1.72 %; the lowest is 1 mine after 4 gems)
 *  · High Card      RTP 98.46–99.00 % PER CALL (edge 1.00–1.54 %); a run of k calls returns at most 0.99^k (two calls can return 97.37 %)
 *  · Pool Keno      RTP 98.65–99.00 % per payout table (edge 1.00–1.35 %)
 *  · Pinfall        RTP 98.98–99.02 % per board (edge 0.98–1.02 %); the designed 16-row Medium board returns 99.016 %
 *  · Twenty-One     ≈ 0.50 % with basic strategy (an approximation: it depends on the player's decisions)
 *
 * Every other title returns its nominal figure exactly (Skyline and Orbit Rush within 0.000001 %, Fortune Ring exactly, Double Side
 * 98.00 %, Roulette 97.30 %). No paytable is changed by this: it is wording. Nothing here is called "certified" (no external certificate
 * is on record).
 */
export interface PublishedEdge {
  slug: string;
  /** The designed figures ('1.00' / '99.00'): what the old flat label said. Kept so a response field never changes shape. */
  nominalHouseEdgePercent: string;
  nominalRtpPercent: string;
  /** The exact range in percent: the LOWEST edge (highest RTP) and the HIGHEST edge (lowest RTP). */
  minHouseEdgePercent: string;
  maxHouseEdgePercent: string;
  minRtpPercent: string;
  maxRtpPercent: string;
  /** `edge` = exactly the nominal figure · `approx` = a range (truncation) or an approximation (Twenty-One). */
  kind: 'edge' | 'approx';
  /** A column / tile figure: `1.00%` · `1.00–1.72%` · `≈0.50%`. */
  display: string;
  /** The tile / list label (the `edgeLabel` of GET /games): `1.00–1.72% house edge`. */
  label: string;
  /** One honest sentence for the rules page; null when nothing needs explaining. */
  detail: string | null;
}

const EXACT: Record<string, { minRtp: string; maxRtp: string; detail: string }> = {
  'pool-dice': {
    minRtp: '98.99',
    maxRtp: '99.00',
    detail: 'Nominal 1.00 %; the exact RTP is 98.99–99.00 % because the multiplier is truncated to 4 decimals (the lowest, 98.9903 %, is at a 97.24 % win chance).',
  },
  'vault-sweeper': {
    minRtp: '98.28',
    maxRtp: '99.00',
    detail:
      'Nominal 1.00 %; the exact RTP of a cash-out is 98.28–99.00 % because the multiplier is truncated to 2 decimals (the lowest is 1 mine after 4 gems), so the house edge is up to 1.72 %. The range is before the per-bet payout cap: a payout that would pass the cap is paid as the cap, so a very large stake on a high-reward board returns less.',
  },
  'high-card': {
    minRtp: '98.46',
    maxRtp: '99.00',
    detail:
      'Nominal 1.00 % per call; one call returns 98.46–99.00 % (the run multiplier is truncated to 2 decimals), so the house edge is up to 1.54 % per call. A run of k calls returns at most 0.99^k (two calls can return as little as 97.37 %). The range is before the per-bet payout cap: a run that reaches the cap is cashed out at the cap.',
  },
  'pool-keno': {
    minRtp: '98.65',
    maxRtp: '99.00',
    detail: 'Nominal 1.00 %; the exact RTP is 98.65–99.00 % per payout table, so the house edge is up to 1.35 %.',
  },
  pinfall: {
    minRtp: '98.98',
    maxRtp: '99.02',
    detail: 'Nominal 1.00 %; the exact RTP is 98.98–99.02 % per board (the designed 16-row Medium board returns 99.016 %).',
  },
};

const hundred = (v: string) => money(100).minus(money(v)).toFixed(2);

export function publishedEdge(info: Pick<FairGameInfo, 'slug' | 'houseEdgePercent' | 'rtpPercent'>): PublishedEdge {
  const nominal = {
    nominalHouseEdgePercent: info.houseEdgePercent,
    nominalRtpPercent: info.rtpPercent,
  };
  if (info.slug === 'twenty-one') {
    return {
      slug: info.slug,
      ...nominal,
      minHouseEdgePercent: info.houseEdgePercent,
      maxHouseEdgePercent: info.houseEdgePercent,
      minRtpPercent: info.rtpPercent,
      maxRtpPercent: info.rtpPercent,
      kind: 'approx',
      display: `≈${info.houseEdgePercent}%`,
      label: `≈${info.houseEdgePercent}% house edge (with basic strategy)`,
      detail: 'About 0.50 % with basic strategy; the real return depends on the player’s decisions.',
    };
  }
  const exact = EXACT[info.slug];
  if (!exact) {
    return {
      slug: info.slug,
      ...nominal,
      minHouseEdgePercent: info.houseEdgePercent,
      maxHouseEdgePercent: info.houseEdgePercent,
      minRtpPercent: info.rtpPercent,
      maxRtpPercent: info.rtpPercent,
      kind: 'edge',
      display: `${info.houseEdgePercent}%`,
      label: `${info.houseEdgePercent}% house edge`,
      detail: null,
    };
  }
  const min = hundred(exact.maxRtp);
  const max = hundred(exact.minRtp);
  const display = `${min}–${max}%`;
  return {
    slug: info.slug,
    ...nominal,
    minHouseEdgePercent: min,
    maxHouseEdgePercent: max,
    minRtpPercent: exact.minRtp,
    maxRtpPercent: exact.maxRtp,
    kind: 'approx',
    display,
    label: `${display} house edge${info.slug === 'high-card' ? ' per call' : ''}`,
    detail: exact.detail,
  };
}

/**
 * The one-line "House edge / RTP" fact of the admin config page and the rules text, worded the way docs/GAMES.md states it (no external
 * certificate is on record, so nothing here is called "certified"): Twenty-One is an approximation that assumes basic strategy; the
 * titles that truncate a multiplier carry their exact RTP range and the upper bound of the edge.
 */
export function publishedEdgeText(info: Pick<FairGameInfo, 'slug' | 'houseEdgePercent' | 'rtpPercent'>): string {
  const base = `${info.houseEdgePercent}% / ${info.rtpPercent}%`;
  const e = publishedEdge(info);
  switch (info.slug) {
    case 'twenty-one':
      return `≈ ${info.houseEdgePercent}% / ≈ ${info.rtpPercent}% (with basic strategy; depends on the player's decisions)`;
    case 'pool-dice':
      return `${base} nominal (exact RTP 98.99–99.00% after the multiplier is truncated to 4 decimals; house edge up to ${e.maxHouseEdgePercent}%)`;
    case 'pinfall':
      return `${base} nominal (exact RTP 98.98–99.02% per board; the designed 16-row Medium board returns 99.016%)`;
    case 'pool-keno':
      return `${base} nominal (exact RTP 98.65–99.00% per payout table; house edge up to ${e.maxHouseEdgePercent}%)`;
    case 'vault-sweeper':
      return `${base} nominal (exact RTP 98.28–99.00% after the multiplier is truncated to 2 decimals; house edge up to ${e.maxHouseEdgePercent}%)`;
    case 'high-card':
      return `${base} nominal per call (exact RTP 98.46–99.00% per call after the multiplier is truncated to 2 decimals; house edge up to ${e.maxHouseEdgePercent}% per call; a run of k calls returns at most 0.99^k)`;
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
