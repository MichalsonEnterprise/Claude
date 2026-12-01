import { describe, expect, it } from 'vitest';

import {
  ANNOUNCEMENT_LINK_PATHS,
  isAnnouncementLinkAllowed,
  linkPathname,
  normalizeCopy,
  normalizedVariants,
  offerWording,
  programmeKeyTerms,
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

  it('says who receives it: info = opted-in only, essential types = every active account', () => {
    expect(run(notice({ type: 'info' })).checks.find((c) => c.key === 'service_audience')).toMatchObject({ policy: true, result: 'opted-in players only' });
    for (const type of ['maintenance', 'warning', 'regulatory']) {
      expect(run(notice({ type })).checks.find((c) => c.key === 'service_audience')).toMatchObject({ result: 'every active account' });
    }
  });
});
