import { availableParallelism } from 'node:os';
import { defineConfig } from '@playwright/test';

const baseURL = process.env.VISUAL_BASE_URL || 'http://127.0.0.1:4181/rozdelmudro/';
const rawWorkers = (process.env.VISUAL_WORKERS || '').trim();
if (rawWorkers && !/^[1-9]\d*$/.test(rawWorkers)) {
  throw new Error(
    `Invalid VISUAL_WORKERS="${rawWorkers}". Expected a positive integer (e.g., 1, 2, 3).`,
  );
}
const workers = rawWorkers ? Number(rawWorkers) : availableParallelism() >= 4 ? 3 : 1;

export default defineConfig({
  testDir: './e2e-visual',
  globalSetup: './e2e-visual/globalSetup.ts',
  snapshotPathTemplate: '{testDir}/../.visual-baselines/{projectName}/{arg}{ext}',
  outputDir: './test-results-visual',
  updateSnapshots: 'none',
  timeout: 60_000,
  expect: {
    timeout: 10_000,
    toHaveScreenshot: {
      animations: 'disabled',
      threshold: 0.02,
      maxDiffPixels: 0,
    },
  },
  fullyParallel: true,
  workers,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [
    ['list'],
    ['json', { outputFile: 'visual-gallery/playwright-results.json' }],
  ],
  use: {
    baseURL,
    trace: 'off',
    video: 'off',
  },
  projects: [
    {
      name: 'iphone15-light',
      use: {
        browserName: 'chromium',
        viewport: { width: 393, height: 852 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
        colorScheme: 'light',
        locale: 'sk-SK',
        timezoneId: 'Europe/Bratislava',
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
      },
    },
  ],
});
