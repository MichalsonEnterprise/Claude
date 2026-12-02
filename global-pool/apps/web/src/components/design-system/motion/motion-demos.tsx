'use client';

import { Check, Play, Ticket } from 'lucide-react';
import * as React from 'react';

import { DemoBadge } from '@/components/ui/demo-badge';
import { Button } from '@/components/ui/button';
import { useMediaQuery } from '@/lib/hooks/use-media-query';
import { cn } from '@/lib/utils';

import {
  CRASH_POINT,
  CRASH_POINT_S,
  bezierProgress,
  crashStoryboardMultiplier,
  easeCurve,
  tickValue,
  type Storyboard,
} from './motion-data';

/**
 * DS-07 live storyboards. Each storyboard is a PURE FUNCTION of elapsed time (`frame(ms)`): the four keyframe thumbnails
 * are that function at the four documented times, and "Replay" runs the same function against the clock — one code path,
 * so the thumbnails can never disagree with the animation. Real-event rule: these run only on a click, never as a loop
 * (except the skeleton shimmer, which loops by definition while data is pending). Reduced motion — the OS setting OR
 * the preview switch — jumps straight to the settled frame and prints the documented fallback.
 */

// ── Reduced-motion preview ─────────────────────────────────────────────────────────────────────────────────────

interface MotionPreview {
  /** Effective: the OS asks for reduced motion OR the preview switch is on. */
  reduced: boolean;
  os: boolean;
  forced: boolean;
  setForced: (v: boolean) => void;
}

const PreviewContext = React.createContext<MotionPreview>({ reduced: false, os: false, forced: false, setForced: () => undefined });
export const useMotionPreview = () => React.useContext(PreviewContext);

export function MotionPreviewProvider({ children }: { children: React.ReactNode }) {
  const os = useMediaQuery('(prefers-reduced-motion: reduce)', false);
  const [forced, setForced] = React.useState(false);
  const value = React.useMemo(() => ({ reduced: os || forced, os, forced, setForced }), [os, forced]);
  return <PreviewContext.Provider value={value}>{children}</PreviewContext.Provider>;
}

// ── Replay clock ───────────────────────────────────────────────────────────────────────────────────────────────

/** Elapsed time of a replay: 0 at rest, advances with the clock while playing, jumps to `endMs` when reduced. */
export function useReplay(endMs: number, speed = 1) {
  const { reduced } = useMotionPreview();
  const [ms, setMs] = React.useState(0);
  const [playing, setPlaying] = React.useState(false);
  const raf = React.useRef(0);
  const play = React.useCallback(() => {
    cancelAnimationFrame(raf.current);
    if (reduced) {
      setMs(endMs);
      setPlaying(false);
      return;
    }
    const t0 = performance.now();
    setPlaying(true);
    const tick = (now: number) => {
      const el = Math.min(endMs, (now - t0) * speed);
      setMs(el);
      if (el < endMs) raf.current = requestAnimationFrame(tick);
      else setPlaying(false);
    };
    raf.current = requestAnimationFrame(tick);
  }, [reduced, endMs, speed]);
  React.useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return { ms, playing, play, reset: () => setMs(0) };
}

// ── Frames (one per storyboard) ────────────────────────────────────────────────────────────────────────────────

const decelerate = easeCurve('decelerate');
const standard = easeCurve('standard');
const wheel = easeCurve('wheel');
const emphasized = easeCurve('emphasized');
const accelerate = easeCurve('accelerate');
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const FROM = 18_639_000;
const TO = 18_640_000;

const groupInt = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function PoolFrame({ ms }: { ms: number }) {
  const v = tickValue(FROM, TO, ms, 1200, decelerate);
  const settled = ms >= 1200;
  const [i, f = '00'] = v.split('.');
  return (
    <div className={cn('flex h-full min-w-0 flex-col justify-center gap-2 overflow-hidden rounded-lg border bg-bg-secondary p-3 tablet:p-4', settled ? 'border-border-gold' : 'border-border-subtle')}>
      <p className="text-overline uppercase text-text-gold">Global Pool</p>
      <p className={cn('text-number-s tabular-nums tablet:text-number-l', settled ? 'text-text-gold' : 'text-text-primary')} data-testid="tick-value">
        {groupInt(i!)}.{f}
      </p>
      <p className="h-4 text-caption text-text-success">{ms > 0 && ms < 1200 ? '+10.00 · @juno88' : ''}</p>
      <DemoBadge size="xs" className="w-fit" />
    </div>
  );
}

