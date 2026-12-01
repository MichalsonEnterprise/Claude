'use client';

import { formatDateTimeUTC } from '@gp/shared/format';
import { Check, ChevronRight, Copy, Gamepad2, HeartHandshake, Home, LifeBuoy, RefreshCw, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Logo } from '@/components/brand/logo';
import { AngledBlock } from '@/components/info/page-chrome';
import { Button } from '@/components/ui/button';
import { DemoBadge } from '@/components/ui/demo-badge';
import { usePublicStatus } from '@/lib/api/public-status';
import { DATA_SOURCE } from '@/lib/data/source';
import { cn } from '@/lib/utils';

import { OVERALL_LABEL } from './status-model';
import { OverallPill } from './status-ui';

/** The one-line live status shown on the error pages (API data source only; nothing is shown when it is unknown). */
function StatusStrip() {
  const live = DATA_SOURCE === 'api';
  const q = usePublicStatus({ refetchMs: false, enabled: live });
  if (!live || !q.data) return null;
  return (
    <p className="flex flex-wrap items-center gap-2 text-body-s text-text-secondary" data-testid="status-strip">
      <OverallPill status={q.data.status} />
      <span>
        {OVERALL_LABEL[q.data.status].label} · checked {formatDateTimeUTC(q.data.checkedAt)}.{' '}
        <Link href="/status" className="text-text-brand hover:underline">Status page</Link>
      </span>
    </p>
  );
}

const QUICK = [
  { href: '/pool', icon: <Home />, title: 'Global Pool', body: 'The open round, its close time and the live pool.' },
  { href: '/games', icon: <Gamepad2 />, title: 'Games', body: 'Originals and table games, played with DEMO credits.' },
  { href: '/support', icon: <LifeBuoy />, title: 'Help and support', body: 'Deposits, withdrawals, verification and limits.' },
  { href: '/responsible-gaming', icon: <HeartHandshake />, title: 'Responsible gaming', body: 'Limits, breaks and self-exclusion — free, instantly.' },
] as const;

/** Two dice and a cracked chip (concrete objects, token fills, no rings or glows) for the 404 banner. */
function DiceArt({ className }: { className?: string }) {
  const Die = ({ x, y, rot, pips }: { x: number; y: number; rot: number; pips: [number, number][] }) => (
    <g transform={`translate(${x} ${y}) rotate(${rot} 40 40)`}>
      <rect width="80" height="80" rx="14" className="fill-ink-50" />
      {pips.map(([px, py], i) => (
        <circle key={i} cx={px} cy={py} r="7" className="fill-ink-950" />
      ))}
    </g>
  );
  return (
    <svg viewBox="0 0 340 220" role="img" aria-label="Two dice and a cracked chip" className={className}>
      <Die x={10} y={96} rot={-12} pips={[[22, 22], [58, 22], [40, 40], [22, 58], [58, 58]]} />
      <g transform="translate(130 56)">
        <circle cx="62" cy="62" r="62" className="fill-gold" />
        <circle cx="62" cy="62" r="46" className="fill-gold-strong" />
        <circle cx="62" cy="62" r="30" className="fill-gold" />
        <path d="M70 6 52 52l22 12-18 52" className="fill-none stroke-ink-950" strokeWidth="5" strokeLinejoin="round" />
      </g>
      <Die x={250} y={20} rot={14} pips={[[22, 22], [58, 22], [22, 40], [58, 40], [22, 58], [58, 58]]} />
    </svg>
  );
}

