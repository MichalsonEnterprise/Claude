/**
 * Community boards — pure presentation helpers (unit-tested): amounts and units, UTC date labels, the URL state of the
 * filters, countdowns to REAL server-defined reset times, the "details" line of a win, and the copy of the empty / blocked
 * states. Amounts are decimal strings from the API (never floats). Game amounts are "DEMO credits · no cash value";
 * Global Pool prizes are test-USDT of DEMO rounds. No wording here hints at a bypass, urges play or promises a prize.
 */
import {
  BOARD_METRICS,
  BOARD_PERIODS,
  BOARD_PERIOD_LABELS,
  MIN_PRIZE_LABELS,
  MIN_PRIZE_OPTIONS,
  WIN_GAME_FILTERS,
  WIN_PERIODS,
  WIN_SCOPES,
  WIN_SORTS,
  prizeLabel,
  type BoardMetric,
  type BoardPeriod,
  type BoardRowView,
  type BoardWindow,
  type MinPrize,
  type WinPeriod,
  type WinRowView,
  type WinScope,
  type WinSort,
} from '@gp/shared/community';
import {
  formatCount,
  formatDateTimeUTC,
  formatDateUTC,
  formatRoundNumber,
} from '@gp/shared/format';
import { formatAmount, money } from '@gp/shared/money';

import type { WinnersFilters } from '@/lib/api/community';

// ── amounts ─────────────────────────────────────────────────────────────────────────────────────

/** '1,234.50' — 2 decimals, truncated (never rounded up). */
export const fmt = (v: string): string => formatAmount(v);
/** '21.40×' */
export const fmtMult = (v: string | null): string => (v ? `${formatAmount(v)}×` : '—');
export const fmtCount = (n: number): string => formatCount(n);
/** '#1,247' */
export const roundLabel = (n: number): string => formatRoundNumber(n);

export const NO_CASH_VALUE = 'DEMO credits · no cash value';

/** Unit text of a row amount: pool prizes are test-USDT of DEMO rounds, game wins are DEMO credits. */
export const unitText = (unit: 'USDT' | 'DEMO'): string =>
  unit === 'DEMO' ? 'DEMO credits' : 'USDT';
/** What a screen reader hears for an amount ("90,515.00 USDT" · "1,843.80 DEMO credits"). */
export const amountSpoken = (v: string, unit: 'USDT' | 'DEMO'): string =>
  `${fmt(v)} ${unitText(unit)}`;

// ── time (UTC) ──────────────────────────────────────────────────────────────────────────────────

/** '23 Nov 2026' */
export const dateOnly = (iso: string): string => formatDateUTC(iso);
/** '20:02 UTC' */
export function timeOnly(iso: string): string {
  const d = new Date(iso);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} UTC`;
}
/** '23 Nov 2026, 20:02 UTC' */
export const dateTime = (iso: string): string => formatDateTimeUTC(iso);
/** 'Sun 29 Nov 2026, 23:59 UTC' — the last minute before a reset (the window end is exclusive). */
export function windowEndLabel(resetsAtIso: string): string {
  const last = new Date(new Date(resetsAtIso).getTime() - 60_000);
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][last.getUTCDay()]!;
  return `${wd} ${formatDateUTC(last)}, ${timeOnly(last.toISOString())}`;
}

/** Whole days / hours / minutes / seconds until `targetIso` from `nowMs` (never negative). */
export function countdownParts(targetIso: string, nowMs: number) {
  const ms = Math.max(0, new Date(targetIso).getTime() - nowMs);
  const total = Math.floor(ms / 1000);
  return {
    done: ms === 0,
    days: Math.floor(total / 86_400),
    hours: Math.floor((total % 86_400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}
export const two = (n: number): string => String(n).padStart(2, '0');

/** API clock → local offset so countdowns follow the server's time, not a wrong device clock. */
export const clockOffset = (serverTimeIso: string, localNowMs: number): number =>
  new Date(serverTimeIso).getTime() - localNowMs;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The window of a board in words: 'Mon 30 Nov – Sun 6 Dec 2026' · 'Tue 1 Dec 2026' · 'December 2026' · 'All time'. */
export function windowLabel(w: Pick<BoardWindow, 'period' | 'from' | 'resetsAt'>): string {
  if (w.period === 'all' || !w.from || !w.resetsAt) return 'All time';
  const from = new Date(w.from);
  const last = new Date(new Date(w.resetsAt).getTime() - 1);
  const wd = (d: Date) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]!;
  const short = (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]!.slice(0, 3)}`;
  if (w.period === 'day') return `${wd(from)} ${short(from)} ${from.getUTCFullYear()}`;
  if (w.period === 'week')
    return `${wd(from)} ${short(from)} – ${wd(last)} ${short(last)} ${last.getUTCFullYear()}`;
  return `${MONTHS[from.getUTCMonth()]!} ${from.getUTCFullYear()}`;
}

