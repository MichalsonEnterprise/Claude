'use client';

import type { WheelRisk } from '@gp/shared/fair';
import { formatAmount, money } from '@gp/shared/money';
import { useQueryClient } from '@tanstack/react-query';
import { Activity, FerrisWheel, LogIn, RotateCw, RotateCcw } from 'lucide-react';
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
import {
  InstantResultBanner,
  RecentStrip,
  StageTile,
  netTone,
  returnedOf,
} from '@/components/games/kit/instant-stage';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { authKeys } from '@/lib/api/auth';
import { applySettledBet, gameKeys, gamesApi, useResetCredits, useSeeds } from '@/lib/api/games';
import { rgKeys } from '@/lib/api/rg-history';
import { useAuth } from '@/lib/auth';
import { MQ, useMediaQuery } from '@/lib/hooks/use-media-query';
import { cn } from '@/lib/utils';

import {
  DEFAULT_RISK,
  DEFAULT_SEGMENTS,
  INFO,
  RISKS,
  RISK_LABEL,
  SEGMENT_OPTIONS,
  SLUG,
  TONE_DOT,
  compactPct,
  describeWheelOutcome,
  fmtMult,
  isWheelOutcome,
  ringName,
  ringStats,
  spinLabel,
  tierChance,
  winTally,
  type FortuneBet,
} from './ring-math';
import { RING_ROUTES } from './routes';
import { FortuneWheel, type SpinView } from './ring-wheel';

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

