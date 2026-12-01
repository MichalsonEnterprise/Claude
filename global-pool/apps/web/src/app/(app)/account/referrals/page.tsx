import type { Metadata } from 'next';

import { ReferralOverviewPage } from '@/components/referrals/overview';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = { title: 'Referrals — link & overview (DEMO credits)' };

/** USR-R1 Referral link & overview. */
export default function Page() {
  return (
    <ApiOnly title="Referrals">
      <ReferralOverviewPage />
    </ApiOnly>
  );
}
