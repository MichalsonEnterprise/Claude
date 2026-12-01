import type { Metadata } from 'next';

import { VipRewardsPage } from '@/components/vip/rewards';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = {
  title: 'VIP rewards (DEMO credits)',
  description: 'Claim your VIP rewards in DEMO credits — level-up, weekly and monthly — and see your reward history.',
};

export default function Page() {
  return (
    <ApiOnly title="VIP rewards">
      <VipRewardsPage />
    </ApiOnly>
  );
}
