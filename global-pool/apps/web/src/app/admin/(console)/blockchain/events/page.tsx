import type { Metadata } from 'next';
import { Suspense } from 'react';

import { EventsPage } from '@/components/admin/blockchain/events-page';

export const metadata: Metadata = { title: 'Blockchain events · Blockchain' };

export default function Page() {
  return (
    <Suspense>
      <EventsPage />
    </Suspense>
  );
}
