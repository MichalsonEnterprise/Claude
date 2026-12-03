'use client';

import { REALITY_CHECK_INTERVALS } from '@gp/shared/limits';
import { Clock, Coins, HeartHandshake, Lock, Pause, TimerReset, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { byWithdrawals, useWithdrawalsState } from '@/components/compliance/withdrawals-state';
import { RgHub } from '@/components/rg-history/rg-hub';
import { HelpResources } from '@/components/rg-history/help-resources';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useAuth } from '@/lib/auth';

import { FACTS } from './facts';
import { BulletList, FactCard, PageSection, PublicPage } from './page-chrome';

const SIGNS = [
  'Chasing losses or raising stakes to win money back',
  'Playing longer or spending more than you planned',
  'Borrowing, or using money meant for bills',
  'Hiding how much you play from people close to you',
  'Feeling anxious, irritable or low when you are not playing',
] as const;

/**
 * `/responsible-gaming`: members get the RG hub (limits, breaks, history — USR-RG1); a guest gets this public page
 * (PUB-18) instead of a bare "sign in" prompt, so the tools, the warning signs and the independent help
 * organisations are readable before an account exists.
 */
export function RgLanding() {
  const auth = useAuth();
  return auth.status === 'guest' ? <RgPublicPage /> : <RgHub />;
}

/** PUB-18 — public responsible-gaming page. Every figure is a shared constant or a published rule of this build. */
export function RgPublicPage() {
  const withdrawals = useWithdrawalsState();
  const auth = useAuth();
  const breakLine = byWithdrawals(withdrawals, {
    open: 'Pause deposits, entries and games for 24 hours, 7 days or 30 days. Your account stays open and withdrawals stay open; entries already in a Global Pool round stay in the draw. A break cannot be shortened.',
    held: 'Pause deposits, entries and games for 24 hours, 7 days or 30 days. A break cannot be shortened. Withdrawals on your account are on hold for a separate reason.',
    unknown: 'Pause deposits, entries and games for 24 hours, 7 days or 30 days. A break cannot be shortened.',
  });
  return (
    <PublicPage
      crumb="Responsible gaming"
      overline="Responsible gaming"
      title="Play for fun. Stay in control."
      intro={
        <p>
          Gambling is entertainment that costs money — never a way to earn money or fix money worries. The tools below are
          free, take a minute to set up and cover every game and the Global Pool. GLOBAL POOL is for people aged{' '}
          {FACTS.minAge}+ in permitted countries.
        </p>
      }
      actions={
        <>
          <Button size="l" disabled={auth.status === 'loading'} onClick={() => auth.signIn()}>
            Sign in to set your limits
          </Button>
          <Button size="l" variant="secondary" asChild>
            <Link href="/legal/terms#rg">What the terms say</Link>
          </Button>
        </>
      }
    >
      <PageSection
        id="tools"
        overline="Four ways to stay in control"
        title="Lowering protection is always slower than adding it — on purpose"
        intro="Tools apply to your whole account, on every device. They are enforced on the server, not in the browser."
      >
        <div className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-4">
          <FactCard icon={<Coins />} tone="info" title="Limits">
            <p>
              Deposit, participation, loss and time limits per day, week or month. Lowering a limit applies at once; raising
              one waits {FACTS.rgIncreaseCooldownHours} hours and can be cancelled while it is pending. The loss limit also
              covers DEMO-credit play, counted separately.
            </p>
          </FactCard>
          <FactCard icon={<Clock />} tone="info" title="Reality checks">
            <p>
              A reminder every {REALITY_CHECK_INTERVALS.join(' · ')} minutes (60 by default) shows how long you have played and
              your net result. Continue, view history or take a break — three equal choices. A due check never interrupts a
              round in progress.
            </p>
          </FactCard>
          <FactCard icon={<Pause />} tone="info" title="Cooling-off break">
            <p>{breakLine}</p>
          </FactCard>
          <FactCard icon={<Lock />} tone="info" title="Self-exclusion">
            <p>
              Close access to every gambling product for 6 months, 1 year, 5 years or permanently. It cannot be reversed
              early. Reopening after a permanent exclusion needs a support review after at least 5 years.
            </p>
          </FactCard>
        </div>
      </PageSection>

      <PageSection id="signs" overline="Be honest with yourself" title="Signs it may be time for a break">
        <Card padding="l" className="gap-4 tablet:flex-row tablet:justify-between">
          <BulletList items={[...SIGNS]} marker={<TriangleAlert className="text-text-warning" />} className="text-body-m" />
          <div className="flex shrink-0 flex-col gap-3 tablet:w-[320px]">
            <p className="flex items-start gap-2 text-body-s text-text-secondary">
              <TimerReset aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
              If two or more sound familiar, set a limit or take a break now — it takes under a minute once you are signed in.
            </p>
          </div>
        </Card>
      </PageSection>

      <PageSection
        id="help"
        overline="Free, confidential support"
        title="Talk to someone — and check how it is going"
        intro="Independent organisations, not run by GLOBAL POOL. The 2-minute self-assessment is private: your answers stay on your device."
      >
        <HelpResources />
      </PageSection>

      <PageSection id="commitments" title="Our commitments to you">
        <Card padding="l" className="gap-3">
          <div className="flex items-start gap-3">
            <HeartHandshake aria-hidden className="mt-0.5 size-5 shrink-0 text-icon-brand" />
            <BulletList
              items={[
                'Marketing is opt-in only — the box is never pre-ticked.',
                'VIP status never changes odds, limits or these tools.',
                'Self-exclusion starts immediately and never blocks withdrawals of your own funds.',
                'A break cannot be shortened and a self-exclusion cannot be reversed early — on purpose.',
                `Under-${FACTS.minAge}s cannot open an account. Parents: turn on your device’s built-in parental controls to block gambling sites.`,
              ]}
            />
          </div>
          <p className="text-caption text-text-tertiary">
            DEMO build: real-money play is switched off, balances are test USDT and games use DEMO credits.
          </p>
        </Card>
      </PageSection>
    </PublicPage>
  );
}
