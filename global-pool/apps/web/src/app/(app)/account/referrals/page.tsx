import type { Metadata } from 'next';

import { ReferralOverviewPage } from '@/components/referrals/overview';

export const metadata: Metadata = { title: 'Referrals — link & overview (DEMO credits)' };

/** USR-R1 Referral link & overview. */
export default function Page() {
  return <ReferralOverviewPage />;
}
