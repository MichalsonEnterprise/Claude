/**
 * Fixed file order of the API e2e suite (fx24, wave-4 re-verification, runner#4).
 *
 * Vitest's default sequencer orders files from a results cache shared by every run of the checkout (`node_modules/.vite/vitest/<hash>/
 * results.json`): never-seen files first, then the files that failed last time, then the slowest first. The order therefore differed
 * between runs and between agents, and a file that had just failed moved to the front of the next run and passed there, so an
 * order-dependent flake hid itself (the Orbit Rush history spec read rounds other files had left behind).
 *
 * This sequencer sorts by file path, case-sensitive code-unit order (no locale), and ignores the cache entirely: the same files give the
 * same order on every machine and every run. Used ONLY by `vitest.e2e.config.mts`; the unit config keeps the default sequencer.
 */
import { relative } from 'node:path';

import { BaseSequencer, type TestSpecification } from 'vitest/node';

/** Path relative to the project root with `/` separators. */
export function e2eSortKey(root: string, moduleId: string): string {
  return relative(root, moduleId).split('\\').join('/');
}

/** Code-unit comparison: the same on every locale and ICU build. */
export function compareE2ePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export class E2ePathSequencer extends BaseSequencer {
  override sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const root = this.ctx.config.root;
    return Promise.resolve(
      [...files].sort((a, b) => compareE2ePaths(e2eSortKey(root, a.moduleId), e2eSortKey(root, b.moduleId))),
    );
  }
}
