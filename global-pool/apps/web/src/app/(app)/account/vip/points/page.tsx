import type { Metadata } from 'next';

import { VipPointsPage } from '@/components/vip/points';

export const metadata: Metadata = {
  title: 'VIP status points (DEMO credits)',
  description: 'Every status point from the last 365 days, your running balance and the roll-off schedule.',
};

export default function Page() {
  return <VipPointsPage />;
}
