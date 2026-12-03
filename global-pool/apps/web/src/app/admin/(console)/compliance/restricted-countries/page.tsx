import type { Metadata } from 'next';
import { Suspense } from 'react';

import { GeoPage } from '@/components/admin/compliance/geo-page';

export const metadata: Metadata = { title: 'Restricted countries · Compliance' };

export default function Page() {
  return (
    <Suspense>
      <GeoPage />
    </Suspense>
  );
}
