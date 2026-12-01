import type { Metadata } from 'next';

import { ReferralInvitedPage } from '@/components/referrals/invited';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = { title: 'Invited users' };

/** USR-R3 Invited users (masked handles, activity totals only). */
export default function Page() {
  return (
    <ApiOnly title="Invited users">
      <ReferralInvitedPage />
    </ApiOnly>
  );
}
