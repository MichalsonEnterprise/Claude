import type { Metadata } from 'next';
import { Suspense } from 'react';

import { StatsPage } from '@/components/admin/affiliates/stats-page';

export const metadata: Metadata = { title: 'Referral statistics · Affiliate Management' };

export default function Page() {
  return (
    <Suspense>
      <StatsPage />
    </Suspense>
  );
}
