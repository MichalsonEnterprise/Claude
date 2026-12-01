import type { Metadata } from 'next';
import { Suspense } from 'react';

import { SanctionsPage } from '@/components/admin/compliance/sanctions-page';

export const metadata: Metadata = { title: 'Sanctions screening · Compliance' };

export default function Page() {
  return (
    <Suspense>
      <SanctionsPage />
    </Suspense>
  );
}
