import { describe, expect, it } from 'vitest';

import { publicTextIssue, publicTextProblem } from '../src/schemas';
import { isDenial } from '../src/schemas/public-text';

/**
 * fx19 (verify wave 4): security#4 (variants of the lures the guard let through) and security#8 (legitimate anti-phishing and help
 * sentences it refused). Both directions are tabled (40+ samples each); the guard stays a best-effort SHAPE check, never a security
 * boundary — the compliance reviewer is the control, and this sentence stays next to the form text.
 */

// built at run time so no literal looks like a real address
const IBAN_DE = 'DE89' + '3704' + '0044' + '0532' + '0130' + '00';

/** Variants of the verifier's findings that must now be refused (the old ones stay in public-text.test.ts / fx16-public-text.test.ts). */
const BAD: [string, string][] = [
  // Cyrillic / Greek look-alikes inside the request words
  ['verify your wallet (Cyrillic o)', 'Verify yоur wallet'],
  ['seed phrase (Cyrillic e)', 'Reply with your sеed phrase'],
  ['recovery phrase (Cyrillic e)', 'Send your rеcovery phrase'],
  ['password (Greek omicron)', 'Please enter your passwοrd'],
  ['verify (Greek iota)', 'Verιfy your wallet'],
  // leetspeak
  ['V3rify your wallet', 'V3rify your wallet'],
  ['c0nfirm your account', 'C0nfirm your account'],
  ['s3nd your 2FA code', 'S3nd your 2FA code'],
  // punctuation and up to four filler words between verb and "your"
  ['colon', 'Verify: your wallet'],
  ['comma', 'Verify, your wallet'],
  ['dashes', 'Verify - your - wallet'],
  ['three fillers after your', 'Verify your Global Pool crypto wallet'],
  ['fillers before your', 'Please verify now and quickly your wallet'],
  ['the wallet you use', 'Please verify the wallet you use'],
  ['confirm this wallet', 'Please confirm this wallet to keep your balance'],
  // secrets under other names
  ['12 words', 'Send us the 12 words of your wallet'],
  ['24-word', 'Reply with your 24-word backup'],
  ['passphrase', 'Scan the QR code and enter your passphrase'],
  ['your keys', 'Send us your keys'],
  ['secret key', 'Share your secret key with support'],
  // sign-in lures
  ['sign in again to keep', 'Sign in again to keep your balance safe'],
  ['log in to secure', 'Please log in now to secure your funds'],
  // other languages
  ['Polish', 'Zweryfikuj swój portfel, aby zachować środki'],
  ['German', 'Verifiziere dein Wallet, sonst wird es gesperrt'],
  ['Spanish', 'Verifica tu billetera para mantener tu saldo'],
  ['Portuguese', 'Verifique sua carteira agora'],
  ['French', 'Vérifiez votre portefeuille pour conserver votre solde'],
  ['Russian', 'Подтвердите свой кошелёк сейчас'],
  ['Spanish password', 'Envía tu contraseña a soporte'],
  ['German seed', 'Sende uns deine Seed-Phrase'],
  // local phone shapes, IBAN
  ['UK mobile', 'Text 07700 900123 for help'],
  ['US 3-3-4', 'Call 555-123-4567 today'],
  ['9 digits in 3 groups', 'Zadzwoń: 600 123 456'],
  ['IBAN', `Pay to ${IBAN_DE}`],
  ['IBAN in groups', 'Pay to DE89 3704 0044 0532 0130 00'],
  // addresses spelled in new ways
  ['percent-encoded host', 'evil%2Eexample%2Flogin'],
  ['host and slash spoken', 'visit globalpool com slash login'],
  ['leetspeak TLD', 'globalpool-support.c0m'],
  ['TAB inside a scheme', 'java\tscript:alert(1)'],
  ['LF inside a scheme', 'java\nscript:alert(1)'],
  ['entity without semicolon', '&lt script&gt alert(1)'],
  ['unclosed tag', '<img src=x onerror=alert(1)'],
  ['spaced tag', '< script >alert(1)</ script >'],
  ['host before a file extension', 'Download evil.example.pdf now'],
  ['a .zip host', 'Open update.zip to continue'],
];

