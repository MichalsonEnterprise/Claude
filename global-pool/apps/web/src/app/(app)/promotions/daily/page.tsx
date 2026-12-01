import type { Metadata } from 'next';

import { DailyRewardsPage } from '@/components/promotions/daily';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = {
  title: 'Daily rewards & missions (DEMO credits)',
  description:
    'Claim your daily reward once per UTC day and complete weekly missions — DEMO credits, no cash value.',
};

export default function Page() {
  return (
    <ApiOnly title="Daily rewards & missions" guests="static">
      <DailyRewardsPage />
    </ApiOnly>
  );
}
