import type { Metadata } from 'next';

import { VaultSweeperGame } from '@/components/games/vault-sweeper/sweeper-game';

export const metadata: Metadata = {
  title: 'Vault Sweeper — DEMO credits · GLOBAL POOL',
  description:
    'Vault Sweeper: reveal gems on a 5×5 board, avoid the mines and cash out any time after your first gem. Provably fair, house edge 1.00 % on every cash-out. DEMO credits only — no cash value.',
};

/** GM-03 — Vault Sweeper (DEMO credits only; the board lives on the server and every pick is settled there). */
export default function VaultSweeperPage() {
  return <VaultSweeperGame />;
}