/** PUB-24 — 404. Rendered inside the casino shell by `app/not-found.tsx`. */
export function NotFoundContent() {
  // The requested address is read after mount: during server rendering of the not-found boundary the router's
  // pathname is not the address the visitor asked for (a hydration mismatch otherwise).
  const [pathname, setPathname] = React.useState<string | null>(null);
  React.useEffect(() => setPathname(window.location.pathname), []);
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 py-2" data-testid="not-found">
      <section className="relative overflow-hidden rounded-xl border border-border-subtle bg-surface-default">
        <AngledBlock />
        <DiceArt className="absolute right-4 bottom-6 hidden w-[300px] tablet:block laptop:right-10 laptop:w-[340px]" />
        <div className="relative z-10 flex flex-col gap-4 p-6 tablet:max-w-[60%] tablet:p-10">
          <p className="flex items-center gap-2 text-overline uppercase text-text-brand">
            Error 404 · Page not found <DemoBadge size="xs" />
          </p>
          <h1 className="text-h2 tablet:text-h1 text-text-primary">We couldn’t find that page</h1>
          <p className="text-body-m text-text-secondary">
            The link may be out of date or the page has moved. Your balance, entries and open bets are not affected —
            nothing you did caused this.
          </p>
          {pathname && (
            <p className="max-w-full text-caption text-text-tertiary">
              Requested <code className="break-all rounded-xs bg-bg-secondary px-1.5 py-0.5 font-mono text-mono-s text-text-secondary">{pathname.slice(0, 120)}</code> · HTTP 404
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <Button asChild size="l">
              <Link href="/">Back to the lobby</Link>
            </Button>
            <Button asChild size="l" variant="secondary">
              <Link href="/games">Browse games</Link>
            </Button>
          </div>
        </div>
      </section>

      <div className="grid gap-6 laptop:grid-cols-2">
        <section aria-labelledby="nf-search" className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-6">
          <h2 id="nf-search" className="text-h5 text-text-primary">Search instead</h2>
          <p className="text-body-s text-text-secondary">Find an answer in the FAQ — it opens with your search applied.</p>
          <form action="/faq" method="get" role="search" className="flex flex-col gap-3 tablet:flex-row">
            <label htmlFor="nf-q" className="sr-only">Search the FAQ</label>
            <input
              id="nf-q"
              name="q"
              type="search"
              placeholder="e.g. withdrawal fee"
              className="h-12 min-w-0 flex-1 rounded-md border border-border-default bg-surface-raised px-3 text-body-m text-text-primary outline-none placeholder:text-text-tertiary focus-visible:border-border-focus"
            />
            <Button type="submit" size="l" variant="secondary">Search FAQ</Button>
          </form>
          <p className="text-overline uppercase text-text-tertiary">Popular searches</p>
          <ul className="flex flex-wrap gap-2">
            {['platform fee', 'withdraw', 'DEMO credits', 'limits'].map((q) => (
              <li key={q}>
                <Link
                  href={`/faq?q=${encodeURIComponent(q)}`}
                  className="inline-flex min-h-11 items-center rounded-full border border-border-default px-4 text-label-m text-text-secondary hover:border-border-strong hover:text-text-primary"
                >
                  {q}
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="nf-next" className="flex flex-col gap-1 rounded-xl border border-border-subtle bg-surface-default p-6">
          <h2 id="nf-next" className="mb-2 text-h5 text-text-primary">Where to next</h2>
          <ul className="flex flex-col divide-y divide-border-subtle">
            {QUICK.map((q) => (
              <li key={q.href}>
                <Link
                  href={q.href}
                  className="flex min-h-14 items-center gap-3 py-3 transition-colors hover:text-text-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                >
                  <span aria-hidden className="text-icon-brand [&_svg]:size-5">{q.icon}</span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-label-m text-text-primary">{q.title}</span>
                    <span className="text-body-s text-text-secondary">{q.body}</span>
                  </span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-icon-muted" />
                </Link>
              </li>
            ))}
          </ul>
          <div className="pt-3">
            <StatusStrip />
          </div>
        </section>
      </div>
      <p className="text-body-s text-text-secondary">
        Followed a link on this site that led here?{' '}
        <Link href="/contact" className="text-text-brand hover:underline">Report the broken link</Link>.
      </p>
    </div>
  );
}

/** Copy button for the error reference (never throws when the clipboard is blocked). */
function CopyReference({ value }: { value: string }) {
  const [done, setDone] = React.useState(false);
  return (
    <Button
      type="button"
      variant="secondary"
      size="m"
      leadingIcon={done ? <Check aria-hidden /> : <Copy aria-hidden />}
      onClick={() => {
        void (async () => {
          try {
            await navigator.clipboard.writeText(value);
            setDone(true);
            window.setTimeout(() => setDone(false), 2000);
          } catch {
            /* clipboard blocked — the reference stays selectable on screen */
          }
        })();
      }}
    >
      {done ? 'Copied' : 'Copy reference'}
    </Button>
  );
}

/**
 * PUB-25 — 500. Standalone (no shell): an error boundary must still render when the shell itself failed. Says what
 * happened, what is safe and the next step; the reference is the error digest the server logged.
 */
export function ServerErrorContent({
  reference,
  onRetry,
  standalone = true,
}: {
  reference?: string | null;
  onRetry?: () => void;
  standalone?: boolean;
}) {
  const [at] = React.useState(() => new Date());
  return (
    <main
      id="main"
      data-testid="server-error"
      className={cn(
        'mx-auto flex w-full max-w-[920px] flex-col gap-8 px-4 py-10 tablet:px-6',
        standalone && 'min-h-dvh justify-center',
      )}
    >
      {standalone && (
        <div className="flex items-center justify-between gap-3">
          <Logo height={32} />
          <DemoBadge size="s" />
        </div>
      )}
      <div className="flex flex-col gap-4">
        <p className="flex items-center gap-2 text-overline uppercase text-text-danger">
          <TriangleAlert aria-hidden className="size-4" /> Error 500 · Server error
        </p>
        <h1 className="text-h2 tablet:text-h1 text-text-primary">Something went wrong on our side</h1>
        <p className="max-w-[680px] text-body-m text-text-secondary">
          This page hit an unexpected error — it is not something you did. Try again in a moment. If it keeps happening,
          check the status page or contact support with the reference below.
        </p>
        <div className="flex flex-wrap gap-3">
          {onRetry && (
            <Button size="l" leadingIcon={<RefreshCw aria-hidden />} onClick={onRetry}>
              Try again
            </Button>
          )}
          <Button asChild size="l" variant="secondary">
            {/* A full page load on purpose: after a crash the router state may be broken (global-error has no router). */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/">Back to the lobby</a>
          </Button>
          <Button asChild size="l" variant="ghost">
            <a href="/status">Status page</a>
          </Button>
          <Button asChild size="l" variant="ghost">
            <a href="/contact">Contact support</a>
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border-subtle bg-surface-default p-4">
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="text-caption text-text-tertiary">Reference</p>
            <p className="break-all font-mono text-mono-s text-text-primary" data-testid="error-reference">
              {reference ?? 'Not available for this error'}
            </p>
            <p className="text-caption text-text-tertiary">{formatDateTimeUTC(at, { seconds: true })}</p>
          </div>
          {reference && <CopyReference value={reference} />}
        </div>
      </div>
      <section aria-label="What is safe" className="grid gap-3 tablet:grid-cols-3">
        {[
          ['Your funds are safe', 'An error while a page loads never changes your balance, entries or results — money moves only in server transactions that complete in one step or not at all.'],
          ['Global Pool keeps its schedule', 'Confirmed entries stay in the round. The close time and the draw do not depend on this page.'],
          ['Mid-game?', 'A bet is settled by the server from its committed seed. Check your bet history and verify it under Provably Fair.'],
        ].map(([t, b]) => (
          <div key={t} className="flex flex-col gap-1.5 rounded-lg border border-border-subtle bg-surface-default p-4">
            <h2 className="text-label-m text-text-primary">{t}</h2>
            <p className="text-body-s text-text-secondary">{b}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
