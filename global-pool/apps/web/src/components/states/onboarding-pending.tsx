'use client';

import Link from 'next/link';

import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

/**
 * A signed-in member who has not finished onboarding (verify3 runner#0 / truth#0).
 *
 * The public programme pages (VIP, Winners Hall, Leaderboard, affiliates, every promotion page, the invite landing —
 * `INFO_PAGES` in `lib/auth/routes.ts`) are open to such a member: information is never behind onboarding. Their own data
 * (own level, own rank, own claims) is onboarding-gated on the API, so the member queries behind them are DISABLED
 * (`usePlayerDataReady()` / `usePlayerOnboarded()`), and a disabled TanStack query with no data is `isPending` forever —
 * a page that guards on `isPending` shows an endless skeleton. Those pages therefore ask THIS hook first and render the
 * ONE designed prompt below where their personal state would be, with no request and no skeleton.
 *
 * Rule for every member query on an onboarding-exempt page: a skeleton only while the query really fetches
 * (`fetchStatus !== 'idle'`), never because it is disabled; and `useOnboardingPending()` before any of that.
 */
export function useOnboardingPending(): boolean {
  const auth = useAuth();
  return auth.status === 'member' && !auth.syncing && auth.profile?.onboardingRequired === true;
}

/**
 * The shared finish-setup prompt: "Finish setting up your account to see your own <what> — <what stays open>", plus a
 * "Finish setup" button to /onboarding. `what` completes "see your own …" ("level", "standing", "rewards"); `open` says
 * what the member can still read without finishing ("the published tiers below are open to everyone").
 */
export function OnboardingPrompt({
  what,
  open,
  className,
  'data-testid': testId = 'onboarding-pending',
}: {
  what: string;
  open: string;
  className?: string;
  'data-testid'?: string;
}) {
  return (
    <Alert
      type="warning"
      title="Finish setting up your account"
      className={cn(className)}
      data-testid={testId}
      actions={
        <Button asChild variant="secondary" size="s" className="max-tablet:min-h-11">
          <Link href="/onboarding">Finish setup</Link>
        </Button>
      }
    >
      Finish setting up your account to see your own {what} — {open}.
    </Alert>
  );
}
