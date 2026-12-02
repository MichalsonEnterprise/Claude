/**
 * J7 — admin pool monitoring and the circuit breaker (Figma PRO-10: admin console × Global Pool × four-eyes × public status
 * × audit), fresh player:
 *
 *   1. Finance (A. Marin) walks the read-only pool monitoring pages (overview, rounds, VRF, settlement, refunds, policy) —
 *      there is no control anywhere to edit a draw result, pick a winner or change odds ("Nobody can — by design").
 *   2. Finance requests "pause NEW entries" (category + reason + 2FA) → pending 1 of 2, self-approval is not offered,
 *      NOTHING changes yet (the API still accepts / refuses entries by the round rules only).
 *   3. Compliance (K. Osei) approves with own reason + 2FA → "Entries paused": the player API refuses NEW entries with a
 *      plain "temporarily paused" 503, the public status banner says so (not dismissible), withdrawals stay unaffected.
 *   4. Compliance requests the resume, Finance approves → entries open again, banner gone.
 *   5. The audit log lists the requests and decisions of both admins and the hash chain verifies.
 *
 * The breaker is a platform-wide switch, so this journey runs against the caller's OWN scratch database only (fx22, ds#11): it
 * REFUSES to start without an explicit E2E_DATABASE_URL = globalpool_<key> (never the shared `globalpool` / `globalpool_test`,
 * see helpers/db-guard.ts requireScratchDatabase) and E2E_ADMINS_FILE of that database (see _journey.ts). It always puts the
 * switch back (resume request + approval) in `finally`, and a restore that FAILS fails the journey — loudly, because a run that
 * leaves the platform paused is worse than a red test (the journey's own error, if any, is reported next to it).
 * No endpoint used here can choose a result, a winner or odds, edit a ledger row or move a balance.
 */
import type { APIRequestContext, Page } from '@playwright/test';

import {
  admin,
  adminCode,
  adminSignIn,
  adminToken,
  API,
  balances,
  bearer,
  createPlayer,
  currentRound,
  expect,
  json,
  ownScratchDatabase,
  presetAgeGate,
  psql,
  shot,
  test,
  uniq,
  VIEWPORT,
  watch,
  type DemoAdmin,
} from './_journey';
import { ensureOpenRound, releaseEnsuredRounds } from '../helpers/open-round';

const J = 'j7';

async function pickCategory(page: Page, category: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Reason category' }).click();
  await page.getByRole('option', { name: category }).click();
}

/** Opens the "Request pause / resume" dialog on /admin/pool/policy and sends it for second approval. */
async function requestBreaker(page: Page, a: DemoAdmin, kind: 'pause' | 'resume', reason: string): Promise<string> {
  await page.goto('/admin/pool/policy');
  await expect(page.getByRole('heading', { name: 'Immutable by design', level: 1 })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: kind === 'pause' ? 'Request pause of new entries' : 'Request resume of new entries' }).click();
  const dialog = page.getByRole('dialog');
  const send = dialog.getByRole('button', { name: 'Send for second approval' });
  await expect(dialog.getByText('A different person with a different role')).toBeVisible();
  await expect(send, 'nothing is pre-selected: the request waits for a category').toBeDisabled();
  await pickCategory(page, kind === 'pause' ? 'Contract incident' : 'Other');
  await dialog.getByLabel('Reason (required)').fill(reason);
  await dialog.getByLabel('Authenticator code').fill(await adminCode(a));
  await shot(page, J, `${kind}_request_ready`);
  await send.click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  const pending = page.getByText(/AR-[0-9A-Z]+ · 1 of 2/);
  await expect(pending).toBeVisible({ timeout: 30_000 });
  return /AR-[0-9A-Z]+/.exec((await pending.textContent()) ?? '')![0];
}

