import { dice, sha256Hex } from '@gp/shared/fair';
import { MoneyDecimal, formatAmount } from '@gp/shared/money';
import {
  CircleAlert,
  CircleCheck,
  CircleMinus,
  CircleX,
  Info,
  RefreshCw,
  ShieldCheck,
  Spade,
  TriangleAlert,
} from 'lucide-react';
import * as React from 'react';

import { PointPill } from '@/components/games/crash/crash-parts';
import { SideDisc } from '@/components/games/coinflip/coin';
import { ChipFace } from '@/components/games/roulette/chip';
import { colorOf, type ChipDef, type PocketColor } from '@/components/games/roulette/roulette-math';
import { PocketDisc } from '@/components/games/roulette/roulette-parts';
import { CreditsAmount, NoCashValueLabel, SeedLine, shortHash } from '@/components/games/kit';
import { DemoBadge } from '@/components/ui/demo-badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * CMP-15 game-component specimens that exist as PIECES inside the game pages but not as isolated, prop-driven
 * components (Chip states, Odds Display, Result Banner, History Strip, Verifier, Die, Roulette Cell, Multiplier
 * Readout). They mirror the Figma sets 1 : 1, are composed from the real game parts (ChipFace, PocketDisc, SideDisc,
 * PointPill, SeedLine, CreditsAmount) and the shared fair maths, and carry NO monetary meaning: amounts are DEMO credits
 * ("DEMO credits — no cash value"), fees 0.00, and every illustrative value wears Badge/DEMO.
 */

// ── Game/Chip ──────────────────────────────────────────────────────────────────────────────────────────────────

export type ChipState = 'default' | 'hover' | 'selected' | 'disabled';

/** Game/Chip (Value × State): 64×64 frame = 56 chip + selection ring; hover lifts 2 px; selected = 2 px focus ring. */
export function ChipSpecimen({ value, state = 'default' }: { value: ChipDef; state?: ChipState }) {
  return (
    <span
      role="img"
      aria-label={`Chip ${value.label} DEMO credits, ${state}`}
      data-state={state}
      className="inline-flex size-16 items-center justify-center"
    >
      <span
        className={cn(
          'size-14 rounded-full transition-transform duration-150 ease-standard',
          state === 'hover' && '-translate-y-0.5',
          state === 'selected' && 'ring-2 ring-border-focus ring-offset-2 ring-offset-bg-secondary',
          state === 'disabled' && 'opacity-40',
        )}
      >
        <ChipFace tone={value.tone} label={value.label} className="size-full" />
      </span>
    </span>
  );
}

// ── Game/Odds Display ──────────────────────────────────────────────────────────────────────────────────────────

export type OddsState = 'default' | 'updating' | 'out-of-range';

/**
 * Game/Odds Display (Pool Dice triple): win chance · multiplier · max payout. Numbers come from the shared dice maths
 * (`dice.diceWinChance` / `diceMultiplier`), exactly 2 / 4 decimals, never rounded up; an out-of-range target is refused
 * with the allowed maximum — it is never silently corrected.
 */
