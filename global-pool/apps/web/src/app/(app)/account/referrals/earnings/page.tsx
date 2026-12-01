import type { Metadata } from 'next';

import { ReferralEarningsPage } from '@/components/referrals/earnings';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = { title: 'Affiliate earnings (DEMO credits)' };

/** USR-R4 Affiliate earnings. */
export default function Page() {
  return (
    <ApiOnly title="Affiliate earnings">
      <ReferralEarningsPage />
    </ApiOnly>
  );
}
