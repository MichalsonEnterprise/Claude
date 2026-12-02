import { describe, expect, it } from 'vitest';

import { redactAuditRow } from './admin.service';

const row = (action: string, over: Record<string, unknown> = {}) => ({
  action,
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
