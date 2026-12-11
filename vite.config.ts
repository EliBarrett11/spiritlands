import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/spiritlands/',
  // Agent worktrees live under .claude/; their edits must not reload this dev server.
  server: { watch: { ignored: ['**/.claude/**'] } },
  build: {
    target: 'es2022',
    assetsDir: 'bundle',
    chunkSizeWarningLimit: 1200,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // The 20-seed AI sweep runs with `npm run test:full` (vitest.full.config.ts) and nightly.
    exclude: ['tests/full/**', '**/node_modules/**'],
    environment: 'node',
    // The 20 rivalry seeds keep every core busy, so ordinary sim tests can
    // run a few times slower than alone (the deploy runner hit 5.8 s on a
    // 2000-tick replay). Speed itself is checked by the perf tests' own limits.
    testTimeout: 30_000,
    // Stage 10: one worker per core (vitest leaves one idle by default); the sim tests are all CPU.
    maxWorkers: availableParallelism(),
  },
});
