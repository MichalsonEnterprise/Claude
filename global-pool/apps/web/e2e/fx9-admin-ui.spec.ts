/**
 * ADMIN UI fixes of the wave-3 verification (fx9) against a running web (API-data build) + API with the DEMO admins of the
 * database under test. Real browser: keyboard walk, in-flight dialog, stale data, layout at four widths.
 *
 *   E2E_BASE_URL=http://localhost:3191 E2E_API_URL=http://localhost:4291 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_fx9 \
 *   E2E_ADMINS_FILE=/tmp/gp-fx9/creds/demo-admins.json \
 *     pnpm --filter @gp/web exec playwright test e2e/fx9-admin-ui.spec.ts
 *
 * Covers: runner#3 (inbox overflow with the longest wave-3 label), truth#3 (DataTable row action by keyboard), truth#20 (a
 * dialog ignores Escape / outside click while its request is in flight; a "country code" error is not a 2FA error),
 * truth#21 (a failed background refetch keeps the open G2 editor + shows a banner), truth#22 (44 px targets at 390),
 * truth#23 (Compliance index + tabs follow permissions), truth#19 ("Review change requests" opens the game that has the
 * request), truth#18 (S6 maintenance times are UTC), runner#15 (no clipped table).
 *
 * Needs psql + E2E_DATABASE_URL (the TOTP step is chosen after the step last consumed there). Run one spec file at a time.
 */
import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { test } from './helpers/test';
import { chooseCategory } from './helpers/admin-dialog';

import { admin, adminCode, adminSignIn, adminToken, API, type DemoAdmin } from './integration/_journey';
import { ensureGameLive } from './helpers/game-status';

const json = { 'content-type': 'application/json' };

async function call(
  request: APIRequestContext,
  token: string,
  method: 'GET' | 'POST',
  path: string,
  data?: unknown,
) {
  const res = await request.fetch(`${API}${path}`, {
    method,
    headers: { ...json, authorization: `Bearer ${token}` },
    ...(data === undefined ? {} : { data }),
  });
  const text = await res.text();
  return { status: res.status(), body: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
}

/** A status request proposed by `a` and decided by `b` (different admins, both with games.configure). */
async function decidedGameStatusRequest(
  request: APIRequestContext,
  a: DemoAdmin,
  b: DemoAdmin,
  slug: string,
  action: 'pause' | 'resume',
) {
  const ta = await adminToken(request, a);
  const proposed = await call(request, ta, 'POST', `/admin/games/status/${slug}/requests`, {
    action,
    reason: `E2E fx9: ${action} ${slug} so the inbox has a wave-3 row`,
    mfaCode: await adminCode(a),
  });
  expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
  const tb = await adminToken(request, b);
  const decided = await call(
    request,
    tb,
    'POST',
    `/admin/games/requests/${String(proposed.body.approvalId)}/decision`,
    { decision: 'approve', reason: 'E2E fx9: second approver', mfaCode: await adminCode(b) },
  );
  expect(decided.status, JSON.stringify(decided.body)).toBe(200);
}

const WIDTHS = [1440, 1280, 768, 390];

async function noPageOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

/** Tab (up to `max` presses) until the focused element satisfies `match`; returns whether it was reached. */
async function tabTo(page: Page, match: string, max = 120) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, match)) return true;
  }
  return false;
}

async function signedIn(browser: Browser, a: DemoAdmin, width = 1440, height = 1000) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  await adminSignIn(page, a);
  return { context, page };
}

