/**
 * public-b — public information, legal, status and error surfaces against a running web (NEXT_PUBLIC_DATA_SOURCE=api)
 * and API:
 *   E2E_BASE_URL=http://localhost:3124 E2E_API_URL=http://localhost:4224 \
 *     pnpm --filter @gp/web test:e2e -- e2e/public-b.spec.ts
 *
 * Happy paths run against the real API (status, restricted countries, contact). States that need a specific platform
 * state (maintenance, paused entries, delayed VRF, failed / rate-limited sends, a broken response) are stubbed in the
 * browser with `page.route` — never by adding a back door to the API (docs/DEV_CONVENTIONS.md).
 *
 * API environment for a FULL run (verify2 runner#4 — the contact form is rate-limited, by design, to CONTACT_THROTTLE_LIMIT
 * = 5 posts per client per minute, and one full run sends 6 real ones):
 *   - `TRUST_PROXY=true` (how the e2e API is started): every test that posts to the real contact API presents its own
 *     documentation-range client address (`ownClient()`), so the per-minute throttler and the per-client hourly limit count
 *     each test separately and the LAST submission of the run does not depend on the earlier ones; or, without it,
 *   - `CONTACT_THROTTLE_LIMIT=1000` (any value ≥ 10), which lifts the per-minute limit for the single shared client.
 *     The API's own per-address (3 / hour) and per-client (10 / hour) limits stay — the first is what the "three messages an
 *     hour" test proves; point `E2E_DATABASE_URL` at the scratch database so the e2e messages are cleared before each run.
 * Documented in docs/STATES.md ("E2E environment for the public pages").
 */
import { execFileSync } from 'node:child_process';

import { expect, type Page } from '@playwright/test';
import { test } from './helpers/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:4224';
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3124';

const COOKIE_KEY = 'gp.cookieConsent';

/**
 * The contact API keeps a rolling hour per address and per client; a re-run within the hour would trip it. With
 * `E2E_DATABASE_URL` (a LOCAL scratch database named globalpool_<key>) the e2e messages are removed before the run —
 * nothing else is touched, and any other database is refused.
 */
test.beforeAll(() => {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) return;
  const u = new URL(url);
  const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!['localhost', '127.0.0.1', '::1', '[::1]', ''].includes(u.hostname) || !/^globalpool_[a-z0-9_]+$/.test(db) || /prod/.test(db))
    throw new Error(`public-b e2e cleanup refused for database "${db}"`);
  execFileSync('psql', [url, '-q', '-c', "DELETE FROM contact_messages WHERE email LIKE '%@example.com' AND is_demo"], { stdio: 'ignore' });
});

test.beforeEach(async ({ context }) => {
  // 18+ already confirmed (the PUB-22 gate itself is covered by gates.spec.ts) …
  await context.addCookies([{ name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: BASE }]);
});

/** … and a cookie choice already made, so the banner does not sit on top of the page under test. */
async function decideCookies(page: Page) {
  await page.addInitScript((key) => {
    try {
      window.localStorage.setItem(
        key,
        JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false, marketing: false }),
      );
    } catch {
      /* ignore */
    }
  }, COOKIE_KEY);
}

/**
 * Makes this test its own "client" for the contact API: an RFC 5737 documentation address (203.0.113.0/24) in
 * `X-Forwarded-For`, which the API honours only with TRUST_PROXY=true. Chain-safe: other `page.route` handlers for the
 * same URL decide what happens next (they call `route.fallback()`), this one only adds the header to the POST.
 */
async function ownClient(page: Page): Promise<string> {
  const ip = `203.0.113.${1 + Math.floor(Math.random() * 253)}`;
  await page.route(`${API}/public/contact`, (route) =>
    route.request().method() === 'POST'
      ? route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': ip } })
      : route.fallback(),
  );
  return ip;
}

type StatusBody = {
  components: { key: string; status: string; summary: string }[];
  banners: unknown[];
  maintenance: unknown;
  [k: string]: unknown;
};

