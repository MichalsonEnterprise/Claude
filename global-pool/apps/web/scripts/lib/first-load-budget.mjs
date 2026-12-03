/**
 * First-load JS budget of the web app (fx26, re-verify runner#5 / webSkeptic#10).
 *
 * `next build` prints one row per route with its "First Load JS" (kB, 1 kB = 1000 B). The numbers below are the build of
 * 3 Dec 2026 AFTER the admin marketing public-text scanner (126.9 kB raw, 37 kB gzip, a chunk of multilingual word lists) was
 * kept out of the player graph — the largest route of each group plus roughly 1.5 – 2 % of head-room. A change that adds more than that to a
 * group fails the check: a regression gets a name BEFORE it reaches the +4 – 8 kB per route that nobody could attribute in wave 4.
 *
 *   pnpm --filter @gp/web build | tee build.log
 *   node apps/web/scripts/check-first-load.mjs build.log
 *
 * Pure (no fs, no process) so test/fx26-first-load-budget.test.ts can run it on a fixture; the CLI is check-first-load.mjs.
 */

/** Largest allowed First Load JS in kB, per group of routes. Raise one only with the measurement that justifies it (docs/WEB_COMPONENTS.md). */
export const BUDGET_KB = Object.freeze({
  /** "First Load JS shared by all" (framework + the app shell chunk). Measured 106. */
  shared: 110,
  /** /admin/** (the admin console imports the scanner on purpose: it is the one place that validates marketing copy). Largest measured 363. */
  admin: 370,
  /** /games/** (the game kit, the fair engine and the stateful games). Largest measured 472. */
  games: 480,
  /** /design-system/** (the catalogue; the heavy sections are lazy). Largest measured 413. */
  designSystem: 425,
  /** Every other route: the player app, the public pages, auth. Largest measured 437. */
  player: 445,
});

const UNIT_KB = { B: 0.001, kB: 1, MB: 1000 };

/** A size as `next build` prints it ("188 B", "61.3 kB") in kB, or NaN. */
export function sizeToKb(text) {
  const m = /^\s*([\d.]+)\s*(B|kB|MB)\s*$/.exec(text);
  return m ? Number(m[1]) * UNIT_KB[m[2]] : Number.NaN;
}

/** Reads the route table of a `next build` log. */
export function parseBuildTable(log) {
  const routes = [];
  let shared = null;
  for (const line of log.split('\n')) {
    const row = /^[┌├└]\s+[○ƒ●◐]\s+(\S+)\s+([\d.]+\s*(?:B|kB|MB))\s+([\d.]+\s*(?:B|kB|MB))\s*$/.exec(line);
    if (row) {
      routes.push({ route: row[1], sizeKb: sizeToKb(row[2]), firstLoadKb: sizeToKb(row[3]) });
      continue;
    }
    const sh = /^\+ First Load JS shared by all\s+([\d.]+\s*(?:B|kB|MB))\s*$/.exec(line);
    if (sh) shared = sizeToKb(sh[1]);
  }
  return { routes, shared };
}

/** Which budget a route belongs to. */
export function groupOf(route) {
  if (route === '/admin' || route.startsWith('/admin/')) return 'admin';
  if (route === '/games' || route.startsWith('/games/')) return 'games';
  if (route === '/design-system' || route.startsWith('/design-system/')) return 'designSystem';
  return 'player';
}

/**
 * Checks a parsed table. `problems` is empty when every group is within its budget; `maxima` lists the largest route of each group
 * (what to write down when a budget is raised on purpose). A table with no routes is a problem too: a log that was not a build.
 */
export function checkBudget(table, budget = BUDGET_KB) {
  const problems = [];
  const maxima = {};
  if (table.routes.length === 0) problems.push('no route rows found: the input is not the output of `next build`');
  for (const r of table.routes) {
    const group = groupOf(r.route);
    if (!(group in maxima) || r.firstLoadKb > maxima[group].firstLoadKb) maxima[group] = { route: r.route, firstLoadKb: r.firstLoadKb };
    if (!(r.firstLoadKb <= budget[group]))
      problems.push(`${r.route}: First Load JS ${r.firstLoadKb} kB is over the ${group} budget of ${budget[group]} kB`);
  }
  if (table.shared === null) problems.push('no "First Load JS shared by all" line found');
  else if (!(table.shared <= budget.shared)) problems.push(`shared by all: ${table.shared} kB is over the budget of ${budget.shared} kB`);
  return { problems, maxima };
}
