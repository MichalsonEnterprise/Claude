'use client';

import { formatAmount, money } from '@gp/shared/money';
import { useQueryClient } from '@tanstack/react-query';
import { Crosshair, LogIn, Percent, Play, RotateCcw, Rocket } from 'lucide-react';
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
  ResultBanner,
  SeedDisplay,
  VerifyDrawer,
  freezeBet,
  insufficientCopy,
  parseStake,
  payoutPreview,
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
import { Field, InputControl, InputGroup } from '@/components/ui/input';
import { authKeys } from '@/lib/api/auth';
import { applySettledBet, gameKeys, gamesApi, useResetCredits, useSeeds } from '@/lib/api/games';
import { rgKeys } from '@/lib/api/rg-history';
import { useAuth } from '@/lib/auth';

import { LiveOdds, MobileOddsTiles, RecentRounds } from './skyline-parts';
import { SkylineScene, type RollView } from './skyline-scene';
import {
  DEFAULT_TARGET,
  INFO,
  SLUG,
  TARGET_RANGE_TEXT,
  canonicalTarget,
  describeSkylineOutcome,
  exampleLine,
  isSkylineOutcome,
  multLabel,
  sanitizeTargetInput,
  stepTarget,
  targetProblem,
  targetProblemMessage,
  winChanceLabel,
  type SkylineBet,
} from './skyline-math';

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
    !!el.closest('[role="dialog"]')
  );
}

