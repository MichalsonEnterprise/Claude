/**
 * ADMIN › COMPLIANCE + SYSTEM (ADM-C3…C7, ADM-S4…S6, key adm-compliance) against a running web + API with the DEMO admins
 * of the database under test.
 *
 *   E2E_BASE_URL=http://localhost:3143 E2E_API_URL=http://localhost:4243 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_admcomp \
 *   E2E_ADMINS_FILE=<demo-admins.json of that database> \
 *     pnpm --filter @gp/web exec playwright test e2e/admin-compliance.spec.ts
 *
 * Happy path: K. Osei (Compliance) walks the eight screens (screenshots at 1440 and 390 under
 * test-results/visual/adm-compliance/), runs a sanctions screening against the DEMO list and dismisses the match, adds a
 * case note and escalates a case; proposes a restricted-country change that S. Iyer (Super Admin) approves — the server then
 * enforces it — and a maintenance window that Iyer approves (a different person) and that then shows on the public status
 * page. Blocked states: nobody can approve their own request, Marketing has no access, Support can read but not propose,
 * REAL_MONEY_ENABLED has no control, and an excluded player's record cannot be ended from the console.
 */
import path from 'node:path';

import { expect, type Page } from '@playwright/test';
import { test } from './helpers/test';
import { chooseCategory } from './helpers/admin-dialog';

import { admin, adminCode, adminSignIn, API, psqlWrite, type DemoAdmin } from './integration/_journey';

