import type { Metadata } from 'next';
import { Suspense } from 'react';

import { FaqPage } from '@/components/info/faq';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = {
  title: 'FAQ (DEMO)',
  description: 'Searchable answers on fees, deposits and withdrawals, the Global Pool draw, games, fairness, verification and restrictions.',
};

/** PUB-14 — `useSearchParams` (shareable ?q= / ?cat=) needs a Suspense boundary. */
export default function FaqRoute() {
  return (
    <Suspense fallback={<Skeleton className="mx-auto h-96 w-full max-w-[1200px] rounded-lg" />}>
      <FaqPage />
    </Suspense>
  );
}
