import type { Metadata } from 'next';

import { ReferralInvitedPage } from '@/components/referrals/invited';

export const metadata: Metadata = { title: 'Invited users' };

/** USR-R3 Invited users (masked handles, activity totals only). */
export default function Page() {
  return <ReferralInvitedPage />;
}
