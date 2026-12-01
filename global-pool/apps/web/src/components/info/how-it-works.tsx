import {
  BadgeCheck,
  CircleDollarSign,
  Coins,
  Dices,
  Ban,
  HeartHandshake,
  Link2,
  ShieldCheck,
  Ticket,
  UserRoundCheck,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

import { JoinCta } from './cta';
import { FACTS, entryTotal, usdt, workedExample } from './facts';
import { BuildNote, BulletList, FactCard, IconTile, PageSection, PublicPage } from './page-chrome';

const STEPS = [
  {
    icon: <UserRoundCheck />,
    title: 'Sign in and confirm the basics',
    body: (
      <>
        Sign in with an email code, a social account or a wallet — there are no passwords. At onboarding you confirm
        you are {FACTS.minAge}+ and in a permitted country; consents are never pre-ticked. Verify your identity
        before your first withdrawal (daily limits depend on your level).
      </>
    ),
  },
  {
    icon: <Wallet />,
    title: `Deposit test USDT on ${FACTS.network}`,
    body: (
      <>
        You get your own deposit address. Only {FACTS.network} is live, with test USDT that has no cash value;
        the minimum is {usdt(FACTS.minDeposit)} and a deposit is credited after {FACTS.confirmations} confirmations.
        Send only the token and network shown next to your address.
      </>
    ),
  },
  {
    icon: <Ticket />,
    title: 'Buy entries for a round',
    body: (
      <>
        Each entry costs {usdt(FACTS.entryPrice)} and all of it goes into the pool. The {usdt(FACTS.platformFee)} platform
        fee is charged per qualifying entry on its own line and is never part of the pool. Entries are paid from your
        balance, so the network fee is {usdt(FACTS.entryNetworkFee)}. You can lose your stake.
      </>
    ),
  },
  {
    icon: <Link2 />,
    title: 'The round closes and the draw runs',
    body: (
      <>
        Entries freeze at the published close time. The winners are derived from one verifiable random number — the
        design uses Chainlink VRF v2.5 on Arbitrum, and the stored inputs let anyone recompute the winners. Nobody,
        including GLOBAL POOL staff, can choose or change them.
      </>
    ),
  },
  {
    icon: <CircleDollarSign />,
    title: 'Prizes reach your balance',
    body: (
      <>
        {FACTS.prizes} prizes are paid per round. A prize moves from Owed to Available once the round settles, and
        your Available balance can be withdrawn to a whitelisted address. A round that misses its thresholds is
        cancelled and every stake goes back to Owed.
      </>
    ),
  },
] as const;

/** PUB-08 — How it works: five steps, every fee on its own line, prize split, thresholds and the fairness promises. */
export function HowItWorksPage() {
  const ex = workedExample();
  return (
    <PublicPage
      crumb="How it works"
      overline="The round, step by step"
      title="From deposit to draw in five steps"
      intro={
        <p>
          Global Pool is one shared prize pool per round. You buy entries with test USDT, a verifiable random number
          decides {FACTS.prizes} winners at the published close time, and prizes land in your balance. Everything on
          this page is how this DEMO build really works.
        </p>
      }
      actions={
        <>
          <JoinCta />
          <Button asChild size="l" variant="secondary">
            <Link href="/pool">See the current round</Link>
          </Button>
        </>
      }
    >
      <PageSection id="steps" overline="Five steps, nothing hidden" title="The round, step by step">
        <ol className="grid gap-4 laptop:grid-cols-5" data-testid="steps">
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex">
              <Card padding="m" className="w-full gap-3">
                <div className="flex items-center gap-3">
                  <IconTile>{s.icon}</IconTile>
                  <span className="font-mono text-mono-s text-text-tertiary">Step {i + 1}</span>
                </div>
                <h3 className="text-h5 text-text-primary">{s.title}</h3>
                <p className="text-body-s text-text-secondary">{s.body}</p>
              </Card>
            </li>
          ))}
        </ol>
        <BuildNote>
          Funds are test USDT on {FACTS.network}; real-money play is switched off on the server. Rounds are scheduled{' '}
          {FACTS.roundSchedule} in this build — the Global Pool page shows the real open and close times.
        </BuildNote>
      </PageSection>

      <PageSection
        id="fees"
        overline="Every fee, on its own line"
        title="What you pay and where it goes"
        intro="Fees are shown before you confirm and are never folded into another number."
      >
        <div className="grid gap-4 laptop:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <Card padding="none" className="overflow-hidden">
            <table className="w-full border-collapse text-left">
              <caption className="sr-only">Global Pool fees</caption>
              <thead className="bg-bg-secondary text-overline uppercase text-text-tertiary">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Fee</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Amount</th>
                  <th scope="col" className="px-4 py-3 font-medium">Goes to</th>
                </tr>
              </thead>
              <tbody className="text-body-s">
                <FeeRow label="Entry price (per entry)" amount={usdt(FACTS.entryPrice)} to="The round’s pool — all of it" />
                <FeeRow label="Platform fee (per qualifying entry)" amount={usdt(FACTS.platformFee)} to="The platform fee account — never the pool" />
                <FeeRow label="Network fee on entries" amount={usdt(FACTS.entryNetworkFee)} to="Entries are paid from your platform balance" />
                <FeeRow label="Deposit" amount="No GLOBAL POOL fee" to="Your wallet charges its own network fee" />
                <FeeRow label="Withdrawal (GLOBAL POOL fee)" amount={usdt(FACTS.withdrawalPlatformFee)} to="You see the network fee before you confirm" />
                <FeeRow label="Game bets" amount="Fees 0.00" to="DEMO credits only, no cash value" last />
              </tbody>
            </table>
          </Card>
          <Card padding="l" className="gap-3" data-testid="worked-example">
            <h3 className="text-h5 text-text-primary">Worked example — {ex.entries} entries</h3>
            <dl className="flex flex-col gap-2 text-body-s">
              <Row k={`${ex.entries} × ${usdt(FACTS.entryPrice)} into the pool`} v={usdt(ex.entriesCost)} />
              <Row k={`${ex.entries} × ${usdt(FACTS.platformFee)} platform fee`} v={usdt(ex.platformFee)} />
              <Row k="Network fee" v={usdt(FACTS.entryNetworkFee)} />
              <Row k="Total from your balance" v={usdt(entryTotal(ex.entries))} strong />
            </dl>
            <p className="text-caption text-text-tertiary">
              Illustration with made-up numbers, not a real round. A real purchase always shows its own quote first.
            </p>
          </Card>
        </div>
      </PageSection>

      <PageSection
        id="prizes"
        overline="Where the pool goes"
        title={`${FACTS.prizes} prizes per round`}
        intro="Prizes come from the entry amounts only. Every qualifying entry has the same chance — VIP level, deposit size or account age never change it."
      >
        <div className="grid gap-4 laptop:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <Card padding="l" className="gap-4" data-testid="prize-split">
            <h3 className="text-h5 text-text-primary">Prize split — example pool of {usdt(ex.pool)}</h3>
            <ul className="flex flex-col gap-3">
              {ex.prizes.tiers.map((t) => (
                <li key={t.tier} className="flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-body-s">
                    <span className="text-text-primary">
                      {t.label}
                      {t.winners > 1 ? ` · ${t.winners} winners` : ''}
                    </span>
                    <span className="font-mono text-mono-s text-text-secondary">
                      {t.sharePercent}% · {usdt(t.amountEach)}
                      {t.winners > 1 ? ' each' : ''}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-surface-raised" aria-hidden>
                    <div
                      className="h-full rounded-full bg-gold"
                      style={{ width: `${Number(t.sharePercent) * t.winners}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-caption text-text-tertiary">
              Each prize is rounded down; the first prize takes the rounding remainder, so the prizes always add up to
              the pool. Example pool = {ex.totalLabel} entries × {usdt(FACTS.entryPrice)} — not a real round.
            </p>
          </Card>
          <div className="flex flex-col gap-4">
            <FactCard icon={<Coins />} tone="gold" title={`No draw without a quorum`}>
              <p>
                A round draws only with at least {FACTS.minParticipants} participants and a {usdt(FACTS.minPool)} pool.
                Below either, it is cancelled and each {usdt(FACTS.entryPrice)} stake returns to your Owed balance.
                Platform fees are not refunded.
              </p>
            </FactCard>
            <FactCard icon={<Ban />} tone="warning" title="You can lose your stake">
              <p>
                Most entries win nothing: with {ex.entriesLabel} of {ex.totalLabel} entries the chance of any prize is
                about {ex.anyPrizePercent}% and of the first prize {ex.firstPrizePercent}% (illustration). Only enter
                with money you can afford to lose; entries cannot be cancelled once confirmed.
              </p>
            </FactCard>
          </div>
        </div>
      </PageSection>

      <PageSection id="fair" overline="Random, verifiable, untouchable" title="What makes the draw fair">
        <div className="grid gap-4 tablet:grid-cols-3">
          <FactCard icon={<Dices />} title="A verifiable random number">
            <p>
              The winners are a pure function of one random number and the frozen entry list. The verification page of
              every round recomputes them from the stored inputs.
            </p>
            <Link href="/provably-fair" className="text-label-m text-text-brand hover:underline">Verify a draw</Link>
          </FactCard>
          <FactCard icon={<BadgeCheck />} title="Same chance for every entry">
            <p>VIP level, deposit size or account age never change the odds. There are no per-user odds.</p>
          </FactCard>
          <FactCard icon={<ShieldCheck />} title="No one can edit a result">
            <p>
              Staff cannot pick winners, change a draw, edit ledger entries or pay out from the pool. Sensitive staff
              actions need a reason, a fresh authenticator check and are logged.
            </p>
            <Link href="/security" className="text-label-m text-text-brand hover:underline">Security Center</Link>
          </FactCard>
        </div>
      </PageSection>

      <PageSection id="rg" overline="Play in control" title="Set your limits before you play">
        <Card padding="l" className="gap-4 tablet:flex-row tablet:items-start tablet:justify-between">
          <div className="flex items-start gap-3">
            <IconTile tone="info"><HeartHandshake /></IconTile>
            <BulletList
              items={[
                `Deposit, participation, loss and time limits — lowering applies at once, raising waits ${FACTS.rgIncreaseCooldownHours} hours.`,
                'Reality checks, breaks of 24 hours to 30 days, and self-exclusion from 6 months to permanent.',
                'Free, independent help organisations are listed on the Responsible gaming page.',
              ]}
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="secondary"><Link href="/responsible-gaming">Responsible gaming tools</Link></Button>
            <Button asChild variant="ghost"><Link href="/faq">Read the FAQ</Link></Button>
          </div>
        </Card>
        <p className="text-caption text-text-tertiary">
          {FACTS.minAge}+ · permitted countries only · {usdt(entryTotal(1))} per entry including the platform fee.
        </p>
      </PageSection>
    </PublicPage>
  );
}

function FeeRow({ label, amount, to, last }: { label: string; amount: string; to: string; last?: boolean }) {
  return (
    <tr className={last ? '' : 'border-b border-border-subtle'}>
      <th scope="row" className="px-4 py-3 text-left font-normal text-text-primary">{label}</th>
      <td className="px-4 py-3 text-right font-mono text-mono-s text-text-primary">{amount}</td>
      <td className="px-4 py-3 text-text-secondary">{to}</td>
    </tr>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${strong ? 'border-t border-border-subtle pt-2' : ''}`}>
      <dt className={strong ? 'text-label-m text-text-primary' : 'text-text-secondary'}>{k}</dt>
      <dd className={`font-mono text-mono-s ${strong ? 'text-text-primary' : 'text-text-secondary'}`}>{v}</dd>
    </div>
  );
}

