import { describe, expect, it } from 'vitest';

import { flagsOf, whereForView } from './cases.service';
import { countryState, isKnownRegion, permitApprovalBlock } from './geo-rules.service';

describe('cases · rule-based flags', () => {
  it('labels the comma list of check names from the rule catalogue and keeps unknown keys readable', () => {
    expect(flagsOf('sanctions_screening,velocity')).toEqual([
      { key: 'sanctions_screening', label: 'Sanctions list proximity' },
      { key: 'velocity', label: 'Withdrawal velocity' },
    ]);
    expect(flagsOf(' amount_threshold , ,new_rule_x')).toEqual([
      { key: 'amount_threshold', label: 'Large withdrawal' },
      { key: 'new_rule_x', label: 'new rule x' },
    ]);
    expect(flagsOf('')).toEqual([]);
  });

  it('maps case views to alert statuses (open = open + under review; closed = resolved + dismissed)', () => {
    expect(whereForView('open')).toEqual({ status: { in: ['open', 'under_review'] } });
    expect(whereForView('escalated')).toEqual({ status: 'escalated' });
    expect(whereForView('closed')).toEqual({ status: { in: ['resolved', 'dismissed'] } });
    expect(whereForView('all')).toEqual({});
  });
});

describe('restricted countries · effective state (the same decision GeoService.isPermitted applies)', () => {
  const defaults = ['US', 'CU'];
  it('default list restricts, an explicit rule beats it, no rule and not listed is permitted', () => {
    expect(countryState('US', defaults, null)).toEqual({ status: 'restricted', origin: 'default' });
    expect(countryState('US', defaults, { status: 'allowed' })).toEqual({ status: 'permitted', origin: 'default_overridden' });
    expect(countryState('FR', defaults, { status: 'blocked' })).toEqual({ status: 'restricted', origin: 'rule' });
    expect(countryState('FR', defaults, { status: 'allowed' })).toEqual({ status: 'permitted', origin: 'rule' });
    expect(countryState('PT', defaults, null)).toEqual({ status: 'permitted', origin: 'none' });
    expect(countryState('CU', defaults, { status: 'blocked' })).toEqual({ status: 'restricted', origin: 'rule' });
  });
  it('recognises real ISO regions only', () => {
    expect(isKnownRegion('PT')).toBe(true);
    expect(isKnownRegion('pt')).toBe(true);
    expect(isKnownRegion('ZZ')).toBe(false);
    expect(isKnownRegion('QQ')).toBe(false);
    expect(isKnownRegion('EU')).toBe(false);
    expect(isKnownRegion('PRT')).toBe(false);
  });
});

describe('geo rules · ISO codes and the dual-role rule for removing a restriction (fx8)', () => {
  it('only officially assigned ISO 3166-1 alpha-2 codes are known regions', () => {
    for (const ok of ['PT', 'pt', 'US', 'GB', 'CU', 'KP']) expect(isKnownRegion(ok), ok).toBe(true);
    for (const bad of ['ZZ', 'XX', 'UK', 'EU', 'QQ', 'USA', 'P', '', '1A']) expect(isKnownRegion(bad), bad).toBe(false);
  });

  it('a permit needs an approver whose role differs from the proposer; a restrict and a decline are never blocked', () => {
    const permit = { change: 'permit', requesterRoles: ['compliance'] };
    expect(permitApprovalBlock(permit, ['compliance'])).toMatchObject({ message: expect.stringMatching(/different role/) });
    expect(permitApprovalBlock({ ...permit, requesterRoles: ['compliance', 'support'] }, ['compliance', 'support'])).not.toBeNull(); // every role of the approver is shared
    expect(permitApprovalBlock(permit, ['compliance', 'support'])).toBeNull(); // holds a role the requester lacks (same rule as the chain console)
    expect(permitApprovalBlock(permit, ['super_admin'])).toBeNull();
    expect(permitApprovalBlock(permit, ['compliance', 'super_admin'])).toBeNull(); // holds a role the requester lacks
    expect(permitApprovalBlock({ change: 'restrict', requesterRoles: ['compliance'] }, ['compliance'])).toBeNull();
    expect(permitApprovalBlock({ change: 'permit' }, ['compliance'])).toBeNull(); // a legacy request without recorded roles
  });
});
