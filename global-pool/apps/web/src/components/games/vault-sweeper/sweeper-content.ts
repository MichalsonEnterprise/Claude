/**
 * PUB-04 details content of Vault Sweeper (docs/GAMES.md §3). Every multiplier is COMPUTED with the shared rule module
 * (`@gp/shared/fair` → `mines`), never typed by hand. DEMO credits only (no cash value).
 */
import { FAIR_GAMES, mines } from '@gp/shared/fair';
import { formatAmount, money } from '@gp/shared/money';

import { payoutPreview } from '@/components/games/kit/amount';
import type { GameContent } from '@/components/games/lobby/game-content';

const fmt = (v: string) => formatAmount(v);

/** (mines, gems) pairs shown in the table: the designed 3-mine board first, then the extremes. */
const ROWS: [number, number][] = [
  [3, 1],
  [3, 3],
  [3, 5],
  [3, 10],
  [3, 22],
  [1, 1],
  [5, 3],
  [10, 3],
  [24, 1],
];

export const SWEEPER_CONTENT: GameContent = {
  tagline:
    'Reveal gems on a 5×5 board and avoid the mines. Every gem raises your multiplier; cash out any time after your first gem — or lose the stake on a mine.',
  heroFacts: ['House edge up to 1.72%', '1–24 mines', 'Max payout 100,000.00'],
  facts: [
    // games#3: the multiplier is truncated to 2 decimals, so the exact return is a RANGE (1 mine, 4 gems is the worst case: 98.28%)
    ['House edge', 'up to 1.72%', '1.00% before the multiplier is rounded down to 2 decimals'],
    ['Return to player', '98.28–99.00%', 'theoretical, over the long run — exact per board'],
    ['Min bet', '0.10', 'DEMO credits per round'],
    ['Max bet', '1,000.00', 'DEMO credits per round'],
    ['Mines', '1–24', 'you choose before the round'],
    ['Max payout', '100,000.00', 'DEMO credits per round'],
  ],
  steps: [
    ['Set your bet and the mines', 'Stake 0.10–1,000.00 DEMO credits (no cash value) and choose 1–24 mines. More mines = bigger multipliers, more risk.'],
    ['Reveal tiles', 'Tap a tile. A gem raises your multiplier; the next tile’s multiplier and chance are shown before you tap.'],
    ['Cash out', 'After at least one gem you can cash out at the current multiplier — stake × multiplier, truncated to 2 decimals.'],
    ['Or hit a mine', 'A mine ends the round and the stake is lost. The whole board is then revealed and you can verify it.'],
  ],
  rules: [
    ...FAIR_GAMES['vault-sweeper'].rules,
    'The mine positions are fixed by your seeds before your first pick — what you tap never changes where the mines are.',
    'A round you do not finish stays open on the server; open the game again to continue it.',
    'A run that reaches the 100,000.00 max payout is cashed out there.',
  ],
  payouts: {
    headers: ['Mines · gems found', 'Chance all picks are gems', 'Multiplier', '10.00 bet returns'],
    unit: 'Example for a 10.00 DEMO bet',
    rows: ROWS.map(([m, g]) => {
      const mult = mines.minesMultiplier(m, g);
      // exact chance that all g picks are gems: Π (25 − m − i) ÷ (25 − i), as a percentage
      let p = money(100);
      for (let i = 0; i < g; i += 1) p = p.times(mines.MINES_RULES.tiles - m - i).div(mines.MINES_RULES.tiles - i);
      const chance = p.toDecimalPlaces(2, 1).toFixed(2);
      return [`${m} mine${m === 1 ? '' : 's'} · ${g} gem${g === 1 ? '' : 's'}`, `${chance}%`, `${mult}×`, `${fmt(payoutPreview('10.00', mult))} DEMO`];
    }),
    foot: 'Multiplier after k gems = 0.99 × C(25, k) ÷ C(25 − mines, k), truncated to 2 decimals — so the exact return is at most 99.00% and as low as 98.28% (the chance column is the exact probability that every pick is a gem; the multiplier is about 0.99 ÷ that chance).',
  },
  pf: {
    title: 'Provably fair — the board is committed first',
    body: 'The mine positions come from a hashed server seed you see before betting, your client seed and the round’s nonce — a shuffle of the 25 tiles fixed before your first pick.',
    steps: [
      'Commit — the server seed hash is shown before you bet.',
      'Shuffle — server seed + client seed + nonce → a Fisher–Yates shuffle of tiles 0–24; the first N tiles are the mines.',
      'Verify — rotate your seed pair to reveal it and re-derive the mine positions of any round in the verifier.',
    ],
    noun: 'round',
  },
};
