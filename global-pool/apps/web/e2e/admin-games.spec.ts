/**
 * ADMIN › GAME MANAGEMENT (ADM-G1…G7, key adm-games) against a running web + API with the DEMO admins of the database
 * under test.
 *
 *   E2E_BASE_URL=http://localhost:3141 E2E_API_URL=http://localhost:4241 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_admgames \
 *   E2E_ADMINS_FILE=<demo-admins.json of that database> \
 *     pnpm --filter @gp/web exec playwright test e2e/admin-games.spec.ts
 *
 * Happy path: the Super Admin walks the seven screens (read-only), proposes a narrower maximum bet for Pool Dice with a
 * reason + a fresh 2FA code and cannot approve their own request; Compliance — a different person AND role — approves it
 * with their own reason + code; the limit then binds the very next bet (a player's over-limit bet is refused with the
 * typed BET_ABOVE_MAX answer, a bet at the limit is accepted). Compliance then requests a pause of NEW bets, the Super
 * Admin approves it: new bets are refused with GAME_PAUSED while the Game status screen says so; a resume request
 * restores the game.
 * Blocked states: an out-of-bounds value is refused before it can be sent; Support can read but neither propose nor
 * approve; Marketing has no access to the section; none of the screens offers to choose, edit, re-roll or settle an
 * outcome, seed, payout or bet; no screen overflows horizontally at 1440 or 390.
 *
 * Every sensitive step takes a FRESH TOTP code (each time step is accepted once per admin), so the run waits for the next
 * 30 s step where needed. DEMO credits only — nothing here touches a real balance.
 */
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { test } from './helpers/test';
import { chooseCategory } from './helpers/admin-dialog';
import { ensureGameLive } from './helpers/game-status';
import { rememberMaxBets, restoreMaxBets } from './helpers/game-limits';

import {
  API,
  admin,
  adminCode,
  adminSignIn,
  createPlayer,
  psql,
  type DemoAdmin,
  type Player,
  psqlWrite,
} from './integration/_journey';

const SLUG = 'pool-dice';
const SECTIONS: { link: RegExp; heading: string | RegExp; hint: string | RegExp }[] = [
  { link: /^Games list/, heading: 'Games', hint: 'Outcomes cannot be changed by admins' },
  { link: /^Configuration/, heading: /configuration/, hint: 'Published game maths' },
  { link: /^Game status/, heading: 'Game status', hint: 'What admins can do here' },
  { link: /^Statistics/, heading: 'Game statistics', hint: 'Per-title performance' },
  { link: /^Round management/, heading: 'Round management', hint: 'Permitted controls' },
  { link: /^Game history/, heading: 'Game history', hint: /bets match/ },
  {
    link: /^Provably fair logs/,
    heading: 'Provably fair logs',
    hint: 'Commit · reveal · verify log',
  },
];

const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

/** Nothing on these screens may offer to touch a result, seed, payout, odds or a settled bet. */
async function expectNoOutcomeControls(page: Page) {
  const controls = page.getByRole('button').or(page.getByRole('link'));
  await expect(
    controls.filter({
      hasText:
        /\b(set|choose|edit|re-?roll|override|bias)\b.*\b(result|outcome|crash point|winner|seed|card|payout|odds|house edge)\b|settle (now|manually|by hand)|retry settlement|void (a )?bet|delete (a )?bet|adjust balance/i,
    }),
  ).toHaveCount(0);
}

async function section(page: Page, link: RegExp) {
  await page
    .getByRole('navigation', { name: 'Game Management sections' })
    .getByRole('link', { name: link })
    .click();
}

/** The reason + fresh-2FA dialog every sensitive action opens (components/admin-b/reason-dialog). */
async function confirmDialog(page: Page, a: DemoAdmin, reason: string, button: string) {
  const dialog = page.getByRole('dialog');
  await chooseCategory(dialog);
  await dialog.getByLabel('Reason (required)').fill(reason);
  await dialog.getByLabel('Authenticator code').fill(await adminCode(a));
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}

const bet = (stake: string) => ({
  stake,
  params: { target: '50.50', condition: 'over' },
  idempotencyKey: `admg-${Math.random().toString(16).slice(2)}${Date.now()}`,
});
const betHeaders = (p: Player) => ({ authorization: `Bearer ${p.token}`, 'x-country': 'PT' });

