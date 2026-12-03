'use client';

import { ChevronDown, ChevronRight, LifeBuoy, SearchX } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';

import { useWithdrawalsState } from '@/components/compliance/withdrawals-state';
import { AgeBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { SearchInput } from '@/components/ui/search-input';
import { cn } from '@/lib/utils';

import { FACTS } from './facts';
import { PageSection, PublicPage } from './page-chrome';
import { FAQ_CATEGORIES, FAQ_ITEMS, answerFor, type FaqItem } from './faq-data';
import { countByCategory, highlight, searchFaq, type FaqHit } from './faq-search';

/** Text with the matched words in mint semi-bold. */
export function Highlighted({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlight(text, query).map((s, i) =>
        s.match ? (
          <mark key={i} className="rounded-xs bg-brand-tint px-0.5 font-semibold text-text-brand">
            {s.text}
          </mark>
        ) : (
          <React.Fragment key={i}>{s.text}</React.Fragment>
        ),
      )}
    </>
  );
}

function FaqRow({
  item,
  query,
  open,
  onToggle,
  withdrawals,
}: {
  item: FaqItem;
  query: string;
  open: boolean;
  onToggle: () => void;
  withdrawals: ReturnType<typeof useWithdrawalsState>;
}) {
  const panelId = `faq-panel-${item.id}`;
  return (
    <div
      id={`faq-${item.id}`}
      data-faq={item.id}
      className={cn(
        'scroll-mt-24 rounded-lg border bg-surface-default transition-colors',
        open ? 'border-border-strong' : 'border-border-subtle',
      )}
    >
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="flex min-h-14 w-full items-center justify-between gap-4 rounded-lg px-4 py-3 text-left text-label-l text-text-primary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus tablet:px-5"
        >
          <span className="min-w-0">
            <Highlighted text={item.q} query={query} />
          </span>
          <ChevronDown
            aria-hidden
            className={cn('size-5 shrink-0 text-icon-muted transition-transform motion-reduce:transition-none', open && 'rotate-180')}
          />
        </button>
      </h3>
      <div id={panelId} role="region" aria-labelledby={`faq-${item.id}`} hidden={!open} className="px-4 pb-4 tablet:px-5">
        <div className="flex flex-col gap-3 text-body-s text-text-secondary">
          <p>
            <Highlighted text={answerFor(item, withdrawals)} query={query} />
          </p>
          {item.example && (
            <p className="rounded-md border border-border-subtle bg-bg-secondary px-3 py-2 text-text-primary">
              {item.example}
            </p>
          )}
          {item.links && (
            <p className="flex flex-wrap gap-x-4 gap-y-1">
              {item.links.map((l) => (
                <Link key={l.href} href={l.href} className="text-label-m text-text-brand hover:underline">
                  {l.label}
                </Link>
              ))}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

const SUGGESTIONS = ['fee', 'withdraw', 'VRF', 'DEMO credits', 'limits'];
const POPULAR = ['platform fee', 'withdrawal', 'verify a draw', 'KYC limits'];

function HelpCard() {
  return (
    <Card padding="l" className="gap-3" data-testid="faq-help">
      <div className="flex items-center gap-3">
        <span aria-hidden className="flex size-10 items-center justify-center rounded-md bg-brand-tint text-icon-brand">
          <LifeBuoy className="size-5" />
        </span>
        <h2 className="text-h5 text-text-primary">Still need help?</h2>
      </div>
      <p className="text-body-s text-text-secondary">
        Send a message from the contact form. DEMO build: nobody reads that inbox, so for anything about your own account
        use the pages that show its live status — every deposit, withdrawal and entry has a reference and a tracker.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button asChild>
          <Link href="/contact">Contact us</Link>
        </Button>
        <Button variant="secondary" asChild>
          <Link href="/support">Support pages</Link>
        </Button>
      </div>
    </Card>
  );
}

/** PUB-14: searchable FAQ with category pills, highlighted matches, result counts and an honest empty state. */
export function FaqPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const withdrawals = useWithdrawalsState();
  const [query, setQuery] = React.useState(params.get('q') ?? '');
  const [category, setCategory] = React.useState<string>(params.get('cat') ?? 'all');
  const [openIds, setOpenIds] = React.useState<ReadonlySet<string>>(() => new Set());

  // Deep link (#faq-<id>) opens that answer.
  React.useEffect(() => {
    const id = window.location.hash.replace(/^#faq-/, '');
    if (id && FAQ_ITEMS.some((i) => i.id === id)) {
      setOpenIds((s) => new Set(s).add(id));
      window.setTimeout(() => document.getElementById(`faq-${id}`)?.scrollIntoView({ block: 'start' }), 50);
    }
  }, []);

  // Keep ?q= / ?cat= in the URL (shareable search); replace, never push.
  React.useEffect(() => {
    const next = new URLSearchParams();
    if (query.trim()) next.set('q', query.trim());
    if (category !== 'all') next.set('cat', category);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [query, category, pathname, router]);

  const all = React.useMemo(() => searchFaq(FAQ_ITEMS, query, withdrawals), [query, withdrawals]);
  const counts = React.useMemo(() => countByCategory(all), [all]);
  const searching = query.trim().length > 0;
  const shown: FaqHit[] = category === 'all' ? all : all.filter((h) => h.item.category === category);
  const toggle = (id: string) =>
    setOpenIds((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <PublicPage
      crumb="FAQ"
      overline="Help centre · FAQ"
      title="How can we help?"
      intro={
        <p>
          Straight answers on fees, deposits and withdrawals, the Global Pool draw, games, fairness, verification
          and where GLOBAL POOL is available. {FAQ_ITEMS.length} answers in {FAQ_CATEGORIES.length} categories —
          every one is checked against how this DEMO build really works.
        </p>
      }
      actions={
        <div className="flex w-full max-w-[560px] flex-col gap-3">
          <SearchInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onClear={() => setQuery('')}
            placeholder="Search questions, e.g. “withdrawal fee”"
            aria-label="Search the FAQ"
            size="m"
          />
          <div className="flex flex-wrap items-center gap-2" aria-label="Popular searches" role="group">
            <span className="text-caption text-text-tertiary">Popular:</span>
            {POPULAR.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setCategory('all');
                  setQuery(p);
                }}
                className="inline-flex min-h-11 items-center rounded-full border border-border-default px-4 text-label-m text-text-secondary hover:border-border-strong hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      }
      aside={<HelpCard />}
    >
      <div className="flex flex-col gap-4">
        <div role="group" aria-label="Categories" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 tablet:mx-0 tablet:flex-wrap tablet:overflow-visible tablet:px-0">
          {[{ id: 'all', label: 'All' }, ...FAQ_CATEGORIES].map((c) => {
            const n = c.id === 'all' ? all.length : (counts[c.id] ?? 0);
            const active = category === c.id;
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(c.id)}
                className={cn(
                  'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-label-m whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus',
                  active
                    ? 'border-brand bg-brand-tint text-text-brand'
                    : 'border-border-default text-text-secondary hover:border-border-strong hover:text-text-primary',
                )}
              >
                {c.label}
                {searching && <span className="text-caption text-text-tertiary">· {n}</span>}
              </button>
            );
          })}
        </div>
        {searching && shown.length > 0 && (
          <p role="status" className="text-body-s text-text-primary">
            {shown.length} {shown.length === 1 ? 'answer matches' : 'answers match'} “{query.trim()}”
            <button type="button" onClick={() => setQuery('')} className="ml-3 text-label-m text-text-brand hover:underline">
              Clear
            </button>
          </p>
        )}
      </div>

      {shown.length === 0 ? (
        <Card padding="none" data-testid="faq-empty">
          <EmptyState
            type="no-results"
            icon={<SearchX aria-hidden />}
            title={searching ? `No answers for “${query.trim()}”` : 'No answers in this category'}
            description="Check the spelling or try a shorter word. Promotions and bonuses are listed with their full terms on the Promotions page."
            actions={
              <>
                <div className="flex flex-wrap justify-center gap-2" aria-label="Suggestions">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setCategory('all');
                        setQuery(s);
                      }}
                      className="inline-flex min-h-11 items-center rounded-full border border-border-default px-4 text-label-m text-text-secondary hover:border-border-strong hover:text-text-primary"
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <Button variant="secondary" onClick={() => { setQuery(''); setCategory('all'); }}>
                  Browse all {FAQ_ITEMS.length} questions
                </Button>
                <Button variant="ghost" asChild>
                  <Link href="/contact">Contact support</Link>
                </Button>
              </>
            }
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-8">
          {FAQ_CATEGORIES.filter((c) => shown.some((h) => h.item.category === c.id)).map((c) => (
            <PageSection key={c.id} id={`cat-${c.id}`} title={c.label} className="gap-3">
              <div className="flex flex-col gap-3">
                {shown
                  .filter((h) => h.item.category === c.id)
                  .map((h) => (
                    <FaqRow
                      key={h.item.id}
                      item={h.item}
                      query={query}
                      open={searching ? true : openIds.has(h.item.id)}
                      onToggle={() => toggle(h.item.id)}
                      withdrawals={withdrawals}
                    />
                  ))}
              </div>
            </PageSection>
          ))}
        </div>
      )}

      <div className="grid gap-4 laptop:grid-cols-2">
        <Card padding="l" className="gap-3">
          <h2 className="text-h5 text-text-primary">Quick links</h2>
          <ul className="flex flex-col divide-y divide-border-subtle">
            {[
              ['Fee schedule', '/legal/fees'],
              ['Supported networks', '/networks'],
              ['Provably Fair verifier', '/provably-fair'],
              ['Restricted countries', '/legal/restricted-countries'],
            ].map(([label, href]) => (
              <li key={href}>
                <Link href={href!} className="flex min-h-11 items-center justify-between gap-3 py-2 text-body-s text-text-primary hover:text-text-brand">
                  {label}
                  <ChevronRight aria-hidden className="size-4 text-icon-muted" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card padding="l" className="gap-3">
          <h2 className="flex items-center gap-3 text-h5 text-text-primary">
            <AgeBadge /> Keep it fun
          </h2>
          <p className="text-body-s text-text-secondary">
            Set deposit, participation, loss or time limits any time. Lowering a limit applies instantly; raising one
            waits {FACTS.rgIncreaseCooldownHours} hours.
          </p>
          <Link href="/responsible-gaming" className="text-label-m text-text-brand hover:underline">
            Responsible gaming
          </Link>
        </Card>
      </div>
    </PublicPage>
  );
}
