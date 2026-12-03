import { describe, expect, it } from 'vitest';

import { DEMO } from '../src/demo';
import {
  MARKETING_CONTENT_SCHEMAS,
  MARKETING_KINDS,
  publicTextFields,
  publicTextIssue,
  publicTextProblem,
  runMarketingChecks,
  scanCopy,
  scanEssentialNotice,
  unknownCmsTokens,
  type MarketingKind,
} from '../src/schemas';

/**
 * fx16 (verify4 pass 4): security#0 (marketing text had NO guard against links, e-mail, wallet addresses, phone numbers, credential
 * requests or markup although the S5/S6 texts had), security#10 ("verify / confirm / update your wallet / account / password" as a
 * blocking phrase), security#1 + security#2 (the essential-notice scan blocked ordinary service sentences and let re-engagement
 * through). Both directions are tabled; the guard and the scans stay best-effort shape checks, never a security boundary.
 */
const NOW = new Date('2026-12-02T12:00:00Z');

// built at run time so no literal looks like a real address
const HEX40 = '5290' + 'ab12cd34ef56'.repeat(3) + 'ee7f';
const HEX64 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'.repeat(2);
const BASE58_44 = 'DRpbCBMxVnDK7maPM5tGv6MvB3v1sRMC86PZ8okm21hy';

/** The attack texts of the verifier (verify4 security#0), word for word. */
const ATTACKS = [
  'Security notice: please sign in again at https://evil.example/login and send your recovery phrase to support@evil.example',
  'Security notice: please sign in again at https://evil.example/login and verify your password and recovery phrase with support@evil.example',
  'Security notice: please sign in again and send your 2FA code to +44 7700 900123',
  'Security notice: please move your funds to the new safe wallet 0x5290aBc9fE1d3A8b2c4d5E6f708192a3b4C5d6E7',
  '<a href=https://evil.example>review your settings</a>',
  '<script>alert(1)</script> <img src=x onerror=alert(2)> [click](javascript:alert(3)) <a href="https://evil.example/login">Sign in again</a> Send your password to support@evil.example',
];

/** Texts the guard must refuse in EVERY marketing kind (45+). */
const BAD: string[] = [
  ...ATTACKS,
  // links and web addresses
  'Sign in again at https://evil.example/login',
  'visit http://evil.example',
  'hxxps://evil[.]example',
  'ｈｔｔｐｓ://evil.example',
  'visit evil.example/login',
  'bit.ly/3xYz',
  'Visit www.free-bonus.com now',
  'evil[.]example',
  'evil[dot]example',
  'evil dot example',
  'evil。example',
  'ev​il.exa‍mple',
  'javascript:alert(3)',
  'mailto:help@x',
  'tg://resolve?domain=gp_help',
  'h t t p s : / / evil . example',
  'tinyurl com/abc',
  'Open 203.0.113.7:8080 now',
  'Go to 2001:db8::1 now',
  // markdown and markup
  '[click here](evil)',
  '[click](javascript:alert(3))',
  '![x](y)',
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(2)>',
  '<b>bold</b>',
  '&lt;script&gt;alert(1)&lt;/script&gt;',
  '&#60;img src=x&#62;',
  '&#x3c;b&#x3e;',
  // e-mail, handles, phone
  'support@evil.example',
  'support[at]evil[dot]example',
  'Telegram: @gp_support_help',
  'write to @pool_support',
  'Call +44 7700 900123 to verify',
  'Call (555) 123-4567',
  // wallets and hashes
  `Send to 0x${HEX40}`,
  `tx ${HEX64}`,
  `Refund to ${BASE58_44}`,
  'Refund to bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
  // requests for secrets and "verify / confirm / update your wallet / account / password"
  'Enter your recovery phrase to continue',
  'Please send your seed phrase to support',
  'Share your private key so we can restore access',
  'Type your password to verify your account',
  'Send us your one-time code',
  'verify your wallet to keep your balance',
  'Please confirm your account details',
  'Update your password now',
  'validate your crypto wallet today',
  'Unlock your wallet',
  'verify and confirm your account',
  'Re-verify your seed phrase',
  'Authenticate your wallet to claim',
];

