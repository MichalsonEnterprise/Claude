import { describe, expect, it } from 'vitest';

import { prechecks } from './affiliate-payouts.service';
import { caseRef } from './affiliate-fraud.service';
import { credits, deltaPct, denseDays, maskHandle, monthName, sharePct, utcMonthRange } from './growth-common';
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

  it('invitees are masked; short handles keep one character; no handle shows the public id', () => {
    expect(maskHandle('juno88', 'GP-1')).toBe('ju•••88');
    expect(maskHandle('ab', 'GP-1')).toBe('a•••');
    expect(maskHandle(null, 'GP-48213')).toBe('GP-48213');
  });
});

describe('payout pre-checks (an approval needs all of them; a rejection needs none)', () => {
  const ok = { status: 'requested', aff_status: 'active', kyc_now: 'level_2', open_cases: 0, excluded: false, suspended: false };
  it('all pass for a clean request', () => {
    const c = prechecks(ok);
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
    const failed = prechecks({ ...ok, ...over }).filter((x) => !x.ok);
    expect(failed.map((x) => x.key)).toEqual([key]);
  });
  it('names the reason in plain words', () => {
    expect(prechecks({ ...ok, open_cases: 2 }).find((c) => c.key === 'cases')?.detail).toBe('2 open');
    expect(prechecks({ ...ok, aff_status: 'under_review' }).find((c) => c.key === 'affiliate')?.detail).toBe('under review');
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
