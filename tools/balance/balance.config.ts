import { defineConfig } from 'vitest/config';
// One worker of the AI-against-AI balance sweep (not part of `npm test`):
// run through `npm run balance` (balance.mjs), which sets SEEDS and OUT.
export default defineConfig({ test: { include: ['tools/balance/*.run.ts'], environment: 'node', testTimeout: 7_200_000 } });
