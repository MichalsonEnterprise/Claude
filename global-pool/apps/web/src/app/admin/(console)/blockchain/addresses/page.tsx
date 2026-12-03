import type { Metadata } from 'next';
import { Suspense } from 'react';

import { AddressesPage } from '@/components/admin/blockchain/addresses-page';

export const metadata: Metadata = { title: 'Contract addresses · Blockchain' };

export default function Page() {
  return (
    <Suspense>
      <AddressesPage />
    </Suspense>
  );
}
