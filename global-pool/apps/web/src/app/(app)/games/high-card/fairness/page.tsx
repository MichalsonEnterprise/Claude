import type { Metadata } from 'next';

import { HiloFairnessPage } from '@/components/games/high-card/hilo-pages';

export const metadata: Metadata = {
  title: 'Verify a run · High Card — GLOBAL POOL',
  description:
    'Recompute any High Card run in your browser: every card is re-derived from the committed server seed, client seed and nonce.',
};

/** Provably-fair verification of one High Card run (browser re-derivation with @gp/shared/fair). */
export default function HighCardFairnessPage() {
  return <HiloFairnessPage />;
}
