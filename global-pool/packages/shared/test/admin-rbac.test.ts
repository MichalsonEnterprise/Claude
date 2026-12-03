import { describe, expect, it } from 'vitest';

import {
  PERMISSIONS,
  PERMISSION_LABEL,
  PERMISSION_POLICY,
  PERMISSION_POLICY_NOTE,
  ROLE_PERMISSIONS,
  type AdminRole,
  type Permission,
} from '../src/enums';
import { ISO_3166_1_ALPHA2, isIsoCountryCode } from '../src/fair';
import {
  GEO_PERMIT_REASON_CATEGORIES,
  geoChangeRequestSchema,
  sanctionsRunSchema,
  caseNoteSchema,
  incidentCreateSchema,
  MAINTENANCE_AFFECTS,
  maintenanceValueSchema,
  noticeValueSchema,
  publicTextProblem,
  webComponentWriteSchema,
  gameSettingsInputSchema,
} from '../src/schemas';

const holders = (p: Permission): AdminRole[] =>
  (Object.keys(ROLE_PERMISSIONS) as AdminRole[]).filter((r) => ROLE_PERMISSIONS[r].includes(p)).sort();

describe('admin RBAC matrix (fx8)', () => {
  it('every permission has a label and a policy; a note only exists for a real permission', () => {
    for (const p of PERMISSIONS) {
      expect(PERMISSION_LABEL[p], p).toBeTruthy();
      expect(PERMISSION_POLICY[p], p).toBeTruthy();
    }
    for (const key of Object.keys(PERMISSION_POLICY_NOTE)) expect(PERMISSIONS as readonly string[]).toContain(key);
  });

  it('aml.note and aml.screen are held by exactly the roles that hold aml.resolve; their policy matches the routes', () => {
    expect(holders('aml.resolve')).toEqual(['compliance', 'super_admin']);
    expect(holders('aml.note')).toEqual(holders('aml.resolve'));
    expect(holders('aml.screen')).toEqual(holders('aml.resolve'));
    expect(PERMISSION_POLICY['aml.note']).toEqual({ requiresReason: true, requiresMfa: false, fourEyes: 'never' });
    expect(PERMISSION_POLICY['aml.screen']).toEqual({ requiresReason: true, requiresMfa: true, fourEyes: 'never' });
  });

  it('affiliates.release (reason + fresh code) belongs to Compliance and Super Admin ONLY; Marketing keeps read + manage', () => {
    expect(holders('affiliates.release')).toEqual(['compliance', 'super_admin']);
    expect(PERMISSION_POLICY['affiliates.release']).toEqual({ requiresReason: true, requiresMfa: true, fourEyes: 'never' });
    expect(ROLE_PERMISSIONS.marketing).toEqual(expect.arrayContaining(['affiliates.read', 'affiliates.manage']));
    expect(ROLE_PERMISSIONS.marketing).not.toContain('affiliates.release');
    expect(ROLE_PERMISSIONS.finance).not.toContain('affiliates.release');
    expect(holders('affiliates.manage')).toEqual(['compliance', 'marketing', 'super_admin']);
  });

  it('the self-exclusion register needs aml.read, which Support and Marketing do not hold', () => {
    expect(ROLE_PERMISSIONS.support).toContain('rg.read');
    expect(ROLE_PERMISSIONS.support).not.toContain('aml.read');
    expect(ROLE_PERMISSIONS.marketing).not.toContain('aml.read');
    expect(holders('aml.read')).toEqual(['compliance', 'read_only', 'super_admin']);
  });

  it('system.config.manage tells the truth: four-eyes only "flagged", with a note naming the single-admin writes', () => {
    expect(PERMISSION_POLICY['system.config.manage']).toEqual({ requiresReason: true, requiresMfa: true, fourEyes: 'flagged' });
    expect(PERMISSION_POLICY_NOTE['system.config.manage']).toMatch(/Banner messages, the web-component state and incidents are applied by one admin/);
    expect(PERMISSION_POLICY['games.configure'].fourEyes).toBe('always'); // config AND status both need a second admin
  });

  it('only Super Admin and the read-only auditor can read system settings (so only they see the admin list and sessions)', () => {
    expect(holders('system.read')).toEqual(['read_only', 'super_admin']);
    expect(holders('audit.read')).toEqual(['compliance', 'finance', 'read_only', 'super_admin']);
  });
});

describe('ISO 3166-1 alpha-2', () => {
  it('has the 249 officially assigned codes and rejects made-up ones', () => {
    expect(ISO_3166_1_ALPHA2).toHaveLength(249);
    expect(new Set(ISO_3166_1_ALPHA2).size).toBe(249);
    for (const c of ['PT', 'us', 'CU', 'IR', 'KP', 'SY', 'GB', 'AX', 'SS']) expect(isIsoCountryCode(c), c).toBe(true);
    for (const c of ['ZZ', 'XX', 'UK', 'EU', 'XK', 'AA', 'QO', 'ABC', '']) expect(isIsoCountryCode(c), c).toBe(false);
  });
});

