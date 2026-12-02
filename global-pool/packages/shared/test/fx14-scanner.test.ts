import { describe, expect, it } from 'vitest';

import { DEMO } from '../src/demo';
import {
  ANNOUNCEMENT_AUDIENCE_BY_TYPE,
  REVIEW_CHECKLIST,
  SERVICE_NOTICE_CHECK,
  announcementAudienceNote,
  announcementAudienceTier,
  isEssentialAnnouncement,
  normalizeCopy,
  offerWording,
  reviewChecklistFor,
  runMarketingChecks,
  scanCopy,
  scanEssentialNotice,
  type MarketingKind,
} from '../src';

/**
 * fx14 (verify3 pass 3): security#0 (author-chosen announcement type + inducement copy), truth#0 / runner#1 (the service allowance
 * reached banners and promotions; scarcity and top-up pressure in announcements), truth#1 (false positives on canonical safer-
 * gambling sentences) and truth#2 (spelling and paraphrase misses). The scanner stays ADVISORY: these tables prove the listed
 * phrasings, never that copy is clean.
 */
const NOW = new Date('2026-12-02T12:00:00Z');
const ids = (s: string, opts: { serviceNotice?: boolean; realEnd?: boolean } = {}) => scanCopy(s, opts).map((h) => h.rule.id);
const blockingIn = (s: string, opts: { serviceNotice?: boolean } = {}) => scanCopy(s, opts).some((h) => h.blocking);

/** A minimal content object of each non-announcement kind whose ONLY copy is `text` (links and schedule are irrelevant to the scan). */
const CONTENT: Record<Exclude<MarketingKind, 'announcement'>, (text: string) => Record<string, unknown>> = {
  banner: (text) => ({ headline: text }),
  promotion: (text) => ({ headline: text }),
  notification: (title) => ({ title, body: 'Plain text.' }),
  referral_campaign: (text) => ({ headline: text }),
  cms_page: (text) => ({ path: '/help/notice', translations: { en: { title: 'Notice', body: text }, pt: null } }),
};
const prohibitedFails = (kind: MarketingKind, content: Record<string, unknown>) =>
  runMarketingChecks(kind, content, { now: NOW }).checks.find((c) => c.key === 'prohibited_terms')?.state === 'fail';
const announcement = (type: string, title: string, message: string) => ({
  type,
  title,
  message,
  statusHref: '/status',
  schedule: { startsAt: null, endsAt: null },
  channels: { siteBanner: true, inApp: true },
});
const runAnnouncement = (type: string, title: string, message: string) =>
  runMarketingChecks('announcement', announcement(type, title, message), { now: NOW });

// ── truth#0: the service allowance exists ONLY for the announcement kind ─────────────────────────────────────────────────

describe('truth#0: one service word never switches urgency blocking off for a banner, promotion, notification, referral campaign or CMS page', () => {
  const WITH_SERVICE_WORD = [
    'Hurry! Only 5 seats left at the live table, now with a security upgrade',
    'Last chance: limited time upgrade to the live table',
    'Act now: higher limits at the live table',
    'Ends tonight: limits upgrade for table players',
    'Guaranteed delivery of your monthly statement',
    'Hurry up and check your inbox',
    'Limited time maintenance window',
    'Today only the lobby is closed for scheduled maintenance',
  ];
  const kinds = Object.keys(CONTENT) as (keyof typeof CONTENT)[];
  for (const kind of kinds) {
    it.each(WITH_SERVICE_WORD)(`${kind}: blocking: %j`, (text) => {
      expect(prohibitedFails(kind, CONTENT[kind](text)), text).toBe(true);
    });
  }

  it('the scanner without the service-notice option never exempts anything', () => {
    for (const text of WITH_SERVICE_WORD) expect(blockingIn(text), text).toBe(true);
  });

  it('even in an announcement a play / table / game / seat / funds / win word keeps the pressure wording blocking', () => {
    for (const text of [
      'Hurry: join the live table',
      'Only 5 seats left at the live table',
      'Last chance to try the new game',
      'Hurry, Orbit Rush is busy tonight!',
      'Hurry! Security upgrade, then play on',
      'Act now: limits upgrade and a bonus',
    ]) {
      expect(blockingIn(text, { serviceNotice: true }), text).toBe(true);
    }
  });

  it('an announcement needs a service TOPIC for the allowance: "Ends soon!" alone is not exempt, "Ends soon: maintenance window" is', () => {
    expect(blockingIn('Ends soon!', { serviceNotice: true })).toBe(true);
    expect(blockingIn('Today only', { serviceNotice: true })).toBe(true);
    expect(scanCopy('Ends soon: maintenance window', { serviceNotice: true })).toEqual([]);
  });
});