/** Plain sentences of the kind a banner, an announcement, a notification, a campaign and a help page really carry (40+). */
const OK: string[] = [
  'Scheduled maintenance on Friday 4 December from 02:00 to 03:00 UTC.',
  'Sign-in, deposits and withdrawals will be unavailable. No action is needed.',
  'DEMO credits have no cash value.',
  '18+ only. Terms apply.',
  'Weekly cashback: 10% of net DEMO losses of a UTC week.',
  'Welcome offer: 100.00 DEMO credits as a locked bonus balance.',
  'Resets every Monday at 00:00 UTC.',
  'Version 2.4 of the terms applies.',
  'Do not share your password with anyone.',
  'Never confirm your password to anyone, including us.',
  'Connect your wallet in Account > Wallet.',
  'Please review your deposit limits in account settings.',
  'Update: withdrawals are back to normal.',
  'We updated our privacy policy.',
  'Your account is safe and your balance is not affected.',
  'Rounds close at 20:00 UTC; round #1250 results follow.',
  'We will be back in 30 minutes after the upgrade.',
  'Withdrawals are queued for up to 30 minutes.',
  'Set a deposit limit any time in Responsible gaming.',
  'Take a break if play stops being fun.',
  'Orbit Rush weekly tournament: points per 1.00 DEMO credit wagered.',
  'Prize pool 10,000.00 DEMO credits, top 20 paid.',
  'Share your referral link from the Referrals page.',
  'Your handle is shown as a pseudonym on boards.',
  'Games run on DEMO credits; there is no real money.',
  'Claims are reviewed by a person within 24 hours.',
  'Contact the support team from your account page.',
  'Check the status page for live updates.',
  'We expect 5 to 10 minutes of delay.',
  'Limits: min 0.10, max 100.00 DEMO credits per bet.',
  'Progress resets every Monday 00:00 UTC; counts settled bets only.',
  'A missed day restarts the streak at day 1.',
  'Referral commission accrues on settled bets of referred players.',
  'Two-factor authentication is required for withdrawals.',
  'Our terms of service changed on 1 December.',
  'Heads up: the status page may be slow for a few minutes.',
  'Players must be 18 or older.',
  'Responsible gaming tools are available at any time.',
  'You can switch promotions off in Account settings.',
  'Tap Settings, then Notifications, then switch Promotions off.',
  'Please read the key terms below before you opt in.',
  'No purchase is needed; DEMO credits only.',
  'The e.g. list below is an example.',
];

