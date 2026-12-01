import type { Metadata } from 'next';

import { VipBenefitsPage } from '@/components/vip/benefits';

export const metadata: Metadata = {
  title: 'VIP tiers & benefits (DEMO credits)',
  description: 'The published tier table side by side — identical for everyone at a level.',
};

export default function Page() {
  return <VipBenefitsPage />;
}