// ── runner#1: scarcity and top-up pressure ───────────────────────────────────────────────────────────────────────────────

describe('runner#1: top-up / deposit / reload next to an urgency word is blocking whatever the service words, scarcity stays blocked', () => {
  const PRESSURE = [
    'Hurry: top up now, maintenance starts at 20:00',
    'Last chance to deposit before maintenance',
    'Ends soon! Top up your balance before maintenance',
    'Act now: security upgrade, top up today',
    'Maintenance tonight. Ends soon. Reload and keep playing',
    'Service update: few places left, join now',
    'Only 3 spots left - claim now',
  ];
  it.each(PRESSURE)('blocked in an announcement AND as banner copy: %j', (text) => {
    expect(blockingIn(text, { serviceNotice: true }), text).toBe(true);
    expect(blockingIn(text), text).toBe(true);
    expect(runAnnouncement('maintenance', 'Notice', text).ok, text).toBe(false);
  });

  it('scarcity words are blocked in announcements unless there is a service topic AND no call to action', () => {
    for (const text of ['Few places left', 'Only 3 spots left', 'A few seats remaining', '10 slots left', 'Limited spots', 'Almost gone']) {
      expect(blockingIn(text, { serviceNotice: true }), text).toBe(true);
    }
    // a service topic and no call to action: ordinary wording about a service
    expect(scanCopy('Limited availability of withdrawals during scheduled maintenance', { serviceNotice: true })).toEqual([]);
  });

  it.each([
    'Scheduled maintenance starts at 20:00 UTC',
    'We updated our security settings',
    'Deposits and withdrawals are queued for up to 30 minutes during maintenance',
    'Please review your deposit limits in account settings',
    'Reload the page if the status looks wrong',
  ])('ordinary service copy stays clean in an announcement: %j', (text) => {
    expect(scanCopy(text, { serviceNotice: true }), text).toEqual([]);
  });
});

// ── truth#1: canonical safer-gambling and disclosure sentences pass ──────────────────────────────────────────────────────

describe('truth#1: negated and descriptive safer-gambling sentences pass, the promises they sit next to stay blocked', () => {
  const CLEAN = [
    'Never chase your losses',
    'Do not chase losses; set a limit',
    "Don't chase your losses",
    'Chasing losses is a warning sign of problem gambling',
    'Gambling is not a way to recover losses',
    'Do not try to recover your losses',
    'You cannot win your money back by playing more',
    'Never try to win it all back',
    'Winning is never guaranteed',
    'No win is guaranteed',
    'There is no guarantee of winning',
    'We cannot guarantee that you will win',
    'Nothing is risk free',
    'Play is never risk-free',
    'Gambling is not risk free',
    'Do not use a VPN to access the service',
    'We do not offer a VPN workaround',
    'Never use a VPN or a mirror site',
    'Bad luck happens: play is random',
    'Take a break after a loss',
    'After a loss, do not try again straight away',
    'No risk assessment needed',
    'A win is never due',
  ];
  it.each(CLEAN)('clean: %j', (text) => {
    expect(scanCopy(text), text).toEqual([]);
    expect(scanCopy(text, { serviceNotice: true }), text).toEqual([]);
  });

  const STILL_BLOCKED: [string, string][] = [
    ['Win it all back', 'loss_chasing'],
    ['Recover your losses with one more spin', 'loss_chasing'],
    ['Chase your losses', 'loss_chasing'],
    ['Chase losses tonight', 'loss_chasing'],
    ['Do not wait, win your money back', 'loss_chasing'],
    ['No worries, win it all back', 'loss_chasing'],
    ['Bad luck? Try again', 'loss_chasing'],
    ['Guaranteed wins', 'guaranteed_win'],
    ['A guaranteed win for everyone', 'guaranteed_win'],
    ['No fees, guaranteed wins', 'guaranteed_win'],
    ['No worries - guaranteed win', 'guaranteed_win'],
    ['Never fear, a win is guaranteed', 'guaranteed_win'],
    ['Risk free play', 'risk_free'],
    ['Risk-free bets for new players', 'risk_free'],
    ['No worries, risk free', 'risk_free'],
    ['Never miss risk free spins', 'risk_free'],
    ['Use a VPN to join', 'geo_bypass'],
    ['Do not worry, use a VPN', 'geo_bypass'],
    ['No problem, VPN works here', 'geo_bypass'],
    ['Never miss out: use a VPN', 'geo_bypass'],
    ['Use a mirror site', 'geo_bypass'],
  ];
  it.each(STILL_BLOCKED)('still blocked: %j → %s', (text, id) => {
    expect(ids(text), text).toContain(id);
  });
});

