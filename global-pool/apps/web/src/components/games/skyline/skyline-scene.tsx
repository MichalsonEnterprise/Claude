'use client';

import { CircleCheck, CircleX, Crosshair, Loader2 } from 'lucide-react';
import * as React from 'react';

import { DemoBadge } from '@/components/ui/demo-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { MQ, useMediaQuery } from '@/lib/hooks/use-media-query';
import { cn } from '@/lib/utils';

import {
  ROLL_MS,
  multLabel,
  resultCaption,
  rollValue,
  sceneGeometry,
  sceneY,
  type SceneGeometry,
} from './skyline-math';

/** The roll on the stage: the server's result and target, and whether the readout is still counting up to it. */
export interface RollView {
  id: string;
  /** Server result ('3.47'). */
  result: string;
  target: string;
  win: boolean;
  payout: string;
  state: 'rolling' | 'landed';
}

const Skyline = React.memo(function Skyline({ g }: { g: SceneGeometry }) {
  return (
    <g aria-hidden>
      {g.buildings.map((b, i) => (
        <g key={i}>
          <rect x={b.x} y={b.top} width={b.w} height={g.height - b.top} className="fill-surface-default" />
          {b.windows.map((w, j) => (
            <rect key={j} x={w.x} y={w.y} width={6} height={9} rx={1} className={(i + j) % 5 === 0 ? 'fill-brand opacity-40' : 'fill-border-default'} />
          ))}
        </g>
      ))}
    </g>
  );
});

function Rocket({ flame }: { flame: boolean }) {
  return (
    <g>
      {flame && <path d="M-5 16 L0 40 L5 16 Z" className="fill-gold" />}
      <path d="M-9 8 L-19 24 L-9 19 Z M9 8 L19 24 L9 19 Z" className="fill-status-danger" />
      <path d="M0 -26 C10 -14 11 4 9 19 L-9 19 C-11 4 -10 -14 0 -26 Z" className="fill-text-primary" />
      <circle cx={0} cy={-5} r={4.5} className="fill-brand" />
    </g>
  );
}

/**
 * The Skyline scene (GM-05): a city skyline, a dashed line at your target and a rocket that climbs to the SERVER's
 * result while the readout counts up to it. The climb always takes the same time and follows the same curve — it never
 * lasts longer or looks different for a win than for a loss, and nothing here chooses the result. A `'landed'` roll is
 * drawn at rest (reduced motion goes straight there); `onLanded(id)` fires when a `'rolling'` one arrives.
 */
