/**
 * ADMIN UI fixes of the second wave-3 verification (fx13) against a running web (API-data build) + API with the DEMO admins of
 * the database under test. Real browser: keyboard-only walks, the reason dialog, stale / offline data, layout at 4 widths.
 *
 *   E2E_BASE_URL=http://localhost:3231 E2E_API_URL=http://localhost:4331 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_fx13 \
 *   E2E_ADMINS_FILE=/tmp/gp-fx13/creds/demo-admins.json \
 *     pnpm --filter @gp/web exec playwright test e2e/fx13-admin-ui.spec.ts
 *
 * Covers: truth#0 (no pre-selected category, confirm disabled until chosen), truth#1 (honest failure text, same idempotency
 * key on a retry), truth#5 (a double click / double Enter sends ONE request), truth#12 (a 403 refresh unmounts the data, a 500
 * keeps it and the "Live" label goes), truth#13 (offline), truth#14 (focus moves to the opened detail), truth#16 (an
 * overflowing table is keyboard-scrollable), runner#0 (policy rows at 4 widths), runner#4 (inbox titles), runner#5 (no actions
 * for a role that cannot open the section), truth#7 (ungated controls), truth#11 (stale G2 draft + Rebase).
 *
 * Needs psql + E2E_DATABASE_URL (the TOTP step is chosen after the step last consumed there). Run one spec file at a time.
 */
import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { test } from './helpers/test';

import { admin, adminCode, adminSignIn, adminToken, API, type DemoAdmin } from './integration/_journey';
import { rememberMaxBets, restoreMaxBets } from './helpers/game-limits';
import { ensureGameLive } from './helpers/game-status';

const json = { 'content-type': 'application/json' };
const SHOTS = 'test-results/visual/fx13';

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

async function signedIn(browser: Browser, a: DemoAdmin, width = 1440, height = 1000) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  await adminSignIn(page, a);
  return { context, page };
}

/** Tab (up to `max` presses) until the focused element satisfies `match`; returns whether it was reached. */
async function tabTo(page: Page, match: string, max = 150) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, match)) return true;
  }
  return false;
}

/** Tab until the focused element's text matches `re` (and it is a button / link); returns whether it was reached. */
async function tabToText(page: Page, re: RegExp, max = 150) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const hit = await page.evaluate(
      (src) => {
        const el = document.activeElement as HTMLElement | null;
        return Boolean(el && /^(BUTTON|A)$/.test(el.tagName) && new RegExp(src).test(el.textContent ?? ''));
      },
      re.source,
    );
    if (hit) return true;
  }
  return false;
}

