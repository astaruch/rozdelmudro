/**
 * src/flags/registry.ts
 *
 * Canonical typed Feature Flags registry, storage key helpers, and schema normalizers
 * for RozdelMúdro v3 (Spec v2.3 — zero external deps, Zero PII).
 */
import { normalizeBaseScope } from '../pwa/appUpdateManager';

export const FEATURE_FLAG_URL_PREFIX = 'flag_';
export const FEATURE_FLAGS_CACHE_TTL_MS = 60 * 60 * 1000;
export const FEATURE_FLAGS_COLD_HOLD_MS = 1800;

export const FEATURE_FLAGS_CACHE_STORAGE_PREFIX = 'rm_feature_flags_cache_v1';
export const FEATURE_FLAGS_URL_OVERRIDE_STORAGE_PREFIX = 'rm_flag_url_overrides_v1';
export const LOCAL_FEATURE_FLAGS_STORAGE_PREFIX = 'rm_local_feature_flags_v1';

export type FeatureFlagName = 'guestMode' | 'christmasSnow';

export interface FeatureFlagDefinition {
  readonly name: FeatureFlagName;
  readonly defaultValue: boolean;
  readonly urlKey: string;
  readonly allowUrlOverride: boolean;
}

export const FEATURE_FLAG_REGISTRY: Readonly<Record<FeatureFlagName, FeatureFlagDefinition>> =
  Object.freeze({
    guestMode: Object.freeze({
      name: 'guestMode',
      defaultValue: true,
      urlKey: `${FEATURE_FLAG_URL_PREFIX}guest`,
      allowUrlOverride: true,
    }),
    christmasSnow: Object.freeze({
      name: 'christmasSnow',
      defaultValue: false,
      urlKey: `${FEATURE_FLAG_URL_PREFIX}snow`,
      allowUrlOverride: true,
    }),
  });

export const FEATURE_FLAG_NAMES: readonly FeatureFlagName[] = Object.freeze(
  Object.keys(FEATURE_FLAG_REGISTRY) as FeatureFlagName[],
);

export type FeatureFlagValues = Record<FeatureFlagName, boolean>;
export type FeatureFlagOverrides = Partial<Record<FeatureFlagName, boolean>>;

export const DEFAULT_FEATURE_FLAGS: Readonly<FeatureFlagValues> = Object.freeze(
  FEATURE_FLAG_NAMES.reduce((acc, name) => {
    acc[name] = FEATURE_FLAG_REGISTRY[name].defaultValue;
    return acc;
  }, {} as FeatureFlagValues),
);

export const DEFAULT_ALLOW_URL_OVERRIDES = true;

export interface RemoteFeatureFlagsConfig {
  revision: number;
  updatedAtIso: string | null;
  allowUrlOverrides: boolean;
  flags: FeatureFlagValues;
}

export interface CachedFeatureFlagsEnvelope {
  config: RemoteFeatureFlagsConfig;
  fetchedAtMs: number;
}

export const DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG: Readonly<RemoteFeatureFlagsConfig> =
  Object.freeze({
    revision: 0,
    updatedAtIso: null,
    allowUrlOverrides: DEFAULT_ALLOW_URL_OVERRIDES,
    flags: DEFAULT_FEATURE_FLAGS,
  });

function resolveScope(basePath?: string): string {
  const raw =
    basePath ??
    (typeof import.meta.env?.BASE_URL === 'string' ? import.meta.env.BASE_URL : '/');
  return normalizeBaseScope(raw);
}

export function getFeatureFlagsCacheKey(basePath?: string): string {
  return `${FEATURE_FLAGS_CACHE_STORAGE_PREFIX}:${resolveScope(basePath)}`;
}

export function getFlagUrlOverridesKey(basePath?: string): string {
  return `${FEATURE_FLAGS_URL_OVERRIDE_STORAGE_PREFIX}:${resolveScope(basePath)}`;
}

export function getLocalFeatureFlagsKey(basePath?: string): string {
  return `${LOCAL_FEATURE_FLAGS_STORAGE_PREFIX}:${resolveScope(basePath)}`;
}

export function isFeatureFlagUrlParamKey(key: string): boolean {
  return typeof key === 'string' && key.toLowerCase().startsWith(FEATURE_FLAG_URL_PREFIX);
}

export function parseBooleanFlagUrlValue(raw: string | null | undefined): boolean | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'on' || normalized === '1') return true;
  if (normalized === 'off' || normalized === '0') return false;
  return null;
}

export function formatFlagOverrideValue(value: boolean): 'on' | 'off' {
  return value ? 'on' : 'off';
}

export function normalizeFeatureFlagRevision(raw: unknown): number {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) {
    return raw;
  }
  return 0;
}

/**
 * Normalizes a remote `appConfig/featureFlags` payload strictly:
 * - Own-property strict `=== true` booleans for every registered flag.
 * - Strict boolean for `allowUrlOverrides` (defaults to `true` only when key is omitted;
 *   non-boolean malformed values fail closed to `false`).
 * - Shared non-negative safe integer revision normalizer.
 */
export function normalizeRemoteFeatureFlagsConfig(
  raw: unknown,
): RemoteFeatureFlagsConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const rawFlags =
    obj.flags && typeof obj.flags === 'object' && !Array.isArray(obj.flags)
      ? (obj.flags as Record<string, unknown>)
      : null;

  const flags = {} as FeatureFlagValues;
  for (const name of FEATURE_FLAG_NAMES) {
    flags[name] =
      rawFlags !== null &&
      Object.prototype.hasOwnProperty.call(rawFlags, name) &&
      rawFlags[name] === true;
  }

  let allowUrlOverrides: boolean;
  if (!Object.prototype.hasOwnProperty.call(obj, 'allowUrlOverrides') || obj.allowUrlOverrides === undefined) {
    allowUrlOverrides = DEFAULT_ALLOW_URL_OVERRIDES;
  } else {
    allowUrlOverrides = obj.allowUrlOverrides === true;
  }

  const updatedAtIso =
    typeof obj.updatedAtIso === 'string' && obj.updatedAtIso.trim().length > 0
      ? obj.updatedAtIso.trim()
      : null;

  return {
    revision: normalizeFeatureFlagRevision(obj.revision),
    updatedAtIso,
    allowUrlOverrides,
    flags,
  };
}
