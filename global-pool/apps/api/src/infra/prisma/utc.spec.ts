import { describe, expect, it } from 'vitest';

import { utcNow, utcTs } from './utc';

describe('utc SQL helpers', () => {
  it('spell the conversion out instead of relying on the session time zone', () => {
    const d = new Date('2026-12-01T10:00:00.000Z');
    const sql = utcTs(d);
    expect(sql.strings.join('?')).toBe("(?::timestamptz AT TIME ZONE 'UTC')");
    expect(sql.values).toEqual([d]);
    expect(utcNow.sql).toBe("(now() AT TIME ZONE 'UTC')");
  });
});
