'use client';

import {
  Activity,
  ArrowUpRight,
  CircleCheck,
  CircleX,
  Coins,
  Copy,
  FileText,
  Gift,
  Link2,
  Mail,
  MousePointerClick,
  Percent,
  QrCode,
  Receipt,
  Send,
  ShieldCheck,
  Ticket,
  UserCheck,
  UserPlus,
  Clock,
  ExternalLink,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { NoteBox } from '@/components/account/primitives';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Demo } from '@/components/account/primitives';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { AddressQr } from '@/components/wallet/qr-code';
import { failedQueries } from '@/lib/api/errors';
import { useReferralOverview, type OverviewView } from '@/lib/api/referrals';
import { CANCELLED_NO_COMMISSION } from '@/lib/copy/rounds';
import { currentOrigin, resolveInviteLink } from '@/lib/referrals/invite-link';
import { REFERRAL_PROGRAM } from '@gp/shared/referrals';

import {
  BlockedBanner,
  ComplianceStrip,
  CopyButton,
  Credits,
  Kpi,
  PageSkeleton,
  REFERRAL_ROUTES,
  ReferralsPage,
  copyText,
} from './parts';
import {
  EARN_KYC,
  PAYOUT_KYC,
  compositionLine,
  compositionSegments,
  fmt,
  fmtDate,
  fmtInt,
  pct,
  qrLink,
  shareLinks,
} from './format';

/** USR-R1 — referral link & overview. Every figure is read from the API; nothing is simulated. */
export function ReferralOverviewPage() {
  const q = useReferralOverview();
  const failure = failedQueries(q);
  const d = q.data;
  return (
    <ReferralsPage
      section="overview"
      title="Refer friends"
      description={`Share your link. When friends you invite play the Global Pool, you earn ${REFERRAL_PROGRAM.ratePercent}% of the platform fees they pay — for ${REFERRAL_PROGRAM.earningMonths} months. Commission is credited in DEMO credits (no cash value).`}
      actions={
        <Button className="max-tablet:min-h-11" asChild variant="ghost" leadingIcon={<FileText aria-hidden />}>
          <Link href={REFERRAL_ROUTES.terms}>Affiliate terms</Link>
        </Button>
      }
      banner={<BlockedBanner eligibility={d?.eligibility} />}
      failure={{
        failed: failure.failed && !d,
        error: failure.error,
        retry: failure.retry,
        retrying: failure.retrying,
        what: 'your referral figures',
      }}
    >
      {!d ? <PageSkeleton /> : <OverviewBody d={d} />}
    </ReferralsPage>
  );
}

function OverviewBody({ d }: { d: OverviewView }) {
  return (
    <>
      {d.attribution && (
        <NoteBox tone="info" title="You joined with a referral code" icon={UserCheck}>
          <span data-testid="attribution-note">
            Invited by {d.attribution.inviterMasked} with code{' '}
            <span className="font-mono">{d.attribution.code}</span> on{' '}
            {fmtDate(d.attribution.since)}. A referral code is attached once, when you sign up — it
            is never changed afterwards.
          </span>
        </NoteBox>
      )}
      <LinkHero d={d} />
      <div className="grid grid-cols-2 gap-3 tablet:gap-4 laptop:grid-cols-4">
        <Kpi
          label="Link clicks"
          icon={MousePointerClick}
          value={fmtInt(d.kpis.clicks.total)}
          caption={`${fmtInt(d.kpis.clicks.last30)} in the last 30 days`}
          testId="kpi-clicks"
        />
        <Kpi
          label="Sign-ups"
          icon={UserPlus}
          value={fmtInt(d.kpis.signUps.total)}
          caption={`${pct(d.kpis.signUps.ofClicksPercent)} of clicks · ${fmtInt(d.kpis.signUps.last30)} in 30 days`}
          testId="kpi-signups"
        />
        <Kpi
          label="Verified players"
          icon={ShieldCheck}
          value={fmtInt(d.kpis.verified.total)}
          caption={`KYC complete · ${fmtInt(d.kpis.verified.unverified)} still to verify`}
          testId="kpi-verified"
        />
        <Kpi
          label="Active players"
          icon={Activity}
          value={fmtInt(d.kpis.active.total)}
          caption="Made a qualifying entry in the last 30 days"
          testId="kpi-active"
        />
      </div>
      <div className="grid gap-4 laptop:grid-cols-[minmax(0,1fr)_376px]">
        <EarningsCard d={d} />
        <HowItWorks />
      </div>
      <FairRow />
      <ComplianceStrip>
        Referral figures are DEMO credits with no cash value. Commission is{' '}
        {REFERRAL_PROGRAM.ratePercent}% of platform fees only. Rule-based checks hold or void commission on
        self-referrals and duplicate accounts. 18+ only.
      </ComplianceStrip>
    </>
  );
}

