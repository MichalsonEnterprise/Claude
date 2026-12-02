/**
 * ds-tablet — DS-07 Motion specs and DS-08 / CMP-11 chart logic: tokens are the single source, every motion token has a
 * usage row, the easing maths matches the cubic-bezier definitions, the palette follows the validated order and the
 * number-formatting rules of the Figma sheet are enforced (decimal strings, never rounded up, named delta periods).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { crash } from '@gp/shared/fair';
import { colors, tokens } from '@gp/tokens';
import { describe, expect, it } from 'vitest';

import {
  axisDate,
  axisTick,
  chartCount,
  chartDelta,
  chartMoney,
  chartMultiplier,
  chartProbability,
  chartSeconds,
  denseAggregate,
  donutAngles,
  arcPath,
  foldSeries,
  gaugeFraction,
  moveFocusIndex,
  niceMax,
  niceTicks,
  pocketColour,
  ringDash,
  cssVar,
  seriesTokenFor,
  SERIES_SLOTS,
  sharePercent,
  spinShares,
  stackSegments,
  stackTotal,
  tokenHex,
} from '@/components/design-system/charts/chart-data';
import {
  bezierProgress,
  crashStoryboardMultiplier,
  cubicBezierPoints,
  DURATION_USAGE,
  durationBarPx,
  easeCurve,
  EASE_USAGE,
  parseCubicBezier,
  REDUCED_MOTION_TABLE,
  STORYBOARDS,
  storyboardMs,
  tickValue,
} from '@/components/design-system/motion/motion-data';

describe('DS-07 motion tokens', () => {
  it('every duration and easing token has a usage line (and no stale rows)', () => {
    expect(Object.keys(DURATION_USAGE).sort()).toEqual(Object.keys(tokens.motion.duration).sort());
    expect(Object.keys(EASE_USAGE).sort()).toEqual(Object.keys(tokens.motion.ease).sort());
  });

  it('matches the Figma values', () => {
    expect(tokens.motion.duration).toMatchObject({
      instant: 80,
      fast: 150,
      base: 240,
      slow: 400,
      deliberate: 700,
      'pool-tick': 1200,
      'ticket-shimmer': 1600,
      'wheel-spin': 4500,
      'crash-frame': 100,
      'coin-flip': 1600,
      'card-deal': 350,
      toast: 280,
      skeleton: 1400,
    });
  });

  it('bar length is 0.1 px per ms with a visible minimum', () => {
    expect(durationBarPx(4500)).toBe(450);
    expect(durationBarPx(1200)).toBe(120);
    expect(durationBarPx(80)).toBe(8);
    expect(durationBarPx(10)).toBe(4);
  });

  it('parses every easing token and rejects malformed ones', () => {
    for (const name of Object.keys(tokens.motion.ease) as (keyof typeof tokens.motion.ease)[]) {
      expect(parseCubicBezier(tokens.motion.ease[name]), name).not.toBeNull();
    }
    expect(parseCubicBezier('cubic-bezier(0.2, 0, 0, 1)')).toEqual([0.2, 0, 0, 1]);
    expect(parseCubicBezier('ease-in')).toBeNull();
    expect(parseCubicBezier('cubic-bezier(1.5, 0, 0, 1)')).toBeNull(); // x control points stay in 0…1
    expect(parseCubicBezier('cubic-bezier(0.2, 0, 0)')).toBeNull();
  });

  it('plots curves from (0,0) to (1,1); spring-out overshoots, the others stay inside', () => {
    for (const name of Object.keys(tokens.motion.ease) as (keyof typeof tokens.motion.ease)[]) {
      const pts = cubicBezierPoints(easeCurve(name));
      expect(pts[0]).toEqual([0, 0]);
      const last = pts.at(-1)!;
      expect(last[0]).toBeCloseTo(1, 9);
      expect(last[1]).toBeCloseTo(1, 9);
      const xs = pts.map((p) => p[0]);
      expect([...xs].sort((a, b) => a - b)).toEqual(xs); // time never runs backwards
      const maxY = Math.max(...pts.map((p) => p[1]));
      if (name === 'spring-out') expect(maxY).toBeGreaterThan(1.05);
      else expect(maxY).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('bezierProgress solves x(t) and is clamped at the ends', () => {
    const standard = easeCurve('standard');
    expect(bezierProgress(standard, -1)).toBe(0);
    expect(bezierProgress(standard, 0)).toBe(0);
    expect(bezierProgress(standard, 1)).toBe(1);
    expect(bezierProgress(standard, 2)).toBe(1);
    const mid = bezierProgress(standard, 0.5);
    expect(mid).toBeGreaterThan(0.5); // ease-out: fast start
    expect(mid).toBeLessThan(1);
    // linear control points are the identity
    expect(bezierProgress([1 / 3, 1 / 3, 2 / 3, 2 / 3], 0.37)).toBeCloseTo(0.37, 6);
  });

  it('has eight storyboards of four frames, each on a real token, each with a reduced-motion fallback', () => {
    expect(STORYBOARDS).toHaveLength(8);
    for (const s of STORYBOARDS) {
      expect(s.frames).toHaveLength(4);
      expect(storyboardMs(s)).toBe(tokens.motion.duration[s.duration]);
      expect(s.reduced.length).toBeGreaterThan(5);
      expect(s.frames[0].at).toBe(0);
      const ats = s.frames.map((f) => f.at);
      expect([...ats].sort((a, b) => a - b)).toEqual(ats);
    }
    expect(REDUCED_MOTION_TABLE).toHaveLength(8);
    expect(STORYBOARDS.find((s) => s.id === 'wheel-spin')?.reduced).toMatch(/No spin/);
  });

  it('tick-up interpolates integer cents to a decimal string (no float money) and ends exactly on the target', () => {
    const e = easeCurve('decelerate');
    expect(tickValue(18_639_000, 18_640_000, 0, 1200, e)).toBe('186390.00');
    expect(tickValue(18_639_000, 18_640_000, 1200, 1200, e)).toBe('186400.00');
    expect(tickValue(18_639_000, 18_640_000, 5000, 1200, e)).toBe('186400.00');
    expect(tickValue(18_639_000, 18_640_000, 0, 0, e)).toBe('186400.00'); // reduced motion = instant swap
    const mid = Number(tickValue(18_639_000, 18_640_000, 400, 1200, e));
    expect(mid).toBeGreaterThan(186_390);
    expect(mid).toBeLessThan(186_400);
  });

  it('crash storyboard uses the shared game maths (m(t) = e^(0.1117·t), 100 ms frames)', () => {
    expect(crashStoryboardMultiplier(0)).toBe('1.00');
    expect(crashStoryboardMultiplier(6.1)).toBe(crash.multiplierAt(6100));
    expect(Number(crashStoryboardMultiplier(6.1))).toBeCloseTo(Math.exp(0.1117 * 6.1), 1);
    const board = STORYBOARDS.find((s) => s.id === 'crash-multiplier')!;
    expect(board.frames[3].label).toBe('crash @ 4.12×');
    // the take-off time of the last frame is the moment the real curve first reaches 4.12×
    expect(Number(crashStoryboardMultiplier(board.frames[3].at))).toBeGreaterThanOrEqual(4.12);
    expect(Number(crashStoryboardMultiplier(board.frames[3].at - 0.1))).toBeLessThan(4.2);
  });
});

describe('DS-08 palette', () => {
  it('lists the six validated slots in order with real tokens', () => {
    expect(SERIES_SLOTS.map((s) => s.token)).toEqual([
      'chart/series-1',
      'chart/series-2',
      'chart/series-3',
      'chart/series-4',
      'chart/series-5',
      'chart/other',
    ]);
    expect(tokenHex('chart-series-1')).toBe('#2CD97D');
    expect(tokenHex('chart-series-2')).toBe('#38BDF8');
    expect(tokenHex('chart-series-3')).toBe('#F4C96C');
    expect(tokenHex('chart-series-4')).toBe('#5BE89C');
    expect(tokenHex('chart-series-5')).toBe('#22C55E');
    expect(tokenHex('chart-other')).toBe('#98A1A3');
    expect(tokenHex('chart-prize-1')).toBe('#FBE9C2');
    expect(tokenHex('chart-prize-4')).toBe('#C9822F');
    expect(colors['chart-baseline']).toBe('#3A4142');
    expect(tokenHex('does-not-exist')).toBe('missing-token');
  });

  it('colours follow the entity, never the rank; the tail shares "Other"', () => {
    const order = ['BNB Chain', 'Arbitrum', 'Ethereum'];
    expect(seriesTokenFor('BNB Chain', order)).toBe('chart-series-1');
    expect(seriesTokenFor('Arbitrum', order)).toBe('chart-series-2');
    expect(seriesTokenFor('Ethereum', order)).toBe('chart-series-3');
    expect(seriesTokenFor('Polygon', order)).toBe('chart-other');
    // a filter that hides BNB must not repaint the others: the mapping does not depend on what is visible
    expect(seriesTokenFor('Arbitrum', order)).toBe('chart-series-2');
  });

  it('folds the 4th+ category into one Other row with a decimal sum and a descriptive label', () => {
    const folded = foldSeries(
      [
        { key: 'Solana', value: '1000.10' },
        { key: 'Arbitrum', value: '2000.00' },
        { key: 'BNB Chain', value: '3000.00' },
        { key: 'Polygon', value: '500.20' },
        { key: 'Ethereum', value: '1500.00' },
      ],
      ['BNB Chain', 'Arbitrum', 'Ethereum', 'Polygon', 'Solana'],
    );
    expect(folded.rows.map((r) => r.key)).toEqual(['BNB Chain', 'Arbitrum', 'Ethereum', 'Other']);
    expect(folded.rows.at(-1)?.value).toBe('1500.3');
    expect(folded.otherLabel).toBe('Other — Solana + Polygon');
    expect(foldSeries([{ key: 'BNB Chain', value: '1' }], ['BNB Chain']).otherLabel).toBeNull();
  });
});

describe('DS-08 number formatting', () => {
  it('money: 2 decimals, commas, unit after a space, never rounded up', () => {
    expect(chartMoney('186400')).toBe('186,400.00 USDT');
    expect(chartMoney('0.999')).toBe('0.99 USDT');
    expect(chartMoney('-1500.5')).toBe('−1,500.50 USDT');
    expect(chartMoney('10', '')).toBe('10.00');
  });

  it('axis ticks: compact K / M from 10,000, full value with commas below', () => {
    expect(axisTick(0)).toBe('0');
    expect(axisTick(250)).toBe('250');
    expect(axisTick(1000)).toBe('1,000');
    expect(axisTick(9999)).toBe('9,999');
    expect(axisTick(10_000)).toBe('10K');
    expect(axisTick(50_000)).toBe('50K');
    expect(axisTick(200_000)).toBe('200K');
    expect(axisTick(1_200_000)).toBe('1.2M');
    expect(axisTick(2_000_000)).toBe('2M');
  });

  it('dense aggregates: one decimal + K / M + unit', () => {
    expect(denseAggregate('469400')).toBe('469.4K USDT');
    expect(denseAggregate('5841000')).toBe('5.8M USDT');
    expect(denseAggregate('932')).toBe('932.0 USDT');
  });

  it('shares: integers, one decimal under 10%', () => {
    expect(sharePercent('93200', '186400')).toBe('50%');
    expect(sharePercent('37280', '186400')).toBe('20%');
    expect(sharePercent('46', '1000')).toBe('4.6%');
    expect(sharePercent('1', '0')).toBe('—');
  });

  it('probabilities: exactly 2 decimals, truncated, ≈ when approximate', () => {
    expect(chartProbability('49.5')).toBe('49.50%');
    expect(chartProbability('2.4499', true)).toBe('≈ 2.44%');
    expect(chartProbability('99.999')).toBe('99.99%');
  });

  it('deltas: signed, true minus, 1 decimal, a NAMED period is mandatory', () => {
    expect(chartDelta('7.8', '#1,247')).toEqual({ text: '+7.8% vs #1,247', direction: 'up' });
    expect(chartDelta('-2.44', '30 d')).toEqual({ text: '−2.4% vs 30 d', direction: 'down' });
    expect(chartDelta('0', '1 h')).toEqual({ text: '0.0% vs 1 h', direction: 'flat' });
    expect(() => chartDelta('1.0', '')).toThrow(/named comparison/);
  });

  it('multipliers, counts, durations, dates', () => {
    expect(chartMultiplier('2.4712')).toBe('2.47×');
    expect(chartMultiplier('1000')).toBe('1,000.00×');
    expect(chartCount(18640, 'entries')).toBe('18,640 entries');
    expect(chartSeconds(8.14)).toBe('8.1 s');
    expect(axisDate('2026-11-14T08:00:00Z')).toBe('14 Nov');
  });
});

describe('chart geometry', () => {
  it('niceMax / niceTicks give headroom on clean steps', () => {
    expect(niceMax(469_400)).toBe(500_000);
    expect(niceMax(932)).toBe(1000);
    expect(niceMax(0)).toBe(1);
    expect(niceTicks(1000, 4)).toEqual([0, 250, 500, 750, 1000]);
  });

  it('stacked segments are cumulative decimal sums against the axis maximum', () => {
    const segs = stackSegments(
      [
        { key: 'BNB Chain', value: '160000' },
        { key: 'Arbitrum', value: '120000' },
        { key: 'Other', value: '40000' },
      ],
      400_000,
    );
    expect(segs.map((s) => [s.from, s.to])).toEqual([
      [0, 0.4],
      [0.4, 0.7],
      [0.7, 0.8],
    ]);
    expect(stackTotal([{ value: '0.1' }, { value: '0.2' }])).toBe('0.3'); // not 0.30000000000000004
  });

  it('donut angles cover the full circle in order', () => {
    const a = donutAngles(['93200', '37280', '18640', '37280']);
    expect(a[0]).toEqual({ start: 0, end: 180 });
    expect(a.at(-1)?.end).toBeCloseTo(360, 9);
    expect(donutAngles(['0', '0'])).toEqual([
      { start: 0, end: 0 },
      { start: 0, end: 0 },
    ]);
  });

  it('arc path closes at the right point and picks the large-arc flag', () => {
    expect(arcPath(50, 50, 40, 0, 90)).toMatch(/^M50\.00 10\.00A40 40 0 0 1 90\.00 50\.00$/);
    expect(arcPath(50, 50, 40, 0, 270)).toContain('0 1 1');
  });

  it('gauge fraction is clamped to the zoomed scale', () => {
    expect(gaugeFraction('99.97', '98', '100')).toBeCloseTo(0.985, 9);
    expect(gaugeFraction('97', '98', '100')).toBe(0);
    expect(gaugeFraction('101', '98', '100')).toBe(1);
    expect(gaugeFraction('99', '100', '100')).toBe(0);
  });

  it('ring dash is proportional and clamped', () => {
    const half = ringDash(50, 30);
    expect(half.dash).toBeCloseTo(half.circumference / 2, 9);
    expect(ringDash(150, 30).dash).toBeCloseTo(ringDash(100, 30).circumference, 9);
    expect(ringDash(-5, 30).dash).toBe(0);
  });

  it('keyboard model: arrows move point to point, Home / End jump, Esc closes', () => {
    expect(moveFocusIndex(null, 'ArrowRight', 5)).toBe(0);
    expect(moveFocusIndex(null, 'ArrowLeft', 5)).toBe(4);
    expect(moveFocusIndex(2, 'ArrowRight', 5)).toBe(3);
    expect(moveFocusIndex(4, 'ArrowRight', 5)).toBe(4);
    expect(moveFocusIndex(0, 'ArrowLeft', 5)).toBe(0);
    expect(moveFocusIndex(2, 'Home', 5)).toBe(0);
    expect(moveFocusIndex(2, 'End', 5)).toBe(4);
    expect(moveFocusIndex(2, 'Escape', 5)).toBe('close');
    expect(moveFocusIndex(2, 'a', 5)).toBeNull();
    expect(moveFocusIndex(null, 'ArrowRight', 0)).toBeNull();
  });

  it('roulette heat strip: european colours and shares', () => {
    expect(pocketColour(0)).toBe('green');
    expect(pocketColour(19)).toBe('red');
    expect(pocketColour(20)).toBe('black');
    const spins: number[] = [...Array.from({ length: 23 }, () => 1), ...Array.from({ length: 23 }, () => 2), 0, 0, 0, 0];
    const s = spinShares(spins);
    expect(s.red).toEqual({ count: 23, share: '46%' });
    expect(s.black).toEqual({ count: 23, share: '46%' });
    expect(s.green).toEqual({ count: 4, share: '8.0%' });
  });
});

/**
 * Regression (found in the screenshot review): Tailwind v4 only emits a `--color-*` theme variable when a utility class
 * in the source uses it, so an inline `var(--color-chart-series-2)` resolved to nothing and series 2+ (the donut ring,
 * stacked segments, legend keys) were invisible. Charts must use the always-emitted `--gp-*` custom properties.
 */