function TicketFrame({ ms }: { ms: number }) {
  const p = bezierProgress(standard, clamp01(ms / 1600));
  const showBand = ms > 0 && ms < 1600;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 rounded-lg bg-bg-secondary p-3">
      <div className="relative w-full overflow-hidden rounded-md border border-border-default bg-surface-raised">
        <div className="flex items-center gap-3 px-3 py-2.5">
          <Ticket aria-hidden className="size-5 shrink-0 text-icon-muted" />
          <div className="min-w-0">
            <p className="truncate text-label-m">35 entries confirmed</p>
            <p className="truncate text-caption text-text-tertiary">Round #1,248 · 350.00 USDT</p>
          </div>
        </div>
        {showBand && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 w-1/4 -skew-x-[20deg] bg-ink-50/10"
            style={{ left: `${-30 + p * 160}%` }}
          />
        )}
      </div>
      <p className="flex h-4 items-center gap-1 text-caption text-text-success">
        {ms >= 1600 && (<><Check aria-hidden className="size-3" /> Added to round #1,248</>)}
      </p>
    </div>
  );
}

function WheelFrame({ ms }: { ms: number }) {
  const p = bezierProgress(wheel, clamp01(ms / 4500));
  const rot = p * (4 * 360 + 120);
  const ball = -p * (6 * 360) + 30;
  const done = ms >= 4500;
  return (
    <div className="relative flex h-full items-center justify-center gap-3 rounded-lg bg-bg-secondary p-3">
      <svg viewBox="0 0 120 120" className="size-24 shrink-0" aria-hidden>
        <circle cx="60" cy="60" r="56" className="fill-ink-850 stroke-border-default" strokeWidth="2" />
        <g style={{ transformOrigin: '60px 60px', transform: `rotate(${rot}deg)` }}>
          {Array.from({ length: 12 }, (_, i) => (
            <rect
              key={i}
              x="57.5"
              y="8"
              width="5"
              height="16"
              rx="1.5"
              transform={`rotate(${i * 30} 60 60)`}
              className={i === 0 ? 'fill-status-success' : i % 2 ? 'fill-ink-950' : 'fill-status-danger-strong'}
            />
          ))}
        </g>
        <circle cx="60" cy="60" r="26" className="fill-ink-900" />
        <g style={{ transformOrigin: '60px 60px', transform: `rotate(${ball}deg)` }}>
          <circle cx="60" cy="9" r="3.5" className="fill-ink-50" />
        </g>
        <rect x="56" y="0" width="8" height="8" rx="1.5" className="fill-gold" />
      </svg>
      {done && (
        <div className="rounded-md border border-border-subtle bg-surface-raised px-2.5 py-1.5">
          <p className="text-caption text-text-tertiary">Result</p>
          <p className="text-label-l">17 Black</p>
          <DemoBadge size="xs" />
        </div>
      )}
    </div>
  );
}

function CrashFrame({ ms }: { ms: number }) {
  // ms here is "storyboard milliseconds" (0 … CRASH_POINT_S·1000)
  const t = Math.min(ms, CRASH_POINT_S * 1000);
  const crashed = ms >= CRASH_POINT_S * 1000;
  const frameMs = Math.floor(t / 100) * 100; // the curve redraws on 100 ms frames
  const m = crashed ? CRASH_POINT : crashStoryboardMultiplier(frameMs / 1000);
  const W = 240;
  const H = 96;
  const maxM = 4.5;
  const pts: string[] = [];
  for (let s = 0; s <= frameMs; s += 400) {
    const mm = Number(crashStoryboardMultiplier(s / 1000));
    pts.push(`${(4 + (s / (CRASH_POINT_S * 1000)) * (W - 8)).toFixed(1)},${(H - 6 - ((mm - 1) / (maxM - 1)) * (H - 14)).toFixed(1)}`);
  }
  return (
    <div className="flex h-full flex-col gap-1 rounded-lg bg-bg-secondary p-3">
      <div className="flex items-start justify-between">
        <p className={cn('text-number-m tabular-nums', crashed ? 'text-text-danger' : 'text-text-primary')}>{m}×</p>
        {crashed ? <span className="text-caption text-text-danger">Crashed</span> : <DemoBadge size="xs" />}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-16 w-full" aria-hidden preserveAspectRatio="none">
        {[0.25, 0.5, 0.75].map((y) => (
          <line key={y} x1="0" x2={W} y1={H * y} y2={H * y} className="stroke-ink-50/[0.07]" strokeWidth="1" />
        ))}
        {pts.length > 1 && (
          <polyline points={pts.join(' ')} fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={crashed ? 'stroke-status-danger' : 'stroke-brand'} vectorEffect="non-scaling-stroke" />
        )}
      </svg>
    </div>
  );
}

