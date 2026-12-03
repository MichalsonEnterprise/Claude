/**
 * fx24 (wave-4 re-verification, runner#4): the API e2e suite runs its files in a FIXED order (by path), whatever the results cache of
 * node_modules/.vite says. The default sequencer (`BaseSequencer`) puts never-seen files first, then the files that failed last time, then
 * the slowest: a different order on every machine and a failed file jumped to the front of the next run.
 */
import fs from 'node:fs';
import path from 'node:path';

import { BaseSequencer } from 'vitest/node';
import { describe, expect, it } from 'vitest';

import { E2ePathSequencer, compareE2ePaths, e2eSortKey } from '../../test/e2e-sequencer.mjs';

const ROOT = '/work/apps/api';
const spec = (rel: string) => ({
  moduleId: `${ROOT}/${rel}`,
  project: { name: '', config: { sequence: { groupOrder: 0 }, isolate: true } },
});
const FILES = [
  'test/zz-last.e2e-spec.ts',
  'test/games.e2e-spec.ts',
  'test/Admin.e2e-spec.ts',
  'test/community.e2e-spec.ts',
  'test/fx19-admin-api.e2e-spec.ts',
  'test/account.e2e-spec.ts',
  'test/games-crash-history.e2e-spec.ts',
];
/** A results cache that would reorder the default sequencer: the crash file FAILED last time, others have durations. */
const poisoned = (failedKey: string) => ({
  getFileTestResults: (key: string) => ({ failed: key.endsWith(failedKey), duration: key.length * 100 }),
  getFileStats: () => ({ size: 1 }),
});
const ctxOf = (cache: unknown) => ({ config: { root: ROOT }, cache }) as never;

describe('E2ePathSequencer', () => {
  it('sorts by path, independent of the input order and of the results cache', async () => {
    const expected = [...FILES].sort(compareE2ePaths).map((r) => `${ROOT}/${r}`);
    for (const failed of ['games-crash-history.e2e-spec.ts', 'zz-last.e2e-spec.ts', 'nothing.ts']) {
      const seq = new E2ePathSequencer(ctxOf(poisoned(failed)));
      for (const input of [FILES, [...FILES].reverse(), [...FILES.slice(3), ...FILES.slice(0, 3)]]) {
        const out = await seq.sort(input.map(spec) as never);
        expect(out.map((s) => s.moduleId)).toEqual(expected);
      }
    }
  });

  it('red: the default sequencer is NOT stable under the same cache (a failed file moves to the front, order follows the cache)', async () => {
    const expected = [...FILES].sort(compareE2ePaths).map((r) => `${ROOT}/${r}`);
    const base = new BaseSequencer(ctxOf(poisoned('games-crash-history.e2e-spec.ts')));
    const out = await base.sort(FILES.map(spec) as never);
    expect(out.map((s) => s.moduleId)).not.toEqual(expected);
    expect(out[0]!.moduleId).toBe(`${ROOT}/test/games-crash-history.e2e-spec.ts`); // failed first
  });

  it('is case-sensitive code-unit order (no locale): the same on every machine', () => {
    expect(compareE2ePaths('test/Admin.ts', 'test/account.ts')).toBe(-1); // "A" (65) < "a" (97)
    expect(compareE2ePaths('test/a.ts', 'test/a.ts')).toBe(0);
    expect(compareE2ePaths('test/games.e2e-spec.ts', 'test/games-crash-history.e2e-spec.ts')).toBe(1); // "." (46) > "-" (45)
    expect(e2eSortKey('/r', '/r/test/x.ts')).toBe('test/x.ts');
  });
});

describe('configs', () => {
  const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '../..', f), 'utf8');

  it('only the e2e config names the sequencer; the unit config is untouched', () => {
    expect(read('vitest.e2e.config.mts')).toContain('sequencer: E2ePathSequencer');
    expect(read('vitest.config.mts')).not.toMatch(/sequence/i);
  });

  it('the e2e files are the ones the sequencer sorts (include pattern unchanged)', () => {
    expect(read('vitest.e2e.config.mts')).toContain("include: ['test/**/*.e2e-spec.ts']");
    expect(read('vitest.e2e.config.mts')).toContain('fileParallelism: false');
  });
});
