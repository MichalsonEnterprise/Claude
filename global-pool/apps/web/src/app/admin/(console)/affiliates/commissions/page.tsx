import type { Metadata } from 'next';
import { Suspense } from 'react';

import { CommissionsPage } from '@/components/admin/affiliates/commissions-page';

export const metadata: Metadata = { title: 'Commissions · Affiliate Management' };

export default function Page() {
  return (
    <Suspense>
      <CommissionsPage />
    </Suspense>
  );
}
