import { defineConfig, devices } from '@playwright/test';

function normalizeBasePath(raw: string | undefined): string {
  if (!raw || raw.trim() === '') return '/';
  const withLeading = raw.startsWith('/') ? raw : `/${raw}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

const basePath = normalizeBasePath(process.env.VITE_BASE_PATH);
const previewPort = Number(process.env.PLAYWRIGHT_PORT) || 4173;
const serverUrl = `http://127.0.0.1:${previewPort}${basePath}`;

export default defineConfig({
  testDir: './e2e',
  timeout: process.env.CI ? 90_000 : 60_000,
  expect: {
    timeout: process.env.CI ? 15_000 : 10_000,
  },
  fullyParallel: !process.env.CI,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'list',
  use: {
    baseURL: serverUrl,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'tier-a-chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'desktop-firefox-fullhd',
      use: {
        ...devices['Desktop Firefox'],
        viewport: { width: 1920, height: 1080 },
      },
    },
    {
      name: 'desktop-firefox-4k',
      // Only run specs that actually render at 3840×2160 (skipping specs that immediately
      // hardcode 344×882 or 1280×800, which desktop-firefox-fullhd already runs in Firefox)
      grep: /strict production CSP|across Home, Settings & Trip views|offline banner|4K \(3840px\) mass-edit table|onboarding v2 4K/,
      use: {
        ...devices['Desktop Firefox'],
        viewport: { width: 3840, height: 2160 },
      },
    },
    {
      name: 'ios-webkit-iphone15pro',
      use: {
        browserName: 'webkit',
        viewport: { width: 393, height: 852 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'ipad-mini-webkit',
      use: {
        browserName: 'webkit',
        viewport: { width: 744, height: 1133 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: `npx vite preview --host 127.0.0.1 --port ${previewPort} --strictPort`,
    url: serverUrl,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
