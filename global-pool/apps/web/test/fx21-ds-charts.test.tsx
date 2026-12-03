/**
 * fx21 — CMP-11 chart defects found by the wave-4 verification (ds#0, ds#2, ds#9, runner#0, runner#4):
 *  - the semicircle Gauge drew its value arc on the WRONG circle above 50 % (SVG large-arc flag 1 for a sweep of at most 180°);
 *  - DonutChart summed decimal-string money with `Number` (0.10 + 0.70 printed 0.79);
 *  - a source scan keeps `Number()` / `parseFloat()` away from amounts in the design-system chart code;
 *  - the multiplier chart is drawn at its rendered size so its text is never scaled below legibility.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  GAUGE_VIEWBOX,
  chartCount,
  gaugeFraction,
  gaugeGeometry,
  percentChange,
  sumMoney,
} from '@/components/design-system/charts/chart-data';
import {
  AXIS_FONT_PX,
  chartBox,
  pillWidth,
  placeMarks,
} from '@/components/design-system/charts/multiplier-chart';
import { DonutChart, Gauge } from '@/components/design-system/charts/ring-charts';
import { tickValue, easeCurve } from '@/components/design-system/motion/motion-data';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

// ── SVG arc maths (SVG 1.1 implementation notes F.6.5: endpoint → centre parameterisation) ──────────────────────────────

interface Arc {
  x0: number;
  y0: number;
  r: number;
  large: number;
  sweep: number;
  x1: number;
  y1: number;
}

function parseArc(d: string): Arc {
  const m = /^M(-?[\d.]+) (-?[\d.]+)\s*A(-?[\d.]+) (-?[\d.]+) 0 ([01]) ([01]) (-?[\d.]+) (-?[\d.]+)$/.exec(d);
  if (!m) throw new Error(`not a single-arc path: ${d}`);
  const [, x0, y0, rx, , large, sweep, x1, y1] = m.map(Number);
  return { x0: x0!, y0: y0!, r: rx!, large: large!, sweep: sweep!, x1: x1!, y1: y1! };
}

/** The circle centre a browser derives from the endpoints and the two flags. */
function arcCentre(a: Arc): { cx: number; cy: number } {
  const dx = (a.x0 - a.x1) / 2;
  const dy = (a.y0 - a.y1) / 2;
  const term = Math.sqrt(Math.max(0, (a.r ** 4 - a.r ** 2 * dy ** 2 - a.r ** 2 * dx ** 2) / (a.r ** 2 * dy ** 2 + a.r ** 2 * dx ** 2)));
  const sign = a.large === a.sweep ? -1 : 1;
  return { cx: sign * term * dy + (a.x0 + a.x1) / 2, cy: -sign * term * dx + (a.y0 + a.y1) / 2 };
}

/** Bounding box of the arc's centre line, by sampling the circle between the endpoints (clockwise in SVG space, sweep = 1). */
function arcBox(a: Arc): { x: [number, number]; y: [number, number] } {
  const { cx, cy } = arcCentre(a);
  const a0 = Math.atan2(a.y0 - cy, a.x0 - cx);
  let a1 = Math.atan2(a.y1 - cy, a.x1 - cx);
  while (a1 < a0) a1 += 2 * Math.PI; // sweep = 1: the angle grows (clockwise on screen)
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i <= 400; i += 1) {
    const t = a0 + ((a1 - a0) * i) / 400;
    xs.push(cx + a.r * Math.cos(t));
    ys.push(cy + a.r * Math.sin(t));
  }
  return { x: [Math.min(...xs), Math.max(...xs)], y: [Math.min(...ys), Math.max(...ys)] };
}

