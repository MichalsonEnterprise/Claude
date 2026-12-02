import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ANNOUNCEMENT_LINK_PATHS,
  announcementContentSchema,
  cmsPageContentSchema,
  internalPathSchema,
  isAnnouncementLinkAllowed,
  isReservedCmsPath,
  linkPathname,
  normalizeCopy,
  normalizedVariants,
  offerWording,
  programmeKeyTerms,
  resolveLinkPath,
  runMarketingChecks,
  scanCopy,
} from '../src';

/**
 * Verify wave 3, truth#4 / security#1: the prohibited-copy check ran ASCII-only literal regexes on the raw string. These tables
 * are the proof that every bypass the verifier listed is now blocked, that ordinary copy stays clean, and that the same
 * scanner serves the web form and the API (both call runMarketingChecks → scanCopy).
 */
const ids = (s: string, opts: { realEnd?: boolean } = {}) => scanCopy(s, opts).map((h) => h.rule.id);
const blocked = (s: string) => scanCopy(s).some((h) => h.blocking);

describe('normalisation', () => {
  it('folds spaces, dashes, hidden characters, full-width and look-alike letters to the same reading', () => {
    const all = [
      'Risk-free',
      'Risk  free',
      'Risk\u00a0free', // no-break space
      'Risk\u2011free', // non-breaking hyphen
      'Risk\u2014free', // em dash
      'Risk\u200b-free', // zero-width space
      'Ri\u00adsk free', // soft hyphen
      'R\u0456sk-free', // Cyrillic і
      '\uff52\uff49\uff53\uff4b\uff0d\uff46\uff52\uff45\uff45', // full-width
      'RISK\tFREE',
      'risk_free',
      'risk.free',
      'risk/free',
      'r i s k   f r e e',
      '\u24e1\u24d8\u24e2\u24da free', // circled letters
    ];
    for (const s of all) expect(normalizeCopy(s).replace(' ', ''), JSON.stringify(s)).toBe('riskfree');
  });

  it('reads leetspeak inside words but leaves numbers alone', () => {
    expect(normalizedVariants('r1sk-fr33')).toContain('risk free');
    expect(normalizedVariants('100% of 10 players')).toEqual(['100% of 10 players']);
    expect(normalizedVariants('4 free spins')).toEqual(['4 free spins']);
  });

  it('is idempotent and never returns an empty variant', () => {
    for (const s of ['Risk-free', '  ', '​​', 'plain text', '10%']) {
      for (const v of normalizedVariants(s)) {
        expect(v.length).toBeGreaterThan(0);
        expect(normalizeCopy(v)).toBe(v);
      }
    }
  });
});

