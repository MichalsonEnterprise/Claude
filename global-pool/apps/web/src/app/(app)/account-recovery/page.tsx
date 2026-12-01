import type { Metadata } from 'next';

import { AccountRecoveryPage } from '@/components/info/recovery';

export const metadata: Metadata = {
  title: 'Account recovery (DEMO)',
  description: 'Lost your email, wallet or authenticator device? Honest recovery guidance and an identity verification request.',
};

/** AUTH-19 */
export default function AccountRecoveryRoute() {
  return <AccountRecoveryPage />;
}
