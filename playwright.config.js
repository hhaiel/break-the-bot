import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  // Set PW_CHANNEL=chrome (or msedge) to use an installed browser instead of
  // Playwright's bundled Chromium, e.g. on Windows machines that block it.
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: process.env.PW_CHANNEL } },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel: process.env.PW_CHANNEL } },
  ],
  webServer: {
    command: 'npx --yes http-server@14.1.1 . -p 5173 -c-1 --silent',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
  },
});
