'use client';

import { CircleCheck, Gift, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Demo } from '@/components/account/primitives';
import { Avatar } from '@/components/ui/avatar';
import { AgeBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { useGeoDecision } from '@/components/compliance/use-geo';
import { readAgeConfirmation, readUnderAge } from '@/components/compliance/storage';
import { referralsApi, useCodeCheck } from '@/lib/api/referrals';
import { useAuth } from '@/lib/auth';
import {
  REFERRAL_CHANNEL_LABEL,
  REFERRAL_PROGRAM,
  channelFromSrc,
  normalizeReferralCode,
} from '@gp/shared/referrals';

import { captureDecision, clearCapture, writeCapture } from './capture';

/**
 * `/r/<code>` — what an invite link opens. Explicit, not silent: it shows who invited you, saves the code on THIS device
 * (a first-party cookie, 30 days) so the sign-up form can show it, lets you remove it, and says what the inviter earns.
 * It never creates an account or attributes anything by itself — that only happens when you finish sign-up with the code
 * still in the form.
 */
export function InviteLandingPage({ code: rawCode, src }: { code: string; src?: string }) {
  const auth = useAuth();
  const code = normalizeReferralCode(rawCode);
  const channel = channelFromSrc(src);
  const check = useCodeCheck(code);
  const geo = useGeoDecision();
  const [saved, setSaved] = React.useState<'pending' | 'saved' | 'removed' | 'blocked' | 'skipped'>('pending');
  const clicked = React.useRef(false);

  const valid = check.data?.valid === true;
  const authStatus = auth.status;
  const profileOnboarding = auth.profile?.onboardingRequired;
  const geoState: 'permitted' | 'restricted' | 'error' | null = geo.isError
    ? 'error'
    : geo.data
      ? geo.data.permitted
        ? 'permitted'
        : 'restricted'
      : null;
  // Nothing is written and no click is recorded before the page knows who is looking: a signed-in member whose account is set
  // up has nothing to attribute, and a restricted / under-18 visitor must not be tracked at all (verify2 runner#7).
  const decision = captureDecision({
    auth: authStatus,
    onboardingRequired:
      authStatus === 'member' ? (typeof profileOnboarding === 'boolean' ? profileOnboarding : null) : false,
    geo: geoState,
    underAge: readUnderAge(),
    // The 18+ answer of THIS browser (the gate's cookie / localStorage): a member who is still onboarding has no recorded
    // consent yet, so they must have given it here before anything is written (verify3 privacy#0).
    ageConfirmed: readAgeConfirmation() !== null,
  });
  React.useEffect(() => {
    if (!valid || !code) return;
    if (decision.action === 'skip') {
      if (saved === 'pending') setSaved('skipped');
      return;
    }
    if (decision.action !== 'capture') return;
    if (saved === 'pending') {
      const ok = writeCapture({ code, channel, at: new Date().toISOString() });
      setSaved(ok ? 'saved' : 'blocked');
    }
    if (!clicked.current) {
      clicked.current = true;
      // One pseudonymous click per device per code per UTC day (the server de-duplicates); a failure changes nothing for the player.
      void referralsApi.click(code, channel).catch(() => undefined);
    }
  }, [valid, code, channel, saved, decision.action]);

  const signUp = () =>
    auth.openAuth ? auth.openAuth('sign-up', { next: '/onboarding' }) : auth.signIn();

  if (!code || (check.isSuccess && !valid)) {
    return (
      <Shell>
        <Card padding="l">
          <EmptyState
            type="no-results"
            title="This invite link isn’t valid"
            description="We don’t recognise that referral code. Check the link with the person who sent it — you can still create an account without a code."
            actions={
              <>
                <Button size="l" onClick={signUp}>
                  Create account
                </Button>
                <Button asChild variant="secondary" size="l">
                  <Link href="/">Back to the lobby</Link>
                </Button>
              </>
            }
          />
        </Card>
      </Shell>
    );
  }
  if (check.isError) {
    return (
      <Shell>
        <Card padding="l">
          <ErrorState
            error={check.error}
            onRetry={() => void check.refetch()}
            retrying={check.isFetching}
            what="this invite"
            note="Nothing was saved on this device."
          />
        </Card>
      </Shell>
    );
  }
  if (!check.data) {
    return (
      <Shell>
        <Card padding="l" aria-busy="true" aria-label="Checking the invite">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-12 w-48" />
        </Card>
      </Shell>
    );
  }

  const member = auth.status === 'member';
  const needsOnboarding = member && auth.profile?.onboardingRequired === true;
  return (
    <Shell>
      <Card padding="l" className="gap-5" data-testid="invite-card">
        <div className="flex items-center gap-3">
          <Avatar initials={check.data.inviterInitials ?? '??'} size="xl" tone="brand" />
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-overline uppercase text-text-brand">
              You’ve been invited <Demo size="s" />
            </p>
            <h1 className="text-h3 text-text-primary tablet:text-h2" data-testid="invite-title">
              {check.data.inviterMasked} invited you to GLOBAL POOL
            </h1>
          </div>
        </div>
        <p className="text-body-m text-text-secondary">
          Invite code{' '}
          <span
            className="rounded-sm bg-surface-raised px-2 py-0.5 font-mono text-mono-m text-text-primary"
            data-testid="invite-code"
          >
            {code}
          </span>
          {channel !== 'link' ? ` · shared via ${REFERRAL_CHANNEL_LABEL[channel]}` : ''}
        </p>

        {saved === 'removed' ? (
          <div
            role="status"
            className="flex gap-2 rounded-md bg-surface-raised p-4 text-body-s text-text-secondary"
            data-testid="invite-removed"
          >
            <Trash2 aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
            The code was removed from this device. You can still create an account — without a code,
            nobody is credited.
          </div>
        ) : saved === 'skipped' ? (
          member ? null : (
            <div
              role="status"
              className="flex gap-2 rounded-md bg-surface-raised p-4 text-body-s text-text-secondary"
              data-testid="invite-not-saved"
            >
              Nothing is saved on this device and this visit is not counted. If you create an account you can type{' '}
              <span className="font-mono">{code}</span> into the sign-up form.
            </div>
          )
        ) : saved === 'blocked' ? (
          <div
            role="status"
            className="flex gap-2 rounded-md bg-status-warning-tint p-4 text-body-s text-text-secondary"
          >
            Your browser blocked the cookie that would remember this code. You can type{' '}
            <span className="font-mono">{code}</span> into the sign-up form instead.
          </div>
        ) : saved === 'pending' ? null : (
          <div
            role="status"
            className="flex gap-2 rounded-md bg-brand-tint-subtle p-4 text-body-s text-text-secondary"
            data-testid="invite-saved"
          >
            <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" />
            Saved on this device. Your sign-up form will show it, and you can clear it there. It is
            attached once, when you create your account.
          </div>
        )}

        <ul className="flex flex-col gap-2.5 text-body-s text-text-secondary">
          <li className="flex gap-2">
            <Gift aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" />
            Your friend earns {REFERRAL_PROGRAM.ratePercent}% of the{' '}
            {REFERRAL_PROGRAM.platformFeePerEntry} platform fee on your Global Pool entries, as DEMO
            credits. It costs you nothing extra.
          </li>
          <li className="flex gap-2">
            <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" />
            Odds, fees and limits are exactly the same for everyone. Players can lose their stake —
            18+ only, in permitted countries.
          </li>
        </ul>

        {member ? (
          <div className="flex flex-col gap-3">
            {needsOnboarding ? (
              <>
                <p className="text-body-s text-text-secondary" data-testid="invite-onboarding-note">
                  {saved === 'skipped' ? (
                    <>
                      You’re signed in and still setting up your account. Nothing is saved on this device — type{' '}
                      <span className="font-mono">{code}</span> into the sign-up form.
                    </>
                  ) : (
                    'You’re signed in and still setting up your account — the code is in the sign-up form.'
                  )}
                </p>
                <Button asChild size="l" block>
                  <Link href="/onboarding">Continue setting up</Link>
                </Button>
              </>
            ) : (
              <>
                <p className="text-body-s text-text-secondary">
                  You’re already signed in. A referral code can only be added when an account is
                  created, so it is not applied to your account.
                </p>
                <Button asChild variant="secondary" size="l" block>
                  <Link href="/account/referrals">Open your referral dashboard</Link>
                </Button>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3 tablet:flex-row">
            <Button
              size="l"
              leadingIcon={<UserPlus aria-hidden />}
              onClick={signUp}
              data-testid="invite-signup"
            >
              Create account
            </Button>
            {saved !== 'removed' && saved !== 'skipped' && (
              <Button
                variant="secondary"
                size="l"
                leadingIcon={<Trash2 aria-hidden />}
                onClick={() => {
                  clearCapture();
                  setSaved('removed');
                }}
                data-testid="invite-remove"
              >
                Remove this code
              </Button>
            )}
          </div>
        )}
        <div className="flex flex-col gap-2 text-caption text-text-tertiary" data-testid="invite-privacy">
          {member && !needsOnboarding ? (
            <p data-testid="invite-privacy-member">
              <strong className="font-semibold text-text-secondary">Your privacy.</strong> You are signed in, so nothing is
              written to this device and this visit is not counted.
            </p>
          ) : (
            <p>
              <strong className="font-semibold text-text-secondary">Your privacy.</strong> When a visitor opens this link,
              we count one visit per device, per code and day. To do that the server keeps a keyed hash of your network
              address and browser, kept for fraud checks — not the address or the browser itself. No retention period is
              set yet. The code is saved on this device only (cookie <span className="font-mono">gp_ref</span>, 30
              days) until you sign up or remove it.
            </p>
          )}
          <p>
            <strong className="font-semibold text-text-secondary">What {check.data.inviterMasked} can see.</strong> If you sign up with
            this code, your inviter sees you masked (a few characters of your handle), when you joined, your
            verification level, how many qualifying entries you bought, the platform fees on them and the commission
            they earn. Never your name, e-mail, wallet or balance.
          </p>
          <p className="flex items-start gap-2">
            <AgeBadge className="mt-0.5 shrink-0" />
            <span>
              18+ only, in permitted countries. Read the{' '}
              <Link href="/affiliates" className="text-text-brand underline underline-offset-2">
                programme terms
              </Link>
              .
            </span>
          </p>
        </div>
      </Card>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-4 py-6 tablet:py-12">
      {children}
    </div>
  );
}
