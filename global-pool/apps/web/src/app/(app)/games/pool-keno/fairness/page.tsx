import type { Metadata } from 'next';
import { Suspense } from 'react';

import { GameSkeleton } from '@/components/games/kit';
import { PoolKenoFairnessPage } from '@/components/games/pool-keno/keno-pages';

export const metadata: Metadata = {
  title: 'Provably fair — Pool Keno · GLOBAL POOL',
  description:
    'Verify any Pool Keno draw in your browser: commitment, revealed server seed, client seed, nonce and the shuffle behind all 10 numbers. DEMO credits only.',
};

/** Pool Keno provably-fair verification (`?bet=<id>` focuses one draw). */
export default function PoolKenoFairness() {
  return (
    <Suspense fallback={<GameSkeleton label="Loading the verifier…" />}>
      <PoolKenoFairnessPage />
    </Suspense>
  );
}
