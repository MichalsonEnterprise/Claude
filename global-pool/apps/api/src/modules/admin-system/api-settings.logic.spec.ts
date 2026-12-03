import { describe, expect, it } from 'vitest';

import { API_SETTING_DEFS, checkApiSetting, normalizeOrigins } from './api-settings.logic';

describe('normalizeOrigins', () => {
  it('lower-cases, de-duplicates and sorts origins', () => {
    expect(normalizeOrigins('https://B.example.com, http://localhost:3000, https://b.example.com/')).toEqual({
      ok: true,
      origins: ['http://localhost:3000', 'https://b.example.com'],
    });
  });
  it.each([
    ['*', /Wildcard/],
    ['https://*.example.com', /Wildcard/],
    ['', /at least one/],
    ['not a url', /not a valid origin/],
    ['ftp://example.com', /https/],
    ['https://example.com/path', /origin only/],
    ['https://u:p@example.com', /credentials/],
  ])('refuses %j', (v, msg) => {
    const r = normalizeOrigins(v);
    expect(r.ok).toBe(false);
    expect((r as { message: string }).message).toMatch(msg);
  });
  it('limits the list', () => {
    const many = Array.from({ length: 21 }, (_, i) => `https://h${i}.example.com`).join(',');
    expect(normalizeOrigins(many).ok).toBe(false);
  });
});

describe('checkApiSetting', () => {
  it('accepts a whole number inside the range and normalises it', () => {
    expect(checkApiSetting('THROTTLE_LIMIT', ' 0300 ', '120')).toEqual({ ok: true, normalized: '300' });
  });
  it('refuses out-of-range, non-numeric and unchanged values', () => {
    expect(checkApiSetting('THROTTLE_LIMIT', '5', '120')).toMatchObject({ ok: false, code: 'INVALID_VALUE' });
    expect(checkApiSetting('THROTTLE_LIMIT', '1e3', '120')).toMatchObject({ ok: false, code: 'INVALID_VALUE' });
    expect(checkApiSetting('THROTTLE_LIMIT', '12.5', '120')).toMatchObject({ ok: false, code: 'INVALID_VALUE' });
    expect(checkApiSetting('THROTTLE_LIMIT', '120', '120')).toMatchObject({ ok: false, code: 'NO_CHANGE' });
    expect(API_SETTING_DEFS.THROTTLE_TTL_SECONDS.max).toBe(3600);
  });
  it('compares CORS lists after normalising both sides', () => {
    expect(checkApiSetting('CORS_ORIGINS', 'https://a.example.com, http://localhost:3000', 'http://localhost:3000,https://a.example.com')).toMatchObject({ ok: false, code: 'NO_CHANGE' });
    expect(checkApiSetting('CORS_ORIGINS', 'https://a.example.com,https://b.example.com', 'https://a.example.com')).toEqual({
      ok: true,
      normalized: 'https://a.example.com,https://b.example.com',
    });
  });
  it('NEVER accepts a secret: secret-looking keys get a dedicated code, unknown keys another', () => {
    for (const key of ['ADMIN_JWT_ACCESS_SECRET', 'TOTP_ENCRYPTION_KEY', 'PRIVY_APP_SECRET', 'SMTP_PASSWORD', 'PRIVATE_KEY', 'API_KEY', 'ENTRY_SALT_ENCRYPTION_KEY']) {
      expect(checkApiSetting(key, 'whatever-value', '')).toMatchObject({ ok: false, code: 'SECRET_NOT_EDITABLE' });
    }
    expect(checkApiSetting('REAL_MONEY_ENABLED', 'true', 'false')).toMatchObject({ ok: false, code: 'UNKNOWN_SETTING' });
    expect(checkApiSetting('DATABASE_URL', 'postgres://x', '')).toMatchObject({ ok: false, code: 'UNKNOWN_SETTING' });
  });
});
