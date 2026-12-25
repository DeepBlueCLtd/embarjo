import { defineConfig } from '@playwright/test';

/**
 * End-to-end journeys (V-06) against the client built with the in-browser mock backend.
 * Each test gets a fresh browser context, so a fresh mock (its IndexedDB starts empty).
 */
export default defineConfig({
  testDir: 'tests',
  // Journeys that need the real service, the command line or the file system.
  testIgnore: 'service/**',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['junit', { outputFile: '../reports/junit-e2e.xml' }]],
  use: {
    baseURL: 'http://127.0.0.1:4173/',
    viewport: { width: 1920, height: 1080 },
    trace: 'off',
  },
  webServer: {
    command:
      'pnpm --filter @embarjo/client build:mock && pnpm --filter @embarjo/client exec vite preview --port 4173 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:4173/',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    cwd: '..',
  },
});
