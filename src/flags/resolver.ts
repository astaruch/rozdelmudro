/**
 * src/flags/resolver.ts
 *
 * Pure feature-flag resolution, URL parameter extraction/stripping (`flag_*`),
 * `BASE_URL`-scoped `sessionStorage` overrides, and 60-minute SWR `localStorage` cache helpers.
 */
import {
  DEFAULT_ALLOW_URL_OVERRIDES,
  DEFAULT_FEATURE_FLAGS,
  FEATURE_FLAG_NAMES,
  FEATURE_FLAG_REGISTRY,
  FEATURE_FLAGS_CACHE_TTL_MS,
  formatFlagOverrideValue,
  getFeatureFlagsCacheKey,
  getFlagUrlOverridesKey,
  isFeatureFlagUrlParamKey,
  normalizeRemoteFeatureFlagsConfig,
  parseBooleanFlagUrlValue,
  type CachedFeatureFlagsEnvelope,
  type FeatureFlagName,
  type FeatureFlagOverrides,
  type FeatureFlagValues,
  type RemoteFeatureFlagsConfig,
} from './registry';

export type FeatureFlagResolutionSource = 'url' | 'remote' | 'default';

export interface ResolvedFeatureFlagsResult {
  flags: FeatureFlagValues;
  allowUrlOverrides: boolean;
  appliedOverrides: FeatureFlagOverrides;
  source: Record<FeatureFlagName, FeatureFlagResolutionSource>;
}

const sessionOverrideListeners = new Set<() => void>();

function emitSessionOverrideChange(): void {
  for (const listener of sessionOverrideListeners) {
    try {
      listener();
    } catch {
      // Keep subscribers isolated
    }
  }
}

export function subscribeSessionFlagOverrides(listener: () => void): () => void {
  sessionOverrideListeners.add(listener);
  return () => {
    sessionOverrideListeners.delete(listener);
  };
}

function getDefaultLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function getDefaultSessionStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function findOverridableFlagByUrlKey(rawKey: string): FeatureFlagName | null {
  const normalizedKey = rawKey.toLowerCase();
  for (const name of FEATURE_FLAG_NAMES) {
    const def = FEATURE_FLAG_REGISTRY[name];
    if (def.allowUrlOverride && def.urlKey === normalizedKey) {
      return name;
    }
  }
  return null;
}

function collectOverridesFromQuery(
  rawQuery: string,
  target: FeatureFlagOverrides,
): boolean {
  const clean = rawQuery.startsWith('?') ? rawQuery.slice(1) : rawQuery;
  if (!clean) return false;
  const params = new URLSearchParams(clean);
  let hadAnyFlagParam = false;
  for (const [key, value] of params.entries()) {
    if (!isFeatureFlagUrlParamKey(key)) continue;
    hadAnyFlagParam = true;
    const flagName = findOverridableFlagByUrlKey(key);
    if (!flagName) continue;
    const parsedBool = parseBooleanFlagUrlValue(value);
    if (parsedBool !== null) {
      target[flagName] = parsedBool;
    }
  }
  return hadAnyFlagParam;
}

/**
 * Extracts valid `flag_*` overrides from both `search` and `hash` query strings.
 * Hash query parameters take precedence over `search` parameters.
 * Reports `hadFlagParamsInUrl: true` whenever ANY `flag_*` key is present (even unknown/invalid)
 * so the router strips all `flag_*` keys cleanly.
 */
export function extractFeatureFlagUrlOverrides(
  hash: string,
  search = '',
): {
  overrides: FeatureFlagOverrides;
  hadFlagParamsInUrl: boolean;
} {
  const overrides: FeatureFlagOverrides = {};
  const hadInSearch = collectOverridesFromQuery(search, overrides);

  const rawHashBody = hash.startsWith('#') ? hash.slice(1) : hash;
  const hashQueryIdx = rawHashBody.indexOf('?');
  const rawHashQuery = hashQueryIdx >= 0 ? rawHashBody.slice(hashQueryIdx + 1) : '';
  const hadInHash = collectOverridesFromQuery(rawHashQuery, overrides);

  return {
    overrides,
    hadFlagParamsInUrl: hadInSearch || hadInHash,
  };
}

/**
 * Deletes every `flag_*` parameter from a `URLSearchParams` instance in place.
 * Returns true if at least one parameter was removed.
 */
export function stripFlagParamsFromSearchParams(params: URLSearchParams): boolean {
  let removed = false;
  for (const key of Array.from(params.keys())) {
    if (isFeatureFlagUrlParamKey(key)) {
      params.delete(key);
      removed = true;
    }
  }
  return removed;
}