describe('chart colours are always-emitted custom properties', () => {
  const root = join(__dirname, '..');
  const tokensCss = readFileSync(join(root, '../../packages/tokens/dist/tokens.css'), 'utf8');
  const declared = (name: string) => tokensCss.includes(`  ${name}:`);

  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
    });
  const chartFiles = [
    ...walk(join(root, 'src/components/design-system/charts')),
    join(root, 'src/app/design-system/_sections/charts-section.tsx'),
    join(root, 'src/app/design-system/_sections/dataviz-section.tsx'),
  ];

  it('cssVar() points at --gp-* and every chart token exists in the generated tokens.css', () => {
    expect(cssVar('chart-series-2')).toBe('var(--gp-chart-series-2)');
    for (const slot of SERIES_SLOTS) expect(declared(`--gp-${slot.name}`), slot.name).toBe(true);
    for (const n of ['chart-other', 'chart-grid', 'chart-baseline', 'chart-crosshair', 'chart-prize-1', 'chart-prize-2', 'chart-prize-3', 'chart-prize-4']) {
      expect(declared(`--gp-${n}`), n).toBe(true);
    }
  });

  it('no chart or data-viz specimen reads a Tailwind-only --color-* variable inline', () => {
    for (const f of chartFiles) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/var\(--color-/);
    }
  });

  it('every literal --gp-* variable the chart sources use is declared', () => {
    const used = new Set<string>();
    for (const f of chartFiles) for (const m of readFileSync(f, 'utf8').matchAll(/var\((--gp-[a-z0-9-]+)\)/g)) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(5);
    for (const v of used) expect(declared(v), v).toBe(true);
  });
});
