import type { Metadata } from 'next';
import { Suspense } from 'react';

import { FailuresPage } from '@/components/admin/blockchain/failures-page';

export const metadata: Metadata = { title: 'Failed transactions · Blockchain' };

export default function Page() {
  return (
    <Suspense>
      <FailuresPage />
    </Suspense>
  );
}
