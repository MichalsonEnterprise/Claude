import type { Metadata } from 'next';
import { Suspense } from 'react';

import { ReferralCampaignsPage } from '@/components/admin/marketing/referral-page';

export const metadata: Metadata = { title: 'Referral campaigns · Marketing' };

export default function Page() {
  return (
    <Suspense>
      <ReferralCampaignsPage />
    </Suspense>
  );
}
