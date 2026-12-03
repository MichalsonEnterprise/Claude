/**
 * fx24 (wave-4 re-verification, runner#2): the e2e run must not depend on what the caller's shell exports. `test/setup-env.ts` ASSIGNS
 * `CRASH_LOOP_ENABLED='false'` (it is not defaulted with `??`), so a `CRASH_LOOP_ENABLED=true` in the shell of a QA / game instance can
 * no longer start the Orbit Rush loop next to specs that pin the game clock. (The runtime effect is shown by running the e2e config
 * with the variable exported: docs/API.md, "Test infrastructure".)
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const setupEnv = fs.readFileSync(path.resolve(__dirname, '../../test/setup-env.ts'), 'utf8');
const assigned = setupEnv.slice(setupEnv.indexOf('Object.assign(process.env, {'), setupEnv.indexOf('loadEnvFiles();'));

describe('test/setup-env.ts pins the crash loop off', () => {
  it('assigns CRASH_LOOP_ENABLED to the literal string "false" inside the Object.assign block', () => {
    expect(assigned.length).toBeGreaterThan(100);
    expect(assigned).toMatch(/^\s*CRASH_LOOP_ENABLED: 'false',$/m);
  });

  it('does not read the variable from the environment anywhere in the file (no `?? shell value` default)', () => {
    expect(setupEnv).not.toMatch(/process\.env\.CRASH_LOOP_ENABLED/);
    expect(setupEnv).not.toMatch(/process\.env\[['"]CRASH_LOOP_ENABLED['"]\]/);
  });

  it('the jobs switch the loop falls back to stays off as well', () => {
    expect(assigned).toMatch(/^\s*JOBS_ENABLED: 'false',$/m);
  });
});
