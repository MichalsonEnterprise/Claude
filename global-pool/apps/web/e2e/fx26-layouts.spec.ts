/**
 * fx26 (re-verify runner#8) — three 390 px layouts, measured at 390 and 768 (+ a screenshot of each):
 *  - the tournament leaderboard (/promotions/tournament): at 390 the table was 370 px wide inside a 356 px card, the Prize column was cut by
 *    14 px and reachable only by a sideways scroll with no pinned key column. Now the player name is capped, the cells are tighter and,
 *    should a long number still push the table wider, the rank column is pinned and the scroll cue shows (pinFirstColumn="mobile");
 *  - the High Card "This run" strip: it always opened at its END, so a short run showed its first item cut mid-word ("e of diamonds").
 *    Now a run that fits stays at scrollLeft 0 (88 px wide items that wrap), a longer one opens on the newest cards with a fade at the
 *    cut edge and becomes a named, focusable scroller;
 *  - the admin audit table: below 768 an entry stacks (time + toggle, then actor, action, target one per line) instead of cutting the
 *    actor and the action to about eight characters in a five-column row.
 * The High Card run is played with a throw-away DEMO player (a free "skip" per card); the audit needs the DEMO admin of the database
 * under test (E2E_DATABASE_URL + E2E_ADMINS_FILE, as the other admin specs).
 *
 *   E2E_BASE_URL=http://localhost:3426 E2E_API_URL=http://localhost:4426 \
 *   E2E_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/globalpool_f26 E2E_ADMINS_FILE=/tmp/gp-fx26/creds/demo-admins.json \
 *     pnpm --filter @gp/web exec playwright test e2e/fx26-layouts.spec.ts
 * Screenshots: FX26_SHOTS (default test-results/visual/fx26).
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { type APIRequestContext, type Page } from '@playwright/test';

import { expect, test } from './helpers/test';
import { API, BASE, admin, adminSignIn, createPlayer } from './integration/_journey';

const SHOTS = process.env.FX26_SHOTS ?? path.join(import.meta.dirname, '..', 'test-results', 'visual', 'fx26');
mkdirSync(SHOTS, { recursive: true });

const WIDTHS = [
  [390, 844],
  [768, 1024],
] as const;

const noPageOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * The tournament leaderboard has rows only once somebody has a SETTLED Orbit Rush bet in the week, and a freshly seeded database has none
 * (the earlier run of this spec only passed because other specs had played that game on the same database). So the spec plays one round
 * itself, with a throw-away DEMO player in its OWN browser context (the page under test stays a guest): a default-stake bet with a 1.01 auto
 * cash-out through the real play screen, then wait for the standings. Needs the API's crash loop (CRASH_LOOP_ENABLED=true): without it the
 * message says so (a failure, not a skip).
 */
async function ensureStandings(page: Page, request: APIRequestContext) {
  const rows = async () => ((await (await request.get(`${API}/promotions/tournament`)).json()) as { leaderboard: unknown[] }).leaderboard.length;
  if ((await rows()) > 0) return;
  const ctx = await page.context().browser()!.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  try {
    const player = await ctx.newPage();
    await signedInPlayer(player, request);
    await player.goto('/games/orbit-rush');
    const game = player.getByTestId('crash-game');
    await expect(game, 'Orbit Rush has no live round: start the API with CRASH_LOOP_ENABLED=true').toHaveAttribute('data-link', 'live', { timeout: 60_000 });
    let placed = false;
    for (let attempt = 0; attempt < 8 && !placed; attempt += 1) {
      await expect(game).toHaveAttribute('data-phase', 'betting', { timeout: 90_000 });
      const st = (await (await request.get(`${API}/games/orbit-rush/state`)).json()) as { round: { status: string; startedAt: string }; serverTime: string };
      if (st.round.status !== 'betting' || Date.parse(st.round.startedAt) - Date.parse(st.serverTime) < 4_000) {
        await expect(game).not.toHaveAttribute('data-phase', 'betting', { timeout: 30_000 });
        continue;
      }
      await player.getByTestId('target-input').fill('1.01');
      await player.getByTestId('target-input').blur();
      await player.getByTestId('crash-cta').filter({ visible: true }).click();
      await expect(player.getByTestId('my-live-bet')).toBeVisible({ timeout: 15_000 });
      placed = true;
    }
    expect(placed, 'a betting window with at least 4 s left').toBe(true);
    await expect.poll(rows, { message: 'the settled round puts the player on the tournament standings', timeout: 120_000, intervals: [2_000] }).toBeGreaterThan(0);
  } finally {
    await ctx.close();
  }
}

