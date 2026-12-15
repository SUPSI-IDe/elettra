import { defineConfig, devices } from '@playwright/test';
import compiled from './playwright.dist.config.js';

const baseURL = 'http://127.0.0.1:9011/elettra/';
export default defineConfig({
  ...compiled,
  testMatch: /(?:login-captcha|registration-captcha|password-recovery|password-reset|verification-(?:completion|proof))\.spec\.js$/,
  use: { ...compiled.use, baseURL },
  projects: [{ name: 'auth-firefox', use: devices['Desktop Firefox'] }],
  webServer: {
    ...compiled.webServer,
    command: 'npm run preview -- --host 127.0.0.1 --port 9011 --strictPort --outDir "$ELETTRA_AUTH_BUNDLE"',
    url: baseURL,
  },
});
