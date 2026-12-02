import { describe, expect, it } from 'vitest';

import {
  gameStatusRequestSchema,
  incidentCreateSchema,
  incidentUpdateSchema,
  maintenanceValueSchema,
  noticeValueSchema,
  publicTextProblem,
  webComponentWriteSchema,
} from '../src/schemas';

/**
 * Verify wave 3 pass 2 (fx12), security#5: ONE best-effort guard for every text an admin writes and a visitor can read. These are
 * the spellings the verifier named (all passed the old short-TLD filter) plus the usual neighbours.
 */
// built at run time so no literal looks like a real address: a 40-hex address, a 64-hex hash, a Solana-shaped base58 run
const HEX40 = '5290' + 'ab12cd34ef56'.repeat(3) + 'ee7f';
const HEX64 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'.repeat(2);
const BASE58_44 = 'DRpbCBMxVnDK7maPM5tGv6MvB3v1sRMC86PZ8okm21hy';
const BASE58_32 = 'HN7cABqLq46Es1jh92dQQisAq662SmxE';

const BAD: string[] = [
  // schemes and defanged schemes
  'Claim at https://phish.example/x',
  'visit http://evil.example',
  'hxxps://evil[.]example',
  'hxxp://evil.example',
  'ｈｔｔｐｓ://evil.example', // full-width
  'javascript:alert(1)',
  'data:text/html;base64,AAAA',
  'mailto:help@x',
  'ftp://files.example',
  'tg://resolve?domain=gp_help',
  'hxxps[:]//evil[.]example',
  // hosts of any TLD, with and without a path
  'visit evil.example/login',
  'bit.ly/3xYz',
  'Visit www.free-bonus.com now',
  'see pool-bonus.io for details',
  'evil.zip',
  'status.global-pool.support',
  'go to pool-help.xyz or pool-help.top',
  'update.We',
  // defanged dots
  'evil[.]example',
  'evil(.)example',
  'evil{.}example',
  'evil[dot]example',
  'evil (dot) example',
  'evil dot example slash x',
  'evil dot example',
  // dot look-alikes
  'evil。example', // ideographic full stop
  'evil｡example', // half-width ideographic full stop
  'evil．example', // full-width full stop
  'evil․example', // one dot leader
  // invisible characters inside
  'ev​il.exa‍mple',
  'ht​tps://evil.example',
  // handles and e-mail
  'Telegram: @gp_support_help',
  'write to @pool_support',
  'support@evil.example',
  'support[at]evil[dot]example',
  'support(at)evil.example',
  // addresses and hashes
  `Send to 0x${HEX40}`,
  `Send to ${HEX40}`,
  `0x 5290 ${HEX40.slice(4, 14)} ${HEX40.slice(14, 24)} ${HEX40.slice(24, 34)} ${HEX40.slice(34)}`, // spaces inside
  `0x\u200b${HEX40}`, // zero-width space inside
  `tx ${HEX64}`,
  `tx 0x${HEX64}`,
  `Refund to ${BASE58_44}`,
  `Refund to ${BASE58_32}`,
  `Refund to ${BASE58_44.slice(0, 15)} ${BASE58_44.slice(15, 30)} ${BASE58_44.slice(30)}`, // spaces inside
  'Refund to bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
  'TRX TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
  'Send to 1BoatSLRHtKNngkdXEeobR76b53LETtpyT',
];