describe('admin-compliance request schemas (fx8)', () => {
  const base = { reason: 'Reviewing the licence conditions', mfaCode: '123456', idempotencyKey: 'k-12345678' };
  it('a geo proposal needs a real country; the category is an enum; a permit needs a legal basis', () => {
    expect(geoChangeRequestSchema.safeParse({ ...base, countryCode: 'ZZ', change: 'restrict' }).success).toBe(false);
    expect(geoChangeRequestSchema.safeParse({ ...base, countryCode: 'nz', change: 'restrict' })).toMatchObject({ success: true, data: { countryCode: 'NZ' } });
    expect(geoChangeRequestSchema.safeParse({ ...base, countryCode: 'NZ', change: 'restrict', reasonCategory: 'whatever' }).success).toBe(false);
    expect(geoChangeRequestSchema.safeParse({ ...base, countryCode: 'NZ', change: 'restrict', reasonCategory: 'Other' }).success).toBe(true);
    expect(geoChangeRequestSchema.safeParse({ ...base, countryCode: 'US', change: 'permit' }).success).toBe(false);
    for (const c of ['Other', 'New national rules', 'Correcting a mistake'])
      expect(geoChangeRequestSchema.safeParse({ ...base, countryCode: 'US', change: 'permit', reasonCategory: c }).success, c).toBe(false);
    for (const c of GEO_PERMIT_REASON_CATEGORIES)
      expect(geoChangeRequestSchema.safeParse({ ...base, countryCode: 'US', change: 'permit', reasonCategory: c }).success, c).toBe(true);
  });

  it('a sanctions screening run carries a fresh code; a case note is a reason of at least 5 characters', () => {
    const run = { subjectType: 'name', subject: 'Ines Velasco', reason: 'Routine check', idempotencyKey: 'k-12345678' };
    expect(sanctionsRunSchema.safeParse(run).success).toBe(false);
    expect(sanctionsRunSchema.safeParse({ ...run, mfaCode: '123456' }).success).toBe(true);
    expect(caseNoteSchema.safeParse({ note: 'abcd' }).success).toBe(false);
    expect(caseNoteSchema.safeParse({ note: 'abcde' }).success).toBe(true);
  });

  it('a game version cannot switch off a made-up region', () => {
    const settings = { minBet: '0.10', maxBet: '100.00', tableMax: null, enabled: true };
    expect(gameSettingsInputSchema.safeParse({ ...settings, blockedRegions: ['PT', 'DE'] }).success).toBe(true);
    expect(gameSettingsInputSchema.safeParse({ ...settings, blockedRegions: ['ZZ'] }).success).toBe(false);
  });
});

describe('public status text (fx8)', () => {
  it('refuses links and wallet addresses, accepts plain sentences', () => {
    for (const bad of [
      'Claim at https://phish.example/x',
      'Visit www.free-bonus.com now',
      'see pool-bonus.io for details',
      'Send to 0x1111111111111111111111111111111111111111',
      'Refund to bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
      'TRX TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
    ])
      expect(publicTextProblem(bad), bad).not.toBeNull();
    for (const ok of [
      'Scheduled maintenance on Thursday 22:00-22:30 UTC.',
      'Deposits are slower than usual; balances are not affected.',
      'We saw 3.5 s latency, version 2.1 rolled out.',
      'Games are paused for a short upgrade.',
    ])
      expect(publicTextProblem(ok), ok).toBeNull();
  });

  it('is enforced by every public free-text schema', () => {
    const bad = 'Details at https://status.example.net/1';
    expect(noticeValueSchema.safeParse({ id: 'n1', kind: 'info', title: 'T', message: bad }).success).toBe(false);
    expect(noticeValueSchema.safeParse({ id: 'n1', kind: 'info', title: 'T', message: 'Plain text.' }).success).toBe(true);
    expect(
      webComponentWriteSchema.safeParse({ status: 'degraded', note: bad, expectedVersion: null, reason: 'Note text', mfaCode: '123456' }).success,
    ).toBe(false);
    expect(
      incidentCreateSchema.safeParse({
        title: 'Delays',
        summary: bad,
        impact: 'minor',
        message: 'Looking into it.',
        reason: 'Incident text',
        mfaCode: '123456',
        idempotencyKey: 'k-12345678',
      }).success,
    ).toBe(false);
  });

  it('maintenance never names withdrawals (the product does not obstruct them)', () => {
    expect(MAINTENANCE_AFFECTS).not.toContain('withdrawals');
    const mk = (affects: string[]) =>
      maintenanceValueSchema.safeParse({
        active: true,
        title: 'Upgrade',
        message: 'We are upgrading.',
        startsAt: null,
        endsAt: new Date(Date.now() + 3_600_000).toISOString(),
        affects,
      });
    expect(mk(['games', 'deposits']).success).toBe(true);
    expect(mk(['games', 'withdrawals']).success).toBe(false);
  });
});
