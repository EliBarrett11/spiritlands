import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/spiritlands/',
  build: {
    target: 'es2022',
    assetsDir: 'bundle',
    chunkSizeWarningLimit: 1200,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // The 20 rivalry seeds keep every core busy, so ordinary sim tests can
    // run a few times slower than alone (the deploy runner hit 5.8 s on a
    // 2000-tick replay). Speed itself is checked by the perf tests' own limits.
    testTimeout: 30_000,
  },
});
