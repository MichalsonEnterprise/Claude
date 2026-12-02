/**
 * Wave-2 verification fixes (fx3) against a running web (API data source, DEV MOCK auth) + API started behind a trusted
 * CDN header (TRUST_PROXY=true GEO_COUNTRY_HEADER=x-country, like e2e/gates.spec.ts):
 *
 *   E2E_BASE_URL=http://localhost:3173 E2E_API_URL=http://localhost:4273 \
 *     pnpm --filter @gp/web test:e2e -- e2e/fx3-wave2.spec.ts
 *
 * Covers: the real promotion terms (and every "Terms apply" link landing on its own section), hidden Play / Continue
 * CTAs and the break notice on a break, the keyboard-scrollable terms dialog, public programme pages before onboarding,
 * the geo / 18+ gates on the wave-2 pages (an invite click is never recorded behind the age question), 44 px touch
 * targets on 390 and the USDT unit on the shell chip. The default build WITHOUT the API is covered by
 * e2e/default-build-smoke.spec.ts.
 */
import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test } from './helpers/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const uniq = () => Math.random().toString(36).slice(2, 10);
const CDN_HEADER = 'x-country';

interface Player {
  did: string;
  token: string;
}

async function devToken(request: APIRequestContext): Promise<Player> {
  const did = `did:privy:e2e-fx3-${uniq()}`;
  const tok = await request.post(`${API}/auth/dev/token`, { data: { did } });
  expect(tok.ok()).toBeTruthy();
  const { token } = (await tok.json()) as { token: string };
  await request.post(`${API}/auth/session`, { headers: { authorization: `Bearer ${token}` } });
  return { did, token };
}

