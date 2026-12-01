import { describe, expect, it } from 'vitest';

import {
  CALCULATOR,
  FRAUD_RULE_INFO,
  FRAUD_RULES,
  PAYOUT_CANCEL_NOTE,
  PAYOUT_EXECUTION_DISABLED,
  PAYOUT_EXECUTION_DISABLED_DETAIL,
  FRAUD_HOLD_NOTE,
  REFERRAL_CHANNELS,
  REFERRAL_PROGRAM,
  REFERRAL_TERMS_VERSION,
  addMonthsUtc,
  changePercent,
  channelFromSrc,
  checkPayoutAmount,
  codeBaseFromHandle,
  commissionFor,
  dayKey,
  earningUntil,
  estimateCommission,
  inEarningWindow,
  initialsOf,
  invitedStatus,
  invitedQuerySchema,
  isActivePlayer,
  kycAtLeast,
  kycLabel,
  lastDays,
  maskHandle,
  maxPayout,
  normalizeReferralCode,
  parseCountInput,
  parsePayoutAmount,
  payoutReference,
  payoutRequestSchema,
  ratioPercent,
  referralClickSchema,
  referralCodeSchema,
  referralPath,
  statsWindow,
  sumAmounts,
  toCsv,
} from '../src/referrals';

describe('published terms (DEMO placeholders)', () => {
  it('commission per entry = 20 % of the 0.05 platform fee = 0.01', () => {
    expect(commissionFor(REFERRAL_PROGRAM.platformFeePerEntry)).toBe('0.01');
    expect(REFERRAL_PROGRAM.commissionPerEntry).toBe('0.01');
    expect(REFERRAL_PROGRAM.ratePercent).toBe('20');
    expect(REFERRAL_PROGRAM.rateBps).toBe(2000);
    expect(REFERRAL_PROGRAM.minimumPayout).toBe('20.00');
    expect(REFERRAL_PROGRAM.earningMonths).toBe(12);
  });
  it('the programme is DEMO credits with execution disabled', () => {
    expect(PAYOUT_EXECUTION_DISABLED).toMatch(/disabled in this DEMO build/);
    expect(REFERRAL_TERMS_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
  });
  it('the payout copy describes the review that exists and nothing that does not (verify wave 3, claim d)', () => {
    const d = PAYOUT_EXECUTION_DISABLED_DETAIL;
    // what is true: a reserved request, two admins, approve or reject with a written reason, approval marks only, release on reject
    for (const t of [
      'reserves its amount',
      'reviewed by two admins in the DEMO admin console',
      'approve or reject it with a written reason',
      'An approval only marks the request approved',
      'nothing is paid, credited or converted, because payout execution is disabled',
      'A rejected request releases the amount',
      'cancel a request only while it is still Requested',
      'DEMO credits have no cash value',
    ]) {
      expect(d, t).toContain(t);
    }
    // what is no longer true (the wave-2 wording) must not come back
    for (const t of [/no review queue/i, /only recorded/i, /Cancel the request any time/i, /nothing is approved/i, /recorded only/i]) {
      expect(d).not.toMatch(t);
    }
    expect(PAYOUT_CANCEL_NOTE).toMatch(/only while it is still Requested/);
    expect(PAYOUT_CANCEL_NOTE).not.toMatch(/any time/i);
    expect(FRAUD_HOLD_NOTE).toBe(
      'A player held by a fraud check earns nothing until an admin releases the hold. If an admin confirms the fraud, the referral is voided and never earns.',
    );
    expect(FRAUD_HOLD_NOTE).not.toMatch(/nothing clears/i);
  });
  it('every fraud rule is published with a severity: block rules void, review rules hold', () => {
    for (const r of FRAUD_RULES) expect(['block', 'review']).toContain(FRAUD_RULE_INFO[r].severity);
    expect(FRAUD_RULE_INFO.self_referral.severity).toBe('block');
    expect(FRAUD_RULE_INFO.shared_wallet.severity).toBe('block');
    expect(FRAUD_RULE_INFO.ip_cluster.severity).toBe('review');
  });
});

describe('commission maths (decimal.js, never floats)', () => {
  it('rounds DOWN to 6 decimals and is exact on whole fee cents', () => {
    expect(commissionFor('262.50')).toBe('52.5');
    expect(commissionFor('0.05')).toBe('0.01');
    expect(commissionFor('0.000007')).toBe('0.000001'); // 0.0000014 → floor
    expect(commissionFor('0.0000049')).toBe('0'); // 0.00000098 → floor to 0
    expect(commissionFor('0')).toBe('0');
  });
  it('sums decimal strings without drift', () => {
    expect(sumAmounts(['0.1', '0.2'])).toBe('0.3');
    expect(sumAmounts(['4.10', '3.65', '4.02'])).toBe('11.77');
    expect(sumAmounts([])).toBe('0');
  });
  it('change and ratio percentages', () => {
    expect(changePercent('612', '544')).toBe('12.5');
    expect(changePercent('5', '0')).toBeNull();
    expect(ratioPercent('9', '612')).toBe('1.4');
    expect(ratioPercent('1', '0')).toBeNull();
  });
});

describe('calculator (PUB-11): 40 players × 120 entries × 0.05 × 20 % = 48.00', () => {
  it('matches the published worked example', () => {
    const e = estimateCommission({ players: 40, entriesPerPlayer: 120 });
    expect(e).toMatchObject({
      entries: 4800,
      fees: '240.00',
      commission: '48.00',
      yearly: '576.00',
    });
  });
  it('scenarios', () => {
    expect(estimateCommission({ players: 10, entriesPerPlayer: 120 }).commission).toBe('12.00');
    expect(estimateCommission({ players: 250, entriesPerPlayer: 120 }).commission).toBe('300.00');
    expect(CALCULATOR.scenarios.map((s) => s.players)).toEqual([10, 40, 250]);
  });
  it('clamps garbage input instead of producing NaN', () => {
    expect(estimateCommission({ players: -5, entriesPerPlayer: Number.NaN })).toMatchObject({
      players: 0,
      entriesPerPlayer: 0,
      commission: '0.00',
    });
    expect(estimateCommission({ players: 1e12, entriesPerPlayer: 1e12 }).players).toBe(
      CALCULATOR.max.players,
    );
    expect(parseCountInput('1,200', 0)).toBe(1200);
    expect(parseCountInput('abc', 7)).toBe(7);
    expect(parseCountInput('', 7)).toBe(7);
    expect(parseCountInput('1.5', 7)).toBe(7);
  });
});

describe('codes, links and masking', () => {
  it('normalises codes', () => {
    expect(normalizeReferralCode(' novak-27 ')).toBe('NOVAK27');
    expect(normalizeReferralCode('abc')).toBeNull();
    expect(normalizeReferralCode('a'.repeat(17))).toBeNull();
    expect(normalizeReferralCode('NOV<script>')).toBeNull();
    expect(normalizeReferralCode(null)).toBeNull();
    expect(referralCodeSchema.safeParse('novak27').data).toBe('NOVAK27');
    expect(referralCodeSchema.safeParse('x').success).toBe(false);
  });
  it('builds a code base from a handle', () => {
    expect(codeBaseFromHandle('nova.k')).toBe('NOVAK');
    expect(codeBaseFromHandle('juno88')).toBe('JUNO88');
    expect(codeBaseFromHandle('a')).toBe('AGP');
    expect(codeBaseFromHandle(null)).toBe('GP');
  });
  it('paths and channels', () => {
    expect(referralPath('NOVAK27')).toBe('/r/NOVAK27');
    expect(referralPath('NOVAK27', 'telegram')).toBe('/r/NOVAK27?src=telegram');
    expect(channelFromSrc('X')).toBe('x');
    expect(channelFromSrc('whatever')).toBe('link');
    expect(channelFromSrc(undefined)).toBe('link');
    expect([...REFERRAL_CHANNELS]).toEqual(['link', 'telegram', 'x', 'email', 'qr']);
    expect(referralClickSchema.parse({ code: 'novak27' })).toEqual({
      code: 'NOVAK27',
      channel: 'link',
    });
    expect(referralClickSchema.safeParse({ code: 'NOVAK27', channel: 'tiktok' }).success).toBe(
      false,
    );
  });
  it('masks handles (never reveals the middle) and builds initials', () => {
    expect(maskHandle('juno88')).toBe('ju•••88');
    expect(maskHandle('drift.sol')).toBe('dr•••ol');
    expect(maskHandle('sable')).toBe('s•••e');
    expect(maskHandle('abc')).toBe('a•••');
    expect(maskHandle('a')).toBe('a•••');
    expect(maskHandle('')).toBe('•••');
    expect(maskHandle(null)).toBe('•••');
    expect(maskHandle('verylonghandle')).not.toContain('longhan');
    expect(initialsOf('juno88')).toBe('JU');
    expect(initialsOf('.x')).toBe('X');
    expect(initialsOf('')).toBe('??');
  });
});

describe('earning window (12 months from sign-up, UTC)', () => {
  it('adds calendar months with day clamping', () => {
    expect(addMonthsUtc(new Date('2026-03-31T10:00:00Z'), 1).toISOString()).toBe(
      '2026-04-30T10:00:00.000Z',
    );
    expect(addMonthsUtc(new Date('2026-03-04T10:12:00Z'), 12).toISOString()).toBe(
      '2027-03-04T10:12:00.000Z',
    );
    expect(addMonthsUtc(new Date('2024-02-29T00:00:00Z'), 12).toISOString()).toBe(
      '2025-02-28T00:00:00.000Z',
    );
    expect(earningUntil(new Date('2026-11-20T17:05:00Z')).toISOString()).toBe(
      '2027-11-20T17:05:00.000Z',
    );
  });
  it('is inclusive at the start and exclusive at the end', () => {
    const start = new Date('2026-03-04T10:12:00Z');
    expect(inEarningWindow(start, start)).toBe(true);
    expect(inEarningWindow(start, new Date('2027-03-04T10:11:59Z'))).toBe(true);
    expect(inEarningWindow(start, new Date('2027-03-04T10:12:00Z'))).toBe(false);
    expect(inEarningWindow(start, new Date('2026-03-04T10:11:59Z'))).toBe(false);
  });
  it('day windows', () => {
    const now = new Date('2026-11-27T18:44:00Z');
    expect(dayKey(now)).toBe('2026-11-27');
    expect(lastDays(now, 3)).toEqual(['2026-11-25', '2026-11-26', '2026-11-27']);
    const w = statsWindow('30d', now);
    expect(w.from.toISOString()).toBe('2026-10-29T00:00:00.000Z');
    expect(w.to.toISOString()).toBe('2026-11-28T00:00:00.000Z');
    expect(w.previousTo.toISOString()).toBe(w.from.toISOString());
    expect(statsWindow('7d', now).days).toBe(7);
    expect(isActivePlayer(new Date('2026-11-01T00:00:00Z'), now)).toBe(true);
    expect(isActivePlayer(new Date('2026-10-01T00:00:00Z'), now)).toBe(false);
    expect(isActivePlayer(null, now)).toBe(false);
  });
});

describe('kyc and invited status', () => {
  it('orders levels', () => {
    expect(kycAtLeast('level_2', 'level_2')).toBe(true);
    expect(kycAtLeast('level_1', 'level_2')).toBe(false);
    expect(kycAtLeast('level_3', 'level_2')).toBe(true);
    expect(kycAtLeast('none', 'level_1')).toBe(false);
    expect(kycLabel('level_2')).toBe('L2');
    expect(kycLabel('none')).toBe('—');
  });
  it('status of an invited player', () => {
    const now = new Date('2026-11-27T00:00:00Z');
    const base = { now, lastEntryAt: new Date('2026-11-20T00:00:00Z') };
    expect(invitedStatus({ ...base, referralStatus: 'active', qualified: true })).toBe('active');
    expect(
      invitedStatus({ ...base, referralStatus: 'active', qualified: true, lastEntryAt: null }),
    ).toBe('inactive');
    expect(invitedStatus({ ...base, referralStatus: 'active', qualified: false })).toBe(
      'unverified',
    );
    expect(invitedStatus({ ...base, referralStatus: 'under_review', qualified: true })).toBe(
      'under_review',
    );
    expect(invitedStatus({ ...base, referralStatus: 'void', qualified: true })).toBe(
      'under_review',
    );
  });
});

describe('payout amount', () => {
  it('parses 2-decimal positive amounts only', () => {
    expect(parsePayoutAmount('48.6')).toBe('48.60');
    expect(parsePayoutAmount('1,048.60')).toBe('1048.60');
    expect(parsePayoutAmount('48.605')).toBeNull();
    expect(parsePayoutAmount('0')).toBeNull();
    expect(parsePayoutAmount('-5')).toBeNull();
    expect(parsePayoutAmount('abc')).toBeNull();
    expect(parsePayoutAmount('')).toBeNull();
  });
  it('checks the published minimum and the available commission', () => {
    expect(checkPayoutAmount('48.60', '48.60')).toEqual({ amount: '48.60', error: null });
    expect(checkPayoutAmount('20', '48.60')).toEqual({ amount: '20.00', error: null });
    expect(checkPayoutAmount('19.99', '48.60')).toEqual({
      amount: '19.99',
      error: 'below_minimum',
    });
    expect(checkPayoutAmount('48.61', '48.60')).toEqual({
      amount: '48.61',
      error: 'above_available',
    });
    expect(checkPayoutAmount('x', '48.60')).toEqual({ amount: null, error: 'invalid' });
  });
  it('the max request truncates, never rounds up', () => {
    expect(maxPayout('48.609999')).toBe('48.60');
    expect(maxPayout('0')).toBe('0.00');
    expect(payoutReference(412)).toBe('PO-0412');
    expect(payoutReference(1001)).toBe('PO-1001');
  });
  it('the request schema needs an explicit confirmation (never pre-ticked) and a key', () => {
    const ok = { amount: '48.60', confirmTerms: true, idempotencyKey: 'payout-key-1' };
    expect(payoutRequestSchema.safeParse(ok).success).toBe(true);
    expect(payoutRequestSchema.parse(ok).termsVersion).toBe(REFERRAL_TERMS_VERSION);
    expect(payoutRequestSchema.safeParse({ ...ok, confirmTerms: false }).success).toBe(false);
    expect(
      payoutRequestSchema.safeParse({ amount: ok.amount, idempotencyKey: ok.idempotencyKey })
        .success,
    ).toBe(false);
    expect(payoutRequestSchema.safeParse({ ...ok, amount: '48.601' }).success).toBe(false);
    expect(payoutRequestSchema.safeParse({ ...ok, idempotencyKey: 'short' }).success).toBe(false);
  });
  it('invited query defaults and bounds', () => {
    expect(invitedQuerySchema.parse({})).toEqual({ filter: 'all', page: 1, pageSize: 10 });
    expect(invitedQuerySchema.safeParse({ pageSize: 500 }).success).toBe(false);
    expect(invitedQuerySchema.safeParse({ filter: 'rich' }).success).toBe(false);
  });
});

describe('CSV export', () => {
  it('quotes cells and neutralises spreadsheet formulas', () => {
    expect(
      toCsv(
        ['a', 'b'],
        [
          ['x,y', 'say "hi"'],
          ['=SUM(A1)', '+1 555'],
        ],
      ),
    ).toBe('a,b\r\n"x,y","say ""hi"""\r\n\'=SUM(A1),\'+1 555');
    expect(toCsv(['n'], [[-5], ['-5.00'], ['@evil']])).toBe("n\r\n-5\r\n-5.00\r\n'@evil");
  });
});
