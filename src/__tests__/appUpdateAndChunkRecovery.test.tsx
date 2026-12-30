import 'fake-indexeddb/auto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, resolve } from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectStaticBuildInputs, computeBuildIdFromBundle } from '../../vite.config';
import { App } from '../App';
import { AccountSettingsView } from '../components/AccountSettingsView';
import { DeviceSafetyCard } from '../components/account/DeviceSafetyCard';
import { GlobalPaymentCard } from '../components/account/GlobalPaymentCard';
import { AppStatusBanners } from '../components/home/AppStatusBanners';
import { PaymentModal } from '../components/PaymentModal';
import { TripInviteCard } from '../components/trip/TripInviteCard';
import { TripMySettingsCard } from '../components/trip/TripMySettingsCard';
import { I18nProvider } from '../i18n/I18nContext';
import {
  APP_VERSION,
  extractBuildIdFromHtml,
  formatAppVersionDisplay,
  sanitizeBuildId,
} from '../pwa/appVersion';
import {
  appUpdateManager,
  buildCleanProbeUrl,
  createAppUpdateManager,
  getReloadAttemptStorageKey,
  getUpdateThrottleStorageKey,
  isExactServiceWorkerScope,
} from '../pwa/appUpdateManager';
import {
  __resetLazyChunkLoaderForTests,
  isLazyChunkLoadError,
  loadLazyChunk,
  onLazyChunkLoadError,
  warmPaymentChunksOnIdle,
} from '../pwa/loadLazyChunk';
import { wipeAllLocalData } from '../storage';
import { enqueueOutboxMutation } from '../storage/outbox';
import {
  attachServiceWorkerListeners,
  PRECACHE_IGNORE_URL_PARAMS,
  type ServiceWorkerSelf,
} from '../sw';
import { revokeBrowserPushSubscription } from '../sync/firebaseRepository';
import {
  createLocalRepository,
  seedSimulatedCloudAuthAccount,
} from '../sync/localRepository';
import { drainTripOutbox } from '../sync/outboxDrainer';
import { SyncProvider, useSync, type SyncContextValue } from '../sync/SyncContext';
import { SyncEngineError } from '../sync/types';
import { ThemeProvider } from '../theme/ThemeContext';

const ROOT_DIR = resolve(process.cwd());
const EXPECTED_APP_VERSION = (
  JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8')) as { version: string }
).version;

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

function makeHtmlResponse(buildId: string, contentType = 'text/html; charset=utf-8'): Response {
  const html = `<!doctype html><html><head><meta charset="UTF-8" /><meta name="rm-build-id" content="${buildId}" /></head><body></body></html>`;
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null),
    },
    text: async () => html,
  } as unknown as Response;
}

afterEach(() => {
  __resetLazyChunkLoaderForTests();
  window.location.hash = '';
  vi.restoreAllMocks();
});

