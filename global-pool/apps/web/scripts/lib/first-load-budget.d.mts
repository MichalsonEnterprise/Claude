/** Types of first-load-budget.mjs (plain node, imported by scripts/check-first-load.mjs and test/fx26-first-load-budget.test.ts). */
export type BudgetGroup = 'shared' | 'admin' | 'games' | 'designSystem' | 'player';
export const BUDGET_KB: Readonly<Record<BudgetGroup, number>>;
export function sizeToKb(text: string): number;
export interface BuildRoute {
  route: string;
  sizeKb: number;
  firstLoadKb: number;
}
export interface BuildTable {
  routes: BuildRoute[];
  shared: number | null;
}
export function parseBuildTable(log: string): BuildTable;
export function groupOf(route: string): Exclude<BudgetGroup, 'shared'>;
export function checkBudget(
  table: BuildTable,
  budget?: Readonly<Record<BudgetGroup, number>>,
): { problems: string[]; maxima: Partial<Record<Exclude<BudgetGroup, 'shared'>, { route: string; firstLoadKb: number }>> };
