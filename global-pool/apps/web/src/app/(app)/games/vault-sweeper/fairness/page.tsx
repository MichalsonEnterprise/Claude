import type { Metadata } from 'next';

import { SweeperFairnessPage } from '@/components/games/vault-sweeper/sweeper-pages';

export const metadata: Metadata = {
  title: 'Verify a round · Vault Sweeper — GLOBAL POOL',
  description:
    'Recompute any Vault Sweeper round in your browser: the mine positions are re-derived from the committed server seed, client seed and nonce.',
};

/** Provably-fair verification of one Vault Sweeper round (browser re-derivation with @gp/shared/fair). */
export default function VaultSweeperFairnessPage() {
  return <SweeperFairnessPage />;
}
