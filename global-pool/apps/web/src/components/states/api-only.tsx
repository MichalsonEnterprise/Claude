'use client';

import { CloudOff, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { useAuth } from '@/lib/auth';
import { DATA_SOURCE } from '@/lib/data/source';
import { cn } from '@/lib/utils';

/**
 * "Needs the API" state of the DEFAULT build (verify2 runner#2).
 *
 * `NEXT_PUBLIC_DATA_SOURCE` unset = `mock`: the build that runs without the NestJS API (a plain web preview). Every wave-2
 * page (promotions, VIP, referrals, community boards, status …) shows LIVE DEMO data that only the API has. Before this
 * wrapper those pages fired requests at `localhost:4000`, logged failed requests and showed "You seem to be offline" —
 * which is the wrong diagnosis. Now a mock build renders ONE honest, designed state instead and never mounts the page, so
 * it never sends a request. With the API (`NEXT_PUBLIC_DATA_SOURCE=api`) the wrapper renders its children unchanged.
 *
 * Use it in a page shell (`app/(app)/…/page.tsx`) around a page that is entirely live, or around the live panel of a page
 * that is mostly static (`variant="panel"`: the static content stays, only the panel is replaced).
 */

/** Whether this build talks to the API (inlined at build time, so it is the same on the server and the client). */
export function useApiAvailable(): boolean {
  return DATA_SOURCE === 'api';
}

/**
 * The hosted DEMO environment and its API documentation, exactly as docs/DEPLOY.md publishes them (the Vercel web app
 * wired to the Railway API, `GET /docs` = Swagger). Not invented: change them here and in DEPLOY.md together.
 */
export const HOSTED_DEMO_URL = 'https://global-pool.vercel.app';
export const HOSTED_API_DOCS_URL = 'https://api-production-bf1f910a.up.railway.app/docs';

/** The honest lines of the state (exported so tests and docs quote the same words). */
export const NEEDS_API_PAGE_TEXT =
  'This page shows live DEMO data from the GLOBAL POOL API. This preview build runs without it, so there is nothing to show here.';
export const NEEDS_API_PANEL_TEXT =
  'This panel shows live DEMO data from the GLOBAL POOL API. This preview build runs without it, so there is nothing to show here.';

/** Pages that work without the API (all of them exist; they are static or use the typed DEMO fixtures). */
export const PREVIEW_PAGES = [
  { label: 'Lobby', href: '/' },
  { label: 'Games', href: '/games' },
  { label: 'How it works', href: '/how-it-works' },
  { label: 'Provably fair', href: '/provably-fair' },
  { label: 'Responsible gaming', href: '/responsible-gaming' },
] as const;

/** True when this page is itself served from the hosted DEMO origin (then "open the hosted DEMO" would only loop). */
function useOnHostedOrigin(): boolean {
  return React.useSyncExternalStore(
    () => () => undefined,
    () => window.location.origin === new URL(HOSTED_DEMO_URL).origin,
    () => false,
  );
}

export interface NeedsApiStateProps {
  /** `page` replaces a whole page (own H1); `panel` replaces one live panel of a page that keeps its static content. */
  variant?: 'page' | 'panel';
  /** Page title (H1 of the `page` variant). */
  title?: string;
  /** What is missing, in a few words ("the weekly tournament"). Used for the panel heading. */
  what?: string;
  className?: string;
}

/** The designed state itself (presentational, no data, no request). */
export function NeedsApiState({
  variant = 'page',
  title = 'Live DEMO data',
  what,
  className,
}: NeedsApiStateProps) {
  const hosted = useOnHostedOrigin();
  const headingId = React.useId();
  const page = variant === 'page';
  return (
    <section
      aria-labelledby={headingId}
      data-testid="needs-api"
      data-variant={variant}
      className={cn('mx-auto flex w-full flex-col gap-6', page && 'max-w-[880px] pb-8', className)}
    >
      {page && (
        <header className="flex flex-wrap items-center gap-3">
          <h1 className="text-h2 text-text-primary">{title}</h1>
          <DemoBadge size="m" />
        </header>
      )}
      <Card padding="l" className="gap-5 tablet:flex-row tablet:items-start">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-surface-raised text-icon-muted [&_svg]:size-6">
          <CloudOff aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            {page ? (
              <h2 id={headingId} className="text-h5 text-text-primary">
                This page needs the GLOBAL POOL API
              </h2>
            ) : (
              <h2 id={headingId} className="text-h5 text-text-primary">
                {what ? `${capitalise(what)} needs` : 'This panel needs'} the GLOBAL POOL API
              </h2>
            )}
            <p className="text-body-s text-text-secondary">
              {page ? NEEDS_API_PAGE_TEXT : NEEDS_API_PANEL_TEXT}
            </p>
            <p className="text-body-s text-text-secondary">
              Nothing is wrong with your account: no request was sent, and no balance, entry or
              reward is affected. Everything shown on the full DEMO environment is DEMO data on test
              funds.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {!hosted && (
              <Button asChild size="m" trailingIcon={<ExternalLink aria-hidden />}>
                <a href={HOSTED_DEMO_URL} target="_blank" rel="noreferrer">
                  Open the full DEMO environment
                </a>
              </Button>
            )}
            <Button
              asChild
              variant="secondary"
              size="m"
              trailingIcon={<ExternalLink aria-hidden />}
            >
              <a href={HOSTED_API_DOCS_URL} target="_blank" rel="noreferrer">
                API documentation
              </a>
            </Button>
          </div>
          <nav
            aria-label="Pages that work in this preview"
            className="text-caption text-text-tertiary"
          >
            Works in this preview:{' '}
            {PREVIEW_PAGES.map((p, i) => (
              <React.Fragment key={p.href}>
                {i > 0 && ' · '}
                <Link
                  href={p.href}
                  className="inline-flex min-h-11 items-center px-1 text-text-brand hover:underline tablet:min-h-6"
                >
                  {p.label}
                </Link>
              </React.Fragment>
            ))}
          </nav>
        </div>
      </Card>
    </section>
  );
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface ApiOnlyProps extends Omit<NeedsApiStateProps, 'className'> {
  children: React.ReactNode;
  /**
   * `blocked` (default): in a mock build nobody sees the children.
   * `static`: a page with a public, static guest view (the published promotion / VIP / affiliate terms): guests keep
   * it — its live hooks are disabled without the API, so it sends nothing — and only a signed-in member (whose own
   * data lives in the API) gets the state.
   */
  guests?: 'blocked' | 'static';
  /** Override the build's data source (tests, design-system previews). */
  available?: boolean;
  className?: string;
}

/**
 * Renders `children` when the build talks to the API; otherwise the honest "needs the API" state and NOTHING of the
 * children is mounted, so no query of theirs can fire.
 */
export function ApiOnly({
  children,
  guests = 'blocked',
  available,
  variant = 'page',
  title,
  what,
  className,
}: ApiOnlyProps) {
  const api = useApiAvailable();
  const auth = useAuth();
  const live = available ?? api;
  if (live) return <>{children}</>;
  // A mock-build guest of a page with a static guest view keeps that view; the sign-in state decides, never the data.
  if (guests === 'static' && auth.status !== 'member') return <>{children}</>;
  return <NeedsApiState variant={variant} title={title} what={what} className={className} />;
}