test.describe('tournament leaderboard', () => {
  test.describe.configure({ timeout: 360_000 });
  for (const [width, height] of WIDTHS) {
    test(`${width}: every column of the leaderboard is reachable, the key column is pinned, and the page does not scroll sideways`, async ({ page, request }) => {
      await ensureStandings(page, request);
      await page.setViewportSize({ width, height });
      await page.goto('/promotions/tournament');
      const wrap = page.locator('[data-slot="table-container"]', { has: page.getByRole('columnheader', { name: 'Prize' }) }).first();
      await expect(wrap, 'the leaderboard table').toBeVisible({ timeout: 30_000 });
      await expect(wrap.locator('tbody tr').first()).toBeVisible();
      const m = await wrap.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const prize = [...el.querySelectorAll('th')].find((th) => /prize/i.test(th.textContent ?? ''))!.getBoundingClientRect();
        const firstBody = el.querySelector<HTMLElement>('tbody tr > :first-child')!;
        const firstHead = el.querySelector<HTMLElement>('thead tr > :first-child')!;
        const rows = [...el.querySelectorAll('tbody tr')].map((tr) => (tr as HTMLElement).getBoundingClientRect().height);
        return {
          clientWidth: el.clientWidth,
          scrollWidth: el.scrollWidth,
          prizeRight: Math.round(prize.right * 10) / 10,
          cardRight: Math.round(box.right * 10) / 10,
          bodyPos: getComputedStyle(firstBody).position,
          headPos: getComputedStyle(firstHead).position,
          name: el.getAttribute('aria-label') ?? '',
          rowMin: Math.min(...rows),
          rowMax: Math.max(...rows),
        };
      });
      console.info(`tournament ${width}: client ${m.clientWidth}, scroll ${m.scrollWidth}, Prize header right ${m.prizeRight} (card edge ${m.cardRight}), first cell ${m.bodyPos}/${m.headPos}, rows ${m.rowMin}-${m.rowMax} px`);
      // every column fits (or, when it cannot, the key column is pinned and the cue is announced)
      const fits = m.scrollWidth <= m.clientWidth + 1;
      if (fits) expect(m.prizeRight, 'the Prize header ends inside the card').toBeLessThanOrEqual(m.cardRight + 0.5);
      else expect(m.name).toContain('scrolls sideways');
      // the key column is pinned below 1280 from the narrowest phone up
      expect(m.bodyPos).toBe('sticky');
      expect(m.headPos).toBe('sticky');
      expect(await noPageOverflow(page), 'no sideways scroll of the page').toBeLessThanOrEqual(0);
      await wrap.scrollIntoViewIfNeeded();
      await wrap.screenshot({ path: path.join(SHOTS, `tournament-leaderboard-${width}.png`) });
    });
  }
});

