/**
 * PUB-04 details copy for Pinfall (GM-04). The payout table is COMPUTED from the published multiplier table and the exact
 * binomial chances (`pinfall-math`, `@gp/shared/fair`) — never typed by hand. DEMO credits only (no cash value).
 */
import { FAIR_GAMES } from '@gp/shared/fair';
import { formatAmount, money } from '@gp/shared/money';

import { payoutPreview } from '@/components/games/kit/amount';
import type { GameContent } from '@/components/games/lobby/game-content';

import { bucketChance, chanceLabel, bucketOdds, rtpLabel, tableOf } from './pinfall-math';

/** The designed GM-04 board: 16 rows · Medium, edge → centre, mirrored buckets merged (edges share one row). */
function boardRows(rows = 16, risk: 'low' | 'medium' | 'high' = 'medium'): string[][] {
  const table = tableOf(rows, risk);
  const half = Math.ceil((rows + 1) / 2);
  return table.slice(0, half).map((m, k) => {
    const mirror = rows - k;
    const single = mirror === k;
    const label = single ? `Bucket ${k + 1} (centre)` : `Buckets ${k + 1} and ${mirror + 1}`;
    const chance = single ? bucketChance(rows, k) : chanceLabel(bucketOdds(rows, [k, mirror]));
    return [label, `${chance}%`, `${m}×`, `${formatAmount(payoutPreview('10.00', m))} DEMO`];
  });
}

export const PINFALL_CONTENT: GameContent = {
  tagline:
    'Drop a ball through 8–16 rows of pegs. At every peg it bounces left or right with equal chance and lands in a bucket — the multiplier printed in it is your payout.',
  heroFacts: ['House edge 0.98–1.02% per board', 'RTP 98.98–99.02% per board', '8–16 rows · low, medium, high'],
  facts: [
    ['House edge', '0.98–1.02%', 'exact per board — shown on the game'],
    ['Return to player', '98.98–99.02%', 'exact per board — shown on the game'],
    ['Rows', '8–16', 'one left / right decision per row'],
    ['Risk', 'Low · Medium · High', 'changes the multipliers, not the chances'],
    ['Min bet', '0.10', 'DEMO credits per ball'],
    ['Max bet', '1,000.00', 'DEMO credits per ball'],
  ],
  steps: [
    ['Pick a board', 'Choose 8–16 rows and low, medium or high risk. Every bucket multiplier of that board is printed under the pegs before you bet.'],
    ['Set your bet', 'Enter 0.10–1,000.00 DEMO credits (no cash value). Each ball is a separate bet.'],
    ['Drop the ball', 'The path is fixed by your seeds when you press Drop; the animation only shows it. Most balls land in the centre buckets, which pay under 1×.'],
    ['Check the path', 'Rotate your seed pair to reveal the server seed and re-derive every row decision in the verifier.'],
  ],
  rules: [
    ...FAIR_GAMES.pinfall.rules,
    `Bucket k (counting from the left, 0 to rows) has chance C(rows, k) ÷ 2^rows — for 16 rows the edge buckets are 1 in 65,536 each and the centre bucket is 19.64%.`,
    `Payout = bet × the bucket multiplier of your board, truncated to 6 decimals. Buckets under 1× return part of your bet; only buckets above 1× are a profit.`,
    `Exact RTP of the designed 16-row Medium board: ${rtpLabel({ rows: 16, risk: 'medium' })}% (the other boards: 98.98–99.00%).`,
  ],
  payouts: {
    headers: ['Bucket', 'Chance (both sides)', 'Multiplier', '10.00 bet returns'],
    unit: '16 rows · Medium — an example for a 10.00 DEMO bet',
    rows: boardRows(),
    foot: `Other boards (8–16 rows, low / medium / high) have their own published rows: select them on the game to see every multiplier and chance. The sum of all chances is 100%; this board returns ${rtpLabel({ rows: 16, risk: 'medium' })}% in the long run.`,
  },
  pf: {
    title: 'Provably fair — every row decision is checkable',
    body: 'Each ball’s path comes from a server seed (hashed and shown before you drop), your client seed and a nonce. Row r reads the next 4 bytes of the HMAC-SHA256 stream: even → left, odd → right. After rotating your seed you can recompute all rows in the verifier.',
    steps: [
      'Commit — the server seed hash is shown before you drop.',
      'Drop — server seed + client seed + nonce → one left / right decision per row.',
      'Verify — rotate your seed pair to reveal it and recompute every row of any past ball.',
    ],
    noun: 'ball',
  },
};

/** Sanity helper for tests: the example payout of a multiplier for the 10.00 table. */
export const examplePayout = (m: string): string => money(payoutPreview('10.00', m)).toFixed(2);
