import type { RgReportResponse } from '@gp/shared/schemas';
import { describe, expect, it } from 'vitest';

import {
  addToBucket,
  durationLabel,
  exclusionStatus,
  exclusionViewWhere,
  isBreak,
  isLong,
  isSmallCell,
  pct,
  suppressSmallCells,
  weekBuckets,
  weekLabel,
  weekStartOf,
} from './rg-logic';

const d = (s: string) => new Date(s);
const NOW = d('2026-11-27T12:00:00Z'); // a Friday

describe('exclusionStatus (read-only states of a break / self-exclusion)', () => {
  const base = { reopenRequestedAt: null, reopenedAt: null };

  it('a running break is active cooling-off; a running self-exclusion is active; permanent is active forever', () => {
    expect(exclusionStatus({ ...base, duration: '7d', startsAt: d('2026-11-25T00:00:00Z'), endsAt: d('2026-12-02T00:00:00Z') }, NOW)).toMatchObject({ status: 'active', label: 'Cooling-off' });
    expect(exclusionStatus({ ...base, duration: '1y', startsAt: d('2026-01-01T00:00:00Z'), endsAt: d('2027-01-01T00:00:00Z') }, NOW).status).toBe('active');
    expect(exclusionStatus({ ...base, duration: 'permanent', startsAt: d('2020-01-01T00:00:00Z'), endsAt: null }, NOW)).toMatchObject({ status: 'active', label: 'Active · permanent' });
  });

  it('a finished break is simply ended', () => {
    expect(exclusionStatus({ ...base, duration: '24h', startsAt: d('2026-11-20T00:00:00Z'), endsAt: d('2026-11-21T00:00:00Z') }, NOW).status).toBe('ended');
  });

  it('a finished 6m / 1y / 5y self-exclusion stays CLOSED until the player asks, waits 24 h and confirms', () => {
    const ended = { duration: '1y', startsAt: d('2025-11-20T00:00:00Z'), endsAt: d('2026-11-20T00:00:00Z') };
    expect(exclusionStatus({ ...ended, ...base }, NOW).status).toBe('awaiting_reopen_request');
    const asked = exclusionStatus({ ...ended, reopenRequestedAt: d('2026-11-27T09:15:00Z'), reopenedAt: null }, NOW);
    expect(asked.status).toBe('cooling_down');
    expect(asked.reopenAvailableAt?.toISOString()).toBe('2026-11-28T09:15:00.000Z');
    expect(exclusionStatus({ ...ended, reopenRequestedAt: d('2026-11-25T09:15:00Z'), reopenedAt: null }, NOW).status).toBe('ready_to_reopen');
    expect(exclusionStatus({ ...ended, reopenRequestedAt: d('2026-11-25T09:15:00Z'), reopenedAt: d('2026-11-26T10:00:00Z') }, NOW).status).toBe('reopened');
  });

  it('classifies durations', () => {
    expect(isBreak('24h') && isBreak('7d') && isBreak('30d')).toBe(true);
    expect(isBreak('6m') || isBreak('permanent')).toBe(false);
    expect(isLong('6m') && isLong('1y') && isLong('5y')).toBe(true);
    expect(isLong('permanent')).toBe(false);
    expect(durationLabel('1y')).toBe('1 year');
    expect(durationLabel('weird')).toBe('weird');
  });
});

describe('exclusionViewWhere', () => {
  it('active = started and (permanent, running, or a long one that was never reopened)', () => {
    const w = exclusionViewWhere('active', NOW);
    expect(w).toMatchObject({ startsAt: { lte: NOW } });
    expect(JSON.stringify(w)).toContain('"reopenedAt":null');
    expect(JSON.stringify(w)).toContain('6m');
  });
  it('ending = ends within 7 days; reinstatement = long, ended, asked, not reopened; ended = last 90 days', () => {
    expect(exclusionViewWhere('ending', NOW)).toEqual({ endsAt: { gt: NOW, lte: d('2026-12-04T12:00:00Z') } });
    expect(exclusionViewWhere('reinstatement', NOW)).toMatchObject({ reopenedAt: null, reopenRequestedAt: { not: null }, endsAt: { lte: NOW } });
    expect(exclusionViewWhere('ended', NOW)).toMatchObject({ endsAt: { lte: NOW, gte: d('2026-08-29T12:00:00Z') } });
  });
});

