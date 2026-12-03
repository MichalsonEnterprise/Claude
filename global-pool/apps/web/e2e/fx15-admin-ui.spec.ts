/**
 * ADMIN UI fixes of the third wave-3 verification (fx15) against a running web (API-data build) + API with the DEMO admins of
 * the database under test. Real browser: a dialog that must survive the page refresh, keyboard-only walks, the chain pages
 * offline and with a failed refresh, the phone layout, screenshots at 1440 and 390 that are LOOKED at.
 *
 *   E2E_BASE_URL=http://localhost:3251 E2E_API_URL=http://localhost:4351 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_fx15 \
 *   E2E_ADMINS_FILE=/tmp/gp-fx15/creds/demo-admins.json \
 *     pnpm --filter @gp/web exec playwright test e2e/fx15-admin-ui.spec.ts
 *
 * Covers: runner#0 (the G3 request dialog keeps the typed reason, the chosen game and action across a >15 s refresh in which a
 * card changes, and the request goes out for the SAME game), truth#14 (it starts empty), a keyboard-only walk through a
 * decision dialog, security#9 (the export dialog starts with no purpose; a keyboard-only walk), truth#4 (no link inside a
 * button on a phone), truth#5 (chain pages: offline first load, failed refresh), truth#6 / #7 / #12 / #13 (locked page,
 * access matrix, locked nav children, environment dash), truth#3 (table twins), truth#9 (retire dialog), runner#4 (winners
 * strip on a 429), runner#5 / #6 (role labels, denial wording).
 *
 * Needs psql + E2E_DATABASE_URL (the TOTP step is chosen after the step last consumed there). Run one spec file at a time.
 * runner#4 spends the public community budget: it reads the limit from the API's X-RateLimit-Limit header (240 / minute by default,
 * `COMMUNITY_THROTTLE_LIMIT=60` on the API makes it quicker). Give every run its own output folder: PW_OUTPUT_DIR=/tmp/gp-<key>/pw-out.
 */
import { expect, type Browser, type Page } from '@playwright/test';

import { chooseCategory } from './helpers/admin-dialog';
import { ensureGamesOn, gamesComponentStatus, setGamesSwitch } from './helpers/games-switch';
import {
  admin,
  adminCode,
  adminSignIn,
  adminToken,
  API,
  createPlayer,
  psql,
  psqlWrite,
  test,
  type DemoAdmin,
} from './integration/_journey';

const SHOTS = '/tmp/gp-fx15/shots';
const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function signedIn(browser: Browser, a: DemoAdmin, width = 1440, height = 1000) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  await adminSignIn(page, a);
  return { context, page };
}

const iyer = admin('s.iyer'); // Super Admin
const osei = admin('k.osei'); // Compliance
const marin = admin('a.marin'); // Finance
const duarte = admin('r.duarte'); // Support
const moreau = admin('l.moreau'); // Marketing

