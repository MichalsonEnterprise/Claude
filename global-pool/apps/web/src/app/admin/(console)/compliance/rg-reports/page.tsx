import type { Metadata } from 'next';
import { Suspense } from 'react';

import { RgReportsPage } from '@/components/admin/compliance/rg-reports-page';

export const metadata: Metadata = { title: 'Responsible gaming reports · Compliance' };

export default function Page() {
  return (
    <Suspense>
      <RgReportsPage />
    </Suspense>
  );
}
