import type { Metadata } from 'next';

import { ResetPasswordPage } from '@/components/info/recovery';

export const metadata: Metadata = {
  title: 'Reset password (DEMO)',
  description: 'GLOBAL POOL players have no passwords — see how sign-in works and where to go if you cannot get in.',
};

/** AUTH-06 — N/A: there are no player passwords (owner decision #3); honest guidance instead of a 404. */
export default function ResetPasswordRoute() {
  return <ResetPasswordPage />;
}