export function OddsDisplay({
  state = 'default',
  target,
  condition = 'over',
  stake = '10.00',
}: {
  state?: OddsState;
  target: string;
  condition?: 'over' | 'under';
  stake?: string;
}) {
  let chance = '—';
  let mult = '—';
  let payout = '—';
  let problem: string | null = null;
  try {
    chance = dice.diceWinChance({ target, condition }).toFixed(2);
    mult = dice.diceMultiplier({ target, condition });
    payout = formatAmount(dicePayoutOf(stake, mult));
  } catch {
    const raw = condition === 'over' ? new MoneyDecimal(100).minus(target).toFixed(2) : new MoneyDecimal(target).toFixed(2);
    chance = raw;
    problem = `Win chance ${raw}% is above the maximum of ${dice.DICE_RULES.maxChance}%`;
  }
  const updating = state === 'updating';
  return (
    <div
      data-slot="odds-display"
      data-state={state}
      aria-live="polite"
      className={cn(
        'flex w-full max-w-[520px] flex-col gap-3 rounded-xl border bg-surface-default p-4',
        problem ? 'border-border-danger' : 'border-border-subtle',
      )}
    >
      <div className="flex items-center gap-2">
        <p className="text-label-m text-text-secondary">
          Roll {condition} {target} · stake {formatAmount(stake)} DEMO credits
        </p>
        <DemoBadge size="xs" className="ml-auto" />
        {updating && (
          <span role="status" className="inline-flex h-5 items-center gap-1 rounded-full bg-surface-pressed px-2 text-[11px] text-text-secondary">
            <RefreshCw aria-hidden className="size-3 animate-spin motion-reduce:animate-none" /> Updating
          </span>
        )}
      </div>
      <dl className={cn('grid grid-cols-3 gap-3', updating && 'opacity-60')}>
        {[
          ['Win chance', problem ? `${chance}%` : `${chance}%`, problem ? 'text-text-danger' : ''],
          ['Multiplier', problem ? '—' : `${mult}×`, ''],
          ['Max payout', problem ? '—' : payout, ''],
        ].map(([k, v, tone]) => (
          <div key={k} className="flex min-w-0 flex-col gap-1">
            <dt className="text-caption text-text-tertiary">{k}</dt>
            <dd className={cn('text-number-m tabular-nums', tone)}>{v}</dd>
          </div>
        ))}
      </dl>
      {problem ? (
        <p role="alert" className="flex items-start gap-2 text-caption text-text-danger">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" /> {problem}. Choose a target that gives at most {dice.DICE_RULES.maxChance}%.
        </p>
      ) : (
        <p className="flex items-start gap-2 text-caption text-text-tertiary">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" /> House edge {dice.DICE_RULES.houseEdgePercent}% — already in the multiplier. No fee on game bets. You can lose your stake.
        </p>
      )}
    </div>
  );
}

const dicePayoutOf = (stake: string, mult: string): string => {
  // decimal-safe: stake and multiplier are decimal strings; 2 dp, truncated (never pays more than shown)
  const [si = '0', sf = ''] = stake.split('.');
  const [mi = '0', mf = ''] = mult.split('.');
  const s = BigInt(si + sf.padEnd(2, '0').slice(0, 2));
  const m = BigInt(mi + mf.padEnd(4, '0').slice(0, 4));
  const cents = (s * m) / 10_000n;
  const str = cents.toString().padStart(3, '0');
  return `${str.slice(0, -2)}.${str.slice(-2)}`;
};

// ── Game/Result Banner ─────────────────────────────────────────────────────────────────────────────────────────

export type ResultKind = 'win' | 'lose' | 'push' | 'blackjack' | 'bust';

const RESULT: Record<ResultKind, { head: string; icon: React.ElementType; box: string; iconCls: string }> = {
  win: { head: 'You won', icon: CircleCheck, box: 'border-border-brand bg-brand-tint-subtle', iconCls: 'text-icon-brand' },
  lose: { head: 'No win this time', icon: CircleX, box: 'border-border-danger bg-status-danger-tint', iconCls: 'text-text-danger' },
  push: { head: 'Push — stake returned', icon: CircleMinus, box: 'border-border-default bg-surface-raised', iconCls: 'text-icon-muted' },
  blackjack: { head: 'Blackjack — pays 3:2', icon: Spade, box: 'border-border-gold bg-accent-gold-tint', iconCls: 'text-icon-gold' },
  bust: { head: 'Bust — over 21', icon: CircleX, box: 'border-border-danger bg-status-danger-tint', iconCls: 'text-text-danger' },
};

/**
 * Game/Result Banner (Win · Lose · Push · Blackjack · Bust). EQUAL WEIGHT: every outcome is the same size and layout (no
 * confetti, no near-miss theatrics); icon + words + a signed net — never colour alone. Gold appears here only for the
 * blackjack prize moment. Meta row: DEMO badge, round id, Verify result.
 */
