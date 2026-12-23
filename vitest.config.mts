import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@gitroom/nestjs-libraries': at('./libraries/nestjs-libraries/src'),
      '@gitroom/helpers': at('./libraries/helpers/src'),
      '@gitroom/backend': at('./apps/backend/src'),
    },
  },
  test: { include: ['libraries/**/*.test.ts', 'apps/backend/**/*.test.ts'] },
});
