import type { Metadata } from 'next';
import { Suspense } from 'react';

import { HistoryPageView } from '@/components/admin/games/history-page';

export const metadata: Metadata = { title: 'Game history · Game Management' };

export default function Page() {
  return (
    <Suspense>
      <HistoryPageView />
    </Suspense>
  );
}
