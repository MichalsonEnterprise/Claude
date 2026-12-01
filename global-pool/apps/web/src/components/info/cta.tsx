'use client';

import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth';

/** "Create account" for guests, "Open Global Pool" for members — one primary call to action for the info pages. */
export function JoinCta({ size = 'l' }: { size?: 's' | 'm' | 'l' }) {
  const auth = useAuth();
  if (auth.status === 'member') {
    return (
      <Button asChild size={size}>
        <Link href="/pool">Open the Global Pool</Link>
      </Button>
    );
  }
  return (
    <Button size={size} disabled={auth.status === 'loading'} onClick={() => auth.signUp()}>
      Create account
    </Button>
  );
}
