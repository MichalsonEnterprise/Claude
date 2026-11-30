'use client';

import type { WheelRisk } from '@gp/shared/fair';
import { money } from '@gp/shared/money';
import { CircleCheck, Loader2 } from 'lucide-react';
import * as React from 'react';

import { CreditsAmount } from '@/components/games/kit';
import { netClassOf } from '@/components/games/kit/instant-stage';
import { DemoBadge } from '@/components/ui/demo-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

import {
  RISK_LABEL,
  R_HUB,
  R_RIM,
  TONE_FILL,
  WHEEL_C,
  fmtMult,
  landingRotation,
  layoutOf,
  ringName,
  secondsLeft,
  segmentPaths,
  segmentTones,
} from './ring-math';

/** The spin on the wheel: the server's segment and whether the ring is still turning towards it. */
export interface SpinView {
  id: string;
  risk: WheelRisk;
  segments: number;
  /** 0-based segment index the server settled. */
  segment: number;
  multiplier: string;
  /** Payout of the spin in DEMO credits (shown in the centre once landed). */
  payout: string;
  /** Net result (payout − stake): only a positive net is a win. */
  net: string;
  state: 'spinning' | 'landed';
}

/** Full turns of every animated spin — the same for a win and a loss. */
const TURNS = 5;

/**
 * Fortune Ring wheel (GM-06): an SVG ring of 10–50 coloured segments, a fixed pointer at the top and a centre readout.
 * The ring only REVEALS a segment the server already settled from the seeds: a spin starts after the server answered and
 * lands exactly on the CENTRE of that segment (no near-miss stops, no re-rolls, the same turns and time for every
 * outcome). Duration = motion token wheel-spin (4 500 ms, `--ease-wheel`); `durationMs = 0` (prefers-reduced-motion)
 * shows the result at once. `onLanded(id)` fires when a `'spinning'` spin has come to rest.
 */
