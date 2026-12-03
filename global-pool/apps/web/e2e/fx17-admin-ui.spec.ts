/**
 * ADMIN UI fixes of the fourth wave-3 verification (fx17) against a running web (API-data build) + API with the DEMO admins of the
 * database under test. Real browser: the plain-text rule on the marketing forms (live reason beside the field, the server's refusal on
 * submit), the self-exclusion register for a role without the personal-data permission, the audit feed with hidden fields, the KYC
 * detail for a role that cannot decide, a direct 403 on a locked page, and the KPI tiles at 390 px. Screenshots at 1440 and 390 that
 * are LOOKED at.
 *
 *   E2E_BASE_URL=http://localhost:3271 E2E_API_URL=http://localhost:4371 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_fx17 \
 *   E2E_ADMINS_FILE=/tmp/gp-fx17/creds/demo-admins.json \
 *     pnpm --filter @gp/web exec playwright test e2e/fx17-admin-ui.spec.ts
 *
 * Covers: security#0 / #10 (marketing text), security#6 (register handle), security#7 (audit dashes), security#11 (KYC canDecide),
 * runner#5 (KPI tiles at 390), runner#12 (a direct 403 names the permissions), the G2 Twenty-One note.
 *
 * Needs psql + E2E_DATABASE_URL (the TOTP step is chosen after the step last consumed there). Run one spec file at a time.
 */
import { mkdirSync } from 'node:fs';

import { expect, type BrowserContext, type Page } from '@playwright/test';

import { admin, adminSignIn, adminToken, API, psql, psqlWrite, test, type DemoAdmin } from './integration/_journey';

const SHOTS = '/tmp/gp-fx17/shots';
mkdirSync(SHOTS, { recursive: true });

const iyer = admin('s.iyer'); // Super Admin
const osei = admin('k.osei'); // Compliance
const marin = admin('a.marin'); // Finance
const duarte = admin('r.duarte'); // Support
const moreau = admin('l.moreau'); // Marketing
const lindqvist = admin('e.lindqvist'); // Read-only external auditor

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/**
 * Defects of the KPI tiles on the current page: a truncated element inside a tile, a word that was broken in the middle, a tile that
 * is wider than its own box. A tile = the nearest bordered rounded box around a big number.
 */
async function tileDefects(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const numbers = [...document.querySelectorAll<HTMLElement>('main [class*="text-number-m"], main [class*="text-number-s"]')];
    const tiles = new Set<HTMLElement>();
    for (const n of numbers) {
      const t = n.closest<HTMLElement>('[class*="rounded-lg"][class*="border"]');
      if (t) tiles.add(t);
    }
    for (const tile of tiles) {
      const name = (tile.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      if (tile.scrollWidth > tile.clientWidth + 1) out.push(`wide tile: ${name}`);
      for (const el of tile.querySelectorAll<HTMLElement>('*')) {
        const cs = getComputedStyle(el);
        if (cs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) out.push(`truncated "${(el.textContent ?? '').trim().slice(0, 30)}" in tile: ${name}`);
      }
      const walker = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const value = node.textContent ?? '';
        // a word wrapped at its own hyphen is normal word breaking: every hyphen- / slash-separated piece is judged alone
        for (const m of value.matchAll(/[^\s\-–—/]{3,}/g)) {
          const r = document.createRange();
          r.setStart(node, m.index);
          r.setEnd(node, m.index + m[0].length);
          const tops = new Set([...r.getClientRects()].map((q) => Math.round(q.top)));
          if (tops.size > 1) out.push(`broken word "${m[0]}" in tile: ${name}`);
        }
      }
    }
    return out;
  });
}