/** Skyline (GM-05) on the games kit: a target multiplier, win chance 99 ÷ target, DEMO credits only — no cash value. */
export function SkylineGame() {
  const auth = useAuth();
  const qc = useQueryClient();
  const gate = useGameGate();
  const seeds = useSeeds(SLUG);
  const reset = useResetCredits();
  const reduced = useReducedMotion();

  const [targetText, setTargetText] = React.useState(DEFAULT_TARGET);
  const [stake, setStake] = React.useState('10.00');
  const [mode, setMode] = React.useState<'manual' | 'auto'>('manual');
  const [draft, setDraft] = React.useState<AutoPlayDraft>(EMPTY_AUTO_DRAFT);
  /** The roll on the stage (counting up, then at rest). */
  const [roll, setRoll] = React.useState<RollView | null>(null);
  /** The last round whose animation has LANDED — every statement of a result reads this, never the raw response. */
  const [landed, setLanded] = React.useState<SkylineBet | null>(null);
  const [verifyId, setVerifyId] = React.useState<string | null>(null);
  const [seedsOpen, setSeedsOpen] = React.useState(false);
  const pending = React.useRef<SkylineBet | null>(null);
  const [locked, setLocked] = React.useState<BetFreeze | null>(null);
  const reveal = useRevealGate();
  const revealHold = React.useRef<(() => void) | null>(null);

  const syncSettled = React.useCallback(() => {
    const bet = pending.current;
    pending.current = null;
    if (bet) {
      applySettledBet(qc, SLUG, bet);
      setLanded(bet);
      setRoll((r) => (r && r.id === bet.id ? { ...r, state: 'landed' } : r));
    }
    setLocked(null);
    reveal.end();
    revealHold.current?.();
    revealHold.current = null;
  }, [qc, reveal]);
  React.useEffect(
    () => () => {
      revealHold.current?.();
      if (pending.current) applySettledBet(qc, SLUG, pending.current);
    },
    [qc],
  );

  const tProblem = targetProblem(targetText);
  const target = canonicalTarget(targetText);
  const chance = target ? winChanceLabel(target) : null;
  const stakeOk = parseStake(stake);

  const animateTo = React.useCallback(
    (bet: SkylineBet) => {
      const o = bet.outcome;
      if (!isSkylineOutcome(o)) {
        syncSettled();
        return;
      }
      setRoll({
        id: bet.id,
        result: o.result,
        target: o.target,
        win: bet.win === true,
        payout: bet.payout,
        state: reduced ? 'landed' : 'rolling',
      });
      if (reduced) {
        syncSettled(); // instant result: nothing to hide
        return;
      }
      reveal.begin();
      revealHold.current?.();
      revealHold.current = holdRealityCheck();
    },
    [reduced, reveal, syncSettled],
  );

  const runner = useBetRunner<SkylineBet>(
    (idempotencyKey) =>
      gamesApi.placeBet<SkylineBet>(SLUG, { stake: stakeOk ?? stake, params: { target: target ?? targetText }, idempotencyKey }),
    {
      onSettled: (bet) => {
        pending.current = bet; // applied when the readout has landed, never before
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

  const rolling = roll?.state === 'rolling';
  const busy = runner.busy || rolling;
  const frozen = busy ? locked : null;
  // P5-Q28: while a round is in flight the stake is validated against the balance captured when it started.
  const balance = validationBalance(gate.credits, frozen);
  const limits = { min: INFO.minBet, max: INFO.maxBet, balance };
  const sProblem = stakeProblem(stake, limits);
  const valid = tProblem === null;
  const canBet = gate.gate === 'ok' && valid && sProblem === null && !busy;
  const shownGate = presentGate(gate, frozen);
  const displayLimits = { ...limits, balance: shownGate.credits?.balance ?? null };
  const stakeValid = stakeOk !== null && (sProblem === null || sProblem.kind === 'insufficient');
  const payout = target && stakeValid ? payoutPreview(stakeOk, target) : null;

  const startRound = React.useCallback(() => {
    const prev = pending.current;
    if (prev) syncSettled();
    setLocked(freezeBet(gate, stakeOk, prev?.balance));
    return runner.run();
  }, [gate, stakeOk, runner, syncSettled]);

  const auto = useAutoPlay(
    async () => {
      const bet = await startRound();
      if (bet) return { net: bet.net };
      return runner.lastError()?.kind === 'reality_check' ? { stop: 'reality_check' as const } : null;
    },
    reduced ? 400 : 300,
    reveal,
  );

  const place = React.useCallback(() => {
    if (!canBet || auto.running) return;
    void startRound();
  }, [canBet, auto.running, startRound]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isTyping(e.target) || mode !== 'manual') return;
      e.preventDefault();
      place();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [place, mode]);

  const onLanded = React.useCallback(
    (id: string) => {
      if (pending.current?.id === id) syncSettled();
    },
    [syncSettled],
  );

  const changeTarget = (next: string) => {
    if (busy) return;
    setTargetText(next);
    setRoll(null); // the scene follows the new target line; the last result stays in the banner
    if (runner.phase === 'failed') runner.reset();
  };

  const nextNonce = seeds.data?.active.nonce ?? null;
  const disabledInputs = busy || auto.running || gate.gate !== 'ok';
  const e = runner.phase === 'failed' ? runner.error : null;

  const ctaLabel = !valid
    ? 'Set a target from 1.01× to bet'
    : sProblem?.kind === 'above_max'
      ? 'Lower your bet to play'
      : sProblem?.kind === 'insufficient'
        ? 'Not enough DEMO credits'
        : runner.phase === 'reconnecting'
          ? 'Reconnecting…'
          : busy
            ? 'Rolling…'
            : `Bet ${formatAmount(stakeOk ?? '0')} DEMO`;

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
        data-testid="skyline-bet"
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
      <PanelNotice title="Time for your reality check">Answer the reminder to keep playing — it only appears between rounds.</PanelNotice>
    ) : (
      <RefusalNotice error={e} title="This round wasn’t placed" />
    ));

  const insufficientBeforeBet =
    sProblem?.kind === 'insufficient' && gate.gate === 'ok' ? (
      <PanelNotice tone="warning" title="Not enough DEMO credits" actions={resetActions()}>
        {insufficientCopy(balance)}
      </PanelNotice>
    ) : sProblem?.kind === 'above_max' ? (
      <PanelNotice
        tone="danger"
        title={`Max bet is ${formatAmount(INFO.maxBet)} DEMO per round`}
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
  const targetError = tProblem && targetText !== '' ? targetProblemMessage(tProblem) : null;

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
        helper="Paid out only if the result reaches your target"
      />
      <Field
        label="Target multiplier"
        helper={`Any target from ${TARGET_RANGE_TEXT}`}
        error={targetError ?? undefined}
        disabled={disabledInputs}
      >
        <InputGroup size="l" className="h-14">
          <Crosshair aria-hidden className="size-5 shrink-0 text-icon-muted" />
          <InputControl
            value={targetText}
            inputMode="decimal"
            autoComplete="off"
            onChange={(ev) => changeTarget(sanitizeTargetInput(ev.target.value))}
            onBlur={() => {
              const c = canonicalTarget(targetText);
              if (c && c !== targetText) setTargetText(c);
            }}
            onKeyDown={(ev) => {
              if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
                ev.preventDefault();
                changeTarget(stepTarget(targetText, ev.key === 'ArrowUp' ? 1 : -1, ev.shiftKey ? 100 : 10));
              }
            }}
            aria-label="Target multiplier"
            className="text-number-m"
            data-testid="skyline-target"
          />
          <span className="text-label-m text-text-tertiary">×</span>
        </InputGroup>
      </Field>
      <Field label="Win chance" helper="Win chance = 99 ÷ target (updates as you type)">
        <InputGroup size="l" className="opacity-70">
          <Percent aria-hidden className="size-5 shrink-0 text-icon-muted" />
          <InputControl value={chance ?? '—'} readOnly aria-readonly aria-label="Win chance in percent" className="text-number-m" data-testid="skyline-chance" />
          <span className="text-label-m text-text-tertiary">%</span>
        </InputGroup>
      </Field>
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
            noun="round"
          />
        )}
      </div>
      {mode === 'manual' && (
        <div className="hidden flex-col gap-2 tablet:flex">
          {cta()}
          <p className="text-center text-caption text-text-tertiary" data-testid="skyline-caption">
            {landed && !landed.win && !busy
              ? `A loss doesn’t make a win “due” — the next round is still ${chance ?? '—'}%.`
              : 'Space to bet · ↑ ↓ moves the target by 0.10× · results settle on the server'}
          </p>
        </div>
      )}
      <BeforeYouBet
        houseEdge={INFO.houseEdgePercent}
        rows={[
          {
            label: 'Payout on win',
            value: payout && target ? (
              <>
                <CreditsAmount value={payout} /> ({multLabel(target)})
              </>
            ) : (
              '—'
            ),
          },
          { label: 'Win chance', value: chance ? `${chance}%` : '—' },
          { label: 'Bet limits', value: `${formatAmount(INFO.minBet)} – ${formatAmount(INFO.maxBet)} DEMO` },
        ]}
        limits="A higher target pays more but wins less often."
      />
      {insufficientBeforeBet ?? refusal}
      <FairRefRow
        noun="round"
        settledRef={runner.phase === 'reconnecting' || busy ? null : (landed?.ref ?? null)}
        nonce={landed && !busy ? landed.fairness.nonce : nextNonce}
        fixedBy="result fixed by your seeds"
        onVerify={landed ? () => setVerifyId(landed.id) : undefined}
      />
    </BetPanel>
  );

  const result =
    landed && !busy ? (
      <ResultBanner
        bet={landed}
        headline={landed.win ? undefined : 'No win this round'}
        detail={
          isSkylineOutcome(landed.outcome)
            ? landed.win
              ? `Skyline · result ${multLabel(landed.outcome.result)} ≥ target ${multLabel(landed.outcome.target)} · ${formatAmount(landed.stake)} × ${landed.outcome.target}`
              : `Skyline · result ${multLabel(landed.outcome.result)} is below your ${multLabel(landed.outcome.target)} target`
            : 'Skyline'
        }
        onVerify={() => setVerifyId(landed.id)}
      />
    ) : null;

  const stage = (
    <div className="flex h-full min-w-0 flex-col gap-4 rounded-xl border border-border-subtle bg-surface-default p-3 tablet:gap-5 tablet:p-5">
      <MobileOddsTiles target={target} chance={chance} payout={payout} />
      <SkylineScene
        loading={gate.gate === 'loading' && !gate.credits}
        roll={roll}
        target={target}
        winChance={chance}
        onLanded={onLanded}
      />
      {runner.phase === 'reconnecting' && (
        <p className="rounded-lg border border-status-warning bg-status-warning-tint px-3 py-2 text-caption text-text-warning" role="status">
          Connection lost — your round is held on the server. Retrying with the same request (attempt {runner.attempt} of {runner.maxAttempts}).
        </p>
      )}
      {result}
      <LiveOdds target={target} chance={chance} payout={payout} stake={stakeOk} className="hidden tablet:flex" />
      {landed && !busy && (
        <p className="mx-auto flex max-w-full items-start gap-2 rounded-full border border-border-subtle bg-bg-secondary px-4 py-2 text-caption text-text-secondary" data-testid="skyline-independent">
          Each result is independent — raising your bet after a loss does not improve your odds.
        </p>
      )}
    </div>
  );

  return (
    <>
      <GameLayout
        slug={SLUG}
        title="Skyline"
        mechanic="Limbo · target multiplier"
        icon={Rocket}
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
            <MobileBetBar
              summary={payout && target ? <>Target {multLabel(target)} · pays <CreditsAmount value={payout} /></> : 'Set a valid target and bet'}
            >
              {cta()}
            </MobileBetBar>
          ) : undefined
        }
        below={
          <div id="my-bets" className="scroll-mt-24">
            <RecentRounds onSelect={(b) => setVerifyId(b.id)} />
          </div>
        }
        aside={
          <HowItWorksCard
            slug={SLUG}
            intro="Pick a target multiplier and place your bet. A single result is drawn from your seeds; if it reaches your target you win bet × target, otherwise the stake is lost."
            rows={[
              { label: 'Win chance', value: target ? `99 ÷ target (${multLabel(target)} → ${chance}%)` : '99 ÷ target' },
              { label: 'Example', value: exampleLine() },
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
        describeOutcome={(o) => describeSkylineOutcome(o)}
        noun="round"
        formula="result = floor(99 · 2⁵² ÷ (2⁵² − H)) ÷ 100 with H = the first 52 bits of the HMAC-SHA256(server seed, “client seed:nonce:0”) bytes; a result at or above your target wins."
      />
    </>
  );
}