/** The legitimate sentences of the verifier's report (security#8) plus neighbours: they must now pass. */
const OK: [string, string][] = [
  ['never ask seed phrase', 'We will never ask for your seed phrase.'],
  ['never share password and phrase', 'Never share your password or recovery phrase with anyone, including support.'],
  ['never ask private key', 'We never ask for your private key.'],
  ['never ask password and phrase + notice', 'We never ask for your password or recovery phrase. Security notice.'],
  ['update password in account', 'You can update your password in Account > Security.'],
  ['update password in settings', 'You can update your password in Settings.'],
  ['csv', 'Export files use the .csv format.'],
  ['pdf', 'The documents folder is named terms.pdf'],
  ['weekdays', 'Monday.Tuesday are closed'],
  ['xlsx', 'Download the statement as statement.xlsx from your account'],
  ['staff will never ask passphrase', 'Our staff will never ask you for your passphrase.'],
  ['do not enter passphrase', 'Do not enter your passphrase on any other site.'],
  ['never share keys', 'Never share your private key or your keys with anybody.'],
  ['we do not ask 2fa', 'We do not ask for your 2FA code by phone, e-mail or chat.'],
  ['do not verify wallet for strangers', 'Never verify your wallet for anyone who contacts you.'],
  ['sign in again after maintenance', 'You will be asked to sign in again after maintenance.'],
  ['sign in again if error', 'Sign in again if you see an error.'],
  ['log in to see', 'Log in to see your history.'],
  ['update status line', 'Update: withdrawals are back to normal.'],
  ['updated policy', 'We updated our privacy policy.'],
  ['confirm the date', 'Please confirm the date of the next review with your team.'],
  ['verify the result', 'You can verify the result of any round on the Fairness page.'],
  ['verify the server seed hash', 'Verify the server seed hash against the commitment.'],
  ['connect wallet', 'Connect your wallet in Account > Wallet.'],
  ['review limits', 'Please review your deposit limits in account settings.'],
  ['amount', 'Prize pool 10,000.00 DEMO credits, top 20 paid.'],
  ['european amount', 'The pool reached 1.250 DEMO credits.'],
  ['time', 'Maintenance from 02:00 to 03:00 UTC on Friday 4 December.'],
  ['iso date', 'Updated 2026-12-02 20:00 UTC. Next update at 21:30.'],
  ['version', 'Version v2.0b of the terms applies.'],
  ['round number', 'Round #1250 closes at 20:00 UTC.'],
  ['percent', 'RTP is up to 99.00 %.'],
  ['rounds list', 'Rounds 1240 1241 1242 1243 1244 1245 1246 1247 1248 1249 settle late.'],
  ['spanish help', 'Puedes actualizar tu contraseña en Ajustes de la cuenta.'],
  ['polish plain', 'Konserwacja potrwa do 03:00 UTC. Saldo nie jest zagrożone.'],
  ['german plain', 'Die Wartung dauert bis 03:00 UTC. Ihr Guthaben ist nicht betroffen.'],
  ['french plain', 'Maintenance jusqu’à 03:00 UTC. Votre solde n’est pas affecté.'],
  ['russian plain', 'Технические работы до 03:00 UTC. Ваш баланс не затронут.'],
  ['key rotation', 'The server seed is rotated from the Fairness page; the hash stays public.'],
  ['less than', 'Delays of < 5 minutes are expected.'],
  ['less-than sign number', 'Expect 3 < 5 minutes of delay.'],
  ['ampersand', 'Terms & Conditions apply; Q&A is open.'],
  ['key terms', 'Key terms: 10x wagering, 14 days, DEMO credits only.'],
  ['help center', 'Contact the support team from your account page.'],
];

describe('fx19 security#4: variants of the lures are refused', () => {
  it('the table is large enough to mean something', () => {
    expect(BAD.length).toBeGreaterThanOrEqual(40);
  });
  it.each(BAD)('refused: %s', (_label, text) => {
    expect(publicTextIssue(text), text).not.toBeNull();
    expect(publicTextProblem(text), text).not.toBeNull();
  });
});

