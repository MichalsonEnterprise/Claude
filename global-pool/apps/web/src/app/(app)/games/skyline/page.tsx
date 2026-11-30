import type { Metadata } from 'next';

import { SkylineGame } from '@/components/games/skyline/skyline-game';

export const metadata: Metadata = {
  title: 'Skyline — DEMO credits · GLOBAL POOL',
  description:
    'Skyline: pick a target multiplier from 1.01× to 1,000.00×; a result at or above it wins bet × target. Win chance = 99 ÷ target. Provably fair, 1.00% house edge. DEMO credits only — no cash value.',
};

/** GM-05 — Skyline (DEMO credits only; every result settles on the server from commit–reveal seeds). */
export default function SkylinePage() {
  return <SkylineGame />;
}
