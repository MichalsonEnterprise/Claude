'use client';

import { crash } from '@gp/shared/fair';
import * as React from 'react';

import {
  ChipSpecimen,
  DEMO_SEED,
  DEMO_WIN_NONCE,
  Die,
  HistoryStrip,
  MultiplierReadout,
  OddsDisplay,
  ResultBannerSpec,
  RouletteCell,
  SeedDisplaySpec,
  VerifierSpec,
  demoDiceHistory,
  demoDiceRound,
  type CellState,
  type ChipState,
} from '@/components/design-system/game-parts';
import { CardBack, PlayingCard } from '@/components/games/blackjack/cards';
import { CoinFace } from '@/components/games/coinflip/coin';
import { CrashCurve } from '@/components/games/crash/crash-curve';
import { BetSlip } from '@/components/games/roulette/bet-slip';
import {
  CHIPS,
  addChip,
  maxPayout,
  slipProblems,
  slipTotal,
  toSlipBet,
  type Slip,
} from '@/components/games/roulette/roulette-math';
import { RouletteWheel } from '@/components/games/roulette/roulette-wheel';
import { DemoBadge } from '@/components/ui/demo-badge';
import { NoCashValueLabel } from '@/components/games/kit';

import { regionAttrs } from '@/components/design-system/scroll-box';
import { DsSection, Specimen } from './ds';
import { DEFERRED_SECTIONS } from './section-meta';

/**
 * CMP-15 Game components (Figma 23:11968): the per-game sets — roulette, crash, dice, coin, cards — as the product
 * renders them. Where a component already exists as a prop-driven part of a game page it is the REAL one (ChipFace,
 * BetSlip, PlayingCard, CoinFace, RouletteWheel, CrashCurve); the rest are the specimens in
 * components/design-system/game-parts.tsx composed from the same tokens and the shared fair maths.
 * DEMO credits only (no cash value), fees 0.00, every illustrative value wears Badge/DEMO.
 */

const noop = () => undefined;
const ROULETTE_FILLED: Slip = (() => {
  let s: Slip = [];
  s = addChip(s, { type: 'straight', numbers: [19] }, '5.00').slip;
  s = addChip(s, { type: 'red' }, '10.00').slip;
  s = addChip(s, { type: 'dozen', numbers: [2] }, '5.00').slip;
  return s;
})();
const ROULETTE_OVER: Slip = [toSlipBet({ type: 'straight', numbers: [19] }, '1200.00')];

const STATES: ChipState[] = ['default', 'hover', 'selected', 'disabled'];

function Slips() {
  const sets: { label: string; slip: Slip }[] = [
    { label: 'Empty', slip: [] },
    { label: 'Filled', slip: ROULETTE_FILLED },
    { label: 'Over limit', slip: ROULETTE_OVER },
  ];
  return (
    <div className="grid gap-4 laptop:grid-cols-3">
      {sets.map(({ label, slip }) => (
        <div key={label} className="flex min-w-0 flex-col gap-2">
          <p className="text-overline uppercase text-text-tertiary">State · {label}</p>
          <BetSlip
            slip={slip}
            balance="9215.30"
            chip="5.00"
            problems={slipProblems(slip, '9215.30')}
            total={slipTotal(slip)}
            maxPayout={maxPayout(slip)}
            onRemove={noop}
            onUndo={noop}
            onClear={noop}
            onRepeat={noop}
            canUndo={slip.length > 0}
            repeatTotal={slip.length ? null : '20.00'}
            cta={undefined}
            className="min-w-0"
          />
        </div>
      ))}
    </div>
  );
}