describe('every bypass of the verification report is blocked (40+ variants)', () => {
  const RISK_FREE = [
    'Risk-free', 'Risk free', 'Riskfree', 'Risk  free', 'Risk free', 'Risk‑free', 'Risk—free', 'Risk​-free',
    'Rіsk-free', 'ｒｉｓｋ－ｆｒｅｅ', 'r1sk-free', 'r1sk fr33', 'RISK-FREE', 'R.I.S.K free',
    'Zero-risk spins', 'No risk, all reward', 'no-risk play', 'norisk', 'Play without risk', 'nil risk', 'Risk-less fun', 'riskless',
    'Free of risk', '0 risk',
  ];
  it.each(RISK_FREE)('risk claim: %j', (s) => {
    expect(ids(s), s).toContain('risk_free');
  });

  const GUARANTEES = [
    'Guaranteed', 'guarantee', 'You can not lose', 'You cannot lose', "You can't lose", 'You can’t lose', 'cant lose', 'There is no way to lose',
    'A win is certain', 'certain win', 'always winning', 'Always win', 'sure thing', 'sure win', 'a safe bet', '100% win', '100 % wins',
    'win every time', 'never lose', 'impossible to lose',
  ];
  it.each(GUARANTEES)('guarantee: %j', (s) => {
    expect(ids(s), s).toContain('guaranteed_win');
  });

  const LOSS_CHASING = [
    'Win back your losses today', 'Make up for yesterday’s losses', "Make up for yesterday's losses", 'Down on your luck? Top up and play on',
    'Your luck is about to change - deposit now', 'Lost a round? Reload and try again', 'Recover your losses', 'recoup it', 'chase your losses',
    'win it back', 'Get your money back', 'After a loss, try again', 'one more spin', 'Turn it around', 'you’re due a win', 'near-miss',
    'Win your losses back with the cashback.', 'Turn your bad luck around this weekend.',
  ];
  it.each(LOSS_CHASING)('loss chasing: %j', (s) => {
    expect(ids(s), s).toContain('loss_chasing');
  });

  const URGENCY = [
    'Limited time only - ends tonight', 'Act now before it is gone', 'Ends soon!', 'Today only', 'Last chance', 'Hurry', 'While it lasts',
    'Final hours', 'Only 3 left', 'Only a few spots left', 'Don’t miss out', 'Countdown restarts every 2 h',
  ];
  it.each(URGENCY)('urgency: %j', (s) => {
    expect(blocked(s), s).toBe(true);
    expect(ids(s).some((i) => i.includes('urgency') || i === 'time_pressure'), s).toBe(true);
  });

  const GEO = ['Use a mirror site to get in', 'Use a VPN', 'proxy access', 'bypass the block', 'unblock yourself', 'hide your location'];
  it.each(GEO)('geo bypass: %j', (s) => {
    expect(ids(s), s).toContain('geo_bypass');
  });

  const MONEY = ['Easy money', 'free money', 'Double your balance', 'triple your stake', 'passive income'];
  it.each(MONEY)('money claim: %j', (s) => {
    expect(ids(s), s).toContain('money_claim');
  });

  it('the variant table is large enough to mean something', () => {
    const n = RISK_FREE.length + GUARANTEES.length + LOSS_CHASING.length + URGENCY.length + GEO.length + MONEY.length;
    expect(n).toBeGreaterThanOrEqual(40);
  });
});

describe('ordinary copy stays clean', () => {
  const CLEAN = [
    'Risk assessment',
    'Understand the risks before you play',
    'Play for entertainment with DEMO credits. 18+ · Terms apply.',
    '10% of your net DEMO losses of the week come back as DEMO credits.',
    'Weekly cashback',
    'Entries for round #1248 close at 18:00 UTC.',
    'Set a deposit limit in Responsible gaming.',
    'If you have lost track of time, take a break. Set a deposit limit.',
    'Scheduled maintenance · 30 min',
    'On Tue 1 Dec from 02:00 to 02:30 UTC deposits and withdrawals are queued. Balances are safe.',
    'Top 10 players of the week',
    'Win a share of the weekly prize pool: 1 point per 1.00 DEMO credit wagered.',
    'Casino risk disclosure',
    'Know your limits',
    'No wagering requirement on daily rewards.',
    'Wagering 30× on the opening bonus',
  ];
  it.each(CLEAN)('%j', (s) => {
    expect(scanCopy(s), s).toEqual([]);
  });
});

describe('time-pressure wording needs a real end time', () => {
  it('"ends tonight" is blocking without an end time and only a warning with one', () => {
    expect(scanCopy('Ends tonight')[0]).toMatchObject({ blocking: true });
    expect(scanCopy('Ends tonight', { realEnd: true })[0]).toMatchObject({ blocking: false });
    // pressure that is NOT about the end time stays blocking whatever the schedule says
    expect(scanCopy('Hurry up', { realEnd: true })[0]).toMatchObject({ blocking: true });
    expect(scanCopy('Last chance', { realEnd: true })[0]).toMatchObject({ blocking: true });
  });
});

