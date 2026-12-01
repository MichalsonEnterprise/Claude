import type { Metadata } from 'next';

import { TournamentPage } from '@/components/promotions/tournament';

export const metadata: Metadata = {
  title: 'Weekly tournament (DEMO credits)',
  description: 'Orbit Rush Sprint: weekly leaderboard from settled rounds with DEMO-credit prizes.',
};

export default function Page() {
  return <TournamentPage />;
}
