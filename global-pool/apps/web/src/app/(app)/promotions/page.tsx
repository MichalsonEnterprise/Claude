import type { Metadata } from 'next';

import { PromotionsHubPage } from '@/components/promotions/hub';

export const metadata: Metadata = {
  title: 'Promotions (DEMO credits)',
  description:
    'Daily rewards, missions, rakeback, cashback, the weekly tournament and the welcome offer — DEMO credits, each with its key terms.',
};

export default function Page() {
  return <PromotionsHubPage />;
}
