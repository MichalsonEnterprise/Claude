import type { Metadata } from 'next';

import { PinfallGame } from '@/components/games/pinfall/pinfall-game';

export const metadata: Metadata = {
  title: 'Pinfall — DEMO credits · GLOBAL POOL',
  description:
    'Pinfall: drop a ball through 8–16 rows of pegs, pick low, medium or high risk and read every bucket multiplier first. Provably fair, 1.00% house edge. DEMO credits only — no cash value.',
};

/** GM-04 — Pinfall (DEMO credits only; every path settles on the server from commit–reveal seeds). */
export default function PinfallPage() {
  return <PinfallGame />;
}
