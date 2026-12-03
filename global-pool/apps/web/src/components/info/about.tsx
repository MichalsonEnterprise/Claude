import { Ban, Coins, Eye, HeartHandshake, ShieldCheck, X } from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

import { JoinCta } from './cta';
import { FACTS, usdt } from './facts';
import { BuildNote, BulletList, FactCard, PageSection, PublicPage } from './page-chrome';

const NEVER = [
  'Pre-tick a consent box or a marketing opt-in',
  'Run a countdown that is not tied to a real close or end time',
  'Hide odds, fees or limits behind extra clicks',
  'Make withdrawing or self-exclusion harder than depositing',
  'Let anyone — including staff — pick winners, change results or edit the ledger',
  'Suggest ways around regional restrictions',
] as const;

/** PUB-12 — About: what GLOBAL POOL is, the principles the product is built on, and an honest "what this build is". */
export function AboutPage() {
  return (
    <PublicPage
      crumb="About"
      overline="About GLOBAL POOL"
      title="A global jackpot anyone can check"
      intro={
        <p>
          One shared prize pool per round, plus a catalogue of original games. Every draw is decided by a verifiable
          random number, every fee is shown as its own line, and every limit you set is honoured. That is the whole idea
          — and this page is just as plain about what this build is not.
        </p>
      }
      actions={
        <>
          <JoinCta />
          <Button asChild size="l" variant="secondary">
            <Link href="/pool">See today’s round</Link>
          </Button>
        </>
      }
    >
      <PageSection id="mission" title="Make every draw, fee and payout verifiable by the people who play">
        <Card padding="l" className="gap-3">
          <p className="max-w-[800px] text-body-m text-text-secondary">
            Most online jackpots ask you to trust a number. GLOBAL POOL publishes the rules of every round before it
            opens, freezes them for that round, and lets anyone recompute the winners afterwards. If something we show
            cannot be checked, we treat it as a bug.
          </p>
          <p className="flex flex-wrap gap-x-5 gap-y-1 text-body-s">
            <Link href="/how-it-works" className="text-text-brand hover:underline">How it works</Link>
            <Link href="/provably-fair" className="text-text-brand hover:underline">Provably Fair</Link>
            <Link href="/security" className="text-text-brand hover:underline">Security Center</Link>
          </p>
        </Card>
      </PageSection>

      <PageSection id="principles" overline="What we stand for" title="Three principles we don’t trade off">
        <div className="grid gap-4 tablet:grid-cols-3">
          <FactCard icon={<Eye />} title="Verifiable">
            <p>
              Global Pool winners come from a verifiable random number and a frozen entry list; Originals use a seed
              that is committed before each bet and revealed after. Staff cannot choose winners or edit results.
            </p>
          </FactCard>
          <FactCard icon={<Coins />} tone="gold" title="Transparent fees">
            <p>
              A {usdt(FACTS.platformFee)} platform fee per qualifying entry, always on its own line. Network fees are
              shown before you confirm. The house edge is printed on every game.
            </p>
          </FactCard>
          <FactCard icon={<HeartHandshake />} tone="info" title="Responsible by default">
            <p>
              Deposit, loss and time limits, reality checks, breaks and self-exclusion are one click away — and never
              harder to use than the deposit button.
            </p>
            <Link href="/responsible-gaming" className="text-label-m text-text-brand hover:underline">Responsible gaming</Link>
          </FactCard>
        </div>
      </PageSection>

      <PageSection id="never" title="What we will never do">
        <Card padding="l">
          <BulletList items={[...NEVER]} marker={<X className="text-text-danger" />} className="gap-3 text-body-m" />
        </Card>
      </PageSection>

      <PageSection id="this-build" overline="Straight talk" title="What this build is">
        <div className="grid gap-4 laptop:grid-cols-2">
          <FactCard icon={<ShieldCheck />} title="A DEMO / testnet build">
            <BulletList
              items={[
                `Balances are test USDT on ${FACTS.network}; they have no cash value and real-money play is switched off on the server.`,
                'Games use DEMO credits that cannot be bought, withdrawn or converted.',
                'The pool contract is testnet-only and unaudited — see the Security Center for its live state.',
              ]}
            />
          </FactCard>
          <FactCard icon={<Ban />} tone="warning" title="No operator, licence or team to show">
            <p>
              No gaming licence is held and no company details are published, because nothing here is offered for real
              money. The operator and licence lines on the site footer are labelled placeholders. No team profiles,
              player counts or history are published — we will not invent them.
            </p>
            <p>
              Press and partnership requests: use the <Link href="/contact" className="text-text-brand hover:underline">contact form</Link>.
            </p>
          </FactCard>
        </div>
        <BuildNote>
          Before any real-money launch GLOBAL POOL would be offered only where an applicable licence permits it, to
          people aged {FACTS.minAge}+, with this page updated to say who operates it.{' '}
          <Link href="/legal/licence" className="text-text-brand hover:underline">Licence details</Link>
        </BuildNote>
      </PageSection>
    </PublicPage>
  );
}
