import type { Metadata } from 'next';
import { Suspense } from 'react';

import { StatsPageView } from '@/components/admin/games/stats-page';

export const metadata: Metadata = { title: 'Game statistics · Game Management' };

export default function Page() {
  return (
    <Suspense>
      <StatsPageView />
    </Suspense>
  );
}
