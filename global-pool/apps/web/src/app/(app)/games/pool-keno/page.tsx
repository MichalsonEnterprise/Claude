import type { Metadata } from 'next';

import { PoolKenoGame } from '@/components/games/pool-keno/keno-game';

export const metadata: Metadata = {
  title: 'Pool Keno — DEMO credits · GLOBAL POOL',
  description:
    'Pool Keno: pick 1–10 numbers from 1–40, read the payout table first, then 10 numbers are drawn. Provably fair. DEMO credits only — no cash value.',
};

/** GM-07 — Pool Keno (DEMO credits only; every draw settles on the server from commit–reveal seeds). */
export default function PoolKenoPage() {
  return <PoolKenoGame />;
}
