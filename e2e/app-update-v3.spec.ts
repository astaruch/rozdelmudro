import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const DIST_DIR = resolve(process.cwd(), 'dist');
const BASE_PATH = '/rozdelmudro/';
const EXPECTED_APP_VERSION = (
  JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as { version: string }
).version;

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function md5Hex(content: string): string {
  return createHash('md5').update(content).digest('hex');
}

interface PatchedBuildInfo {
  indexJsName: string;
  paymentsJsName: string;
  encodersJsName: string;
}

function patchDistBuild(
  targetDir: string,
  nextBuildId: string,
  options: { rotateChunks?: boolean } = {},
): PatchedBuildInfo {
  const indexPath = join(targetDir, 'index.html');
  const swPath = join(targetDir, 'sw.js');
  const assetsDir = join(targetDir, 'assets');
  const assetFiles = readdirSync(assetsDir);

  const origIndexJs = assetFiles.find((f) => /^index-.*\.js$/.test(f));
  const origPaymentsJs = assetFiles.find((f) => /^payments-.*\.js$/.test(f));
  const origEncodersJs = assetFiles.find((f) => /^encoders-.*\.js$/.test(f));
  if (!origIndexJs || !origPaymentsJs || !origEncodersJs) {
    throw new Error(
      `Expected index/payments/encoders JS chunks in ${assetsDir}, got: ${assetFiles.join(', ')}`,
    );
  }

  let indexJsName = origIndexJs;
  let paymentsJsName = origPaymentsJs;
  let encodersJsName = origEncodersJs;

  const origHtml = readFileSync(indexPath, 'utf8');
  const origMd5 = md5Hex(origHtml);
  let patchedHtml = origHtml.replace(
    /<meta name="rm-build-id" content="[^"]+" \/>/,
    `<meta name="rm-build-id" content="${nextBuildId}" />`,
  );
  if (patchedHtml === origHtml) {
    throw new Error('Expected <meta name="rm-build-id" ... /> in dist/index.html');
  }

  const origSw = readFileSync(swPath, 'utf8');
  if (!origSw.includes(origMd5)) {
    throw new Error(`Expected dist/sw.js precache manifest to contain index.html md5 ${origMd5}`);
  }
  let patchedSw = origSw;

  if (options.rotateChunks) {
    indexJsName = `index-${nextBuildId}.js`;
    paymentsJsName = `payments-${nextBuildId}.js`;
    encodersJsName = `encoders-${nextBuildId}.js`;

    const renameMap: Array<[string, string]> = [
      [origEncodersJs, encodersJsName],
      [origPaymentsJs, paymentsJsName],
      [origIndexJs, indexJsName],
    ];

    // Rewrite internal chunk imports across all emitted JS assets and rename the rotated chunks
    for (const file of assetFiles) {
      if (!file.endsWith('.js')) continue;
      const srcPath = join(assetsDir, file);
      let content = readFileSync(srcPath, 'utf8');
      for (const [from, to] of renameMap) {
        if (content.includes(from)) {
          content = content.split(from).join(to);
        }
      }
      const renamed = renameMap.find(([from]) => from === file);
      if (renamed) {
        content = `${content}\n/* rm-e2e-chunk:${nextBuildId} */\n`;
        writeFileSync(join(assetsDir, renamed[1]), content, 'utf8');
        rmSync(srcPath);
      } else {
        writeFileSync(srcPath, content, 'utf8');
      }
    }

    for (const [from, to] of renameMap) {
      patchedHtml = patchedHtml.split(from).join(to);
      patchedSw = patchedSw.split(from).join(to);
    }
  }

  const nextMd5 = md5Hex(patchedHtml);
  writeFileSync(indexPath, patchedHtml, 'utf8');

  // Update index.html precache revision AND add build marker so byte-for-byte SW comparison triggers install
  patchedSw = `${patchedSw.split(origMd5).join(nextMd5)}\n/* rm-e2e-build:${nextBuildId} */\n`;
  writeFileSync(swPath, patchedSw, 'utf8');

  return { indexJsName, paymentsJsName, encodersJsName };
}

