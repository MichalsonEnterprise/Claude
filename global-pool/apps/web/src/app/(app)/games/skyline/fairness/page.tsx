import type { Metadata } from 'next';
import { Suspense } from 'react';

import { GameSkeleton } from '@/components/games/kit';
import { SkylineFairnessPage } from '@/components/games/skyline/skyline-pages';

export const metadata: Metadata = {
  title: 'Provably fair — Skyline · GLOBAL POOL',
  description:
    'Verify any Skyline round in your browser: commitment, revealed server seed, client seed, nonce and the published formula. DEMO credits only.',
};

/** Skyline provably-fair verification (`?bet=<id>` focuses one round). */
export default function SkylineFairness() {
  return (
    <Suspense fallback={<GameSkeleton label="Loading the verifier…" />}>
      <SkylineFairnessPage />
    </Suspense>
  );
}
