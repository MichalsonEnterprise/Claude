import type { Metadata } from 'next';

import { MyKenoDrawsPage } from '@/components/games/pool-keno/keno-pages';

export const metadata: Metadata = {
  title: 'My draws — Pool Keno · GLOBAL POOL',
  description: 'Your Pool Keno draws with seeds and nonces to verify them. DEMO credits only — no cash value.',
};

/** Pool Keno history (My draws). */
export default function PoolKenoMyDraws() {
  return <MyKenoDrawsPage />;
}
