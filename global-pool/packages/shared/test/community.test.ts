import { describe, expect, it } from 'vitest';

import {
  BOARD_METRICS,
  BOARD_PERIODS,
  COMMUNITY_CACHE_CONTROL,
  HIDDEN_PLAYER_LABEL,
  MASK_STARS,
  WIN_GAME_FILTERS,
  boardName,
  boardWindow,
  communityPreferencesSchema,
  fixedDown,
  leaderboardQuerySchema,
  maskDisplayName,
  multiplierText,
  nameInitials,
  prizeLabel,
  publicName,
  shortHash,
  winnersQuerySchema,
  winsFrom,
} from '../src/community';
import { FAIR_GAMES } from '../src/fair/catalogue';

describe('masked names', () => {
  it('shows the first letter, a fixed run of stars and the last letter', () => {
    expect(maskDisplayName('nova.k')).toBe('n****k');
    expect(maskDisplayName('@orbit_77')).toBe('o****7');
    expect(maskDisplayName('kestrel')).toBe('k****l');
  });

  it('never reveals the length: a short and a long handle get the same number of stars', () => {
    const stars = (s: string) => (s.match(/\*/g) ?? []).length;
    expect(stars(maskDisplayName('abc'))).toBe(MASK_STARS);
    expect(stars(maskDisplayName('a-very-long-handle-name'))).toBe(MASK_STARS);
  });

  it('handles one- and two-character handles without repeating a letter', () => {
    expect(maskDisplayName('a')).toBe('a****');
    expect(maskDisplayName('ab')).toBe('a****');
    expect(maskDisplayName('abc')).toBe('a****c');
  });

  it('handles empty input and multi-byte characters', () => {
    expect(maskDisplayName('')).toBe('P****');
    expect(maskDisplayName(null)).toBe('P****');
    expect(maskDisplayName('éclair')).toBe('é****r');
  });

  it('never exposes the middle of a handle', () => {
    const masked = maskDisplayName('secret_name_42');
    expect(masked).not.toContain('ecret');
    expect(masked).toBe('s****2');
  });
});

describe('public names', () => {
  it('uses the chosen handle only for the explicit "handle" style', () => {
    expect(publicName('nova.k', 'handle')).toBe('@nova.k');
    expect(publicName('@nova.k', 'handle')).toBe('@nova.k');
    expect(publicName('nova.k', 'masked')).toBe('n****k');
  });

  it('falls back to a masked name when there is no handle to show', () => {
    expect(publicName(null, 'handle')).toBe('P****');
  });

  it('a player who did not opt in is "Hidden player" whatever the style or handle', () => {
    expect(boardName({ optedIn: false, handle: 'nova.k', style: 'handle' })).toEqual({
      name: HIDDEN_PLAYER_LABEL,
      hidden: true,
    });
    expect(boardName(null)).toEqual({ name: 'Hidden player', hidden: true });
    expect(boardName({ optedIn: true, handle: 'nova.k', style: 'masked' })).toEqual({
      name: 'n****k',
      hidden: false,
    });
  });

  it('builds avatar initials from letters and digits', () => {
    expect(nameInitials('@orbit_77')).toBe('OR');
    expect(nameInitials('n****k')).toBe('NK');
    expect(nameInitials('****')).toBe('?');
  });
});

describe('board windows (UTC)', () => {
  const now = new Date('2026-12-02T15:30:00Z'); // a Wednesday

  it('day = this UTC day, ending at the next 00:00', () => {
    expect(boardWindow('day', now)).toEqual({
      period: 'day',
      from: '2026-12-02T00:00:00.000Z',
      resetsAt: '2026-12-03T00:00:00.000Z',
    });
  });

  it('week = Monday 00:00 UTC to the next Monday', () => {
    expect(boardWindow('week', now)).toEqual({
      period: 'week',
      from: '2026-11-30T00:00:00.000Z',
      resetsAt: '2026-12-07T00:00:00.000Z',
    });
    // a Sunday still belongs to the week that started on the previous Monday
    expect(boardWindow('week', new Date('2026-12-06T23:59:59Z')).from).toBe(
      '2026-11-30T00:00:00.000Z',
    );
    // Monday 00:00 starts a new week
    expect(boardWindow('week', new Date('2026-12-07T00:00:00Z')).from).toBe(
      '2026-12-07T00:00:00.000Z',
    );
  });

  it('month = calendar month, including the year rollover', () => {
    expect(boardWindow('month', now)).toEqual({
      period: 'month',
      from: '2026-12-01T00:00:00.000Z',
      resetsAt: '2027-01-01T00:00:00.000Z',
    });
  });

  it('all time has no window and no reset (so the UI can never show a countdown for it)', () => {
    expect(boardWindow('all', now)).toEqual({ period: 'all', from: null, resetsAt: null });
  });

  it('rolling win periods', () => {
    expect(winsFrom('24h', now)?.toISOString()).toBe('2026-12-01T15:30:00.000Z');
    expect(winsFrom('7d', now)?.toISOString()).toBe('2026-11-25T15:30:00.000Z');
    expect(winsFrom('30d', now)?.toISOString()).toBe('2026-11-02T15:30:00.000Z');
    expect(winsFrom('all', now)).toBeNull();
  });
});