describe('ds#0 Gauge geometry (the value arc stays on its track)', () => {
  const FRACTIONS = [0.001, 0.2, 0.5, 0.6, 0.81, 0.9, 0.985, 0.9997, 1];
  // the path is printed with 2 decimals: a sweep of a fraction of a degree (f = 0.001) is below that resolution, so the centre test starts at 0.05
  const MEASURABLE = FRACTIONS.filter((f) => f >= 0.05);

  it('the large-arc flag of a half gauge is ALWAYS 0 (a sweep of at most 180° is never a large arc)', () => {
    for (const f of FRACTIONS) {
      const g = gaugeGeometry(f, 0.95);
      expect(parseArc(g.track).large, 'track').toBe(0);
      expect(parseArc(g.value!).large, `value arc at f = ${f}`).toBe(0);
      expect(parseArc(g.value!).sweep).toBe(1);
    }
  });

  it('the exact path string of the Degraded specimen (99.62 on 98 – 100): flag 0, ends at the point the bug already computed', () => {
    const f = gaugeFraction('99.62', '98', '100'); // 0.81
    expect(f).toBeCloseTo(0.81, 10);
    expect(gaugeGeometry(f, 0.95).value).toBe('M20.00 110.00A90 90 0 0 1 184.44 59.41'); // was "A90 90 0 1 1 184.44 59.41"
    expect(gaugeGeometry(f, 0.95).track).toBe('M20.00 110.00A90 90 0 0 1 200.00 110.00');
  });

  it('the browser would draw the arc on the gauge circle: the circle centre it derives from the flags is (110, 110) for every value', () => {
    for (const f of MEASURABLE) {
      const { cx, cy } = arcCentre(parseArc(gaugeGeometry(f, 0.95).value!));
      expect(cx, `centre x at f = ${f}`).toBeCloseTo(GAUGE_VIEWBOX.cx, 1);
      expect(cy, `centre y at f = ${f}`).toBeCloseTo(GAUGE_VIEWBOX.cy, 1);
    }
    // the OLD path (flag 1 above 50 %) has the mirrored centre — this is the regression the assertion above catches
    const old = parseArc('M20 110 A90 90 0 1 1 184.44 59.41');
    const c = arcCentre(old);
    expect(Math.hypot(c.cx - 110, c.cy - 110), 'the old degraded arc lives on another circle').toBeGreaterThan(50);
  });

  it('the value arc lies inside the track (bounding boxes) for f = 0.2, 0.6, 0.81, 0.9997', () => {
    const track = arcBox(parseArc(gaugeGeometry(1, 0.5).track));
    for (const f of [0.2, 0.6, 0.81, 0.9997]) {
      const v = arcBox(parseArc(gaugeGeometry(f, 0.5).value!));
      const tol = 0.1; // the printed path has 2 decimals
      expect(v.x[0], `x min at ${f}`).toBeGreaterThanOrEqual(track.x[0] - tol);
      expect(v.x[1], `x max at ${f}`).toBeLessThanOrEqual(track.x[1] + tol);
      expect(v.y[0], `y min at ${f}`).toBeGreaterThanOrEqual(track.y[0] - tol);
      expect(v.y[1], `y max at ${f}`).toBeLessThanOrEqual(track.y[1] + tol);
    }
  });

  it('a zero value draws no value arc; the fraction is clamped to 0 … 1', () => {
    expect(gaugeGeometry(0, 0.5).value).toBeNull();
    expect(gaugeGeometry(-3, 0.5).value).toBeNull();
    expect(parseArc(gaugeGeometry(7, 0.5).value!).x1).toBeCloseTo(200, 1);
  });

  it('the SLO tick and its label stay INSIDE the 220 × 132 viewBox for every SLO position (the label started at x = 218.7 and was clipped)', () => {
    for (const slo of [0, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99, 1]) {
      const g = gaugeGeometry(0.8, slo);
      for (const [x, y] of [
        [g.tick.x1, g.tick.y1],
        [g.tick.x2, g.tick.y2],
      ] as const) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(GAUGE_VIEWBOX.w);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(GAUGE_VIEWBOX.h);
      }
      // the label is ~ 22 px wide at Caption size: its centre keeps 14 px from every edge of the viewBox
      expect(g.label.x).toBeGreaterThan(14);
      expect(g.label.x).toBeLessThan(GAUGE_VIEWBOX.w - 14);
      expect(g.label.y).toBeGreaterThan(8);
      expect(g.label.y).toBeLessThan(GAUGE_VIEWBOX.h - 8);
    }
  });

  it('the rendered gauge carries the geometry: three states + a label that is HTML (12 px at every width), not scaled SVG text', () => {
    for (const [v, status] of [
      ['99.97', 'operational'],
      ['99.62', 'degraded'],
      ['98.40', 'outage'],
    ] as const) {
      const out = html(<Gauge value={v} status={status} />);
      const value = /data-part="value" d="([^"]+)"/.exec(out)?.[1];
      expect(value, status).toBeDefined();
      expect(parseArc(value!).large, status).toBe(0);
      expect(out).toContain('data-part="slo-label"');
      expect(out).not.toMatch(/<text/); // no SVG text left in the gauge: nothing to scale down below 10 px
    }
  });
});

