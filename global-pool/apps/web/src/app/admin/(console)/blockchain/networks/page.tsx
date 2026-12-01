import type { Metadata } from 'next';
import { Suspense } from 'react';

import { NetworksPage } from '@/components/admin/blockchain/networks-page';

export const metadata: Metadata = { title: 'Supported networks · Blockchain' };

export default function Page() {
  return (
    <Suspense>
      <NetworksPage />
    </Suspense>
  );
}
