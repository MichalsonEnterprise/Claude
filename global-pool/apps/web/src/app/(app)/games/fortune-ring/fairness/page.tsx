import type { Metadata } from 'next';
import { Suspense } from 'react';

import { FortuneRingFairnessPage } from '@/components/games/fortune-ring/ring-pages';
import { GameSkeleton } from '@/components/games/kit';

export const metadata: Metadata = {
  title: 'Provably fair — Fortune Ring · GLOBAL POOL',
  description:
    'Verify any Fortune Ring spin in your browser: commitment, revealed server seed, client seed, nonce and the 4 bytes behind the segment. DEMO credits only.',
};

/** Fortune Ring provably-fair verification (`?bet=<id>` focuses one spin). */
export default function FortuneRingFairness() {
  return (
    <Suspense fallback={<GameSkeleton label="Loading the verifier…" />}>
      <FortuneRingFairnessPage />
    </Suspense>
  );
}