describe('ds#2 DonutChart sums money exactly (decimal.js), never with Number()', () => {
  const part = (key: string, value: string) => ({ key, label: key.toUpperCase(), value, token: 'chart-prize-1' });
  const centre = (out: string) => /<p class="text-number-m text-text-primary">([^<]+)<\/p>/.exec(out)?.[1];

  it('0.10 + 0.70 = 0.80 (the float sum printed 0.79)', () => {
    expect(0.1 + 0.7).not.toBe(0.8); // the trap this guards against
    const out = html(<DonutChart parts={[part('a', '0.10'), part('b', '0.70')]} totalLabel="Split" centreCaption="pool" ariaLabel="x" />);
    expect(centre(out)).toBe('0.80');
    expect(out).not.toContain('0.79');
    // 0.10 / 0.80 = 12.5 % and 87.5 %: half-up on each gave 13 % + 88 % = 101 %; largest remainder keeps the labels at 100 %
    expect(out).toContain('13%');
    expect(out).toContain('87%');
    expect(out).not.toContain('88%');
  });

  it('seven-digit amounts: 1,234,567.89 + 7,654,321.01 = 8,888,888.90 and 0.1 + 0.2 + 0.3 = 0.60', () => {
    const big = html(<DonutChart parts={[part('a', '1234567.89'), part('b', '7654321.01')]} totalLabel="Split" centreCaption="pool" ariaLabel="x" />);
    expect(centre(big)).toBe('8,888,888.90');
    const small = html(<DonutChart parts={[part('a', '0.1'), part('b', '0.2'), part('c', '0.3')]} totalLabel="Split" centreCaption="pool" ariaLabel="x" />);
    expect(centre(small)).toBe('0.60');
    expect(0.1 + 0.2 + 0.3).not.toBe(0.6);
  });

  it('sumMoney is exact and prints in full (no exponent, no rounding)', () => {
    expect(sumMoney(['0.1', '0.2'])).toBe('0.3');
    expect(sumMoney(['1234567.89', '7654321.01'])).toBe('8888888.9');
    expect(sumMoney([])).toBe('0');
    expect(sumMoney(['0.000001', '0.000002'])).toBe('0.000003');
    expect(sumMoney(['100000000000000000000000', '1'])).toBe('100000000000000000000001');
  });

  it('percentChange is an exact decimal (the headline "+7.8 %" is computed, not typed)', () => {
    expect(percentChange('172950.00', '186400.00')).toMatch(/^7\.77/);
    expect(() => percentChange('0', '1')).toThrow();
  });

  it('the pool tick-up animation does its money maths in decimal (integer cents × the easing fraction)', () => {
    const e = easeCurve('decelerate');
    expect(tickValue(18_639_000, 18_640_000, 0, 1200, e)).toBe('186390.00');
    expect(tickValue(18_639_000, 18_640_000, 1200, 1200, e)).toBe('186400.00');
    for (const ms of [100, 400, 800, 1100]) expect(tickValue(18_639_000, 18_640_000, ms, 1200, e)).toMatch(/^\d{6}\.\d{2}$/);
  });
});

describe('runner#4 chartCount: the numerator of "5,000 / 20,000 pts" gets its thousands separator', () => {
  it('formats both numbers with the shared formatter', () => {
    expect(chartCount(5000)).toBe('5,000');
    expect(chartCount(20000, 'pts')).toBe('20,000 pts');
    expect(chartCount(5000) + ' / ' + chartCount(20000, 'pts')).toBe('5,000 / 20,000 pts');
    for (const v of [25, 50, 75, 100]) expect(chartCount(v * 200)).toMatch(/^(5,000|10,000|15,000|20,000)$/);
  });
});

