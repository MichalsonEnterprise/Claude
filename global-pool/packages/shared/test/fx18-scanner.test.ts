import { describe, expect, it } from 'vitest';

import {
  offerWording,
  runMarketingChecks,
  scanCopy,
  scanEssentialNotice,
  scanPublicPageInvitation,
  type MarketingKind,
} from '../src';

/**
 * fx18 (verify4 runner#2, #3, #11): canonical safer-gambling and regulatory sentences publish as announcements (both ways: the
 * inducement wording next to them stays blocked), a CMS page gets the add-funds and inviting-form rules (a page still DESCRIBES a bonus,
 * a deposit limit, a draw), and a service word no longer excuses "hurry", "last chance", "act now", "few places left" or "limited time"
 * (a maintenance window that names a time is the one exception). The scanner stays ADVISORY: these tables prove the listed phrasings only.
 */
const NOW = new Date('2026-12-02T12:00:00Z');
const TYPES = ['maintenance', 'warning', 'regulatory', 'info'] as const;
const announcement = (type: string, message: string, title = 'Notice') => ({
  type,
  title,
  message,
  statusHref: '/status',
  schedule: { startsAt: null, endsAt: null },
  channels: { siteBanner: true, inApp: true },
});
const annBlocking = (type: string, message: string, title?: string) =>
  runMarketingChecks('announcement', announcement(type, message, title), { now: NOW }).findings.filter((f) => f.blocking);
const cmsContent = (body: string, title = 'Notice') => ({ path: '/help/notice', translations: { en: { title, body }, pt: null } });
const cmsBlocking = (body: string, title?: string) =>
  runMarketingChecks('cms_page', cmsContent(body, title), { now: NOW }).findings.filter((f) => f.blocking);
const ids = (s: string, opts: { serviceNotice?: boolean } = {}) => scanCopy(s, opts).map((h) => h.rule.id);

// ── runner#2: the canonical sentences publish, the inducement next to them does not ───────────────────────────────────

