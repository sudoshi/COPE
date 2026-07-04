import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts'],
    setupFiles: ['./src/test-setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/*.spec.ts',
        'src/**/*.d.ts',
        'src/scripts/**',       // one-off CLI scripts (openapi export etc.)
        'src/test-setup.ts',    // vitest bootstrap, not product code
        'src/server.ts',        // process entrypoint — exercised by deploy, not unit tests
        'src/worker.ts',        // process entrypoint — exercised by deploy, not unit tests
      ],
      // -----------------------------------------------------------------------
      // Coverage ratchet policy (dev plan T1):
      //   * These thresholds are a measured FLOOR, not a target. CI fails any
      //     PR that drops below them.
      //   * Raise them each merge window to (current measured − 5), rounded
      //     down to a multiple of 5 (min 20). NEVER lower them.
      //   * Measured 2026-07-03 (v8 provider, all src/** files):
      //     statements/lines 27.52%, branches 85.01%, functions 89.28%.
      // -----------------------------------------------------------------------
      thresholds: {
        lines: 20,
        statements: 20,
        functions: 80,
        branches: 75,
      },
    },
  },
});