function CoinFrame({ ms }: { ms: number }) {
  const p = bezierProgress(emphasized, clamp01(ms / 1600));
  // 3 half-turns: the coin is edge-on at 0.5 · 1/3 steps; lands on the pre-committed face (Heads)
  const angle = p * 3 * 180 + 0;
  const scaleY = Math.max(0.04, Math.abs(Math.cos((angle * Math.PI) / 180)));
  const done = ms >= 1600;
  return (
    <div className="flex h-full items-center justify-center gap-3 rounded-lg bg-bg-secondary p-3">
      <div className="flex w-24 flex-col items-center gap-2">
        <span
          aria-hidden
          className="flex size-14 items-center justify-center rounded-full border-2 border-mint-700 bg-brand text-label-l text-text-on-primary"
          style={{ transform: `scaleY(${done ? 1 : scaleY})` }}
        >
          H
        </span>
        <span aria-hidden className="h-1 w-12 rounded-full bg-ink-950/60" style={{ transform: `scaleX(${0.6 + 0.4 * scaleY})` }} />
      </div>
      {done && (
        <div className="rounded-md border border-border-subtle bg-surface-raised px-2.5 py-1.5">
          <p className="text-label-l">Heads</p>
          <p className="text-caption text-text-secondary">Payout 1.96×</p>
          <DemoBadge size="xs" />
        </div>
      )}
    </div>
  );
}

function CardFrame({ ms }: { ms: number }) {
  const travel = bezierProgress(decelerate, clamp01(ms / 350));
  const flip = clamp01((ms - 350) / 120);
  const faceUp = ms >= 470;
  const x = (1 - travel) * 96;
  const y = -(1 - travel) * 18;
  return (
    <div className="relative h-full overflow-hidden rounded-lg bg-bg-secondary p-3">
      <span aria-hidden className="absolute top-3 right-3 h-14 w-10 rounded-md border border-border-default bg-surface-raised" />
      <span
        aria-hidden
        className={cn(
          'absolute top-[calc(50%-28px)] left-6 flex h-14 w-10 items-center justify-center rounded-md border-2 text-label-m',
          faceUp ? 'border-ink-300 bg-ink-50 text-ink-950' : 'border-ink-900 bg-mint-900 text-icon-brand',
        )}
        style={{
          transform: `translate(${x}px, ${y}px) rotate(${(1 - travel) * -12}deg) scaleX(${faceUp ? flip : 1 - flip})`,
          opacity: ms === 0 ? 0.9 : 1,
        }}
      >
        {faceUp ? 'A♠' : '$'}
      </span>
      {faceUp && <DemoBadge size="xs" className="absolute bottom-2 left-3" />}
    </div>
  );
}

function ToastFrame({ ms }: { ms: number }) {
  const inP = bezierProgress(decelerate, clamp01(ms / 280));
  const outP = bezierProgress(accelerate, clamp01((ms - 4280) / 280));
  const y = (1 - inP) * 16 + outP * 16;
  const o = inP * (1 - outP);
  return (
    <div className="relative flex h-full flex-col justify-end gap-2 rounded-lg bg-bg-secondary p-3">
      <div
        className="flex items-center gap-2 rounded-md border border-border-default bg-surface-raised px-3 py-2"
        style={{ transform: `translateY(${y}px)`, opacity: o }}
      >
        <Check aria-hidden className="size-4 shrink-0 text-text-success" />
        <div className="min-w-0">
          <p className="truncate text-label-m">Withdrawal submitted</p>
          <p className="truncate text-caption text-text-tertiary">WD-20931 · 1,500.00 USDT</p>
        </div>
      </div>
      <DemoBadge size="xs" className="w-fit" />
    </div>
  );
}

