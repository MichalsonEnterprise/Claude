/**
 * fx22 (wave-4 fix round) — what each ADMIN ROLE sees of a player, against a running web (API-data build) + the API of fx19, with the
 * DEMO admins of the scratch database under test. Finding ids refer to docs/reports-p1-interfaces-verify-all.json.
 *
 *   E2E_BASE_URL=http://localhost:3322 E2E_API_URL=http://localhost:4422 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_fx22 \
 *   E2E_ADMINS_FILE=/tmp/gp-fx22/creds/demo-admins.json PW_OUTPUT_DIR=/tmp/gp-fx22/pw-out \
 *     pnpm --filter @gp/web exec playwright test e2e/fx22-admin-roles.spec.ts
 *
 * One fresh DEMO player gets an ACTIVE and a LIFTED restriction (free text a narrow role must not read), an OPEN AML alert and a personal
 * data reveal (an audit row about the player with a free-text reason). Then, signed in as each role in a real browser:
 *   Finance (users.read + audit.read, no aml.read / rg.read / users.restrict / users.pii.read)
 *   Support (users.read + rg.read)            Read-only auditor (users.read + aml.read + rg.read + audit.read)
 *   Compliance (everything)                   Marketing (no users.read)
 * security#0  "Needs aml.read" / "Reason hidden for your role" — never a blank, a zero, an empty pair of quotes or an error
 * security#1  the player search says what it matches; a part of an e-mail address is explained, and an exact one is found (Compliance)
 * security#5  the hidden free-text reason of an audit row about a player is a labelled dash ("Needs a narrower permission")
 * security#9  no Acknowledge button for a role that cannot acknowledge; a forced attempt gets the typed 403 with the permissions
 * security#2  a stored maintenance request whose text no longer passes the guard: the approval dialog shows WHY, stays open
 * power#5     a maintenance window that already ended is refused when it is REQUESTED, with the reason on the form
 *
 * The fixtures are removed again (restrictions, AML alert); the player, its audit rows and a rejected request stay: they are records.
 * Needs psql + E2E_DATABASE_URL = a scratch database (globalpool_<key>). Admin specs: run ONE FILE AT A TIME.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect, type Page } from '@playwright/test';

import { chooseCategory } from './helpers/admin-dialog';
import { insertRoleFixtures, removeRoleFixtures, rewritePendingMaintenanceText } from './helpers/scratch-fixtures';
import { test } from './helpers/test';
import {
  API,
  admin,
  adminCode,
  adminSignIn,
  adminToken,
  bearer,
  createPlayer,
  json,
  psql,
  psqlWrite,
  uniq,
  type Player,
} from './integration/_journey';

const SHOTS = path.join(import.meta.dirname, '..', 'test-results', 'visual', 'fx22');
mkdirSync(SHOTS, { recursive: true });

const TAG = uniq();
const RULE = `fx22_probe_${TAG}`;
const SECRET = `SECRETREASON-${TAG}`;
const SECRET_OLD = `SECRETOLD-${TAG}`;
const SECRET_LIFT = `SECRETLIFT-${TAG}`;
const PII_REASON = `PIIREASON-${TAG} player phoned, wants the account closed`;
const EMAIL = `fx22.${TAG}@example.test`;

let player: Player;

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const body = (page: Page) => page.locator('main').innerText();

/** The user's page text for a role: waits for the heading so a skeleton is never read as "empty". */
async function openUser(page: Page, sub = '') {
  await page.goto(`/admin/users/${player.userId}${sub}`);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 60_000 });
}