/** a throw-away DEMO player, signed in the way the other game specs do it */
async function signedInPlayer(page: Page, request: Parameters<typeof createPlayer>[0]) {
  const player = await createPlayer(request, 'fx26');
  const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
  await page.context().addCookies([{ name: 'privy-token', value: player.token, domain: base.hostname, path: '/' }]);
  await page.addInitScript((did) => {
    window.localStorage.setItem('gp.devMockSession', JSON.stringify({ did, email: null, wallet: null }));
  }, player.did);
  await page.route('**/auth/new-device-alerts', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  return player;
}

test.describe('High Card "This run" strip', () => {
  test.describe.configure({ timeout: 240_000 });
  for (const [width, height] of WIDTHS) {
    test(`${width}: a short run starts at its first card (nothing cut), a long run opens on the newest cards with a named scroller`, async ({ page, request }) => {
      await signedInPlayer(page, request);
      await page.setViewportSize({ width, height });
      await page.goto('/games/high-card');
      const cta = page.locator('[data-testid="hilo-cta"]:visible').first();
      await expect(cta).toContainText('Start run', { timeout: 30_000 });
      await cta.click();
      await expect(cta).toHaveAttribute('data-mode', 'cashout', { timeout: 30_000 });
      const list = page.getByTestId('hilo-run-list');
      const items = list.locator('li[data-tone]');
      await expect(items).toHaveCount(1);

      const skip = async (n: number) => {
        for (let i = 0; i < n; i += 1) {
          const before = await items.count();
          await page.keyboard.press('s');
          await expect(items).toHaveCount(before + 1, { timeout: 20_000 });
        }
      };
      const measure = () =>
        list.evaluate((ol) => {
          const box = ol.getBoundingClientRect();
          const lis = [...ol.querySelectorAll<HTMLElement>('li[data-tone]')];
          const first = lis[0]!.getBoundingClientRect();
          const last = lis[lis.length - 1]!.getBoundingClientRect();
          // a text element is "cut" when its box is wider than the strip shows (the strip clips it)
          const cut = (r: DOMRect) => r.left < box.left - 0.5 || r.right > box.right + 0.5;
          return {
            clientWidth: ol.clientWidth,
            scrollWidth: ol.scrollWidth,
            scrollLeft: Math.round(ol.scrollLeft),
            overflow: ol.hasAttribute('data-overflow'),
            tabindex: ol.getAttribute('tabindex'),
            label: ol.getAttribute('aria-label') ?? '',
            firstCut: cut(first),
            lastCut: cut(last),
            itemWidth: Math.round(first.width),
          };
        });

      // 1. a short run: start card + one skip + the "?" placeholder
      await skip(1);
      const shortRun = await measure();
      console.info(`high-card ${width} short run: ${JSON.stringify(shortRun)}`);
      expect(shortRun.scrollWidth, 'a short run fits the strip').toBeLessThanOrEqual(shortRun.clientWidth + 1);
      expect(shortRun.scrollLeft).toBe(0);
      expect(shortRun.firstCut, 'the first card is fully inside the strip').toBe(false);
      expect(shortRun.overflow).toBe(false);
      expect(shortRun.tabindex).toBeNull();
      expect(shortRun.label).not.toContain('scrolls sideways');
      await page.getByTestId('hilo-run-strip').screenshot({ path: path.join(SHOTS, `highcard-run-short-${width}.png`) });

      // 2. a long run: it overflows at 390 (88 px items); at 768 the items are rows, so a few more cards are needed
      await skip(width < 768 ? 3 : 7);
      const longRun = await measure();
      console.info(`high-card ${width} long run: ${JSON.stringify(longRun)}`);
      expect(longRun.scrollWidth, 'a long run overflows the strip').toBeGreaterThan(longRun.clientWidth + 1);
      expect(longRun.overflow).toBe(true);
      expect(longRun.tabindex).toBe('0');
      expect(longRun.label).toContain('scrolls sideways');
      expect(longRun.scrollLeft, 'it opens on the newest cards').toBeGreaterThan(0);
      expect(longRun.lastCut, 'the newest card is fully inside').toBe(false);
      await expect(page.getByTestId('hilo-fade-start')).toHaveAttribute('data-on', 'true');
      await expect(page.getByTestId('hilo-fade-end')).not.toHaveAttribute('data-on', 'true');
      await page.getByTestId('hilo-run-strip').screenshot({ path: path.join(SHOTS, `highcard-run-long-${width}.png`) });

      // 3. it is a keyboard stop: Tab reaches it, and the arrow keys scroll it back towards the first card
      await list.focus();
      await expect(list).toBeFocused();
      const before = (await measure()).scrollLeft;
      // (Home / End scroll the block axis in a browser; a horizontal scroller answers the arrow keys)
      for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowLeft');
      await expect.poll(async () => (await measure()).scrollLeft, { message: 'ArrowLeft scrolls the focused strip back towards its first card' }).toBeLessThan(before);
      const outline = await list.evaluate((el) => getComputedStyle(el).outlineWidth);
      expect(outline, 'a focus ring on the focused scroller').not.toBe('0px');
      expect(await noPageOverflow(page)).toBeLessThanOrEqual(0);
    });
  }
});

test.describe('admin audit table', () => {
  test.describe.configure({ timeout: 240_000 });
  for (const [width, height] of WIDTHS) {
    test(`${width}: the actor and the action are readable without expanding the row, nothing overflows`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await adminSignIn(page, admin('s.iyer'));
      await page.goto('/admin/audit');
      const rows = page.getByTestId('audit-entry-row');
      await expect(rows.first()).toBeVisible({ timeout: 30_000 });
      const m = await rows.evaluateAll((els) =>
        els.slice(0, 12).map((row) => {
          const spans = [...row.children] as HTMLElement[];
          const box = row.getBoundingClientRect();
          // children: time, actor, action, target, (laptop-only cells), toggle
          const actor = spans[1]!.firstElementChild as HTMLElement;
          const action = spans[2]!.firstElementChild as HTMLElement;
          const toggle = row.querySelector<HTMLElement>('button[aria-expanded]')!;
          const hit = getComputedStyle(toggle, '::after');
          const cut = (el: HTMLElement) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === 'ellipsis';
          // pixel lengths from computed style ("20px"): a layout measurement, not money
          const px = (v: string) => Number(v.replace(/px$/, ''));
          return {
            action: action.textContent ?? '',
            actionW: Math.round(action.getBoundingClientRect().width),
            actionCut: cut(action),
            actorCut: cut(actor),
            actorLines: Math.round(actor.getBoundingClientRect().height / px(getComputedStyle(actor).lineHeight)),
            rowOverflow: row.scrollWidth - row.clientWidth,
            inside: [action, actor].every((e) => e.getBoundingClientRect().right <= box.right + 0.5),
            hitW: Math.round(px(hit.width) || 0),
            hitH: Math.round(px(hit.height) || 0),
            toggleW: Math.round(toggle.getBoundingClientRect().width),
          };
        }),
      );
      console.info(`audit ${width}: ${m.length} rows; action widths ${[...new Set(m.map((r) => r.actionW))].join('/')} px; ellipsis on action: ${m.filter((r) => r.actionCut).length}, on actor: ${m.filter((r) => r.actorCut).length}`);
      expect(m.length).toBeGreaterThan(0);
      for (const r of m) {
        expect(r.rowOverflow, `row of ${r.action} overflows`).toBeLessThanOrEqual(0);
        expect(r.inside, `${r.action} stays inside its row`).toBe(true);
        expect(r.hitW, 'the toggle has a 44 px hit area below 1024').toBeGreaterThanOrEqual(44);
        expect(r.hitH).toBeGreaterThanOrEqual(44);
        if (width < 768) {
          expect(r.actionCut, `${r.action} is not cut to an ellipsis at ${width}`).toBe(false);
          expect(r.actorCut).toBe(false);
          expect(r.actionW, 'the action has (almost) the whole row').toBeGreaterThanOrEqual(250);
        } else {
          expect(r.actionW, `${r.action} has room for a readable action at ${width}`).toBeGreaterThanOrEqual(120);
        }
      }
      expect(await noPageOverflow(page)).toBeLessThanOrEqual(0);
      await page.getByTestId('admin-audit').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SHOTS, `admin-audit-${width}.png`) });
      await rows.first().locator('button[aria-expanded]').click({ force: true });
      await expect(rows.first().locator('button[aria-expanded="true"]')).toBeVisible();
    });
  }
});
