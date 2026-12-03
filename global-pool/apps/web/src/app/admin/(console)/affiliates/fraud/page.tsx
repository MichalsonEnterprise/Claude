import type { Metadata } from 'next';
import { Suspense } from 'react';

import { FraudPage } from '@/components/admin/affiliates/fraud-page';

export const metadata: Metadata = { title: 'Fraud detection · Affiliate Management' };

export default function Page() {
  return (
    <Suspense>
      <FraudPage />
    </Suspense>
  );
}
