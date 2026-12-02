import { ADMIN_ROLES, ROLE_PERMISSIONS, type AdminRole } from '@gp/shared/enums';
import { describe, expect, it } from 'vitest';

import { alertAckPermissions } from './admin-console.service';
import { redactAuditRow } from './admin.service';
import {
  AML_DATA_PERMISSIONS,
  RESTRICTION_TEXT_PERMISSIONS,
  canReadAmlData,
  canReadRestrictionText,
  canSearchUserEmail,
  looksLikeEmail,
} from './user-visibility';

const as = (role: AdminRole) => ({ permissions: [...ROLE_PERMISSIONS[role]] as string[] });

describe('fx19 security#0: who sees AML data and restriction text about a person', () => {
  it('the AML data needs aml.read: the roles that read users but not the AML routes see null', () => {
    for (const role of ADMIN_ROLES) {
      expect(canReadAmlData(as(role)), role).toBe(ROLE_PERMISSIONS[role].includes('aml.read'));
    }
    expect(AML_DATA_PERMISSIONS).toEqual(['aml.read']);
    // a role that holds users.read without aml.read exists (otherwise the rule would mean nothing)
    expect(ADMIN_ROLES.some((r) => ROLE_PERMISSIONS[r].includes('users.read') && !ROLE_PERMISSIONS[r].includes('aml.read'))).toBe(true);
  });

  it('restriction text needs one of users.restrict / aml.read / rg.read', () => {
    expect(RESTRICTION_TEXT_PERMISSIONS).toEqual(['users.restrict', 'aml.read', 'rg.read']);
    expect(canReadRestrictionText({ permissions: ['users.read'] })).toBe(false);
    expect(canReadRestrictionText({ permissions: ['users.read', 'rg.read'] })).toBe(true);
    expect(canReadRestrictionText({ permissions: ['users.read', 'users.restrict'] })).toBe(true);
    expect(canReadRestrictionText({ permissions: ['users.read', 'aml.read'] })).toBe(true);
  });
});

describe('fx19 security#1: an e-mail address is searched only by exact equality and only with users.pii.read', () => {
  it('canSearchUserEmail is users.pii.read and nothing else', () => {
    for (const role of ADMIN_ROLES) expect(canSearchUserEmail(as(role)), role).toBe(ROLE_PERMISSIONS[role].includes('users.pii.read'));
    expect(canSearchUserEmail({ permissions: ['users.read', 'audit.read', 'aml.read'] })).toBe(false);
  });

  it('only a term with an @ that does not start with one is an address (a handle never has one)', () => {
    expect(looksLikeEmail('ines@example.test')).toBe(true);
    expect(looksLikeEmail('@ines')).toBe(false);
    expect(looksLikeEmail('ines')).toBe(false);
    expect(looksLikeEmail('GP-ABC123')).toBe(false);
    expect(looksLikeEmail('')).toBe(false);
  });
});

describe('fx19 security#5: the audit feed hides the free text of a row about a person', () => {
  const row = (action: string, over: Record<string, unknown> = {}) => ({
    action,
    actorLabel: 'A. Marin' as string | null,
    reason: 'Player X asked to be blocked after a family emergency' as string | null,
    ip: null as string | null,
    targetType: 'user' as string | null,
    targetId: 'u-1' as string | null,
    metadata: { reason: 'free text', note: 'more free text', approvalId: 'ap-1', ref: 'AR-1' } as unknown,
    ...over,
  });

  it('a reader with neither users.pii.read nor the family right sees no reason and no free-text metadata key', () => {
    const finance = as('finance');
    for (const action of ['user.pii.revealed', 'approval.requested', 'approval.approved', 'user.note.added']) {
      const r = redactAuditRow(finance, row(action));
      expect(r.reason, action).toBeNull();
      expect(r.metadata, action).toEqual({ approvalId: 'ap-1', ref: 'AR-1' });
      expect(r.action).toBe(action); // THAT it happened stays: it is the trail
      expect(r.targetId).toBe('u-1');
    }
  });

  it('users.pii.read (or the own family right for a restriction row) keeps the text', () => {
    const withPii = { permissions: ['audit.read', 'users.pii.read'] };
    expect(redactAuditRow(withPii, row('user.pii.revealed')).reason).toContain('family emergency');
    const rg = { permissions: ['audit.read', 'rg.read'] };
    expect(redactAuditRow(rg, row('user.restriction.applied')).reason).toContain('family emergency');
    expect(redactAuditRow(rg, row('approval.requested')).reason).toContain('family emergency');
    // rg.read is NOT the right of a row without a family
    expect(redactAuditRow(rg, row('user.note.added')).reason).toBeNull();
  });

  it('a row about something else is untouched', () => {
    const finance = as('finance');
    const r = row('withdrawal.approved', { targetType: 'withdrawal' });
    expect(redactAuditRow(finance, r)).toEqual(r);
  });
});

describe('fx19 security#9: who may acknowledge an alert', () => {
  it('each key maps to write permissions of its own module and an unknown key gets the strictest list', () => {
    expect(alertAckPermissions('aml.open')).toEqual(['aml.note', 'aml.screen', 'aml.resolve']);
    expect(alertAckPermissions('kyc.pending')).toEqual(['kyc.review']);
    expect(alertAckPermissions('withdrawals.failed24h')).toEqual(['withdrawals.approve', 'withdrawals.reject']);
    expect(alertAckPermissions('some.key.nobody.knows')).toEqual(['system.config.manage']);
  });

  it('the Read-only auditor and Marketing hold none of the permissions of any alert', () => {
    const keys = ['aml.open', 'kyc.pending', 'vrf.pending', 'ledger.reconciliation', 'withdrawals.failed24h', 'withdrawals.under_review', 'deposits.confirming', 'unknown'];
    const roles = ADMIN_ROLES.filter((r) => /read.?only|marketing/i.test(r));
    expect(roles).toHaveLength(2);
    for (const role of roles) {
      for (const key of keys) {
        expect(alertAckPermissions(key).some((p) => ROLE_PERMISSIONS[role].includes(p)), `${role}/${key}`).toBe(false);
      }
    }
  });
});
