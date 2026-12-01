import type { Metadata } from 'next';

import { VipRewardsPage } from '@/components/vip/rewards';

export const metadata: Metadata = {
  title: 'VIP rewards (DEMO credits)',
  description: 'Claim your VIP rewards in DEMO credits — level-up, weekly and monthly — and see your reward history.',
};

export default function Page() {
  return <VipRewardsPage />;
}