function SkeletonFrame({ ms }: { ms: number }) {
  const p = (ms % 1400) / 1400;
  return (
    <div className="relative h-full overflow-hidden rounded-lg bg-bg-secondary p-3">
      <div className="flex items-center gap-2">
        <span className="size-8 rounded-full bg-ink-700" />
        <span className="flex flex-1 flex-col gap-1.5"><span className="h-2 w-3/4 rounded-full bg-ink-700" /><span className="h-2 w-1/2 rounded-full bg-ink-700" /></span>
      </div>
      <span className="mt-3 block h-2 rounded-full bg-ink-700" />
      <span className="mt-2 block h-2 w-4/5 rounded-full bg-ink-700" />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-ink-50/10 to-transparent"
        style={{ left: `${-33 + p * 133}%` }}
      />
    </div>
  );
}

const FRAMES: Record<string, (p: { ms: number }) => React.ReactNode> = {
  'pool-tick': PoolFrame,
  'ticket-shimmer': TicketFrame,
  'wheel-spin': WheelFrame,
  'crash-multiplier': CrashFrame,
  'coin-flip': CoinFrame,
  'card-deal': CardFrame,
  toast: ToastFrame,
  skeleton: SkeletonFrame,
};

/** Total replay length per storyboard in ms (the crash storyboard runs at 4× speed so a 12.7 s round replays in ~3 s). */
const END_MS: Record<string, number> = {
  'pool-tick': 1200,
  'ticket-shimmer': 1600,
  'wheel-spin': 4500,
  'crash-multiplier': CRASH_POINT_S * 1000,
  'coin-flip': 1600,
  'card-deal': 470,
  toast: 4560,
  skeleton: 1400,
};

const timeLabel = (s: Storyboard, at: number) => (s.unit === 's' ? `${at.toFixed(1)} s` : `${at} ms`);

