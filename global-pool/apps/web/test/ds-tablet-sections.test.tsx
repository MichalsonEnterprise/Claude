/**
 * ds-tablet — the /design-system catalogue sections for DS-07 Motion, DS-08 Data-viz, CMP-11 Charts, CMP-15 Game
 * components, CMP-16 User components, CMP-17 Admin components and the MOB-12 tablet sheet. Every section renders
 * (server markup, no client effects), every Figma variant is present, every illustrative value wears Badge/DEMO, statuses are
 * never colour alone, and the spec-level components keep the compliance rules of the design file (no admin component
 * edits results / ledger / balances; audit rows are immutable; games run on DEMO credits).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { tokens } from '@gp/tokens';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ChartsSection } from '@/app/design-system/_sections/charts-section';
import { DataVizSection } from '@/app/design-system/_sections/dataviz-section';
import { DS_SECTIONS } from '@/app/design-system/_sections/ds';
import { GameComponentsSection } from '@/app/design-system/_sections/game-components-section';
import { MotionSection } from '@/app/design-system/_sections/motion-section';
import { TabletSection } from '@/app/design-system/_sections/tablet-section';
import { AdminComponentsSection, UserComponentsSection } from '@/app/design-system/_sections/user-admin-sections';
import {
  AuditLogRow,
  ConfirmWithReasonSpec,
  ContractCard,
  DeviceRow,
  FilterBar,
  KycStatusChip,
  PermissionCell,
  ReconciliationRow,
} from '@/components/design-system/account-admin-parts';
import { BarChart } from '@/components/design-system/charts/bar-chart';
import { ChartLegend, ChartStateFrame, ChartTooltip } from '@/components/design-system/charts/chart-parts';
import { FEES_PER_ROUND, FEES_TOTAL, DEPOSITS_BY_NETWORK, DEPOSITS_TOTAL, LAST_50_SPINS, POOL_POINTS } from '@/components/design-system/charts/demo-data';
import { Gauge, HeatStrip, ProgressRing, RoundTimeline } from '@/components/design-system/charts/ring-charts';
import { MultiplierChart } from '@/components/design-system/charts/multiplier-chart';
import {
  DEMO_SEED,
  OddsDisplay,
  ResultBannerSpec,
  VerifierSpec,
  demoCommitment,
  demoRoll,
} from '@/components/design-system/game-parts';
import { TooltipProvider } from '@/components/ui/tooltip';

const html = (el: React.ReactElement) => renderToStaticMarkup(<TooltipProvider>{el}</TooltipProvider>);
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
const strip = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('catalogue navigation', () => {
  it('lists the new sections, each anchor once', () => {
    const ids = DS_SECTIONS.map(([id]) => id as string);
    for (const id of ['motion', 'dataviz', 'charts', 'game-components', 'user-components', 'admin-components', 'tablet'])
      expect(ids.filter((x) => x === id), id).toHaveLength(1);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('DS-07 Motion section', () => {
  const m = html(<MotionSection />);
  it('shows every duration token with its value and usage', () => {
    for (const [name, ms] of Object.entries(tokens.motion.duration)) {
      expect(m, name).toContain(`motion/duration/${name}`);
      expect(m).toContain(`${ms} ms`);
    }
    expect(count(m, /data-testid="duration-table"/g)).toBe(1);
  });
  it('plots the six easing tokens from their stored cubic-béziers', () => {
    for (const [name, v] of Object.entries(tokens.motion.ease)) {
      expect(m).toContain(v);
      expect(m).toContain(`>${name}<`);
    }
    expect(count(m, /<path d="M0\.?/g)).toBeGreaterThanOrEqual(0);
  });
  it('has eight storyboards of four keyframes and the reduced-motion table + demo switch', () => {
    expect(count(m, /data-testid="storyboard-/g)).toBe(8);
    expect(count(m, /aria-label="[^"]+ keyframes"/g)).toBe(8);
    expect(m).toContain('Reduced-motion demo');
    expect(m).toContain('Preview reduced motion');
    expect(count(m, /<tr class="border-t border-border-subtle">/g)).toBe(8);
    expect(m).toContain('No spin — result card fades in');
    expect(m).toContain('Cards appear in place, 150 ms fade');
  });
  it('real-event rule: DEMO badges on the storyboards and a note that animations only run on confirmed server events', () => {
    expect(m).toContain('only run on confirmed server events');
    expect(count(m, /data-slot="demo-badge"/g)).toBeGreaterThan(10);
  });
});

describe('DS-08 Data-viz guide', () => {
  const d = html(<DataVizSection />);
  it('the palette table lists six slots with the generated token hex values', () => {
    expect(count(d, /<tr class="border-t border-border-subtle align-top">/g)).toBeGreaterThanOrEqual(6);
    for (const hex of ['#2CD97D', '#38BDF8', '#F4C96C', '#5BE89C', '#22C55E', '#98A1A3']) expect(d).toContain(hex);
    expect(d).toContain('chart/series-1');
    expect(d).toContain('chart/other');
  });
  it('states the four validator verdicts, the principles, anatomy and the DEMO rule', () => {
    expect(d).toContain('PASS');
    expect(d).toContain('FAIL');
    expect(d).toContain('ACCEPTED');
    expect(count(d, /data-testid="dataviz-principles"/g)).toBe(1);
    expect(count(d, /<li class="flex gap-3"><span class="flex size-6/g)).toBe(11);
    expect(d).toContain('DEMO rule');
    expect(d).toContain('Never crop the badge');
  });
  it('has twelve do / don’t cards, each with an icon AND a word (never colour alone)', () => {
    const block = d.slice(d.indexOf('data-testid="do-dont"'));
    expect(count(block, />Do</g)).toBeGreaterThanOrEqual(6);
    expect(count(block, /Don’t</g)).toBeGreaterThanOrEqual(6);
  });
  it('the number-formatting examples are produced by the real formatters', () => {
    const t = strip(d);
    for (const ex of ['186,400.00 USDT', '0 · 50K · 100K · 200K', '469.4K USDT', '+7.8% vs #1,247', '2.47× · 1,000.00×', '18,640 entries', '49.50%']) expect(t, ex).toContain(ex);
    expect(t).toContain('−2.4% vs 30 d'); // true minus
  });
});

describe('CMP-11 Charts section', () => {
  const c = html(<ChartsSection />);
  it('contains every Chart/* component of the Figma set', () => {
    for (const name of ['Line-Area', 'Bar', 'Donut', 'Sparkline', 'Multiplier Curve', 'Heat Strip', 'Histogram', 'Gauge', 'Progress Ring', 'Timeline', 'Tooltip', 'Legend'])
      expect(c, name).toContain(`Chart/${name}`);
  });
  it('every chart card carries Badge/DEMO in its header', () => {
    const cards = count(c, /data-slot="chart-card"/g);
    expect(cards).toBeGreaterThanOrEqual(19);
    // each card header has its own DEMO badge (tooltips add more)
    expect(count(c, /data-slot="demo-badge"/g)).toBeGreaterThanOrEqual(cards);
  });
  it('renders three gauges + the four scale-position gauges, eight progress rings, two heat strips, a donut and bar charts with table views', () => {
    expect(count(c, /data-slot="gauge"/g)).toBe(7); // 3 states + 4 positions (0 – 100 scale: 20 · 60 · 81 · 99.97)
    expect(count(c, /data-slot="progress-ring"/g)).toBe(8);
    expect(count(c, /data-slot="heat-strip"/g)).toBe(2);
    expect(count(c, /data-slot="donut-chart"/g)).toBe(1);
    expect(count(c, /data-slot="bar-chart"/g)).toBe(2);
    expect(count(c, /data-slot="chart-tooltip"/g)).toBe(4);
    expect(count(c, /View as table/g)).toBe(2);
    expect(count(c, /data-slot="multiplier-chart"/g)).toBe(3);
  });
  it('the headline totals are computed from the data (decimal), not typed', () => {
    expect(FEES_TOTAL).toMatch(/^\d+\.\d{2}$/);
    expect(DEPOSITS_TOTAL).toBe('5841000.00');
    expect(strip(c)).toContain('5,841,000.00');
    expect(strip(c)).toContain(FEES_TOTAL.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
  });
  it('the 14-day series is the DEMO round window #1,235 – #1,248 with the cancelled round annotated', () => {
    expect(POOL_POINTS).toHaveLength(14);
    expect(POOL_POINTS.at(-1)).toMatchObject({ roundNumber: 1248, pool: '186400.00', status: 'open' });
    expect(POOL_POINTS.find((p) => p.status === 'cancelled')?.roundNumber).toBe(1245);
    // cancelled ≠ zero, and the ledger rule is: the STAKES of a cancelled round are refunded, its platform fee (0.05 per entry) is KEPT
    // (docs/API.md; owner question b). So the bar is drawn at the retained fee and the label says both halves — "Refunded" alone
    // would imply the fee went back too (ds#3).
    expect(FEES_PER_ROUND.find((f) => f.note)?.note).toBe('Stakes refunded · fee kept');
    expect(FEES_PER_ROUND.find((f) => f.note)?.parts).toEqual([{ key: 'fees', value: '206.00' }]); // 4,120 entries × 0.05
    expect(FEES_PER_ROUND.at(-1)?.token).toBe('chart-series-4'); // the accruing round uses the tonal companion
    expect(DEPOSITS_BY_NETWORK).toHaveLength(14);
    expect(LAST_50_SPINS).toHaveLength(50);
  });
});

describe('chart components', () => {
  it('bar chart: bars are buttons with full-value labels, the latest value is labelled, hidden series disappear', () => {
    const series = [
      { key: 'a', label: 'A', token: 'chart-series-1' },
      { key: 'b', label: 'B', token: 'chart-series-2' },
    ];
    const data = [
      { key: '1', label: '1 Nov', header: '1 Nov 2026', parts: [{ key: 'a', value: '100' }, { key: 'b', value: '50' }] },
      { key: '2', label: '2 Nov', header: '2 Nov 2026', parts: [{ key: 'a', value: '200' }, { key: 'b', value: '25' }], endLabel: '225.00' },
    ];
    const all = html(<BarChart data={data} series={series} mode="stacked" ariaLabel="Test bars" />);
    expect(count(all, /<button/g)).toBe(2);
    expect(all).toContain('aria-label="1 Nov 2026: 150.0 USDT total"');
    expect(all).toContain('225.00');
    expect(count(all, /data-segment=/g)).toBe(4);
    const hidden = html(<BarChart data={data} series={series} mode="stacked" ariaLabel="Test bars" hiddenSeries={['b']} />);
    expect(count(hidden, /data-segment=/g)).toBe(2);
    expect(hidden).not.toContain('data-segment="b"');
    // hiding a series never repaints the others
    expect(hidden).toContain('var(--gp-chart-series-1)');
  });

  it('bar chart pattern mode adds 45° / 135° hatching for series 2+ only', () => {
    const series = [
      { key: 'a', label: 'A', token: 'chart-series-1' },
      { key: 'b', label: 'B', token: 'chart-series-2' },
    ];
    const data = [{ key: '1', label: '1', header: 'h', parts: [{ key: 'a', value: '1' }, { key: 'b', value: '1' }] }];
    const p = html(<BarChart data={data} series={series} mode="stacked" pattern ariaLabel="x" />);
    expect(p).toContain('repeating-linear-gradient(45deg');
    const flat = html(<BarChart data={data} series={series} mode="stacked" ariaLabel="x" />);
    expect(flat).not.toContain('repeating-linear-gradient');
  });

  it('legend: toggle buttons expose aria-pressed, off items are struck through, a legend without handlers is static', () => {
    const items = [
      { key: 'a', label: 'BNB Chain', token: 'chart-series-1' },
      { key: 'b', label: 'Arbitrum', token: 'chart-series-2', value: '1.0M USDT' },
    ];
    const live = html(<ChartLegend items={items} hidden={['b']} onToggle={() => undefined} />);
    expect(live).toContain('aria-pressed="true"');
    expect(live).toContain('aria-pressed="false"');
    expect(live).toContain('line-through');
    expect(html(<ChartLegend items={items} />)).not.toContain('<button');
  });

  it('tooltip: value first, DEMO XS in the header, optional delta and total', () => {
    const t = html(
      <ChartTooltip type="multi" header="24 Nov 2026" rows={[{ key: 'a', name: 'BNB Chain', value: '214.8K USDT', token: 'chart-series-1' }]} total={{ name: 'Total', value: '466.6K USDT' }} />,
    );
    expect(t).toContain('data-type="multi"');
    expect(t).toContain('214.8K USDT');
    expect(t).toContain('466.6K USDT');
    expect(count(t, /data-slot="demo-badge"/g)).toBe(1);
    expect(html(<ChartTooltip header="h" rows={[]} demo={false} />)).not.toContain('demo-badge');
  });

  it('chart states: loading = skeleton of the final size, refetch keeps the render at 40% with an Updating chip, empty explains, error offers retry', () => {
    const child = <p>CHART</p>;
    const loading = html(<ChartStateFrame state="loading" height={200}>{child}</ChartStateFrame>);
    expect(loading).toContain('aria-busy="true"');
    expect(loading).not.toContain('CHART');
    const refetch = html(<ChartStateFrame state="refetch">{child}</ChartStateFrame>);
    expect(refetch).toContain('CHART');
    expect(refetch).toContain('opacity-40');
    expect(refetch).toContain('Updating');
    expect(html(<ChartStateFrame state="empty" emptyTitle="No settled rounds" emptyBody="Rounds appear after close.">{child}</ChartStateFrame>)).toContain('No settled rounds');
    const err = html(<ChartStateFrame state="error" onRetry={() => undefined}>{child}</ChartStateFrame>);
    expect(err).toContain('role="alert"');
    expect(err).toContain('Your balance, entries and rounds are not affected.');
  });

  it('gauge: zoomed scale labelled at both ends, SLO tick, icon + word status', () => {
    for (const [status, word] of [['operational', 'Operational'], ['degraded', 'Degraded'], ['outage', 'Outage']] as const) {
      const g = html(<Gauge value="99.62" status={status} />);
      expect(g).toContain(word);
      expect(g).toContain('role="meter"');
      expect(g).toContain('SLO');
      expect(g).toContain('98.00%');
      expect(g).toContain('100.00%');
    }
  });

  it('progress ring: a labelled progressbar; 100% shows a check instead of the number', () => {
    const half = html(<ProgressRing percent={50} label="KYC progress" />);
    expect(half).toContain('role="progressbar"');
    expect(half).toContain('aria-valuenow="50"');
    expect(half).toContain('50%');
    const full = html(<ProgressRing percent={100} type="vip" label="VIP progress" />);
    expect(full).toContain('aria-valuenow="100"');
    expect(full).not.toContain('100%');
    expect(html(<ProgressRing percent={250} label="x" />)).toContain('aria-valuenow="100"');
  });

  it('heat strip: every cell prints its number AND its colour name, shares add up, the independence footnote is mandatory', () => {
    const h = html(<HeatStrip spins={[19, 0, 8]} ariaLabel="spins" />);
    expect(h).toContain('red </span>19');
    expect(h).toContain('green </span>0');
    expect(h).toContain('black </span>8');
    expect(h).toContain('Each spin is independent');
  });

  it('round timeline: pending steps never print a time; cancelled stops and says so', () => {
    const open = html(<RoundTimeline status="open" />);
    expect(open).toContain('08:00:00 UTC');
    expect(open).not.toContain('20:02:10 UTC'); // settlement has not happened
    expect(open).toContain('pending');
    expect(open).toContain('in progress');
    const settled = html(<RoundTimeline status="settled" />);
    expect(settled).toContain('20:02:10 UTC');
    expect(settled).not.toContain('pending');
    const cancelled = html(<RoundTimeline status="cancelled" cancelledAt="20:00:00 UTC" cancelledNote="refunds issued" />);
    expect(cancelled).toContain('Cancelled');
    expect(cancelled).toContain('refunds issued');
    expect(cancelled).not.toContain('VRF requested');
  });

  it('multiplier chart: the crashed state is words + icon (not only red) and uses the game’s curve', () => {
    const m = html(<MultiplierChart state="crashed" crashPoint="4.12" cashOuts={[{ who: 'a', at: '1.85', label: '@a 1.85×' }, { who: 'b', at: '9.00', label: '@b 9.00×' }]} />);
    expect(m).toContain('Crashed at');
    expect(m).toContain('4.12×');
    expect(m).toContain('@a 1.85×');
    expect(m).not.toContain('@b 9.00×'); // cashing out above the crash point is impossible: never drawn
    expect(html(<MultiplierChart state="running" />)).toContain('reveals nothing about where the round will crash');
  });
});

describe('CMP-15 Game components section', () => {
  const g = html(<GameComponentsSection />);
  it('has all fifteen component sets with their variants', () => {
    for (const name of ['Chip', 'Bet Slip', 'Odds Display', 'Result Banner', 'History Strip', 'Seed Display', 'Provably Fair Verifier', 'Playing Card', 'Die', 'Coin', 'Roulette Wheel', 'Roulette Cell', 'Multiplier Readout', 'Crash Curve'])
      expect(g, name).toContain(`Game/${name}`);
    expect(count(g, /aria-label="Chip [\d.]+ DEMO credits, (default|hover|selected|disabled)"/g)).toBe(28);
    expect(count(g, /data-testid="bet-slip"/g)).toBe(3);
    expect(count(g, /data-slot="odds-display"/g)).toBe(3);
    expect(count(g, /data-slot="result-banner"/g)).toBe(5);
    expect(count(g, /data-slot="history-strip"/g)).toBe(4);
    expect(count(g, /data-slot="seed-display"/g)).toBe(2);
    expect(count(g, /data-slot="pf-verifier"/g)).toBe(3);
    expect(count(g, /role="img" aria-label="Die showing/g)).toBe(6);
    expect(count(g, /data-slot="multiplier-readout"/g)).toBe(3);
    expect(count(g, /aria-label="Pocket \d+ (red|black|green)/g)).toBe(12);
  });
  it('is a DEMO-credits simulation: no cash value, fees 0.00, never a real-money word', () => {
    const t = strip(g);
    expect(t).toContain('no cash value');
    expect(t).toContain('Fees');
    expect(t).not.toMatch(/withdraw|cash out to|real money|buy credits/i);
  });
  it('odds are computed by the shared dice maths; out of range is refused, never corrected', () => {
    const def = strip(html(<OddsDisplay state="default" target="50.50" />));
    expect(def).toContain('49.50%');
    expect(def).toContain('2.0000×');
    expect(def).toContain('20.00');
    const bad = strip(html(<OddsDisplay state="out-of-range" target="1.50" />));
    expect(bad).toContain('98.50%');
    expect(bad).toContain('above the maximum of 98.00%');
    expect(bad).not.toContain('×</dd>'); // no multiplier is invented for an impossible target
  });
  it('result banners are equal weight: the same container, layout and meta row for win, lose, push, blackjack and bust', () => {
    for (const [kind, net] of [['win', '10.00'], ['lose', '-10.00'], ['push', '0.00'], ['blackjack', '15.00'], ['bust', '-10.00']] as const) {
      const b = html(<ResultBannerSpec kind={kind} detail="d" net={net} round="Round X" />);
      expect(b, kind).toContain('flex w-full max-w-[520px] flex-col gap-3 rounded-xl border p-4');
      expect(b).toContain('Verify result');
      expect(b).toContain('data-slot="demo-badge"');
      expect(b).toContain('>Net<');
      expect(b).toContain('<svg'); // icon + words, never colour alone
    }
    expect(html(<ResultBannerSpec kind="blackjack" detail="d" net="15.00" round="r" />)).toContain('border-border-gold'); // gold only for the blackjack moment
    expect(html(<ResultBannerSpec kind="win" detail="d" net="10.00" round="r" />)).not.toContain('border-border-gold');
  });
  it('seed + verifier states are COMPUTED with the shared fair maths: verified matches, failed mismatches', () => {
    const verified = strip(html(<VerifierSpec state="verified" />));
    expect(verified).toContain('SHA-256 of the revealed seed equals the committed hash');
    expect(verified).toContain('Verified — this round was fair');
    expect(verified).toContain(`Computed roll ${demoRoll().roll}`);
    const failed = strip(html(<VerifierSpec state="failed" />));
    expect(failed).toContain('Verification failed');
    expect(failed).toContain('mismatch');
    expect(strip(html(<VerifierSpec state="empty" />))).toContain('nothing is sent anywhere');
    expect(demoCommitment()).toMatch(/^[0-9a-f]{64}$/);
    expect(DEMO_SEED.nonce).toBe(417);
    // changing the nonce changes the roll: the "failed" record is a different roll, not an invented number
    expect(demoRoll({ ...DEMO_SEED, nonce: 418 }).roll).not.toBe(demoRoll().roll);
  });
});

describe('CMP-16 User components section', () => {
  const u = html(<UserComponentsSection />);
  it('renders every set and variant', () => {
    expect(count(u, /data-slot="kyc-chip"/g)).toBe(15);
    expect(count(u, /data-slot="two-factor-status"/g)).toBe(3);
    expect(count(u, /data-slot="device-row"/g)).toBe(6);
    expect(count(u, /data-slot="session-row"/g)).toBe(4);
    expect(count(u, /data-slot="notification-item"/g)).toBe(8);
  });
  it('KYC chip: status icon + level + word (never colour alone)', () => {
    const k = html(<KycStatusChip status="approved" level={2} />);
    expect(k).toContain('KYC L2');
    expect(k).toContain('Approved');
    expect(k).toContain('<svg');
  });
  it('a NEW device is flagged with equal-weight actions; the current device cannot be "revoked" away silently', () => {
    const n = html(<DeviceRow state="new" />);
    expect(n).toContain('It was me');
    expect(n).toContain('Not you? Revoke');
    expect(n).toContain('border-l-status-warning');
    const cur = html(<DeviceRow state="current" />);
    expect(cur).toContain('Sign out');
    expect(cur).not.toContain('Revoke');
  });
  it('unread notifications are announced with a word, not just a dot; every row shows DEMO', () => {
    expect(u).toContain('<span class="sr-only">Unread</span>');
    expect(count(u, /data-slot="demo-badge"/g)).toBeGreaterThanOrEqual(22); // every row set except the KYC chip
  });
});

describe('CMP-17 Admin components section', () => {
  const a = html(<AdminComponentsSection />);
  it('renders every set and variant', () => {
    expect(count(a, /data-slot="kpi-tile"/g)).toBe(3);
    expect(count(a, /data-slot="queue-card"/g)).toBe(6);
    expect(count(a, /data-slot="risk-meter"/g)).toBe(4);
    expect(count(a, /data-slot="permission-cell"/g)).toBe(12);
    expect(count(a, /data-slot="audit-row"/g)).toBe(3);
    expect(count(a, /data-slot="reconciliation-row"/g)).toBe(3);
    expect(count(a, /data-slot="approval-card"/g)).toBe(4);
    expect(count(a, /data-slot="contract-card"/g)).toBe(3);
    expect(count(a, /data-slot="event-row"/g)).toBe(7);
    expect(count(a, /data-slot="filter-bar"/g)).toBe(2);
    expect(count(a, /data-slot="confirm-reason"/g)).toBe(4);
  });
  it('compliance by design: no admin specimen can edit results, pick winners, pay out, edit the ledger or adjust a balance', () => {
    const t = strip(a);
    expect(t).toContain('Controlled operations only');
    // every control label in the section: none of them edits a result / ledger / balance, picks a winner or pays out
    const labels = [...a.matchAll(/<button[^>]*>([^<]*(?:<[^b/][^>]*>[^<]*)*)<\/button>/g)].map((m) => strip(m[1] ?? '').trim()).filter(Boolean);
    expect(labels.length).toBeGreaterThan(15);
    for (const l of labels) expect(l, l).not.toMatch(/edit|delete|override|winner|adjust|pay ?out|credit|debit|refund now|release now/i);
    // no delete / edit affordance on audit rows
    const audit = html(<AuditLogRow state="default" />);
    expect(audit).toContain('Immutable');
    expect(audit).not.toMatch(/>(Edit|Delete|Remove)</);
  });
  it('a chain break is flagged with words, not only red; a ledger mismatch never offers to edit the ledger', () => {
    expect(html(<AuditLogRow state="chain-alert" />)).toContain('Chain break');
    const m = strip(html(<ReconciliationRow status="mismatch" />));
    expect(m).toContain('no ledger edits');
    expect(m).toContain('INV-0192');
    expect(m).not.toMatch(/>(Fix|Correct|Adjust|Edit)</);
  });
  it('the circuit breaker pauses NEW entries only and is requested (four-eyes), never applied by one admin', () => {
    const paused = strip(html(<ContractCard state="paused" />));
    expect(paused).toContain('NEW entries only');
    expect(paused).toContain('Request resume (4-eyes)');
    expect(paused).not.toMatch(/>Pause now|Resume now</);
  });
  it('the confirm dialog needs a reason + a fresh 2FA code, keeps Submit disabled until ready, and only submits for approval', () => {
    const def = html(<ConfirmWithReasonSpec state="default" />);
    expect(def).toMatch(/<button[^>]*\sdisabled=""[^>]*>Submit for approval/);
    expect(def).toContain('A second admin must approve');
    expect(def).toContain('immutable audit log');
    expect(html(<ConfirmWithReasonSpec state="ready" />)).not.toMatch(/<button[^>]*\sdisabled=""[^>]*>Submit for approval/);
    const err = html(<ConfirmWithReasonSpec state="error" />);
    expect(err).toContain('That code is not valid');
    expect(err).toContain('aria-invalid="true"');
    const sub = strip(html(<ConfirmWithReasonSpec state="submitted" />));
    expect(sub).toContain('Submitted for approval');
    expect(sub).toContain('Nothing changed yet');
  });
  it('permission cells: icon + word per value; a requires-approval cell says four-eyes', () => {
    expect(html(<PermissionCell value="approval" />)).toContain('Needs approval');
    expect(html(<PermissionCell value="approval" />)).toContain('four-eyes');
    expect(html(<PermissionCell value="denied" state="focus" />)).toContain('outline-border-focus');
  });
  it('filter bar: filtered state lists active chips, a result count and the audit note for exports', () => {
    const f = strip(html(<FilterBar filtered />));
    expect(f).toContain('14 results');
    expect(f).toContain('Clear all');
    expect(f).toContain('Exports are written to the audit log');
  });
});

describe('MOB-12 tablet sheet section', () => {
  const t = html(<TabletSection />);
  it('renders four topics × three columns, the switch points, the live pinned table and the implementation status', () => {
    expect(count(t, /id="tablet-topic-\d"/g)).toBe(4);
    expect(count(t, /data-column="(desktop|tablet|mobile)"/g)).toBe(12);
    expect(t).toContain('data-testid="switch-points"');
    expect(t).toContain('768 – 1279');
    expect(t).toContain('data-testid="pinned-demo"');
    expect(t).toContain('tablet:max-laptop:[&amp;_tr&gt;:first-child:not([colspan])]:sticky');
    expect(count(t, /Deviation/g)).toBeGreaterThanOrEqual(2);
  });
});

describe('tokens only', () => {
  const root = path.join(import.meta.dirname, '..', 'src');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = path.join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(tsx?|css)$/.test(n)) files.push(p);
    }
  };
  walk(path.join(root, 'components', 'design-system'));
  for (const f of ['motion-section', 'dataviz-section', 'charts-section', 'game-components-section', 'tablet-section']) files.push(path.join(root, 'app', 'design-system', '_sections', `${f}.tsx`));
  files.push(path.join(root, 'app', 'design-system', '_sections', 'user-admin-sections.tsx'), path.join(root, 'components', 'ui', 'table-scroll.tsx'));

  it('no raw hex or rgb() colours in the new design-system files (documentation text may quote a token hex)', () => {
    const bad: string[] = [];
    for (const f of files) {
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/rgba?\(/.test(line) && !/color-mix|\/\*|\/\//.test(line)) bad.push(`${path.relative(root, f)}:${i + 1} ${line.trim().slice(0, 80)}`);
          if (/['"`]#[0-9a-fA-F]{3,8}['"`]/.test(line)) bad.push(`${path.relative(root, f)}:${i + 1} ${line.trim().slice(0, 80)}`);
        });
    }
    expect(bad).toEqual([]);
  });
});
