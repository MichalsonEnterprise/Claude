import type { Metadata } from 'next';
import { Suspense } from 'react';

import { PayoutsPage } from '@/components/admin/affiliates/payouts-page';

export const metadata: Metadata = { title: 'Payouts · Affiliate Management' };

export default function Page() {
  return (
    <Suspense>
      <PayoutsPage />
    </Suspense>
  );
}
