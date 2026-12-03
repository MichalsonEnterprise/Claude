import { describe, expect, it } from 'vitest';

import { TtlCache, playerNameOf, resolvePlayers, type PlayerRecord } from './community-common';
import { splitOf } from './winners.service';

const user = (over: Partial<PlayerRecord> & { id: string }): PlayerRecord => ({
  handle: 'nova.k',
  status: 'active',
  isDemo: false,
  communityPreference: { showOnPublicBoards: true, nameStyle: 'masked' },
  ...over,
});

describe('playerNameOf — who may be named on a public board', () => {
  it('a player who opted in appears masked by default', () => {
    expect(playerNameOf(user({ id: 'a' }))).toEqual({ name: 'n****k', hidden: false });
  });

  it('only the explicit "handle" style shows the chosen handle', () => {
    const p = user({
      id: 'a',
      communityPreference: { showOnPublicBoards: true, nameStyle: 'handle' },
    });
    expect(playerNameOf(p)).toEqual({ name: '@nova.k', hidden: false });
    // an unknown style falls back to the masked name, never to the handle
    const odd = user({
      id: 'a',
      communityPreference: { showOnPublicBoards: true, nameStyle: 'full' },
    });
    expect(playerNameOf(odd).name).toBe('n****k');
  });

  it('is hidden without a preference row (the default is OFF)', () => {
    expect(playerNameOf(user({ id: 'a', communityPreference: null }))).toEqual({
      name: 'Hidden player',
      hidden: true,
    });
  });

  it('is hidden when switched off, whatever the style', () => {
    const p = user({
      id: 'a',
      communityPreference: { showOnPublicBoards: false, nameStyle: 'handle' },
    });
    expect(playerNameOf(p).hidden).toBe(true);
    expect(playerNameOf(p).name).not.toContain('nova');
  });

  it('is hidden for a suspended or closed account, and without a handle', () => {
    expect(playerNameOf(user({ id: 'a', status: 'suspended' })).hidden).toBe(true);
    expect(playerNameOf(user({ id: 'a', status: 'closed' })).hidden).toBe(true);
    expect(playerNameOf(user({ id: 'a', handle: null })).hidden).toBe(true);
  });

  it('is hidden when the player is unknown', () => {
    expect(playerNameOf(null).hidden).toBe(true);
    expect(playerNameOf(undefined).hidden).toBe(true);
  });
});

describe('resolvePlayers', () => {
  const a = user({ id: 'a', handle: 'alpha' });
  const persona = user({
    id: 'p',
    handle: 'orbit_77',
    isDemo: true,
    communityPreference: { showOnPublicBoards: true, nameStyle: 'handle' },
  });
  const realSameHandle = user({ id: 'r', handle: 'kestrel', isDemo: false });

  it('resolves by user id, in order', () => {
    expect(resolvePlayers([{ userId: 'a' }, { userId: 'zzz' }], [a]).map((p) => p.name)).toEqual([
      'a****a',
      'Hidden player',
    ]);
  });

  it('a DEMO history row without a user is matched to the DEMO persona with that handle', () => {
    const [p] = resolvePlayers(
      [{ userId: null, snapshotHandle: 'orbit_77', isDemo: true }],
      [persona],
    );
    expect(p).toEqual({ name: '@orbit_77', hidden: false });
  });

  it('a snapshot handle never matches a real (non-demo) player, and a non-demo row never matches a persona', () => {
    expect(
      resolvePlayers(
        [{ userId: null, snapshotHandle: 'kestrel', isDemo: true }],
        [realSameHandle],
      )[0]!.hidden,
    ).toBe(true);
    expect(
      resolvePlayers([{ userId: null, snapshotHandle: 'orbit_77', isDemo: false }], [persona])[0]!
        .hidden,
    ).toBe(true);
  });

  it('a row with a user id is never re-matched by its snapshot handle', () => {
    const hiddenUser = user({
      id: 'h',
      handle: 'orbit_77',
      isDemo: true,
      communityPreference: { showOnPublicBoards: false, nameStyle: 'masked' },
    });
    const [p] = resolvePlayers(
      [{ userId: 'h', snapshotHandle: 'orbit_77', isDemo: true }],
      [hiddenUser, persona],
    );
    expect(p!.hidden).toBe(true);
  });
});

describe('TtlCache', () => {
  it('serves a value until its TTL has passed', () => {
    let now = 1_000;
    const c = new TtlCache<string>(100, () => now);
    c.set('k', 'v');
    expect(c.get('k')).toBe('v');
    now += 99;
    expect(c.get('k')).toBe('v');
    now += 1;
    expect(c.get('k')).toBeUndefined();
    expect(c.size).toBe(0);
  });

  it('is bounded: the oldest entry makes room', () => {
    const c = new TtlCache<number>(60_000);
    for (let i = 0; i < 305; i++) c.set(`k${i}`, i);
    expect(c.size).toBe(300);
    expect(c.get('k0')).toBeUndefined();
    expect(c.get('k304')).toBe(304);
  });

  it('clear() forgets everything', () => {
    const c = new TtlCache<number>(60_000);
    c.set('a', 1);
    c.clear();
    expect(c.get('a')).toBeUndefined();
  });
});

describe('splitOf', () => {
  it('groups the published 50 / 20 / 10 / 10 × 2 % split', () => {
    expect(splitOf([5000, 2000, 1000, ...Array<number>(10).fill(200)])).toEqual({
      winners: 13,
      tiers: [
        { label: '1st', bps: 5000, winners: 1 },
        { label: '2nd', bps: 2000, winners: 1 },
        { label: '3rd', bps: 1000, winners: 1 },
        { label: 'Runner-up', bps: 200, winners: 10 },
      ],
    });
  });

  it('keeps different runner-up shares apart and handles an empty split', () => {
    expect(splitOf([6000, 3000, 1000, 100, 50])!.tiers.map((t) => t.bps)).toEqual([
      6000, 3000, 1000, 100, 50,
    ]);
    expect(splitOf([])).toBeNull();
  });
});
