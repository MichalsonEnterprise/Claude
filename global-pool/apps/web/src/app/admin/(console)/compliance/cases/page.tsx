import type { Metadata } from 'next';
import { Suspense } from 'react';

import { CasesPage } from '@/components/admin/compliance/cases-page';

export const metadata: Metadata = { title: 'Suspicious transactions · Compliance' };

export default function Page() {
  return (
    <Suspense>
      <CasesPage />
    </Suspense>
  );
}
