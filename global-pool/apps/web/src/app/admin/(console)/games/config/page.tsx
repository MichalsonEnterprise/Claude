import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ConfigurationPage } from '@/components/admin/games/config-page';

export const metadata: Metadata = { title: 'Game configuration · Game Management' };

export default function Page() {
  return (
    <Suspense>
      <ConfigurationPage />
    </Suspense>
  );
}
