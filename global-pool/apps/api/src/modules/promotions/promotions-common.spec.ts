import { describe, expect, it } from 'vitest';

import { amountOf, baseView, claimLabel, claimView, type ClaimRow } from './promotions-common';

const row = (over: Partial<ClaimRow> = {}): ClaimRow => ({
  id: 'c1',
  userId: 'u1',
  kind: 'daily_reward',
  claimKey: 'daily:u1:2026-12-01',
  amount: '0.5',
  periodKey: '2026-12-01',
  details: { streakDay: 4 },
  createdAt: new Date('2026-12-01T09:00:00Z'),
  ...over,
});

describe('promotions view helpers', () => {
  it('formats DEMO credit amounts with 2–6 decimals, never as floats', () => {
    expect(amountOf('0.5')).toBe('0.50');
    expect(amountOf({ toFixed: () => '19.603960' })).toBe('19.60396');
    expect(amountOf('1000')).toBe('1000.00');
  });

  it('labels every claim kind in plain words', () => {
    expect(claimLabel('daily_reward', { streakDay: 3 }, null)).toBe('Daily reward · day 3');
    expect(claimLabel('mission', { title: 'Play 50 rounds of Orbit Rush' }, null)).toBe(
      'Mission · Play 50 rounds of Orbit Rush',
    );
    expect(claimLabel('rakeback', {}, null)).toBe('Rakeback claim');
    expect(claimLabel('cashback', {}, '2026-11-16')).toBe('Weekly cashback · week of 16 Nov');
    expect(claimLabel('tournament_prize', { title: 'Orbit Rush Sprint', rank: 4 }, null)).toBe(
      'Orbit Rush Sprint · rank 4',
    );
    expect(claimLabel('welcome_release', {}, null)).toBe('Welcome bonus released');
    expect(claimLabel('something_else', null, null)).toBe('Promotion');
  });

  it('claim views carry the amount, label and ISO time', () => {
    expect(claimView(row())).toEqual({
      id: 'c1',
      kind: 'daily_reward',
      label: 'Daily reward · day 4',
      amount: '0.50',
      periodKey: '2026-12-01',
      createdAt: '2026-12-01T09:00:00.000Z',
    });
  });

  it('every promotions view is labelled DEMO credits with no cash value', () => {
    const v = baseView(new Date('2026-12-01T09:00:00Z'), '1000.00', {
      canClaim: true,
      blocked: null,
    });
    expect(v).toMatchObject({
      currency: 'DEMO',
      cashValue: false,
      isDemo: true,
      label: 'DEMO credits · no cash value',
      serverTime: '2026-12-01T09:00:00.000Z',
    });
  });
});