/** Shape of the public geo probe the spec reads (the server decision for a declared country). */
type GeoProbe = { declared: { permitted: boolean } };
const SHOTS = path.join(import.meta.dirname, '../test-results/visual/adm-compliance');
const rand = () => Math.random().toString(16).slice(2, 10);
const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function confirmDialog(page: Page, a: DemoAdmin | null, reason: string, button: string) {
  const dialog = page.getByRole('dialog');
  await chooseCategory(dialog);
  await dialog.getByLabel('Reason (required)').fill(reason);
  if (a) await dialog.getByLabel('Authenticator code').fill(await adminCode(a));
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Open a page, check its H1, and screenshot it at 1440 and 390 (no horizontal overflow at either width). */
async function visit(page: Page, route: string, heading: string, shot: string, extra?: () => Promise<void>) {
  await page.setViewportSize({ width: 1440, height: 1024 });
  await page.goto(route);
  await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
  await expect(page.getByText(/Loading/).first()).toBeHidden({ timeout: 30_000 }).catch(() => undefined);
  if (extra) await extra();
  expect(await noOverflow(page)).toBe(true);
  await page.screenshot({ path: path.join(SHOTS, `${shot}-1440.png`), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  expect(await noOverflow(page), `${route} overflows horizontally at 390`).toBe(true);
  await page.screenshot({ path: path.join(SHOTS, `${shot}-390.png`), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1024 });
}

test.describe('ADMIN › Compliance and System', () => {
  // verify3 runner#3: a test that fails half-way must not leave a restricted country, a pending request or a maintenance setting
  // behind for the specs that run after it. Scratch / dev database only: the same fixture resets the tests already run first
  // (the replica role skips the audit constraint trigger on purpose; the app itself can never write without an audit row).
  test.afterAll(() => {
    psqlWrite(`set session_replication_role = replica; delete from geo_rules where country_code = 'IS'`);
    psqlWrite(`update admin_approvals set status = 'cancelled' where status = 'pending' and (action like 'system.%' or action like 'compliance.geo%')`);
    psqlWrite(`set session_replication_role = replica; delete from system_settings where key = 'status.maintenance'`);
  });

  test('compliance walks the eight screens, screens a name, notes and escalates a case', async ({ page, browser }) => {
    test.setTimeout(300_000);
    const osei = admin('k.osei');
    // repeatable runs: the walk escalates one open case, so every run starts from its own fresh DEMO alert (scratch DB)
    psqlWrite(
      `insert into aml_alerts (id, user_id, risk_level, rule, status, details, is_demo, created_at, updated_at) ` +
        `select gen_random_uuid(), id, 'high', 'velocity,account_age', 'open', '{"fixture":"e2e admin-compliance"}'::jsonb, true, now(), now() ` +
        `from users order by created_at limit 1`,
    );
    await adminSignIn(page, osei);

    // sidebar: the Compliance group lists the new pages, the System group the new tabs
    await page.goto('/admin/compliance/cases');
    const nav = page.getByRole('navigation', { name: 'Admin navigation' });
    for (const name of ['Suspicious transactions', 'Sanctions screening', 'Restricted countries', 'Self-exclusion', 'RG reports'])
      await expect(nav.getByRole('link', { name })).toBeVisible();

    // ADM-C3 · cases on top of the AML alerts
    await visit(page, '/admin/compliance/cases', 'Suspicious transactions', 'c3-cases', async () => {
      await expect(page.getByText('Tipping-off is prohibited')).toBeVisible();
      await expect(page.getByText('Rule-based flags').first()).toBeVisible();
    });
    const firstCase = page.getByRole('row').filter({ hasText: /AML-/ }).first();
    await firstCase.click();
    await expect(page.getByText('Why this case exists')).toBeVisible();
    await expect(page.getByText(/never freezes an account or moves funds/).first()).toBeVisible();
    // append-only note
    const note = `E2E note ${rand()}`;
    await page.getByLabel('Add a note').fill(note);
    await page.getByRole('button', { name: 'Add note', exact: true }).click();
    await expect(page.getByText(note)).toBeVisible();
    // escalate (reason + 2FA through the existing resolve endpoint)
    // "Escalate" is only a status mark (no MLRO queue, nobody notified): the button and the dialog say so (verify2 truth#3)
    await page.getByRole('button', { name: 'Mark as escalated', exact: true }).first().click();
    await expect(page.getByRole('dialog').getByText(/no MLRO queue exists and nobody is notified/)).toBeVisible();
    await confirmDialog(page, osei, 'E2E: marking as escalated after review', 'Mark as escalated');
    await page.getByRole('radio', { name: /Escalated/ }).click();
    await expect(page.getByRole('row').filter({ hasText: /AML-/ }).first()).toBeVisible();
    // no case control freezes or releases anything
    for (const text of [/Freeze account/i, /Release funds/i, /Seize/i]) await expect(page.getByRole('button', { name: text })).toHaveCount(0);

    // ADM-C4 · sanctions screening against the DEMO list
    await visit(page, '/admin/compliance/sanctions', 'Sanctions screening', 'c4-sanctions', async () => {
      await expect(page.getByText('No live provider connected').first()).toBeVisible();
      await expect(page.getByText(/not a clean result from a real provider/)).toBeVisible();
    });
    await page.getByRole('button', { name: 'Run a screening' }).click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name', { exact: true }).fill('Ines Velasco');
    // a screening run is aml.screen = reason + a fresh authenticator code (fx8: the policy table and the route agree)
    await confirmDialog(page, osei, 'E2E: routine rescreen of a new KYC name', 'Run screening');
    const hit = page.getByRole('row').filter({ hasText: 'Ines Velasco' }).first();
    await expect(hit).toBeVisible();
    await hit.click();
    await expect(page.getByText('VELASCO DEMO, Ines').first()).toBeVisible();
    await expect(page.getByText(/does not freeze the account/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss as false positive' }).click();
    await confirmDialog(page, osei, 'E2E: a different date of birth and country on file', 'Dismiss match');
    await page.getByRole('radio', { name: /Dismissed/ }).click();
    await expect(page.getByRole('row').filter({ hasText: 'Ines Velasco' }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Run a screening' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name', { exact: true }).fill('Nova Kestrel Orbit');
    await confirmDialog(page, osei, 'E2E: a name that is not on the DEMO list', 'Run screening');
    await page.getByRole('radio', { name: /All screenings/ }).click();
    // the result row in the table (the toast says the same words and fades out)
    await expect(page.getByRole('table').getByText('No match in DEMO list').first()).toBeVisible();
    await expect(page.getByText(/clean/i).filter({ hasNotText: /not a clean/ })).toHaveCount(0);

    // ADM-C5 · restricted countries
    await visit(page, '/admin/compliance/restricted-countries', 'Restricted countries', 'c5-countries', async () => {
      await expect(page.getByText('What restricted players see')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Propose change' }).first()).toBeEnabled();
    });
    await expect(page.getByText(/vpn|proxy|bypass/i)).toHaveCount(0);

    // ADM-C6 · self-exclusion: read + export only
    await visit(page, '/admin/compliance/self-exclusion', 'Self-exclusion & cooling-off', 'c6-exclusions', async () => {
      await expect(page.getByText('Admins cannot')).toBeVisible();
      await expect(page.getByText(/End, shorten or pause/)).toBeVisible();
      await expect(page.getByText(/no national self-exclusion register/)).toBeVisible();
    });
    for (const text of [/End exclusion/i, /Shorten/i, /Lift exclusion/i, /Reinstate player/i]) await expect(page.getByRole('button', { name: text })).toHaveCount(0);
    await page.getByRole('button', { name: 'Export for regulator' }).click();
    dialog = page.getByRole('dialog');
    await expect(dialog.getByText(/Never names, emails or birth dates/)).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: /Include @handles/ })).not.toBeChecked();
    await chooseCategory(dialog);
    await dialog.getByLabel('Reason (required)').fill('E2E: regulator request for the current register view');
    await dialog.getByRole('button', { name: 'Generate export', exact: true }).click();
    await expect(page.getByText('Export ready')).toBeVisible();
    await expect(page.getByText(/SHA-256 [0-9a-f]{64}/)).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).first().click();

    // ADM-C7 · RG reports
    await visit(page, '/admin/compliance/rg-reports', 'Responsible gaming reports', 'c7-rg-reports', async () => {
      await expect(page.getByText('Not measured in this build')).toBeVisible();
      await expect(page.getByText('Limits set per week')).toBeVisible();
    });

    // ADM-S4 · API settings (read-only, secrets masked)
    await visit(page, '/admin/system/api-settings', 'API settings', 's4-api-settings', async () => {
      await expect(page.getByText('Read-only view')).toBeVisible();
      await expect(page.getByText('No outbound webhook endpoints are configured in this build').first()).toBeVisible();
      await expect(page.getByText('••••••••').first()).toBeVisible();
    });
    const body = await page.locator('main').innerText();
    expect(body).not.toMatch(/dev-only|change-me|BEGIN PRIVATE/i);

    // ADM-S5 · Security — Compliance holds system.config.manage (fx12 security#7): the people lists (admins, live sessions) ARE
    // served to it; the chain check (audit.read + system.read) is not offered
    await visit(page, '/admin/system/security', 'Security', 's5-security', async () => {
      await expect(page.getByText('Not configured').first()).toBeVisible();
      await expect(page.getByText('This session').filter({ visible: true }).first()).toBeVisible();
      await expect(page.getByText('Not shown to your role')).toHaveCount(0);
    });
    await expect(page.getByRole('button', { name: 'Verify audit chain' })).toHaveCount(0);
    // the Read-only external auditor holds system.read + audit.read but not system.config.manage: counts only, and the panels
    // say so instead of "No active sessions" / "No failed sign-ins" (verify2 truth#7 wording follows the API rule)
    const rctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const ro = await rctx.newPage();
    await adminSignIn(ro, admin('e.lindqvist'));
    await ro.goto('/admin/system/security');
    await expect(ro.getByRole('heading', { name: 'Security', level: 1 })).toBeVisible();
    await expect(ro.getByText('Not shown to your role').filter({ visible: true }).first()).toBeVisible();
    await expect(ro.getByText('No active sessions')).toHaveCount(0);
    await expect(ro.getByText('No failed sign-ins')).toHaveCount(0);
    await rctx.close();
    // the Super Admin (system.read + audit.read) sees the sessions and runs the read-only chain check
    const sctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const sa = await sctx.newPage();
    await adminSignIn(sa, admin('s.iyer'));
    await sa.goto('/admin/system/security');
    await expect(sa.getByRole('heading', { name: 'Security', level: 1 })).toBeVisible();
    await expect(sa.getByText('This session').filter({ visible: true }).first()).toBeVisible();
    await sa.getByRole('button', { name: 'Verify audit chain' }).click();
    await expect(sa.getByText(/Every row matches its hash/).first()).toBeVisible();
    await sctx.close();

    // ADM-S6 · System configuration (the System group of the sidebar opens on its pages and lists the new tabs)
    await visit(page, '/admin/system/config', 'System configuration', 's6-config', async () => {
      for (const name of ['API settings', 'Security', 'System configuration'])
        await expect(nav.getByRole('link', { name })).toBeVisible();
      await expect(page.getByText('Real money is off — read-only')).toBeVisible();
      await expect(page.getByText(/does not stop a server route by itself/)).toBeVisible();
    });
    for (const text of [/Enable real money/i, /Turn on real money/i, /REAL_MONEY_ENABLED.*(change|edit|save)/i]) await expect(page.getByRole('button', { name: text })).toHaveCount(0);
  });

  test('restricted-country change: Compliance proposes, a different admin approves, the server then enforces it', async ({ browser, page, request }) => {
    test.setTimeout(300_000);
    const osei = admin('k.osei');
    const iyer = admin('s.iyer');
    psqlWrite(`set session_replication_role = replica; delete from geo_rules where country_code = 'IS'`);
    await adminSignIn(page, osei);
    await page.goto('/admin/compliance/restricted-countries');
    await expect(page.getByRole('heading', { name: 'Restricted countries', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Propose change' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(/A different admin who holds the permission must approve this/)).toBeVisible();
    // validation first: not an ISO code — checked BEFORE anything is sent (verify3 truth#10): the confirm button waits and says
    // why, and the typed authenticator code is not cleared
    await dialog.getByLabel('Country (ISO code)').fill('X');
    await chooseCategory(dialog);
    await dialog.getByLabel('Reason (required)').fill('E2E: new national rules for prize-pool products');
    await dialog.getByLabel('Authenticator code').fill('123456');
    await expect(dialog.getByTestId('reason-dialog-blocked')).toContainText(/two-letter ISO country code/);
    await expect(dialog.getByRole('button', { name: 'Send for approval', exact: true })).toBeDisabled();
    await dialog.getByLabel('Country (ISO code)').fill('ZZ');
    await expect(dialog.getByTestId('reason-dialog-blocked')).toContainText(/not an officially assigned ISO/);
    await expect(dialog.getByRole('button', { name: 'Send for approval', exact: true })).toBeDisabled();
    await expect(dialog.getByLabel('Authenticator code')).toHaveValue('123456');
    await dialog.getByLabel('Country (ISO code)').fill('IS');
    await expect(dialog.getByTestId('reason-dialog-blocked')).toHaveCount(0);
    await dialog.getByLabel('Authenticator code').fill(await adminCode(osei));
    await dialog.getByRole('button', { name: 'Send for approval', exact: true }).click();
    await expect(dialog).toBeHidden();

    const card = page.getByRole('article', { name: /Restrict Iceland \(IS\)/ }).first();
    await expect(card).toBeVisible();
    await expect(card.getByText('Awaiting second admin')).toBeVisible();
    await expect(card.getByText(/restricts Iceland on the server/)).toBeVisible();
    // nobody approves their own request
    await expect(card.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Withdraw my request' })).toBeVisible();
    // pending: the server still permits it
    const before = await request.get(`${API}/compliance/geo?declared=IS`);
    expect(((await before.json()) as GeoProbe).declared.permitted).toBe(true);

    // a different admin approves (own reason + fresh code)
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const other = await ctx.newPage();
    await adminSignIn(other, iyer);
    await other.goto('/admin/compliance/restricted-countries');
    const theirs = other.getByRole('article', { name: /Restrict Iceland \(IS\)/ }).first();
    await theirs.getByRole('button', { name: 'Approve' }).click();
    await expect(other.getByRole('dialog').getByText(/second approver/)).toBeVisible();
    await confirmDialog(other, iyer, 'E2E: legal confirmed the new rules apply from today', 'Approve');
    await expect(theirs.getByText('Approved', { exact: true }).first()).toBeVisible();
    await expect(theirs.getByText(/Iceland is now restricted/)).toBeVisible();
    await other.screenshot({ path: path.join(SHOTS, 'c5-approved-1440.png'), fullPage: true });

    // the server enforces it now
    const after = await request.get(`${API}/compliance/geo?declared=IS`);
    expect(((await after.json()) as GeoProbe).declared.permitted).toBe(false);
    await other.goto('/admin/audit');
    await expect(other.getByText(/compliance\.geo_rule\.applied/).first()).toBeVisible();

    // restore: permit it again (Iyer proposes, Osei approves)
    await other.goto('/admin/compliance/restricted-countries');
    await other.getByRole('button', { name: 'Propose change' }).first().click();
    const d2 = other.getByRole('dialog');
    await d2.getByLabel('Country (ISO code)').fill('IS');
    await d2.getByRole('combobox', { name: 'Change' }).click();
    await other.getByRole('option', { name: /Permit/ }).click();
    // lifting a restriction needs a documented legal basis (fx8): "Licence condition" or "Legal advice"
    await d2.getByRole('combobox', { name: 'Reason category' }).click();
    await other.getByRole('option', { name: 'Licence condition' }).click();
    await confirmDialog(other, iyer, 'E2E: restoring the original state after the test', 'Send for approval');
    await ctx.close();
    await page.reload();
    const back = page.getByRole('article', { name: /Permit Iceland \(IS\)/ }).first();
    await back.getByRole('button', { name: 'Approve' }).click();
    await confirmDialog(page, osei, 'E2E: restoring the original state after the test', 'Approve');
    await expect(back.getByText('Approved', { exact: true }).first()).toBeVisible();
    const restored = await request.get(`${API}/compliance/geo?declared=IS`);
    expect(((await restored.json()) as GeoProbe).declared.permitted).toBe(true);
  });

  test('maintenance mode: a four-eyes request that shows on the public status page; banner messages need reason + 2FA', async ({ browser, page, request }) => {
    test.setTimeout(300_000);
    const osei = admin('k.osei');
    const iyer = admin('s.iyer');
    psqlWrite(`update admin_approvals set status = 'cancelled' where status = 'pending' and action like 'system.%'`);
    // repeatable runs: drop a maintenance setting left behind by an earlier run. Scratch DB only — the replica role skips
    // the audit constraint trigger on purpose for this one fixture reset; the app itself can never write without an audit row.
    psqlWrite(`set session_replication_role = replica; delete from system_settings where key = 'status.maintenance'`);
    await adminSignIn(page, osei);
    await page.goto('/admin/system/config');
    await expect(page.getByRole('heading', { name: 'System configuration', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Request a change' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Title (shown to players)').fill('E2E wallet upgrade');
    await dialog.getByLabel('Message (shown to players)').fill('Deposits are paused for about 30 minutes.');
    // validation: a real end time is required while on
    await chooseCategory(dialog);
    await dialog.getByLabel('Reason (required)').fill('E2E: planned wallet upgrade window');
    await dialog.getByLabel('Authenticator code').fill('123456');
    await dialog.getByRole('button', { name: 'Send for approval', exact: true }).click();
    await expect(dialog.getByText(/needs a real end time/)).toBeVisible();
    const end = new Date(Date.now() + 2 * 3_600_000);
    // the maintenance form is UTC like the rest of the console (fx9 truth#18): type the UTC wall time
    const utc = end.toISOString().slice(0, 16);
    await dialog.getByLabel('Ends (UTC)').fill(utc);
    await dialog.getByRole('checkbox', { name: 'Deposits' }).click();
    await dialog.getByLabel('Authenticator code').fill(await adminCode(osei));
    await dialog.getByRole('button', { name: 'Send for approval', exact: true }).click();
    await expect(dialog).toBeHidden();
    const card = page.getByRole('article', { name: /Maintenance mode ON · E2E wallet upgrade/ }).first();
    await expect(card).toBeVisible();
    await expect(card.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    expect(((await (await request.get(`${API}/public/status`)).json()) as { maintenance: unknown }).maintenance).toBeNull();

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const other = await ctx.newPage();
    await adminSignIn(other, iyer);
    await other.goto('/admin/system/config');
    const theirs = other.getByRole('article', { name: /Maintenance mode ON · E2E wallet upgrade/ }).first();
    await theirs.getByRole('button', { name: 'Approve' }).click();
    await confirmDialog(other, iyer, 'E2E: window agreed with the platform team', 'Approve');
    // once decided the request leaves the "Waiting for a second admin" list and the setting itself shows the new state
    await expect(other.getByText('On right now')).toBeVisible();
    await expect(other.getByRole('article', { name: /Maintenance mode ON · E2E wallet upgrade/ })).toHaveCount(0);
    const status = (await (await request.get(`${API}/public/status`)).json()) as { status: string; maintenance: { active: boolean; title: string } };
    expect(status.status).toBe('maintenance');
    expect(status.maintenance).toMatchObject({ active: true, title: 'E2E wallet upgrade' });
    await other.goto('/admin/audit');
    await expect(other.getByText(/system\.setting\.updated/).first()).toBeVisible();

    // turn it off again (four-eyes as well): Iyer requests, Osei approves
    await other.goto('/admin/system/config');
    await other.getByRole('button', { name: 'Request a change' }).click();
    const d2 = other.getByRole('dialog');
    await d2.getByLabel('Maintenance mode on').click();
    await confirmDialog(other, iyer, 'E2E: the upgrade finished early', 'Send for approval');
    await ctx.close();

    // the requester of the first change writes a banner message (reason + 2FA, no second admin)
    await page.reload();
    const off = page.getByRole('article', { name: /Maintenance mode OFF/ }).first();
    await off.getByRole('button', { name: 'Approve' }).click();
    await confirmDialog(page, osei, 'E2E: confirmed finished', 'Approve');
    await expect(page.getByText('On right now')).toHaveCount(0);
    await expect(page.getByRole('article', { name: /Maintenance mode OFF/ })).toHaveCount(0);
    expect(((await (await request.get(`${API}/public/status`)).json()) as { maintenance: { active: boolean } }).maintenance.active).toBe(false);

    await page.getByRole('button', { name: 'Edit messages' }).click();
    const nd = page.getByRole('dialog');
    await nd.getByRole('button', { name: 'Add a message' }).click();
    await nd.getByLabel('Message 1 · title').fill('E2E information');
    await nd.getByLabel('Text', { exact: true }).fill('Withdrawals are never paused by this notice.');
    await confirmDialog(page, osei, 'E2E: announcing a harmless information notice', 'Save messages');
    await expect(page.getByText('E2E information').first()).toBeVisible();
    await page.getByRole('button', { name: 'Edit messages' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove message' }).click();
    await confirmDialog(page, osei, 'E2E: removing the test notice again', 'Save messages');
    await expect(page.getByText('E2E information')).toHaveCount(0);
    await page.screenshot({ path: path.join(SHOTS, 's6-after-1440.png'), fullPage: true });
  });

  test('blocked states: Marketing has no access, Support can read but not propose, nobody can end an exclusion', async ({ browser, page }) => {
    test.setTimeout(240_000);
    const moreau = admin('l.moreau');
    await adminSignIn(page, moreau);
    for (const route of ['/admin/compliance/cases', '/admin/compliance/self-exclusion', '/admin/system/config', '/admin/system/security']) {
      await page.goto(route);
      await expect(page.getByText(/Your role can’t open this page|No access|permission/i).first()).toBeVisible();
    }

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const sup = await ctx.newPage();
    await adminSignIn(sup, admin('r.duarte'));
    await sup.goto('/admin/compliance/restricted-countries');
    await expect(sup.getByRole('heading', { name: 'Restricted countries', level: 1 })).toBeVisible();
    await expect(sup.getByRole('button', { name: 'Propose change' }).first()).toBeDisabled();
    await sup.goto('/admin/compliance/self-exclusion');
    await expect(sup.getByRole('heading', { name: 'Self-exclusion & cooling-off', level: 1 })).toBeVisible();
    // the register names players: its route needs rg.read AND aml.read, so Support (rg.read only) gets the 403 state, no export
    await expect(sup.getByText('Your role can’t open this page').first()).toBeVisible();
    await expect(sup.getByRole('button', { name: 'Export for regulator' })).toBeDisabled();
    // Support holds neither system.read nor audit.read: the Security screen refuses it (server-side) and offers no check
    await sup.goto('/admin/system/security');
    await expect(sup.getByRole('heading', { name: 'Security', level: 1 })).toBeVisible();
    await expect(sup.getByText('Your role can’t open this page')).toBeVisible();
    await expect(sup.getByRole('button', { name: 'Verify audit chain' })).toHaveCount(0);
    await ctx.close();
  });
});