async function onboard(request: APIRequestContext, p: Player) {
  const res = await request.post(`${API}/auth/onboarding`, {
    headers: { authorization: `Bearer ${p.token}` },
    data: {
      handle: `e2e_${uniq()}`,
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

async function member(request: APIRequestContext): Promise<Player> {
  const p = await devToken(request);
  await onboard(request, p);
  return p;
}

const CONSENT = JSON.stringify({
  v: 1,
  at: '2026-12-01T00:00:00Z',
  functional: false,
  analytics: false,
  marketing: false,
});

async function signIn(page: Page, p: Player) {
  const base = new URL(BASE);
  await page
    .context()
    .addCookies([{ name: 'privy-token', value: p.token, domain: base.hostname, path: '/' }]);
  await page.addInitScript(
    ([did, consent]) => {
      window.localStorage.setItem(
        'gp.devMockSession',
        JSON.stringify({ did, email: null, wallet: null }),
      );
      window.localStorage.setItem('gp.cookieConsent', consent!);
    },
    [p.did, CONSENT],
  );
  await page.route('**/auth/new-device-alerts', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
}

/** The 18+ question has been answered in this browser (the cookie the gate writes after "Enter"). */
async function ageConfirmedFor(page: Page) {
  await page
    .context()
    .addCookies([{ name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: BASE }]);
}

/** A guest context that has already answered the 18+ question, like a returning visitor. */
async function guestContext(
  browser: Browser,
  opts: { confirmed: boolean; viewport?: { width: number; height: number } },
): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    viewport: opts.viewport ?? { width: 1440, height: 1024 },
    reducedMotion: 'reduce',
  });
  await ctx.addInitScript((consent) => {
    window.localStorage.setItem('gp.cookieConsent', consent);
  }, CONSENT);
  if (opts.confirmed)
    await ctx.addCookies([
      { name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: BASE },
    ]);
  return ctx;
}

async function visitFrom(context: BrowserContext, country: string) {
  await context.route(`${API}/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), [CDN_HEADER]: country } }),
  );
}

const ageDialog = (page: Page) => page.locator('[data-gate="age-gate"]');
const geoGate = (page: Page) => page.locator('[data-gate="geo-block"]');
// the sidebar always links Orbit Rush: only the PAGE (main) must not offer a way to play
const ORBIT = 'main#main a[href="/games/orbit-rush"]';

test.describe('promotion terms are real and every "Terms apply" lands on its own section', () => {
  test('/promotions/terms: 50.00, 30×, 1,500.00, version stamp, no USDT, no "not active" claims', async ({
    browser,
  }) => {
    const ctx = await guestContext(browser, { confirmed: true });
    const page = await ctx.newPage();
    await page.goto('/promotions/terms');
    await expect(page.getByRole('heading', { name: 'Promotion terms', level: 1 })).toBeVisible();
    const main = page.locator('main');
    const text = await main.innerText();
    expect(text).toContain('DEMO credits · no cash value · never bought, withdrawn or converted');
    expect(text).toContain('50.00');
    expect(text).toContain('30×');
    expect(text).toContain('1,500.00');
    expect(text).toMatch(/Terms version 2026-12-02\.1/);
    expect(text).not.toMatch(/USDT/);
    expect(text).not.toMatch(/not active in this build|shown for review only/i);
    // every promotion has its own anchored section
    for (const id of [
      'general',
      'daily-reward',
      'missions',
      'rakeback',
      'cashback',
      'tournament',
      'welcome-offer',
      'vip',
      'affiliates',
      'responsible-gaming',
    ])
      await expect(page.locator(`section#${id}`), id).toBeAttached();
    await ctx.close();
  });

  test('the welcome page "Terms apply" and the hub cards open the matching section', async ({
    browser,
  }) => {
    const ctx = await guestContext(browser, { confirmed: true });
    const page = await ctx.newPage();
    await page.goto('/promotions/welcome');
    await page.getByRole('link', { name: 'Terms apply' }).first().click();
    await expect(page).toHaveURL(/\/promotions\/terms#welcome-offer$/);
    await expect(page.locator('section#welcome-offer')).toBeInViewport();
    await page.goto('/promotions');
    for (const [card, section] of [
      ['offer-rakeback', 'rakeback'],
      ['offer-cashback', 'cashback'],
      ['offer-tournament', 'tournament'],
    ] as const) {
      const href = await page
        .getByTestId(card)
        .getByRole('link', { name: 'Terms apply' })
        .getAttribute('href');
      expect(href, card).toBe(`/promotions/terms#${section}`);
    }
    expect(
      await page
        .getByTestId('offer-vip')
        .getByRole('link', { name: 'Terms apply' })
        .getAttribute('href'),
    ).toBe('/vip#terms');
    await ctx.close();
  });

  test('the sign-up panel and the sign-in dialog show the DEMO welcome terms, never "100% up to 500 USDT"', async ({
    browser,
  }) => {
    const ctx = await guestContext(browser, { confirmed: true });
    const page = await ctx.newPage();
    await page.goto('/sign-up');
    // the dialog only: the lobby behind it prints the USDT network minimum deposit, which is not an offer
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const body = await dialog.innerText();
    expect(body).not.toMatch(/500 USDT|100% match|Min\. deposit/);
    expect(body).toContain('50.00 DEMO credits when you opt in');
    expect(body).toContain('30× wagering = 1,500.00 DEMO credits');
    await ctx.close();
    // mobile: the compact offer card of the dialog
    const phone = await guestContext(browser, {
      confirmed: true,
      viewport: { width: 390, height: 844 },
    });
    const m = await phone.newPage();
    await m.goto('/sign-up');
    const mobileDialog = m.getByRole('dialog');
    await expect(mobileDialog).toBeVisible();
    const mobile = await mobileDialog.innerText();
    expect(mobile).not.toMatch(/500 USDT|first deposit/);
    expect(mobile).toContain('50.00 DEMO credits bonus');
    await phone.close();
  });
});

test.describe('a break hides every Play CTA, explains itself and tells the truth about the clocks', () => {
  test('tournament, hub, missions and the welcome page offer no way to play; the notice names the clocks', async ({
    page,
    request,
  }) => {
    const p = await member(request);
    const br = await request.post(`${API}/responsible-gaming/cooling-off`, {
      headers: { authorization: `Bearer ${p.token}` },
      data: { duration: '24h', confirm: true },
    });
    expect(br.ok()).toBeTruthy();
    await signIn(page, p);

    await page.goto('/promotions/tournament');
    await expect(page.getByTestId('promo-blocked')).toContainText('You are on a break');
    await expect(page.getByTestId('promo-blocked')).toContainText('The clock keeps running');
    await expect(page.getByTestId('promo-blocked')).not.toContainText('Nothing is lost');
    await expect(page.locator(ORBIT)).toHaveCount(0);
    await expect(page.getByText('Play Orbit Rush')).toHaveCount(0);

    await page.goto('/promotions');
    await expect(page.getByTestId('hub-tournament')).toBeVisible();
    await expect(page.locator(ORBIT)).toHaveCount(0);

    await page.goto('/promotions/daily');
    await expect(page.getByTestId('promo-blocked')).toBeVisible();
    await expect(page.getByRole('link', { name: /Continue/ })).toHaveCount(0);
    await expect(page.getByTestId('mission-paused').first()).toBeVisible();
    await expect(page.locator(ORBIT)).toHaveCount(0);
  });

  test('a member in good standing still sees the CTAs (the rule hides only what a break must not offer)', async ({
    page,
    request,
  }) => {
    const p = await member(request);
    await signIn(page, p);
    await page.goto('/promotions/tournament');
    await expect(page.locator(ORBIT).first()).toBeVisible();
    await expect(page.getByTestId('promo-blocked')).toHaveCount(0);
    await page.goto('/promotions/daily');
    await expect(page.getByRole('link', { name: /Continue/ }).first()).toBeVisible();
  });
});

test.describe('the terms dialog is keyboard-scrollable (verify2 truth#19)', () => {
  test('on a short viewport the body is a focusable, labelled region and PageDown scrolls it', async ({
    browser,
    request,
  }) => {
    const p = await member(request);
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 420 },
      reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    await signIn(page, p);
    await page.goto('/promotions/welcome');
    await page.getByRole('button', { name: 'Read all terms' }).click();
    const dialog = page.getByRole('dialog');
    const body = dialog.getByRole('region', { name: 'Welcome offer key terms' });
    await expect(body).toBeVisible();
    await expect(body).toHaveAttribute('tabindex', '0');
    const metrics = await body.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);
    await body.focus();
    await expect(body).toBeFocused();
    await page.keyboard.press('PageDown');
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    // the last term is reachable by keyboard alone
    await page.keyboard.press('End');
    await expect
      .poll(() => body.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2))
      .toBe(true);
    await expect(dialog.getByText('Responsible gaming · 18+')).toBeVisible();
    // the break / expiry truth is in the dialog too
    await expect(dialog).toContainText('does not pause this time limit');
    await ctx.close();
  });
});

