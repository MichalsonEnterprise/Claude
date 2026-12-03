'use client';

import type { KenoRisk } from '@gp/shared/fair';
import { formatAmount, money } from '@gp/shared/money';
import { useQueryClient } from '@tanstack/react-query';
import { Dices, Eraser, Grid3x3, LogIn, Play, RotateCcw, Info } from 'lucide-react';
import * as React from 'react';

import { holdRealityCheck } from '@/components/rg-history/reality-check';
import {
  AutoPlayPanel,
  BeforeYouBet,
  BetAmountField,
  BetPanel,
  CreditsAmount,
  EMPTY_AUTO_DRAFT,
  GAME_MOTION,
  GameLayout,
  HowItWorksCard,
  MobileBetBar,
  MoreGamesRail,
  PanelNotice,
  RefusalNotice,
  SeedDisplay,
  VerifyDrawer,
  freezeBet,
  insufficientCopy,
  parseStake,
  presentGate,
  stakeProblem,
  stakeProblemMessage,
  useAutoPlay,
  useBetRunner,
  useGameGate,
  useReducedMotion,
  useRevealGate,
  validationBalance,
  type AutoPlayDraft,
  type BetFreeze,
} from '@/components/games/kit';
import { FairRefRow } from '@/components/games/kit/instant-pages';
import { InstantResultBanner, RecentStrip, StageTile, netTone, returnedOf } from '@/components/games/kit/instant-stage';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { authKeys } from '@/lib/api/auth';
import { applySettledBet, gameKeys, gamesApi, useResetCredits, useSeeds } from '@/lib/api/games';
import { rgKeys } from '@/lib/api/rg-history';
import { useAuth } from '@/lib/auth';
import { MQ, useMediaQuery } from '@/lib/hooks/use-media-query';
import { cn } from '@/lib/utils';

import { KenoBoard, KenoLegend, KenoPayTable, type DrawView } from './keno-board';
import {
  DEFAULT_RISK,
  DRAWN,
  INFO,
  MAX_PICKS,
  QUICK_PICK_DEFAULT,
  RISKS,
  RISK_LABEL,
  SLUG,
  describeKenoOutcome,
  drawLabel,
  drawSentence,
  fmtMult,
  hitsList,
  hitsWord,
  isKenoOutcome,
  joinNumbers,
  kenoStats,
  outcomeChance,
  quickPick,
  sortedAsc,
  tableName,
  togglePick,
  validPickCount,
  winTally,
  type KenoBet,
} from './keno-math';
import { KENO_ROUTES } from './routes';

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
    el.getAttribute('role') === 'radio' ||
    el.getAttribute('role') === 'combobox' ||
    el.getAttribute('role') === 'option' ||
    !!el.closest('[role="dialog"]') ||
    !!el.closest('[role="listbox"]')
  );
}

/** Recent results of Pool Keno (the shared strip with the draw wording). */
function RecentDraws({ id, onSelect, className }: { id: string; onSelect?: (b: KenoBet) => void; className?: string }) {
  return (
    <RecentStrip<KenoBet>
      slug={SLUG}
      id={id}
      noun="draw"
      nounPlural="draws"
      include={(b) => isKenoOutcome(b.outcome)}
      subtitle={(items) => {
        const first = items[0] && isKenoOutcome(items[0].outcome) ? items[0].outcome : null;
        const same =
          !!first &&
          items.every(
            (b) =>
              isKenoOutcome(b.outcome) &&
              b.outcome.picks.length === first.picks.length &&
              b.outcome.risk === first.risk &&
              b.stake === items[0]!.stake,
          );
        return `Your last ${items.length} draw${items.length === 1 ? '' : 's'}${same && first ? ` · ${tableName(first.risk, first.picks.length)} · ${formatAmount(items[0]!.stake)} each` : ''}`;
      }}
      pill={drawLabel}
      note={(items) => {
        const r = returnedOf(items);
        const t = winTally(items);
        return `${items.length} draw${items.length === 1 ? '' : 's'} returned ${r.returned} DEMO on ${r.staked} staked (${t.won} paid) — every draw is independent and set by your seeds.`;
      }}
      viewAllHref={KENO_ROUTES.myDraws}
      onSelect={onSelect}
      className={className}
    />
  );
}

