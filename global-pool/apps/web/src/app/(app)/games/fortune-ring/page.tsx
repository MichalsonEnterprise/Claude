import type { Metadata } from 'next';

import { FortuneRingGame } from '@/components/games/fortune-ring/ring-game';

export const metadata: Metadata = {
  title: 'Fortune Ring — DEMO credits · GLOBAL POOL',
  description:
    'Fortune Ring: pick a risk level and a ring of 10–50 segments, read every multiplier first, then spin. Provably fair, 1.00% house edge. DEMO credits only — no cash value.',
};

/** GM-06 — Fortune Ring (DEMO credits only; every segment settles on the server from commit–reveal seeds). */
export default function FortuneRingPage() {
  return <FortuneRingGame />;
}
