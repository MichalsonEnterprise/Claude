import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

import { E2ePathSequencer } from './test/e2e-sequencer.mjs';

/**
 * E2E tests: the full Nest app over HTTP (supertest) against the `globalpool_test` database (migrations re-applied
 * from scratch by the global setup) and local Redis (separate BullMQ prefix).
 */
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/**/*.e2e-spec.ts'],
    environment: 'node',
    globalSetup: ['test/global-setup.ts'],
    setupFiles: ['test/setup-env.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    // fx24 (re-verification runner#4): a FIXED file order (by path) that does not depend on the results cache of node_modules/.vite
    sequence: { concurrent: false, sequencer: E2ePathSequencer },
  },
});
