import type { Metadata } from 'next';

import { StatusPage } from '@/components/status/status-page';

export const metadata: Metadata = {
  title: 'Platform status (DEMO)',
  description:
    'Live status of the GLOBAL POOL API, blockchain connection, draw randomness and the operator switches for entries, deposits, withdrawals and games.',
};

/** PUB-26 / ERR-06 — live component table from `GET /public/status`. */
export default function StatusRoute() {
  return <StatusPage />;
}
