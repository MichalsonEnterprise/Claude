import { Lock } from 'lucide-react';
import Link from 'next/link';
import type * as React from 'react';

import { ROUTES } from '@/components/shell/nav-config';
import { Button } from '@/components/ui/button';

import type { HomeGaming } from './home-context';

/**
 * A signed-in member's gambling CTA on the lobby ("Add entries", "Enter round", "Participate") — or its neutral stand-in
 * (P4-Q15b). The CTA is a link only while the account is known to allow gaming (`open`); while
 * `GET /auth/account-status` has not answered (`checking`) it is a disabled "Checking your account…" button, and for an
 * account whose gaming is paused (`paused`: break, self-exclusion, suspension, gaming hold) a disabled button with a
 * plain note — so a player on a break never sees an enabled CTA, not even for the second the status takes to load. The
 * API still refuses gaming for such accounts; this only stops the page from offering what is not available.
 */
export function MemberEntryCta({
  gaming,
  label,
  icon,
  variant = 'primary',
  block = false,
}: {
  gaming: HomeGaming;
  label: string;
  icon: React.ReactNode;
  variant?: 'primary' | 'gold';
  block?: boolean;
}) {
  if (gaming === 'open')
    return (
      <Button variant={variant} size="l" block={block} asChild>
        <Link href={ROUTES.pool}>
          {icon}
          {label}
        </Link>
      </Button>
    );
  if (gaming === 'checking')
    return (
      <Button variant="secondary" size="l" block={block} disabled loading data-gaming="checking">
        Checking your account…
      </Button>
    );
  return (
    <>
      <Button
        variant={variant}
        size="l"
        block={block}
        disabled
        leadingIcon={<Lock aria-hidden />}
        data-gaming="paused"
      >
        {label}
      </Button>
      <p className="basis-full text-label-s text-text-warning">
        Entries and games are paused on your account.
      </p>
    </>
  );
}
