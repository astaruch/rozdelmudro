/**
 * functions/src/featureFlags.ts
 *
 * Platform Admin feature-flag mutation handler (`tripCreationGate` action: `'setFeatureFlags'`).
 *
 * Security & privacy invariants (Spec v2.3):
 * - Enforces live verified email/password authentication (`callerAuth.hasPasswordProvider && emailVerified`).
 * - Bypasses the 60s platform-admin cache (`tx.getPlatformAdminUids({ bypassCache: true })`) inside the
 *   Firestore transaction so revoked admins cannot write stale mutations.
 * - Strict schema validation (non-negative safe integer `expectedRevision`, strict boolean
 *   `allowUrlOverrides`, non-empty own-property boolean `flags` subset of
 *   `['guestMode', 'christmasSnow']`) BEFORE any Firestore transaction reads (zero read amplification).
 *   Omitted known keys preserve their existing stored value (falling back to compiled defaults) so
 *   older cached Admin PWAs (`old client -> new backend`) never fail saves or clobber new flags
 *   (new clients still require Cloud Functions to deploy before saving new keys).
 * - Optimistic CAS (`expectedRevision`) throwing `RpcError('failed-precondition', 'feature_flags_revision_conflict')`.
 * - Zero actor/UID/email fields in public `appConfig/featureFlags` (< 2 KB); bounded server-only
 *   `_secrets/featureFlagsAudit` ring buffer capped at 30 entries (< 8 KB).
 */
import {
  isPlainObject,
  resolvePlatformAdminUids,
  RpcError,
  type BackendStoreAdapter,
  type CallerAuthContext,
  type TripCreationHandlerOptions,
} from './handlers.js';

export const FEATURE_FLAGS_AUDIT_MAX_ENTRIES = 30;
export const ALLOWED_FEATURE_FLAG_KEYS = ['guestMode', 'christmasSnow'] as const;

export type BackendFeatureFlagKey = (typeof ALLOWED_FEATURE_FLAG_KEYS)[number];

export interface BackendFeatureFlagsValues {
  guestMode: boolean;
  christmasSnow: boolean;
}

export type BackendFeatureFlagsPatch = Partial<BackendFeatureFlagsValues>;

export const DEFAULT_BACKEND_FEATURE_FLAGS: Readonly<BackendFeatureFlagsValues> = Object.freeze({
  guestMode: true,
  christmasSnow: false,
});

export interface BackendFeatureFlagsRecord {
  revision: number;
  updatedAtIso: string;
  allowUrlOverrides: boolean;
  flags: BackendFeatureFlagsValues;
}

export interface FeatureFlagsAuditEntry {
  revision: number;
  updatedAtIso: string;
  actorUid: string;
  allowUrlOverrides: boolean;
  flags: BackendFeatureFlagsValues;
}

export interface FeatureFlagsAuditRecord {
  entries: FeatureFlagsAuditEntry[];
}

export interface SetFeatureFlagsInput {
  uid: string;
  callerAuth: CallerAuthContext;
  expectedRevision: number;
  allowUrlOverrides: boolean;
  flags: BackendFeatureFlagsPatch;
}

export interface SetFeatureFlagsOutput {
  config: BackendFeatureFlagsRecord;
}

function assertValidFlagsPayload(raw: unknown): BackendFeatureFlagsPatch {
  if (!isPlainObject(raw)) {
    throw new RpcError('invalid-argument', 'flags must be a plain object.');
  }
  const keys = Object.keys(raw);
  if (
    keys.length === 0 ||
    !keys.every((k) => (ALLOWED_FEATURE_FLAG_KEYS as readonly string[]).includes(k))
  ) {
    throw new RpcError(
      'invalid-argument',
      'flags must contain a non-empty subset of supported feature flag keys.',
    );
  }
  const patch: BackendFeatureFlagsPatch = {};
  for (const key of ALLOWED_FEATURE_FLAG_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) {
      continue;
    }
    const value = raw[key];
    if (typeof value !== 'boolean') {
      throw new RpcError('invalid-argument', `flags.${key} must be a boolean.`);
    }
    patch[key] = value;
  }
  return patch;
}

export function validateSetFeatureFlagsPayload(raw: {
  expectedRevision: unknown;
  allowUrlOverrides: unknown;
  flags: unknown;
}): {
  expectedRevision: number;
  allowUrlOverrides: boolean;
  flags: BackendFeatureFlagsPatch;
} {
  if (
    typeof raw.expectedRevision !== 'number' ||
    !Number.isSafeInteger(raw.expectedRevision) ||
    raw.expectedRevision < 0
  ) {
    throw new RpcError('invalid-argument', 'expectedRevision must be a non-negative integer.');
  }
  if (typeof raw.allowUrlOverrides !== 'boolean') {
    throw new RpcError('invalid-argument', 'allowUrlOverrides must be a boolean.');
  }
  const flags = assertValidFlagsPayload(raw.flags);
  return {
    expectedRevision: raw.expectedRevision,
    allowUrlOverrides: raw.allowUrlOverrides,
    flags,
  };
}