/** Serve the REAL status answer with a patch applied — everything not patched stays real. */
async function patchStatus(page: Page, patch: (body: StatusBody) => void) {
  await page.route(`${API}/public/status`, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as StatusBody;
    patch(body);
    await route.fulfill({ response: res, json: body });
  });
}

const iso = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

const PAGES: [string, string, RegExp][] = [
  ['/how-it-works', 'How it works', /From deposit to draw in five steps/],
  ['/networks', 'Networks', /One live network, four planned/],
  ['/about', 'About', /A global jackpot anyone can check/],
  ['/security', 'Security Center', /How we protect your account and your funds/],
  ['/faq', 'FAQ', /How can we help\?/],
  ['/contact', 'Contact', /Tell us what happened/],
  ['/legal/terms', 'Terms', /Terms of service/],
  ['/legal/privacy', 'Privacy', /Privacy policy/],
  ['/legal/aml-kyc', 'AML', /AML \/ KYC policy/],
  ['/legal/restricted-countries', 'Restricted', /Restricted countries/],
  ['/legal/cookies', 'Cookies', /Cookies and local storage/],
  ['/status', 'Status', /Is GLOBAL POOL working right now\?/],
  ['/maintenance', 'Maintenance', /Maintenance and planned work/],
  ['/official-channels', 'Official channels', /Official GLOBAL POOL channels/],
  ['/account-recovery', 'Recovery', /Lost your inbox, wallet or authenticator/],
  ['/reset-password', 'Reset password', /There is no password to reset/],
];

