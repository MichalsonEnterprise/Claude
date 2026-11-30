import type { Metadata } from 'next';

import { MyBallsPage } from '@/components/games/pinfall/pinfall-pages';

export const metadata: Metadata = {
  title: 'My balls — Pinfall · GLOBAL POOL',
  description: 'Your Pinfall balls with seeds and nonces to verify them. DEMO credits only — no cash value.',
};

/** Pinfall history (My balls). */
export default function PinfallMyBalls() {
  return <MyBallsPage />;
}