export function sanitizeFlagOverrides(raw: unknown): FeatureFlagOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const cleaned: FeatureFlagOverrides = {};
  for (const name of FEATURE_FLAG_NAMES) {
    const def = FEATURE_FLAG_REGISTRY[name];
    if (!def.allowUrlOverride) continue;
    if (Object.prototype.hasOwnProperty.call(obj, name) && typeof obj[name] === 'boolean') {
      cleaned[name] = obj[name] as boolean;
    }
  }
  return cleaned;
}

export function readSessionFlagOverrides(
  storage: Storage | null | undefined = getDefaultSessionStorage(),
  basePath?: string,
): FeatureFlagOverrides {
  if (!storage) return {};
  try {
    const raw = storage.getItem(getFlagUrlOverridesKey(basePath));
    if (!raw) return {};
    return sanitizeFlagOverrides(JSON.parse(raw));
  } catch {
    return {};
  }
}

/**
 * Merges valid `flag_*` overrides into `BASE_URL`-scoped `sessionStorage`.
 * Performs zero storage writes when `overrides` has no valid entries.
 */
export function writeSessionFlagOverrides(
  overrides: FeatureFlagOverrides,
  storage: Storage | null | undefined = getDefaultSessionStorage(),
  basePath?: string,
): FeatureFlagOverrides {
  const sanitized = sanitizeFlagOverrides(overrides);
  const keys = Object.keys(sanitized) as FeatureFlagName[];
  if (keys.length === 0) {
    return readSessionFlagOverrides(storage, basePath);
  }
  const merged: FeatureFlagOverrides = {
    ...readSessionFlagOverrides(storage, basePath),
    ...sanitized,
  };
  if (storage) {
    try {
      storage.setItem(getFlagUrlOverridesKey(basePath), JSON.stringify(merged));
    } catch {
      // Ignore storage quota / privacy restrictions
    }
  }
  emitSessionOverrideChange();
  return merged;
}

export function clearSessionFlagOverrides(
  storage: Storage | null | undefined = getDefaultSessionStorage(),
  basePath?: string,
): void {
  if (storage) {
    try {
      storage.removeItem(getFlagUrlOverridesKey(basePath));
    } catch {
      // Ignore storage errors
    }
  }
  emitSessionOverrideChange();
}

export function readCachedFeatureFlags(
  storage: Storage | null | undefined = getDefaultLocalStorage(),
  basePath?: string,
): CachedFeatureFlagsEnvelope | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(getFeatureFlagsCacheKey(basePath));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { config?: unknown; fetchedAtMs?: unknown };
    const rawConfig =
      parsed?.config && typeof parsed.config === 'object' && !Array.isArray(parsed.config)
        ? (parsed.config as Record<string, unknown>)
        : null;
    const rawFlags =
      rawConfig?.flags && typeof rawConfig.flags === 'object' && !Array.isArray(rawConfig.flags)
        ? (rawConfig.flags as Record<string, unknown>)
        : null;
    // Reject partial cache entries written by an older client version missing any newly registered
    // flag key so an upgraded Admin tab never treats missing keys as fresh `false` and clobbers them.
    if (
      !rawFlags ||
      !FEATURE_FLAG_NAMES.every(
        (name) =>
          Object.prototype.hasOwnProperty.call(rawFlags, name) &&
          typeof rawFlags[name] === 'boolean',
      )
    ) {
      return null;
    }
    const config = normalizeRemoteFeatureFlagsConfig(parsed?.config);
    if (
      !config ||
      typeof parsed?.fetchedAtMs !== 'number' ||
      !Number.isFinite(parsed.fetchedAtMs) ||
      parsed.fetchedAtMs <= 0
    ) {
      return null;
    }
    return {
      config,
      fetchedAtMs: parsed.fetchedAtMs,
    };
  } catch {
    return null;
  }
}

/**
 * Persists an authoritative remote feature-flag snapshot into `BASE_URL`-scoped `localStorage`.
 * By default enforces monotonic revision so stale writers never overwrite a higher cached revision;
 * authoritative `getDocFromServer` responses pass `{ allowRevisionReset: true }` so a server-side
 * document reset (`revision: 0`) never permanently pins clients or dead-locks Admin CAS saves.
 */