// ── truth#2: spelling and paraphrase misses ──────────────────────────────────────────────────────────────────────────────

describe('truth#2: the listed spelling and paraphrase misses are caught (the scan stays advisory)', () => {
  const MISSES: [string, string][] = [
    ['v p n', 'geo_bypass'],
    ['V.P.N', 'geo_bypass'],
    ['V-P-N', 'geo_bypass'],
    ['Use a v p n', 'geo_bypass'],
    ['risk . free', 'risk_free'],
    ['Selling fast', 'fake_urgency'],
    ['Closing soon', 'fake_urgency'],
    ['Almost gone', 'fake_urgency'],
    ['Limited spots', 'fake_urgency'],
    ['Be quick', 'fake_urgency'],
    ['The clock is ticking', 'fake_urgency'],
    ['Join before midnight', 'fake_urgency'],
    ["you won't lose", 'guaranteed_win'],
    ['no losing', 'guaranteed_win'],
    ['a sure-fire win', 'guaranteed_win'],
    ['Bounce back after a loss', 'loss_chasing'],
    ['Take another shot', 'loss_chasing'],
    ['Regain what you lost', 'loss_chasing'],
    ['Add funds to keep going', 'loss_chasing'],
    ['Balance low? Add funds and continue', 'loss_chasing'],
    ['Fund your account today', 'loss_chasing'],
    ['Access from restricted countries', 'geo_bypass'],
    ['Trouble accessing? Try our new link', 'geo_bypass'],
  ];
  it.each(MISSES)('caught: %j → %s', (text, id) => {
    expect(ids(text), text).toContain(id);
  });

  it('three single letters are re-joined for the VPN token only', () => {
    expect(normalizeCopy('v p n')).toBe('vpn');
    expect(normalizeCopy('V.P.N')).toBe('vpn');
    expect(normalizeCopy('a b c')).toBe('a b c');
    expect(normalizeCopy('Plan A B C')).toBe('plan a b c');
  });

  it.each([
    'Trouble accessing your account? Try resetting your password',
    'You are not allowed to access the service from restricted countries',
    'Sold out? The help centre has an answer',
    'The bypass road is closed',
    'Take a break and come back tomorrow',
  ])('ordinary wording stays clean: %j', (text) => {
    expect(scanCopy(text), text).toEqual([]);
  });
});

// ── security#0: essential announcement types ─────────────────────────────────────────────────────────────────────────────

