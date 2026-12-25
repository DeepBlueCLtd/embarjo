import { defineConfig } from '@playwright/test';

/**
 * The same end-to-end journeys (V-06), against the REAL service: each test starts its own
 * service on its own user data folder and port, and the service serves the built client
 * at `/app/` as it does on the analyst's PC. Journeys that need the real service, the
 * command line or the file system are in `tests/service/`. All data is SYNTHETIC.
 *
 * Left out: the mock's own deliverables, the reset demo button (D-12) and the stakeholder
 * walkthrough (D-13), which exist only in the mock build.
 */
export default defineConfig<{ target: 'mock' | 'service' }>({
  testDir: 'tests',
  grepInvert: /\[D-1[23]\]/,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  // One service (and its build worker) per worker, on ports from 8760.
  workers: process.env.CI ? 2 : 3,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['junit', { outputFile: '../reports/junit-e2e-service.xml' }]],
  globalSetup: './service/global-setup.ts',
  outputDir: 'test-results/service',
  use: {
    viewport: { width: 1920, height: 1080 },
    trace: 'off',
  },
  projects: [{ name: 'service', use: { target: 'service' } }],
});
