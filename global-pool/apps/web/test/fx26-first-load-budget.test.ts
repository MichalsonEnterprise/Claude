/**
 * fx26 (re-verify runner#5 / webSkeptic#10) — the first-load budget of scripts/lib/first-load-budget.mjs.
 * The table parser, the grouping and the check are pure; the fixture is a cut of the real `next build` output before and after the
 * admin marketing scanner was kept out of the player graph (the numbers are the measured ones: / 447 -> 425, /games/[slug] 495 -> 472).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUDGET_KB, checkBudget, groupOf, parseBuildTable, sizeToKb } from '../scripts/lib/first-load-budget.mjs';

const AFTER = `
Route (app)                                      Size  First Load JS
┌ ƒ /                                           321 B         425 kB
├ ○ /_not-found                                 188 B         106 kB
├ ○ /admin/marketing/announcements            12.1 kB         363 kB
├ ○ /design-system                            28.0 kB         413 kB
├ ƒ /games/[slug]                             21.5 kB         472 kB
└ ○ /onboarding                               8.14 kB         437 kB
+ First Load JS shared by all                  106 kB
  ├ chunks/04f5e18e-782f8975afe5ee29.js       54.2 kB
`;
const BEFORE = AFTER.replace('425 kB', '447 kB').replace('472 kB', '495 kB').replace('413 kB', '434 kB').replace('437 kB', '458 kB');

describe('first-load budget', () => {
  it('reads sizes in B, kB and MB', () => {
    expect(sizeToKb('188 B')).toBeCloseTo(0.188);
    expect(sizeToKb('61.3 kB')).toBe(61.3);
    expect(sizeToKb('1.2 MB')).toBe(1200);
    expect(sizeToKb('lots')).toBeNaN();
  });

  it('parses every route row and the shared line (and not the chunk detail lines)', () => {
    const t = parseBuildTable(AFTER);
    expect(t.routes.map((r) => r.route)).toEqual(['/', '/_not-found', '/admin/marketing/announcements', '/design-system', '/games/[slug]', '/onboarding']);
    expect(t.routes.find((r) => r.route === '/games/[slug]')?.firstLoadKb).toBe(472);
    expect(t.shared).toBe(106);
  });

  it('groups routes by their prefix, without catching look-alike names', () => {
    expect(groupOf('/admin')).toBe('admin');
    expect(groupOf('/admin/users/[id]/kyc')).toBe('admin');
    expect(groupOf('/administrators')).toBe('player');
    expect(groupOf('/games')).toBe('games');
    expect(groupOf('/games/orbit-rush/rounds')).toBe('games');
    expect(groupOf('/gamesome')).toBe('player');
    expect(groupOf('/design-system/shell')).toBe('designSystem');
    expect(groupOf('/')).toBe('player');
    expect(groupOf('/account/kyc')).toBe('player');
  });

  it('passes the build after the fix and names every route of the build before it', () => {
    expect(checkBudget(parseBuildTable(AFTER)).problems).toEqual([]);
    const before = checkBudget(parseBuildTable(BEFORE)).problems;
    expect(before).toEqual(
      expect.arrayContaining([
        expect.stringContaining('/: First Load JS 447 kB is over the player budget of 445 kB'),
        expect.stringContaining('/games/[slug]: First Load JS 495 kB is over the games budget of 480 kB'),
        expect.stringContaining('/design-system: First Load JS 434 kB is over the designSystem budget of 425 kB'),
        expect.stringContaining('/onboarding: First Load JS 458 kB is over the player budget of 445 kB'),
      ]),
    );
  });

  it('reports the largest route of each group', () => {
    const { maxima } = checkBudget(parseBuildTable(AFTER));
    expect(maxima.games).toEqual({ route: '/games/[slug]', firstLoadKb: 472 });
    expect(maxima.player).toEqual({ route: '/onboarding', firstLoadKb: 437 });
    expect(maxima.admin?.firstLoadKb).toBe(363);
  });

  it('fails a shared chunk over its budget, a missing shared line and a log that is not a build', () => {
    expect(checkBudget({ routes: [{ route: '/', sizeKb: 1, firstLoadKb: 100 }], shared: BUDGET_KB.shared + 1 }).problems[0]).toMatch(/shared by all/);
    expect(checkBudget({ routes: [{ route: '/', sizeKb: 1, firstLoadKb: 100 }], shared: null }).problems[0]).toMatch(/no "First Load JS shared by all"/);
    expect(checkBudget(parseBuildTable('compiled successfully')).problems[0]).toMatch(/not the output of `next build`/);
  });

  it('keeps head-room small: a budget more than 4 % above what was measured would let a regression through', () => {
    const measured = { shared: 106, admin: 363, games: 472, designSystem: 413, player: 437 };
    for (const [group, kb] of Object.entries(measured)) {
      expect(BUDGET_KB[group as keyof typeof BUDGET_KB], group).toBeGreaterThanOrEqual(kb);
      expect(BUDGET_KB[group as keyof typeof BUDGET_KB], group).toBeLessThanOrEqual(Math.ceil(kb * 1.04));
    }
  });

  it('the CLI is wired to the same module and exits 1 on a problem', () => {
    const cli = readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'check-first-load.mjs'), 'utf8');
    expect(cli).toContain("from './lib/first-load-budget.mjs'");
    expect(cli).toMatch(/problems\.length > 0[\s\S]*process\.exit\(1\)/);
  });
});
