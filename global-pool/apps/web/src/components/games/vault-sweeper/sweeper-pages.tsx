'use client';

import { money } from '@gp/shared/money';
import * as React from 'react';

import { GameArt, TILE_GRADIENT_CLASS } from '@/components/brand/game-art';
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
import type { MinesBetView } from '@/lib/api/vault-sweeper';
import { cn } from '@/lib/utils';

import { SweeperMiniBoard } from './sweeper-board';
import { SWEEPER_COLUMNS } from './sweeper-game';
import { SWEEPER_ROUTES } from './routes';
import { SLUG, describeOutcome, minesLine, roundSummary, tileName } from './sweeper-math';

const FORMULA =
  'mines = the first N positions of a Fisher–Yates shuffle of tiles 0–24 driven by HMAC-SHA256(server seed, “client seed:nonce:cursor”) — the board is fixed before your first pick; your recorded picks are then replayed under the published rules.';

function Art() {
  return (
    <span className={cn('flex size-full items-center justify-center overflow-hidden', TILE_GRADIENT_CLASS.sky)}>
      <GameArt game="vault-sweeper" className="size-14 tablet:size-16" />
    </span>
  );
}

/** My rounds: KPIs, filters, table / cards, Verify per round, Export CSV. Members only. */
export function SweeperHistoryPage() {
  const [verifyId, setVerifyId] = React.useState<string | null>(null);
  return (
    <RoundSubpage
      slug={SLUG}
      name="Vault Sweeper"
      noun="round"
      art={<Art />}
      routes={SWEEPER_ROUTES}
      crumb="My rounds"
      title="My rounds"
      chips={<KitChip>DEMO credits · no cash value</KitChip>}
      tab="my-bets"
      guestTitle="Sign in to see your rounds"
      guestBody="Your Vault Sweeper rounds, seeds and verification live in your account. DEMO credits have no cash value."
    >
      <div id="my-bets" className="scroll-mt-24">
        <BetHistory<MinesBetView>
          slug={SLUG}
          title="Rounds"
          noun="round"
          columns={SWEEPER_COLUMNS}
          summary={(b) => roundSummary(b)}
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
        noun="round"
        formula={FORMULA}
      />
    </RoundSubpage>
  );
}

/** The proof: the mine positions re-derived in the browser from the revealed seed, next to what the server recorded. */
function MineProof({ v, check }: RoundDerivationContext) {
  const replay = check?.result?.outcome as { board?: number[]; revealed?: number[]; hitMine?: number | null; mines?: number } | undefined;
  const recorded = v.bet.outcome as { board?: number[] } | undefined;
  if (!replay?.board) return null;
  const same = JSON.stringify(replay.board) === JSON.stringify(recorded?.board);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border-subtle p-4" data-testid="mine-proof">
      <p className="text-body-s-strong text-text-primary">Mine positions re-derived from your revealed seed</p>
      <div className="flex flex-wrap items-start gap-4">
        <SweeperMiniBoard
          round={{ revealed: replay.revealed ?? [], hitMine: replay.hitMine ?? null, board: replay.board }}
          label={`Re-derived board: mines on ${replay.board.map((t) => tileName(t)).join(', ')}`}
        />
        <dl className="flex min-w-0 flex-1 flex-col gap-2 text-body-s">
          <div className="flex flex-col gap-0.5">
            <dt className="text-caption text-text-tertiary">Mines (tile = row × 5 + column, top-left = 0)</dt>
            <dd className="font-mono text-mono-s text-text-primary" data-testid="mine-proof-tiles">
              {minesLine(replay.board)}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-caption text-text-tertiary">Your picks, in order</dt>
            <dd className="font-mono text-mono-s text-text-primary">
              {[...(replay.revealed ?? []), ...(replay.hitMine !== null && replay.hitMine !== undefined ? [replay.hitMine] : [])].join(', ') || '—'}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-caption text-text-tertiary">Recorded by the server</dt>
            <dd className={cn('text-body-s-strong', same ? 'text-text-brand' : 'text-text-danger')}>
              {same ? 'Identical mine positions' : 'Different mine positions — this round does not verify'}
            </dd>
          </div>
        </dl>
      </div>
      <p className="text-caption text-text-tertiary">
        Gems you revealed are outlined; the mine you hit is red; other mines and gems you did not pick are dimmed. The board
        was fixed by the seeds before your first pick — nothing you tapped could change it.
      </p>
    </div>
  );
}

/** Fairness: choose a round, rotate & reveal, re-derive the mines in the browser, edit the seeds yourself. */
export function SweeperFairnessPage() {
  return (
    <RoundSubpage
      slug={SLUG}
      name="Vault Sweeper"
      noun="round"
      art={<Art />}
      routes={SWEEPER_ROUTES}
      crumb="Fairness"
      title="Verify a round"
      chips={<KitChip tone="brand">Provably fair</KitChip>}
      tab="fairness"
      guestTitle="Sign in to verify your rounds"
      guestBody="Verification re-derives a round from its committed seeds — sign in to load your own rounds. DEMO credits have no cash value."
    >
      <RoundFairnessBody
        slug={SLUG}
        noun="round"
        refExample="VS-10001"
        formula={FORMULA}
        describeOutcome={(o) => describeOutcome(o)}
        derivation={(ctx) => <MineProof {...ctx} />}
        seeds={<SeedDisplay slug={SLUG} />}
        explain={
          <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5" aria-label="How a round is decided">
            <h2 className="text-h5 text-text-primary">How a round is decided</h2>
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-body-s text-text-secondary">
              <li>Before you bet we show the SHA-256 hash of the server seed — a commitment we cannot change.</li>
              <li>HMAC-SHA256(server seed, “client seed:nonce:cursor”) makes a stream of bytes. A forward Fisher–Yates shuffle of the 25 tiles on that stream puts the first N tiles on the mines.</li>
              <li>The board is fixed before your first pick. Each gem multiplies your run by 0.99 ÷ the chance of all your picks being gems; a mine ends the round.</li>
              <li>Rotate your seed pair to reveal the server seed, then recompute any round here — no trust needed.</li>
            </ol>
            <p className="text-caption text-text-tertiary">
              There is no admin or operator control that can move a mine, re-roll a board or change a multiplier. DEMO credits only — no cash value.
            </p>
          </section>
        }
      />
    </RoundSubpage>
  );
}
