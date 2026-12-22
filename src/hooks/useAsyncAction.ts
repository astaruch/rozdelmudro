import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseAsyncActionOptions {
  /**
   * Optional scope key (e.g. `tripId`). When it changes, active locks reset immediately for
   * the new scope and any earlier in-flight call sees `isCurrent() === false`.
   */
  scopeKey?: unknown;
}

export interface AsyncActionContext {
  /** Returns true only while the component is mounted and the current scope/epoch is active. */
  isCurrent: () => boolean;
}

export interface UseAsyncActionReturn {
  isBusy: boolean;
  isBusyRef: { readonly current: boolean };
  run: <T>(fn: (ctx: AsyncActionContext) => Promise<T>) => Promise<T | undefined>;
  reset: () => void;
}

/**
 * Synchronous ref-locked async action hook that prevents same-tick double-taps and
 * rapid Enter-key submits, avoids post-unmount state updates, and discards stale
 * completions across `scopeKey` transitions.
 */
export function useAsyncAction(options?: UseAsyncActionOptions): UseAsyncActionReturn {
  const scopeKey = options?.scopeKey;
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const inFlightRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const epochRef = useRef<number>(0);
  const prevScopeKeyRef = useRef<unknown>(scopeKey);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  if (!Object.is(prevScopeKeyRef.current, scopeKey)) {
    prevScopeKeyRef.current = scopeKey;
    epochRef.current += 1;
    inFlightRef.current = false;
  }

  useEffect(() => {
    setIsBusy(false);
  }, [scopeKey]);

  const reset = useCallback(() => {
    epochRef.current += 1;
    inFlightRef.current = false;
    if (mountedRef.current) {
      setIsBusy(false);
    }
  }, []);

  const run = useCallback(
    async <T,>(fn: (ctx: AsyncActionContext) => Promise<T>): Promise<T | undefined> => {
      if (inFlightRef.current) {
        return undefined;
      }
      const runEpoch = epochRef.current;
      inFlightRef.current = true;
      if (mountedRef.current) {
        setIsBusy(true);
      }
      const isCurrent = () => mountedRef.current && epochRef.current === runEpoch;
      try {
        return await fn({ isCurrent });
      } finally {
        if (epochRef.current === runEpoch) {
          inFlightRef.current = false;
          if (mountedRef.current) {
            setIsBusy(false);
          }
        }
      }
    },
    [],
  );

  return {
    isBusy,
    isBusyRef: inFlightRef,
    run,
    reset,
  };
}

export interface UseKeyedAsyncActionReturn<TKey> {
  busyKeys: ReadonlySet<TKey>;
  isAnyBusy: boolean;
  isBusy: (key: TKey) => boolean;
  isBusyRef: (key: TKey) => boolean;
  run: <T>(key: TKey, fn: (ctx: AsyncActionContext) => Promise<T>) => Promise<T | undefined>;
  reset: () => void;
}

/**
 * Per-key synchronous ref-locked async action hook backed by a `Set<TKey>`.
 * Independent rows/keys can stay busy concurrently without clobbering each other's lock.
 */
export function useKeyedAsyncAction<TKey = string>(
  options?: UseAsyncActionOptions,
): UseKeyedAsyncActionReturn<TKey> {
  const scopeKey = options?.scopeKey;
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<TKey>>(() => new Set());
  const inFlightKeysRef = useRef<Set<TKey>>(new Set());
  const mountedRef = useRef<boolean>(true);
  const epochRef = useRef<number>(0);
  const prevScopeKeyRef = useRef<unknown>(scopeKey);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  if (!Object.is(prevScopeKeyRef.current, scopeKey)) {
    prevScopeKeyRef.current = scopeKey;
    epochRef.current += 1;
    inFlightKeysRef.current.clear();
  }

  useEffect(() => {
    setBusyKeys((prev) => (prev.size === 0 ? prev : new Set()));
  }, [scopeKey]);

  const reset = useCallback(() => {
    epochRef.current += 1;
    inFlightKeysRef.current.clear();
    if (mountedRef.current) {
      setBusyKeys((prev) => (prev.size === 0 ? prev : new Set()));
    }
  }, []);

  const isBusy = useCallback((key: TKey): boolean => busyKeys.has(key), [busyKeys]);

  const isBusyRef = useCallback((key: TKey): boolean => inFlightKeysRef.current.has(key), []);

  const run = useCallback(
    async <T,>(key: TKey, fn: (ctx: AsyncActionContext) => Promise<T>): Promise<T | undefined> => {
      if (inFlightKeysRef.current.has(key)) {
        return undefined;
      }
      const runEpoch = epochRef.current;
      inFlightKeysRef.current.add(key);
      if (mountedRef.current) {
        setBusyKeys(new Set(inFlightKeysRef.current));
      }
      const isCurrent = () => mountedRef.current && epochRef.current === runEpoch;
      try {
        return await fn({ isCurrent });
      } finally {
        if (epochRef.current === runEpoch) {
          inFlightKeysRef.current.delete(key);
          if (mountedRef.current) {
            setBusyKeys(new Set(inFlightKeysRef.current));
          }
        }
      }
    },
    [],
  );

  return {
    busyKeys,
    isAnyBusy: busyKeys.size > 0,
    isBusy,
    isBusyRef,
    run,
    reset,
  };
}
