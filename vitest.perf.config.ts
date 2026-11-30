import { defineConfig } from 'vitest/config';

/** `npm run test:perf`: timing tests, kept out of `npm test` because a busy CI machine makes them flaky. */
export default defineConfig({
  test: {
    include: ['test/perf/**/*.perf.ts'],
    testTimeout: 120_000,
    // One at a time: tests that run side by side slow each other down.
    fileParallelism: false,
    // The memory test calls gc() to count only what a loaded program still holds.
    pool: 'forks',
    execArgv: ['--expose-gc'],
  },
});
