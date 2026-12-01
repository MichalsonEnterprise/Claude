import type { Metadata } from 'next';

import { VipLevelPage } from '@/components/vip/level';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = {
  title: 'VIP Club — level & progress (DEMO credits)',
  description: 'Your VIP tier, level, status points and the rewards you have unlocked.',
};

export default function Page() {
  return (
    <ApiOnly title="VIP Club">
      <VipLevelPage />
    </ApiOnly>
  );
}
