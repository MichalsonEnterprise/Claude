import { ROLE_PERMISSIONS } from '@gp/shared/enums';
import { describe, expect, it } from 'vitest';

import { redactAuditRow } from './admin.service';

const row = (action: string, over: Record<string, unknown> = {}) => ({
  action,
  actorId: 'de00000a-0000-4000-8000-000000000001' as string | null,
  actorLabel: 'A. Marin' as string | null,
  reason: 'Probe: confirm match for Ines Velasco passport 12345' as string | null,
  ip: '203.0.113.9' as string | null,
  metadata: { from: 'VELASCO DEMO, Ines', title: 'Confirm sanctions match SCR-3', requestReason: 'free text', effect: 'none until a second admin approves', approvalId: 'x', sessionRef: 'S-1234', ref: 'AR-1' } as unknown,
  ...over,
});
const finance = { permissions: ['audit.read', 'ledger.read'] };
const compliance = { permissions: ['audit.read', 'aml.read'] };
const superAdmin = { permissions: ['audit.read', 'aml.read', 'system.config.manage'] };

describe('fx14 (verify3 security#2): the audit feed hides sanctions detail from readers without aml.read and staff sign-ins without system.config.manage', () => {
  it.each(['compliance.sanctions_confirm.requested', 'sanctions.screening.run', 'sanctions.screening.confirmed', 'aml.case.note_added', 'compliance.sanctions_confirm.approved'])(
    '%s: Finance sees the row without reason / matched entry / free text, Compliance sees everything',
    (action) => {
      const f = redactAuditRow(finance, row(action));
      expect(f.reason).toBeNull();
      expect(f.metadata).toEqual({ approvalId: 'x', sessionRef: 'S-1234', ref: 'AR-1' });
      expect(f.actorLabel).toBe('A. Marin'); // who acted on the sanctions row stays visible: it is the audit trail
      expect(JSON.stringify(f)).not.toMatch(/Velasco|VELASCO|passport|SCR-3/);
      expect(redactAuditRow(compliance, row(action))).toEqual(row(action));
      expect(redactAuditRow(superAdmin, row(action))).toEqual(row(action));
    },
  );

  it.each(['admin.login', 'admin.login.failed', 'admin.login.locked', 'admin.session.idle_timeout', 'admin.session.reuse_detected', 'audit.chain.verified'])(
    '%s: only system.config.manage sees the admin name, the IP address and the session reference',
    (action) => {
      for (const reader of [finance, compliance]) {
        const r = redactAuditRow(reader, row(action));
        expect(r.actorLabel).toBeNull();
        expect(r.ip).toBeNull();
        expect(r.actorId).toBeNull(); // the id would give the name back through the other rows of the feed (verify4 runner#0)
        expect(r.metadata).not.toHaveProperty('sessionRef');
        expect(r.action).toBe(action); // the row itself (that it happened) stays
      }
      expect(redactAuditRow(superAdmin, row(action))).toEqual(row(action));
    },
  );

  it('every other row is untouched for every reader', () => {
    for (const action of ['pool.circuit_breaker.applied', 'games.config.applied', 'withdrawal.approved', 'approval.expired'])
      expect(redactAuditRow(finance, row(action))).toEqual(row(action));
  });
});

// ── fx16 (verify4 security#7): the rest of the class — free text about players, delivered counts, staff source IPs ─────────────────

const perms = (role: keyof typeof ROLE_PERMISSIONS) => ({ permissions: [...ROLE_PERMISSIONS[role]] as string[] });
const adminRow = (action: string, over: Record<string, unknown> = {}) =>
  row(action, {
    actorType: 'admin',
    reason: 'restrict: player seems to have a gambling problem, sister called',
    metadata: { reason: 'sister called', note: 'free text of the agent', requestReason: 'x', approvalId: 'a-1', ref: 'R-1', type: 'withdrawals_hold' },
    ...over,
  });
const PLAIN_META = { approvalId: 'a-1', ref: 'R-1', type: 'withdrawals_hold' };