test.describe.serial('ADMIN › Game management', () => {
  const iyer = admin('s.iyer'); // Super Admin
  const osei = admin('k.osei'); // Compliance — the second pair of eyes
  let ctxS: BrowserContext;
  let ctxK: BrowserContext;
  let S: Page;
  let K: Page;
  /** The maximum bet Pool Dice had when this run started: the configuration test changes it for good, so it puts it back (runner#2). */
  let limits: Record<string, string> = {};

  test.beforeAll(async ({ browser, playwright }) => {
    test.setTimeout(240_000);
    // a request left open by an aborted run would block the next proposal for the same game
    psqlWrite(
      `update admin_approvals set status = 'cancelled' where target_type in ('game_config','game_status') and status = 'pending'`,
    );
    const probe = await playwright.request.newContext();
    try {
      limits = await rememberMaxBets(probe, [SLUG]);
    } finally {
      await probe.dispose();
    }
    ctxS = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    ctxK = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    S = await ctxS.newPage();
    K = await ctxK.newPage();
    await adminSignIn(S, iyer);
    await adminSignIn(K, osei);
  });
  test.afterAll(async ({ playwright }) => {
    test.setTimeout(240_000);
    await ctxS?.close();
    await ctxK?.close();
    // verify3 runner#3: when the status test fails after the pause was approved, Pool Dice would stay paused and poison every
    // later spec that bets on it. Put it back through the audited API (a resume proposed and approved by two different admins).
    const request = await playwright.request.newContext();
    try {
      await ensureGameLive(request, SLUG, iyer, osei, 'admin-games');
      // the configuration test narrowed the maximum bet through a real four-eyes change; a new version puts it back, the same way
      await restoreMaxBets(request, limits, iyer, osei, 'admin-games');
    } finally {
      await request.dispose();
    }
  });

  test('the seven screens are real, read-only and fit 1440 and 390; no screen offers an outcome control', async ({
    baseURL,
  }, testInfo) => {
    testInfo.setTimeout(240_000);
    expect(baseURL).toBeTruthy();
    await S.goto('/admin/games');
    await expect(S.getByRole('heading', { name: 'Games', level: 1 })).toBeVisible();
    // the sidebar lists the seven screens (the section is built, not "Soon")
    await expect(S.getByText('Coming soon')).toHaveCount(0);
    await expect(S.getByRole('row', { name: /Pool Dice/ })).toBeVisible();
    await expect(S.getByText(/DEMO credits/).first()).toBeVisible();

    for (const s of SECTIONS) {
      await section(S, s.link);
      await expect(S.getByRole('heading', { level: 1, name: s.heading })).toBeVisible();
      await expect(S.getByText(s.hint).first()).toBeVisible();
      await expect(S.getByText(/not found|coming soon|something went wrong/i)).toHaveCount(0);
      expect(await noOverflow(S), `${s.link} overflows at 1440`).toBe(true);
      await expectNoOutcomeControls(S);
    }

    // history: a row opens the bet with its proof; an unrevealed server seed is never shown
    await section(S, /^Game history/);
    await expect(S.getByText(/bets match/)).toBeVisible();
    await S.getByRole('row').nth(1).click();
    await expect(S.getByText('Verification record')).toBeVisible();
    await expect(S.getByText(/Seed sealed|Server seed hash|Seed revealed/).first()).toBeVisible();

    // provably fair logs: sealed seeds say so; the VRF panel cannot request randomness
    await section(S, /^Provably fair logs/);
    await expect(
      S.locator('table')
        .getByText(/Sealed|Reveals at crash/)
        .first(),
    ).toBeVisible();
    await expect(
      S.getByText(/cannot request, re-request, reject or delay randomness/),
    ).toBeVisible();

    // mobile layout: every screen fits 390
    await S.setViewportSize({ width: 390, height: 844 });
    for (const s of SECTIONS) {
      await S.goto(
        {
          Games: '/admin/games',
          'Game status': '/admin/games/status',
          'Game statistics': '/admin/games/stats',
          'Round management': '/admin/games/rounds',
          'Game history': '/admin/games/history',
          'Provably fair logs': '/admin/games/pf-logs',
        }[String(s.heading)] ?? '/admin/games/config',
      );
      await expect(S.getByRole('heading', { level: 1 })).toBeVisible();
      await S.waitForTimeout(800);
      expect(await noOverflow(S), `${String(s.heading)} overflows at 390`).toBe(true);
    }
    await S.setViewportSize({ width: 1440, height: 1024 });
  });

  test('configuration: an out-of-bounds value is refused; the Super Admin proposes, cannot approve; Compliance approves; the limit binds the next bet', async ({
    request,
  }, testInfo) => {
    testInfo.setTimeout(360_000);
    const player = await createPlayer(request, 'admg');
    const appliedBefore = Number(
      psql(`select count(*) from audit_logs where action = 'games.config.applied'`),
    );

    // the limit currently in force (public) → propose the other of two values, so every run is a real change
    const before = (await (await request.get(`${API}/games/${SLUG}`)).json()) as {
      play: { maxBet: string };
    };
    const newMax = before.play.maxBet === '500.00' ? '400.00' : '500.00';

    await S.goto(`/admin/games/config?game=${SLUG}`);
    await expect(
      S.getByRole('heading', { name: 'Pool Dice configuration', level: 1 }),
    ).toBeVisible();
    await expect(S.getByText('Published game maths · read-only')).toBeVisible();
    await S.getByRole('button', { name: 'Propose change' }).click();

    // blocked state: outside the engine's bounds → explained, Submit stays disabled, nothing is sent
    await S.getByLabel('Maximum bet').fill('99999.00');
    await expect(S.getByText(/outside the allowed bounds/)).toBeVisible();
    await expect(S.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();

    // a valid value, a reason and a fresh code
    await S.getByLabel('Maximum bet').fill(newMax);
    await expect(S.getByText(/outside the allowed bounds/)).toHaveCount(0);
    await S.getByLabel(/^Reason \(required/).fill(
      'Quarterly review: cap the maximum Pool Dice stake',
    );
    await S.getByLabel('Confirm with 2FA').fill(await adminCode(iyer));
    await expect(S.getByRole('button', { name: 'Submit for approval' })).toBeEnabled();
    await S.getByRole('button', { name: 'Submit for approval' }).click();

    // pending: waiting for a SECOND admin; the requester can only withdraw
    await expect(S.getByText('Awaiting 2nd approver').first()).toBeVisible();
    await expect(S.getByRole('button', { name: 'Withdraw request' })).toBeVisible();
    await expect(S.getByRole('button', { name: /^Approve/ })).toHaveCount(0);
    await expect(S.getByText('so a different admin must approve it')).toBeVisible();
    const ref = (
      await S.getByText(/GC-\d{4}/)
        .first()
        .textContent()
    )?.match(/GC-\d{4}/)?.[0];
    expect(ref, 'the request has a GC- reference').toBeTruthy();
    // not applied yet: the public limit is unchanged
    const pending = (await (await request.get(`${API}/games/${SLUG}`)).json()) as {
      play: { maxBet: string };
    };
    expect(pending.play.maxBet).toBe(before.play.maxBet);

    // Compliance sees the same request and approves with their own reason + code
    await K.goto(`/admin/games/config?game=${SLUG}`);
    await expect(K.getByText(ref!).first()).toBeVisible();
    await expect(K.getByText('Awaiting 2nd approver').first()).toBeVisible();
    await K.getByRole('button', { name: /^Approve/ }).click();
    await confirmDialog(
      K,
      osei,
      'Inside the engine bounds; narrows the cap only',
      'Approve and apply',
    );
    await expect(K.getByText('No open change request')).toBeVisible();
    await expect(
      K.getByRole('row', { name: /Maximum bet/ })
        .getByText(newMax)
        .first(),
    ).toBeVisible();
    await expect(K.getByText(new RegExp(`${ref}`)).first()).toBeVisible(); // in the version history

    // …and it binds the very next bet
    const after = (await (await request.get(`${API}/games/${SLUG}`)).json()) as {
      play: { maxBet: string; configVersion: number };
    };
    expect(after.play.maxBet).toBe(newMax);
    const over = await request.post(`${API}/games/${SLUG}/bets`, {
      headers: betHeaders(player),
      data: bet(`${Number(newMax.split('.')[0]) + 1}.00`),
    });
    expect(over.status(), await over.text()).toBe(400);
    expect(
      ((await over.json()) as { error: { details: { reason: string; limit: string } } }).error
        .details,
    ).toMatchObject({
      reason: 'BET_ABOVE_MAX',
      limit: newMax,
    });
    const atLimit = await request.post(`${API}/games/${SLUG}/bets`, {
      headers: betHeaders(player),
      data: bet(newMax),
    });
    expect(atLimit.status(), await atLimit.text()).toBe(201);

    // the change is in the immutable version history and in the audit log (hash-chained)
    expect(
      Number(psql(`select count(*) from audit_logs where action = 'games.config.applied'`)),
    ).toBe(appliedBefore + 1);
  });

  test('status: Compliance requests a pause of new bets, the Super Admin approves; new bets are refused until a resume is approved', async ({
    request,
  }, testInfo) => {
    testInfo.setTimeout(420_000);
    const player = await createPlayer(request, 'admg');
    const card = (page: Page) => page.getByRole('listitem').filter({ hasText: 'Pool Dice' });

    // Compliance raises the pause
    await K.goto('/admin/games/status');
    await expect(K.getByRole('heading', { name: 'Game status', level: 1 })).toBeVisible();
    await card(K).getByRole('button', { name: 'Request pause of new bets' }).click();
    const dialog = K.getByRole('dialog');
    await expect(dialog.getByRole('heading')).toContainText(/pause/i);
    await chooseCategory(dialog);
    await dialog
      .getByLabel('Reason (required)')
      .fill('Investigating a settlement delay on the dice stream');
    await dialog.getByLabel('Authenticator code').fill(await adminCode(osei));
    await dialog.getByRole('button', { name: 'Send for approval' }).click();
    await expect(dialog).toBeHidden();
    await expect(card(K).getByRole('button', { name: /^Review AR-/ })).toBeVisible();

    // not applied before the second admin approves: bets still go through
    const still = await request.post(`${API}/games/${SLUG}/bets`, {
      headers: betHeaders(player),
      data: bet('1.00'),
    });
    expect(still.status(), await still.text()).toBe(201);

    // the Super Admin approves — a different admin with their own reason + code
    await S.goto('/admin/games/status');
    await expect(S.getByText('Awaiting 2nd approver').first()).toBeVisible();
    await S.getByRole('button', { name: 'Approve request' }).click();
    await confirmDialog(
      S,
      iyer,
      'Confirmed: pause new bets while the stream is checked',
      'Approve and apply',
    );
    await expect(card(S).getByText('Paused · new bets').first()).toBeVisible();
    await expect(S.getByRole('button', { name: 'Request resume' })).toBeVisible();

    // new bets are refused with a typed answer; the public game page says so
    const refused = await request.post(`${API}/games/${SLUG}/bets`, {
      headers: betHeaders(player),
      data: bet('1.00'),
    });
    expect(refused.status(), await refused.text()).toBe(503);
    expect(
      ((await refused.json()) as { error: { details: { reason: string } } }).error.details.reason,
    ).toBe('GAME_PAUSED');
    const pub = (await (await request.get(`${API}/games/${SLUG}`)).json()) as {
      play: { availability: { state: string } };
    };
    expect(pub.play.availability.state).toBe('paused');

    // resume: the Super Admin raises it, Compliance approves
    await card(S).getByRole('button', { name: 'Request resume' }).click();
    const rd = S.getByRole('dialog');
    await chooseCategory(rd);
    await rd.getByLabel('Reason (required)').fill('Stream healthy again; resuming new bets');
    await rd.getByLabel('Authenticator code').fill(await adminCode(iyer));
    await rd.getByRole('button', { name: 'Send for approval' }).click();
    await expect(rd).toBeHidden();

    await K.goto('/admin/games/status');
    await expect(K.getByText('Awaiting 2nd approver').first()).toBeVisible();
    await K.getByRole('button', { name: 'Approve resume' }).click();
    await confirmDialog(K, osei, 'Checked: settlement is healthy', 'Approve and apply');
    await expect(card(K).getByText('Live').first()).toBeVisible();

    const resumed = await request.post(`${API}/games/${SLUG}/bets`, {
      headers: betHeaders(player),
      data: bet('1.00'),
    });
    expect(resumed.status(), await resumed.text()).toBe(201);
    // pausing never touched the bet placed before: it is still in the history, settled as it was
    expect(
      Number(psql(`select count(*) from game_results where user_id = '${player.userId}'`)),
    ).toBe(2);
  });

  test('blocked: Support can read but neither propose nor approve; Marketing has no access to the section', async ({
    browser,
  }, testInfo) => {
    testInfo.setTimeout(240_000);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const page = await ctx.newPage();
    try {
      await adminSignIn(page, admin('r.duarte'));
      await page.goto(`/admin/games/config?game=${SLUG}`);
      await expect(
        page.getByRole('heading', { name: 'Pool Dice configuration', level: 1 }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Propose change' })).toBeDisabled();
      await page.goto('/admin/games/status');
      await expect(page.getByRole('heading', { name: 'Game status', level: 1 })).toBeVisible();
      // the page-level request button is there but disabled; no card offers an enabled pause / resume
      const requestButtons = page.getByRole('button', { name: /^Request (a status change|pause|resume)/ });
      await expect(requestButtons.first()).toBeDisabled();
      expect(
        await requestButtons.evaluateAll(
          (els) => els.filter((e) => !(e as HTMLButtonElement).disabled).length,
        ),
      ).toBe(0);
      await page.goto('/admin/games/history');
      await expect(page.getByText(/bets match/)).toBeVisible();
    } finally {
      await ctx.close();
    }

    const ctxM = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const m = await ctxM.newPage();
    try {
      await adminSignIn(m, admin('l.moreau'));
      await m.goto('/admin/games');
      await expect(m.getByText(/can.t open this page/i)).toBeVisible();
      await expect(m.getByRole('row', { name: /Pool Dice/ })).toHaveCount(0);
      await expect(m.getByRole('button', { name: 'Try again' })).toHaveCount(0); // retrying a 403 cannot help
    } finally {
      await ctxM.close();
    }
  });
});
