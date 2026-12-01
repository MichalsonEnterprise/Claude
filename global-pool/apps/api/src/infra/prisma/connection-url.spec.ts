import { describe, expect, it } from 'vitest';

import { withUtcSession } from './connection-url';

const optionsOf = (url: string) => new URL(url).searchParams.get('options');

describe('withUtcSession', () => {
  it('starts every connection in UTC and keeps the other URL parameters', () => {
    const url = withUtcSession('postgresql://postgres@127.0.0.1:5432/globalpool?schema=public')!;
    expect(optionsOf(url)).toBe('-c TimeZone=UTC');
    expect(new URL(url).searchParams.get('schema')).toBe('public');
    expect(url.startsWith('postgresql://postgres@127.0.0.1:5432/globalpool?')).toBe(true);
  });

  it('replaces a time zone someone put in the URL and keeps their other startup options', () => {
    for (const given of [
      '-c TimeZone=Asia/Tokyo',
      '-c timezone=America/Los_Angeles',
      '-c TimeZone=Europe/Warsaw -c statement_timeout=5000',
    ]) {
      const url = withUtcSession(
        `postgresql://u:p@db.internal:5432/app?options=${encodeURIComponent(given)}&connection_limit=5`,
      )!;
      const options = optionsOf(url)!;
      expect(options.match(/timezone/gi)).toHaveLength(1);
      expect(options).toContain('-c TimeZone=UTC');
      expect(options).not.toMatch(/Tokyo|Los_Angeles|Warsaw/);
      expect(new URL(url).searchParams.get('connection_limit')).toBe('5');
    }
    expect(
      optionsOf(
        withUtcSession(
          `postgresql://u@h/db?options=${encodeURIComponent('-c TimeZone=Europe/Warsaw -c statement_timeout=5000')}`,
        )!,
      ),
    ).toContain('-c statement_timeout=5000');
  });

  it('is idempotent, and passes a missing or unparsable URL through for Prisma to report', () => {
    const once = withUtcSession('postgresql://postgres@127.0.0.1:5432/x')!;
    expect(withUtcSession(once)).toBe(once);
    expect(withUtcSession(undefined)).toBeUndefined();
    expect(withUtcSession('')).toBe('');
    expect(withUtcSession('not a url')).toBe('not a url');
  });
});