export function ResultBannerSpec({
  kind,
  detail,
  net,
  round,
}: {
  kind: ResultKind;
  detail: string;
  net: string;
  round: string;
}) {
  const r = RESULT[kind];
  const Icon = r.icon;
  const amount = new MoneyDecimal(net);
  const signed = !amount.isZero();
  return (
    <div
      role="status"
      data-slot="result-banner"
      data-result={kind}
      className={cn('flex w-full max-w-[520px] flex-col gap-3 rounded-xl border p-4', r.box)}
    >
      <div className="flex items-start gap-3">
        <Icon aria-hidden className={cn('size-6 shrink-0', r.iconCls)} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-body-m-strong text-text-primary">{r.head}</p>
          <p className="text-caption text-text-secondary">{detail}</p>
        </div>
        <div className="flex flex-col items-end">
          <span className={cn('text-number-s tabular-nums', amount.gt(0) ? 'text-text-success' : amount.lt(0) ? 'text-text-danger' : 'text-text-primary')}>
            <CreditsAmount value={net} signed={signed} />
          </span>
          <span className="text-caption text-text-tertiary">Net</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-2 text-caption text-text-tertiary">
        <DemoBadge size="xs" />
        <span>{round}</span>
        <Button variant="link" size="s" className="ml-auto min-h-11 tablet:min-h-0" leadingIcon={<ShieldCheck aria-hidden />}>
          Verify result
        </Button>
      </div>
    </div>
  );
}

// ── Game/History Strip ─────────────────────────────────────────────────────────────────────────────────────────

export type HistoryGame = 'roulette' | 'crash' | 'dice' | 'coinflip';

/**
 * Game/History Strip (Roulette · Crash · Dice · Coinflip): the latest results, newest first and outlined, with the
 * independence footnote (responsible gaming): every round is independent — history never changes the odds.
 */
export function HistoryStrip({ game, items }: { game: HistoryGame; items: readonly string[] }) {
  return (
    <div data-slot="history-strip" data-game={game} className="flex w-full max-w-[520px] flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4">
      <div className="flex items-center gap-2">
        <p className="text-label-m capitalize">{game === 'coinflip' ? 'Double Side' : game === 'roulette' ? 'Pool Roulette' : game === 'crash' ? 'Orbit Rush' : 'Pool Dice'} · last results</p>
        <DemoBadge size="xs" className="ml-auto" />
      </div>
      <ol aria-label="Latest results, newest first" className="flex flex-wrap items-center gap-2">
        {items.map((v, i) => (
          <li key={`${v}-${i}`}>
            {game === 'roulette' ? (
              <PocketDisc n={Number(v)} size={32} newest={i === 0} />
            ) : game === 'crash' ? (
              <PointPill value={v} newest={i === 0} />
            ) : game === 'coinflip' ? (
              <SideDisc side={v === 'H' ? 'heads' : 'tails'} size={32} newest={i === 0} />
            ) : (
              <span
                className={cn(
                  'inline-flex h-8 min-w-14 items-center justify-center rounded-full border px-2.5 text-label-s tabular-nums',
                  new MoneyDecimal(v).gt(DEMO_SEED.target) ? 'border-border-brand bg-brand-tint-subtle text-text-brand' : 'border-border-default bg-surface-raised text-text-secondary',
                  i === 0 && 'ring-2 ring-border-brand ring-offset-2 ring-offset-surface-default',
                )}
              >
                {v}
              </span>
            )}
          </li>
        ))}
      </ol>
      <p className="flex items-start gap-2 text-caption text-text-tertiary">
        <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        Each round is independent — past results never change the odds.
      </p>
    </div>
  );
}

// ── Game/Seed Display + Provably Fair Verifier (computed with the game's own fair maths) ──────────────────────

/** Demo seeds. The server seed is a throw-away DEMO value; its hash and every roll below are COMPUTED, not typed. */
export const DEMO_SEED = {
  serverSeed: 'd0e1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f',
  clientSeed: 'nova-k-7f2a91',
  nonce: 417,
  target: '50.50',
  condition: 'over' as const,
};

export const demoCommitment = () => sha256Hex(DEMO_SEED.serverSeed);

export function demoRoll(seed = DEMO_SEED): ReturnType<typeof dice.playDice> {
  return dice.playDice(
    { serverSeed: seed.serverSeed, clientSeed: seed.clientSeed, nonce: seed.nonce },
    { target: seed.target, condition: seed.condition },
  );
}

