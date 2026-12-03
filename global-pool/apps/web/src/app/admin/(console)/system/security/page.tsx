import type { Metadata } from 'next';
import { Suspense } from 'react';

import { SecurityPage } from '@/components/admin/system/security-page';

export const metadata: Metadata = { title: 'Security · System' };

export default function Page() {
  return (
    <Suspense>
      <SecurityPage />
    </Suspense>
  );
}
