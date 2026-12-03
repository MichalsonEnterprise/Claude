'use client';

import type { PlinkoRisk } from '@gp/shared/fair';
import { formatAmount, money } from '@gp/shared/money';
import { useQueryClient } from '@tanstack/react-query';
import { Activity, LogIn, Play, RotateCcw } from 'lucide-react';
import * as React from 'react';

import { holdRealityCheck } from '@/components/rg-history/reality-check';
import {
  AutoPlayPanel,
  BeforeYouBet,
  BetAmountField,
  BetPanel,
  CreditsAmount,
  EMPTY_AUTO_DRAFT,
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
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { authKeys } from '@/lib/api/auth';
import { applySettledBet, gameKeys, gamesApi, useResetCredits, useSeeds } from '@/lib/api/games';
import { rgKeys } from '@/lib/api/rg-history';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { PinfallBoard, type BallView } from './pinfall-board';
import { BallBanner, RecentBalls, StageTile } from './pinfall-parts';
import {
  DEFAULT_RISK,
  DEFAULT_ROWS,
  INFO,
  RISKS,
  RISK_LABEL,
  ROW_OPTIONS,
  SLUG,
  betMult,
  describePinfallOutcome,
  isPinfallOutcome,
  mostLikely,
  mult,
  edgeLabel,
  rtpLabel,
  tableOf,
  topMultiplier,
  type PinfallBet,
} from './pinfall-math';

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

/** Pinfall (GM-04) on the games kit: 8–16 rows × low / medium / high, DEMO credits only — no cash value. */
export function PinfallGame() {
  const auth = useAuth();
  const qc = useQueryClient();
  const gate = useGameGate();
  const seeds = useSeeds(SLUG);
  const reset = useResetCredits();
  const reduced = useReducedMotion();

  const [rows, setRows] = React.useState(DEFAULT_ROWS);
  const [risk, setRisk] = React.useState<PlinkoRisk>(DEFAULT_RISK);
  const [stake, setStake] = React.useState('1.00');
  const [mode, setMode] = React.useState<'manual' | 'auto'>('manual');
  const [draft, setDraft] = React.useState<AutoPlayDraft>(EMPTY_AUTO_DRAFT);
  /** The ball on the board (dropping, then at rest in its bucket). */
  const [ball, setBall] = React.useState<BallView | null>(null);
  /** The last ball whose animation has LANDED: everything that states a result reads this, never the raw response. */
  const [landed, setLanded] = React.useState<PinfallBet | null>(null);
  const [verifyId, setVerifyId] = React.useState<string | null>(null);
  const [seedsOpen, setSeedsOpen] = React.useState(false);
  /** The settled ball whose balance / history / nonce update waits for the landing (no early reveal, Q28). */
  const pending = React.useRef<PinfallBet | null>(null);
  const [locked, setLocked] = React.useState<BetFreeze | null>(null);
  const reveal = useRevealGate();
  const revealHold = React.useRef<(() => void) | null>(null);

  const syncSettled = React.useCallback(() => {
    const bet = pending.current;
    pending.current = null;
    if (bet) {
      applySettledBet(qc, SLUG, bet);
      setLanded(bet);
      setBall((b) => (b && b.id === bet.id ? { ...b, state: 'landed' } : b));
    }
    setLocked(null);
    reveal.end();
    revealHold.current?.();
    revealHold.current = null;
  }, [qc, reveal]);
  React.useEffect(
    () => () => {
      revealHold.current?.();
      // left the page mid-drop: the ball is settled on the server — sync balance + history now
      if (pending.current) applySettledBet(qc, SLUG, pending.current);
    },
    [qc],
  );

  const table = React.useMemo(() => tableOf(rows, risk), [rows, risk]);
  const top = React.useMemo(() => topMultiplier(rows, table), [rows, table]);
  const likely = React.useMemo(() => mostLikely(rows, table), [rows, table]);
  const rtp = React.useMemo(() => rtpLabel({ rows, risk }), [rows, risk]);
  const edge = React.useMemo(() => edgeLabel({ rows, risk }), [rows, risk]);
  const stakeOk = parseStake(stake);

  const animateTo = React.useCallback(
    (bet: PinfallBet) => {
      const o = bet.outcome;
      if (!isPinfallOutcome(o)) {
        // not in the published shape (cannot happen for a bet placed now): settle without a drawing
        syncSettled();
        return;
      }
      const view: BallView = { id: bet.id, path: o.path, bucket: o.bucket, rows: o.rows, state: reduced ? 'landed' : 'dropping' };
      setBall(view);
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

  const runner = useBetRunner<PinfallBet>(
    (idempotencyKey) =>
      gamesApi.placeBet<PinfallBet>(SLUG, { stake: stakeOk ?? stake, params: { rows, risk }, idempotencyKey }),
    {
      onSettled: (bet) => {
        pending.current = bet; // applied when the ball lands, never before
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

  const dropping = ball?.state === 'dropping';
  const busy = runner.busy || dropping;
  const frozen = busy ? locked : null;
  // Stake validation reads the balance captured when the ball was dropped while it is in flight (P5-Q28): the live credits
  // may already carry the settled ball, and a Max stake that returned less would flip to "Not enough DEMO credits" early.
  const balance = validationBalance(gate.credits, frozen);
  const limits = { min: INFO.minBet, max: INFO.maxBet, balance };
  const sProblem = stakeProblem(stake, limits);
  const canBet = gate.gate === 'ok' && sProblem === null && !busy;
  const shownGate = presentGate(gate, frozen);
  const displayLimits = { ...limits, balance: shownGate.credits?.balance ?? null };

  const startDrop = React.useCallback(() => {
    const prev = pending.current;
    if (prev) syncSettled(); // a previous landing never finished (throttled tab): apply it first
    setLocked(freezeBet(gate, stakeOk, prev?.balance));
    return runner.run();
  }, [gate, stakeOk, runner, syncSettled]);

  const auto = useAutoPlay(
    async () => {
      const bet = await startDrop();
      if (bet) return { net: bet.net };
      return runner.lastError()?.kind === 'reality_check' ? { stop: 'reality_check' as const } : null;
    },
    // pause after the ball has landed (auto-play waits for the landing, so the fall is not part of the gap)
    reduced ? 400 : 300,
    reveal,
  );

  const drop = React.useCallback(() => {
    if (!canBet || auto.running) return;
    void startDrop();
  }, [canBet, auto.running, startDrop]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isTyping(e.target) || mode !== 'manual') return;
      e.preventDefault();
      drop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drop, mode]);

  const onLanded = React.useCallback(
    (id: string) => {
      if (pending.current?.id === id) syncSettled();
    },
    [syncSettled],
  );

  const changeBoard = (next: { rows?: number; risk?: PlinkoRisk }) => {
    if (busy) return;
    if (next.rows !== undefined) setRows(next.rows);
    if (next.risk !== undefined) setRisk(next.risk);
    setBall(null); // a different board: the last ball no longer belongs on it
    if (runner.phase === 'failed') runner.reset();
  };

  const nextNonce = seeds.data?.active.nonce ?? null;
  const disabledInputs = busy || auto.running || gate.gate !== 'ok';
  const e = runner.phase === 'failed' ? runner.error : null;

  const ctaLabel =
    sProblem?.kind === 'above_max'
      ? 'Lower your bet to drop'
      : sProblem?.kind === 'insufficient'
        ? 'Not enough DEMO credits'
        : runner.phase === 'reconnecting'
          ? 'Reconnecting…'
          : busy
            ? 'Ball dropping…'
            : `Drop ball · ${formatAmount(stakeOk ?? '0')} DEMO`;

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
        onClick={drop}
        leadingIcon={<Play aria-hidden />}
        data-testid="pinfall-drop"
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
      <PanelNotice title="Time for your reality check">Answer the reminder to keep playing — it only appears between balls.</PanelNotice>
    ) : (
      <RefusalNotice error={e} title="This ball wasn’t dropped" />
    ));

  const insufficientBeforeBet =
    sProblem?.kind === 'insufficient' && gate.gate === 'ok' ? (
      <PanelNotice tone="warning" title="Not enough DEMO credits" actions={resetActions()}>
        {insufficientCopy(balance)}
      </PanelNotice>
    ) : sProblem?.kind === 'above_max' ? (
      <PanelNotice
        tone="danger"
        title={`Max bet is ${formatAmount(INFO.maxBet)} DEMO per ball`}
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

  const boardControls = (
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
        label="Bet per ball"
        helper="Each ball is a separate bet · it can land below 1×"
      />
      <Field label="Risk" disabled={disabledInputs}>
        <div role="radiogroup" aria-label="Risk" className="grid grid-cols-3 gap-1 rounded-md border border-border-subtle bg-bg-secondary p-1">
          {RISKS.map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              tabIndex={risk === r ? 0 : -1}
              aria-checked={risk === r}
              onKeyDown={(ev) => {
                // radiogroup keyboard pattern: arrows move the selection (and the focus) between Low · Medium · High
                if (disabledInputs || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) return;
                ev.preventDefault();
                const group = ev.currentTarget.parentElement;
                const step = ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 1;
                const next = RISKS[(RISKS.indexOf(risk) + step + RISKS.length) % RISKS.length]!;
                changeBoard({ risk: next });
                window.requestAnimationFrame(() => group?.querySelector<HTMLElement>(`[data-testid="pinfall-risk-${next}"]`)?.focus());
              }}
              disabled={disabledInputs}
              onClick={() => changeBoard({ risk: r })}
              data-testid={`pinfall-risk-${r}`}
              className={cn(
                'inline-flex h-11 items-center justify-center rounded-sm text-label-m text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-2 focus-visible:outline-border-focus disabled:text-text-disabled tablet:h-10',
                risk === r && 'border border-border-brand bg-brand-tint text-text-brand',
              )}
            >
              {RISK_LABEL[r]}
            </button>
          ))}
        </div>
      </Field>
      <Field label="Rows" disabled={disabledInputs}>
        <Select value={String(rows)} onValueChange={(v) => changeBoard({ rows: Number(v) })} disabled={disabledInputs}>
          <SelectTrigger size="l" aria-label="Rows" data-testid="pinfall-rows">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROW_OPTIONS.map((n) => (
              <SelectItem key={n} value={String(n)} description={`${n + 1} buckets`}>
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </>
  );

  const panel = (
    <BetPanel mode={mode} onModeChange={setMode}>
      {mode === 'manual' ? (
        <div className="flex flex-col gap-5">{boardControls}</div>
      ) : (
        <div className="flex flex-col gap-5">
          {boardControls}
          <AutoPlayPanel
            stake={stakeOk ?? ''}
            draft={draft}
            onDraftChange={setDraft}
            auto={auto}
            onStart={(cfg) => void auto.start(cfg)}
            disabled={!canBet && !auto.running}
            noun="ball"
          />
        </div>
      )}
      {mode === 'manual' && (
        <div className="hidden flex-col gap-2 tablet:flex">
          {cta()}
          <p className="flex items-center gap-1.5 text-caption text-text-secondary" data-testid="pinfall-caption">
            <Activity aria-hidden className="size-4 shrink-0 text-icon-brand" />
            {busy
              ? `1 ball in play · ${formatAmount(stakeOk ?? '0')} DEMO at risk`
              : landed
                ? `No balls in play · last ball paid ${formatAmount(landed.payout)} DEMO`
                : 'No balls in play · Space to drop'}
          </p>
        </div>
      )}
      <BeforeYouBet
        title="Before you drop"
        houseEdge={edge}
        rows={[
          { label: 'Board RTP', value: `${rtp}%` },
          { label: 'Top bucket', value: `${mult(top.multiplier)} · ${top.chance}% per ball` },
          { label: 'Most likely', value: `${mult(likely.from)} – ${mult(likely.to)} · ${likely.chance}%` },
          { label: 'Bet limits', value: `${formatAmount(INFO.minBet)} – ${formatAmount(INFO.maxBet)} DEMO` },
        ]}
        limits="Most balls land in the centre buckets, which pay back less than your bet."
      />
      {insufficientBeforeBet ?? refusal}
      <FairRefRow
        noun="ball"
        settledRef={runner.phase === 'reconnecting' || busy ? null : (landed?.ref ?? null)}
        nonce={landed && !busy ? landed.fairness.nonce : nextNonce}
        fixedBy="path fixed by your seeds"
        onVerify={landed ? () => setVerifyId(landed.id) : undefined}
      />
    </BetPanel>
  );

  const tilesDropping = busy;
  const stage = (
    <div className="flex h-full min-w-0 flex-col gap-4 rounded-xl border border-border-subtle bg-surface-default p-3 tablet:gap-5 tablet:p-5">
      <dl className="order-1 grid grid-cols-3 gap-2 tablet:grid-cols-4 tablet:gap-3" data-testid="pinfall-tiles">
        <StageTile
          label="Board"
          value={
            <>
              <span className="tablet:hidden">
                {rows} · {RISK_LABEL[risk]}
              </span>
              <span className="hidden tablet:inline">
                {rows} rows · {RISK_LABEL[risk]}
              </span>
            </>
          }
        />
        <StageTile
          label={
            <>
              <span className="tablet:hidden">In play</span>
              <span className="hidden tablet:inline">Balls in play</span>
            </>
          }
          value={tilesDropping ? '1' : '0'} tone={tilesDropping ? 'text-text-brand' : undefined} testId="pinfall-in-play" />
        <StageTile
          label="Stake at risk"
          value={<CreditsAmount value={tilesDropping ? (stakeOk ?? '0.00') : '0.00'} />}
          className="hidden tablet:flex"
        />
        {tilesDropping || !landed ? (
          <StageTile
            label="Previous ball"
            value={landed ? betMult(landed.multiplier) : '—'}
            tone={landed ? 'text-text-brand' : 'text-text-tertiary'}
            testId="pinfall-last"
          />
        ) : (
          <StageTile
            label="This ball"
            value={betMult(landed.multiplier)}
            sub={<CreditsAmount value={landed.net} signed tone="net" />}
            tone="text-text-brand"
            testId="pinfall-last"
          />
        )}
      </dl>
      {landed && !busy && ball?.state === 'landed' && ball.rows === rows && (
        <BallBanner bet={landed} onVerify={() => setVerifyId(landed.id)} className="order-3 tablet:order-2" />
      )}
      {runner.phase === 'reconnecting' && (
        <p className="order-2 rounded-lg border border-status-warning bg-status-warning-tint px-3 py-2 text-caption text-text-warning" role="status">
          Connection lost — your ball is held on the server. Retrying with the same request (attempt {runner.attempt} of {runner.maxAttempts}).
        </p>
      )}
      <PinfallBoard
        className="order-2 tablet:order-3"
        rows={rows}
        risk={risk}
        ball={ball}
        onLanded={onLanded}
        landedLabel={landed && ball?.state === 'landed' ? `Landed in ${mult(table[ball.bucket] ?? '0')} · paid ${formatAmount(landed.payout)} DEMO` : undefined}
      />
    </div>
  );

  return (
    <>
      <GameLayout
        slug={SLUG}
        title="Pinfall"
        mechanic="Plinko · 8–16 rows"
        edgeLabel={`${edge}%`}
        icon={Activity}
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
            <MobileBetBar summary={`${rows} rows · ${RISK_LABEL[risk]} · top ${mult(top.multiplier)}`}>{cta()}</MobileBetBar>
          ) : undefined
        }
        below={
          <div id="my-bets" className="scroll-mt-24">
            <RecentBalls onSelect={(b) => setVerifyId(b.id)} />
          </div>
        }
        aside={
          <HowItWorksCard
            slug={SLUG}
            intro="Drop a ball through 8–16 rows of pegs. At every peg it bounces left or right with equal chance and lands in a bucket; that bucket’s multiplier sets your payout. Edge buckets are rare and pay the most."
            rows={[
              { label: 'Payout', value: 'bet × bucket multiplier' },
              { label: 'This board', value: `${rows} rows · ${RISK_LABEL[risk]} · RTP ${rtp}%` },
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
        describeOutcome={(o) => describePinfallOutcome(o)}
        noun="ball"
        formula="One uniformInt(0, 1) per row on the HMAC-SHA256(server seed, “client seed:nonce:cursor”) bytes — 0 = left, 1 = right; the bucket is the number of rights."
      />
    </>
  );
}
