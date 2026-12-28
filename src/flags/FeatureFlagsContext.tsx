/**
 * src/flags/FeatureFlagsContext.tsx
 *
 * Wipe-safe, zero-dependency Feature Flags React provider (Spec v2.3).
 *
 * Invariants:
 * - Mounted inside `<SyncProvider>` and consumes `getSessionGuard()` (`isNoSessionNow`,
 *   `wipeSeq`, `authEpoch`, `authSubEpoch`).
 * - Strictly decoupled from `ForegroundRefreshCoordinator`, `trackAsyncOp`, `isSyncing`,
 *   `isPassiveRefreshing`, and `'degraded'` error routing.
 * - Re-subscribes `subscribeAuthUid` strictly on `authSubEpoch` changes (never on
 *   `wipeEventCount` or `isNoSession` alone).
 * - Aborts any state or `localStorage` cache write when `isNoSessionNow()`, `wipeSeq`,
 *   or `authEpoch` changed mid-flight, or when a snapshot arrived `fromCache === true`.
 * - Fails closed on `allowUrlOverrides` in `isNoSession` unless an in-memory remote
 *   snapshot was already confirmed prior to an in-session D6-A `preserveActiveInvite` switch.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_ALLOW_URL_OVERRIDES,
  DEFAULT_FEATURE_FLAGS,
  FEATURE_FLAGS_CACHE_TTL_MS,
  FEATURE_FLAGS_COLD_HOLD_MS,
  normalizeRemoteFeatureFlagsConfig,
  type CachedFeatureFlagsEnvelope,
  type FeatureFlagOverrides,
  type FeatureFlagValues,
  type RemoteFeatureFlagsConfig,
} from './registry';
import {
  isCachedFeatureFlagsStale,
  readCachedFeatureFlags,
  readSessionFlagOverrides,
  resolveFeatureFlags,
  sanitizeFlagOverrides,
  subscribeSessionFlagOverrides,
  writeCachedFeatureFlags,
} from './resolver';

export interface FeatureFlagsSessionGuard {
  isNoSessionNow: () => boolean;
  shouldPreserveRemoteConfig?: () => boolean;
  wipeSeq: number;
  authEpoch: number;
  authSubEpoch: number;
}

export interface FeatureFlagsFetchResult {
  config: RemoteFeatureFlagsConfig;
  fromCache: boolean;
}

export interface FeatureFlagsRepositoryAdapter {
  readonly mode?: 'local' | 'firebase';
  getCurrentUid?: () => string;
  getFeatureFlags?: () => Promise<FeatureFlagsFetchResult | null>;
  subscribeAuthUid?: (listener: (uid: string | null) => void) => () => void;
}

export interface FeatureFlagsContextValue {
  flags: FeatureFlagValues;
  allowUrlOverrides: boolean;
  urlOverrides: FeatureFlagOverrides;
  appliedOverrides: FeatureFlagOverrides;
  remoteConfig: RemoteFeatureFlagsConfig | null;
  isColdFlagsPending: boolean;
  isFetchingFlags: boolean;
  lastFetchError: unknown | null;
  refreshFlags: (options?: { force?: boolean }) => Promise<RemoteFeatureFlagsConfig | null>;
  applySavedRemoteConfig: (config: RemoteFeatureFlagsConfig) => void;
  syncUrlOverridesFromSession: () => void;
}

const DEFAULT_SESSION_GUARD: FeatureFlagsSessionGuard = {
  isNoSessionNow: () => false,
  shouldPreserveRemoteConfig: () => false,
  wipeSeq: 0,
  authEpoch: 0,
  authSubEpoch: 0,
};

const VISIBILITY_RETRY_COOLDOWN_MS = 60_000;

const defaultContextValue: FeatureFlagsContextValue = {
  flags: DEFAULT_FEATURE_FLAGS,
  allowUrlOverrides: DEFAULT_ALLOW_URL_OVERRIDES,
  urlOverrides: {},
  appliedOverrides: {},
  remoteConfig: null,
  isColdFlagsPending: false,
  isFetchingFlags: false,
  lastFetchError: null,
  refreshFlags: async () => null,
  applySavedRemoteConfig: () => undefined,
  syncUrlOverridesFromSession: () => undefined,
};

const FeatureFlagsContext = createContext<FeatureFlagsContextValue>(defaultContextValue);
const HasFeatureFlagsProviderContext = createContext<boolean>(false);

export interface FeatureFlagsProviderProps {
  children: React.ReactNode;
  repository?: FeatureFlagsRepositoryAdapter;
  getSessionGuard?: () => FeatureFlagsSessionGuard;
  /** Reactive value from `SyncContext.getSessionGuard().authSubEpoch` (sole auth re-sub trigger). */
  authSubEpoch?: number;
  /** Optional reactive no-session flag (never triggers `subscribeAuthUid` re-subscription). */
  isNoSession?: boolean;
  /** True when a D6-A `preserveActiveInvite` flow is actively keeping an invite alive across wipe. */
  hasActivePendingInvite?: boolean;
  /**
   * True after an explicit preference-preserving `'logout'` so zero-PII global flags
   * (e.g., `guestMode = false` Account-Only mode) remain active on `W1` while URL overrides still clear.
   */
  preserveRemoteConfigOnNoSession?: boolean;
  /** Optional initial remote config (primarily for isolated tests). */
  initialRemoteConfig?: RemoteFeatureFlagsConfig | null;
  /** Optional initial URL overrides (primarily for isolated tests). */
  initialUrlOverrides?: FeatureFlagOverrides;
  coldHoldMs?: number;
  cacheTtlMs?: number;
  basePath?: string;
  localStorageRef?: Storage | null;
  sessionStorageRef?: Storage | null;
  nowFn?: () => number;
}

function getSafeLocalStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) return explicit;
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function getSafeSessionStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) return explicit;
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function areFlagOverridesEqual(a: FeatureFlagOverrides, b: FeatureFlagOverrides): boolean {
  const aKeys = Object.keys(a) as Array<keyof FeatureFlagOverrides>;
  const bKeys = Object.keys(b) as Array<keyof FeatureFlagOverrides>;
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

export function FeatureFlagsProvider({
  children,
  repository,
  getSessionGuard,
  authSubEpoch = 0,
  isNoSession: isNoSessionProp,
  hasActivePendingInvite = false,
  preserveRemoteConfigOnNoSession = false,
  initialRemoteConfig,
  initialUrlOverrides,
  coldHoldMs = FEATURE_FLAGS_COLD_HOLD_MS,
  cacheTtlMs = FEATURE_FLAGS_CACHE_TTL_MS,
  basePath,
  localStorageRef,
  sessionStorageRef,
  nowFn = () => Date.now(),
}: FeatureFlagsProviderProps): React.ReactElement {
  const isMountedRef = useRef(true);
  const repositoryRef = useRef(repository);
  repositoryRef.current = repository;
  const getSessionGuardRef = useRef<() => FeatureFlagsSessionGuard>(
    getSessionGuard ?? (() => DEFAULT_SESSION_GUARD),
  );
  getSessionGuardRef.current = getSessionGuard ?? (() => DEFAULT_SESSION_GUARD);
  const hasActivePendingInviteRef = useRef(hasActivePendingInvite);
  hasActivePendingInviteRef.current = hasActivePendingInvite;
  const preserveRemoteConfigOnNoSessionRef = useRef(preserveRemoteConfigOnNoSession);
  preserveRemoteConfigOnNoSessionRef.current = preserveRemoteConfigOnNoSession;
  const nowFnRef = useRef(nowFn);
  nowFnRef.current = nowFn;

  const localStore = getSafeLocalStorage(localStorageRef);
  const sessionStore = getSafeSessionStorage(sessionStorageRef);

  const initialEnvelopeRef = useRef<CachedFeatureFlagsEnvelope | null | undefined>(undefined);
  if (initialEnvelopeRef.current === undefined) {
    const guard = getSessionGuardRef.current();
    if (initialRemoteConfig !== undefined) {
      initialEnvelopeRef.current = initialRemoteConfig
        ? { config: initialRemoteConfig, fetchedAtMs: nowFnRef.current() }
        : null;
    } else if (guard.isNoSessionNow()) {
      initialEnvelopeRef.current = null;
    } else {
      initialEnvelopeRef.current = readCachedFeatureFlags(localStore, basePath);
    }
  }

  const [remoteConfig, setRemoteConfig] = useState<RemoteFeatureFlagsConfig | null>(
    () => initialEnvelopeRef.current?.config ?? null,
  );
  const remoteConfigRef = useRef<RemoteFeatureFlagsConfig | null>(remoteConfig);
  remoteConfigRef.current = remoteConfig;

  const lastCacheEnvelopeRef = useRef<CachedFeatureFlagsEnvelope | null>(
    initialEnvelopeRef.current,
  );
  const hasConfirmedRemoteRef = useRef<boolean>(initialEnvelopeRef.current !== null);

  const [urlOverrides, setUrlOverrides] = useState<FeatureFlagOverrides>(() => {
    if (initialUrlOverrides !== undefined) {
      return sanitizeFlagOverrides(initialUrlOverrides);
    }
    const guard = getSessionGuardRef.current();
    if (guard.isNoSessionNow() && !hasActivePendingInviteRef.current) {
      return {};
    }
    return readSessionFlagOverrides(sessionStore, basePath);
  });

  const canFetchFromRepo = typeof repository?.getFeatureFlags === 'function';
  const [isColdFlagsPending, setIsColdFlagsPending] = useState<boolean>(() => {
    const guard = getSessionGuardRef.current();
    if (guard.isNoSessionNow()) return false;
    if (initialEnvelopeRef.current !== null) return false;
    if (!canFetchFromRepo) return false;
    return true;
  });

  const [isFetchingFlags, setIsFetchingFlags] = useState<boolean>(false);
  const [lastFetchError, setLastFetchError] = useState<unknown | null>(null);

  const inFlightFetchRef = useRef<Promise<RemoteFeatureFlagsConfig | null> | null>(null);
  const inFlightIsForcedRef = useRef<boolean>(false);
  const fetchSeqRef = useRef<number>(0);
  const lastAuthUidRef = useRef<string | null>(repository?.getCurrentUid?.() || null);
  const lastVisibilityFailureMsRef = useRef<number | null>(null);
  const coldHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearColdHoldTimer = useCallback(() => {
    if (coldHoldTimerRef.current !== null) {
      clearTimeout(coldHoldTimerRef.current);
      coldHoldTimerRef.current = null;
    }
  }, []);

  const endColdHold = useCallback(() => {
    clearColdHoldTimer();
    if (isMountedRef.current) {
      setIsColdFlagsPending(false);
    }
  }, [clearColdHoldTimer]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearColdHoldTimer();
    };
  }, [clearColdHoldTimer]);

  // Fail-open cold hold timer (strictly <= 1,800ms)
  useEffect(() => {
    if (!isColdFlagsPending) {
      clearColdHoldTimer();
      return;
    }
    if (coldHoldMs <= 0) {
      setIsColdFlagsPending(false);
      return;
    }
    coldHoldTimerRef.current = setTimeout(() => {
      coldHoldTimerRef.current = null;
      if (isMountedRef.current) {
        setIsColdFlagsPending(false);
      }
    }, coldHoldMs);
    return clearColdHoldTimer;
  }, [clearColdHoldTimer, coldHoldMs, isColdFlagsPending]);

  const syncUrlOverridesFromSession = useCallback(() => {
    if (!isMountedRef.current) return;
    const guard = getSessionGuardRef.current();
    if (guard.isNoSessionNow() && !hasActivePendingInviteRef.current) {
      setUrlOverrides((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }
    const next = readSessionFlagOverrides(sessionStore, basePath);
    setUrlOverrides((prev) => (areFlagOverridesEqual(prev, next) ? prev : next));
  }, [basePath, sessionStore]);

  // Stay synchronized whenever hashRouter/SyncContext writes or clears sessionStorage flag overrides
  useEffect(() => {
    return subscribeSessionFlagOverrides(() => {
      syncUrlOverridesFromSession();
    });
  }, [syncUrlOverridesFromSession]);

  // Re-adopt sessionStorage overrides on mount (covers child-effect writes such as cold #/account?flag_*)
  // and whenever exiting no-session state or activating an invite after a wipe/revocation.
  useEffect(() => {
    if (initialUrlOverrides !== undefined) return;
    if (isNoSessionProp === true && !hasActivePendingInvite) return;
    syncUrlOverridesFromSession();
  }, [hasActivePendingInvite, initialUrlOverrides, isNoSessionProp, syncUrlOverridesFromSession]);

  const applySavedRemoteConfig = useCallback(
    (rawConfig: RemoteFeatureFlagsConfig) => {
      const normalized = normalizeRemoteFeatureFlagsConfig(rawConfig);
      if (!normalized) return;
      const guard = getSessionGuardRef.current();
      if (guard.isNoSessionNow()) {
        return;
      }
      fetchSeqRef.current += 1;
      const fetchedAtMs = nowFnRef.current();
      const envelope =
        writeCachedFeatureFlags(normalized, fetchedAtMs, localStore, basePath, {
          allowRevisionReset: true,
        }) ?? {
          config: normalized,
          fetchedAtMs,
        };
      lastCacheEnvelopeRef.current = envelope;
      hasConfirmedRemoteRef.current = true;
      remoteConfigRef.current = envelope.config;
      if (isMountedRef.current) {
        setRemoteConfig(envelope.config);
        setLastFetchError(null);
        setIsColdFlagsPending(false);
      }
    },
    [basePath, localStore],
  );

  const refreshFlags = useCallback(
    async (options?: { force?: boolean }): Promise<RemoteFeatureFlagsConfig | null> => {
      const force = options?.force === true;
      const repo = repositoryRef.current;
      if (!repo || typeof repo.getFeatureFlags !== 'function') {
        endColdHold();
        return remoteConfigRef.current;
      }

      const guardAtStart = getSessionGuardRef.current();
      if (guardAtStart.isNoSessionNow()) {
        endColdHold();
        return null;
      }

      if (!force) {
        const nowMs = nowFnRef.current();
        let currentEnvelope = lastCacheEnvelopeRef.current;
        if (!currentEnvelope || isCachedFeatureFlagsStale(currentEnvelope, nowMs, cacheTtlMs)) {
          const storageEnvelope = readCachedFeatureFlags(localStore, basePath);
          if (
            storageEnvelope &&
            !isCachedFeatureFlagsStale(storageEnvelope, nowMs, cacheTtlMs)
          ) {
            currentEnvelope = storageEnvelope;
          }
        }
        if (currentEnvelope && !isCachedFeatureFlagsStale(currentEnvelope, nowMs, cacheTtlMs)) {
          lastCacheEnvelopeRef.current = currentEnvelope;
          hasConfirmedRemoteRef.current = true;
          lastVisibilityFailureMsRef.current = null;
          if (
            !remoteConfigRef.current ||
            currentEnvelope.config.revision >= remoteConfigRef.current.revision
          ) {
            remoteConfigRef.current = currentEnvelope.config;
            if (isMountedRef.current) {
              setRemoteConfig(currentEnvelope.config);
            }
          }
          endColdHold();
          return currentEnvelope.config;
        }
      }

      if (inFlightFetchRef.current) {
        if (!force || inFlightIsForcedRef.current) {
          return inFlightFetchRef.current;
        }
        await inFlightFetchRef.current.catch(() => null);
      }

      const myFetchSeq = ++fetchSeqRef.current;

      const run = async (): Promise<RemoteFeatureFlagsConfig | null> => {
        if (isMountedRef.current) {
          setIsFetchingFlags(true);
        }
        try {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            const attemptGuard = getSessionGuardRef.current();
            if (!isMountedRef.current || attemptGuard.isNoSessionNow()) {
              return null;
            }
            const attemptWipeSeq = attemptGuard.wipeSeq;
            const attemptAuthEpoch = attemptGuard.authEpoch;

            const result = await repo.getFeatureFlags!();
            const guardAtEnd = getSessionGuardRef.current();
            if (
              !isMountedRef.current ||
              guardAtEnd.isNoSessionNow() ||
              guardAtEnd.wipeSeq !== attemptWipeSeq
            ) {
              return null;
            }
            if (guardAtEnd.authEpoch !== attemptAuthEpoch) {
              if (attempt === 0 && lastAuthUidRef.current) {
                continue;
              }
              return null;
            }

            // Discard stale out-of-order responses superseded by a newer fetch or applyRemoteConfig
            if (fetchSeqRef.current !== myFetchSeq) {
              return remoteConfigRef.current;
            }

            if (!result) {
              return null;
            }

            // Treat `fromCache === true` as non-authoritative (do not refresh SWR fetchedAt or overwrite cache)
            if (result.fromCache) {
              return remoteConfigRef.current;
            }

            const normalized = normalizeRemoteFeatureFlagsConfig(result.config);
            if (!normalized) {
              return remoteConfigRef.current;
            }

            const fetchedAtMs = nowFnRef.current();
            const envelope =
              writeCachedFeatureFlags(normalized, fetchedAtMs, localStore, basePath, {
                allowRevisionReset: true,
              }) ?? {
                config: normalized,
                fetchedAtMs,
              };
            lastCacheEnvelopeRef.current = envelope;
            hasConfirmedRemoteRef.current = true;
            remoteConfigRef.current = envelope.config;
            if (isMountedRef.current) {
              setRemoteConfig(envelope.config);
              setLastFetchError(null);
            }
            return envelope.config;
          }
          return null;
        } catch (err) {
          const guardAtEnd = getSessionGuardRef.current();
          if (
            isMountedRef.current &&
            !guardAtEnd.isNoSessionNow() &&
            guardAtEnd.wipeSeq === guardAtStart.wipeSeq &&
            guardAtEnd.authEpoch === guardAtStart.authEpoch
          ) {
            setLastFetchError(err);
          }
          return null;
        } finally {
          if (isMountedRef.current) {
            setIsFetchingFlags(false);
          }
          endColdHold();
        }
      };

      const promise = run().finally(() => {
        if (inFlightFetchRef.current === promise) {
          inFlightFetchRef.current = null;
          inFlightIsForcedRef.current = false;
        }
      });
      inFlightFetchRef.current = promise;
      inFlightIsForcedRef.current = force;
      return promise;
    },
    [basePath, cacheTtlMs, endColdHold, localStore],
  );

  // Subscribe to zero-init auth UID strictly on `authSubEpoch` changes
  useEffect(() => {
    const repo = repositoryRef.current;
    if (!repo || typeof repo.getFeatureFlags !== 'function') {
      endColdHold();
      return;
    }

    const handleUid = (uid: string | null) => {
      lastAuthUidRef.current = uid;
      const guard = getSessionGuardRef.current();
      if (!uid) {
        if (guard.isNoSessionNow()) {
          if (!hasActivePendingInviteRef.current) {
            const shouldPreserveRemote =
              preserveRemoteConfigOnNoSessionRef.current ||
              Boolean(guard.shouldPreserveRemoteConfig?.());
            if (!shouldPreserveRemote) {
              lastCacheEnvelopeRef.current = null;
              hasConfirmedRemoteRef.current = false;
              remoteConfigRef.current = null;
              if (isMountedRef.current) {
                setRemoteConfig(null);
              }
            }
            if (isMountedRef.current) {
              setUrlOverrides({});
            }
          }
          endColdHold();
        }
        return;
      }
      if (guard.isNoSessionNow()) {
        endColdHold();
        return;
      }
      void refreshFlags({ force: false });
    };

    if (typeof repo.subscribeAuthUid === 'function') {
      const unsubscribe = repo.subscribeAuthUid(handleUid);
      return () => {
        try {
          unsubscribe();
        } catch {
          // Ignore unsubscribe cleanup errors
        }
      };
    }

    const currentUid = repo.getCurrentUid?.() || null;
    if (currentUid || repo.mode === 'local') {
      handleUid(currentUid || 'local');
    } else {
      endColdHold();
    }
    return undefined;
  }, [authSubEpoch, endColdHold, refreshFlags]);

  // Single guarded `online` recovery when offline boot had no confirmed remote snapshot
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return;
    }
    const handleOnline = () => {
      lastVisibilityFailureMsRef.current = null;
      if (hasConfirmedRemoteRef.current) return;
      const guard = getSessionGuardRef.current();
      if (guard.isNoSessionNow()) return;
      const repo = repositoryRef.current;
      const hasUid = Boolean(lastAuthUidRef.current || repo?.getCurrentUid?.());
      if (!hasUid && repo?.mode !== 'local') return;
      void refreshFlags({ force: false });
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [refreshFlags]);

  // Guarded `visibilitychange` TTL refresh so long-lived open PWAs pick up remote flag flips
  // (e.g. turning seasonal christmasSnow OFF) once the 60-minute SWR cache expires.
  // Strictly decoupled from ForegroundRefreshCoordinator and silent when cache is fresh.
  useEffect(() => {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
      return;
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const guard = getSessionGuardRef.current();
      if (guard.isNoSessionNow()) return;
      const repo = repositoryRef.current;
      if (!repo || typeof repo.getFeatureFlags !== 'function') return;
      const hasUid = Boolean(lastAuthUidRef.current || repo.getCurrentUid?.());
      if (!hasUid && repo.mode !== 'local') return;
      const nowMs = nowFnRef.current();
      if (
        lastVisibilityFailureMsRef.current !== null &&
        nowMs >= lastVisibilityFailureMsRef.current &&
        nowMs - lastVisibilityFailureMsRef.current < VISIBILITY_RETRY_COOLDOWN_MS
      ) {
        return;
      }
      void refreshFlags({ force: false }).then(
        () => {
          const stillStale = isCachedFeatureFlagsStale(
            lastCacheEnvelopeRef.current,
            nowFnRef.current(),
            cacheTtlMs,
          );
          lastVisibilityFailureMsRef.current = stillStale ? nowFnRef.current() : null;
        },
        () => {
          lastVisibilityFailureMsRef.current = nowFnRef.current();
        },
      );
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refreshFlags]);

  // Clear in-memory remote snapshot and overrides on non-invite Shared-PC wipe
  useEffect(() => {
    const guard = getSessionGuardRef.current();
    const noSession = isNoSessionProp ?? guard.isNoSessionNow();
    if (noSession && !hasActivePendingInvite && initialRemoteConfig === undefined) {
      const shouldPreserveRemote =
        preserveRemoteConfigOnNoSession || Boolean(guard.shouldPreserveRemoteConfig?.());
      if (!shouldPreserveRemote) {
        lastCacheEnvelopeRef.current = null;
        hasConfirmedRemoteRef.current = false;
        remoteConfigRef.current = null;
        setRemoteConfig(null);
      }
      setUrlOverrides({});
      endColdHold();
    }
  }, [
    endColdHold,
    hasActivePendingInvite,
    initialRemoteConfig,
    isNoSessionProp,
    preserveRemoteConfigOnNoSession,
  ]);

  const isNoSession = isNoSessionProp ?? getSessionGuardRef.current().isNoSessionNow();
  const resolved = useMemo(
    () =>
      resolveFeatureFlags({
        remoteConfig,
        urlOverrides,
        allowUrlOverridesFallback: isNoSession ? false : DEFAULT_ALLOW_URL_OVERRIDES,
      }),
    [isNoSession, remoteConfig, urlOverrides],
  );

  const value = useMemo<FeatureFlagsContextValue>(
    () => ({
      flags: resolved.flags,
      allowUrlOverrides: resolved.allowUrlOverrides,
      urlOverrides,
      appliedOverrides: resolved.appliedOverrides,
      remoteConfig,
      isColdFlagsPending,
      isFetchingFlags,
      lastFetchError,
      refreshFlags,
      applySavedRemoteConfig,
      syncUrlOverridesFromSession,
    }),
    [
      applySavedRemoteConfig,
      isColdFlagsPending,
      isFetchingFlags,
      lastFetchError,
      refreshFlags,
      remoteConfig,
      resolved.allowUrlOverrides,
      resolved.appliedOverrides,
      resolved.flags,
      syncUrlOverridesFromSession,
      urlOverrides,
    ],
  );

  return (
    <HasFeatureFlagsProviderContext.Provider value={true}>
      <FeatureFlagsContext.Provider value={value}>{children}</FeatureFlagsContext.Provider>
    </HasFeatureFlagsProviderContext.Provider>
  );
}

export function useHasFeatureFlagsProvider(): boolean {
  return useContext(HasFeatureFlagsProviderContext);
}

export function useFeatureFlags(): FeatureFlagsContextValue {
  return useContext(FeatureFlagsContext);
}