export function FortuneWheel({
  risk,
  segments,
  spin,
  durationMs,
  onLanded,
  loading,
  className,
}: {
  risk: WheelRisk;
  segments: number;
  spin: SpinView | null;
  durationMs: number;
  onLanded: (id: string) => void;
  loading?: boolean;
  className?: string;
}) {
  const layout = React.useMemo(() => layoutOf(risk, segments), [risk, segments]);
  const tones = React.useMemo(() => segmentTones(layout), [layout]);
  const paths = React.useMemo(() => segmentPaths(segments), [segments]);
  const [rot, setRot] = React.useState(() => (spin && spin.state === 'landed' ? landingRotation(0, spin.segment, spin.segments, 0) : 0));
  const [anim, setAnim] = React.useState(false);
  const rotRef = React.useRef(rot);
  rotRef.current = rot;
  const landedRef = React.useRef(onLanded);
  landedRef.current = onLanded;
  const startedAt = React.useRef(0);
  const [elapsed, setElapsed] = React.useState(0);
  const lastId = React.useRef<string | null>(spin?.id ?? null);

  const spinId = spin?.id ?? null;
  const spinState = spin?.state ?? null;
  const spinSegment = spin?.segment ?? 0;
  const spinSegments = spin?.segments ?? segments;

  React.useEffect(() => {
    if (!spinId) {
      // no spin on this ring: the ring rests at segment 1 under the pointer
      lastId.current = null;
      setAnim(false);
      setRot(0);
      return;
    }
    if (lastId.current === spinId) return;
    lastId.current = spinId;
    if (spinState === 'landed' || durationMs <= 0) {
      setAnim(false);
      setRot(landingRotation(rotRef.current, spinSegment, spinSegments, 0));
      if (spinState === 'spinning') {
        const t = window.setTimeout(() => landedRef.current(spinId), 0);
        return () => window.clearTimeout(t);
      }
      return;
    }
    // reset to the rest angle without a transition, then turn on the next frames
    setAnim(false);
    startedAt.current = performance.now();
    setElapsed(0);
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setAnim(true);
        setRot(landingRotation(rotRef.current, spinSegment, spinSegments, TURNS));
      });
    });
    const done = window.setTimeout(() => {
      setAnim(false);
      landedRef.current(spinId);
    }, durationMs + 60);
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(done);
    };
  }, [spinId, spinState, spinSegment, spinSegments, durationMs]);

  // the pill's "lands in ≈ N s" is the animation's own clock (4.5 s), not a server deadline
  const spinning = spin?.state === 'spinning';
  React.useEffect(() => {
    if (!spinning || durationMs <= 0) return;
    const id = window.setInterval(() => setElapsed(performance.now() - startedAt.current), 250);
    return () => window.clearInterval(id);
  }, [spinning, durationMs, spinId]);

  if (loading) {
    return (
      <div
        className={cn('flex min-h-[320px] flex-col items-center justify-center gap-4 rounded-xl border border-border-subtle bg-bg-secondary p-6', className)}
        aria-busy="true"
        data-testid="ring-loading"
      >
        <Skeleton className="size-56 rounded-full tablet:size-72" />
        <p role="status" className="flex items-center gap-2 text-caption text-text-secondary">
          <Loader2 aria-hidden className="size-4 animate-spin text-icon-brand" />
          Connecting to the game server · loading your seed pair
        </p>
      </div>
    );
  }

  const landed = spin?.state === 'landed' ? spin : null;
  const win = landed ? netClassOf(landed.net) === 'profit' : false;
  const ringLabel = ringName(risk, segments);
  const label = landed
    ? `Fortune Ring, ${ringLabel}: the pointer landed on segment ${landed.segment + 1}, ${fmtMult(landed.multiplier)}`
    : spinning
      ? `Fortune Ring, ${ringLabel}: spinning`
      : `Fortune Ring, ${ringLabel}: ${segments} segments, every segment equally likely`;

  return (
    <div
      className={cn('relative overflow-hidden rounded-xl border border-border-subtle bg-bg-secondary', className)}
      data-testid="ring-stage"
      data-state={spinning ? 'spinning' : landed ? 'landed' : 'idle'}
    >
      {/* angled colour block behind the ring (GM-06) */}
      <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full">
        <polygon points="0,0 34,0 70,100 0,100" className="fill-brand opacity-[0.05]" />
      </svg>

      <div className="relative flex flex-col items-center gap-3 p-3 tablet:p-6">
        <div className="flex w-full items-start justify-between gap-2">
          <p
            className={cn(
              'inline-flex min-h-7 items-center gap-1.5 rounded-full border px-2.5 text-label-s',
              spinning
                ? 'border-status-info bg-status-info-tint text-text-info'
                : landed
                  ? 'border-border-brand bg-brand-tint-subtle text-text-brand'
                  : 'border-border-default bg-surface-default text-text-secondary',
            )}
            role="status"
            data-testid="ring-pill"
          >
            {spinning ? (
              <>
                <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
                {durationMs > 0 ? `Spinning · lands in ≈ ${Math.max(1, secondsLeft(durationMs, elapsed))} s` : 'Spinning…'}
              </>
            ) : landed ? (
              <>
                <CircleCheck aria-hidden className="size-3.5" />
                Landed on segment {landed.segment + 1} · {fmtMult(landed.multiplier)}
              </>
            ) : (
              <>
                {RISK_LABEL[risk]} risk · {segments} segments
              </>
            )}
          </p>
          <DemoBadge size="xs" />
        </div>

        <div className="relative aspect-square w-full max-w-[300px] tablet:max-w-[440px]">
          <svg
            viewBox="0 0 400 400"
            role="img"
            aria-label={label}
            className="block size-full select-none"
            data-testid="ring-wheel"
            data-rotation={Math.round(rot * 1000) / 1000}
          >
            <circle cx={WHEEL_C} cy={WHEEL_C} r={R_RIM} className="fill-ink-900 stroke-border-default" strokeWidth={2} />
            <g
              style={{
                transformOrigin: `${WHEEL_C}px ${WHEEL_C}px`,
                transformBox: 'view-box',
                transform: `rotate(${rot}deg)`,
                transition: anim ? `transform ${durationMs}ms var(--ease-wheel)` : 'none',
              }}
            >
              {paths.map((p) => (
                <path key={p.k} d={p.d} fill={TONE_FILL[tones[p.k] ?? 'none']} data-segment={p.k + 1} />
              ))}
              {landed && paths[landed.segment] && (
                <path
                  d={paths[landed.segment]!.d}
                  fill="none"
                  stroke="var(--color-text-primary)"
                  strokeWidth={3}
                  strokeLinejoin="round"
                  data-testid="ring-landed-segment"
                />
              )}
            </g>
            <circle cx={WHEEL_C} cy={WHEEL_C} r={R_HUB} className="fill-bg-secondary stroke-ink-900" strokeWidth={3} />
            {/* fixed pointer */}
            <path d="M186 1 L214 1 L200 34 Z" className="fill-text-primary stroke-ink-900" strokeWidth={2} strokeLinejoin="round" />
          </svg>

          {/* centre readout (never rotates) */}
          <div
            className="pointer-events-none absolute inset-[27%] flex flex-col items-center justify-center gap-1 text-center"
            aria-live="polite"
            data-testid="ring-readout"
          >
            {spinning ? (
              <>
                <Loader2 aria-hidden className="size-5 animate-spin text-icon-brand motion-reduce:animate-none" />
                <span className="text-body-m-strong text-text-primary tablet:text-h5">Spinning…</span>
                <span className="text-caption text-text-secondary">Result already fixed by your seeds</span>
              </>
            ) : landed ? (
              <>
                <span className={cn('text-h2 font-extrabold tracking-tight tabular-nums tablet:text-display-m', win ? 'text-text-brand' : 'text-text-tertiary')}>
                  {fmtMult(landed.multiplier)}
                </span>
                <span className="text-caption text-text-secondary">
                  {win ? (
                    <>
                      You won <CreditsAmount value={landed.payout} />
                    </>
                  ) : money(landed.payout).isZero() ? (
                    'No win this spin'
                  ) : (
                    <>
                      <CreditsAmount value={landed.payout} /> back
                    </>
                  )}
                </span>
              </>
            ) : (
              <>
                <span className="text-body-m-strong text-text-primary tablet:text-h5">Ready to spin</span>
                <span className="text-caption text-text-secondary">{ringName(risk, segments)}</span>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