async function open(page: Page, url: string) {
  await page.goto(url);
  await expect(page.locator('main h1').first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(900);
}

test.describe.serial('ADMIN › fx17 UI fixes', () => {
  const contexts: Record<string, { context: BrowserContext; page: Page }> = {};
  const as = (a: DemoAdmin) => contexts[a.email]!.page;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    for (const a of [iyer, osei, marin, duarte, moreau, lindqvist]) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      const page = await context.newPage();
      await adminSignIn(page, a);
      contexts[a.email] = { context, page };
    }
  });
  test.afterAll(async () => {
    for (const c of Object.values(contexts)) await c.context.close();
  });

  // ── runner#5 · the KPI tiles at 390 ───────────────────────────────────────────────────────────────────────────────────
  test('runner#5 · G1 at 390: the tile titles wrap and "awaiting approver" is not cut; no console page has a truncated or broken KPI tile', async () => {
    test.setTimeout(600_000);
    const page = as(iyer);
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, '/admin/games');
    for (const label of ['Titles live', 'Paused for new bets', 'In maintenance', 'Change requests']) {
      const el = page.getByText(label, { exact: true }).first();
      await expect(el).toBeVisible();
      const box = await el.evaluate((n) => ({ s: (n as HTMLElement).scrollWidth, c: (n as HTMLElement).clientWidth }));
      expect(box.s, `${label} is cut`).toBeLessThanOrEqual(box.c + 1);
    }
    await expect(page.getByText('awaiting approver')).toBeVisible();
    expect(await tileDefects(page)).toEqual([]);
    expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SHOTS}/games-390.png` });
    // the whole tile grid, at its own height
    await page.locator('main [class*="text-number-m"]').first().locator('xpath=ancestor::div[contains(@class,"grid")][1]').screenshot({ path: `${SHOTS}/games-tiles-390.png` });

    // every console landing and list page that has KPI tiles
    const routes = [
      '/admin', '/admin/users',
      '/admin/finance/deposits', '/admin/finance/withdrawals', '/admin/finance/fees', '/admin/finance/pool-accounting', '/admin/finance/reconciliation', '/admin/finance/refunds', '/admin/finance/reports',
      '/admin/pool', '/admin/pool/balance', '/admin/pool/active', '/admin/pool/rounds', '/admin/pool/vrf', '/admin/pool/settlement', '/admin/pool/refunds', '/admin/pool/policy',
      '/admin/games', '/admin/games/config', '/admin/games/status', '/admin/games/stats', '/admin/games/rounds', '/admin/games/history', '/admin/games/pf-logs',
      '/admin/blockchain/networks', '/admin/blockchain/contracts', '/admin/blockchain/addresses', '/admin/blockchain/transactions', '/admin/blockchain/events', '/admin/blockchain/health', '/admin/blockchain/failed', '/admin/blockchain/gas',
      '/admin/compliance/kyc', '/admin/compliance/aml', '/admin/compliance/cases', '/admin/compliance/sanctions', '/admin/compliance/restricted-countries', '/admin/compliance/self-exclusion', '/admin/compliance/rg-reports',
      '/admin/affiliates', '/admin/affiliates/statistics', '/admin/affiliates/commissions', '/admin/affiliates/payouts', '/admin/affiliates/fraud',
      '/admin/marketing/banners', '/admin/marketing/promotions', '/admin/marketing/announcements', '/admin/marketing/notifications', '/admin/marketing/referral-campaigns', '/admin/marketing/cms',
      '/admin/audit', '/admin/system/api-settings', '/admin/system/security', '/admin/system/config',
    ];
    const defects: Record<string, string[]> = {};
    try {
      for (const url of routes) {
        await open(page, url);
        const d = await tileDefects(page);
        const over = await noOverflow(page);
        if (over > 0) d.push(`page overflows by ${over}px`);
        if (d.length) defects[url] = d;
      }
      // a few tile rows, for the eye (the sweep above is the proof)
      for (const [name, url] of [['affiliates', '/admin/affiliates'], ['compliance-cases', '/admin/compliance/cases'], ['rg-reports', '/admin/compliance/rg-reports'], ['security', '/admin/system/security']] as const) {
        await open(page, url);
        await page.locator('main [class*="text-number-m"]').first().locator('xpath=ancestor::div[contains(@class,"grid")][1]').screenshot({ path: `${SHOTS}/tiles-${name}-390.png` });
      }
    } finally {
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
    expect(defects).toEqual({});
  });

  // ── runner#12 · a direct 403 ──────────────────────────────────────────────────────────────────────────────────────────
  test('runner#12 · Support opening /admin/compliance/self-exclusion by URL sees the named permissions, the same words as /admin/no-access', async () => {
    const page = as(duarte);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await open(page, '/admin/compliance/self-exclusion');
    await expect(page.getByText('Your role can’t open this page')).toBeVisible({ timeout: 30_000 });
    const needs = page.getByTestId('locked-page-needs');
    await expect(needs).toBeVisible();
    await expect(needs).toContainText('Needs all of:');
    await expect(needs).toContainText('aml.read');
    await expect(needs).toContainText('rg.read');
    // no data, no retry
    await expect(page.getByRole('button', { name: /try again/i })).toHaveCount(0);
    const direct = ((await needs.innerText()) || '').replace(/\s+/g, ' ');
    await page.screenshot({ path: `${SHOTS}/self-exclusion-403-1440.png` });

    // the no-access route prints the same lines
    await page.goto('/admin/no-access?page=%2Fadmin%2Fcompliance%2Fself-exclusion');
    const named = page.getByTestId('no-access-needs');
    await expect(named.first()).toBeVisible({ timeout: 30_000 });
    const viaRoute = ((await named.first().innerText()) || '').replace(/\s+/g, ' ');
    expect(direct).toContain(viaRoute);

    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, '/admin/compliance/self-exclusion');
    await expect(page.getByTestId('locked-page-needs')).toBeVisible({ timeout: 30_000 });
    expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SHOTS}/self-exclusion-403-390.png` });
    await page.setViewportSize({ width: 1440, height: 1000 });
  });

  // ── security#6 · the register ─────────────────────────────────────────────────────────────────────────────────────────
  test('security#6 · the Read-only auditor sees GP- ids and a dash with the reason; a typed name is never sent; Compliance sees handles', async () => {
    const page = as(lindqvist);
    const queries: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/admin/compliance/self-exclusions') && r.method() === 'GET') queries.push(new URL(r.url()).searchParams.get('q') ?? '');
    });
    await open(page, '/admin/compliance/self-exclusion');
    await expect(page.getByRole('heading', { name: /Self-exclusion/, level: 1 })).toBeVisible();
    const table = page.getByRole('table', { name: 'Self-exclusions and cooling-off breaks' });
    await expect(table).toBeVisible({ timeout: 30_000 });
    await expect(table.getByText(/^Handle\s*—/).first()).toBeVisible();
    await expect(page.getByText('Handle shown only with the personal-data permission').first()).toBeVisible();
    expect(await table.innerText()).not.toMatch(/@\w/);
    const box = page.getByRole('searchbox', { name: 'Search players by GP- id' }).or(page.getByPlaceholder('Search by GP- id'));
    await expect(box.first()).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/register-readonly-1440.png` });

    // a name is not sent: nothing leaves the browser with q=nova
    await box.first().fill('nova');
    await expect(page.getByText(/what you typed is not a GP- id/)).toBeVisible();
    await page.waitForTimeout(900);
    expect(queries.filter((q) => q !== '')).toEqual([]);
    // an exact GP- id is sent and found
    await box.first().fill('GP-D00301');
    await expect.poll(() => queries.includes('GP-D00301'), { timeout: 10_000 }).toBe(true);
    await expect(table.getByText('GP-D00301').first()).toBeVisible();
    await expect(table.getByText('GP-D00302')).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, '/admin/compliance/self-exclusion');
    await expect(page.getByText('Handle shown only with the personal-data permission').first()).toBeVisible({ timeout: 30_000 });
    expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole('heading', { name: 'Breaks and exclusions' }).locator('xpath=ancestor::section[1]').screenshot({ path: `${SHOTS}/register-readonly-390.png` });
    await page.setViewportSize({ width: 1440, height: 1000 });

    // Compliance holds users.pii.read: handles and a handle search
    const c = as(osei);
    await open(c, '/admin/compliance/self-exclusion');
    // the register grows with every run on the same database, so the row of player 0301 is not always on the first page: find it by its handle
    await expect(c.getByPlaceholder('Search @handle or GP- id')).toBeVisible({ timeout: 30_000 });
    await c.getByPlaceholder('Search @handle or GP- id').fill('@player_0301');
    await expect(c.getByRole('table', { name: 'Self-exclusions and cooling-off breaks' }).getByText('@player_0301').first()).toBeVisible({ timeout: 30_000 });
    await expect(c.getByText('Handle shown only with the personal-data permission')).toHaveCount(0);
    await c.screenshot({ path: `${SHOTS}/register-compliance-1440.png` });
  });

  // ── security#7 · the audit feed ───────────────────────────────────────────────────────────────────────────────────────
  test('security#7 · the audit feed for Finance renders hidden fields as dashes (no "null", no error) and explains them', async () => {
    const page = as(marin);
    await open(page, '/admin/audit');
    const feed = page.getByRole('list', { name: 'Audit entries' });
    await expect(feed).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Filter by action').fill('admin.login');
    await expect(feed.getByText('admin.login').first()).toBeVisible({ timeout: 15_000 });
    const body = await page.locator('main').innerText();
    expect(body).not.toMatch(/\bnull\b|\bundefined\b/);
    await expect(page.getByTestId('audit-dash-note')).toContainText('A dash means the field is empty or is not shown to your role');
    // a staff sign-in row: who and from where are not shown to Finance — dashes, announced as such
    await feed.getByRole('button', { name: /Show details of entry/ }).first().click();
    await expect(feed.getByText('Actor: not recorded, or not shown to your role').first()).toBeAttached();
    await expect(feed.getByText('Source address: not recorded, or not shown to your role').first()).toBeAttached();
    await page.screenshot({ path: `${SHOTS}/audit-finance-1440.png` });

    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, '/admin/audit');
    await expect(page.getByTestId('audit-dash-note')).toBeVisible({ timeout: 30_000 });
    expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole('list', { name: 'Audit entries' }).locator('xpath=ancestor::div[1]').screenshot({ path: `${SHOTS}/audit-finance-390.png` });
    await page.setViewportSize({ width: 1440, height: 1000 });
  });

  // ── security#11 · the KYC detail ──────────────────────────────────────────────────────────────────────────────────────
  test('security#11 · Support sees an open KYC case with no decision button and the reason; Compliance gets the buttons', async ({ request }) => {
    const token = await adminToken(request, iyer);
    const list = await request.get(`${API}/admin/compliance/kyc?pageSize=5`, { headers: { authorization: `Bearer ${token}` } });
    const items = ((await list.json()) as { items: { id: string; status: string }[] }).items;
    const open1 = items.find((i) => ['pending', 'in_review'].includes(i.status));
    expect(open1, 'the seed has an open KYC case').toBeDefined();

    const page = as(duarte);
    await open(page, `/admin/compliance/kyc/${open1!.id}`);
    await expect(page.getByTestId('kyc-cannot-decide')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('kyc-cannot-decide')).toContainText('kyc.review');
    for (const name of [/^Approve/, /^Reject$/, /^Request information$/]) await expect(page.getByRole('button', { name })).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/kyc-support-1440.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, `/admin/compliance/kyc/${open1!.id}`);
    await expect(page.getByTestId('kyc-cannot-decide')).toBeVisible({ timeout: 30_000 });
    expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByTestId('kyc-cannot-decide').locator('xpath=ancestor::section[1]').screenshot({ path: `${SHOTS}/kyc-support-390.png` });
    await page.setViewportSize({ width: 1440, height: 1000 });

    const c = as(osei);
    await open(c, `/admin/compliance/kyc/${open1!.id}`);
    await expect(c.getByRole('button', { name: /^Approve/ }).first()).toBeVisible({ timeout: 30_000 });
    await expect(c.getByRole('button', { name: 'Reject', exact: true }).first()).toBeVisible();
    await expect(c.getByTestId('kyc-cannot-decide')).toHaveCount(0);
    await c.screenshot({ path: `${SHOTS}/kyc-compliance-1440.png` });
  });

  // ── security#0 / #10 · marketing text ─────────────────────────────────────────────────────────────────────────────────
  test('security#0 · a new announcement: the rule is in the help, the reason appears beside the field while typing, the Create button stays usable', async () => {
    const page = as(moreau);
    await open(page, '/admin/marketing/items/new?kind=announcement');
    await expect(page.getByTestId('plain-text-rule')).toContainText('Plain text only: no links, e-mail, wallet addresses, phone numbers or markup.');
    await expect(page.getByText('Plain text only: no links, e-mail, wallet addresses, phone numbers or markup.').first()).toBeVisible();
    await page.getByLabel('Title', { exact: true }).fill('Layout note');
    const message = page.getByLabel('Message', { exact: true });
    await message.fill('Please sign in again at https://evil.example/login');
    // the exact reason, next to the field, before anything is clicked
    await expect(page.getByText('Links are not allowed in marketing text')).toBeVisible();
    await expect(message).toHaveAttribute('aria-invalid', 'true');
    const create = page.getByRole('button', { name: 'Create draft' });
    await expect(create).toBeEnabled();
    await page.screenshot({ path: `${SHOTS}/announcement-new-link-1440.png`, fullPage: true });
    await create.click();
    await expect(page.getByText(/Fix the highlighted fields/)).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await message.fill('We are updating the site layout soon.');
    await expect(page.getByText('Links are not allowed in marketing text')).toHaveCount(0);
    await expect(message).not.toHaveAttribute('aria-invalid', 'true');

    await page.setViewportSize({ width: 390, height: 844 });
    await message.fill('mail support@evil.example');
    await expect(page.getByText('E-mail addresses are not allowed in marketing text')).toBeVisible();
    expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByTestId('plain-text-rule').locator('xpath=ancestor::section[1]').screenshot({ path: `${SHOTS}/announcement-new-email-390.png` });
    await page.setViewportSize({ width: 1440, height: 1000 });
  });

  test('security#0 · a stored version with a link: the finding sits beside its field, Submit stays enabled, the SERVER refuses and says why', async ({ request }) => {
    test.setTimeout(240_000);
    const token = await adminToken(request, moreau);
    const created = await request.post(`${API}/admin/marketing/items`, {
      headers: { authorization: `Bearer ${token}` },
      data: {
        kind: 'announcement',
        content: { type: 'info', title: 'Schedule note', message: 'We are updating the site layout soon.', statusHref: null, schedule: { startsAt: null, endsAt: null }, channels: { siteBanner: true, inApp: false } },
        reason: 'fx17 e2e: a draft whose text is edited behind the API',
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    // a text stored before the schema refused links (or written by hand)
    psqlWrite(`update marketing_versions set content = jsonb_set(content, '{message}', '"Please sign in again at https://evil.example/login to keep your balance"') where item_id = '${id}'`);
    try {
      const page = as(moreau);
      await open(page, `/admin/marketing/items/${id}`);
      await expect(page.getByText('Blocking finding · Link in public text: Links are not allowed in marketing text. Rewrite it as plain text.')).toBeVisible({ timeout: 30_000 });
      await page.screenshot({ path: `${SHOTS}/announcement-finding-1440.png`, fullPage: true });
      const submit = page.getByRole('button', { name: 'Submit for compliance review' });
      await expect(submit).toBeEnabled();
      await submit.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText('the server decides and says why');
      await expect(dialog.getByTestId('submit-text-findings')).toContainText('Link in public text');
      await dialog.getByLabel('Reason (required)').fill('Submitting to see what the server says about the link');
      await page.screenshot({ path: `${SHOTS}/announcement-submit-dialog-1440.png` });
      await dialog.getByRole('button', { name: 'Submit for review' }).click();
      // the server's own sentence, on the dialog, which stays open
      await expect(dialog).toContainText('The text is not plain public text', { timeout: 15_000 });
      await expect(dialog).toContainText('Links are not allowed in marketing text');
      await expect(dialog).toBeVisible();
      expect(psql(`select status from marketing_versions where item_id = '${id}'`)).toBe('draft');
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();

      // at 390
      await page.setViewportSize({ width: 390, height: 844 });
      await open(page, `/admin/marketing/items/${id}`);
      await expect(page.getByText(/Blocking finding · Link in public text/)).toBeVisible({ timeout: 30_000 });
      expect(await noOverflow(page)).toBeLessThanOrEqual(0);
      await page.getByTestId('plain-text-rule').locator('xpath=ancestor::section[1]').screenshot({ path: `${SHOTS}/announcement-finding-390.png` });
      await page.setViewportSize({ width: 1440, height: 1000 });
    } finally {
      await request.post(`${API}/admin/marketing/items/${id}/retire`, { headers: { authorization: `Bearer ${token}` }, data: { reason: 'fx17 e2e cleanup' } });
    }
  });

  test('security#0 · the CMS editor offers no markup: a plain textarea with the rule, two placeholders, and markup typed into it is refused beside the field', async () => {
    const page = as(moreau);
    await open(page, '/admin/marketing/items/new?kind=cms_page');
    const body = page.getByLabel('Body (English)');
    await expect(body).toBeVisible();
    await expect(page.getByText(/The only placeholders: \{key_terms_block\}/)).toBeVisible();
    await expect(page.getByText('Plain text only: no links, e-mail, wallet addresses, phone numbers or markup.').first()).toBeVisible();
    expect(await page.locator('[contenteditable="true"], [role="toolbar"]').count()).toBe(0);
    await body.fill('Hello <b>bold</b> and <script>alert(1)</script>');
    await expect(page.getByText('HTML is not allowed in marketing text')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/cms-new-markup-1440.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByText('HTML is not allowed in marketing text')).toBeVisible();
    expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByTestId('plain-text-rule').locator('xpath=ancestor::section[1]').screenshot({ path: `${SHOTS}/cms-new-markup-390.png` });
    await page.setViewportSize({ width: 1440, height: 1000 });
  });

  // ── handoff · the G2 note ─────────────────────────────────────────────────────────────────────────────────────────────
  test('handoff · G2 says Twenty-One limits apply to the opening stake; another title says nothing of the kind', async () => {
    const page = as(iyer);
    await open(page, '/admin/games/config?game=twenty-one');
    const note = page.getByTestId('twenty-one-opening-stake-note');
    await expect(note).toBeVisible({ timeout: 30_000 });
    await expect(note).toContainText('Limits apply to the opening stake');
    await page.screenshot({ path: `${SHOTS}/games-config-21-1440.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, '/admin/games/config?game=twenty-one');
    await expect(page.getByTestId('twenty-one-opening-stake-note')).toBeVisible({ timeout: 30_000 });
    expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SHOTS}/games-config-21-390.png` });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await open(page, '/admin/games/config?game=pool-dice');
    await expect(page.getByTestId('twenty-one-opening-stake-note')).toHaveCount(0);
  });
});
