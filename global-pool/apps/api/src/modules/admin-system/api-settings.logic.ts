import { API_SETTING_KEYS, type ApiSettingKey } from '@gp/shared/schemas';

export interface ApiSettingDef {
  key: ApiSettingKey;
  label: string;
  unit: string | null;
  kind: 'int' | 'origins';
  min?: number;
  max?: number;
}

/**
 * The non-secret values that may be PROPOSED for change (four-eyes). Secrets are never listed, never returned and never
 * accepted: a key that looks like one is refused with a dedicated code.
 */
export const API_SETTING_DEFS: Record<ApiSettingKey, ApiSettingDef> = {
  THROTTLE_LIMIT: { key: 'THROTTLE_LIMIT', label: 'Requests per window and IP', unit: 'requests', kind: 'int', min: 10, max: 100_000 },
  THROTTLE_TTL_SECONDS: { key: 'THROTTLE_TTL_SECONDS', label: 'Rate-limit window', unit: 'seconds', kind: 'int', min: 1, max: 3600 },
  ADMIN_LOGIN_THROTTLE_LIMIT: { key: 'ADMIN_LOGIN_THROTTLE_LIMIT', label: 'Admin sign-in attempts per minute and IP', unit: 'attempts', kind: 'int', min: 1, max: 1000 },
  CORS_ORIGINS: { key: 'CORS_ORIGINS', label: 'Allowed browser origins (CORS)', unit: null, kind: 'origins' },
};

const SECRETISH = /(secret|password|token|private|mnemonic|seed|api[_-]?key|signing|_key$|^key$)/i;

export type ApiSettingCheck =
  | { ok: true; normalized: string }
  | { ok: false; code: 'SECRET_NOT_EDITABLE' | 'UNKNOWN_SETTING' | 'INVALID_VALUE' | 'NO_CHANGE'; message: string };

/** Normalise a comma-separated origin list: lower-case scheme + host, no path, no wildcard, de-duplicated, sorted. */
export function normalizeOrigins(raw: string): { ok: true; origins: string[] } | { ok: false; message: string } {
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return { ok: false, message: 'Enter at least one origin' };
  if (parts.length > 20) return { ok: false, message: 'At most 20 origins' };
  const out = new Set<string>();
  for (const p of parts) {
    if (p.includes('*')) return { ok: false, message: 'Wildcard origins are not allowed — list each origin' };
    let u: URL;
    try {
      u = new URL(p);
    } catch {
      return { ok: false, message: `“${p}” is not a valid origin (for example https://app.example.com)` };
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:')
      return { ok: false, message: `“${p}” must start with https:// (or http:// for local development)` };
    if (u.username || u.password) return { ok: false, message: 'An origin cannot contain credentials' };
    if (u.pathname !== '/' || u.search || u.hash)
      return { ok: false, message: `“${p}” must be an origin only — no path, query or fragment` };
    out.add(u.origin);
  }
  return { ok: true, origins: [...out].sort() };
}

/** Validate a proposed value for one setting against its current value (never touches a secret). */
export function checkApiSetting(key: string, value: string, current: string): ApiSettingCheck {
  if (!(API_SETTING_KEYS as readonly string[]).includes(key)) {
    return SECRETISH.test(key)
      ? { ok: false, code: 'SECRET_NOT_EDITABLE', message: 'Secrets are never changed from the console — they live in the deployment’s secret store.' }
      : { ok: false, code: 'UNKNOWN_SETTING', message: `“${key}” is not a setting that can be proposed here` };
  }
  const def = API_SETTING_DEFS[key as ApiSettingKey];
  let normalized: string;
  if (def.kind === 'int') {
    if (!/^\d{1,7}$/.test(value.trim()))
      return { ok: false, code: 'INVALID_VALUE', message: 'Enter a whole number' };
    const n = Number(value.trim());
    if (n < (def.min ?? 0) || n > (def.max ?? Number.MAX_SAFE_INTEGER))
      return { ok: false, code: 'INVALID_VALUE', message: `Allowed range ${def.min}–${def.max}` };
    normalized = String(n);
  } else {
    const o = normalizeOrigins(value);
    if (!o.ok) return { ok: false, code: 'INVALID_VALUE', message: o.message };
    normalized = o.origins.join(',');
  }
  const cur = def.kind === 'origins' ? (normalizeOrigins(current).ok ? (normalizeOrigins(current) as { origins: string[] }).origins.join(',') : current) : current;
  if (normalized === cur) return { ok: false, code: 'NO_CHANGE', message: 'That is already the current value' };
  return { ok: true, normalized };
}
