import type { Metadata } from 'next';
import { Suspense } from 'react';

import { GasPage } from '@/components/admin/blockchain/gas-page';

export const metadata: Metadata = { title: 'Gas statistics · Blockchain' };

export default function Page() {
  return (
    <Suspense>
      <GasPage />
    </Suspense>
  );
}