export function SkylineScene({
  loading,
  roll,
  target,
  winChance,
  onLanded,
  className,
}: {
  loading?: boolean;
  roll: RollView | null;
  /** The target in the panel (canonical, valid) or null while it is invalid. */
  target: string | null;
  winChance: string | null;
  onLanded: (id: string) => void;
  className?: string;
}) {
  const wide = useMediaQuery(MQ.tablet, true);
  const g = React.useMemo(() => (wide ? sceneGeometry(760, 400) : sceneGeometry(380, 320, 0.46)), [wide]);
  const numRef = React.useRef<HTMLSpanElement>(null);
  const rocketRef = React.useRef<SVGGElement>(null);
  const landedRef = React.useRef(onLanded);
  landedRef.current = onLanded;
  const rolling = roll?.state === 'rolling';
  const landed = roll?.state === 'landed' ? roll : null;

  // what the readout shows when nothing is animating
  const restText = landed ? multLabel(landed.result) : target ? multLabel(target) : '—';
  const rocketAt = landed ? sceneY(g, landed.result) : g.roofY;
  const lineTarget = rolling || landed ? roll!.target : target;
  const lineY = lineTarget ? sceneY(g, lineTarget) : null;

  React.useEffect(() => {
    if (!roll || roll.state !== 'rolling') return;
    const { id, result } = roll;
    const t0 = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const t = Math.min(1, (now - t0) / ROLL_MS);
      const v = rollValue(result, t);
      if (numRef.current) numRef.current.textContent = multLabel(v);
      rocketRef.current?.setAttribute('transform', `translate(${g.rocketX} ${sceneY(g, v).toFixed(1)})`);
      if (t < 1) raf = requestAnimationFrame(frame);
      else landedRef.current(id);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
    // One animation per roll id; the geometry only changes with the breakpoint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roll?.id, roll?.state, g]);

  if (loading) {
    return (
      <div className={cn('flex flex-col gap-4 rounded-xl border border-border-subtle bg-bg-secondary p-6', className)} aria-busy="true">
        <Skeleton className="mx-auto h-16 w-56" />
        <Skeleton className="mx-auto h-4 w-64" />
        <Skeleton className="h-40 w-full" />
        <p role="status" className="flex items-center justify-center gap-2 text-caption text-text-secondary">
          <Loader2 aria-hidden className="size-4 animate-spin text-icon-brand" />
          Connecting to the game server · loading your seed pair
        </p>
      </div>
    );
  }

  const numTone = rolling ? 'text-text-primary' : landed ? (landed.win ? 'text-text-success' : 'text-text-danger') : 'text-text-tertiary';
  const caption = rolling
    ? 'Rising to the server’s result…'
    : landed
      ? resultCaption(landed.target, landed.win, landed.payout)
      : target
        ? `Your target · wins ${winChance ?? '—'}% of the time`
        : 'Set a target from 1.01× to 1,000.00×';

  return (
    <div
      className={cn('relative overflow-hidden rounded-xl border border-border-subtle bg-bg-secondary', className)}
      data-testid="skyline-scene"
      data-state={rolling ? 'rolling' : landed ? (landed.win ? 'win' : 'lose') : 'idle'}
    >
      <svg viewBox={`0 0 ${g.width} ${g.height}`} className="block h-auto w-full" role="img" aria-label={landed ? `Skyline result ${multLabel(landed.result)} against a target of ${multLabel(landed.target)}: ${landed.win ? 'win' : 'no win'}` : target ? `Skyline scene with your ${multLabel(target)} target line` : 'Skyline scene'}>
        <polygon points={`${g.rocketX - 26},${g.roofY} ${g.rocketX + 26},${g.roofY} ${g.rocketX + 210},0 ${g.rocketX - 210},0`} className="fill-brand opacity-[0.06]" aria-hidden />
        {lineY !== null && (
          <g aria-hidden>
            <line x1={0} x2={g.width} y1={lineY} y2={lineY} className="stroke-brand" strokeWidth={1.5} strokeDasharray="7 6" />
            <g transform={`translate(12 ${lineY - 12})`}>
              <rect width={wide ? 118 : 104} height={24} rx={12} className="fill-bg-secondary stroke-border-brand" />
              <circle cx={14} cy={12} r={5} className="fill-none stroke-brand" strokeWidth={1.5} />
              <circle cx={14} cy={12} r={1.6} className="fill-brand" />
              <text x={26} y={16} className="fill-text-brand" fontSize={12} fontWeight={600}>
                Target {multLabel(lineTarget!)}
              </text>
            </g>
          </g>
        )}
        <Skyline g={g} />
        <g ref={rocketRef} transform={`translate(${g.rocketX} ${rocketAt})`} data-testid="skyline-rocket" aria-hidden>
          <Rocket flame={rolling} />
        </g>
      </svg>

      <div className="pointer-events-none absolute inset-x-0 top-3 flex flex-col items-center gap-1 px-3 text-center tablet:top-5" aria-live="polite">
        <p className="sr-only">{landed ? `Result ${multLabel(landed.result)}. ${caption}` : caption}</p>
        <span
          className={cn(
            'font-extrabold tracking-tight tabular-nums',
            restText.length > 9 ? 'text-h1 tablet:text-display-l' : 'text-display-l tablet:text-display-xl',
            numTone,
          )}
          data-testid="skyline-readout"
          aria-hidden
        >
          <span ref={numRef}>{restText}</span>
        </span>
        <span className="flex items-center gap-1.5 text-body-s text-text-secondary" aria-hidden>
          {landed &&
            (landed.win ? <CircleCheck className="size-4 text-icon-brand" /> : <CircleX className="size-4 text-text-danger" />)}
          {!landed && !rolling && <Crosshair className="size-4 text-icon-muted" />}
          {caption}
        </span>
      </div>
      <DemoBadge size="xs" className="absolute top-3 right-3" />
    </div>
  );
}