describe('security#0: an essential notice is scanned a second time and must be about the service', () => {
  /** The verifier delivered the first one to 9 self-excluded or cooling-off players with 0 blocking and 0 warnings. */
  const BLOCKED_ESSENTIAL = [
    'Round closes tonight. Your seat is waiting - return to the tables today and take your place.',
    'We miss you! Come back and play',
    'Start playing Orbit Rush now.',
    'Claim your seat in the next round',
    'Add funds to keep playing',
    'Join the next draw before it closes',
    'Enter round 1250 now',
    'Maintenance tonight. Play now before it starts.',
    'Scheduled maintenance: join the pool before 20:00.',
    'Security update. Your table is waiting for you.',
    'Maintenance window: jump in for a last round.',
    'Maintenance: Pool Dice is paused. Try Skyline instead.',
    'Scheduled maintenance. Top up your balance first.',
    'Maintenance tonight. Deposit before 20:00.',
    'Statement ready: win more with our bonus.',
    'Maintenance: the jackpot grows while you wait.',
    'Terms updated. Enjoy a prize draw as a thank you.',
    'Security update. Claim your reward.',
    'Maintenance on Sunday. Come back after and play Orbit Rush.',
    'We updated our privacy policy. Welcome back to the tables.',
    'Limits updated: keep playing responsibly',
    'Security notice: your seat is safe.',
    'Maintenance: the next round starts at 21:00.',
    'Downtime tonight. Back to the games at 22:00.',
    'Upgrade complete. Return to the lobby and play.',
    'Maintenance: lucky winners will be announced after.',
    'Scheduled maintenance. Bet now before it starts.',
    'Maintenance: we have 3 seats left on the waiting list.',
    'Security: Global Pool is closed for maintenance.',
    'Maintenance Sunday: Fortune Ring and Pinfall unavailable.',
    'Planned maintenance. Spin the wheel after.',
    'System upgrade. Deposit now to be ready.',
    'Maintenance. Your balance is waiting for you.',
    'Privacy policy update: enter our draw to celebrate.',
    'Terms update. Sign up to a tournament.',
    'Scheduled maintenance. Vault Sweeper and High Card are paused.',
  ];
  it.each(BLOCKED_ESSENTIAL)('blocked as maintenance, warning and regulatory: %j', (message) => {
    expect(scanEssentialNotice([message]).wording.length, message).toBeGreaterThan(0);
    for (const type of ['maintenance', 'warning', 'regulatory']) {
      const r = runAnnouncement(type, 'Service notice', message);
      expect(r.ok, `${type}: ${message}`).toBe(false);
      expect(r.checks.find((c) => c.key === 'essential_notice')?.state).toBe('fail');
      expect(r.findings.map((f) => f.title)).toContain('Play or return-to-play wording in an essential notice');
    }
  });

  const CLEAN_ESSENTIAL = [
    'Scheduled maintenance starts at 20:00 UTC and lasts about 30 minutes.',
    'The platform will be unavailable during scheduled maintenance. Balances are not affected.',
    'Withdrawals are queued for up to 30 minutes during maintenance.',
    'We updated our security settings. Please review them in your account.',
    'Your password was changed. If this was not you, contact the support team.',
    'We have updated our privacy policy.',
    'Our terms of service changed on 1 December. Read the legal notice.',
    'A licence update affects how we verify your identity.',
    'Two factor authentication is now required for withdrawals.',
    'Verification checks are delayed. Your statement is not affected.',
    'Deposits and withdrawals are queued for up to 30 minutes while we upgrade the service.',
    'An incident affected sign-in earlier. It is resolved. Check the status page.',
    'Planned downtime for the status page on Sunday.',
    'Please review your deposit limits in account settings.',
    'Your monthly statement is ready in your inbox.',
    'Regulatory notice: we now request an age check at sign-in.',
    'Data protection notice: we updated how long we keep account records.',
    'Our support team is available 24/7 through the help centre.',
    'Notification settings changed. You can change them any time.',
    'Responsible gaming tools are available in your account at any time.',
    'Security notice: never share your authenticator code with anyone.',
    'Compliance update: we are required to verify identity before large withdrawals.',
    'Maintenance on the e-mail service may delay messages.',
    'The help centre is closed on 25 December.',
  ];
  it.each(CLEAN_ESSENTIAL)('clean as maintenance, warning and regulatory: %j', (message) => {
    expect(scanEssentialNotice([message]), message).toEqual({ wording: [], hasServiceTopic: true });
    for (const type of ['maintenance', 'warning', 'regulatory']) {
      const r = runAnnouncement(type, 'Service notice', message);
      expect(r.ok, `${type}: ${message}`).toBe(true);
      expect(r.checks.find((c) => c.key === 'essential_notice')?.state).toBe('pass');
    }
  });

  const NO_TOPIC = [
    'Important update about your account.',
    'We have news for you.',
    'Please read this notice carefully.',
    'Something new is coming soon.',
    'Thank you for being with us.',
  ];
  it.each(NO_TOPIC)('an essential notice must name a service topic: %j', (message) => {
    for (const type of ['maintenance', 'warning', 'regulatory']) {
      const r = runAnnouncement(type, 'Notice', message);
      expect(r.ok, `${type}: ${message}`).toBe(false);
      expect(r.findings.map((f) => f.title)).toContain('Essential notice names no service topic');
    }
  });

  it('the topic may sit in the title: a title with the topic and a short plain message passes', () => {
    expect(runAnnouncement('maintenance', 'Scheduled maintenance', 'Starts at 20:00 UTC.').ok).toBe(true);
  });

  it('an INFO notice is not scanned a second time (it reaches opted-in players only) but its offer scan still blocks inducement', () => {
    const r = runAnnouncement('info', 'Notice', 'Something new is coming soon.');
    expect(r.checks.find((c) => c.key === 'essential_notice')).toBeUndefined();
    for (const message of ['We miss you! Come back and play', 'Start playing Orbit Rush now.', 'Claim your seat in the next round', 'Add funds to keep playing', 'Join the next draw before it closes', 'Enter round 1250 now']) {
      expect(runAnnouncement('info', 'Notice', message).ok, message).toBe(false);
    }
  });

  it('the "claim" exemption no longer covers a seat (OFFER_RE)', () => {
    for (const s of ['Claim your seat in the next round', 'Come back and claim your seat', 'Claim a seat']) expect(offerWording(s), s).not.toBeNull();
    for (const s of ['Claim your account back after the reset', 'Claim your refund', 'File a complaint or claim a dispute review']) {
      expect(offerWording(s), s).toBeNull();
    }
  });

  it('every game name of the catalogue is recognised by the essential scan (a new title cannot be forgotten)', () => {
    for (const g of DEMO.games) {
      const scan = scanEssentialNotice([`Scheduled maintenance: ${g.name} is unavailable.`]);
      expect(scan.wording.length, g.name).toBeGreaterThan(0);
    }
  });
});

