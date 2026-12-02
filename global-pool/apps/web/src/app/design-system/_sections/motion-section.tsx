'use client';

import { tokens } from '@gp/tokens';
import { Activity, EyeOff, Scale, Zap } from 'lucide-react';
import * as React from 'react';

import {
  EaseCurvePlot,
  EaseTrack,
  MotionPreviewProvider,
  StoryboardCard,
  useMotionPreview,
} from '@/components/design-system/motion/motion-demos';
import {
  DURATION_USAGE,
  EASE_USAGE,
  MOTION_PRINCIPLES,
  REDUCED_MOTION_TABLE,
  STORYBOARDS,
  cubicBezierPoints,
  durationBarPx,
  easeCurve,
  type DurationName,
  type EaseName,
} from '@/components/design-system/motion/motion-data';
import { DemoBadge } from '@/components/ui/demo-badge';
import { SwitchField } from '@/components/ui/switch';

import { regionAttrs } from '@/components/design-system/scroll-box';
import { DsSection } from './ds';

/**
 * DS-07 Motion specs (Figma 23:15576): duration tokens, easing tokens plotted from the stored cubic-béziers, the eight
 * signature storyboards (live, replayable, scrubbed by one pure function of time) and the principles + reduced-motion
 * table. Durations and easings are read from @gp/tokens — the same values the games, shell and toasts use.
 */

const ICONS = [Activity, EyeOff, Scale, Zap] as const;

function ReducedMotionSwitch() {
  const { os, forced, setForced, reduced } = useMotionPreview();
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-surface-default p-4" data-testid="reduced-motion-demo">
      <h3 className="text-label-l">Reduced-motion demo</h3>
      <p className="text-body-s text-text-secondary">
        The app honours <code className="font-mono text-mono-s">prefers-reduced-motion</code> everywhere (global CSS rule + the game kit’s{' '}
        <code className="font-mono text-mono-s">useReducedMotion</code>). Turn the preview on to see every storyboard below jump to its documented fallback.
      </p>
      <SwitchField
        label="Preview reduced motion"
        description={`Your system setting: ${os ? 'prefers-reduced-motion: reduce' : 'no reduced-motion preference'}.`}
        checked={forced}
        onCheckedChange={setForced}
      />
      <p role="status" className="text-caption text-text-tertiary" data-testid="reduced-state">
        Storyboards are currently {reduced ? 'in reduced-motion mode (settled state, no movement)' : 'animating normally'}.
      </p>
      <div className="flex items-center gap-3 pt-1">
        <span aria-hidden className={`size-3 rounded-full bg-brand ${reduced ? '' : 'animate-live-pulse'}`} />
        <span className="text-caption text-text-secondary">Live badge pulse — {reduced ? 'static' : 'pulsing (1.8 s)'}</span>
      </div>
    </div>
  );
}

