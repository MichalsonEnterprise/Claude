import type { Metadata } from 'next';
import { Suspense } from 'react';

import { HealthPage } from '@/components/admin/blockchain/health-page';

export const metadata: Metadata = { title: 'Network health · Blockchain' };

export default function Page() {
  return (
    <Suspense>
      <HealthPage />
    </Suspense>
  );
}