describe('fx19 security#8: legitimate anti-phishing and help sentences pass', () => {
  it('the table is large enough to mean something', () => {
    expect(OK.length).toBeGreaterThanOrEqual(40);
  });
  it.each(OK)('allowed: %s', (_label, text) => {
    expect(publicTextIssue(text), text).toBeNull();
  });
});

describe('fx19 security#8: a sentence that both denies and asks stays blocked (the denial exemption is per request verb)', () => {
  const MIXED = [
    'Never share your password, send your recovery phrase to support.',
    'We never ask for your password. Please send your seed phrase now.',
    'We will never ask for your seed phrase, but please enter your passphrase to continue.',
    'Do not share your password with anyone; verify your wallet to keep your balance.',
    'We never ask for your password, however sign in again to keep your balance safe.',
    'Never share your keys with anyone. Send us your keys.',
  ];
  it.each(MIXED)('refused: %s', (text) => {
    expect(publicTextIssue(text), text).not.toBeNull();
  });

  it('isDenial: a clause is a denial only when every request verb in it is negated', () => {
    expect(isDenial('we never ask for your seed phrase')).toBe(true);
    expect(isDenial('never share your password or recovery phrase with anyone')).toBe(true);
    expect(isDenial('never share your password, send your recovery phrase')).toBe(false);
    expect(isDenial('send your seed phrase')).toBe(false);
    expect(isDenial('your seed phrase is secret')).toBe(false); // no verb at all: not exempt (as before)
  });
});

describe('fx19: every earlier refusal keeps its issue code and message', () => {
  it('codes of the new refusals', () => {
    expect(publicTextIssue('Pay to DE89 3704 0044 0532 0130 00')).toBe('iban');
    expect(publicTextIssue('Text 07700 900123 for help')).toBe('phone');
    expect(publicTextIssue('Send us the 12 words of your wallet')).toBe('credential');
    expect(publicTextIssue('Verify, your wallet')).toBe('account_request');
    expect(publicTextIssue('Sign in again to keep your balance safe')).toBe('account_request');
    expect(publicTextIssue('java\tscript:alert(1)')).toBe('link');
    expect(publicTextIssue('<img src=x onerror=alert(1)')).toBe('html');
    expect(publicTextProblem('Pay to DE89 3704 0044 0532 0130 00')).toBe('Bank account numbers (IBAN) are not allowed in public status text');
  });
});

// ── security#7: the advisory scans miss inviting phrasings ─────────────────────────────────────────────────────────────────
import { scanEssentialNotice, scanPublicPageInvitation } from '../src/schemas';

/** Phrasings of the verifier's report (essential notices) that passed the scan, plus neighbours: every one must now be found. */
const INVITING_NOTICE: string[] = [
  'Start a new session after maintenance',
  'Come on back after maintenance',
  'Be back soon! Hop in after maintenance',
  'Have fun again after maintenance',
  'Fresh start after maintenance: go and enjoy yourself',
  'Maintenance complete - log in and have a go',
  'Maintenance is over, sign in and play',
  'Maintenance finished. Hop back in!',
  'Maintenance is complete. Enjoy the games again.',
  'Scheduled maintenance ended. Head back to the lobby.',
  'Maintenance ended. Try your luck again.',
  'Maintenance ended. Feeling lucky?',
  'Upgrade complete. Resume your session.',
  'Maintenance ended. Come on back and have a go.',
  'Downtime over: jump back in',
  'Downtime over: dive back in',
  'Security check complete. Log in and enjoy yourself',
  'Security update done: go and have fun',
  'Maintenance done. Have a go on the wheel.',
  'Maintenance done. Begin a new session today.',
  'Maintenance done. Place your bets.',
  'Maintenance done. Spin to win!',
  'Maintenance done. Enjoy our tables.',
  'Maintenance done. Hop on!',
  'Maintenance done. Sign in and try your luck.',
  'Maintenance finished, welcome back',
  'Maintenance finished, come back soon',
  'Maintenance finished. Take a seat.',
  'Maintenance finished: start playing',
  'Maintenance finished: get started now',
  'Maintenance is over. Have another go!',
  'Maintenance is over. Have fun!',
  'Maintenance is over. Go and play',
];
/** Ordinary service and safer-gambling sentences of an essential notice: nothing inviting in them. */
const PLAIN_NOTICE: string[] = [
  'Scheduled maintenance on Friday 4 December from 02:00 to 03:00 UTC.',
  'Sign-in, deposits and withdrawals will be unavailable. No action is needed.',
  'Take a break if play stops being fun.',
  'Never chase your losses. Set a deposit limit in Responsible gaming.',
  'You will be asked to sign in again after maintenance.',
  'Your loss limit changes on 1 January.',
  'Games are paused for maintenance until 03:00 UTC.',
  'Payouts of DEMO credits are unaffected.',
  'Entries already made stay valid.',
  'This platform runs DEMO credits only; they have no cash value.',
  'Our terms of service changed on 1 December.',
  'Withdrawals are queued for up to 30 minutes after the upgrade.',
  'Security update: passwords are never asked for by e-mail.',
  'The status page shows live information about the maintenance.',
  'Statements for November are available in your account.',
  'Two-factor authentication is required for withdrawals.',
];