/** Pool Keno (GM-07) on the games kit: pick 1–10 of 1–40, 10 are drawn, DEMO credits only — no cash value. */
export function PoolKenoGame() {
  const auth = useAuth();
  const qc = useQueryClient();
  const gate = useGameGate();
  const seeds = useSeeds(SLUG);
  const reset = useResetCredits();
  const reduced = useReducedMotion();
  const wide = useMediaQuery(MQ.tablet, true);

  const [picks, setPicks] = React.useState<number[]>([]);
  const [risk, setRisk] = React.useState<KenoRisk>(DEFAULT_RISK);
  const [stake, setStake] = React.useState('1.00');
  const [mode, setMode] = React.useState<'manual' | 'auto'>('manual');
  const [draft, setDraft] = React.useState<AutoPlayDraft>(EMPTY_AUTO_DRAFT);
  /** The draw on the board (numbers appearing one by one, then at rest). */
  const [draw, setDraw] = React.useState<DrawView | null>(null);
  /** How many of the draw's numbers are on the board while it is being revealed. */
  const [shown, setShown] = React.useState(0);
  /** The last draw whose reveal has LANDED: everything that states a result reads this, never the raw response. */
  const [landed, setLanded] = React.useState<KenoBet | null>(null);
  const [verifyId, setVerifyId] = React.useState<string | null>(null);
  const [seedsOpen, setSeedsOpen] = React.useState(false);
  const [refused, setRefused] = React.useState(false);
  /** The settled draw whose balance / history / nonce update waits for the last number (no early reveal, Q28). */
  const pending = React.useRef<KenoBet | null>(null);
  const [locked, setLocked] = React.useState<BetFreeze | null>(null);
  const reveal = useRevealGate();
  const revealHold = React.useRef<(() => void) | null>(null);

  const syncSettled = React.useCallback(() => {
    const bet = pending.current;
    pending.current = null;
    if (bet) {
      applySettledBet(qc, SLUG, bet);
      setLanded(bet);
      setDraw((d) => (d && d.id === bet.id ? { ...d, state: 'landed' } : d));
    }
    setLocked(null);
    reveal.end();
    revealHold.current?.();
    revealHold.current = null;
  }, [qc, reveal]);
  React.useEffect(
    () => () => {
      revealHold.current?.();
      // left the page mid-draw: the draw is settled on the server — sync balance + history now
      if (pending.current) applySettledBet(qc, SLUG, pending.current);
    },
    [qc],
  );

  const pickCount = picks.length;
  const validPicks = validPickCount(pickCount);
  const stats = React.useMemo(() => (validPicks ? kenoStats(risk, pickCount) : null), [risk, pickCount, validPicks]);
  const stakeOk = parseStake(stake);

  const animateTo = React.useCallback(
    (bet: KenoBet) => {
      const o = bet.outcome;
      if (!isKenoOutcome(o)) {
        // not in the published shape (cannot happen for a bet placed now): settle without a drawing
        syncSettled();
        return;
      }
      const view: DrawView = {
        id: bet.id,
        risk: o.risk,
        picks: [...o.picks],
        drawn: [...o.drawn],
        state: reduced ? 'landed' : 'drawing',
      };
      setShown(reduced ? o.drawn.length : 0);
      setDraw(view);
      if (reduced) {
        // instant result: nothing to hide
        syncSettled();
        return;
      }
      reveal.begin();
      revealHold.current?.();
      revealHold.current = holdRealityCheck();
    },
    [reduced, reveal, syncSettled],
  );

  const runner = useBetRunner<KenoBet>(
    (idempotencyKey) =>
      gamesApi.placeBet<KenoBet>(SLUG, { stake: stakeOk ?? stake, params: { picks: sortedAsc(picks), risk }, idempotencyKey }),
    {
      onSettled: (bet) => {
        pending.current = bet; // applied when the last number is on the board, never before
        animateTo(bet);
      },
      onError: (e) => {
        setLocked(null);
        if (['loss_limit', 'time_limit', 'self_excluded', 'region', 'blocked'].includes(e.kind)) {
          void qc.invalidateQueries({ queryKey: rgKeys.all });
          void qc.invalidateQueries({ queryKey: authKeys.accountStatus });
        }
        if (e.kind !== 'unauthenticated') void qc.invalidateQueries({ queryKey: gameKeys.credits });
      },
    },
  );

  const drawing = draw?.state === 'drawing';
  const busy = runner.busy || drawing;
  const frozen = busy ? locked : null;
  // Stake validation reads the balance captured when the draw started while it is in flight (P5-Q28).
  const balance = validationBalance(gate.credits, frozen);
  const limits = { min: INFO.minBet, max: INFO.maxBet, balance };
  const sProblem = stakeProblem(stake, limits);
  const canBet = gate.gate === 'ok' && validPicks && sProblem === null && !busy;
  const shownGate = presentGate(gate, frozen);
  const displayLimits = { ...limits, balance: shownGate.credits?.balance ?? null };

  // Reveal the server's numbers one by one, in draw order; the draw is fixed, only its appearance takes time.
  const landedRef = React.useRef<(id: string) => void>(() => undefined);
  landedRef.current = (id: string) => {
    if (pending.current?.id === id) syncSettled();
  };
  const drawId = draw?.id ?? null;
  const drawState = draw?.state ?? null;
  const drawLength = draw?.drawn.length ?? 0;
  React.useEffect(() => {
    if (!drawId || drawState !== 'drawing') return;
    let k = 0;
    let t = 0;
    const tick = () => {
      k += 1;
      setShown(k);
      t = window.setTimeout(k >= drawLength ? () => landedRef.current(drawId) : tick, k >= drawLength ? GAME_MOTION.fast : GAME_MOTION.base);
    };
    t = window.setTimeout(tick, GAME_MOTION.base);
    return () => window.clearTimeout(t);
  }, [drawId, drawState, drawLength]);

  const startDraw = React.useCallback(() => {
    const prev = pending.current;
    if (prev) syncSettled(); // a previous landing never finished (throttled tab): apply it first
    setLocked(freezeBet(gate, stakeOk, prev?.balance));
    return runner.run();
  }, [gate, stakeOk, runner, syncSettled]);

  const auto = useAutoPlay(
    async () => {
      const bet = await startDraw();
      if (bet) return { net: bet.net };
      return runner.lastError()?.kind === 'reality_check' ? { stop: 'reality_check' as const } : null;
    },
    // pause after the last number is down (auto-play waits for the landing, so the reveal is not part of the gap)
    reduced ? 400 : 300,
    reveal,
  );

  const place = React.useCallback(() => {
    if (!canBet || auto.running) return;
    void startDraw();
  }, [canBet, auto.running, startDraw]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isTyping(e.target) || mode !== 'manual') return;
      e.preventDefault();
      place();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [place, mode]);

  const nextBoard = (next: number[], nextRisk: KenoRisk = risk) => {
    setPicks(next);
    setRisk(nextRisk);
    setDraw(null); // a different ticket: the last draw no longer belongs on the board
    setShown(0);
    if (runner.phase === 'failed') runner.reset();
  };

  const pickDisabled = busy || auto.running || gate.gate !== 'ok';
  const onToggle = (n: number) => {
    if (pickDisabled) return;
    const r = togglePick(picks, n);
    setRefused(r.blocked);
    if (!r.blocked) nextBoard(r.picks);
  };
  const doQuickPick = () => {
    if (pickDisabled) return;
    setRefused(false);
    nextBoard(quickPick(pickCount > 0 ? pickCount : QUICK_PICK_DEFAULT));
  };
  const doClear = () => {
    if (pickDisabled) return;
    setRefused(false);
    nextBoard([]);
  };

  const nextNonce = seeds.data?.active.nonce ?? null;
  const disabledInputs = pickDisabled;
  const e = runner.phase === 'failed' ? runner.error : null;
  const hasLanded = landed !== null && !busy;

  const ctaLabel = !validPicks
    ? `Pick 1–${MAX_PICKS} numbers to bet`
    : sProblem?.kind === 'above_max'
      ? 'Lower your bet to play'
      : sProblem?.kind === 'insufficient'
        ? 'Not enough DEMO credits'
        : runner.phase === 'reconnecting'
          ? 'Reconnecting…'
          : busy
            ? 'Drawing…'
            : `${hasLanded && draw ? 'Bet again' : 'Bet'} ${formatAmount(stakeOk ?? '0')} DEMO · ${pickCount} pick${pickCount === 1 ? '' : 's'}`;

  const cta = (className?: string) =>
    gate.gate === 'guest' ? (
      <Button size="l" block className={className} onClick={() => auth.signIn()} leadingIcon={<LogIn aria-hidden />}>
        Sign in to play
      </Button>
    ) : (
      <Button
        size="l"
        block
        className={className}
        disabled={!canBet || auto.running}
        loading={runner.phase === 'placing'}
        onClick={place}
        leadingIcon={<Play aria-hidden />}
        data-testid="keno-bet"
      >
        {ctaLabel}
      </Button>
    );

  function resetActions() {
    const r = gate.credits?.reset;
    const minOk = balance !== null && money(balance).gte(money(INFO.minBet));
    return (
      <>
        {minOk && (
          <Button variant="secondary" size="s" className="min-h-11 tablet:min-h-8" onClick={() => balance && setStake(money(balance).toDecimalPlaces(2, 1).toFixed(2))}>
            Bet {formatAmount(balance)} instead
          </Button>
        )}
        <Button
          variant="ghost"
          size="s"
          className="min-h-11 tablet:min-h-8"
          disabled={!r?.available || reset.isPending}
          loading={reset.isPending}
          onClick={() => void reset.mutateAsync().then(() => runner.reset())}
          leadingIcon={<RotateCcw aria-hidden />}
        >
          {r?.available ? `Reset to ${formatAmount(r.to)} DEMO` : 'Reset available hourly'}
        </Button>
      </>
    );
  }

  const refusal =
    e &&
    (e.kind === 'insufficient' ? (
      <PanelNotice tone="warning" title="Not enough DEMO credits" actions={resetActions()}>
        {insufficientCopy(typeof e.details.available === 'string' ? e.details.available : balance)}
      </PanelNotice>
    ) : e.kind === 'reality_check' ? (
      <PanelNotice title="Time for your reality check">Answer the reminder to keep playing — it only appears between draws.</PanelNotice>
    ) : (
      <RefusalNotice error={e} title="This draw wasn’t placed" />
    ));

  const insufficientBeforeBet =
    sProblem?.kind === 'insufficient' && gate.gate === 'ok' ? (
      <PanelNotice tone="warning" title="Not enough DEMO credits" actions={resetActions()}>
        {insufficientCopy(balance)}
      </PanelNotice>
    ) : sProblem?.kind === 'above_max' ? (
      <PanelNotice
        tone="danger"
        title={`Max bet is ${formatAmount(INFO.maxBet)} DEMO per draw`}
        actions={
          <Button variant="secondary" size="s" className="min-h-11 tablet:min-h-8" onClick={() => setStake(money(INFO.maxBet).toFixed(2))}>
            Set to {formatAmount(INFO.maxBet)} DEMO
          </Button>
        }
      >
        Your bet is never changed for you — lower it or use the button.
      </PanelNotice>
    ) : null;

  const amountError = sProblem && sProblem.kind !== 'empty' ? stakeProblemMessage(sProblem) : null;

  const controls = (
    <>
      <BetAmountField
        value={stake}
        onChange={(v) => {
          setStake(v);
          if (runner.phase === 'failed') runner.reset();
        }}
        limits={displayLimits}
        error={amountError}
        disabled={disabledInputs}
        label="Bet per draw"
        helper={
          <span className="flex items-center gap-1.5">
            <Info aria-hidden className="size-3.5 shrink-0" />
            One bet covers all of your picks
          </span>
        }
      />
      <Field label="Risk" disabled={disabledInputs}>
        <Select
          value={risk}
          onValueChange={(v) => {
            if (!busy) nextBoard(picks, v as KenoRisk);
          }}
          disabled={disabledInputs}
        >
          <SelectTrigger size="l" aria-label="Risk" data-testid="keno-risk">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RISKS.map((r) => (
              <SelectItem key={r} value={r} description={validPicks ? `Top ${fmtMult(kenoStats(r, pickCount).top.multiplier)}` : undefined}>
                {RISK_LABEL[r]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" size="l" className="min-h-12" disabled={disabledInputs} onClick={doQuickPick} leadingIcon={<Dices aria-hidden />} data-testid="keno-quick-pick">
          Quick pick
        </Button>
        <Button variant="secondary" size="l" className="min-h-12" disabled={disabledInputs || pickCount === 0} onClick={doClear} leadingIcon={<Eraser aria-hidden />} data-testid="keno-clear">
          Clear
        </Button>
      </div>
      <div className="flex flex-col gap-2" data-testid="keno-picks">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-label-m text-text-primary">Your picks</span>
          <span className={cn('text-label-m tabular-nums', pickCount > 0 ? 'text-text-brand' : 'text-text-tertiary')} data-testid="keno-pick-count">
            {pickCount} of {MAX_PICKS}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Numbers picked"
          aria-valuemin={0}
          aria-valuemax={MAX_PICKS}
          aria-valuenow={pickCount}
          className="h-1.5 w-full overflow-hidden rounded-full bg-border-default"
        >
          <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${(pickCount / MAX_PICKS) * 100}%` }} />
        </div>
        <p className="min-h-4 break-words font-mono text-mono-s text-text-secondary" data-testid="keno-pick-list">
          {pickCount > 0 ? joinNumbers(picks) : 'Tap 1–10 numbers on the board'}
        </p>
        {draw && draw.state === 'landed' && (
          <p className="break-words font-mono text-mono-s text-text-secondary" data-testid="keno-drawn-list">
            Drawn: {joinNumbers(sortedAsc(draw.drawn))}
          </p>
        )}
      </div>
    </>
  );

  const panel = (
    <BetPanel mode={mode} onModeChange={setMode}>
      <div className="flex flex-col gap-5">
        {controls}
        {mode === 'auto' && (
          <AutoPlayPanel
            stake={stakeOk ?? ''}
            draft={draft}
            onDraftChange={setDraft}
            auto={auto}
            onStart={(cfg) => void auto.start(cfg)}
            disabled={!canBet && !auto.running}
            noun="draw"
          />
        )}
      </div>
      {mode === 'manual' && <div className="hidden flex-col gap-2 tablet:flex">{cta()}</div>}
      <BeforeYouBet
        houseEdge={stats?.edge ?? INFO.houseEdgePercent}
        rows={[
          { label: 'Return to player', value: stats ? `${stats.rtp}%` : '—' },
          { label: 'Draw', value: `${DRAWN} numbers from 40` },
          {
            label: 'Top payout',
            value: stats ? `${fmtMult(stats.top.multiplier)} · ${stats.top.hits} of ${pickCount} hits` : '—',
          },
          { label: 'Bet limits', value: `${formatAmount(INFO.minBet)} – ${formatAmount(INFO.maxBet)} DEMO` },
        ]}
        limits={
          stats
            ? stats.noPay.hits.length > 0
              ? `With ${pickCount} pick${pickCount === 1 ? '' : 's'}, ${hitsList(stats.noPay.hits)} (${stats.noPay.chance}% of draws) pays nothing.`
              : `With ${pickCount} pick${pickCount === 1 ? '' : 's'} every hit count pays back at least part of the bet.`
            : `Pick 1–${MAX_PICKS} numbers to see which hit counts pay nothing.`
        }
      />
      {insufficientBeforeBet ?? refusal}
      <FairRefRow
        noun="draw"
        settledRef={runner.phase === 'reconnecting' || busy ? null : (landed?.ref ?? null)}
        nonce={landed && !busy ? landed.fairness.nonce : nextNonce}
        fixedBy="numbers fixed by your seeds"
        onVerify={landed ? () => setVerifyId(landed.id) : undefined}
      />
    </BetPanel>
  );

  const revealed = draw ? (draw.state === 'landed' ? draw.drawn.length : shown) : 0;
  const done = !busy && draw?.state === 'landed' && landed && draw.id === landed.id ? landed : null;
  const doneOutcome = done && isKenoOutcome(done.outcome) ? done.outcome : null;

  // one "Recent results" strip: under the paytable on mobile (Figma), in the lower row from 768 up
  const recent = (
    <div id="my-bets" className="scroll-mt-24">
      <RecentDraws id="pk-recent" onSelect={(b) => setVerifyId(b.id)} />
    </div>
  );

  const stage = (
    <div className="flex h-full min-w-0 flex-col gap-4 rounded-xl border border-border-subtle bg-surface-default p-3 tablet:gap-5 tablet:p-5">
      <dl className="grid grid-cols-3 gap-2 tablet:grid-cols-4 tablet:gap-3" data-testid="keno-tiles">
        {doneOutcome ? (
          <StageTile label="Hits" value={`${doneOutcome.hits.length} of ${doneOutcome.picks.length}`} tone={done ? netTone(done.net) : undefined} testId="keno-hits" />
        ) : drawing ? (
          <StageTile label="Draw" value={`${revealed} of ${DRAWN}`} tone="text-text-info" testId="keno-hits" />
        ) : (
          <StageTile
            label="Picks"
            value={`${pickCount} of ${MAX_PICKS}`}
            tone={pickCount > 0 ? 'text-text-brand' : 'text-text-tertiary'}
            testId="keno-hits"
          />
        )}
        <StageTile label="Risk" value={RISK_LABEL[risk]} />
        <StageTile label="Stake" value={<CreditsAmount value={stakeOk ?? '0.00'} />} />
        {done ? (
          <StageTile
            label="Payout"
            value={
              <>
                {fmtMult(done.multiplier)} · <CreditsAmount value={done.payout} />
              </>
            }
            tone={netTone(done.net)}
            className="hidden tablet:flex"
            testId="keno-payout"
          />
        ) : (
          <StageTile
            label="Top payout"
            value={stats ? `${fmtMult(stats.top.multiplier)} · ${stats.top.hits} hits` : '—'}
            tone={stats ? undefined : 'text-text-tertiary'}
            className="hidden tablet:flex"
            testId="keno-payout"
          />
        )}
      </dl>

      {runner.phase === 'reconnecting' && (
        <p className="rounded-lg border border-status-warning bg-status-warning-tint px-3 py-2 text-caption text-text-warning" role="status">
          Connection lost — your draw is held on the server. Retrying with the same request (attempt {runner.attempt} of {runner.maxAttempts}).
        </p>
      )}

      {done && (
        <InstantResultBanner
          bet={done}
          noun="draw"
          detail={doneOutcome ? `Pool Keno · ${drawSentence(doneOutcome)} · ${fmtMult(doneOutcome.multiplier)} · chance ${outcomeChance(doneOutcome)}%` : 'Pool Keno'}
          onVerify={() => setVerifyId(done.id)}
          className="mx-auto tablet:max-w-[520px]"
        />
      )}

      <KenoBoard
        picks={picks}
        draw={draw}
        shown={revealed}
        columns={wide ? 8 : 5}
        disabled={pickDisabled}
        onToggle={onToggle}
      />
      <p
        className={cn('flex items-start justify-center gap-1.5 text-center text-caption', refused ? 'text-text-warning' : 'text-text-secondary')}
        role="status"
        aria-live="polite"
        data-testid="keno-pick-note"
      >
        {refused
          ? `You can pick up to ${MAX_PICKS} numbers — remove one to choose another.`
          : drawing
            ? `Drawing ${DRAWN} numbers from 40 · the draw is already fixed by your seeds`
            : done && doneOutcome
              ? `${hitsWord(doneOutcome.hits.length)} · drawn in this order: ${joinNumbers(doneOutcome.drawn)}`
              : `Pick 1–${MAX_PICKS} numbers · ${DRAWN} of 40 are drawn · Space to bet`}
      </p>

      <KenoPayTable risk={risk} picks={pickCount} hits={doneOutcome ? doneOutcome.hits.length : null} />
      <KenoLegend />
      {!wide && recent}
    </div>
  );

  return (
    <>
      <GameLayout
        slug={SLUG}
        title="Pool Keno"
        mechanic="Keno · 10 drawn from 40"
        edgeLabel="1.00–1.35%"
        icon={Grid3x3}
        gate={shownGate}
        busy={busy || auto.running}
        onFairness={() => setSeedsOpen(true)}
        notice={
          runner.phase === 'reconnecting'
            ? {
                kind: 'reconnecting',
                reconnect: {
                  attempt: runner.attempt,
                  max: runner.maxAttempts,
                  stake: stakeOk ?? undefined,
                  sentAt: runner.sentAt,
                  onRetry: runner.retryNow,
                },
              }
            : undefined
        }
        panel={panel}
        stage={stage}
        mobileBar={
          mode === 'manual' ? (
            <MobileBetBar summary={stats ? `${tableName(risk, pickCount)} · top ${fmtMult(stats.top.multiplier)}` : 'Pick 1–10 numbers'}>{cta()}</MobileBetBar>
          ) : undefined
        }
        below={wide ? recent : undefined}
        aside={
          <HowItWorksCard
            slug={SLUG}
            edge="1.00–1.35% (exact per table) · RTP 98.65–99.00%"
            intro="Pick 1–10 numbers from 1–40, then 10 numbers are drawn without repeats. Your payout depends on how many of your picks are drawn and on the table for your risk level, which is shown before you bet."
            rows={[
              { label: 'Draw', value: '10 of 40 · seeded, no repeats' },
              { label: 'This table', value: stats ? `${tableName(risk, pickCount)} · RTP ${stats.rtp}%` : 'Pick numbers to see it' },
            ]}
          />
        }
      >
        <SeedDisplay slug={SLUG} disabled={busy || auto.running} open={seedsOpen} onOpenChange={setSeedsOpen} />
        <MoreGamesRail current={SLUG} />
      </GameLayout>
      <VerifyDrawer
        betId={verifyId}
        open={verifyId !== null}
        onOpenChange={(o) => !o && setVerifyId(null)}
        describeOutcome={(o) => describeKenoOutcome(o)}
        noun="draw"
        formula="The 10 drawn numbers are the first 10 positions of a forward Fisher–Yates shuffle of 1…40: step i swaps position i with uniformInt(i, 39) on the HMAC-SHA256(server seed, “client seed:nonce:cursor”) bytes; hits = your picks that were drawn."
      />
    </>
  );
}
