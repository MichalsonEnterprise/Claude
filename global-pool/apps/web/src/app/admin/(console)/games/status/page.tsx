import type { Metadata } from 'next';
import { Suspense } from 'react';

import { StatusPageView } from '@/components/admin/games/status-page';

export const metadata: Metadata = { title: 'Game status · Game Management' };

export default function Page() {
  return (
    <Suspense>
      <StatusPageView />
    </Suspense>
  );
}
