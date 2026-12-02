import { formatCount } from '@gp/shared/format';
import { MoneyDecimal } from '@gp/shared/money';

import type { PoolHistoryPoint } from '@/lib/data/types';

import { axisDate } from './chart-data';
import type { BarDatum } from './bar-chart';

/**
 * Illustrative DEMO datasets for the /design-system chart specimens (Figma DS-08 "Examples in context"). Every value is
 * a DEMO value: the 14-day window is 14 – 27 Nov 2026 with one daily round (#1,235 … #1,248), the same slice the pool
 * history chart uses, so pool 186,400.00 → fees 932.00 → 1st prize 93,200.00 agree across the cards.
 */

/** Closing pool per daily round #1,235 … #1,248 (chart-only DEMO values + the shared DEMO rounds #1,244 – #1,248). */
export const POOL_BY_ROUND: readonly { round: number; pool: string; status: 'settled' | 'cancelled' | 'open' }[] = [
  { round: 1235, pool: '151320.00', status: 'settled' },
  { round: 1236, pool: '158960.00', status: 'settled' },
  { round: 1237, pool: '150410.00', status: 'settled' },
  { round: 1238, pool: '161870.00', status: 'settled' },
  { round: 1239, pool: '169540.00', status: 'settled' },
  { round: 1240, pool: '165230.00', status: 'settled' },
  { round: 1241, pool: '174880.00', status: 'settled' },
  { round: 1242, pool: '179060.00', status: 'settled' },
  { round: 1243, pool: '176520.00', status: 'settled' },
  { round: 1244, pool: '181030.00', status: 'settled' },
  { round: 1245, pool: '46850.00', status: 'cancelled' },
  { round: 1246, pool: '172540.00', status: 'settled' },
  { round: 1247, pool: '173050.00', status: 'settled' },
  { round: 1248, pool: '186400.00', status: 'open' },
];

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

export const FEES_PER_ROUND: BarDatum[] = POOL_BY_ROUND.map((r) => {
  const iso = dayOf(r.round);
  const cancelled = r.status === 'cancelled';
  const open = r.status === 'open';
  return {
    key: String(r.round),
    label: axisDate(iso),
    header: longDate(iso, r.round),
    // A cancelled round refunds every entry in full: no fee was collected, so no bar — the "Refunded" label says why.
    parts: [{ key: 'fees', value: cancelled ? '0.00' : feeOf(r.pool) }],
    note: cancelled ? 'Refunded' : undefined,
    token: open ? 'chart-series-4' : undefined,
    endLabel: open ? feeOf(r.pool) : undefined,
  };
});

/** Sum of the fees of settled rounds + the accruing round (the headline of the fees card). */
export const FEES_TOTAL: string = POOL_BY_ROUND.filter((r) => r.status !== 'cancelled')
  .reduce((s, r) => s.plus(feeOf(r.pool)), new MoneyDecimal(0))
  .toFixed(2);

const BNB = [179600, 188600, 171400, 195700, 191600, 181300, 200100, 190300, 202200, 187600, 206400, 195200, 214800, 170900];
const ARB = [103700, 113200, 96000, 108000, 110800, 100200, 113900, 115600, 109000, 111000, 122100, 117200, 125200, 104900];
const ETH = [80800, 89100, 77000, 84100, 86000, 79600, 91100, 88000, 85000, 90000, 93500, 89400, 94300, 82400];
const OTH = [27300, 29800, 26000, 29300, 27900, 26900, 30900, 28500, 30000, 28200, 32700, 29800, 32300, 24600];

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

export const DEPOSITS_TOTAL: string = [...BNB, ...ARB, ...ETH, ...OTH]
  .reduce((s, v) => s.plus(v), new MoneyDecimal(0))
  .toFixed(2);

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

/** Pool Dice: last 1,000 rolls in 20 bins of 5.00 (46 – 55 per bin, expected 50). */
export const DICE_BINS: readonly { from: string; to: string; count: number }[] = [
  47, 53, 49, 51, 46, 54, 50, 48, 52, 52, 49, 51, 54, 47, 50, 55, 52, 49, 47, 50,
].map((count, i) => ({
  from: (i * 5).toFixed(2),
  to: i === 19 ? '99.99' : (i * 5 + 4.99).toFixed(2),
  count,
}));

/** Orbit Rush round #88,214: m(t) = e^(0.1·t), crashed at 4.12× (≈ 14.2 s); cash-outs on the curve. */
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
