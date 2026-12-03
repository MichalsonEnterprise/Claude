import { describe, expect, it } from 'vitest';

import { approvalBlockedMessage, prechecks } from './affiliate-payouts.service';
import { caseRef } from './affiliate-fraud.service';
import { credits, deltaPct, denseDays, maskHandle, monthName, sharePct, utcMonthRange } from './growth-common';
import { csvCell } from '../admin-ops/csv';
import { describeContent, itemRef, itemState, parseRef, toRow, type ItemWithVersions } from './marketing-model';

const NOW = new Date('2026-11-27T12:00:00Z');

describe('growth helpers (amounts are decimal strings, never floats)', () => {
  it('credits rounds DOWN to 2 decimals and never invents a cent', () => {
    expect(credits('0.019999')).toBe('0.01');
    expect(credits('1')).toBe('1.00');
    expect(credits('18426.4')).toBe('18426.40');
    expect(credits(null)).toBe('0.00');
    expect(credits({ toString: () => '0.060000' })).toBe('0.06');
    // no float drift: 0.1 + 0.2 style sums are the database's job; the display of a decimal string is exact
    expect(credits('0.300000')).toBe('0.30');
  });

  it('UTC month ranges are half-open and handle December', () => {
    const nov = utcMonthRange('2026-11', NOW);
    expect(nov.start.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(nov.end.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(nov.isCurrent).toBe(true);
    const dec = utcMonthRange('2026-12', NOW);
    expect(dec.end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(dec.isCurrent).toBe(false);
    expect(utcMonthRange(undefined, NOW).label).toBe('2026-11');
    expect(monthName(nov.start)).toBe('November 2026');
  });

  it('percentages use decimals: signed delta with one decimal, no base → null, shares', () => {
    expect(deltaPct(104, 100)).toBe('+4.0');
    expect(deltaPct(97, 100)).toBe('-3.0');
    expect(deltaPct(5, 0)).toBeNull();
    expect(deltaPct(100, 100)).toBe('+0.0');
    // amounts are decimal strings: a fractional value never goes through a JS number
    expect(deltaPct('21.600000', '18.000000')).toBe('+20.0');
    expect(deltaPct('0.300000', '0.100000')).toBe('+200.0');
    expect(deltaPct('5.5', '0')).toBeNull();
    expect(sharePct(7_330, 100_000)).toBe('7.3');
    expect(sharePct(1, 3)).toBe('33.3');
    expect(sharePct(5, 0)).toBe('0.0');
  });

  it('a daily series is dense, UTC, oldest first', () => {
    const rows = [{ day: '2026-11-26', n: 3 }, { day: '2026-11-27', n: 5 }];
    const out = denseDays(rows, 4, NOW);
    expect(out.map((r) => r.day)).toEqual(['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']);
    expect(out.map((r) => r.n)).toEqual([0, 0, 3, 5]);
  });

  it('a handle is masked to its FIRST character and a fixed run of bullets, whatever its length (security#9)', () => {
    // 1–5 characters used to show 1, 2, 3, 4 and 4-of-5 characters; now every length shows one
    for (const [handle, masked] of [
      ['a', 'a•••'],
      ['ab', 'a•••'],
      ['abc', 'a•••'],
      ['abcd', 'a•••'],
      ['abcde', 'a•••'],
      ['juno88', 'j•••'],
      ['a-very-long-handle-indeed', 'a•••'],
    ] as const) {
      expect(maskHandle(handle, 'GP-1'), handle).toBe(masked);
    }
    // the masked form never contains the rest of the handle and has the same length for every handle (no length leak)
    expect(maskHandle('nova.k', 'GP-1')).not.toContain('k');
    expect(new Set(['a', 'abcde', 'a-very-long-handle'].map((h) => maskHandle(h, 'GP-1').length)).size).toBe(1);
    // a leading @ is dropped (the masked cell no longer starts with "@", so CSV needs no apostrophe prefix) and the first
    // character is a whole code point
    expect(maskHandle('@nova', 'GP-1')).toBe('n•••');
    expect(maskHandle('😀smile', 'GP-1')).toBe('😀•••');
    expect(csvCell(maskHandle('@nova', 'GP-1'))).toBe('n•••');
    // no handle (or only an "@") shows the public id
    expect(maskHandle(null, 'GP-48213')).toBe('GP-48213');
    expect(maskHandle('', 'GP-48213')).toBe('GP-48213');
    expect(maskHandle('@', 'GP-48213')).toBe('GP-48213');
  });

  it('the formula-injection guard of the CSV writer still protects unmasked fields', () => {
    for (const evil of ['=SUM(A1:A9)', '+1+1', '@cmd', '-2+3', '\tx']) expect(csvCell(evil).startsWith("'")).toBe(true);
    expect(csvCell('-12.40')).toBe('-12.40');
    // a masked handle whose first character happens to be an operator is neutralised the same way
    expect(csvCell(maskHandle('=cmd', 'GP-1'))).toBe("'=•••");
  });
});

describe('payout pre-checks (an approval needs all of them; a rejection needs none)', () => {
  const ok = { status: 'requested', aff_status: 'active', kyc_now: 'level_2', open_cases: 0, excluded: false, suspended: false };
  it('all pass for a clean request', () => {
    const c = prechecks(ok, true);
    expect(c.map((x) => x.key)).toEqual(['open', 'affiliate', 'kyc', 'cases', 'rg', 'account']);
    expect(c.every((x) => x.ok)).toBe(true);
  });
  it.each([
    [{ status: 'approved' }, 'open'],
    [{ aff_status: 'suspended' }, 'affiliate'],
    [{ aff_status: 'under_review' }, 'affiliate'],
    [{ kyc_now: 'level_1' }, 'kyc'],
    [{ kyc_now: null }, 'kyc'],
    [{ open_cases: 2 }, 'cases'],
    [{ excluded: true }, 'rg'],
    [{ suspended: true }, 'account'],
  ])('%j blocks %s', (over, key) => {
    const failed = prechecks({ ...ok, ...over }, true).filter((x) => !x.ok);
    expect(failed.map((x) => x.key)).toEqual([key]);
  });
  it('the refusal names what is WRONG, not the requirement (runner#14)', () => {
    const msg = (over: object) => approvalBlockedMessage('PO-1006', prechecks({ ...ok, ...over }, true));
    // a request that HAS an open case used to be refused with "…cannot be approved: no open fraud case"
    expect(msg({ open_cases: 1 })).toBe('PO-1006 cannot be approved while a fraud case is open');
    expect(msg({ aff_status: 'suspended' })).toBe('PO-1006 cannot be approved while the affiliate is suspended');
    expect(msg({ aff_status: 'under_review' })).toBe('PO-1006 cannot be approved while the affiliate is under review');
    expect(msg({ kyc_now: 'level_1' })).toBe("PO-1006 cannot be approved while the affiliate's KYC is below level 2");
    expect(msg({ excluded: true })).toBe('PO-1006 cannot be approved while the affiliate is self-excluded or cooling off');
    expect(msg({ suspended: true })).toBe('PO-1006 cannot be approved while the account is suspended');
    expect(msg({ open_cases: 3, aff_status: 'suspended' })).toBe('PO-1006 cannot be approved while the affiliate is suspended and a fraud case is open');
    for (const text of [msg({ open_cases: 1 }), msg({ excluded: true })]) expect(text).not.toMatch(/: no |: not /);
  });
  it('fx12 (security#2): a reader without rg.read + aml.read gets a neutral eligibility row that never names the self-exclusion', () => {
    const excluded = prechecks({ ...ok, excluded: true }, false);
    const row = excluded.find((c) => !c.ok)!;
    expect(row).toMatchObject({ key: 'eligibility', label: 'Payout eligibility', detail: 'Eligibility check failed', blocker: 'the affiliate is not eligible for payout' });
    expect(JSON.stringify(excluded)).not.toMatch(/exclu|cooling/i);
    expect(approvalBlockedMessage('PO-1006', excluded)).toBe('PO-1006 cannot be approved while the affiliate is not eligible for payout');
    // the refusal itself is the same for everybody; only the words differ
    expect(excluded.filter((c) => !c.ok)).toHaveLength(1);
    expect(prechecks(ok, false).every((c) => c.ok)).toBe(true);
    expect(JSON.stringify(prechecks(ok, false))).not.toMatch(/exclu|cooling/i);
    // the detail stays for Compliance and Super Admin
    expect(prechecks({ ...ok, excluded: true }, true).find((c) => !c.ok)).toMatchObject({ key: 'rg', detail: 'excluded' });
  });
  it('fx14 (verify3 security#1): for a reader without detail the self-exclusion, the open fraud case and the suspension are ONE row — a failure cannot be attributed to one cause', () => {
    const rowsFor = (over: object) => prechecks({ ...ok, ...over }, false);
    expect(rowsFor({}).map((c) => c.key)).toEqual(['open', 'affiliate', 'kyc', 'eligibility']);
    const failing = (over: object) => rowsFor(over).filter((c) => !c.ok);
    // each of the three causes produces the IDENTICAL row: nothing tells them apart
    const sig = (over: object) => JSON.stringify(failing(over));
    expect(failing({ excluded: true })).toHaveLength(1);
    expect(sig({ excluded: true })).toBe(sig({ open_cases: 2 }));
    expect(sig({ excluded: true })).toBe(sig({ suspended: true }));
    expect(sig({ excluded: true })).toBe(sig({ excluded: true, open_cases: 1, suspended: true }));
    // a separate row never exists for the self-exclusion fact: the other rows are ok when only it is true
    expect(rowsFor({ excluded: true }).filter((c) => c.ok).map((c) => c.key)).toEqual(['open', 'affiliate', 'kyc']);
    // the refusal sentence is the neutral one whichever it is
    for (const over of [{ excluded: true }, { open_cases: 2 }, { suspended: true }]) {
      expect(approvalBlockedMessage('PO-1006', rowsFor(over))).toBe('PO-1006 cannot be approved while the affiliate is not eligible for payout');
    }
    // Compliance / Super Admin keep every detail
    expect(prechecks({ ...ok, open_cases: 2 }, true).map((c) => c.key)).toEqual(['open', 'affiliate', 'kyc', 'cases', 'rg', 'account']);
  });
  it('names the reason in plain words', () => {
    expect(prechecks({ ...ok, open_cases: 2 }, true).find((c) => c.key === 'cases')?.detail).toBe('2 open');
    expect(prechecks({ ...ok, aff_status: 'under_review' }, true).find((c) => c.key === 'affiliate')?.detail).toBe('under review');
  });
});

describe('references', () => {
  it('fraud cases and marketing items have stable references', () => {
    expect(caseRef(318)).toBe('FR-0318');
    expect(itemRef({ kind: 'banner', number: 412 })).toBe('BN-0412');
    expect(parseRef('PR-0208')).toEqual({ kind: 'promotion', number: 208 });
    expect(parseRef('CMS-118')).toEqual({ kind: 'cms_page', number: 118 });
    expect(parseRef('XX-1')).toBeNull();
    expect(parseRef('PR-')).toBeNull();
    expect(parseRef('pr-1')).toBeNull();
  });
});

const ver = (n: number, status: string, content: unknown = {}) =>
  ({ id: `v${n}`, itemId: 'i', version: n, status, content, changeNote: 'n', authorAdminId: 'a', authorName: 'Author', createdAt: NOW, submittedAt: null, submitNote: null, decidedAt: null, decidedByAdminId: null, decidedByName: null, decisionReason: null, checklist: null, findings: null, startsAt: null, endsAt: null }) as unknown as ItemWithVersions['versions'][number];
const item = (over: Partial<ItemWithVersions>, versions: ItemWithVersions['versions']): ItemWithVersions =>
  ({ id: 'i', kind: 'banner', number: 1, createdByAdminId: 'a', createdByName: 'A', latestVersion: versions.length, liveVersion: null, retiredAt: null, retiredByAdminId: null, retiredByName: null, retiredReason: null, createdAt: NOW, updatedAt: NOW, versions, ...over });

describe('item state (the REAL schedule decides live / scheduled / ended)', () => {
  const sched = (startsAt: string | null, endsAt: string | null) => ({ schedule: { startsAt, endsAt } });
  it('review states come from the newest version when nothing is approved', () => {
    for (const [status, state] of [['draft', 'draft'], ['in_review', 'in_review'], ['changes_requested', 'changes_requested']] as const) {
      const v = [ver(1, status)];
      expect(itemState(item({}, v), v, NOW)).toBe(state);
    }
  });
  it('an approved version in force is scheduled, live or ended by its own schedule', () => {
    const mk = (startsAt: string | null, endsAt: string | null) => {
      const v = [ver(1, 'approved', sched(startsAt, endsAt))];
      return itemState(item({ liveVersion: 1 }, v), v, NOW);
    };
    expect(mk('2026-11-28T00:00:00Z', null)).toBe('scheduled');
    expect(mk(null, null)).toBe('live');
    expect(mk('2026-11-01T00:00:00Z', '2026-11-27T11:59:59Z')).toBe('ended');
  });
  it('a newer draft does not take the live version down; retiring does', () => {
    const v = [ver(2, 'draft'), ver(1, 'approved', sched(null, null))];
    expect(itemState(item({ liveVersion: 1, latestVersion: 2 }, v), v, NOW)).toBe('live');
    expect(itemState(item({ liveVersion: 1, latestVersion: 2, retiredAt: NOW }, v), v, NOW)).toBe('retired');
  });
  it('the row shows the live version content and the newest version review status', () => {
    const v = [ver(2, 'in_review', { name: 'New', headline: 'h2', placement: 'lobby_side', linkedPromotionRef: 'PR-0001' }), ver(1, 'approved', { name: 'Old', headline: 'h1', placement: 'lobby_hero', slot: 2, linkedPromotionRef: 'PR-0001', audience: 'members', schedule: { startsAt: null, endsAt: null } })];
    const row = toRow(item({ liveVersion: 1, latestVersion: 2 }, v), NOW);
    expect(row).toMatchObject({ ref: 'BN-0001', title: 'Old', state: 'live', latestVersion: 2, liveVersion: 1, review: { status: 'in_review' } });
    expect(row.detail).toBe('Lobby hero · slot 2 · PR-0001');
    expect(row.audience).toBe('Signed-in players');
  });
  it('describes every kind for the list', () => {
    expect(describeContent('announcement', { type: 'maintenance', message: 'x'.repeat(200) }).detail).toHaveLength(90);
    expect(describeContent('cms_page', { path: '/a', category: 'legal', translations: { en: {}, pt: { title: 'x' } } })).toMatchObject({ summary: '/a', detail: 'Legal · English + Português' });
    expect(describeContent('notification', { title: 'T' }).detail).toMatch(/opt-in only/);
    expect(describeContent('referral_campaign', { headline: 'H', shareChannel: 'x' })).toMatchObject({ summary: 'H', detail: 'Share channel: x' });
    expect(describeContent('promotion', { keyTerms: { amount: 'A', wagering: 'No wagering', expiry: 'E' } })).toMatchObject({ summary: 'A', detail: 'wagering: No wagering · E' });
  });
});
