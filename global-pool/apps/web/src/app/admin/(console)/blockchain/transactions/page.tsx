import type { Metadata } from 'next';
import { Suspense } from 'react';

import { TransactionsPage } from '@/components/admin/blockchain/transactions-page';

export const metadata: Metadata = { title: 'Transaction monitoring · Blockchain' };

export default function Page() {
  return (
    <Suspense>
      <TransactionsPage />
    </Suspense>
  );
}