// ── hero: link, code, share ────────────────────────────────────────────────────────────────────

function LinkHero({ d }: { d: OverviewView }) {
  // An API on its localhost default would hand out http://localhost:3000/r/…: use the origin the member is on instead.
  const link = resolveInviteLink(d.code.link, d.code.path, currentOrigin());
  const code = { ...d.code, link };
  const share = shareLinks(code.link);
  const [qr, setQr] = React.useState(false);
  const [codeCopied, setCodeCopied] = React.useState(false);
  React.useEffect(() => {
    if (!codeCopied) return;
    const id = window.setTimeout(() => setCodeCopied(false), 2500);
    return () => window.clearTimeout(id);
  }, [codeCopied]);
  const shareBtn = 'min-h-11 tablet:min-h-0';
  return (
    <Card
      padding="none"
      className="relative overflow-hidden"
      data-testid="referral-hero"
      aria-labelledby="referral-hero-title"
    >
      <div className="relative z-10 flex flex-col gap-4 p-5 tablet:p-8 laptop:max-w-[calc(100%-380px)]">
        <p className="flex items-center gap-2 text-overline uppercase text-text-brand">
          Your referral link <Demo size="s" />
        </p>
        <h2
          id="referral-hero-title"
          className="text-h4 text-text-primary tablet:text-h2 laptop:max-w-[560px]"
        >
          Earn {REFERRAL_PROGRAM.ratePercent}% of the platform fees your friends pay
        </h2>
        <p className="text-body-s text-text-secondary tablet:text-body-m laptop:max-w-[560px]">
          You earn from the {REFERRAL_PROGRAM.platformFeePerEntry} platform fee on each qualifying
          Global Pool entry they make — never from their deposits, stakes or losses. Commission is
          paid in DEMO credits.
        </p>
        <div className="flex flex-col gap-3 tablet:flex-row tablet:items-center">
          <div className="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 rounded-md border border-border-default bg-surface-raised px-4">
            <Link2 aria-hidden className="size-[18px] shrink-0 text-icon-muted" />
            <span
              className="min-w-0 flex-1 truncate font-mono text-mono-m text-text-primary"
              data-testid="referral-link"
              title={code.link}
            >
              {code.link}
            </span>
          </div>
          <CopyButton
            text={code.link}
            label="Copy link"
            size="l"
            className="max-tablet:w-full tablet:shrink-0"
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="flex items-center gap-2">
            <span className="text-caption text-text-tertiary">Code</span>
            <button
              type="button"
              onClick={async () => setCodeCopied(await copyText(code.code))}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-sm bg-surface-raised px-2.5 font-mono text-mono-s text-text-primary hover:bg-surface-hover tablet:min-h-8"
              aria-label={`Copy code ${code.code}`}
              data-testid="referral-code"
            >
              {code.code}
              {codeCopied ? (
                <CircleCheck aria-hidden className="size-3.5 text-text-success" />
              ) : (
                <Copy aria-hidden className="size-3.5 text-icon-muted" />
              )}
            </button>
            <span role="status" className="sr-only">
              {codeCopied ? 'Code copied' : ''}
            </span>
          </div>
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Share your link"
          >
            <span className="text-caption text-text-tertiary">Share</span>
            <Button
              asChild
              variant="secondary"
              size="s"
              className={shareBtn}
              leadingIcon={<Send aria-hidden />}
            >
              <a href={share.telegram.href} target="_blank" rel="noopener noreferrer">
                Telegram<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </Button>
            <Button
              asChild
              variant="secondary"
              size="s"
              className={shareBtn}
              leadingIcon={<ExternalLink aria-hidden />}
            >
              <a href={share.x.href} target="_blank" rel="noopener noreferrer">
                X<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </Button>
            <Button
              asChild
              variant="secondary"
              size="s"
              className={shareBtn}
              leadingIcon={<Mail aria-hidden />}
            >
              <a href={share.email.href}>Email</a>
            </Button>
            <Button
              variant="secondary"
              size="s"
              className={shareBtn}
              leadingIcon={<QrCode aria-hidden />}
              onClick={() => setQr(true)}
            >
              QR code
            </Button>
          </div>
        </div>
        <p className="text-caption text-text-tertiary" data-testid="referral-code-note">
          Your code starts with the first letters of your handle, so sharing it shows them.
        </p>
        <p className="text-caption text-text-tertiary">
          Friends must be 18+ and live in a permitted country. Never promise winnings — players can
          lose their stake.
        </p>
      </div>
      <TicketArt />
      <Dialog open={qr} onOpenChange={setQr}>
        <DialogContent size="s">
          <DialogHeader>
            <DialogTitle>Your invite QR code</DialogTitle>
            <DialogDescription>Scan it to open your invite page: {code.code}.</DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col items-center gap-3">
            <AddressQr
              value={qrLink(code.link)}
              label={`QR code for your invite link ${code.link}`}
              size={224}
            />
            <p className="max-w-xs text-center text-caption text-text-tertiary">
              The code only contains your invite link. Share it with adults in permitted countries.
            </p>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/** Original art: entry tickets cropped by the edge on angled mint blocks (no halos, no particles). */
function TicketArt() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-y-0 right-0 hidden w-[380px] overflow-hidden laptop:block"
    >
      <div className="absolute -top-32 left-[60px] h-[700px] w-[360px] -rotate-12 bg-brand-tint" />
      <div className="absolute -top-24 left-[300px] h-[700px] w-14 -rotate-12 bg-brand" />
      <Ticket3 className="left-[70px] top-[56px] rotate-[8deg]" n="E-00417" />
      <Ticket3 className="left-[100px] top-[186px] -rotate-[6deg]" n="E-00418" />
      <div className="absolute left-6 top-[18px] flex items-center gap-2 rounded-full border border-border-subtle bg-surface-overlay px-3 py-2 shadow-elevation-3">
        <Percent aria-hidden className="size-4 text-icon-brand" />
        <span className="text-label-s text-text-primary">
          {REFERRAL_PROGRAM.ratePercent}% of {REFERRAL_PROGRAM.platformFeePerEntry} ={' '}
          {REFERRAL_PROGRAM.commissionPerEntry} DEMO credits per entry
        </span>
      </div>
    </div>
  );
}

