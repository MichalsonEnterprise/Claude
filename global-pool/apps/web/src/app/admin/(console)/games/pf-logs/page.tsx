import type { Metadata } from 'next';
import { Suspense } from 'react';

import { PfPageView } from '@/components/admin/games/pf-page';

export const metadata: Metadata = { title: 'Provably fair logs · Game Management' };

export default function Page() {
  return (
    <Suspense>
      <PfPageView />
    </Suspense>
  );
}
