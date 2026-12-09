import { defineConfig } from 'vitest/config';
// Runs the AI-against-AI balance sweep (not part of `npm test`):
//   SEEDS=1-20 npx vitest run --config tools/balance/balance.config.ts
export default defineConfig({ test: { include: ['tools/balance/*.run.ts'], environment: 'node', testTimeout: 3_600_000 } });
