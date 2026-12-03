import type { Metadata } from 'next';

import { SecurityCenterPage } from '@/components/info/security-center';

export const metadata: Metadata = {
  title: 'Security Center (DEMO)',
  description: 'Hybrid custody, an unaudited testnet-only contract, verifiable draws, the protections you control and what we will never ask for.',
};

/** PUB-13 */
export default function SecurityCenterRoute() {
  return <SecurityCenterPage />;
}
