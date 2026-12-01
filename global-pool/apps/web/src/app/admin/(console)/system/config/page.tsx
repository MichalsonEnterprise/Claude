import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ConfigPage } from '@/components/admin/system/config-page';

export const metadata: Metadata = { title: 'System configuration · System' };

export default function Page() {
  return (
    <Suspense>
      <ConfigPage />
    </Suspense>
  );
}