export async function handleSetFeatureFlags(
  store: BackendStoreAdapter,
  input: SetFeatureFlagsInput,
  options?: TripCreationHandlerOptions,
): Promise<SetFeatureFlagsOutput> {
  if (!isPlainObject(input)) {
    throw new RpcError('invalid-argument', 'Request payload must be a JSON object.');
  }
  const uid = typeof input.uid === 'string' ? input.uid.trim() : '';
  if (!uid || uid.length > 128 || uid.includes('/')) {
    throw new RpcError('unauthenticated', 'Authentication required.');
  }
  if (
    !input.callerAuth ||
    input.callerAuth.uid !== uid ||
    !input.callerAuth.hasPasswordProvider ||
    !input.callerAuth.emailVerified
  ) {
    throw new RpcError(
      'permission-denied',
      'Only a verified email/password Platform Admin can update feature flags.',
    );
  }

  // Validate payload strictly BEFORE entering Firestore transaction (zero read amplification)
  const validated = validateSetFeatureFlagsPayload({
    expectedRevision: input.expectedRevision,
    allowUrlOverrides: input.allowUrlOverrides,
    flags: input.flags,
  });
  const validatedFlags = validated.flags;

  const nowMs = options?.now ? options.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return store.runTransaction(async (tx) => {
    // --- ALL READS FIRST ---
    const storeAdminUids = await tx.getPlatformAdminUids({ bypassCache: true });
    const adminUids = resolvePlatformAdminUids(storeAdminUids, options?.envAdminUidsRaw);
    if (!adminUids.includes(uid)) {
      throw new RpcError('permission-denied', 'Only a Platform Admin can update feature flags.');
    }

    const existing = tx.getFeatureFlags ? await tx.getFeatureFlags() : null;
    const existingAudit = tx.getFeatureFlagsAudit ? await tx.getFeatureFlagsAudit() : null;

    const currentRevision =
      existing && Number.isSafeInteger(existing.revision) && existing.revision >= 0
        ? existing.revision
        : 0;

    if (currentRevision !== input.expectedRevision) {
      throw new RpcError('failed-precondition', 'feature_flags_revision_conflict');
    }

    const existingFlags =
      existing && isPlainObject(existing.flags)
        ? (existing.flags as unknown as Record<string, unknown>)
        : null;
    const mergedFlags: BackendFeatureFlagsValues = {
      guestMode:
        typeof validatedFlags.guestMode === 'boolean'
          ? validatedFlags.guestMode
          : existingFlags !== null &&
              Object.prototype.hasOwnProperty.call(existingFlags, 'guestMode') &&
              typeof existingFlags['guestMode'] === 'boolean'
            ? existingFlags['guestMode']
            : DEFAULT_BACKEND_FEATURE_FLAGS.guestMode,
      christmasSnow:
        typeof validatedFlags.christmasSnow === 'boolean'
          ? validatedFlags.christmasSnow
          : existingFlags !== null &&
              Object.prototype.hasOwnProperty.call(existingFlags, 'christmasSnow') &&
              typeof existingFlags['christmasSnow'] === 'boolean'
            ? existingFlags['christmasSnow']
            : DEFAULT_BACKEND_FEATURE_FLAGS.christmasSnow,
    };

    const nextConfig: BackendFeatureFlagsRecord = {
      revision: currentRevision + 1,
      updatedAtIso: nowIso,
      allowUrlOverrides: input.allowUrlOverrides,
      flags: mergedFlags,
    };

    const prevEntries = Array.isArray(existingAudit?.entries) ? existingAudit.entries : [];
    const nextAuditEntry: FeatureFlagsAuditEntry = {
      revision: nextConfig.revision,
      updatedAtIso: nowIso,
      actorUid: uid,
      allowUrlOverrides: nextConfig.allowUrlOverrides,
      flags: { ...mergedFlags },
    };
    const nextAuditEntries = [...prevEntries, nextAuditEntry].slice(
      -FEATURE_FLAGS_AUDIT_MAX_ENTRIES,
    );

    // --- ALL WRITES AFTER ---
    if (!tx.setFeatureFlags || !tx.setFeatureFlagsAudit) {
      throw new RpcError('internal', 'Feature flags storage adapter is not configured.');
    }
    tx.setFeatureFlags(nextConfig);
    tx.setFeatureFlagsAudit({ entries: nextAuditEntries });

    return { config: nextConfig };
  });
}