describe('number formatting never rounds up and never uses floats', () => {
  it('truncates', () => {
    expect(fixedDown('1234.5699')).toBe('1234.56');
    expect(fixedDown('0.999999')).toBe('0.99');
    expect(multiplierText('21.409999')).toBe('21.40');
    expect(fixedDown('5')).toBe('5.00');
  });

  it('refuses a JS float', () => {
    expect(() => fixedDown(1.5)).toThrow();
  });

  it('shortens hashes', () => {
    expect(shortHash('0x9f2c1b7a3d5e8f4012aabbccddee11e71a')).toBe('9f2c1b7a…11e71a');
    expect(shortHash('abc')).toBe('abc');
    expect(shortHash(null)).toBe('');
  });

  it('labels prize ranks', () => {
    expect(prizeLabel(1)).toBe('1st prize');
    expect(prizeLabel(3)).toBe('3rd prize');
    expect(prizeLabel(4)).toBe('Runner-up #1');
    expect(prizeLabel(13)).toBe('Runner-up #10');
  });
});

describe('request schemas', () => {
  it('winners: defaults', () => {
    expect(winnersQuerySchema.parse({})).toMatchObject({
      scope: 'all',
      period: '7d',
      minPrize: '0',
      page: 1,
      pageSize: 12,
    });
  });

  it('winners: pool prizes and DEMO credits are never sorted against each other', () => {
    expect(winnersQuerySchema.safeParse({ scope: 'all', sort: 'win' }).success).toBe(false);
    expect(winnersQuerySchema.safeParse({ scope: 'all', sort: 'newest' }).success).toBe(true);
    expect(winnersQuerySchema.safeParse({ scope: 'games', sort: 'win' }).success).toBe(true);
    expect(winnersQuerySchema.safeParse({ scope: 'games', sort: 'multiplier' }).success).toBe(true);
    expect(winnersQuerySchema.safeParse({ scope: 'pool', sort: 'multiplier' }).success).toBe(false);
  });

  it('winners: bounded paging and only the published minimums', () => {
    expect(winnersQuerySchema.safeParse({ pageSize: 500 }).success).toBe(false);
    expect(winnersQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(winnersQuerySchema.safeParse({ minPrize: '7' }).success).toBe(false);
    expect(winnersQuerySchema.safeParse({ game: 'DROP TABLE' }).success).toBe(false);
  });

  it('leaderboard: defaults and enums', () => {
    expect(leaderboardQuerySchema.parse({})).toEqual({
      period: 'week',
      metric: 'wagered',
      page: 1,
      pageSize: 15,
    });
    for (const p of BOARD_PERIODS)
      expect(leaderboardQuerySchema.safeParse({ period: p }).success).toBe(true);
    for (const m of BOARD_METRICS)
      expect(leaderboardQuerySchema.safeParse({ metric: m }).success).toBe(true);
    expect(leaderboardQuerySchema.safeParse({ period: 'year' }).success).toBe(false);
  });

  it('preferences: the opt-in must be sent explicitly (omission can never switch it on)', () => {
    expect(communityPreferencesSchema.safeParse({}).success).toBe(false);
    expect(communityPreferencesSchema.safeParse({ nameStyle: 'handle' }).success).toBe(false);
    expect(communityPreferencesSchema.safeParse({ showOnPublicBoards: 'yes' }).success).toBe(false);
    expect(communityPreferencesSchema.safeParse({ showOnPublicBoards: true }).success).toBe(true);
    expect(
      communityPreferencesSchema.safeParse({ showOnPublicBoards: false, nameStyle: 'masked' })
        .success,
    ).toBe(true);
  });
});

describe('published constants', () => {
  it('game filters = the Global Pool + every catalogue game, with the catalogue names', () => {
    expect(WIN_GAME_FILTERS[0]).toEqual({ slug: 'global-pool', name: 'Global Pool' });
    expect(WIN_GAME_FILTERS.slice(1).map((g) => g.slug)).toEqual(Object.keys(FAIR_GAMES));
    for (const g of WIN_GAME_FILTERS.slice(1))
      expect(g.name).toBe(FAIR_GAMES[g.slug as keyof typeof FAIR_GAMES].name);
  });

  it('public responses are revalidated, never served stale by a shared cache', () => {
    expect(COMMUNITY_CACHE_CONTROL).toContain('no-cache');
  });
});