function Ticket3({ className, n }: { className: string; n: string }) {
  return (
    <div
      className={`absolute flex h-[88px] w-[250px] items-stretch overflow-hidden rounded-lg border border-border-default bg-surface-raised shadow-elevation-2 ${className}`}
    >
      <div className="flex flex-1 flex-col justify-center gap-1 px-4">
        <span className="text-overline uppercase text-text-brand">Global Pool entry</span>
        <span className="font-mono text-mono-s text-text-primary">{n}</span>
        <span className="text-caption text-text-tertiary">10.00 + 0.05 platform fee</span>
      </div>
      <div className="w-0 border-l-2 border-dashed border-border-strong" />
      <div className="flex w-16 items-center justify-center bg-brand-tint">
        <Ticket aria-hidden className="size-6 text-icon-brand" />
      </div>
    </div>
  );
}

// ── earnings ───────────────────────────────────────────────────────────────────────────────────

function EarningsCard({ d }: { d: OverviewView }) {
  const s = d.earnings;
  const segments = compositionSegments(s);
  const unmet = d.payout.requirements.filter((r) => !r.met);
  const stats = [
    {
      label: 'Lifetime earned',
      value: s.lifetime,
      icon: Coins,
      color: 'text-text-primary',
      id: 'lifetime',
    },
    {
      label: 'Available for payout',
      value: s.available,
      icon: CircleCheck,
      color: 'text-balance-available',
      id: 'available',
    },
    {
      label: 'Pending',
      value: s.pending,
      icon: Clock,
      color: 'text-balance-pending',
      id: 'pending',
    },
    {
      label: 'In an open request',
      value: s.inReview,
      icon: Receipt,
      color: 'text-text-secondary',
      id: 'in-review',
    },
    {
      label: 'Paid out',
      value: s.paidOut,
      icon: Gift,
      color: 'text-text-secondary',
      id: 'paid-out',
    },
  ];
  const barColor: Record<string, string> = {
    paidOut: 'bg-border-strong',
    inReview: 'bg-gold',
    available: 'bg-balance-available',
    pending: 'bg-balance-pending',
  };
  return (
    <Card className="min-w-0 gap-4 tablet:gap-5" data-testid="earnings-card">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-h5 text-text-primary">Your earnings</h2>
        <Demo size="s" />
        <Button
          asChild
          variant="ghost"
          size="s"
          className="ml-auto max-tablet:min-h-11"
          trailingIcon={<ArrowUpRight aria-hidden />}
        >
          <Link href={REFERRAL_ROUTES.earnings}>View earnings</Link>
        </Button>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 tablet:grid-cols-3 laptop:grid-cols-5">
        {stats.map((x) => (
          <div key={x.id} className="min-w-0" data-testid={`earn-${x.id}`}>
            <dt className="flex items-center gap-1.5 text-caption text-text-tertiary">
              <x.icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
              <span className="truncate">{x.label}</span>
            </dt>
            <dd className={`mt-1 text-number-m tabular-nums ${x.color}`}>
              <Credits value={x.value} />
            </dd>
          </div>
        ))}
      </dl>
      <div
        role="img"
        aria-label={`Composition of lifetime earnings: ${compositionLine(s)}`}
        className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-surface-raised"
      >
        {segments
          .filter((x) => x.percent > 0)
          .map((x) => (
            <span key={x.key} className={barColor[x.key]} style={{ width: `${x.percent}%` }} />
          ))}
      </div>
      <p className="text-caption text-text-tertiary" data-testid="earnings-composition">
        {compositionLine(s)}
        {s.pendingRounds[0]
          ? ` (pending: round #${fmtInt(s.pendingRounds[0].number)} settles after its draw).`
          : '.'}
      </p>
      <div className="flex flex-col gap-3 tablet:flex-row tablet:flex-wrap tablet:items-center">
        <Button
          asChild
          size="l"
          leadingIcon={<ArrowUpRight aria-hidden />}
          className={d.payout.canRequest ? undefined : 'opacity-60'}
        >
          <Link
            href={`${REFERRAL_ROUTES.payouts}${d.payout.canRequest ? '?request=1' : ''}`}
            data-testid="request-payout-link"
          >
            Request payout
          </Link>
        </Button>
        <p className="text-caption text-text-secondary" data-testid="payout-eligibility-line">
          {unmet.length === 0
            ? `Minimum ${d.payout.rules.minimum} · ${PAYOUT_KYC} · 2FA — you’re eligible.`
            : `To request: ${unmet.map((r) => (r.detail.toLowerCase().startsWith('you ') ? `${r.label} (${r.detail.charAt(0).toLowerCase()}${r.detail.slice(1)})` : `${r.label} — ${r.detail}`)).join(' · ')}.`}
        </p>
      </div>
      <p className="flex gap-2 text-caption text-text-tertiary">
        <CircleX aria-hidden className="mt-0.5 size-3.5 shrink-0 text-icon-muted" />
        <span>
          Payout execution is disabled in this DEMO build — a payout is only ever a request, and
          DEMO credits have no cash value.
        </span>
      </p>
      <span className="sr-only">{fmt(s.available)}</span>
    </Card>
  );
}

