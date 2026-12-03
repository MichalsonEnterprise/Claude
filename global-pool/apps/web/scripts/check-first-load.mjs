#!/usr/bin/env node
/**
 * Fails (exit 1) when a route's First Load JS is over the budget of its group (scripts/lib/first-load-budget.mjs).
 *   node apps/web/scripts/check-first-load.mjs <file with the output of `next build`>
 */
import { readFileSync } from 'node:fs';

import { BUDGET_KB, checkBudget, parseBuildTable } from './lib/first-load-budget.mjs';

const file = process.argv[2];
if (!file) {
  console.error('usage: node scripts/check-first-load.mjs <next build log>');
  process.exit(2);
}
const table = parseBuildTable(readFileSync(file, 'utf8'));
const { problems, maxima } = checkBudget(table);
console.info(`${table.routes.length} routes; shared by all ${table.shared ?? '?'} kB`);
for (const [group, m] of Object.entries(maxima)) console.info(`  ${group.padEnd(13)} largest ${String(m.firstLoadKb).padStart(6)} kB (budget ${BUDGET_KB[group]})  ${m.route}`);
if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.info('first-load budget: ok');
