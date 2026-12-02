'use client';

import { formatAmount, money } from '@gp/shared/money';
import { Coins, Layers, LogIn, MoveDownLeft, MoveUpRight, RefreshCw, RotateCcw, SkipForward } from 'lucide-react';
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
  PAUSED_KINDS,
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
  moveRefusalCopy,
  parseStake,
  roundBlockingKind,
  stakeProblem,
  stakeProblemMessage,
  useAutoPlay,
  useGameGate,
  useReducedMotion,
  useRetryIn,
  useStatefulRound,
  type AutoPlayDraft,
  type HistoryColumn,
} from '@/components/games/kit';
import { Button } from '@/components/ui/button';
import { Field, InputControl, InputGroup } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { highCardApi, highCardKeys, useHiloCurrent, type HiloAction, type HiloBetView, type HiloRoundView } from '@/lib/api/high-card';
import { useResetCredits, useSeeds } from '@/lib/api/games';
import { useAuth } from '@/lib/auth';
import { MQ, useMediaQuery } from '@/lib/hooks/use-media-query';
import { cn } from '@/lib/utils';

import {
  CALLS,
  INFO,
  autoCall,
  autoGoalProblem,
  SLUG,
  callRows,
  cardCaption,
  describeOutcome,
  endLabel,
  lostStep,
  profitBox,
  recentLabel,
  resultCopy,
  rightCallsOf,
  runSummary,
  statTiles,
  statusLine,
  type Call,
  withSettledRound,
} from './hilo-math';
import { HiloCardStage, RunStrip } from './hilo-table';

/** A card turns over in card-deal (350 ms) before the balance, history or result card may move. */
const LAND_MS = GAME_MOTION.cardDeal;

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
    !!el.closest('[role="dialog"]')
  );
}

export const HILO_COLUMNS: HistoryColumn<HiloBetView>[] = [
  { id: 'calls', header: 'Right calls', align: 'right', cell: (b) => String(rightCallsOf(b)) },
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

/** The skeleton of the stage while the run / credits load. */
export function HiloStageSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" data-testid="hilo-loading">
      <span className="sr-only" role="status">
        Loading table…
      </span>
      <div className="grid grid-cols-3 gap-2 tablet:grid-cols-4 tablet:gap-3">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className={cn('h-[68px] rounded-lg', i === 3 && 'hidden tablet:block')} />
        ))}
      </div>
      <div className="flex items-center justify-center gap-6 rounded-xl border border-border-subtle bg-bg-secondary p-6">
        <Skeleton className="h-[128px] w-[100px] rounded-lg" />
        <Skeleton className="h-[212px] w-[152px] rounded-lg" />
        <div className="hidden flex-1 flex-col gap-2 lg:flex">
          <Skeleton className="h-[62px] w-full rounded-lg" />
          <Skeleton className="h-[62px] w-full rounded-lg" />
        </div>
      </div>
      <Skeleton className="h-[72px] rounded-xl" />
      <p className="text-center text-body-s text-text-tertiary">Loading table — checking for an open run…</p>
    </div>
  );
}

