/**
 * PUB-04 details copy for Fortune Ring (GM-06). The payout table is COMPUTED from the published ring layout
 * (`wheel.wheelLayout`, `@gp/shared/fair`) and exact segment counts — never typed by hand. DEMO credits only (no cash value).
 */
import { FAIR_GAMES } from '@gp/shared/fair';
import { formatAmount } from '@gp/shared/money';

import { payoutPreview } from '@/components/games/kit/amount';
import type { GameContent } from '@/components/games/lobby/game-content';

import { DEFAULT_RISK, DEFAULT_SEGMENTS, fmtMult, ringName, ringStats } from './ring-math';

/** The designed GM-06 ring (Medium · 30): one row per multiplier with its segment count and exact chance. */
function ringRows(risk = DEFAULT_RISK, segments = DEFAULT_SEGMENTS): string[][] {
  const stats = ringStats(risk, segments);
  return stats.tiers.map((t) => [
    fmtMult(t.multiplier),
    `${t.count} of ${segments}`,
    `${t.chance}%`,
    `${formatAmount(payoutPreview('10.00', t.multiplier))} DEMO`,
  ]);
}

const GM06 = ringStats(DEFAULT_RISK, DEFAULT_SEGMENTS);

export const RING_CONTENT: GameContent = {
  tagline:
    'Pick a risk level and a ring of 10–50 segments, then spin. The segment under the pointer sets your payout — every ring is published with its full segment list.',
  heroFacts: ['House edge 1.00%', 'RTP 99.00% on every ring', '10–50 segments · low, medium, high'],
  facts: [
    ['House edge', '1.00%', 'exact on every ring'],
    ['Return to player', '99.00%', 'sum of all segments ÷ segments'],
    ['Segments', '10 · 20 · 30 · 40 · 50', 'every segment equally likely'],
    ['Risk', 'Low · Medium · High', 'changes the layout, not the chances'],
    ['Min bet', '0.10', 'DEMO credits per spin'],
    ['Max bet', '1,000.00', 'DEMO credits per spin'],
  ],
  steps: [
    ['Pick a ring', 'Choose Low, Medium or High risk and 10–50 segments. Every multiplier of that ring, with its exact chance, is printed under the wheel before you spin.'],
    ['Set your bet', 'Enter 0.10–1,000.00 DEMO credits (no cash value). Each spin is a separate bet.'],
    ['Spin', 'The segment is fixed by your seeds the moment you press Spin; the wheel only shows it. It always turns for the same time, whatever the result.'],
    ['Check the segment', 'Rotate your seed pair to reveal the server seed and re-derive the segment in the verifier.'],
  ],
  rules: [
    ...FAIR_GAMES['fortune-ring'].rules,
    `Segments are numbered clockwise from the pointer (segment 1 first). The ring you pick is published segment by segment — nothing is hidden or changes during a session.`,
    `Medium · 30 (the designed ring): ${GM06.tiers
      .slice()
      .reverse()
      .map((t) => `${fmtMult(t.multiplier)} on ${t.count}`)
      .join(' · ')} of ${DEFAULT_SEGMENTS} segments — ${GM06.noWin.count} of ${DEFAULT_SEGMENTS} (${GM06.noWin.chance}%) pay 0.00×.`,
    `Payout = bet × the multiplier of the segment under the pointer, truncated to 6 decimals. Exact RTP of every ring: 99.00% (house edge 1.00%).`,
  ],
  payouts: {
    headers: ['Multiplier', 'Segments', 'Chance per spin', '10.00 bet returns'],
    unit: `${ringName(DEFAULT_RISK, DEFAULT_SEGMENTS)} — an example for a 10.00 DEMO bet`,
    rows: ringRows(),
    foot: `Every other ring (low / medium / high × 10, 20, 30, 40, 50 segments) has its own published rows: select it on the game to see each multiplier, its segment count and its chance. The chances of one ring add up to 100%; every ring returns 99.00% in the long run. High risk has one paying segment (e.g. ${fmtMult(ringStats('high', 30).top.multiplier)} on 30 segments).`,
  },
  pf: {
    title: 'Provably fair — the segment is checkable',
    body: 'Each spin comes from a server seed (hashed and shown before you spin), your client seed and a nonce. The first 4 bytes of the HMAC-SHA256 stream, taken modulo the number of segments, give the segment under the pointer. After rotating your seed you can recompute it in the verifier.',
    steps: [
      'Commit — the server seed hash is shown before you spin.',
      'Spin — server seed + client seed + nonce → one segment of your ring.',
      'Verify — rotate your seed pair to reveal it and recompute the segment of any past spin.',
    ],
    noun: 'spin',
  },
};