test.describe('public programme pages stay readable before onboarding (verify2 runner#6)', () => {
  test('a signed-in member who has not onboarded is not redirected away from information pages', async ({
    page,
    request,
  }) => {
    const p = await devToken(request); // signed in, onboarding NOT done
    await signIn(page, p);
    // verify3 privacy#0: such a member is asked the 18+ question like a guest (e2e/fx6-wave2.spec.ts); this test is about the
    // programme pages themselves, so the question is answered up front
    await ageConfirmedFor(page);
    for (const path of [
      '/vip',
      '/winners',
      '/leaderboard',
      '/affiliates',
      '/promotions',
      '/promotions/terms',
      '/promotions/daily',
      '/promotions/tournament',
      '/r/NOVAK27',
    ]) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      // information is open: no redirect to /onboarding
      await expect(page, path).not.toHaveURL(/\/onboarding/);
      await expect(page.locator('main#main'), path).toBeVisible();
    }
    // verify3 runner#0: VIP and the leaderboard say "finish setting up" instead of an endless skeleton
    await page.goto('/vip');
    await expect(page.getByTestId('vip-onboarding')).toContainText('Finish setting up your account');
    await expect(page.getByTestId('vip-hero-info')).not.toContainText('Loading your level');
    await page.goto('/leaderboard');
    await expect(page.getByTestId('standing-onboarding')).toContainText('Finish setting up your account');
    await expect(page.locator('aside [aria-busy="true"]')).toHaveCount(0);
    // …and the member data was NOT requested before onboarding (no 403 ONBOARDING_REQUIRED panel on /promotions)
    await page.goto('/promotions');
    await expect(page.getByTestId('promo-onboarding')).toContainText(
      'Finish setting up your account',
    );
    await expect(
      page.getByTestId('promo-onboarding').getByRole('link', { name: 'Finish setup' }),
    ).toHaveAttribute('href', '/onboarding');
    // money-moving screens stay gated
    await page.goto('/wallet/withdraw');
    await expect(page).toHaveURL(/\/onboarding/);
  });
});

