'use client';

import { NEW_ADDRESS_COOLDOWN_HOURS } from '@gp/shared/limits';
import { KeyRound, Mail, ShieldCheck, Smartphone, Wallet } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { ContactForm } from './contact-form';
import { BuildNote, BulletList, PageSection, PublicPage } from './page-chrome';

export type RecoveryPath = 'email' | 'wallet' | 'authenticator';

interface PathSpec {
  id: RecoveryPath;
  icon: React.ReactNode;
  label: string;
  hint: string;
  title: string;
  steps: React.ReactNode[];
  note: string;
}

export const RECOVERY_PATHS: readonly PathSpec[] = [
  {
    id: 'email',
    icon: <Mail />,
    label: 'I can’t open my email',
    hint: 'Sign-in codes go to your email address.',
    title: 'You lost access to your email inbox',
    steps: [
      <>Try every other way you signed in with: a wallet signature, Google or Apple. Any method linked to the same account opens the same account.</>,
      <>If you can sign in another way, nothing else is needed — review <Link href="/account/sessions" className="text-text-brand hover:underline">Sessions</Link> and <Link href="/account/devices" className="text-text-brand hover:underline">Devices</Link> and change what you use for sign-in codes.</>,
      <>If email was your only method, a live service would start an identity check from the recovery request below. In this DEMO build nothing reviews or completes a request. Your balance stays in your account — it is never lost with an inbox.</>,
    ],
    note: 'Changing the email you sign in with is never done from an email message alone — a live service would need the identity check described below.',
  },
  {
    id: 'wallet',
    icon: <Wallet />,
    label: 'I lost my wallet',
    hint: 'You signed in by signing a message.',
    title: 'You lost the wallet you sign in with',
    steps: [
      <>Your balance lives in your GLOBAL POOL account ledger, not in the wallet — losing the wallet does not lose it.</>,
      <>If you linked an email or a social sign-in too, use that. Do <strong className="text-text-primary">not</strong> withdraw to the lost wallet’s address, and remove it from your <Link href="/wallet/whitelist" className="text-text-brand hover:underline">whitelist</Link> once you are in.</>,
      <>If the wallet was your only sign-in method, a live service would take the recovery request below. In this DEMO build nothing reviews or completes a request.</>,
    ],
    note: 'We will never ask you to share a seed phrase or to import a wallet to prove it is yours.',
  },
  {
    id: 'authenticator',
    icon: <Smartphone />,
    label: 'I lost my authenticator device',
    hint: 'The app that gives you withdrawal codes.',
    title: 'You lost the device with your authenticator app',
    steps: [
      <>Use a backup code. At the authenticator prompt choose “Use a backup code” — each of the 10 codes you saved at setup works once.</>,
      <>Signed in already? Set up a new authenticator under <Link href="/account/2fa" className="text-text-brand hover:underline">Two-step sign-in</Link> while you still have a backup code.</>,
      <>No device and no backup codes left: there is no self-service reset in this build. A live service would start an identity check from the recovery request below; in this DEMO build nothing reviews or completes a request.</>,
    ],
    note: 'Until two-step sign-in is back, withdrawals stay protected: they always need a fresh authenticator code.',
  },
];

