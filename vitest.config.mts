import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'], environment: 'node' } },
      {
        test: {
          name: 'api',
          include: ['tests/api/**/*.test.ts'],
          environment: 'node',
          globalSetup: ['tests/api/globalSetup.ts'],
          fileParallelism: false,
          // One concurrency test takes about 4 s on a quiet machine; the 5 s default fails it under load.
          testTimeout: 20_000,
        },
      },
    ],
  },
});
