import type { Metadata } from 'next';

import { RakebackPage } from '@/components/promotions/rakeback';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = {
  title: 'Rakeback & cashback (DEMO credits)',
  description:
    'Rakeback on every settled bet and weekly cashback on net losses — DEMO credits, no cash value.',
};

export default function Page() {
  return (
    <ApiOnly title="Rakeback & cashback" guests="static">
      <RakebackPage />
    </ApiOnly>
  );
}
