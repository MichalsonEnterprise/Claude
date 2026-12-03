/**
 * Wave-2 verify3 fixes (fx6) against a running web (API data source, DEV MOCK auth) + API started behind a trusted CDN header
 * (TRUST_PROXY=true GEO_COUNTRY_HEADER=x-country):
 *
 *   E2E_BASE_URL=http://localhost:3172 E2E_API_URL=http://localhost:4272 \
 *     pnpm --filter @gp/web test:e2e -- e2e/fx6-wave2.spec.ts
 *
 * Covers: a signed-in member who has not onboarded gets the finish-setup state (no endless skeleton) on /vip, /leaderboard,
 * the promotion pages and the invite landing at 1440 / 768 / 390; that member is held behind the 18+ question on the
 * programme pages (no invite click, no gp_ref cookie before the answer); the tournament own-rank error + retry; the read
 * error of "Show older weeks"; the one public-boards help with a name preview and a refetch of the pool pages; and the 44 px
 * touch targets of the VIP, referral and promotion pages at 390.
 */
import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test } from './helpers/test';

const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const uniq = () => Math.random().toString(36).slice(2, 10);

interface Player {
  did: string;
  token: string;
}

async function devToken(request: APIRequestContext, did = `did:privy:e2e-fx6-${uniq()}`): Promise<Player> {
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

const member = async (request: APIRequestContext) => {
  const p = await devToken(request);
  await onboard(request, p);
  return p;
};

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

const ageConfirmedCookie = (context: BrowserContext) =>
  context.addCookies([
    { name: 'gp_age_ok', value: `${Math.floor(Date.now() / 1000)}.PT`, url: BASE },
  ]);

const ageDialog = (page: Page) => page.locator('[data-gate="age-gate"]');

async function phone(browser: Browser, width = 390) {
  return browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1024 }, reducedMotion: 'reduce' });
}

// ── runner#0 / truth#0 ────────────────────────────────────────────────────────────────────────────────────────

test.describe('a member who has not finished onboarding gets the finish-setup state, never an endless skeleton', () => {
  for (const width of [1440, 768, 390]) {
    test(`/vip, /leaderboard and the promotion pages at ${width}: the prompt shows and nothing keeps loading`, async ({
      browser,
      request,
    }) => {
      const p = await devToken(request); // signed in, onboarding NOT done
      const ctx = await phone(browser, width);
      await ageConfirmedCookie(ctx);
      const page = await ctx.newPage();
      await signIn(page, p);

      await page.goto('/vip');
      await expect(page.getByTestId('vip-onboarding')).toContainText(
        'Finish setting up your account to see your own level, points and rewards',
      );
      await expect(page.getByTestId('vip-hero-info')).not.toContainText('Loading your level');
      await expect(page.getByTestId('vip-hero-info')).toContainText('finish setting up your account');
      await expect(page.getByTestId('tier-card-gold').first()).toBeVisible(); // the published tiers stay
      await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);

      await page.goto('/leaderboard');
      await expect(page.getByTestId('standing-onboarding')).toContainText(
        'Finish setting up your account to see your own standing',
      );
      await expect(page.getByTestId('standing-onboarding').getByRole('link', { name: 'Finish setup' })).toHaveAttribute(
        'href',
        '/onboarding',
      );
      // the board itself loads (public), then NOTHING is left loading — the qa-crawler `new-player` check
      await expect(page.getByTestId('board-rules')).toBeVisible();
      await page.waitForTimeout(1500);
      await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      for (const path of ['/promotions', '/promotions/daily', '/promotions/rakeback', '/promotions/welcome', '/promotions/tournament']) {
        await page.goto(path);
        await expect(page.getByTestId('promo-onboarding'), path).toContainText('Finish setting up your account');
        await page.waitForTimeout(500);
        await expect(page.locator('main [aria-busy="true"]'), path).toHaveCount(0);
      }
      await page.goto('/affiliates');
      await expect(page.getByTestId('affiliate-page')).toBeVisible();
      await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
      await ctx.close();
    });
  }

  test('/account/vip and /account/referrals send the member to onboarding (they are not exempt pages)', async ({
    page,
    request,
  }) => {
    const p = await devToken(request);
    await signIn(page, p);
    await page.goto('/account/vip');
    await expect(page).toHaveURL(/\/onboarding/);
    await page.goto('/account/referrals');
    await expect(page).toHaveURL(/\/onboarding/);
  });
});

