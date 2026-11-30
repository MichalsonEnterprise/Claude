'use client';

import type { PlinkoRisk } from '@gp/shared/fair';
import { CornerLeftDown } from 'lucide-react';
import * as React from 'react';

import { cn } from '@/lib/utils';

import {
  RISK_LABEL,
  ballAt,
  boardGeometry,
  bucketTone,
  bucketX,
  chanceLine,
  dropDurationMs,
  legendGroups,
  mult,
  pegPositions,
  rowLabel,
  tableOf,
  trailPath,
  type BoardGeometry,
  type BucketTone,
} from './pinfall-math';

/** The ball on the board: its recorded path (from the server) and whether it is still falling. */
export interface BallView {
  id: string;
  /** 0 = left, 1 = right — one decision per row, exactly as settled on the server. */
  path: number[];
  bucket: number;
  rows: number;
  state: 'dropping' | 'landed';
}

const TONE_FILL: Record<BucketTone, string> = {
  red: 'fill-status-danger',
  amber: 'fill-gold',
  green: 'fill-brand',
  grey: 'fill-surface-raised stroke-border-default',
};
const TONE_TEXT: Record<BucketTone, string> = {
  red: 'fill-text-on-danger',
  amber: 'fill-text-on-gold',
  green: 'fill-text-on-primary',
  grey: 'fill-text-primary',
};
const TONE_PILL: Record<BucketTone, string> = {
  red: 'bg-status-danger text-text-on-danger',
  amber: 'bg-gold text-text-on-gold',
  green: 'bg-brand text-text-on-primary',
  grey: 'bg-surface-raised text-text-primary',
};

const Pegs = React.memo(function Pegs({ g }: { g: BoardGeometry }) {
  return (
    <g className="fill-icon-muted" aria-hidden>
      {pegPositions(g).map((p) => (
        <circle key={`${p.r}-${p.i}`} cx={p.x} cy={p.y} r={g.pegRadius} />
      ))}
    </g>
  );
});

/**
 * The peg board (GM-04): `rows` rows of pegs, the published multiplier of every bucket, the ball and its dashed trail.
 * The ball follows the path the SERVER settled (one left / right per row) — nothing here chooses where it goes. While
 * `ball.state === 'dropping'` the board animates it and calls `onLanded(id)` when it rests in its bucket; a `'landed'`
 * ball is drawn at rest (reduced motion goes straight there).
 */
