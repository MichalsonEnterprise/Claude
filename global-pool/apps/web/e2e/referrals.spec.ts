/**
 * Referrals (key "referrals", PUB-11 · USR-R1…R5) against a running web (DEV MOCK auth) + API with the DEMO seed
 * (@nova.k = referrer NOVAK27 with 10 DEMO invitees and a seeded DEMO accrual: 48.85 on a fresh seed — 48.60 of history plus the three current-month sample rows
 * (runner#7) — so the specs read the available amount from the API instead of pinning it).
 *
 * Happy path: the public programme page + calculator → an invite link shows the (masked) inviter, saves the code on the
 * device and lets the visitor REMOVE it → a new player's sign-up form SHOWS the saved code (never silent) and attributes it
 * once → the member pages (overview, statistics, invited users — masked handles only, earnings, payouts) → a payout REQUEST
 * (confirmation unticked by default, 2FA step-up, idempotent, execution disabled) that is cancelled again.
 * Blocked/error paths: a player without KYC 2 / below the minimum sees the locked state; a break pauses requests (UI and
 * API); a failing API shows an error with Try again; an unknown invite code is refused; no page overflows at 390.
 *
 *   E2E_BASE_URL=http://localhost:3127 E2E_API_URL=http://localhost:4227 \
 *   E2E_PLAYER_FILE=/tmp/gp-referrals/creds/demo-player.json pnpm --filter @gp/web test:e2e -- e2e/referrals.spec.ts
 */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from './helpers/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const PLAYER_FILE =
  process.env.E2E_PLAYER_FILE ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../api/.dev/demo-player.json');
const uniq = () => Math.random().toString(36).slice(2, 10);
const NOVA_DID = 'did:privy:demo-nova-k';

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) — `offset` in steps. */
function totp(secretBase32: string, offset = 0): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = secretBase32.replace(/[\s=]/g, '').toUpperCase();
  let bits = '';
  for (const ch of clean) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const bytes = Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30) + offset));
  const h = createHmac('sha1', bytes).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, '0');
}

interface Player {
  did: string;
  token: string;
}

async function devToken(request: APIRequestContext, did: string): Promise<Player> {
  const tok = await request.post(`${API}/auth/dev/token`, { data: { did } });
  expect(tok.ok()).toBeTruthy();
  const { token } = (await tok.json()) as { token: string };
  return { did, token };
}

/** A fresh DEV MOCK player; `onboard: false` leaves them at the sign-up form. */
async function createPlayer(
  request: APIRequestContext,
  onboard: boolean,
): Promise<Player & { handle: string }> {
  const p = await devToken(request, `did:privy:e2e-ref-${uniq()}`);
  const headers = { authorization: `Bearer ${p.token}` };
  await request.post(`${API}/auth/session`, { headers });
  const handle = `e2e_${uniq()}`;
  if (onboard) {
    const res = await request.post(`${API}/auth/onboarding`, {
      headers,
      data: {
        handle,
        country: 'PT',
        consents: {
          ageConfirmed: true,
          jurisdictionConfirmed: true,
          termsAccepted: true,
          privacyAccepted: true,
          marketingOptIn: false,
        },
      },
    });
    expect(res.ok()).toBeTruthy();
  }
  return { ...p, handle };
}

