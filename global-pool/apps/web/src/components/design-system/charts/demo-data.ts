import { DEMO_CURRENT_ROUND, DEMO_PREVIOUS_ROUNDS } from '@gp/shared/demo';
import { formatCount } from '@gp/shared/format';
import { MoneyDecimal } from '@gp/shared/money';

import type { PoolHistoryPoint } from '@/lib/data/types';

import { axisDate, percentChange, sumMoney } from './chart-data';
import type { BarDatum } from './bar-chart';

/**
 * Illustrative DEMO datasets for the /design-system chart specimens (Figma DS-08 "Examples in context"). Every value is
 * a DEMO value: the 14-day window is 14 – 27 Nov 2026 with one daily round (#1,235 … #1,248), the same slice the pool
 * history chart uses, so pool 186,400.00 → fees 932.00 → 1st prize 93,200.00 agree across the cards.
 */

type RoundStatus = 'settled' | 'cancelled' | 'open';

/** #1,235 … #1,243: chart-only DEMO values (one daily round each, all settled). */
const CHART_ONLY_POOLS: readonly (readonly [number, string])[] = [
  [1235, '151320.00'],
  [1236, '158960.00'],
  [1237, '150410.00'],
  [1238, '161870.00'],
  [1239, '169540.00'],
  [1240, '165230.00'],
  [1241, '174880.00'],
  [1242, '179060.00'],
  [1243, '176520.00'],
];

/** #1,244 … #1,248 come from the shared DEMO rounds (one source: the pool, entries and fees printed elsewhere agree). */
const SHARED_ROUNDS = [...DEMO_PREVIOUS_ROUNDS, DEMO_CURRENT_ROUND].sort((a, b) => a.number - b.number);

/**
 * Closing pool per daily round #1,235 … #1,248. For a CANCELLED round the pool is the stakes that were taken in (entries ×
 * 10.00) and refunded; its platform fee (entries × 0.05) is kept (docs/API.md, ledger rule; owner question b).
 */
const roundRow = (round: number, pool: string, status: RoundStatus) => ({ round, pool, status });
export const POOL_BY_ROUND: readonly { round: number; pool: string; status: RoundStatus }[] = [
  ...CHART_ONLY_POOLS.map(([round, pool]) => roundRow(round, pool, 'settled')),
  ...SHARED_ROUNDS.map((r) =>
    roundRow(r.number, r.poolBalance ?? '0.00', r.status === 'cancelled' ? 'cancelled' : r.status === 'open' ? 'open' : 'settled'),
  ),
];

/** The cancelled round of the window (#1,245), read from the shared DEMO round: the timeline caption and the fees chart print THESE numbers. */
const cancelled = SHARED_ROUNDS.find((r) => r.status === 'cancelled')!;
export const CANCELLED_ROUND = {
  number: cancelled.number,
  participants: cancelled.participants ?? 0,
  minParticipants: cancelled.thresholds.minParticipants,
  entries: cancelled.entries ?? 0,
  /** Stakes taken in (entries × 10.00) = what is refunded. */
  stakes: cancelled.poolBalance ?? '0.00',
  minPool: cancelled.thresholds.minPool,
  /** Platform fees of the round: NOT refunded. */
  feeKept: cancelled.platformFees ?? '0.00',
} as const;

/** Closing / live pool of a round of the window. */
export const poolOf = (round: number): string => POOL_BY_ROUND.find((r) => r.round === round)!.pool;

/** Live pool of the open round vs the closing pool of the round before it (the "+7.8% vs #1,247" delta), from the same rows. */
export const POOL_DELTA = percentChange(poolOf(1247), poolOf(1248));

export const dayOf = (round: number) => {
  const d = new Date(Date.UTC(2026, 10, 27, 20, 0, 0));
  d.setUTCDate(d.getUTCDate() - (1248 - round));
  return d.toISOString();
};

const longDate = (iso: string, round: number) => {
  const d = new Date(iso);
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  return `${d.getUTCDate()} ${mon} ${d.getUTCFullYear()} · Round #${formatCount(round)}`;
};

/** Platform fee per round = pool × 0.5 % (0.05 USDT on every 10.00 entry). Fees are never part of the pool. */
export const feeOf = (pool: string): string => new MoneyDecimal(pool).times('0.005').toFixed(2);