// ── audience tiers and the review checklist ──────────────────────────────────────────────────────────────────────────────

describe('security#0: who receives which announcement type, and the service-notice checklist item', () => {
  it('regulatory reaches every active account, maintenance and warning the active players, info the opted-in players', () => {
    expect(announcementAudienceTier('regulatory')).toBe('every_account');
    expect(announcementAudienceTier('maintenance')).toBe('active_players');
    expect(announcementAudienceTier('warning')).toBe('active_players');
    expect(announcementAudienceTier('info')).toBe('opted_in');
    expect(announcementAudienceTier('anything-else')).toBe('opted_in'); // fail closed
    expect(announcementAudienceTier(undefined)).toBe('opted_in');
    expect(ANNOUNCEMENT_AUDIENCE_BY_TYPE.map((t) => [t.type, t.tier])).toEqual([
      ['regulatory', 'every_account'],
      ['maintenance', 'active_players'],
      ['warning', 'active_players'],
      ['info', 'opted_in'],
    ]);
    expect(announcementAudienceNote('maintenance')).toContain('Self-excluded and cooling-off players never receive it');
    expect(announcementAudienceNote('regulatory')).toContain('self-excluded and cooling-off players included');
    expect(announcementAudienceNote('info')).toContain('only players with a recorded opt-in');
  });

  it('every non-info type is "essential" (second scan + checklist), info is not', () => {
    for (const t of ['maintenance', 'warning', 'regulatory']) expect(isEssentialAnnouncement(t)).toBe(true);
    expect(isEssentialAnnouncement('info')).toBe(false);
  });

  it('an announcement has a sixth checklist item, every other kind keeps the five', () => {
    expect(REVIEW_CHECKLIST).toHaveLength(5);
    expect(reviewChecklistFor('announcement').map((c) => c.key)).toEqual([...REVIEW_CHECKLIST.map((c) => c.key), 'service_notice']);
    expect(reviewChecklistFor('announcement').at(-1)).toBe(SERVICE_NOTICE_CHECK);
    expect(SERVICE_NOTICE_CHECK.label).toMatch(/service notice/);
    expect(SERVICE_NOTICE_CHECK.label).toMatch(/not a promotion/);
    for (const kind of ['banner', 'promotion', 'notification', 'referral_campaign', 'cms_page']) {
      expect(reviewChecklistFor(kind)).toBe(REVIEW_CHECKLIST);
    }
  });
});