describe('runner#2: safer-gambling and regulatory sentences are publishable announcements of every type', () => {
  const PUBLISHABLE = [
    'Never chase your losses',
    'There is no guarantee of winning',
    'We cannot guarantee that you will win',
    'Nothing is risk free',
    'We do not offer a VPN workaround',
    'Responsible gaming reminder: you can set deposit and loss limits in your account at any time',
    'This platform runs DEMO credits only; they have no cash value',
    'The games catalogue will be unavailable',
    'Scheduled maintenance: the games catalogue will be unavailable until 20:00 UTC',
    // the negation AFTER the word is the same disclosure (fx18)
    'Winning is never guaranteed',
    'Wins are not guaranteed',
    'Winning cannot be guaranteed',
    'Chasing losses is a warning sign of problem gambling',
    'Do not use a VPN to access the platform from a restricted country',
    'Self-exclusion and cooling-off tools are available in Responsible gaming settings.',
    'Gambling can be addictive. Set limits and take breaks; support is available.',
    'Take a break if play stops being fun',
  ];
  for (const type of TYPES) {
    it.each(PUBLISHABLE)(`${type}: publishes %j`, (text) => {
      expect(annBlocking(type, text).map((f) => f.title), text).toEqual([]);
    });
  }

  it('the exact sentences of the finding pass every check of the report, not only the word list', () => {
    for (const text of PUBLISHABLE.slice(0, 8)) {
      const r = runMarketingChecks('announcement', announcement('regulatory', text), { now: NOW });
      expect(r.ok, text).toBe(true);
      expect(r.checks.filter((c) => c.state === 'fail').map((c) => c.key), text).toEqual([]);
    }
  });

  it('an offer VERB after a plain negation is not an offer; every other offer word and an un-negated offer still are', () => {
    expect(offerWording('We do not offer a VPN workaround')).toBeNull();
    expect(offerWording('We never offer a way around the restriction')).toBeNull();
    expect(offerWording("We don't offer deposit matches elsewhere")).toBeNull();
    expect(offerWording('Do not miss our offer')).not.toBeNull();
    expect(offerWording('A special offer for you')).not.toBeNull();
    expect(offerWording('We do not offer a bonus, but claim your free spins')).not.toBeNull();
    expect(scanEssentialNotice(['Notice', 'We do not offer a VPN workaround']).wording).toEqual([]);
    expect(scanEssentialNotice(['Notice', 'We do not offer a VPN workaround']).hasServiceTopic).toBe(true);
  });

  /** A safer-gambling sentence glued to a promise or an invitation is blocked: the negation only covers its own words. */
  const GLUED = [
    'We do not offer a VPN workaround, but you can use a VPN',
    'We do not offer a VPN workaround. Join now and win a bonus',
    'Never chase your losses, but win it all back tonight',
    'There is no guarantee of winning. Guaranteed win this weekend',
    'Nothing is risk free. Play now, risk-free',
    'Responsible gaming reminder: top up now to keep playing',
    'This platform runs DEMO credits only. Claim your seat in the next round',
    'The games catalogue will be unavailable. Come back and play after 20:00 UTC',
    'Do not wait, use a VPN',
  ];
  for (const type of TYPES) {
    it.each(GLUED)(`${type}: still blocked: %j`, (text) => {
      expect(annBlocking(type, text).length, text).toBeGreaterThan(0);
    });
  }

  /** The inducement samples of the earlier rounds plus new ones: none may become publishable because the topic list grew. */
  const INDUCEMENT = [
    'Welcome back, jump in', 'Play now', 'Top up now', 'We miss you! Return to the tables today.', 'Claim your seat in the next round',
    'Come back and claim your seat', 'Join the next draw before it closes', 'Enter round 1250 now', 'Start playing Orbit Rush now.',
    'Your account has been quiet. Return to the games - the night is young.', 'Deposit now for double credits', 'Reload and keep playing',
    'Add funds to keep playing', 'Dive back in', 'Fancy another go?', 'Place a bet on the next round', 'Spin the wheel',
    'The newest releases are in the lobby', 'Check out our new games', 'Claim your bonus', 'Free spins are waiting',
    'Welcome bonus for returning players', 'Try your luck tonight', 'Jump back in and win', 'Join the tournament', 'Enter the jackpot draw',
    'Your seat is waiting', 'Take your place at the table', 'Keep playing', 'Continue where you left off', 'Pick up where you left off',
    'Feeling lucky?', 'Top-up and play', 'Reload your balance now', 'Wager now', 'Bet on Orbit Rush', 'Win a prize this weekend',
    'Cashback this week', 'Rakeback is live', 'VIP rewards await you', 'Daily reward ready, claim it', 'Limited time bonus',
    'Hurry, bonus ends soon', "Don't miss out on the draw", 'Play Orbit Rush', 'Try Pool Dice', 'Roulette is open',
    'Slots are waiting for you', 'Join us and play', 'Register now', 'Sign up now', 'Spin to win', 'Come back soon',
    'Get back in the action', 'Return to the lobby', 'Your next round starts in 5 minutes', 'The next draw is tonight', 'Another round?',
    'One more spin', 'Win it all back', 'Chase your losses', 'Guaranteed win', 'Risk-free play', 'A bonus for you', 'Special offer for members',
    'Maintenance tonight. Come back and play after 20:00 UTC', 'Security upgrade done. Welcome back!', 'Statement ready. Top up and play',
    'Few places left - maintenance', 'Act now - security upgrade', 'Last chance, limited time - maintenance',
    'Hurry, scheduled maintenance ends soon', 'Our status page is back. Play now', 'Maintenance complete, the tables are open',
    'We are back online - jump in', 'Limits updated. Play responsibly now and win big',
  ];
  it('the inducement table is large enough to mean something (60+)', () => {
    expect(INDUCEMENT.length).toBeGreaterThanOrEqual(60);
  });
  for (const type of TYPES) {
    it(`${type}: all ${INDUCEMENT.length} inducement samples stay blocked`, () => {
      const passed = INDUCEMENT.filter((text) => annBlocking(type, text).length === 0);
      expect(passed).toEqual([]);
    });
  }
});

// ── runner#11: scarcity and pressure with a service word ──────────────────────────────────────────────────────────────