test.describe.serial('ADMIN › fx15 UI fixes', () => {
  test.beforeAll(() => {
    // a request left open by an aborted run would block the next proposal for the same title
    psqlWrite(`update admin_approvals set status = 'cancelled' where target_type in ('game_config','game_status') and status = 'pending'`);
  });

  // ── runner#0 + truth#14 + a keyboard-only decision dialog ──────────────────────────────────────────────────────────────
  test('runner#0 · the G3 request dialog keeps its reason, game and action across a >15 s refresh in which a card changes; the request is for the SAME game; a keyboard-only decision', async ({
    browser,
    request,
  }) => {
    test.setTimeout(420_000);
    const player = await createPlayer(request, 'fx15');
    const { context, page } = await signedIn(browser, iyer);
    try {
      await page.goto('/admin/games/status');
      await expect(page.getByRole('heading', { name: 'Game status', level: 1 })).toBeVisible();
      await page.getByRole('button', { name: 'Request a status change' }).click();
      const dialog = page.getByRole('dialog');
      // truth#14: nothing is pre-selected — not the first title, not "Pause new bets"
      await expect(dialog.getByRole('combobox', { name: 'Game' })).toContainText('Choose a game');
      await expect(dialog.getByRole('combobox', { name: 'Action' })).toContainText('Choose an action');
      await expect(dialog.getByRole('button', { name: 'Send for approval' })).toBeDisabled();
      await expect(dialog.getByRole('heading')).toContainText('Request a status change');

      await dialog.getByRole('combobox', { name: 'Game' }).click();
      await page.getByRole('option', { name: /^Double Side/ }).click();
      await dialog.getByRole('combobox', { name: 'Action' }).click();
      await page.getByRole('option', { name: 'Pause new bets' }).click();
      await expect(dialog.getByRole('heading')).toContainText('Pause new bets');
      await chooseCategory(dialog);
      await dialog.getByLabel('Reason (required)').fill('Investigating a settlement delay on the coin stream');

      // a DIFFERENT card changes while the dialog is open (a bet on Pool Dice moves its 24 h counters and its last-bet time);
      // the page refreshes every 15 s and `data.cards` becomes a new array — that used to wipe the whole form
      const headers = { authorization: `Bearer ${player.token}`, 'x-country': 'PT' };
      for (let i = 0; i < 3; i++) {
        const res = await request.post(`${API}/games/pool-dice/bets`, {
          headers,
          data: { stake: '1.00', params: { target: '50.50', condition: 'over' }, idempotencyKey: `fx15-${Date.now()}-${i}` },
        });
        expect(res.status(), await res.text()).toBe(201);
        await page.waitForTimeout(6_500);
      }
      // > 19 s have passed: at least one refresh happened with a changed card — everything typed is still there
      await expect(dialog.getByLabel('Reason (required)')).toHaveValue('Investigating a settlement delay on the coin stream');
      await expect(dialog.getByRole('combobox', { name: 'Game' })).toContainText('Double Side');
      await expect(dialog.getByRole('combobox', { name: 'Action' })).toContainText('Pause new bets');
      await page.screenshot({ path: `${SHOTS}/g3-dialog-after-20s-1440.png` });

      await dialog.getByLabel('Authenticator code').fill(await adminCode(iyer));
      await dialog.getByRole('button', { name: 'Send for approval' }).click();
      await expect(dialog).toBeHidden();
      // the request is for Double Side, not for the first title
      const card = (name: string) => page.getByRole('listitem').filter({ hasText: name });
      await expect(card('Double Side').getByRole('button', { name: /^Review AR-/ })).toBeVisible();
      await expect(card('Orbit Rush').getByRole('button', { name: /^Review AR-/ })).toHaveCount(0);
      const target = psql(`select target_id from admin_approvals where target_type = 'game_status' and status = 'pending' order by created_at desc limit 1`);
      expect(target).toBe('double-side');
    } finally {
      await context.close();
    }

    // a decision dialog, keyboard only: Compliance rejects the pending request (nothing is applied, nothing is left behind)
    const k = await signedIn(browser, osei);
    try {
      const p = k.page;
      await p.goto('/admin/games/status');
      await expect(p.getByText('Awaiting 2nd approver').first()).toBeVisible();
      const reject = p.getByRole('button', { name: 'Reject', exact: true });
      await reject.focus();
      await p.keyboard.press('Enter');
      const dialog = p.getByRole('dialog');
      await expect(dialog.getByRole('heading')).toContainText(/Reject /);
      // keyboard only from here: Tab reaches the reason field (the dialog traps focus, nothing outside is reachable)
      const reasonField = dialog.getByLabel('Reason (required)');
      for (let i = 0; i < 6 && !(await reasonField.evaluate((el) => el === document.activeElement)); i++) await p.keyboard.press('Tab');
      await expect(reasonField).toBeFocused();
      await p.keyboard.type('Not needed: the coin stream is healthy');
      await p.keyboard.press('Tab');
      await expect(dialog.getByLabel('Authenticator code')).toBeFocused();
      await p.keyboard.type(await adminCode(osei));
      // Tab → Cancel → the confirm button, and Enter sends it
      await p.keyboard.press('Tab');
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await p.keyboard.press('Tab');
      await expect(dialog.getByRole('button', { name: 'Reject request' })).toBeFocused();
      await p.screenshot({ path: `${SHOTS}/g3-decision-keyboard-1440.png` });
      await p.keyboard.press('Enter');
      await expect(dialog).toBeHidden();
      await expect(p.getByText('Nothing is pending').or(p.getByText(/None open/)).first()).toBeVisible();
    } finally {
      await k.context.close();
    }
  });

  // ── the G3 dialog on a phone: the six code boxes fit (found in the 390 screenshot) ─────────────────────────────────────
  test('390 · the G3 request dialog on a phone: the six code boxes fit inside the dialog body (the sixth was clipped), nothing scrolls sideways', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const { context, page } = await signedIn(browser, iyer, 390, 844);
    try {
      await page.goto('/admin/games/status');
      await page.getByRole('button', { name: 'Request a status change' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByLabel('Authenticator code')).toBeVisible();
      const fit = await dialog.evaluate((d) => {
        const body = d.querySelector('[data-slot="dialog-body"]') as HTMLElement;
        const input = d.querySelector('input[autocomplete="one-time-code"]') as HTMLElement;
        const boxes = Array.from((input.parentElement as HTMLElement).querySelectorAll('span')).filter((n) => n.className.includes('h-14'));
        const pad = Number(getComputedStyle(body).paddingRight.replace('px', '')) || 0; // layout pixels, not money
        const bodyRight = body.getBoundingClientRect().right - pad;
        return {
          n: boxes.length,
          lastRight: Math.max(...boxes.map((b) => b.getBoundingClientRect().right)),
          bodyRight,
          minWidth: Math.min(...boxes.map((b) => b.getBoundingClientRect().width)),
        };
      });
      expect(fit.n).toBe(6);
      expect(fit.lastRight, `last box right ${fit.lastRight} > body content right ${fit.bodyRight}`).toBeLessThanOrEqual(fit.bodyRight + 0.5);
      expect(fit.minWidth).toBeGreaterThanOrEqual(36);
      expect(await noOverflow(page)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `${SHOTS}/g3-dialog-otp-390.png` });
    } finally {
      await context.close();
    }
  });

  // ── security#9 + a keyboard-only walk through the export dialog ────────────────────────────────────────────────────────
  test('security#9 · the export dialog starts with no purpose; keyboard-only walk to a generated file (Finance, 1440 and 390)', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const { context, page } = await signedIn(browser, marin);
    try {
      await page.goto('/admin/finance/ledger');
      await expect(page.getByRole('heading', { name: /ledger/i, level: 1 })).toBeVisible();
      const open = page.getByRole('button', { name: 'Export CSV' }).first();
      await open.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading')).toContainText('Export CSV');
      const purpose = dialog.getByRole('combobox', { name: /^Purpose/ });
      await expect(purpose).toContainText('Choose a purpose'); // not the first category
      await expect(dialog.getByRole('button', { name: 'Generate CSV' })).toBeDisabled();
      await purpose.focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await expect(purpose).not.toContainText('Choose a purpose');
      await page.keyboard.press('Tab');
      await expect(dialog.getByLabel(/^Reason for export/)).toBeFocused();
      await page.keyboard.type('November close for the finance review');
      await page.keyboard.press('Tab');
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await page.keyboard.press('Tab');
      const generate = dialog.getByRole('button', { name: 'Generate CSV' });
      await expect(generate).toBeFocused();
      await expect(generate).toBeEnabled();
      await page.screenshot({ path: `${SHOTS}/export-dialog-1440.png` });
      await page.keyboard.press('Enter');
      await expect(dialog.getByText('Export ready')).toBeVisible();
      // opened again: the purpose is empty again, never the last one
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await open.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog').getByRole('combobox', { name: /^Purpose/ })).toContainText('Choose a purpose');
      await page.keyboard.press('Escape');
      // phone width
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('button', { name: 'Export CSV' }).first().click();
      await expect(page.getByRole('dialog').getByRole('combobox', { name: /^Purpose/ })).toContainText('Choose a purpose');
      expect(await noOverflow(page)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `${SHOTS}/export-dialog-390.png` });
    } finally {
      await context.close();
    }
  });

  // ── truth#4 + truth#9 + truth#14 (marketing) at 390 ────────────────────────────────────────────────────────────────────
  test('truth#4 / truth#9 / truth#14 · a marketing phone card is a card with its own link — no link inside a button; the Retire dialog names what is removed; a new promotion has no programme', async ({
    browser,
    request,
  }) => {
    test.setTimeout(240_000);
    // two drafts the phone list can show (the DEMO seed holds no marketing items): an info notice and a regulatory notice
    const token = await adminToken(request, moreau);
    const made: string[] = [];
    for (const [type, title, message] of [
      ['info', 'E2E fx15 statement notice', 'Your monthly statement is ready in your account.'],
      ['regulatory', 'E2E fx15 terms notice', 'The terms of use were updated; read them in the legal section.'],
    ] as const) {
      const res = await request.post(`${API}/admin/marketing/items`, {
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        data: {
          kind: 'announcement',
          content: {
            type,
            title,
            message,
            statusHref: null,
            schedule: { startsAt: null, endsAt: null },
            channels: { siteBanner: true, inApp: false },
          },
          reason: 'E2E fx15: draft for the phone card test',
        },
      });
      expect(res.status(), await res.text()).toBe(201);
      made.push(((await res.json()) as { id: string }).id);
    }
    const { context, page } = await signedIn(browser, moreau, 390, 844);
    try {
      for (const path of ['/admin/marketing/announcements', '/admin/marketing/banners', '/admin/marketing/notifications']) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await page.waitForTimeout(600);
        expect(await page.locator('button a, a button').count(), `${path}: nested interactive elements`).toBe(0);
        expect(await noOverflow(page), `${path} overflows at 390`).toBeLessThanOrEqual(1);
      }
      await page.goto('/admin/marketing/announcements');
      const open = page.getByRole('link', { name: /^Open →/ }).first();
      await expect(open).toBeVisible();
      const box = await open.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(43);
      await open.focus();
      await expect(open).toBeFocused();
      await page.screenshot({ path: `${SHOTS}/marketing-announcements-390.png` });
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/admin\/marketing\/items\/[0-9a-f-]{36}$/);

      // truth#9: the Retire dialog says what is removed and who sees it, and no longer calls it "never needs a review"
      await page.goto(`/admin/marketing/items/${made[1]}`);
      await page.getByRole('button', { name: 'Retire' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading')).toContainText('Retire');
      await expect(dialog).toContainText('Regulatory notice announcement');
      await expect(dialog).toContainText('Nobody sees it now');
      await expect(dialog).toContainText('no second admin reviews it in this build');
      await expect(dialog).not.toContainText('never needs a review');
      await page.screenshot({ path: `${SHOTS}/marketing-retire-390.png` });
      await dialog.getByRole('button', { name: 'Cancel' }).click();

      // truth#14: a new promotion has no programme chosen
      await page.goto('/admin/marketing/items/new?kind=promotion');
      await expect(page.getByRole('combobox', { name: 'Programme' })).toContainText('Choose');
    } finally {
      await context.close();
      // the drafts stay in the history (items are append-only); retire them so the lists of later specs stay short
      for (const id of made) {
        const res = await request.post(`${API}/admin/marketing/items/${id}/retire`, {
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          data: { reason: 'E2E fx15: cleanup of the test drafts' },
        });
        expect([200, 201, 409]).toContain(res.status());
      }
    }
  });

  // ── truth#5 · chain pages offline and with a failed refresh ────────────────────────────────────────────────────────────
  test('truth#5 · chain list pages: offline at first load says "You are offline"; a failed refresh keeps the rows under a banner', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const { context, page } = await signedIn(browser, iyer);
    try {
      await page.goto('/admin/blockchain/health');
      await expect(page.getByRole('heading', { name: 'Network health', level: 1 })).toBeVisible();
      // table twin of the throughput chart (truth#3): one row per bucket, visually hidden but in the accessibility tree
      const twin = page.getByTestId('throughput-table');
      await expect(twin).toBeAttached();
      expect(await twin.locator('tbody tr').count()).toBeGreaterThan(3);
      expect(await twin.locator('thead th').allTextContents()).toEqual([
        'Bucket starts (UTC)',
        'Deposits detected',
        'Withdrawals sent',
        'Round steps',
        'Total',
      ]);
      await page.screenshot({ path: `${SHOTS}/chain-health-1440.png`, fullPage: true });

      for (const [link, heading, panelCheck] of [
        ['Events', 'Blockchain events', 'Event stream'],
        ['Transactions', 'Transaction monitoring', 'In flight now'],
        ['Failed', 'Failed transactions', 'Needs attention'],
      ] as const) {
        // the browser goes offline BEFORE the page is opened: TanStack pauses the first load
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await page.getByRole('navigation', { name: /Blockchain/i }).getByRole('link', { name: new RegExp(`^${link}`) }).first().click();
        await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
        await expect(page.getByTestId('offline-panel')).toBeVisible();
        await expect(page.getByText('You are offline').first()).toBeVisible();
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0); // not a skeleton forever
        await page.screenshot({ path: `${SHOTS}/chain-${link.toLowerCase()}-offline-1440.png` });
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect(page.getByTestId('offline-panel')).toBeHidden();
        await expect(page.getByText(panelCheck).first()).toBeVisible();
      }

      // a failed refresh: rows stay, the banner says so, and Retry (after the failure is gone) restores the page
      await page.goto('/admin/blockchain/events');
      await expect(page.getByText('Event stream').first()).toBeVisible();
      const rowsBefore = await page.getByRole('row').count();
      await page.route(/\/admin\/blockchain\/events\?/, (route) =>
        route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'boom', statusCode: 500 } }),
        }),
      );
      await expect(page.getByTestId('stale-banner')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(/Could not refresh/)).toBeVisible();
      expect(await page.getByRole('row').count()).toBe(rowsBefore); // the table was not replaced by an error panel
      await page.screenshot({ path: `${SHOTS}/chain-events-stale-1440.png` });
      await page.unroute(/\/admin\/blockchain\/events\?/);
      await page.getByTestId('stale-banner').getByRole('button', { name: 'Retry' }).click();
      await expect(page.getByTestId('stale-banner')).toBeHidden({ timeout: 30_000 });

      // the browser REALLY goes offline (Playwright's network emulation, not only the `offline` event): the auto-refresh is
      // paused, the rows stay under "You are offline", and when the network is back the banner goes by itself
      await page.goto('/admin/blockchain/transactions');
      await expect(page.getByText('In flight now').first()).toBeVisible();
      await context.setOffline(true);
      await expect(page.getByTestId('stale-banner')).toContainText(/You are offline/, { timeout: 60_000 });
      await expect(page.getByText('In flight now').first()).toBeVisible(); // the data already loaded is still there
      await page.screenshot({ path: `${SHOTS}/chain-transactions-real-offline-1440.png` });
      await context.setOffline(false);
      await expect(page.getByTestId('stale-banner')).toBeHidden({ timeout: 60_000 });
    } finally {
      await context.setOffline(false).catch(() => undefined);
      await context.close();
    }
  });

  // ── truth#6 / #7 / #12 / #13 · the no-access page, the matrix, the shell ───────────────────────────────────────────────
  test('truth#6/#7/#12/#13 · Support: a locked child names itself, the matrix says "By role", locked children are announced, the environment is a dash without system.read', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const { context, page } = await signedIn(browser, duarte);
    try {
      // truth#13: while the health route does not answer (here: it fails), the shell prints a dash — no assumed environment or version
      await page.route(/\/admin\/system\/health/, (route) =>
        route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'boom', statusCode: 500 } }),
        }),
      );
      await page.goto('/admin/compliance/kyc');
      const nav = page.getByRole('navigation', { name: 'Admin navigation' });
      await expect(nav.getByText(/Environment —/)).toBeVisible();
      await page.waitForTimeout(1500); // the failed answer has arrived: still a dash
      await expect(nav.getByText(/Environment —/)).toBeVisible();
      await expect(nav.getByText(/development|v0\.1\.0/)).toHaveCount(0);
      await expect(page.getByRole('banner').getByText(/DEMO · development/)).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/shell-env-dash-1440.png` });
      // once health answers, exactly what it reports is printed
      await page.unroute(/\/admin\/system\/health/);
      await page.reload();
      await expect(nav.getByText(/DEMO · development · testnet · v\d/)).toBeVisible();
      // truth#12: a child the role cannot open is announced as such
      const locked = nav.getByRole('link', { name: 'Self-exclusion — no access for your role' });
      await expect(locked).toBeVisible();
      await locked.click();
      await expect(page).toHaveURL(/\/admin\/no-access\?page=/);
      const box = page.getByTestId('admin-no-access');
      await expect(box.getByRole('heading', { name: /You don.t have access to Self-exclusion/, level: 2 })).toBeVisible();
      await expect(box).not.toContainText("You don't have access to Compliance");
      await expect(box.getByTestId('no-access-needs')).toContainText('Needs all of:');
      await expect(box.getByTestId('no-access-needs')).toContainText('aml.read');
      await expect(box.getByTestId('no-access-needs')).toContainText('rg.read');
      await expect(box).toContainText('it can open other pages of Compliance');
      // truth#7: the matrix says "By role" for the chain and the pool rows
      const table = box.getByRole('table', { name: 'Your access by module' });
      await expect(table.getByRole('row', { name: /Blockchain Management/ })).toContainText('By role: Super Admin, Finance, Compliance');
      await expect(table.getByRole('row', { name: /Game Management/ })).toContainText('Denied');
      await page.screenshot({ path: `${SHOTS}/no-access-support-1440.png`, fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/admin/no-access?page=%2Fadmin%2Fcompliance%2Fself-exclusion');
      await expect(page.getByTestId('admin-no-access')).toBeVisible();
      expect(await noOverflow(page)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `${SHOTS}/no-access-support-390.png`, fullPage: true });
      // a group link keeps the group wording
      await page.goto('/admin/no-access?area=marketing');
      await expect(page.getByRole('heading', { name: /You don.t have access to Marketing/, level: 2 })).toBeVisible();
    } finally {
      await context.close();
    }
    // Compliance: the Games approve cell is "Needs approval" (games.configure), System approve too (system.config.manage)
    const k = await signedIn(browser, osei);
    try {
      await k.page.goto('/admin/no-access?area=affiliates');
      const table = k.page.getByTestId('admin-no-access').getByRole('table', { name: 'Your access by module' });
      await expect(table.getByRole('row', { name: /Game Management/ })).toContainText('Needs approval');
      await expect(table.getByRole('row', { name: /^System/ })).toContainText('Needs approval');
      await expect(table.getByRole('row', { name: /Blockchain Management/ })).toContainText('Needs approval');
    } finally {
      await k.context.close();
    }
  });

  // ── truth#3 · table twins, runner#5 / #6 ───────────────────────────────────────────────────────────────────────────────
  test('truth#3 / runner#5 / runner#6 · chart table twins, role labels on S5, a read denial without "Nothing was changed"', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const s = await signedIn(browser, iyer);
    try {
      const p = s.page;
      await p.goto('/admin/blockchain/gas');
      await expect(p.getByRole('heading', { name: 'Gas statistics', level: 1 })).toBeVisible();
      const gas = p.getByTestId('gas-daily-table');
      await expect(gas).toBeAttached();
      expect(await gas.locator('tbody tr').count()).toBeGreaterThanOrEqual(7);
      await p.screenshot({ path: `${SHOTS}/chain-gas-1440.png`, fullPage: true });
      await p.goto('/admin/affiliates/statistics');
      await expect(p.getByRole('heading', { name: 'Referral statistics', level: 1 })).toBeVisible();
      const daily = p.getByTestId('daily-clicks-table');
      await expect(daily).toBeAttached();
      expect(await daily.locator('tbody tr').count()).toBeGreaterThanOrEqual(7);
      expect(await noOverflow(p)).toBeLessThanOrEqual(1); // the sr-only table never widens the page
      await p.screenshot({ path: `${SHOTS}/affiliates-stats-1440.png`, fullPage: true });
      // runner#5
      await p.goto('/admin/system/security');
      await expect(p.getByRole('heading', { name: 'Security', level: 1 })).toBeVisible();
      await expect(p.getByText('Super Admin').first()).toBeVisible();
      const body = (await p.locator('main').innerText()).replace(/\s+/g, ' ');
      expect(body).not.toMatch(/\b(super_admin|read_only|support|finance|compliance|marketing)\b(?!\s*[a-z])/);
      await p.screenshot({ path: `${SHOTS}/system-security-1440.png`, fullPage: true });
      await p.setViewportSize({ width: 390, height: 844 });
      await p.goto('/admin/system/security');
      await expect(p.getByRole('heading', { name: 'Security', level: 1 })).toBeVisible();
      await p.waitForTimeout(800);
      expect(await noOverflow(p)).toBeLessThanOrEqual(1);
      await p.screenshot({ path: `${SHOTS}/system-security-390.png`, fullPage: true });
    } finally {
      await s.context.close();
    }
    // runner#6: Finance opens /admin/games — a READ denial, no dash for a count, no "Nothing was changed"
    const f = await signedIn(browser, marin);
    try {
      await f.page.goto('/admin/games');
      await expect(f.page.getByText(/can.t open this page/i)).toBeVisible();
      const body = (await f.page.locator('main').innerText()).replace(/\s+/g, ' ');
      expect(body).not.toMatch(/Nothing was changed/);
      expect(body).not.toMatch(/for the\s*[—-]\s*engine titles/);
      await f.page.screenshot({ path: `${SHOTS}/games-finance-denied-1440.png` });
    } finally {
      await f.context.close();
    }
  });

  // ── truth#10 · geo dialog: permit shows its legal basis before a code is typed ─────────────────────────────────────────
  test('truth#10 · a permit offers only the legal-basis categories, says so up front, and a typed code survives the country fix', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const { context, page } = await signedIn(browser, osei);
    try {
      await page.goto('/admin/compliance/restricted-countries');
      await expect(page.getByRole('heading', { name: 'Restricted countries', level: 1 })).toBeVisible();
      await page.getByRole('button', { name: 'Propose change' }).first().click();
      const dialog = page.getByRole('dialog');
      // nothing typed yet: the confirm waits and says why
      await expect(dialog.getByTestId('reason-dialog-blocked')).toContainText('two-letter ISO country code');
      await expect(dialog.getByRole('button', { name: 'Send for approval', exact: true })).toBeDisabled();
      await dialog.getByRole('combobox', { name: 'Change' }).click();
      await page.getByRole('option', { name: /Permit/ }).click();
      // the legal basis is stated BEFORE any code is typed, and only those categories are offered
      await expect(dialog.getByTestId('geo-permit-basis')).toContainText('Licence condition or Legal advice');
      await dialog.getByRole('combobox', { name: 'Reason category' }).click();
      const options = page.getByRole('option');
      await expect(options).toHaveCount(2);
      await expect(options.nth(0)).toHaveText('Licence condition');
      await expect(options.nth(1)).toHaveText('Legal advice');
      await options.nth(1).click();
      await dialog.getByLabel('Reason (required)').fill('Legal advice: the restriction no longer applies');
      await dialog.getByLabel('Authenticator code').fill('123456');
      await dialog.getByLabel('Country (ISO code)').fill('Q');
      await expect(dialog.getByRole('button', { name: 'Send for approval', exact: true })).toBeDisabled();
      await expect(dialog.getByLabel('Authenticator code')).toHaveValue('123456'); // nothing was sent, nothing cleared
      // switching back to a restriction drops a category the new list does not offer? (it offers all five, so it is kept)
      await page.screenshot({ path: `${SHOTS}/geo-dialog-permit-1440.png` });
      await dialog.getByRole('button', { name: 'Cancel' }).click();
    } finally {
      await context.close();
    }
  });

  // ── power#2 · the global games switch is said on G1 and G3 ─────────────────────────────────────────────────────────────
  test('power#2 · with the S6 global switch OFF the Games console says so: banner, "Accepting new bets · 0", per-title state (Super Admin, 1440 and 390)', async ({
    browser,
    request,
  }) => {
    test.setTimeout(420_000);
    psqlWrite(`update admin_approvals set status = 'cancelled' where status = 'pending' and action like 'system.%'`);
    const { context, page } = await signedIn(browser, iyer);
    try {
      // switched off through the audited API (a request by one admin, an approval by a different one); `finally` puts it back
      await setGamesSwitch(request, iyer, osei, false, 'fx15 power#2');
      expect(await gamesComponentStatus(request)).toBe('paused');
      await page.goto('/admin/games');
      await expect(page.getByRole('heading', { name: 'Games', level: 1 })).toBeVisible();
      const banner = page.getByTestId('global-switch-banner');
      await expect(banner).toBeVisible();
      await expect(banner).toContainText('All games are paused by the global switch');
      await expect(banner.getByRole('link', { name: 'Open System configuration' })).toBeVisible();
      await expect(page.getByText(/titles paused by the global switch/).first()).toBeVisible();
      // the catalogue table (the phone cards of the same rows are in the DOM too, hidden at this width)
      await expect(page.locator('table').getByText('Paused · global switch').first()).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/games-list-global-off-1440.png` });

      await page.goto('/admin/games/status');
      await expect(page.getByRole('heading', { name: 'Game status', level: 1 })).toBeVisible();
      await expect(page.getByTestId('global-switch-banner')).toBeVisible();
      await expect(page.getByText('Accepting new bets · 0')).toBeVisible();
      await expect(page.getByTestId('health-paused-global')).toContainText(/Paused by the global switch · \d+/);
      await expect(page.getByText('Global games switch (S6)')).toBeVisible();
      // the cards say the same, and a held-back title offers no pause of its own
      const poolDice = page.getByRole('listitem').filter({ hasText: 'Pool Dice' });
      await expect(poolDice.getByText('Paused · global switch')).toBeVisible();
      await expect(poolDice.getByRole('button', { name: /Request pause of new bets/ })).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/games-status-global-off-1440.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(600);
      expect(await noOverflow(page)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `${SHOTS}/games-status-global-off-390.png` });
      await page.goto('/admin/games');
      await expect(page.getByTestId('global-switch-banner')).toBeVisible();
      expect(await noOverflow(page)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `${SHOTS}/games-list-global-off-390.png` });
    } finally {
      await context.close();
      await ensureGamesOn(request, iyer, osei, 'fx15 power#2');
    }
    // back on: no banner
    expect(await gamesComponentStatus(request)).not.toBe('paused');
    const back = await signedIn(browser, iyer);
    try {
      await back.page.goto('/admin/games/status');
      await expect(back.page.getByRole('heading', { name: 'Game status', level: 1 })).toBeVisible();
      await expect(back.page.getByTestId('global-switch-banner')).toHaveCount(0);
    } finally {
      await back.context.close();
    }
  });

  // ── power#3 · a request whose requester was disabled cannot be approved ────────────────────────────────────────────────
  test('power#3 · the requester was disabled: the card and the inbox row say so, Approve is disabled, the API refuses (409), Reject still works', async ({
    browser,
    request,
  }) => {
    test.setTimeout(420_000);
    psqlWrite(`update admin_approvals set status = 'cancelled' where target_type = 'game_status' and status = 'pending'`);
    // Compliance asks for a pause of Pool Keno (through the API, as the console does)
    const to = await adminToken(request, osei);
    const proposed = await request.post(`${API}/admin/games/status/pool-keno/requests`, {
      headers: { authorization: `Bearer ${to}`, 'content-type': 'application/json' },
      data: { action: 'pause', reason: 'E2E fx15 power#3: a request that will lose its requester', mfaCode: await adminCode(osei) },
    });
    expect(proposed.status(), await proposed.text()).toBe(201);
    const approvalId = String(((await proposed.json()) as { approvalId: string }).approvalId);
    let context: Awaited<ReturnType<Browser['newContext']>> | null = null;
    try {
      // ops disables the requester's account (there is no admin-disable route in this build: an ops action on the database)
      psqlWrite(`update admin_users set status = 'disabled' where email = '${osei.email}'`);
      const s = await signedIn(browser, iyer);
      context = s.context;
      const page = s.page;
      await page.goto('/admin/games/status');
      await expect(page.getByText('Awaiting 2nd approver').first()).toBeVisible();
      const notice = page.getByTestId('requester-notice');
      await expect(notice).toContainText('Requester disabled');
      await expect(page.getByRole('button', { name: 'Approve request' })).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Reject', exact: true })).toBeEnabled();
      await page.screenshot({ path: `${SHOTS}/g3-requester-disabled-1440.png` });
      // the inbox row
      await page.goto('/admin/approvals');
      await expect(page.getByRole('heading', { name: 'Approvals', level: 1 })).toBeVisible();
      await expect(page.getByTestId('inbox-requester-state').first()).toContainText('Requester disabled · decline only');
      await page.screenshot({ path: `${SHOTS}/inbox-requester-disabled-1440.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(600);
      expect(await noOverflow(page)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `${SHOTS}/inbox-requester-disabled-390.png` });
      await page.setViewportSize({ width: 1440, height: 1000 });
      // the server refuses the approval too (the button is a courtesy; the guard is the API)
      const ti = await adminToken(request, iyer);
      const approve = await request.post(`${API}/admin/games/requests/${approvalId}/decision`, {
        headers: { authorization: `Bearer ${ti}`, 'content-type': 'application/json' },
        data: { decision: 'approve', reason: 'E2E fx15 power#3: must be refused', mfaCode: await adminCode(iyer) },
      });
      expect(approve.status(), await approve.text()).toBe(409);
      expect(JSON.stringify(await approve.json())).toMatch(/REQUESTER_DISABLED/);
      // …and declining is still possible: the stale request is cleaned up through the UI
      await page.goto('/admin/games/status');
      await page.getByRole('button', { name: 'Reject', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Reason (required)').fill('Declined: the requester account was disabled');
      await dialog.getByLabel('Authenticator code').fill(await adminCode(iyer));
      await dialog.getByRole('button', { name: 'Reject request' }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText(/None open/).first()).toBeVisible();
    } finally {
      psqlWrite(`update admin_users set status = 'active' where email = '${osei.email}'`);
      psqlWrite(`update admin_approvals set status = 'cancelled' where target_type = 'game_status' and status = 'pending'`);
      await context?.close();
    }
  });

  // ── runner#4 · the winners strip under a REAL 429 ──────────────────────────────────────────────────────────────────────
  test('runner#4 · GET /community/winners answering 429 (the real per-IP budget, for the server render AND the browser): the home strip and the table say so, with a retry — no skeletons forever', async ({
    page,
    request,
  }) => {
    test.setTimeout(360_000);
    // spend the public budget (COMMUNITY_THROTTLE_DEFAULT = 240 / minute / IP since fx18; the API announces its own limit in
    // `X-RateLimit-Limit`): the server-side prefetch of the home page and the browser then both get 429. The loop follows the limit
    // the API reports instead of assuming one (fx22, verify5 runner#7: it assumed 60 and could never reach a 429 once the limit
    // was raised); an API started with COMMUNITY_THROTTLE_LIMIT=60 makes it faster, nothing more.
    let throttled = 0;
    let budget = 300;
    for (let i = 0; i < budget && throttled < 5; i++) {
      const res = await request.get(`${API}/community/winners?scope=all&period=7d&pageSize=12`);
      if (i === 0) {
        const limit = Number(res.headers()['x-ratelimit-limit']);
        if (Number.isFinite(limit) && limit > 0) budget = limit + 40;
      }
      if (res.status() === 429) throttled++;
    }
    expect(throttled, 'the winners route answered 429').toBeGreaterThanOrEqual(5);
    await page.goto('/');
    const strip = page.getByTestId('recent-wins-error');
    await expect(strip).toBeVisible({ timeout: 45_000 });
    await expect(strip.getByRole('button', { name: /Try again/ })).toBeVisible();
    // no skeleton is left in the activity section, and both strips carry their own retry
    await expect(page.locator('#activity .animate-pulse')).toHaveCount(0);
    await expect(page.locator('#activity').getByRole('button', { name: /Try again/ })).toHaveCount(2);
    // every spec starts as a returning visitor (e2e/helpers/test.ts), so the cookie banner is normally not there; a banner that IS
    // there covers the strip on a phone: decline it (a visitor's choice, never pre-made) before the screenshots
    const decline = page.getByRole('button', { name: 'Reject non-essential' });
    if ((await decline.count()) > 0) await decline.click();
    await page.locator('#activity').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/home-winners-429-1440.png` });
    await expect(page.locator('#activity')).not.toContainText('The latest 0 settled wins');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#activity').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/home-winners-429-390.png` });
    expect(await noOverflow(page)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1440, height: 1000 });
    // when the budget is back, Try again loads the real feed. The browser cannot read Retry-After across origins (the API
    // does not expose the header, a hand-off to fx14), so the button counts down the 10 s default; a click that comes before
    // the 60 s block is over gets a fresh 429 and a fresh countdown, so the test keeps asking like a person would.
    const deadline = Date.now() + 150_000;
    while ((await page.getByTestId('recent-wins-error').count()) > 0 && Date.now() < deadline) {
      const again = page.getByTestId('recent-wins-error').getByRole('button', { name: 'Try again' });
      if ((await again.count()) > 0 && (await again.isEnabled())) await again.click().catch(() => undefined);
      await page.waitForTimeout(3_000);
    }
    await expect(page.getByTestId('recent-wins-error')).toBeHidden();
    await expect(page.locator('#activity .animate-pulse')).toHaveCount(0);
  });
});
