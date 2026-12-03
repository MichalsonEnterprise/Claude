import { DEMO_SANCTIONED_ADDRESSES } from '../aml/aml.provider';

/**
 * Sanctions screening provider interface (ADM-C4). A real provider (OFAC / EU / UN feeds through a vendor such as
 * Chainalysis, ComplyAdvantage …) plugs in here. NO live provider is configured in this build: the only adapter is the
 * DEMO list below, whose entries are obviously fictional. `live: false` travels with every result, so "no match" can
 * never be presented as a clean screening that a real provider performed.
 */
export interface SanctionsMatch {
  list: string;
  version: string;
  entry: string;
  basis: string;
  /** 0–100 similarity. */
  score: number;
}

export interface SanctionsListMeta {
  name: string;
  version: string;
  entries: number;
  updatedAt: string;
}

export interface SanctionsProvider {
  readonly key: string;
  readonly name: string;
  /** true only for a real provider connection (none in this build). */
  readonly live: boolean;
  lists(): SanctionsListMeta[];
  screenName(name: string): SanctionsMatch | null;
  screenAddress(address: string): SanctionsMatch | null;
}

export const SANCTIONS_PROVIDER = Symbol('SANCTIONS_PROVIDER');

/** A name becomes a potential match from this similarity (≥ 60 of 100). */
export const NAME_MATCH_THRESHOLD = 60;

/** Lower-case tokens without diacritics / punctuation ("VELASCO, Inés" → ["velasco", "ines"]). */
export function nameTokens(value: string): string[] {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((t) => t.length >= 2);
}

/** Deterministic similarity of two names: identical token sets = 100, else the shared share of the longer name. */
export function nameScore(input: string, entry: string): number {
  const a = [...new Set(nameTokens(input))];
  const b = [...new Set(nameTokens(entry))];
  if (a.length === 0 || b.length === 0) return 0;
  const shared = a.filter((t) => b.includes(t)).length;
  if (shared === a.length && shared === b.length) return 100;
  return Math.round((100 * shared) / Math.max(a.length, b.length));
}

const DEMO_NAMES = [
  'Demo Listed Person',
  'VELASCO DEMO, Ines',
  'Testov Sanctioned Entity DEMO',
  'Aurelia Holdings DEMO',
  'Marek Vance DEMO',
] as const;

const LIST_NAME = 'GP DEMO list (fictional)';
const LIST_VERSION = 'demo-2026-11';
const LIST_UPDATED_AT = '2026-11-27T05:40:00.000Z';

/** The only adapter in this build: a tiny FICTIONAL list. It is not, and never claims to be, a real sanctions list. */
export class DemoListAdapter implements SanctionsProvider {
  readonly key = 'demo_list';
  readonly name = 'DEMO list adapter';
  readonly live = false;

  lists(): SanctionsListMeta[] {
    return [
      {
        name: LIST_NAME,
        version: LIST_VERSION,
        entries: DEMO_NAMES.length + DEMO_SANCTIONED_ADDRESSES.size,
        updatedAt: LIST_UPDATED_AT,
      },
    ];
  }

  screenName(name: string): SanctionsMatch | null {
    let best: SanctionsMatch | null = null;
    for (const entry of DEMO_NAMES) {
      const score = nameScore(name, entry);
      if (score < NAME_MATCH_THRESHOLD) continue;
      if (!best || score > best.score) {
        const a = new Set(nameTokens(name));
        const b = new Set(nameTokens(entry));
        const shared = [...a].filter((t) => b.has(t)).length;
        best = {
          list: LIST_NAME,
          version: LIST_VERSION,
          entry,
          basis: score === 100 ? 'Exact name' : `Name only — ${shared} of ${Math.max(a.size, b.size)} name parts match`,
          score,
        };
      }
    }
    return best;
  }

  screenAddress(address: string): SanctionsMatch | null {
    const a = address.trim().toLowerCase();
    if (!DEMO_SANCTIONED_ADDRESSES.has(a)) return null;
    return { list: LIST_NAME, version: LIST_VERSION, entry: a, basis: 'Exact address', score: 100 };
  }
}
