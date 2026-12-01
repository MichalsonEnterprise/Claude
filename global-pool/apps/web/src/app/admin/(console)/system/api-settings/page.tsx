import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ApiSettingsPage } from '@/components/admin/system/api-settings-page';

export const metadata: Metadata = { title: 'API settings · System' };

export default function Page() {
  return (
    <Suspense>
      <ApiSettingsPage />
    </Suspense>
  );
}