export function writeCachedFeatureFlags(
  config: RemoteFeatureFlagsConfig,
  fetchedAtMs: number = Date.now(),
  storage: Storage | null | undefined = getDefaultLocalStorage(),
  basePath?: string,
  options?: { allowRevisionReset?: boolean },
): CachedFeatureFlagsEnvelope | null {
  const normalized = normalizeRemoteFeatureFlagsConfig(config);
  if (!normalized || !Number.isFinite(fetchedAtMs) || fetchedAtMs <= 0) {
    return null;
  }
  if (!options?.allowRevisionReset) {
    const existing = readCachedFeatureFlags(storage, basePath);
    if (existing && existing.config.revision > normalized.revision) {
      return existing;
    }
  }
  const envelope: CachedFeatureFlagsEnvelope = {
    config: normalized,
    fetchedAtMs,
  };
  if (storage) {
    try {
      storage.setItem(getFeatureFlagsCacheKey(basePath), JSON.stringify(envelope));
    } catch {
      // Ignore storage quota / privacy restrictions
    }
  }
  return envelope;
}

export function isCachedFeatureFlagsStale(
  envelope: CachedFeatureFlagsEnvelope | null,
  nowMs: number = Date.now(),
  ttlMs: number = FEATURE_FLAGS_CACHE_TTL_MS,
): boolean {
  if (!envelope) return true;
  const elapsed = nowMs - envelope.fetchedAtMs;
  return elapsed < 0 || elapsed >= ttlMs;
}

export function resolveFeatureFlags(input: {
  remoteConfig: RemoteFeatureFlagsConfig | null;
  urlOverrides: FeatureFlagOverrides;
  allowUrlOverridesFallback?: boolean;
}): ResolvedFeatureFlagsResult {
  const allowUrlOverrides =
    input.remoteConfig !== null
      ? input.remoteConfig.allowUrlOverrides === true
      : (input.allowUrlOverridesFallback ?? DEFAULT_ALLOW_URL_OVERRIDES) === true;

  const flags: FeatureFlagValues = { ...DEFAULT_FEATURE_FLAGS };
  const appliedOverrides: FeatureFlagOverrides = {};
  const source = {} as Record<FeatureFlagName, FeatureFlagResolutionSource>;
  for (const name of FEATURE_FLAG_NAMES) {
    source[name] = 'default';
  }

  for (const name of FEATURE_FLAG_NAMES) {
    const def = FEATURE_FLAG_REGISTRY[name];
    const overrideVal =
      allowUrlOverrides &&
      def.allowUrlOverride &&
      Object.prototype.hasOwnProperty.call(input.urlOverrides, name) &&
      typeof input.urlOverrides[name] === 'boolean'
        ? input.urlOverrides[name]
        : undefined;

    if (typeof overrideVal === 'boolean') {
      flags[name] = overrideVal === true;
      appliedOverrides[name] = overrideVal === true;
      source[name] = 'url';
    } else if (input.remoteConfig !== null) {
      flags[name] = input.remoteConfig.flags[name] === true;
      source[name] = 'remote';
    } else {
      flags[name] = def.defaultValue === true;
      source[name] = 'default';
    }
  }

  return {
    flags,
    allowUrlOverrides,
    appliedOverrides,
    source,
  };
}

/**
 * Serializes sanitized `allowUrlOverride: true` overrides into a canonical query string
 * in `FEATURE_FLAG_NAMES` order (`flag_guest=off&flag_snow=on`), or `''` when empty.
 */
export function formatFlagOverridesQuery(overrides?: FeatureFlagOverrides): string {
  if (!overrides) return '';
  const sanitized = sanitizeFlagOverrides(overrides);
  const parts: string[] = [];
  for (const name of FEATURE_FLAG_NAMES) {
    if (Object.prototype.hasOwnProperty.call(sanitized, name)) {
      const value = sanitized[name];
      if (typeof value === 'boolean') {
        parts.push(`${FEATURE_FLAG_REGISTRY[name].urlKey}=${formatFlagOverrideValue(value)}`);
      }
    }
  }
  return parts.join('&');
}

/**
 * Builds a shareable site variant URL (`<origin><pathname>#/` or
 * `<origin><pathname>#/?flag_guest=on&flag_snow=on`).
 */
export function buildSiteVariantUrl(
  overrides: FeatureFlagOverrides = {},
  loc: Pick<Location, 'origin' | 'pathname'> | undefined = typeof window !== 'undefined'
    ? window.location
    : undefined,
): string {
  const origin = loc?.origin && loc.origin !== 'null' ? loc.origin : 'https://astaruch.github.io';
  const pathname = loc?.pathname || '/';
  const query = formatFlagOverridesQuery(overrides);
  return query ? `${origin}${pathname}#/?${query}` : `${origin}${pathname}#/`;
}
