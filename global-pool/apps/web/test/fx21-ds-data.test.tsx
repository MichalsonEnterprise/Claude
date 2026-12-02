/**
 * fx21 — the specimen DATA of /design-system must reconcile and tell the truth (ds#3, ds#4, ds#5, ds#10, ds#13-16):
 *  - the fees chart draws the RETAINED fee of the cancelled round (stakes are refunded, fees are not — docs/API.md, owner question b);
 *  - every printed total is derived from the same arrays that are drawn (histogram, tooltips, the fold card, the fees note);
 *  - the dice banners, the history strip and the verifier are computed from one seed pair, and an independent HMAC
 *    implementation (node:crypto) reproduces every roll;
 *  - the five heavy sections are lazy: their headings are server-rendered, their specimens are not in the first HTML.
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { DEMO_CURRENT_ROUND, DEMO_PREVIOUS_ROUNDS } from '@gp/shared/demo';
import { MoneyDecimal } from '@gp/shared/money';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { CancelledRoundNote, ChartsSection } from '@/app/design-system/_sections/charts-section';
import { DeferredSection } from '@/app/design-system/_sections/deferred-section';
import { GameComponentsSection } from '@/app/design-system/_sections/game-components-section';
import { DS_SECTIONS } from '@/app/design-system/_sections/ds';
import { DEFERRED_SECTIONS } from '@/app/design-system/_sections/section-meta';
import { BarChart, BarChartTable } from '@/components/design-system/charts/bar-chart';
import { chartMoney, denseAggregate, stackTotal, sumMoney } from '@/components/design-system/charts/chart-data';
import {
  CANCELLED_FEE_NOTE,
  CANCELLED_ROUND,
  DEPOSITS_BY_NETWORK,
  DEPOSITS_TOTAL,
  DICE_BINS,
  DICE_STATS,
  FEES_COUNTS,
  FEES_PER_ROUND,
  FEES_TOTAL,
  MULTI_TOOLTIP_DAY,
  NETWORK_TOTALS,
  POOL_BY_ROUND,
  POOL_DELTA,
  feeOf,
  poolOf,
} from '@/components/design-system/charts/demo-data';
import {
  DEMO_HISTORY_NONCES,
  DEMO_SEED,
  DEMO_WIN_NONCE,
  VerifierSpec,
  demoDiceHistory,
  demoDiceRound,
  demoRoll,
} from '@/components/design-system/game-parts';
import { TooltipProvider } from '@/components/ui/tooltip';

const html = (el: React.ReactElement) => renderToStaticMarkup(<TooltipProvider>{el}</TooltipProvider>);
const strip = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const grouped = (n: string) => n.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const charts = strip(html(<ChartsSection />));

describe('ds#3 the cancelled round keeps its platform fee: drawn, labelled, in the total', () => {
  const cancelled = FEES_PER_ROUND.find((f) => f.note)!;

  it('the shared DEMO round #1,245 is the single source: 4,120 entries, stakes 41,200.00, fee 206.00 (= entries × 0.05)', () => {
    const r = DEMO_PREVIOUS_ROUNDS.find((x) => x.status === 'cancelled')!;
    expect(r.number).toBe(1245);
    expect(r.entries).toBe(4120);
    expect(r.poolBalance).toBe('41200.00');
    expect(r.platformFees).toBe('206.00');
    expect(new MoneyDecimal(4120).times('0.05').toFixed(2)).toBe('206.00');
    expect(CANCELLED_ROUND).toMatchObject({ number: 1245, entries: 4120, stakes: '41200.00', feeKept: '206.00', participants: 412, minParticipants: 500 });
    expect(poolOf(1245)).toBe('41200.00'); // the line chart point (was a typed 46,850.00 that disagreed with the timeline caption)
    expect(feeOf(poolOf(1245))).toBe('206.00');
  });

  it('the cancelled bar carries the retained fee, the label names BOTH halves, and "Refunded" alone never appears', () => {
    expect(cancelled.key).toBe('1245');
    expect(cancelled.parts).toEqual([{ key: 'fees', value: '206.00' }]);
    expect(cancelled.note).toBe(CANCELLED_FEE_NOTE);
    expect(CANCELLED_FEE_NOTE).toBe('Stakes refunded · fee kept');
    expect(FEES_PER_ROUND.filter((f) => f.note)).toHaveLength(1);
    expect(FEES_PER_ROUND.some((f) => f.note === 'Refunded')).toBe(false);
  });

  it('the total includes the retained fee and equals the sum of the drawn bars (settled + cancelled + accruing)', () => {
    const bars = sumMoney(FEES_PER_ROUND.map((f) => f.parts[0]!.value));
    expect(new MoneyDecimal(FEES_TOTAL).equals(bars)).toBe(true);
    const withoutCancelled = new MoneyDecimal(bars).minus('206.00');
    expect(new MoneyDecimal(FEES_TOTAL).minus(withoutCancelled).toFixed(2)).toBe('206.00');
    expect(FEES_COUNTS).toEqual({ settled: 12, cancelled: 1, open: 1 }); // the note said "13 settled rounds"
    expect(charts).toContain(`${chartMoney(FEES_TOTAL, '').trim()} USDT`);
    expect(charts).toContain('12 settled rounds + #1,245 cancelled (stakes refunded, fee kept) + #1,248 accruing');
    expect(charts).not.toContain('13 settled rounds');
  });

  it('the chart prints the label on the bar, and the bar button says it (visible text, not only the aria-label)', () => {
    const out = html(<BarChart data={FEES_PER_ROUND} series={[{ key: 'fees', label: 'Platform fees', token: 'chart-series-1' }]} ariaLabel="Fees" />);
    expect(out).toMatch(/data-part="bar-note"[^>]*>Stakes refunded · fee kept</);
    expect(out).toContain('24 Nov 2026 · Round #1,245: 206.00 USDT — Stakes refunded · fee kept');
    // the label is positioned from the bar top, so it sits above a bar that exists
    expect(out).toMatch(/data-part="bar-note"[^>]*style="bottom:calc\([\d.]+% \+ 6px\)"/);
  });

  it('the tooltip of the cancelled bar has the value row AND a Status row', () => {
    const idx = FEES_PER_ROUND.findIndex((f) => f.note);
    const out = html(<BarChart data={FEES_PER_ROUND} series={[{ key: 'fees', label: 'Platform fees', token: 'chart-series-1' }]} ariaLabel="Fees" initialActive={idx} />);
    const tip = strip(out.slice(out.indexOf('data-slot="chart-tooltip"')));
    expect(tip).toContain('Platform fees 206.00 USDT');
    expect(tip).toContain('Status Stakes refunded · fee kept');
    // a settled bar has no Status row
    const settled = html(<BarChart data={FEES_PER_ROUND} series={[{ key: 'fees', label: 'Platform fees', token: 'chart-series-1' }]} ariaLabel="Fees" initialActive={0} />);
    expect(settled.slice(settled.indexOf('data-slot="chart-tooltip"'))).not.toContain('Status');
  });

  it('the table view lists the fee and a Status column', () => {
    const t = strip(html(<BarChartTable data={FEES_PER_ROUND} series={[{ key: 'fees', label: 'Platform fees', token: 'chart-series-1' }]} caption="Platform fees per round" />));
    expect(t).toContain('Status');
    expect(t).toContain('206.00 USDT');
    expect(t).toContain('Stakes refunded · fee kept');
  });

  it('the timeline caption reads the SAME numbers: 41,200.00 of 50,000.00 USDT, 4,120 entries, fee 206.00 not refunded', () => {
    const note = strip(html(<CancelledRoundNote />));
    expect(note).toContain('412 of the 500 players it needed (41,200.00 of 50,000.00 USDT, 4,120 entries)');
    expect(note).toContain('The stakes are refunded');
    expect(note).toContain('the platform fee (206.00 USDT, 4,120 entries × 0.05) is not refunded');
    expect(charts).not.toContain('46,850');
    expect(charts).toContain('41,200'); // the line chart's cancelled point reads the same round
  });
});

describe('ds#5 printed totals are derived from the arrays that are drawn', () => {
  it('the 20 histogram bins sum to exactly the 1,000 rolls the card says; the bin tooltip reads the bin it names', () => {
    const sum = DICE_BINS.reduce((s, b) => s + b.count, 0);
    expect(DICE_BINS).toHaveLength(20);
    expect(sum).toBe(1000); // was 1,006
    expect(DICE_STATS.total).toBe('1000');
    expect(DICE_STATS.expected).toBe('50');
    expect(DICE_BINS[9]).toMatchObject({ from: '45.00', to: '49.99', count: 52 });
    expect(DICE_STATS.tooltip).toEqual({ header: 'Rolls 45.00 – 49.99', value: '52 of 1,000' }); // was "54 of 1,000"
    expect(charts).toContain('last 1,000 rolls');
    expect(charts).toContain(`Min ${DICE_STATS.min} · max ${DICE_STATS.max} per bin`);
    expect(charts).toContain('52 of 1,000');
    expect(charts).not.toContain('54 of 1,000');
    expect(Math.min(...DICE_BINS.map((b) => b.count))).toBe(DICE_STATS.min);
    expect(Math.max(...DICE_BINS.map((b) => b.count))).toBe(DICE_STATS.max);
  });

  it('the multi tooltip names the day whose values it prints (26 Nov, not "24 Nov · today")', () => {
    expect(MULTI_TOOLTIP_DAY.header).toBe('26 Nov 2026');
    const parts = MULTI_TOOLTIP_DAY.parts.map((p) => p.value);
    expect(parts).toEqual(['214800', '125200', '94300', '32300']);
    expect(charts).toContain('26 Nov 2026');
    expect(charts).toContain(denseAggregate(stackTotal(MULTI_TOOLTIP_DAY.parts))); // 466.6K USDT
    expect(charts).not.toContain('24 Nov 2026 · today');
  });

  it('the fold card prints the per-network totals of the stacked chart, and they add up to its headline', () => {
    const sums = (key: string) => sumMoney(DEPOSITS_BY_NETWORK.map((d) => d.parts.find((p) => p.key === key)!.value));
    const byKey = Object.fromEntries(NETWORK_TOTALS.map((n) => [n.key, n.value]));
    expect(byKey['BNB Chain']).toBe(sums('bnb'));
    expect(byKey['Arbitrum']).toBe(sums('arbitrum'));
    expect(byKey['Ethereum']).toBe(sums('ethereum'));
    // Polygon + Solana = the chart's own "Other" series, every day
    expect(new MoneyDecimal(byKey['Polygon']!).plus(byKey['Solana']!).toFixed()).toBe(sums('other'));
    expect(sumMoney(NETWORK_TOTALS.map((n) => n.value))).toBe(new MoneyDecimal(DEPOSITS_TOTAL).toFixed());
    for (const k of ['bnb', 'arbitrum', 'ethereum']) expect(charts, k).toContain(denseAggregate(sums(k)));
    expect(charts).toContain(denseAggregate(sums('other')));
    // the old, disconnected card (3.2M / 1.5M / 900K / 241K) is gone
    expect(charts).not.toContain('3.2M USDT');
    expect(charts).not.toContain('241.0K USDT');
    expect(charts).toContain('Same 14 days and the same totals as the stacked chart');
  });

  it('the pool delta is computed from the two rounds it names (+7.8 % vs #1,247)', () => {
    expect(poolOf(1248)).toBe('186400.00');
    expect(new MoneyDecimal(POOL_DELTA).toDecimalPlaces(1, MoneyDecimal.ROUND_HALF_UP).toFixed(1)).toBe('7.8');
    expect(charts).toContain('+7.8% vs #1,247');
    expect(POOL_BY_ROUND).toHaveLength(14);
    expect(DEMO_CURRENT_ROUND.poolBalance).toBe(poolOf(1248));
  });

  it('every printed total of the section is the sum of its array: fees, deposits, rolls', () => {
    expect(charts).toContain(grouped(new MoneyDecimal(DEPOSITS_TOTAL).toFixed(2).split('.')[0]!) + '.' + DEPOSITS_TOTAL.split('.')[1]);
    expect(charts).toContain(chartMoney(FEES_TOTAL, '').trim());
    expect(charts).toContain('1,000');
  });
});

describe('ds#4 the dice banners, the history strip and the verifier come from one computation', () => {
  /** An independent implementation of the dice stream (node:crypto): HMAC-SHA256(serverSeed, "clientSeed:nonce:0"), first 32-bit word, rejection sampling over 0 … 9999. */
  function independentRoll(nonce: number): string {
    const mac = createHmac('sha256', DEMO_SEED.serverSeed).update(`${DEMO_SEED.clientSeed}:${nonce}:0`).digest();
    const u32 = mac.readUInt32BE(0);
    if (u32 >= 2 ** 32 - (2 ** 32 % 10_000)) throw new Error('word rejected — the test would need the next word');
    return (Math.floor(u32 % 10_000) / 100).toFixed(2);
  }

  it('an independent HMAC implementation reproduces the rolls of nonces 417 … 422 (and the skeptic’s 15.79 for 417)', () => {
    expect(independentRoll(417)).toBe('15.79');
    for (const n of [...DEMO_HISTORY_NONCES, 418]) expect(demoDiceRound(n).roll, `nonce ${n}`).toBe(independentRoll(n));
  });

  it('the won banner really wins (roll over 50.50) and the lose banner really loses; nets follow from the stake', () => {
    const win = demoDiceRound(DEMO_WIN_NONCE);
    const lose = demoDiceRound(DEMO_SEED.nonce);
    expect(win.win).toBe(true);
    expect(Number(independentRoll(DEMO_WIN_NONCE))).toBeGreaterThan(50.5);
    expect(lose.win).toBe(false);
    expect(Number(independentRoll(DEMO_SEED.nonce))).toBeLessThanOrEqual(50.5);
    expect(win.net).toBe('10.00'); // 10.00 stake × 2.0000 − 10.00
    expect(lose.net).toBe('-10.00');
  });

  it('the catalogue prints exactly those rolls — and none of the old typed values (73.21 / 31.07)', () => {
    const g = strip(html(<GameComponentsSection />));
    const win = demoDiceRound(DEMO_WIN_NONCE);
    const lose = demoDiceRound(DEMO_SEED.nonce);
    expect(g).toContain(`Pool Dice · roll over 50.50 · roll ${win.roll}`);
    expect(g).toContain(`Pool Dice · roll over 50.50 · roll ${lose.roll}`);
    expect(g).toContain(`nonce ${DEMO_WIN_NONCE}`);
    expect(g).toContain(`nonce ${DEMO_SEED.nonce}`);
    expect(g).not.toContain('73.21');
    expect(g).not.toContain('31.07');
    for (const roll of demoDiceHistory()) expect(g, `history roll ${roll}`).toContain(roll);
    expect(demoDiceHistory()).toEqual(DEMO_HISTORY_NONCES.map(independentRoll));
  });

  it('the lose banner IS the verifier’s round (same nonce): "Verify result" on it reproduces what the verifier panel shows', () => {
    expect(demoDiceRound(DEMO_SEED.nonce).roll).toBe(demoRoll().roll);
    const v = strip(html(<VerifierSpec state="verified" />));
    expect(v).toContain(`Computed roll ${demoRoll().roll}`);
  });
});

