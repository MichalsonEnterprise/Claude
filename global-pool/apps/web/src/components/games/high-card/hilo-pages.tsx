'use client';

import { money } from '@gp/shared/money';
import type { HiloStep } from '@gp/shared/fair';
import * as React from 'react';

import { MiniCard } from '@/components/games/blackjack/cards';
import { TILE_GRADIENT_CLASS } from '@/components/brand/game-art';
import { tileArtFor } from '@/components/games/lobby/tile-art';
import {
  BetHistory,
  ExportRoundsButton,
  KitChip,
  RoundFairnessBody,
  RoundSubpage,
  SeedDisplay,
  VerifyDrawer,
  type RoundDerivationContext,
} from '@/components/games/kit';
import type { HiloBetView } from '@/lib/api/high-card';
import { cn } from '@/lib/utils';

import { HILO_COLUMNS } from './hilo-game';
import { SLUG, cardIndex, cardWords, describeOutcome, rankOf, runSummary } from './hilo-math';
import { HILO_ROUTES } from './routes';

const FORMULA =
  'card k = uniformInt(0, 51) read in order from HMAC-SHA256(server seed, “client seed:nonce:cursor”) — rank = n mod 13 + 1, suit = S H D C by n div 13; your recorded calls and skips are then replayed under the published rules.';

function Art() {
  const art = tileArtFor(SLUG);
  return (
    <span className={cn('flex size-full items-center justify-center overflow-hidden', 'art' in art ? TILE_GRADIENT_CLASS[art.gradient] : '')}>
      {'art' in art ? <span className="block size-12 tablet:size-14">{art.art}</span> : null}
    </span>
  );
}

/** My runs: KPIs, filters, table / cards, Verify per run, Export CSV. Members only. */
export function HiloHistoryPage() {
  const [verifyId, setVerifyId] = React.useState<string | null>(null);
  return (
    <RoundSubpage
      slug={SLUG}
      name="High Card"
      noun="run"
      art={<Art />}
      routes={HILO_ROUTES}
      crumb="My runs"
      title="My runs"
      chips={<KitChip>DEMO credits · no cash value</KitChip>}
      tab="my-bets"
      guestTitle="Sign in to see your runs"
      guestBody="Your High Card runs, seeds and verification live in your account. DEMO credits have no cash value."
    >
      <div id="my-bets" className="scroll-mt-24">
        <BetHistory<HiloBetView>
          slug={SLUG}
          title="Runs"
          noun="run"
          columns={HILO_COLUMNS}
          summary={(b) => runSummary(b)}
          multiplier={(b) => b.outcome?.multiplier ?? (b.multiplier ? money(b.multiplier).toFixed(2) : null)}
          onVerify={(b) => b.status === 'settled' && setVerifyId(b.id)}
          pageSize={15}
          actions={<ExportRoundsButton slug={SLUG} />}
        />
      </div>
      <SeedDisplay slug={SLUG} />
      <VerifyDrawer
        betId={verifyId}
        open={verifyId !== null}
        onOpenChange={(o) => !o && setVerifyId(null)}
        describeOutcome={(o) => describeOutcome(o)}
        noun="run"
        formula={FORMULA}
      />
    </RoundSubpage>
  );
}

