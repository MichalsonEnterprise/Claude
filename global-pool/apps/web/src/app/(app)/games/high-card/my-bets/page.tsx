import type { Metadata } from 'next';

import { HiloHistoryPage } from '@/components/games/high-card/hilo-pages';

export const metadata: Metadata = {
  title: 'My runs — High Card · GLOBAL POOL',
  description: 'Your High Card runs with seeds and nonces to verify them. DEMO credits only — no cash value.',
};

/** High Card history (My runs). */
export default function HighCardMyBetsPage() {
  return <HiloHistoryPage />;
}
