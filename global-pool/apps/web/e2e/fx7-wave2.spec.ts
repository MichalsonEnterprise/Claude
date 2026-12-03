/**
 * Wave-2 verify3 fixes (fx7) against a running web (API data source, DEV MOCK auth) + an API started behind a trusted CDN header
 * (TRUST_PROXY=true GEO_COUNTRY_HEADER=x-country):
 *
 *   E2E_BASE_URL=http://localhost:3173 E2E_API_URL=http://localhost:4273 \
 *     pnpm --filter @gp/web test:e2e -- e2e/fx7-wave2.spec.ts
 *
 * Covers: the home strips are the REAL public feeds (no fixture names, no LiveDot, honest caption, 44 px carousel controls);
 * History → Rewards says what it lists; no support desk / response time on the home FAQ and the /restricted pages; the welcome
 * offer is not shown on the sign-up surfaces to a restricted-region or under-18 visitor; account recovery, contact form and
 * official channels say what works in this build; the privacy policy discloses who is recorded and that nobody processes
 * access / deletion requests.
 */
import type { BrowserContext, Page } from '@playwright/test';

import { API, createPlayer, expect, signIn, test } from './integration/_journey';

const CDN_HEADER = 'x-country';
const SINCE = '2026-11-28T06:10:00Z';

