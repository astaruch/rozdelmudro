/**
 * src/pwa/appUpdateManager.ts
 *
 * Option V3 Stale-UI Detection & Safe Update Coordinator:
 * - Single owner of Service Worker registration (`injectRegister: false` in `vite.config.ts`),
 *   registering `${scope}sw.js` with `{ scope, updateViaCache: 'none' }`.
 * - Keeps `skipWaiting()` + `clients.claim()` active in `src/sw.ts` so normal refreshes, legacy
 *   clients, and push/notificationclick handlers stay current.
 * - Detects updates via a single source of truth: fetches the running page's own URL (with any
 *   `?k=` invite secret stripped) using `{ cache: 'no-cache', credentials: 'same-origin' }`.
 *   When controlled by the SW, Workbox's `PrecacheRoute` answers from precache (0 network cost)
 *   with the exact `index.html` that `window.location.reload()` will load.
 * - Compares the probed `<meta name="rm-build-id">` against the build ID captured at boot:
 *   - First visit (`null -> SW-1`): probed buildId === running buildId -> completely silent.
 *   - Background / sibling-tab SW activation (`SW-1 -> SW-2`): probes on `controllerchange` and
 *     surfaces a calm non-blocking banner — NEVER auto-reloads another tab!
 * - Reloads ONLY on explicit user click after synchronously passing `canReloadNow()` (wipe,
 *   merge-consent `prevIdToken`, sync/async ops, and unsaved draft confirmation) plus a 60s
 *   `BASE_URL`-scoped `rm_`-prefixed `sessionStorage` loop-breaker.
 */

import { useSyncExternalStore } from 'react';
import { extractBuildIdFromHtml, readRunningBuildId } from './appVersion';
import { onLazyChunkLoadError } from './loadLazyChunk';

export const UPDATE_CHECK_THROTTLE_MS = 5 * 60 * 1000;
export const RELOAD_LOOP_BREAKER_MS = 60 * 1000;
export const UPDATE_REQUEST_TIMEOUT_MS = 10 * 1000;

export interface AppUpdateState {
  updateAvailable: boolean;
  detectedBuildId: string | null;
  dismissed: boolean;
  isReloading: boolean;
}

export interface ProbeResult {
  updateAvailable: boolean;
  targetBuildId: string | null;
  loopBlocked?: boolean;
}

export interface AppUpdateManagerDeps {
  basePath?: string;
  isDev?: boolean;
  getRunningBuildId?: () => string | null;
  getLocation?: () => Pick<Location, 'origin' | 'pathname' | 'search'> | null;
  getNavigator?: () => Navigator | undefined;
  getDocument?: () => Document | undefined;
  getWindow?: () => Window | undefined;
  getStorage?: () => Storage | null;
  fetchFn?: typeof fetch;
  reloadFn?: () => void;
  nowFn?: () => number;
  subscribeChunkError?: (listener: () => void) => () => void;
  throttleMs?: number;
  loopBreakerMs?: number;
  requestTimeoutMs?: number;
}

export interface AppUpdateManager {
  getState: () => AppUpdateState;
  subscribe: (listener: () => void) => () => void;
  start: () => () => void;
  ensureRegistration: () => Promise<ServiceWorkerRegistration | null>;
  checkForUpdate: (options?: { force?: boolean }) => Promise<ProbeResult>;
  probeForNewBuild: () => Promise<ProbeResult>;
  dismissUpdate: () => void;
  requestReload: (canReloadNow: () => boolean) => boolean;
}