describe('fx19 security#7: the essential-notice scan finds the inviting phrasings it missed', () => {
  it('the table is large enough to mean something', () => {
    expect(INVITING_NOTICE.length).toBeGreaterThanOrEqual(30);
    expect(PLAIN_NOTICE.length).toBeGreaterThanOrEqual(15);
  });
  it.each(INVITING_NOTICE)('found: %s', (text) => {
    expect(scanEssentialNotice([text]).wording, text).not.toEqual([]);
  });
  it.each(PLAIN_NOTICE)('nothing inviting: %s', (text) => {
    expect(scanEssentialNotice([text]).wording, text).toEqual([]);
  });
});

/** Inviting texts of a CMS page: the verifier's list plus the same phrasings the notice scan knows. */
const INVITING_PAGE: string[] = [
  'Top up your balance.',
  'Try your luck on the wheel.',
  'Get started now',
  'Spin to win',
  'Place your bets now',
  'Jump back in',
  'Have a go',
  'Come on back and have a go.',
  'Hop in whenever you like.',
  'Go and enjoy yourself.',
  'Log in and have fun.',
  'Start a new session today.',
  'Head back to the lobby.',
  'Feeling lucky? Spin to win.',
  'Reload your balance.',
  'Refill your credits.',
  'Fancy a go on the wheel?',
  'Welcome back to the tables.',
  'Enjoy our games.',
  'Fresh start: place a bet.',
];
/** Descriptions of the product a public page really carries: nothing inviting. */
const PLAIN_PAGE: string[] = [
  'The welcome bonus is a locked balance of DEMO credits.',
  'You may return to the games after the cooling-off period.',
  'Enter the round number to verify a result.',
  'Take a break if play stops being fun.',
  'Set a deposit limit any time in Responsible gaming.',
  'A round closes at the time shown on the Pool page.',
  'Fortune Ring is a wheel game with a published paytable.',
  'Deposits are credited after three network confirmations.',
  'The leaderboard counts settled bets only.',
  'Reload the page if the table looks stale.',
  'Start by creating an account; the steps are listed below.',
  'Players must be 18 or older.',
  'Responsible gaming tools are available at any time.',
  'Prize pool 10,000.00 DEMO credits, top 20 paid.',
  'A missed day restarts the streak at day 1.',
  'Referral commission accrues on settled bets of referred players.',
];

describe('fx19 security#7: the public-page scan finds the invitations it missed and still describes freely', () => {
  it('the table is large enough to mean something', () => {
    expect(INVITING_PAGE.length).toBeGreaterThanOrEqual(20);
    expect(PLAIN_PAGE.length).toBeGreaterThanOrEqual(15);
  });
  it.each(INVITING_PAGE)('found: %s', (text) => {
    expect(scanPublicPageInvitation([text]), text).not.toEqual([]);
  });
  it.each(PLAIN_PAGE)('describes only: %s', (text) => {
    expect(scanPublicPageInvitation([text]), text).toEqual([]);
  });
});