describe('runner#6 / ds#17 the heavy sections are lazy: heading and anchor are server-rendered, the specimens are not', () => {
  const IDS = ['motion', 'charts', 'game-components', 'user-components', 'admin-components'] as const;

  it('every deferred section keeps its anchor, heading and description in the server HTML and has a pending body', () => {
    for (const id of IDS) {
      const out = html(<DeferredSection id={id} />);
      expect(out, id).toContain(`<section id="${id}"`);
      expect(out, id).toContain(`id="${id}-title"`);
      expect(out, id).toContain(DEFERRED_SECTIONS[id].title);
      expect(out, id).toContain('data-deferred="pending"');
      expect(out, id).toContain('Loading specimens');
      // none of the specimens is in the first HTML
      expect(out, id).not.toContain('data-slot="chart-card"');
      expect(out, id).not.toContain('data-testid="duration-table"');
      expect(out, id).not.toContain('data-slot="pf-verifier"');
      expect(out, id).not.toContain('data-slot="audit-row"');
    }
  });

  it('the contents rail still lists them (the anchors the rail links to exist), in the catalogue order', () => {
    const rail = DS_SECTIONS.map(([id]) => id as string);
    for (const id of IDS) expect(rail).toContain(id);
    expect(rail.indexOf('motion')).toBeLessThan(rail.indexOf('dataviz'));
    expect(rail.indexOf('charts')).toBeGreaterThan(rail.indexOf('dataviz'));
    expect(IDS.every((id) => DEFERRED_SECTIONS[id].id === id)).toBe(true);
  });

  it('page.tsx imports none of the heavy section modules (a static import would put them back into the first load)', () => {
    const page = readFileSync(path.join(import.meta.dirname, '..', 'src', 'app', 'design-system', '(catalogue)', 'page.tsx'), 'utf8');
    for (const m of ['motion-section', 'charts-section', 'game-components-section', 'user-admin-sections']) expect(page, m).not.toContain(m);
    expect(page).toContain('DeferredSection');
    const deferred = readFileSync(path.join(import.meta.dirname, '..', 'src', 'app', 'design-system', '_sections', 'deferred-section.tsx'), 'utf8');
    expect(deferred).toContain("'use client'");
    for (const m of ['motion-section', 'charts-section', 'game-components-section', 'user-admin-sections']) expect(deferred, m).toContain(`import('./${m}')`);
    // …and no static import of them in the wrapper either
    expect(deferred).not.toMatch(/^import .* from '\.\/(motion|charts|game-components)-section'/m);
  });
});

