import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/shared/**', 'src/index.ts', 'src/db/seedCli.ts', '**/*.test.ts'],
      reporter: ['text-summary', 'html'],
    },
  },
});