async function approveBreaker(page: Page, a: DemoAdmin, ref: string, verb: 'pause' | 'resume', reason: string) {
  await page.goto('/admin/pool/policy');
  await expect(page.getByText(new RegExp(`${ref} · 1 of 2`))).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: `Approve — ${verb}` }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(`Second approval — ${ref}`)).toBeVisible();
  await dialog.getByLabel('Reason (required)').fill(reason);
  await dialog.getByLabel('Authenticator code').fill(await adminCode(a));
  await shot(page, J, `${verb}_approve_ready`);
  await dialog.getByRole('button', { name: 'Approve and apply' }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}

/** The switch as stored (read with SQL: it costs no admin TOTP step). */
const breakerRow = () => ({
  entriesEnabled: psql("select enabled from feature_flags where key = 'pool.entries.enabled'") === 't',
  pendingId: psql(
    "select id from admin_approvals where target_type = 'feature_flag' and target_id = 'pool.entries.enabled' and status = 'pending' limit 1",
  ),
});
const breakerAuditRows = (action: string) =>
  Number(psql(`select count(*) from audit_logs where action = '${action}'`));

/**
 * Puts the switch back to "entries open, nothing waiting" through the audited API, so a run starts clean and always leaves it so:
 * a stale request of an aborted run is declined by an admin who did not request it, a pause is resumed (a request by one admin,
 * the approval by the other). Does nothing — and spends no TOTP step — when the switch is already normal.
 */
async function normaliseBreaker(request: APIRequestContext, marin: DemoAdmin, osei: DemoAdmin) {
  let row = breakerRow();
  const decide = async (id: string, a: DemoAdmin, decision: 'approve' | 'decline') =>
    request.post(`${API}/admin/pool/circuit-breaker/${id}/decision`, {
      headers: bearer(await adminToken(request, a)),
      data: { decision, reason: 'QA J7 housekeeping: put the switch back', mfaCode: await adminCode(a) },
    });
  if (row.pendingId) {
    let res = await decide(row.pendingId, osei, 'decline');
    if (res.status() >= 400) res = await decide(row.pendingId, marin, 'decline'); // Osei was the requester
    expect(res.status(), await res.text()).toBeLessThan(300);
    row = breakerRow();
  }
  if (!row.entriesEnabled) {
    const req = await request.post(`${API}/admin/pool/circuit-breaker`, {
      headers: bearer(await adminToken(request, osei)),
      data: {
        action: 'resume_new_entries',
        reasonCategory: 'Other',
        reason: 'QA J7 housekeeping: put the switch back',
        mfaCode: await adminCode(osei),
      },
    });
    expect(req.status(), await req.text()).toBeLessThan(300);
    const id = breakerRow().pendingId;
    const ok = await decide(id, marin, 'approve');
    expect(ok.status(), await ok.text()).toBeLessThan(300);
  }
  expect(breakerRow()).toEqual({ entriesEnabled: true, pendingId: '' });
}