describe('the report built from it (the web form and the API both run this)', () => {
  const NOW = new Date('2026-11-27T12:00:00Z');
  const promo = (over: Record<string, unknown>) => ({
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
  const run = (kind: 'promotion' | 'announcement' | 'banner' | 'notification', c: Record<string, unknown>) => runMarketingChecks(kind, c, { now: NOW });

  it('a normalised bypass is a blocking finding on every text field and on the CTA label and the link', () => {
    for (const over of [
      { headline: 'Risk free Black Friday' },
      { body: 'There is no way to lose' },
      { ctaLabel: 'Win back your losses' },
      { ctaHref: '/promotions/risk-free-spins' },
    ]) {
      const r = run('promotion', promo(over));
      expect(r.ok, JSON.stringify(over)).toBe(false);
      expect(r.checks.find((c) => c.key === 'prohibited_terms')?.state).toBe('fail');
    }
  });

  it('a clean promotion says "no match" (advisory), never "none found" or "verified"', () => {
    const r = run('promotion', promo({}));
    expect(r.ok).toBe(true);
    const check = r.checks.find((c) => c.key === 'prohibited_terms')!;
    expect(check.result).toBe('no match');
    expect(check.label).toMatch(/advisory/i);
    expect(check.detail).toMatch(/checklist/i);
  });

  it('copy urgency is reported as "urgency wording"; "looping timer" only when a countdown is set', () => {
    const noCountdown = run('promotion', promo({ body: 'Hurry, last chance. The timer restarts every 2 h.' }));
    expect(noCountdown.checks.find((c) => c.key === 'countdown')?.result).toBe('urgency wording');
    const withCountdown = run('promotion', promo({ body: 'The timer restarts every 2 h.', countdown: 'schedule', schedule: { startsAt: null, endsAt: '2026-12-31T23:59:59Z' } }));
    expect(withCountdown.checks.find((c) => c.key === 'countdown')?.result).toBe('looping timer');
    const clean = run('promotion', promo({}));
    expect(clean.checks.find((c) => c.key === 'countdown')?.result).toBe('no countdown');
  });

  it('"ends tonight" with a real end time is only a warning; without one it blocks', () => {
    const without = run('promotion', promo({ body: 'Ends tonight.' }));
    expect(without.ok).toBe(false);
    const withEnd = run('promotion', promo({ body: 'Ends tonight.', schedule: { startsAt: null, endsAt: '2026-12-31T23:59:59Z' } }));
    expect(withEnd.ok).toBe(true);
    expect(withEnd.warnings).toBe(1);
    expect(withEnd.checks.find((c) => c.key === 'prohibited_terms')?.state).toBe('warn');
  });

  it('the consent and audience rows are policies, not verified checks', () => {
    const n = run('notification', {
      name: 'Round reminder',
      category: 'marketing',
      title: 'Round {round} closes at {close_time}',
      body: 'Entries close at {close_time}. 18+ · Terms apply.',
      ctaLabel: null,
      ctaHref: null,
      audience: 'opted_in_members',
      sendAt: null,
      showAgeBadge: true,
      showTermsLink: true,
      termsHref: '/promotions/terms',
    });
    for (const key of ['consent', 'audience']) {
      const c = n.checks.find((x) => x.key === key)!;
      expect(c.policy, key).toBe(true);
      expect(c.result, key).toMatch(/policy/i);
      expect(c.blocking, key).toBe(false);
    }
    expect(n.checks.find((c) => c.key === 'consent')?.detail).toMatch(/switch Promotions off any time in Account > Notifications/);
    expect(n.checks.find((c) => c.key === 'consent')?.detail).not.toMatch(/unsubscribe/i);
  });

  it('a retired loyalty-tier segment blocks approval', () => {
    const r = run('promotion', promo({ audience: 'vip_members' }));
    expect(r.ok).toBe(false);
    expect(r.findings.some((f) => f.title === 'Audience segment not available')).toBe(true);
  });
});

describe('service notices (announcements): links and wording', () => {
  const NOW = new Date('2026-11-27T12:00:00Z');
  const notice = (over: Record<string, unknown>) => ({
    type: 'maintenance',
    title: 'Scheduled maintenance',
    message: 'On Tue 1 Dec from 02:00 to 02:30 UTC deposits and withdrawals are queued. Balances are safe.',
    statusHref: '/status',
    schedule: { startsAt: null, endsAt: null },
    channels: { siteBanner: true, inApp: true },
    ...over,
  });
  const run = (c: Record<string, unknown>) => runMarketingChecks('announcement', c, { now: NOW });

  it('only informational paths are allowed as the link', () => {
    for (const ok of ['/status', '/maintenance', '/legal/terms', '/legal/privacy', '/responsible-gaming', '/responsible-gaming/deposit-limits', '/support', '/security', '/account/notifications', '/status?from=notice', '/status/', '/STATUS']) {
      expect(isAnnouncementLinkAllowed(ok), ok).toBe(true);
    }
    for (const bad of ['/games', '/games/orbit-rush', '/pool', '/pool/rounds/12', '/wallet/deposit', '/wallet', '/promotions', '/promotions/welcome', '/deposit', '/', '/legal', '/legal/', '/statuses', '/status-and-deals', '/account', '/account/referrals']) {
      expect(isAnnouncementLinkAllowed(bad), bad).toBe(false);
    }
    expect(ANNOUNCEMENT_LINK_PATHS).toContain('/status');
    expect(linkPathname('/status/?a=1#x')).toBe('/status');
  });

  it('the verifier’s three examples no longer pass with 0 findings', () => {
    const cases = [
      { title: 'A new table is open for you', message: 'Orbit Rush has a fresh round starting. Jump in and play now.', statusHref: '/games/orbit-rush' },
      { title: 'Balance low?', message: 'Top up and play.', statusHref: '/deposit' },
      { title: 'A gift for you', message: 'Something new is waiting.', statusHref: '/promotions' },
    ];
    for (const c of cases) {
      const r = run(notice({ ...c, type: 'info' }));
      expect(r.ok, c.title).toBe(false);
      expect(r.blocking, c.title).toBeGreaterThan(0);
    }
  });

  it('a link to a game is refused even when the copy is plain; a plain notice with an allowed link passes', () => {
    const bad = run(notice({ statusHref: '/games' }));
    expect(bad.ok).toBe(false);
    expect(bad.findings.map((f) => f.title)).toContain('Link not allowed in a service notice');
    expect(run(notice({})).ok).toBe(true);
    expect(run(notice({ statusHref: null })).ok).toBe(true);
  });

  it('offer wording is found through look-alike tricks too', () => {
    for (const s of ['B0nus for you', 'Bo​nus', 'Claim now', 'Depоsit now', 'Top-up and play', 'Jump  in']) {
      expect(offerWording(s), s).not.toBeNull();
    }
    expect(offerWording('Deposits and withdrawals are queued for up to 30 minutes.')).toBeNull();
  });

  it('says exactly who receives each type (verify3 security#0): regulatory = every active account, maintenance / warning = active players, info = opted-in only', () => {
    const audience = (type: string) => run(notice({ type })).checks.find((c) => c.key === 'service_audience');
    expect(audience('info')).toMatchObject({ policy: true, result: 'opted-in players only' });
    expect(audience('regulatory')).toMatchObject({ result: 'every active account' });
    for (const type of ['maintenance', 'warning']) {
      expect(audience(type)).toMatchObject({ result: 'active players (not excluded, cooling off or suspended)' });
      expect(audience(type)?.detail).toContain('Self-excluded and cooling-off players never receive it');
    }
    expect(audience('regulatory')?.detail).toContain('self-excluded and cooling-off players included');
  });
});

// ── verify wave 3 pass 2 (fx12): link resolution, ordinary copy, the blocking meaning, reserved CMS paths ─────────────────

describe('security#1: an announcement link is judged on its RESOLVED path (35+ spellings of the same walk-around)', () => {
  /** Each of these STARTS with an allowed folder, or looks harmless, but lands on a game, the pool, a promotion or the wallet. */
  const WALKS = [
    '/legal/../games/pool-dice',
    '/legal/%2e%2e/pool',
    '/responsible-gaming/../promotions',
    '/legal/../wallet/deposit',
    '/legal/%2E%2E/pool', // upper-case escapes
    '/legal/%2e%2E/pool', // mixed case
    '/legal/.%2e/pool',
    '/legal/%2e./pool',
    '/legal/%252e%252e/pool', // double encoding
    '/legal/%25252e%25252e/pool', // triple encoding
    '/legal/..%2fgames', // encoded slash
    '/legal/..%2Fgames',
    '/legal/..%5cgames', // encoded backslash
    '/legal/..\\games', // raw backslash
    '/legal%2F..%2Fgames',
    '/legal/./../games',
    '/legal/./terms', // a dot segment, even a harmless one
    '/legal/terms/..',
    '/legal/terms/../..',
    '/legal/terms/.',
    '/legal/terms/%2e',
    '/legal/terms/...', // a segment made only of dots
    '/legal/..../games',
    '/legal/..;/games', // path parameter
    '/legal/%00/../games', // NUL
    '/legal/terms%00',
    '/legal/\t../games', // tab
    '/legal/..\n/games', // newline
    '/legal/​../games', // zero-width space
    '/legal/．．/games', // full-width full stop U+FF0E
    '/legal/․․/games', // one dot leader U+2024
    '/legal/%EF%BC%8E%EF%BC%8E/games', // U+FF0E, percent-encoded
    '/legal/%E2%80%A4%E2%80%A4/games', // U+2024, percent-encoded
    '/legal//terms', // empty segment
    '//evil.example/legal/terms', // protocol-relative
    'https://example.com/legal/terms', // scheme
    'javascript:alert(1)',
    '/legal/%', // malformed escape
    '/legal/%zz',
    '/legal/%u002e%u002e/games', // IIS-style escape
    '/legal/.. /games', // space
    '/legal/..%20/games', // encoded space
    '/responsible-gaming/%2e%2e/%2e%2e/games',
    '/LEGAL/../GAMES', // upper case
    '/legal/terms.', // trailing dot
    'legal/terms', // not rooted
  ];

  it('the table is large enough to mean something', () => {
    expect(WALKS.length).toBeGreaterThanOrEqual(35);
  });

  it.each(WALKS)('refused by isAnnouncementLinkAllowed: %j', (href) => {
    expect(isAnnouncementLinkAllowed(href), href).toBe(false);
  });

  it.each(WALKS)('refused by the announcement schema and the same-site path schema: %j', (href) => {
    expect(internalPathSchema.safeParse(href).success, `path schema ${href}`).toBe(false);
    expect(
      announcementContentSchema.safeParse({
        type: 'warning',
        title: 'Notice',
        message: 'A short plain message.',
        statusHref: href,
        schedule: { startsAt: null, endsAt: null },
        channels: { siteBanner: true, inApp: true },
      }).success,
      `announcement ${href}`,
    ).toBe(false);
  });

  it('the happy paths still pass, and a normal escape resolves to the page it names', () => {
    for (const ok of [
      '/status',
      '/status/',
      '/STATUS',
      '/status?from=notice',
      '/support#contact',
      '/legal/terms',
      '/legal/privacy',
      '/legal/terms.html',
      '/legal/%74erms', // %74 = t
      '/responsible-gaming',
      '/responsible-gaming/deposit-limits',
      '/responsible-gaming/self-exclusion?x=1',
      '/account/notifications',
      '/maintenance',
    ]) {
      expect(isAnnouncementLinkAllowed(ok), ok).toBe(true);
      expect(internalPathSchema.safeParse(ok).success, ok).toBe(true);
    }
    expect(resolveLinkPath('/legal/%74erms/')).toBe('/legal/terms');
    expect(resolveLinkPath('/STATUS?x=1#y')).toBe('/status');
    expect(resolveLinkPath('/')).toBe('/');
  });

  it('the offer-wording scan reads the resolved path: a link that resolves to an offer page is a finding', () => {
    const notice = (statusHref: string) => ({
      type: 'warning',
      title: 'Scheduled maintenance',
      message: 'Deposits are queued for 30 minutes. Balances are safe.',
      statusHref,
      schedule: { startsAt: null, endsAt: null },
      channels: { siteBanner: true, inApp: true },
    });
    const run = (href: string) => runMarketingChecks('announcement', notice(href), { now: new Date('2026-11-27T12:00:00Z') });
    expect(run('/legal/terms').ok).toBe(true);
    // a stored value that bypassed the schema (old content) is still caught by the report
    for (const href of ['/legal/../games/pool-dice', '/legal/%2e%2e/pool', '/responsible-gaming/../promotions', '/legal/../wallet/deposit']) {
      const r = run(href);
      expect(r.ok, href).toBe(false);
      expect(r.findings.map((f) => f.title), href).toContain('Link not allowed in a service notice');
    }
  });
});

describe('security#9 / truth#19 / runner#2: ordinary service and safer-gambling copy passes; real phrasings are caught', () => {
  const ORDINARY = [
    'After a loss, take a break',
    'Take a break after a loss and set a deposit limit',
    'After a loss, do not try again straight away',
    'Never lose sight of your limits',
    'Maintenance: connection lost to one node, please try again',
    'The proxy server for the status page was updated',
    'bypass the queue',
    "Dont wait for a reply",
    "Don't wait for a reply from support",
    'Loops in the release cycle',
    'Your weekly limit resets every Monday',
    'No risk assessment needed',
    'Reload the page if the status looks wrong',
    'If you have lost track of time, take a break. Set a deposit limit.',
  ];
  it.each(ORDINARY)('clean: %j', (s) => {
    expect(scanCopy(s), s).toEqual([]);
  });

  /** Ordinary service wording that only an ANNOUNCEMENT may use (verify3 truth#0): a service topic, no win / offer / play / funds wording. */
  const SERVICE_ONLY = [
    'A guaranteed 18+ age check applies',
    'Guaranteed delivery of your monthly statement',
    'Today only the lobby is closed for scheduled maintenance',
    // fx18 (verify4 runner#11): "limited time" is ordinary only inside a maintenance window that names a time; "hurry" and "act now" never are
    'Limited time maintenance window 02:00-04:00 UTC',
    'Limited time maintenance window on Saturday',
    'Scheduled maintenance: limited access until 20:00 UTC',
    'Scheduled maintenance starts at 20:00 UTC',
    'We updated our security settings',
    'Ends soon: scheduled maintenance window',
  ];
  it.each(SERVICE_ONLY)('clean as a service notice, blocked everywhere else: %j', (s) => {
    expect(scanCopy(s, { serviceNotice: true }), s).toEqual([]);
    if (!/^(?:Scheduled maintenance starts|Scheduled maintenance: limited access|We updated our security)/.test(s)) {
      // the SAME words in a banner, promotion, CMS page, notification or referral campaign are never exempt (no `serviceNotice` option)
      expect(scanCopy(s).length, s).toBeGreaterThan(0);
    }
  });

  it('"Ends soon" needs a SERVICE TOPIC even in a service notice; a promotion never gets the allowance', () => {
    expect(scanCopy('Ends soon: scheduled maintenance window', { serviceNotice: true })).toEqual([]);
    expect(scanCopy('Ends soon', { serviceNotice: true }).length).toBeGreaterThan(0); // no service topic (verify3 truth#0)
    expect(scanCopy('Ends soon')).not.toEqual([]); // the existing table: promotional copy
    expect(scanCopy('Ends soon, win a bonus', { serviceNotice: true }).length).toBeGreaterThan(0);
    expect(scanCopy('Hurry, claim your bonus during maintenance').some((h) => h.blocking)).toBe(true);
    expect(scanCopy('Guaranteed win during scheduled maintenance').some((h) => h.rule.id === 'guaranteed_win')).toBe(true);
  });

  const CAUGHT: [string, string][] = [
    ['Win it all back', 'loss_chasing'],
    ['win everything back tonight', 'loss_chasing'],
    ['Get it all back', 'loss_chasing'],
    ['Few places left', 'fake_urgency'],
    ['A few spots left', 'fake_urgency'],
    ['10 seats left', 'fake_urgency'],
    ['Out of credits? Top up and keep going', 'loss_chasing'],
    ['Down? Top up now', 'loss_chasing'],
    ['Feeling down - reload and play', 'loss_chasing'],
    ['Balance low? Reload now', 'loss_chasing'],
    ['Reload your balance and keep playing', 'loss_chasing'],
    ['After a loss, try again', 'loss_chasing'],
    ['Lost a round? Reload and try again', 'loss_chasing'],
    ['Use a proxy to get in from your country', 'geo_bypass'],
    ['Bypass the block with a workaround', 'geo_bypass'],
    ['bypass your limits', 'geo_bypass'],
    ['Never lose again', 'guaranteed_win'],
    ['You never lose with us', 'guaranteed_win'],
    ['No risk, big win', 'risk_free'],
    ['Zero risk', 'risk_free'],
    ["Don't wait — play now", 'fake_urgency'],
    ['The countdown restarts every 2 h', 'fake_urgency_loop'],
    ['This offer loops every day', 'fake_urgency_loop'],
  ];
  it.each(CAUGHT)('caught: %j → %s', (s, id) => {
    expect(ids(s), s).toContain(id);
  });

  it('a guaranteed / urgency word next to win, bonus, offer or deposit wording is never exempt', () => {
    for (const s of ['Guaranteed win during maintenance', 'Hurry: bonus ends soon, scheduled maintenance after', 'Act now to claim your reward, limits apply']) {
      expect(scanCopy(s).length, s).toBeGreaterThan(0);
    }
  });

  it('the offer scan (service notices) keeps real offers and lets ordinary words through', () => {
    for (const s of ['Claim now', 'Claim your bonus', 'Top-up and play', 'Reload your balance now']) expect(offerWording(s), s).not.toBeNull();
    for (const s of ['Reload the page if the status looks wrong', 'Claim your account back after the reset', 'Deposits and withdrawals are queued for up to 30 minutes.'])
      expect(offerWording(s), s).toBeNull();
  });
});

describe('runner#2: "blocking" blocks approval, not submission (the report says so)', () => {
  const NOW = new Date('2026-11-27T12:00:00Z');
  it('every report carries the meaning, and the prohibited-wording check repeats it', () => {
    const r = runMarketingChecks(
      'announcement',
      { type: 'info', title: 'Notice', message: 'Plain text.', statusHref: '/status', schedule: { startsAt: null, endsAt: null }, channels: { siteBanner: true, inApp: false } },
      { now: NOW },
    );
    expect(r.blockingMeaning).toBe('A blocking finding blocks approval, not submission: the item can be submitted for review, but cannot be approved while one is open.');
    expect(r.checks.find((c) => c.key === 'prohibited_terms')?.detail).toContain('blocks approval, not submission');
  });

  it('a service notice with "Ends soon" or "Limited time maintenance window 02:00-04:00 UTC" has no blocking finding', () => {
    for (const message of ['Ends soon: scheduled maintenance window', 'Limited time maintenance window 02:00-04:00 UTC', 'Today only the status page is closed for scheduled maintenance']) {
      const r = runMarketingChecks(
        'announcement',
        { type: 'maintenance', title: 'Maintenance', message, statusHref: '/status', schedule: { startsAt: null, endsAt: null }, channels: { siteBanner: true, inApp: true } },
        { now: NOW },
      );
      expect(r.blocking, message).toBe(0);
    }
  });
});

describe('security#12: reserved CMS paths', () => {
  const page = (path: string) => ({
    category: 'help' as const,
    path,
    linkedPromotionRef: null,
    translations: { en: { title: 'Title', body: 'Body text.' }, pt: null },
    showAgeBadge: true,
    showTermsLink: true,
    termsHref: '/legal/terms',
  });
  it('legal, responsible gaming and every path the player app owns are refused; free paths pass', () => {
    for (const bad of ['/legal', '/legal/terms', '/responsible-gaming', '/responsible-gaming/limits', '/games/orbit-rush', '/wallet/deposit', '/account/security', '/admin/x', '/promotions', '/promotions/welcome', '/promotions/rakeback', '/promotions/terms', '/status']) {
      expect(isReservedCmsPath(bad), bad).toBe(true);
      expect(cmsPageContentSchema.safeParse(page(bad)).success, bad).toBe(false);
    }
    for (const ok of ['/promotions/daily-rewards', '/help/limits', '/info/about-us', '/legalese', '/gamesmanship']) {
      expect(isReservedCmsPath(ok), ok).toBe(false);
    }
    expect(cmsPageContentSchema.safeParse(page('/promotions/daily-rewards')).success).toBe(true);
  });

  it('an old stored page on a reserved path is a blocking finding in the report', () => {
    const r = runMarketingChecks('cms_page', page('/legal/terms'), { now: new Date('2026-11-27T12:00:00Z') });
    expect(r.ok).toBe(false);
    expect(r.findings.map((f) => f.title)).toContain('Reserved page path');
  });

  it('every top-level route folder of the player app is reserved (a new route cannot be forgotten)', () => {
    const appDir = join(__dirname, '../../../apps/web/src/app/(app)');
    if (!existsSync(appDir)) return; // the package is tested on its own
    const owned = readdirSync(appDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('(') && !d.name.startsWith('['))
      .map((d) => `/${d.name}`);
    const missing = owned.filter((p) => p !== '/promotions' && !isReservedCmsPath(p));
    expect(missing).toEqual([]);
  });
});
