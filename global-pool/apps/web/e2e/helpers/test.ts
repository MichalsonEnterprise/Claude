/**
 * THE `test` every e2e spec uses (fx22, runner#1): Playwright's `test` plus one option, `firstVisit`.
 *
 * By default every browser context a spec opens — the `page` / `context` fixtures AND `browser.newContext()` — starts as a
 * returning visitor (helpers/browser-state.ts): the cookie banner answered ("Reject non-essential") and the 18+ gate
 * confirmed, so a spec that clicks a game's sticky action at 390 is never under the banner. A spec (or a describe block) that
 * TESTS the banner or the age gate opts out explicitly:
 *
 *   test.use({ firstVisit: true });          // a visitor with nothing stored
 *
 * `test.use({ storageState })` still wins over both (a spec with its own state). The unit test
 * test/fx22-e2e-helpers.test.ts fails when a spec imports `test` from '@playwright/test' instead of this module, unless it is
 * on the short list of specs whose authors own their browser state themselves.
 */
import { test as base } from '@playwright/test';

import { FIRST_VISIT, returningVisitor, type BrowserState } from './browser-state';

export const test = base.extend<{ firstVisit: boolean }>({
  firstVisit: [false, { option: true }],
  // Overrides the built-in `storageState` option: it reaches `context` AND `browser.newContext()` (Playwright feeds the combined
  // context options to both). A spec's own `test.use({ storageState })` still wins over this default.
  storageState: async ({ firstVisit, baseURL }, provide) => {
    const state: BrowserState = firstVisit ? FIRST_VISIT : returningVisitor(baseURL);
    await provide(state);
  },
});

export { expect } from '@playwright/test';
