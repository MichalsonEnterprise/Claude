import type { Metadata } from 'next';

import { SweeperHistoryPage } from '@/components/games/vault-sweeper/sweeper-pages';

export const metadata: Metadata = {
  title: 'My rounds — Vault Sweeper · GLOBAL POOL',
  description: 'Your Vault Sweeper rounds with seeds and nonces to verify them. DEMO credits only — no cash value.',
};

/** Vault Sweeper history (My rounds). */
export default function VaultSweeperMyBetsPage() {
  return <SweeperHistoryPage />;
}