const OK: string[] = [
  'Scheduled maintenance on Thursday 22:00-22:30 UTC.',
  'Deposits are slower than usual; balances are not affected.',
  'We saw 3.5 s latency, version 2.1 rolled out.',
  'Games are paused for a short upgrade.',
  'Paused while we check the seed chain. Rounds in progress can be finished.',
  'Orbit Rush is back at 18:30 UTC. Round 1,248 closes at 20:00.',
  'Resuming @ 18:30 UTC', // a lone @ is not a handle
  'Resumes @1800 UTC', // @ followed by digits only
  'Weekly limit resets every Monday, e.g. at 00:00 UTC.',
  'Data: 5 ms median, 12 ms p95.',
  'We expect the upgrade to be done by 14 Dec at 9 UTC, then everything resumes.', // letters and digits without a long random run
  'Rounds 1240 1241 1242 1243 1244 1245 1246 1247 1248 1249 settle late.', // a long run of digits is not a hash
  'Thanks for your patience.',
  'Your balance is not affected and withdrawals work as usual.',
];

describe('publicTextProblem (best effort, one guard for every public admin text)', () => {
  it('the table is large enough to mean something', () => {
    expect(BAD.length).toBeGreaterThanOrEqual(45);
  });

  it.each(BAD.map((s) => [s.length > 70 ? `${s.slice(0, 67)}…` : s, s] as [string, string]))('refused: %j', (_label, text) => {
    expect(publicTextProblem(text), text).not.toBeNull();
  });

  it.each(OK)('accepted: %j', (text) => {
    expect(publicTextProblem(text), text).toBeNull();
  });
});

describe('the guard is applied to every text a player can read', () => {
  const evil = 'Paused. Claim your refund at https://evil.example/claim or send funds to 0x5290abcdefabcdefabcdefabcdefabcdefabcdee7';
  const mfa = '123456';

  it('the game status publicMessage (G3) is checked — it had no check at all', () => {
    const base = { action: 'pause' as const, reason: 'Seed chain check', mfaCode: mfa };
    expect(gameStatusRequestSchema.safeParse({ ...base, publicMessage: evil }).success).toBe(false);
    expect(gameStatusRequestSchema.safeParse({ ...base, publicMessage: 'evil[.]example' }).success).toBe(false);
    expect(gameStatusRequestSchema.safeParse({ ...base, publicMessage: `Refund to ${BASE58_44}` }).success).toBe(false);
    expect(gameStatusRequestSchema.safeParse({ ...base, publicMessage: 'Paused for a short check. Rounds in progress can be finished.' }).success).toBe(true);
    expect(gameStatusRequestSchema.safeParse(base).success).toBe(true);
  });

  it('banner message, incident (title, summary, first update, update), web-component note and maintenance text', () => {
    const bad = 'evil dot example slash x';
    expect(noticeValueSchema.safeParse({ id: 'n1', kind: 'info', title: bad, message: 'Plain text.' }).success).toBe(false);
    expect(noticeValueSchema.safeParse({ id: 'n1', kind: 'info', title: 'T', message: bad }).success).toBe(false);
    expect(webComponentWriteSchema.safeParse({ status: 'degraded', note: bad, expectedVersion: null, reason: 'Note text', mfaCode: mfa }).success).toBe(false);
    const incident = { title: 'Delays', summary: 'Looking into it.', impact: 'minor', message: 'Looking into it.', reason: 'Incident text', mfaCode: mfa, idempotencyKey: 'k-12345678' };
    expect(incidentCreateSchema.safeParse(incident).success).toBe(true);
    for (const field of ['title', 'summary', 'message'] as const)
      expect(incidentCreateSchema.safeParse({ ...incident, [field]: 'Contact @gp_support_help' }).success, field).toBe(false);
    expect(incidentUpdateSchema.safeParse({ status: 'monitoring', message: 'See hxxps://evil[.]example', reason: 'Update text', mfaCode: mfa }).success).toBe(false);
    const maintenance = { active: false, title: 'Upgrade', message: 'We are upgrading.', startsAt: null, endsAt: null, affects: [] };
    expect(maintenanceValueSchema.safeParse(maintenance).success).toBe(true);
    expect(maintenanceValueSchema.safeParse({ ...maintenance, message: 'support@evil.example' }).success).toBe(false);
  });
});

