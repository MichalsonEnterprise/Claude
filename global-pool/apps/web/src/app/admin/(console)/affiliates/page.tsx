import type { Metadata } from 'next';
import { Suspense } from 'react';

import { AffiliatesPage } from '@/components/admin/affiliates/affiliates-page';

export const metadata: Metadata = { title: 'Affiliates · Affiliate Management' };

export default function Page() {
  return (
    <Suspense>
      <AffiliatesPage />
    </Suspense>
  );
}
