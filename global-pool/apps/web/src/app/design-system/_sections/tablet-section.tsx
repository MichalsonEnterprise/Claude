import { CircleCheck, TriangleAlert } from 'lucide-react';

import {
  IMPLEMENTATION,
  SHEET_INTRO,
  SHEET_TOPICS,
  SWITCH_POINTS,
  type SheetColumn,
} from '@/components/design-system/tablet-sheet';
import { StatusBadge } from '@/components/ui/badge';
import { DemoBadge } from '@/components/ui/demo-badge';
import {
  CellStack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';

import { DsSection } from './ds';

/**
 * MOB-12 Tablet (768) behaviour sheet (Figma 199:77678): navigation, grids, tables and modals at 1440 / 768 / 390, the three
 * switch points, a live pinned-column table inside a 704 px frame, and the honest implementation status of every rule.
 */

const COLS: { key: SheetColumn; label: string; tone: string }[] = [
  { key: 'desktop', label: 'Desktop 1440 (master)', tone: 'text-text-brand' },
  { key: 'tablet', label: 'Tablet 768', tone: 'text-text-info' },
  { key: 'mobile', label: 'Mobile 390', tone: 'text-text-gold' },
];

const ROWS = [
  ['WD-20931', '@nova.k', '1,500.00', 'Arbitrum', 'Under review', '27 Nov 2026, 18:44 UTC', 'Needs 2 approvals'],
  ['DP-77412', '@nova.k', '1,000.00', 'Arbitrum', 'Pending', '27 Nov 2026, 18:39 UTC', '7 of 12 confirmations'],
  ['DP-77380', '@nova.k', '2,500.00', 'BNB Chain', 'Confirmed', '27 Nov 2026, 09:12 UTC', 'Credited'],
  ['WD-20850', '@juno88', '300.00', 'Ethereum', 'Rejected', '25 Nov 2026, 14:03 UTC', 'Address flagged'],
  ['WD-20799', '@atlas_q', '75.50', 'Polygon', 'Confirmed', '24 Nov 2026, 10:30 UTC', 'Broadcast ✓'],
] as const;

const STATUS = { 'Under review': 'under_review', Pending: 'pending', Confirmed: 'confirmed', Rejected: 'rejected' } as const;

export function TabletSection() {
  return (
    <DsSection
      id="tablet"
      title="Tablet 768 behaviour sheet (MOB-12)"
      description={SHEET_INTRO}
    >
      <div className="flex items-center gap-2"><DemoBadge size="m" /><span className="text-body-s text-text-secondary">Example rows are DEMO values.</span></div>

      <div className="flex flex-col gap-6" data-testid="tablet-sheet">
        <div className="hidden gap-4 laptop:grid laptop:grid-cols-[180px_repeat(3,minmax(0,1fr))]" aria-hidden>
          <span className="text-overline uppercase text-text-tertiary">Pattern</span>
          {COLS.map((c) => <span key={c.key} className={cn('text-overline uppercase', c.tone)}>{c.label}</span>)}
        </div>
        {SHEET_TOPICS.map((t) => (
          <section key={t.n} aria-labelledby={`tablet-topic-${t.n}`} className="grid gap-4 laptop:grid-cols-[180px_repeat(3,minmax(0,1fr))]">
            <div className="flex flex-col gap-1">
              <span className="flex size-6 items-center justify-center rounded-full bg-status-info text-label-s text-text-on-primary">{t.n}</span>
              <h3 id={`tablet-topic-${t.n}`} className="text-h5">{t.title}</h3>
              <p className="text-body-s text-text-secondary">{t.summary}</p>
            </div>
            {COLS.map((c) => {
              const cell = t.cells[c.key];
              return (
                <article key={c.key} data-column={c.key} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border-subtle bg-surface-default p-4">
                  <p className={cn('text-overline uppercase laptop:hidden', c.tone)}>{c.label}</p>
                  <h4 className="text-label-l">{cell.title}</h4>
                  <p className="font-mono text-mono-s text-text-tertiary">{cell.caption}</p>
                  <ul className="flex flex-col gap-2">
                    {cell.notes.map((n) => (
                      <li key={n} className="flex gap-2 text-body-s text-text-secondary"><span aria-hidden className="text-text-tertiary">→</span><span>{n}</span></li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </section>
        ))}
      </div>

      <div className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-surface-default p-4" data-testid="switch-points">
        <p className="text-overline uppercase text-text-info">Switch points</p>
        <ul className="grid gap-3 laptop:grid-cols-3">
          {SWITCH_POINTS.map((s) => (
            <li key={s.range} className="rounded-lg bg-surface-raised p-3">
              <p className="text-label-l">{s.range}</p>
              <p className="text-caption text-text-secondary">{s.behaviour}</p>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-h5">Live: horizontal scroll with a pinned key column</h3>
        <p className="max-w-3xl text-body-s text-text-secondary">
          The real <code className="font-mono text-mono-s">TableContainer</code> inside a 704 px frame (the tablet container). Between 768 and 1279 the first column stays pinned with a
          border/strong edge (and a shadow once content has scrolled under it); a “more columns” chevron sits at the right edge while there is more to scroll;
          the scroller is a named, keyboard-focusable region.
        </p>
        <div className="max-w-[704px]" data-testid="pinned-demo-frame">
          <TableContainer data-testid="pinned-demo">
            <Table>
              <caption className="sr-only">Requests (DEMO)</caption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Request</TableHead>
                  <TableHead>User</TableHead>
                  <TableHead align="right">Amount (USDT)</TableHead>
                  <TableHead>Network</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Requested (UTC)</TableHead>
                  <TableHead>Note</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ROWS.map((r) => (
                  <TableRow key={r[0]}>
                    <TableCell><CellStack primary={<span className="font-mono text-mono-m">{r[0]}</span>} secondary="DEMO" /></TableCell>
                    <TableCell className="text-text-secondary">{r[1]}</TableCell>
                    <TableCell align="right">{r[2]}</TableCell>
                    <TableCell className="text-text-secondary">{r[3]}</TableCell>
                    <TableCell><StatusBadge status={STATUS[r[4]]} label={r[4]} /></TableCell>
                    <TableCell className="text-text-secondary">{r[5]}</TableCell>
                    <TableCell className="text-text-secondary">{r[6]}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <h3 className="text-h5">What the code does at 768</h3>
        <p className="max-w-3xl text-body-s text-text-secondary">
          Verified by the QA crawler at 768 for every route and role (tablet layout probe: clipped content, tables wider than their card, off-screen controls and the tablet
          navigation rules), the unit tests and the browser spec. Two rules deviate on purpose and are listed here.
        </p>
        <ul className="flex flex-col gap-3" data-testid="impl-list">
          {IMPLEMENTATION.map((r) => (
            <li key={r.rule} className="flex flex-col gap-1 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:flex-row tablet:gap-4">
              <span className="w-fit shrink-0 tablet:w-32">
                {r.status === 'implemented' ? (
                  <span className="inline-flex h-6 items-center gap-1 rounded-full bg-status-success-tint px-2.5 text-label-s text-text-success"><CircleCheck aria-hidden className="size-3.5" />Implemented</span>
                ) : (
                  <span className="inline-flex h-6 items-center gap-1 rounded-full bg-status-warning-tint px-2.5 text-label-s text-text-warning"><TriangleAlert aria-hidden className="size-3.5" />Deviation</span>
                )}
              </span>
              <div className="min-w-0">
                <p className="text-label-m">{r.rule}</p>
                <p className="font-mono text-mono-s text-text-tertiary">{r.where}</p>
                <p className="text-body-s text-text-secondary">{r.note}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </DsSection>
  );
}