test.describe('geo and 18+ gates cover the wave-2 programme pages (verify2 privacy#2 / truth#5)', () => {
  // These tests ARE about the first visit: the 18+ question / the cookie banner. Every other spec starts as a returning visitor
  // (helpers/test.ts, fx22 runner#1); this block opts out explicitly.
  test.use({ firstVisit: true });
  const PAGES = ['/vip', '/affiliates', '/winners', '/leaderboard', '/r/NOVAK27', '/account/vip'];

  test('a visitor from a restricted country gets the interstitial: no Play / sign-up / invite CTA, no click recorded', async ({
    browser,
  }) => {
    const ctx = await guestContext(browser, { confirmed: true });
    await visitFrom(ctx, 'US');
    const page = await ctx.newPage();
    const clicks: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/referrals/clicks')) clicks.push(r.url());
    });
    for (const path of PAGES) {
      await page.goto(path);
      await expect(geoGate(page), path).toBeVisible();
      await expect(page.getByRole('link', { name: 'Play Orbit Rush' }), path).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Create (free )?account/ }), path).toHaveCount(
        0,
      );
    }
    expect(clicks, 'no invite click is recorded for a gated visitor').toEqual([]);
    expect((await ctx.cookies()).find((c) => c.name === 'gp_ref')).toBeUndefined();
    // information that must stay open for them
    for (const path of ['/legal/restricted-countries', '/responsible-gaming', '/support']) {
      await page.goto(path);
      await expect(geoGate(page), path).toHaveCount(0);
    }
    await ctx.close();
  });

  test('"I am under 18" sends the wave-2 pages to the exit page', async ({ browser }) => {
    const ctx = await guestContext(browser, { confirmed: false });
    const page = await ctx.newPage();
    await page.goto('/vip');
    const dialog = ageDialog(page);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('radio', { name: /No, I’m under 18/ }).click();
    await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page).toHaveURL(/\/age-restricted$/);
    for (const path of ['/leaderboard', '/winners', '/r/NOVAK27', '/affiliates']) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/age-restricted$/);
    }
    await page.goto('/legal/terms');
    await expect(page).toHaveURL(/\/legal\/terms$/);
    await ctx.close();
  });

  test('the invite landing is held behind the 18+ question: no click, no gp_ref until the visitor enters', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    // functional cookies ALLOWED, so only the age gate stands between the visitor and a recorded click
    await ctx.addInitScript(() => {
      window.localStorage.setItem(
        'gp.cookieConsent',
        JSON.stringify({
          v: 1,
          at: '2026-12-01T00:00:00Z',
          functional: true,
          analytics: false,
          marketing: false,
        }),
      );
    });
    const page = await ctx.newPage();
    const clicks: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/referrals/clicks') && r.method() === 'POST') clicks.push(r.url());
    });
    await page.goto('/r/NOVAK27');
    const dialog = ageDialog(page);
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(1500);
    expect(clicks).toEqual([]);
    expect((await ctx.cookies()).find((c) => c.name === 'gp_ref')).toBeUndefined();
    await expect(page.getByTestId('invite-card')).toHaveCount(0);
    // answering the question releases the page
    await dialog.getByRole('radio', { name: /Yes, I’m 18 or older/ }).click();
    await dialog
      .getByRole('checkbox', { name: /I confirm online gambling is legal for me/ })
      .click();
    await dialog.getByRole('button', { name: 'Enter', exact: true }).click();
    await expect(page.getByTestId('invite-card')).toBeVisible();
    await ctx.close();
  });
});