export function PinfallBoard({
  rows,
  risk,
  ball,
  onLanded,
  landedLabel,
  className,
}: {
  rows: number;
  risk: PlinkoRisk;
  ball: BallView | null;
  onLanded: (id: string) => void;
  /** "Landed in 4× · paid 4.00 DEMO" — drawn beside the resting ball (the landed bet's own numbers). */
  landedLabel?: string;
  className?: string;
}) {
  const g = React.useMemo(() => boardGeometry(rows), [rows]);
  const table = React.useMemo(() => tableOf(rows, risk), [rows, risk]);
  const shown = ball && ball.rows === rows ? ball : null;
  const dropping = shown?.state === 'dropping';
  const ballRef = React.useRef<SVGCircleElement>(null);
  const trailRef = React.useRef<SVGPathElement>(null);
  const tagRef = React.useRef<SVGGElement>(null);
  const tagText = React.useRef<SVGTextElement>(null);
  const tagBox = React.useRef<SVGRectElement>(null);
  const [status, setStatus] = React.useState('');
  const landedRef = React.useRef(onLanded);
  landedRef.current = onLanded;

  const restAt = shown ? ballAt(g, shown.path, shown.state === 'landed' ? 1 : 0) : null;

  React.useEffect(() => {
    if (!shown || shown.state !== 'dropping') return;
    const { id, path } = shown;
    const duration = dropDurationMs(rows);
    const t0 = performance.now();
    let raf = 0;
    let lastRow = -1;
    const frame = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const at = ballAt(g, path, p);
      ballRef.current?.setAttribute('cx', at.x.toFixed(1));
      ballRef.current?.setAttribute('cy', at.y.toFixed(1));
      trailRef.current?.setAttribute('d', trailPath(g, path, p));
      const label = rowLabel(rows, p);
      if (at.hits !== lastRow) {
        lastRow = at.hits;
        setStatus(label);
        if (tagText.current) tagText.current.textContent = label;
        tagBox.current?.setAttribute('width', String(label.length * 5.9 + 20));
      }
      // keep the tag beside the ball, on the side with more room
      const w = label.length * 5.9 + 20;
      const left = at.x > g.cx;
      tagRef.current?.setAttribute('transform', `translate(${(left ? at.x - w - g.ballRadius - 8 : at.x + g.ballRadius + 8).toFixed(1)} ${(at.y - 11).toFixed(1)})`);
      if (p < 1) raf = requestAnimationFrame(frame);
      else {
        setStatus('');
        landedRef.current(id);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
    // The animation belongs to ONE ball: restart only for a new ball id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.id, shown?.state, rows]);

  const half = chanceLine(rows, table);
  const legend = legendGroups(rows, table);
  const landed = shown?.state === 'landed' ? shown : null;
  const alt = landed
    ? `Pinfall board, ${rows} rows, ${RISK_LABEL[risk]} risk. The last ball landed in bucket ${landed.bucket + 1} of ${rows + 1}, paying ${mult(table[landed.bucket]!)}.`
    : `Pinfall board, ${rows} rows, ${RISK_LABEL[risk]} risk, ${rows + 1} buckets from ${mult(table[0]!)} at the edges to ${mult(table[Math.floor(rows / 2)]!)} in the centre.`;

  return (
    <div className={cn('@container flex min-w-0 flex-col gap-3', className)}>
      <div
        className="relative rounded-xl border border-border-subtle bg-bg-secondary px-1 pt-2 pb-2 @[480px]:px-3 @[480px]:pt-3"
        data-testid="pinfall-board"
        data-state={dropping ? 'dropping' : landed ? 'landed' : 'idle'}
        data-rows={rows}
      >
        <span className="absolute top-2 left-1/2 z-10 inline-flex h-7 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border-default bg-surface-default px-2.5 text-caption text-text-secondary @[480px]:top-3">
          <CornerLeftDown aria-hidden className="size-3.5" />
          Drop point
        </span>
        <svg viewBox={`0 0 ${g.width} ${g.height}`} className="block h-auto w-full" role="img" aria-label={alt}>
          <Pegs g={g} />
          {shown && (
            <path
              ref={trailRef}
              d={trailPath(g, shown.path, shown.state === 'landed' ? 1 : 0)}
              className="fill-none stroke-brand"
              strokeWidth={2}
              strokeDasharray="5 5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            />
          )}
          <g>
            {table.map((m, k) => {
              const tone = bucketTone(m);
              const x = bucketX(g, k) - g.bucketWidth / 2;
              const isLanded = landed?.bucket === k;
              return (
                <g key={k} data-bucket={k} data-landed={isLanded || undefined}>
                  <rect
                    x={x}
                    y={g.bucketTop}
                    width={g.bucketWidth}
                    height={g.bucketHeight}
                    rx={4}
                    className={cn(TONE_FILL[tone], landed && !isLanded && 'opacity-75')}
                  />
                  {isLanded && (
                    <rect
                      x={x - 2}
                      y={g.bucketTop - 2}
                      width={g.bucketWidth + 4}
                      height={g.bucketHeight + 4}
                      rx={6}
                      className="fill-none stroke-text-primary"
                      strokeWidth={2.5}
                    />
                  )}
                  <text
                    x={x + g.bucketWidth / 2}
                    y={g.bucketTop + g.bucketHeight / 2 + 4}
                    textAnchor="middle"
                    className={cn('hidden @[480px]:inline', TONE_TEXT[tone])}
                    fontSize={rows > 14 ? 10.5 : 12}
                    fontWeight={600}
                  >
                    {mult(m)}
                  </text>
                </g>
              );
            })}
          </g>
          {shown && restAt && (
            <circle
              ref={ballRef}
              cx={restAt.x}
              cy={restAt.y}
              r={g.ballRadius}
              className="fill-brand stroke-text-primary"
              strokeWidth={2}
              data-testid="pinfall-ball"
            />
          )}
          {landed && landedLabel && restAt && (
            <g
              className="hidden @[480px]:inline"
              transform={`translate(${(restAt.x > g.cx ? restAt.x - (landedLabel.length * 5.9 + 20) - g.ballRadius - 8 : restAt.x + g.ballRadius + 8).toFixed(1)} ${(restAt.y - 30).toFixed(1)})`}
              aria-hidden
            >
              <rect width={landedLabel.length * 5.9 + 20} height={22} rx={11} className="fill-surface-default stroke-border-brand" />
              <text x={10} y={15} className="fill-text-brand" fontSize={11} fontWeight={600}>
                {landedLabel}
              </text>
            </g>
          )}
          {dropping && (
            <g ref={tagRef} className="hidden @[480px]:inline" aria-hidden>
              <rect ref={tagBox} width={170} height={22} rx={11} className="fill-surface-default stroke-border-brand" />
              <text ref={tagText} x={10} y={15} className="fill-text-brand" fontSize={11} fontWeight={600}>
                {rowLabel(rows, 0)}
              </text>
            </g>
          )}
        </svg>
      </div>

      <p className="sr-only" role="status" aria-live="polite" data-testid="pinfall-status">
        {dropping ? status || 'Ball dropping' : landed ? `Landed in bucket ${landed.bucket + 1} of ${rows + 1}` : ''}
      </p>
      {dropping && (
        <p className="text-center text-caption text-text-brand @[480px]:hidden" aria-hidden>
          {status || rowLabel(rows, 0)}
        </p>
      )}

      <ul className="flex flex-wrap justify-center gap-2 @[480px]:hidden" aria-label="Bucket colours">
        {legend.map((l) => (
          <li key={l.text} className={cn('inline-flex min-h-7 items-center rounded-full px-2.5 text-label-s', TONE_PILL[l.tone])}>
            {l.text}
            {l.centre ? ' (centre)' : ''}
          </li>
        ))}
      </ul>

      <div className="flex flex-col items-center gap-1 text-center text-caption text-text-secondary">
        <p className="text-text-tertiary @[480px]:hidden">
          Centre buckets are the most likely ({mult(table[Math.floor(rows / 2)]!)} · {half[half.length - 1]!.chance}%); edges are rare ({mult(table[0]!)} · {half[0]!.chance}%).
        </p>
        <p className="hidden text-text-tertiary @[480px]:block">Chance per bucket, edge → centre</p>
        <p className="hidden flex-wrap justify-center gap-x-3 tabular-nums @[480px]:flex" data-testid="pinfall-chances">
          {half.map((h, i) => (
            <span key={i} className="whitespace-nowrap">
              {h.label} {h.chance}%
            </span>
          ))}
        </p>
      </div>
    </div>
  );
}
