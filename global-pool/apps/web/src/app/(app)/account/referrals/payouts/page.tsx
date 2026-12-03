import type { Metadata } from 'next';

import { ReferralPayoutsPage } from '@/components/referrals/payouts';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = { title: 'Payouts — request & history (DEMO credits)' };

/** USR-R5 Payout history and the payout request (execution is disabled in this DEMO build). */
export default function Page() {
  return (
    <ApiOnly title="Payouts">
      <ReferralPayoutsPage />
    </ApiOnly>
  );
}
