/**
 * src/theme/snowPreference.ts
 *
 * Shared reactive per-device preference store (`rm_christmas_snow`), live
 * `prefers-reduced-motion` hook, and pure presentation gate for the
 * flag-guarded Christmas snowfall effect (Option 1A + 2A).
 *
 * Invariants:
 * - Never writes to `localStorage` on mount (only on explicit user choice).
 * - Falls back to in-memory state when `localStorage` throws (incognito/restricted contexts).
 * - Syncs across tabs via `window` `storage` events.
 * - Resets in-memory state on Shared-PC `wipeEventCount` via `resetSnowPreferenceMemory()`.
 * - `flag_snow=on` decides availability only and NEVER overrides a saved `'off'` preference
 *   or OS `prefers-reduced-motion: reduce`.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { ActiveRoute, ActiveScreenKind } from '../components/home/AppHeader';

export const CHRISTMAS_SNOW_STORAGE_KEY = 'rm_christmas_snow';

export type SnowPreference = 'on' | 'off' | null;

let memoryPreference: SnowPreference | undefined = undefined;
let storageWriteFailed = false;
const listeners = new Set<() => void>();
let storageListenerAttached = false;

function parseSnowPreference(raw: string | null | undefined): SnowPreference {
  if (raw === 'on' || raw === 'off') {
    return raw;
  }
  return null;
}

function emitChange(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Isolate subscriber errors
    }
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (
    typeof window !== 'undefined' &&
    event.storageArea &&
    event.storageArea !== window.localStorage
  ) {
    return;
  }
  if (event.key !== null && event.key !== CHRISTMAS_SNOW_STORAGE_KEY) {
    return;
  }
  storageWriteFailed = false;
  memoryPreference = parseSnowPreference(event.newValue);
  emitChange();
}

function syncStorageListener(): void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return;
  }
  if (listeners.size > 0 && !storageListenerAttached) {
    window.addEventListener('storage', handleStorageEvent);
    storageListenerAttached = true;
  } else if (listeners.size === 0 && storageListenerAttached) {
    window.removeEventListener('storage', handleStorageEvent);
    storageListenerAttached = false;
  }
}

export function readSnowPreference(): SnowPreference {
  if (storageWriteFailed) {
    return memoryPreference ?? null;
  }
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(CHRISTMAS_SNOW_STORAGE_KEY);
      const parsed = parseSnowPreference(stored);
      if (parsed !== null) {
        memoryPreference = parsed;
        return parsed;
      }
      // Storage is readable and key is absent -> honor absent state (even if cleared externally)
      memoryPreference = null;
      return null;
    } catch {
      // Storage blocked -> fall back to in-memory preference for this session
    }
  }
  return memoryPreference ?? null;
}

export function setSnowPreference(next: 'on' | 'off'): void {
  memoryPreference = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CHRISTMAS_SNOW_STORAGE_KEY, next);
      storageWriteFailed = false;
    } catch {
      storageWriteFailed = true;
      // Clear any stale key so a reload does not resume a stale stored 'on'
      try {
        window.localStorage.removeItem(CHRISTMAS_SNOW_STORAGE_KEY);
      } catch {
        // Ignore removal errors when storage is completely blocked
      }
    }
  }
  emitChange();
}

export function resetSnowPreferenceMemory(): void {
  storageWriteFailed = false;
  memoryPreference = null;
  emitChange();
}

function subscribeSnowPreference(listener: () => void): () => void {
  listeners.add(listener);
  syncStorageListener();
  return () => {
    listeners.delete(listener);
    syncStorageListener();
  };
}

export function useSnowPreference(): [SnowPreference, (next: 'on' | 'off') => void] {
  const preference = useSyncExternalStore(
    subscribeSnowPreference,
    readSnowPreference,
    () => null,
  );
  const update = useCallback((next: 'on' | 'off') => {
    setSnowPreference(next);
  }, []);
  return [preference, update];
}

function readMediaQueryMatch(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return Boolean(window.matchMedia(query)?.matches);
  } catch {
    return false;
  }
}

function useMediaQueryMatch(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() => readMediaQueryMatch(query));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    try {
      const mql = window.matchMedia(query);
      if (!mql) return;
      setMatches(Boolean(mql.matches));
      if (typeof mql.addEventListener !== 'function') {
        return;
      }
      const onChange = (event: MediaQueryListEvent) => {
        setMatches(Boolean(event.matches));
      };
      mql.addEventListener('change', onChange);
      return () => {
        try {
          mql.removeEventListener('change', onChange);
        } catch {
          // Ignore cleanup errors on synthetic MediaQueryList stubs
        }
      };
    } catch {
      return;
    }
  }, [query]);

  return matches;
}

export function usePrefersReducedMotion(): boolean {
  return useMediaQueryMatch('(prefers-reduced-motion: reduce)');
}

export function useForcedColors(): boolean {
  return useMediaQueryMatch('(forced-colors: active)');
}

export interface SnowPresentationInput {
  flagEnabled: boolean;
  isColdFlagsPending: boolean;
  prefersReducedMotion: boolean;
  forcedColorsActive?: boolean;
  isAccountLoading?: boolean;
  preference: SnowPreference;
  activeScreenKind: ActiveScreenKind;
  route: ActiveRoute;
  accountSubView: 'profile' | 'admin';
  hasActiveTrip: boolean;
  hasHigherPriorityBanner: boolean;
}

export interface SnowPresentationResult {
  allowedScreen: boolean;
  showNotice: boolean;
  showSnow: boolean;
}

/**
 * Pure presentation gate enforcing "no snow without a visible off switch" (WCAG 2.2 SC 2.2.2):
 * - Suppresses snow on screens without Profile or during loading/error recovery
 *   (`booting`, `landing`, `invite`, `degraded`, `isAccountLoading`, and hydrating/failed trips).
 * - Suppresses both snow and notice under `prefers-reduced-motion: reduce` and
 *   `forced-colors: active` so the UI never claims snow is falling while CSS hides it.
 * - Shows a one-time neutral notice on `home`/`trip` (excluding `add`/`account`) while
 *   `preference === null` and no higher-priority banner is active.
 * - While undecided (`preference === null`), snow only runs when a stop control is visible
 *   on screen (the notice or the open Profile sub-view).
 */
export function resolveSnowPresentation(input: SnowPresentationInput): SnowPresentationResult {
  const allowedScreen =
    input.activeScreenKind === 'home' ||
    input.activeScreenKind === 'guest-home' ||
    input.activeScreenKind === 'signed-empty' ||
    (input.activeScreenKind === 'account' && input.isAccountLoading !== true) ||
    (input.activeScreenKind === 'trip' && input.hasActiveTrip);

  if (
    !input.flagEnabled ||
    input.isColdFlagsPending ||
    input.prefersReducedMotion ||
    input.forcedColorsActive === true ||
    !allowedScreen
  ) {
    return {
      allowedScreen,
      showNotice: false,
      showSnow: false,
    };
  }

  const noticeEligibleScreen = input.route !== 'account' && input.route !== 'add';
  const showNotice =
    noticeEligibleScreen && input.preference === null && !input.hasHigherPriorityBanner;
  const stopControlOnScreen =
    showNotice || (input.route === 'account' && input.accountSubView === 'profile');

  const showSnow =
    input.preference === 'on' || (input.preference === null && stopControlOnScreen);

  return {
    allowedScreen,
    showNotice,
    showSnow,
  };
}