async function signIn(page: Page, p: Player) {
  const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
  await page
    .context()
    .addCookies([{ name: 'privy-token', value: p.token, domain: base.hostname, path: '/' }]);
  await page.addInitScript((did) => {
    window.localStorage.setItem(
      'gp.devMockSession',
      JSON.stringify({ did, email: null, wallet: null }),
    );
    window.localStorage.setItem(
      'gp.cookieConsent',
      JSON.stringify({
        v: 1,
        at: '2026-12-01T00:00:00Z',
        functional: false,
        analytics: false,
        marketing: false,
      }),
    );
  }, p.did);
  await page.route('**/auth/new-device-alerts', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
}

const auth = (p: Player) => ({ authorization: `Bearer ${p.token}` });

async function noOverflow(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(0);
}

async function overview(request: APIRequestContext, p: Player) {
  const res = await request.get(`${API}/referrals/me`, { headers: auth(p) });
  expect(res.ok()).toBeTruthy();
  return (await res.json()) as {
    code: { code: string; link: string };
    kpis: { signUps: { total: number }; clicks: { total: number } };
    earnings: { available: string; inReview: string };
    attribution: { code: string; inviterMasked: string } | null;
  };
}

/** Whole-cent arithmetic for the expected amounts (BigInt: never a float, even in a test). */
const cents = (amount: string): bigint => {
  const [whole = '0', frac = ''] = amount.split('.');
  return BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0').slice(0, 2));
};
const minus = (a: string, b: string): string => {
  const v = cents(a) - cents(b);
  return `${v / 100n}.${String(v % 100n).padStart(2, '0')}`;
};

/** The 18+ confirmation (PUB-22) now also covers /affiliates, /r/<code> and the VIP / referral pages (verify2 privacy#2): pre-confirmed here, the gate itself is covered by gates.spec.ts. */
const AGE_OK = () => ({
  name: 'gp_age_ok',
  value: `${Math.floor(Date.now() / 1000)}.PT`,
  url: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
});

test.beforeEach(async ({ context }) => {
  await context.addCookies([AGE_OK()]);
});

test.describe('Referrals — DEMO credits only (PUB-11 · USR-R1…R5)', () => {
  test.setTimeout(300_000);

  test('public programme page: published terms, DEMO credits, interactive calculator', async ({
    page,
  }) => {
    await page.goto('/affiliates');
    await expect(
      page.getByRole('heading', {
        name: 'Earn 20% of the platform fees your players pay',
        level: 1,
      }),
    ).toBeVisible();
    await expect(
      page.getByText('Never a share of player losses, deposits or stakes.'),
    ).toBeVisible();
    await expect(
      page.getByText('Payout execution is disabled in this DEMO build.').first(),
    ).toBeVisible();
    await expect(
      page.getByText(/Media-partner plans .* are not offered in this DEMO build/),
    ).toBeVisible();

    // the published worked example: 40 players × 120 entries × 0.05 × 20 % = 48.00
    const result = page.getByTestId('calc-result');
    await expect(result).toContainText('48.00');
    // (retried until the page is hydrated: a fill before hydration is overwritten by the initial state)
    await expect(async () => {
      await page.getByTestId('calc-players').fill('10');
      await expect(result).toContainText('12.00', { timeout: 1500 });
    }).toPass({ timeout: 20_000 });
    await expect(async () => {
      await page.getByRole('button', { name: 'Established · 250 players' }).click();
      await expect(result).toContainText('300.00', { timeout: 1500 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByTestId('calc-players')).toHaveValue('250');
    // garbage input is ignored, never NaN
    await page.getByTestId('calc-entries').fill('abc');
    await expect(result).not.toContainText('NaN');
    await expect(page.getByText('Illustration only', { exact: false })).toBeVisible();

    await expect(
      page.getByRole('link', { name: 'Get your referral link' }).first(),
    ).toHaveAttribute('href', '/account/referrals');
    await expect(page.locator('#partner-terms')).toBeVisible();
    await noOverflow(page);
  });

  test('an invite link shows the masked inviter, saves the code on this device and lets the visitor remove it', async ({
    page,
    context,
  }) => {
    await page.goto('/r/NOVAK27?src=telegram');
    await expect(page.getByTestId('invite-title')).toContainText('invited you to GLOBAL POOL');
    await expect(page.getByTestId('invite-title')).toContainText('•••');
    await expect(page.getByTestId('invite-title')).not.toContainText('nova.k');
    await expect(page.getByTestId('invite-code')).toHaveText('NOVAK27');
    await expect(page.getByText('shared via Telegram')).toBeVisible();
    await expect(page.getByText('earns 20% of the 0.05 platform fee')).toBeVisible();
    await expect(page.getByTestId('invite-saved')).toBeVisible();
    // saved explicitly, as a first-party cookie
    await expect
      .poll(async () => (await context.cookies()).some((c) => c.name === 'gp_ref'))
      .toBe(true);
    const cookie = (await context.cookies()).find((c) => c.name === 'gp_ref')!;
    expect(cookie.sameSite).toBe('Lax');
    expect(decodeURIComponent(cookie.value)).toContain('NOVAK27');

    await page.getByTestId('invite-remove').click();
    await expect(page.getByTestId('invite-removed')).toBeVisible();
    await expect
      .poll(async () => (await context.cookies()).some((c) => c.name === 'gp_ref'))
      .toBe(false);
    await expect(page.getByTestId('invite-signup')).toBeVisible();
    await noOverflow(page);

    // an unknown code is refused plainly (and nothing is saved)
    await page.goto('/r/ZZZZ9999');
    await expect(page.getByText('This invite link isn’t valid')).toBeVisible();
    expect((await context.cookies()).some((c) => c.name === 'gp_ref')).toBe(false);
  });

  test('opening an invite link: a signed-out visitor gets the cookie and one click; a signed-in member with a finished account gets NEITHER (verify2 runner#7)', async ({
    page,
    request,
    browser,
  }) => {
    // signed out: one POST /referrals/clicks and the cookie, with the honest privacy line and no stray period
    const clicks: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/referrals/clicks')) clicks.push(r.url());
    });
    await page.goto('/r/NOVAK27?src=x');
    await expect(page.getByTestId('invite-saved')).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => clicks.length).toBe(1);
    const privacy = page.getByTestId('invite-privacy');
    await expect(privacy).toContainText('keyed hash of your network address, kept for fraud checks');
    await expect(privacy).not.toContainText('without personal data');
    await expect(privacy).toContainText('can see');
    // the closing period belongs to its sentence: the last paragraph's text ends "programme terms." inside ONE element
    const last = privacy.locator('p').last();
    expect((await last.innerText()).trim()).toMatch(/programme terms\.$/);
    expect(await last.evaluate((p) => [...p.childNodes].filter((n) => n.nodeType === 3 && n.textContent?.trim() === '.').length)).toBe(0);

    // a signed-in, onboarded member: nothing written, nothing counted, and the page does not say "Saved on this device"
    const member = await createPlayer(request, true);
    const ctx = await browser.newContext();
    await ctx.addCookies([AGE_OK()]);
    const mp = await ctx.newPage();
    const memberClicks: string[] = [];
    mp.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/referrals/clicks')) memberClicks.push(r.url());
    });
    await signIn(mp, member);
    await mp.goto('/r/NOVAK27?src=telegram');
    await expect(mp.getByText('A referral code can only be added when an account is created')).toBeVisible({ timeout: 60_000 });
    await expect(mp.getByTestId('invite-saved')).toHaveCount(0);
    await expect(mp.getByText(/^Saved on this device\./)).toHaveCount(0);
    await expect(mp.getByTestId('invite-privacy-member')).toContainText('nothing is written to this device');
    await mp.waitForTimeout(1500); // give a (wrong) deferred write or click time to happen
    expect((await ctx.cookies()).some((c) => c.name === 'gp_ref')).toBe(false);
    expect(memberClicks).toHaveLength(0);
    await ctx.close();
  });

  test('sign-up SHOWS the saved code, attributes it once; the inviter sees a masked row; an unknown code blocks nothing silently', async ({
    page,
    request,
    context,
  }) => {
    const nova = await devToken(request, NOVA_DID);
    const before = await overview(request, nova);

    // the code captured by an invite link opened on this device (first-party cookie)
    const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
    const cap = encodeURIComponent(
      JSON.stringify({ c: before.code.code, s: 'x', t: new Date().toISOString() }),
    );
    await context.addCookies([{ name: 'gp_ref', value: cap, domain: base.hostname, path: '/' }]);

    const fresh = await createPlayer(request, false);
    await signIn(page, fresh);
    await page.goto('/onboarding');
    await expect(
      page.getByRole('heading', { name: 'Finish setting up your account' }),
    ).toBeVisible();

    // the code is visible in an editable field, never pre-ticked consents, inviter shown masked
    const field = page.getByTestId('referral-code-input');
    await expect(field).toHaveValue(before.code.code);
    await expect(page.getByText(/Invited by @.*•••/)).toBeVisible();
    await expect(page.getByText('saved from your invite link (X)')).toBeVisible();
    for (const box of await page.getByRole('checkbox').all()) await expect(box).not.toBeChecked();

    // a wrong code is refused with a field error and nothing is attributed
    await field.fill('NOSUCH99');
    await expect(page.getByText('We don’t recognise this code')).toBeVisible();
    await page.getByLabel('Public handle').fill(fresh.handle);
    await page.getByLabel('Date of birth').fill('1994-03-14');
    await page.getByRole('checkbox', { name: /I accept the Terms of Service/ }).click();
    await page.getByRole('checkbox', { name: /I am 18 or older/ }).click();
    const trigger = page.getByLabel('Country of residence');
    if ((await trigger.textContent())?.includes('Choose your country')) {
      await trigger.click();
      await page.getByRole('option', { name: 'Portugal' }).click();
    }
    await page.getByRole('button', { name: 'Finish setup' }).first().click();
    await expect(page.getByText(/not valid — check it, or clear the box/)).toBeVisible();

    // fix it: the saved code is attributed exactly once
    await field.fill(before.code.code);
    await page.getByRole('button', { name: 'Finish setup' }).first().click();
    await expect(page.getByRole('heading', { name: 'You’re all set' })).toBeVisible();
    await expect
      .poll(async () => (await context.cookies()).some((c) => c.name === 'gp_ref'))
      .toBe(false);

    const mine = await overview(request, fresh);
    expect(mine.attribution).toMatchObject({ code: before.code.code });
    expect(mine.attribution!.inviterMasked).toMatch(/^@.+•••/);
    const after = await overview(request, nova);
    expect(after.kpis.signUps.total).toBe(before.kpis.signUps.total + 1);

    // the referrer's list shows the new sign-up masked (never the real handle)
    const list = await request.get(`${API}/referrals/invited?pageSize=50`, { headers: auth(nova) });
    const body = (await list.json()) as { items: { handleMasked: string; status: string }[] };
    expect(JSON.stringify(body)).not.toContain(fresh.handle);
    expect(body.items.some((i) => i.status === 'unverified' || i.status === 'under_review')).toBe(
      true,
    );
    // the invited player's own page says who invited them
    await page.goto('/account/referrals');
    await expect(page.getByTestId('attribution-note')).toContainText(before.code.code);
  });

  test('member pages: link & overview, statistics, invited users (masked), earnings, payouts — real rows, DEMO credits', async ({
    page,
    request,
  }) => {
    const nova = await devToken(request, NOVA_DID);
    await signIn(page, nova);

    // USR-R1
    await page.goto('/account/referrals');
    await expect(page.getByRole('heading', { name: 'Refer friends', level: 1 })).toBeVisible();
    await expect(page.getByTestId('referral-code')).toContainText('NOVAK27');
    await expect(page.getByTestId('referral-link')).toContainText('/r/NOVAK27');
    // the link is one this visitor can open (verify2 runner#13): when the API hands out its localhost default, the page
    // shows its own origin instead (here the web runs on another port than the API's APP_URL says)
    const apiLink = (await overview(request, nova)).code;
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(apiLink.link)) {
      await expect(page.getByTestId('referral-link')).toHaveText(`${new URL(page.url()).origin}/r/NOVAK27`);
    }
    await expect(page.getByRole('link', { name: 'Telegram' })).toHaveAttribute(
      'href',
      /t\.me\/share\/url\?url=.*src%3Dtelegram/,
    );
    await page.getByRole('button', { name: 'QR code' }).click();
    await expect(page.getByRole('img', { name: /QR code for your invite link/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('earnings-composition')).toContainText('= 0.00 paid out');
    await expect(
      page.getByText('Payout execution is disabled in this DEMO build').first(),
    ).toBeVisible();
    await expect(page.getByTestId('kpi-signups')).toBeVisible();

    // USR-R2 statistics: switching the period refetches
    await page.getByRole('link', { name: 'Statistics' }).first().click();
    await expect(page).toHaveURL(/\/account\/referrals\/statistics/);
    await expect(
      page.getByRole('heading', { name: 'Referral statistics', level: 1 }),
    ).toBeVisible();
    await expect(page.getByTestId('funnel')).toContainText('From click to player');
    await page.getByRole('tab', { name: '90 days' }).click();
    await expect(page.getByText(/Showing the last 90 days/)).toBeVisible();
    await expect(page.getByTestId('channels')).toBeVisible();

    // USR-R3 invited users: masked handles only, search matches the VISIBLE part only
    await page.getByRole('link', { name: 'Invited users' }).first().click();
    await expect(page.getByRole('heading', { name: 'Invited users', level: 1 })).toBeVisible();
    await expect(page.getByTestId('privacy-note')).toContainText('activity totals only');
    const handles = page.getByTestId('invited-handle');
    await expect(handles.first()).toContainText('•••');
    for (const real of ['juno88', 'pixelfox', 'tidewalker', 'zephyr21', 'halcyon', 'northwind']) {
      await expect(page.getByText(real, { exact: false })).toHaveCount(0);
    }
    await page.getByPlaceholder('Search by handle…').fill('ju');
    await expect(page.getByTestId('invited-row')).toHaveCount(1);
    await page.getByPlaceholder('Search by handle…').fill('juno88');
    await expect(page.getByText('No player matches that search')).toBeVisible();
    await page.getByPlaceholder('Search by handle…').fill('');
    await page.getByRole('tab', { name: /Unverified/ }).click();
    await expect(page.getByText('Awaiting KYC').first()).toBeVisible();

    // USR-R4 earnings: reconciliation + by-round rows (seeded DEMO history + a REAL pending round)
    await page.getByRole('link', { name: 'Earnings' }).first().click();
    await expect(page.getByRole('heading', { name: 'Affiliate earnings', level: 1 })).toBeVisible();
    const seededAvailable = (await overview(request, nova)).earnings.available;
    await expect(page.getByTestId('reconciliation')).toContainText(`${seededAvailable} available`);
    await expect(page.getByTestId('worked-example')).toContainText('× your share');
    await expect(page.getByTestId('rounds-table')).toContainText('Round #');
    await expect(page.getByTestId('monthly-chart')).toBeVisible();

    // USR-R5 payouts: the seeded DEMO request is listed; nothing is ever "Paid"
    await page.getByRole('link', { name: 'Payouts' }).first().click();
    await expect(page.getByRole('heading', { name: 'Payouts', level: 1 })).toBeVisible();
    await expect(page.getByTestId('payout-available')).toContainText(seededAvailable);
    await expect(page.getByTestId('execution-disabled')).toBeVisible();
    await expect(page.getByTestId('payout-history')).toContainText('PO-0351');
    await expect(page.getByTestId('payout-history')).toContainText(
      'Paid out in total · 0.00 DEMO credits',
    );
    for (const id of ['payout-summary', 'payout-rules', 'payout-history'])
      await expect(page.getByTestId(id)).not.toContainText('USDT');
    await noOverflow(page);
  });

  test('a payout REQUEST: confirmation unticked, 2FA step-up, DEMO credits reserved, execution disabled — then cancelled', async ({
    page,
    request,
  }) => {
    const secret = (JSON.parse(readFileSync(PLAYER_FILE, 'utf8')) as { totpSecret: string })
      .totpSecret;
    const nova = await devToken(request, NOVA_DID);
    // start clean: cancel an open request left by an earlier run
    const view = (await (
      await request.get(`${API}/referrals/payouts`, { headers: auth(nova) })
    ).json()) as { openRequest: { id: string } | null };
    if (view.openRequest)
      await request.post(`${API}/referrals/payouts/${view.openRequest.id}/cancel`, {
        headers: auth(nova),
        data: { idempotencyKey: `e2e-c-${uniq()}` },
      });
    const wallet: unknown = await (
      await request.get(`${API}/wallet/balances`, { headers: auth(nova) })
    ).json();
    // the seeded accrual is read, not pinned: the current-month sample rows change it from month to month
    const available = (await overview(request, nova)).earnings.available;

    await signIn(page, nova);
    await page.goto('/account/referrals/payouts');
    const open = page.getByTestId('request-payout');
    await expect(open).toBeEnabled();
    await open.click();
    const dialog = page.getByTestId('payout-dialog');
    await expect(dialog.getByRole('heading', { name: 'Request affiliate payout' })).toBeVisible();

    // never pre-ticked: Continue stays disabled until the confirmation is ticked and the amount is valid
    const confirm = dialog.getByRole('checkbox');
    await expect(confirm).not.toBeChecked();
    const cont = dialog.getByTestId('payout-continue');
    await expect(cont).toBeDisabled();
    // validation: below the minimum and above the available commission
    const amount = dialog.getByTestId('payout-amount');
    await amount.fill('12');
    await expect(dialog.getByText('The minimum is 20.00 DEMO credits.')).toBeVisible();
    await amount.fill('9999');
    await expect(dialog.getByText(/You can request up to/)).toBeVisible();
    await amount.fill('25');
    await expect(dialog.getByText(/minimum is|up to/)).toHaveCount(0);
    await confirm.click();
    await expect(cont).toBeEnabled();
    await expect(
      dialog.getByText('Payout execution is disabled in this DEMO build.'),
    ).toBeVisible();

    // 2FA step-up (single use), then the request is filed
    await cont.click();
    await expect(page.getByText('Your anti-phishing code', { exact: true })).toBeVisible();
    await page.getByLabel('Authenticator code').fill(totp(secret, 1));
    const success = page.getByTestId('payout-success');
    await expect(success).toBeVisible();
    await expect(page.getByRole('heading', { name: /Request PO-\d+ filed/ })).toBeVisible();
    await expect(success).toContainText('25.00 DEMO credits reserved');
    // the success note describes the review that exists (verify wave 3, claim d): two admins, approve or reject, nothing paid
    await expect(success).toContainText('Two admins review it in the DEMO admin console');
    await expect(success).toContainText('an approval only marks it approved and nothing is paid');
    await expect(success).toContainText('while it is still Requested');
    await expect(success).not.toContainText(/no review queue|recorded only|within \d+ hours/i);
    await dialog.getByRole('button', { name: 'Done' }).click();

    // listed as an open request; a second one is blocked; the amount left the available commission
    const row = page.getByTestId('payout-row').first();
    await expect(row).toHaveAttribute('data-status', 'requested');
    await expect(row).toContainText('25.00');
    // the row says what is true: waiting for a two-admin review, nothing paid, cancel releases the amount (claim d)
    await expect(row).toContainText('Requested — waiting for a review by two admins');
    await expect(row).toContainText('Nothing is paid in this DEMO build');
    await expect(row).not.toContainText(/recorded only|no review queue|within \d+ hours/i);
    await expect(page.getByTestId('payout-available')).toContainText(minus(available, '25.00'));
    await expect(page.getByTestId('request-payout')).toBeDisabled();
    await expect(page.getByTestId('req-open_request')).toBeVisible();
    const after = await overview(request, nova);
    expect(after.earnings.inReview).toBe('25.00');
    // USDT wallet balances are untouched
    expect(
      await (await request.get(`${API}/wallet/balances`, { headers: auth(nova) })).json(),
    ).toEqual(wallet);

    // cancel: the amount is available again
    await row.getByRole('button', { name: 'Cancel request' }).click();
    await expect(page.getByTestId('payout-available')).toContainText(available);
    await expect(page.getByTestId('payout-row').first()).toHaveAttribute(
      'data-status',
      'cancelled',
    );
    await expect(page.getByTestId('request-payout')).toBeEnabled();
  });

  test('blocked states: no KYC 2 / below the minimum → locked; a break pauses requests in the UI and the API', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, true);
    await signIn(page, p);
    await page.goto('/account/referrals/payouts');
    await expect(page.getByTestId('payout-locked')).toContainText(
      'Payouts unlock at KYC Level 2 and 20.00 DEMO credits',
    );
    await expect(page.getByTestId('request-payout')).toBeDisabled();
    await expect(page.getByTestId('req-minimum')).toHaveAttribute('data-met', 'false');
    await expect(page.getByTestId('req-kyc')).toHaveAttribute('data-met', 'false');
    await expect(page.getByRole('link', { name: 'Verify identity' })).toHaveAttribute(
      'href',
      '/account/kyc',
    );
    await expect(page.getByText('No payout requests yet')).toBeVisible();

    // an empty account: zero numbers, a "get your link" call to action, no fabricated rows
    await page.goto('/account/referrals/invited');
    await expect(page.getByText('Nobody has joined with your link yet')).toBeVisible();
    await page.goto('/account/referrals/earnings');
    await expect(page.getByText('No rounds with commission yet')).toBeVisible();

    // a break pauses payout requests (server-side too) and the pages say why
    const brk = await request.post(`${API}/responsible-gaming/cooling-off`, {
      headers: auth(p),
      data: { duration: '24h', confirm: true },
    });
    expect(brk.ok()).toBeTruthy();
    const refused = await request.post(`${API}/referrals/payouts`, {
      headers: auth(p),
      data: {
        amount: '25.00',
        confirmTerms: true,
        idempotencyKey: `e2e-${uniq()}${uniq()}`,
        totpCode: '123456',
      },
    });
    expect(refused.status()).toBe(403);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
      'SELF_EXCLUDED',
    );
    await page.goto('/account/referrals');
    await expect(page.getByTestId('referral-blocked')).toContainText('You are on a break');
    await expect(page.getByTestId('referral-blocked')).not.toContainText(/withdraw/i);
  });

  test('a failing API shows an error with Try again (no raw text), and the pages recover', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, true);
    await signIn(page, p);
    let fail = true;
    await page.route('**/referrals/me', (r) =>
      fail
        ? r.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({
              error: { code: 'INTERNAL_ERROR', message: 'boom', statusCode: 500 },
            }),
          })
        : r.continue(),
    );
    await page.goto('/account/referrals');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/INTERNAL_ERROR|boom|undefined/)).toHaveCount(0);
    fail = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByTestId('referral-code')).toBeVisible();
  });

  test('390 px: every screen fits without horizontal scroll and keeps 44 px touch targets for primary actions', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const nova = await devToken(request, NOVA_DID);
    await signIn(page, nova);
    for (const path of [
      '/affiliates',
      '/r/NOVAK27',
      '/account/referrals',
      '/account/referrals/statistics',
      '/account/referrals/invited',
      '/account/referrals/earnings',
      '/account/referrals/payouts',
    ]) {
      await page.goto(path);
      await expect(page.locator('h1').first()).toBeVisible();
      await noOverflow(page);
    }
    // the primary action is a comfortable target
    await page.goto('/account/referrals/payouts');
    const box = await page.getByTestId('request-payout').boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    // the request form is a bottom sheet on phones
    await page.getByTestId('request-payout').click();
    const sheet = page.getByTestId('payout-dialog');
    await expect(sheet).toBeVisible();
    const sb = await sheet.boundingBox();
    expect(sb!.y + sb!.height).toBeGreaterThanOrEqual(840);
    await noOverflow(page);
  });
});