/** One storyboard: title + token chips, description, 4 keyframes at their documented times, live replay, fallback. */
export function StoryboardCard({ board, ms: tokenMs, ease }: { board: Storyboard; ms: number; ease: string }) {
  const Frame = FRAMES[board.id]!;
  const speed = board.id === 'crash-multiplier' ? 4 : 1;
  const { ms, playing, play, reset } = useReplay(END_MS[board.id]!, speed);
  const { reduced } = useMotionPreview();
  const loops = board.id === 'skeleton';
  // the skeleton loops while "data is pending"; everything else runs once per click
  const [loop, setLoop] = React.useState(false);
  const [loopMs, setLoopMs] = React.useState(0);
  React.useEffect(() => {
    if (!loops || !loop || reduced) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      setLoopMs((now - t0) % 1400);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [loops, loop, reduced]);
  const shown = loops && loop && !reduced ? loopMs : ms;

  return (
    <article
      data-testid={`storyboard-${board.id}`}
      className="flex flex-col gap-4 rounded-xl border border-border-subtle bg-surface-default p-4 tablet:p-5"
    >
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-h5">{board.title}</h4>
          <code className="rounded-full border border-border-brand bg-brand-tint-subtle px-2.5 py-0.5 font-mono text-mono-s text-text-brand">
            {`motion/duration/${board.duration} · ${tokenMs} ms`}
          </code>
          <code className="rounded-full border border-border-brand bg-brand-tint-subtle px-2.5 py-0.5 font-mono text-mono-s text-text-brand">
            {ease === 'linear' ? 'linear' : `motion/ease/${ease}`}
          </code>
          {board.chips.map((c) => (
            <code key={c} className="rounded-full border border-border-brand bg-brand-tint-subtle px-2.5 py-0.5 font-mono text-mono-s text-text-brand">
              {c}
            </code>
          ))}
        </div>
        <p className="max-w-3xl text-body-s text-text-secondary">{board.description}</p>
        <p className="text-caption text-text-tertiary">
          <span className="text-text-secondary">Reduced motion:</span> {board.reduced}
        </p>
      </header>
      <ol className="grid grid-cols-2 gap-3 laptop:grid-cols-4" aria-label={`${board.title} keyframes`}>
        {board.frames.map((f) => (
          <li key={f.at} className="flex min-w-0 flex-col gap-2">
            <div className="h-36 min-w-0">
              <Frame ms={board.unit === 's' ? f.at * 1000 : f.at} />
            </div>
            <p className="text-caption text-text-secondary">
              <span className="font-semibold text-text-brand">{timeLabel(board, f.at)}</span>
              {f.label && <> · {f.label}</>}
            </p>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3 border-t border-border-subtle pt-3">
        <Button size="s" variant="secondary" leadingIcon={<Play aria-hidden />} onClick={() => (loops && loop ? setLoop(false) : (setLoop(false), play()))} disabled={playing} className="max-tablet:min-h-11">
          {reduced ? 'Show settled state' : 'Replay'}
        </Button>
        {loops && (
          <Button size="s" variant="ghost" onClick={() => setLoop((v) => !v)} aria-pressed={loop} className="max-tablet:min-h-11">
            {loop ? 'Stop loop' : 'Loop while loading'}
          </Button>
        )}
        {ms > 0 && !playing && (
          <Button size="s" variant="ghost" onClick={reset} className="max-tablet:min-h-11">Reset</Button>
        )}
        <div className="h-24 w-full min-w-0 tablet:w-64" aria-live="off">
          <Frame ms={shown} />
        </div>
        {board.id === 'crash-multiplier' && <p className="text-caption text-text-tertiary">Replay runs at 4× speed.</p>}
        {reduced && <p role="status" className="text-caption text-text-secondary">Reduced motion: {board.reduced}</p>}
      </div>
    </article>
  );
}

// ── Easing plot + track ────────────────────────────────────────────────────────────────────────────────────────

/** Replayable dot on a track: runs the token easing over 1200 ms; reduced motion jumps to the end. */
export function EaseTrack({ cubic, durationMs = 1200 }: { cubic: string; durationMs?: number }) {
  const { reduced } = useMotionPreview();
  const dot = React.useRef<HTMLSpanElement>(null);
  const run = () => {
    const el = dot.current;
    if (!el || reduced || typeof el.animate !== 'function') return;
    el.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(calc(100cqw - 12px))' }], {
      duration: durationMs,
      easing: cubic,
      fill: 'none',
    });
  };
  return (
    <button
      type="button"
      onClick={run}
      aria-label={`Replay the ${cubic} easing`}
      className="group relative block h-6 w-full rounded-full bg-bg-secondary outline-none [container-type:inline-size] focus-visible:outline-2 focus-visible:outline-border-focus max-tablet:h-11"
    >
      <span ref={dot} aria-hidden className="absolute top-1/2 left-0 size-3 -translate-y-1/2 rounded-full bg-brand" style={{ translate: '0 0' }} />
    </button>
  );
}

/** The cubic-bezier curve plotted from its stored value (x = time, y = progress), with the linear diagonal dotted. */
export function EaseCurvePlot({ points, overshoot }: { points: readonly [number, number][]; overshoot: boolean }) {
  const S = 96;
  const pad = 12;
  const yMax = overshoot ? 1.4 : 1;
  const px = (x: number) => pad + x * S;
  const py = (y: number) => pad + (yMax - y) * (S / yMax) * (overshoot ? 0.78 : 1);
  const d = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${px(x).toFixed(1)} ${py(y).toFixed(1)}`).join('');
  return (
    <svg viewBox={`0 0 ${S + pad * 2} ${S + pad * 2}`} className="aspect-square w-full max-w-[144px] rounded-md bg-ink-900" aria-hidden>
      <line x1={px(0)} y1={py(0)} x2={px(1)} y2={py(1)} strokeDasharray="3 3" className="stroke-ink-50/15" strokeWidth="1" />
      <path d={d} fill="none" strokeWidth="2" strokeLinecap="round" className="stroke-brand" />
    </svg>
  );
}

