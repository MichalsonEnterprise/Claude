'use client';

import {
  ExternalLink,
  Fingerprint,
  KeyRound,
  Landmark,
  Lock,
  MailCheck,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { OverallPill } from '@/components/status/status-ui';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ErrorState } from '@/components/ui/error-state';
import { ApiOnly } from '@/components/states/api-only';
import { Skeleton } from '@/components/ui/skeleton';
import { usePublicStatus, type PublicStatus } from '@/lib/api/public-status';
import { ANTI_PHISHING_EMAIL_NOTE } from '@/lib/copy/email';

import { FACTS } from './facts';
import { BuildNote, BulletList, FactCard, PageSection, PublicPage } from './page-chrome';

const NEVER_ASK = [
  'Your seed phrase or private keys',
  'An authenticator code — by email, chat, phone or social media',
  'A “test” transfer to “verify” your wallet',
  'Remote access to your computer or phone',
] as const;

/** Explorer link for the pool contract: only for the public testnet, never for a local devnet. */
export function contractExplorerUrl(c: Pick<PublicStatus['contract'], 'address' | 'chainId'>): string | null {
  return c.address && c.chainId === 421_614 ? `https://sepolia.arbiscan.io/address/${c.address}` : null;
}

/** The live "state of this environment" card of the Security Center — facts from `GET /public/status`. */
export function LiveFacts({ data }: { data: PublicStatus }) {
  const c = data.contract;
  const url = contractExplorerUrl(c);
  return (
    <dl className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-4" data-testid="live-facts">
      <Fact label="Pool contract">
        {c.configured ? (
          <>
            Configured on {c.network}
            {c.address && (
              <span className="mt-1 block break-all font-mono text-mono-s text-text-secondary">{c.address}</span>
            )}
            {url && (
              <a href={url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-label-m text-text-brand hover:underline">
                View on the explorer <ExternalLink aria-hidden className="size-3" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            )}
          </>
        ) : (
          `Not deployed on ${c.network} in this environment`
        )}
      </Fact>
      <Fact label="Audit status">Unaudited · testnet only</Fact>
      <Fact label="Randomness provider">
        {c.randomnessProvider === 'chainlink' ? 'Chainlink VRF v2.5' : 'DEV mock provider (not Chainlink)'}
      </Fact>
      <Fact label="On-chain round mirror">{c.onchainMirror ? 'On' : 'Off in this environment'}</Fact>
    </dl>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-caption text-text-tertiary">{label}</dt>
      <dd className="text-body-s text-text-primary">{children}</dd>
    </div>
  );
}

/** The "Platform right now" card (aside): a live read, mounted only when the build has the API. */
function SecurityLiveCard() {
  const q = usePublicStatus({ refetchMs: 60_000 });
  return (
    <Card padding="l" className="gap-3" data-testid="security-live">
      <p className="text-overline uppercase text-text-tertiary">Platform right now</p>
      {q.isLoading ? (
        <Skeleton className="h-8 w-56 rounded-full" />
      ) : q.data ? (
        <>
          <OverallPill status={q.data.status} />
          <p className="text-body-s text-text-secondary">{q.data.headline}</p>
          <Button variant="link" asChild className="w-fit"><Link href="/status">Open the status page</Link></Button>
        </>
      ) : (
        <p className="text-body-s text-text-secondary">
          The live status could not be loaded.{' '}
          <button type="button" onClick={() => void q.refetch()} className="text-text-brand hover:underline">Try again</button>
        </p>
      )}
    </Card>
  );
}

/** The live contract facts of the "Smart contract and draws" section — also a live read, API builds only. */
function SecurityLiveContract() {
  const q = usePublicStatus({ refetchMs: 60_000 });
  if (q.isLoading) return <Skeleton className="h-40 rounded-lg" />;
  if (q.data) {
    return (
      <Card padding="l" className="gap-4">
        <LiveFacts data={q.data} />
        <p className="text-caption text-text-tertiary">Live from the platform, checked just now — not a marketing claim.</p>
      </Card>
    );
  }
  return (
    <ErrorState error={q.error} what="the live contract facts" variant="inline" onRetry={() => void q.refetch()} retrying={q.isFetching} />
  );
}

/** PUB-13 — Security Center: custody, contract state, draws, protections you control, what we never ask for. */
export function SecurityCenterPage() {
  return (
    <PublicPage
      crumb="Security Center"
      overline="Security"
      title="How we protect your account and your funds"
      intro={
        <p>
          What the platform does on its side, what you can switch on in two minutes, and what is — plainly — not yet
          in place. This is a DEMO / testnet build: the numbers and states below come from the running platform, and
          nothing claims an audit, a licence or a bug-bounty that does not exist.
        </p>
      }
      aside={
        <ApiOnly variant="panel" what="the live platform status">
          <SecurityLiveCard />
        </ApiOnly>
      }
    >
      <PageSection
        id="custody"
        overline="Custody"
        title="Hybrid custody: your balance, a ledger and the chain"
        intro="Your funds live in platform balances backed by a double-entry ledger; Global Pool rounds are mirrored and drawn on-chain."
      >
        <div className="grid gap-4 laptop:grid-cols-3">
          <FactCard icon={<Landmark />} title="A ledger that cannot be edited">
            <p>
              Balances (Available, Locked, Pending, Owed) are computed from an append-only double-entry ledger. Rows are
              never edited or deleted — a correction is always a new posting. Deposits go to your own address and are
              credited after {FACTS.confirmations} confirmations; withdrawals are queued with limit, AML and
              authenticator checks.
            </p>
          </FactCard>
          <FactCard icon={<Lock />} title="The chain is the authority for chain balances">
            <p>
              The backend is never the authority for on-chain balances: chain state is read from the RPC, not edited.
              Finance runs a ledger reconciliation on demand; no scheduled reconciliation job runs in this DEMO build.
              Round commitments, the random number and settlement are recorded by the pool contract when it
              is deployed.
            </p>
          </FactCard>
          <FactCard icon={<ShieldCheck />} title="Staff cannot move funds or results">
            <p>
              No function exists for staff to pick winners, change a draw, edit a ledger row, adjust a balance or pay
              out arbitrarily. Sensitive staff actions need a role, a reason and a fresh authenticator check (plus a
              second approver where flagged) and are written to a hash-chained audit log.
            </p>
          </FactCard>
        </div>
      </PageSection>

      <PageSection
        id="contract"
        overline="Smart contract and draws"
        title="Unaudited, testnet-only — stated plainly"
        intro="The pool contract (GlobalPoolRounds) records round rules, entry commitments, the random word and settlement."
      >
        <ApiOnly variant="panel" what="the live contract facts">
          <SecurityLiveContract />
        </ApiOnly>
        <div className="grid gap-4 tablet:grid-cols-2">
          <FactCard icon={<ShieldAlert />} tone="warning" title="No audit report">
            <p>
              The contract has not been audited and no audit report is published. Do not treat it as safe for real
              funds; it only handles test USDT on a testnet. If an audit is ever completed, its report will be linked
              here — this page will not say “audited” before then.
            </p>
          </FactCard>
          <FactCard icon={<KeyRound />} title="Verifiable randomness">
            <p>
              The design draws winners with Chainlink VRF v2.5: one random word, a published selection algorithm and a
              frozen entry list, so anyone can recompute the result. Originals use a commit–reveal seed (SHA-256
              commitment, HMAC-SHA256 stream). Which provider runs right now is shown above.
            </p>
            <Link href="/provably-fair" className="text-label-m text-text-brand hover:underline">Verify a draw yourself</Link>
          </FactCard>
        </div>
      </PageSection>

      <PageSection
        id="protections"
        overline="Protections you control"
        title="Switch these on — it takes two minutes"
        intro="All free. Security and transaction alerts cannot be turned off."
      >
        <div className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-3">
          <Protection icon={<Smartphone />} title="Two-step sign-in" href="/account/2fa" cta="Set up two-step sign-in">
            Authenticator-app codes for withdrawals, address changes and security settings. No SMS codes — SIM swaps can
            steal them. Five wrong codes lock the check for {FACTS.stepUpLockMinutes} minutes.
          </Protection>
          <Protection icon={<MailCheck />} title="Anti-phishing code" href="/account/anti-phishing" cta="Choose your code">
            A word you choose, so a fake is easy to spot. {ANTI_PHISHING_EMAIL_NOTE} Choose your code now and it applies
            once e-mail is switched on. Your code is private: this site never shows anyone’s real code.
          </Protection>
          <Protection icon={<Fingerprint />} title="Withdrawal address whitelist" href="/wallet/whitelist" cta="Manage addresses">
            Withdraw only to saved addresses. A new address waits {FACTS.addressCooldownHours} hours before its first use.
          </Protection>
          <Protection icon={<Smartphone />} title="Devices and sign-in alerts" href="/account/devices" cta="Review devices">
            A sign-in from a new device triggers an in-app alert (“Yes, it was me” / “No, secure my account”). End any session from Sessions.
          </Protection>
          <Protection icon={<ShieldCheck />} title="Limits, breaks and self-exclusion" href="/responsible-gaming" cta="Responsible gaming">
            Deposit, loss and time limits, reality checks, breaks and self-exclusion are enforced on the server.
          </Protection>
        </div>
      </PageSection>

      <PageSection id="never" title="We will never ask you for">
        <Card padding="l" className="gap-4">
          <BulletList items={[...NEVER_ASK]} marker={<X className="text-text-danger" />} className="text-body-m" />
          <p className="text-body-s text-text-secondary">
            Players have no passwords. {ANTI_PHISHING_EMAIL_NOTE} An e-mail with no code, or the wrong one, means do not
            click anything. The only official channels are listed on{' '}
            <Link href="/official-channels" className="text-text-brand hover:underline">Official channels</Link>.
          </p>
        </Card>
      </PageSection>

      <PageSection id="report" title="Report a problem or think your account is compromised">
        <div className="grid gap-4 tablet:grid-cols-2">
          <FactCard title="Think someone else is in your account?">
            <BulletList
              items={[
                <>End every other session in <Link href="/account/sessions" className="text-text-brand hover:underline">Sessions</Link>.</>,
                <>Check <Link href="/account/devices" className="text-text-brand hover:underline">Devices</Link> and the sign-in history.</>,
                <>Follow <Link href="/account-recovery" className="text-text-brand hover:underline">Account recovery</Link> if you cannot get in.</>,
              ]}
            />
          </FactCard>
          <FactCard title="Found a vulnerability?">
            <p>
              There is no bug-bounty programme and no published disclosure policy for this build. Send security reports
              through the contact form (topic: Account &amp; security) without testing against other players’ accounts.
            </p>
            <Button asChild variant="secondary" className="w-fit"><Link href="/contact">Open the contact form</Link></Button>
          </FactCard>
        </div>
        <BuildNote>
          The contact form is a DEMO inbox: nobody reads it. A real security programme, an audit and a published
          disclosure policy would be announced here before any real-money launch.
        </BuildNote>
      </PageSection>
    </PublicPage>
  );
}

function Protection({
  icon,
  title,
  children,
  href,
  cta,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
  href: string;
  cta: string;
}) {
  return (
    <FactCard icon={icon} title={title}>
      <p>{children}</p>
      <Link href={href} className="text-label-m text-text-brand hover:underline">{cta}</Link>
    </FactCard>
  );
}