/** Stake of the illustrative dice rounds (DEMO credits, no cash value). */
export const DEMO_DICE_STAKE = '10.00';
/** A winning round of the DEMO seed pair (roll over 50.50) and the nonce range of the history strip: found by computing, then pinned by a test. */
export const DEMO_WIN_NONCE = 422;
export const DEMO_HISTORY_NONCES: readonly number[] = [422, 421, 420, 419, 418, 417];

/**
 * One illustrative Pool Dice round COMPUTED with the game's own maths at `nonce` (never a typed roll): the banner, the history
 * strip and the verifier on the same page therefore agree — "Verify result" on a banner reproduces exactly what it prints.
 */
export function demoDiceRound(nonce: number): { nonce: number; roll: string; win: boolean; net: string; round: string; detail: string } {
  const r = demoRoll({ ...DEMO_SEED, nonce });
  const payout = dicePayoutOf(DEMO_DICE_STAKE, r.multiplier);
  const net = r.win ? new MoneyDecimal(payout).minus(DEMO_DICE_STAKE).toFixed(2) : new MoneyDecimal(DEMO_DICE_STAKE).negated().toFixed(2);
  return {
    nonce,
    roll: r.roll,
    win: r.win,
    net,
    round: `Round D-${88213 + (nonce - DEMO_SEED.nonce)} · nonce ${nonce}`,
    detail: `Pool Dice · roll ${DEMO_SEED.condition} ${DEMO_SEED.target} · roll ${r.roll}`,
  };
}

/** The history strip of the Dice specimen: the rolls of nonces 422 … 417, newest first. */
export const demoDiceHistory = (): string[] => DEMO_HISTORY_NONCES.map((n) => demoDiceRound(n).roll);