export function MotionSection() {
  const durations = Object.entries(tokens.motion.duration) as [DurationName, number][];
  const eases = Object.keys(tokens.motion.ease) as EaseName[];
  return (
    <MotionPreviewProvider>
      <DsSection
        id="motion"
        title="Motion (DS-07)"
        description="Motion explains what changed — it never pressures. Durations and easings live in the Motion token collection (motion/duration/*, motion/ease/*). Every animation reflects a real event and has a reduced-motion fallback."
      >
        <div className="flex flex-wrap items-center gap-2">
          <DemoBadge size="m" />
          <span className="text-body-s text-text-secondary">All values in the storyboards are DEMO; real-time animations only run on confirmed server events.</span>
        </div>

        <ReducedMotionSwitch />

        <div className="flex flex-col gap-3">
          <h3 className="text-h5">Duration tokens</h3>
          <p className="text-body-s text-text-secondary">Bar length is proportional to duration (0.1 px per ms).</p>
          <div className="max-w-full overflow-x-auto rounded-lg border border-border-subtle bg-surface-default" {...regionAttrs('Duration tokens')}>
            <table className="w-full min-w-[720px] border-collapse text-body-s" data-testid="duration-table">
              <thead className="sr-only">
                <tr><th>Token</th><th>Duration</th><th>Bar</th><th>Use</th></tr>
              </thead>
              <tbody>
                {durations.map(([name, ms]) => (
                  <tr key={name} className="border-t border-border-subtle first:border-0">
                    <td className="h-11 px-4 font-mono text-mono-s">{`motion/duration/${name}`}</td>
                    <td className="px-2 text-label-m whitespace-nowrap tabular-nums">{ms} ms</td>
                    <td className="w-[460px] px-3">
                      <span aria-hidden className="block h-1.5 rounded-full bg-brand" style={{ width: durationBarPx(ms) }} />
                    </td>
                    <td className="px-4 text-text-secondary">{DURATION_USAGE[name]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <h3 className="text-h5">Easing tokens</h3>
          <p className="text-body-s text-text-secondary">Curves plotted from the stored cubic-bézier values (x = time, y = progress). Press a track to replay it.</p>
          <ul className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-3 desktop:grid-cols-6" data-testid="easing-cards">
            {eases.map((name) => {
              const curve = easeCurve(name);
              const pts = cubicBezierPoints(curve);
              return (
                <li key={name} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border-subtle bg-surface-default p-4">
                  <EaseCurvePlot points={pts} overshoot={Math.max(...pts.map((p) => p[1])) > 1.01} />
                  <p className="text-label-m">{name}</p>
                  <code className="break-words font-mono text-mono-s text-text-brand">{tokens.motion.ease[name]}</code>
                  <p className="text-caption text-text-secondary">{EASE_USAGE[name]}</p>
                  <EaseTrack cubic={tokens.motion.ease[name]} />
                </li>
              );
            })}
          </ul>
        </div>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h3 className="text-h5">Signature moments — storyboards</h3>
            <p className="max-w-3xl text-body-s text-text-secondary">
              Keyframe thumbnails at the documented times; Replay runs the same frame function against the clock. All values are DEMO; real-time animations only run on confirmed server events.
            </p>
          </div>
          {STORYBOARDS.map((b) => (
            <StoryboardCard key={b.id} board={b} ms={tokens.motion.duration[b.duration]} ease={b.ease} />
          ))}
        </div>

        <div className="flex flex-col gap-3">
          <h3 className="text-h5">Principles &amp; reduced motion</h3>
          <p className="text-body-s text-text-secondary">Respect prefers-reduced-motion everywhere. Animate transform and opacity only (GPU-friendly, 60 fps).</p>
          <div className="grid gap-4 tablet:grid-cols-2 laptop:grid-cols-4">
            {MOTION_PRINCIPLES.map((p, i) => {
              const Icon = ICONS[i]!;
              return (
                <article key={p.title} className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-surface-default p-4">
                  <span className="flex size-10 items-center justify-center rounded-md bg-brand-tint text-icon-brand"><Icon aria-hidden className="size-5" /></span>
                  <h4 className="text-label-l">{p.title}</h4>
                  <p className="text-body-s text-text-secondary">{p.body}</p>
                </article>
              );
            })}
          </div>
          <div className="max-w-full overflow-x-auto rounded-lg border border-border-subtle bg-surface-default" {...regionAttrs('Reduced motion table')}>
            <table className="w-full min-w-[640px] border-collapse text-body-s" data-testid="reduced-table">
              <thead className="bg-bg-secondary/60">
                <tr className="text-left text-overline uppercase text-text-tertiary">
                  <th className="h-10 px-4 font-semibold">Moment</th>
                  <th className="px-4 font-semibold">Default</th>
                  <th className="px-4 font-semibold">prefers-reduced-motion</th>
                </tr>
              </thead>
              <tbody>
                {REDUCED_MOTION_TABLE.map((r) => (
                  <tr key={r.moment} className="border-t border-border-subtle">
                    <td className="h-11 px-4 text-label-m">{r.moment}</td>
                    <td className="px-4 text-text-secondary">{r.normal}</td>
                    <td className="px-4 text-text-secondary">{r.reduced}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </DsSection>
    </MotionPreviewProvider>
  );
}