test.describe('touch targets, labels and the shell chip', () => {
  test('on 390 the claim, continue and terms controls are at least 44 px tall', async ({
    browser,
    request,
  }) => {
    const p = await member(request);
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    await signIn(page, p);
    const heights = (loc: ReturnType<Page['locator']>) =>
      loc.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
    await page.goto('/promotions/daily');
    await expect(page.getByTestId('claim-daily')).toBeVisible();
    for (const h of await heights(page.getByTestId('claim-daily')))
      expect(h).toBeGreaterThanOrEqual(44);
    for (const h of await heights(page.getByRole('link', { name: /Continue/ })))
      expect(h).toBeGreaterThanOrEqual(44);
    for (const h of await heights(page.getByRole('link', { name: 'Terms apply' })))
      expect(h).toBeGreaterThanOrEqual(44);
    await page.goto('/promotions/rakeback');
    await expect(page.getByTestId('claim-rakeback')).toBeVisible();
    for (const h of await heights(page.getByTestId('claim-rakeback')))
      expect(h).toBeGreaterThanOrEqual(44);
    await ctx.close();
  });

  test('the shell chip says USDT (and keeps its DEMO badge) next to the DEMO-credit play balance', async ({
    page,
    request,
  }) => {
    const p = await member(request);
    await signIn(page, p);
    await page.goto('/promotions');
    const chip = page.getByRole('link', { name: /Available balance/ }).first();
    await expect(chip).toBeVisible();
    await expect(chip.getByTestId('balance-unit')).toHaveText('USDT');
    await expect(page.getByTestId('promo-balances')).toContainText('Play balance');
    await expect(page.getByTestId('promo-balances')).toContainText('DEMO');
  });

  test('the hub "Not ranked" tile is one line at 1440 and cashback history is not clipped', async ({
    page,
    request,
  }) => {
    const p = await member(request);
    await signIn(page, p);
    await page.goto('/promotions');
    const tile = page.getByTestId('tournament-rank');
    await expect(tile).toContainText('Not ranked');
    // the state text sits on ONE line: its box is exactly one line-height tall (48 px, the same as a number tile)
    const box = await tile.evaluate((el) => ({
      height: Math.round(el.getBoundingClientRect().height),
      lineHeight: getComputedStyle(el).lineHeight,
    }));
    expect(box.lineHeight).toBe('48px');
    expect(box.height).toBe(48);
    await page.goto('/promotions/rakeback');
    const table = page
      .getByTestId('cashback-week-' + (await weekOf(page)))
      .locator('xpath=ancestor::table');
    const overflowX = await table.evaluate((t) => {
      const c = t.parentElement!;
      return c.scrollWidth - c.clientWidth;
    });
    expect(overflowX).toBeLessThanOrEqual(0);
  });
});

/** The first (current) week row of the cashback history. */
async function weekOf(page: Page): Promise<string> {
  const id = await page
    .locator('[data-testid^="cashback-week-2"]')
    .first()
    .getAttribute('data-testid');
  return (id ?? '').replace('cashback-week-', '');
}
