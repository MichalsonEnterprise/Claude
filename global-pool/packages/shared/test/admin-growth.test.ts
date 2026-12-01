import { describe, expect, it } from 'vitest';

import {
  AFFILIATE_ACTION_PERMISSION,
  ALWAYS_EXCLUDED,
  FRAUD_ACTION_PERMISSION,
  MARKETING_CONTENT_SCHEMAS,
  MARKETING_KINDS,
  PROMOTION_PROGRAMMES,
  REVIEW_CHECKLIST,
  affiliateStatusActionSchema,
  PAYOUT_REJECT_CATEGORIES,
  affiliateStatusEffect,
  approvedPhase,
  bannerContentSchema,
  contentSchedule,
  fraudCaseActionSchema,
  keyTermsComplete,
  keyTermsLine,
  marketingRef,
  marketingReviewSchema,
  marketingTitle,
  payoutProposalSchema,
  programmeKeyTerms,
  promotionContentSchema,
  runMarketingChecks,
  type MarketingKind,
} from '../src';
import { CASHBACK, TOURNAMENT, WELCOME_OFFER } from '../src/promotions/terms';

const NOW = new Date('2026-11-27T12:00:00Z');
const FUTURE = '2026-12-31T23:59:59Z';

const promotion = (over: Record<string, unknown> = {}) => ({
  programme: 'weekly_cashback',
  headline: 'Weekly cashback',
  body: '10% of your net DEMO losses of the week come back as DEMO credits.',
  ctaLabel: 'See how it works',
  ctaHref: '/promotions/rakeback',
  keyTerms: programmeKeyTerms('weekly_cashback'),
  showAgeBadge: true,
  showTermsLink: true,
  termsHref: '/promotions/terms',
  countdown: 'none',
  audience: 'members',
  schedule: { startsAt: null, endsAt: null },
  ...over,
});
const banner = (over: Record<string, unknown> = {}) => ({
  name: 'Weekly cashback',
  placement: 'lobby_side',
  slot: null,
  eyebrow: null,
  headline: '10% weekly cashback',
  body: null,
  ctaLabel: 'See details',
  ctaHref: '/promotions/rakeback',
  linkedPromotionRef: 'PR-0001',
  keyTermsLine: null,
  showAgeBadge: true,
  showTermsLink: true,
  termsHref: '/promotions/terms',
  countdown: 'none',
  audience: 'members',
  schedule: { startsAt: null, endsAt: null },
  ...over,
});
const approvedPromo = { ref: 'PR-0001', approved: true, keyTerms: programmeKeyTerms('weekly_cashback') };

const check = (kind: MarketingKind, content: unknown, linked?: Parameters<typeof runMarketingChecks>[2]['linkedPromotion']) =>
  runMarketingChecks(kind, content, { now: NOW, ...(linked !== undefined ? { linkedPromotion: linked } : {}) });
const keyOf = (r: ReturnType<typeof check>, key: string) => r.checks.find((c) => c.key === key);

describe('references and titles', () => {
  it('formats per-kind references', () => {
    expect(marketingRef('banner', 12)).toBe('BN-0012');
    expect(marketingRef('promotion', 1)).toBe('PR-0001');
    expect(marketingRef('cms_page', 118)).toBe('CMS-0118');
    expect(marketingRef('notification', 12345)).toBe('MK-12345');
  });
  it('names an item from its content', () => {
    expect(marketingTitle('promotion', { programme: 'weekly_cashback' })).toBe('Weekly cashback');
    expect(marketingTitle('cms_page', { translations: { en: { title: 'Daily rewards' } } })).toBe('Daily rewards');
    expect(marketingTitle('banner', null)).toBe('(untitled)');
  });
  it('reads the schedule of every kind (a notification has one send time)', () => {
    expect(contentSchedule('notification', { sendAt: FUTURE })).toEqual({ startsAt: FUTURE, endsAt: null });
    expect(contentSchedule('cms_page', {})).toEqual({ startsAt: null, endsAt: null });
    expect(contentSchedule('promotion', { schedule: { startsAt: null, endsAt: FUTURE } }).endsAt).toBe(FUTURE);
  });
  it('derives scheduled / live / ended from the REAL schedule only', () => {
    const s = { startsAt: '2026-11-28T00:00:00Z', endsAt: '2026-11-30T00:00:00Z' };
    expect(approvedPhase(s, new Date('2026-11-27T00:00:00Z'))).toBe('scheduled');
    expect(approvedPhase(s, new Date('2026-11-29T00:00:00Z'))).toBe('live');
    expect(approvedPhase(s, new Date('2026-11-30T00:00:00Z'))).toBe('ended');
    expect(approvedPhase({ startsAt: null, endsAt: null }, NOW)).toBe('live');
  });
});

