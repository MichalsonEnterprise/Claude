/**
 * PUB-04 details copy for Pool Keno (GM-07). The payout table is COMPUTED from the published paytable and the exact
 * hypergeometric chances (`keno.kenoTable`, `keno.kenoHitChance`, `@gp/shared/fair`) — never typed by hand. DEMO credits
 * only (no cash value).
 */
import { FAIR_GAMES } from '@gp/shared/fair';
import { formatAmount } from '@gp/shared/money';

import { payoutPreview } from '@/components/games/kit/amount';
import type { GameContent } from '@/components/games/lobby/game-content';

import { DEFAULT_RISK, MAX_PICKS, RISK_LABEL, fmtMult, kenoStats, tableName } from './keno-math';

/** The designed GM-07 table (6 picks · Classic): one row per number of hits with its exact chance. */
function hitRows(picks = 6, risk = DEFAULT_RISK): string[][] {
  return kenoStats(risk, picks).rows.map((r) => [
    `${r.hits} hit${r.hits === 1 ? '' : 's'}`,
    `${r.chance}%`,
    fmtMult(r.multiplier),
    `${formatAmount(payoutPreview('10.00', r.multiplier))} DEMO`,
  ]);
}

const GM07 = kenoStats(DEFAULT_RISK, 6);

export const KENO_CONTENT: GameContent = {
  tagline:
    'Pick 1–10 numbers from 1–40, then 10 numbers are drawn without repeats. The table for your picks and risk level — every payout with its exact chance — is shown before you bet.',
  rail: { houseEdge: '1.00–1.35%', rtp: '98.65–99.00%' },
  heroFacts: ['House edge 1.00–1.35%', 'RTP 98.65–99.00% per table', 'Pick 1–10 · 10 drawn from 40'],
  facts: [
    ['House edge', '1.00–1.35%', 'exact per table — shown on the game'],
    ['Return to player', '98.65–99.00%', 'exact per table (6 picks Classic: ' + GM07.rtp + '%)'],
    ['Numbers', '1–40', 'you pick 1–10, 10 are drawn'],
    ['Risk', 'Low · Classic · Medium · High', 'changes the paytable, not the draw'],
    ['Min bet', '0.10', 'DEMO credits per draw'],
    ['Max bet', '1,000.00', 'DEMO credits per draw'],
  ],
  steps: [
    ['Pick your numbers', `Tap 1–${MAX_PICKS} numbers on the 1–40 board, or use Quick pick for a random set of your own numbers.`],
    ['Choose a risk level', 'Low, Classic, Medium or High. The payout for every number of hits, with its exact chance, is printed under the board before you bet.'],
    ['Bet and watch the draw', 'The 10 numbers are fixed by your seeds the moment you bet; the board only reveals them one by one.'],
    ['Check the draw', 'Rotate your seed pair to reveal the server seed and re-derive the shuffle behind all 10 numbers in the verifier.'],
  ],
  rules: [
    ...FAIR_GAMES['pool-keno'].rules,
    'Drawn numbers are the first 10 positions of a shuffle of 1…40 fixed by your seeds — no number can be drawn twice, and every number has the same chance on every draw.',
    `Hits = your picks that were drawn. Payout = bet × the multiplier the table publishes for your risk level, pick count and number of hits, truncated to 6 decimals; a hit count that pays 0.00× loses the stake.`,
    `Designed example — ${tableName(DEFAULT_RISK, 6)}: ${GM07.rows.map((r) => `${r.hits} → ${fmtMult(r.multiplier)}`).join(' · ')}; ${GM07.noPay.chance}% of draws (0 or 1 hit) pay nothing; exact RTP ${GM07.rtp}%.`,
  ],
  payouts: {
    headers: ['Hits', 'Chance per draw', 'Multiplier', '10.00 bet returns'],
    unit: `${tableName(DEFAULT_RISK, 6)} — an example for a 10.00 DEMO bet`,
    rows: hitRows(),
    foot: `Every other table (1–${MAX_PICKS} picks × ${Object.values(RISK_LABEL).join(' / ')}) has its own published row: pick your numbers and risk on the game to see it with its exact chances. The chances of one table add up to 100%; the 6-pick Classic table returns ${GM07.rtp}% in the long run.`,
  },
  pf: {
    title: 'Provably fair — the whole draw is checkable',
    body: 'The 10 numbers come from a server seed (hashed and shown before you bet), your client seed and a nonce: a forward Fisher–Yates shuffle of 1…40 on the HMAC-SHA256 stream, and the first 10 positions are the draw. After rotating your seed you can recompute every step in the verifier.',
    steps: [
      'Commit — the server seed hash is shown before you bet.',
      'Draw — server seed + client seed + nonce → a shuffle of 1…40, the first 10 are drawn.',
      'Verify — rotate your seed pair to reveal it and recompute the draw of any past bet.',
    ],
    noun: 'draw',
  },
};