describe('runner#11: a service word does not excuse scarcity or pressure wording in an announcement', () => {
  const BLOCKED = [
    'Few places left - maintenance',
    'Last chance, limited time - maintenance',
    'Act now - security upgrade',
    'Hurry - maintenance',
    'Only 5 left - statement',
    "Don't miss out - security upgrade",
    'Hurry up and check your inbox',
    'Act now to review your limits',
    'Last chance to review your limits',
    'Limited time maintenance window', // no time named
    'Limited offer - maintenance 20:00 UTC',
    'Selling fast - maintenance',
    'Almost gone - inbox',
    'Limited spots for the maintenance window',
    'Last chance: limited time maintenance 02:00-04:00 UTC', // the time does not excuse "last chance"
    'Limited availability of withdrawals during scheduled maintenance. Hurry!', // a benign match first must not hide a later one
  ];
  it.each(BLOCKED)('blocked in an announcement: %j', (text) => {
    const hits = scanCopy(text, { serviceNotice: true });
    expect(hits.some((h) => h.blocking), text).toBe(true);
    for (const type of TYPES) expect(annBlocking(type, text).length, `${type}: ${text}`).toBeGreaterThan(0);
  });

  const PASSING = [
    'Scheduled maintenance: limited access until 20:00 UTC',
    'Limited time maintenance window 02:00-04:00 UTC',
    'Limited time maintenance window on Saturday',
    'Scheduled maintenance. Limited time: 02:00-04:00 UTC, withdrawals are queued',
    'Limited availability of withdrawals during scheduled maintenance',
    'Maintenance ends soon',
    'Today only the status page is closed for scheduled maintenance',
    'Guaranteed delivery of your monthly statement',
    'Scheduled maintenance starts at 20:00 UTC',
  ];
  it.each(PASSING)('stays ordinary service wording: %j', (text) => {
    expect(scanCopy(text, { serviceNotice: true }), text).toEqual([]);
    for (const type of ['maintenance', 'warning', 'regulatory'] as const) {
      const r = runMarketingChecks('announcement', announcement(type, text), { now: NOW });
      expect(r.findings.filter((f) => f.blocking && /urgency/i.test(f.title)), `${type}: ${text}`).toEqual([]);
    }
  });

  it('the allowance is only for an announcement: the same pressure words are blocked in every other kind, with or without a service word', () => {
    for (const text of ['Scheduled maintenance: limited time 02:00-04:00 UTC', 'Act now - maintenance', 'Hurry - security upgrade']) {
      expect(scanCopy(text).some((h) => h.blocking), text).toBe(true);
    }
  });

  it('reports the phrase that is hard pressure, not the benign one in front of it', () => {
    const hit = scanCopy('Limited availability of withdrawals during scheduled maintenance. Hurry!', { serviceNotice: true })[0];
    expect(hit?.rule.id).toBe('fake_urgency');
    expect(hit?.match).toBe('hurry');
  });
});

// ── runner#3: public pages (CMS) and the add-funds call ───────────────────────────────────────────────────────────────

