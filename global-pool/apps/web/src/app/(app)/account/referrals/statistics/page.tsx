import type { Metadata } from 'next';

import { ReferralStatsPage } from '@/components/referrals/stats';

export const metadata: Metadata = { title: 'Referral statistics' };

/** USR-R2 Referral statistics. */
export default function Page() {
  return <ReferralStatsPage />;
}
