import { execSync } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

/** Stage 13: the build id (src/net/build.ts): VITE_BUILD_ID if set, else the git commit's short sha, else 'dev'. */
function buildId(): string {
  if (process.env.VITE_BUILD_ID) return process.env.VITE_BUILD_ID;
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev';
  } catch {
    return 'dev';
  }
}

export default defineConfig({
  base: '/spiritlands/',
  // Stage 13: online lobbies refuse a mix of builds (a different build can desync).
  define: { 'import.meta.env.VITE_BUILD_ID': JSON.stringify(buildId()) },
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
