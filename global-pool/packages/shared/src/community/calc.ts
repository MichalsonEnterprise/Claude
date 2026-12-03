/**
 * COMMUNITY — pure helpers shared by the API (windows, names) and the web (formatting). Money is decimal.js only.
 */
import { money, roundDown, type MoneyInput } from '../money';
import { HIDDEN_PLAYER_LABEL, type BoardPeriod, type NameStyle, type WinPeriod } from './terms';

const DAY_MS = 86_400_000;

// ── names ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Number of stars in a masked name — fixed, so the length of the real handle is never revealed. */
export const MASK_STARS = 4;

/**
 * Masked public name: first letter + stars + last letter ('nova.k' → 'n****k'). Handles of one or two characters show
 * only the first letter plus the stars. Never reveals the middle or the length.
 */
export function maskDisplayName(handle: string | null | undefined): string {
  const h = (handle ?? '').trim().replace(/^@/, '');
  if (h.length === 0) return `P${'*'.repeat(MASK_STARS)}`;
  const first = Array.from(h)[0]!;
  const chars = Array.from(h);
  if (chars.length <= 2) return `${first}${'*'.repeat(MASK_STARS)}`;
  return `${first}${'*'.repeat(MASK_STARS)}${chars[chars.length - 1]!}`;
}

/** The name shown for an opted-in player: '@handle' (chosen) or the masked form (default). */
export function publicName(handle: string | null | undefined, style: NameStyle): string {
  const h = (handle ?? '').trim().replace(/^@/, '');
  if (style === 'handle' && h.length > 0) return `@${h}`;
  return maskDisplayName(h);
}

/** What a board shows for a player: the opted-in name, or "Hidden player". */
export function boardName(
  p: { optedIn: boolean; handle: string | null | undefined; style: NameStyle } | null,
): { name: string; hidden: boolean } {
  if (!p || !p.optedIn) return { name: HIDDEN_PLAYER_LABEL, hidden: true };
  return { name: publicName(p.handle, p.style), hidden: false };
}

/** Up to two upper-case characters for an avatar ('@orbit_77' → 'OR', 'n****k' → 'N'). */
export function nameInitials(name: string): string {
  const t = name.replace(/[^a-z0-9]/gi, '').toUpperCase();
  return t.slice(0, 2) || '?';
}

// ── windows (UTC) ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface BoardWindow {
  period: BoardPeriod;
  /** Inclusive start (ISO), null for all time. */
  from: string | null;
  /** Exclusive end = the real reset time (ISO), null for all time. */
  resetsAt: string | null;
}

/** The UTC window of a board period containing `now`: day 00:00, ISO week from Monday 00:00, calendar month. */
export function boardWindow(period: BoardPeriod, now: Date): BoardWindow {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (period === 'all') return { period, from: null, resetsAt: null };
  if (period === 'day') {
    return {
      period,
      from: day.toISOString(),
      resetsAt: new Date(day.getTime() + DAY_MS).toISOString(),
    };
  }
  if (period === 'week') {
    const dow = (day.getUTCDay() + 6) % 7; // Monday = 0
    const start = new Date(day.getTime() - dow * DAY_MS);
    return {
      period,
      from: start.toISOString(),
      resetsAt: new Date(start.getTime() + 7 * DAY_MS).toISOString(),
    };
  }
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { period, from: start.toISOString(), resetsAt: next.toISOString() };
}

/** Start of the rolling "wins" period (null = all time). */
export function winsFrom(period: WinPeriod, now: Date): Date | null {
  if (period === 'all') return null;
  const hours = period === '24h' ? 24 : period === '7d' ? 7 * 24 : 30 * 24;
  return new Date(now.getTime() - hours * 3_600_000);
}

// ── numbers (decimal strings only) ────────────────────────────────────────────────────────────────────────────────

/** Truncated (never rounded up) fixed-decimal string: fixedDown('1234.5678', 2) → '1234.56'. */
export function fixedDown(value: MoneyInput, decimals = 2): string {
  return roundDown(value, decimals).toFixed(decimals);
}

/** Multiplier for display: '21.40' (truncated to 2 dp). */
export function multiplierText(value: MoneyInput): string {
  return fixedDown(value, 2);
}

/** Minimum-amount filter as a decimal (the schema only allows the published options). */
export function minPrizeValue(v: string): string {
  return money(v).toFixed(0);
}

/** '3f9a2c…e71a' for a 64-hex commitment (never the whole value in a list). */
export function shortHash(hash: string | null | undefined): string {
  const h = (hash ?? '').replace(/^0x/, '');
  return h.length > 14 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h;
}

/** Ordinal label of a Global Pool prize rank: 1 → '1st prize', 4 → '1st runner-up'… (ranks 4–13 are runner-ups). */
export function prizeLabel(rank: number): string {
  if (rank === 1) return '1st prize';
  if (rank === 2) return '2nd prize';
  if (rank === 3) return '3rd prize';
  return `Runner-up #${rank - 3}`;
}
