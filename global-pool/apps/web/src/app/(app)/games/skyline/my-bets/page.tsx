import type { Metadata } from 'next';

import { MyRoundsPage } from '@/components/games/skyline/skyline-pages';

export const metadata: Metadata = {
  title: 'My rounds — Skyline · GLOBAL POOL',
  description: 'Your Skyline rounds with seeds and nonces to verify them. DEMO credits only — no cash value.',
};

/** Skyline history (My rounds). */
export default function SkylineMyRounds() {
  return <MyRoundsPage />;
}
