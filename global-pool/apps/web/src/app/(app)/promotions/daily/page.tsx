import type { Metadata } from 'next';

import { DailyRewardsPage } from '@/components/promotions/daily';

export const metadata: Metadata = {
  title: 'Daily rewards & missions (DEMO credits)',
  description:
    'Claim your daily reward once per UTC day and complete weekly missions — DEMO credits, no cash value.',
};

export default function Page() {
  return <DailyRewardsPage />;
}
