import type { Metadata } from 'next';
import { Suspense } from 'react';

import { RoundsPageView } from '@/components/admin/games/rounds-page';

export const metadata: Metadata = { title: 'Round management · Game Management' };

export default function Page() {
  return (
    <Suspense>
      <RoundsPageView />
    </Suspense>
  );
}