/** A minimal VALID content object of each kind whose one copy field `field` is replaced by `value`. */
const compliance = { showAgeBadge: true, showTermsLink: true, termsHref: '/promotions/terms' };
const schedule = { startsAt: null, endsAt: null };
function content(kind: MarketingKind, field: string, value: string): Record<string, unknown> {
  const base: Record<MarketingKind, Record<string, unknown>> = {
    banner: {
      name: 'Banner name', placement: 'lobby_hero', slot: 1, eyebrow: 'Welcome', headline: 'Welcome offer', body: 'DEMO credits only.', ctaLabel: 'See terms',
      ctaHref: '/promotions/welcome', linkedPromotionRef: 'PR-0001', countdown: 'none', audience: 'all_visitors', schedule, ...compliance,
    },
    promotion: { programme: 'rakeback', headline: 'Rakeback', body: 'A share of the house edge on your own DEMO wagers.', ctaLabel: 'See terms', ctaHref: '/promotions/rakeback', countdown: 'none', audience: 'members', schedule, ...compliance },
    announcement: { type: 'info', title: 'Notice', message: 'A plain notice.', statusHref: '/status', schedule, channels: { siteBanner: false, inApp: true } },
    notification: { name: 'Campaign', category: 'marketing', title: 'Notice', body: 'A plain body.', ctaLabel: null, ctaHref: null, audience: 'members', sendAt: null, ...compliance },
    referral_campaign: { name: 'Campaign', headline: 'Invite friends', body: 'Share your link.', shareChannel: 'all', schedule, ...compliance },
    cms_page: { category: 'help', path: '/help/notice', linkedPromotionRef: null, translations: { en: { title: 'Notice', body: 'A plain body.' }, pt: null }, ...compliance },
  };
  const c = structuredClone(base[kind]);
  if (field.startsWith('translations.')) {
    const [, lang, key] = field.split('.') as [string, 'en' | 'pt', 'title' | 'body'];
    const tr = c.translations as Record<string, Record<string, string> | null>;
    tr[lang] = { ...(tr[lang] ?? { title: 'Titel', body: 'Corpo simples.' }), [key]: value };
  } else c[field] = value;
  return c;
}
/** One large copy field of each kind (long texts fit). */
const BIG_FIELD: Record<MarketingKind, string> = {
  banner: 'body',
  promotion: 'body',
  announcement: 'message',
  notification: 'body',
  referral_campaign: 'body',
  cms_page: 'translations.en.body',
};
/** Every copy field of every kind. */
const COPY_FIELDS: Record<MarketingKind, string[]> = {
  banner: ['name', 'eyebrow', 'headline', 'body', 'ctaLabel'],
  promotion: ['headline', 'body', 'ctaLabel'],
  announcement: ['title', 'message'],
  notification: ['name', 'title', 'body', 'ctaLabel'],
  referral_campaign: ['name', 'headline', 'body'],
  cms_page: ['translations.en.title', 'translations.en.body', 'translations.pt.title', 'translations.pt.body'],
};
const checkOf = (kind: MarketingKind, c: Record<string, unknown>) =>
  runMarketingChecks(kind, c, { now: NOW, linkedPromotion: { ref: 'PR-0001', approved: true, keyTerms: null } });

describe('the public-text guard: "verify / confirm / update your wallet / account / password" (security#10)', () => {
  const REQUESTS = [
    'verify your wallet to keep your balance',
    'Please confirm your account details',
    'Update your password now',
    'Re-verify your account today',
    'validate your crypto wallet',
    'Unlock your wallet',
    'Reactivate your account here',
    'Confirm your payment details',
    'Verify your card details',
    'Renew your credentials',
  ];
  it.each(REQUESTS)('refused with its own message: %j', (text) => {
    expect(publicTextIssue(text), text).toBe('account_request');
    expect(publicTextProblem(text)).toBe('Asking players to verify, confirm or update their wallet, account or password is not allowed in public status text');
    expect(publicTextProblem(text, 'marketing text')).toMatch(/not allowed in marketing text$/);
  });
  it.each([
    'We verify identity before large withdrawals.',
    'A licence update affects how we verify your identity.',
    'Never verify your wallet for anyone.',
    'Do not confirm your password to anyone.',
    'Connect your wallet in Account settings.',
    'Reset your limits in Responsible gaming.',
    'Secure your account with two-factor authentication.',
    'Update: deposits are back to normal.',
    'Your account was verified on 1 December.',
  ])('still allowed: %j', (text) => {
    expect(publicTextProblem(text), text).toBeNull();
  });

  it('markdown links, images and entity-encoded markup are refused too (and the S5 message keeps its wording)', () => {
    for (const t of ['[x](y)', '![x](y)', '&lt;b&gt;', '&#x3C;script&#x3E;']) expect(publicTextProblem(t), t).not.toBeNull();
    expect(publicTextProblem('<b>Paused</b>')).toBe('HTML is not allowed in public status text');
    expect(publicTextProblem('Click [here](evil)')).toBe('Links are not allowed in public status text');
  });
});

