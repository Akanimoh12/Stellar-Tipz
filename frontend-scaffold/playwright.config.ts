import { defineConfig, devices } from '@playwright/test';
import { E2E_CONTRACT_ID, E2E_RPC_URL } from './e2e/fixtures/constants';

/**
 * Playwright configuration for Stellar Tipz E2E tests (./e2e).
 * Visual regression tests live in ./tests/visual and run through
 * playwright.visual.config.ts, which pins a deterministic build and browser.
 * Configured to work with Vite dev server on port 3000.
 */
export default defineConfig({
  testDir: '.',
  testMatch: ['e2e/**/*.spec.ts'],
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [
    ['html'],
    ['json', { outputFile: 'test-results/results.json' }],
    ['junit', { outputFile: 'test-results/junit.xml' }],
  ],
  use: {
    baseURL: 'http://localhost:3000',
    // Retain full traces on every CI failure (including first-attempt flakes)
    // and capture failure screenshots/videos for debugging (#1757).
    trace: process.env.CI ? 'retain-on-failure' : 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
    {
      name: 'Mobile Chrome',
      use: { ...devices['Pixel 5'] },
    },
    {
      name: 'Mobile Safari',
      use: { ...devices['iPhone 12'] },
    },
  ],

  webServer: {
    command: process.env.CI ? 'npm run build && npx vite preview --port 3000' : 'npm run dev',
    env: {
      VITE_CONTRACT_ID: E2E_CONTRACT_ID,
      VITE_SOROBAN_RPC_URL: E2E_RPC_URL,
    },
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
  },
});
