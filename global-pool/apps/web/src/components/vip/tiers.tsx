'use client';

import {
  VIP_LEVELS,
  VIP_SAME_FOR_EVERYONE,
  VIP_TIERS,
  tierDef,
  tierRewardRange,
  type VipTierDef,
  type VipTierKey,
} from '@gp/shared/vip';
import { CheckCircle2, ChevronLeft, ChevronRight, Crown, Info, Minus, Scale, ShieldCheck } from 'lucide-react';
import * as React from 'react';

import { IconButton } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DemoBadge } from '@/components/ui/demo-badge';
import { TableContainer } from '@/components/ui/table';
import { cn } from '@/lib/utils';

import { TIER_STYLE, fmt, fmtPts, ratePer1000, tierBenefits } from './format';
import { TierPill } from './parts';

/** One tier of the published table (Card/VIP Tier) — benefits come from the config, never from copy that could drift. */
export function TierCard({
  tier,
  current = false,
  label,
  className,
}: {
  tier: VipTierKey;
  /** The signed-in player's own tier. */
  current?: boolean;
  /** Replaces the "Your tier" tag (e.g. "Example"). */
  label?: string;
  className?: string;
}) {
  const def = tierDef(tier);
  const style = TIER_STYLE[tier];
  return (
    <article
      data-testid={`tier-card-${tier}`}
      data-current={current ? 'true' : undefined}
      aria-label={`${def.name} tier`}
      className={cn(
        'relative flex min-w-0 flex-col gap-4 overflow-hidden rounded-xl border bg-surface-default p-5',
        current ? 'border-border-gold' : 'border-border-subtle',
        className,
      )}
    >
      <span aria-hidden className={cn('absolute inset-x-0 top-0 h-1', style.bar)} />
      <div className="flex items-start justify-between gap-2">
        <span className="flex size-11 items-center justify-center rounded-lg bg-surface-raised text-icon-default [&_svg]:size-5">
          <Crown aria-hidden className={style.text} />
        </span>
        <DemoBadge size="s" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <TierPill tier={tier} size="m" />
        {(current || label) && (
          <span className="inline-flex h-6 items-center gap-1 rounded-full border border-border-success bg-status-success-tint px-2 text-[11px] font-semibold text-text-success">
            <CheckCircle2 aria-hidden className="size-3" />
            {label ?? 'Your tier'}
          </span>
        )}
      </div>
      <div className="flex flex-col gap-0.5">
        <p className="text-caption text-text-tertiary">{def.minPoints === 0 ? 'Starting tier' : 'Unlocks at'}</p>
        <p className="text-h4 tabular-nums">{fmtPts(def.minPoints)} pts</p>
        <p className="text-caption text-text-tertiary">
          Levels {def.levels[0]}–{def.levels[1]}
        </p>
      </div>
      <div className="flex flex-col gap-2 border-t border-border-subtle pt-3">
        <p className="text-overline uppercase text-text-tertiary">Benefits</p>
        <ul className="flex flex-col gap-2">
          {tierBenefits(tier).map((b) => (
            <li key={b} className="flex items-start gap-2 text-body-s text-text-primary">
              <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-status-success" />
              {b}
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-auto flex items-start gap-2 text-caption text-text-tertiary">
        <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        VIP status never changes odds or outcomes.
      </p>
    </article>
  );
}

/** "Points ladder — where each tier starts" (PUB-10). */
export function PointsLadderCard({ className }: { className?: string }) {
  return (
    <Card variant="default" padding="m" className={cn('gap-3', className)} data-testid="points-ladder">
      <h3 className="text-h4">Points ladder</h3>
      <p className="text-body-s text-text-secondary">Where each tier starts</p>
      <ul className="flex flex-col gap-3">
        {[...VIP_TIERS].reverse().map((t) => (
          <li key={t.tier} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-body-s">
              <span aria-hidden className={cn('size-2.5 rounded-full', TIER_STYLE[t.tier].bar)} />
              {t.name}
            </span>
            <span className="text-body-s tabular-nums text-text-secondary">{fmtPts(t.minPoints)} pts</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Every level grouped by tier — level, name, status points and the level-up reward. */
export function LevelsGrid({ currentLevel }: { currentLevel?: number }) {
  return (
    <div className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-3" data-testid="levels-grid">
      {VIP_TIERS.map((t) => (
        <Card key={t.tier} variant="default" padding="m" className="gap-3">
          <div className="flex items-center justify-between gap-2">
            <TierPill tier={t.tier} />
            <span className="text-caption text-text-tertiary">
              Levels {t.levels[0]}–{t.levels[1]}
            </span>
          </div>
          <table className="w-full border-collapse text-body-s">
            <caption className="sr-only">{t.name} levels</caption>
            <thead>
              <tr className="text-overline uppercase text-text-tertiary">
                <th scope="col" className="pb-1.5 text-left font-semibold">
                  Level
                </th>
                <th scope="col" className="pb-1.5 text-right font-semibold">
                  Points
                </th>
                <th scope="col" className="pb-1.5 text-right font-semibold">
                  Reward
                </th>
              </tr>
            </thead>
            <tbody>
              {VIP_LEVELS.filter((l) => l.tier === t.tier).map((l) => (
                <tr
                  key={l.level}
                  data-testid={`level-row-${l.level}`}
                  aria-current={l.level === currentLevel ? 'true' : undefined}
                  className={cn('border-t border-border-subtle', l.level === currentLevel && 'bg-surface-selected')}
                >
                  <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                    <span className="text-text-primary">{l.label}</span>
                    <span className="ml-1 text-caption text-text-tertiary">L{l.level}</span>
                  </th>
                  <td className="py-1.5 text-right tabular-nums text-text-secondary">{fmtPts(l.minPoints)}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{l.reward ? fmt(l.reward) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
    </div>
  );
}

// ── comparison table ──────────────────────────────────────────────────────────────────────────────

interface Row {
  key: string;
  label: string;
  value: (t: VipTierDef) => React.ReactNode;
  /** Numbers read in tabular figures. */
  numeric?: boolean;
}

const dash = <span className="text-text-disabled">—</span>;

const ROWS: Row[] = [
  { key: 'levels', label: 'Levels', value: (t) => `${t.levels[0]}–${t.levels[1]}`, numeric: true },
  { key: 'points', label: 'Status points needed', value: (t) => `${fmtPts(t.minPoints)} pts`, numeric: true },
  {
    key: 'levelup',
    label: 'Level-up reward per level (DEMO credits)',
    value: (t) => {
      const r = tierRewardRange(t.tier);
      return r ? `${r.min}–${r.max}` : dash;
    },
    numeric: true,
  },
  {
    key: 'weekly',
    label: 'Weekly reward (DEMO credits)',
    value: (t) =>
      t.weeklyPer1000 ? (
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2 aria-hidden className="size-4 text-status-success" />
          {ratePer1000(t.weeklyPer1000)}
        </span>
      ) : (
        <span className="inline-flex items-center gap-1.5 text-text-disabled">
          <Minus aria-hidden className="size-4" />
          Not included
        </span>
      ),
  },
  {
    key: 'monthly',
    label: 'Monthly reward (DEMO credits)',
    value: (t) =>
      t.monthlyPer1000 ? (
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2 aria-hidden className="size-4 text-status-success" />
          {ratePer1000(t.monthlyPer1000)}
        </span>
      ) : (
        <span className="inline-flex items-center gap-1.5 text-text-disabled">
          <Minus aria-hidden className="size-4" />
          Not included
        </span>
      ),
  },
];

/**
 * Benefits side by side — tiers as columns ≥ 768 (horizontal scroll when tight); on phones one tier at a time with a
 * picker. The "same for every tier" block states what no tier can change. `current` highlights the player's own tier.
 */
export function ComparisonTable({ current }: { current?: VipTierKey }) {
  const [picked, setPicked] = React.useState<VipTierKey>(current ?? 'gold');
  return (
    <div className="flex flex-col gap-4" data-testid="comparison">
      {/* ≥ 768: the full table */}
      <TableContainer className="hidden rounded-xl bg-bg-secondary [--pin-bg:var(--color-bg-secondary)] tablet:block">
        <table className="w-full min-w-[820px] border-collapse text-body-s" data-testid="comparison-table">
          <caption className="sr-only">Benefits of the five VIP tiers, side by side</caption>
          <thead>
            <tr className="bg-surface-default">
              <th scope="col" className="w-[24%] px-5 py-4 text-left text-overline uppercase text-text-tertiary">
                Benefit
              </th>
              {VIP_TIERS.map((t) => (
                <th
                  key={t.tier}
                  scope="col"
                  className={cn('px-4 py-4 text-left font-normal', t.tier === current && 'bg-surface-selected')}
                >
                  <span className="flex flex-col gap-1">
                    <span className="flex items-center gap-1.5">
                      <TierPill tier={t.tier} />
                      {t.tier === current && <span className="text-caption text-text-success">Your tier</span>}
                    </span>
                    <span className="text-caption text-text-tertiary tabular-nums">{fmtPts(t.minPoints)} pts</span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.key} className="border-t border-border-subtle" data-testid={`cmp-${r.key}`}>
                <th scope="row" className="px-5 py-3.5 text-left text-body-s-strong text-text-primary">
                  {r.label}
                </th>
                {VIP_TIERS.map((t) => (
                  <td
                    key={t.tier}
                    className={cn(
                      'px-4 py-3.5 text-text-primary',
                      r.numeric && 'tabular-nums',
                      t.tier === current && 'bg-surface-selected',
                    )}
                  >
                    {r.value(t)}
                  </td>
                ))}
              </tr>
            ))}
            <tr className="border-t border-border-subtle bg-brand-tint-subtle">
              <th scope="colgroup" colSpan={6} className="px-5 py-2.5 text-left">
                <span className="flex items-center gap-2 text-overline uppercase text-text-brand">
                  <ShieldCheck aria-hidden className="size-4 text-icon-brand" />
                  Same for every tier
                </span>
              </th>
            </tr>
            {VIP_SAME_FOR_EVERYONE.map((s) => (
              <tr key={s.key} className="border-t border-border-subtle" data-testid={`same-${s.key}`}>
                <th scope="row" className="px-5 py-3.5 text-left text-body-s-strong text-text-primary">
                  {s.label}
                </th>
                <td colSpan={5} className="px-4 py-3.5 text-text-secondary">
                  <span className="flex items-start gap-2">
                    <Scale aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
                    {s.detail}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableContainer>

      {/* < 768: one tier at a time */}
      <div className="flex flex-col gap-3 tablet:hidden" data-testid="comparison-mobile">
        <div role="group" aria-label="Choose a tier" className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {VIP_TIERS.map((t) => (
            <button
              key={t.tier}
              type="button"
              aria-pressed={picked === t.tier}
              data-testid={`pick-${t.tier}`}
              onClick={() => setPicked(t.tier)}
              className={cn(
                'inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-label-m',
                picked === t.tier
                  ? 'border-border-brand bg-brand-tint text-text-brand'
                  : 'border-border-subtle bg-surface-default text-text-secondary',
              )}
            >
              {t.name}
              {t.tier === current && <span className="ml-1.5 text-caption">· yours</span>}
            </button>
          ))}
        </div>
        <Card variant="default" padding="none" className="overflow-hidden">
          <dl>
            {ROWS.map((r) => (
              <div key={r.key} className="flex items-start justify-between gap-4 border-b border-border-subtle px-4 py-3 last:border-0">
                <dt className="text-caption text-text-secondary">{r.label}</dt>
                <dd className={cn('text-right text-body-s text-text-primary', r.numeric && 'tabular-nums')}>
                  {r.value(tierDef(picked))}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card variant="sunken" padding="s" className="gap-2 border-border-brand bg-brand-tint-subtle">
          <p className="flex items-center gap-2 text-h5">
            <ShieldCheck aria-hidden className="size-4 text-icon-brand" />
            Same for every tier
          </p>
          <ul className="flex flex-col gap-1.5">
            {VIP_SAME_FOR_EVERYONE.map((s) => (
              <li key={s.key} className="flex items-start gap-2 text-body-s text-text-primary">
                <Scale aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
                {s.label}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

/** True when the visitor asked the OS / browser for reduced motion (programmatic scrolls must then jump, not glide). */
export function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  } catch {
    return false;
  }
}

/** A horizontally scrolling track of the five tier cards with arrow buttons (USR-V4 carousel). */
export function TierCarousel({ current }: { current?: VipTierKey }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const scroll = (dir: 1 | -1) => {
    const el = ref.current;
    el?.scrollBy?.({
      left: dir * Math.max(300, Math.round(el.clientWidth * 0.8)),
      // An explicit behavior overrides the global reduced-motion CSS (which only resets CSS scroll-behavior), so ask.
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };
  return (
    <section aria-label="All five tiers" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-h4">All five tiers</h2>
        <div className="hidden items-center gap-2 tablet:flex">
          <IconButton className="max-tablet:min-h-11 max-tablet:min-w-11" label="Previous tiers" variant="secondary" size="m" onClick={() => scroll(-1)}>
            <ChevronLeft aria-hidden />
          </IconButton>
          <IconButton className="max-tablet:min-h-11 max-tablet:min-w-11" label="Next tiers" variant="secondary" size="m" onClick={() => scroll(1)}>
            <ChevronRight aria-hidden />
          </IconButton>
        </div>
      </div>
      {/*
        A scrollable region must be keyboard-focusable (WCAG 2.1.1; axe `scrollable-region-focusable`) — on a phone the cards
        are the only content and none of them is focusable. `region` + a label is the pattern; arrow keys then scroll it.
      */}
      <div
        ref={ref}
        role="region"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region must be focusable (see above)
        tabIndex={0}
        aria-label="Tier cards, scroll sideways"
        className="-mx-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus tablet:mx-0 tablet:px-0 [&::-webkit-scrollbar]:hidden"
      >
        <ul className="flex snap-x snap-mandatory gap-4">
          {VIP_TIERS.map((t) => (
            <li key={t.tier} className="flex w-[78%] shrink-0 snap-start tablet:w-[296px]">
              <TierCard tier={t.tier} current={t.tier === current} className="w-full" />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

