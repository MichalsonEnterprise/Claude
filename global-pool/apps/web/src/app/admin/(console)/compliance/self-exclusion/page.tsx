import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ExclusionsPage } from '@/components/admin/compliance/exclusions-page';

export const metadata: Metadata = { title: 'Self-exclusion · Compliance' };

export default function Page() {
  return (
    <Suspense>
      <ExclusionsPage />
    </Suspense>
  );
}