describe('programme key terms come from the published terms, never from the author', () => {
  it('every programme states amount, wagering, expiry, eligibility and contribution', () => {
    for (const p of PROMOTION_PROGRAMMES) {
      const t = programmeKeyTerms(p);
      expect(keyTermsComplete(t), p).toEqual([]);
      expect(t.termsVersion).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
      // DEMO credits only: no USDT / cash wording in any offer term
      expect(JSON.stringify(t)).not.toMatch(/USDT|cash out|withdraw/i);
    }
  });
  it('follows the enforced numbers', () => {
    const welcome = programmeKeyTerms('welcome_offer');
    expect(welcome.wagering).toContain(`${WELCOME_OFFER.wageringMultiple}×`);
    expect(welcome.wagering).toContain('1,500.00');
    expect(welcome.expiry).toContain(`${WELCOME_OFFER.durationDays} days`);
    expect(programmeKeyTerms('weekly_cashback').amount).toContain(`${CASHBACK.percent}%`);
    expect(programmeKeyTerms('weekly_tournament').amount).toContain(`top ${TOURNAMENT.topPaid}`);
    expect(programmeKeyTerms('daily_reward').wagering).toBe('No wagering');
  });
  it('a one-line version names every part', () => {
    const line = keyTermsLine(programmeKeyTerms('welcome_offer'));
    expect(line).toContain('wagering');
    expect(line).toContain('DEMO credits');
  });
  it('lists what is missing', () => {
    expect(keyTermsComplete({ amount: 'x', wagering: ' ' })).toEqual(['Wagering', 'Expiry', 'Eligibility', 'Game contribution']);
    expect(keyTermsComplete(null)).toHaveLength(5);
  });
});

