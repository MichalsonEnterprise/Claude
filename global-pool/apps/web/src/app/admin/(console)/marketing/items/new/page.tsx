import type { Metadata } from 'next';
import { Suspense } from 'react';

import { NewItemRoute } from '@/components/admin/marketing/item-pages';

export const metadata: Metadata = { title: 'New marketing item' };

export default function Page() {
  return (
    <Suspense>
      <NewItemRoute />
    </Suspense>
  );
}