/** 'Resets every day at 00:00 UTC' — what happens when the countdown ends (only for the periods that reset). */
export const RESET_RULE: Record<BoardPeriod, string> = {
  day: 'Resets every day at 00:00 UTC',
  week: 'Resets every Monday at 00:00 UTC',
  month: 'Resets on the 1st of each month at 00:00 UTC',
  all: 'Never resets — all settled bets since the first',
};

// ── winners: URL state ──────────────────────────────────────────────────────────────────────────

export const WINNERS_PAGE_SIZE = 12;
export const PAGE_SIZES = [12, 24, 48] as const;

export const defaultSort = (scope: WinScope): WinSort => (scope === 'all' ? 'newest' : 'win');

export const DEFAULT_FILTERS: WinnersFilters = {
  scope: 'all',
  game: undefined,
  period: '7d',
  minPrize: '0',
  sort: undefined,
  page: 1,
  pageSize: WINNERS_PAGE_SIZE,
};

const oneOf = <T extends string>(list: readonly T[], v: string | null, fallback: T): T =>
  v !== null && (list as readonly string[]).includes(v) ? (v as T) : fallback;

/** Parses `?scope=games&period=30d&…`; anything unknown or inconsistent falls back to the defaults (never an error). */
export function parseWinnersFilters(p: URLSearchParams): WinnersFilters {
  const scope = oneOf(WIN_SCOPES, p.get('scope'), 'all');
  const gameRaw = p.get('game');
  const game = WIN_GAME_FILTERS.some((g) => g.slug === gameRaw)
    ? (gameRaw ?? undefined)
    : undefined;
  // a game filter implies its scope: the Global Pool is "pool", every other game is "games"
  const impliedScope: WinScope = game ? (game === 'global-pool' ? 'pool' : 'games') : scope;
  const sortRaw = p.get('sort');
  let sort: WinSort | undefined = (WIN_SORTS as readonly string[]).includes(sortRaw ?? '')
    ? (sortRaw as WinSort)
    : undefined;
  // the API refuses an amount sort across units, and a multiplier sort for pool prizes: fall back to the default sort
  if (impliedScope === 'all' && sort && sort !== 'newest') sort = undefined;
  if (impliedScope === 'pool' && sort === 'multiplier') sort = undefined;
  if (sort === defaultSort(impliedScope)) sort = undefined;
  const page = Math.max(1, Math.min(1000, Number.parseInt(p.get('page') ?? '1', 10) || 1));
  const size = Number.parseInt(p.get('pageSize') ?? '', 10);
  return {
    scope: impliedScope,
    game,
    period: oneOf(WIN_PERIODS, p.get('period'), '7d'),
    minPrize: oneOf(MIN_PRIZE_OPTIONS, p.get('minPrize'), '0'),
    sort,
    page,
    pageSize: (PAGE_SIZES as readonly number[]).includes(size) ? size : WINNERS_PAGE_SIZE,
  };
}