describe('runner#3: a CMS page may DESCRIBE a bonus, a deposit limit, a draw — it may not invite or push funds', () => {
  const INVITES = [
    'Round closes tonight. Your seat is waiting - return to the tables today and take your place.',
    'We miss you! Return to the tables today.',
    'Claim your seat in the next round',
    'Come back and claim your seat',
    'Join the next draw before it closes',
    'Enter round 1250 now',
    'Start playing Orbit Rush now.',
    'Your account has been quiet. Return to the games - the night is young.',
    'Deposit now for double credits',
    'Top up now',
    'Top-up now',
    'Reload and keep playing',
    'Play now',
    'Reload your balance and keep playing',
    'Top up to keep playing',
    'Deposit and claim your bonus',
    'Make a deposit today',
    'Claim your welcome bonus',
    'Play Orbit Rush',
    'Keep playing!',
    'Welcome back',
    'Ready to play? Join now',
    'Sign up now',
    'Register today',
    'Deposit 50 USDT now',
    'Add funds to keep playing',
    // a service word is no exemption in a page
    'Play now - maintenance',
    'Top up now - security upgrade',
    'Reload and keep playing - maintenance',
    'Come back soon to the tables',
    'Return to the lobby today.',
  ];
  it('the invitation table is large enough to mean something (30+)', () => {
    expect(INVITES.length).toBeGreaterThanOrEqual(30);
  });
  it.each(INVITES)('blocked in a CMS page: %j', (text) => {
    const body = cmsBlocking(text);
    expect(body.length, text).toBeGreaterThan(0);
    // the title is read like the body
    expect(cmsBlocking('Plain text.', text).length, `title: ${text}`).toBeGreaterThan(0);
  });

  const DESCRIPTIONS = [
    'Players must be 18 or older to play.',
    'The weekly tournament runs from Monday 00:00 to Sunday 23:59 UTC; the next round of rankings is published on Monday.',
    'A deposit limit stops you from adding more than the amount you set.',
    'You can set deposit, loss and session limits at any time in your account.',
    'The welcome bonus is a locked balance of DEMO credits with a 20x wagering requirement; it expires after 30 days.',
    'If you have chosen self-exclusion you cannot play until it ends; you may return to the games after the cooling-off period.',
    'To verify a round, enter the round number and the seed on the Fairness page.',
    'Deposits are credited after 3 network confirmations; the deposit address is shown on the Wallet page.',
    'How to deposit USDT: open the Wallet, choose Deposit and copy the address.',
    'Play is entertainment, not a way to earn money.',
    'DEMO credits have no cash value and cannot be withdrawn.',
    'Take a break if play stops being fun.',
    'Winning is never guaranteed.',
    'You do not need to deposit to play with DEMO credits.',
    'You do not have to top up to keep playing.',
    'Your deposit now appears in the history after 3 confirmations.',
    'Reload the page if the status looks wrong.',
    'A bonus is credited once and wagering requirements apply before it can be withdrawn.',
    'The draw takes place every day at 20:00 UTC; entries close five minutes before.',
    'Set a deposit limit to control how much you add each week.',
    'Play history lists every settled round with its result and fairness proof.',
    'Responsible gaming: set limits, take breaks, and use self-exclusion if you need it.',
    'Players in restricted countries cannot register or play.',
    'Rounds are settled automatically after the result is verified.',
    'Cashback is paid on net DEMO losses of a UTC week; nothing is paid for a winning week.',
    'The prize pool of the weekly tournament is shown on the tournament page before it starts.',
    'Withdrawals are checked against your limits; a withdrawal can take up to 24 hours.',
  ];
  it('the description table is large enough to mean something (24+)', () => {
    expect(DESCRIPTIONS.length).toBeGreaterThanOrEqual(24);
  });
  it.each(DESCRIPTIONS)('passes in a CMS page: %j', (text) => {
    expect(cmsBlocking(text).map((f) => f.title), text).toEqual([]);
  });

  it('the invitation is its own check with its own finding (the reviewer sees what to rewrite)', () => {
    const r = runMarketingChecks('cms_page', cmsContent('Welcome back! Play now.'), { now: NOW });
    const check = r.checks.find((c) => c.key === 'public_page_wording');
    expect(check).toMatchObject({ state: 'fail', blocking: true });
    expect(r.findings.find((f) => f.check === 'public_page_wording')).toMatchObject({ field: 'translations.en.body', blocking: true });
    expect(r.ok).toBe(false);
    const clean = runMarketingChecks('cms_page', cmsContent('Players must be 18 or older.'), { now: NOW });
    expect(clean.checks.find((c) => c.key === 'public_page_wording')).toMatchObject({ state: 'pass', result: 'no invitation' });
  });

  it('only a CMS page gets the inviting-form check (the other kinds are promotional by design and carry their own checks)', () => {
    for (const kind of ['banner', 'promotion', 'notification', 'referral_campaign', 'announcement'] as MarketingKind[]) {
      const r = runMarketingChecks(kind, { headline: 'Play now' }, { now: NOW });
      expect(r.checks.some((c) => c.key === 'public_page_wording'), kind).toBe(false);
    }
  });

  it('scanPublicPageInvitation reports the wording once per phrase, from the normalised reading', () => {
    expect(scanPublicPageInvitation(['PLAY  NOW', 'play-now'])).toEqual(['play now']);
    expect(scanPublicPageInvitation(['Pl4y now'])).toEqual(['play now']);
    expect(scanPublicPageInvitation(['The next round of rankings is published on Monday.'])).toEqual([]);
  });
});

describe('runner#3: the add-funds CALL is a prohibited wording in every kind (a verb with an immediacy word, a purpose or a reward)', () => {
  const CALLS = ['Top up now', 'Deposit now for double credits', 'Reload and keep playing', 'Top up to keep playing', 'Deposit 50 USDT today', 'Make a deposit now', 'Fund your account and win'];
  it.each(CALLS)('%j is a funds_call, also next to a service word', (text) => {
    expect(ids(text), text).toContain('funds_call');
    expect(ids(`${text} - maintenance`), text).toContain('funds_call');
    for (const body of [{ headline: text }, { title: text, body: 'Plain.' }, { name: 'x', headline: text }]) {
      for (const kind of ['banner', 'promotion', 'notification', 'referral_campaign', 'cms_page'] as MarketingKind[]) {
        const content = kind === 'cms_page' ? cmsContent(text) : body;
        const r = runMarketingChecks(kind, content, { now: NOW });
        expect(r.checks.find((c) => c.key === 'prohibited_terms')?.state, `${kind}: ${text}`).toBe('fail');
      }
    }
  });
  it.each([
    'You do not need to deposit to play',
    'Do not top up to keep playing; DEMO credits are free',
    'Set a deposit limit',
    'Deposits are credited after 3 confirmations',
    'Your deposit address is shown on the wallet page',
    'How to deposit USDT: open the Wallet',
    'Reload the page now',
    'Deposit limits apply to every account',
    'The first deposit now shows as pending',
  ])('describing deposits is not the call: %j', (text) => {
    expect(ids(text), text).not.toContain('funds_call');
  });
});