function startNoStoreDualBuildServer(initialDir: string): Promise<{
  baseUrl: string;
  setActiveDir: (dir: string) => void;
  getRequestedPaths: () => string[];
  clearRequestedPaths: () => void;
  close: () => Promise<void>;
}> {
  let activeDir = initialDir;
  const requestedPaths: string[] = [];

  return new Promise((resolvePromise, rejectPromise) => {
    const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
      requestedPaths.push(parsed.pathname);
      let rel = parsed.pathname;
      if (rel === BASE_PATH.slice(0, -1)) {
        res.writeHead(302, { Location: BASE_PATH, 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (!rel.startsWith(BASE_PATH)) {
        res.writeHead(404, { 'Cache-Control': 'no-store' });
        res.end('Not found');
        return;
      }
      rel = rel.slice(BASE_PATH.length);
      if (!rel || rel.endsWith('/')) {
        rel = `${rel}index.html`;
      }

      const fullPath = resolve(activeDir, rel);
      if (
        !fullPath.startsWith(`${resolve(activeDir)}/`) ||
        !existsSync(fullPath) ||
        !statSync(fullPath).isFile()
      ) {
        res.writeHead(404, { 'Cache-Control': 'no-store' });
        res.end('Not found');
        return;
      }

      const ext = extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
        // Explicitly disable HTTP caching so Chromium/Firefox/WebKit never mask stale-chunk bugs
        'Cache-Control': 'no-store',
      });
      res.end(readFileSync(fullPath));
    });

    server.on('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolvePromise({
        baseUrl: `http://127.0.0.1:${address.port}${BASE_PATH}`,
        setActiveDir: (dir: string) => {
          activeDir = dir;
        },
        getRequestedPaths: () => [...requestedPaths],
        clearRequestedPaths: () => {
          requestedPaths.length = 0;
        },
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

test.describe('Option V3 Two-Build Update Lifecycle (no-store across engines)', () => {
  test('stays silent on first visit, prompts both tabs without auto-reloading, and updates cleanly on click or refresh', async ({
    browser,
  }) => {
    expect(existsSync(join(DIST_DIR, 'index.html')), 'dist/index.html must be built before E2E').toBe(
      true,
    );
    expect(existsSync(join(DIST_DIR, 'sw.js')), 'dist/sw.js must be built before E2E').toBe(true);

    const tempRoot = mkdtempSync(join(tmpdir(), 'rm-e2e-v3-'));
    const build1Dir = join(tempRoot, 'build1');
    const build2Dir = join(tempRoot, 'build2');
    cpSync(DIST_DIR, build1Dir, { recursive: true });
    cpSync(DIST_DIR, build2Dir, { recursive: true });
    patchDistBuild(build1Dir, 'e2ebuild1111');
    const build2Info = patchDistBuild(build2Dir, 'e2ebuild2222', { rotateChunks: true });

    const server = await startNoStoreDualBuildServer(build1Dir);
    const context = await browser.newContext();

    try {
      // 1. First visit on Build 1: wait for SW controller AND settled boot probe before asserting silence
      const tabA = await context.newPage();
      await tabA.goto(server.baseUrl, { waitUntil: 'load' });
      await expect
        .poll(
          () =>
            tabA.evaluate(async () => {
              if (!('serviceWorker' in navigator)) return false;
              const reg = await navigator.serviceWorker.getRegistration('/rozdelmudro/');
              const probedAt = window.sessionStorage.getItem(
                'rm_update_last_check_v1:/rozdelmudro/',
              );
              return Boolean(reg && navigator.serviceWorker.controller && probedAt);
            }),
          { timeout: 15_000 },
        )
        .toBe(true);
      // Let any post-controller probe microtasks settle so first-visit silence assertion is non-vacuous
      await tabA.waitForTimeout(400);

      await expect(tabA.getByTestId('app-update-banner')).toHaveCount(0);
      const runningIdA1 = await tabA.evaluate(() =>
        document.querySelector('meta[name="rm-build-id"]')?.getAttribute('content'),
      );
      expect(runningIdA1).toBe('e2ebuild1111');

      // Open Profile -> collapsed Technical diagnostics holds <version> (e2ebuild1111), nowhere visible outside it
      await tabA.getByTestId('header-account-btn').click();
      await expect(tabA.getByTestId('account-diagnostics-disclosure')).toBeVisible();
      await expect(tabA.getByTestId('app-version-row')).toBeHidden();
      await tabA.getByTestId('account-diagnostics-disclosure').locator('summary').click();
      await expect(tabA.getByTestId('app-version-row')).toBeVisible();
      await expect(tabA.getByTestId('app-version-row')).toContainText(
        `${EXPECTED_APP_VERSION} (e2ebuild1111)`,
      );

      // 2. Open Tab B on Build 1 and wait for boot probe to settle (stays silent too)
      const tabB = await context.newPage();
      await tabB.goto(server.baseUrl, { waitUntil: 'load' });
      await tabB.waitForFunction(
        () => Boolean(navigator.serviceWorker?.controller && window.sessionStorage.getItem('rm_update_last_check_v1:/rozdelmudro/')),
        { timeout: 15_000 },
      );
      await tabB.waitForTimeout(300);
      await expect(tabB.getByTestId('app-update-banner')).toHaveCount(0);

      // 3. Deploy Build 2 (with genuinely rotated chunk hashes) & trigger real resume visibilitychange path
      server.setActiveDir(build2Dir);
      server.clearRequestedPaths();
      await tabA.evaluate(() => {
        window.sessionStorage.setItem(
          'rm_update_last_check_v1:/rozdelmudro/',
          String(Date.now() - 400_000),
        );
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => 'visible',
        });
        document.dispatchEvent(new Event('visibilitychange'));
      });

      // Both Tab A and Tab B show the calm Update banner WITHOUT auto-reloading!
      await expect(tabA.getByTestId('app-update-banner')).toBeVisible({ timeout: 15_000 });
      await expect(tabB.getByTestId('app-update-banner')).toBeVisible({ timeout: 15_000 });
      expect(server.getRequestedPaths().some((p) => p.endsWith('/sw.js'))).toBe(true);

      const tabAIdBeforeClick = await tabA.evaluate(() =>
        document.querySelector('meta[name="rm-build-id"]')?.getAttribute('content'),
      );
      const tabBIdBeforeClick = await tabB.evaluate(() =>
        document.querySelector('meta[name="rm-build-id"]')?.getAttribute('content'),
      );
      expect(tabAIdBeforeClick).toBe('e2ebuild1111');
      expect(tabBIdBeforeClick).toBe('e2ebuild1111');

      // 4. Tab A clicks Update -> waitForEvent('load') -> lands on Build 2 with genuinely rotated chunks
      await Promise.all([
        tabA.waitForEvent('load'),
        tabA.getByTestId('app-update-apply-btn').click(),
      ]);
      await expect
        .poll(() =>
          tabA.evaluate(() =>
            document.querySelector('meta[name="rm-build-id"]')?.getAttribute('content'),
          ),
        )
        .toBe('e2ebuild2222');
      await expect(tabA.getByTestId('app-update-banner')).toHaveCount(0);

      // Verify Tab A actually executes Build 2's rotated entry & lazy QR chunk end-to-end
      const loadedScriptSrcs = await tabA.evaluate(() =>
        Array.from(document.querySelectorAll('script[src]')).map((el) => el.getAttribute('src') ?? ''),
      );
      expect(loadedScriptSrcs.some((src) => src.includes(build2Info.indexJsName))).toBe(true);

      // Reloading lands on Home (header-account-btn keeps route in React state without #/account)
      await tabA.getByTestId('toggle-create-trip').waitFor({ state: 'visible' });
      await tabA.getByTestId('toggle-create-trip').click();
      await tabA.locator('#trip-name-input').fill('E2E Build 2 QR');
      await tabA.locator('#trip-creator-input').fill('Adam');
      await tabA.getByTestId('submit-create-trip').click();
      const groupTabA = tabA.locator(
        '[data-testid="trip-tab-group"]:visible, [data-testid="mobile-trip-tab-group"]:visible',
      );
      await groupTabA.waitFor({ state: 'visible' });
      await groupTabA.click();
      await tabA.getByTestId('toggle-invite-qr').waitFor({ state: 'visible' });
      await tabA.getByTestId('toggle-invite-qr').click();
      await expect(tabA.getByTestId('invite-qr-img')).toBeVisible({ timeout: 15_000 });

      const tabBStillOld = await tabB.evaluate(() =>
        document.querySelector('meta[name="rm-build-id"]')?.getAttribute('content'),
      );
      expect(tabBStillOld).toBe('e2ebuild1111');

      // 5. Plain browser reload on Tab B ALSO lands cleanly on Build 2 (Option V3 keeps skipWaiting!)
      await tabB.reload({ waitUntil: 'load' });
      const tabBIdAfterReload = await tabB.evaluate(() =>
        document.querySelector('meta[name="rm-build-id"]')?.getAttribute('content'),
      );
      expect(tabBIdAfterReload).toBe('e2ebuild2222');
      await expect(tabB.getByTestId('app-update-banner')).toHaveCount(0);
    } finally {
      await context.close();
      await server.close();
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  test('recovers cleanly from a 404 stale lazy QR chunk via Reload app onto Build 2', async ({
    browser,
  }) => {
    expect(existsSync(join(DIST_DIR, 'index.html')), 'dist/index.html must be built before E2E').toBe(
      true,
    );
    expect(existsSync(join(DIST_DIR, 'sw.js')), 'dist/sw.js must be built before E2E').toBe(true);

    const tempRoot = mkdtempSync(join(tmpdir(), 'rm-e2e-v3-chunk-'));
    const build1Dir = join(tempRoot, 'build1');
    const build2Dir = join(tempRoot, 'build2');
    cpSync(DIST_DIR, build1Dir, { recursive: true });
    cpSync(DIST_DIR, build2Dir, { recursive: true });
    patchDistBuild(build1Dir, 'e2ebuild1111');
    const build2Info = patchDistBuild(build2Dir, 'e2ebuild2222', { rotateChunks: true });

    const server = await startNoStoreDualBuildServer(build1Dir);
    // Simulate an uncontrolled/cache-evicted tab with saveData so Build 1's lazy QR chunk is not preloaded
    const context = await browser.newContext({ serviceWorkers: 'block' });

    try {
      const page = await context.newPage();
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'connection', {
          configurable: true,
          value: { saveData: true },
        });
      });

      await page.goto(server.baseUrl, { waitUntil: 'load' });
      await page.getByTestId('toggle-create-trip').waitFor({ state: 'visible' });
      await page.getByTestId('toggle-create-trip').click();
      await page.locator('#trip-name-input').fill('Stale Chunk Trip');
      await page.locator('#trip-creator-input').fill('Petra');
      await page.getByTestId('submit-create-trip').click();

      const groupTab = page.locator(
        '[data-testid="trip-tab-group"]:visible, [data-testid="mobile-trip-tab-group"]:visible',
      );
      await groupTab.waitFor({ state: 'visible' });
      await groupTab.click();
      await page.getByTestId('toggle-invite-qr').waitFor({ state: 'visible' });

      // Deploy Build 2: Build 1's old encoders-*.js chunk now returns a genuine HTTP 404
      server.setActiveDir(build2Dir);
      server.clearRequestedPaths();

      await page.getByTestId('toggle-invite-qr').click();
      await expect(page.getByTestId('invite-qr-error')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('invite-qr-reload-btn')).toBeVisible();
      await expect(page.getByTestId('copy-invite-link')).toBeVisible();

      // Clicking "Reload app" loads Build 2 with the genuinely rotated chunk hash and renders the QR
      await Promise.all([
        page.waitForEvent('load'),
        page.getByTestId('invite-qr-reload-btn').click(),
      ]);
      const nextBuildId = await page.evaluate(() =>
        document.querySelector('meta[name="rm-build-id"]')?.getAttribute('content'),
      );
      expect(nextBuildId).toBe('e2ebuild2222');

      const groupTabAfter = page.locator(
        '[data-testid="trip-tab-group"]:visible, [data-testid="mobile-trip-tab-group"]:visible',
      );
      await groupTabAfter.waitFor({ state: 'visible' });
      await groupTabAfter.click();
      await page.getByTestId('toggle-invite-qr').waitFor({ state: 'visible' });
      await page.getByTestId('toggle-invite-qr').click();
      await expect(page.getByTestId('invite-qr-img')).toBeVisible({ timeout: 15_000 });
      expect(
        server.getRequestedPaths().some((p) => p.endsWith(`/assets/${build2Info.encodersJsName}`)),
      ).toBe(true);
    } finally {
      await context.close();
      await server.close();
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