describe('weeks (UTC, Monday start)', () => {
  it('finds the Monday of a week', () => {
    expect(weekStartOf(NOW).toISOString()).toBe('2026-11-23T00:00:00.000Z');
    expect(weekStartOf(d('2026-11-29T23:59:59Z')).toISOString()).toBe('2026-11-23T00:00:00.000Z'); // Sunday
    expect(weekStartOf(d('2026-11-30T00:00:00Z')).toISOString()).toBe('2026-11-30T00:00:00.000Z'); // next Monday
    expect(weekLabel(d('2026-11-23T00:00:00Z'))).toBe('w/c 23 Nov');
  });

  it('builds the weeks covering the period, oldest first, each with zeroed series', () => {
    const w = weekBuckets(30, NOW, ['a', 'b']);
    expect(w[0]!.weekStart).toBe('2026-10-26');
    expect(w.at(-1)!.weekStart).toBe('2026-11-23');
    expect(w).toHaveLength(5);
    expect(w[0]!.values).toEqual({ a: 0, b: 0 });
  });

  it('adds counts to the right week and ignores rows outside the period or unknown series', () => {
    const w = weekBuckets(30, NOW, ['a']);
    addToBucket(w, d('2026-11-24T10:00:00Z'), 'a', 2);
    addToBucket(w, d('2026-11-26T10:00:00Z'), 'a', 1);
    addToBucket(w, d('2026-09-01T10:00:00Z'), 'a', 5);
    addToBucket(w, d('2026-11-24T10:00:00Z'), 'zzz', 5);
    expect(w.at(-1)!.values.a).toBe(3);
    expect(w.reduce((n, x) => n + (x.values.a ?? 0), 0)).toBe(3);
  });

  it('percentages have one decimal and no division by zero', () => {
    expect(pct(15906, 41206)).toBe(38.6);
    expect(pct(1, 3)).toBe(33.3);
    expect(pct(0, 0)).toBeNull();
  });
});

describe('small-cell suppression for readers without aml.read (fx12, security#15)', () => {
  const base = (): RgReportResponse => ({
    generatedAt: '2026-11-27T12:00:00.000Z',
    period: { from: '2026-10-28T12:00:00.000Z', to: '2026-11-27T12:00:00.000Z', days: 30 },
    kpis: {
      playersWithLimit: { count: 1, of: 1200, pct: 0.1 },
      playersWithPendingChange: 4,
      breaksStarted: { coolingOff: 5, selfExclusion: 0 },
      realityCheckAnswers: { continue: 12, history: 3, break: 40, total: 55 },
    },
    limitsSet: {
      series: [{ key: 'deposit', label: 'Deposit' }],
      weeks: [
        { weekStart: '2026-11-16', label: 'w/c 16 Nov', values: { deposit: 2 } },
        { weekStart: '2026-11-23', label: 'w/c 23 Nov', values: { deposit: 9 } },
      ],
      total: 11,
    },
    breaks: {
      series: [{ key: 'self_exclusion', label: 'Self-exclusion' }],
      weeks: [{ weekStart: '2026-11-23', label: 'w/c 23 Nov', values: { self_exclusion: 0 } }],
      total: 0,
    },
    limitStock: [
      { type: 'deposit', label: 'Deposit', players: 4 },
      { type: 'loss', label: 'Loss', players: 5 },
      { type: 'participation', label: 'Participation', players: 0 },
    ],
    notMeasured: [],
    note: '',
    controls: { canExport: true },
    suppression: { applied: false, threshold: 5, maskedCells: 0 },
  });

  it('a cell is small when it is 1 to 4 (never 0, never 5 or more)', () => {
    expect([0, 1, 4, 5, 6].map((n) => isSmallCell(n))).toEqual([false, true, true, false, false]);
    expect(isSmallCell(null)).toBe(false);
  });

  it('masks every 1..4 cell with null, keeps 0 and >= 5, and masks a total that would give a masked cell back', () => {
    const input = base();
    const out = suppressSmallCells(input);
    expect(out.suppression).toEqual({ applied: true, threshold: 5, maskedCells: 5 });
    expect(out.kpis.playersWithLimit).toEqual({ count: null, of: 1200, pct: null }); // the percentage of a masked count too
    expect(out.kpis.playersWithPendingChange).toBeNull();
    expect(out.kpis.breaksStarted).toEqual({ coolingOff: 5, selfExclusion: 0 });
    expect(out.kpis.realityCheckAnswers).toEqual({ continue: 12, history: null, break: 40, total: null }); // 55 - 12 - 40 = 3
    expect(out.limitsSet.weeks.map((w) => w.values.deposit)).toEqual([null, 9]);
    expect(out.limitsSet.total).toBeNull(); // 11 - 9 = 2
    expect(out.breaks.total).toBe(0); // nothing masked there: shown
    expect(out.limitStock.map((s) => s.players)).toEqual([null, 5, 0]);
    // pure: the input is untouched; idempotent
    expect(input.kpis.playersWithLimit.count).toBe(1);
    expect(suppressSmallCells(out)).toEqual(out);
  });

  it('a report without small cells is unchanged apart from the flag', () => {
    const r = base();
    r.kpis.playersWithLimit = { count: 600, of: 1200, pct: 50 };
    r.kpis.playersWithPendingChange = 0;
    r.kpis.realityCheckAnswers = { continue: 12, history: 8, break: 40, total: 60 };
    r.limitsSet.weeks[0]!.values.deposit = 20;
    r.limitsSet.total = 29;
    r.limitStock = r.limitStock.map((s) => ({ ...s, players: 30 }));
    const out = suppressSmallCells(r);
    expect(out.suppression.maskedCells).toBe(0);
    expect({ ...out, suppression: r.suppression }).toEqual(r);
  });
});
