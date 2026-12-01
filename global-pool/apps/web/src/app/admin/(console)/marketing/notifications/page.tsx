import type { Metadata } from 'next';
import { Suspense } from 'react';

import { NotificationsPage } from '@/components/admin/marketing/notifications-page';

export const metadata: Metadata = { title: 'Notifications · Marketing' };

export default function Page() {
  return (
    <Suspense>
      <NotificationsPage />
    </Suspense>
  );
}