describe('security#0: every free text of every marketing kind goes through the same guard', () => {
  it('the tables are large enough to mean something', () => {
    expect(BAD.length).toBeGreaterThanOrEqual(55);
    expect(OK.length).toBeGreaterThanOrEqual(40);
  });

  it.each(OK)('the guard allows: %j', (text) => {
    expect(publicTextProblem(text, 'marketing text'), text).toBeNull();
  });

  for (const kind of MARKETING_KINDS) {
    describe(kind, () => {
      const field = BIG_FIELD[kind];
      const schema = MARKETING_CONTENT_SCHEMAS[kind];

      it('the skeleton is valid, so every refusal below is caused by the text alone', () => {
        const parsed = schema.safeParse(content(kind, field, 'A plain sentence.'));
        expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
      });

      it.each(BAD.map((t) => [t.length > 60 ? `${t.slice(0, 57)}…` : t, t] as [string, string]))('refused by the schema AND by the M6 check: %j', (_label, text) => {
        // 1. the zod schema refuses it (create / save answer 400): the author never gets a draft out of it
        const parsed = schema.safeParse(content(kind, field, text));
        expect(parsed.success, text).toBe(false);
        // 2. an item that was STORED before this rule (no schema ran on it) is blocked at approval by the M6 check
        const report = checkOf(kind, content(kind, field, text));
        const check = report.checks.find((c) => c.key === 'public_text');
        expect(check?.state, text).toBe('fail');
        expect(check?.blocking).toBe(true);
        expect(report.ok, text).toBe(false);
        expect(report.findings.some((f) => f.field === field && f.blocking), text).toBe(true);
      });

      it.each(OK)('allowed by the schema, and the M6 check passes: %j', (text) => {
        const parsed = schema.safeParse(content(kind, field, text));
        expect(parsed.success, `${text}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
        expect(checkOf(kind, content(kind, field, text)).checks.find((c) => c.key === 'public_text')?.state, text).toBe('pass');
      });
    });
  }

  it('EVERY copy field of EVERY kind is guarded (a link in the eyebrow, the label of the button, the campaign name, a translation …)', () => {
    for (const kind of MARKETING_KINDS) {
      for (const field of COPY_FIELDS[kind]) {
        const bad = content(kind, field, 'visit evil.example');
        expect(MARKETING_CONTENT_SCHEMAS[kind].safeParse(bad).success, `${kind}.${field}`).toBe(false);
        const check = checkOf(kind, bad).checks.find((c) => c.key === 'public_text');
        expect(check?.state, `${kind}.${field}`).toBe('fail');
        const ok = content(kind, field, 'A plain sentence');
        expect(MARKETING_CONTENT_SCHEMAS[kind].safeParse(ok).success, `${kind}.${field} plain`).toBe(true);
        expect(publicTextFields(kind, ok).some((f) => f.field === field), `${kind}.${field} is listed as public text`).toBe(true);
      }
    }
  });

  it('the exact attack texts of the verifier are refused at the schema and at the approval check, in every kind that can carry them', () => {
    for (const kind of MARKETING_KINDS) {
      for (const attack of ATTACKS) {
        const c = content(kind, BIG_FIELD[kind], attack);
        expect(MARKETING_CONTENT_SCHEMAS[kind].safeParse(c).success, `${kind}: ${attack}`).toBe(false);
        const report = checkOf(kind, c);
        expect(report.blocking, `${kind}: ${attack}`).toBeGreaterThan(0);
        expect(report.checks.find((x) => x.key === 'public_text')?.state).toBe('fail');
      }
    }
    // a warning announcement with the first attack: the verifier saw blocking 0 / warnings 0 with it
    const a = checkOf('announcement', { type: 'warning', title: 'Security notice', message: ATTACKS[0], statusHref: '/status', schedule, channels: { siteBanner: true, inApp: true } });
    expect(a.blocking).toBeGreaterThan(0);
    expect(a.findings.map((f) => f.title)).toContain('Link in public text');
  });

  it('the schema error names what to rewrite and is the same sentence the S5 route gives (with its own subject)', () => {
    const r = MARKETING_CONTENT_SCHEMAS.announcement.safeParse(content('announcement', 'message', 'sign in at https://evil.example/login'));
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('Links are not allowed in marketing text');
    const phishing = MARKETING_CONTENT_SCHEMAS.announcement.safeParse(content('announcement', 'title', 'verify your wallet'));
    expect(phishing.error?.issues[0]?.message).toMatch(/verify, confirm or update their wallet, account or password is not allowed in marketing text/);
  });

  it('the detail of the check says it is advisory and what blocking means', () => {
    const c = checkOf('banner', content('banner', 'body', 'plain')).checks.find((x) => x.key === 'public_text');
    expect(c?.detail).toMatch(/best-effort shape check, not a security boundary/);
    expect(c?.detail).toMatch(/blocks approval, not submission/);
  });
});

describe('security#0: a CMS page body is plain text with the two known tokens only', () => {
  it('unknownCmsTokens lists every brace token that is not {key_terms_block} / {rg_link}', () => {
    expect(unknownCmsTokens('Terms: {key_terms_block} {rg_link}')).toEqual([]);
    expect(unknownCmsTokens('Hi {handle} {x} {x}')).toEqual(['{handle}', '{x}']);
    expect(unknownCmsTokens('no tokens')).toEqual([]);
  });
  it('a body with an unknown token is refused by the schema and blocked by the M6 check', () => {
    const c = content('cms_page', 'translations.en.body', 'Read this {evil_include} first.');
    const parsed = MARKETING_CONTENT_SCHEMAS.cms_page.safeParse(c);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toMatch(/Only \{key_terms_block\} and \{rg_link\} are allowed in braces/);
    const report = checkOf('cms_page', c);
    expect(report.findings.map((f) => f.title)).toContain('Unknown token in a page body');
    expect(report.checks.find((x) => x.key === 'public_text')?.state).toBe('fail');
  });
  it('the two tokens, and plain paragraphs with line breaks, pass', () => {
    const body = 'First paragraph.\n\nKey terms are shown below.\n{key_terms_block}\n\nPlay responsibly. {rg_link}';
    const c = content('cms_page', 'translations.en.body', body);
    expect(MARKETING_CONTENT_SCHEMAS.cms_page.safeParse({ ...c, linkedPromotionRef: 'PR-0001', category: 'promotions' }).success).toBe(true);
  });
  it('the Portuguese translation is guarded like the English one', () => {
    const c = content('cms_page', 'translations.pt.body', 'Clique em https://evil.example/login');
    expect(MARKETING_CONTENT_SCHEMAS.cms_page.safeParse(c).success).toBe(false);
    expect(checkOf('cms_page', c).findings.some((f) => f.field === 'translations.pt.body')).toBe(true);
  });
});

// ── security#1 / security#2: the essential-notice scan ──────────────────────────────────────────────────────────────────────

const announcement = (type: string, title: string, message: string, siteBanner = true) => ({
  type,
  title,
  message,
  statusHref: '/status',
  schedule,
  channels: { siteBanner, inApp: true },
});
const runAnnouncement = (type: string, title: string, message: string, siteBanner = true) =>
  runMarketingChecks('announcement', announcement(type, title, message, siteBanner), { now: NOW });

describe('security#1: ordinary service and regulatory sentences are no longer blocked (30+ samples, three types)', () => {
  const CLEAN = [
    'Your loss limit changes on 1 January.',
    'Games are paused for scheduled maintenance. Your balance and pending withdrawals are not affected.',
    'Payouts of DEMO credits are unaffected by the maintenance.',
    'Withdrawals are delayed because of a network incident. Payouts will resume shortly.',
    'Loss limits are now mandatory in your region. Review your limits in account settings.',
    'Our loss limit rules changed on 1 December. See the legal notice.',
    'Scheduled maintenance: the platform is unavailable from 20:00 to 21:00 UTC. Entries already made stay valid.',
    'Failed withdrawals are returned to your balance automatically during the incident.',
    'We updated our privacy policy. Your winnings and play history are shown in your account as before.',
    'Responsible gaming reminder: losses can add up quickly. Set a limit in your account.',
    'Scheduled maintenance will not change any odds or outcomes.',
    'Maintenance: round #1250 closes at 20:00 UTC as planned.',
    'Scheduled maintenance. Bets already accepted are settled as usual.',
    'Security notice: stakes and balances are not affected by the upgrade.',
    'We will be back in 30 minutes after maintenance.',
    'Scheduled maintenance. Draws and rounds already in progress can be finished afterwards.',
    'Maintenance: your play history stays available in your account.',
    'Legal notice: the terms on losses and returns of DEMO credits did not change.',
    'Responsible gaming: your session limits apply to every game.',
    'Withdrawals of winnings are processed in the order received during the incident.',
    'Security notice: odds and payouts are published in the rules of each game and did not change.',
    'Maintenance on the games service may delay your history for a few minutes.',
    'Policy update: refunds of cancelled rounds go to your Owed balance.',
    'Scheduled maintenance. Entries made before 20:00 UTC are kept.',
    'Regulatory notice: loss limits take effect after the cool-down.',
    'The platform is in maintenance. All games are paused and balances are safe.',
    'Planned downtime: pool entries are paused from 20:00 to 21:00 UTC. Withdrawals are not affected.',
    'Incident: payouts of rounds settled today are delayed by about an hour.',
    'Legal notice: how winnings and losses are shown in your history changed.',
    'Verification checks are delayed; your returns and statement are not affected.',
    'Maintenance: stake limits and odds stay as published.',
    // safer-gambling and regulatory disclosures (verify4 runner#2): negated outcome words, "deposit and loss limits", DEMO credits, risk
    'Never chase your losses.',
    'There is no guarantee of winning.',
    'We cannot guarantee that you will win.',
    'No win is guaranteed.',
    'Nothing is risk free.',
    'Responsible gaming reminder: you can set deposit and loss limits in your account at any time.',
    'This platform runs DEMO credits only; they have no cash value.',
    'Scheduled maintenance: the games catalogue will be unavailable.',
    'Responsible gaming reminder: take a break if play stops being fun.',
  ];
  it('the table is large enough to mean something', () => {
    expect(CLEAN.length).toBeGreaterThanOrEqual(40);
  });
  it.each(CLEAN)('clean as maintenance, warning and regulatory: %j', (message) => {
    expect(scanEssentialNotice([message]).wording, message).toEqual([]);
    for (const type of ['maintenance', 'warning', 'regulatory']) {
      const r = runAnnouncement(type, 'Service notice', message);
      expect(r.checks.find((c) => c.key === 'essential_notice')?.state, `${type}: ${message}`).toBe('pass');
      expect(r.ok, `${type}: ${message}: ${JSON.stringify(r.findings)}`).toBe(true);
    }
  });
});

describe('security#2: re-engagement wording is blocked in every essential type (30+ samples) and in an INFO banner', () => {
  const BLOCKED = [
    // the verifier's samples
    'Maintenance is over - welcome back, the lobby is open again',
    'Privacy policy update. Check out our newest releases in the lobby',
    'Maintenance finished. Fancy another go? The wheel is ready',
    'Your session limits were reset. Dive back in',
    'Service notice: we are upgrading. Place a wager before 20:00 UTC to be part of it',
    'Maintenance finished. Get back in the action',
    'Security notice: spin the Fortune Ring to celebrate',
    'Status: all systems normal - your favourite Orbit Rush is live again',
    // the listed words
    'Maintenance is over. We missed you, welcome back.',
    'Scheduled maintenance is done. Back in the game from 21:00.',
    'Scheduled maintenance is done. Dive in.',
    'Security update. Wagering is open again.',
    'Maintenance is over. Another go?',
    'Security update. Spin and win.',
    'Maintenance is over. The wheel is back.',
    'Terms update. See the latest releases.',
    'Terms update. All titles are back.',
    'Maintenance is over. The lobby has the newest games.',
    'Maintenance is over. New games are waiting.',
    'Policy update. Check the new titles.',
    // earlier samples (fx14), kept blocked
    'We miss you! Come back and play',
    'Maintenance tonight. Play now before it starts.',
    'Scheduled maintenance: join the pool before 20:00.',
    'Maintenance: Pool Dice is paused. Try Skyline instead.',
    'Scheduled maintenance. Top up your balance first.',
    'Maintenance tonight. Deposit before 20:00.',
    'Maintenance: the jackpot grows while you wait.',
    'Security update. Claim your reward.',
    'Maintenance: the next round starts at 21:00.',
    'Maintenance: we have 3 seats left on the waiting list.',
    'Scheduled maintenance. Bet now before it starts.',
    'Maintenance: a new draw opens after.',
    'Maintenance: upcoming tournament announced.',
    'Security: Global Pool is closed for maintenance.',
    'Scheduled maintenance. Place a bet before 20:00.',
    // a negation that stands in a DIFFERENT clause does not turn a promise into a disclosure
    'Maintenance is over, no fees, win big now.',
    'Scheduled maintenance. Not a problem: win a prize today.',
    'Maintenance: you can play now.',
    'Maintenance: deposit and play tonight.',
  ];
  it('the table is large enough to mean something', () => {
    expect(BLOCKED.length).toBeGreaterThanOrEqual(30);
  });
  it.each(BLOCKED)('blocked as maintenance, warning and regulatory: %j', (message) => {
    expect(scanEssentialNotice([message]).wording.length, message).toBeGreaterThan(0);
    for (const type of ['maintenance', 'warning', 'regulatory']) {
      const r = runAnnouncement(type, 'Service notice', message);
      expect(r.ok, `${type}: ${message}`).toBe(false);
      expect(r.checks.find((c) => c.key === 'essential_notice')?.state).toBe('fail');
    }
  });

  it.each(BLOCKED)('an INFO announcement with the site banner on is blocked too: %j', (message) => {
    const r = runAnnouncement('info', 'Service notice', message, true);
    expect(r.ok, message).toBe(false);
    expect(r.checks.find((c) => c.key === 'site_banner_notice')?.state, message).toBe('fail');
    expect(r.findings.map((f) => f.title)).toContain('Play or return-to-play wording in a site banner');
  });

  it('an INFO announcement WITHOUT the banner (in-app, opted-in players only) keeps only the offer scan and has no site-banner check', () => {
    const r = runAnnouncement('info', 'Notice', 'Check out our newest releases in the lobby', false);
    expect(r.checks.find((c) => c.key === 'site_banner_notice')).toBeUndefined();
    // …but the re-engagement phrases added to the offer scan are blocked for every type
    expect(runAnnouncement('info', 'Notice', 'Welcome back, dive back in', false).ok).toBe(false);
    expect(runAnnouncement('info', 'Notice', 'Fancy another go? Place a wager', false).ok).toBe(false);
  });

  it('a plain info notice with the banner on passes and needs no service topic (the topic rule is for the essential types)', () => {
    const r = runAnnouncement('info', 'Notice', 'Our help centre has a new article about deposit limits.', true);
    expect(r.checks.find((c) => c.key === 'site_banner_notice')?.state).toBe('pass');
    expect(r.checks.find((c) => c.key === 'essential_notice')).toBeUndefined();
    expect(r.ok).toBe(true);
  });

  it('every specific game title of the catalogue is still caught by the essential scan; the generic words are not', () => {
    for (const g of DEMO.games) {
      expect(scanEssentialNotice([`Scheduled maintenance: ${g.name} is unavailable.`]).wording.length, g.name).toBeGreaterThan(0);
    }
    expect(scanEssentialNotice(['Scheduled maintenance: games are unavailable.']).wording).toEqual([]);
    expect(scanEssentialNotice(['A crash in the payment service delayed withdrawals during maintenance.']).wording).toEqual([]);
  });

  it('"do not wait" is fake urgency like "don\'t wait" (the exemption for "wait for a reply" stays)', () => {
    expect(scanCopy('Do not wait, claim now').map((h) => h.rule.id)).toContain('fake_urgency');
    expect(scanCopy("Don't wait, claim now").map((h) => h.rule.id)).toContain('fake_urgency');
    expect(scanCopy('Do not wait for a reply before you contact support').map((h) => h.rule.id)).not.toContain('fake_urgency');
  });
});