test.describe('J7 — admin pool monitoring: circuit breaker pause + resume through four-eyes, player + public effect, audit chain', () => {
  test.use({ viewport: VIEWPORT });

  test.setTimeout(900_000);

  // Platform-wide state: never against the shared dev database, never without the caller naming its own (ds#11).
  test.beforeAll(async () => {
    ownScratchDatabase(); // FIRST: nothing below touches a database that is not the caller's own scratch copy
    // the journey needs a round that accepts entries NOW (a seeded round closes at a fixed hour); the helper opens / extends one and
    // removes what it opened (fx22)
    await ensureOpenRound();
  });
  test.afterAll(() => {
    releaseEnsuredRounds();
  });

  test('read-only monitoring, then pause → approve → entries refused + banner → resume → open again → audit', async ({
    page,
    browser,
    request,
  }, testInfo) => {
    const signals = watch(page, J);
    const marin = admin('a.marin'); // Finance
    const osei = admin('k.osei'); // Compliance
    const player = await createPlayer(request, J, { kyc: 'level_1', deposit: '100.00' });
    const headers = bearer(player.token);
    const enter = async () => {
      const round = await currentRound(request);
      return request.post(`${API}/pool/rounds/${round.id}/entries`, {
        headers,
        data: { entries: 1, idempotencyKey: `qa-j7-e-${uniq()}` },
      });
    };
    let pauseRef = '';
    let resumeRef = '';
    let balanceBeforePause: Awaited<ReturnType<typeof balances>> | undefined;

    await normaliseBreaker(request, marin, osei); // a run always starts from "entries open, nothing waiting"
    const before = {
      requested: breakerAuditRows('pool.circuit_breaker.requested'),
      applied: breakerAuditRows('pool.circuit_breaker.applied'),
    };

    let bodyFailed = false;
    let bodyError: unknown;
    try {
      const a = await browser.newContext({ viewport: VIEWPORT });
      const ap = await a.newPage();
      const aSignals = watch(ap, `${J}_finance`);

      await test.step('Finance walks the read-only monitoring pages: no control can edit a result, winner or odds', async () => {
        await adminSignIn(ap, marin);
        for (const [path, heading] of [
          ['/admin/pool', 'Global Pool — overview'],
          ['/admin/pool/rounds', 'Historical rounds'],
          ['/admin/pool/vrf', 'VRF status'],
          ['/admin/pool/settlement', 'Settlement status'],
          ['/admin/pool/refunds', 'Refund status'],
        ] as const) {
          await ap.goto(path);
          await expect(ap.getByRole('heading', { name: heading, level: 1 }), path).toBeVisible({ timeout: 60_000 });
          await expect(
            ap.getByRole('button', { name: /(edit|choose|set|override|change)\s+(the\s+)?(draw\s+)?(result|winner|odds|balance)/i }),
            `${path}: no control that edits a result, winner, odds or balance`,
          ).toHaveCount(0);
        }
        await ap.goto('/admin/pool/policy');
        await expect(ap.getByRole('heading', { name: 'Immutable by design', level: 1 })).toBeVisible({ timeout: 60_000 });
        await expect(ap.getByText('Nobody can — by design')).toBeVisible();
        await expect(ap.getByText('Edit or choose a draw result').first()).toBeVisible();
        await expect(ap.getByText('Entries open').first()).toBeVisible();
        await shot(ap, J, '01_policy_open');
      });

      await test.step('Finance requests a pause (category + reason + 2FA): pending 1 of 2, no self-approval, nothing changes yet', async () => {
        pauseRef = await requestBreaker(ap, marin, 'pause', 'QA J7: relayer incident drill, pause NEW entries only');
        await expect(ap.getByText('You requested this. A different person with a different role must approve.')).toBeVisible();
        await expect(ap.getByRole('button', { name: /^Approve — / }), 'the requester is never offered the approval').toHaveCount(0);
        await expect(ap.getByText('Entries open').first()).toBeVisible();
        await shot(ap, J, '02_pause_pending');
        // the switch has not moved: entries are refused only by the round rules, never by "temporarily paused"
        const res = await enter();
        expect(res.status(), 'a pending request must not pause anything').not.toBe(503);
        balanceBeforePause = await balances(request, player);
      });
      const b = await browser.newContext({ viewport: VIEWPORT });
      const bp = await b.newPage();
      const bSignals = watch(bp, `${J}_compliance`);

      await test.step('Compliance approves with own reason + 2FA → entries paused', async () => {
        await adminSignIn(bp, osei);
        await approveBreaker(bp, osei, pauseRef, 'pause', 'QA J7: independent check done, pause is proportionate');
        await expect(bp.getByText('Entries paused').first()).toBeVisible({ timeout: 30_000 });
        await expect(bp.getByText('New entries paused').first()).toBeVisible();
        await shot(bp, J, '03_paused');
      });

      await test.step('player + public effect: NEW entries refused (503), existing balance and withdrawals untouched, banner on every page', async () => {
        const res = await enter();
        expect(res.status(), await res.text()).toBe(503);
        const body = await json<{ error: { code: string; message: string } }>(res);
        expect(body.error.code).toBe('SERVICE_UNAVAILABLE');
        expect(body.error.message).toContain('temporarily paused');
        const st = await json<{ paused: Record<string, boolean> }>(await request.get(`${API}/auth/account-status`, { headers }));
        expect(st.paused.withdrawals, 'the breaker pauses NEW entries only').toBe(false);
        expect(await balances(request, player), 'a refused entry moves no money: the balance is exactly as before').toEqual(balanceBeforePause);

        const pub = await browser.newContext({ viewport: VIEWPORT });
        await presetAgeGate(pub);
        const pp = await pub.newPage();
        await expect(async () => {
          await pp.goto('/faq');
          await expect(pp.getByTestId('platform-banner')).toContainText('New Global Pool entries are paused', { timeout: 4_000 });
        }).toPass({ timeout: 60_000 });
        await expect(pp.getByTestId('platform-banner').getByRole('button', { name: 'Dismiss' }), 'the pause notice cannot be dismissed').toHaveCount(0);
        await shot(pp, J, '04_public_banner');
        await pub.close();
      });

      await test.step('Compliance requests the resume, Finance approves → entries open again', async () => {
        resumeRef = await requestBreaker(bp, osei, 'resume', 'QA J7: incident closed, resume NEW entries');
        // Finance is still signed in (the first browser context): it approves the other admin's request
        await approveBreaker(ap, marin, resumeRef, 'resume', 'QA J7: second check done, resume is safe');
        await expect(ap.getByText('Entries open').first()).toBeVisible({ timeout: 30_000 });
        await shot(ap, J, '05_resumed');
        const res = await enter();
        expect(res.status(), 'after the resume the 503 is gone (200 or the normal round rule)').not.toBe(503);
      });

      await test.step('audit: this run wrote 2 requests + 2 decisions by both admins; the hash chain verifies', async () => {
        expect(breakerAuditRows('pool.circuit_breaker.requested') - before.requested, 'pause + resume requests').toBe(2);
        expect(breakerAuditRows('pool.circuit_breaker.applied') - before.applied, 'pause + resume decisions').toBe(2);
        const token = await adminToken(request, marin);
        const logs = await json<{ items: { actorLabel?: string; action: string }[] }>(
          await request.get(`${API}/admin/audit-logs?pageSize=100`, { headers: bearer(token) }),
        );
        const rows = logs.items.filter((l) => l.action.startsWith('pool.circuit_breaker'));
        testInfo.annotations.push({ type: 'breaker audit rows', description: rows.map((l) => `${l.actorLabel} · ${l.action}`).join(' | ') });
        const txt = JSON.stringify(rows);
        expect(txt).toContain('A. Marin');
        expect(txt).toContain('K. Osei');
        const verify = await json<{ ok?: boolean; valid?: boolean; intact?: boolean }>(
          await request.get(`${API}/admin/audit-logs/verify`, { headers: bearer(token) }),
        );
        expect(verify.ok ?? verify.valid ?? verify.intact, JSON.stringify(verify)).toBe(true);
        aSignals.flush(testInfo);
        bSignals.flush(testInfo);
        await a.close();
        await b.close();
      });
    } catch (e) {
      bodyFailed = true;
      bodyError = e;
    }
    // The restore is part of the journey: the platform is put back whatever happened above, and a restore that fails FAILS the test.
    let restoreError: unknown;
    try {
      await normaliseBreaker(request, marin, osei);
    } catch (e) {
      restoreError = e;
    }
    const say = (e: unknown) => (e instanceof Error ? e.message : JSON.stringify(e)).slice(0, 300);
    signals.flush(testInfo);
    if (restoreError) {
      const message = `J7 could NOT put the pool circuit breaker back (the platform may still be paused): ${say(restoreError)}`;
      testInfo.annotations.push({ type: 'cleanup', description: message });
      throw new Error(bodyFailed ? `${message} — the journey itself had also failed: ${say(bodyError)}` : message);
    }
    if (bodyFailed) throw bodyError;
  });
});