describe('ds#13 / ds#14 / ds#15 / ds#16 honest wording of the specimens', () => {
  const read = (rel: string) => readFileSync(path.join(import.meta.dirname, '..', 'src', rel), 'utf8');

  it('the validator card says what validate_palette.js said: PASS except the accepted lightness band; the footer does not overstate', () => {
    const dv = read('app/design-system/_sections/dataviz-section.tsx');
    expect(dv).toContain('PASS except the accepted lightness band');
    expect(dv).toContain('overall verdict on these three slots is FAILED only because of the dark lightness band');
    expect(dv).not.toContain('a FAIL blocks the release of the palette');
    expect(dv).toContain('5.1:1');
    expect(dv).not.toContain('5.0:1');
  });

  it('no specimen presents a Figma placeholder as the real contract or sends the reader to a block explorer for it', () => {
    const c = charts;
    expect(c).not.toContain('contract v1.3.0');
    expect(c).not.toMatch(/block explorer/i);
    expect(c).toContain('placeholder values, not a transaction you can look up');
    const parts = read('components/design-system/account-admin-parts.tsx');
    expect(parts).toContain('DEMO contract {c.version}');
    expect(parts).not.toMatch(/Audited —/); // nothing is called audited on a placeholder
    expect(parts).not.toContain("'GlobalPool v1.3.0'");
  });

  it('no LIVE pill or "live" count on static DEMO specimens', () => {
    expect(html(<ChartsSection />)).not.toMatch(/>Live</); // the headline pill of ChartCard (the line chart's own endpoint label is home/pool-chart.tsx → handoff)
    expect(charts).not.toContain('live player count');
    expect(charts).toContain('DEMO player counts');
    expect(charts).toContain('No Live badge here');
  });

  it('the charts description no longer claims a table view behind EVERY chart', () => {
    expect(DEFERRED_SECTIONS.charts.description).not.toContain('a table view behind every chart');
    expect(DEFERRED_SECTIONS.charts.description).toContain('a table view behind the line, bar and histogram charts');
    const md = readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'docs', 'WEB_COMPONENTS.md'), 'utf8');
    expect(md).not.toContain('Every chart has a table view');
  });

  it('the VIP progress ring captions use the shared formatter on both numbers', () => {
    expect(charts).toContain('5,000 / 20,000 pts');
    expect(charts).toContain('20,000 / 20,000 pts');
    expect(charts).not.toMatch(/\b5000 \/ 20,000/);
    expect(charts).not.toMatch(/\b10000 \/ 20,000/);
  });
});