// ── privacy#0 ───────────────────────────────────────────────────────────────────────────────────────────────

test.describe('a member who has not onboarded is held behind the 18+ question like a guest', () => {
  // These tests ARE about the first visit: the 18+ question / the cookie banner. Every other spec starts as a returning visitor
  // (helpers/test.ts, fx22 runner#1); this block opts out explicitly.
  test.use({ firstVisit: true });
  test('/r/<code>: the modal opens, no click is posted and no gp_ref cookie is written until the answer; then the click and the cookie follow', async ({
    browser,
    request,
  }) => {
    const p = await devToken(request);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await signIn(page, p);
    let clicks = 0;
    await page.route(`${API}/referrals/clicks`, (route) => {
      clicks += 1;
      return route.continue();
    });
    await page.goto('/r/NOVAK27');
    await expect(ageDialog(page).getByRole('heading', { name: 'Are you 18 or older?' })).toBeVisible();
    // a signed-in member has nothing to sign in to
    await expect(ageDialog(page)).not.toContainText('Already a member? Sign in');
    await page.waitForTimeout(1500);
    expect(clicks).toBe(0);
    expect((await ctx.cookies()).filter((c) => c.name === 'gp_ref')).toHaveLength(0);
    await expect(page.getByTestId('invite-card')).toHaveCount(0); // held, not mounted behind the modal

    await ageDialog(page).getByRole('radio', { name: /Yes, I’m 18 or older/ }).click();
    await ageDialog(page).getByRole('checkbox').click();
    await ageDialog(page).getByRole('button', { name: 'Enter' }).click();
    await expect(ageDialog(page)).toHaveCount(0);
    await expect(page.getByTestId('invite-saved')).toBeVisible();
    await expect.poll(() => clicks).toBe(1);
    expect((await ctx.cookies()).filter((c) => c.name === 'gp_ref')).toHaveLength(1);
    await ctx.close();
  });

  test('/vip and /promotions: the same modal for that member; an onboarded member never sees it', async ({
    browser,
    request,
  }) => {
    const fresh = await devToken(request);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await signIn(page, fresh);
    for (const path of ['/vip', '/promotions', '/leaderboard', '/winners']) {
      await page.goto(path);
      await expect(ageDialog(page), path).toBeVisible();
    }
    await ctx.close();

    const done = await member(request);
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 1024 }, reducedMotion: 'reduce' });
    const page2 = await ctx2.newPage();
    await signIn(page2, done);
    await page2.goto('/vip');
    await expect(page2.getByTestId('vip-cta-member')).toBeVisible();
    await expect(ageDialog(page2)).toHaveCount(0);
    await ctx2.close();
  });
});

// ── truth#4 ─────────────────────────────────────────────────────────────────────────────────────────────────

test.describe('a failed own-rank read is an error with a retry', () => {
  test('GET /promotions/tournament/me → 500: the YouCard says so and Try again recovers', async ({
    page,
    request,
  }) => {
    const p = await member(request);
    await signIn(page, p);
    let fail = true;
    await page.route(`${API}/promotions/tournament/me**`, (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'boom', statusCode: 500 } }),
          })
        : route.continue(),
    );
    await page.goto('/promotions/tournament');
    const err = page.getByTestId('you-error');
    await expect(err).toBeVisible();
    await expect(err).toContainText(/couldn.t load your rank|something went wrong/i);
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
    fail = false;
    await err.getByRole('button', { name: /Try again/ }).click();
    await expect(page.getByTestId('you-card')).toBeVisible();
  });
});

// ── truth#6 ─────────────────────────────────────────────────────────────────────────────────────────────────

