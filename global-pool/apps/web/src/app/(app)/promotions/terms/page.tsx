import type { Metadata } from 'next';

import { PromotionsPage } from '@/components/legal/support-promotions';

export const metadata: Metadata = {
  title: 'Promotion terms (DEMO)',
  description:
    'Full terms of the welcome offer and other promotions (DEMO credits, no cash value).',
};

export default function Page() {
  return <PromotionsPage />;
}
