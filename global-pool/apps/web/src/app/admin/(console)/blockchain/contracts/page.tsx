import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ContractsPage } from '@/components/admin/blockchain/contracts-page';

export const metadata: Metadata = { title: 'Smart contracts · Blockchain' };

export default function Page() {
  return (
    <Suspense>
      <ContractsPage />
    </Suspense>
  );
}