test.describe('"Show older weeks" read errors', () => {
  test('a failed list read says nothing was claimed — never "it may have been applied" — and Try again loads the page', async ({
    page,
    request,
  }) => {
    const p = await member(request);
    await signIn(page, p);
    const olderWeek = (week: string, startsAt: string) => ({
      week,
      startsAt,
      endsAt: new Date(new Date(startsAt).getTime() + 7 * 86_400_000).toISOString(),
      net: '-40.00',
      amount: '4.00',
      claimableAt: new Date(new Date(startsAt).getTime() + 7 * 86_400_000 + 36_000_000).toISOString(),
      status: 'claimable' as const,
      claimedAt: null,
    });
    await page.route(`${API}/promotions/rakeback`, async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as { cashback: Record<string, unknown> };
      body.cashback.older = {
        weeks: [olderWeek('2026-10-26', '2026-10-26T00:00:00.000Z')],
        total: 2,
        totalAmount: '8.00',
        pageSize: 1,
        nextBefore: '2026-10-26',
      };
      await route.fulfill({ response: res, json: body });
    });
    let fail = true;
    await page.route(`${API}/promotions/cashback/older**`, (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'boom', statusCode: 500 } }),
          })
        : route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              weeks: [olderWeek('2026-10-19', '2026-10-19T00:00:00.000Z')],
              total: 2,
              totalAmount: '8.00',
              pageSize: 1,
              nextBefore: null,
              serverTime: new Date().toISOString(),
            }),
          }),
    );
    await page.goto('/promotions/rakeback');
    await page.getByTestId('cashback-older-more').click();
    const note = page.getByTestId('read-error');
    await expect(note).toContainText('Could not load older weeks.');
    await expect(note).toContainText('Nothing was claimed.');
    expect(await note.innerText()).not.toMatch(/may have been applied|check your balance/i);
    fail = false;
    await page.getByTestId('cashback-older-more').click();
    await expect(page.getByTestId('cashback-older-2026-10-19')).toBeVisible();
    await expect(page.getByTestId('read-error')).toHaveCount(0);
  });
});

// ── privacy#1 / privacy#6 ───────────────────────────────────────────────────────────────────────────────────────

test.describe('the one public-boards setting', () => {
  test('the promotion switch lists every surface, shows how you appear, and a change refetches the pool pages', async ({
    page,
    request,
  }) => {
    const p = await member(request);
    await signIn(page, p);
    const poolReads: string[] = [];
    await page.route(`${API}/pool/**`, (route) => {
      poolReads.push(new URL(route.request().url()).pathname);
      return route.continue();
    });
    await page.goto('/promotions');
    const help = page.getByTestId('hub-public-display');
    await expect(help).toBeVisible();
    await expect(page.locator('main')).toContainText('Global Pool round, draw and feed pages');
    await expect(page.locator('main')).toContainText('Orbit Rush live bets');
    await expect(page.getByTestId('hub-public-preview')).toContainText(
      'You are not named on any public board, round page or live feed.',
    );
    // the shell keeps the Global Pool round / pool tile queries alive on every page (they poll every 30 s): flipping the
    // switch refetches them at once, so the player's own pool / round pages never show the old name for up to 30 s
    await page.waitForLoadState('networkidle');
    poolReads.length = 0;
    await page.getByTestId('hub-public-display').click();
    await expect(page.getByTestId('hub-public-preview')).toContainText(/You appear as .+ \(masked name\)\./);
    await expect.poll(() => poolReads.length, { timeout: 5000 }).toBeGreaterThan(0);
  });

  test('the account card says what "off" really covers', async ({ page, request }) => {
    const p = await member(request);
    await signIn(page, p);
    await page.goto('/account/notifications');
    const card = page.getByTestId('public-boards-setting');
    await expect(card).toContainText('no public board, round page, live feed or tournament table names you');
    await expect(card).toContainText('The player who invited you sees you masked.');
    await expect(card).not.toContainText('Nothing names you until you switch this on');
  });
});

// ── truth#7 / runner#3 ──────────────────────────────────────────────────────────────────────────────────────────

