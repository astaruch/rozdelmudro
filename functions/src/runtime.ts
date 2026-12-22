/**
 * functions/src/runtime.ts
 *
 * Shared Cloud Functions v2 runtime configuration, billing-DoS caps, App Check options,
 * instance-local rate limiters, kill-switch check, and live Auth lookup extracted cleanly
 * so `policyCallable.ts` and `index.ts` have zero ESM circular imports.
 */

import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import {
  HttpsError,
  type CallableOptions,
  type CallableRequest,
} from 'firebase-functions/v2/https';
import { isNonAnonymousAuthToken } from './accessPolicy.js';
import {
  InMemoryRateLimiter,
  isPlainObject,
  RpcError,
  type CallerAuthContext,
} from './handlers.js';

if (getApps().length === 0) {
  initializeApp();
}

export const IS_FUNCTIONS_EMULATOR = process.env['FUNCTIONS_EMULATOR'] === 'true';

export function resolveAllowedCallableOrigins(rawOrigins: string | undefined): string[] {
  const parsed = (rawOrigins ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => /^https:\/\/[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(origin));
  return parsed.length > 0 ? Array.from(new Set(parsed)) : ['https://astaruch.github.io'];
}

export const ALLOWED_PRODUCTION_ORIGINS = resolveAllowedCallableOrigins(
  process.env['ALLOWED_ORIGINS'],
);

export const ALLOWED_CALLABLE_CORS: Array<string | RegExp> = IS_FUNCTIONS_EMULATOR
  ? [...ALLOWED_PRODUCTION_ORIGINS, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/]
  : ALLOWED_PRODUCTION_ORIGINS;

/**
 * Dedicated least-privilege runtime Service Account shorthand (`functions-runtime@<PROJECT_ID>.iam.gserviceaccount.com`).
 * Ensures internet-facing callables and triggers never execute as the default Compute Engine Editor SA (P1-1).
 */
export const FUNCTIONS_RUNTIME_SERVICE_ACCOUNT = 'functions-runtime@';

export const FUNCTION_RUNTIME_OPTIONS: CallableOptions = {
  region: 'europe-west6',
  serviceAccount: FUNCTIONS_RUNTIME_SERVICE_ACCOUNT,
  maxInstances: 2,
  concurrency: 1,
  cpu: 'gcf_gen1',
  memory: '256MiB',
  timeoutSeconds: 10,
  ...(IS_FUNCTIONS_EMULATOR ? {} : { enforceAppCheck: true }),
  cors: ALLOWED_CALLABLE_CORS,
};

export const MUTATION_RUNTIME_OPTIONS: CallableOptions = {
  ...FUNCTION_RUNTIME_OPTIONS,
  ...(IS_FUNCTIONS_EMULATOR ? {} : { consumeAppCheckToken: true }),
};

// Instance-local rate limiters & short-lived metadata caches (P2-2, P2-4 & P1-2)
export const callableRateLimiter = new InMemoryRateLimiter(2_000);
export const tripPushRateLimiter = new InMemoryRateLimiter(1_000);
const KILL_SWITCH_CACHE_TTL_MS = 5_000;
let cachedKillSwitch: { active: boolean; fetchedAtMs: number } | null = null;

export function extractCallerIp(request: CallableRequest<unknown>): string {
  const rawReq = request.rawRequest as
    | { ip?: unknown; headers?: Record<string, unknown> }
    | undefined;
  // Prefer Google Cloud Run / GFE right-most appended X-Forwarded-For hop over client-spoofable index 0 (P3-3)
  const forwarded = rawReq?.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
    const hops = forwarded
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    const lastHop = hops[hops.length - 1];
    if (lastHop) {
      return lastHop.slice(0, 64);
    }
  }
  if (typeof rawReq?.ip === 'string' && rawReq.ip.trim().length > 0) {
    return rawReq.ip.trim().slice(0, 64);
  }
  return 'unknown';
}