/** The in-chart label of the cancelled round: stakes (only) are refunded, the 0.05 fee per entry is kept. */
export const CANCELLED_FEE_NOTE = 'Stakes refunded · fee kept';

export const FEES_PER_ROUND: BarDatum[] = POOL_BY_ROUND.map((r) => {
  const iso = dayOf(r.round);
  const cancelledRound = r.status === 'cancelled';
  const open = r.status === 'open';
  return {
    key: String(r.round),
    label: axisDate(iso),
    header: longDate(iso, r.round),
    // The fee of a cancelled round is KEPT (only the stakes are refunded): the bar is drawn and labelled, never a zero.
    parts: [{ key: 'fees', value: feeOf(r.pool) }],
    note: cancelledRound ? CANCELLED_FEE_NOTE : undefined,
    token: open ? 'chart-series-4' : undefined,
    endLabel: open ? feeOf(r.pool) : undefined,
  };
});

/** Rounds by status in the 14-day window (the fees note prints these counts). */
export const FEES_COUNTS = {
  settled: POOL_BY_ROUND.filter((r) => r.status === 'settled').length,
  cancelled: POOL_BY_ROUND.filter((r) => r.status === 'cancelled').length,
  open: POOL_BY_ROUND.filter((r) => r.status === 'open').length,
} as const;

/** Sum of the fees of every round in the window — settled, the cancelled one (kept) and the accruing round. */
export const FEES_TOTAL: string = new MoneyDecimal(sumMoney(FEES_PER_ROUND.map((f) => f.parts[0]!.value))).toFixed(2);

const BNB = [179600, 188600, 171400, 195700, 191600, 181300, 200100, 190300, 202200, 187600, 206400, 195200, 214800, 170900];
const ARB = [103700, 113200, 96000, 108000, 110800, 100200, 113900, 115600, 109000, 111000, 122100, 117200, 125200, 104900];
const ETH = [80800, 89100, 77000, 84100, 86000, 79600, 91100, 88000, 85000, 90000, 93500, 89400, 94300, 82400];
/** "Other" per day = Polygon + Solana (the folded tail). */
const OTH = [27300, 29800, 26000, 29300, 27900, 26900, 30900, 28500, 30000, 28200, 32700, 29800, 32300, 24600];
/** Polygon = 62 % of "Other" (decimal, rounded half up to whole USDT); Solana = the exact remainder, so Polygon + Solana = Other every day. */
const POLYGON = OTH.map((v) => new MoneyDecimal(v).times('0.62').toDecimalPlaces(0, MoneyDecimal.ROUND_HALF_UP).toFixed(0));
const SOLANA = OTH.map((v, i) => new MoneyDecimal(v).minus(POLYGON[i]!).toFixed(0));

/** Credited deposits per day by network, 14 – 27 Nov 2026 (the last day is partial: "Today · to 18:42 UTC"). */
export const DEPOSITS_BY_NETWORK: BarDatum[] = BNB.map((_, i) => {
  const iso = dayOf(1235 + i);
  const today = i === BNB.length - 1;
  return {
    key: `d${i}`,
    label: today ? 'Today' : axisDate(iso),
    header: `${longDate(iso, 1235 + i).split(' · ')[0]}${today ? ' · to 18:42 UTC' : ''}`,
    parts: [
      { key: 'bnb', value: String(BNB[i]) },
      { key: 'arbitrum', value: String(ARB[i]) },
      { key: 'ethereum', value: String(ETH[i]) },
      { key: 'other', value: String(OTH[i]) },
    ],
    endLabel: undefined,
  };
});

export const DEPOSITS_TOTAL: string = new MoneyDecimal(
  sumMoney([...BNB, ...ARB, ...ETH, ...OTH].map(String)),
).toFixed(2);

/** 14-day totals per network, summed from the SAME arrays the stacked chart draws (the "Fold the tail" card prints these). */
export const NETWORK_TOTALS = [
  { key: 'BNB Chain', value: sumMoney(BNB.map(String)) },
  { key: 'Arbitrum', value: sumMoney(ARB.map(String)) },
  { key: 'Ethereum', value: sumMoney(ETH.map(String)) },
  { key: 'Polygon', value: sumMoney(POLYGON) },
  { key: 'Solana', value: sumMoney(SOLANA) },
] as const;

/** The day shown by the multi-series tooltip specimen: 26 Nov (index 12) — header AND values come from this datum. */
export const MULTI_TOOLTIP_DAY: BarDatum = DEPOSITS_BY_NETWORK[12]!;