describe('Option V3 versioning, build ID, update probe & chunk recovery', () => {
  it('keeps root SemVer synced with package-lock.json and leaves functions/package.json independent', () => {
    const rootPkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8')) as {
      version: string;
    };
    const rootLock = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package-lock.json'), 'utf8')) as {
      version: string;
      packages?: { ''?: { version?: string } };
    };
    const functionsPkg = JSON.parse(
      readFileSync(resolve(ROOT_DIR, 'functions/package.json'), 'utf8'),
    ) as { version: string };

    expect(rootPkg.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
    expect(APP_VERSION).toBe(rootPkg.version);
    expect(rootLock.version).toBe(rootPkg.version);
    expect(rootLock.packages?.['']?.version).toBe(rootPkg.version);
    // Leaving functions/package.json decoupled from root package.json (and keeping root manifests
    // out of deploy-firebase.yml path triggers) prevents redundant Cloud Functions redeploys.
    expect(functionsPkg.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
    const deployFirebaseWorkflow = readFileSync(
      resolve(ROOT_DIR, '.github/workflows/deploy-firebase.yml'),
      'utf8',
    );
    const lines = deployFirebaseWorkflow.split('\n');
    const extractedPaths: string[] = [];
    const stripInlineComment = (raw: string): string => {
      let inSingle = false;
      let inDouble = false;
      for (let i = 0; i < raw.length; i += 1) {
        const ch = raw[i];
        if (ch === "'" && !inDouble) inSingle = !inSingle;
        else if (ch === '"' && !inSingle) inDouble = !inDouble;
        else if (ch === '#' && !inSingle && !inDouble) return raw.slice(0, i).trim();
      }
      return raw.trim();
    };
    for (let i = 0; i < lines.length; i += 1) {
      const cleaned = stripInlineComment(lines[i] ?? '');
      const headerMatch = /^([ \t]*)paths:\s*(.*)$/.exec(cleaned);
      if (!headerMatch) continue;
      const baseIndent = headerMatch[1]!.length;
      const inlineValue = headerMatch[2]!.trim();
      if (inlineValue.startsWith('[') && inlineValue.endsWith(']')) {
        for (const item of inlineValue.slice(1, -1).split(',')) {
          const val = item.trim().replace(/^['"]|['"]$/g, '');
          if (val) extractedPaths.push(val);
        }
        continue;
      }
      for (let j = i + 1; j < lines.length; j += 1) {
        const rawNext = lines[j] ?? '';
        const nextCleaned = stripInlineComment(rawNext);
        if (!nextCleaned) continue;
        const nextIndent = rawNext.length - rawNext.trimStart().length;
        if (nextIndent <= baseIndent) break;
        if (nextCleaned.startsWith('-')) {
          const val = nextCleaned.slice(1).trim().replace(/^['"]|['"]$/g, '');
          if (val) extractedPaths.push(val);
        }
      }
    }
    expect(extractedPaths.length, 'deploy-firebase.yml must declare explicit push paths').toBeGreaterThan(0);
    for (const pattern of extractedPaths) {
      expect(
        pattern === '**' || posix.matchesGlob('package.json', pattern),
        `deploy-firebase.yml path "${pattern}" must not match root package.json`,
      ).toBe(false);
      expect(
        pattern === '**' || posix.matchesGlob('package-lock.json', pattern),
        `deploy-firebase.yml path "${pattern}" must not match root package-lock.json`,
      ).toBe(false);
    }
  });

  it('computes deterministic brand-specific build IDs and parses meta tags safely', () => {
    const assetsA = ['assets/index-AAA.js', 'assets/encoders-BBB.js', 'index.html'];
    const assetsAReordered = ['assets/encoders-BBB.js', 'index.html', 'assets/index-AAA.js'];
    const skHtml = '<html lang="sk"><title>RozdelMúdro</title></html>';
    const enHtml = '<html lang="en"><title>FinanceSplit</title></html>';

    const id1 = computeBuildIdFromBundle('0.1.0', assetsA, skHtml);
    const id2 = computeBuildIdFromBundle('0.1.0', assetsAReordered, skHtml);
    const idBrand2 = computeBuildIdFromBundle('0.1.0', assetsA, enHtml);
    const idViteEnvChanged = computeBuildIdFromBundle(
      '0.1.0',
      ['assets/index-CCC.js', 'assets/encoders-BBB.js'],
      skHtml,
    );

    expect(id1).toMatch(/^[0-9a-f]{12}$/);
    expect(id1).toBe(id2);
    expect(id1).not.toBe(idBrand2);
    expect(id1).not.toBe(idViteEnvChanged);

    // SW-only, public/frame-buster.js-only, and manifest-only changes must produce distinct build IDs
    const staticInputs = collectStaticBuildInputs({ name: 'RozdelMúdro', theme_color: '#15803D' });
    expect(staticInputs['src/sw.ts']).toBeDefined();
    expect(staticInputs['public/frame-buster.js']).toBeDefined();
    expect(staticInputs['pwa-manifest.json']).toBeDefined();

    const baseWithStatic = computeBuildIdFromBundle('0.1.0', assetsA, skHtml, staticInputs);
    const swChanged = computeBuildIdFromBundle('0.1.0', assetsA, skHtml, {
      ...staticInputs,
      'src/sw.ts': `${String(staticInputs['src/sw.ts'])}\n// sw tweak`,
    });
    const frameBusterChanged = computeBuildIdFromBundle('0.1.0', assetsA, skHtml, {
      ...staticInputs,
      'public/frame-buster.js': `${String(staticInputs['public/frame-buster.js'])}\n// security tweak`,
    });
    const manifestChanged = computeBuildIdFromBundle('0.1.0', assetsA, skHtml, {
      ...staticInputs,
      'pwa-manifest.json': JSON.stringify({ name: 'RozdelMúdro', theme_color: '#166534' }),
    });
    expect(baseWithStatic).not.toBe(swChanged);
    expect(baseWithStatic).not.toBe(frameBusterChanged);
    expect(baseWithStatic).not.toBe(manifestChanged);

    // Tailwind v4 scanning must stay scoped to src/ excluding all non-shipped test/simulator paths
    // so docs, test, and Firestore rule simulator edits never churn CSS/JS hashes or rm-build-id.
    const cssSource = readFileSync(resolve(process.cwd(), 'src/styles/index.css'), 'utf8');
    expect(cssSource).toContain('@import "tailwindcss" source("../");');
    expect(cssSource).toContain('@source not "../__tests__";');
    expect(cssSource).toContain('@source not "../domain/security";');
    expect(cssSource).toContain('@source not "../**/*.test.*";');
    expect(cssSource).toContain('@source not "../**/*.spec.*";');

    // Verify no non-test src/ file imports the test-only domain/security simulator
    const srcDir = resolve(process.cwd(), 'src');
    const walkSrc = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...walkSrc(full));
        } else if (entry.isFile() && /\.[cm]?[jt]sx?$/i.test(entry.name)) {
          files.push(full);
        }
      }
      return files;
    };
    for (const absPath of walkSrc(srcDir)) {
      const relPath = relative(srcDir, absPath).split('\\').join('/');
      if (
        relPath.startsWith('__tests__/') ||
        relPath.startsWith('domain/security/') ||
        /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(relPath)
      ) {
        continue;
      }
      const content = readFileSync(absPath, 'utf8');
      expect(
        content,
        `Non-test file src/${relPath} must not import test-only domain/security simulator`,
      ).not.toMatch(/from\s+['"][^'"]*(?:domain\/security(?:\/index)?['"]|firestoreRuleEvaluator)/);
    }

    expect(
      extractBuildIdFromHtml(`<meta name="rm-build-id" content="${id1}" />`),
    ).toBe(id1);
    expect(
      extractBuildIdFromHtml(`<meta content='${id1}' name='rm-build-id'>`),
    ).toBe(id1);
    expect(extractBuildIdFromHtml('<meta name="rm-build-id" content="bad value!" />')).toBeNull();
    expect(sanitizeBuildId('  ab ')).toBeNull();
    expect(formatAppVersionDisplay('0.1.0', id1)).toBe(`0.1.0 (${id1})`);
    expect(formatAppVersionDisplay('0.1.0', null)).toBe('0.1.0');
  });

  it('strips ?k= invite secret from probe URL while preserving other query parameters', () => {
    const clean = buildCleanProbeUrl({
      origin: 'https://astaruch.github.io',
      pathname: '/rozdelmudro/',
      search: '?lang=en&k=super_secret_invite_token_123456',
    });
    expect(clean).toBe('https://astaruch.github.io/rozdelmudro/?lang=en');
    expect(clean).not.toContain('super_secret');
    expect(clean).not.toContain('k=');
  });

  it('rejects undefined or invalid modules in loadLazyChunk and notifies subscribers', async () => {
    const observed: unknown[] = [];
    const unsub = onLazyChunkLoadError((err) => observed.push(err));

    const ok = await loadLazyChunk(
      async () => ({ renderQrSvgDataUrl: () => 'data:image/svg+xml,' }),
      (mod) => typeof mod.renderQrSvgDataUrl === 'function',
    );
    expect(typeof ok.renderQrSvgDataUrl).toBe('function');
    expect(observed).toHaveLength(0);

    await expect(
      loadLazyChunk(async () => undefined as unknown as { fn: () => void }),
    ).rejects.toSatisfy(isLazyChunkLoadError);
    expect(observed).toHaveLength(1);

    await expect(
      loadLazyChunk(async () => {
        throw new TypeError('Failed to fetch dynamically imported module');
      }),
    ).rejects.toSatisfy(isLazyChunkLoadError);
    expect(observed).toHaveLength(2);

    unsub();
  });

  it('keeps first visit silent, detects new builds via probe without auto-reloading, and honors throttle + loop-breaker + dismiss', async () => {
    let now = 1_700_000_000_000;
    let servedBuildId = 'build1111111';
    const storage = createMemoryStorage();
    const reloadSpy = vi.fn();
    const swUpdateSpy = vi.fn(async () => undefined);
    const swListeners = new Map<string, Set<() => void>>();
    const docListeners = new Map<string, Set<() => void>>();
    let visibilityState: DocumentVisibilityState = 'visible';

    const mockSwContainer = {
      controller: null as unknown,
      getRegistration: vi.fn(async () => ({
        scope: 'https://astaruch.github.io/rozdelmudro/',
        update: swUpdateSpy,
      })),
      register: vi.fn(async () => ({
        scope: 'https://astaruch.github.io/rozdelmudro/',
        update: swUpdateSpy,
      })),
      addEventListener: (type: string, fn: () => void) => {
        const set = swListeners.get(type) ?? new Set();
        set.add(fn);
        swListeners.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        swListeners.get(type)?.delete(fn);
      },
    };
    const mockDoc = {
      readyState: 'complete',
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (type: string, fn: () => void) => {
        const set = docListeners.get(type) ?? new Set();
        set.add(fn);
        docListeners.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        docListeners.get(type)?.delete(fn);
      },
    };

    const fetchSpy = vi.fn(async (_url: RequestInfo | URL) => makeHtmlResponse(servedBuildId));

    const mgr = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      isDev: false,
      getRunningBuildId: () => 'build1111111',
      getLocation: () => ({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '?k=secret_token_should_not_leak',
      }),
      getNavigator: () =>
        ({ onLine: true, serviceWorker: mockSwContainer }) as unknown as Navigator,
      getDocument: () => mockDoc as unknown as Document,
      getWindow: () => undefined,
      getStorage: () => storage,
      fetchFn: fetchSpy as unknown as typeof fetch,
      reloadFn: reloadSpy,
      nowFn: () => now,
      throttleMs: 300_000,
      loopBreakerMs: 60_000,
    });

    const stop = mgr.start();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));

    // Verify ?k= was stripped before fetch and first visit is silent
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe('https://astaruch.github.io/rozdelmudro/');
    expect(mgr.getState().updateAvailable).toBe(false);
    expect(reloadSpy).not.toHaveBeenCalled();

    // First-visit clients.claim() controllerchange must stay completely silent and never reload
    for (const fn of swListeners.get('controllerchange') ?? []) fn();
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    expect(mgr.getState().updateAvailable).toBe(false);
    expect(reloadSpy).not.toHaveBeenCalled();

    // Second check within 5-minute throttle must NOT call registration.update() again
    now += 60_000;
    await mgr.checkForUpdate();
    expect(swUpdateSpy).toHaveBeenCalledTimes(1);
    expect(storage.getItem(getUpdateThrottleStorageKey('/rozdelmudro/'))).toBeTruthy();
    expect(storage.getItem(getUpdateThrottleStorageKey('/financesplit/'))).toBeNull();

    // Deploy Build 2 -> sibling tab receives controllerchange -> prompts WITHOUT auto-reloading!
    servedBuildId = 'build2222222';
    for (const fn of swListeners.get('controllerchange') ?? []) fn();
    await waitFor(() => expect(mgr.getState().updateAvailable).toBe(true));
    expect(mgr.getState().detectedBuildId).toBe('build2222222');
    expect(reloadSpy).not.toHaveBeenCalled();

    // Dismiss keeps banner hidden across brief app switches (e.g. 5s to banking app)
    // and re-shows only after the throttle window elapses (or when a newer build arrives)
    mgr.dismissUpdate();
    expect(mgr.getState().dismissed).toBe(true);
    visibilityState = 'visible';
    now += 5_000;
    for (const fn of docListeners.get('visibilitychange') ?? []) fn();
    await Promise.resolve();
    expect(mgr.getState().dismissed).toBe(true);

    now += 305_000;
    for (const fn of docListeners.get('visibilitychange') ?? []) fn();
    await waitFor(() => expect(mgr.getState().dismissed).toBe(false));
    expect(swUpdateSpy).toHaveBeenCalledTimes(2);

    // Reload gate refuses when canReloadNow() returns false (e.g. wipe/merge/sync active)
    expect(mgr.requestReload(() => false)).toBe(false);
    expect(reloadSpy).not.toHaveBeenCalled();

    // Reload succeeds when canReloadNow() returns true, recording BASE_URL-scoped loop-breaker
    expect(mgr.requestReload(() => true)).toBe(true);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(storage.getItem(getReloadAttemptStorageKey('/rozdelmudro/'))).toContain('build2222222');

    // Fresh manager starting 5s later that STILL gets build1111111 (cache mismatch) is loop-broken!
    now += 5_000;
    const mgrAfterFailedReload = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      isDev: false,
      getRunningBuildId: () => 'build1111111',
      getLocation: () => ({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '',
      }),
      getStorage: () => storage,
      fetchFn: (async () => makeHtmlResponse('build2222222')) as unknown as typeof fetch,
      nowFn: () => now,
      loopBreakerMs: 60_000,
    });
    const probeAfter = await mgrAfterFailedReload.probeForNewBuild();
    expect(probeAfter.updateAvailable).toBe(false);
    expect(probeAfter.loopBlocked).toBe(true);

    stop();
  });

  it('honors sessionStorage throttle expiry, backward clock jumps, and falls back to memory only when storage fails', async () => {
    let now = 1_700_000_000_000;
    const storage = createMemoryStorage();
    const swUpdateSpy = vi.fn(async () => undefined);
    const mockSwContainer = {
      controller: {},
      getRegistration: vi.fn(async () => ({
        scope: 'https://astaruch.github.io/rozdelmudro/',
        active: {},
        update: swUpdateSpy,
      })),
    };

    const mgr = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      isDev: false,
      getRunningBuildId: () => 'build1111111',
      getLocation: () => ({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '',
      }),
      getNavigator: () =>
        ({ onLine: true, serviceWorker: mockSwContainer }) as unknown as Navigator,
      getStorage: () => storage,
      fetchFn: (async () => makeHtmlResponse('build1111111')) as unknown as typeof fetch,
      nowFn: () => now,
      throttleMs: 300_000,
    });

    await mgr.checkForUpdate();
    expect(swUpdateSpy).toHaveBeenCalledTimes(1);

    // Backdating sessionStorage must not be shadowed by an in-memory fallback timestamp
    storage.setItem(getUpdateThrottleStorageKey('/rozdelmudro/'), String(now - 400_000));
    await mgr.checkForUpdate();
    expect(swUpdateSpy).toHaveBeenCalledTimes(2);

    // Backward device/NTP clock step must not wedge updates in the throttle window
    now -= 60_000;
    await mgr.checkForUpdate();
    expect(swUpdateSpy).toHaveBeenCalledTimes(3);

    // When sessionStorage.setItem throws, in-memory fallback still enforces the 5-minute throttle
    const failingSwUpdate = vi.fn(async () => undefined);
    const failingStorage: Storage = {
      ...createMemoryStorage(),
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    let failingNow = 1_700_000_000_000;
    const mgrFallback = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      isDev: false,
      getRunningBuildId: () => 'build1111111',
      getLocation: () => ({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '',
      }),
      getNavigator: () =>
        ({
          onLine: true,
          serviceWorker: {
            controller: {},
            getRegistration: vi.fn(async () => ({
              scope: 'https://astaruch.github.io/rozdelmudro/',
              active: {},
              update: failingSwUpdate,
            })),
          },
        }) as unknown as Navigator,
      getStorage: () => failingStorage,
      fetchFn: (async () => makeHtmlResponse('build1111111')) as unknown as typeof fetch,
      nowFn: () => failingNow,
      throttleMs: 300_000,
    });

    await mgrFallback.checkForUpdate();
    expect(failingSwUpdate).toHaveBeenCalledTimes(1);
    failingNow += 60_000;
    await mgrFallback.checkForUpdate();
    expect(failingSwUpdate).toHaveBeenCalledTimes(1);
    failingNow += 250_000;
    await mgrFallback.checkForUpdate();
    expect(failingSwUpdate).toHaveBeenCalledTimes(2);
  });

  it('refuses reload when wipe starts synchronously right before reload fires', () => {
    let calls = 0;
    const reloadSpy = vi.fn();
    const mgr = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      getStorage: () => createMemoryStorage(),
      reloadFn: reloadSpy,
    });
    // First check passes, second check (right before reloadFn) sees wipe started -> aborts!
    const ok = mgr.requestReload(() => {
      calls += 1;
      return calls === 1;
    });
    expect(ok).toBe(false);
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(mgr.getState().isReloading).toBe(false);
  });

  it('enforces scope check and event.waitUntil on SKIP_WAITING in src/sw.ts', () => {
    const listeners = new Map<string, (event: unknown) => void>();
    const skipWaiting = vi.fn(async () => undefined);
    const swMock: ServiceWorkerSelf = {
      registration: {
        scope: 'https://astaruch.github.io/rozdelmudro/',
        showNotification: vi.fn(async () => undefined),
      },
      clients: {
        matchAll: vi.fn(async () => []),
        openWindow: vi.fn(async () => null),
        claim: vi.fn(async () => undefined),
      },
      location: {
        origin: 'https://astaruch.github.io',
        href: 'https://astaruch.github.io/rozdelmudro/sw.js',
      },
      skipWaiting,
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.set(type, fn);
      },
    } as unknown as ServiceWorkerSelf;

    attachServiceWorkerListeners(swMock);
    const onInstall = listeners.get('install');
    const onMessage = listeners.get('message');
    expect(onInstall).toBeDefined();
    expect(onMessage).toBeDefined();

    // install wraps sw.skipWaiting() in event.waitUntil(...)
    const waitUntilInstall = vi.fn();
    onInstall?.({ waitUntil: waitUntilInstall });
    expect(skipWaiting).toHaveBeenCalledTimes(1);
    expect(waitUntilInstall).toHaveBeenCalledTimes(1);
    skipWaiting.mockClear();

    // Missing or empty event.source.url must fail closed (never call skipWaiting)
    const waitUntilNoSource = vi.fn();
    onMessage?.({
      data: { type: 'SKIP_WAITING' },
      source: null,
      waitUntil: waitUntilNoSource,
    });
    onMessage?.({
      data: { type: 'SKIP_WAITING' },
      source: { url: '' },
      waitUntil: waitUntilNoSource,
    });
    onMessage?.({
      data: { type: 'SKIP_WAITING' },
      waitUntil: waitUntilNoSource,
    });
    expect(skipWaiting).not.toHaveBeenCalled();
    expect(waitUntilNoSource).not.toHaveBeenCalled();

    // Out-of-scope sibling app on same origin must NOT trigger skipWaiting
    const waitUntilEvil = vi.fn();
    onMessage?.({
      data: { type: 'SKIP_WAITING' },
      source: { url: 'https://astaruch.github.io/other-app/' },
      waitUntil: waitUntilEvil,
    });
    expect(skipWaiting).not.toHaveBeenCalled();
    expect(waitUntilEvil).not.toHaveBeenCalled();

    // Same-scope client triggers skipWaiting wrapped in event.waitUntil
    const waitUntilOk = vi.fn();
    onMessage?.({
      data: { type: 'SKIP_WAITING' },
      source: { url: 'https://astaruch.github.io/rozdelmudro/#/t/trip_1' },
      waitUntil: waitUntilOk,
    });
    expect(skipWaiting).toHaveBeenCalledTimes(1);
    expect(waitUntilOk).toHaveBeenCalledTimes(1);
  });

  it('renders AccountSettingsView About diagnostics unconditionally with version inside collapsed details and disables wipe during app update', () => {
    const localRepo = createLocalRepository({ uidOverride: '' });
    render(
      <ThemeProvider>
        <I18nProvider>
          <SyncProvider repository={localRepo}>
            <AccountSettingsView isUpdatingApp={true} />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    const disclosure = screen.getByTestId('account-diagnostics-disclosure');
    expect(disclosure).toBeInTheDocument();
    expect(screen.getByTestId('app-version-row')).toHaveTextContent(EXPECTED_APP_VERSION);
    expect(screen.queryByTestId('account-uid-row')).not.toBeInTheDocument();
    expect(screen.getByTestId('wipe-device-cache')).toBeDisabled();
  });

  it('disables standalone DeviceSafetyCard wipe button during app update', () => {
    render(
      <I18nProvider>
        <DeviceSafetyCard
          uid=""
          isAnonymous={true}
          supportsAccountLinking={false}
          isOnline={true}
          isSyncing={false}
          isUpdatingApp={true}
          totalQueuedCount={0}
          totalConflictsCount={0}
          onSyncNow={async () => undefined}
          onOpenConflictModal={() => undefined}
          onWipeDeviceAndSignOut={async () => ({ fullyCleared: true })}
          onWipeAttempted={() => undefined}
          onWipeCompleted={() => undefined}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId('wipe-device-cache')).toBeDisabled();
  });

  it('renders calm Update banner without version jargon, guards draft confirm against double-click/Enter-Enter, and restores focus', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    try {
      const applySpy = vi.fn();
      const dismissSpy = vi.fn();
      let hasDraft = true;

      render(
        <I18nProvider>
          <AppStatusBanners
            route="add"
            activeTrip={null}
            hasPendingInvite={false}
            isReadOnlyDemo={false}
            showAppUpdateBanner={true}
            isUpdatingApp={false}
            canReloadAppNow={true}
            hasUnsavedExpenseDraft={() => hasDraft}
            onApplyAppUpdate={applySpy}
            onDismissAppUpdate={dismissSpy}
            showTopMissingPaymentBanner={false}
            showGuestWelcomeStrip={false}
            guestWelcomeName=""
            owedToMeTotalMinor={0}
            pendingAnonymousTransfer={null}
            globalMergeBusy={false}
            globalMergeError={null}
            autoReturnBanner={null}
            onDemoCreateOwnTrip={() => undefined}
            onOpenMissingPaymentSetup={() => undefined}
            onDismissMissingPaymentBanner={() => undefined}
            onOpenProfileFromWelcome={() => undefined}
            onDismissGuestWelcome={() => undefined}
            onGlobalMergeDecision={async () => undefined}
            onDismissAutoReturnBanner={() => undefined}
          />
        </I18nProvider>,
      );

      const banner = screen.getByTestId('app-update-banner');
      expect(banner.textContent).not.toContain(EXPECTED_APP_VERSION);
      expect(banner.textContent).not.toMatch(/\b\d+\.\d+\.\d+\b/);
      expect(banner).toHaveAttribute('role', 'region');
      expect(banner.querySelector('p[role="status"]')).toBeInTheDocument();

      // With draft active, first click opens inline warning confirmation and focuses Cancel (never reusing Apply node)
      const initialApplyBtn = screen.getByTestId('app-update-apply-btn');
      initialApplyBtn.focus();
      fireEvent.click(initialApplyBtn);
      expect(applySpy).not.toHaveBeenCalled();

      const confirmBtn = screen.getByTestId('app-update-confirm-draft-btn');
      const cancelBtn = screen.getByTestId('app-update-cancel-draft-btn');
      expect(confirmBtn).not.toBe(initialApplyBtn);
      expect(document.activeElement).toBe(cancelBtn);
      expect(banner.className).toContain('bg-[var(--rm-warn-bg)]');
      expect(banner.querySelector('p[role="alert"]')).toBeInTheDocument();

      // Immediate double-click (< 400ms) on Confirm is absorbed without discarding the draft
      fireEvent.click(confirmBtn);
      expect(applySpy).not.toHaveBeenCalled();
      expect(screen.getByTestId('app-update-confirm-draft-btn')).toBeInTheDocument();

      // Pressing Enter/click on focused Cancel returns cleanly to Apply (never landing on Later)
      fireEvent.click(document.activeElement as HTMLElement);
      expect(applySpy).not.toHaveBeenCalled();
      const restoredApplyBtn = screen.getByTestId('app-update-apply-btn');
      expect(document.activeElement).toBe(restoredApplyBtn);

      // Deliberate confirm after arm delay (>= 400ms) triggers reload
      fireEvent.click(restoredApplyBtn);
      vi.advanceTimersByTime(450);
      fireEvent.click(screen.getByTestId('app-update-confirm-draft-btn'));
      expect(applySpy).toHaveBeenCalledTimes(1);

      // Without draft, Apply triggers immediately
      hasDraft = false;
      fireEvent.click(screen.getByTestId('app-update-apply-btn'));
      expect(applySpy).toHaveBeenCalledTimes(2);

      fireEvent.click(screen.getByTestId('app-update-dismiss-btn'));
      expect(dismissSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows explicit offline/online QR error recovery in TripInviteCard while keeping Copy Link visible', async () => {
    const loadSpy = await import('../pwa/loadLazyChunk');
    const stub = vi
      .spyOn(loadSpy, 'loadLazyChunk')
      .mockRejectedValueOnce(new loadSpy.LazyChunkLoadError('stale chunk 404'))
      .mockResolvedValueOnce({
        renderQrSvgDataUrl: async () => 'data:image/svg+xml;base64,PHN2Zy8+',
      });
    const reloadSpy = vi.fn();

    render(
      <I18nProvider>
        <TripInviteCard
          tripId="trip_1"
          tripName="Tatry"
          inviteUrl="https://astaruch.github.io/rozdelmudro/#/t/trip_1?k=secret_123456"
          isAdmin={true}
          isOnline={true}
          onRotateInviteSecret={async () => undefined}
          onReloadApp={reloadSpy}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId('toggle-invite-qr'));
    expect(await screen.findByTestId('invite-qr-error')).toBeInTheDocument();
    expect(screen.getByTestId('copy-invite-link')).toBeVisible();
    expect(screen.getByTestId('invite-qr-reload-btn')).toBeVisible();

    fireEvent.click(screen.getByTestId('invite-qr-reload-btn'));
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    // Retrying recovers when chunk loads cleanly
    fireEvent.click(screen.getByTestId('invite-qr-retry-btn'));
    expect(await screen.findByTestId('invite-qr-img')).toBeInTheDocument();
    expect(stub).toHaveBeenCalledTimes(2);
  });

  it('hides PaymentModal loading box on chunk failure, shows copyable IBAN fallback, and preserves error across Mark as Paid', async () => {
    const loadSpy = await import('../pwa/loadLazyChunk');
    vi.spyOn(loadSpy, 'loadLazyChunk').mockRejectedValue(
      new loadSpy.LazyChunkLoadError('stale payments chunk'),
    );
    const markPaidSpy = vi.fn(async () => {
      throw new Error('simulated mark paid failure');
    });

    render(
      <I18nProvider>
        <PaymentModal
          transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 2500 }}
          fromMemberName="Adam"
          toMemberName="Petra"
          tripName="Tatry"
          baseCurrency="EUR"
          recipientProfile={{
            memberId: 'm2',
            iban: 'SK3112000000198742637541',
            holderName: 'Petra Test',
            configuredByOwner: true,
            updatedAtIso: '2026-12-15T10:00:00.000Z',
          }}
          isOnline={true}
          onClose={() => undefined}
          onMarkPaid={markPaidSpy}
          onReloadApp={() => undefined}
        />
      </I18nProvider>,
    );

    const helpersErr = await screen.findByTestId('payment-helpers-error');
    expect(helpersErr).toBeInTheDocument();
    // Never repeat the "failed to load" sentence twice
    expect(helpersErr.textContent).not.toMatch(/Failed to load payment QR helpers\.\s+The payment QR helper could not be loaded/i);
    expect(helpersErr.textContent).not.toMatch(/Nepodarilo sa načítať platobný QR kód\.\s+Platobný QR kód sa nepodarilo načítať/i);
    expect(screen.queryByTestId('payment-modal-loading')).not.toBeInTheDocument();
    expect(screen.getByTestId('payment-fallback-iban-display')).toHaveTextContent(
      'SK31 1200 0000 1987 4263 7541',
    );
    expect(screen.getByTestId('payment-fallback-copy-iban')).toBeVisible();

    // Clicking Mark as Paid sets action errorMsg without erasing payment-helpers-error or reviving loading box
    fireEvent.click(screen.getByTestId('payment-modal-mark-paid'));
    expect(await screen.findByTestId('payment-modal-error')).toBeInTheDocument();
    expect(screen.getByTestId('payment-helpers-error')).toBeInTheDocument();
    expect(screen.queryByTestId('payment-modal-loading')).not.toBeInTheDocument();
  });

  it('SyncContext.canReloadSafelyNow blocks synchronously at t=0ms during rotateInviteSecret and wipeDeviceAndSignOut', async () => {
    const baseRepo = createLocalRepository();
    let resolveRotate!: (val: { inviteSecret: string; inviteUrl: string }) => void;
    let resolveWipe!: (val: { fullyCleared: boolean; remainingDbNames: string[] }) => void;

    const repo = {
      ...baseRepo,
      rotateInviteSecret: vi.fn(
        () =>
          new Promise<{ inviteSecret: string; inviteUrl: string }>((resolve) => {
            resolveRotate = resolve;
          }),
      ),
      wipeAndSignOut: vi.fn(
        () =>
          new Promise<{ fullyCleared: boolean; remainingDbNames: string[] }>((resolve) => {
            resolveWipe = resolve;
          }),
      ),
    };

    let syncCtx: SyncContextValue | null = null;
    function SyncProbe() {
      syncCtx = useSync();
      return <div data-testid="sync-probe-wiping">{String(syncCtx.isWiping)}</div>;
    }

    render(
      <I18nProvider>
        <SyncProvider repository={repo}>
          <SyncProbe />
        </SyncProvider>
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(syncCtx).not.toBeNull();
      expect(syncCtx?.canReloadSafelyNow()).toBe(true);
    });

    // 1. rotateInviteSecret blocks synchronously at t=0ms (before the 150ms visual isAsyncBusy delay)
    let rotatePromise!: Promise<unknown>;
    act(() => {
      rotatePromise = syncCtx!.rotateInviteSecret('trip-1');
    });
    expect(syncCtx!.canReloadSafelyNow()).toBe(false);
    expect(syncCtx!.isAsyncBusy).toBe(false);

    await act(async () => {
      resolveRotate({
        inviteSecret: 'new-secret-123',
        inviteUrl: 'https://example.com/#/t/trip-1?k=new-secret-123',
      });
      await rotatePromise;
    });
    expect(syncCtx!.canReloadSafelyNow()).toBe(true);

    // 2. wipeDeviceAndSignOut blocks synchronously at t=0ms via live isWipingRef
    let wipePromise!: Promise<unknown>;
    act(() => {
      wipePromise = syncCtx!.wipeDeviceAndSignOut();
    });
    expect(syncCtx!.canReloadSafelyNow()).toBe(false);
    expect(screen.getByTestId('sync-probe-wiping')).toHaveTextContent('true');

    await act(async () => {
      resolveWipe({
        fullyCleared: true,
        remainingDbNames: [],
      });
      await wipePromise;
    });
    expect(syncCtx!.canReloadSafelyNow()).toBe(true);
    expect(screen.getByTestId('sync-probe-wiping')).toHaveTextContent('false');
  });

  it('revokeBrowserPushSubscription always runs read-only W3C pushManager unsubscribe when deleteToken rejects without calling register()', async () => {
    const unsubscribeSpy = vi.fn(async () => true);
    const registerSpy = vi.fn();
    const expectedScope = new URL('/', window.location.origin).href;
    const getRegistrationSpy = vi.fn(async () => ({
      scope: expectedScope,
      pushManager: {
        getSubscription: async () => ({
          unsubscribe: unsubscribeSpy,
        }),
      },
    }));

    const originalSw = navigator.serviceWorker;
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: getRegistrationSpy,
        register: registerSpy,
      },
    });

    try {
      const fakeApp = {} as Parameters<typeof revokeBrowserPushSubscription>[0];
      const result = await revokeBrowserPushSubscription(fakeApp, async () => ({
        isSupported: async () => true,
        getMessaging: () => ({}) as never,
        deleteToken: async () => {
          throw new Error('Failed to register /firebase-messaging-sw.js');
        },
      }) as unknown as typeof import('firebase/messaging'));

      expect(result.sdkRevoked).toBe(false);
      expect(result.w3cUnsubscribed).toBe(true);
      expect(unsubscribeSpy).toHaveBeenCalledTimes(1);
      expect(registerSpy).not.toHaveBeenCalled();

      // Root/foreign scope mismatch must be ignored
      getRegistrationSpy.mockResolvedValueOnce({
        scope: 'https://foreign.example/',
        pushManager: {
          getSubscription: async () => ({
            unsubscribe: unsubscribeSpy,
          }),
        },
      });
      const mismatched = await revokeBrowserPushSubscription(null);
      expect(mismatched.w3cUnsubscribed).toBe(false);
      expect(unsubscribeSpy).toHaveBeenCalledTimes(1);
      expect(registerSpy).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: originalSw,
      });
    }
  });

  it('PaymentModal manual fallback includes copyable Revolut @revtag and rejects bidi-tainted/invalid IBAN', async () => {
    const loadSpy = await import('../pwa/loadLazyChunk');
    vi.spyOn(loadSpy, 'loadLazyChunk').mockRejectedValue(
      new loadSpy.LazyChunkLoadError('stale payments chunk'),
    );

    // 1. Revolut-only recipient gets sanitized @revtag + Copy Amount, while bidi/whitespace-only holderName renders no empty row
    const writeTextSpy = vi.fn(async () => undefined);
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextSpy },
    });
    try {
      const { unmount } = render(
        <I18nProvider>
          <PaymentModal
            transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 1500 }}
            fromMemberName="Adam"
            toMemberName="Petra"
            tripName="Tatry"
            baseCurrency="EUR"
            recipientProfile={{
              memberId: 'm2',
              revtag: '@petra_revolut',
              holderName: '\u202E   \u200B',
              configuredByOwner: true,
              updatedAtIso: '2026-12-15T10:00:00.000Z',
            }}
            isOnline={true}
            onClose={() => undefined}
            onMarkPaid={async () => undefined}
            onReloadApp={() => undefined}
          />
        </I18nProvider>,
      );

      expect(await screen.findByTestId('payment-manual-fallback')).toBeInTheDocument();
      expect(screen.getByTestId('payment-fallback-revtag-display')).toHaveTextContent(
        '@petra_revolut',
      );
      expect(screen.getByTestId('payment-fallback-copy-revtag')).toBeVisible();
      expect(screen.getByTestId('payment-fallback-note-display')).toHaveTextContent(
        'RozdelMudro: Adam - Tatry',
      );
      expect(screen.queryByTestId('payment-fallback-holder-display')).not.toBeInTheDocument();
      const copyAmountBtn = screen.getByTestId('payment-fallback-copy-amount');
      expect(copyAmountBtn).toBeVisible();
      fireEvent.click(copyAmountBtn);
      await waitFor(() => expect(writeTextSpy).toHaveBeenCalledWith('15.00'));
      writeTextSpy.mockClear();
      const copyNoteBtn = screen.getByTestId('payment-fallback-copy-note');
      expect(copyNoteBtn).toBeVisible();
      fireEvent.click(copyNoteBtn);
      await waitFor(() => expect(writeTextSpy).toHaveBeenCalledWith('RozdelMudro: Adam - Tatry'));
      unmount();

      // 1a. 0-decimal currency (HUF) copies whole minor units without shifting by 100x (R3-5)
      writeTextSpy.mockClear();
      const hufRender = render(
        <I18nProvider>
          <PaymentModal
            transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 4500 }}
            fromMemberName="Adam"
            toMemberName="Petra"
            tripName="Budapešť"
            baseCurrency="HUF"
            recipientProfile={{
              memberId: 'm2',
              revtag: '@petra_revolut',
              configuredByOwner: true,
              updatedAtIso: '2026-12-15T10:00:00.000Z',
            }}
            isOnline={true}
            onClose={() => undefined}
            onMarkPaid={async () => undefined}
            onReloadApp={() => undefined}
          />
        </I18nProvider>,
      );
      const hufCopyAmountBtn = await screen.findByTestId('payment-fallback-copy-amount');
      fireEvent.click(hufCopyAmountBtn);
      await waitFor(() => expect(writeTextSpy).toHaveBeenCalledWith('4500'));
      hufRender.unmount();

      // 1b. Non-CHF trip with TWINT recipient clarifies that fallback Copy Amount is in trip currency, while CHF trip omits the note (R3-6)
      const twintEur = render(
        <I18nProvider>
          <PaymentModal
            transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 1500 }}
            fromMemberName="Adam"
            toMemberName="Petra"
            tripName="Tatry"
            baseCurrency="EUR"
            recipientProfile={{
              memberId: 'm2',
              twintPhone: '+41791234567',
              configuredByOwner: true,
              updatedAtIso: '2026-12-15T10:00:00.000Z',
            }}
            isOnline={true}
            onClose={() => undefined}
            onMarkPaid={async () => undefined}
            onReloadApp={() => undefined}
          />
        </I18nProvider>,
      );
      const twintNote = await screen.findByTestId('payment-fallback-twint-currency-note');
      expect(twintNote).toHaveTextContent(/EUR/);
      expect(twintNote).toHaveTextContent(/CHF/);
      twintEur.unmount();

      const twintChf = render(
        <I18nProvider>
          <PaymentModal
            transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 1500 }}
            fromMemberName="Adam"
            toMemberName="Petra"
            tripName="Alpy"
            baseCurrency="CHF"
            recipientProfile={{
              memberId: 'm2',
              twintPhone: '+41791234567',
              configuredByOwner: true,
              updatedAtIso: '2026-12-15T10:00:00.000Z',
            }}
            isOnline={true}
            onClose={() => undefined}
            onMarkPaid={async () => undefined}
            onReloadApp={() => undefined}
          />
        </I18nProvider>,
      );
      expect(await screen.findByTestId('payment-manual-fallback')).toBeInTheDocument();
      expect(screen.queryByTestId('payment-fallback-twint-currency-note')).not.toBeInTheDocument();
      twintChf.unmount();
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: origClipboard,
      });
    }

    // 2. Bidi-tainted IBAN is rejected (never rendered or copied)
    const bidiRender = render(
      <I18nProvider>
        <PaymentModal
          transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 1500 }}
          fromMemberName="Adam"
          toMemberName="Petra"
          tripName="Tatry"
          baseCurrency="EUR"
          recipientProfile={{
            memberId: 'm2',
            iban: 'SK31\u202E12000000198742637541',
            configuredByOwner: true,
            updatedAtIso: '2026-12-15T10:00:00.000Z',
          }}
          isOnline={true}
          onClose={() => undefined}
          onMarkPaid={async () => undefined}
          onReloadApp={() => undefined}
        />
      </I18nProvider>,
    );

    expect(await screen.findByTestId('payment-fallback-invalid')).toBeInTheDocument();
    expect(screen.queryByTestId('payment-manual-fallback')).not.toBeInTheDocument();
    expect(screen.queryByTestId('payment-fallback-iban-display')).not.toBeInTheDocument();
    expect(screen.queryByTestId('payment-fallback-copy-iban')).not.toBeInTheDocument();
    bidiRender.unmount();

    // 3. Bad Mod-97 IBAN is also rejected in fallback mode
    render(
      <I18nProvider>
        <PaymentModal
          transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 1500 }}
          fromMemberName="Adam"
          toMemberName="Petra"
          tripName="Tatry"
          baseCurrency="EUR"
          recipientProfile={{
            memberId: 'm2',
            iban: 'SK8911000000002612345678',
            configuredByOwner: true,
            updatedAtIso: '2026-12-15T10:00:00.000Z',
          }}
          isOnline={true}
          onClose={() => undefined}
          onMarkPaid={async () => undefined}
          onReloadApp={() => undefined}
        />
      </I18nProvider>,
    );

    expect(await screen.findByTestId('payment-fallback-invalid')).toBeInTheDocument();
    expect(screen.queryByTestId('payment-fallback-iban-display')).not.toBeInTheDocument();
  });

  it('auto-retries offline QR & payment chunk failures once when isOnline returns true', async () => {
    const loadSpy = await import('../pwa/loadLazyChunk');

    // 1. TripInviteCard offline -> online auto-retry renders QR automatically without flashing red error
    const inviteStub = vi
      .spyOn(loadSpy, 'loadLazyChunk')
      .mockRejectedValueOnce(new loadSpy.LazyChunkLoadError('offline chunk'))
      .mockResolvedValueOnce({
        renderQrSvgDataUrl: async () => 'data:image/svg+xml;base64,PHN2Zy8+',
      });

    const { rerender, unmount } = render(
      <I18nProvider>
        <TripInviteCard
          tripId="trip-offline-1"
          tripName="Tatry"
          inviteUrl="https://example.com/#/t/trip-offline-1?k=secret123"
          isAdmin={false}
          isOnline={false}
          onRotateInviteSecret={async () => undefined}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId('toggle-invite-qr'));
    expect(await screen.findByTestId('invite-qr-offline')).toBeInTheDocument();

    rerender(
      <I18nProvider>
        <TripInviteCard
          tripId="trip-offline-1"
          tripName="Tatry"
          inviteUrl="https://example.com/#/t/trip-offline-1?k=secret123"
          isAdmin={false}
          isOnline={true}
          onRotateInviteSecret={async () => undefined}
        />
      </I18nProvider>,
    );

    expect(await screen.findByTestId('invite-qr-img')).toBeInTheDocument();
    expect(screen.queryByTestId('invite-qr-error')).not.toBeInTheDocument();
    expect(inviteStub).toHaveBeenCalledTimes(2);
    inviteStub.mockRestore();
    unmount();

    // 2. PaymentModal offline -> online auto-retry loads payment helpers automatically
    const realPaymentsMod = await import('../domain/payments');
    const payStub = vi
      .spyOn(loadSpy, 'loadLazyChunk')
      .mockRejectedValueOnce(new loadSpy.LazyChunkLoadError('offline payments chunk'))
      .mockResolvedValueOnce(realPaymentsMod);

    const payRender = render(
      <I18nProvider>
        <PaymentModal
          transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 1500 }}
          fromMemberName="Adam"
          toMemberName="Petra"
          tripName="Tatry"
          baseCurrency="EUR"
          recipientProfile={{
            memberId: 'm2',
            revtag: '@petra_revolut',
            configuredByOwner: true,
            updatedAtIso: '2026-12-15T10:00:00.000Z',
          }}
          isOnline={false}
          onClose={() => undefined}
          onMarkPaid={async () => undefined}
        />
      </I18nProvider>,
    );

    expect(await screen.findByTestId('payment-helpers-offline')).toBeInTheDocument();

    payRender.rerender(
      <I18nProvider>
        <PaymentModal
          transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 1500 }}
          fromMemberName="Adam"
          toMemberName="Petra"
          tripName="Tatry"
          baseCurrency="EUR"
          recipientProfile={{
            memberId: 'm2',
            revtag: '@petra_revolut',
            configuredByOwner: true,
            updatedAtIso: '2026-12-15T10:00:00.000Z',
          }}
          isOnline={true}
          onClose={() => undefined}
          onMarkPaid={async () => undefined}
        />
      </I18nProvider>,
    );

    await waitFor(() => {
      expect(screen.queryByTestId('payment-helpers-error')).not.toBeInTheDocument();
      expect(screen.queryByTestId('payment-helpers-offline')).not.toBeInTheDocument();
    });
    expect(payStub).toHaveBeenCalledTimes(2);
    payStub.mockRestore();
    payRender.unmount();

    // 3. Stale-online failure (isOnline=true -> false -> true) also auto-retries on reconnect
    const delayedInviteStub = vi
      .spyOn(loadSpy, 'loadLazyChunk')
      .mockRejectedValueOnce(new loadSpy.LazyChunkLoadError('stale online disconnect'))
      .mockResolvedValueOnce({
        renderQrSvgDataUrl: async () => 'data:image/svg+xml;base64,PHN2Zy8+',
      });
    const delayedInvite = render(
      <I18nProvider>
        <TripInviteCard
          tripId="trip-offline-2"
          tripName="Tatry"
          inviteUrl="https://example.com/#/t/trip-offline-2?k=secret456"
          isAdmin={false}
          isOnline={true}
          onRotateInviteSecret={async () => undefined}
        />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId('toggle-invite-qr'));
    expect(await screen.findByTestId('invite-qr-error')).toBeInTheDocument();
    delayedInvite.rerender(
      <I18nProvider>
        <TripInviteCard
          tripId="trip-offline-2"
          tripName="Tatry"
          inviteUrl="https://example.com/#/t/trip-offline-2?k=secret456"
          isAdmin={false}
          isOnline={false}
          onRotateInviteSecret={async () => undefined}
        />
      </I18nProvider>,
    );
    expect(await screen.findByTestId('invite-qr-offline')).toBeInTheDocument();
    delayedInvite.rerender(
      <I18nProvider>
        <TripInviteCard
          tripId="trip-offline-2"
          tripName="Tatry"
          inviteUrl="https://example.com/#/t/trip-offline-2?k=secret456"
          isAdmin={false}
          isOnline={true}
          onRotateInviteSecret={async () => undefined}
        />
      </I18nProvider>,
    );
    expect(await screen.findByTestId('invite-qr-img')).toBeInTheDocument();
    expect(delayedInviteStub).toHaveBeenCalledTimes(2);
    delayedInviteStub.mockRestore();
    delayedInvite.unmount();

    const delayedPayStub = vi
      .spyOn(loadSpy, 'loadLazyChunk')
      .mockRejectedValueOnce(new loadSpy.LazyChunkLoadError('stale online pay disconnect'))
      .mockResolvedValueOnce(realPaymentsMod);
    const delayedPay = render(
      <I18nProvider>
        <PaymentModal
          transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 1500 }}
          fromMemberName="Adam"
          toMemberName="Petra"
          tripName="Tatry"
          baseCurrency="EUR"
          recipientProfile={{
            memberId: 'm2',
            revtag: '@petra_revolut',
            configuredByOwner: true,
            updatedAtIso: '2026-12-15T10:00:00.000Z',
          }}
          isOnline={true}
          onClose={() => undefined}
          onMarkPaid={async () => undefined}
        />
      </I18nProvider>,
    );
    expect(await screen.findByTestId('payment-helpers-error')).toBeInTheDocument();
    delayedPay.rerender(
      <I18nProvider>
        <PaymentModal
          transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 1500 }}
          fromMemberName="Adam"
          toMemberName="Petra"
          tripName="Tatry"
          baseCurrency="EUR"
          recipientProfile={{
            memberId: 'm2',
            revtag: '@petra_revolut',
            configuredByOwner: true,
            updatedAtIso: '2026-12-15T10:00:00.000Z',
          }}
          isOnline={false}
          onClose={() => undefined}
          onMarkPaid={async () => undefined}
        />
      </I18nProvider>,
    );
    expect(await screen.findByTestId('payment-helpers-offline')).toBeInTheDocument();
    delayedPay.rerender(
      <I18nProvider>
        <PaymentModal
          transfer={{ fromMemberId: 'm1', toMemberId: 'm2', amountMinor: 1500 }}
          fromMemberName="Adam"
          toMemberName="Petra"
          tripName="Tatry"
          baseCurrency="EUR"
          recipientProfile={{
            memberId: 'm2',
            revtag: '@petra_revolut',
            configuredByOwner: true,
            updatedAtIso: '2026-12-15T10:00:00.000Z',
          }}
          isOnline={true}
          onClose={() => undefined}
          onMarkPaid={async () => undefined}
        />
      </I18nProvider>,
    );
    await waitFor(() => {
      expect(screen.queryByTestId('payment-helpers-error')).not.toBeInTheDocument();
      expect(screen.queryByTestId('payment-helpers-offline')).not.toBeInTheDocument();
    });
    expect(delayedPayStub).toHaveBeenCalledTimes(2);
  });

  it('ignores ?lang= and arbitrary share query params in Workbox precache matching and throttles non-SW HTML probes on resume', async () => {
    expect(PRECACHE_IGNORE_URL_PARAMS.some((re) => re.test('lang'))).toBe(true);
    expect(PRECACHE_IGNORE_URL_PARAMS.some((re) => re.test('utm_source'))).toBe(true);
    expect(PRECACHE_IGNORE_URL_PARAMS.some((re) => re.test('fbclid'))).toBe(true);
    expect(PRECACHE_IGNORE_URL_PARAMS.some((re) => re.test('gclid'))).toBe(true);
    expect(PRECACHE_IGNORE_URL_PARAMS.some((re) => re.test('igsh'))).toBe(true);
    expect(PRECACHE_IGNORE_URL_PARAMS.some((re) => re.test('si'))).toBe(true);
    expect(PRECACHE_IGNORE_URL_PARAMS.some((re) => re.test('ref'))).toBe(true);

    let now = 1_700_000_000_000;
    const storage = createMemoryStorage();
    const fetchSpy = vi.fn(async (_url: RequestInfo | URL) => makeHtmlResponse('build1111111'));
    const mgr = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      isDev: false,
      getRunningBuildId: () => 'build1111111',
      getLocation: () => ({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '?lang=en',
      }),
      getNavigator: () => ({ onLine: true }) as unknown as Navigator,
      getStorage: () => storage,
      fetchFn: fetchSpy as unknown as typeof fetch,
      nowFn: () => now,
      throttleMs: 300_000,
    });

    // Initial check runs once
    await mgr.checkForUpdate();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Subsequent non-forced check inside 5-min window skips network probe when no SW controller exists
    now += 30_000;
    await mgr.checkForUpdate();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Forced check (e.g. chunk load error) still probes immediately
    await mgr.checkForUpdate({ force: true });
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // After throttle expires, non-forced check probes again
    now += 305_000;
    await mgr.checkForUpdate();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('guards unsaved New Trip and dirty inline payment forms before applying an app update', async () => {
    // 1. GlobalPaymentCard marks form dirty only when values differ from saved template
    const { unmount: unmountGlobal } = render(
      <I18nProvider>
        <GlobalPaymentCard
          savedPaymentTemplate={{}}
          activeWorkspace={null}
          isAnonymous={true}
          supportsAccountLinking={false}
          wipeResetCount={0}
          onSaveSavedPaymentTemplate={async (tpl) => tpl}
          onSyncGlobalPaymentsToActiveTrips={async () => ({
            updatedCount: 0,
            preservedCustomCount: 0,
          })}
          onApplySavedPaymentsToActiveTrips={async () => 0}
          onOpenCreateAccount={() => undefined}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId('wallet-setup-payments-btn'));
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).toBeNull();
    fireEvent.change(screen.getByTestId('global-payment-iban-input'), {
      target: { value: 'SK3112000000198742637541' },
    });
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).not.toBeNull();
    fireEvent.click(screen.getByTestId('cancel-edit-global-payments-btn'));
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).toBeNull();
    unmountGlobal();

    // 2. TripMySettingsCard marks first-time inline payment form dirty when edited
    const { unmount: unmountTripSettings } = render(
      <I18nProvider>
        <TripMySettingsCard
          tripId="trip-1"
          myMember={{
            id: 'm1',
            nickname: 'Adam',
            claimedByUids: ['local-uid'],
            protectionMode: 'open',
            accountOwnerUid: null,
            isLocked: false,
            isArchived: false,
            createdAtIso: '2026-12-15T10:00:00.000Z',
          }}
          accountDisplayName="Adam"
          myServerPaymentProfile={undefined}
          savedPaymentTemplate={{}}
          notificationPrefs={{
            addedInvolvingMe: true,
            editedInvolvingMe: true,
            settledWithMe: true,
            allTripActivity: false,
            mutedTripIds: [],
            hideLockScreenAmounts: false,
          }}
          paymentSectionRef={{ current: null }}
          onRenameTripMember={async () => undefined}
          onUpdateGlobalDisplayName={async () => undefined}
          onSavePaymentProfile={async () => null}
          onDeletePaymentProfile={async () => undefined}
          onSetOrVerifyMemberPin={async () => undefined}
          onSaveNotificationPreferences={async () => undefined}
        />
      </I18nProvider>,
    );

    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).toBeNull();
    fireEvent.change(screen.getByTestId('payment-iban-input'), {
      target: { value: 'SK3112000000198742637541' },
    });
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).not.toBeNull();
    unmountTripSettings();

    // 3. App-level Update click intercepts a half-filled New Trip form with draft confirmation
    const readyState = {
      updateAvailable: true,
      dismissed: false,
      isReloading: false,
      detectedBuildId: 'build2222222',
    };
    vi.spyOn(appUpdateManager, 'start').mockReturnValue(() => undefined);
    vi.spyOn(appUpdateManager, 'getState').mockReturnValue(readyState);
    vi.spyOn(appUpdateManager, 'subscribe').mockReturnValue(() => undefined);
    const requestReloadSpy = vi
      .spyOn(appUpdateManager, 'requestReload')
      .mockReturnValue(true);

    const repo = createLocalRepository();
    render(
      <ThemeProvider>
        <I18nProvider>
          <SyncProvider repository={repo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(await screen.findByTestId('app-update-banner')).toBeInTheDocument();

    // Open New Trip and type a trip name
    fireEvent.click(screen.getByTestId('toggle-create-trip'));
    await screen.findByTestId('create-trip-form');
    const tripNameInput = document.getElementById('trip-name-input') as HTMLInputElement;
    expect(tripNameInput).not.toBeNull();
    fireEvent.change(tripNameInput, { target: { value: 'Taliansko 2026' } });

    // Clicking Update must prompt draft confirmation instead of reloading
    fireEvent.click(screen.getByTestId('app-update-apply-btn'));
    expect(screen.getByTestId('app-update-confirm-draft-btn')).toBeInTheDocument();
    expect(requestReloadSpy).not.toHaveBeenCalled();

    // Closing New Trip removes the draft so Update proceeds directly
    fireEvent.click(screen.getByTestId('app-update-cancel-draft-btn'));
    fireEvent.click(screen.getByTestId('toggle-create-trip'));
    fireEvent.click(screen.getByTestId('app-update-apply-btn'));
    expect(requestReloadSpy).toHaveBeenCalledTimes(1);

    // Dirty Global Payment form on Profil also triggers draft confirmation
    fireEvent.click(screen.getByTestId('header-account-btn'));
    fireEvent.click(await screen.findByTestId('wallet-setup-payments-btn'));
    fireEvent.change(screen.getByTestId('global-payment-iban-input'), {
      target: { value: 'SK3112000000198742637541' },
    });
    fireEvent.click(screen.getByTestId('app-update-apply-btn'));
    expect(screen.getByTestId('app-update-confirm-draft-btn')).toBeInTheDocument();
    expect(requestReloadSpy).toHaveBeenCalledTimes(1);
  });

  it('requires exact SW scope equality so a root-scope worker cannot hijack /rozdelmudro/sw.js registration', async () => {
    expect(
      isExactServiceWorkerScope(
        'https://astaruch.github.io/',
        '/rozdelmudro/',
        'https://astaruch.github.io',
      ),
    ).toBe(false);
    expect(
      isExactServiceWorkerScope(
        'https://astaruch.github.io/rozdelmudro/',
        '/rozdelmudro/',
        'https://astaruch.github.io',
      ),
    ).toBe(true);
    expect(isExactServiceWorkerScope(undefined, '/rozdelmudro/', 'https://astaruch.github.io')).toBe(
      false,
    );

    const rootWorker = {
      scope: 'https://astaruch.github.io/',
      update: vi.fn(async () => undefined),
    };
    const appWorker = {
      scope: 'https://astaruch.github.io/rozdelmudro/',
      update: vi.fn(async () => undefined),
    };
    const getRegistrationSpy = vi.fn(async () => rootWorker);
    const registerSpy = vi.fn(async () => appWorker);

    const mgr = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      isDev: false,
      getRunningBuildId: () => 'build1111111',
      getLocation: () => ({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '',
      }),
      getNavigator: () =>
        ({
          onLine: true,
          serviceWorker: {
            getRegistration: getRegistrationSpy,
            register: registerSpy,
          },
        }) as unknown as Navigator,
      getStorage: () => createMemoryStorage(),
      fetchFn: vi.fn(async () => makeHtmlResponse('build1111111')) as unknown as typeof fetch,
    });

    const reg = await mgr.ensureRegistration();
    expect(getRegistrationSpy).toHaveBeenCalledWith('/rozdelmudro/');
    expect(registerSpy).toHaveBeenCalledWith('/rozdelmudro/sw.js', {
      scope: '/rozdelmudro/',
      updateViaCache: 'none',
    });
    expect(reg).toBe(appWorker);
  });

  it('clears stale unregistered swRegistration on update() failure and honors { force: true } mid-flight', async () => {
    // 1. Stale registration whose update() rejects after worker unregistration clears cache and re-registers
    let staleRegActive: object | null = {};
    const staleUpdateSpy = vi.fn(async () => {
      staleRegActive = null;
      throw new Error('InvalidStateError: registration unregistered');
    });
    const freshUpdateSpy = vi.fn(async () => undefined);
    const staleReg = {
      scope: 'https://astaruch.github.io/rozdelmudro/',
      get active() {
        return staleRegActive;
      },
      installing: null,
      waiting: null,
      update: staleUpdateSpy,
    };
    const freshReg = {
      scope: 'https://astaruch.github.io/rozdelmudro/',
      active: {},
      installing: null,
      waiting: null,
      update: freshUpdateSpy,
    };
    const getRegistrationSpy = vi
      .fn()
      .mockResolvedValueOnce(staleReg)
      .mockResolvedValueOnce(undefined);
    const registerSpy = vi.fn(async () => freshReg);

    const mgr1 = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      isDev: false,
      getRunningBuildId: () => 'build1111111',
      getLocation: () => ({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '',
      }),
      getNavigator: () =>
        ({
          onLine: true,
          serviceWorker: {
            controller: {},
            getRegistration: getRegistrationSpy,
            register: registerSpy,
          },
        }) as unknown as Navigator,
      getStorage: () => createMemoryStorage(),
      fetchFn: vi.fn(async () => makeHtmlResponse('build1111111')) as unknown as typeof fetch,
    });

    // First forced check hits staleReg.update() -> throws while active=null -> clears cached registration
    await mgr1.checkForUpdate({ force: true });
    expect(staleUpdateSpy).toHaveBeenCalledTimes(1);
    expect(registerSpy).not.toHaveBeenCalled();

    // Next forced check re-resolves & registers fresh worker and calls freshReg.update()
    await mgr1.checkForUpdate({ force: true });
    expect(registerSpy).toHaveBeenCalledTimes(1);
    expect(freshUpdateSpy).toHaveBeenCalledTimes(1);

    // 2. Forced check arriving while a throttled non-forced check is in flight runs a fresh forced check
    let resolveFirstFetch!: (res: Response) => void;
    let fetchCount = 0;
    const swUpdate2 = vi.fn(async () => undefined);
    const storage2 = createMemoryStorage();
    const now = 1_700_000_000_000;
    storage2.setItem(getUpdateThrottleStorageKey('/rozdelmudro/'), String(now));

    const mgr2 = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      isDev: false,
      getRunningBuildId: () => 'build1111111',
      getLocation: () => ({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '',
      }),
      getNavigator: () =>
        ({
          onLine: true,
          serviceWorker: {
            controller: {},
            getRegistration: vi.fn(async () => ({
              scope: 'https://astaruch.github.io/rozdelmudro/',
              active: {},
              installing: null,
              waiting: null,
              update: swUpdate2,
            })),
            register: vi.fn(),
          },
        }) as unknown as Navigator,
      getStorage: () => storage2,
      nowFn: () => now + 5_000, // inside 5-min throttle window
      fetchFn: vi.fn(() => {
        fetchCount += 1;
        if (fetchCount === 1) {
          return new Promise<Response>((res) => {
            resolveFirstFetch = res;
          });
        }
        return Promise.resolve(makeHtmlResponse('build2222222'));
      }) as unknown as typeof fetch,
    });

    // Kick off non-forced (throttled) check: skips reg.update() and pauses on first fetch
    const nonForcedPromise = mgr2.checkForUpdate();
    await waitFor(() => {
      expect(fetchCount).toBe(1);
    });
    expect(swUpdate2).not.toHaveBeenCalled();

    // Mid-flight forced checks coalesce onto one queued forced check that DOES call reg.update()
    const forcedPromiseA = mgr2.checkForUpdate({ force: true });
    const forcedPromiseB = mgr2.checkForUpdate({ force: true });

    resolveFirstFetch(makeHtmlResponse('build1111111'));
    const [resNonForced, resForcedA, resForcedB] = await Promise.all([
      nonForcedPromise,
      forcedPromiseA,
      forcedPromiseB,
    ]);

    expect(resNonForced.updateAvailable).toBe(false);
    expect(swUpdate2).toHaveBeenCalledTimes(1);
    expect(fetchCount).toBe(2);
    expect(resForcedA).toEqual({ updateAvailable: true, targetBuildId: 'build2222222' });
    expect(resForcedB).toEqual({ updateAvailable: true, targetBuildId: 'build2222222' });
  });

  it('App gates Update reload on live sync/wipe/noSession/invite states and suppresses banner cleanly', async () => {
    await wipeAllLocalData();
    const readyState = {
      updateAvailable: true,
      dismissed: false,
      isReloading: false,
      detectedBuildId: 'build2222222',
    };
    vi.spyOn(appUpdateManager, 'start').mockReturnValue(() => undefined);
    vi.spyOn(appUpdateManager, 'getState').mockReturnValue(readyState);
    vi.spyOn(appUpdateManager, 'subscribe').mockReturnValue(() => undefined);
    // Execute the real canReloadSafelyNow predicate supplied by App!
    const reloadEvaluatedSpy = vi.fn();
    const requestReloadSpy = vi
      .spyOn(appUpdateManager, 'requestReload')
      .mockImplementation((canReloadNow) => {
        const allowed = canReloadNow();
        reloadEvaluatedSpy(allowed);
        return allowed;
      });

    let resolveSyncList: (() => void) | null = null;
    let blockNextList = false;
    let resolveWipe: ((val: { fullyCleared: boolean; remainingDbNames: string[] }) => void) | null =
      null;
    let wiped = false;

    const baseRepo = createLocalRepository();
    const createdTrip = await baseRepo.createTrip({
      name: 'Gate Check Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Petra'],
    });
    const repo = {
      ...baseRepo,
      mode: 'firebase' as const,
      getCurrentUid: () => (wiped ? '' : baseRepo.getCurrentUid()),
      listJoinedTrips: async () => {
        if (blockNextList) {
          blockNextList = false;
          await new Promise<void>((res) => {
            resolveSyncList = res;
          });
        }
        return baseRepo.listJoinedTrips();
      },
      wipeAndSignOut: () =>
        new Promise<{ fullyCleared: boolean; remainingDbNames: string[] }>((res) => {
          resolveWipe = (val) => {
            wiped = true;
            res(val);
          };
        }),
    };

    const { unmount } = render(
      <ThemeProvider>
        <I18nProvider>
          <SyncProvider repository={repo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(await screen.findByTestId('app-update-banner')).toBeInTheDocument();
    expect(screen.getByTestId('app-update-apply-btn')).toBeEnabled();

    // 1. In-flight sync disables Update button and blocks reload
    blockNextList = true;
    fireEvent.click(screen.getByTestId('manual-sync-btn'));
    await waitFor(() => {
      expect(resolveSyncList).not.toBeNull();
      expect(screen.getByTestId('app-update-apply-btn')).toBeDisabled();
    });
    fireEvent.click(screen.getByTestId('app-update-apply-btn'));
    expect(requestReloadSpy).not.toHaveBeenCalled();

    await act(async () => {
      resolveSyncList?.();
    });
    await waitFor(() => {
      expect(screen.getByTestId('app-update-apply-btn')).toBeEnabled();
    });
    fireEvent.click(screen.getByTestId('app-update-apply-btn'));
    expect(reloadEvaluatedSpy).toHaveBeenLastCalledWith(true);

    // 2. Starting Wipe hides Update banner synchronously and keeps it hidden in post-wipe noSession
    fireEvent.click(screen.getByTestId('header-account-btn'));
    expect(await screen.findByTestId('app-update-banner')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('wipe-device-cache'));
    fireEvent.click(await screen.findByTestId('confirm-wipe-device-btn'));

    await waitFor(() => {
      expect(resolveWipe).not.toBeNull();
      expect(screen.queryByTestId('app-update-banner')).not.toBeInTheDocument();
    });

    await act(async () => {
      resolveWipe?.({ fullyCleared: true, remainingDbNames: [] });
    });
    // Still hidden after wipe finishes in sessionMode === 'noSession'
    expect(screen.queryByTestId('app-update-banner')).not.toBeInTheDocument();
    unmount();

    // 2b. Revoked Firebase session (isNoSession=true even if getCurrentUid() is non-empty) also suppresses Update banner
    const revokedBaseRepo = createLocalRepository({ uidOverride: 'uid_revoked_banner' });
    const revokedRepo = {
      ...revokedBaseRepo,
      mode: 'firebase' as const,
      hasPersistedSignedInSession: () => true,
      getAccountStatus: vi.fn(async () => {
        throw new SyncEngineError('ACCOUNT_DISABLED', 'Revoked');
      }),
      listJoinedTripsWithMeta: vi.fn(async () => {
        throw new SyncEngineError('ACCOUNT_DISABLED', 'Revoked');
      }),
    };
    const revokedView = render(
      <ThemeProvider>
        <I18nProvider>
          <SyncProvider repository={revokedRepo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );
    expect(await screen.findByTestId('auth-revoked-notice')).toBeInTheDocument();
    expect(screen.queryByTestId('app-update-banner')).not.toBeInTheDocument();
    revokedView.unmount();

    // 3. Opening an invite link suppresses the Update banner while pendingInvite is active
    const inviteRepo = createLocalRepository({ uidOverride: 'uid_invite_viewer' });
    window.location.hash = `#/t/${createdTrip.trip.id}?k=${createdTrip.inviteSecret}`;
    render(
      <ThemeProvider>
        <I18nProvider>
          <SyncProvider repository={inviteRepo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(await screen.findByTestId('invite-join-view')).toBeInTheDocument();
    expect(screen.queryByTestId('app-update-banner')).not.toBeInTheDocument();
  });

  it('App hides Update banner during pendingAnonymousTransfer merge consent and ConflictReviewModal', async () => {
    await wipeAllLocalData();
    const readyState = {
      updateAvailable: true,
      dismissed: false,
      isReloading: false,
      detectedBuildId: 'build2222222',
    };
    vi.spyOn(appUpdateManager, 'start').mockReturnValue(() => undefined);
    vi.spyOn(appUpdateManager, 'getState').mockReturnValue(readyState);
    vi.spyOn(appUpdateManager, 'subscribe').mockReturnValue(() => undefined);

    // 1. ConflictReviewModal suppresses Update banner
    const conflictRepo = createLocalRepository();
    const created = await conflictRepo.createTrip({
      name: 'Conflict Banner Gate Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Martin'],
    });
    const ws = await conflictRepo.getTripWorkspace(created.trip.id);
    const adamId = ws.myMemberId!;
    const martinId = ws.members.find((m) => m.nickname === 'Martin')!.id;
    const serverExp = {
      id: 'exp_banner_conflict_1',
      tripId: created.trip.id,
      type: 'expense' as const,
      description: 'Server Lunch',
      expenseDate: '2026-12-15',
      payerMemberId: adamId,
      originalAmountMinor: 4000,
      originalCurrency: 'EUR' as const,
      baseAmountMinor: 4000,
      fxRateToBase: 1,
      fxRateSource: 'same-currency' as const,
      splitMode: 'equal' as const,
      splitInputs: { [adamId]: 1, [martinId]: 1 },
      splitsBaseMinorUnits: { [adamId]: 2000, [martinId]: 2000 },
      revision: 2,
      isDeleted: false,
      createdByMemberId: adamId,
      createdByUid: 'local-uid',
      updatedByMemberId: adamId,
      updatedByUid: 'local-uid',
      createdAtIso: '2026-12-15T09:00:00.000Z',
      updatedAtIso: '2026-12-15T10:00:00.000Z',
    };
    await conflictRepo.seedServerExpenseForSync(serverExp);
    await enqueueOutboxMutation({
      opId: 'op_banner_conflict_1',
      tripId: created.trip.id,
      expenseId: serverExp.id,
      opType: 'update',
      baseRevision: 1,
      baseSnapshot: { ...serverExp, revision: 1 },
      proposedExpense: {
        ...serverExp,
        description: 'Offline Lunch',
        baseAmountMinor: 5000,
        originalAmountMinor: 5000,
        splitsBaseMinorUnits: { [adamId]: 2500, [martinId]: 2500 },
      },
    });
    await drainTripOutbox(created.trip.id, conflictRepo);

    window.location.hash = `#/t/${created.trip.id}`;
    const conflictRender = render(
      <ThemeProvider>
        <I18nProvider>
          <SyncProvider repository={conflictRepo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(await screen.findByTestId('app-update-banner')).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('open-conflict-review'));
    expect(await screen.findByTestId('conflict-review-modal')).toBeInTheDocument();
    expect(screen.queryByTestId('app-update-banner')).not.toBeInTheDocument();
    conflictRender.unmount();

    // 2. pendingAnonymousTransfer (shared-PC merge consent) suppresses Update banner
    await wipeAllLocalData();
    window.location.hash = '#/';
    const ownerRepo = createLocalRepository({
      uidOverride: 'uid_gate_owner',
      enforceApprovalGate: true,
      platformAdminUids: ['uid_gate_owner', 'uid_gate_signed_in'],
    });
    const guestTrip = await ownerRepo.createTrip({
      name: 'Guest Merge Gate Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Owner',
      initialMemberNames: ['Guest'],
    });
    seedSimulatedCloudAuthAccount({
      uid: 'uid_gate_signed_in',
      email: 'test@example.com',
      password: 'test-pass-14chars!',
      emailVerified: true,
      displayName: 'SignedInUser',
    });
    let simUid = 'uid_gate_guest_browser';
    const mergeRepo = createLocalRepository({
      getUid: () => simUid,
      onSimulatedUidSwitch: (nextUid) => {
        simUid = nextUid;
      },
      enforceApprovalGate: true,
      platformAdminUids: ['uid_gate_owner', 'uid_gate_signed_in'],
    });
    await mergeRepo.joinTrip({
      tripId: guestTrip.trip.id,
      inviteSecret: guestTrip.inviteSecret,
      newNickname: 'GuestProfile',
    });

    render(
      <ThemeProvider>
        <I18nProvider>
          <SyncProvider repository={mergeRepo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    expect(await screen.findByText('Guest Merge Gate Trip')).toBeInTheDocument();
    expect(screen.getByTestId('app-update-banner')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('header-account-btn'));
    fireEvent.click(await screen.findByTestId('open-signin-form-btn'));
    fireEvent.change(screen.getByTestId('account-email-input'), {
      target: { value: 'test@example.com' },
    });
    fireEvent.change(screen.getByTestId('account-password-input'), {
      target: { value: 'test-pass-14chars!' },
    });
    fireEvent.click(screen.getByTestId('auth-email-submit-btn'));

    expect(await screen.findByTestId('merge-consent-card')).toBeInTheDocument();
    expect(screen.queryByTestId('app-update-banner')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('account-back-btn'));
    expect(await screen.findByTestId('global-merge-consent-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('app-update-banner')).not.toBeInTheDocument();
  });

  it('App expense draft guard catches currency, date, FX, and split edits even with blank description and amount', async () => {
    await wipeAllLocalData();
    const readyState = {
      updateAvailable: true,
      dismissed: false,
      isReloading: false,
      detectedBuildId: 'build2222222',
    };
    vi.spyOn(appUpdateManager, 'start').mockReturnValue(() => undefined);
    vi.spyOn(appUpdateManager, 'getState').mockReturnValue(readyState);
    vi.spyOn(appUpdateManager, 'subscribe').mockReturnValue(() => undefined);
    const requestReloadSpy = vi
      .spyOn(appUpdateManager, 'requestReload')
      .mockReturnValue(true);

    const repo = createLocalRepository();
    const created = await repo.createTrip({
      name: 'Draft Fields Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Petra'],
    });
    window.location.hash = `#/t/${created.trip.id}`;

    render(
      <ThemeProvider>
        <I18nProvider>
          <SyncProvider repository={repo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    fireEvent.click(await screen.findByTestId('header-add-expense-btn'));
    const currencySelect = (await waitFor(() => {
      const el = document.getElementById('expense-currency-select') as HTMLSelectElement | null;
      expect(el).not.toBeNull();
      return el!;
    })) as HTMLSelectElement;
    const dateInput = document.getElementById('expense-date-input') as HTMLInputElement;
    const originalDate = dateInput.value;

    // 1. Non-base currency triggers draft confirm even with blank description & amount
    fireEvent.change(currencySelect, { target: { value: 'CHF' } });
    fireEvent.click(screen.getByTestId('app-update-apply-btn'));
    expect(screen.getByTestId('app-update-confirm-draft-btn')).toBeInTheDocument();
    expect(requestReloadSpy).not.toHaveBeenCalled();

    // Reset currency back to EUR and cancel confirmation
    fireEvent.click(screen.getByTestId('app-update-cancel-draft-btn'));
    fireEvent.change(currencySelect, { target: { value: 'EUR' } });

    // 2. Non-today date triggers draft confirm
    fireEvent.change(dateInput, { target: { value: '2025-01-15' } });
    fireEvent.click(screen.getByTestId('app-update-apply-btn'));
    expect(screen.getByTestId('app-update-confirm-draft-btn')).toBeInTheDocument();
    expect(requestReloadSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('app-update-cancel-draft-btn'));
    fireEvent.change(dateInput, { target: { value: originalDate } });

    // 3. Exact split input triggers draft confirm
    fireEvent.click(screen.getByTestId('split-mode-exact'));
    const firstSplitInput = document.querySelector<HTMLInputElement>(
      'input[data-testid^="split-input-"]',
    );
    expect(firstSplitInput).not.toBeNull();
    fireEvent.change(firstSplitInput!, { target: { value: '12.50' } });
    fireEvent.click(screen.getByTestId('app-update-apply-btn'));
    expect(screen.getByTestId('app-update-confirm-draft-btn')).toBeInTheDocument();
    expect(requestReloadSpy).not.toHaveBeenCalled();
  });

  it('warmPaymentChunksOnIdle respects saveData and schedules idle warm-up when enabled', () => {
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    const origConnection = (navigator as Navigator & { connection?: unknown }).connection;

    try {
      // Respects Data Saver (saveData: true) -> skips scheduling
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        value: { saveData: true },
      });
      const cancelBlocked = warmPaymentChunksOnIdle();
      cancelBlocked();
      expect(setTimeoutSpy).not.toHaveBeenCalled();

      // Without saveData -> schedules warm-up once and prevents duplicate scheduling
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        value: { saveData: false },
      });
      const cancel1 = warmPaymentChunksOnIdle();
      const cancel2 = warmPaymentChunksOnIdle();
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
      cancel1();
      cancel2();
    } finally {
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        value: origConnection,
      });
    }
  });

  it('guards TripInviteCard Reload app with inline draft confirmation when sibling TripMySettingsCard payment form is dirty', async () => {
    vi.spyOn(appUpdateManager, 'start').mockReturnValue(() => undefined);
    const requestReloadSpy = vi.spyOn(appUpdateManager, 'requestReload').mockReturnValue(true);
    const loadSpy = await import('../pwa/loadLazyChunk');
    vi.spyOn(loadSpy, 'loadLazyChunk').mockRejectedValue(
      new loadSpy.LazyChunkLoadError('404 stale encoders chunk'),
    );

    const repo = createLocalRepository();
    await repo.createTrip({
      name: 'Invite Draft Trip',
      baseCurrency: 'EUR',
      creatorNickname: 'Adam',
      initialMemberNames: ['Petra'],
    });

    render(
      <ThemeProvider>
        <I18nProvider>
          <SyncProvider repository={repo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    fireEvent.click(await screen.findByText('Invite Draft Trip'));
    fireEvent.click(await screen.findByTestId('trip-tab-group'));

    // Type an IBAN into sibling TripMySettingsCard -> marks data-rm-unsaved-draft="true"
    const ibanInput = await screen.findByTestId('payment-iban-input');
    fireEvent.change(ibanInput, { target: { value: 'SK3112000000198742637541' } });
    expect(document.querySelector('[data-rm-unsaved-draft="true"]')).not.toBeNull();

    // Trigger stale QR chunk error on TripInviteCard
    fireEvent.click(screen.getByTestId('toggle-invite-qr'));
    const reloadBtn = await screen.findByTestId('invite-qr-reload-btn');

    let fakeNow = 2_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);
    try {
      // First click opens draft confirmation, keeps an assertive alert live region, and moves focus to Cancel
      fireEvent.click(reloadBtn);
      expect(requestReloadSpy).not.toHaveBeenCalled();
      const draftAlert = within(screen.getByTestId('invite-qr-error')).getByRole('alert');
      expect(draftAlert).toHaveAttribute('aria-live', 'assertive');
      expect(draftAlert.textContent).toMatch(/znovunačítaní|znovunačtení|Reloading/i);
      const confirmBtn = screen.getByTestId('invite-qr-reload-confirm-draft-btn');
      expect(confirmBtn.textContent).toMatch(/Znova načítať|Znovu načíst|Reload anyway/i);
      const cancelBtn = screen.getByTestId('invite-qr-reload-cancel-draft-btn');
      expect(document.activeElement).toBe(cancelBtn);

      // Immediate double-click within 400ms arm delay is blocked
      fireEvent.click(confirmBtn);
      expect(requestReloadSpy).not.toHaveBeenCalled();

      // Cancel restores focus back to Reload app
      fireEvent.click(cancelBtn);
      expect(document.activeElement).toBe(screen.getByTestId('invite-qr-reload-btn'));

      // Re-open, wait past 400ms arm delay, then confirm -> reloads
      fireEvent.click(screen.getByTestId('invite-qr-reload-btn'));
      fakeNow += 450;
      fireEvent.click(screen.getByTestId('invite-qr-reload-confirm-draft-btn'));
      expect(requestReloadSpy).toHaveBeenCalledTimes(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('keeps canReloadSafelyNow true while Notification.requestPermission is pending and tracks only token registration', async () => {
    const origNotification = globalThis.Notification;
    let resolvePermission!: (perm: NotificationPermission) => void;
    const requestPermissionSpy = vi.fn(
      () =>
        new Promise<NotificationPermission>((resolve) => {
          resolvePermission = resolve;
        }),
    );
    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      value: {
        permission: 'default',
        requestPermission: requestPermissionSpy,
      },
    });

    let resolveTokenWrite!: (res: { enabled: boolean; tokenId?: string }) => void;
    const baseRepo = createLocalRepository();
    const registerPushSpy = vi.fn(
      () =>
        new Promise<{ enabled: boolean; tokenId?: string }>((resolve) => {
          resolveTokenWrite = resolve;
        }),
    );
    const repo = { ...baseRepo, registerPushToken: registerPushSpy };

    let syncCtx: SyncContextValue | null = null;
    function SyncProbe() {
      syncCtx = useSync();
      return null;
    }

    try {
      render(
        <I18nProvider>
          <SyncProvider repository={repo}>
            <SyncProbe />
          </SyncProvider>
        </I18nProvider>,
      );

      await waitFor(() => expect(syncCtx?.canReloadSafelyNow()).toBe(true));

      // Start enablePushNotifications: while waiting on the browser permission dialog, reload stays allowed
      let enablePromise!: Promise<{ enabled: boolean; tokenId?: string }>;
      act(() => {
        enablePromise = syncCtx!.enablePushNotifications();
      });
      await waitFor(() => expect(requestPermissionSpy).toHaveBeenCalledTimes(1));
      expect(syncCtx!.isAsyncBusy).toBe(false);
      expect(syncCtx!.canReloadSafelyNow()).toBe(true);
      expect(registerPushSpy).not.toHaveBeenCalled();

      // Once user grants permission, token registration runs inside trackAsyncOp and blocks reload synchronously
      await act(async () => {
        resolvePermission('granted');
        await Promise.resolve();
      });
      await waitFor(() => expect(registerPushSpy).toHaveBeenCalledTimes(1));
      expect(registerPushSpy).toHaveBeenCalledWith({ permissionAlreadyGranted: true });
      expect(requestPermissionSpy).toHaveBeenCalledTimes(1);
      expect(syncCtx!.canReloadSafelyNow()).toBe(false);

      // Completing token registration releases the reload gate
      await act(async () => {
        resolveTokenWrite({ enabled: true, tokenId: 'tok_1' });
        await enablePromise;
      });
      expect(syncCtx!.canReloadSafelyNow()).toBe(true);
    } finally {
      Object.defineProperty(globalThis, 'Notification', {
        configurable: true,
        value: origNotification,
      });
    }
  });

  it('aborts enablePushNotifications if Shared-PC wipe runs while Notification.requestPermission() is pending (R3-1)', async () => {
    const origNotification = globalThis.Notification;
    let resolvePermission!: (value: NotificationPermission) => void;
    const requestPermissionSpy = vi.fn(
      () =>
        new Promise<NotificationPermission>((resolve) => {
          resolvePermission = resolve;
        }),
    );
    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      value: {
        permission: 'default' as NotificationPermission,
        requestPermission: requestPermissionSpy,
      },
    });

    const baseRepo = createLocalRepository();
    let wiped = false;
    const registerPushSpy = vi.fn(async () => ({ enabled: true, tokenId: 'tok_resurrected' }));
    const repo = {
      ...baseRepo,
      mode: 'firebase' as const,
      getCurrentUid: () => (wiped ? '' : baseRepo.getCurrentUid()),
      wipeAndSignOut: async () => {
        wiped = true;
        return { fullyCleared: true, remainingDbNames: [] };
      },
      registerPushToken: registerPushSpy,
    };

    let syncCtx: SyncContextValue | null = null;
    function SyncProbe() {
      syncCtx = useSync();
      return null;
    }

    try {
      render(
        <I18nProvider>
          <SyncProvider repository={repo}>
            <SyncProbe />
          </SyncProvider>
        </I18nProvider>,
      );

      await waitFor(() => expect(syncCtx?.canReloadSafelyNow()).toBe(true));

      let enablePromise!: Promise<{ enabled: boolean; tokenId?: string }>;
      act(() => {
        enablePromise = syncCtx!.enablePushNotifications();
      });
      await waitFor(() => expect(requestPermissionSpy).toHaveBeenCalledTimes(1));

      // Shared-PC wipe completes while the browser permission bubble is still open
      await act(async () => {
        await syncCtx!.wipeDeviceAndSignOut();
      });
      expect(syncCtx!.sessionMode).toBe('noSession');

      // Late "Allow" click must NOT call registerPushToken or flip pushEnabled back on
      let result!: { enabled: boolean; tokenId?: string };
      await act(async () => {
        resolvePermission('granted');
        result = await enablePromise;
      });
      expect(result).toEqual({ enabled: false });
      expect(registerPushSpy).not.toHaveBeenCalled();
      expect(syncCtx!.pushEnabled).toBe(false);
      expect(syncCtx!.sessionMode).toBe('noSession');
    } finally {
      Object.defineProperty(globalThis, 'Notification', {
        configurable: true,
        value: origNotification,
      });
    }
  });

  it('times out hung reg.update() and hung probe fetch so subsequent resume/forced checks recover cleanly', async () => {
    let now = 1_700_000_000_000;
    let updateCall = 0;
    const swUpdateSpy = vi.fn(() => {
      updateCall += 1;
      if (updateCall === 1) {
        return new Promise<void>(() => undefined);
      }
      return Promise.resolve();
    });

    let fetchCall = 0;
    const abortedSignals: boolean[] = [];
    const fetchSpy = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      fetchCall += 1;
      if (fetchCall === 1) {
        return new Promise<Response>(() => {
          init?.signal?.addEventListener('abort', () => {
            abortedSignals.push(true);
          });
        });
      }
      return Promise.resolve(makeHtmlResponse('build2222222'));
    });

    const mgr = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      isDev: false,
      getRunningBuildId: () => 'build1111111',
      getLocation: () => ({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '',
      }),
      getNavigator: () =>
        ({
          onLine: true,
          serviceWorker: {
            controller: {},
            getRegistration: vi.fn(async () => ({
              scope: 'https://astaruch.github.io/rozdelmudro/',
              active: {},
              update: swUpdateSpy,
            })),
          },
        }) as unknown as Navigator,
      getStorage: () => createMemoryStorage(),
      fetchFn: fetchSpy as unknown as typeof fetch,
      nowFn: () => now,
      throttleMs: 300_000,
      requestTimeoutMs: 25,
    });

    // First check encounters both a hung reg.update() and a hung probe fetch -> settles cleanly instead of wedging
    const first = await mgr.checkForUpdate();
    expect(first.updateAvailable).toBe(false);
    expect(swUpdateSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(abortedSignals).toEqual([true]);

    // Subsequent resume check past throttle window runs reg.update() + probe and detects Build 2
    now += 310_000;
    const second = await mgr.checkForUpdate();
    expect(swUpdateSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(second.updateAvailable).toBe(true);
    expect(second.targetBuildId).toBe('build2222222');
  });

  it('times out a hung first-visit SW register() inside checkForUpdate so later checks recover (R3-4)', async () => {
    let now = 1_700_000_000_000;
    let registerCalls = 0;
    const registerSpy = vi.fn(() => {
      registerCalls += 1;
      if (registerCalls === 1) {
        return new Promise<ServiceWorkerRegistration>(() => undefined);
      }
      return Promise.resolve({
        scope: 'https://astaruch.github.io/rozdelmudro/',
        active: {},
        update: vi.fn(async () => undefined),
      } as unknown as ServiceWorkerRegistration);
    });
    const fetchSpy = vi.fn(async () => makeHtmlResponse('build2222222'));

    const mgr = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      isDev: false,
      getRunningBuildId: () => 'build1111111',
      getLocation: () => ({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '',
      }),
      getNavigator: () =>
        ({
          onLine: true,
          serviceWorker: {
            controller: {},
            getRegistration: vi.fn(async () => undefined),
            register: registerSpy,
          },
        }) as unknown as Navigator,
      getStorage: () => createMemoryStorage(),
      fetchFn: fetchSpy as unknown as typeof fetch,
      nowFn: () => now,
      throttleMs: 300_000,
      requestTimeoutMs: 25,
    });

    const first = await mgr.checkForUpdate();
    expect(registerSpy).toHaveBeenCalledTimes(1);
    expect(first.updateAvailable).toBe(true);
    expect(first.targetBuildId).toBe('build2222222');

    now += 310_000;
    const second = await mgr.checkForUpdate();
    expect(registerSpy).toHaveBeenCalledTimes(2);
    expect(second.updateAvailable).toBe(true);
  });

  it('aborts stalled res.text() probes, recovers Later dismissal on backward clock or newer build, and skips duplicate permission prompt (R3-5)', async () => {
    // 1. Stalled res.text() body times out and aborts the fetch AbortSignal
    let aborted = false;
    const stalledTextFetch = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        Promise.resolve({
          ok: true,
          text: () =>
            new Promise<string>(() => {
              init?.signal?.addEventListener('abort', () => {
                aborted = true;
              });
            }),
        } as unknown as Response),
    );
    const stalledMgr = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      isDev: false,
      getRunningBuildId: () => 'build1111111',
      getLocation: () => ({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '',
      }),
      getNavigator: () => ({ onLine: true, serviceWorker: { controller: {} } }) as unknown as Navigator,
      getStorage: () => createMemoryStorage(),
      fetchFn: stalledTextFetch as unknown as typeof fetch,
      requestTimeoutMs: 20,
    });
    const stalledResult = await stalledMgr.probeForNewBuild();
    expect(stalledResult.updateAvailable).toBe(false);
    expect(aborted).toBe(true);

    // 2. Later dismissal un-dismisses on backward clock jump AND immediately when a newer build arrives
    let now = 1_700_000_000_000;
    let servedBuildId = 'build2222222';
    const docListeners = new Map<string, Set<() => void>>();
    const mockDoc = {
      readyState: 'complete',
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: (type: string, fn: () => void) => {
        const set = docListeners.get(type) ?? new Set();
        set.add(fn);
        docListeners.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        docListeners.get(type)?.delete(fn);
      },
    };
    const laterMgr = createAppUpdateManager({
      basePath: '/rozdelmudro/',
      isDev: false,
      getRunningBuildId: () => 'build1111111',
      getLocation: () => ({
        origin: 'https://astaruch.github.io',
        pathname: '/rozdelmudro/',
        search: '',
      }),
      getNavigator: () =>
        ({
          onLine: true,
          serviceWorker: {
            controller: {},
            getRegistration: vi.fn(async () => ({
              scope: 'https://astaruch.github.io/rozdelmudro/',
              active: {},
              update: vi.fn(async () => undefined),
            })),
          },
        }) as unknown as Navigator,
      getDocument: () => mockDoc as unknown as Document,
      getWindow: () => undefined,
      getStorage: () => createMemoryStorage(),
      fetchFn: (async () => makeHtmlResponse(servedBuildId)) as unknown as typeof fetch,
      nowFn: () => now,
      throttleMs: 300_000,
    });
    const stopLater = laterMgr.start();
    try {
      await waitFor(() => expect(laterMgr.getState().updateAvailable).toBe(true));
      laterMgr.dismissUpdate();
      expect(laterMgr.getState().dismissed).toBe(true);

      // Backward clock step must un-dismiss on resume instead of staying hidden indefinitely
      now -= 10_000;
      for (const fn of docListeners.get('visibilitychange') ?? []) fn();
      await waitFor(() => expect(laterMgr.getState().dismissed).toBe(false));

      // Re-dismiss Build 2, then deploy Build 3 within 5s -> newer build overrides dismissal immediately
      laterMgr.dismissUpdate();
      expect(laterMgr.getState().dismissed).toBe(true);
      now += 5_000;
      servedBuildId = 'build3333333';
      await laterMgr.probeForNewBuild();
      expect(laterMgr.getState().detectedBuildId).toBe('build3333333');
      expect(laterMgr.getState().dismissed).toBe(false);
    } finally {
      stopLater();
    }

    // 3. permissionAlreadyGranted bypasses duplicate Notification.requestPermission() in both repositories
    const origNotification = globalThis.Notification;
    const requestPermissionSpy = vi.fn(async () => 'granted' as NotificationPermission);
    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      value: {
        permission: 'default' as NotificationPermission,
        requestPermission: requestPermissionSpy,
      },
    });
    try {
      const localRepo = createLocalRepository();
      const localRes = await localRepo.registerPushToken({ permissionAlreadyGranted: true });
      expect(localRes.enabled).toBe(true);
      expect(requestPermissionSpy).not.toHaveBeenCalled();

      const firebaseRepoSrc = readFileSync(
        resolve(process.cwd(), 'src/sync/firebaseRepository.ts'),
        'utf8',
      );
      expect(firebaseRepoSrc).toContain(
        "options?.permissionAlreadyGranted || globalThis.Notification.permission === 'granted'",
      );
    } finally {
      Object.defineProperty(globalThis, 'Notification', {
        configurable: true,
        value: origNotification,
      });
    }
  });
});
