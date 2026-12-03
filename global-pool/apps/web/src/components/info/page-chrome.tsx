import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

import { AgeBadge } from '@/components/ui/badge';
import { DemoBadge } from '@/components/ui/demo-badge';
import { cn } from '@/lib/utils';

/**
 * Chrome shared by the public information pages (How it works, Networks, About, Security, FAQ, Contact, Status …):
 * breadcrumb, overline + title + intro hero, titled sections and small cards. Server-component safe (no hooks).
 * Tokens only; the layout follows the PUB frames (hero left, content cards on surface/default, 1200 px max).
 */
export function PublicPage({
  crumb,
  overline,
  title,
  intro,
  actions,
  aside,
  badges,
  children,
  className,
}: {
  crumb: string;
  overline?: string;
  title: string;
  intro?: React.ReactNode;
  actions?: React.ReactNode;
  /** Right column of the hero (≥ 1024): a live card, a stat strip … */
  aside?: React.ReactNode;
  badges?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mx-auto flex w-full max-w-[1200px] flex-col gap-10 pb-6', className)}>
      <header className="flex flex-col gap-4">
        <nav aria-label="Breadcrumb" className="text-caption text-text-tertiary">
          <ol className="flex flex-wrap items-center gap-1.5">
            <li>
              <Link href="/" className="rounded-xs hover:text-text-secondary">
                Lobby
              </Link>
            </li>
            <li aria-hidden>
              <ChevronRight className="size-3" />
            </li>
            <li aria-current="page" className="text-text-secondary">
              {crumb}
            </li>
          </ol>
        </nav>
        <div
          className={cn(
            'grid gap-6',
            aside && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] lg:items-start lg:gap-10',
          )}
        >
          <div className="flex min-w-0 flex-col gap-3">
            {overline && <p className="text-overline uppercase text-text-brand">{overline}</p>}
            <h1 className="text-h2 tablet:text-h1 text-text-primary">{title}</h1>
            {intro && (
              <div className="max-w-[720px] text-body-m text-text-secondary tablet:text-body-l">{intro}</div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <DemoBadge size="m" />
              <AgeBadge />
              {badges}
            </div>
            {actions && <div className="mt-1 flex flex-wrap items-center gap-3">{actions}</div>}
          </div>
          {aside}
        </div>
      </header>
      {children}
    </div>
  );
}

/** A titled block of a page: optional overline, h2, intro, content. */
export function PageSection({
  id,
  overline,
  title,
  intro,
  children,
  className,
}: {
  id?: string;
  overline?: string;
  title: string;
  intro?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section id={id} aria-labelledby={headingId} className={cn('flex scroll-mt-24 flex-col gap-5', className)}>
      <div className="flex max-w-[760px] flex-col gap-1.5">
        {overline && <p className="text-overline uppercase text-text-tertiary">{overline}</p>}
        <h2 id={headingId} className="text-h4 tablet:text-h3 text-text-primary">
          {title}
        </h2>
        {intro && <div className="text-body-m text-text-secondary">{intro}</div>}
      </div>
      {children}
    </section>
  );
}

/** Round icon tile used in card headers (surface/raised + brand icon). */
export function IconTile({
  children,
  tone = 'brand',
  className,
}: {
  children: React.ReactNode;
  tone?: 'brand' | 'gold' | 'info' | 'warning' | 'neutral';
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-md [&_svg]:size-5',
        tone === 'brand' && 'bg-brand-tint text-icon-brand',
        tone === 'gold' && 'bg-gold-tint text-icon-gold',
        tone === 'info' && 'bg-status-info-tint text-text-info',
        tone === 'warning' && 'bg-status-warning-tint text-text-warning',
        tone === 'neutral' && 'bg-surface-raised text-icon-muted',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A bordered fact card: icon + title + body (+ children). */
export function FactCard({
  icon,
  tone,
  title,
  children,
  className,
  as: Heading = 'h3',
}: {
  icon?: React.ReactNode;
  tone?: Parameters<typeof IconTile>[0]['tone'];
  title: string;
  children?: React.ReactNode;
  className?: string;
  as?: 'h2' | 'h3' | 'h4';
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-3 rounded-lg border border-border-subtle bg-surface-default p-5 shadow-inner-hairline',
        className,
      )}
    >
      {icon && <IconTile tone={tone}>{icon}</IconTile>}
      <Heading className="text-h5 text-text-primary">{title}</Heading>
      <div className="flex flex-col gap-2 text-body-s text-text-secondary">{children}</div>
    </div>
  );
}

/** Plain bullet list in the shared copy style (checkmarks / crosses are added by the caller via `marker`). */
export function BulletList({
  items,
  marker,
  className,
}: {
  items: React.ReactNode[];
  marker?: React.ReactNode;
  className?: string;
}) {
  return (
    <ul className={cn('flex flex-col gap-2 text-body-s text-text-secondary', className)}>
      {items.map((item, i) => (
        <li key={i} className="flex gap-2.5">
          {marker ? (
            <span aria-hidden className="mt-0.5 shrink-0 [&_svg]:size-4">
              {marker}
            </span>
          ) : (
            <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-text-tertiary" />
          )}
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** Honest "what is true in this build" strip shown on pages that describe product behaviour. */
export function BuildNote({
  children,
  className,
  ...rest
}: { children: React.ReactNode; className?: string } & Omit<React.ComponentProps<'p'>, 'children' | 'className'>) {
  return (
    <p
      {...rest}
      className={cn(
        'rounded-lg border border-dashed border-status-warning/50 bg-status-warning-tint px-4 py-3 text-body-s text-text-secondary',
        className,
      )}
    >
      <span className="text-label-s uppercase tracking-[0.06em] text-text-warning">DEMO build · </span>
      {children}
    </p>
  );
}

/**
 * Angled colour block used as a banner edge (BC.GAME-style hero): a solid brand wedge on the right of a hero card,
 * hidden on phones. Decorative only — never carries content (no orbit rings, glows or particles).
 */
export function AngledBlock({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-y-0 right-0 hidden w-[40%] bg-brand [clip-path:polygon(24%_0,100%_0,100%_100%,0_100%)] tablet:block',
        className,
      )}
    />
  );
}
