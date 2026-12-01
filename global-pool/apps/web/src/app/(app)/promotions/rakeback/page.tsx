import type { Metadata } from 'next';

import { RakebackPage } from '@/components/promotions/rakeback';

export const metadata: Metadata = {
  title: 'Rakeback & cashback (DEMO credits)',
  description:
    'Rakeback on every settled bet and weekly cashback on net losses — DEMO credits, no cash value.',
};

export default function Page() {
  return <RakebackPage />;
}
