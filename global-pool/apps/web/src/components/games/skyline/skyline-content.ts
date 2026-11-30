/**
 * PUB-04 details copy for Skyline (GM-05). The payout table is COMPUTED with the published formula (win chance = 99 ÷ target,
 * payout = bet × target) — never typed by hand. DEMO credits only (no cash value).
 */
import { FAIR_GAMES } from '@gp/shared/fair';
import { formatAmount, money } from '@gp/shared/money';

import { payoutPreview, profitPreview } from '@/components/games/kit/amount';
import type { GameContent } from '@/components/games/lobby/game-content';

import { multLabel, winChanceLabel } from './skyline-math';

function targetRows(): string[][] {
  return ['1.10', '1.50', '2.00', '3.00', '5.00', '10.00', '100.00', '1000.00'].map((t) => [
    multLabel(t),
    `${winChanceLabel(t)}%`,
    `${formatAmount(payoutPreview('10.00', t))} DEMO`,
    `+${formatAmount(profitPreview('10.00', t))}`,
  ]);
}

export const SKYLINE_CONTENT: GameContent = {
  tagline:
    'Pick a target multiplier from 1.01× to 1,000.00×. One result is drawn from your seeds — if it reaches your target you win bet × target. The higher the target, the lower the chance.',
  heroFacts: ['House edge 1.00%', 'RTP 99.00%', 'Targets 1.01×–1,000.00×'],
  facts: [
    ['House edge', '1.00%', 'the same at every target'],
    ['Return to player', '99.00%', 'theoretical, over the long run'],
    ['Win chance', '99 ÷ target', '2.00× → 49.50% · 10.00× → 9.90%'],
    ['Targets', '1.01×–1,000.00×', 'two decimals'],
    ['Min bet', '0.10', 'DEMO credits per round'],
    ['Max bet', '1,000.00', 'DEMO credits per round'],
  ],
  steps: [
    ['Set your bet', 'Enter 0.10–1,000.00 DEMO credits (no cash value).'],
    ['Choose a target', 'Type a multiplier from 1.01× to 1,000.00×. Win chance (99 ÷ target) and the payout update as you type.'],
    ['Place the bet', 'The result is fixed by your seeds when you press Bet; the rocket and the counting number only reveal it.'],
    ['Win or lose', 'A result at or above your target pays bet × target; below it the stake is lost. Open the result to verify it.'],
  ],
  rules: [
    ...FAIR_GAMES.skyline.rules,
    'The result is never below 1.00×. A win pays your stake multiplied by YOUR target (not by the result), truncated to 6 decimals.',
    'Every round is independent: raising your bet after a loss does not change your chances.',
  ],
  payouts: {
    headers: ['Target', 'Win chance', '10.00 bet returns', 'Profit'],
    unit: 'Example for a 10.00 DEMO bet',
    rows: targetRows(),
    foot: 'Win chance = 99 ÷ target, so every target returns 99.00% in the long run (house edge 1.00%). Higher targets win rarely but pay more.',
  },
  pf: {
    title: 'Provably fair — check any round',
    body: 'Your result comes from a server seed (hashed and shown before you bet), your client seed and a nonce. The first 52 bits of the HMAC-SHA256 stream give H; result = floor(99 · 2⁵² ÷ (2⁵² − H)) ÷ 100.',
    steps: [
      'Commit — the server seed hash is shown before you bet.',
      'Bet — server seed + client seed + nonce → one result.',
      'Verify — rotate your seed pair to reveal it and recompute any past round in the verifier.',
    ],
    noun: 'round',
  },
};

/** Sanity helper for tests. */
export const exampleReturn = (t: string): string => money(payoutPreview('10.00', t)).toFixed(2);
