/**
 * src/__tests__/helpers/featureFlagFixtures.ts
 *
 * Shared typed test fixture builders for Feature Flags so adding a new flag in
 * `FEATURE_FLAG_REGISTRY` does not break unrelated test mocks across suites.
 */
import {
  DEFAULT_FEATURE_FLAGS,
  type FeatureFlagOverrides,
  type FeatureFlagValues,
  type RemoteFeatureFlagsConfig,
} from '../../flags';

export function makeFeatureFlags(overrides: FeatureFlagOverrides = {}): FeatureFlagValues {
  return {
    ...DEFAULT_FEATURE_FLAGS,
    ...overrides,
  };
}

export function makeRemoteFeatureFlagsConfig(
  overrides: Omit<Partial<RemoteFeatureFlagsConfig>, 'flags'> & {
    flags?: FeatureFlagOverrides;
  } = {},
): RemoteFeatureFlagsConfig {
  const { flags, ...rest } = overrides;
  return {
    revision: 1,
    updatedAtIso: null,
    allowUrlOverrides: true,
    ...rest,
    flags: makeFeatureFlags(flags),
  };
}
