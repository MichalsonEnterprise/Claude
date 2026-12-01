import { describe, expect, it } from 'vitest';

import { DemoListAdapter, NAME_MATCH_THRESHOLD, nameScore, nameTokens } from './sanctions.provider';

describe('sanctions DEMO list adapter', () => {
  const p = new DemoListAdapter();

  it('is never a live provider and says so', () => {
    expect(p.live).toBe(false);
    expect(p.key).toBe('demo_list');
    expect(p.lists()[0]!.name).toContain('fictional');
  });

  it('tokenises names without diacritics, punctuation or one-letter parts', () => {
    expect(nameTokens('VELASCO, Inés')).toEqual(['velasco', 'ines']);
    expect(nameTokens('  J. R.  Doe ')).toEqual(['doe']);
  });

  it('scores identical token sets 100 regardless of order, case and accents', () => {
    expect(nameScore('Ines Velasco DEMO', 'VELASCO DEMO, Ines')).toBe(100);
    expect(nameScore('demo LISTED person', 'Demo Listed Person')).toBe(100);
  });

  it('scores partial overlap by the shared share of the longer name and 0 without overlap', () => {
    expect(nameScore('Ines Velasco', 'VELASCO DEMO, Ines')).toBe(67);
    expect(nameScore('Velasco', 'VELASCO DEMO, Ines')).toBe(33);
    expect(nameScore('Nova Kestrel', 'VELASCO DEMO, Ines')).toBe(0);
    expect(nameScore('', 'Demo Listed Person')).toBe(0);
  });

  it('matches a name only from the threshold up, and keeps the best entry', () => {
    const hit = p.screenName('Ines Velasco');
    expect(hit).toMatchObject({ entry: 'VELASCO DEMO, Ines', score: 67 });
    expect(hit!.score).toBeGreaterThanOrEqual(NAME_MATCH_THRESHOLD);
    expect(hit!.basis).toContain('2 of 3');
    expect(p.screenName('Velasco')).toBeNull();
    expect(p.screenName('Completely Unrelated Person')).toBeNull();
    expect(p.screenName('Demo Listed Person')).toMatchObject({ score: 100, basis: 'Exact name' });
  });

  it('matches only exact DEMO addresses (case-insensitive) and never a real-looking one', () => {
    expect(p.screenAddress('0x000000000000000000000000000000000000DEAD')).toMatchObject({ score: 100, basis: 'Exact address' });
    expect(p.screenAddress('0x1111111111111111111111111111111111111111')).toBeNull();
  });
});