export const DEPOSIT_SERIES = [
  { key: 'bnb', label: 'BNB Chain', token: 'chart-series-1' },
  { key: 'arbitrum', label: 'Arbitrum', token: 'chart-series-2' },
  { key: 'ethereum', label: 'Ethereum', token: 'chart-series-3' },
  { key: 'other', label: 'Other — Polygon + Solana', token: 'chart-other' },
] as const;

/** Prize split of round #1,248 (fixed by the contract): 50 / 20 / 10 / 20 % of the pool. */
export const PRIZE_SPLIT = [
  { key: '1st', label: '1st prize', value: '93200.00', token: 'chart-prize-1' },
  { key: '2nd', label: '2nd prize', value: '37280.00', token: 'chart-prize-2' },
  { key: '3rd', label: '3rd prize', value: '18640.00', token: 'chart-prize-3' },
  { key: 'runner', label: 'Runner-up × 10', value: '37280.00', token: 'chart-prize-4' },
] as const;

/** Pool Roulette: the last 50 results, newest first (#88,190 … #88,141): 23 red · 23 black · 4 zero. */
export const LAST_50_SPINS: readonly number[] = [
  11, 12, 29, 7, 6, 2, 27, 2, 6, 23, 16, 2, 2, 16, 25, 35, 11, 0, 29, 6, 3, 21, 32, 30, 2, 0, 34, 15, 21, 1, 31, 14, 0, 33,
  36, 20, 10, 34, 24, 36, 13, 0, 19, 13, 8, 9, 1, 32, 9, 8,
];

/** Pool Dice: last 1,000 rolls in 20 bins of 5.00 (counts sum to exactly 1,000, expected 50 per bin). */
export const DICE_BINS: readonly { from: string; to: string; count: number }[] = [
  47, 53, 49, 51, 46, 52, 50, 48, 52, 52, 49, 51, 52, 47, 50, 53, 52, 49, 47, 50,
].map((count, i) => ({
  from: new MoneyDecimal(i * 5).toFixed(2),
  to: i === 19 ? '99.99' : new MoneyDecimal(i * 5).plus('4.99').toFixed(2),
  count,
}));

/** Everything the histogram card prints, derived from DICE_BINS (headline, min / max, expected, the bin tooltip). */
export const DICE_STATS = (() => {
  const counts = DICE_BINS.map((b) => b.count);
  const total = sumMoney(counts.map(String));
  const rolls = counts.reduce((a, b) => a + b, 0); // roll COUNTS (integers), not amounts
  const bin = DICE_BINS[9]!; // 45.00 – 49.99, the bin of the tooltip specimen
  return {
    total,
    rolls,
    min: Math.min(...counts),
    max: Math.max(...counts),
    expected: new MoneyDecimal(total).div(DICE_BINS.length).toFixed(),
    tooltip: { header: `Rolls ${bin.from} – ${bin.to}`, value: `${formatCount(bin.count)} of ${formatCount(rolls)}` },
  };
})();

/** Orbit Rush round #88,214: m(t) = e^(0.1117·t) (the game's own curve), crashed at 4.12× (≈ 12.7 s); cash-outs on the curve. */
export const CRASH_CASHOUTS = [
  { who: '@nova.k', at: '1.85', label: '@nova.k 1.85× · +17.00' },
  { who: '@orbit_77', at: '2.40', label: '@orbit_77 2.40× · +56.00' },
  { who: '@mira.sol', at: '3.00', label: '@mira.sol 3.00× · +100.00' },
] as const;

/** 24-hour player counts (Players now sparkline rows). */
export const SPARK = {
  up: ['40', '43', '41', '47', '52', '50', '58', '61', '60', '66'],
  down: ['68', '66', '67', '63', '60', '61', '57', '55', '56', '52'],
  flat: ['34', '35', '33', '34', '34', '33', '35', '34', '34', '34'],
} as const;

/** The same series as PoolHistoryPoint[] for the real Chart/Line-Area (`PoolBalanceChart`). */
export const POOL_POINTS: PoolHistoryPoint[] = POOL_BY_ROUND.map((r) => ({
  roundNumber: r.round,
  closesAt: dayOf(r.round),
  pool: r.pool,
  status: r.status === 'cancelled' ? 'cancelled' : r.status === 'open' ? 'open' : 'settled',
  isDemo: true,
}));