describe('automated checks: promotions', () => {
  it('a clean promotion with its programme terms passes', () => {
    const r = check('promotion', promotion());
    expect(r.ok).toBe(true);
    expect(r.blocking).toBe(0);
    expect(keyOf(r, 'key_terms')?.state).toBe('pass');
    expect(keyOf(r, 'age_terms')?.state).toBe('pass');
    expect(keyOf(r, 'audience')).toMatchObject({ policy: true, result: 'policy · enforced at dispatch' });
  });

  it('finds every prohibited claim of the Black Friday draft (risk-free, guaranteed, fake urgency)', () => {
    const r = check(
      'promotion',
      promotion({
        headline: 'Risk-free Black Friday: 50% back on every deposit!',
        body: 'Guaranteed wins on every deposit — reload now before it’s gone. Ends in 02:00:00 (restarts every 2 h)',
      }),
    );
    expect(r.ok).toBe(false);
    const titles = r.findings.map((f) => f.title);
    expect(titles.some((t) => /risk-free/i.test(t))).toBe(true);
    expect(titles.some((t) => /guaranteed/i.test(t))).toBe(true);
    expect(titles.some((t) => /Fake urgency/i.test(t))).toBe(true);
    expect(keyOf(r, 'prohibited_terms')?.state).toBe('fail');
    // the copy talks about a timer, but no countdown field is set: that is urgency wording, not a looping timer (verify truth#25)
    expect(keyOf(r, 'countdown')?.result).toBe('urgency wording');
    // findings are numbered 1..n in order
    expect(r.findings.map((f) => f.n)).toEqual(r.findings.map((_, i) => i + 1));
  });

  it('flags loss-chasing, odds claims and geo-bypass wording', () => {
    for (const body of [
      'Turn your bad luck around this weekend.',
      'Win your losses back with the cashback.',
      'Beat the house with better odds.',
      'Use a VPN to join from anywhere.',
    ]) {
      const r = check('promotion', promotion({ body }));
      expect(r.ok, body).toBe(false);
    }
  });

  it('refuses an offer without key terms or whose terms differ from the programme', () => {
    const noTerms = check('promotion', promotion({ keyTerms: undefined }));
    expect(noTerms.ok).toBe(false);
    expect(keyOf(noTerms, 'key_terms')?.result).toBe('5 fields missing');
    const partial = check('promotion', promotion({ keyTerms: { ...programmeKeyTerms('weekly_cashback'), wagering: '' } }));
    expect(partial.findings[0]?.title).toBe('Missing key terms');
    const altered = check('promotion', promotion({ keyTerms: { ...programmeKeyTerms('weekly_cashback'), wagering: '1× only' } }));
    expect(altered.ok).toBe(false);
    expect(keyOf(altered, 'key_terms')?.result).toBe('differs from programme');
  });

  it('needs the 18+ badge and the “Terms apply” link', () => {
    expect(check('promotion', promotion({ showAgeBadge: false })).ok).toBe(false);
    expect(check('promotion', promotion({ showTermsLink: false })).findings.some((f) => /Terms apply/.test(f.title))).toBe(true);
    expect(check('promotion', promotion({ termsHref: '' })).ok).toBe(false);
  });

  it('a countdown needs a real end time, and a schedule must be real', () => {
    expect(check('promotion', promotion({ countdown: 'schedule' })).findings[0]?.title).toBe('Countdown without a real end time');
    expect(check('promotion', promotion({ countdown: 'schedule', schedule: { startsAt: null, endsAt: FUTURE } })).ok).toBe(true);
    const backwards = check('promotion', promotion({ schedule: { startsAt: FUTURE, endsAt: '2026-12-01T00:00:00Z' } }));
    expect(keyOf(backwards, 'schedule')?.result).toBe('ends before it starts');
    const past = check('promotion', promotion({ schedule: { startsAt: null, endsAt: '2026-11-01T00:00:00Z' } }));
    expect(keyOf(past, 'schedule')?.result).toBe('already ended');
  });
});

describe('automated checks: banners need an approved linked promotion', () => {
  it('passes with an approved promotion; refuses an unapproved or missing one', () => {
    expect(check('banner', banner(), approvedPromo).ok).toBe(true);
    const unapproved = check('banner', banner(), { ...approvedPromo, approved: false });
    expect(unapproved.ok).toBe(false);
    expect(keyOf(unapproved, 'linked_promotion')?.result).toBe('not approved yet');
    const missing = check('banner', banner(), null);
    expect(keyOf(missing, 'linked_promotion')?.result).toBe('not found');
    expect(check('banner', banner(), { ...approvedPromo, keyTerms: null }).ok).toBe(false);
  });
  it('a banner also needs its own 18+ and terms link and no urgency copy', () => {
    expect(check('banner', banner({ showAgeBadge: false }), approvedPromo).ok).toBe(false);
    expect(check('banner', banner({ headline: 'Hurry — last chance for cashback' }), approvedPromo).ok).toBe(false);
  });
});

