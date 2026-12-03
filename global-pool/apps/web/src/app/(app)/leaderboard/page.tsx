import type { Metadata } from 'next';
import { Suspense } from 'react';

import { LeaderboardPage } from '@/components/community/leaderboard';
import { ApiOnly } from '@/components/states/api-only';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = {
  title: 'Leaderboards — daily, weekly, monthly, all time (DEMO credits)',
  description:
    'Real aggregates of settled DEMO-credit bets — wagered, biggest multiplier, biggest win — for players who chose to appear. Boards never change odds.',
};

/** PUB-06 — `useSearchParams` (shareable period / metric) needs a Suspense boundary. */
export default function LeaderboardRoute() {
  return (
    <ApiOnly title="Leaderboards">
      <Suspense fallback={<Skeleton className="mx-auto h-96 w-full max-w-[1200px] rounded-lg" />}>
        <LeaderboardPage />
      </Suspense>
    </ApiOnly>
  );
}
