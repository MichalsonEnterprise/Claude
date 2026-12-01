import { formatDateUTC } from '@gp/shared/format';
import Link from 'next/link';
import type * as React from 'react';

import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { cn } from '@/lib/utils';

export interface InfoSection {
  id: string;
  title: string;
  body: React.ReactNode;
}

export interface InfoLink {
  label: string;
  href: string;
}

/**
 * Plain information page inside the casino shell (legal documents, support, promotions, "not built yet").
 * Server-component safe. Every page carries the DEMO marker: this build is testnet-only and real money is disabled.
 *
 * Legal documents (PUB-16 / 17 / 19 / 20) pass `updated`, `contents` (a numbered table of contents that links to each
 * section) and `documents` (the list of sibling documents with the current one marked).
 */
export function InfoPage({
  crumb,
  title,
  intro,
  sections = [],
  related = [],
  updated,
  contents = false,
  documents,
  children,
}: {
  crumb: { label: string; href?: string };
  title: string;
  intro: React.ReactNode;
  sections?: InfoSection[];
  related?: InfoLink[];
  /** ISO date the document was last reviewed. */
  updated?: string;
  /** Show a "Contents" list when there are several sections. */
  contents?: boolean;
  /** Sibling documents (the active one has `current`). */
  documents?: (InfoLink & { current?: boolean })[];
  children?: React.ReactNode;
}) {
  const showContents = contents && sections.length > 3;
  return (
    <article className="mx-auto flex w-full max-w-[880px] flex-col gap-6 pb-6">
      <nav aria-label="Breadcrumb" className="text-caption text-text-tertiary">
        <ol className="flex flex-wrap items-center gap-1.5">
          <li>
            <Link href="/" className="hover:text-text-secondary">
              Lobby
            </Link>
          </li>
          <li aria-hidden>/</li>
          {crumb.href ? (
            <>
              <li>
                <Link href={crumb.href} className="hover:text-text-secondary">
                  {crumb.label}
                </Link>
              </li>
              <li aria-hidden>/</li>
              <li aria-current="page" className="text-text-secondary">
                {title}
              </li>
            </>
          ) : (
            <li aria-current="page" className="text-text-secondary">
              {crumb.label}
            </li>
          )}
        </ol>
      </nav>
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-h2 text-text-primary">{title}</h1>
          <DemoBadge size="m" />
        </div>
        {updated && (
          <p className="text-caption text-text-tertiary">
            Last updated <time dateTime={updated}>{formatDateUTC(updated)}</time>
          </p>
        )}
        <div className="text-body-m text-text-secondary">{intro}</div>
      </header>
      {documents && documents.length > 0 && (
        <nav aria-label="Legal documents" className="-mx-4 overflow-x-auto px-4 tablet:mx-0 tablet:px-0">
          <ul className="flex gap-2 tablet:flex-wrap">
            {documents.map((d) => (
              <li key={d.href} className="shrink-0">
                <Link
                  href={d.href}
                  aria-current={d.current ? 'page' : undefined}
                  className={cn(
                    'inline-flex min-h-11 items-center rounded-full border px-4 text-label-m whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus',
                    d.current
                      ? 'border-brand bg-brand-tint text-text-brand'
                      : 'border-border-default text-text-secondary hover:border-border-strong hover:text-text-primary',
                  )}
                >
                  {d.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {showContents && (
        <Card variant="sunken" padding="m" className="gap-2" data-testid="contents">
          <h2 className="text-label-m text-text-primary">Contents</h2>
          <ol className="grid gap-x-6 gap-y-1 text-body-s tablet:grid-cols-2">
            {sections.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="inline-flex min-h-8 items-center text-text-secondary hover:text-text-brand">
                  {s.title}
                </a>
              </li>
            ))}
          </ol>
        </Card>
      )}
      {children}
      {sections.length > 0 && (
        <Card padding="l" className="gap-6">
          {sections.map((s) => (
            <section
              key={s.id}
              id={s.id}
              aria-labelledby={`${s.id}-title`}
              className="flex scroll-mt-24 flex-col gap-2"
            >
              <h2 id={`${s.id}-title`} className="text-h5 text-text-primary">
                {s.title}
              </h2>
              <div className="flex flex-col gap-2 text-body-s text-text-secondary [&_li]:ml-4 [&_li]:list-disc [&_strong]:text-text-primary">
                {s.body}
              </div>
            </section>
          ))}
        </Card>
      )}
      {related.length > 0 && (
        <nav aria-label="Related pages" className="flex flex-wrap gap-x-5 gap-y-2 text-label-m">
          {related.map((l) => (
            <Link key={l.href} href={l.href} className="text-text-brand hover:underline">
              {l.label}
            </Link>
          ))}
        </nav>
      )}
    </article>
  );
}

/**
 * Honest "not in this build yet" state for planned routes linked from the navigation. (No page uses it any more:
 * About, Security, Status and Official channels are real pages — kept for the next planned route.)
 */
export function ComingSoonPage({
  title,
  description,
  alternatives,
}: {
  title: string;
  description: string;
  alternatives: InfoLink[];
}) {
  return (
    <InfoPage
      crumb={{ label: title }}
      title={title}
      intro={
        <p>
          {description} This page is not part of this DEMO build yet — nothing here is hidden from
          you, and nothing is pending on your account.
        </p>
      }
    >
      <Card padding="l" className="gap-3">
        <h2 className="text-h5">Meanwhile</h2>
        <ul className={cn('flex flex-col gap-2 text-body-s')}>
          {alternatives.map((a) => (
            <li key={a.href}>
              <Link href={a.href} className="text-text-brand hover:underline">
                {a.label}
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </InfoPage>
  );
}
