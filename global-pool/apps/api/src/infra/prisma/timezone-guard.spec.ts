import { describe, expect, it } from 'vitest';

import { assertUtcTimezone, probeTimezone, timezoneProblem } from './timezone-guard';

describe('timezoneProblem', () => {
  it('accepts every spelling of UTC (the offsets decide, not the name)', () => {
    for (const name of ['UTC', 'Etc/UTC', 'Zulu', 'Etc/UCT']) {
      expect(timezoneProblem({ name, summerOffsetMinutes: 0, winterOffsetMinutes: 0 })).toBeNull();
    }
  });

  it('refuses a zone with any offset, including one that is UTC for half of the year', () => {
    for (const [name, summer, winter] of [
      ['Asia/Tokyo', 540, 540],
      ['America/Los_Angeles', -420, -480],
      ['Europe/London', 60, 0], // UTC in winter only
    ] as const) {
      const problem = timezoneProblem({ name, summerOffsetMinutes: summer, winterOffsetMinutes: winter });
      expect(problem, name).toContain(`"${name}"`);
      expect(problem, name).toMatch(/not UTC/);
      expect(problem, name).toContain('ALTER DATABASE');
    }
  });
});

describe('assertUtcTimezone', () => {
  const db = (row: { name: string; summer: number; winter: number }) => ({
    $queryRawUnsafe: <T>() => Promise.resolve([row] as unknown as T),
  });

  it('passes on a UTC session and returns the probe', async () => {
    await expect(assertUtcTimezone(db({ name: 'UTC', summer: 0, winter: 0 }))).resolves.toEqual({
      name: 'UTC',
      summerOffsetMinutes: 0,
      winterOffsetMinutes: 0,
    });
  });

  it('throws (the API does not boot) with a message that names the fix', async () => {
    await expect(assertUtcTimezone(db({ name: 'Asia/Tokyo', summer: 540, winter: 540 }))).rejects.toThrow(
      /Asia\/Tokyo.*not UTC.*ALTER DATABASE/s,
    );
  });

  it('fails loudly when the setting cannot be read', async () => {
    await expect(
      probeTimezone({ $queryRawUnsafe: <T>() => Promise.resolve([] as unknown as T) }),
    ).rejects.toThrow(/time zone/);
  });
});
