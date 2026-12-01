import type { Metadata } from 'next';
import { Suspense } from 'react';

import { BannersPage } from '@/components/admin/marketing/banners-page';

export const metadata: Metadata = { title: 'Banners · Marketing' };

export default function Page() {
  return (
    <Suspense>
      <BannersPage />
    </Suspense>
  );
}