export function normalizeBaseScope(rawBase?: string): string {
  const trimmed = typeof rawBase === 'string' ? rawBase.trim() : '';
  if (!trimmed) return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export function resolveExpectedScopeUrl(scope: string, origin?: string | null): string | null {
  if (!origin) return null;
  try {
    return new URL(normalizeBaseScope(scope), origin).href;
  } catch {
    return null;
  }
}

export function isExactServiceWorkerScope(
  registrationScope: string | undefined,
  scope: string,
  origin?: string | null,
): boolean {
  if (!registrationScope) return false;
  const expectedScopeUrl = resolveExpectedScopeUrl(scope, origin);
  if (!expectedScopeUrl) return false;
  return registrationScope === expectedScopeUrl;
}

export function buildCleanProbeUrl(
  loc: Pick<Location, 'origin' | 'pathname' | 'search'>,
): string {
  const url = new URL(`${loc.pathname}${loc.search}`, loc.origin);
  url.searchParams.delete('k');
  for (const key of Array.from(url.searchParams.keys())) {
    if (key.toLowerCase().startsWith('flag_')) {
      url.searchParams.delete(key);
    }
  }
  url.hash = '';
  return url.toString();
}

export function getUpdateThrottleStorageKey(scope: string): string {
  return `rm_update_last_check_v1:${scope}`;
}

export function getReloadAttemptStorageKey(scope: string): string {
  return `rm_update_reload_attempt_v1:${scope}`;
}

function safeGetSessionStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout?: () => void,
): Promise<T> {
  if (!(timeoutMs > 0) || !Number.isFinite(timeoutMs)) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        onTimeout?.();
      } catch {
        // Ignore timeout cleanup errors
      }
      reject(new Error('Update check timed out'));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function createAppUpdateManager(deps: AppUpdateManagerDeps = {}): AppUpdateManager {
  const scope = normalizeBaseScope(
    deps.basePath ??
      (typeof import.meta.env?.BASE_URL === 'string' ? import.meta.env.BASE_URL : '/'),
  );
  const isDev =
    deps.isDev ??
    Boolean(typeof import.meta.env?.DEV === 'boolean' ? import.meta.env.DEV : false);
  const getRunningBuildId = deps.getRunningBuildId ?? (() => readRunningBuildId());
  const getLocation =
    deps.getLocation ?? (() => (typeof window !== 'undefined' ? window.location : null));
  const getNavigator =
    deps.getNavigator ?? (() => (typeof navigator !== 'undefined' ? navigator : undefined));
  const getDocument =
    deps.getDocument ?? (() => (typeof document !== 'undefined' ? document : undefined));
  const getWindow = deps.getWindow ?? (() => (typeof window !== 'undefined' ? window : undefined));
  const getStorage = deps.getStorage ?? safeGetSessionStorage;
  const fetchFn =
    deps.fetchFn ??
    ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const reloadFn =
    deps.reloadFn ??
    (() => {
      if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
        window.location.reload();
      }
    });
  const nowFn = deps.nowFn ?? (() => Date.now());
  const subscribeChunkError =
    deps.subscribeChunkError ??
    ((cb: () => void) => onLazyChunkLoadError(() => cb()));
  const throttleMs = deps.throttleMs ?? UPDATE_CHECK_THROTTLE_MS;
  const loopBreakerMs = deps.loopBreakerMs ?? RELOAD_LOOP_BREAKER_MS;
  const requestTimeoutMs = deps.requestTimeoutMs ?? UPDATE_REQUEST_TIMEOUT_MS;

  const throttleKey = getUpdateThrottleStorageKey(scope);
  const reloadAttemptKey = getReloadAttemptStorageKey(scope);

  let state: AppUpdateState = {
    updateAvailable: false,
    detectedBuildId: null,
    dismissed: false,
    isReloading: false,
  };

  let lastCheckFallbackMs = 0;
  let dismissedAtMs = 0;
  let capturedRunningBuildId: string | null | undefined;
  let inFlightCheck: Promise<ProbeResult> | null = null;
  let inFlightCheckIsForced = false;
  let pendingForcedCheck: Promise<ProbeResult> | null = null;
  let swRegistration: ServiceWorkerRegistration | null = null;
  const listeners = new Set<() => void>();

  function emit(): void {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Keep subscriber notifications isolated
      }
    }
  }

  function setState(next: Partial<AppUpdateState>): void {
    const merged: AppUpdateState = { ...state, ...next };
    if (
      merged.updateAvailable === state.updateAvailable &&
      merged.detectedBuildId === state.detectedBuildId &&
      merged.dismissed === state.dismissed &&
      merged.isReloading === state.isReloading
    ) {
      return;
    }
    state = merged;
    emit();
  }

  function resolveRunningBuildId(): string | null {
    if (capturedRunningBuildId === undefined) {
      capturedRunningBuildId = getRunningBuildId();
    }
    return capturedRunningBuildId;
  }

  function readLastSwCheckMs(): number {
    const storage = getStorage();
    if (storage) {
      try {
        const raw = storage.getItem(throttleKey);
        const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
        if (Number.isFinite(parsed) && parsed > 0) {
          return Math.max(parsed, lastCheckFallbackMs);
        }
      } catch {
        // Ignore restricted storage
      }
    }
    return lastCheckFallbackMs;
  }

  function writeLastSwCheckMs(atMs: number): void {
    const storage = getStorage();
    if (storage) {
      try {
        storage.setItem(throttleKey, String(atMs));
        lastCheckFallbackMs = 0;
        return;
      } catch {
        // Fall back to in-memory throttle when sessionStorage is unavailable or full
      }
    }
    lastCheckFallbackMs = atMs;
  }

  function isLoopBlocked(targetBuildId: string, nowMs: number): boolean {
    const storage = getStorage();
    if (!storage) return false;
    try {
      const raw = storage.getItem(reloadAttemptKey);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as { targetBuildId?: unknown; atMs?: unknown };
      if (
        parsed.targetBuildId === targetBuildId &&
        typeof parsed.atMs === 'number' &&
        Number.isFinite(parsed.atMs) &&
        nowMs - parsed.atMs >= 0 &&
        nowMs - parsed.atMs < loopBreakerMs
      ) {
        return true;
      }
    } catch {
      // Ignore malformed storage entries
    }
    return false;
  }

  function recordReloadAttempt(targetBuildId: string, nowMs: number): void {
    const storage = getStorage();
    if (!storage) return;
    try {
      storage.setItem(reloadAttemptKey, JSON.stringify({ targetBuildId, atMs: nowMs }));
    } catch {
      // Ignore restricted storage
    }
  }

  function clearReloadAttempt(): void {
    const storage = getStorage();
    if (!storage) return;
    try {
      storage.removeItem(reloadAttemptKey);
    } catch {
      // Ignore restricted storage
    }
  }

  async function probeForNewBuild(): Promise<ProbeResult> {
    const runningBuildId = resolveRunningBuildId();
    if (!runningBuildId || runningBuildId === 'dev') {
      return { updateAvailable: false, targetBuildId: null };
    }
    const loc = getLocation();
    if (!loc || !loc.origin || loc.origin === 'null') {
      return { updateAvailable: false, targetBuildId: null };
    }
    if (typeof fetchFn !== 'function') {
      return { updateAvailable: false, targetBuildId: null };
    }

    try {
      const probeUrl = buildCleanProbeUrl(loc);
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const res = await withTimeout(
        Promise.resolve(
          fetchFn(probeUrl, {
            cache: 'no-cache',
            credentials: 'same-origin',
            ...(controller ? { signal: controller.signal } : {}),
          }),
        ),
        requestTimeoutMs,
        () => controller?.abort(),
      );
      if (!res || !res.ok) {
        return { updateAvailable: false, targetBuildId: null };
      }
      const contentType = res.headers?.get?.('content-type') ?? '';
      if (contentType && !contentType.toLowerCase().includes('text/html')) {
        return { updateAvailable: false, targetBuildId: null };
      }
      const html = await withTimeout(Promise.resolve(res.text()), requestTimeoutMs, () =>
        controller?.abort(),
      );
      const remoteBuildId = extractBuildIdFromHtml(html);
      if (!remoteBuildId) {
        return { updateAvailable: false, targetBuildId: null };
      }
      if (remoteBuildId === runningBuildId) {
        clearReloadAttempt();
        dismissedAtMs = 0;
        setState({ updateAvailable: false, detectedBuildId: null, dismissed: false });
        return { updateAvailable: false, targetBuildId: null };
      }

      const nowMs = nowFn();
      if (isLoopBlocked(remoteBuildId, nowMs)) {
        return { updateAvailable: false, targetBuildId: remoteBuildId, loopBlocked: true };
      }

      const isDifferentBuild = state.detectedBuildId !== remoteBuildId;
      if (isDifferentBuild) {
        dismissedAtMs = 0;
      }
      setState({
        updateAvailable: true,
        detectedBuildId: remoteBuildId,
        dismissed: isDifferentBuild ? false : state.dismissed,
      });
      return { updateAvailable: true, targetBuildId: remoteBuildId };
    } catch {
      return { updateAvailable: false, targetBuildId: null };
    }
  }

  function isUnregisteredRegistration(reg: ServiceWorkerRegistration): boolean {
    const hasLifecycleSlots = 'active' in reg || 'installing' in reg || 'waiting' in reg;
    return hasLifecycleSlots && !reg.active && !reg.installing && !reg.waiting;
  }

  async function ensureRegistration(): Promise<ServiceWorkerRegistration | null> {
    if (swRegistration) {
      if (isUnregisteredRegistration(swRegistration)) {
        swRegistration = null;
      } else {
        return swRegistration;
      }
    }
    const nav = getNavigator();
    if (!nav || !('serviceWorker' in nav) || !nav.serviceWorker) {
      return null;
    }
    const loc = getLocation();
    try {
      if (typeof nav.serviceWorker.getRegistration === 'function') {
        const existing = await nav.serviceWorker.getRegistration(scope);
        if (
          existing &&
          !isUnregisteredRegistration(existing) &&
          isExactServiceWorkerScope(existing.scope, scope, loc?.origin)
        ) {
          swRegistration = existing;
          return existing;
        }
      }
      if (!isDev && typeof nav.serviceWorker.register === 'function') {
        const registered = await nav.serviceWorker.register(`${scope}sw.js`, {
          scope,
          updateViaCache: 'none',
        });
        swRegistration = registered;
        return registered;
      }
    } catch {
      // Ignore SW registration errors in private/restricted browsers
    }
    return null;
  }

  async function checkForUpdate(options: { force?: boolean } = {}): Promise<ProbeResult> {
    const isForced = options.force === true;
    if (inFlightCheck) {
      if (!isForced || inFlightCheckIsForced) {
        return inFlightCheck;
      }
      if (pendingForcedCheck) {
        return pendingForcedCheck;
      }
      pendingForcedCheck = inFlightCheck
        .catch(() => undefined)
        .then(() => {
          pendingForcedCheck = null;
          return checkForUpdate({ force: true });
        });
      return pendingForcedCheck;
    }

    const run = async (): Promise<ProbeResult> => {
      const nowMs = nowFn();
      const nav = getNavigator();
      const isOnline = nav ? nav.onLine !== false : true;
      const hasSwController = Boolean(nav?.serviceWorker?.controller);
      const lastSwCheckMs = readLastSwCheckMs();
      const elapsedSinceLastCheckMs = nowMs - lastSwCheckMs;
      const withinThrottleWindow =
        lastSwCheckMs > 0 && elapsedSinceLastCheckMs >= 0 && elapsedSinceLastCheckMs < throttleMs;
      const shouldUpdateSw = isOnline && (isForced || !withinThrottleWindow);

      if (shouldUpdateSw) {
        writeLastSwCheckMs(nowMs);
        let reg: ServiceWorkerRegistration | null = null;
        try {
          reg = await withTimeout(ensureRegistration(), requestTimeoutMs);
          if (reg && typeof reg.update === 'function') {
            await withTimeout(Promise.resolve(reg.update()), requestTimeoutMs);
          }
        } catch {
          if (reg && !reg.active && !reg.installing && !reg.waiting) {
            swRegistration = null;
          }
          // Offline or transient SW check error — still run local precache probe below
        }
      }

      // Without an active SW controller (e.g., Firefox Private Mode), HTML probes hit the network,
      // so throttle non-forced probes to the same window and skip when offline.
      if (!hasSwController) {
        if (!isOnline) {
          return { updateAvailable: state.updateAvailable, targetBuildId: state.detectedBuildId };
        }
        if (!isForced && !shouldUpdateSw) {
          return { updateAvailable: state.updateAvailable, targetBuildId: state.detectedBuildId };
        }
      }

      return await probeForNewBuild();
    };

    const promise = run().finally(() => {
      if (inFlightCheck === promise) {
        inFlightCheck = null;
        inFlightCheckIsForced = false;
      }
    });
    inFlightCheck = promise;
    inFlightCheckIsForced = isForced;
    return promise;
  }

  function dismissUpdate(): void {
    if (!state.updateAvailable) return;
    dismissedAtMs = nowFn();
    setState({ dismissed: true });
  }

  function requestReload(canReloadNow: () => boolean): boolean {
    if (state.isReloading) return false;
    if (!canReloadNow()) return false;

    setState({ isReloading: true });

    // Re-evaluate synchronously immediately before invoking reload (closes post-click race)
    if (!canReloadNow()) {
      setState({ isReloading: false });
      return false;
    }

    recordReloadAttempt(state.detectedBuildId ?? 'manual-reload', nowFn());
    try {
      reloadFn();
      return true;
    } catch {
      setState({ isReloading: false });
      return false;
    }
  }

  function start(): () => void {
    // Capture the running build ID once at startup before any async transitions
    resolveRunningBuildId();

    const cleanups: Array<() => void> = [];
    const nav = getNavigator();
    const doc = getDocument();
    const win = getWindow();

    // 1. Owned SW registration (after load) + non-reloading controllerchange probe
    if (nav && 'serviceWorker' in nav && nav.serviceWorker) {
      const swContainer = nav.serviceWorker;
      const handleControllerChange = () => {
        // NEVER auto-reload on controllerchange (protects first-visit clients.claim()
        // and sibling tabs with unsaved drafts, merge consent, or active Shared-PC wipe).
        void probeForNewBuild();
      };
      if (typeof swContainer.addEventListener === 'function') {
        swContainer.addEventListener('controllerchange', handleControllerChange);
        cleanups.push(() => {
          swContainer.removeEventListener('controllerchange', handleControllerChange);
        });
      }

      const registerNow = () => {
        void ensureRegistration().then(() => {
          void checkForUpdate();
        });
      };

      if (!doc || doc.readyState === 'complete' || !win) {
        const timer = win?.setTimeout(registerNow, 0);
        if (timer !== undefined && win) {
          cleanups.push(() => win.clearTimeout(timer));
        } else {
          registerNow();
        }
      } else {
        const handleLoad = () => {
          registerNow();
        };
        win.addEventListener('load', handleLoad, { once: true });
        cleanups.push(() => win.removeEventListener('load', handleLoad));
      }
    }

    // 2. App resume check (critical for standalone iOS Home Screen PWAs that never navigate)
    if (doc && typeof doc.addEventListener === 'function') {
      const handleVisibilityChange = () => {
        if (doc.visibilityState !== 'visible') return;
        if (state.dismissed) {
          const elapsedSinceDismissMs = nowFn() - dismissedAtMs;
          if (
            dismissedAtMs <= 0 ||
            elapsedSinceDismissMs < 0 ||
            elapsedSinceDismissMs >= throttleMs
          ) {
            dismissedAtMs = 0;
            setState({ dismissed: false });
          }
        }
        void checkForUpdate();
      };
      doc.addEventListener('visibilitychange', handleVisibilityChange);
      cleanups.push(() => {
        doc.removeEventListener('visibilitychange', handleVisibilityChange);
      });
    }

    // 3. Real chunk-load failure signal from `loadLazyChunk` -> force immediate update check
    const unsubChunk = subscribeChunkError(() => {
      void checkForUpdate({ force: true });
    });
    cleanups.push(unsubChunk);

    return () => {
      for (const cleanup of cleanups) {
        try {
          cleanup();
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start,
    ensureRegistration,
    checkForUpdate,
    probeForNewBuild,
    dismissUpdate,
    requestReload,
  };
}

export const appUpdateManager = createAppUpdateManager();

export function useAppUpdateState(): AppUpdateState {
  return useSyncExternalStore(
    appUpdateManager.subscribe,
    appUpdateManager.getState,
    appUpdateManager.getState,
  );
}