describe('automated checks: announcements, notifications, CMS pages, referral campaigns', () => {
  const announcement = (over: Record<string, unknown> = {}) => ({
    type: 'maintenance',
    title: 'Scheduled maintenance · 30 min',
    message: 'On Tue 1 Dec from 02:00 to 02:30 UTC deposits and withdrawals are queued. Balances are safe.',
    statusHref: '/status',
    schedule: { startsAt: '2026-11-29T10:00:00Z', endsAt: '2026-12-01T03:00:00Z' },
    channels: { siteBanner: true, inApp: false },
    ...over,
  });
  it('a service notice must be plain: no offers and no bonus links', () => {
    expect(check('announcement', announcement()).ok).toBe(true);
    const promo = check('announcement', announcement({ message: 'Claim your bonus after the maintenance.' }));
    expect(promo.ok).toBe(false);
    expect(keyOf(promo, 'service_notice')?.result).toBe('offer wording');
    expect(check('announcement', announcement({ channels: { siteBanner: false, inApp: false } })).ok).toBe(false);
    // service notices carry no promotional 18+ / terms requirement
    expect(keyOf(check('announcement', announcement()), 'age_terms')).toBeUndefined();
  });

  const notification = (over: Record<string, unknown> = {}) => ({
    name: 'Round reminder',
    category: 'marketing',
    title: 'Round {round} closes at {close_time}',
    body: 'Hi {handle}, entries for round {round} close at {close_time}. 18+ · Terms apply.',
    ctaLabel: 'Open the round',
    ctaHref: '/pool',
    audience: 'opted_in_members',
    sendAt: null,
    showAgeBadge: true,
    showTermsLink: true,
    termsHref: '/promotions/terms',
    ...over,
  });
  it('variables are filled from live data: only the known ones are allowed', () => {
    const ok = check('notification', notification());
    expect(ok.ok).toBe(true);
    expect(keyOf(ok, 'consent')).toMatchObject({ policy: true, result: 'policy · enforced at dispatch' });
    const bad = check('notification', notification({ body: 'You earned {amount} last week.' }));
    expect(bad.ok).toBe(false);
    expect(keyOf(bad, 'variables')?.result).toBe('{amount}');
    expect(check('notification', notification({ body: 'You are due a win — one more round!' })).ok).toBe(false);
  });

  const cms = (over: Record<string, unknown> = {}) => ({
    category: 'promotions',
    path: '/promotions/weekly-cashback',
    linkedPromotionRef: 'PR-0001',
    translations: {
      en: { title: 'Weekly cashback', body: 'Cashback explained.\n{key_terms_block}\n{rg_link}' },
      pt: { title: 'Cashback semanal', body: 'Cashback explicado.\n{key_terms_block}\n{rg_link}' },
    },
    showAgeBadge: true,
    showTermsLink: true,
    termsHref: '/promotions/terms',
    ...over,
  });
  it('a promotion page renders its terms from the promotion record', () => {
    expect(check('cms_page', cms(), approvedPromo).ok).toBe(true);
    const noToken = check('cms_page', cms({ translations: { en: { title: 'x', body: 'No terms here {rg_link}' }, pt: null } }), approvedPromo);
    expect(keyOf(noToken, 'key_terms')?.result).toBe('token missing');
    const noLink = check('cms_page', cms({ linkedPromotionRef: null }));
    expect(keyOf(noLink, 'key_terms')?.result).toBe('no promotion');
    const unapproved = check('cms_page', cms(), { ...approvedPromo, approved: false });
    expect(unapproved.ok).toBe(false);
  });
  it('a promotional page needs the responsible-gaming link; a missing translation only warns', () => {
    const noRg = check('cms_page', cms({ translations: { en: { title: 'x', body: '{key_terms_block}' }, pt: null } }), approvedPromo);
    expect(keyOf(noRg, 'rg_link')?.state).toBe('fail');
    const noPt = check('cms_page', cms({ translations: { en: { title: 'Weekly cashback', body: '{key_terms_block} {rg_link}' }, pt: null } }), approvedPromo);
    expect(keyOf(noPt, 'translation')).toMatchObject({ state: 'warn', blocking: false });
    expect(noPt.ok).toBe(true);
    expect(noPt.warnings).toBe(1);
    // a legal page needs no promotion link and no RG token
    const legal = check('cms_page', cms({ category: 'legal', linkedPromotionRef: null, translations: { en: { title: 'Terms', body: 'Plain terms.' }, pt: { title: 'Termos', body: 'Termos.' } } }));
    expect(legal.ok).toBe(true);
    expect(keyOf(legal, 'age_terms')).toBeUndefined();
  });

  it('a referral campaign carries the same 18+ / terms duty and no income promise wording', () => {
    const rc = {
      name: 'Invite a friend — December',
      headline: 'Invite friends and earn DEMO credits from their platform fees',
      body: '20% of the platform fee of their entries, for 12 months. DEMO credits, no cash value.',
      shareChannel: 'all',
      schedule: { startsAt: null, endsAt: null },
      showAgeBadge: true,
      showTermsLink: true,
      termsHref: '/affiliates',
    };
    expect(check('referral_campaign', rc).ok).toBe(true);
    expect(check('referral_campaign', { ...rc, headline: 'Guaranteed income — easy money' }).ok).toBe(false);
    expect(check('referral_campaign', { ...rc, showTermsLink: false }).ok).toBe(false);
  });
});