/** Every request from this browser context to the API arrives "from" `country` (as if set by the CDN). */
async function visitFrom(context: BrowserContext, country: string) {
  await context.route(`${API}/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), [CDN_HEADER]: country } }),
  );
}

const PROMISES: RegExp[] = [
  /live support 24\/7/i,
  /under 2 minutes/i,
  /under 5 min/i,
  /within 24 h/i,
  /business days/i,
  /appeal within/i,
  /within 48 hours/i,
  /usually under 4 hours/i,
  /chat with support/i,
  /plus the review time/i,
];

/** The cookie banner is a fixed overlay: pre-answer it so the screenshots (and clicks) see the page. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    window.localStorage.setItem(
      'gp.cookieConsent',
      JSON.stringify({ v: 1, at: '2026-12-01T00:00:00Z', functional: false, analytics: false, marketing: false }),
    ),
  );
});

async function noOverflow(page: Page, label: string) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over, `${label}: horizontal overflow`).toBeLessThanOrEqual(1);
}

test.describe('truth#3 · the home strips are real feeds', () => {
  test('recent wins + activity table: Winners Hall rows, honest caption, no LiveDot, no fixture names', async ({
    page,
    request,
  }) => {
    await page.goto('/');
    const activity = page.locator('#activity');
    await expect(activity).toBeVisible();
    await expect(activity.getByTestId('activity-feed-note')).toContainText(
      'Settled results from the Winners Hall',
    );
    await expect(activity.getByRole('link', { name: 'Open the Winners Hall' })).toHaveAttribute('href', '/winners');
    // the strip really holds the Winners Hall's newest rows
    const feed = (await (
      await request.get(`${API}/community/winners?scope=all&period=7d&pageSize=12`)
    ).json()) as { rows: { game: { name: string }; player: { name: string; hidden: boolean } }[] };
    expect(feed.rows.length).toBeGreaterThan(0);
    const tiles = activity.getByRole('list', { name: 'Recent wins' }).getByRole('listitem');
    await expect(tiles.first()).toBeVisible();
    const first = feed.rows[0]!;
    await expect(tiles.first()).toContainText(first.player.hidden ? 'Hidden player' : first.player.name.replace(/^@/, ''));
    // every tile is the Winners Hall row at its position (a typed fixture would not follow the API), named only through the label
    const labels = feed.rows
      .slice(0, 6)
      .map((r) => (r.player.hidden ? 'Hidden player' : r.player.name));
    const tileText = await tiles.allInnerTexts();
    labels.forEach((l, i) => expect(tileText[i], `tile ${i}`).toContain(l));
    // no LiveDot, no "Live" wording
    const text = await activity.innerText();
    expect(text).not.toMatch(/Live ·|settled bets and entries/);
    await expect(activity.locator('.animate-live-pulse')).toHaveCount(0);
    await expect(activity.getByText('Latest wins', { exact: true })).toBeVisible();
    // game wins are DEMO credits, never USDT
    await expect(activity.getByText('DEMO', { exact: true }).first()).toBeVisible();
    // names: only through the public label (@handle / masked n****k / Hidden player), never "@Hidden"
    expect(text).not.toMatch(/@Hidden|@n\*/);
    await page.screenshot({ path: 'test-results/fx7/home-activity-1440.png', fullPage: false });
    await activity.scrollIntoViewIfNeeded();
    await activity.screenshot({ path: 'test-results/fx7/home-activity-section-1440.png' });
  });

  test('the three tabs of the table load real data (big prizes, round history)', async ({ page }) => {
    await page.goto('/');
    const activity = page.locator('#activity');
    await activity.getByRole('tab', { name: 'Big wins' }).click();
    await expect(activity.getByTestId('activity-table-note')).toContainText('biggest Global Pool prizes');
    await activity.getByRole('tab', { name: 'Round history' }).click();
    await expect(activity.getByTestId('activity-table-note')).toContainText('settled and cancelled Global Pool rounds');
    await expect(activity.locator('tbody tr').first()).toContainText('Global Pool');
    expect(await activity.innerText()).not.toMatch(/Live ·/);
  });

  test('390: no horizontal overflow and the carousel controls are 44 px targets', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.locator('#activity')).toBeVisible();
    await noOverflow(page, 'home 390');
    const controls = page.getByRole('button', { name: /^(Show slide \d|Pause slideshow|Play slideshow)/ });
    const n = await controls.count();
    expect(n).toBeGreaterThan(2);
    for (let i = 0; i < n; i++) {
      const box = await controls.nth(i).boundingBox();
      expect(box!.height, `control ${i} height`).toBeGreaterThanOrEqual(43.5);
      expect(box!.width, `control ${i} width`).toBeGreaterThanOrEqual(43.5);
    }
    await page.screenshot({ path: 'test-results/fx7/home-390.png' });
  });
});

test.describe('truth#1 · History → Rewards', () => {
  test('says it lists USDT ledger rewards only, links the DEMO-credit pages, no cash-reward claims', async ({
    page,
    request,
  }) => {
    const p = await createPlayer(request, 'fx7rew');
    await signIn(page, p);
    await page.goto('/history/rewards');
    await expect(page.getByRole('heading', { name: 'Rewards', level: 1 })).toBeVisible();
    const note = page.getByTestId('rewards-scope-note');
    await expect(note).toContainText('This page lists USDT ledger rewards and refunds only (test USDT)');
    await expect(note.getByRole('link', { name: 'Promotions' })).toHaveAttribute('href', '/promotions');
    await expect(note.getByRole('link', { name: 'VIP → Rewards' })).toHaveAttribute('href', '/account/vip/rewards');
    await expect(page.getByText('No USDT ledger rewards')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Terms apply' })).toHaveAttribute('href', '/promotions/terms');
    const text = await page.locator('main').innerText();
    expect(text).not.toMatch(/cash rewards|settle to Available automatically|must be wagered|contribute 0%/i);
    await noOverflow(page, 'rewards 1440');
    await page.screenshot({ path: 'test-results/fx7/history-rewards-1440.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.getByTestId('rewards-scope-note')).toBeVisible();
    await noOverflow(page, 'rewards 390');
    await page.screenshot({ path: 'test-results/fx7/history-rewards-390.png' });
  });
});

test.describe('truth#2 · no support desk, chat or response time', () => {
  test('home FAQ support card', async ({ page }) => {
    await page.goto('/');
    const card = page.getByTestId('faq-support-note');
    await card.scrollIntoViewIfNeeded();
    await expect(card).toContainText(
      'DEMO build: nobody reads the contact form, there is no live chat and no review queue — use the status and account pages.',
    );
    await expect(page.locator('a[href*="chat=1"]')).toHaveCount(0);
    const text = await page.locator('#faq').innerText();
    for (const re of PROMISES) expect(text, String(re)).not.toMatch(re);
    await page.locator('#faq').screenshot({ path: 'test-results/fx7/home-faq-1440.png' });
  });

  for (const [variant, gate, restriction] of [
    ['suspended', 'suspended', 'account_suspended'],
    ['under-review', 'under_review', 'gaming_blocked'],
  ] as const) {
    test(`/restricted/${variant}: no response time, no review SLA, no appeal window`, async ({ page, request }) => {
      const p = await createPlayer(request, `fx7res${variant.length}`);
      await signIn(page, p);
      await page.route('**/auth/account-status', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          json: {
            gate,
            onboarded: true,
            status: gate === 'suspended' ? 'suspended' : 'active',
            restrictions: [{ type: restriction, since: SINCE, reference: 'CASE-FX7' }],
            paused: { gaming: true, deposits: gate === 'suspended', withdrawals: false },
            selfExclusion: { active: false, startsAt: null, endsAt: null, kind: null, reopen: null },
            region: {
              current: { code: 'PT', name: 'Portugal', permitted: true },
              declared: { code: 'PT', name: 'Portugal', permitted: true },
              permitted: true,
            },
            isDemo: true,
          },
        }),
      );
      await page.goto(`/restricted/${variant}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const text = await page.locator('main').innerText();
      for (const re of PROMISES) expect(text, String(re)).not.toMatch(re);
      expect(text).toContain('nobody reads the contact form');
      if (variant === 'under-review')
        expect(text).toContain('A welcome bonus that is not finished by its expiry time still expires during a hold.');
      await noOverflow(page, `${variant} 1440`);
      await page.screenshot({ path: `test-results/fx7/restricted-${variant}-1440.png`, fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await noOverflow(page, `${variant} 390`);
      await page.screenshot({ path: `test-results/fx7/restricted-${variant}-390.png`, fullPage: true });
    });
  }
});

