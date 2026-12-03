import type { Metadata } from 'next';

import { InviteLandingPage } from '@/components/referrals/invite-landing';
import { ApiOnly } from '@/components/states/api-only';

export const metadata: Metadata = {
  title: 'You’ve been invited',
  robots: { index: false, follow: false },
};

/** `/r/<code>` — what an invite link opens (the code is shown, saved on this device only, and removable). */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ src?: string | string[] }>;
}) {
  const { code } = await params;
  const sp = await searchParams;
  const src = Array.isArray(sp.src) ? sp.src[0] : sp.src;
  return (
    <ApiOnly title="You’ve been invited">
      <InviteLandingPage code={decodeURIComponent(code)} src={src} />
    </ApiOnly>
  );
}