export function enforceCallableRateLimit(
  bucketName: string,
  uid: string,
  request: CallableRequest<unknown>,
  limitPerMin: number,
  options?: {
    readonly limiter?: InMemoryRateLimiter;
    readonly bypassEmulator?: boolean;
    readonly nowMs?: number;
  },
): void {
  if (IS_FUNCTIONS_EMULATOR && !options?.bypassEmulator) {
    return;
  }
  const limiter = options?.limiter ?? callableRateLimiter;
  const nowMs = options?.nowMs ?? Date.now();
  const ip = extractCallerIp(request);
  const uidAllowed = limiter.check(`${bucketName}:uid:${uid}`, limitPerMin, 60_000, nowMs);
  const ipAllowed = limiter.check(`${bucketName}:ip:${ip}`, limitPerMin * 2, 60_000, nowMs);
  if (!uidAllowed || !ipAllowed) {
    throw new HttpsError(
      'resource-exhausted',
      'Too many requests in a short window. Please wait a minute and try again.',
    );
  }
}

export async function assertKillSwitchNotActive(db: Firestore = getFirestore()): Promise<void> {
  const nowMs = Date.now();
  if (
    !IS_FUNCTIONS_EMULATOR &&
    cachedKillSwitch &&
    nowMs - cachedKillSwitch.fetchedAtMs < KILL_SWITCH_CACHE_TTL_MS
  ) {
    if (cachedKillSwitch.active) {
      throw new HttpsError(
        'resource-exhausted',
        'Service temporarily paused by automated billing protection.',
      );
    }
    return;
  }
  const snap = await db.doc('_secrets/killSwitch').get();
  const active = snap.exists && Boolean(snap.data()?.['enabled'] !== false);
  cachedKillSwitch = { active, fetchedAtMs: nowMs };
  if (active) {
    throw new HttpsError(
      'resource-exhausted',
      'Service temporarily paused by automated billing protection.',
    );
  }
}

export function requireCallerUid(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }
  return uid;
}

export function extractObjectPayload<T extends object>(rawData: unknown): T {
  if (!isPlainObject(rawData)) {
    throw new RpcError('invalid-argument', 'Callable request data must be a JSON object.');
  }
  return rawData as unknown as T;
}

/**
 * Fail-closed sign-in provider extraction from the verified Firebase ID token claims.
 */
export function resolveCallerSignInProvider(request: CallableRequest<unknown>): string | null {
  const token = request.auth?.token;
  if (!token || typeof token !== 'object') {
    return null;
  }
  const firebaseClaim = (token as Record<string, unknown>)['firebase'];
  if (!firebaseClaim || typeof firebaseClaim !== 'object') {
    return null;
  }
  const provider = (firebaseClaim as Record<string, unknown>)['sign_in_provider'];
  return typeof provider === 'string' && provider.trim().length > 0 ? provider.trim() : null;
}

export function isNonAnonymousRequest(request: CallableRequest<unknown>): boolean {
  return isNonAnonymousAuthToken(request.auth?.token);
}

export function isVerifiedEmailRequest(request: CallableRequest<unknown>): boolean {
  if (!isNonAnonymousRequest(request)) {
    return false;
  }
  const token = request.auth?.token;
  return Boolean(token && (token as Record<string, unknown>)['email_verified'] === true);
}

export interface LiveAuthUserRecordLike {
  readonly disabled: boolean;
  readonly emailVerified: boolean;
  readonly providerData: ReadonlyArray<{ readonly providerId: string }>;
}

/**
 * Live Auth check (never trusts stale 1h JWT claims; avoids reading `userRecord.email`).
 * RozdelMúdro v3 supports Email/Password + Anonymous auth only (`providerId === 'password'`).
 */
export async function resolveLiveCallerAuthContext(
  uid: string,
  lookupUser: (targetUid: string) => Promise<LiveAuthUserRecordLike> = (targetUid) =>
    getAuth().getUser(targetUid),
): Promise<CallerAuthContext> {
  let userRecord: LiveAuthUserRecordLike;
  try {
    userRecord = await lookupUser(uid);
  } catch {
    throw new RpcError('unauthenticated', 'Unable to verify active authentication account.');
  }

  if (userRecord.disabled) {
    throw new RpcError('permission-denied', 'User account is disabled.');
  }

  const hasPasswordProvider = userRecord.providerData.some((p) => p.providerId === 'password');
  return {
    uid,
    hasPasswordProvider,
    emailVerified: Boolean(userRecord.emailVerified),
  };
}

export function mapErrorToHttpsError(err: unknown): HttpsError {
  if (err instanceof HttpsError) {
    return err;
  }
  if (err instanceof RpcError) {
    return new HttpsError(err.code, err.message);
  }
  return new HttpsError('internal', 'Unexpected internal RPC failure.');
}
