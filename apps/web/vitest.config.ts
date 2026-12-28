import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Unit tests only — the specs under e2e/ are Playwright journeys and must not
// be collected by vitest (they run via `npm run test:e2e`).
export default defineConfig({
  // One copy of React for the app and for libraries hoisted to the workspace
  // root (TanStack Query), or hooks fail with a null dispatcher in tests.
  resolve: {
    alias: {
      react: resolve(__dirname, 'node_modules/react'),
      'react-dom': resolve(__dirname, 'node_modules/react-dom'),
    },
  },
  test: {
    // Inlined so the alias above applies inside the library too.
    server: { deps: { inline: ['@tanstack/react-query'] } },
    environment: 'node',
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
  },
});