describe('ds#9 the multiplier chart is drawn at its rendered size (text never scaled below legibility)', () => {
  it('chartBox: 1 user unit = 1 CSS px, a floor for narrow cards and a cap for wide ones', () => {
    expect(chartBox(326)).toEqual({ w: 326, h: 200 }); // a 390 phone card
    expect(chartBox(100)).toEqual({ w: 280, h: 200 }); // never narrower than the layout is designed for
    expect(chartBox(704)).toEqual({ w: 704, h: 300 });
    expect(chartBox(1100)).toEqual({ w: 1100, h: 300 });
    expect(AXIS_FONT_PX).toBeGreaterThanOrEqual(11);
  });

  it('three cash-out pills never overlap and stay inside the plot, from a phone to a wide card', () => {
    for (const w of [280, 326, 480, 704, 1100]) {
      const box = chartBox(w);
      const marks = [
        { who: 'a', label: '@nova.k 1.85× · +17.00', cx: box.w * 0.34, cy: box.h * 0.62 },
        { who: 'b', label: '@orbit_77 2.40× · +56.00', cx: box.w * 0.45, cy: box.h * 0.52 },
        { who: 'c', label: '@mira.sol 3.00× · +100.00', cx: box.w * 0.56, cy: box.h * 0.43 },
      ];
      const placed = placeMarks(marks, box);
      expect(placed).toHaveLength(3);
      for (const p of placed) {
        expect(p.lx, `${w}: left edge`).toBeGreaterThanOrEqual(48);
        expect(p.lx + p.w, `${w}: right edge`).toBeLessThanOrEqual(box.w - 16 + 0.01);
        expect(p.ly - 10, `${w}: top edge`).toBeGreaterThanOrEqual(16);
        expect(p.w).toBe(pillWidth(p.label));
      }
      const byY = [...placed].sort((a, b) => a.ly - b.ly);
      for (let i = 1; i < byY.length; i += 1) expect(byY[i]!.ly - byY[i - 1]!.ly, `${w}: pills ${i - 1}/${i} are ≥ 24 px apart`).toBeGreaterThanOrEqual(24);
    }
  });
});

// ── source scan: no Number() / parseFloat() on amounts in the design-system chart code ────────────────────────────

describe('ds#2 audit: Number() / parseFloat() on an amount, in components/design-system/** and app/design-system/**', () => {
  const SRC = path.join(import.meta.dirname, '..', 'src');
  const walk = (dir: string, out: string[] = []): string[] => {
    for (const n of readdirSync(dir)) {
      const p = path.join(dir, n);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(tsx?)$/.test(n)) out.push(p);
    }
    return out;
  };
  const MONEYISH = /(amount|value|total|fee|balance|pool|stake|payout|net|price|prize)/i;

  /** Lines that convert something amount-like with Number() / parseFloat() / parseInt() and carry no `number-ok` marker. */
  function offenders(files: string[]): string[] {
    const out: string[] = [];
    for (const f of files) {
      const lines = readFileSync(f, 'utf8').split('\n');
      lines.forEach((line, i) => {
        for (const m of line.matchAll(/\b(Number|parseFloat|parseInt)\(([^)]*)\)/g)) {
          if (!MONEYISH.test(m[2]!)) continue;
          if (/number-ok/.test(line) || /number-ok/.test(lines[i - 1] ?? '')) continue;
          out.push(`${path.relative(SRC, f)}:${i + 1}: ${line.trim().slice(0, 110)}`);
        }
      });
    }
    return out;
  }

  it('the scanner flags what it should and honours a marker', () => {
    const tmp = path.join(import.meta.dirname, '..', 'src', 'app', 'design-system', '_sections', 'section-meta.ts');
    expect(offenders([tmp])).toEqual([]);
    // a synthetic file is not needed: the regex is the unit under test
    expect(MONEYISH.test('r.value')).toBe(true);
    expect(MONEYISH.test('min')).toBe(false);
  });

  it('no amount is converted with Number() / parseFloat() / parseInt() unless the line says why (number-ok: geometry / aria / counts)', () => {
    const files = [...walk(path.join(SRC, 'components', 'design-system')), ...walk(path.join(SRC, 'app', 'design-system'))];
    expect(files.length).toBeGreaterThan(15);
    expect(offenders(files)).toEqual([]);
  });

  it('there is no `parseFloat` at all in the chart code', () => {
    for (const f of walk(path.join(SRC, 'components', 'design-system'))) expect(readFileSync(f, 'utf8'), f).not.toMatch(/parseFloat\(/);
  });
});
