import type { Metadata } from 'next';

import { TournamentPage } from '@/components/promotions/tournament';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = {
  title: 'Weekly tournament (DEMO credits)',
  description: 'Orbit Rush Sprint: weekly leaderboard from settled rounds with DEMO-credit prizes.',
};

export default function Page() {
  // The public tournament board is live data from the API: no board and no request in the default (mock) build.
  return (
    <ApiOnly title="Weekly tournament">
      <TournamentPage />
    </ApiOnly>
  );
}