/** High Card (GM-08) — DEMO credits only, no cash value, Fees 0.00. The run lives on the server. */
export function HighCardGame() {
  const auth = useAuth();
  const gate = useGameGate();
  const seeds = useSeeds(SLUG);
  const reset = useResetCredits();
  const reduced = useReducedMotion();
  const desktop = useMediaQuery(MQ.lg, true);
  const current = useHiloCurrent();

  const [stake, setStake] = React.useState('5.00');
  const [verifyId, setVerifyId] = React.useState<string | null>(null);
  const [seedsOpen, setSeedsOpen] = React.useState(false);
  const [mode, setMode] = React.useState<'manual' | 'auto'>('manual');
  const [draft, setDraft] = React.useState<AutoPlayDraft>(EMPTY_AUTO_DRAFT);
  const [autoGoal, setAutoGoal] = React.useState('2');

  const r = useStatefulRound<HiloBetView>({
    slug: SLUG,
    gate,
    current,
    currentKey: highCardKeys.current,
    landMs: () => LAND_MS,
    hydrateSettled: withSettledRound,
  });
  const { bet, shown } = r;
  const round: HiloRoundView | null = bet?.round ?? null;

  // while a settling response lands the stats stay what they were (no early reveal); the card itself is the animation
  const lastOpen = React.useRef<HiloRoundView | null>(null);
  if (r.open && round) lastOpen.current = round;
  const statsRound = r.landing ? (lastOpen.current ?? round) : round;
  const settled = r.settledShown;

  // ── auto-play: each run is an ordinary run (start → N calls on the likelier side → cash out), one request per step ──────
  const rRef = React.useRef(r);
  rRef.current = r;
  const goalRef = React.useRef(Number(autoGoal) || 0);
  goalRef.current = Number(autoGoal) || 0;
  const sleep = (ms: number) => (ms > 0 ? new Promise<void>((res) => window.setTimeout(res, ms)) : Promise.resolve());
  const autoRef = React.useRef<{ running: boolean }>({ running: false });
  const auto = useAutoPlay(
    async (autoStake) => {
      const goal = goalRef.current;
      const fail = () => (rRef.current.runner.lastError()?.kind === 'reality_check' ? { stop: 'reality_check' as const } : null);
      let b = await rRef.current.run('start', (key) => highCardApi.start(autoStake, key), autoStake);
      if (!b) return fail();
      while (b.status === 'active' && b.round) {
        // a Stop mid-run finishes the run safely: the first right call, then a cash-out (never a half-played run left open)
        const want = autoRef.current.running ? goal : 1;
        const id: string = b.id;
        if (b.round.rightCalls >= want) {
          const next = await rRef.current.run('action', (key) => highCardApi.cashOut(id, key), null);
          if (!next) return fail();
          b = next;
          break;
        }
        const call = autoCall(b.round.offer);
        if (!call) break;
        await sleep(reduced ? 0 : 220);
        const next = await rRef.current.run('action', (key) => highCardApi.act(id, call, key), null);
        if (!next) return fail();
        b = next;
      }
      if (b.status !== 'settled') return null;
      // the progress line states the outcome: wait until the card has turned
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
  const canStart = shown.gate === 'ok' && !creditsDown && sProblem === null && !r.busy && !r.open && !r.landing && !auto.running && !current.isPending;
  const offlineWithRun = r.open && !gate.online;
  const canAct = r.open && !r.landing && !r.busy && !r.reconnecting && gate.online && !auto.running;
  const canCashOut = canAct && !!round?.cashOutValue;
  // games#0: after `maxCards` cards the run can no longer SKIP — it can still call (a win or a loss ends it) or cash out
  const skipClosed = Boolean(r.open && round && round.skipAllowed === false);

  // ── intents ──────────────────────────────────────────────────────────────────────────────────
  const start = React.useCallback(() => {
    if (!canStart || !stakeOk) return;
    void r.run('start', (key) => highCardApi.start(stakeOk, key), stakeOk);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canStart, stakeOk, r.run]);

  const act = React.useCallback(
    (action: HiloAction) => {
      if (!canAct || !bet || bet.status !== 'active') return;
      // a call that cannot lose is not offered (the server refuses it as well); skipping is closed at the card limit
      if (action !== 'skip' && !round?.offer?.[action]) return;
      if (action === 'skip' && round?.skipAllowed === false) return;
      const id = bet.id;
      void r.run('action', (key) => highCardApi.act(id, action, key), null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canAct, bet, round, r.run],
  );

  const cashOut = React.useCallback(() => {
    if (!canCashOut || !bet) return;
    const id = bet.id;
    void r.run('action', (key) => highCardApi.cashOut(id, key), null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canCashOut, bet, r.run]);

  // keyboard: Space bet / cash out · H higher · L lower · S skip (not while typing or on a focused control)
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (mode !== 'manual' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      const k = e.key.toLowerCase();
      if (e.code === 'Space') {
        e.preventDefault();
        if (r.open) cashOut();
        else start();
      } else if (k === 'h') act('higher_or_same');
      else if (k === 'l') act('lower_or_same');
      else if (k === 's') act('skip');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, r.open, cashOut, start, act]);

  const changeStake = (v: string) => {
    setStake(v);
    if (r.runner.phase === 'failed') r.runner.reset();
    r.clearSettled();
  };

  // ── copy ─────────────────────────────────────────────────────────────────────────────────────
  const tiles = statTiles({ round: statsRound, bet: r.landing ? null : bet, settled });
  const status = statusLine({
    round: r.landing ? statsRound : round,
    settled,
    landing: r.landing,
    offline: r.reconnecting || offlineWithRun,
    starting: r.starting,
  });
  const box = profitBox({ round: statsRound, bet: r.landing ? null : bet, settled, stake: stakeOk });
  // after a wrong call the cards on the table are the ones the call was made on (the drawn card sits in the big face)
  const lost = settled && round?.status === 'lost' ? lostStep(round) : null;
  const rowsBasis =
    round && lost
      ? { start: round.start, steps: round.steps.slice(0, -1), current: lost.from, offer: null }
      : round
        ? { start: round.start, steps: round.steps, current: round.current, offer: round.offer }
        : null;
  const rows = rowsBasis ? callRows({ ...rowsBasis, stake: bet?.stake ?? stakeOk ?? '0' }) : null;
  const wrong = lost?.call ?? null;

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
        Answer the reminder to keep playing — it only appears between runs.
      </PanelNotice>
    ) : e.kind === 'network' ? (
      <PanelNotice
        tone="warning"
        title="We couldn’t confirm that request"
        actions={
          <Button variant="secondary" size="s" className="min-h-11 tablet:min-h-8" onClick={r.reload} leadingIcon={<RefreshCw aria-hidden />}>
            Reload run
          </Button>
        }
      >
        The server may have received it. Reload the run to see exactly where it stands — a move is never applied twice.
      </PanelNotice>
    ) : moveRefusalCopy(e, 'run') ? (
      <PanelNotice title={moveRefusalCopy(e, 'run')!.title} tone={e.kind === 'action_not_allowed' ? 'warning' : 'info'}>
        {moveRefusalCopy(e, 'run')!.body}
      </PanelNotice>
    ) : (
      <RefusalNotice
        error={e}
        title={r.open ? 'That move wasn’t made' : 'This run wasn’t started'}
        tone={(PAUSED_KINDS as readonly string[]).includes(e.kind) ? 'warning' : 'danger'}
      />
    ));

  const stakeNotice =
    betting && !r.busy && shown.gate === 'ok' && sProblem?.kind === 'insufficient' ? (
      <PanelNotice tone="warning" title="Not enough DEMO credits for this run" actions={resetActions()}>
        {insufficientCopy(balanceNow)} Nothing has been charged.
      </PanelNotice>
    ) : betting && !r.busy && sProblem?.kind === 'above_max' ? (
      <PanelNotice
        tone="danger"
        title={`Max bet is ${formatAmount(INFO.maxBet)} DEMO per run`}
        actions={
          <Button variant="secondary" size="s" className="min-h-11 tablet:min-h-8" onClick={() => changeStake(money(INFO.maxBet).toFixed(2))}>
            Set to {formatAmount(INFO.maxBet)} DEMO
          </Button>
        }
      >
        High Card accepts {formatAmount(INFO.minBet)} – {formatAmount(INFO.maxBet)} DEMO per run. Your bet is never changed
        for you.
      </PanelNotice>
    ) : null;

  const pausedNote =
    r.open && (['loss_limit', 'time_limit', 'self_excluded', 'region', 'blocked'] as string[]).includes(gate.gate) ? (
      <PanelNotice tone="warning" title="New runs are paused">
        A limit or restriction now applies to new runs. You can still finish this one — it was started before.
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
        self_excluded: 'On a break — new runs paused',
        blocked: 'Play is paused on your account',
        time_limit: 'Play-time limit reached',
        loss_limit: 'Loss limit reached',
        offline: 'Offline — new runs paused',
      } as Record<string, string>
    )[shown.gate] ?? null;

  const startLabel = pausedLabel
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
              : `${settled ? 'Start a new run' : 'Start run'} · ${formatAmount(stakeOk ?? '0')} DEMO`;

  const cashOutLabel = offlineWithRun
    ? 'Offline — cash out paused'
    : r.landing
      ? 'Turning the card…'
      : round?.cashOutValue
        ? `Cash out ${formatAmount(round.cashOutValue)} DEMO`
        : 'Make a right call to cash out';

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
          data-testid="hilo-cta"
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
        disabled={!canStart}
        loading={r.starting}
        onClick={start}
        leadingIcon={<Layers aria-hidden />}
        data-testid="hilo-cta"
        data-mode="bet"
      >
        {startLabel}
      </Button>
    );
  };

  /** The three moves (Higher or same · Lower or same · Skip) — in the bet panel ≥ 1024, in the stage below. */
  const callButton = (call: Call) => {
    const row = rows?.find((x) => x.call === call);
    const Icon = call === 'higher_or_same' ? MoveUpRight : MoveDownLeft;
    const label = call === 'higher_or_same' ? 'Higher or same' : 'Lower or same';
    return (
      <Button
        key={call}
        variant="secondary"
        size="l"
        block
        className="min-h-12 justify-center"
        disabled={!canAct || !row?.offered}
        onClick={() => act(call)}
        leadingIcon={<Icon aria-hidden />}
        aria-keyshortcuts={call === 'higher_or_same' ? 'H' : 'L'}
        data-testid={`hilo-panel-${call}`}
      >
        {label}
        {row?.offered ? ` · ${row.multiplier}×` : ' · not offered'}
      </Button>
    );
  };
  const skipButton = (extra?: string) => (
    <Button
      variant="ghost"
      size="l"
      block
      className={cn('min-h-12 justify-center', extra)}
      disabled={!canAct || skipClosed}
      onClick={() => act('skip')}
      leadingIcon={<SkipForward aria-hidden />}
      aria-keyshortcuts="S"
      data-testid="hilo-skip"
    >
      {skipClosed ? 'Skipping closed — card limit' : 'Skip this card (free)'}
    </Button>
  );

  const profit = (
    <div className="flex flex-col gap-1 rounded-lg border border-border-subtle bg-bg-secondary p-4" data-testid="hilo-profit">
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

  const panelRows =
    round && r.open && round.offer
      ? CALLS.map((c) => {
          const o = round.offer![c];
          return {
            label: c === 'higher_or_same' ? 'Higher or same' : 'Lower or same',
            value: o ? `${o.chance}% · ${o.multiplier}×` : 'not offered',
          };
        })
      : [
          { label: 'Higher or same', value: 'chance (14 − rank) ÷ 13' },
          { label: 'Lower or same', value: 'chance rank ÷ 13' },
          { label: 'Multiplier per call', value: '0.99 ÷ chance' },
        ];

  const goalProblem = autoGoalProblem(autoGoal);
  const autoPanel = (
    <div className="flex flex-col gap-4" data-testid="hilo-auto">
      <Field
        label="Right calls per run"
        helper="Each run calls the likelier side, then cashes out after this many right calls."
        error={goalProblem ?? undefined}
        disabled={inputsLocked}
      >
        <InputGroup size="l">
          <InputControl
            value={autoGoal}
            inputMode="numeric"
            autoComplete="off"
            onChange={(ev) => setAutoGoal(ev.target.value.replace(/\D/g, '').slice(0, 2))}
            aria-label="Right calls per run"
            data-testid="hilo-auto-goal"
          />
        </InputGroup>
      </Field>
      <p className="text-caption text-text-secondary">
        Auto-play always calls the side with the higher chance (a tie → higher or same) and never skips. A wrong call ends the run
        and costs the stake; each card is a fresh draw, so no call is ever “due”.
      </p>
      <AutoPlayPanel
        stake={stakeOk ?? ''}
        draft={draft}
        onDraftChange={setDraft}
        auto={auto}
        onStart={(cfg) => void auto.start(cfg)}
        disabled={(!canStart || !!goalProblem) && !auto.running}
        noun="run"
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
              ? 'Locked while this run is open'
              : `Min ${formatAmount(INFO.minBet)} · Max ${formatAmount(INFO.maxBet)} DEMO per run`
          }
        />
      </div>
      {mode === 'manual' ? (
        <>
          {desktop && (r.open || r.landing) && (
            <div className="flex flex-col gap-2" role="group" aria-label="Your call">
              {CALLS.map((c) => callButton(c))}
              {skipButton()}
            </div>
          )}
          {profit}
          <div className="hidden flex-col gap-2 tablet:flex">
            {cta()}
            <p className="text-caption text-text-tertiary">Space = start / cash out · H higher · L lower · S skip</p>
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
          The game server didn’t answer, so new runs are paused. Nothing has been charged.
        </PanelNotice>
      ) : (
        (pausedNote ?? stakeNotice ?? refusal)
      )}
      <BeforeYouBet
        houseEdge={INFO.houseEdgePercent}
        rows={[
          ...panelRows,
          { label: 'Bet limits', value: `${formatAmount(INFO.minBet)} – ${formatAmount(INFO.maxBet)} DEMO` },
          { label: 'Max payout', value: `${formatAmount(INFO.maxPayout ?? '100000.00')} DEMO` },
        ]}
        limits="One wrong call ends the run and the whole stake is lost. Each card comes from a fresh deck, so earlier cards never change the odds."
      />
      <RoundRefLine
        noun="Run"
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
    r.reconnecting || offlineWithRun || r.lostRequest ? (
      <RoundConnectionCard
        noun="run"
        refText={bet?.status === 'active' ? bet.ref : null}
        what={round && bet ? `${round.rightCalls} right call${round.rightCalls === 1 ? '' : 's'} · ${round.multiplier}× · bet ${formatAmount(bet.stake)} DEMO` : null}
        attempt={r.reconnecting ? r.runner.attempt : null}
        max={r.runner.maxAttempts}
        nextInSeconds={r.reconnecting ? retryIn : null}
        retryLabel={r.reconnecting ? 'Retry now' : 'Reload run'}
        onRetry={() => (r.reconnecting ? r.runner.retryNow() : r.reload())}
      />
    ) : null;

  const copy = settled && bet ? resultCopy(bet) : null;
  const loadingStage = shown.gate === 'loading' || (auth.status === 'member' && current.isPending);
  // the card shown: during a landing the new card is already on the table (that is the animation); the stats wait
  const shownCard = round?.current ?? null;
  const cardKey = round ? `${bet?.id}-${round.steps.length}` : 'none';

  const stage = loadingStage ? (
    <HiloStageSkeleton />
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
          className="mx-auto max-w-[620px]"
        />
      )}
      <HiloCardStage
        card={shownCard}
        caption={shownCard ? cardCaption(shownCard) : null}
        rows={rows && (r.open || r.landing || (settled && round?.status === 'lost')) ? rows : null}
        callsInteractive={!desktop}
        callsDisabled={!canAct}
        animate={!reduced}
        cardKey={cardKey}
        resultOverline={settled && round?.status === 'lost' ? 'DRAWN CARD' : 'CURRENT CARD'}
        wrongCall={wrong}
        emptyText={
          settled
            ? 'This run is over. Start a new run to draw a fresh card from a fresh deck.'
            : 'Place a bet to draw the first card. Then call whether the next card is higher or lower — an equal rank wins either “or same” call.'
        }
        onCall={act}
      />
      {!desktop && r.open && skipButton()}
      {skipClosed && round && (
        <div className="mx-auto w-full max-w-[620px]" data-testid="hilo-card-limit">
          <PanelNotice tone="warning" title="Card limit reached — skipping is closed">
            This run has drawn {round.cardsDrawn ?? round.maxCards ?? 200} cards, the most a run may skip through. You can still
            call higher or lower — a right call keeps the run going, a wrong call ends it — and cash out whenever you have a right
            call. Nothing was settled for you and your stake is still held.
          </PanelNotice>
        </div>
      )}
      <RunStrip round={round} open={r.open && !r.landing} />
      {status && (
        <p
          role="status"
          data-testid="hilo-status"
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
    </>
  );

  const recent = (
    <section className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5" aria-label="Recent runs">
      <RecentResults<HiloBetView>
        slug={SLUG}
        label={(b) => recentLabel(b)}
        onSelect={(b) => b.status === 'settled' && setVerifyId(b.id)}
        caption="Each card comes from a fresh deck, so earlier cards never change the odds — a run of losses never makes a win “due”."
      />
    </section>
  );

  const mobileBar = (
    <MobileBetBar
      summary={
        r.open && round ? (
          <>
            {round.rightCalls} right call{round.rightCalls === 1 ? '' : 's'} · <span className="tabular-nums">{round.multiplier}×</span>
          </>
        ) : pausedLabel ? (
          'New runs are paused'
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

  const runOpen = r.open || r.landing || r.busy;
  const blocking = roundBlockingKind(shown.gate, runOpen);

  return (
    <>
      <StatefulGameLayout
        slug={SLUG}
        title="High Card"
        mechanic="Hi-lo · cash out any time"
        icon={Layers}
        gate={shown}
        blocking={blocking}
        busy={r.inPlay || auto.running}
        onFairness={() => setSeedsOpen(true)}
        banner={
          r.restored && r.open ? (
            <RoundRestoredBanner noun="run" refText={r.restored.ref} at={r.restored.createdAt} onDismiss={r.dismissRestored} />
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
            intro="Call whether the next card is higher or lower than the one showing. Every right call multiplies your run; cash out whenever you like or skip a card for free. A wrong call ends the run and the stake is lost."
            rows={[
              { label: 'Multiplier per call', value: '0.99 ÷ chance of your call' },
              { label: 'Card order', value: 'Ace low · King high · fresh deck each draw' },
            ]}
          />
        }
      >
        <div id="my-bets" className="scroll-mt-24">
          <BetHistory<HiloBetView>
            slug={SLUG}
            title="My runs"
            noun="run"
            columns={HILO_COLUMNS}
            summary={(b) => runSummary(b)}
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
        noun="run"
        formula="card k = uniformInt(0, 51) read in order from HMAC-SHA256(server seed, “client seed:nonce:cursor”) — rank = n mod 13 + 1, suit = S H D C by n div 13; your recorded calls and skips are then replayed under the published rules."
      />
    </>
  );
}

