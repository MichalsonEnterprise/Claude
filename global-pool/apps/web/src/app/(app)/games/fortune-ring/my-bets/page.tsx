import type { Metadata } from 'next';

import { MyRingSpinsPage } from '@/components/games/fortune-ring/ring-pages';

export const metadata: Metadata = {
  title: 'My spins — Fortune Ring · GLOBAL POOL',
  description: 'Your Fortune Ring spins with seeds and nonces to verify them. DEMO credits only — no cash value.',
};

/** Fortune Ring history (My spins). */
export default function FortuneRingMySpins() {
  return <MyRingSpinsPage />;
}