describe('fx16 security#7: free text about a player is hidden from readers without the matching right', () => {
  it.each(['user.restriction.applied', 'user.restriction.lifted'])('%s: Finance sees that it happened and by whom, not the sentence about the player', (action) => {
    const f = redactAuditRow(perms('finance'), adminRow(action));
    expect(f.reason).toBeNull();
    expect(f.metadata).toEqual(PLAIN_META);
    expect(f.actorLabel).toBe('A. Marin');
    expect(f.action).toBe(action);
    // Compliance (users.restrict) and the Read-only auditor (aml.read, rg.read) and Super Admin keep it
    for (const role of ['compliance', 'read_only', 'super_admin'] as const) {
      const r = redactAuditRow(perms(role), adminRow(action));
      expect(r.reason, role).toBe(adminRow(action).reason);
      expect((r.metadata as Record<string, unknown>).note, role).toBe('free text of the agent');
    }
  });

  it.each(['kyc.approve', 'kyc.reject', 'kyc.request_info'])('%s: needs kyc.read or kyc.review', (action) => {
    expect(redactAuditRow(perms('finance'), adminRow(action)).reason).toBeNull();
    expect(redactAuditRow({ permissions: ['audit.read', 'ledger.read'] }, adminRow(action)).metadata).toEqual(PLAIN_META);
    for (const role of ['compliance', 'read_only', 'super_admin'] as const) expect(redactAuditRow(perms(role), adminRow(action)).reason, role).not.toBeNull();
    expect(redactAuditRow({ permissions: ['audit.read', 'kyc.review'] }, adminRow(action)).reason).not.toBeNull();
  });

  it.each(['user.rg.limit_updated', 'user.rg.cooling_off', 'rg.limit_changed', 'compliance.rg_exported'])('%s: needs rg.read', (action) => {
    expect(redactAuditRow(perms('finance'), adminRow(action)).reason).toBeNull();
    expect(redactAuditRow(perms('finance'), adminRow(action)).metadata).toEqual(PLAIN_META);
    for (const role of ['compliance', 'read_only', 'super_admin'] as const) expect(redactAuditRow(perms(role), adminRow(action)).reason, role).not.toBeNull();
  });

  it('an aml row keeps its own rule (aml.read) and the row is never dropped', () => {
    const f = redactAuditRow(perms('finance'), adminRow('aml.alert.resolved'));
    expect(f.reason).toBeNull();
    expect(f.action).toBe('aml.alert.resolved');
  });
});

describe('fx16 security#7: marketing.dispatched delivered counts need rg.read AND aml.read', () => {
  const dispatched = (over: Record<string, unknown> = {}) =>
    row('marketing.dispatched', { actorType: 'system', actorLabel: null, ip: null, reason: null, metadata: { ref: 'AN-0001', version: 1, delivered: 412, batch: 1, channel: 'in_app', service: true, notice: 'regulatory', audience: 'all_active_accounts' }, ...over });
  it('Finance (and any reader without both rights) sees the ref, the type and the audience label — not how many accounts were reached', () => {
    for (const reader of [perms('finance'), { permissions: ['audit.read', 'rg.read'] }, { permissions: ['audit.read', 'aml.read'] }]) {
      const r = redactAuditRow(reader, dispatched());
      expect(r.metadata).toEqual({ ref: 'AN-0001', version: 1, channel: 'in_app', service: true, notice: 'regulatory', audience: 'all_active_accounts' });
    }
  });
  it('Compliance, the Read-only auditor and Super Admin keep the counts', () => {
    for (const role of ['compliance', 'read_only', 'super_admin'] as const) {
      expect((redactAuditRow(perms(role), dispatched()).metadata as Record<string, unknown>).delivered, role).toBe(412);
    }
  });
});

describe('fx16 security#7: the source IP of an admin action row needs system.config.manage; names stay on ordinary rows', () => {
  it.each(['marketing.approved', 'marketing.changes_requested', 'withdrawal.approved', 'pool.circuit_breaker.applied', 'games.status.applied'])('%s', (action) => {
    const base = adminRow(action, { reason: 'plain reason' });
    for (const role of ['finance', 'read_only'] as const) {
      const r = redactAuditRow(perms(role), base);
      expect(r.ip, role).toBeNull();
      expect(r.actorLabel, role).toBe('A. Marin'); // accountability: who acted stays (owner decision for the auditor)
      expect(r.reason, role).toBe('plain reason');
    }
    for (const role of ['compliance', 'super_admin'] as const) expect(redactAuditRow(perms(role), base).ip, role).toBe('203.0.113.9');
  });
  it('a row written by the SYSTEM or a player keeps whatever it carries', () => {
    expect(redactAuditRow(perms('finance'), row('user.login', { actorType: 'user' })).ip).toBe('203.0.113.9');
    expect(redactAuditRow(perms('finance'), row('marketing.dispatched', { actorType: 'system', metadata: {} })).ip).toBe('203.0.113.9');
  });
});
