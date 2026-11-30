import type { Metadata } from 'next';
import { Suspense } from 'react';

import { GameSkeleton } from '@/components/games/kit';
import { PinfallFairnessPage } from '@/components/games/pinfall/pinfall-pages';

export const metadata: Metadata = {
  title: 'Provably fair — Pinfall · GLOBAL POOL',
  description:
    'Verify any Pinfall ball in your browser: commitment, revealed server seed, client seed, nonce and every row decision. DEMO credits only.',
};

/** Pinfall provably-fair verification (`?bet=<id>` focuses one ball). */
export default function PinfallFairness() {
  return (
    <Suspense fallback={<GameSkeleton label="Loading the verifier…" />}>
      <PinfallFairnessPage />
    </Suspense>
  );
}