test.describe('truth#9 · the welcome offer on the sign-up surfaces', () => {
  test('a permitted visitor sees it on the side panel; a restricted-region visitor does not; sign-up still opens', async ({
    page,
    context,
  }) => {
    await page.goto('/sign-up');
    await expect(page.getByTestId('welcome-offer-card')).toBeVisible();
    await expect(page.getByTestId('welcome-offer-card')).toContainText('50.00 DEMO');
    await page.screenshot({ path: 'test-results/fx7/signup-permitted-1440.png' });

    const restricted = await context.browser()!.newContext();
    await visitFrom(restricted, 'US');
    const rp = await restricted.newPage();
    await rp.goto('/sign-up');
    await expect(rp.getByRole('dialog')).toBeVisible();
    await expect(rp.getByTestId('welcome-offer-card')).toHaveCount(0);
    await expect(rp.getByRole('dialog')).not.toContainText('Welcome offer');
    await expect(rp.getByRole('dialog')).toContainText('Every draw is verifiable'); // trust points stay
    await expect(rp.getByRole('dialog')).toContainText('18+'); // … and the 18+ footer
    await rp.screenshot({ path: 'test-results/fx7/signup-restricted-1440.png' });
    await rp.setViewportSize({ width: 390, height: 844 });
    await rp.reload();
    await expect(rp.getByRole('dialog')).toBeVisible();
    await expect(rp.getByRole('dialog')).not.toContainText('Welcome offer');
    await rp.screenshot({ path: 'test-results/fx7/signup-restricted-390.png' });
    await restricted.close();
  });

  test('a visitor who answered "under 18" does not see it either (sign-in stays open)', async ({ page }) => {
    await page.addInitScript(() => window.sessionStorage.setItem('gp.ageGate.under18', String(Date.now())));
    await page.goto('/sign-up');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByTestId('welcome-offer-card')).toHaveCount(0);
    await expect(page.getByRole('dialog')).not.toContainText('Welcome offer');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.getByRole('dialog')).not.toContainText('Welcome offer');
  });
});

test.describe('truth#8 + truth#10 · recovery, contact form, official channels', () => {
  test('account recovery says what works in this build', async ({ page }) => {
    await page.goto('/account-recovery');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Lost your inbox, wallet or authenticator? Here is what works in this build.',
    );
    await expect(page.getByTestId('recovery-demo-note')).toContainText('nothing here reviews or completes a recovery request');
    await noOverflow(page, 'recovery');
  });
  test('contact form helpers match its own DEMO line; the impersonator report carries the caveat', async ({ page }) => {
    await page.goto('/contact');
    const form = page.locator('form', { has: page.getByRole('button', { name: /Send message|Send/ }) }).first();
    const text = await form.innerText();
    expect(text).not.toMatch(/route your message|only use it to answer|speeds things up/i);
    expect(text).toContain('Stored with your message; nobody reads it in this DEMO build');
    await page.goto('/official-channels');
    await expect(page.getByTestId('channels-empty')).toContainText('The report form is a DEMO inbox');
  });
});

test.describe('truth#11 + privacy#5 · the privacy policy', () => {
  test('discloses who is recorded and that nobody processes access or deletion requests', async ({ page }) => {
    await page.goto('/legal/privacy');
    const text = await page.locator('main').innerText();
    expect(text).toContain('a signed-out visitor, or a member who is still setting up an account');
    expect(text).toContain('In this DEMO build nobody processes access or deletion requests.');
    expect(text).toContain('by anonymising your account record');
    expect(text).toContain('Off — no public board, round page, live feed or tournament table names you.');
    expect(text).not.toContain('Ask support for a copy');
  });
});

test.describe('responsive: no horizontal overflow on the pages fx7 changed (1280 · 768 · 390)', () => {
  for (const width of [1280, 768, 390]) {
    test(`public pages at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ['/', '/account-recovery', '/contact', '/official-channels', '/legal/privacy', '/faq']) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
        await noOverflow(page, `${path} @${width}`);
      }
    });
    test(`history rewards and sign-up at ${width}`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/sign-up');
      await expect(page.getByRole('dialog')).toBeVisible();
      await noOverflow(page, `/sign-up @${width}`);
      const p = await createPlayer(request, `fx7r${width}`);
      await signIn(page, p);
      await page.goto('/history/rewards');
      await expect(page.getByTestId('rewards-scope-note')).toBeVisible();
      await noOverflow(page, `/history/rewards @${width}`);
    });
  }
});