/** Legend under the ring: every multiplier of the ring with its segment count and exact chance (the landed tier is ringed). */
export function RingLegend({
  risk,
  segments,
  landedMultiplier,
  className,
}: {
  risk: WheelRisk;
  segments: number;
  landedMultiplier?: string | null;
  className?: string;
}) {
  const stats = React.useMemo(() => ringStats(risk, segments), [risk, segments]);
  return (
    <ul className={cn('flex flex-wrap justify-center gap-2', className)} aria-label={`Every multiplier of the ${ringName(risk, segments)} ring`} data-testid="ring-legend">
      {stats.tiers.map((t) => {
        const hit = landedMultiplier !== null && landedMultiplier !== undefined && money(landedMultiplier).eq(money(t.multiplier));
        return (
          <li
            key={t.multiplier}
            className={cn(
              'inline-flex min-h-8 items-center gap-2 rounded-full border bg-bg-secondary px-3 py-1 text-caption tabular-nums',
              hit ? 'border-border-focus ring-1 ring-border-focus' : 'border-border-default',
            )}
            data-tone={t.tone}
            data-landed={hit ? 'true' : undefined}
          >
            <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', TONE_DOT[t.tone])} />
            <strong className="text-label-m text-text-primary">{fmtMult(t.multiplier)}</strong>
            <span className="text-text-secondary">
              <span className="tablet:hidden">
                {t.count}/{segments} · {compactPct(t.chance)}%
              </span>
              <span className="hidden tablet:inline">
                {t.count} of {segments} · {t.chance}%
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Recent results of the wheel (the shared strip with the Fortune Ring wording). */
function RecentSpins({ id, onSelect, className }: { id: string; onSelect?: (b: FortuneBet) => void; className?: string }) {
  return (
    <RecentStrip<FortuneBet>
      slug={SLUG}
      id={id}
      noun="spin"
      nounPlural="spins"
      include={(b) => isWheelOutcome(b.outcome)}
      subtitle={(items) => {
        const first = items[0] && isWheelOutcome(items[0].outcome) ? items[0].outcome : null;
        const same =
          !!first &&
          items.every(
            (b) =>
              isWheelOutcome(b.outcome) &&
              b.outcome.risk === first.risk &&
              b.outcome.segments === first.segments &&
              b.stake === items[0]!.stake,
          );
        return `Your last ${items.length} spin${items.length === 1 ? '' : 's'}${same && first ? ` · ${ringName(first.risk, first.segments)} · ${formatAmount(items[0]!.stake)} each` : ''}`;
      }}
      pill={spinLabel}
      note={(items) => {
        const t = winTally(items);
        const r = returnedOf(items);
        return `Won ${t.won} of ${t.total} · returned ${r.returned} DEMO on ${r.staked} staked — every spin is independent of the last and set by your seeds.`;
      }}
      viewAllHref={RING_ROUTES.mySpins}
      onSelect={onSelect}
      className={className}
    />
  );
}

/** Fortune Ring (GM-06) on the games kit: risk × 10–50 segments, DEMO credits only — no cash value. */
export function FortuneRingGame() {
  const auth = useAuth();
  const qc = useQueryClient();
  const gate = useGameGate();
  const seeds = useSeeds(SLUG);
  const reset = useResetCredits();
  const reduced = useReducedMotion();
  const wide = useMediaQuery(MQ.tablet, true);

  const [risk, setRisk] = React.useState<WheelRisk>(DEFAULT_RISK);
  const [segments, setSegments] = React.useState(DEFAULT_SEGMENTS);
  const [stake, setStake] = React.useState('10.00');
  const [mode, setMode] = React.useState<'manual' | 'auto'>('manual');
  const [draft, setDraft] = React.useState<AutoPlayDraft>(EMPTY_AUTO_DRAFT);
  /** The spin on the wheel (turning, then at rest on its segment). */
  const [spin, setSpin] = React.useState<SpinView | null>(null);
  /** The last spin whose animation has LANDED: everything that states a result reads this, never the raw response. */
  const [landed, setLanded] = React.useState<FortuneBet | null>(null);
  const [verifyId, setVerifyId] = React.useState<string | null>(null);
  const [seedsOpen, setSeedsOpen] = React.useState(false);
  /** The settled spin whose balance / history / nonce update waits for the landing (no early reveal, Q28). */
  const pending = React.useRef<FortuneBet | null>(null);
  const [locked, setLocked] = React.useState<BetFreeze | null>(null);
  const reveal = useRevealGate();
  const revealHold = React.useRef<(() => void) | null>(null);

  const syncSettled = React.useCallback(() => {
    const bet = pending.current;
    pending.current = null;
    if (bet) {
      applySettledBet(qc, SLUG, bet);
      setLanded(bet);
      setSpin((s) => (s && s.id === bet.id ? { ...s, state: 'landed' } : s));
    }
    setLocked(null);
    reveal.end();
    revealHold.current?.();
    revealHold.current = null;
  }, [qc, reveal]);
  React.useEffect(
    () => () => {
      revealHold.current?.();
      // left the page mid-spin: the spin is settled on the server — sync balance + history now
      if (pending.current) applySettledBet(qc, SLUG, pending.current);
    },
    [qc],
  );

  const stats = React.useMemo(() => ringStats(risk, segments), [risk, segments]);
  const stakeOk = parseStake(stake);

  const animateTo = React.useCallback(
    (bet: FortuneBet) => {
      const o = bet.outcome;
      if (!isWheelOutcome(o)) {
        // not in the published shape (cannot happen for a bet placed now): settle without a drawing
        syncSettled();
        return;
      }
      const view: SpinView = {
        id: bet.id,
        risk: o.risk,
        segments: o.segments,
        segment: o.segment,
        multiplier: o.multiplier,
        payout: bet.payout,
        net: bet.net,
        state: reduced ? 'landed' : 'spinning',
      };
      setSpin(view);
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

  const runner = useBetRunner<FortuneBet>(
    (idempotencyKey) =>
      gamesApi.placeBet<FortuneBet>(SLUG, { stake: stakeOk ?? stake, params: { risk, segments }, idempotencyKey }),
    {
      onSettled: (bet) => {
        pending.current = bet; // applied when the ring has stopped, never before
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

  const spinning = spin?.state === 'spinning';
  const busy = runner.busy || spinning;
  const frozen = busy ? locked : null;
  // Stake validation reads the balance captured when the spin started while it is in flight (P5-Q28): the live credits
  // may already carry the settled spin, and a Max stake that lost would flip to "Not enough DEMO credits" early.
  const balance = validationBalance(gate.credits, frozen);
  const limits = { min: INFO.minBet, max: INFO.maxBet, balance };
  const sProblem = stakeProblem(stake, limits);
  const canBet = gate.gate === 'ok' && sProblem === null && !busy;
  const shownGate = presentGate(gate, frozen);
  const displayLimits = { ...limits, balance: shownGate.credits?.balance ?? null };

  const startSpin = React.useCallback(() => {
    const prev = pending.current;
    if (prev) syncSettled(); // a previous landing never finished (throttled tab): apply it first
    setLocked(freezeBet(gate, stakeOk, prev?.balance));
    return runner.run();
  }, [gate, stakeOk, runner, syncSettled]);

  const auto = useAutoPlay(
    async () => {
      const bet = await startSpin();
      if (bet) return { net: bet.net };
      return runner.lastError()?.kind === 'reality_check' ? { stop: 'reality_check' as const } : null;
    },
    // pause after the ring has stopped (auto-play waits for the landing, so the spin is not part of the gap)
    reduced ? 400 : 300,
    reveal,
  );

  const doSpin = React.useCallback(() => {
    if (!canBet || auto.running) return;
    void startSpin();
  }, [canBet, auto.running, startSpin]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isTyping(e.target) || mode !== 'manual') return;
      e.preventDefault();
      doSpin();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doSpin, mode]);

  const onLanded = React.useCallback(
    (id: string) => {
      if (pending.current?.id === id) syncSettled();
    },
    [syncSettled],
  );

  const changeRing = (next: { risk?: WheelRisk; segments?: number }) => {
    if (busy) return;
    if (next.risk !== undefined) setRisk(next.risk);
    if (next.segments !== undefined) setSegments(next.segments);
    setSpin(null); // a different ring: the last spin no longer belongs on it
    if (runner.phase === 'failed') runner.reset();
  };

  const nextNonce = seeds.data?.active.nonce ?? null;
  const disabledInputs = busy || auto.running || gate.gate !== 'ok';
  const e = runner.phase === 'failed' ? runner.error : null;
  const hasLanded = landed !== null && !busy;

  const ctaLabel =
    sProblem?.kind === 'above_max'
      ? 'Lower your bet to spin'
      : sProblem?.kind === 'insufficient'
        ? 'Not enough DEMO credits'
        : runner.phase === 'reconnecting'
          ? 'Reconnecting…'
          : busy
            ? 'Spinning…'
            : `${hasLanded ? 'Spin again' : 'Spin'} · ${formatAmount(stakeOk ?? '0')} DEMO`;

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
        onClick={doSpin}
        leadingIcon={<RotateCw aria-hidden />}
        data-testid="ring-spin"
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
      <PanelNotice title="Time for your reality check">Answer the reminder to keep playing — it only appears between spins.</PanelNotice>
    ) : (
      <RefusalNotice error={e} title="This spin wasn’t placed" />
    ));

  const insufficientBeforeBet =
    sProblem?.kind === 'insufficient' && gate.gate === 'ok' ? (
      <PanelNotice tone="warning" title="Not enough DEMO credits" actions={resetActions()}>
        {insufficientCopy(balance)}
      </PanelNotice>
    ) : sProblem?.kind === 'above_max' ? (
      <PanelNotice
        tone="danger"
        title={`Max bet is ${formatAmount(INFO.maxBet)} DEMO per spin`}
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

  const ringControls = (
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
        label="Bet per spin"
        helper={spinning ? 'Locked while the ring is spinning' : 'Each spin is a separate bet · half the ring or more can pay 0.00×'}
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
                changeRing({ risk: next });
                window.requestAnimationFrame(() => group?.querySelector<HTMLElement>(`[data-testid="ring-risk-${next}"]`)?.focus());
              }}
              disabled={disabledInputs}
              onClick={() => changeRing({ risk: r })}
              data-testid={`ring-risk-${r}`}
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
      <Field label="Segments" disabled={disabledInputs}>
        <Select value={String(segments)} onValueChange={(v) => changeRing({ segments: Number(v) })} disabled={disabledInputs}>
          <SelectTrigger size="l" aria-label="Segments" data-testid="ring-segments">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SEGMENT_OPTIONS.map((n) => (
              <SelectItem key={n} value={String(n)} description={`${ringStats(risk, n).noWin.count} of ${n} pay 0.00×`}>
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
      <div className="flex flex-col gap-5">
        {ringControls}
        {mode === 'auto' && (
          <AutoPlayPanel
            stake={stakeOk ?? ''}
            draft={draft}
            onDraftChange={setDraft}
            auto={auto}
            onStart={(cfg) => void auto.start(cfg)}
            disabled={!canBet && !auto.running}
            noun="spin"
          />
        )}
      </div>
      {mode === 'manual' && (
        <div className="hidden flex-col gap-2 tablet:flex">
          {cta()}
          <p className="flex items-center gap-1.5 text-caption text-text-secondary" data-testid="ring-caption">
            <Activity aria-hidden className="size-4 shrink-0 text-icon-brand" />
            {busy
              ? `1 spin in play · ${formatAmount(stakeOk ?? '0')} DEMO at risk`
              : hasLanded
                ? `Ready for the next spin · last spin paid ${formatAmount(landed.payout)} DEMO`
                : 'Ready for the next spin · Space to spin'}
          </p>
        </div>
      )}
      <BeforeYouBet
        title="Before you spin"
        houseEdge={INFO.houseEdgePercent}
        rows={[
          { label: 'Return to player', value: `${stats.rtp}%` },
          {
            label: 'Top multiplier',
            value: `${fmtMult(stats.top.multiplier)} · ${stats.top.chance}% chance`,
          },
          { label: 'No-win segments', value: `${stats.noWin.count} of ${stats.segments} · ${stats.noWin.chance}%` },
          { label: 'Bet limits', value: `${formatAmount(INFO.minBet)} – ${formatAmount(INFO.maxBet)} DEMO` },
        ]}
        limits={
          stats.noWin.count > 0
            ? `${stats.noWin.count} of ${stats.segments} segments (${stats.noWin.chance}%) pay 0.00×.`
            : 'Every segment pays back at least part of the bet.'
        }
      />
      {insufficientBeforeBet ?? refusal}
      <FairRefRow
        noun="spin"
        settledRef={runner.phase === 'reconnecting' || busy ? null : (landed?.ref ?? null)}
        nonce={landed && !busy ? landed.fairness.nonce : nextNonce}
        fixedBy="result fixed by your seeds"
        onVerify={landed ? () => setVerifyId(landed.id) : undefined}
      />
    </BetPanel>
  );

  const shown = !busy && spin?.state === 'landed' && landed && spin.id === landed.id ? landed : null;
  const shownOutcome = shown && isWheelOutcome(shown.outcome) ? shown.outcome : null;

  // one "Recent results" strip: under the stage on mobile (Figma), in the lower row from 768 up
  const recent = (
    <div id="my-bets" className="scroll-mt-24">
      <RecentSpins id="fr-recent" onSelect={(b) => setVerifyId(b.id)} />
    </div>
  );

  const stage = (
    <div className="flex h-full min-w-0 flex-col gap-4 rounded-xl border border-border-subtle bg-surface-default p-3 tablet:gap-5 tablet:p-5">
      <dl className="grid grid-cols-3 gap-2 tablet:grid-cols-[1.4fr_1fr_1fr_1fr] tablet:gap-3" data-testid="ring-tiles">
        <StageTile
          label="Ring"
          value={
            <>
              <span className="tablet:hidden">
                {RISK_LABEL[risk]} · {segments}
              </span>
              <span className="hidden tablet:inline">{ringName(risk, segments)}</span>
            </>
          }
        />
        <StageTile label="Stake" value={<CreditsAmount value={stakeOk ?? '0.00'} />} />
        {shown ? (
          <StageTile
            label="Result"
            value={
              <>
                {fmtMult(shown.multiplier)} <span className="hidden tablet:inline">· <CreditsAmount value={shown.net} signed unit={false} /></span>
              </>
            }
            tone={netTone(shown.net)}
            testId="ring-status"
          />
        ) : (
          <StageTile
            label="Status"
            value={busy ? 'Spinning…' : 'Ready'}
            tone={busy ? 'text-text-info' : undefined}
            testId="ring-status"
          />
        )}
        {shown ? (
          <StageTile label="Paid to balance" value={<CreditsAmount value={shown.payout} />} className="hidden tablet:flex" testId="ring-last" />
        ) : (
          <StageTile
            label="Previous spin"
            value={landed ? spinLabel(landed) : '—'}
            tone={landed ? 'text-text-brand' : 'text-text-tertiary'}
            className="hidden tablet:flex"
            testId="ring-last"
          />
        )}
      </dl>

      {runner.phase === 'reconnecting' && (
        <p className="rounded-lg border border-status-warning bg-status-warning-tint px-3 py-2 text-caption text-text-warning" role="status">
          Connection lost — your spin is held on the server. Retrying with the same request (attempt {runner.attempt} of {runner.maxAttempts}).
        </p>
      )}

      {shown && (
        <InstantResultBanner
          bet={shown}
          noun="spin"
          detail={
            shownOutcome
              ? `Fortune Ring · segment ${shownOutcome.segment + 1} of ${shownOutcome.segments} · ${fmtMult(shownOutcome.multiplier)} · chance ${tierChance(shownOutcome)}%`
              : 'Fortune Ring'
          }
          onVerify={() => setVerifyId(shown.id)}
          className="mx-auto tablet:max-w-[520px]"
        />
      )}

      <FortuneWheel
        loading={gate.gate === 'loading' && !gate.credits}
        risk={risk}
        segments={segments}
        spin={spin}
        durationMs={reduced ? 0 : GAME_MOTION.wheelSpin}
        onLanded={onLanded}
      />
      <RingLegend risk={risk} segments={segments} landedMultiplier={shownOutcome?.multiplier ?? null} />
      {!wide && recent}
    </div>
  );

  return (
    <>
      <GameLayout
        slug={SLUG}
        title="Fortune Ring"
        mechanic="Wheel · low / medium / high risk"
        icon={FerrisWheel}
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
            <MobileBetBar summary={`${ringName(risk, segments)} · top ${fmtMult(stats.top.multiplier)}`}>{cta()}</MobileBetBar>
          ) : undefined
        }
        below={wide ? recent : undefined}
        aside={
          <HowItWorksCard
            slug={SLUG}
            intro="Pick a risk level and a ring size, then spin. The segment under the pointer sets your payout. Every ring is published with its full segment list, so you can check the odds before you play."
            rows={[
              { label: 'Payout', value: 'bet × segment multiplier' },
              {
                label: 'This ring',
                value: `${ringName(risk, segments)} · RTP ${stats.rtp}%`,
              },
              ...(stakeOk && money(stakeOk).gt(0)
                ? [{ label: 'Top win', value: `${payoutPreview(stakeOk, stats.top.multiplier)} DEMO on ${formatAmount(stakeOk)}` }]
                : []),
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
        describeOutcome={(o) => describeWheelOutcome(o)}
        noun="spin"
        formula="segment = uniformInt(0, n − 1) on the HMAC-SHA256(server seed, “client seed:nonce:0”) bytes — the first 4 bytes mod n (rejecting the top 2³² mod n values); payout = bet × the multiplier published for that segment."
      />
    </>
  );
}