/** The proof: every card of the run re-derived in the browser from the revealed seed (draw n → rank and suit). */
function CardProof({ v, check }: RoundDerivationContext) {
  const replay = check?.result?.outcome as { start?: string; steps?: HiloStep[] } | undefined;
  const recorded = v.bet.outcome as { start?: string; steps?: HiloStep[] } | undefined;
  if (!replay?.start || !replay.steps) return null;
  const cards = [replay.start, ...replay.steps.map((s) => s.card)];
  const recordedCards = recorded?.start ? [recorded.start, ...(recorded.steps ?? []).map((s) => s.card)] : [];
  const same = JSON.stringify(cards) === JSON.stringify(recordedCards);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border-subtle p-4" data-testid="card-proof">
      <p className="text-body-s-strong text-text-primary">Cards re-derived from your revealed seed</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-body-s">
          <thead>
            <tr className="text-caption text-text-tertiary">
              <th className="py-1 pr-3 font-normal">Draw</th>
              <th className="py-1 pr-3 font-normal">n (0–51)</th>
              <th className="py-1 pr-3 font-normal">Card</th>
              <th className="py-1 font-normal">Your move</th>
            </tr>
          </thead>
          <tbody>
            {cards.map((c, i) => {
              const step = i === 0 ? null : replay.steps![i - 1]!;
              return (
                <tr key={`${c}-${i}`} className="border-t border-border-subtle" data-testid="card-proof-row">
                  <td className="py-2 pr-3 text-text-secondary">{i === 0 ? 'Start' : `#${i}`}</td>
                  <td className="py-2 pr-3 font-mono text-mono-s text-text-primary">{cardIndex(c)}</td>
                  <td className="py-2 pr-3">
                    <span className="inline-flex items-center gap-2 text-text-primary">
                      <MiniCard code={c} />
                      {cardWords(c)} <span className="text-caption text-text-tertiary">rank {rankOf(c)}</span>
                    </span>
                  </td>
                  <td className="py-2 text-text-secondary">
                    {!step ? '—' : step.action === 'skip' ? 'Skip' : `${step.action === 'higher_or_same' ? 'Higher or same' : 'Lower or same'} ${step.win ? '✓ right' : '✗ wrong'}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={cn('text-body-s-strong', same ? 'text-text-brand' : 'text-text-danger')}>
        {same ? 'Identical to the cards the server recorded' : 'Different cards — this run does not verify'}
      </p>
      <p className="text-caption text-text-tertiary">
        Each card is its own draw from a fresh 52-card deck: n = suit × 13 + rank − 1 (S H D C), so earlier cards never change the odds.
      </p>
    </div>
  );
}

/** Fairness: choose a run, rotate & reveal, re-derive every card in the browser, edit the seeds yourself. */
export function HiloFairnessPage() {
  return (
    <RoundSubpage
      slug={SLUG}
      name="High Card"
      noun="run"
      art={<Art />}
      routes={HILO_ROUTES}
      crumb="Fairness"
      title="Verify a run"
      chips={<KitChip tone="brand">Provably fair</KitChip>}
      tab="fairness"
      guestTitle="Sign in to verify your runs"
      guestBody="Verification re-derives a run from its committed seeds — sign in to load your own runs. DEMO credits have no cash value."
    >
      <RoundFairnessBody
        slug={SLUG}
        noun="run"
        refExample="HC-10001"
        formula={FORMULA}
        describeOutcome={(o) => describeOutcome(o)}
        derivation={(ctx) => <CardProof {...ctx} />}
        seeds={<SeedDisplay slug={SLUG} />}
        explain={
          <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5" aria-label="How a run is decided">
            <h2 className="text-h5 text-text-primary">How a run is decided</h2>
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-body-s text-text-secondary">
              <li>Before you bet we show the SHA-256 hash of the server seed — a commitment we cannot change.</li>
              <li>HMAC-SHA256(server seed, “client seed:nonce:cursor”) makes a stream of bytes; each card is the next uniform draw 0–51 from it (rank = n mod 13 + 1, suit by n div 13).</li>
              <li>Higher or same wins on (14 − rank) ÷ 13, lower or same on rank ÷ 13 — an equal rank wins either call. Each right call pays 0.99 ÷ its chance; a skip is free and changes nothing.</li>
              <li>A call that cannot lose (Ace higher, King lower) is never offered. Rotate your seeds to reveal the server seed and recompute any run here.</li>
            </ol>
            <p className="text-caption text-text-tertiary">
              No admin or operator control can pick a card, re-draw or change a multiplier. DEMO credits only — no cash value.
            </p>
          </section>
        }
      />
    </RoundSubpage>
  );
}
