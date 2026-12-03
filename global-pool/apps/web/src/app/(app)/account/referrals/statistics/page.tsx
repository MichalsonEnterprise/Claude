import type { Metadata } from 'next';

import { ReferralStatsPage } from '@/components/referrals/stats';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = { title: 'Referral statistics' };

/** USR-R2 Referral statistics. */
export default function Page() {
  return (
    <ApiOnly title="Referral statistics">
      <ReferralStatsPage />
    </ApiOnly>
  );
}