test.describe('every information page', () => {
  for (const width of [1440, 390]) {
    test(`renders with one h1 and no horizontal overflow at ${width}`, async ({ page }) => {
      await decideCookies(page);
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      for (const [route, , heading] of PAGES) {
        await page.goto(route);
        await expect(page.locator('main h1').first(), route).toHaveText(heading);
        await expect(page.locator('main h1'), route).toHaveCount(1);
        await page.waitForLoadState('networkidle').catch(() => undefined);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${route} @${width}`).toBeLessThanOrEqual(1);
      }
    });
  }

  test('state no claim the build cannot back: no audit, bug bounty, multisig, invented channels or support promises', async ({ page }) => {
    await decideCookies(page);
    for (const [route] of PAGES) {
      await page.goto(route);
      await page.waitForLoadState('networkidle').catch(() => undefined);
      const body = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
      expect(body, route).not.toMatch(/\bAudited —|audit report published|3-of-5|multisig|cold storage|up to 50,000/i);
      expect(body, route).not.toMatch(/within \d+ ?h(ours)?\b.*reply|median wait|24\/7 support/i);
      expect(body, route).not.toMatch(/\bVPN\b.*\b(use|try)\b|bypass/i);
    }
  });
});

test.describe('PUB-26 / ERR-06 status', () => {
  test('the status page shows the live component table from the API, and Refresh re-reads it', async ({ page, request }) => {
    await decideCookies(page);
    const real = (await (await request.get(`${API}/public/status`)).json()) as StatusBody;
    expect(real.components.map((c) => c.key)).toEqual(['web', 'api', 'chain', 'vrf', 'pool', 'deposits', 'withdrawals', 'games']);
    await page.goto('/status');
    const table = page.getByTestId('component-table');
    await expect(table).toBeVisible();
    for (const c of real.components) await expect(table.locator(`[data-component="${c.key}"]`).first()).toBeAttached();
    await expect(page.locator('[data-overall]').first()).toBeVisible();
    // the API row is measured; the page says so
    await expect(table.getByText('Measured by the API now').first()).toBeVisible();
    const calls: string[] = [];
    page.on('request', (r) => {
      if (r.url().endsWith('/public/status')) calls.push(r.url());
    });
    await page.getByRole('button', { name: 'Refresh now' }).click();
    await expect.poll(() => calls.length).toBeGreaterThanOrEqual(1);
  });

  test('a paused circuit breaker shows the entries-paused banner on every page — not dismissible — and the status row', async ({ page }) => {
    await decideCookies(page);
    await patchStatus(page, (b) => {
      b.components = b.components.map((c) => (c.key === 'pool' ? { ...c, status: 'paused' } : c));
      b.banners = [
        {
          id: 'entries-paused',
          kind: 'entries_paused',
          severity: 'warning',
          title: 'New Global Pool entries are paused',
          message: 'An operator safety control has paused NEW entries. Entries you already hold stay in their round.',
          startsAt: null,
          endsAt: null,
          components: ['pool'],
          source: 'computed',
          priority: 20,
        },
      ];
    });
    await page.goto('/faq');
    const banner = page.getByTestId('platform-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('New Global Pool entries are paused');
    await expect(banner).toContainText('Entries you already hold stay in their round');
    await expect(banner.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
    await banner.getByRole('link', { name: 'Status page' }).click();
    await expect(page).toHaveURL(/\/status$/);
    await expect(page.locator('[data-component="pool"] [data-status="paused"]').first()).toBeVisible();
  });

  test('scheduled maintenance: banner with a real UTC window, dismissible, and the maintenance page explains what works', async ({ page }) => {
    await decideCookies(page);
    const start = iso(180);
    const end = iso(210);
    await patchStatus(page, (b) => {
      b.banners = [
        {
          id: 'notice:an-88',
          kind: 'maintenance_scheduled',
          severity: 'maintenance',
          title: 'Scheduled maintenance',
          message: 'Games pause for a 30-minute upgrade.',
          startsAt: start,
          endsAt: end,
          components: ['games'],
          source: 'operator',
          priority: 50,
        },
      ];
    });
    await page.goto('/faq');
    const banner = page.getByTestId('platform-banner');
    await expect(banner).toContainText('Scheduled maintenance');
    await expect(banner).toContainText('Window:');
    await expect(banner).toContainText('UTC');
    await banner.getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByTestId('platform-banner')).toHaveCount(0);
    await page.goto('/maintenance');
    await expect(page.getByTestId('maintenance-body')).toBeVisible();
    await expect(page.getByText(/starts in/)).toBeVisible();
    await expect(page.getByTestId('scope-list')).toBeVisible();
  });

  test('maintenance in progress: the time left comes from the real end time and the scope list says what is paused', async ({ page }) => {
    await decideCookies(page);
    await patchStatus(page, (b) => {
      b.maintenance = { active: true, title: 'We are upgrading', message: 'Games are paused for a short upgrade.', startsAt: iso(-10), endsAt: iso(20), affects: ['games', 'deposits'], version: 1, updatedAt: iso(-10) };
      b.banners = [{ id: 'maintenance', kind: 'maintenance_active', severity: 'maintenance', title: 'We are upgrading', message: 'Games are paused for a short upgrade.', startsAt: iso(-10), endsAt: iso(20), components: ['games', 'deposits'], source: 'operator', priority: 10 }];
    });
    await page.goto('/maintenance');
    await expect(page.getByTestId('maintenance-body')).toHaveAttribute('data-active', 'true');
    await expect(page.getByText(/\d+ min left/).first()).toBeVisible();
    await expect(page.locator('[data-scope="games"]')).toHaveAttribute('data-paused', 'true');
    await expect(page.locator('[data-scope="deposits"]')).toHaveAttribute('data-paused', 'true');
    await expect(page.locator('[data-scope="withdrawals"]')).toHaveAttribute('data-paused', 'false');
    await expect(page.getByTestId('platform-banner')).toContainText('We are upgrading');
  });

  test('a delayed VRF and a degraded chain show as warnings with the honest "nobody can pick winners" copy', async ({ page }) => {
    await decideCookies(page);
    await patchStatus(page, (b) => {
      b.components = b.components.map((c) => (c.key === 'vrf' || c.key === 'chain' ? { ...c, status: 'degraded' } : c));
      b.banners = [
        { id: 'vrf-delayed', kind: 'vrf_delayed', severity: 'warning', title: 'Draw randomness is delayed', message: 'The randomness request for round #9 has waited 22 min. No winner can be picked until it is answered, and nobody — including GLOBAL POOL — can choose or change one. Your entries stay in the round.', startsAt: null, endsAt: null, components: ['vrf'], source: 'computed', priority: 30 },
        { id: 'chain-degraded', kind: 'chain_degraded', severity: 'warning', title: 'The blockchain connection is slow', message: 'Latest block is 600 s old.', startsAt: null, endsAt: null, components: ['chain'], source: 'computed', priority: 40 },
      ];
    });
    await page.goto('/status');
    await expect(page.getByTestId('platform-banner').first()).toContainText('Draw randomness is delayed');
    await expect(page.getByTestId('platform-banner').first()).toContainText('nobody — including GLOBAL POOL — can choose or change one');
    await expect(page.locator('[data-component="vrf"] [data-status="degraded"]').first()).toBeVisible();
  });

  test('the status request failing shows an error with Try again, never a blank or a stale "all operational"', async ({ page }) => {
    await decideCookies(page);
    let fail = true;
    await page.route(`${API}/public/status`, async (route) => {
      if (fail) await route.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR', message: 'x', statusCode: 500 } } });
      else await route.continue();
    });
    await page.goto('/status');
    await expect(page.locator('[data-error-kind]').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('All systems operational')).toHaveCount(0);
    fail = false;
    await page.getByRole('button', { name: 'Try again' }).first().click();
    await expect(page.getByTestId('component-table')).toBeVisible();
  });
});

test.describe('ERR-04 offline', () => {
  test('going offline shows the connection banner with Try again; coming back shows a "Back online" toast', async ({ page, context }) => {
    await decideCookies(page);
    await page.goto('/status');
    await expect(page.getByTestId('component-table')).toBeVisible();
    await context.setOffline(true);
    const banner = page.getByTestId('connection-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('You’re offline');
    await expect(banner).toContainText(/Figures on this page (are from \d\d:\d\d UTC and )?may be out of date/);
    await expect(banner).toContainText('Your balance and entries are safe');
    await expect(banner.getByRole('button', { name: 'Try again' })).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByText('Back online')).toBeVisible();
    await expect(page.getByTestId('connection-banner')).toHaveCount(0);
  });
});

test.describe('PUB-23 cookie consent', () => {
  // These tests ARE about the first visit: the 18+ question / the cookie banner. Every other spec starts as a returning visitor
  // (helpers/test.ts, fx22 runner#1); this block opts out explicitly.
  test.use({ firstVisit: true });
  test('first visit: a non-blocking banner with three equal choices, nothing pre-set, no trackers requested', async ({ page }) => {
    const hosts = new Set<string>();
    page.on('request', (r) => hosts.add(new URL(r.url()).host));
    await page.goto('/');
    const banner = page.getByTestId('cookie-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('this build loads no analytics or marketing code at all');
    const buttons = banner.getByRole('button');
    await expect(buttons).toHaveText(['Accept all', 'Reject non-essential', 'Preferences']);
    // equal prominence: same size, same styling
    const boxes: { h: number; cls: string }[] = await buttons.evaluateAll((els) =>
      els.map((e) => ({ h: Math.round(e.getBoundingClientRect().height), cls: String(e.className) })),
    );
    expect(new Set(boxes.map((b) => b.h)).size).toBe(1);
    expect(new Set(boxes.map((b) => b.cls)).size).toBe(1);
    // non-blocking: the page behind stays usable
    await expect(page.getByRole('link', { name: 'Global Pool' }).first()).toBeEnabled();
    expect(await page.evaluate((k) => window.localStorage.getItem(k), COOKIE_KEY)).toBeNull();
    // nothing but our own origins was contacted
    const allowed = new Set([new URL(BASE).host, new URL(API).host]);
    expect([...hosts].filter((h) => !allowed.has(h))).toEqual([]);
    expect(await page.evaluate(() => 'dataLayer' in window || 'gtag' in window || 'fbq' in window || '_paq' in window)).toBe(false);
  });

  test('Preferences: essential locked on, every optional category OFF, Save stores exactly that and the banner stays gone', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('cookie-banner').getByRole('button', { name: 'Preferences' }).click();
    const panel = page.getByTestId('cookie-preferences');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('switch', { name: /Essential/ })).toBeChecked();
    await expect(panel.getByRole('switch', { name: /Essential/ })).toBeDisabled();
    for (const name of ['Preferences', 'Analytics', 'Marketing']) await expect(panel.getByRole('switch', { name, exact: true })).not.toBeChecked();
    await expect(panel).toContainText('No analytics code is loaded in this build, whatever you choose');
    await panel.getByRole('switch', { name: 'Analytics', exact: true }).click();
    await panel.getByRole('button', { name: 'Save my choices' }).click();
    await expect(panel).toBeHidden();
    await expect(page.getByTestId('cookie-banner')).toHaveCount(0);
    const stored = JSON.parse((await page.evaluate((k) => window.localStorage.getItem(k), COOKIE_KEY))!) as Record<string, unknown>;
    expect(stored).toMatchObject({ v: 1, functional: false, analytics: true, marketing: false });
    await page.reload();
    await expect(page.getByTestId('cookie-banner')).toHaveCount(0);
  });

  test('Reject non-essential and Accept all store the matching choice; the footer page reopens the preferences from the saved choice', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('cookie-banner').getByRole('button', { name: 'Reject non-essential' }).click();
    expect(JSON.parse((await page.evaluate((k) => window.localStorage.getItem(k), COOKIE_KEY))!)).toMatchObject({ functional: false, analytics: false, marketing: false });
    await page.goto('/legal/cookies');
    await page.getByRole('button', { name: 'Open cookie preferences' }).click();
    const panel = page.getByTestId('cookie-preferences');
    await expect(panel.getByRole('switch', { name: 'Analytics', exact: true })).not.toBeChecked();
    await panel.getByRole('button', { name: 'Accept all' }).click();
    expect(JSON.parse((await page.evaluate((k) => window.localStorage.getItem(k), COOKIE_KEY))!)).toMatchObject({ functional: true, analytics: true, marketing: true });
    await page.getByRole('link', { name: 'Cookie settings' }).first().click();
    await expect(page).toHaveURL(/\/legal\/cookies$/);
  });

  test('blocked storage never breaks the page: the choice applies to this visit and the banner asks again next time', async ({ page }) => {
    await page.addInitScript(() => {
      const boom = () => {
        throw new DOMException('blocked', 'SecurityError');
      };
      Object.defineProperty(window, 'localStorage', { get: boom });
    });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/legal/terms');
    await expect(page.getByTestId('cookie-banner')).toBeVisible();
    await page.getByTestId('cookie-banner').getByRole('button', { name: 'Reject non-essential' }).click();
    await expect(page.getByTestId('cookie-banner')).toHaveCount(0);
    expect(errors.filter((e) => /SecurityError|blocked/.test(e))).toEqual([]);
  });

  test('on a phone the banner sits above the tab bar and Preferences opens as a bottom sheet', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const banner = page.getByTestId('cookie-banner');
    await expect(banner).toBeVisible();
    const tab = await page.locator('nav[aria-label], [data-slot="mobile-tab-bar"]').last().boundingBox();
    const b = (await banner.boundingBox())!;
    if (tab) expect(b.y + b.height).toBeLessThanOrEqual(tab.y + 1);
    for (const btn of await banner.getByRole('button').all()) expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await banner.getByRole('button', { name: 'Preferences' }).click();
    await expect(page.locator('[data-slot="sheet-content"]')).toBeVisible();
  });
});

test.describe('PUB-15 contact', () => {
  const fill = async (page: Page, over: { topic?: string; email?: string; message?: string } = {}) => {
    await page.getByLabel('Topic').click();
    await page.getByRole('option', { name: over.topic ?? 'Withdrawals' }).click();
    await page.getByLabel('Email', { exact: true }).fill(over.email ?? `pb-${Date.now()}@example.com`);
    await page.getByLabel('Message', { exact: true }).fill(over.message ?? 'My withdrawal WD-20931 is still under review and I would like to know why.');
  };

  test('validation: an empty send lists the fields to fix and stores nothing; then a valid send is stored with a CT- reference and the DEMO notice', async ({ page }) => {
    await decideCookies(page);
    await ownClient(page);
    await page.goto('/contact');
    await page.getByRole('button', { name: 'Send message' }).click();
    const summary = page.getByTestId('contact-summary');
    await expect(summary).toContainText('3 fields need your attention');
    await expect(summary).toContainText('Topic · Email · Message');
    await expect(page.getByText('Enter a full email address, e.g. name@example.com')).toBeVisible();
    await expect(page.getByText(/Add a little more detail — at least 20 characters/)).toBeVisible();

    const posts: { url: string; body: Record<string, unknown> }[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/public/contact')) posts.push({ url: r.url(), body: r.postDataJSON() as Record<string, unknown> });
    });
    await fill(page);
    await page.getByRole('button', { name: 'Send message' }).click();
    const sent = page.getByTestId('contact-sent');
    await expect(sent).toBeVisible();
    await expect(sent).toContainText(/Message stored — reference CT-\d+/);
    await expect(sent).toContainText(/nobody reads this inbox/i);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toMatchObject({ topic: 'withdrawals' });
    expect(String(posts[0]!.body.idempotencyKey).length).toBeGreaterThanOrEqual(8);
    await page.getByRole('button', { name: 'Send another message' }).click();
    await expect(page.getByTestId('contact-form')).toBeVisible();
    await expect(page.getByLabel('Message', { exact: true })).toHaveValue('');
  });

  test('send failed: nothing typed is lost and Try again re-sends with the SAME idempotency key; success follows', async ({ page }) => {
    await decideCookies(page);
    await ownClient(page);
    const keys: string[] = [];
    let attempt = 0;
    await page.route(`${API}/public/contact`, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      keys.push((route.request().postDataJSON() as { idempotencyKey: string }).idempotencyKey);
      attempt += 1;
      if (attempt === 1) return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR', message: 'x', statusCode: 500, requestId: 'req-pb-1' } } });
      return route.fallback();
    });
    await page.goto('/contact');
    await fill(page, { message: 'This message must survive a failed send and never be stored twice.' });
    await page.getByRole('button', { name: 'Send message' }).click();
    const failed = page.getByTestId('contact-failed');
    await expect(failed).toContainText('Your message wasn’t sent');
    await expect(failed).toContainText('Everything you typed is still below');
    await expect(failed).toContainText('never stored twice');
    await expect(page.getByLabel('Message', { exact: true })).toHaveValue('This message must survive a failed send and never be stored twice.');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByTestId('contact-sent')).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  test('rate limited: a countdown from the API\'s retryAfterSeconds disables the button, the text is kept', async ({ page }) => {
    await decideCookies(page);
    await page.route(`${API}/public/contact`, (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'slow', statusCode: 429, details: { retryAfterSeconds: 90 } } } })
        : route.continue(),
    );
    await page.goto('/contact');
    await fill(page);
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByTestId('contact-failed')).toContainText('You have sent several messages recently');
    const btn = page.getByRole('button', { name: /Try again in \d+ s/ });
    await expect(btn).toBeDisabled();
    await expect(page.getByLabel('Message', { exact: true })).not.toHaveValue('');
  });

  test('the real API rate-limits one address to three messages an hour', async ({ page }) => {
    await decideCookies(page);
    await ownClient(page);
    const email = `limit-${Date.now()}@example.com`;
    await page.goto('/contact');
    for (let i = 0; i < 3; i++) {
      await fill(page, { email, message: `Message number ${i + 1} to prove the hourly limit per address.` });
      await page.getByRole('button', { name: 'Send message' }).click();
      await expect(page.getByTestId('contact-sent')).toBeVisible();
      await page.getByRole('button', { name: 'Send another message' }).click();
    }
    await fill(page, { email, message: 'Message number 4 to prove the hourly limit per address.' });
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByTestId('contact-failed')).toContainText('You have sent several messages recently');
  });
});

test.describe('PUB-14 FAQ', () => {
  test('search highlights matches and counts results; a miss shows suggestions; categories filter; answers open and deep-link', async ({ page }) => {
    await decideCookies(page);
    await page.goto('/faq');
    const search = page.getByRole('searchbox', { name: 'Search the FAQ' }).or(page.getByLabel('Search the FAQ'));
    await search.fill('withdraw');
    await expect(page.getByRole('status').filter({ hasText: /answers? match/ })).toBeVisible();
    await expect(page.locator('mark').first()).toBeVisible();
    await expect(page).toHaveURL(/q=withdraw/);
    await search.fill('bonus code');
    await expect(page.getByTestId('faq-empty')).toContainText('No answers for “bonus code”');
    await page.getByTestId('faq-empty').getByRole('button', { name: 'withdraw' }).click();
    await expect(search).toHaveValue('withdraw');
    await search.fill('');
    await page.getByRole('button', { name: 'Fees', exact: true }).click();
    await expect(page.locator('[data-faq]').first()).toBeVisible();
    for (const id of await page.locator('[data-faq]').evaluateAll((els) => els.map((e) => e.getAttribute('data-faq')))) expect(['platform-fee', 'withdrawal-fee', 'game-fees']).toContain(id);
    const q = page.locator('[data-faq="platform-fee"] button[aria-expanded]');
    await expect(q).toHaveAttribute('aria-expanded', 'false');
    await q.click();
    await expect(q).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#faq-panel-platform-fee')).toContainText('351.75 USDT');
    await page.goto('/faq#faq-odds');
    await expect(page.locator('[data-faq="odds"] button[aria-expanded]')).toHaveAttribute('aria-expanded', 'true');
  });
});

test.describe('PUB-20 restricted countries', () => {
  test('the list is the server list (GET /public/restricted-countries), searchable, with the region check', async ({ page, request }) => {
    await decideCookies(page);
    const api = (await (await request.get(`${API}/public/restricted-countries`)).json()) as { countries: { code: string; name: string }[] };
    expect(api.countries.length).toBeGreaterThan(0);
    await page.goto('/legal/restricted-countries');
    const list = page.getByTestId('country-list');
    await expect(list).toBeVisible();
    for (const c of api.countries) await expect(list.locator(`tr[data-country="${c.code}"]`)).toBeVisible();
    await expect(page.getByText(/Your current location/)).toBeVisible();
    const first = api.countries[0]!;
    await page.getByLabel('Search restricted countries').fill(first.name.slice(0, 4));
    await expect(list.locator(`tr[data-country="${first.code}"]`)).toBeVisible();
    await page.getByLabel('Search restricted countries').fill('narnia');
    await expect(page.getByText('No restricted country matches “narnia”')).toBeVisible();
    // guests: the withdrawals line is the product wording, nothing about a hold
    await page.getByLabel('Search restricted countries').fill('');
    await expect(page.getByTestId('withdraw-line')).toHaveAttribute('data-withdrawals', 'open');
  });
});

test.describe('PUB-24 / PUB-25', () => {
  test('an unknown address answers HTTP 404 inside the shell with next steps', async ({ page }) => {
    await decideCookies(page);
    const res = await page.goto('/this-page-does-not-exist');
    expect(res?.status()).toBe(404);
    await expect(page.getByTestId('not-found')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('We couldn’t find that page');
    await expect(page.getByText('Your balance, entries and open bets are not affected')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to the lobby' })).toBeVisible();
    // the shell (navigation + DEMO bar) is still there
    await expect(page.getByRole('link', { name: 'Global Pool' }).first()).toBeVisible();
  });

  test('a render error shows the 500 page with Try again and no internals', async ({ page }) => {
    await decideCookies(page);
    // a malformed (but well-formed JSON) status answer makes the status page throw while rendering
    await page.route(`${API}/public/status`, (route) => route.fulfill({ json: { status: 'operational', components: 5 } }));
    const consoleErrors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
    await page.goto('/status');
    const err = page.getByTestId('server-error');
    await expect(err).toBeVisible({ timeout: 30_000 });
    await expect(err).toContainText('Error 500');
    await expect(err).toContainText('Something went wrong on our side');
    await expect(err).toContainText('Your funds are safe');
    await expect(err.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(err).not.toContainText(/TypeError|components\.map|at \w+ \(/);
    // Try again re-renders the page; with a good answer it recovers
    await page.unroute(`${API}/public/status`);
    await err.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByTestId('component-table')).toBeVisible();
  });
});

test.describe('AUTH-19 account recovery / AUTH-06 reset password', () => {
  test('nothing is pre-selected; choosing a path shows its steps; the request form stores a recovery case', async ({ page }) => {
    await decideCookies(page);
    await ownClient(page); // the last real contact submission of a run: independent of the four before it
    await page.goto('/account-recovery');
    for (const r of await page.getByRole('radio').all()) await expect(r).not.toBeChecked();
    await expect(page.getByTestId('recovery-choose')).toBeVisible();
    await expect(page.getByTestId('contact-form')).toHaveCount(0);
    await page.locator('label', { hasText: 'I lost my authenticator device' }).click();
    await expect(page.getByRole('radio', { name: /I lost my authenticator device/ })).toBeChecked();
    const steps = page.getByTestId('recovery-steps');
    await expect(steps).toHaveAttribute('data-path', 'authenticator');
    await expect(steps).toContainText('Use a backup code');
    await expect(steps).toContainText('no self-service reset');
    await expect(steps).toContainText('identity check');
    // the DEMO notice sits directly above the form, and the steps are conditional (verify2 truth#18)
    await expect(steps).toContainText('nothing reviews or completes a request');
    const notice = page.getByTestId('recovery-demo-notice');
    await expect(notice).toContainText('Nobody reads the DEMO inbox');
    const noticeBox = (await notice.boundingBox())!;
    const emailBox = (await page.getByLabel('Email', { exact: true }).boundingBox())!;
    expect(noticeBox.y, 'the DEMO notice is above the first form field').toBeLessThan(emailBox.y);
    await expect(page.getByText('A person reviews every request')).toHaveCount(0);
    await page.getByLabel('Email', { exact: true }).fill(`rec-${Date.now()}@example.com`);
    await page.getByLabel('Message', { exact: true }).fill('I lost my phone with the authenticator and have no backup codes left.');
    await page.getByRole('button', { name: 'Send recovery request' }).click();
    await expect(page.getByTestId('contact-sent')).toContainText(/Account recovery|reference CT-\d+/);
    await expect(page.getByTestId('contact-sent')).toContainText(/nobody reads this inbox/i);
  });

  test('reset password: no form, no password field — honest guidance with a path to recovery', async ({ page }) => {
    await decideCookies(page);
    await page.goto('/reset-password');
    await expect(page.locator('main form, main input[type="password"]')).toHaveCount(0);
    await page.getByRole('link', { name: /Start account recovery/ }).click();
    await expect(page).toHaveURL(/\/account-recovery$/);
  });
});

test.describe('official channels', () => {
  test('no channel is invented: the empty state says none are published and the footer agrees', async ({ page }) => {
    await decideCookies(page);
    await page.goto('/official-channels');
    await expect(page.getByTestId('channels-empty')).toContainText('No official channels are published yet');
    await expect(page.locator('main a[href^="http"]')).toHaveCount(0);
    await expect(page.locator('footer')).toContainText('No official channels are published yet');
  });
});

test.describe('API', () => {
  test('GET /public/status is public, never caches a stale answer for long, and has no write route', async ({ request }) => {
    const res = await request.get(`${API}/public/status`);
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { checkedAt: string; environment: { realMoneyEnabled: boolean } };
    expect(body.environment.realMoneyEnabled).toBe(false);
    expect(Math.abs(Date.now() - Date.parse(body.checkedAt))).toBeLessThan(60_000);
    for (const method of ['post', 'put', 'patch', 'delete'] as const) expect((await request[method](`${API}/public/status`, { data: {} })).status()).toBe(404);
  });
});
