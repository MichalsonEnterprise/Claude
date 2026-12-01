import type { Metadata } from 'next';
import { Suspense } from 'react';

import { GamesListPage } from '@/components/admin/games/list-page';

export const metadata: Metadata = { title: 'Games · Game Management' };

export default function Page() {
  return (
    <Suspense>
      <GamesListPage />
    </Suspense>
  );
}