describe('content schemas', () => {
  it('only same-site paths are accepted as links', () => {
    for (const href of ['https://evil.example/x', '//evil.example', 'javascript:alert(1)', 'promotions']) {
      expect(bannerContentSchema.safeParse(banner({ ctaHref: href })).success, href).toBe(false);
    }
    expect(bannerContentSchema.safeParse(banner()).success).toBe(true);
  });
  it('every kind rejects unknown fields (strict) and has a schema', () => {
    for (const k of MARKETING_KINDS) expect(MARKETING_CONTENT_SCHEMAS[k]).toBeDefined();
    expect(promotionContentSchema.safeParse(promotion({ bonusAmount: '5000.00' })).success).toBe(false);
    expect(promotionContentSchema.safeParse(promotion()).success).toBe(true);
    expect(promotionContentSchema.safeParse(promotion({ programme: 'black_friday_reload' })).success).toBe(false);
  });
  it('a lobby hero banner slot is 1–3', () => {
    expect(bannerContentSchema.safeParse(banner({ placement: 'lobby_hero', slot: 4 })).success).toBe(false);
    expect(bannerContentSchema.safeParse(banner({ placement: 'lobby_hero', slot: 2 })).success).toBe(true);
  });
});

describe('request schemas', () => {
  const reason = 'Checked the terms against the programme';
  it('approving needs a fresh authenticator code; requesting changes does not', () => {
    expect(marketingReviewSchema.safeParse({ version: 1, decision: 'approve', reason, checklist: [] }).success).toBe(false);
    expect(marketingReviewSchema.safeParse({ version: 1, decision: 'approve', reason, checklist: [], mfaCode: '123456' }).success).toBe(true);
    expect(marketingReviewSchema.safeParse({ version: 1, decision: 'request_changes', reason }).success).toBe(true);
    expect(marketingReviewSchema.safeParse({ version: 1, decision: 'request_changes', reason: 'no' }).success).toBe(false);
  });
  it('confirming or dismissing a fraud case needs a fresh code; every action needs a reason', () => {
    expect(fraudCaseActionSchema.safeParse({ action: 'confirm', reason }).success).toBe(false);
    expect(fraudCaseActionSchema.safeParse({ action: 'confirm', reason, mfaCode: '123456' }).success).toBe(true);
    // dismissing releases a held referral (commission flows): a RELEASE decision, so a code too (affiliates.release)
    expect(fraudCaseActionSchema.safeParse({ action: 'dismiss', reason }).success).toBe(false);
    expect(fraudCaseActionSchema.safeParse({ action: 'dismiss', reason, mfaCode: '123456' }).success).toBe(true);
    // note / hold / escalate stay reason-only
    for (const action of ['note', 'keep_hold', 'escalate']) {
      expect(fraudCaseActionSchema.safeParse({ action, reason }).success, action).toBe(true);
    }
    expect(FRAUD_ACTION_PERMISSION).toMatchObject({ dismiss: 'affiliates.release', escalate: 'affiliates.manage', keep_hold: 'affiliates.manage', note: 'affiliates.manage' });
    expect(fraudCaseActionSchema.safeParse({ action: 'dismiss', reason: '' }).success).toBe(false);
    expect(fraudCaseActionSchema.safeParse({ action: 'delete', reason }).success).toBe(false);
  });
  it('lifting a hold or a suspension is a release decision: a fresh code; holding and suspending are reason-only', () => {
    expect(affiliateStatusActionSchema.safeParse({ action: 'approve', reason }).success).toBe(false);
    expect(affiliateStatusActionSchema.safeParse({ action: 'approve', reason, mfaCode: '123456' }).success).toBe(true);
    for (const action of ['review', 'suspend']) expect(affiliateStatusActionSchema.safeParse({ action, reason }).success, action).toBe(true);
    expect(AFFILIATE_ACTION_PERMISSION).toEqual({ approve: 'affiliates.release', review: 'affiliates.manage', suspend: 'affiliates.manage' });
  });
  it('the status effect text says what a suspension really does to the accrual', () => {
    expect(affiliateStatusEffect('suspend', 'active')).toMatch(/skipped row of 0\.00 for good/);
    expect(affiliateStatusEffect('suspend', 'active')).toMatch(/does not catch those rounds up/);
    expect(affiliateStatusEffect('approve', 'suspended')).toMatch(/stay skipped at 0\.00: they are not caught up/);
    expect(affiliateStatusEffect('approve', 'under_review')).toMatch(/caught up at the next accrual run/);
    expect(affiliateStatusEffect('review', 'active')).toMatch(/caught up when the affiliate is released/);
  });
  it('a rejection carries a neutral category chosen from the list; an approval carries none', () => {
    const base = { reason, mfaCode: '123456' };
    expect(PAYOUT_REJECT_CATEGORIES).toEqual(['Minimum or KYC not met', 'Affiliate review open', 'Other']);
    // no default: a rejection without a category is refused (the player is never told something nobody chose)
    expect(payoutProposalSchema.safeParse({ ...base, decision: 'reject' }).success).toBe(false);
    for (const c of PAYOUT_REJECT_CATEGORIES) expect(payoutProposalSchema.safeParse({ ...base, decision: 'reject', reasonCategory: c }).success, c).toBe(true);
    // free text, internal remarks and the old default category are refused
    for (const c of ['Terms and checks verified', 'Fraud suspected: handle ju88', '', 'other']) {
      expect(payoutProposalSchema.safeParse({ ...base, decision: 'reject', reasonCategory: c }).success, c).toBe(false);
    }
    // an approval takes no category
    expect(payoutProposalSchema.safeParse({ ...base, decision: 'approve', reasonCategory: 'Other' }).success).toBe(false);
    expect(payoutProposalSchema.safeParse({ ...base, decision: 'approve' }).success).toBe(true);
  });
  it('affiliate status and payout proposals are strict and need their reason / code', () => {
    expect(affiliateStatusActionSchema.safeParse({ action: 'suspend', reason }).success).toBe(true);
    expect(affiliateStatusActionSchema.safeParse({ action: 'suspend', reason, amount: '5.00' }).success).toBe(false);
    expect(affiliateStatusActionSchema.safeParse({ action: 'pay', reason }).success).toBe(false);
    expect(payoutProposalSchema.safeParse({ decision: 'approve', reason }).success).toBe(false);
    expect(payoutProposalSchema.safeParse({ decision: 'approve', reason, mfaCode: '123456' }).success).toBe(true);
    // there is no way to name an amount, a status "paid" or a balance
    expect(payoutProposalSchema.safeParse({ decision: 'approve', reason, mfaCode: '123456', amount: '1.00' }).success).toBe(false);
    expect(payoutProposalSchema.safeParse({ decision: 'paid', reason, mfaCode: '123456' }).success).toBe(false);
  });
  it('the review checklist and the fixed exclusions are present', () => {
    expect(REVIEW_CHECKLIST.length).toBeGreaterThanOrEqual(5);
    expect(new Set(REVIEW_CHECKLIST.map((c) => c.key)).size).toBe(REVIEW_CHECKLIST.length);
    expect(ALWAYS_EXCLUDED.join(' ')).toMatch(/Self-excluded/);
    expect(ALWAYS_EXCLUDED.join(' ')).toMatch(/restricted regions/);
  });
});

describe('key term comparison does not depend on key order (a JSON store reorders keys)', () => {
  it('reordered keys are the same terms; a changed value is not', () => {
    const expected = programmeKeyTerms('weekly_cashback');
    const reordered = Object.fromEntries(Object.entries(expected).reverse());
    expect(check('promotion', promotion({ keyTerms: reordered })).ok).toBe(true);
    expect(check('promotion', promotion({ keyTerms: { ...reordered, expiry: 'Expires in 1 day' } })).ok).toBe(false);
  });
});