test.describe('fx22 · what each admin role sees of a player', () => {
  test.setTimeout(240_000);

  test.beforeAll(async ({ request }) => {
    player = await createPlayer(request, 'fx22', { email: EMAIL });
    expect(psql(`select email from users where id = '${player.userId}'`), 'the fixture player has the e-mail the search test uses').toBe(EMAIL);
    insertRoleFixtures({ userId: player.userId, appliedByEmail: admin('k.osei').email, secretTag: TAG, amlRule: RULE });
    // a personal-data reveal by a Super Admin: ONE audit row about the player whose free-text reason only the data right may read
    const iyer = admin('s.iyer');
    const res = await request.post(`${API}/admin/users/${player.userId}/pii/reveal`, {
      headers: bearer(await adminToken(request, iyer)),
      data: { field: 'email', reason: PII_REASON },
    });
    expect(res.status(), await res.text()).toBeLessThan(300);
  });

  test.afterAll(() => {
    removeRoleFixtures(player.userId);
  });

  // ── Finance ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

  test('Finance: the list, the summary, the restrictions and the audit tab say what they hide — never a blank, a zero or the text', async ({ page }) => {
    await adminSignIn(page, admin('a.marin'));

    // the list: the search says what it matches; the row says "Needs aml.read", not "No open alerts"
    await page.goto(`/admin/users?q=${player.handle}`);
    const search = page.getByRole('searchbox', { name: 'Search players' });
    await expect(search).toHaveAttribute('placeholder', 'Handle, user id');
    await expect(page.getByTestId('user-search-help')).toContainText('E-mail addresses are not searched with your role');
    const row = page.getByRole('row').filter({ hasText: player.handle });
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row.getByTestId('needs-permission')).toContainText('Needs aml.read');
    await expect(row).not.toContainText('No open alerts');
    await page.screenshot({ path: path.join(SHOTS, 'finance_users_1440.png') });
    // an address typed in full or in part: nothing is searched, and the page says so instead of a misleading "no match"
    await search.fill(EMAIL);
    await expect(page.getByTestId('user-search-email-note')).toContainText('not searched with your role');
    await expect(page.getByText('No players match these filters')).toBeVisible({ timeout: 30_000 });
    await search.fill(EMAIL.slice(0, EMAIL.indexOf('@') + 3));
    await expect(page.getByTestId('user-search-email-note')).toContainText('not searched with your role');
    await expect(page.getByText('No players match these filters')).toBeVisible({ timeout: 30_000 });

    // the summary: the restriction exists, its sentence does not; AML is not "nothing open"
    await openUser(page);
    await expect(page.getByTestId('user-summary')).toBeVisible({ timeout: 60_000 });
    const summary = await page.getByTestId('user-summary').innerText();
    expect(summary).toContain('Gaming blocked');
    expect(summary).toContain('Reason hidden for your role');
    expect(summary).not.toContain(SECRET);
    expect(summary).not.toContain(RULE);
    expect(summary).toContain('Needs aml.read');
    expect(summary).toContain('AML alerts are not shown to your role');
    expect(summary).not.toContain('Nothing open for this player');
    await page.screenshot({ path: path.join(SHOTS, 'finance_summary_1440.png'), fullPage: true });

    // the restrictions tab: reasons and lift reasons hidden in both lists
    await openUser(page, '/restrictions');
    await expect(page.getByTestId('reason-hidden').first()).toBeVisible({ timeout: 60_000 });
    const restrictions = await body(page);
    for (const secret of [SECRET, SECRET_OLD, SECRET_LIFT]) expect(restrictions, secret).not.toContain(secret);
    // once for the active restriction and once for the history row (its reason and its lift reason are hidden together: said once)
    expect(await page.getByTestId('reason-hidden').count()).toBe(2);
    await page.screenshot({ path: path.join(SHOTS, 'finance_restrictions_1440.png'), fullPage: true });

    // the audit tab: the personal-data reveal row is there, its reason is a labelled dash
    await openUser(page, '/audit');
    const piiRow = page.getByText('user.pii.revealed').first();
    await expect(piiRow).toBeVisible({ timeout: 60_000 });
    const auditText = await body(page);
    expect(auditText).not.toContain('PIIREASON');
    await expect(page.getByTestId('audit-dash-narrower').first()).toBeAttached();
    await expect(page.getByTestId('audit-dash-note')).toContainText('Needs a narrower permission');
    await page.screenshot({ path: path.join(SHOTS, 'finance_audit_1440.png'), fullPage: true });

    // tablet + phone: nothing overflows, the words are still there
    for (const [w, h] of [[768, 1024], [390, 844]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await openUser(page);
      await expect(page.getByTestId('user-summary')).toContainText('Reason hidden for your role');
      expect(await noOverflow(page), `summary overflows at ${w}`).toBeLessThanOrEqual(1);
      await page.screenshot({ path: path.join(SHOTS, `finance_summary_${w}.png`), fullPage: true });
      await page.goto(`/admin/users?q=${player.handle}`);
      // the table (≥ 768) and the phone cards (< 768) each render the cell: the visible one is the one a person sees
      await expect(page.getByTestId('needs-permission').filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 });
      expect(await noOverflow(page), `list overflows at ${w}`).toBeLessThanOrEqual(1);
      await page.screenshot({ path: path.join(SHOTS, `finance_users_${w}.png`) });
    }
  });

  // ── Support (rg.read, no aml.read, no pii) ────────────────────────────────────────────────────────────────────────────────

  test('Support: reasons are readable with rg.read; AML is not; the search is handle and id only', async ({ page }) => {
    await adminSignIn(page, admin('r.duarte'));
    await page.goto(`/admin/users?q=${player.handle}`);
    await expect(page.getByRole('searchbox', { name: 'Search players' })).toHaveAttribute('placeholder', 'Handle, user id');
    await expect(page.getByRole('row').filter({ hasText: player.handle }).getByTestId('needs-permission')).toContainText('Needs aml.read');
    await openUser(page);
    const summary = await page.getByTestId('user-summary').innerText();
    expect(summary).toContain(SECRET);
    expect(summary).not.toContain('Reason hidden for your role');
    expect(summary).toContain('Needs aml.read');
    expect(summary).not.toContain(RULE);
    await openUser(page, '/restrictions');
    await expect(page.getByText(SECRET_OLD)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(SECRET_LIFT, { exact: false })).toBeVisible();
    await expect(page.getByTestId('reason-hidden')).toHaveCount(0);
    // the responsible-gaming tab says that the break / exclusion state of a named player is personal data
    await openUser(page, '/responsible-gaming');
    await expect(page.getByTestId('rg-personal-data-note')).toContainText('personal data');
  });

  // ── Read-only auditor (aml.read + rg.read + audit.read; no pii, no write) ─────────────────────────────────────────────────

  test('Read-only: AML and reasons visible; the personal-data audit row hides its reason; Acknowledge is not offered and a forced one gets the typed 403', async ({ page }) => {
    await adminSignIn(page, admin('e.lindqvist'));
    await openUser(page);
    const summary = await page.getByTestId('user-summary').innerText();
    expect(summary).toContain(SECRET);
    expect(summary).toContain(RULE);
    expect(summary).not.toContain('Needs aml.read');
    await openUser(page, '/audit');
    await expect(page.getByText('user.pii.revealed').first()).toBeVisible({ timeout: 60_000 });
    expect(await body(page)).not.toContain('PIIREASON');
    await expect(page.getByTestId('audit-dash-narrower').first()).toBeAttached();

    // alerts: the role may read them, not acknowledge them
    await page.goto('/admin/alerts');
    await expect(page.getByTestId('admin-alert').first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Acknowledge' })).toHaveCount(0);
    await expect(page.getByTestId('ack-not-allowed').first()).toContainText('Acknowledging it needs a write permission');
    await page.screenshot({ path: path.join(SHOTS, 'readonly_alerts_1440.png'), fullPage: true });
    // forced: an older page, a stale tab or a hand-made request. The page offers the button as if the role could (the response is
    // rewritten in the browser), the REAL API answers 403 ACK_NOT_ALLOWED and the page says so with the permissions that would do it.
    await page.route(
      (url) => url.href.startsWith(API) && url.pathname === '/admin/alerts',
      async (route) => {
        const res = await route.fetch();
        const data = (await res.json()) as { items: Record<string, unknown>[] };
        data.items = data.items.map((i) => ({ ...i, canAcknowledge: true, acknowledged: null }));
        await route.fulfill({ response: res, json: data });
      },
    );
    await page.reload();
    const ack = page.getByRole('button', { name: 'Acknowledge' }).first();
    await expect(ack).toBeVisible({ timeout: 60_000 });
    const refused = page.waitForResponse((r) => r.url().includes('/admin/alerts/') && r.url().endsWith('/ack') && r.request().method() === 'POST');
    await ack.click();
    const res = await refused;
    expect(res.status()).toBe(403);
    const err = (await res.json()) as { error: { code: string; details: { reason: string; anyOfPermissions: string[] } } };
    expect(err.error.details.reason).toBe('ACK_NOT_ALLOWED');
    await expect(page.getByText(/Your role can read this alert but not acknowledge it — acknowledging needs one of:/)).toBeVisible({ timeout: 15_000 });
    // nothing was acknowledged by that request
    expect(Number(psql(`select count(*) from audit_logs where action = 'admin.alert.acknowledged' and actor_label like '%Lindqvist%'`))).toBe(0);
  });

  // ── Marketing: no ack either ─────────────────────────────────────────────────────────────────────────────────────────────

  test('Marketing: sees the alerts of its own area, acknowledges none', async ({ page }) => {
    await adminSignIn(page, admin('l.moreau'));
    await page.goto('/admin/alerts');
    await expect(page.getByRole('heading', { name: 'Alerts', level: 1 })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Acknowledge' })).toHaveCount(0);
    // an unknown / ops alert answers 403 through the API as well (the console never offers it)
    const token = await adminToken(page.request, admin('l.moreau'));
    const res = await page.request.post(`${API}/admin/alerts/jobs.disabled/ack`, { headers: bearer(token), data: {} });
    expect([403, 404]).toContain(res.status());
    if (res.status() === 403) expect((await json<{ error: { details: { reason: string } } }>(res)).error.details.reason).toBe('ACK_NOT_ALLOWED');
  });

  // ── Compliance: the whole record, the exact e-mail search, the Acknowledge button ──────────────────────────────────────

  test('Compliance: the search finds ONE exact e-mail address (logged), says why a part of one finds nothing, and reads everything', async ({ page }) => {
    await adminSignIn(page, admin('k.osei'));
    await page.goto('/admin/users');
    const search = page.getByRole('searchbox', { name: 'Search players' });
    await expect(search).toHaveAttribute('placeholder', 'Handle, user id or exact e-mail');
    await expect(page.getByTestId('user-search-help')).toContainText('ONE e-mail address typed in full');
    // a part of the address: nothing is found, and the page says that a part never matches
    await search.fill(EMAIL.slice(0, EMAIL.indexOf('@') + 4));
    await expect(page.getByTestId('user-search-email-note')).toContainText('not a complete address');
    await expect(page.getByText('No players match these filters')).toBeVisible({ timeout: 30_000 });
    // the complete address: found, and the page says that the search is logged
    const before = Number(psql(`select count(*) from audit_logs where action = 'user.pii.search'`));
    await search.fill(EMAIL);
    await expect(page.getByTestId('user-search-email-note')).toContainText('Exact e-mail match');
    const row = page.getByRole('row').filter({ hasText: player.handle });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row.getByTestId('needs-permission')).toHaveCount(0);
    await expect(row).toContainText(/medium|No open alerts/);
    expect(Number(psql(`select count(*) from audit_logs where action = 'user.pii.search'`))).toBeGreaterThan(before);
    // the searched address is never written to the audit log
    expect(Number(psql(`select count(*) from audit_logs where metadata::text like '%${EMAIL}%' or reason like '%${EMAIL}%'`))).toBe(0);

    await openUser(page);
    const summary = await page.getByTestId('user-summary').innerText();
    expect(summary).toContain(SECRET);
    expect(summary).toContain(RULE);
    expect(summary).not.toContain('Reason hidden for your role');
    expect(summary).not.toContain('Needs aml.read');
    await openUser(page, '/audit');
    await expect(page.getByText('user.pii.revealed').first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(`PIIREASON-${TAG}`).first()).toBeVisible();

    // alerts: the AML alert can be acknowledged by this role — the button is there (it is not pressed: an acknowledgement is global)
    await page.goto('/admin/alerts');
    await expect(page.getByTestId('admin-alert').first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Acknowledge' }).first()).toBeVisible();
  });

  // ── security#2 · a stored request whose text no longer passes ─────────────────────────────────────────────────────────

  test('security#2: approving a stored maintenance request whose text fails the guard shows the reason ON the dialog, which stays open', async ({ browser, request }) => {
    test.setTimeout(300_000);
    const osei = admin('k.osei');
    const iyer = admin('s.iyer');
    // one open request at a time: clear what an earlier run left behind (scratch database)
    psqlWrite(`update admin_approvals set status = 'cancelled' where status = 'pending' and action like 'system.%'`);
    const proposed = await request.post(`${API}/admin/system/config/maintenance-requests`, {
      headers: bearer(await adminToken(request, osei)),
      data: {
        value: {
          active: true,
          title: 'fx22 planned upgrade',
          message: 'Deposits are paused for about 30 minutes.',
          startsAt: null,
          endsAt: new Date(Date.now() + 2 * 3_600_000).toISOString(),
          affects: ['deposits'],
        },
        reason: 'E2E fx22: a maintenance request that will fail the text guard at approval',
        reasonCategory: 'Other',
        mfaCode: await adminCode(osei),
        idempotencyKey: `fx22-${Date.now()}-${uniq()}`,
      },
    });
    expect(proposed.status(), await proposed.text()).toBeLessThan(300);
    const approvalId = psql(`select id from admin_approvals where status = 'pending' and action like 'system.%' order by created_at desc limit 1`);
    expect(approvalId).toMatch(/^[0-9a-f-]{36}$/);
    // the guard of the request body ran when it was created; make the STORED text what an old request would hold
    rewritePendingMaintenanceText(approvalId, 'message', 'Sign in again at https://globalpool-secure.example/recover to keep your balance');

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const page = await ctx.newPage();
    try {
      await adminSignIn(page, iyer);
      await page.goto('/admin/system/config');
      const card = page.getByRole('article', { name: /Maintenance mode ON · fx22 planned upgrade/ }).first();
      await expect(card).toBeVisible({ timeout: 60_000 });
      await card.getByRole('button', { name: 'Approve' }).click();
      const dialog = page.getByRole('dialog');
      await chooseCategory(dialog);
      await dialog.getByLabel('Reason (required)').fill('E2E fx22: second approver, checking the stored text');
      await dialog.getByLabel('Authenticator code').fill(await adminCode(iyer));
      await dialog.getByRole('button', { name: 'Approve', exact: true }).click();
      // the dialog STAYS open and says WHY, in words — not "we did not get an answer, it may have been applied"
      const alert = dialog.getByRole('alert');
      await expect(alert).toContainText('Not approved:', { timeout: 30_000 });
      await expect(alert).toContainText('Nothing was applied and the request is still open');
      await expect(alert).not.toContainText('did not get an answer');
      await expect(dialog).toBeVisible();
      await page.screenshot({ path: path.join(SHOTS, 'approval_blocking_findings_1440.png') });
      // nothing was published
      const status = (await (await request.get(`${API}/public/status`)).json()) as { maintenance: { message?: string } | null };
      expect(JSON.stringify(status.maintenance)).not.toContain('globalpool-secure');
    } finally {
      await ctx.close();
      // the request is still pending and unusable: close it (a decline would need another admin and code — this is the scratch database)
      psqlWrite(`update admin_approvals set status = 'cancelled' where status = 'pending' and action like 'system.%'`);
    }
  });

  // ── power#5 · a window that already ended ────────────────────────────────────────────────────────────────────────────────

  test('power#5: a maintenance window that already ended is refused at REQUEST time, with the reason on the form', async ({ page, request }) => {
    test.setTimeout(240_000);
    const iyer = admin('s.iyer');
    await adminSignIn(page, iyer);
    // no request is open for the title the form uses
    psqlWrite(`update admin_approvals set status = 'cancelled' where target_type = 'game_status' and status = 'pending'`);
    await page.goto('/admin/games/status');
    await expect(page.getByRole('heading', { name: 'Game status', level: 1 })).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Request a status change' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox', { name: 'Game' }).click();
    await page.getByRole('option', { name: /^Pool Dice/ }).click();
    await dialog.getByRole('combobox', { name: 'Action' }).click();
    await page.getByRole('option', { name: 'Schedule a maintenance window' }).click();
    // the form itself lets a FUTURE window through; the browser request is rewritten so the end is in the past — the API's own refusal
    // is what must reach the form (a stale clock, a second tab and a hand-made request all end up here)
    await page.route(
      (url) => url.href.startsWith(API) && /\/admin\/games\/status\/[^/]+\/requests$/.test(url.pathname),
      async (route) => {
        const sent = route.request().postDataJSON() as Record<string, unknown>;
        await route.continue({
          postData: JSON.stringify({
            ...sent,
            startsAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
            endsAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
          }),
        });
      },
    );
    const end = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 16);
    await dialog.getByLabel('Window ends, UTC').fill(end);
    await chooseCategory(dialog);
    await dialog.getByLabel('Reason (required)').fill('E2E fx22: a window that is already over');
    await dialog.getByLabel('Authenticator code').fill(await adminCode(iyer));
    await dialog.getByRole('button', { name: 'Send for approval' }).click();
    const banner = dialog.getByRole('alert');
    await expect(banner).toContainText('The maintenance window already ended', { timeout: 30_000 });
    await expect(banner).toContainText('Nothing was sent for approval');
    await expect(banner).not.toContainText('did not get an answer');
    await expect(dialog).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, 'window_past_request_1440.png') });
    // and nothing holds the title's single open request slot
    expect(Number(psql(`select count(*) from admin_approvals where target_type = 'game_status' and target_id = 'pool-dice' and status = 'pending'`))).toBe(0);
    void request;
  });
});
