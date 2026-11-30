'use client';

import { formatAmount, money } from '@gp/shared/money';
import { Coins, Dices, Gem, LogIn, RefreshCw, RotateCcw } from 'lucide-react';
import * as React from 'react';

import {
  AutoPlayPanel,
  BeforeYouBet,
  BetAmountField,
  BetHistory,
  BetPanel,
  CreditsAmount,
  EMPTY_AUTO_DRAFT,
  GAME_MOTION,
  HowItWorksCard,
  MobileBetBar,
  MoreGamesRail,
  PanelNotice,
  RecentResults,
  RefusalNotice,
  ResultBanner,
  RoundConnectionCard,
  RoundRefLine,
  RoundRestoredBanner,
  SeedDisplay,
  StatTiles,
  StatefulGameLayout,
  VerifyDrawer,
  insufficientCopy,
  parseStake,
  roundBlockingKind,
  stakeProblem,
  stakeProblemMessage,
  useGameGate,
  useAutoPlay,
  useReducedMotion,
  useRetryIn,
  useStatefulRound,
  PAUSED_KINDS,
  type AutoPlayDraft,
  type HistoryColumn,
} from '@/components/games/kit';
import { Button } from '@/components/ui/button';
import { Field, InputControl, InputGroup } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useResetCredits, useSeeds } from '@/lib/api/games';
import {
  vaultSweeperApi,
  vaultSweeperKeys,
  useSweeperCurrent,
  type MinesBetView,
  type MinesRoundView,
} from '@/lib/api/vault-sweeper';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { BoardLegend, SweeperBoard } from './sweeper-board';
import {
  DEFAULT_MINES,
  INFO,
  MINES_OPTIONS,
  SLUG,
  describeOutcome,
  endLabel,
  exampleLine,
  autoGoalProblem,
  firstPick,
  gemsTotal,
  multiplierLabel,
  profitBox,
  randomTile,
  resultCopy,
  roundSummary,
  statTiles,
  statusLine,
  visibleRound,
  withSettledRound,
} from './sweeper-math';

/** A tile flips for fast + base (390 ms) before the balance, history or result card may move. */
const LAND_MS = GAME_MOTION.base + GAME_MOTION.fast;

function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    tag === 'BUTTON' ||
    tag === 'A' ||
    el.isContentEditable ||
    el.getAttribute('role') === 'combobox' ||
    !!el.closest('[role="dialog"]')
  );
}

export const SWEEPER_COLUMNS: HistoryColumn<MinesBetView>[] = [
  { id: 'mines', header: 'Mines', align: 'right', cell: (b) => String(b.outcome?.mines ?? b.params?.mines ?? '—') },
  { id: 'gems', header: 'Gems', align: 'right', cell: (b) => String(b.outcome?.revealed?.length ?? 0) },
  {
    id: 'end',
    header: 'Ended',
    cell: (b) => (
      <span className={cn('text-caption', b.status === 'active' ? 'text-text-secondary' : b.win ? 'text-text-brand' : 'text-text-danger')}>
        {endLabel(b)}
      </span>
    ),
  },
];

/** The skeleton of the stage while the round / credits load. */
export function SweeperStageSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" data-testid="sweeper-loading">
      <span className="sr-only" role="status">
        Loading board…
      </span>
      <div className="grid grid-cols-3 gap-2 tablet:grid-cols-4 tablet:gap-3">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className={cn('h-[68px] rounded-lg', i === 3 && 'hidden tablet:block')} />
        ))}
      </div>
      <div className="mx-auto grid w-full max-w-[560px] grid-cols-5 gap-2 rounded-xl border border-border-subtle bg-bg-secondary p-3 tablet:gap-3 tablet:p-4">
        {Array.from({ length: 25 }, (_, i) => (
          <Skeleton key={i} className="aspect-square rounded-lg" />
        ))}
      </div>
      <p className="text-center text-body-s text-text-tertiary">Loading board — checking for an open round…</p>
    </div>
  );
}