const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.describe('ADMIN › fx13 UI fixes', () => {
  // Two tests below change the maximum bet of Skyline and Pinfall through a real four-eyes change (a new, permanent configuration
  // version). They put both back afterwards, the same way, so later specs that stake on those titles see what they found (fx22, runner#2).
  let limits: Record<string, string> = {};
  test.beforeAll(async ({ playwright }) => {
    const probe = await playwright.request.newContext();
    try {
      limits = await rememberMaxBets(probe, ['skyline', 'pinfall']);
    } finally {
      await probe.dispose();
    }
  });
  test.afterAll(async ({ playwright }) => {
    test.setTimeout(420_000);
    const request = await playwright.request.newContext();
    try {
      await restoreMaxBets(request, limits, admin('s.iyer'), admin('k.osei'), 'fx13');
    } finally {
      await request.dispose();
    }
  });

  test('truth#0 / truth#5 / truth#1 · the reason dialog: nothing pre-selected, one request per confirm, honest failures, same idempotency key on a retry', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const osei = admin('k.osei');
    const { context, page } = await signedIn(browser, osei);
    await page.goto('/admin/compliance/restricted-countries');
    await expect(page.getByRole('heading', { name: 'Restricted countries', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Propose change' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // truth#0 — the category starts EMPTY (placeholder), and confirm stays disabled until one is chosen
    const category = dialog.getByRole('combobox', { name: 'Reason category' });
    await expect(category).toContainText('Choose a category');
    const confirm = dialog.getByRole('button', { name: 'Send for approval', exact: true });
    await expect(confirm).toBeDisabled();
    await expect(dialog.getByText(/Required\. There is no default; the approver sees the category you choose\./)).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/reason_dialog_empty_1440.png` });

    await dialog.getByLabel('Country (ISO code)').fill('NZ');
    await category.click();
    await page.getByRole('option').first().click();
    await expect(confirm).toBeEnabled();
    await dialog.getByLabel('Reason (required)').fill('E2E fx13: reason dialog behaviour');

    // the API: first answer = 500 (the outcome is unknown), second = 422 (a definite refusal), then a slow 201
    const keys: string[] = [];
    let posts = 0;
    await page.route(
      (url) => url.href.startsWith(API) && url.pathname.endsWith('/admin/compliance/restricted-countries/changes'),
      async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        posts += 1;
        keys.push(String((route.request().postDataJSON() as { idempotencyKey?: string }).idempotencyKey));
        if (posts === 1)
          return route.fulfill({ status: 500, headers: json, body: JSON.stringify({ error: { code: 'INTERNAL', message: 'Something went wrong on our side.', statusCode: 500 } }) });
        if (posts === 2)
          return route.fulfill({ status: 422, headers: json, body: JSON.stringify({ error: { code: 'VALIDATION_FAILED', message: 'That country is not on the ISO list.', statusCode: 422, details: { field: 'countryCode' } } }) });
        await new Promise((r) => setTimeout(r, 900));
        return route.fulfill({ status: 201, headers: json, body: JSON.stringify({ request: { ref: 'AR-E2E13' } }) });
      },
    );
    const code = dialog.getByLabel('Authenticator code');

    // truth#1 — a 500: "may already have been applied", never "Nothing was changed"
    await code.fill('123456');
    await confirm.click();
    await expect(dialog.getByRole('alert')).toContainText('We did not get an answer, so this may already have been applied');
    await expect(dialog.getByRole('alert')).toContainText('request list or the audit log');
    await expect(dialog.getByRole('alert')).not.toContainText(/Nothing was changed/i);
    // the typed reason and category are still there for the retry
    await expect(dialog.getByLabel('Reason (required)')).toHaveValue('E2E fx13: reason dialog behaviour');
    await expect(category).not.toContainText('Choose a category');

    // a 422: the API's own sentence
    await code.fill('123456');
    await confirm.click();
    await expect(dialog).toContainText('That country is not on the ISO list.');
    await expect(dialog.getByRole('alert')).not.toContainText(/may already have been applied/);

    // the retry reuses the SAME idempotency key (the dialog was never closed)
    expect(keys[0]).toBe(keys[1]);

    // truth#5 — a double click on a slow success sends exactly ONE request
    await code.fill('123456');
    await confirm.dblclick();
    await expect(dialog).toBeHidden({ timeout: 15_000 });
    expect(posts, 'one request for a double click').toBe(3);
    await expect(page.getByText('AR-E2E13 sent')).toBeVisible();
    // no error toast next to the success toast
    await page.waitForTimeout(1_200);
    await expect(page.getByText(/not completed/)).toHaveCount(0);
    await context.close();
  });

  test('keyboard only · the reason dialog (Tab to the category, arrows + Enter to choose, Escape closes) and a decision dialog', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const { context, page } = await signedIn(browser, admin('s.iyer'));
    await page.goto('/admin/system/api-settings');
    await expect(page.getByRole('heading', { name: 'API settings', level: 1 })).toBeVisible();
    const propose = page.getByRole('button', { name: /Propose a change|Propose change/ }).first();
    await expect(propose).toBeVisible();
    // reach the button with Tab only, open it with Enter
    await page.locator('h1').first().focus();
    expect(await tabToText(page, /Propose/)).toBe(true);
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // focus is inside the dialog; Tab reaches the category select, the keyboard opens and picks an option
    expect(await tabTo(page, '[role="dialog"] [role="combobox"][aria-label="Reason category"], [role="dialog"] button[role="combobox"]', 20)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('combobox', { name: 'Reason category' })).not.toContainText('Choose a category');
    // Escape closes the (idle) dialog and returns focus to the button that opened it
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator(':focus')).toHaveText(/Propose/);
    await context.close();
  });

  test('truth#14 · opening a row moves focus to its detail (sanctions + cases), by keyboard', async ({ browser }) => {
    test.setTimeout(300_000);
    const { context, page } = await signedIn(browser, admin('k.osei'));
    await page.goto('/admin/compliance/sanctions');
    await expect(page.getByRole('heading', { name: 'Sanctions screening', level: 1 })).toBeVisible();
    const all = page.waitForResponse((r) => r.url().includes('/admin/compliance/sanctions') && r.url().includes('view=all') && r.ok());
    await page.getByRole('radio', { name: /All screenings/ }).click();
    await all;
    const rows = page.locator('table button[data-row-action]');
    await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(1);
    await page.locator('h1').first().focus();
    expect(await tabTo(page, 'table button[data-row-action]')).toBe(true);
    const label = (await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))) ?? '';
    const ref = /SCR-\w+/.exec(label)?.[0] ?? '';
    await page.keyboard.press('Enter');
    // the detail is a named region and holds the focus; "Opened … below" is not needed — focus is the announcement
    const region = page.getByRole('region', { name: `Screening ${ref} detail` });
    await expect(region).toBeVisible();
    await expect(region).toBeFocused();
    await page.screenshot({ path: `${SHOTS}/sanctions_opened_1440.png` });

    await page.goto('/admin/compliance/cases');
    await expect(page.getByRole('heading', { name: 'Suspicious transactions', level: 1 })).toBeVisible();
    const caseRows = page.locator('table button[data-row-action]');
    await expect(caseRows.first()).toBeAttached();
    await page.locator('h1').first().focus();
    expect(await tabTo(page, 'table button[data-row-action]')).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-reveal-region]').first()).toBeFocused();
    await context.close();
  });

  test('truth#12 / truth#13 / security#14 · a refresh that fails: 500 keeps the data and the "Live" label goes; 403 unmounts the data; offline says so', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const { context, page } = await signedIn(browser, admin('s.iyer'));
    await page.goto('/admin/games/rounds');
    await expect(page.getByRole('heading', { name: 'Round management', level: 1 })).toBeVisible();
    await expect(page.getByText('Live feed')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Rounds in progress' })).toBeVisible();

    // 500 → the data stays (stale banner), the Live label is gone
    await page.route((url) => url.href.startsWith(API) && url.pathname.endsWith('/admin/games/rounds'), (route) =>
      route.fulfill({ status: 500, headers: json, body: JSON.stringify({ error: { code: 'INTERNAL', message: 'boom', statusCode: 500 } }) }),
    );
    await expect(page.getByTestId('stale-banner')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Live feed')).toHaveCount(0);
    await expect(page.getByText('Not live: refresh failed')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Rounds in progress' })).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/rounds_stale_1440.png` });

    // 403 → the data is UNMOUNTED, the panel says the role cannot open the page, no retry
    await page.unroute((url) => url.href.startsWith(API) && url.pathname.endsWith('/admin/games/rounds'));
    await page.route((url) => url.href.startsWith(API) && url.pathname.endsWith('/admin/games/rounds'), (route) =>
      route.fulfill({ status: 403, headers: json, body: JSON.stringify({ error: { code: 'FORBIDDEN', message: 'no', statusCode: 403 } }) }),
    );
    await expect(page.getByText('Your role can’t open this page')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Rounds in progress' })).toHaveCount(0);
    await expect(page.getByText('Live feed')).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/rounds_403_1440.png` });
    await context.close();
  });

  test('truth#13 · offline: the refresh pauses, the page says "You are offline" and the figures are labelled; back online recovers', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const { context, page } = await signedIn(browser, admin('s.iyer'));
    await page.goto('/admin/games/rounds');
    await expect(page.getByText('Live feed')).toBeVisible();
    await context.setOffline(true);
    // the shell banner and the page's own banner (the 2 s poll is paused, not failed)
    await expect(page.getByTestId('admin-connection-banner')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('admin-connection-banner')).toContainText('You are offline');
    await expect(page.getByTestId('stale-banner')).toContainText('You are offline — showing data from');
    await expect(page.getByText('Not live: offline')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/rounds_offline_1440.png` });
    await context.setOffline(false);
    await expect(page.getByTestId('admin-connection-banner')).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByText('Live feed')).toBeVisible({ timeout: 30_000 });
    await context.close();
  });

  test('runner#0 · the S5 sign-in policy rows keep a readable text column at 1440 / 1280 / 768 / 390', async ({ browser }) => {
    test.setTimeout(300_000);
    const { context, page } = await signedIn(browser, admin('s.iyer'));
    for (const width of [1440, 1280, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('/admin/system/security');
      await expect(page.getByRole('heading', { name: 'Security', level: 1 })).toBeVisible();
      const rows = page.getByTestId('policy-row');
      await expect(rows.first()).toBeVisible();
      const n = await rows.count();
      expect(n).toBeGreaterThanOrEqual(4);
      for (let i = 0; i < n; i++) {
        const m = await rows.nth(i).evaluate((li) => {
          const box = li.getBoundingClientRect();
          const col = li.firstElementChild!.getBoundingClientRect();
          const title = li.querySelector('span.text-body-s-strong')!.getBoundingClientRect();
          const detailEl = li.querySelector<HTMLElement>('span.text-caption')!;
          const detail = detailEl.getBoundingClientRect();
          const value = li.querySelector('[data-testid="policy-value"]')?.getBoundingClientRect() ?? null;
          const pill = li.lastElementChild!.getBoundingClientRect();
          const lineHeight = Number.parseFloat(getComputedStyle(detailEl).lineHeight) || 16;
          return {
            width: box.width,
            height: box.height,
            colWidth: col.width,
            // average characters per line of the description: one word per line (the regression) is ~6
            charsPerLine: (detailEl.textContent ?? '').length / Math.max(1, Math.round(detail.height / lineHeight)),
            titleBottom: title.bottom,
            valueTop: value?.top ?? null,
            valueOverlapsTitle: value ? value.top < title.bottom - 1 && value.bottom > title.top + 1 : false,
            colOverlapsPill: col.right > pill.left + 1,
            text: (li.textContent ?? '').slice(0, 40),
          };
        });
        // the regression was a ~700 px row with one word per line; the row height follows the (API-supplied) prose, so the cap is
        // generous, but the shape is strict: a wide text column, real lines of text, nothing overlapping
        expect(m.height, `row "${m.text}" at ${width}: height`).toBeLessThan(width <= 390 ? 380 : 260);
        expect(m.colWidth / m.width, `row "${m.text}" at ${width}: the text column is most of the row, not a sliver`).toBeGreaterThan(0.6);
        expect(m.colWidth, `row "${m.text}" at ${width}: the text column width`).toBeGreaterThan(140);
        expect(m.charsPerLine, `row "${m.text}" at ${width}: the description reads as lines, not one word per line`).toBeGreaterThan(18);
        expect(m.valueOverlapsTitle, `row "${m.text}" at ${width}: the value overlaps the title`).toBe(false);
        expect(m.colOverlapsPill, `row "${m.text}" at ${width}: the text overlaps the status pill`).toBe(false);
        if (m.valueTop !== null) expect(m.valueTop, `row "${m.text}" at ${width}: the value sits under the title`).toBeGreaterThanOrEqual(m.titleBottom - 1);
      }
      expect(await overflowX(page), `no horizontal page overflow at ${width}`).toBeLessThanOrEqual(1);
      // the policy card itself (the rows are below the KPI tiles on a phone)
      await page.locator('section', { has: page.getByRole('heading', { name: 'Sign-in policy' }) }).first().screenshot({ path: `${SHOTS}/security_policy_${width}.png` });
    }
    await context.close();
  });

  test('truth#16 · every table that scrolls sideways is a focusable, named region (768 / 390)', async ({ browser }) => {
    test.setTimeout(300_000);
    const { context, page } = await signedIn(browser, admin('s.iyer'));
    const routes = ['/admin/system/security', '/admin/games/stats', '/admin/games/config', '/admin/blockchain/transactions', '/admin/compliance/sanctions'];
    for (const width of [768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const route of routes) {
        await page.goto(route);
        await expect(page.locator('h1').first()).toBeVisible();
        await page.waitForTimeout(600); // let the measuring observers run
        const bad = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('div')]
            .filter((el) => getComputedStyle(el).overflowX === 'auto' && el.querySelector('table') && el.scrollWidth > el.clientWidth + 1 && el.offsetParent !== null)
            .filter((el) => el.tabIndex !== 0 || !(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')))
            .map((el) => `${el.className.slice(0, 60)}`),
        );
        expect(bad, `${route} at ${width}: sideways-scrolling tables without keyboard access`).toEqual([]);
      }
    }
    await context.close();
  });

  test('runner#5 · a role that cannot open the section gets nothing to click: Support on Affiliates, Finance and Marketing on Games', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    for (const [who, route, tabs] of [
      [admin('r.duarte'), '/admin/affiliates', 'Affiliate Management sections'],
      [admin('a.marin'), '/admin/games', 'Game Management sections'],
      [admin('l.moreau'), '/admin/games', 'Game Management sections'],
    ] as const) {
      const { context, page } = await signedIn(browser, who);
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(route);
        await expect(page.getByText('Your role can’t open this page')).toBeVisible();
        await expect(page.getByRole('button', { name: /Export CSV/ })).toHaveCount(0);
        await expect(page.getByRole('navigation', { name: tabs })).toHaveCount(0);
        await page.screenshot({ path: `${SHOTS}/forbidden_${who.email.split('.')[0]}_${route.split('/')[2]}_${width}.png` });
      }
      await context.close();
    }
  });

  test('truth#7 · a read-only role: no "Run a screening", a disabled export that says why (visible text, not a title)', async ({ browser }) => {
    test.setTimeout(300_000);
    const { context, page } = await signedIn(browser, admin('r.duarte'));
    await page.goto('/admin/games');
    await expect(page.getByRole('heading', { name: 'Games', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
    await expect(page.getByText('Needs the “Export reports” permission.')).toBeVisible();
    await expect(page.getByRole('link', { name: /View change requests/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Review change requests/ })).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/games_support_1440.png` });
    await context.close();

    const ro = await signedIn(browser, admin('e.lindqvist'));
    await ro.page.goto('/admin/compliance/sanctions');
    await expect(ro.page.getByRole('heading', { name: 'Sanctions screening', level: 1 })).toBeVisible();
    await expect(ro.page.getByRole('button', { name: 'Run a screening' })).toHaveCount(0);
    await expect(ro.page.getByTestId('screening-run-note')).toContainText('needs the “Run sanctions screenings” permission');
    await ro.context.close();
  });

  test('runner#4 · the inbox prints a title for a module request, not "orbit-rush" or "status.maintenance"', async ({ browser, request }) => {
    test.setTimeout(300_000);
    const iyer = admin('s.iyer');
    const osei = admin('k.osei');
    try {
      const ta = await adminToken(request, iyer);
      const proposed = await call(request, ta, 'POST', '/admin/games/status/orbit-rush/requests', {
        action: 'pause',
        reason: 'E2E fx13: pause so the inbox has a module row',
        mfaCode: await adminCode(iyer),
      });
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
      const tb = await adminToken(request, osei);
      const decided = await call(request, tb, 'POST', `/admin/games/requests/${String(proposed.body.approvalId)}/decision`, {
        decision: 'approve',
        reason: 'E2E fx13: second approver',
        mfaCode: await adminCode(osei),
      });
      expect(decided.status, JSON.stringify(decided.body)).toBe(200);
      // put it back
      const again = await call(request, await adminToken(request, iyer), 'POST', '/admin/games/status/orbit-rush/requests', {
        action: 'resume',
        reason: 'E2E fx13: resume again',
        mfaCode: await adminCode(iyer),
      });
      expect(again.status).toBe(201);
      const back = await call(request, await adminToken(request, osei), 'POST', `/admin/games/requests/${String(again.body.approvalId)}/decision`, {
        decision: 'approve',
        reason: 'E2E fx13: second approver',
        mfaCode: await adminCode(osei),
      });
      expect(back.status).toBe(200);
    } finally {
      // verify3 runner#3: a failure after the pause was approved must not leave Orbit Rush paused for every later spec
      await ensureGameLive(request, 'orbit-rush', iyer, osei, 'fx13');
    }

    const { context, page } = await signedIn(browser, iyer);
    await page.goto('/admin/approvals?view=decided_today');
    const panel = page.getByRole('region', { name: /Decided today/ });
    await expect(panel.locator('li').first()).toBeVisible();
    const t = (await panel.textContent()) ?? '';
    expect(t).toContain('Orbit Rush');
    expect(t).not.toMatch(/orbit-rush|status\.maintenance/);
    await page.screenshot({ path: `${SHOTS}/approvals_titles_1440.png` });
    await context.close();
  });

  test('truth#11 · G2: a version that comes into force while the editor is open stops the submit until "Rebase"', async ({ browser, request }) => {
    test.setTimeout(420_000);
    const iyer = admin('s.iyer');
    const osei = admin('k.osei');
    const { context, page } = await signedIn(browser, iyer);
    await page.goto('/admin/games/config?game=skyline');
    await expect(page.getByRole('heading', { name: /configuration/i, level: 1 })).toBeVisible();
    const select = page.getByRole('combobox', { name: 'Game' });
    await expect(select).toBeVisible();
    await page.getByRole('button', { name: 'Propose change' }).click();
    await expect(page.getByLabel('Maximum bet', { exact: true })).toBeVisible();
    const max = page.getByLabel('Maximum bet', { exact: true });
    const before = await max.inputValue();
    // idempotent across runs: alternate between two valid maximums so the other admin's change is always a real change
    const nextMax = before === '500.00' ? '400.00' : '500.00';
    await page.getByLabel('Minimum bet', { exact: true }).fill('0.20');

    // another admin gets a newer version into force meanwhile (propose + approve through the API)
    const slug = 'skyline';
    const ta = await adminToken(request, osei);
    const cfg = await call(request, ta, 'GET', `/admin/games/config/${slug}`);
    const inForce = cfg.body.inForce as { settings: Record<string, unknown>; version: number };
    const proposed = await call(request, ta, 'POST', `/admin/games/config/${slug}/changes`, {
      settings: { ...inForce.settings, maxBet: nextMax },
      baseVersion: inForce.version,
      reason: 'E2E fx13: a newer version while another admin edits',
      mfaCode: await adminCode(osei),
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    const decided = await call(request, await adminToken(request, iyer), 'POST', `/admin/games/requests/${String(proposed.body.approvalId)}/decision`, {
      decision: 'approve',
      reason: 'E2E fx13: second approver',
      mfaCode: await adminCode(iyer),
    });
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);

    // the page polls every 30 s: the banner appears, the submit is blocked, nothing typed is lost
    const banner = page.getByTestId('stale-draft');
    await expect(banner).toBeVisible({ timeout: 60_000 });
    await expect(banner).toContainText(/came into force while you were editing — your draft was based on/);
    await expect(page.getByLabel('Minimum bet', { exact: true })).toHaveValue('0.20');
    await page.getByLabel('Reason (required', { exact: false }).fill('E2E fx13: rebasing my draft');
    await expect(page.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
    await banner.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/g2_stale_draft_1440.png` });

    await banner.getByRole('button', { name: /Rebase onto v/ }).click();
    await expect(banner).toHaveCount(0);
    // my change survives, the other admin's change is NOT reverted
    await expect(page.getByLabel('Minimum bet', { exact: true })).toHaveValue('0.20');
    expect(await max.inputValue()).toBe(nextMax);
    expect(before).not.toBe(nextMax);
    await context.close();
  });

  test('keyboard only · a decision dialog (approve a game-limit request: Tab, arrows, typing, Enter) and the stale banner’s Retry', async ({
    browser,
    request,
  }) => {
    test.setTimeout(420_000);
    const iyer = admin('s.iyer');
    const osei = admin('k.osei');
    // the Super Admin proposes a limit change for Pinfall through the API; Compliance decides it with the keyboard only
    const slug = 'pinfall';
    const ta = await adminToken(request, iyer);
    const cfg = await call(request, ta, 'GET', `/admin/games/config/${slug}`);
    const inForce = cfg.body.inForce as { settings: Record<string, unknown>; version: number };
    const nextMax = String(inForce.settings.maxBet) === '300.00' ? '250.00' : '300.00';
    const proposed = await call(request, ta, 'POST', `/admin/games/config/${slug}/changes`, {
      settings: { ...inForce.settings, maxBet: nextMax },
      baseVersion: inForce.version,
      reason: 'E2E fx13: a request for the keyboard-only decision',
      mfaCode: await adminCode(iyer),
    });
    // a request left open by an earlier (interrupted) run is decided instead of proposing a second one
    const open = proposed.status === 409 && (proposed.body.error as { details?: { reason?: string } } | undefined)?.details?.reason === 'OPEN_REQUEST';
    expect(open ? 201 : proposed.status, JSON.stringify(proposed.body)).toBe(201);

    const { context, page } = await signedIn(browser, osei);
    await page.goto(`/admin/games/config?game=${slug}`);
    await expect(page.getByText('Awaiting 2nd approver').first()).toBeVisible();
    await page.locator('h1').first().focus();
    expect(await tabToText(page, /^Approve/)).toBe(true);
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    type Kind = 'textarea' | 'code' | 'confirm';
    const tabUntil = async (kind: Kind) => {
      for (let i = 0; i < 25; i++) {
        await page.keyboard.press('Tab');
        const hit = await page.evaluate((k) => {
          const el = document.activeElement as HTMLElement | null;
          if (k === 'textarea') return el?.tagName === 'TEXTAREA';
          if (k === 'code') return el?.tagName === 'INPUT' && el.getAttribute('autocomplete') === 'one-time-code';
          return /Approve and apply/.test(el?.textContent ?? '');
        }, kind);
        if (hit) return true;
      }
      return false;
    };
    // (this dialog offers no reason categories; the category walk is the test above)
    // the reason and the code are typed
    expect(await tabUntil('textarea')).toBe(true);
    await page.keyboard.type('E2E fx13: decided with the keyboard only');
    expect(await tabUntil('code')).toBe(true);
    await page.keyboard.type(await adminCode(osei));
    expect(await tabUntil('confirm')).toBe(true);
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(page.getByText('No open change request')).toBeVisible();

    // the stale banner: a failed refresh keeps the data; Retry is reached and used with the keyboard
    await page.goto('/admin/games/rounds');
    await expect(page.getByText('Live feed')).toBeVisible();
    const matcher = (url: URL) => url.href.startsWith(API) && url.pathname.endsWith('/admin/games/rounds');
    await page.route(matcher, (route) => route.fulfill({ status: 500, headers: json, body: JSON.stringify({ error: { code: 'INTERNAL', message: 'boom', statusCode: 500 } }) }));
    await expect(page.getByTestId('stale-banner')).toBeVisible({ timeout: 15_000 });
    await page.unroute(matcher);
    await page.locator('h1').first().focus();
    expect(await tabToText(page, /^Retry$/)).toBe(true);
    await expect(page.locator(':focus')).toHaveText('Retry');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('stale-banner')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByText('Live feed')).toBeVisible();
    await context.close();
  });

  test('truth#15 · copying a hash does not open the row\'s drawer (chain transactions)', async ({ browser }) => {
    test.setTimeout(300_000);
    const { context, page } = await signedIn(browser, admin('s.iyer'));
    await page.goto('/admin/blockchain/transactions');
    await expect(page.getByRole('heading', { name: 'Transaction monitoring', level: 1 })).toBeVisible();
    const copy = page.getByRole('button', { name: /^Copy transaction hash/ }).first();
    await expect(copy).toBeVisible(); // the DEMO database has deposits with a hash; no self-skip
    await copy.click();
    // the click was the copy button's own: no drawer / dialog opened as a side effect (it used to bubble to the row)
    await expect(page.getByRole('status').filter({ hasText: /Copied|Could not copy/ }).first()).toBeAttached();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // the explorer link (when there is one) behaves the same; a click on plain row text still opens the row
    await page.locator('tbody tr').first().locator('td').nth(1).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await context.close();
  });
});
