import { defineConfig, devices } from '@playwright/test';

/** No web server and no network: test/browser/site.ts answers every request from dist/ and a mock. */
export default defineConfig({
  testDir: 'test/browser',
  outputDir: 'test/scratch/browser-results',
  fullyParallel: true,
  workers: 4,
  timeout: 20_000,
  reporter: [['list']],
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1440, height: 900 } } },
  ],
});