/** AUTH-19 — account recovery guidance: three honest paths and one support request with identity verification. */
export function AccountRecoveryPage() {
  const auth = useAuth();
  const [path, setPath] = React.useState<RecoveryPath | null>(null);
  const spec = RECOVERY_PATHS.find((p) => p.id === path) ?? null;
  return (
    <PublicPage
      crumb="Account recovery"
      overline="Account recovery"
      title="Lost your inbox, wallet or authenticator? Here is what works in this build."
      intro={
        <p>
          GLOBAL POOL has no passwords: you sign in with an email code, a social account or a wallet, and withdrawals ask
          for an authenticator code. Pick what you lost to see the exact steps.{' '}
          <strong className="text-text-primary" data-testid="recovery-demo-note">
            DEMO build: nothing here reviews or completes a recovery request; the steps below that need only you —
            another sign-in method, a backup code — are the only working ways back in.
          </strong>
        </p>
      }
    >
      <PageSection id="choose" overline="Step 1" title="What did you lose?">
        <fieldset className="grid gap-3 tablet:grid-cols-3">
          <legend className="sr-only">What did you lose?</legend>
          {RECOVERY_PATHS.map((p) => (
            <label
              key={p.id}
              className={cn(
                'relative flex min-h-24 cursor-pointer gap-3 rounded-lg border bg-surface-default p-4 transition-colors',
                'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-border-focus',
                path === p.id ? 'border-brand bg-brand-tint-subtle' : 'border-border-subtle hover:border-border-strong',
              )}
            >
              <input
                type="radio"
                name="recovery-path"
                value={p.id}
                checked={path === p.id}
                onChange={() => setPath(p.id)}
                className="peer sr-only"
              />
              <span aria-hidden className="mt-0.5 text-icon-brand [&_svg]:size-5">{p.icon}</span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-label-l text-text-primary">{p.label}</span>
                <span className="text-body-s text-text-secondary">{p.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </PageSection>

      {spec ? (
        <div className="flex flex-col gap-10" data-testid="recovery-steps" data-path={spec.id}>
          <PageSection id="steps" overline="Step 2" title={spec.title}>
            <Card padding="l" className="gap-4">
              <ol className="flex list-decimal flex-col gap-3 pl-5 text-body-m text-text-secondary marker:text-text-tertiary">
                {spec.steps.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
              <p className="flex items-start gap-2 text-body-s text-text-secondary">
                <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" />
                {spec.note}
              </p>
              {spec.id === 'authenticator' && auth.status === 'member' && (
                <Button asChild variant="secondary" className="w-fit">
                  <Link href="/2fa/challenge?purpose=security_settings&next=/account/2fa">Enter a backup code</Link>
                </Button>
              )}
            </Card>
          </PageSection>

          <PageSection
            id="request"
            overline="Step 3 — only if you cannot get in"
            title="Start an identity verification request"
            intro="In a live service a person would compare you with the identity you already verified. In this DEMO build nothing reviews or completes a request. You do not need to sign in to send this."
          >
            <div className="grid gap-6 laptop:grid-cols-[minmax(0,1fr)_380px] laptop:items-start">
              <Card padding="l" className="gap-4" id="recovery-form">
                <BuildNote className="text-body-s" data-testid="recovery-demo-notice">
                  Nobody reads the DEMO inbox, so a request sent here is stored but never reviewed or completed. Nothing
                  happens after you press the button.
                </BuildNote>
                <ContactForm
                  fixedTopic="account_recovery"
                  idPrefix="recovery"
                  submitLabel="Send recovery request"
                  messagePlaceholder="Tell us what you lost, the email or wallet address you signed up with, and roughly when you last signed in."
                  messageHelper="Include the email address or wallet address you signed up with. Never include a seed phrase, a password or a code."
                />
              </Card>
              <aside className="flex flex-col gap-4" aria-label="How identity verification works">
                <Card padding="l" className="gap-3">
                  <h3 className="flex items-center gap-2 text-h5 text-text-primary">
                    <KeyRound aria-hidden className="size-5 text-icon-brand" /> What a live service would do
                  </h3>
                  <BulletList
                    items={[
                      'A person would review every request — it would never be automatic. In this DEMO build nobody does.',
                      'You would be asked to prove you are the verified owner: the same ID document you verified with, matching the name on file, plus a liveness check.',
                      `Recovery never moves funds, and new withdrawal addresses still wait ${NEW_ADDRESS_COOLDOWN_HOURS} hours before first use.`,
                      'We never ask for your seed phrase, authenticator code or a password (there is none).',
                    ]}
                  />
                </Card>
              </aside>
            </div>
          </PageSection>
        </div>
      ) : (
        <Card padding="l" className="gap-2" data-testid="recovery-choose">
          <p className="text-body-m text-text-secondary">
            Choose what you lost above. Nothing is pre-selected and nothing is sent until you press the button on the
            request form.
          </p>
        </Card>
      )}
    </PublicPage>
  );
}

/**
 * AUTH-06 — there are no player passwords in this build (owner decision #3: Privy email code / social / wallet), so
 * there is nothing to reset. This page exists so an old "reset your password" link lands on honest guidance instead of a
 * 404, and points to recovery. Figma AUTH-06 (password strength, expired link, success) is N/A.
 */
export function ResetPasswordPage() {
  return (
    <PublicPage
      crumb="Reset password"
      overline="Reset password"
      title="There is no password to reset"
      intro={
        <p>
          GLOBAL POOL players never set a password. You sign in with a one-time code sent to your email, with Google or
          Apple, or by signing a message with your wallet — so there is no password that can be forgotten, leaked or
          reset, and no “reset link” email is ever sent. If an email tells you to reset your password, it is not from us.
        </p>
      }
      actions={
        <Button asChild size="l">
          <Link href="/account-recovery">Can’t get in? Start account recovery</Link>
        </Button>
      }
    >
      <PageSection id="how" title="How you sign in">
        <div className="grid gap-4 tablet:grid-cols-3">
          {[
            ['Email code', 'A 6-digit code to your email address. Anyone with the code can sign in — never share it.'],
            ['Google or Apple', 'Your social account confirms who you are; we never see its password.'],
            ['Wallet', 'You sign a readable message. It cannot move funds and costs no gas.'],
          ].map(([t, b]) => (
            <Card key={t} padding="m" className="gap-2">
              <h3 className="text-h5 text-text-primary">{t}</h3>
              <p className="text-body-s text-text-secondary">{b}</p>
            </Card>
          ))}
        </div>
        <p className="text-body-s text-text-secondary">
          Admins are a separate identity domain with their own sign-in; this page is for players only.
        </p>
      </PageSection>
      <BuildNote>
        Design AUTH-06 (set a new password, strength meter, expired reset link) does not apply: owner decision #3 removes
        player passwords.
      </BuildNote>
    </PublicPage>
  );
}
