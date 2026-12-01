import type { Metadata } from 'next';

import { VipLevelPage } from '@/components/vip/level';

export const metadata: Metadata = {
  title: 'VIP Club — level & progress (DEMO credits)',
  description: 'Your VIP tier, level, status points and the rewards you have unlocked.',
};

export default function Page() {
  return <VipLevelPage />;
}