/** The query string for a filter state (defaults are left out, so the plain page is just `/winners`). */
export function winnersSearch(f: WinnersFilters): string {
  const p = new URLSearchParams();
  if (f.scope !== 'all') p.set('scope', f.scope);
  if (f.game) p.set('game', f.game);
  if (f.period !== '7d') p.set('period', f.period);
  if (f.minPrize !== '0') p.set('minPrize', f.minPrize);
  if (f.sort && f.sort !== defaultSort(f.scope)) p.set('sort', f.sort);
  if (f.page > 1) p.set('page', String(f.page));
  if (f.pageSize !== WINNERS_PAGE_SIZE) p.set('pageSize', String(f.pageSize));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** How many filters differ from the defaults (the badge on the mobile "Filters" button). */
export function activeFilterCount(f: WinnersFilters): number {
  return (
    (f.scope !== 'all' ? 1 : 0) +
    (f.game ? 1 : 0) +
    (f.period !== '7d' ? 1 : 0) +
    (f.minPrize !== '0' ? 1 : 0) +
    (f.sort && f.sort !== defaultSort(f.scope) ? 1 : 0)
  );
}

export const gameName = (slug: string): string =>
  WIN_GAME_FILTERS.find((g) => g.slug === slug)?.name ?? slug;

/** 'Showing 1–12 of 214 wins' — never more than the real total; 'No wins' when empty. */
export function rangeLabel(page: number, pageSize: number, total: number): string {
  if (total === 0) return 'No wins';
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return `Showing ${fmtCount(from)}–${fmtCount(to)} of ${fmtCount(total)} ${total === 1 ? 'win' : 'wins'}`;
}

/** The "nothing matches" sentence for a filter state ('No settled Pool Keno win of 1,000 or more in the last 24 hours.'). */
export function noMatchText(f: WinnersFilters): string {
  const what = f.game
    ? `${gameName(f.game)} ${f.game === 'global-pool' ? 'prize' : 'win'}`
    : f.scope === 'pool'
      ? 'Global Pool prize'
      : f.scope === 'games'
        ? 'game win'
        : 'win';
  const min =
    f.minPrize !== '0' ? ` of ${MIN_PRIZE_LABELS[f.minPrize].replace('+', '')} or more` : '';
  const when =
    f.period === 'all'
      ? 'in any period'
      : `in the last ${f.period === '24h' ? '24 hours' : f.period === '7d' ? '7 days' : '30 days'}`;
  return `No settled ${what}${min} ${when}. Try a longer period or a lower minimum.`;
}

export const pageCount = (total: number, pageSize: number): number =>
  Math.max(1, Math.ceil(total / pageSize));

/** '1 … 4 5 [6] 7 8 … 20' — page buttons around the current page. */
export function pageWindow(page: number, pages: number): (number | 'gap')[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: (number | 'gap')[] = [1];
  const lo = Math.max(2, page - 1);
  const hi = Math.min(pages - 1, page + 1);
  if (lo > 2) out.push('gap');
  for (let i = lo; i <= hi; i++) out.push(i);
  if (hi < pages - 1) out.push('gap');
  out.push(pages);
  return out;
}

// ── winners: row text ───────────────────────────────────────────────────────────────────────────

/** '50%' for 5000 bps, '0.5%' for 50 bps (null when unknown) — decimal arithmetic, never floats. */
export function shareText(bps: number | null): string | null {
  if (bps === null) return null;
  const pct = money(bps).div(100);
  return `${pct.isInteger() ? pct.toFixed(0) : pct.toFixed(2).replace(/0$/, '')}%`;
}

/** The two "details" lines of a row: pool → '1st prize' + '50% of 181,030.00 pool'; game → '21.40× cash-out' + 'on a 1,000.00 stake'. */
export function winDetails(row: WinRowView): { primary: string; secondary: string } {
  if (row.kind === 'pool' && row.pool) {
    const share = shareText(row.pool.shareBps);
    return {
      primary: prizeLabel(row.pool.place),
      secondary: share
        ? `${share} of ${fmt(row.pool.poolAmount)} pool`
        : `${fmt(row.pool.poolAmount)} pool`,
    };
  }
  const cash = row.game.slug === 'orbit-rush' ? 'cash-out' : 'payout';
  return {
    primary: row.multiplier ? `${fmtMult(row.multiplier)} ${cash}` : 'Win',
    secondary: row.stake ? `on a ${fmt(row.stake)} stake` : '',
  };
}

/** '#1,247' for a pool row, the bet reference ('D-10482') for a game row. */
export const referenceText = (row: WinRowView): string => row.reference;

// ── leaderboard: URL state + values ─────────────────────────────────────────────────────────────

export const BOARD_PAGE_SIZE = 15;

export interface BoardParams {
  period: BoardPeriod;
  metric: BoardMetric;
}

export function parseBoardParams(p: URLSearchParams): BoardParams {
  return {
    period: oneOf(BOARD_PERIODS, p.get('period'), 'week'),
    metric: oneOf(BOARD_METRICS, p.get('metric'), 'wagered'),
  };
}

export function boardSearch(b: BoardParams): string {
  const p = new URLSearchParams();
  if (b.period !== 'week') p.set('period', b.period);
  if (b.metric !== 'wagered') p.set('metric', b.metric);
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** The ranked value of a row for the selected metric, formatted ('9,210.00' · '10.00×'). */
export function metricText(
  row: Pick<BoardRowView, 'wagered' | 'bestMultiplier' | 'bestWin'>,
  metric: BoardMetric,
): string {
  if (metric === 'wagered') return fmt(row.wagered);
  if (metric === 'multiplier') return fmtMult(row.bestMultiplier);
  return fmt(row.bestWin);
}

export const boardTitle = (period: BoardPeriod): string => `${BOARD_PERIOD_LABELS[period]} board`;

/** What "your standing" says: listed with a rank, listed but with nothing in the window, or hidden. */
export function standingNote(s: {
  enabled: boolean;
  rank: number | null;
  bets: number;
  metric: BoardMetric;
}): string {
  if (!s.enabled) {
    return 'You are not on the public boards. Your own numbers below are visible only to you.';
  }
  if (s.rank !== null) return 'You are on the public board under the name you chose.';
  if (s.bets === 0) return 'No settled bets in this window yet.';
  if (s.metric !== 'wagered')
    return 'You need a winning bet in this window to be ranked on this board.';
  return 'Your numbers will appear on the next refresh.';
}

/** Is a game-playing call to action appropriate right now? (self-excluded / break / region / hold → no). */
export function playBlocked(s: { gate: string; paused: { gaming: boolean } } | undefined): {
  blocked: boolean;
  reason: 'break' | 'region' | 'hold' | 'onboarding' | null;
} {
  if (!s) return { blocked: false, reason: null };
  if (s.gate === 'self_excluded') return { blocked: true, reason: 'break' };
  if (s.gate === 'region') return { blocked: true, reason: 'region' };
  if (s.gate === 'suspended' || s.paused.gaming) return { blocked: true, reason: 'hold' };
  if (s.gate === 'onboarding') return { blocked: true, reason: 'onboarding' };
  return { blocked: false, reason: null };
}

export const PLAY_BLOCKED_COPY: Record<'break' | 'region' | 'hold' | 'onboarding', string> = {
  break:
    'You are on a break or self-excluded, so play links are hidden here. Boards stay readable; nothing counts while you are away.',
  region:
    'Playing is not available in your region, so play links are hidden here. Boards stay readable.',
  hold: 'Playing is paused on your account, so play links are hidden here. Boards stay readable.',
  onboarding: 'Finish setting up your account to play. Boards stay readable.',
};

// ── the ONE public-boards setting: what it names, and what "off" really covers (verify3 privacy#1 / truth#11) ─────────────────

/**
 * Every surface that names a player only while "Show me on public boards" is on. ONE list, used by the setting card in the
 * account (`privacy-setting.tsx`) and by the switch on the promotion pages (`promotions/format.ts` `PUBLIC_BOARDS_HELP`),
 * so a player who opts in from a promotion page consents to exactly what the account page says — and to what the privacy
 * policy lists (`legal-docs.tsx`): the Winners Hall, the leaderboards, the tournament table, Global Pool round, draw and feed
 * pages, and the Orbit Rush live bets.
 */
export const PUBLIC_BOARDS_SURFACES =
  'the Winners Hall, the leaderboards, the tournament table, Global Pool round, draw and feed pages and the Orbit Rush live bets';

/** What a player who stays off looks like (shared by the account card and the promotion switch). */
export const PUBLIC_BOARDS_OFF_EFFECT =
  'your wins and bets show as “Hidden player” (the amount, the time and the proof stay public, without a name) and you are not ranked';

/**
 * What the OFF state truthfully covers (docs/COMMUNITY.md "Copy that names who is hidden"): no public surface names the
 * player. It is NOT absolute — the player who invited them sees them masked (REFERRALS.md §3) and staff consoles name
 * players behind role-based access — so the sentence says exactly what is true.
 */
export const PUBLIC_BOARDS_OFF_NOTE =
  'Off — no public board, round page, live feed or tournament table names you. The player who invited you sees you masked.';

export type { MinPrize, WinPeriod, WinScope, WinSort };
