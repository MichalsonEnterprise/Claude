/**
 * Readable titles for the target of a request that belongs to another module (verify2 runner#4): the API summary of such a
 * request is "<action label> · <target id>", and the id is a raw key or slug ("Change maintenance mode · status.maintenance",
 * "Change game configuration · orbit-rush"). The inbox prints the game's name, "Maintenance mode", the country, the label
 * the request itself carries — and leaves an id it cannot name (a withdrawal id) as it is.
 */
import { FAIR_GAMES } from '@gp/shared/fair';

interface TitledRequest {
  action: string;
  summary: string;
  targetId: string;
  payload?: Record<string, unknown>;
}

const MAINTENANCE_KEY = 'status.maintenance';
const KNOWN_KEY_TITLE: Record<string, string> = {
  [MAINTENANCE_KEY]: 'Maintenance mode',
  'status.components': 'Web app state',
  'status.notices': 'Status notices',
};

const looksLikeOpaqueId = (id: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id) || /^\d+$/.test(id) || id.length > 40;

/** "pool.entries.enabled" → "Pool entries enabled"; "rate_limit-per-min" → "Rate limit per min". */
export function humanizeKey(key: string): string {
  const words = key
    .replace(/[._:/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return words.length === 0 ? key : words.charAt(0).toUpperCase() + words.slice(1);
}

function countryName(code: string): string | null {
  if (!/^[A-Za-z]{2}$/.test(code)) return null;
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase());
    return name && name !== code.toUpperCase() ? `${name} (${code.toUpperCase()})` : code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

/** The readable name of the request's target, or null when there is nothing better than the id itself. */
export function approvalTargetTitle(a: TitledRequest): string | null {
  const id = a.targetId;
  if (a.action.startsWith('games.')) {
    const game = (FAIR_GAMES as Record<string, { name: string }>)[id];
    if (game) return game.name;
  }
  if (a.action === 'compliance.geo_rule.change') return countryName(id);
  const known = KNOWN_KEY_TITLE[id];
  if (known) return known;
  const label = a.payload?.label;
  if (typeof label === 'string' && label.trim().length > 0 && label !== id) return label;
  if (a.action.startsWith('system.') || a.action.startsWith('chain.address')) {
    return looksLikeOpaqueId(id) ? null : humanizeKey(id);
  }
  const reference = a.payload?.reference;
  if (typeof reference === 'string' && reference.trim().length > 0 && looksLikeOpaqueId(id)) return reference;
  return null;
}

/** The one-line title of a request: the API summary with a raw trailing target id replaced by its readable name. */
export function approvalSummaryTitle(a: TitledRequest): string {
  const suffix = ` · ${a.targetId}`;
  if (!a.summary.endsWith(suffix)) return a.summary;
  const title = approvalTargetTitle(a);
  return title ? `${a.summary.slice(0, -suffix.length)} · ${title}` : a.summary;
}
