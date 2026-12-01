import { defineConfig, devices } from '@playwright/test';
import { loadManifest } from './test-support/live-integration.js';
const fixture = loadManifest();
export default defineConfig({
  testDir: './tests/integration',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  reporter: 'list',
  outputDir: process.env.ELETTRA_INTEGRATION_RESULTS,
  use: { baseURL: `${fixture.base_url}/elettra/`, trace: 'off', screenshot: 'only-on-failure' },
  projects: [
    { name: 'live-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'live-mobile', use: { ...devices['Pixel 5'] } },
  ],
});
