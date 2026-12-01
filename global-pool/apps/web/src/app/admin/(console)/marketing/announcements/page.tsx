import type { Metadata } from 'next';
import { Suspense } from 'react';

import { AnnouncementsPage } from '@/components/admin/marketing/announcements-page';

export const metadata: Metadata = { title: 'Announcements · Marketing' };

export default function Page() {
  return (
    <Suspense>
      <AnnouncementsPage />
    </Suspense>
  );
}
