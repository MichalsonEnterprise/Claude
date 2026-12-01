import type { Metadata } from 'next';
import { Suspense } from 'react';

import { PromotionsPage } from '@/components/admin/marketing/promotions-page';

export const metadata: Metadata = { title: 'Promotions · Marketing' };

export default function Page() {
  return (
    <Suspense>
      <PromotionsPage />
    </Suspense>
  );
}
