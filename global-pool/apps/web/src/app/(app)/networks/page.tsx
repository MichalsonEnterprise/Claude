import type { Metadata } from 'next';

import { NetworksPage } from '@/components/info/networks';

export const metadata: Metadata = {
  title: 'Supported networks (DEMO)',
  description: 'Arbitrum Sepolia is the only live network in this testnet build; BNB Chain, Polygon, Ethereum and Solana are planned.',
};

/** PUB-09 */
export default function NetworksRoute() {
  return <NetworksPage />;
}