function HowItWorks() {
  const steps = [
    ['1', 'Share your link or code', 'Friends must be 18+ and live in a permitted country.'],
    ['2', 'They sign up and verify', `Commission starts once they complete ${EARN_KYC}.`],
    [
      '3',
      `You earn ${REFERRAL_PROGRAM.ratePercent}% of their platform fees`,
      `On qualifying Global Pool entries, for ${REFERRAL_PROGRAM.earningMonths} months from their sign-up.`,
    ],
  ] as const;
  return (
    <Card className="gap-4">
      <h2 className="text-h5 text-text-primary">How it works</h2>
      <ol className="flex flex-col gap-4">
        {steps.map(([n, title, body]) => (
          <li key={n} className="flex gap-3">
            <span
              aria-hidden
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-tint text-label-s text-text-brand"
            >
              {n}
            </span>
            <div className="min-w-0">
              <p className="text-body-s-strong text-text-primary">{title}</p>
              <p className="text-caption text-text-secondary">{body}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="flex items-start gap-2 rounded-md bg-surface-raised p-3">
        <p className="flex-1 text-caption text-text-secondary">
          Example: a friend makes 10 entries → 10 × {REFERRAL_PROGRAM.platformFeePerEntry} = 0.50 in
          fees → you earn 0.10 DEMO credits.
        </p>
        <Demo size="xs" />
      </div>
      <p className="text-caption text-text-tertiary">
        {CANCELLED_NO_COMMISSION} Commission accrues per round after the draw settles.
      </p>
    </Card>
  );
}

function FairRow() {
  const rules = [
    'No self-referrals or extra accounts',
    'No sharing in restricted countries or with under-18s',
    'No ads that use the GLOBAL POOL name',
    'No promises of winnings — players can lose their stake',
  ];
  return (
    <Card
      padding="m"
      variant="sunken"
      className="gap-3 tablet:flex-row tablet:flex-wrap tablet:items-center tablet:gap-x-6"
    >
      <h2 className="text-label-l text-text-primary">Keep it fair</h2>
      <ul className="grid flex-1 gap-2 tablet:grid-cols-2 laptop:grid-cols-4">
        {rules.map((r) => (
          <li key={r}>
            <span className="flex items-start gap-2 text-body-s text-text-secondary">
              <CircleX aria-hidden className="mt-0.5 size-4 shrink-0 text-text-danger" />
              {r}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