/** Visible, non-inline interactive controls in <main> shorter than 44 px at 390. Inline text links inside a sentence are exempt. */
async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const seen = new Set<Element>();
    const els = document.querySelectorAll<HTMLElement>(
      'main a[href], main button, main [role="tab"], main [role="switch"], main input:not([type="hidden"]), main select, main summary, [role="dialog"] a[href], [role="dialog"] button, [role="dialog"] input:not([type="hidden"])',
    );
    for (const el of els) {
      if (seen.has(el)) continue;
      seen.add(el);
      let r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // a checkbox / switch and its label toggle the same control: the target is the row they form together; a text field's
      // target is its whole field box (the group around the bare <input>)
      const labels = ((el as HTMLInputElement).labels ? Array.from((el as HTMLInputElement).labels ?? []) : []) as HTMLElement[];
      const group = el.closest<HTMLElement>('[data-slot="input-group"]');
      const parts = [el, ...labels, ...(group ? [group] : [])].map((x) => x.getBoundingClientRect());
      const top = Math.min(...parts.map((x) => x.top));
      const bottom = Math.max(...parts.map((x) => x.bottom));
      r = new DOMRect(r.x, top, r.width, bottom - top);
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      // a skip-link / sr-only element is not a target
      if (r.width <= 1 || r.height <= 1) continue;
      // inline text link inside a sentence: exempt (WCAG 2.2 "inline" exception)
      if (el.tagName === 'A' && cs.display === 'inline') continue;
      if (r.height < 43.5) {
        const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('data-testid') || el.tagName)
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 48);
        out.push(`${el.tagName.toLowerCase()} "${label}" ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    return out;
  });
}

test.describe('44 px touch targets on 390', () => {
  test('VIP, referral and promotion pages: nothing interactive under 44 px (inline text links exempt)', async ({
    browser,
    request,
  }) => {
    test.setTimeout(240_000);
    // @nova.k has seeded VIP / referral / promotion data: use the DEV MOCK token of the seeded player for the member pages
    const p = await devToken(request, 'did:privy:demo-nova-k');
    const ctx = await phone(browser);
    await ageConfirmedCookie(ctx);
    const page = await ctx.newPage();
    await signIn(page, p);
    const pages = [
      '/vip',
      '/account/vip',
      '/account/vip/points',
      '/account/vip/rewards',
      '/account/vip/benefits',
      '/affiliates',
      '/account/referrals',
      '/account/referrals/statistics',
      '/account/referrals/invited',
      '/account/referrals/earnings',
      '/account/referrals/payouts',
      '/promotions',
      '/promotions/rakeback',
      '/promotions/daily',
      '/promotions/tournament',
      '/promotions/welcome',
      '/leaderboard',
      '/winners',
    ];
    const report: Record<string, string[]> = {};
    for (const path of pages) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(600);
      report[path] = await smallTargets(page);
    }
    const bad = Object.fromEntries(Object.entries(report).filter(([, v]) => v.length > 0));
    expect(bad).toEqual({});
    await ctx.close();
  });
});

test.describe('44 px touch targets: payout request dialog and an open request (390)', () => {
  test('MAX, the confirmation controls and "Cancel request" reach 44 px', async ({ browser, request }) => {
    const p = await devToken(request, 'did:privy:demo-nova-k');
    const ctx = await phone(browser);
    await ageConfirmedCookie(ctx);
    const page = await ctx.newPage();
    await signIn(page, p);
    // an open request, so its row shows "Cancel request" (nothing is written: the list read is stubbed)
    await page.route(`${API}/referrals/payouts`, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const body = (await res.json()) as { items: unknown[]; total: number; openRequest: unknown; summary: Record<string, string> };
      const open = {
        id: 'po-open',
        reference: 'PO-9001',
        amount: '25.00',
        status: 'requested',
        requestedAt: '2026-12-01T08:00:00.000Z',
        decidedAt: null,
        reason: null,
      };
      body.items = [open, ...body.items];
      body.total = body.items.length;
      body.openRequest = open;
      await route.fulfill({ response: res, json: body });
    });
    await page.goto('/account/referrals/payouts');
    await page.waitForLoadState('networkidle');
    expect(await smallTargets(page)).toEqual([]);
    await ctx.close();

    // the request dialog (MAX) on a fresh stub with no open request
    const ctx2 = await phone(browser);
    await ageConfirmedCookie(ctx2);
    const page2 = await ctx2.newPage();
    await signIn(page2, p);
    await page2.goto('/account/referrals/payouts');
    await page2.waitForLoadState('networkidle');
    const open = page2.getByRole('button', { name: /Request payout/ }).first();
    if (await open.isEnabled()) {
      await open.click();
      await expect(page2.getByRole('dialog')).toBeVisible();
      expect(await smallTargets(page2)).toEqual([]);
    }
    await ctx2.close();
  });
});
