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
  },
});