/** Vault Sweeper (GM-03) — DEMO credits only, no cash value, Fees 0.00. The board lives on the server. */
export function VaultSweeperGame() {
  const auth = useAuth();
  const gate = useGameGate();
  const seeds = useSeeds(SLUG);
  const reset = useResetCredits();
  const reduced = useReducedMotion();
  const current = useSweeperCurrent();

  const [stake, setStake] = React.useState('10.00');
  const [minesChosen, setMinesChosen] = React.useState(DEFAULT_MINES);
  const [verifyId, setVerifyId] = React.useState<string | null>(null);
  const [seedsOpen, setSeedsOpen] = React.useState(false);
  const [mode, setMode] = React.useState<'manual' | 'auto'>('manual');
  const [draft, setDraft] = React.useState<AutoPlayDraft>(EMPTY_AUTO_DRAFT);
  const [autoGoal, setAutoGoal] = React.useState('3');

  const r = useStatefulRound<MinesBetView>({
    slug: SLUG,
    gate,
    current,
    currentKey: vaultSweeperKeys.current,
    landMs: () => LAND_MS,
    hydrateSettled: withSettledRound,
  });
  const { bet, shown } = r;
  const round: MinesRoundView | null = bet?.round ?? null;

  // while a settling response lands, the stats stay what they were (no early reveal); the board keeps its mines hidden
  const lastOpen = React.useRef<MinesRoundView | null>(null);
  if (r.open && round) lastOpen.current = round;
  const statsRound = r.landing ? (lastOpen.current ?? round) : round;
  const boardRound = visibleRound(round, r.landing);
  const settled = r.settledShown;

  // ── auto-play: each round is an ordinary round (start → N random reveals → cash out), one request per step ─────────────
  const rRef = React.useRef(r);
  rRef.current = r;
  const planRef = React.useRef({ mines: minesChosen, goal: Number(autoGoal) || 0 });
  planRef.current = { mines: minesChosen, goal: Number(autoGoal) || 0 };
  const sleep = (ms: number) => (ms > 0 ? new Promise<void>((res) => window.setTimeout(res, ms)) : Promise.resolve());
  const autoRef = React.useRef<{ running: boolean }>({ running: false });
  const auto = useAutoPlay(
    async (autoStake) => {
      const { mines: m, goal } = planRef.current;
      const fail = () => (rRef.current.runner.lastError()?.kind === 'reality_check' ? { stop: 'reality_check' as const } : null);
      let b = await rRef.current.run('start', (key) => vaultSweeperApi.start(autoStake, m, key), autoStake);
      if (!b) return fail();
      while (b.status === 'active' && b.round) {
        // a Stop mid-round finishes the round safely: the first gem, then a cash-out (never a half-played round left open)
        const want = autoRef.current.running ? goal : 1;
        if (b.round.gems >= want) {
          const id: string = b.id;
          const next = await rRef.current.run('action', (key) => vaultSweeperApi.cashOut(id, key), null);
          if (!next) return fail();
          b = next;
          break;
        }
        const tile = randomTile(b.round.revealed);
        if (tile === null) break;
        const id: string = b.id;
        await sleep(reduced ? 0 : 220);
        const next = await rRef.current.run('action', (key) => vaultSweeperApi.reveal(id, tile, key), null);
        if (!next) return fail();
        b = next;
      }
      if (b.status !== 'settled') return null;
      // the progress line states the outcome: wait until the reveal has landed
      await sleep(reduced ? 0 : LAND_MS + 80);
      return { net: b.net };
    },
    reduced ? 400 : 600,
  );
  autoRef.current = auto;

  // ── stake ────────────────────────────────────────────────────────────────────────────────────
  const limits = { min: INFO.minBet, max: INFO.maxBet, balance: r.balance };
  const sProblem = stakeProblem(stake, limits);
  const stakeOk = parseStake(stake);
  const creditsDown = shown.gate === 'ok' && gate.creditsError && !gate.credits;
  const betting = !r.open && !r.landing && !r.starting;
  const inputsLocked = !betting || r.busy || auto.running || shown.gate !== 'ok';
  const canBet = shown.gate === 'ok' && !creditsDown && sProblem === null && !r.busy && !r.open && !r.landing && !auto.running && !current.isPending;
  const offlineWithRound = r.open && !gate.online;
  const canAct = r.open && !r.landing && !r.busy && !r.reconnecting && gate.online && !auto.running;
  const canCashOut = canAct && !!round?.cashOutValue;

  // ── intents ──────────────────────────────────────────────────────────────────────────────────
  const start = React.useCallback(() => {
    if (!canBet || !stakeOk) return;
    void r.run('start', (key) => vaultSweeperApi.start(stakeOk, minesChosen, key), stakeOk);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canBet, stakeOk, minesChosen, r.run]);

  const reveal = React.useCallback(
    (tile: number) => {
      if (!canAct || !bet || bet.status !== 'active' || round?.revealed.includes(tile)) return;
      const id = bet.id;
      void r.run('action', (key) => vaultSweeperApi.reveal(id, tile, key), null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canAct, bet, round, r.run],
  );

  const cashOut = React.useCallback(() => {
    if (!canCashOut || !bet) return;
    const id = bet.id;
    void r.run('action', (key) => vaultSweeperApi.cashOut(id, key), null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canCashOut, bet, r.run]);

  const pickRandom = () => {
    const t = randomTile(round?.revealed ?? []);
    if (t !== null) reveal(t);
  };

  // Space = the primary action (bet / cash out), never while typing or on a focused control
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (mode !== 'manual' || e.code !== 'Space' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      e.preventDefault();
      if (r.open) cashOut();
      else start();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, r.open, cashOut, start]);

  const changeStake = (v: string) => {
    setStake(v);
    if (r.runner.phase === 'failed') r.runner.reset();
    r.clearSettled();
  };
  const changeMines = (n: number) => {
    setMinesChosen(n);
    if (r.runner.phase === 'failed') r.runner.reset();
    r.clearSettled();
  };

  // ── copy ─────────────────────────────────────────────────────────────────────────────────────
  const tiles = statTiles({ round: statsRound, bet: r.landing ? null : bet, minesChosen, stake: stakeOk, settled });
  const status = statusLine({
    round: r.landing ? statsRound : round,
    settled,
    landing: r.landing,
    offline: r.reconnecting || offlineWithRound,
    starting: r.starting,
  });
  const box = profitBox({ round: statsRound, bet: r.landing ? null : bet, settled, minesChosen, stake: stakeOk });
  const first = firstPick(minesChosen);

  const e = r.runner.phase === 'failed' ? r.runner.error : null;
  const balanceNow = r.balance;

  const resetActions = () => {
    const rs = gate.credits?.reset;
    const instead = balanceNow !== null ? money(balanceNow).toDecimalPlaces(2, 1).toFixed(2) : null;
    const canBetBalance = instead !== null && money(instead).gte(money(INFO.minBet));
    return (
      <>
        {canBetBalance && instead && (
          <Button variant="secondary" size="s" className="min-h-11 tablet:min-h-8" onClick={() => changeStake(instead)}>
            Bet {formatAmount(instead)} DEMO instead
          </Button>
        )}
        <Button
          variant="ghost"
          size="s"
          className="min-h-11 tablet:min-h-8"
          disabled={!rs?.available || reset.isPending || r.open}
          loading={reset.isPending}
          onClick={() => void reset.mutateAsync().then(() => r.runner.reset())}
          leadingIcon={<RotateCcw aria-hidden />}
        >
          {rs?.available ? `Reset to ${formatAmount(rs.to)} DEMO` : 'Reset available hourly'}
        </Button>
      </>
    );
  };

  const refusal =
    e &&
    (e.kind === 'insufficient' ? (
      <PanelNotice tone="warning" title="Not enough DEMO credits" actions={resetActions()}>
        {insufficientCopy(typeof e.details.available === 'string' ? e.details.available : balanceNow)}
      </PanelNotice>
    ) : e.kind === 'reality_check' ? (
      <PanelNotice title="Time for your reality check">
        Answer the reminder to keep playing — it only appears between rounds.
      </PanelNotice>
    ) : e.kind === 'network' ? (
      <PanelNotice
        tone="warning"
        title="We couldn’t confirm that request"
        actions={
          <Button variant="secondary" size="s" className="min-h-11 tablet:min-h-8" onClick={r.reload} leadingIcon={<RefreshCw aria-hidden />}>
            Reload round
          </Button>
        }
      >
        The server may have received it. Reload the round to see exactly where it stands — a move is never applied twice.
      </PanelNotice>
    ) : e.kind === 'conflict' ? (
      <PanelNotice title="That round is already over">
        The server no longer has this round open — it may have been finished in another tab or on another device, so that
        move was not made and nothing was charged. The table shows how the round ended.
      </PanelNotice>
    ) : (
      <RefusalNotice
        error={e}
        title={r.open ? 'That move wasn’t made' : 'This round wasn’t started'}
        tone={(PAUSED_KINDS as readonly string[]).includes(e.kind) ? 'warning' : 'danger'}
      />
    ));

  const stakeNotice =
    betting && !r.busy && shown.gate === 'ok' && sProblem?.kind === 'insufficient' ? (
      <PanelNotice tone="warning" title="Not enough DEMO credits for this round" actions={resetActions()}>
        {insufficientCopy(balanceNow)} Nothing has been charged.
      </PanelNotice>
    ) : betting && !r.busy && sProblem?.kind === 'above_max' ? (
      <PanelNotice
        tone="danger"
        title={`Max bet is ${formatAmount(INFO.maxBet)} DEMO per round`}
        actions={
          <Button variant="secondary" size="s" className="min-h-11 tablet:min-h-8" onClick={() => changeStake(money(INFO.maxBet).toFixed(2))}>
            Set to {formatAmount(INFO.maxBet)} DEMO
          </Button>
        }
      >
        Vault Sweeper accepts {formatAmount(INFO.minBet)} – {formatAmount(INFO.maxBet)} DEMO per round. Your bet is never
        changed for you.
      </PanelNotice>
    ) : null;

  const pausedNote =
    r.open && (['loss_limit', 'time_limit', 'self_excluded', 'region', 'blocked'] as string[]).includes(gate.gate) ? (
      <PanelNotice tone="warning" title="New rounds are paused">
        A limit or restriction now applies to new rounds. You can still finish this one — it was started before.
      </PanelNotice>
    ) : null;

  const amountError =
    betting && sProblem && sProblem.kind !== 'empty'
      ? sProblem.kind === 'insufficient' && stakeOk && balanceNow
        ? `Not enough DEMO credits — ${formatAmount(stakeOk)} needed, ${formatAmount(balanceNow)} available.`
        : stakeProblemMessage(sProblem)
      : null;

  const pausedLabel: string | null =
    (
      {
        onboarding: 'Finish sign-up to play',
        region: 'Not available in your region',
        self_excluded: 'On a break — new rounds paused',
        blocked: 'Play is paused on your account',
        time_limit: 'Play-time limit reached',
        loss_limit: 'Loss limit reached',
        offline: 'Offline — new rounds paused',
      } as Record<string, string>
    )[shown.gate] ?? null;

  const betLabel = pausedLabel
    ? pausedLabel
    : creditsDown
      ? 'DEMO credits unavailable'
      : sProblem?.kind === 'above_max'
        ? 'Lower your bet to play'
        : sProblem?.kind === 'insufficient'
          ? 'Not enough DEMO credits'
          : sProblem?.kind === 'below_min' || sProblem?.kind === 'empty'
            ? 'Place a bet to play'
            : r.starting
              ? r.reconnecting
                ? 'Reconnecting…'
                : 'Starting…'
              : `${settled ? 'Bet again' : 'Bet'} · ${formatAmount(stakeOk ?? '0')} DEMO`;

  const cashOutLabel = offlineWithRound
    ? 'Offline — cash out paused'
    : r.landing
      ? 'Revealing…'
      : round?.cashOutValue
        ? `Cash out ${formatAmount(round.cashOutValue)} DEMO`
        : 'Reveal a tile to cash out';

  const cta = (className?: string) => {
    if (gate.gate === 'guest')
      return (
        <Button size="l" block className={className} onClick={() => auth.signIn()} leadingIcon={<LogIn aria-hidden />}>
          Sign in to play
        </Button>
      );
    if (r.open || r.landing) {
      return (
        <Button
          size="l"
          block
          className={className}
          disabled={!canCashOut}
          loading={r.busy && !r.starting}
          onClick={cashOut}
          leadingIcon={<Coins aria-hidden />}
          data-testid="sweeper-cta"
          data-mode="cashout"
        >
          {cashOutLabel}
        </Button>
      );
    }
    return (
      <Button
        size="l"
        block
        className={className}
        disabled={!canBet}
        loading={r.starting}
        onClick={start}
        leadingIcon={<Gem aria-hidden />}
        data-testid="sweeper-cta"
        data-mode="bet"
      >
        {betLabel}
      </Button>
    );
  };

  const minesField = (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Mines" disabled={inputsLocked || r.open} helper={undefined}>
        <Select value={String(r.open && round ? round.mines : minesChosen)} onValueChange={(v) => changeMines(Number(v))} disabled={inputsLocked}>
          <SelectTrigger size="l" aria-label="Number of mines" data-testid="sweeper-mines">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MINES_OPTIONS.map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label="Gems" disabled>
        <InputGroup size="l">
          <InputControl value={String(gemsTotal(r.open && round ? round.mines : minesChosen))} readOnly aria-label="Gems on the board" />
        </InputGroup>
      </Field>
    </div>
  );

  const profit = (
    <div className="flex flex-col gap-1 rounded-lg border border-border-subtle bg-bg-secondary p-4" data-testid="sweeper-profit">
      <p className="text-caption text-text-secondary">{box.label}</p>
      <p
        className={cn(
          'text-number-l',
          box.tone === 'brand' && 'text-text-brand',
          box.tone === 'danger' && 'text-text-danger',
          box.tone === 'neutral' && 'text-text-primary',
        )}
      >
        <CreditsAmount value={box.value} signed />
      </p>
      <p className="text-caption text-text-secondary">{box.sub}</p>
    </div>
  );

  const goalProblem = autoGoalProblem(autoGoal, minesChosen);
  const autoPanel = (
    <div className="flex flex-col gap-4" data-testid="sweeper-auto">
      <Field
        label="Gems per round"
        helper={`1–${gemsTotal(minesChosen)} — each round reveals this many random tiles, then cashes out.`}
        error={goalProblem ?? undefined}
        disabled={inputsLocked}
      >
        <InputGroup size="l">
          <InputControl
            value={autoGoal}
            inputMode="numeric"
            autoComplete="off"
            onChange={(ev) => setAutoGoal(ev.target.value.replace(/\D/g, '').slice(0, 2))}
            aria-label="Gems to reveal per round"
            data-testid="sweeper-auto-goal"
          />
        </InputGroup>
      </Field>
      <p className="text-caption text-text-secondary">
        Auto-play taps random tiles for you — which tile you tap never changes the odds, because the mines are fixed by your seeds
        before the first pick. A mine ends the round and costs the stake.
      </p>
      <AutoPlayPanel
        stake={stakeOk ?? ''}
        draft={draft}
        onDraftChange={setDraft}
        auto={auto}
        onStart={(cfg) => void auto.start(cfg)}
        disabled={(!canBet || !!goalProblem) && !auto.running}
        noun="round"
      />
    </div>
  );

  const panel = (
    <BetPanel
      mode={mode}
      onModeChange={(m) => {
        if (!r.open && !r.busy && !r.landing && !auto.running) setMode(m);
      }}
    >
      <div className={cn('flex flex-col gap-4', inputsLocked && shown.gate === 'ok' && 'opacity-70')}>
        <BetAmountField
          value={stake}
          onChange={changeStake}
          limits={{ ...limits, balance: shown.credits?.balance ?? null }}
          error={amountError}
          disabled={inputsLocked}
          helper={
            r.open || r.landing
              ? 'Locked while this round is in play'
              : `Min ${formatAmount(INFO.minBet)} · Max ${formatAmount(INFO.maxBet)} DEMO per round`
          }
        />
        {minesField}
      </div>
      {mode === 'manual' ? (
        <>
          {profit}
          <div className="hidden flex-col gap-2 tablet:flex">
            {cta()}
            <Button
              variant="secondary"
              size="l"
              block
              className="min-h-12"
              disabled={!canAct}
              onClick={pickRandom}
              leadingIcon={<Dices aria-hidden />}
              data-testid="sweeper-random"
            >
              Pick a random tile
            </Button>
            <p className="text-caption text-text-tertiary">Space = bet / cash out · arrows move on the board · Enter reveals</p>
          </div>
        </>
      ) : (
        autoPanel
      )}
      {creditsDown ? (
        <PanelNotice
          tone="danger"
          title="Couldn’t load your DEMO credits"
          actions={
            <Button variant="secondary" size="s" className="min-h-11 tablet:min-h-8" onClick={gate.refetch} leadingIcon={<RefreshCw aria-hidden />}>
              Try again
            </Button>
          }
        >
          The game server didn’t answer, so new rounds are paused. Nothing has been charged.
        </PanelNotice>
      ) : (
        (pausedNote ?? stakeNotice ?? refusal)
      )}
      <BeforeYouBet
        houseEdge={INFO.houseEdgePercent}
        rows={[
          r.open && round?.next
            ? { label: 'Next tile', value: `${round.next.multiplier}× · ${round.next.chance}% safe` }
            : {
                label: `With ${r.open && round ? round.mines : minesChosen} mine${(r.open && round ? round.mines : minesChosen) === 1 ? '' : 's'}`,
                value: `First gem pays ${first.multiplier}×`,
              },
          { label: 'Bet limits', value: `${formatAmount(INFO.minBet)} – ${formatAmount(INFO.maxBet)} DEMO` },
          { label: 'Max payout', value: `${formatAmount(INFO.maxPayout ?? '100000.00')} DEMO` },
        ]}
        limits="One mine ends the round and the whole stake is lost. Mine positions are fixed by your seeds before your first pick."
      />
      <RoundRefLine
        noun="Round"
        refText={bet?.ref ?? null}
        nonce={bet ? bet.fairness.nonce : (seeds.data?.active.nonce ?? null)}
        state={bet ? (settled ? 'settled' : 'committed') : 'idle'}
        onVerify={bet ? () => setVerifyId(bet.id) : undefined}
      />
    </BetPanel>
  );

  // ── stage ────────────────────────────────────────────────────────────────────────────────────
  const retryIn = useRetryIn(r.reconnecting, r.runner.attempt);
  const connection =
    r.reconnecting || offlineWithRound || r.lostRequest ? (
      <RoundConnectionCard
        noun="round"
        refText={bet?.status === 'active' ? bet.ref : null}
        what={round && bet ? `${round.gems} gem${round.gems === 1 ? '' : 's'} found · ${round.multiplier}× · bet ${formatAmount(bet.stake)} DEMO` : null}
        attempt={r.reconnecting ? r.runner.attempt : null}
        max={r.runner.maxAttempts}
        nextInSeconds={r.reconnecting ? retryIn : null}
        retryLabel={r.reconnecting ? 'Retry now' : 'Reload round'}
        onRetry={() => (r.reconnecting ? r.runner.retryNow() : r.reload())}
      />
    ) : null;

  const copy = settled && bet ? resultCopy(bet) : null;
  const loadingStage = shown.gate === 'loading' || (auth.status === 'member' && current.isPending);

  const stage = loadingStage ? (
    <SweeperStageSkeleton />
  ) : (
    <>
      <StatTiles tiles={tiles} />
      {connection}
      {copy && bet && (
        <ResultBanner
          bet={bet}
          headline={copy.headline}
          detail={copy.detail}
          onVerify={() => setVerifyId(bet.id)}
          className="mx-auto max-w-[560px]"
        />
      )}
      <SweeperBoard round={boardRound} playable={canAct} animate={!reduced} onPick={reveal} />
      {status && (
        <p
          role="status"
          data-testid="sweeper-status"
          className={cn(
            'mx-auto flex w-fit max-w-full items-center rounded-full border px-4 py-1.5 text-center text-caption',
            status.tone === 'lose' && 'border-border-danger bg-status-danger-tint text-text-danger',
            status.tone === 'win' && 'border-border-brand bg-brand-tint-subtle text-text-brand',
            status.tone === 'offline' && 'border-status-warning bg-status-warning-tint text-text-warning',
            status.tone === 'info' && 'border-border-subtle bg-surface-default text-text-secondary',
          )}
        >
          {status.text}
        </p>
      )}
      <BoardLegend className="hidden tablet:flex" />
    </>
  );

  const recent = (
    <section className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5" aria-label="Recent results">
      <RecentResults<MinesBetView>
        slug={SLUG}
        label={(b) => multiplierLabel(b)}
        onSelect={(b) => b.status === 'settled' && setVerifyId(b.id)}
        caption="Every board is drawn from your seeds before you pick; a run of losses never makes a win “due”."
      />
    </section>
  );

  const mobileBar = (
    <MobileBetBar
      summary={
        r.open && round ? (
          <>
            {round.gems} gem{round.gems === 1 ? '' : 's'} · <span className="tabular-nums">{round.multiplier}×</span>
          </>
        ) : pausedLabel ? (
          'New rounds are paused'
        ) : stakeOk ? (
          <>
            Bet <CreditsAmount value={stakeOk} /> · Fees 0.00
          </>
        ) : (
          'Place a bet'
        )
      }
    >
      {cta()}
    </MobileBetBar>
  );

  const roundOpen = r.open || r.landing || r.busy;
  const blocking = roundBlockingKind(shown.gate, roundOpen);

  return (
    <>
      <StatefulGameLayout
        slug={SLUG}
        title="Vault Sweeper"
        mechanic="Mines · 5×5"
        icon={Gem}
        gate={shown}
        blocking={blocking}
        busy={r.inPlay || auto.running}
        onFairness={() => setSeedsOpen(true)}
        banner={
          r.restored && r.open ? (
            <RoundRestoredBanner noun="round" refText={r.restored.ref} at={r.restored.createdAt} onDismiss={r.dismissRestored} />
          ) : null
        }
        panel={panel}
        stage={stage}
        stageFoot={recent}
        mobileBar={mode === 'manual' ? mobileBar : undefined}
        below={<div className="hidden tablet:block">{recent}</div>}
        aside={
          <HowItWorksCard
            slug={SLUG}
            intro="Choose 1–24 mines for the 5×5 board, then reveal tiles one by one. Every gem raises your multiplier and you can cash out at any time after the first gem. Reveal a mine and the round ends — your stake is lost."
            rows={[
              { label: 'Multiplier', value: '0.99 ÷ chance of your picks all being gems' },
              { label: `Example (${minesChosen} mines)`, value: exampleLine(minesChosen) },
            ]}
          />
        }
      >
        <div id="my-bets" className="scroll-mt-24">
          <BetHistory<MinesBetView>
            slug={SLUG}
            title="My rounds"
            noun="round"
            columns={SWEEPER_COLUMNS}
            summary={(b) => roundSummary(b)}
            multiplier={(b) => b.outcome?.multiplier ?? (b.multiplier ? money(b.multiplier).toFixed(2) : null)}
            onVerify={(b) => b.status === 'settled' && setVerifyId(b.id)}
          />
        </div>
        <SeedDisplay slug={SLUG} disabled={r.inPlay} open={seedsOpen} onOpenChange={setSeedsOpen} />
        <MoreGamesRail current={SLUG} />
      </StatefulGameLayout>
      <VerifyDrawer
        betId={verifyId}
        open={verifyId !== null}
        onOpenChange={(o) => !o && setVerifyId(null)}
        describeOutcome={(o) => describeOutcome(o)}
        noun="round"
        formula="mines = the first N positions of a Fisher–Yates shuffle of tiles 0–24 driven by HMAC-SHA256(server seed, “client seed:nonce:cursor”) — the board is fixed before your first pick; your recorded picks are then replayed under the published rules."
      />
    </>
  );
}
