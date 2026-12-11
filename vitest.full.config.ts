// The whole suite (`npm run test:full`): every test, the 20-seed AI sweep in
// tests/full/ included. `npm test` (vite.config.ts) leaves tests/full/ out.
import { defineConfig } from 'vitest/config';
// @ts-expect-error vitest needs the extension here to load the config natively
import base from './vite.config.ts';

export default defineConfig({
  ...base,
  test: { ...base.test, exclude: ['**/node_modules/**'], env: { SPIRIT_FULL: '1' } },
});
