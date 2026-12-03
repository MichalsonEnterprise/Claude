import type { Metadata } from 'next';
import { Suspense } from 'react';

import { CmsPage } from '@/components/admin/marketing/cms-page';

export const metadata: Metadata = { title: 'CMS · Marketing' };

export default function Page() {
  return (
    <Suspense>
      <CmsPage />
    </Suspense>
  );
}