test.describe('ADMIN › fx9 UI fixes', () => {
  test('runner#3 · the inbox "Decided today" list never overflows, even with the longest wave-3 label (4 roles × 4 widths)', async ({
    browser,
    request,
  }) => {
    test.setTimeout(420_000);
    const iyer = admin('s.iyer');
    const osei = admin('k.osei');
    // two decided wave-3 requests today: "Change game status (pause / resume / maintenance) · orbit-rush"
    try {
      await decidedGameStatusRequest(request, iyer, osei, 'orbit-rush', 'pause');
      await decidedGameStatusRequest(request, iyer, osei, 'orbit-rush', 'resume');
    } finally {
      // verify3 runner#3: a failure between the two requests must not leave Orbit Rush paused for every later spec
      await ensureGameLive(request, 'orbit-rush', iyer, osei, 'fx9');
    }

    for (const who of [iyer, osei, admin('a.marin'), admin('r.duarte')]) {
      const { context, page } = await signedIn(browser, who);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 1000 });
        await page.goto('/admin/approvals?view=decided_today');
        await expect(page.getByRole('heading', { name: 'Approvals', level: 1 })).toBeVisible();
        const panel = page.getByRole('region', { name: /Decided today/ });
        await expect(panel).toBeVisible();
        // the list has loaded (rows or the empty line), not just its skeleton
        await expect(panel.locator('li').first().or(panel.getByText('No decisions yet today (UTC).'))).toBeVisible();
        // a role the module filter hides these requests from has an empty list: nothing to lay out for it
        const rows = await panel.locator('li').count();
        const label = `${who.email} @ ${width}`;
        expect(await noPageOverflow(page), `${label}: horizontal page overflow`).toBeLessThanOrEqual(1);
        if (rows === 0) {
          expect(['r.duarte', 'a.marin'].some((p) => who.email.startsWith(p)), `${label}: no decided rows`).toBe(true);
          continue;
        }
        await expect(panel.getByRole('button').first()).toBeVisible();
        // nothing inside a row sticks out of the panel (no text under the status pill)
        const sticking = await panel.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return [...el.querySelectorAll('li *')]
            .filter((n) => n.getBoundingClientRect().width > 0 && n.getBoundingClientRect().right > box.right + 1)
            .map((n) => `${n.tagName}.${String((n as HTMLElement).className).slice(0, 40)}`);
        });
        expect(sticking, `${label}: elements wider than the panel`).toEqual([]);
        // rows do not overlap each other (pill vs title) — compare the title's box with the pill block's box
        const overlap = await panel.evaluate((el) =>
          [...el.querySelectorAll('li')].some((li) => {
            const kids = [...li.children].map((c) => c.getBoundingClientRect());
            const [a, b] = kids;
            return Boolean(
              a && b && a.width > 0 && b.width > 0 &&
                a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1,
            );
          }),
        );
        expect(overlap, `${label}: the title overlaps the status block`).toBe(false);
      }
      await context.close();
    }
  });

  test('truth#3 · every table row can be opened by keyboard (Tab reaches each row action, Enter and Space open it) — C4 sanctions', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const { context, page } = await signedIn(browser, admin('k.osei'));
    await page.goto('/admin/compliance/sanctions');
    await expect(page.getByRole('heading', { name: 'Sanctions screening', level: 1 })).toBeVisible();
    // wait for the list of the "All screenings" view to ARRIVE before counting rows (verify2 runner#7: the count was read
    // right after the click, while the previous 1-row list was still on screen → "expected >= 2, received 1")
    const allView = page.waitForResponse(
      (r) => r.url().includes('/admin/compliance/sanctions') && r.url().includes('view=all') && r.ok(),
    );
    await page.getByRole('radio', { name: /All screenings/ }).click();
    await allView;
    const rowButtons = page.locator('table button[data-row-action]');
    await expect(rowButtons.first()).toBeAttached();
    await expect.poll(() => rowButtons.count(), { message: 'the "All screenings" rows are listed' }).toBeGreaterThanOrEqual(2);
    // the footer of the refreshed list ("Showing 1–4 of 4 screenings") and the rows agree before they are counted
    const footer = await page.getByText(/Showing 1–\d+ of \d+ screenings/).first().textContent();
    const total = Number(/of (\d+) screenings/.exec(footer ?? '')?.[1] ?? '0');
    await expect.poll(() => rowButtons.count()).toBe(Math.min(total, 20));
    const n = await rowButtons.count();
    expect(n).toBeGreaterThanOrEqual(2);
    // each one is named after its row
    for (let i = 0; i < n; i++)
      await expect(rowButtons.nth(i)).toHaveAttribute('aria-label', /^Open sanctions screening SCR-/);

    // Tab walk: from the top of the page every row action is reached, in order
    await page.locator('h1').first().focus();
    expect(await tabTo(page, 'table button[data-row-action]'), 'the first row action is reachable with Tab').toBe(true);
    const reached: string[] = [];
    for (let i = 0; i < n; i++) {
      const focus = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const cs = getComputedStyle(el);
        return { label: el.getAttribute('aria-label'), outline: cs.outlineStyle, width: cs.outlineWidth };
      });
      reached.push(focus.label ?? '');
      // visible focus ring on the focused row button
      expect(focus.outline, 'focus ring style').not.toBe('none');
      expect(Number.parseInt(focus.width, 10), 'focus ring width').toBeGreaterThanOrEqual(2);
      if (i < n - 1) await page.keyboard.press('Tab');
    }
    expect(new Set(reached).size, `Tab reached ${reached.join(' | ')}`).toBe(n);

    // Enter on the second row opens it; Space on the third (when there is one)
    const second = (await rowButtons.nth(1).getAttribute('aria-label'))!.replace('Open sanctions screening ', '');
    await rowButtons.nth(1).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: new RegExp(`${second} · `) })).toBeVisible();
    await expect(rowButtons.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(rowButtons.nth(0)).toHaveAttribute('aria-pressed', 'false');
    await rowButtons.nth(0).focus();
    await page.keyboard.press('Space');
    const first = (await rowButtons.nth(0).getAttribute('aria-label'))!.replace('Open sanctions screening ', '');
    await expect(page.getByRole('heading', { name: new RegExp(`${first} · `) })).toBeVisible();
    await expect(rowButtons.nth(0)).toHaveAttribute('aria-pressed', 'true');
    // a mouse click on the row still works
    await page.getByRole('cell', { name: /SCR-/ }).nth(1).click({ position: { x: 4, y: 4 } });
    await expect(rowButtons.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await context.close();
  });

  test('truth#3 · C3 cases and B3 transactions: rows open by keyboard (cases: row button; transactions: the per-row button, no duplicate tab stop)', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const { context, page } = await signedIn(browser, admin('k.osei'));
    await page.goto('/admin/compliance/cases');
    await expect(page.getByRole('heading', { name: 'Suspicious transactions', level: 1 })).toBeVisible();
    const cases = page.locator('table button[data-row-action]');
    await expect(cases.first()).toBeAttached();
    expect(await cases.count()).toBeGreaterThanOrEqual(2);
    await cases.nth(1).focus();
    const ref = (await cases.nth(1).getAttribute('aria-label'))!.replace('Open case ', '');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: new RegExp(`^${ref} · `) })).toBeVisible();

    await page.goto('/admin/blockchain/transactions');
    await expect(page.getByRole('heading', { name: 'Transaction monitoring', level: 1 })).toBeVisible();
    // rows with their own explicit button get NO second (overlay) tab stop
    await expect(page.locator('table button[data-row-action]')).toHaveCount(0);
    await context.close();
  });

  test('truth#20 · Escape and an outside click do nothing while the request is in flight; a "country code" error is not a 2FA error', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const osei = admin('k.osei');
    const { context, page } = await signedIn(browser, osei);
    await page.goto('/admin/compliance/sanctions');
    await expect(page.getByRole('heading', { name: 'Sanctions screening', level: 1 })).toBeVisible();
    // the API answers slowly, then refuses with a message that contains the word "code"
    let posted = 0;
    await page.route(
      (url) => url.href.startsWith(API) && url.pathname.endsWith('/admin/compliance/sanctions/screenings'),
      async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        posted += 1;
        await new Promise((r) => setTimeout(r, 2_500));
        return route.fulfill({
          status: 400,
          headers: json,
          body: JSON.stringify({
            error: { code: 'VALIDATION_FAILED', message: 'Unknown country code ZZ', statusCode: 400, details: { field: 'country' } },
          }),
        });
      },
    );
    await page.getByRole('button', { name: 'Run a screening' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Run a screening' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Name', { exact: true }).fill('Test Person');
    await chooseCategory(dialog);
    await dialog.getByLabel('Reason (required)').fill('E2E fx9: dismissal during an in-flight request');
    await dialog.getByLabel('Authenticator code').fill(await adminCode(osei));
    await dialog.getByRole('button', { name: 'Run screening', exact: true }).click();
    // in flight: Cancel is disabled, Escape and an outside click are ignored, the close icon is disabled
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.mouse.click(4, 4);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeDisabled();
    // the failure lands on the open form: in the form alert, NOT on the authenticator-code field
    await expect(dialog.getByRole('alert')).toContainText('Unknown country code ZZ');
    await expect(dialog.getByText('Fresh 6-digit code from your admin authenticator app.')).toBeVisible();
    expect(posted).toBe(1);
    // …and once nothing is in flight the dialog closes normally, and focus goes back to the button that opened it
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Run a screening' }).first()).toBeFocused();
    await context.close();
  });

  test('truth#21 · a failed background refetch keeps the open G2 editor (reason typed) and shows "Could not refresh" with Retry', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const { context, page } = await signedIn(browser, admin('k.osei'));
    await page.clock.install();
    await page.goto('/admin/games/config?game=orbit-rush');
    await expect(page.getByRole('heading', { name: 'Configuration', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: /Propose change/ }).first().click();
    const reason = page.getByLabel(/Reason/).first();
    await reason.fill('E2E fx9: this draft must survive a failed refresh');
    // every refresh from now on fails (the page polls the configuration every 30 s)
    const isConfigRead = (url: URL) =>
      url.href.startsWith(API) && url.pathname.endsWith('/admin/games/config/orbit-rush');
    await page.route(isConfigRead, (route) => route.abort('connectionfailed'));
    await page.clock.fastForward(35_000);
    await page.clock.resume(); // let time flow again (TanStack schedules its notifications with timers)
    const banner = page.getByTestId('stale-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(/Could not refresh — showing data from \d\d:\d\d UTC/);
    await expect(banner).toHaveAttribute('role', 'status');
    // the editor is still mounted, with what was typed
    await expect(reason).toHaveValue('E2E fx9: this draft must survive a failed refresh');
    await expect(page.getByText(/Could not be loaded|could not be loaded/)).toHaveCount(0);
    // Retry works once the API answers again
    await page.unroute(isConfigRead);
    await banner.getByRole('button', { name: 'Retry' }).click();
    await expect(banner).toBeHidden();
    await expect(reason).toHaveValue('E2E fx9: this draft must survive a failed refresh');
    await context.close();
  });

  test('truth#22 · 44 px targets at 390 (search field, its clear button, breadcrumb links, copy buttons)', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const { context, page } = await signedIn(browser, admin('s.iyer'), 390, 844);
    for (const path of ['/admin/finance/deposits', '/admin/blockchain/transactions', '/admin/games/history']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      const box = (loc: ReturnType<Page['locator']>) => loc.evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0).map((e) => Math.round(e.getBoundingClientRect().height)));
      const crumbs = await box(page.locator('nav[aria-label="Breadcrumb"] a'));
      expect(crumbs.length, `${path} breadcrumb links`).toBeGreaterThan(0);
      for (const h of crumbs) expect(h, `${path} breadcrumb link height`).toBeGreaterThanOrEqual(44);
      const search = page.getByRole('searchbox').first();
      await search.fill('x');
      const groups = await box(page.locator('[data-slot="input-group"]:has([role="searchbox"])'));
      for (const h of groups) expect(h, `${path} search field height`).toBeGreaterThanOrEqual(44);
      const clear = await box(page.getByRole('button', { name: 'Clear search' }));
      expect(clear.length).toBeGreaterThan(0);
      for (const h of clear) expect(h, `${path} clear button`).toBeGreaterThanOrEqual(44);
      for (const h of await box(page.locator('button[aria-label^="Copy "]'))) expect(h, `${path} copy button`).toBeGreaterThanOrEqual(44);
      expect(await noPageOverflow(page), `${path}: page overflow`).toBeLessThanOrEqual(1);
    }
    await context.close();
  });

  test('truth#23 · a role without the KYC permission: /admin/compliance opens its first permitted page and the tab row hides KYC', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const { context, page } = await signedIn(browser, admin('s.iyer'), 1024, 900);
    // the role holds only responsible-gaming + dashboard reads (answered by the API for this browser only)
    await page.route(
      (url) => url.href.startsWith(API) && url.pathname.endsWith('/admin/auth/me'),
      async (route) => {
        const res = await route.fetch();
        const body = (await res.json()) as Record<string, unknown>;
        await route.fulfill({ response: res, json: { ...body, permissions: ['dashboard.read', 'rg.read'], roles: ['custom'] } });
      },
    );
    await page.goto('/admin/compliance');
    await expect(page).toHaveURL(/\/admin\/compliance\/rg-reports$/, { timeout: 30_000 });
    const tabs = page.getByRole('navigation', { name: 'Compliance sections' });
    await expect(tabs.getByRole('link', { name: 'RG reports' })).toBeVisible();
    // the register needs aml.read as well (its API route does)
    await expect(tabs.getByRole('link', { name: 'Self-exclusion' })).toHaveCount(0);
    await expect(tabs.getByRole('link', { name: 'KYC queue' })).toHaveCount(0);
    await expect(tabs.getByRole('link', { name: 'AML alerts' })).toHaveCount(0);
    // the breadcrumb does not point at the KYC queue either
    await expect(page.locator('nav[aria-label="Breadcrumb"] a', { hasText: 'Compliance' })).toHaveAttribute('href', '/admin/compliance');
    await context.close();
  });

  test('truth#19 · "Review change requests" opens the game that has the pending request; module rows in the inbox keep their link for a deciding admin', async ({
    browser,
    request,
  }) => {
    test.setTimeout(240_000);
    const osei = admin('k.osei');
    const token = await adminToken(request, osei);
    const cfg = await call(request, token, 'GET', '/admin/games/config/pool-dice');
    expect(cfg.status).toBe(200);
    const inForce = cfg.body.inForce as { settings: Record<string, unknown>; version: number };
    const settings = inForce.settings;
    const bounds = cfg.body.bounds as { maxBet: { min: string; max: string } };
    // The request is only PROPOSED and withdrawn again, but a version row of the request stays in the history (fx22, verify5 runner#2).
    // It used to ask for the NARROWEST bound (maxBet 0.10): had that request ever been approved — by a later spec that decides "the open
    // request", or by a person — every later Pool Dice stake of 1.00 would have answered 400. It now asks for an ordinary alternative
    // limit (500.00 ↔ 400.00, the pair admin-games.spec uses) that leaves the title playable whatever happens to the request.
    const inBounds = (v: string) => Number(v) >= Number(bounds.maxBet.min) && Number(v) <= Number(bounds.maxBet.max);
    const maxBet = ['500.00', '400.00'].find((v) => v !== String(settings.maxBet) && inBounds(v)) ?? bounds.maxBet.max;
    // one open request per game: clear a leftover of an earlier run first
    const pending = (await call(request, token, 'GET', '/admin/games/requests')).body as unknown as Array<{ approvalId: string; kind: string; status: string; game: { slug: string } }>;
    for (const p of pending.filter((r) => r.status === 'pending' && r.game.slug === 'pool-dice' && r.kind === 'config'))
      await call(request, token, 'POST', `/admin/games/requests/${p.approvalId}/withdraw`, { reason: 'E2E fx9: clean up an earlier run' });
    const proposed = await call(request, token, 'POST', '/admin/games/config/pool-dice/changes', {
      settings: { ...settings, maxBet },
      baseVersion: inForce.version,
      reason: 'E2E fx9: a pending configuration request for pool-dice',
      mfaCode: await adminCode(osei),
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    try {
      const { context, page } = await signedIn(browser, osei);
      await page.goto('/admin/games');
      const link = page.getByRole('link', { name: /Review change requests/ });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', '/admin/games/config?game=pool-dice');
      await link.click();
      await expect(page).toHaveURL(/\/admin\/games\/config\?game=pool-dice$/);
      await expect(page.getByRole('heading', { name: /Pool Dice/ }).first()).toBeVisible();
      await context.close();

      // a different admin (Super Admin) sees the module request in the inbox with its link into the module
      const iyer = await signedIn(browser, admin('s.iyer'));
      await iyer.page.goto('/admin/approvals?view=open');
      // the inbox prints the game's NAME, not its slug (verify2 runner#4); the link still points at the slug
      const row = iyer.page.getByRole('row').filter({ hasText: /Change game configuration · Pool Dice/ }).first();
      await expect(row).toBeVisible();
      await expect(row.getByRole('link', { name: 'Decide in its module' })).toHaveAttribute('href', /\/admin\/games\/config\?game=pool-dice/);
      await iyer.context.close();
    } finally {
      // the clean-up must WORK: a request left pending holds the title's single open slot and is what a later spec might decide
      const withdrawn = await call(request, token, 'POST', `/admin/games/requests/${String(proposed.body.approvalId)}/withdraw`, {
        reason: 'E2E fx9: clean up',
      });
      expect(withdrawn.status, `the clean-up withdraw: ${JSON.stringify(withdrawn.body)}`).toBeLessThan(300);
    }
  });

  test('truth#18 · S6 maintenance times are UTC, whatever the browser zone is', async ({ browser }) => {
    test.setTimeout(240_000);
    const iyer = admin('s.iyer');
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Asia/Tokyo' });
    const page = await context.newPage();
    await adminSignIn(page, iyer);
    await page.goto('/admin/system/config');
    await expect(page.getByRole('heading', { name: 'System configuration', level: 1 })).toBeVisible();
    let body: Record<string, unknown> | null = null;
    await page.route(
      (url) => url.href.startsWith(API) && url.pathname.endsWith('/admin/system/config/maintenance-requests'),
      async (route) => {
        body = route.request().postDataJSON() as Record<string, unknown>;
        await route.fulfill({
          status: 400,
          headers: json,
          body: JSON.stringify({ error: { code: 'VALIDATION_FAILED', message: 'stubbed', statusCode: 400 } }),
        });
      },
    );
    await page.getByRole('button', { name: 'Request a change' }).first().click();
    const dialog = page.getByRole('dialog', { name: /maintenance-mode change/ });
    await expect(dialog.getByLabel('Starts (UTC)')).toBeVisible();
    await expect(dialog.getByLabel('Ends (UTC)')).toBeVisible();
    await expect(dialog.getByText(/your time zone/i)).toHaveCount(0);
    await dialog.getByLabel('Title (shown to players)').fill('Planned maintenance');
    await dialog.getByLabel('Message (shown to players)').fill('Short maintenance window, nothing is paused.');
    await dialog.getByLabel('Starts (UTC)').fill('2026-12-05T10:00');
    await dialog.getByLabel('Ends (UTC)').fill('2026-12-05T12:00');
    await chooseCategory(dialog);
    await dialog.getByLabel('Reason (required)').fill('E2E fx9: the UTC conversion of the window');
    await dialog.getByLabel('Authenticator code').fill(await adminCode(iyer));
    await dialog.getByRole('button', { name: 'Send for approval', exact: true }).click();
    await expect.poll(() => body).not.toBeNull();
    const value = (body as unknown as { value: { startsAt: string; endsAt: string } }).value;
    // the typed 10:00 / 12:00 are UTC instants even though the browser is in Tokyo (UTC+9)
    expect(value.startsAt).toBe('2026-12-05T10:00:00.000Z');
    expect(value.endsAt).toBe('2026-12-05T12:00:00.000Z');
    await context.close();
  });

  test('runner#15 · the networks and provably-fair tables are not clipped at 1440 / 1280', async ({ browser }) => {
    test.setTimeout(240_000);
    const { context, page } = await signedIn(browser, admin('s.iyer'));
    for (const width of [1440, 1280]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const [path, heading] of [
        ['/admin/blockchain/networks', 'Supported networks'],
        ['/admin/games/pf-logs', 'Provably fair logs'],
      ] as const) {
        await page.goto(path);
        await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
        await expect(page.locator('main table').first()).toBeVisible();
        const clipped = await page.evaluate(() =>
          [...document.querySelectorAll('main .overflow-x-auto')]
            .filter((el) => el.getBoundingClientRect().width > 0 && el.scrollWidth > el.clientWidth + 1)
            .map((el) => `${el.scrollWidth} > ${el.clientWidth}`),
        );
        expect(clipped, `${path} @ ${width}: a table is wider than its card`).toEqual([]);
      }
    }
    await context.close();
  });
});