/** Game/Seed Display (Active · Rotated). Active: commitment + client seed + nonce; Rotated: the previous seed is revealed and matches its hash. */
export function SeedDisplaySpec({ state }: { state: 'active' | 'rotated' }) {
  const hash = demoCommitment();
  return (
    <section data-slot="seed-display" data-state={state} aria-label="Seed display" className="flex w-full max-w-[520px] flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4">
      <div className="flex items-center gap-2">
        <ShieldCheck aria-hidden className="size-5 text-icon-brand" />
        <h4 className="text-h5">Your seeds</h4>
        <DemoBadge size="xs" />
      </div>
      <SeedLine label="Server seed hash (committed)" value={hash} display={shortHash(hash, 10, 6)} />
      <div className="grid grid-cols-[1fr_auto] gap-3">
        <SeedLine label="Client seed" value={DEMO_SEED.clientSeed} />
        <div className="flex flex-col gap-1">
          <span className="text-caption text-text-tertiary">Next nonce</span>
          <span className="flex min-h-10 items-center rounded-md border border-border-subtle bg-bg-secondary px-3 font-mono text-mono-s">
            {state === 'active' ? DEMO_SEED.nonce + 1 : 0}
          </span>
        </div>
      </div>
      {state === 'rotated' && (
        <div className="flex flex-col gap-2 rounded-md border border-border-brand bg-brand-tint-subtle p-3">
          <p className="flex items-center gap-1.5 text-label-s text-text-brand">
            <CircleCheck aria-hidden className="size-4" /> Previous server seed revealed — it matches the hash that was committed
          </p>
          <SeedLine label="Server seed (revealed)" value={DEMO_SEED.serverSeed} display={shortHash(DEMO_SEED.serverSeed, 10, 6)} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="s" leadingIcon={<RefreshCw aria-hidden />} className="max-tablet:min-h-11">
          {state === 'active' ? 'Rotate seed' : 'Rotated'}
        </Button>
        <Button variant="link" size="s" className="max-tablet:min-h-11">Open the verifier</Button>
      </div>
      <p className="text-caption text-text-tertiary">The server seed hash is fixed before you bet. Rotate to reveal the server seed and verify every bet made with it.</p>
    </section>
  );
}

export type VerifierState = 'empty' | 'verified' | 'failed';

/**
 * Game/Provably Fair Verifier (Empty · Verified · Failed). Verified and Failed are COMPUTED live from the shared fair
 * maths: Verified recomputes the committed hash and the roll from the seeds; Failed feeds a tampered record (wrong
 * nonce / altered roll) through the same code, so the mismatch shown is the real mismatch.
 */
export function VerifierSpec({ state }: { state: VerifierState }) {
  const real = demoRoll();
  const tamperedNonce = demoRoll({ ...DEMO_SEED, nonce: DEMO_SEED.nonce + 1 });
  const recordedRoll = state === 'failed' ? tamperedNonce.roll : real.roll; // the record claims a roll that the seeds do not produce
  const computedHash = sha256Hex(DEMO_SEED.serverSeed);
  const committed = state === 'failed' ? sha256Hex(`${DEMO_SEED.serverSeed}x`) : computedHash;
  const hashOk = computedHash === committed;
  const rollOk = real.roll === recordedRoll;
  return (
    <section data-slot="pf-verifier" data-state={state} aria-label="Provably fair verifier" className="flex w-full max-w-[520px] flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4">
      <div className="flex items-center gap-2">
        <ShieldCheck aria-hidden className="size-5 text-icon-brand" />
        <h4 className="text-h5">Provably fair verifier</h4>
        <DemoBadge size="xs" className="ml-auto" />
      </div>
      {state === 'empty' ? (
        <p className="rounded-md border border-dashed border-border-default p-4 text-body-s text-text-secondary">
          Enter a game and round ID, the revealed server seed, your client seed and the nonce. The result is recomputed in your browser with the same code the server uses — nothing is sent anywhere.
        </p>
      ) : (
        <>
          <SeedLine label="Committed hash (read-only)" value={committed} display={shortHash(committed, 10, 6)} />
          <SeedLine label="Revealed server seed" value={DEMO_SEED.serverSeed} display={shortHash(DEMO_SEED.serverSeed, 10, 6)} />
          <div className="grid grid-cols-2 gap-3">
            <SeedLine label="Client seed" value={DEMO_SEED.clientSeed} />
            <SeedLine label="Nonce" value={String(DEMO_SEED.nonce)} />
          </div>
          <ul className="flex flex-col gap-2 text-body-s">
            <li className="flex items-center gap-2">
              {hashOk ? <CircleCheck aria-hidden className="size-4 text-icon-brand" /> : <CircleX aria-hidden className="size-4 text-text-danger" />}
              <span>{hashOk ? 'SHA-256 of the revealed seed equals the committed hash' : 'The revealed seed does NOT hash to the committed value'}</span>
            </li>
            <li className="flex items-center gap-2">
              {rollOk ? <CircleCheck aria-hidden className="size-4 text-icon-brand" /> : <CircleX aria-hidden className="size-4 text-text-danger" />}
              <span>
                Computed roll <b className="tabular-nums">{real.roll}</b> · recorded roll <b className="tabular-nums">{recordedRoll}</b>
                {rollOk ? ' — match' : ' — mismatch'}
              </span>
            </li>
          </ul>
          <p
            role="status"
            className={cn(
              'flex items-start gap-2 rounded-md border p-3 text-body-s',
              hashOk && rollOk ? 'border-border-brand bg-brand-tint-subtle text-text-primary' : 'border-border-danger bg-status-danger-tint text-text-primary',
            )}
          >
            {hashOk && rollOk ? <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-brand" /> : <CircleX aria-hidden className="mt-0.5 size-4 shrink-0 text-text-danger" />}
            {hashOk && rollOk ? 'Verified — this round was fair: the result follows from the seeds that were committed before you played.' : 'Verification failed — the record does not match the committed seeds. Report this round.'}
          </p>
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="s" disabled={state === 'empty'} className="max-tablet:min-h-11">Verify</Button>
        {state === 'failed' && <Button size="s" variant="secondary" className="max-tablet:min-h-11">Report this round</Button>}
      </div>
    </section>
  );
}

// ── Game/Die ───────────────────────────────────────────────────────────────────────────────────────────────────

const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
};

/** Game/Die (Face 1 – 6): 64×64 dark die, light pips; face 1 carries a mint pip. */
export function Die({ face, size = 64, className }: { face: 1 | 2 | 3 | 4 | 5 | 6; size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={`Die showing ${face}`} className={cn('shrink-0', className)}>
      <rect x="4" y="4" width="92" height="92" rx="18" className="fill-ink-900 stroke-border-strong" strokeWidth="2" />
      {PIPS[face]!.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={face === 1 ? 11 : 8.5} className={face === 1 ? 'fill-brand' : 'fill-ink-100'} />
      ))}
    </svg>
  );
}

// ── Game/Roulette Cell ─────────────────────────────────────────────────────────────────────────────────────────

export type CellState = 'default' | 'hover' | 'bet' | 'winning';

const CELL: Record<PocketColor, string> = {
  red: 'bg-status-danger-strong text-ink-50',
  black: 'bg-ink-950 text-ink-50',
  green: 'bg-status-success text-ink-950',
};

/** Game/Roulette Cell (Color × State): 56×64 number cell; Bet placed nests a 28 px chip, Winning adds the focus ring + tick. */
export function RouletteCell({ n, state = 'default', color }: { n: number; state?: CellState; color?: PocketColor }) {
  const c = color ?? colorOf(n);
  return (
    <span
      role="img"
      aria-label={`Pocket ${n} ${c}${state === 'bet' ? ', 5 DEMO credits placed' : state === 'winning' ? ', winning' : ''}`}
      data-state={state}
      className={cn(
        'relative flex h-16 w-14 shrink-0 items-center justify-center rounded-md border text-h5 font-semibold tabular-nums',
        CELL[c],
        state === 'hover' ? 'border-ink-50/60 brightness-110' : 'border-ink-50/10',
        state === 'winning' && 'border-border-focus outline-2 outline-border-focus',
      )}
    >
      {n}
      {state === 'bet' || state === 'winning' ? (
        <span aria-hidden className="absolute -top-1 -right-1 size-7">
          <ChipFace tone="red" label="5" className="size-full" />
        </span>
      ) : null}
      {state === 'winning' && <CircleCheck aria-hidden className="absolute -bottom-1.5 size-4 rounded-full bg-bg-base text-icon-brand" />}
    </span>
  );
}

// ── Game/Multiplier Readout ────────────────────────────────────────────────────────────────────────────────────

export type ReadoutState = 'rising' | 'cashed-out' | 'crashed';

/** Game/Multiplier Readout (Rising · Cashed out · Crashed): the big number + what it means in DEMO credits. Status = icon + words. */
export function MultiplierReadout({ state }: { state: ReadoutState }) {
  const spec = {
    rising: { m: '2.47', icon: null, label: 'Running', lines: [['Cash-out value', '24.70'], ['Auto cash-out', '3.00×']] },
    'cashed-out': { m: '2.10', icon: CircleCheck, label: 'You cashed out', lines: [['Cash-out value', '21.00'], ['Net', '+11.00']] },
    crashed: { m: '3.82', icon: CircleX, label: 'Crashed · round CR-55102', lines: [['Your stake', '10.00 — lost'], ['Net', '−10.00']] },
  }[state];
  const Icon = spec.icon;
  return (
    <div data-slot="multiplier-readout" data-state={state} role="status" className="flex w-full max-w-[360px] flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4">
      <div className="flex items-start justify-between">
        <p className={cn('text-number-xl tabular-nums', state === 'crashed' ? 'text-text-danger' : state === 'cashed-out' ? 'text-text-success' : 'text-text-primary')}>{spec.m}×</p>
        <DemoBadge size="xs" />
      </div>
      <p className="flex items-center gap-1.5 text-label-m text-text-secondary">
        {Icon ? <Icon aria-hidden className={cn('size-4', state === 'crashed' ? 'text-text-danger' : 'text-text-success')} /> : <span aria-hidden className="size-2 animate-live-pulse rounded-full bg-brand motion-reduce:animate-none" />}
        {spec.label}
      </p>
      <dl className="grid grid-cols-2 gap-3 border-t border-border-subtle pt-3">
        {spec.lines.map(([k, v]) => (
          <div key={k} className="flex flex-col gap-0.5">
            <dt className="text-caption text-text-tertiary">{k}</dt>
            <dd className="text-number-s tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <NoCashValueLabel />
    </div>
  );
}
