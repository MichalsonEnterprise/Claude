/**
 * PUB-04 details content of High Card (docs/GAMES.md §3). Chances and multipliers are COMPUTED with the shared rule module
 * (`@gp/shared/fair` → `hilo`), never typed by hand. DEMO credits only (no cash value).
 */
import { FAIR_GAMES, hilo } from '@gp/shared/fair';

import type { GameContent } from '@/components/games/lobby/game-content';

const NAMES = ['Ace (low)', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King (high)'];
const cell = (o: { chance: string; multiplier: string } | null) => (o ? `${o.chance}% · ${o.multiplier}×` : 'not offered');

export const HILO_CONTENT: GameContent = {
  tagline:
    'Call whether the next card is higher or lower. Each right call multiplies your run — cash out whenever you like, or skip a card for free.',
  heroFacts: ['House edge 1.00–1.54% per call', 'Ace low · King high', 'Max payout 100,000.00'],
  facts: [
    // games#3: the per-call multiplier is truncated to 2 decimals, so one call returns 98.46–99.00% and a run of k calls AT MOST 0.99ᵏ
    ['House edge', '1.00–1.54%', 'per call: 1.00% before the multiplier is rounded down to 2 decimals'],
    ['Per-call multiplier', '0.99 ÷ chance', 'a run of k calls returns at most 0.99ᵏ of the stake'],
    ['Min bet', '0.10', 'DEMO credits per run'],
    ['Max bet', '1,000.00', 'DEMO credits per run'],
    ['Skips', 'Free', 'no change to your multiplier'],
    ['Max payout', '100,000.00', 'DEMO credits per run'],
  ],
  steps: [
    ['Set your bet', 'Stake 0.10–1,000.00 DEMO credits (no cash value). The first card is drawn from a fresh 52-card deck.'],
    ['Call higher or lower', 'Higher or same / Lower or same — the chance and multiplier of each call are shown first. An equal rank wins either call.'],
    ['Skip or cash out', 'Skip a card for free any time, or cash out after at least one right call at the current multiplier.'],
    ['A wrong call ends the run', 'The stake is lost. Every card of the run can be re-derived in the verifier.'],
  ],
  rules: [
    ...FAIR_GAMES['high-card'].rules,
    'Every card is drawn from a fresh 52-card deck, so earlier cards never change the odds.',
    'A call that cannot lose (Ace higher, King lower) is not offered.',
    'A run that reaches the 100,000.00 max payout is cashed out there.',
  ],
  payouts: {
    headers: ['Card showing', 'Higher or same', 'Lower or same', 'Equal rank'],
    unit: 'Chance · multiplier per call',
    rows: NAMES.map((n, i) => {
      const o = hilo.hiloOffer(i + 1);
      return [n, cell(o.higher_or_same), cell(o.lower_or_same), '7.69% — wins either call'];
    }),
    foot: 'Multiplier per call = 0.99 ÷ chance (higher or same: (14 − rank) ÷ 13, lower or same: rank ÷ 13), truncated for display. The run multiplier is the product of every right call, truncated to 2 decimals for the cash-out value — so a run of k calls returns at most 0.99ᵏ of the stake, and slightly less after truncation.',
  },
  pf: {
    title: 'Provably fair — every card is checkable',
    body: 'Each card is the next uniform draw 0–51 from the HMAC stream of your hashed server seed, client seed and the run’s nonce (rank = n mod 13 + 1, suit by n div 13).',
    steps: [
      'Commit — the server seed hash is shown before you bet.',
      'Draw — server seed + client seed + nonce → card after card, in order, as your run needs them.',
      'Verify — rotate your seed pair to reveal it and re-derive every card of any run in the verifier.',
    ],
    noun: 'run',
  },
};
