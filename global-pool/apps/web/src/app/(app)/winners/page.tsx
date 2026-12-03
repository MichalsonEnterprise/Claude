import type { Metadata } from 'next';
import { Suspense } from 'react';

import { WinnersPage } from '@/components/community/winners';
import { ApiOnly } from '@/components/states/api-only';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = {
  title: 'Winners Hall — settled wins with proof (DEMO)',
  description:
    'Every settled Global Pool prize and DEMO-credit game win, with a link to check the draw or result. Players appear only if they opted in; nothing is added or edited.',
};

/** PUB-05 — `useSearchParams` (shareable filters) needs a Suspense boundary. */
export default function WinnersRoute() {
  return (
    <ApiOnly title="Winners Hall">
      <Suspense fallback={<Skeleton className="mx-auto h-96 w-full max-w-[1200px] rounded-lg" />}>
        <WinnersPage />
      </Suspense>
    </ApiOnly>
  );
}
