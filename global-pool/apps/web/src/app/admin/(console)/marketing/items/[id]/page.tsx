import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ItemRoute } from '@/components/admin/marketing/item-pages';

export const metadata: Metadata = { title: 'Marketing item' };

export default function Page() {
  return (
    <Suspense>
      <ItemRoute />
    </Suspense>
  );
}