export function GameComponentsBody() {
  const cells: { n: number; label: string }[] = [
    { n: 32, label: 'Red' },
    { n: 15, label: 'Black' },
    { n: 0, label: 'Green' },
  ];
  const cellStates: CellState[] = ['default', 'hover', 'bet', 'winning'];
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <DemoBadge size="m" />
        <NoCashValueLabel />
      </div>

      <Specimen label="Game/Chip — Value 0.10 · 1 · 5 · 10 · 25 · 100 · 500 × State Default · Hover · Selected · Disabled (ChipFace)" bodyClassName="block">
        <div className="overflow-x-auto rounded-lg border border-border-subtle bg-bg-secondary p-4" {...regionAttrs('Chip variants')}>
          <table className="border-collapse">
            <thead>
              <tr>
                <th className="pr-4 text-left text-overline uppercase text-text-tertiary">State</th>
                {CHIPS.map((c) => (
                  <th key={c.value} className="px-1 text-overline text-text-tertiary">{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {STATES.map((st) => (
                <tr key={st}>
                  <th scope="row" className="pr-4 text-left text-caption capitalize text-text-secondary">{st}</th>
                  {CHIPS.map((c) => (
                    <td key={c.value} className="p-0.5">
                      <ChipSpecimen value={c} state={st} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-caption text-text-tertiary">Keyboard: chips are a radio group (← / → move, a 2px focus ring outside). Chip faces use denomination colours (0.10 grey · 1 white · 5 red · 10 sky · 25 green · 100 black + mint · 500 violet) — never gold.</p>
      </Specimen>

      <Specimen label="Game/Bet Slip — State Empty · Filled · Over limit (the real BetSlip; DEMO credits, Fees 0.00)" bodyClassName="block">
        <Slips />
      </Specimen>

      <Specimen label="Game/Odds Display — State Default · Updating · Out of range (computed by the shared dice maths)" bodyClassName="grid gap-4 laptop:grid-cols-3 items-start">
        <OddsDisplay state="default" target="50.50" />
        <OddsDisplay state="updating" target="34.00" />
        <OddsDisplay state="out-of-range" target="1.50" />
      </Specimen>

      <Specimen label="Game/Result Banner — Win · Lose · Push · Blackjack · Bust (equal weight, icon + words, net in DEMO credits; the dice rolls are computed with the shared fair maths)" bodyClassName="grid gap-4 laptop:grid-cols-2 items-start">
        {/* the two dice banners are COMPUTED from the DEMO seed pair (nonce 422 wins, nonce 417 — the verifier below — loses): never a typed roll */}
        {[DEMO_WIN_NONCE, DEMO_SEED.nonce].map((nonce) => {
          const d = demoDiceRound(nonce);
          return <ResultBannerSpec key={nonce} kind={d.win ? 'win' : 'lose'} detail={d.detail} net={d.net} round={d.round} />;
        })}
        <ResultBannerSpec kind="push" detail="Twenty-One · dealer 19, you 19" net="0.00" round="Hand BJ-40516 · nonce 90" />
        <ResultBannerSpec kind="blackjack" detail="Twenty-One · natural 21 · pays 3:2" net="15.00" round="Hand BJ-40517 · nonce 91" />
        <ResultBannerSpec kind="bust" detail="Twenty-One · you 24 · dealer stands" net="-10.00" round="Hand BJ-40518 · nonce 92" />
      </Specimen>

      <Specimen label="Game/History Strip — Roulette · Crash · Dice · Coinflip (newest first, outlined; independence footnote)" bodyClassName="grid gap-4 laptop:grid-cols-2 items-start">
        <HistoryStrip game="roulette" items={['19', '5', '32', '0', '14', '27', '8', '36', '11', '23', '3', '30']} />
        <HistoryStrip game="crash" items={['2.47', '1.00', '5.18', '1.34', '12.40', '1.92', '3.10']} />
        <HistoryStrip game="dice" items={demoDiceHistory()} />
        <HistoryStrip game="coinflip" items={['H', 'T', 'T', 'H', 'H', 'T', 'H', 'T', 'T', 'H', 'T', 'H']} />
      </Specimen>

      <Specimen label="Game/Seed Display — State Active · Rotated (hash computed by SHA-256 of the DEMO seed)" bodyClassName="grid gap-4 laptop:grid-cols-2 items-start">
        <SeedDisplaySpec state="active" />
        <SeedDisplaySpec state="rotated" />
      </Specimen>

      <Specimen label="Game/Provably Fair Verifier — State Empty · Verified · Failed (Verified / Failed are recomputed live)" bodyClassName="grid gap-4 laptop:grid-cols-3 items-start">
        <VerifierSpec state="empty" />
        <VerifierSpec state="verified" />
        <VerifierSpec state="failed" />
      </Specimen>

      <Specimen label="Game/Playing Card — Suit Spades · Hearts · Diamonds · Clubs · Back (sizes S 56×78 · M 74×104 · L 92×128)">
        <PlayingCard code="AS" size="l" />
        <PlayingCard code="KH" size="l" />
        <PlayingCard code="QD" size="l" />
        <PlayingCard code="JC" size="l" />
        <PlayingCard code="TS" size="m" />
        <PlayingCard code="7H" size="s" />
        <CardBack size="l" />
        <PlayingCard code={null} size="m" />
      </Specimen>

      <Specimen label="Game/Die — Face 1 – 6">
        {([1, 2, 3, 4, 5, 6] as const).map((f) => (
          <Die key={f} face={f} />
        ))}
      </Specimen>

      <Specimen label="Game/Coin — Side Heads · Tails · Flipping (never gold)">
        <figure className="flex flex-col items-center gap-2"><CoinFace side="heads" size={96} /><figcaption className="text-caption text-text-tertiary">Heads</figcaption></figure>
        <figure className="flex flex-col items-center gap-2"><CoinFace side="tails" size={96} /><figcaption className="text-caption text-text-tertiary">Tails</figcaption></figure>
        <figure className="flex flex-col items-center gap-2">
          <span className="flex h-24 items-center"><span style={{ transform: 'scaleY(0.1)' }} className="block"><CoinFace side="heads" size={96} /></span></span>
          <figcaption className="text-caption text-text-tertiary">Flipping (edge-on)</figcaption>
        </figure>
      </Specimen>

      <Specimen label="Game/Roulette Wheel — State Idle · Spinning · Result (the real RouletteWheel; 37 pockets, European single zero)" bodyClassName="grid gap-4 tablet:grid-cols-3 items-start">
        {(['idle', 'spinning', 'result'] as const).map((phase) => (
          <figure key={phase} className="flex flex-col items-center gap-2">
            <div className="w-full max-w-[280px]">
              <RouletteWheel pocket={phase === 'result' ? 19 : null} spin={null} durationMs={0} phase={phase} />
            </div>
            <figcaption className="text-caption capitalize text-text-tertiary">{phase}{phase === 'result' ? ' — 19 Red' : ''}</figcaption>
          </figure>
        ))}
      </Specimen>

      <Specimen label="Game/Roulette Cell — Color Red · Black · Green × State Default · Hover · Bet placed · Winning" bodyClassName="block">
        <div className="overflow-x-auto rounded-lg border border-border-subtle bg-bg-secondary p-4" {...regionAttrs('Roulette cell variants')}>
          <table className="border-collapse">
            <tbody>
              {cells.map((c) => (
                <tr key={c.n}>
                  <th scope="row" className="pr-4 text-left text-caption text-text-secondary">{c.label}</th>
                  {cellStates.map((st) => (
                    <td key={st} className="p-1.5"><RouletteCell n={c.n} state={st} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Specimen>

      <Specimen label="Game/Multiplier Readout — State Rising · Cashed out · Crashed" bodyClassName="grid gap-4 laptop:grid-cols-3 items-start">
        <MultiplierReadout state="rising" />
        <MultiplierReadout state="cashed-out" />
        <MultiplierReadout state="crashed" />
      </Specimen>

      <Specimen label="Game/Crash Curve — State Betting · Running · Crashed (the real CrashCurve, m(t) = e^(0.1117·t))" bodyClassName="grid gap-4 laptop:grid-cols-3 items-start">
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-overline uppercase text-text-tertiary">Betting</p>
          <CrashCurve mode="betting" multiplier="1.00" elapsedMs={0} height={220} className="rounded-lg border border-border-subtle bg-bg-secondary" />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-overline uppercase text-text-tertiary">Running — auto cash-out 3.00×</p>
          <CrashCurve mode="running" multiplier="2.47" elapsedMs={crash.timeToReachMs('2.47')} target="3.00" height={220} className="rounded-lg border border-border-subtle bg-bg-secondary" />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-overline uppercase text-text-tertiary">Crashed — cashed out at 2.10×</p>
          <CrashCurve
            mode="crashed"
            multiplier="3.82"
            elapsedMs={crash.timeToReachMs('3.82')}
            cashOut={{ multiplier: '2.10', payout: '21.00', net: '11.00' }}
            height={220}
            className="rounded-lg border border-border-subtle bg-bg-secondary"
          />
        </div>
      </Specimen>
    </>
  );
}

/** The section as the catalogue shows it: the heading (server-rendered anchor) + the body. */
export function GameComponentsSection() {
  return (
    <DsSection {...DEFERRED_SECTIONS['game-components']}>
      <GameComponentsBody />
    </DsSection>
  );
}