// ── fx14 (verify3 security#6 / truth): IP literals, spaced hosts and schemes, phone numbers, secrets ──────────────────────────
describe('fx14 security#6: shapes the pass-2 guard let through (best effort, never a security boundary)', () => {
  const NEW_BAD: string[] = [
    // IPv4 / IPv6 literals, with port or path
    'Please go to 203.0.113.7/claim to restore access',
    'Open 203.0.113.7:8080 now',
    'Status moved to 198.51.100.23',
    '203 . 0 . 113 . 7',
    'Go to 2001:db8::1 now',
    'Use [2001:db8:0:0:0:0:0:1]:443',
    'Open 2001:db8:85a3:0:0:8a2e:370:7334',
    // spaces inside a host, a scheme or around the slash
    'Visit evil . example for details',
    'Visit evil .example for details',
    'visit evil. example/login',
    'h t t p s : / / evil . example',
    'h t t p : / / evil.example',
    'visit e v i l . c o m',
    'tinyurl com/abc',
    'go to pool help xyz/login',
    // phone number shapes
    'Call +44 7700 900123 to verify',
    'Call +1 (555) 123-4567',
    'WhatsApp +351 912 345 678',
    'Call 00 44 7700 900123',
    'Call (555) 123-4567',
    // requests for secrets
    'Enter your recovery phrase to continue',
    'Please send your seed phrase to support',
    'Share your private key so we can restore access',
    'Type your password to verify your account',
    'Send us your one-time code',
    'Read out the verification code you received',
    'Confirm your card number and cvv',
    // markup
    '<script>alert(1)</script>',
    'Click <a href="x">here</a>',
  ];
  it.each(NEW_BAD)('refused: %j', (text) => {
    expect(publicTextProblem(text), text).not.toBeNull();
  });

  const NEW_OK: string[] = [
    'Maintenance is done. We are back',
    'Status: all systems operational since 12:30:45 UTC',
    'Deposits delayed by about 30 minutes',
    'Version 2.4 of the terms applies',
    'Delay of +20 minutes expected',
    'Games resume at 20:00 UTC. Thank you',
    'Withdrawals are queued for up to 30 minutes.',
    'Orbit Rush is paused. Rounds in progress finish normally.',
    '1,000.00 DEMO credits',
    'Sign in again if you see an error. Do not share your password with anyone.',
    'Never share your recovery phrase with anyone, including us.'.replace('recovery phrase', 'password'),
    'Plan A B or C is not affected',
    'Updated 2026-12-02 20:00 UTC. Next update at 21:30.',
    'We expect 5 to 10 minutes of delay.',
    'Call the support team from your account page.',
  ];
  it.each(NEW_OK)('allowed: %j', (text) => {
    expect(publicTextProblem(text), text).toBeNull();
  });

  it('the new refusals carry their own message (the admin knows what to rewrite)', () => {
    expect(publicTextProblem('Open 203.0.113.7:8080 now')).toBe('IP addresses are not allowed in public status text');
    expect(publicTextProblem('Call +44 7700 900123')).toBe('Phone numbers are not allowed in public status text');
    expect(publicTextProblem('Enter your recovery phrase')).toBe('Requests for passwords, codes or recovery phrases are not allowed in public status text');
    expect(publicTextProblem('<b>Paused</b>')).toBe('HTML is not allowed in public status text');
  });

  it('is applied by the schemas that carry public text', () => {
    const base = { action: 'pause' as const, reason: 'Seed chain check', mfaCode: '123456' };
    expect(gameStatusRequestSchema.safeParse({ ...base, publicMessage: 'Please go to 203.0.113.7/claim to restore access' }).success).toBe(false);
    expect(gameStatusRequestSchema.safeParse({ ...base, publicMessage: 'Call +44 7700 900123' }).success).toBe(false);
    expect(gameStatusRequestSchema.safeParse({ ...base, publicMessage: 'Paused for a short check.' }).success).toBe(true);
  });
});
