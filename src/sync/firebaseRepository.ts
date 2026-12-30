/**
 * src/sync/firebaseRepository.ts
 *
 * Cloud Firebase TripRepository (`europe-west6` Zürich) for RozdelMúdro v3.
 * Activated ONLY when `VITE_FIREBASE_API_KEY` and `VITE_FIREBASE_PROJECT_ID` are non-empty.
 */
import { deleteApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth,
  linkWithCredential,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  clearIndexedDbPersistence,
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  disableNetwork,
  doc,
  documentId,
  enableNetwork,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  initializeFirestore,
  limit,
  onSnapshot,
  orderBy,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  runTransaction,
  setDoc,
  startAfter,
  terminate,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Firestore,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import {
  connectFunctionsEmulator,
  getFunctions,
  httpsCallable,
  type Functions,
  type HttpsCallableOptions,
} from 'firebase/functions';
import { scrubAccidentalPii } from '../domain/export';
import { isSupportedCurrency } from '../domain/math';
import {
  cleanMemberNickname,
  hasBaseMemberNicknameChar,
  MAX_BATCH_MEMBER_NICKNAMES,
  MAX_MEMBER_NICKNAME_LENGTH,
} from '../domain/memberBatch';
import {
  isEffectiveMemberOwner,
  isMemberProtected,
  normalizeLegacyMemberProtection,
  type MemberProtectionMode,
} from '../domain/security/accessPolicy';
import {
  DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG,
  FEATURE_FLAG_NAMES,
  normalizeRemoteFeatureFlagsConfig,
  type FeatureFlagsFetchResult,
  type RemoteFeatureFlagsConfig,
} from '../flags';
import type {
  ActivityLogEntry,
  Expense,
  Locale,
  NotificationPreferences,
  OutboxMutation,
  PaymentProfile,
  SavedPaymentTemplate,
  TripMember,
  TripSubgroup,
  TripSummary,
  UserProfile,
} from '../domain/types';
import { appUpdateManager, isExactServiceWorkerScope } from '../pwa/appUpdateManager';
import {
  LOCAL_TAB_ID,
  notifySiblingTabsToReleaseHandles,
  wipeAllLocalData,
  WIPE_BROADCAST_CHANNEL_NAME,
  type SessionTeardownMode,
  type WipeAllLocalDataResult,
} from '../storage';
import { generateInviteSecret, generateRandomId } from './cryptoClient';
import { buildInviteUrl } from './hashRouter';
import {
  assertSafeFirestoreSegment,
  buildOwnerPaymentProfileFromTemplate,
  clearLocalPushRegistrationState,
  closeLocalRepositoryDb,
  deriveDevicePushSlotId,
  detectPushPlatform,
  isSafeFirestoreSegment,
  MAX_FCM_TOKEN_LENGTH,
  readExplicitActiveClientLocale,
  readLocalPushRegistrationState,
  resolveActiveClientLocale,
  sanitizeJoinedTripIds,
  sanitizeStoredFcmTokens,
  sanitizeStoredNotificationPreferences,
  sanitizeStoredSavedPayments,
  stripControlAndBidiChars,
  upsertBoundedFcmTokenSlot,
  validateAndNormalizeNotificationPreferences,
  validateAndNormalizePaymentTemplate,
  writeLocalNotificationPrefsCache,
  writeLocalPushRegistrationState,
} from './localRepository';
import {
  classifyDiagnosticOutcome,
  clearSyncStageDiagnostics,
  clearSyncStagePending,
  extractSafeDiagnosticErrorCode,
  markSyncStagePending,
  recordSyncStage,
} from './syncDiagnostics';
import {
  SyncEngineError,
  type AdminTripCreationRequest,
  type AdminTripRequestsListResult,
  type CommitOutboxResult,
  type CreateTripInput,
  type CreateTripResult,
  type GetTripWorkspaceOptions,
  type JoinedTripOverview,
  type JoinedTripsReadResult,
  type JoinTripInput,
  type JoinTripResult,
  type LinkEmailAccountOptions,
  type MergeMembersResult,
  type PreviewInviteResult,
  type RegisterPushTokenResult,
  type ReleaseMemberClaimResult,
  type RotateInviteSecretResult,
  type SavePaymentProfileOptions,
  type SaveSubgroupInput,
  type SetOrVerifyMemberPinInput,
  type SetOrVerifyMemberPinResult,
  type SubmitTripCreationOutcome,
  type SyncAccountClaimPair,
  type SyncAccountClaimResult,
  type SyncAccountStatus,
  type TripCreationRequest,
  type TripRepository,
  type WipeAndSignOutOptions,
  type TripVersionProbeResult,
  type TripVersionSnapshotEvent,
  type TripWorkspace,
} from './types';

export interface FirebaseEnvConfig {
  apiKey: string;
  projectId: string;
  authDomain?: string;
  appId?: string;
  messagingSenderId?: string;
  vapidKey?: string;
  recaptchaSiteKey?: string;
  region: string;
  useEmulator: boolean;
}

const LOCAL_INVITE_CACHE_PREFIX = 'rm_invite_';
const LOCAL_DISPLAY_NAME_KEY = 'rm_display_name';
export const PENDING_SYNC_ACCOUNT_CLAIM_STORAGE_KEY = 'rm_pending_sync_account_claim_v1';
const MUTATION_CALLABLE_OPTIONS: HttpsCallableOptions = {
  limitedUseAppCheckTokens: true,
};

export function readFirebaseEnvConfig(
  rawEnv: Record<string, unknown> = import.meta.env,
): FirebaseEnvConfig | null {
  const apiKey =
    typeof rawEnv.VITE_FIREBASE_API_KEY === 'string' ? rawEnv.VITE_FIREBASE_API_KEY.trim() : '';
  const projectId =
    typeof rawEnv.VITE_FIREBASE_PROJECT_ID === 'string'
      ? rawEnv.VITE_FIREBASE_PROJECT_ID.trim()
      : '';
  if (!apiKey || !projectId) {
    return null;
  }

  const authDomain =
    typeof rawEnv.VITE_FIREBASE_AUTH_DOMAIN === 'string' &&
    rawEnv.VITE_FIREBASE_AUTH_DOMAIN.trim()
      ? rawEnv.VITE_FIREBASE_AUTH_DOMAIN.trim()
      : `${projectId}.firebaseapp.com`;
  const appId =
    typeof rawEnv.VITE_FIREBASE_APP_ID === 'string'
      ? rawEnv.VITE_FIREBASE_APP_ID.trim()
      : undefined;
  const messagingSenderId =
    typeof rawEnv.VITE_FIREBASE_MESSAGING_SENDER_ID === 'string'
      ? rawEnv.VITE_FIREBASE_MESSAGING_SENDER_ID.trim()
      : undefined;
  const vapidKey =
    typeof rawEnv.VITE_FIREBASE_VAPID_KEY === 'string' && rawEnv.VITE_FIREBASE_VAPID_KEY.trim()
      ? rawEnv.VITE_FIREBASE_VAPID_KEY.trim()
      : undefined;
  const recaptchaSiteKey =
    typeof rawEnv.VITE_RECAPTCHA_SITE_KEY === 'string' && rawEnv.VITE_RECAPTCHA_SITE_KEY.trim()
      ? rawEnv.VITE_RECAPTCHA_SITE_KEY.trim()
      : undefined;
  const region =
    typeof rawEnv.VITE_FIREBASE_REGION === 'string' && rawEnv.VITE_FIREBASE_REGION.trim()
      ? rawEnv.VITE_FIREBASE_REGION.trim()
      : 'europe-west6';
  const useEmulator = rawEnv.VITE_USE_FIREBASE_EMULATOR === 'true';

  return {
    apiKey,
    projectId,
    authDomain,
    ...(appId ? { appId } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    ...(vapidKey ? { vapidKey } : {}),
    ...(recaptchaSiteKey ? { recaptchaSiteKey } : {}),
    region,
    useEmulator,
  };
}

export function isFirebaseConfigured(rawEnv: Record<string, unknown> = import.meta.env): boolean {
  return readFirebaseEnvConfig(rawEnv) !== null;
}

/**
 * Detects reverse deploy-skew where the client ships `action: 'add-batch'`
 * before Cloud Functions finishes rolling out the new action.
 */
export function isManageTripMembersBatchSkewError(err: unknown): boolean {
  const errObj = err as { code?: unknown; message?: unknown } | null;
  const rawCode = typeof errObj?.code === 'string' ? errObj.code.toLowerCase() : '';
  const normalizedCode = rawCode.includes('/') ? (rawCode.split('/').pop() ?? rawCode) : rawCode;
  const rawMessage =
    typeof errObj?.message === 'string'
      ? errObj.message
      : err instanceof Error
        ? err.message
        : '';
  return (
    normalizedCode === 'invalid-argument' &&
    rawMessage.includes('manageTripMembers action must be') &&
    !rawMessage.includes('"add-batch"')
  );
}

function normalizeReturnedTripMember(raw: TripMember): TripMember {
  const norm = normalizeLegacyMemberProtection(raw);
  return {
    ...raw,
    nickname: stripControlAndBidiChars(typeof raw.nickname === 'string' ? raw.nickname : ''),
    claimedByUids: Array.isArray(raw.claimedByUids) ? raw.claimedByUids : [],
    protectionMode: norm.protectionMode,
    accountOwnerUid: norm.accountOwnerUid,
    isLocked: norm.isLocked,
    isArchived: Boolean(raw.isArchived),
    createdAtIso: typeof raw.createdAtIso === 'string' ? raw.createdAtIso : '',
  };
}

/**
 * Translates Firebase Functions `HttpsError` and Firestore SDK errors into canonical `SyncEngineError` codes.
 */
export function mapFirebaseCallableError(err: unknown): SyncEngineError {
  if (err instanceof SyncEngineError) {
    return err;
  }

  const errObj = (err && typeof err === 'object' ? err : {}) as {
    code?: unknown;
    message?: unknown;
  };
  const rawCode = typeof errObj.code === 'string' ? errObj.code : '';
  const normalizedCode = rawCode.replace(/^[a-z-]+\//i, '').toLowerCase();
  const message =
    typeof errObj.message === 'string' && errObj.message.trim()
      ? errObj.message.trim()
      : err instanceof Error && err.message
        ? err.message
        : 'Cloud sync operation failed';
  const msgLower = message.toLowerCase();

  if (msgLower.includes('email_link_required')) {
    return new SyncEngineError('EMAIL_LINK_REQUIRED', message);
  }
  if (msgLower.includes('email_not_verified')) {
    return new SyncEngineError('EMAIL_NOT_VERIFIED', message);
  }
  if (msgLower.includes('invite_membership_required')) {
    return new SyncEngineError('INVITE_MEMBERSHIP_REQUIRED', message);
  }
  if (msgLower.includes('too_many_pending_trip_requests')) {
    return new SyncEngineError('TOO_MANY_PENDING_REQUESTS', message);
  }
  if (msgLower.includes('feature_flags_revision_conflict')) {
    return new SyncEngineError('FLAGS_REVISION_CONFLICT', message);
  }
  if (msgLower.includes('max_trip_members_reached')) {
    return new SyncEngineError('MAX_TRIP_MEMBERS_REACHED', message);
  }

  if (normalizedCode === 'already-exists') {
    return new SyncEngineError('MEMBER_ALREADY_CLAIMED', message);
  }

  if (normalizedCode === 'resource-exhausted') {
    if (
      msgLower.includes('billing protection') ||
      msgLower.includes('temporarily paused')
    ) {
      return new SyncEngineError('NETWORK_ERROR', message);
    }
    if (msgLower.includes('too many requests')) {
      return new SyncEngineError('AUTH_RATE_LIMITED', message);
    }
    if (
      msgLower.includes('pin') ||
      msgLower.includes('15 min') ||
      msgLower.includes('attempt') ||
      msgLower.includes('locked')
    ) {
      return new SyncEngineError('PIN_LOCKED_OUT', message);
    }
    if (
      msgLower.includes('allowed') ||
      msgLower.includes('participant') ||
      /\b(?:50|100)\s+(?:active\s+|total\s+)?(?:members?|participants?)\b/i.test(msgLower)
    ) {
      return new SyncEngineError('MAX_TRIP_MEMBERS_REACHED', message);
    }
    return new SyncEngineError('MAX_DEVICES_REACHED', message);
  }

  if (normalizedCode === 'permission-denied') {
    if (
      msgLower.includes('previdtoken') ||
      msgLower.includes('iat is stale') ||
      msgLower.includes('15 minutes')
    ) {
      return new SyncEngineError('TRANSFER_TOKEN_EXPIRED', message);
    }
    if (
      msgLower.includes('account_locked') ||
      msgLower.includes('only the linked account owner')
    ) {
      return new SyncEngineError('PERMISSION_DENIED', message);
    }
    if (msgLower.includes('invite')) {
      return new SyncEngineError('INVALID_INVITE', message);
    }
    if (msgLower.includes('pin')) {
      return new SyncEngineError('INVALID_PIN', message);
    }
    return new SyncEngineError('PERMISSION_DENIED', message);
  }

  if (normalizedCode === 'failed-precondition') {
    if (
      msgLower.includes('open_slot_confirm_takeover_required') ||
      msgLower.includes('open_slot_confirm_evict_required') ||
      msgLower.includes('account_required_for_admin')
    ) {
      return new SyncEngineError('VALIDATION_ERROR', message);
    }
    if (msgLower.includes('already claimed') || msgLower.includes('claim')) {
      return new SyncEngineError('MEMBER_ALREADY_CLAIMED', message);
    }
    if (msgLower.includes('pin secret') || msgLower.includes('pin_required')) {
      return new SyncEngineError('INVALID_PIN', message);
    }
    return new SyncEngineError('VALIDATION_ERROR', message);
  }

  if (normalizedCode === 'invalid-argument') {
    return new SyncEngineError('VALIDATION_ERROR', message);
  }

  if (normalizedCode === 'not-found') {
    return new SyncEngineError('NOT_FOUND', message);
  }

  if (normalizedCode === 'unauthenticated' || rawCode.toLowerCase().startsWith('auth/')) {
    return new SyncEngineError('AUTH_ERROR', message);
  }

  if (normalizedCode === 'unavailable' || normalizedCode === 'deadline-exceeded') {
    return new SyncEngineError('NETWORK_ERROR', message);
  }

  return new SyncEngineError('NETWORK_ERROR', message);
}

function safeIsoCompare(a: unknown, b: unknown): number {
  const sa = typeof a === 'string' ? a : '';
  const sb = typeof b === 'string' ? b : '';
  return sa.localeCompare(sb);
}

function sanitizeActivitySummary(text: string): string {
  return scrubAccidentalPii(text).trim().slice(0, 300) || 'Activity';
}

function readCachedInviteSecret(tripId: string): string | undefined {
  try {
    const val = globalThis.localStorage?.getItem(`${LOCAL_INVITE_CACHE_PREFIX}${tripId}`);
    return val || undefined;
  } catch {
    return undefined;
  }
}

function writeCachedInviteSecret(tripId: string, secret: string): void {
  try {
    globalThis.localStorage?.setItem(`${LOCAL_INVITE_CACHE_PREFIX}${tripId}`, secret);
  } catch {
    // Ignore storage errors
  }
}

function resolveLinkedProvider(user: User): 'email' | null {
  for (const info of user.providerData) {
    if (info.providerId === 'password') return 'email';
  }
  return null;
}

function buildDefaultUserProfile(uid: string, displayName: string): UserProfile {
  return {
    uid,
    displayName,
    locale: resolveActiveClientLocale(),
    theme: 'system',
    savedPayments: {},
    notificationPrefs: {
      addedInvolvingMe: true,
      editedInvolvingMe: true,
      settledWithMe: true,
      allTripActivity: false,
      hideLockScreenAmounts: false,
      mutedTripIds: [],
    },
    joinedTripIds: [],
    fcmTokens: {},
    updatedAtIso: new Date().toISOString(),
  };
}

export function computeDisplayNameProfileUpdate(
  profile: UserProfile,
  trimmedDisplayName: string,
  nowIso: string,
  onlyIfBlank?: boolean,
): UserProfile | null {
  if (onlyIfBlank && profile.displayName.trim()) {
    return null;
  }
  return {
    ...profile,
    displayName: trimmedDisplayName,
    updatedAtIso: nowIso,
  };
}

export function normalizeUserProfile(
  uid: string,
  raw: Partial<UserProfile> | undefined,
  fallbackName = '',
): UserProfile {
  const defaults = buildDefaultUserProfile(uid, fallbackName);
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  return {
    uid,
    displayName:
      typeof raw.displayName === 'string' && raw.displayName.length > 0
        ? raw.displayName.slice(0, 60)
        : fallbackName.slice(0, 60),
    locale:
      raw.locale === 'sk' || raw.locale === 'cs' || raw.locale === 'en'
        ? raw.locale
        : defaults.locale,
    theme:
      raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'system'
        ? raw.theme
        : defaults.theme,
    savedPayments: sanitizeStoredSavedPayments(raw.savedPayments),
    notificationPrefs: sanitizeStoredNotificationPreferences(raw.notificationPrefs),
    joinedTripIds: sanitizeJoinedTripIds(raw.joinedTripIds),
    fcmTokens: sanitizeStoredFcmTokens(raw.fcmTokens),
    updatedAtIso:
      typeof raw.updatedAtIso === 'string' &&
      raw.updatedAtIso.length >= 10 &&
      raw.updatedAtIso.length <= 40
        ? raw.updatedAtIso
        : defaults.updatedAtIso,
  };
}

export async function findExistingScopedServiceWorkerRegistration(): Promise<
  ServiceWorkerRegistration | undefined
> {
  if (
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !navigator.serviceWorker ||
    typeof navigator.serviceWorker.getRegistration !== 'function'
  ) {
    return undefined;
  }
  const rawBase =
    typeof import.meta.env.BASE_URL === 'string' && import.meta.env.BASE_URL.trim()
      ? import.meta.env.BASE_URL.trim()
      : '/';
  const scope = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const origin = typeof window !== 'undefined' ? window.location?.origin : null;
  try {
    const existing = await navigator.serviceWorker.getRegistration(scope);
    if (!existing || !isExactServiceWorkerScope(existing.scope, scope, origin)) {
      return undefined;
    }
    return existing;
  } catch {
    return undefined;
  }
}

async function hasExistingMessagingIndexedDb(): Promise<boolean> {
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') {
    return false;
  }
  try {
    const dbs = await indexedDB.databases();
    return dbs.some((info) => info.name === 'firebase-messaging-database');
  } catch {
    return false;
  }
}

export async function revokeBrowserPushSubscription(
  app: FirebaseApp | null,
  importMessaging: () => Promise<typeof import('firebase/messaging') | undefined> = () =>
    import('firebase/messaging'),
  options?: { hasStoredPushState?: boolean },
): Promise<{
  sdkRevoked: boolean;
  w3cUnsubscribed: boolean;
}> {
  let scopedReg: ServiceWorkerRegistration | undefined;
  let existingSub: PushSubscription | null = null;
  try {
    scopedReg = await findExistingScopedServiceWorkerRegistration();
    existingSub = (await scopedReg?.pushManager?.getSubscription?.().catch(() => null)) ?? null;
  } catch {
    // Best-effort read-only W3C push lookup (never calls navigator.serviceWorker.register)
  }

  let sdkRevoked = false;
  if (app && scopedReg) {
    const shouldRevokeSdkToken =
      Boolean(options?.hasStoredPushState) ||
      Boolean(existingSub) ||
      (await hasExistingMessagingIndexedDb());
    if (shouldRevokeSdkToken) {
      try {
        const messagingMod = await importMessaging();
        if (messagingMod && typeof messagingMod.isSupported === 'function') {
          const supported = await messagingMod.isSupported().catch(() => false);
          if (supported) {
            const messaging = messagingMod.getMessaging(app);
            // Attach our existing scoped SW registration so `@firebase/messaging`'s
            // `deleteToken()` revokes cleanly instead of attempting a 404 `/firebase-messaging-sw.js` register.
            if (
              messaging &&
              typeof messaging === 'object' &&
              !(messaging as { swRegistration?: ServiceWorkerRegistration }).swRegistration
            ) {
              try {
                (messaging as { swRegistration?: ServiceWorkerRegistration }).swRegistration =
                  scopedReg;
              } catch {
                // Ignore if messaging instance is frozen/proxied
              }
            }
            const deleted = await messagingMod.deleteToken(messaging).catch(() => false);
            sdkRevoked = deleted === true;
          }
        }
      } catch {
        // Ignore SDK token cleanup errors so W3C pushManager unsubscribe always proceeds
      }
    }
  }

  let w3cUnsubscribed = false;
  try {
    if (existingSub && typeof existingSub.unsubscribe === 'function') {
      w3cUnsubscribed = Boolean(await existingSub.unsubscribe().catch(() => false));
    }
  } catch {
    // Best-effort read-only W3C push cleanup (never calls navigator.serviceWorker.register)
  }

  return { sdkRevoked, w3cUnsubscribed };
}

async function resolvePushServiceWorkerRegistration(): Promise<
  ServiceWorkerRegistration | undefined
> {
  const reg = await appUpdateManager.ensureRegistration();
  return reg ?? undefined;
}

interface FirebaseRuntime {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  functions: Functions;
  config: FirebaseEnvConfig;
  inFlightAuthPromise: Promise<User> | null;
  wipeChannel: BroadcastChannel | null;
  hasReceivedAuthSnapshot: boolean;
}

interface AuthChangeSubscriber {
  seenInitial: boolean;
  prevFingerprint: string;
  onUserState: (user: User | null) => void;
}

const SIBLING_WIPE_SIGNOUT_MAX_AGE_MS = 1_000;
const TEARDOWN_STEP_TIMEOUT_MS = 2_000;

let activeRuntime: FirebaseRuntime | null = null;
let activeWipeCount = 0;
let externalWipeEpoch = 0;
const activeTripSnapshotUnsubscribers = new Set<() => void>();
const authUidListeners = new Set<(uid: string | null) => void>();
const authChangeSubscribers = new Set<AuthChangeSubscriber>();
const wipeResetCallbacks = new Set<() => void>();
let activeAuthUidUnsubscribe: (() => void) | null = null;

function awaitBounded(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve();
      }
    }, timeoutMs);
    promise.then(
      () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      },
      () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      },
    );
  });
}

function runWipeResetCallbacks(): void {
  for (const reset of Array.from(wipeResetCallbacks)) {
    try {
      reset();
    } catch {
      // Keep repository reset hooks isolated
    }
  }
}

function removeStaleAppCheckContainers(): void {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
    return;
  }
  try {
    const containers = document.querySelectorAll('[id^="fire_app_check_"]');
    containers.forEach((el) => {
      el.parentNode?.removeChild(el);
    });
  } catch {
    // Ignore DOM cleanup errors in restricted environments
  }
}

function buildAuthUserFingerprint(user: User | null): string {
  return user
    ? `${user.uid}:${Boolean(user.isAnonymous)}:${Boolean(user.emailVerified)}`
    : 'signed-out';
}

function notifyAuthUidListeners(uid: string | null): void {
  for (const listener of Array.from(authUidListeners)) {
    try {
      listener(uid);
    } catch {
      // Keep auth UID subscribers isolated
    }
  }
}

function detachActiveAuthUidListener(): void {
  const unsub = activeAuthUidUnsubscribe;
  activeAuthUidUnsubscribe = null;
  if (unsub) {
    try {
      unsub();
    } catch {
      // Ignore teardown errors during Shared-PC Wipe
    }
  }
  for (const sub of authChangeSubscribers) {
    sub.seenInitial = false;
    sub.prevFingerprint = '';
  }
  notifyAuthUidListeners(null);
}

function attachActiveAuthUidListener(rt: FirebaseRuntime): void {
  if (activeAuthUidUnsubscribe) {
    try {
      activeAuthUidUnsubscribe();
    } catch {
      // Ignore stale listener cleanup errors
    }
    activeAuthUidUnsubscribe = null;
  }
  const epochAtAttach = externalWipeEpoch;
  activeAuthUidUnsubscribe = onAuthStateChanged(rt.auth, (user) => {
    if (epochAtAttach !== externalWipeEpoch || activeRuntime !== rt) {
      return;
    }
    notifyAuthUidListeners(user?.uid ?? null);
    for (const sub of Array.from(authChangeSubscribers)) {
      try {
        sub.onUserState(user);
      } catch {
        // Keep auth change subscribers isolated
      }
    }
    rt.hasReceivedAuthSnapshot = true;
  });
}

function detachAllActiveTripSnapshotListeners(): void {
  if (activeTripSnapshotUnsubscribers.size === 0) {
    return;
  }
  const fns = Array.from(activeTripSnapshotUnsubscribers);
  activeTripSnapshotUnsubscribers.clear();
  for (const fn of fns) {
    try {
      fn();
    } catch {
      // Ignore listener teardown errors during Shared-PC Wipe
    }
  }
}

function getOrInitRuntime(config: FirebaseEnvConfig): FirebaseRuntime {
  if (activeWipeCount > 0) {
    throw new SyncEngineError(
      'NETWORK_ERROR',
      'Device wipe is currently in progress. Please retry in a moment.',
    );
  }
  if (activeRuntime) {
    return activeRuntime;
  }

  const existingApps = getApps();
  const app =
    existingApps[0] ??
    initializeApp({
      apiKey: config.apiKey,
      projectId: config.projectId,
      authDomain: config.authDomain,
      ...(config.appId ? { appId: config.appId } : {}),
      ...(config.messagingSenderId ? { messagingSenderId: config.messagingSenderId } : {}),
    });

  // Initialize App Check (reCAPTCHA Enterprise) BEFORE Auth, Firestore, and Functions.
  // Clear any leftover `[id^="fire_app_check_"]` DOM container from a prior deleted app first so
  // `grecaptcha.render()` never throws "reCAPTCHA has already been rendered in this element" and hangs.
  if (
    !config.useEmulator &&
    Boolean(config.appId) &&
    config.recaptchaSiteKey &&
    existingApps.length === 0
  ) {
    removeStaleAppCheckContainers();
    try {
      initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(config.recaptchaSiteKey),
        isTokenAutoRefreshEnabled: true,
      });
    } catch {
      // Ignore duplicate initialization if hot-reloaded
    }
  }

  let auth: Auth;
  try {
    // Omit popupRedirectResolver so mobile/Safari never attempts CSP-blocked apis.google.com/js/api.js
    auth = initializeAuth(app, {
      persistence: [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        browserSessionPersistence,
      ],
    });
  } catch {
    auth = getAuth(app);
  }
  let db: Firestore;
  if (typeof indexedDB !== 'undefined') {
    try {
      db = initializeFirestore(app, {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      });
    } catch {
      db = getFirestore(app);
    }
  } else {
    db = getFirestore(app);
  }
  const functions = getFunctions(app, config.region || 'europe-west6');

  if (config.useEmulator) {
    if (!auth.emulatorConfig) {
      connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    }
    if (existingApps.length === 0) {
      connectFirestoreEmulator(db, '127.0.0.1', 8080);
      connectFunctionsEmulator(functions, '127.0.0.1', 5001);
    }
  }

  activeRuntime = {
    app,
    auth,
    db,
    functions,
    config,
    inFlightAuthPromise: null,
    wipeChannel: null,
    hasReceivedAuthSnapshot: false,
  };
  attachActiveAuthUidListener(activeRuntime);

  // Cooperate with sibling RozdelMúdro tabs during Shared-PC Wipe so Firestore IndexedDB handles close promptly
  if (typeof globalThis !== 'undefined' && typeof globalThis.BroadcastChannel === 'function') {
    try {
      const wipeChannel = new globalThis.BroadcastChannel(WIPE_BROADCAST_CHANNEL_NAME);
      activeRuntime.wipeChannel = wipeChannel;
      wipeChannel.onmessage = (event) => {
        const data = event.data as { type?: unknown; senderTabId?: unknown; atMs?: unknown } | null;
        if (data?.type !== 'wipe-requested') {
          return;
        }
        if (typeof data.senderTabId === 'string' && data.senderTabId === LOCAL_TAB_ID) {
          return;
        }
        externalWipeEpoch += 1;
        detachAllActiveTripSnapshotListeners();
        detachActiveAuthUidListener();
        runWipeResetCallbacks();
        const currentRt = activeRuntime;
        if (currentRt && currentRt.app === app) {
          activeRuntime = null;
          currentRt.wipeChannel = null;
          // Only run signOut() when the wipe broadcast is fresh (< 1s old). If this sibling tab
          // was suspended on mobile and wakes seconds later after User B already signed in on Tab 1,
          // calling signOut() would delete User B's shared `firebase:authUser:*` key from IndexedDB!
          const isFreshWipeBroadcast =
            typeof data.atMs === 'number' &&
            Number.isFinite(data.atMs) &&
            Math.abs(Date.now() - data.atMs) < SIBLING_WIPE_SIGNOUT_MAX_AGE_MS;
          activeWipeCount += 1;
          void (async () => {
            try {
              if (currentRt.inFlightAuthPromise) {
                await awaitBounded(currentRt.inFlightAuthPromise, 1_000);
              }
              if (isFreshWipeBroadcast) {
                await awaitBounded(signOut(currentRt.auth), TEARDOWN_STEP_TIMEOUT_MS);
              }
              await awaitBounded(terminate(currentRt.db), TEARDOWN_STEP_TIMEOUT_MS);
              await awaitBounded(deleteApp(currentRt.app), TEARDOWN_STEP_TIMEOUT_MS);
            } finally {
              if (!activeRuntime) {
                removeStaleAppCheckContainers();
              }
              activeWipeCount = Math.max(0, activeWipeCount - 1);
            }
          })();
        }
        try {
          wipeChannel.close();
        } catch {
          // Ignore close errors
        }
      };
    } catch {
      // Ignore BroadcastChannel errors in restricted environments
    }
  }

  return activeRuntime;
}

/**
 * Resolves the `savedPayments` map written during a `users/{uid}` transaction.
 * For anonymous callers, preserves unchanged legacy v0.4.0 `savedPayments` on unrelated profile
 * writes (displayName/locale/theme/notifications) while allowing explicit `{}` clears and blocking
 * new/mutated non-empty entries (matching `firestore.rules` `users/{uid}.savedPayments` invariant).
 */
export function resolveEffectiveSavedPaymentsForProfileWrite(input: {
  isAnonymousCaller: boolean;
  docExists: boolean;
  currentSavedPayments: SavedPaymentTemplate;
  nextSavedPayments: SavedPaymentTemplate;
}): SavedPaymentTemplate {
  if (!input.isAnonymousCaller) {
    return input.nextSavedPayments;
  }
  if (Object.keys(input.nextSavedPayments).length === 0) {
    return {};
  }
  return input.docExists ? input.currentSavedPayments : {};
}

export function createFirebaseRepository(explicitConfig?: FirebaseEnvConfig): TripRepository {
  const config = explicitConfig ?? readFirebaseEnvConfig();
  if (!config) {
    throw new SyncEngineError(
      'AUTH_ERROR',
      'Cannot initialize FirebaseRepository without VITE_FIREBASE_API_KEY and VITE_FIREBASE_PROJECT_ID',
    );
  }

  const getRuntime = (): FirebaseRuntime => getOrInitRuntime(config);
  const ownTripBumpListeners = new Set<(bump: { tripId: string; updatedAtIso: string }) => void>();
  function emitOwnTripBump(tripId: string, updatedAtIso: string): void {
    for (const listener of ownTripBumpListeners) {
      try {
        listener({ tripId, updatedAtIso });
      } catch {
        // Never allow listener errors to disrupt writes
      }
    }
  }
  let adminCache: {
    uid: string;
    isPlatformAdmin: boolean;
    requests: AdminTripCreationRequest[];
    fetchedAtMs: number;
  } | null = null;

  const USER_PROFILE_CACHE_TTL_MS = 1_500;
  let userProfileCache: {
    uid: string;
    profile: UserProfile;
    fetchedAtMs: number;
  } | null = null;
  let inFlightUserProfile: {
    uid: string;
    promise: Promise<UserProfile>;
  } | null = null;
  let inFlightRecoverPromise: {
    rt: FirebaseRuntime;
    wipeEpoch: number;
    promise: Promise<boolean>;
  } | null = null;
  let authReadyRecordedRuntime: FirebaseRuntime | null = null;

  const MAX_TRIP_LEDGER_CACHE_ENTRIES = 100;
  const TRIP_LEDGER_CACHE_TTL_MS = 5 * 60_000;
  const tripLedgerCache = new Map<
    string,
    {
      uid: string;
      updatedAtIso: string;
      cachedAtMs: number;
      sortedAllMembers: TripMember[];
      expenses: Expense[];
    }
  >();
  wipeResetCallbacks.add(() => {
    adminCache = null;
    userProfileCache = null;
    inFlightUserProfile = null;
    inFlightRecoverPromise = null;
    authReadyRecordedRuntime = null;
    tripLedgerCache.clear();
  });

  function setTripLedgerCacheEntry(
    tripId: string,
    entry: {
      uid: string;
      updatedAtIso: string;
      sortedAllMembers: TripMember[];
      expenses: Expense[];
    },
  ): void {
    if (!entry.updatedAtIso || entry.updatedAtIso.length < 10) {
      return;
    }
    if (tripLedgerCache.has(tripId)) {
      tripLedgerCache.delete(tripId);
    } else if (tripLedgerCache.size >= MAX_TRIP_LEDGER_CACHE_ENTRIES) {
      const oldestKey = tripLedgerCache.keys().next().value;
      if (oldestKey !== undefined) {
        tripLedgerCache.delete(oldestKey);
      }
    }
    tripLedgerCache.set(tripId, {
      ...entry,
      cachedAtMs: Date.now(),
    });
  }

  function clearCachedInviteSecretsForTripIds(tripIds: readonly string[]): void {
    try {
      const storage = globalThis.localStorage;
      if (!storage) return;
      for (const id of tripIds) {
        if (isSafeFirestoreSegment(id)) {
          storage.removeItem(`${LOCAL_INVITE_CACHE_PREFIX}${id}`);
        }
      }
    } catch {
      // Ignore Web Storage errors in restricted contexts
    }
  }

  const DISPLAY_NAME_LOOKUP_TIMEOUT_MS = 3_500;
  const NETWORK_RECOVERY_TIMEOUT_MS = 5_000;

  function withLocalTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    timeoutMessage: string,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new SyncEngineError('NETWORK_ERROR', timeoutMessage));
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

  async function readDisplayNameBestEffort(uid: string, fallbackName = ''): Promise<string> {
    const cached =
      userProfileCache && userProfileCache.uid === uid
        ? userProfileCache.profile.displayName
        : '';
    const lookupStart = Date.now();
    try {
      const profile = await withLocalTimeout(
        getOrCreateUserProfileDoc(uid, fallbackName),
        DISPLAY_NAME_LOOKUP_TIMEOUT_MS,
        'User profile displayName lookup timed out',
      );
      return profile.displayName;
    } catch (err: unknown) {
      if (classifyDiagnosticOutcome(err) === 'timeout') {
        recordSyncStage('display_name_lookup', 'timeout', Date.now() - lookupStart);
      }
      // Clear any stalled in-flight profile promise so future retries do not rejoin a hung read
      if (inFlightUserProfile?.uid === uid) {
        inFlightUserProfile = null;
      }
      // Preserve authoritative Firebase Auth identity even if Firestore users/{uid} read fails or hangs
      return cached || fallbackName;
    }
  }

  function clearCachedInviteSecrets(): void {
    try {
      const storage = globalThis.localStorage;
      if (!storage) return;
      const toRemove: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && key.startsWith(LOCAL_INVITE_CACHE_PREFIX)) {
          toRemove.push(key);
        }
      }
      for (const key of toRemove) {
        storage.removeItem(key);
      }
    } catch {
      // Ignore Web Storage errors in restricted contexts
    }
  }

  function resolveTransientUserEmail(user: User): string | null {
    if (user.isAnonymous) return null;
    return typeof user.email === 'string' && user.email.trim().length > 0
      ? user.email.trim()
      : null;
  }

  function mapFirebaseAuthError(err: unknown, fallbackMessage: string): SyncEngineError {
    if (err instanceof SyncEngineError) {
      return err;
    }
    const code = ((err as { code?: string })?.code ?? '').toLowerCase();
    const msg = err instanceof Error && err.message ? err.message : fallbackMessage;
    if (code === 'auth/email-already-in-use' || code === 'auth/credential-already-in-use') {
      return new SyncEngineError('EMAIL_ALREADY_IN_USE', msg);
    }
    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found'
    ) {
      return new SyncEngineError('INVALID_CREDENTIALS', msg);
    }
    if (code === 'auth/invalid-email') {
      return new SyncEngineError('VALIDATION_ERROR', msg);
    }
    if (code === 'auth/too-many-requests') {
      return new SyncEngineError('AUTH_RATE_LIMITED', msg);
    }
    if (code === 'auth/user-disabled') {
      return new SyncEngineError('ACCOUNT_DISABLED', msg);
    }
    if (code === 'auth/network-request-failed') {
      return new SyncEngineError('NETWORK_ERROR', msg);
    }
    return new SyncEngineError('AUTH_ERROR', msg);
  }

  const HAD_SIGNED_IN_SESSION_STORAGE_KEY = 'rm_had_signed_in_session_v1';
  let hadSignedInSessionInMemory = false;
  let persistedSignedInSessionToStorage = false;
  let lastObservedExternalWipeEpoch = externalWipeEpoch;

  function markHadSignedInSession(): void {
    hadSignedInSessionInMemory = true;
    lastObservedExternalWipeEpoch = externalWipeEpoch;
    try {
      if (typeof globalThis.localStorage !== 'undefined') {
        globalThis.localStorage.setItem(HAD_SIGNED_IN_SESSION_STORAGE_KEY, '1');
        persistedSignedInSessionToStorage = true;
      }
    } catch {
      persistedSignedInSessionToStorage = false;
      // Ignore storage access errors in restricted browsers
    }
  }

  function clearHadSignedInSession(): void {
    hadSignedInSessionInMemory = false;
    persistedSignedInSessionToStorage = false;
    lastObservedExternalWipeEpoch = externalWipeEpoch;
    try {
      globalThis.localStorage?.removeItem(HAD_SIGNED_IN_SESSION_STORAGE_KEY);
    } catch {
      // Ignore storage access errors in restricted browsers
    }
  }

  function hasPersistedSignedInSession(): boolean {
    if (lastObservedExternalWipeEpoch !== externalWipeEpoch) {
      hadSignedInSessionInMemory = false;
      persistedSignedInSessionToStorage = false;
      lastObservedExternalWipeEpoch = externalWipeEpoch;
    }
    try {
      if (typeof globalThis.localStorage !== 'undefined') {
        if (globalThis.localStorage.getItem(HAD_SIGNED_IN_SESSION_STORAGE_KEY) === '1') {
          return true;
        }
        if (persistedSignedInSessionToStorage) {
          // Storage previously held the flag and was cleared (e.g. sibling-tab Shared-PC Wipe)
          hadSignedInSessionInMemory = false;
          persistedSignedInSessionToStorage = false;
          return false;
        }
      }
    } catch {
      // Fall back to in-memory flag in restricted browsers
    }
    return hadSignedInSessionInMemory;
  }

  async function ensureAuthenticatedUser(options?: {
    allowAnonymousCreationAfterRevocation?: boolean;
  }): Promise<User> {
    const rt = getRuntime();
    if (typeof rt.auth.authStateReady === 'function') {
      const authReadyStart = Date.now();
      markSyncStagePending('auth_ready');
      try {
        await rt.auth.authStateReady();
        const elapsedMs = Date.now() - authReadyStart;
        // Record auth_ready on first resolution per runtime or when unusually slow (>= 500ms)
        // so routine call sites never crowd useful boot/sync diagnostics out of the 12-entry buffer.
        if (authReadyRecordedRuntime !== rt || elapsedMs >= 500) {
          authReadyRecordedRuntime = rt;
          recordSyncStage('auth_ready', 'ok', elapsedMs);
        } else {
          clearSyncStagePending('auth_ready');
        }
      } catch (err: unknown) {
        recordSyncStage(
          'auth_ready',
          classifyDiagnosticOutcome(err),
          Date.now() - authReadyStart,
          extractSafeDiagnosticErrorCode(err),
        );
        throw err;
      }
    }
    if (rt.auth.currentUser) {
      if (!rt.auth.currentUser.isAnonymous) {
        markHadSignedInSession();
      }
      return rt.auth.currentUser;
    }
    if (hasPersistedSignedInSession() && !options?.allowAnonymousCreationAfterRevocation) {
      throw new SyncEngineError(
        'AUTH_ERROR',
        'Your previous session expired or was revoked. Please log in again.',
      );
    }
    if (!rt.inFlightAuthPromise) {
      rt.inFlightAuthPromise = signInAnonymously(rt.auth)
        .then((cred) => {
          if (options?.allowAnonymousCreationAfterRevocation) {
            clearHadSignedInSession();
          }
          return cred.user;
        })
        .finally(() => {
          rt.inFlightAuthPromise = null;
        });
    }
    return rt.inFlightAuthPromise;
  }

  async function getOrCreateUserProfileDoc(uid: string, fallbackName = ''): Promise<UserProfile> {
    const nowMs = Date.now();
    if (
      userProfileCache &&
      userProfileCache.uid === uid &&
      nowMs - userProfileCache.fetchedAtMs < USER_PROFILE_CACHE_TTL_MS &&
      (!fallbackName || Boolean(userProfileCache.profile.displayName))
    ) {
      return userProfileCache.profile;
    }
    if (inFlightUserProfile && inFlightUserProfile.uid === uid) {
      return inFlightUserProfile.promise;
    }

    const fetchPromise = (async (): Promise<UserProfile> => {
      const rt = getRuntime();
      const ref = doc(rt.db, 'users', uid);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const normalized = normalizeUserProfile(
          uid,
          snap.data() as Partial<UserProfile>,
          fallbackName,
        );
        userProfileCache = { uid, profile: normalized, fetchedAtMs: Date.now() };
        return normalized;
      }
      const createdOrLoaded = await runTransaction(rt.db, async (tx) => {
        const txSnap = await tx.get(ref);
        if (txSnap.exists()) {
          return normalizeUserProfile(uid, txSnap.data() as Partial<UserProfile>, fallbackName);
        }
        const created = buildDefaultUserProfile(uid, fallbackName);
        tx.set(ref, created);
        return created;
      });
      userProfileCache = { uid, profile: createdOrLoaded, fetchedAtMs: Date.now() };
      return createdOrLoaded;
    })().finally(() => {
      if (inFlightUserProfile?.promise === fetchPromise) {
        inFlightUserProfile = null;
      }
    });

    inFlightUserProfile = { uid, promise: fetchPromise };
    return fetchPromise;
  }

  async function mutateUserProfileTransaction(
    db: Firestore,
    uid: string,
    fallbackName: string,
    mutator: (current: UserProfile, nowIso: string) => UserProfile | null,
  ): Promise<UserProfile> {
    const userRef = doc(db, 'users', uid);
    const updatedProfile = await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      const nowIso = new Date().toISOString();
      const current = snap.exists()
        ? normalizeUserProfile(uid, snap.data() as Partial<UserProfile>, fallbackName)
        : buildDefaultUserProfile(uid, fallbackName);
      const next = mutator(current, nowIso);
      if (next === null) {
        if (!snap.exists()) {
          tx.set(userRef, current);
        }
        return current;
      }
      // Strict privacy invariant: NEVER write `email` into `users/{uid}`!
      const isAnonymousCaller = Boolean(getRuntime().auth.currentUser?.isAnonymous);
      const effectiveSavedPayments = resolveEffectiveSavedPaymentsForProfileWrite({
        isAnonymousCaller,
        docExists: snap.exists(),
        currentSavedPayments: sanitizeStoredSavedPayments(current.savedPayments),
        nextSavedPayments: sanitizeStoredSavedPayments(next.savedPayments),
      });
      const payload: UserProfile = {
        uid,
        displayName: next.displayName.slice(0, 60),
        locale:
          next.locale === 'sk' || next.locale === 'cs' || next.locale === 'en'
            ? next.locale
            : current.locale,
        theme:
          next.theme === 'light' || next.theme === 'dark' || next.theme === 'system'
            ? next.theme
            : current.theme,
        savedPayments: effectiveSavedPayments,
        notificationPrefs: sanitizeStoredNotificationPreferences(next.notificationPrefs),
        joinedTripIds: sanitizeJoinedTripIds(next.joinedTripIds),
        fcmTokens: sanitizeStoredFcmTokens(next.fcmTokens),
        updatedAtIso: next.updatedAtIso || nowIso,
      };
      tx.set(userRef, payload);
      return payload;
    });
    userProfileCache = { uid, profile: updatedProfile, fetchedAtMs: Date.now() };
    return updatedProfile;
  }

  const EXPENSE_PAGE_SIZE = 500;
  const MAX_EXPENSE_PAGES = 4; // 2,000 expenses ceiling before fail-closed truncation guard (P1-1)

  async function fetchAllTripExpensesPaginated(
    db: Firestore,
    tripId: string,
  ): Promise<{ expenses: Expense[]; fromCache: boolean }> {
    const colRef = collection(db, 'trips', tripId, 'expenses');
    const allExpenses: Expense[] = [];
    let fromCache = false;
    let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

    for (let page = 0; page < MAX_EXPENSE_PAGES; page += 1) {
      const pageQuery: Query<DocumentData> = cursor
        ? query(colRef, orderBy(documentId()), startAfter(cursor), limit(EXPENSE_PAGE_SIZE))
        : query(colRef, orderBy(documentId()), limit(EXPENSE_PAGE_SIZE));
      const snap: QuerySnapshot<DocumentData> = await getDocs(pageQuery);
      if (snap.metadata?.fromCache) {
        fromCache = true;
      }
      for (const d of snap.docs) {
        const rawExp = d.data() as Expense;
        allExpenses.push({
          ...rawExp,
          id: d.id,
          tripId,
          description: stripControlAndBidiChars(
            typeof rawExp.description === 'string' ? rawExp.description : '',
          ),
        });
      }
      if (snap.docs.length < EXPENSE_PAGE_SIZE) {
        return { expenses: allExpenses, fromCache };
      }
      cursor = snap.docs[snap.docs.length - 1] ?? null;
      if (!cursor) {
        return { expenses: allExpenses, fromCache };
      }
    }

    // Final page was full: probe 1 doc further to fail closed instead of silently computing partial balances
    const overflowProbe = await getDocs(
      query(colRef, orderBy(documentId()), startAfter(cursor!), limit(1)),
    );
    if (overflowProbe.metadata?.fromCache) {
      fromCache = true;
    }
    if (!overflowProbe.empty) {
      throw new SyncEngineError(
        'VALIDATION_ERROR',
        `LEDGER_LIMIT_EXCEEDED: Trip exceeds the maximum ${EXPENSE_PAGE_SIZE * MAX_EXPENSE_PAGES} expenses supported per ledger.`,
      );
    }
    return { expenses: allExpenses, fromCache };
  }

  async function resolveCallerClaimedMemberId(
    db: Firestore,
    tripId: string,
    uid: string,
  ): Promise<string | null> {
    try {
      const membersSnap = await getDocs(
        query(collection(db, 'trips', tripId, 'members'), limit(110)),
      );
      let archivedOwnedId: string | null = null;
      for (const mDoc of membersSnap.docs) {
        const m = mDoc.data() as Partial<TripMember>;
        const claimed = Array.isArray(m.claimedByUids) ? m.claimedByUids : [];
        if (claimed.includes(uid)) {
          if (!m.isArchived) {
            return mDoc.id;
          }
          if (!archivedOwnedId) {
            archivedOwnedId = mDoc.id;
          }
        }
      }
      return archivedOwnedId;
    } catch {
      return null;
    }
  }

  async function collectPrevAllowedTripIdsBeforeSwitch(
    prevUid: string,
    prevJoinedTripIds: string[],
  ): Promise<string[]> {
    const rt = getRuntime();
    const tripIds = new Set<string>(prevJoinedTripIds);
    try {
      const snap = await getDocs(
        query(collection(rt.db, 'trips'), where('allowedUids', 'array-contains', prevUid), limit(100)),
      );
      for (const d of snap.docs) {
        tripIds.add(d.id);
      }
    } catch {
      // Ignore query errors if offline
    }
    return Array.from(tripIds).slice(0, 25);
  }

  return {
    mode: 'firebase',
    isApprovalGateActive: true,

    getCurrentUid(): string {
      return activeRuntime?.auth.currentUser?.uid ?? '';
    },

    hasPersistedSignedInSession(): boolean {
      return hasPersistedSignedInSession();
    },

    subscribeAuthUid(listener: (uid: string | null) => void): () => void {
      // Zero-init invariant: NEVER call getRuntime()/getOrInitRuntime() or ensureAuthenticatedUser()!
      authUidListeners.add(listener);
      let active = true;
      const rt = activeRuntime;
      const wipeEpochAtStart = externalWipeEpoch;
      if (rt) {
        const readyPromise =
          typeof rt.auth.authStateReady === 'function'
            ? rt.auth.authStateReady()
            : Promise.resolve();
        void readyPromise.then(() => {
          if (!active || wipeEpochAtStart !== externalWipeEpoch || activeRuntime !== rt) {
            return;
          }
          try {
            listener(rt.auth.currentUser?.uid ?? null);
          } catch {
            // Keep subscriber errors isolated
          }
        });
      }
      return () => {
        active = false;
        authUidListeners.delete(listener);
      };
    },

    async getFeatureFlags(): Promise<FeatureFlagsFetchResult | null> {
      // Wipe-safe template mirroring `probeTripVersion`: NEVER call getRuntime() or ensureAuthenticatedUser().
      const wipeEpochAtStart = externalWipeEpoch;
      const rt = activeRuntime;
      if (!rt) {
        return null;
      }
      if (typeof rt.auth.authStateReady === 'function') {
        await rt.auth.authStateReady();
      }
      if (
        wipeEpochAtStart !== externalWipeEpoch ||
        activeRuntime !== rt ||
        !rt.auth.currentUser
      ) {
        return null;
      }
      try {
        const snap = await getDocFromServer(doc(rt.db, 'appConfig', 'featureFlags'));
        if (
          wipeEpochAtStart !== externalWipeEpoch ||
          activeRuntime !== rt ||
          !rt.auth.currentUser
        ) {
          return null;
        }
        if (snap.metadata?.fromCache) {
          return {
            config: {
              ...DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG,
              flags: { ...DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG.flags },
            },
            fromCache: true,
          };
        }
        if (!snap.exists()) {
          return {
            config: {
              ...DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG,
              flags: { ...DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG.flags },
            },
            fromCache: false,
          };
        }
        const normalized = normalizeRemoteFeatureFlagsConfig(snap.data()) ?? {
          ...DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG,
          flags: { ...DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG.flags },
        };
        return {
          config: normalized,
          fromCache: false,
        };
      } catch (err: unknown) {
        if (err instanceof SyncEngineError) {
          throw err;
        }
        throw mapFirebaseCallableError(err);
      }
    },

    async setFeatureFlags(input): Promise<RemoteFeatureFlagsConfig> {
      const rt = activeRuntime;
      if (!rt || !rt.auth.currentUser) {
        throw new SyncEngineError(
          'AUTH_ERROR',
          'Authentication required to update feature flags.',
        );
      }
      const gateRpc = httpsCallable<
        Record<string, unknown>,
        { config: RemoteFeatureFlagsConfig }
      >(rt.functions, 'tripCreationGate', MUTATION_CALLABLE_OPTIONS);
      try {
        const serializedFlags: Record<string, boolean> = {};
        for (const name of FEATURE_FLAG_NAMES) {
          serializedFlags[name] = input.flags[name] === true;
        }
        const res = await gateRpc({
          action: 'setFeatureFlags',
          expectedRevision: input.expectedRevision,
          allowUrlOverrides: input.allowUrlOverrides,
          flags: serializedFlags,
        });
        const normalized = normalizeRemoteFeatureFlagsConfig(res.data?.config);
        if (!normalized) {
          throw new SyncEngineError(
            'VALIDATION_ERROR',
            'Invalid feature flags response from server.',
          );
        }
        return normalized;
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    subscribeToAuthChanges(listener: () => void): () => void {
      // Zero-init invariant: NEVER call getRuntime()/getOrInitRuntime() here so post-wipe
      // subscriptions on InviteJoinView / Account settings do not resurrect Firebase App /
      // App Check / Auth / Firestore on disk while `isWipedSession === true`.
      // Seed `seenInitial` ONLY when the active runtime has already received its first
      // `onAuthStateChanged` snapshot — otherwise cold-booting while `currentUser` is still `null`
      // would treat the restored user snapshot as a live sign-in transition and double-refresh.
      const hasSnapshot = activeRuntime?.hasReceivedAuthSnapshot === true;
      const subscriber: AuthChangeSubscriber = {
        seenInitial: hasSnapshot,
        prevFingerprint:
          hasSnapshot && activeRuntime
            ? buildAuthUserFingerprint(activeRuntime.auth.currentUser)
            : '',
        onUserState: (user) => {
          if (user && !user.isAnonymous) {
            markHadSignedInSession();
          }
          const nextFingerprint = buildAuthUserFingerprint(user);
          if (!subscriber.seenInitial) {
            subscriber.seenInitial = true;
            subscriber.prevFingerprint = nextFingerprint;
            return;
          }
          if (nextFingerprint !== subscriber.prevFingerprint) {
            subscriber.prevFingerprint = nextFingerprint;
            const nextUid = user?.uid ?? '';
            if (adminCache && adminCache.uid !== nextUid) {
              adminCache = null;
            }
            if (userProfileCache && userProfileCache.uid !== nextUid) {
              userProfileCache = null;
            }
            if (inFlightUserProfile && inFlightUserProfile.uid !== nextUid) {
              inFlightUserProfile = null;
            }
            if (!nextUid) {
              tripLedgerCache.clear();
            }
            // Notify on authenticated state transitions OR unexpected SDK session invalidation
            // (intentional wipeAndSignOut clears the persisted flag before calling signOut).
            if (user || hasPersistedSignedInSession()) {
              listener();
            }
          }
        },
      };
      authChangeSubscribers.add(subscriber);
      return () => {
        authChangeSubscribers.delete(subscriber);
      };
    },

    async getAccountStatus(): Promise<SyncAccountStatus> {
      try {
        const user = await ensureAuthenticatedUser();
        const displayName = await readDisplayNameBestEffort(user.uid);
        const linkedProvider = resolveLinkedProvider(user);
        const email = resolveTransientUserEmail(user);
        const emailVerified = linkedProvider === 'email' ? Boolean(user.emailVerified) : false;
        const isPlatformAdmin = user.isAnonymous
          ? false
          : adminCache && adminCache.uid === user.uid
            ? adminCache.isPlatformAdmin
            : undefined;
        return {
          uid: user.uid,
          isAnonymous: user.isAnonymous,
          linkedProvider,
          displayName,
          email,
          emailVerified,
          ...(isPlatformAdmin !== undefined ? { isPlatformAdmin } : {}),
        };
      } catch (err: unknown) {
        if (err instanceof SyncEngineError) {
          throw err;
        }
        const rawCode =
          typeof (err as { code?: unknown })?.code === 'string'
            ? ((err as { code: string }).code || '').toLowerCase()
            : '';
        if (rawCode.startsWith('auth/')) {
          throw mapFirebaseAuthError(err, 'Failed to load account status');
        }
        throw mapFirebaseCallableError(err);
      }
    },

    async getDisplayName(): Promise<string> {
      const user = await ensureAuthenticatedUser();
      const profile = await getOrCreateUserProfileDoc(user.uid);
      return profile.displayName;
    },

    async setDisplayName(
      displayName: string,
      options?: { onlyIfBlank?: boolean },
    ): Promise<void> {
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      const trimmed = displayName.trim().slice(0, 40);
      let wroteDisplayName = !options?.onlyIfBlank;
      try {
        // Pass '' (not `trimmed`) as fallbackName so existing users/{uid} docs with
        // displayName: '' are NOT pre-populated before the `onlyIfBlank` check runs.
        await mutateUserProfileTransaction(rt.db, user.uid, '', (profile, nowIso) => {
          const nextProfile = computeDisplayNameProfileUpdate(
            profile,
            trimmed,
            nowIso,
            options?.onlyIfBlank,
          );
          if (!nextProfile) {
            wroteDisplayName = false;
            return null;
          }
          wroteDisplayName = true;
          return nextProfile;
        });
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
      if (wroteDisplayName && trimmed) {
        try {
          globalThis.localStorage?.setItem(LOCAL_DISPLAY_NAME_KEY, trimmed);
        } catch {
          // Ignore storage errors
        }
      }
    },

    async syncUserLocale(locale: Locale): Promise<void> {
      if (locale !== 'sk' && locale !== 'cs' && locale !== 'en') {
        throw new SyncEngineError('VALIDATION_ERROR', 'Unsupported locale');
      }
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      try {
        await mutateUserProfileTransaction(rt.db, user.uid, '', (profile, nowIso) => {
          if (profile.locale === locale) {
            return null;
          }
          return {
            ...profile,
            locale,
            updatedAtIso: nowIso,
          };
        });
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async linkEmailAccount(
      email: string,
      password: string,
      linkOptions?: LinkEmailAccountOptions,
    ): Promise<SyncAccountStatus> {
      const trimmedEmail = email.trim();
      if (!trimmedEmail) {
        throw new SyncEngineError('VALIDATION_ERROR', 'Email address is required.');
      }
      if (password.length < 14 || password.length > 4096) {
        throw new SyncEngineError(
          'VALIDATION_ERROR',
          'Password must be between 14 and 4096 characters.',
        );
      }

      const rt = getRuntime();
      if (typeof rt.auth.authStateReady === 'function') {
        await rt.auth.authStateReady();
      }
      if (rt.inFlightAuthPromise) {
        await rt.inFlightAuthPromise.catch(() => undefined);
      }
      const existingUser = rt.auth.currentUser;

      // When no anonymous guest session exists (e.g. post-wipe W1 or D6-A invite switch),
      // create the email/password user directly so failed sign-up never leaves an orphan
      // anonymous Auth user or users/{anonUid} Firestore document.
      if (!existingUser) {
        let newlyCreated = false;
        let finalUser: User;
        try {
          const created = await createUserWithEmailAndPassword(rt.auth, trimmedEmail, password);
          finalUser = created.user;
          newlyCreated = true;
        } catch (err: unknown) {
          const code = ((err as { code?: string })?.code ?? '').toLowerCase();
          if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') {
            if (linkOptions?.strictCreateOnly) {
              throw mapFirebaseAuthError(err, 'Email address is already in use');
            }
            try {
              const signedIn = await signInWithEmailAndPassword(rt.auth, trimmedEmail, password);
              finalUser = signedIn.user;
            } catch (signInErr: unknown) {
              throw mapFirebaseAuthError(signInErr, 'Failed to sign in to email account');
            }
          } else {
            throw mapFirebaseAuthError(err, 'Failed to create email account');
          }
        }

        if (newlyCreated && !finalUser.emailVerified) {
          await sendEmailVerification(finalUser).catch(() => undefined);
        }
        if (!finalUser.isAnonymous) {
          markHadSignedInSession();
        }
        adminCache = null;
        userProfileCache = null;
        inFlightUserProfile = null;
        tripLedgerCache.clear();

        const displayName = await readDisplayNameBestEffort(finalUser.uid);
        return {
          uid: finalUser.uid,
          isAnonymous: finalUser.isAnonymous,
          linkedProvider: resolveLinkedProvider(finalUser),
          displayName,
          email: resolveTransientUserEmail(finalUser),
          emailVerified: Boolean(finalUser.emailVerified),
        };
      }

      const user = existingUser;
      const prevUid = user.uid;
      const wasAnonymous = user.isAnonymous;
      let prevDisplayName = '';
      let prevJoinedTripIds: string[] = [];
      try {
        const prevProfile = await getOrCreateUserProfileDoc(prevUid);
        prevDisplayName = prevProfile.displayName;
        prevJoinedTripIds = prevProfile.joinedTripIds;
      } catch {
        // Proceed with Auth upgrade even if pre-link profile read fails transiently
      }
      const prevAllowedTripIds = linkOptions?.strictCreateOnly
        ? []
        : await collectPrevAllowedTripIdsBeforeSwitch(prevUid, prevJoinedTripIds);
      const prevIdToken =
        !linkOptions?.strictCreateOnly && wasAnonymous
          ? await user.getIdToken(true).catch(() => null)
          : null;
      const credential = EmailAuthProvider.credential(trimmedEmail, password);

      let newlyLinked = false;
      let finalUser: User;
      try {
        const linked = await linkWithCredential(user, credential);
        finalUser = linked.user;
        newlyLinked = true;
      } catch (err: unknown) {
        const code = ((err as { code?: string })?.code ?? '').toLowerCase();
        if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') {
          if (linkOptions?.strictCreateOnly) {
            throw mapFirebaseAuthError(err, 'Email address is already in use');
          }
          try {
            const signedIn = await signInWithEmailAndPassword(rt.auth, trimmedEmail, password);
            finalUser = signedIn.user;
          } catch (signInErr: unknown) {
            throw mapFirebaseAuthError(signInErr, 'Failed to sign in to email account');
          }
          userProfileCache = null;
          inFlightUserProfile = null;
          tripLedgerCache.clear();
          if (finalUser.uid !== prevUid && prevIdToken && prevAllowedTripIds.length > 0) {
            try {
              const transferRpc = httpsCallable<
                { prevIdToken: string; tripIds: string[] },
                Record<string, unknown>
              >(rt.functions, 'mergeMembers');
              await transferRpc({
                prevIdToken,
                tripIds: prevAllowedTripIds.slice(0, 25),
              });
            } catch {
              // Ignore best-effort programmatic transfer failure; never fall back to joinTrip member duplication
            }
          }
        } else {
          throw mapFirebaseAuthError(err, 'Failed to link email account');
        }
      }

      if (newlyLinked) {
        // Refresh the ID token immediately so newly minted password provider claims propagate
        // to Firestore rules and callables, and persist the bounded claim-sync recovery marker.
        await finalUser.getIdToken(true).catch(() => undefined);
        try {
          globalThis.localStorage?.setItem(PENDING_SYNC_ACCOUNT_CLAIM_STORAGE_KEY, finalUser.uid);
        } catch {
          // Ignore storage unavailability
        }
        tripLedgerCache.clear();
      }
      if (newlyLinked && !finalUser.emailVerified) {
        await sendEmailVerification(finalUser).catch(() => undefined);
      }
      if (!finalUser.isAnonymous) {
        markHadSignedInSession();
      }
      if (adminCache && adminCache.uid !== finalUser.uid) {
        adminCache = null;
      }

      const displayName = await readDisplayNameBestEffort(
        finalUser.uid,
        prevDisplayName,
      );
      return {
        uid: finalUser.uid,
        isAnonymous: finalUser.isAnonymous,
        linkedProvider: resolveLinkedProvider(finalUser),
        displayName,
        email: resolveTransientUserEmail(finalUser),
        emailVerified: Boolean(finalUser.emailVerified),
      };
    },

    async captureAnonymousIdTokenForTransfer(): Promise<string | null> {
      const rt = getRuntime();
      if (typeof rt.auth.authStateReady === 'function') {
        await rt.auth.authStateReady();
      }
      if (rt.inFlightAuthPromise) {
        await rt.inFlightAuthPromise.catch(() => undefined);
      }
      const current = rt.auth.currentUser;
      if (!current || !current.isAnonymous) {
        return null;
      }
      try {
        return await current.getIdToken(true);
      } catch {
        return null;
      }
    },

    async signInEmailAccount(email: string, password: string): Promise<SyncAccountStatus> {
      const trimmedEmail = email.trim();
      if (!trimmedEmail) {
        throw new SyncEngineError('VALIDATION_ERROR', 'Email address is required.');
      }
      if (!password || password.length > 4096) {
        throw new SyncEngineError('VALIDATION_ERROR', 'Password is required.');
      }

      const rt = getRuntime();
      if (typeof rt.auth.authStateReady === 'function') {
        await rt.auth.authStateReady();
      }
      if (rt.inFlightAuthPromise) {
        await rt.inFlightAuthPromise.catch(() => undefined);
      }
      const current = rt.auth.currentUser;
      if (current && !current.isAnonymous && resolveLinkedProvider(current) !== null) {
        throw new SyncEngineError(
          'AUTH_ERROR',
          'Sign out before signing in with a different account.',
        );
      }

      let finalUser: User;
      try {
        const signedIn = await signInWithEmailAndPassword(rt.auth, trimmedEmail, password);
        finalUser = signedIn.user;
      } catch (err: unknown) {
        throw mapFirebaseAuthError(err, 'Failed to sign in to email account');
      }

      if (!finalUser.isAnonymous) {
        markHadSignedInSession();
      }
      adminCache = null;
      userProfileCache = null;
      inFlightUserProfile = null;
      inFlightRecoverPromise = null;
      authReadyRecordedRuntime = null;
      tripLedgerCache.clear();
      clearSyncStageDiagnostics();

      const displayName = await readDisplayNameBestEffort(finalUser.uid);
      return {
        uid: finalUser.uid,
        isAnonymous: finalUser.isAnonymous,
        linkedProvider: resolveLinkedProvider(finalUser),
        displayName,
        email: resolveTransientUserEmail(finalUser),
        emailVerified: Boolean(finalUser.emailVerified),
      };
    },

    async transferAnonymousSessionClaims(
      prevIdToken: string,
      tripIds: string[],
    ): Promise<string[]> {
      if (!prevIdToken || prevIdToken.trim().length < 20) {
        throw new SyncEngineError('VALIDATION_ERROR', 'Valid prevIdToken is required.');
      }
      const rt = getRuntime();
      await ensureAuthenticatedUser();
      const transferRpc = httpsCallable<
        { prevIdToken: string; tripIds: string[] },
        { transferredTripIds?: string[] }
      >(rt.functions, 'mergeMembers');
      try {
        const res = await transferRpc({
          prevIdToken: prevIdToken.trim(),
          tripIds: tripIds.filter((id) => isSafeFirestoreSegment(id)).slice(0, 25),
        });
        userProfileCache = null;
        inFlightUserProfile = null;
        tripLedgerCache.clear();
        return Array.isArray(res.data?.transferredTripIds) ? res.data.transferredTripIds : [];
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async clearLocalGuestArtifactsOnDiscard(
      prevAnonymousUid?: string,
      discardedTripIds?: readonly string[],
    ): Promise<void> {
      if (Array.isArray(discardedTripIds)) {
        clearCachedInviteSecretsForTripIds(discardedTripIds);
      } else {
        clearCachedInviteSecrets();
      }
      tripLedgerCache.clear();
      let hadStoredGuestPush = false;
      if (prevAnonymousUid) {
        const prevPushState = readLocalPushRegistrationState(prevAnonymousUid);
        hadStoredGuestPush = Boolean(prevPushState.slotId || prevPushState.token);
        clearLocalPushRegistrationState(prevAnonymousUid);
      }
      const rt = activeRuntime;

      // Always invalidate/rotate any browser SW push subscription & FCM token on Discard so a shared
      // token registered on `users/{anonUid}.fcmTokens` becomes UNREGISTERED at FCM (P2-1).
      // (`SyncContext.completeAnonymousTransfer` re-registers once afterwards when `pushEnabled` is true.)
      await revokeBrowserPushSubscription(rt?.app ?? null, undefined, {
        hasStoredPushState: hadStoredGuestPush,
      });
    },

    async sendPasswordReset(email: string): Promise<void> {
      const trimmed = email.trim();
      if (!trimmed) {
        throw new SyncEngineError('VALIDATION_ERROR', 'Email address is required.');
      }
      const rt = getRuntime();
      try {
        await sendPasswordResetEmail(rt.auth, trimmed);
      } catch (err: unknown) {
        throw mapFirebaseAuthError(err, 'Failed to send password reset email.');
      }
    },

    async sendEmailVerificationLink(): Promise<void> {
      const user = await ensureAuthenticatedUser();
      if (user.isAnonymous || !resolveLinkedProvider(user)) {
        throw new SyncEngineError(
          'EMAIL_LINK_REQUIRED',
          'Link an email and password account before sending a verification email.',
        );
      }
      if (user.emailVerified) {
        return;
      }
      try {
        await sendEmailVerification(user);
      } catch (err: unknown) {
        throw mapFirebaseAuthError(err, 'Failed to send verification email.');
      }
    },

    async refreshAccountVerification(): Promise<SyncAccountStatus> {
      const user = await ensureAuthenticatedUser();
      if (!user.isAnonymous) {
        try {
          await reload(user);
          if (user.emailVerified) {
            await user.getIdToken(true).catch(() => undefined);
          }
        } catch (err: unknown) {
          throw mapFirebaseCallableError(err);
        }
      }
      return this.getAccountStatus();
    },

    async checkEmailVerifiedFast(): Promise<boolean> {
      const wipeEpochAtStart = externalWipeEpoch;
      const rt = activeRuntime;
      if (!rt) {
        return false;
      }
      if (typeof rt.auth.authStateReady === 'function') {
        await rt.auth.authStateReady();
      }
      if (wipeEpochAtStart !== externalWipeEpoch || activeRuntime !== rt) {
        return false;
      }
      const user = rt.auth.currentUser;
      if (!user || user.isAnonymous) {
        return false;
      }
      try {
        await reload(user);
        if (wipeEpochAtStart !== externalWipeEpoch || activeRuntime !== rt) {
          return false;
        }
        if (!user.emailVerified) {
          return false;
        }
        await user.getIdToken(true).catch(() => undefined);
        return true;
      } catch {
        return false;
      }
    },

    async listJoinedTripsWithMeta(listOptions?: {
      bypassLedgerCache?: boolean;
    }): Promise<JoinedTripsReadResult> {
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      const uid = user.uid;
      if (listOptions?.bypassLedgerCache) {
        userProfileCache = null;
      }
      try {
        const tripsQuery = query(
          collection(rt.db, 'trips'),
          where('allowedUids', 'array-contains', uid),
          limit(100),
        );
        const snap = await getDocs(tripsQuery);
        const source: 'server' | 'cache' = snap.metadata?.fromCache ? 'cache' : 'server';
        const trips = snap.docs
          .map((d) => {
            const raw = d.data() as TripSummary;
            return {
              ...raw,
              id: d.id,
              isSettled: Boolean(raw.isSettled),
              adminUids: Array.isArray(raw.adminUids) ? raw.adminUids : [],
              allowedUids: Array.isArray(raw.allowedUids) ? raw.allowedUids : [],
              createdAtIso: typeof raw.createdAtIso === 'string' ? raw.createdAtIso : '',
              updatedAtIso: typeof raw.updatedAtIso === 'string' ? raw.updatedAtIso : '',
            };
          })
          .sort((a, b) => safeIsoCompare(b.updatedAtIso, a.updatedAtIso));

        const nowMs = Date.now();
        const overviews: JoinedTripOverview[] = [];
        for (const trip of trips) {
          const cached = listOptions?.bypassLedgerCache ? undefined : tripLedgerCache.get(trip.id);
          let sortedAllMembers: TripMember[];
          let expenses: Expense[];

          if (
            cached &&
            cached.uid === uid &&
            trip.updatedAtIso.length >= 10 &&
            cached.updatedAtIso === trip.updatedAtIso &&
            nowMs - cached.cachedAtMs < TRIP_LEDGER_CACHE_TTL_MS
          ) {
            sortedAllMembers = cached.sortedAllMembers;
            expenses = cached.expenses;
          } else {
            const [membersSnap, expensePageResult] = await Promise.all([
              getDocs(query(collection(rt.db, 'trips', trip.id, 'members'), limit(110))),
              fetchAllTripExpensesPaginated(rt.db, trip.id),
            ]);
            expenses = expensePageResult.expenses;
            sortedAllMembers = membersSnap.docs
              .map((d) => {
                const m = d.data() as TripMember;
                const norm = normalizeLegacyMemberProtection(m);
                return {
                  ...m,
                  id: d.id,
                  nickname: stripControlAndBidiChars(
                    typeof m.nickname === 'string' ? m.nickname : '',
                  ),
                  claimedByUids: Array.isArray(m.claimedByUids) ? m.claimedByUids : [],
                  protectionMode: norm.protectionMode,
                  accountOwnerUid: norm.accountOwnerUid,
                  isLocked: norm.isLocked,
                  isArchived: Boolean(m.isArchived),
                  createdAtIso: typeof m.createdAtIso === 'string' ? m.createdAtIso : '',
                };
              })
              .sort((a, b) => safeIsoCompare(a.createdAtIso, b.createdAtIso));

            if (
              source === 'server' &&
              !membersSnap.metadata?.fromCache &&
              !expensePageResult.fromCache
            ) {
              setTripLedgerCacheEntry(trip.id, {
                uid,
                updatedAtIso: trip.updatedAtIso,
                sortedAllMembers,
                expenses,
              });
            }
          }

          const activeMembers = sortedAllMembers.filter((m) => !m.isArchived);
          const myMember = activeMembers.find((m) => m.claimedByUids.includes(uid)) ?? null;
          overviews.push({
            trip,
            members: activeMembers,
            allMembers: sortedAllMembers,
            expenses,
            myMemberId: myMember?.id ?? null,
            isAdmin: trip.adminUids.includes(uid),
          });
        }
        return { trips: overviews, source };
      } catch (err: unknown) {
        if (err instanceof SyncEngineError) {
          throw err;
        }
        throw mapFirebaseCallableError(err);
      }
    },

    async listJoinedTrips(listOptions?: {
      bypassLedgerCache?: boolean;
    }): Promise<JoinedTripOverview[]> {
      const result = await this.listJoinedTripsWithMeta!(listOptions);
      return result.trips;
    },

    async probeTripVersion(tripId: string): Promise<TripVersionProbeResult> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      // P0-2 / R2-01 invariant: never call ensureAuthenticatedUser() (which can trigger
      // signInAnonymously()) and never re-initialize Firebase after a local/sibling wipe.
      const wipeEpochAtStart = externalWipeEpoch;
      const rt = activeRuntime;
      if (!rt) {
        throw new SyncEngineError('AUTH_ERROR', 'No active session for trip version probe');
      }
      if (typeof rt.auth.authStateReady === 'function') {
        await rt.auth.authStateReady();
      }
      if (wipeEpochAtStart !== externalWipeEpoch || activeRuntime !== rt) {
        throw new SyncEngineError('AUTH_ERROR', 'Session was wiped during trip version probe');
      }
      const currentUser = rt.auth.currentUser;
      if (!currentUser) {
        throw new SyncEngineError('AUTH_ERROR', 'No authenticated user for trip version probe');
      }
      try {
        const snap = await getDocFromServer(doc(rt.db, 'trips', tripId));
        if (wipeEpochAtStart !== externalWipeEpoch || activeRuntime !== rt) {
          throw new SyncEngineError('AUTH_ERROR', 'Session was wiped during trip version probe');
        }
        if (snap.metadata?.fromCache) {
          return {
            exists: snap.exists(),
            updatedAtIso: null,
            fromCache: true,
          };
        }
        if (!snap.exists()) {
          return {
            exists: false,
            updatedAtIso: null,
            fromCache: false,
          };
        }
        const raw = snap.data() as Partial<TripSummary> | undefined;
        const updatedAtIso =
          typeof raw?.updatedAtIso === 'string' && raw.updatedAtIso.length > 0
            ? raw.updatedAtIso
            : null;
        return {
          exists: true,
          updatedAtIso,
          fromCache: false,
        };
      } catch (err: unknown) {
        if (err instanceof SyncEngineError) {
          throw err;
        }
        throw mapFirebaseCallableError(err);
      }
    },

    subscribeOwnTripVersionBumps(
      listener: (bump: { tripId: string; updatedAtIso: string }) => void,
    ): () => void {
      ownTripBumpListeners.add(listener);
      return () => {
        ownTripBumpListeners.delete(listener);
      };
    },

    subscribeTripVersion(
      tripId: string,
      onVersion: (event: TripVersionSnapshotEvent) => void,
      onError?: (err: SyncEngineError) => void,
    ): () => void {
      assertSafeFirestoreSegment(tripId, 'tripId');
      // D1-A / R2-05: read activeRuntime and rt.auth.currentUser directly — never call
      // ensureAuthenticatedUser() (which triggers signInAnonymously()) or revive a wiped runtime.
      const wipeEpochAtStart = externalWipeEpoch;
      const rt = activeRuntime;
      if (!rt || !rt.auth.currentUser) {
        onError?.(
          new SyncEngineError('AUTH_ERROR', 'No active authenticated session for trip listener'),
        );
        return () => undefined;
      }

      let detached = false;
      let rawUnsubscribe: (() => void) | null = null;
      const detach = (): void => {
        if (detached) return;
        detached = true;
        activeTripSnapshotUnsubscribers.delete(detach);
        if (rawUnsubscribe) {
          const fn = rawUnsubscribe;
          rawUnsubscribe = null;
          try {
            fn();
          } catch {
            // Ignore unsubscribe errors
          }
        }
      };

      activeTripSnapshotUnsubscribers.add(detach);
      try {
        rawUnsubscribe = onSnapshot(
          doc(rt.db, 'trips', tripId),
          (snap) => {
            if (
              detached ||
              wipeEpochAtStart !== externalWipeEpoch ||
              activeRuntime !== rt ||
              !rt.auth.currentUser
            ) {
              detach();
              return;
            }
            const exists = snap.exists();
            const raw = exists ? (snap.data() as Partial<TripSummary> | undefined) : undefined;
            const updatedAtIso =
              exists && typeof raw?.updatedAtIso === 'string' && raw.updatedAtIso.length > 0
                ? raw.updatedAtIso
                : null;
            onVersion({
              exists,
              updatedAtIso,
              fromCache: Boolean(snap.metadata?.fromCache),
            });
          },
          (err) => {
            if (detached || wipeEpochAtStart !== externalWipeEpoch || activeRuntime !== rt) {
              detach();
              return;
            }
            onError?.(mapFirebaseCallableError(err));
          },
        );
      } catch (err: unknown) {
        detach();
        onError?.(err instanceof SyncEngineError ? err : mapFirebaseCallableError(err));
        return () => undefined;
      }

      return detach;
    },

    async getTripWorkspace(
      tripId: string,
      options?: GetTripWorkspaceOptions,
    ): Promise<TripWorkspace> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      const uid = user.uid;
      const includeActivity = options?.includeActivity !== false;
      const bypassLedgerCache = Boolean(options?.bypassLedgerCache);
      let trip: TripSummary;
      let sortedAllMembers: TripMember[];
      let subgroupsSnap;
      let profilesSnap;
      let expenses: Expense[];
      let activitySnap: QuerySnapshot<DocumentData> | null;
      let fromCache = false;
      try {
        const tripSnap = await getDoc(doc(rt.db, 'trips', tripId));
        if (tripSnap.metadata?.fromCache) {
          fromCache = true;
        }
        if (!tripSnap.exists()) {
          throw new SyncEngineError('NOT_FOUND', 'Trip not found');
        }
        const rawTrip = tripSnap.data() as TripSummary;
        trip = {
          ...rawTrip,
          id: tripSnap.id,
          isSettled: Boolean(rawTrip.isSettled),
          adminUids: Array.isArray(rawTrip.adminUids) ? rawTrip.adminUids : [],
          allowedUids: Array.isArray(rawTrip.allowedUids) ? rawTrip.allowedUids : [],
          createdAtIso: typeof rawTrip.createdAtIso === 'string' ? rawTrip.createdAtIso : '',
          updatedAtIso: typeof rawTrip.updatedAtIso === 'string' ? rawTrip.updatedAtIso : '',
        };

        const nowMs = Date.now();
        const cached = bypassLedgerCache ? undefined : tripLedgerCache.get(tripId);
        const canReuseCachedLedger =
          Boolean(cached) &&
          cached!.uid === uid &&
          trip.updatedAtIso.length >= 10 &&
          cached!.updatedAtIso === trip.updatedAtIso &&
          nowMs - cached!.cachedAtMs < TRIP_LEDGER_CACHE_TTL_MS;

        if (canReuseCachedLedger && cached) {
          sortedAllMembers = cached.sortedAllMembers;
          expenses = cached.expenses;
          [subgroupsSnap, profilesSnap, activitySnap] = await Promise.all([
            getDocs(query(collection(rt.db, 'trips', tripId, 'subgroups'), limit(100))),
            getDocs(query(collection(rt.db, 'trips', tripId, 'paymentProfiles'), limit(110))),
            includeActivity
              ? getDocs(
                  query(
                    collection(rt.db, 'trips', tripId, 'activity'),
                    orderBy('createdAtIso', 'desc'),
                    limit(100),
                  ),
                )
              : Promise.resolve(null),
          ]);
          fromCache =
            fromCache ||
            Boolean(subgroupsSnap.metadata?.fromCache) ||
            Boolean(profilesSnap.metadata?.fromCache) ||
            Boolean(activitySnap?.metadata?.fromCache);
        } else {
          let membersSnap;
          let expensePageResult;
          [membersSnap, subgroupsSnap, profilesSnap, expensePageResult, activitySnap] =
            await Promise.all([
              getDocs(query(collection(rt.db, 'trips', tripId, 'members'), limit(110))),
              getDocs(query(collection(rt.db, 'trips', tripId, 'subgroups'), limit(100))),
              getDocs(query(collection(rt.db, 'trips', tripId, 'paymentProfiles'), limit(110))),
              fetchAllTripExpensesPaginated(rt.db, tripId),
              includeActivity
                ? getDocs(
                    query(
                      collection(rt.db, 'trips', tripId, 'activity'),
                      orderBy('createdAtIso', 'desc'),
                      limit(100),
                    ),
                  )
                : Promise.resolve(null),
            ]);
          expenses = expensePageResult.expenses;
          fromCache =
            fromCache ||
            Boolean(membersSnap.metadata?.fromCache) ||
            Boolean(subgroupsSnap.metadata?.fromCache) ||
            Boolean(profilesSnap.metadata?.fromCache) ||
            expensePageResult.fromCache ||
            Boolean(activitySnap?.metadata?.fromCache);
          sortedAllMembers = membersSnap.docs
            .map((d) => {
              const m = d.data() as TripMember;
              const norm = normalizeLegacyMemberProtection(m);
              return {
                ...m,
                id: d.id,
                nickname: stripControlAndBidiChars(typeof m.nickname === 'string' ? m.nickname : ''),
                claimedByUids: Array.isArray(m.claimedByUids) ? m.claimedByUids : [],
                protectionMode: norm.protectionMode,
                accountOwnerUid: norm.accountOwnerUid,
                isLocked: norm.isLocked,
                isArchived: Boolean(m.isArchived),
                createdAtIso: typeof m.createdAtIso === 'string' ? m.createdAtIso : '',
              };
            })
            .sort((a, b) => safeIsoCompare(a.createdAtIso, b.createdAtIso));
          if (!fromCache) {
            setTripLedgerCacheEntry(tripId, {
              uid,
              updatedAtIso: trip.updatedAtIso,
              sortedAllMembers,
              expenses,
            });
          }
        }
      } catch (err: unknown) {
        if (err instanceof SyncEngineError) {
          throw err;
        }
        throw mapFirebaseCallableError(err);
      }
      const activeMembers = sortedAllMembers.filter((m) => !m.isArchived);

      const subgroups = subgroupsSnap.docs
        .map((d) => {
          const sg = d.data() as TripSubgroup;
          return {
            ...sg,
            id: d.id,
            name: stripControlAndBidiChars(typeof sg.name === 'string' ? sg.name : ''),
          };
        })
        .sort((a, b) => safeIsoCompare(a.name, b.name));

      const paymentProfiles: Record<string, PaymentProfile> = Object.create(null) as Record<
        string,
        PaymentProfile
      >;
      for (const p of profilesSnap.docs) {
        if (!isSafeFirestoreSegment(p.id)) continue;
        const data = p.data() as Partial<PaymentProfile> | undefined;
        if (!data || typeof data !== 'object') continue;
        const sanitizedFields = sanitizeStoredSavedPayments(data);
        paymentProfiles[p.id] = {
          memberId: p.id,
          ...sanitizedFields,
          configuredByOwner: Boolean(data.configuredByOwner),
          updatedAtIso: typeof data.updatedAtIso === 'string' ? data.updatedAtIso : '',
        };
      }

      const activity = activitySnap
        ? activitySnap.docs
            .map((d) => {
              const rawAct = d.data() as ActivityLogEntry;
              return {
                ...rawAct,
                id: d.id,
                tripId,
                summaryText: sanitizeActivitySummary(
                  stripControlAndBidiChars(
                    typeof rawAct.summaryText === 'string' ? rawAct.summaryText : '',
                  ),
                ),
              };
            })
            .sort((a, b) => safeIsoCompare(b.createdAtIso, a.createdAtIso))
        : [];

      const myMember = activeMembers.find((m) => m.claimedByUids.includes(uid)) ?? null;
      const inviteSecret = readCachedInviteSecret(tripId);
      const inviteUrl = inviteSecret ? buildInviteUrl(tripId, inviteSecret) : undefined;

      return {
        trip,
        members: activeMembers,
        allMembers: sortedAllMembers,
        subgroups,
        paymentProfiles,
        expenses,
        activity,
        activityLoaded: includeActivity,
        ...(fromCache ? { fromCache: true } : {}),
        myMemberId: myMember?.id ?? null,
        isAdmin: trip.adminUids.includes(uid),
        ...(inviteSecret ? { inviteSecret } : {}),
        ...(inviteUrl ? { inviteUrl } : {}),
      };
    },

    async submitTripCreation(input: CreateTripInput): Promise<SubmitTripCreationOutcome> {
      const rt = getRuntime();
      await ensureAuthenticatedUser();
      const trimmedName = input.name.trim();
      if (trimmedName.length < 1 || trimmedName.length > 80) {
        throw new SyncEngineError('INVALID_INPUT', 'Trip name must be 1 to 80 characters');
      }
      if (!isSupportedCurrency(input.baseCurrency)) {
        throw new SyncEngineError('INVALID_INPUT', 'Unsupported base currency');
      }

      const candidateSecret = generateInviteSecret();
      const gateRpc = httpsCallable<
        Record<string, unknown>,
        | {
            status: 'created';
            trip: TripSummary;
            myMemberId: string;
            inviteSecret: string;
          }
        | {
            status: 'pending';
            request: TripCreationRequest;
          }
      >(rt.functions, 'tripCreationGate', MUTATION_CALLABLE_OPTIONS);

      try {
        const res = await gateRpc({
          action: 'submit',
          name: trimmedName,
          baseCurrency: input.baseCurrency,
          ...(input.creatorNickname ? { creatorNickname: input.creatorNickname.trim() } : {}),
          ...(input.initialMemberNames ? { initialMemberNames: input.initialMemberNames } : {}),
          inviteSecret: candidateSecret,
        });

        const data = res.data;
        if (data.status === 'created') {
          const effectiveSecret =
            typeof data.inviteSecret === 'string' && data.inviteSecret.trim()
              ? data.inviteSecret.trim()
              : candidateSecret;
          writeCachedInviteSecret(data.trip.id, effectiveSecret);
          return {
            kind: 'created',
            result: {
              trip: data.trip,
              myMemberId: data.myMemberId,
              inviteSecret: effectiveSecret,
              inviteUrl: buildInviteUrl(data.trip.id, effectiveSecret),
            },
          };
        }

        return {
          kind: 'pending',
          request: data.request,
        };
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async createTrip(input: CreateTripInput): Promise<CreateTripResult> {
      const outcome = await this.submitTripCreation!(input);
      if (outcome.kind === 'created') {
        return outcome.result;
      }
      throw new SyncEngineError(
        'PERMISSION_DENIED',
        'Trip creation request submitted and awaiting Platform Admin approval.',
      );
    },

    async listMyTripRequests(): Promise<TripCreationRequest[]> {
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      if (user.isAnonymous) {
        return [];
      }
      try {
        const snap = await getDocs(
          query(collection(rt.db, 'tripRequests'), where('requesterUid', '==', user.uid), limit(20)),
        );
        return snap.docs
          .map((d) => ({
            ...(d.data() as TripCreationRequest),
            id: d.id,
          }))
          .filter((req) => req.status === 'pending' || req.status === 'rejected')
          .sort((a, b) => safeIsoCompare(b.createdAtIso, a.createdAtIso));
      } catch (err: unknown) {
        if (err instanceof SyncEngineError) {
          throw err;
        }
        throw mapFirebaseCallableError(err);
      }
    },

    async cancelTripRequest(requestId: string): Promise<void> {
      assertSafeFirestoreSegment(requestId, 'requestId');
      const rt = getRuntime();
      await ensureAuthenticatedUser();
      const gateRpc = httpsCallable<Record<string, unknown>, { deleted?: boolean }>(
        rt.functions,
        'tripCreationGate',
        MUTATION_CALLABLE_OPTIONS,
      );
      try {
        await gateRpc({ action: 'cancel', requestId });
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async listAdminTripRequests(options?: {
      force?: boolean;
    }): Promise<AdminTripRequestsListResult> {
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      if (user.isAnonymous || !user.emailVerified) {
        return { isPlatformAdmin: false, requests: [] };
      }

      const nowMs = Date.now();
      if (adminCache && adminCache.uid === user.uid) {
        // Non-admins only need 1 check per session; Platform Admins refresh at most every 15s unless forced
        if (!adminCache.isPlatformAdmin) {
          return { isPlatformAdmin: false, requests: [] };
        }
        if (!options?.force && nowMs - adminCache.fetchedAtMs < 15_000) {
          return { isPlatformAdmin: true, requests: adminCache.requests };
        }
      }

      const readGateRpc = httpsCallable<Record<string, unknown>, AdminTripRequestsListResult>(
        rt.functions,
        'tripCreationGateRead',
      );
      try {
        const res = await readGateRpc({ action: 'adminList' });
        const isPlatformAdmin = Boolean(res.data?.isPlatformAdmin);
        const requests = Array.isArray(res.data?.requests) ? res.data.requests : [];
        adminCache = {
          uid: user.uid,
          isPlatformAdmin,
          requests,
          fetchedAtMs: nowMs,
        };
        return { isPlatformAdmin, requests };
      } catch (err: unknown) {
        if (!options?.force && adminCache && adminCache.uid === user.uid) {
          return {
            isPlatformAdmin: adminCache.isPlatformAdmin,
            requests: adminCache.requests,
          };
        }
        if (err instanceof SyncEngineError) {
          throw err;
        }
        throw mapFirebaseCallableError(err);
      }
    },

    async reviewTripRequest(
      requestId: string,
      decision: 'approve' | 'reject',
    ): Promise<TripCreationRequest> {
      assertSafeFirestoreSegment(requestId, 'requestId');
      const rt = getRuntime();
      await ensureAuthenticatedUser();
      const gateRpc = httpsCallable<
        Record<string, unknown>,
        { request: TripCreationRequest }
      >(rt.functions, 'tripCreationGate', MUTATION_CALLABLE_OPTIONS);
      try {
        const res = await gateRpc({ action: 'review', requestId, decision });
        // Invalidate admin cache timestamp so the next refresh fetches the updated queue immediately
        if (adminCache) {
          adminCache = {
            ...adminCache,
            requests: adminCache.requests.filter((r) => r.id !== requestId),
            fetchedAtMs: 0,
          };
        }
        return res.data.request;
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async previewInvite(
      tripId: string,
      inviteSecret: string,
      previewOptions?: { allowAnonymousCreationAfterRevocation?: boolean },
    ): Promise<PreviewInviteResult> {
      const rt = getRuntime();
      await ensureAuthenticatedUser(
        previewOptions?.allowAnonymousCreationAfterRevocation
          ? { allowAnonymousCreationAfterRevocation: true }
          : undefined,
      );
      const rpc = httpsCallable<
        { tripId: string; inviteSecret: string },
        {
          tripId: string;
          tripName: string;
          baseCurrency: TripSummary['baseCurrency'];
          isSettled: boolean;
          members: Array<{
            id: string;
            nickname: string;
            isClaimed: boolean;
            isLocked: boolean;
            isClaimedByMe?: boolean;
            isClaimedByCaller?: boolean;
            protectionMode?: MemberProtectionMode;
            isInUse?: boolean;
          }>;
        }
      >(rt.functions, 'previewInvite');

      try {
        const res = await rpc({ tripId, inviteSecret: inviteSecret.trim() });
        const data = res.data;
        return {
          tripId: data.tripId || tripId,
          tripName: data.tripName,
          baseCurrency: data.baseCurrency,
          isSettled: Boolean(data.isSettled),
          members: (data.members ?? []).map((m) => {
            const norm = normalizeLegacyMemberProtection({
              protectionMode: m.protectionMode,
              isLocked: m.isLocked,
            });
            return {
              id: m.id,
              nickname: m.nickname,
              isClaimed: Boolean(m.isClaimed),
              isLocked: norm.isLocked,
              isClaimedByMe: Boolean(m.isClaimedByMe ?? m.isClaimedByCaller),
              protectionMode: norm.protectionMode,
              isInUse: typeof m.isInUse === 'boolean' ? m.isInUse : Boolean(m.isClaimed),
            };
          }),
        };
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async joinTrip(input: JoinTripInput): Promise<JoinTripResult> {
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser({
        allowAnonymousCreationAfterRevocation: true,
      });
      const rpc = httpsCallable<
        JoinTripInput,
        {
          tripId?: string;
          memberId?: string;
          tripName?: string;
          member?: TripMember;
        }
      >(rt.functions, 'joinTrip', MUTATION_CALLABLE_OPTIONS);

      const wipeEpochAtStart = externalWipeEpoch;
      try {
        const res = await rpc({
          tripId: input.tripId,
          inviteSecret: input.inviteSecret.trim(),
          ...(input.memberId ? { memberId: input.memberId } : {}),
          ...(input.newNickname ? { newNickname: input.newNickname.trim() } : {}),
          ...(input.pin ? { pin: input.pin } : {}),
          ...(input.confirmAccountTakeover ? { confirmAccountTakeover: true } : {}),
        });
        if (externalWipeEpoch !== wipeEpochAtStart || activeRuntime !== rt) {
          throw new SyncEngineError('NETWORK_ERROR', 'Session was cleared while joining trip.');
        }
        const raw = res.data ?? {};
        const resolvedTripId =
          typeof raw.tripId === 'string' && raw.tripId ? raw.tripId : input.tripId;
        const resolvedMemberId =
          typeof raw.memberId === 'string' && raw.memberId
            ? raw.memberId
            : (input.memberId ?? '');
        let resolvedTripName =
          typeof raw.tripName === 'string' && raw.tripName.trim() ? raw.tripName.trim() : '';

        if (!resolvedTripName) {
          try {
            const tripSnap = await getDoc(doc(rt.db, 'trips', resolvedTripId));
            const tData = tripSnap.data() as Partial<TripSummary> | undefined;
            if (tData && typeof tData.name === 'string' && tData.name.trim()) {
              resolvedTripName = tData.name.trim();
            }
          } catch {
            // Ignore fallback read failure
          }
        }

        // Gate Global Wallet auto-apply strictly to non-anonymous owners of the joined slot
        // (never pollute a friend's 'pin' slot or attempt blocked writes for anonymous callers).
        if (
          !user.isAnonymous &&
          raw.member?.accountOwnerUid === user.uid &&
          isSafeFirestoreSegment(resolvedTripId) &&
          isSafeFirestoreSegment(resolvedMemberId)
        ) {
          try {
            const userProfile = await getOrCreateUserProfileDoc(user.uid);
            const autoProfile = buildOwnerPaymentProfileFromTemplate(
              resolvedMemberId,
              userProfile.savedPayments,
              new Date().toISOString(),
            );
            if (autoProfile) {
              const profileRef = doc(
                rt.db,
                'trips',
                resolvedTripId,
                'paymentProfiles',
                resolvedMemberId,
              );
              const existingSnap = await getDoc(profileRef);
              if (!existingSnap.exists()) {
                await setDoc(profileRef, autoProfile);
                const bumpIso = new Date().toISOString();
                emitOwnTripBump(resolvedTripId, bumpIso);
                await updateDoc(doc(rt.db, 'trips', resolvedTripId), {
                  updatedAtIso: bumpIso,
                });
              }
            }
          } catch {
            // Best-effort auto-apply; never fail trip join if secondary write fails
          }
        }

        if (externalWipeEpoch !== wipeEpochAtStart || activeRuntime !== rt) {
          throw new SyncEngineError('NETWORK_ERROR', 'Session was cleared while joining trip.');
        }
        writeCachedInviteSecret(resolvedTripId, input.inviteSecret.trim());
        tripLedgerCache.delete(resolvedTripId);
        return {
          tripId: resolvedTripId,
          memberId: resolvedMemberId,
          tripName: resolvedTripName || resolvedTripId,
          ...(raw.member ? { member: raw.member } : {}),
        };
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async renameMember(
      tripId: string,
      memberId: string,
      newNickname: string,
    ): Promise<TripMember> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      assertSafeFirestoreSegment(memberId, 'memberId');
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      const uid = user.uid;
      const trimmed = stripControlAndBidiChars(typeof newNickname === 'string' ? newNickname : '');
      if (trimmed.length < 1 || trimmed.length > 40) {
        throw new SyncEngineError('INVALID_INPUT', 'Nickname must be 1 to 40 characters');
      }

      try {
        const memberRef = doc(rt.db, 'trips', tripId, 'members', memberId);
        const snap = await getDoc(memberRef);
        if (!snap.exists()) {
          throw new SyncEngineError('NOT_FOUND', 'Member not found');
        }
        const current = snap.data() as TripMember;
        const updated: TripMember = {
          ...current,
          id: snap.id,
          nickname: trimmed,
        };
        const nowIso = new Date().toISOString();
        const actorMemberId = await resolveCallerClaimedMemberId(rt.db, tripId, uid);
        const batch = writeBatch(rt.db);
        batch.update(memberRef, { nickname: trimmed });
        if (actorMemberId) {
          const actId = generateRandomId('act');
          const entry: ActivityLogEntry = {
            id: actId,
            tripId,
            action: 'member_renamed',
            actorMemberId,
            actorUid: uid,
            summaryText: sanitizeActivitySummary(`${current.nickname} -> ${trimmed}`),
            createdAtIso: nowIso,
          };
          batch.set(doc(rt.db, 'trips', tripId, 'activity', actId), entry);
        }
        emitOwnTripBump(tripId, nowIso);
        batch.update(doc(rt.db, 'trips', tripId), { updatedAtIso: nowIso });
        await batch.commit();
        tripLedgerCache.delete(tripId);
        return updated;
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async addTripMember(tripId: string, nickname: string): Promise<TripMember> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      const rt = getRuntime();
      await ensureAuthenticatedUser();
      const cleaned = stripControlAndBidiChars(typeof nickname === 'string' ? nickname : '');
      if (cleaned.length < 1 || cleaned.length > 40) {
        throw new SyncEngineError('INVALID_INPUT', 'Nickname must be 1 to 40 characters');
      }

      const manageRpc = httpsCallable<
        { action: 'add'; tripId: string; nickname: string },
        { member: TripMember }
      >(rt.functions, 'manageTripMembers');

      try {
        const res = await manageRpc({ action: 'add', tripId, nickname: cleaned });
        tripLedgerCache.delete(tripId);
        return res.data.member;
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async addTripMembersBatch(tripId: string, nicknames: string[]) {
      assertSafeFirestoreSegment(tripId, 'tripId');
      const rt = getRuntime();
      await ensureAuthenticatedUser();
      if (
        !Array.isArray(nicknames) ||
        nicknames.length < 1 ||
        nicknames.length > MAX_BATCH_MEMBER_NICKNAMES
      ) {
        throw new SyncEngineError(
          'INVALID_INPUT',
          `Provide between 1 and ${MAX_BATCH_MEMBER_NICKNAMES} member nicknames.`,
        );
      }
      const cleanedList: string[] = [];
      for (const rawName of nicknames) {
        const cleaned = cleanMemberNickname(typeof rawName === 'string' ? rawName : '');
        if (
          cleaned.length < 1 ||
          cleaned.length > MAX_MEMBER_NICKNAME_LENGTH ||
          !hasBaseMemberNicknameChar(cleaned)
        ) {
          throw new SyncEngineError('INVALID_INPUT', 'Nickname must be 1 to 40 valid characters');
        }
        cleanedList.push(cleaned);
      }

      const manageRpc = httpsCallable<
        { action: 'add-batch'; tripId: string; nicknames: string[] },
        {
          addedMembers: TripMember[];
          existingMatchedMembers: TripMember[];
          updatedAtIso: string;
        }
      >(rt.functions, 'manageTripMembers');

      try {
        const res = await manageRpc({ action: 'add-batch', tripId, nicknames: cleanedList });
        const addedMembers = Array.isArray(res.data?.addedMembers)
          ? res.data.addedMembers.map(normalizeReturnedTripMember)
          : [];
        const existingMatchedMembers = Array.isArray(res.data?.existingMatchedMembers)
          ? res.data.existingMatchedMembers.map(normalizeReturnedTripMember)
          : [];
        const updatedAtIso =
          typeof res.data?.updatedAtIso === 'string' ? res.data.updatedAtIso : '';
        tripLedgerCache.delete(tripId);
        if (addedMembers.length > 0 && updatedAtIso) {
          emitOwnTripBump(tripId, updatedAtIso);
        }
        return {
          addedMembers,
          existingMatchedMembers,
          updatedAtIso,
        };
      } catch (err: unknown) {
        if (isManageTripMembersBatchSkewError(err)) {
          const msg =
            err instanceof Error
              ? err.message
              : typeof (err as { message?: unknown } | null)?.message === 'string'
                ? String((err as { message?: unknown }).message)
                : 'manageTripMembers add-batch update pending';
          throw new SyncEngineError('SERVER_UPDATE_PENDING', msg);
        }
        throw mapFirebaseCallableError(err);
      }
    },

    async releaseMemberClaim(tripId: string, memberId: string): Promise<ReleaseMemberClaimResult> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      assertSafeFirestoreSegment(memberId, 'memberId');
      const rt = getRuntime();
      await ensureAuthenticatedUser();

      const manageRpc = httpsCallable<
        { action: 'release-claim'; tripId: string; memberId: string },
        ReleaseMemberClaimResult
      >(rt.functions, 'manageTripMembers');

      try {
        const res = await manageRpc({ action: 'release-claim', tripId, memberId });
        if (typeof res.data.rotatedInviteSecret === 'string' && res.data.rotatedInviteSecret.length >= 16) {
          writeCachedInviteSecret(tripId, res.data.rotatedInviteSecret);
        }
        tripLedgerCache.delete(tripId);
        return res.data;
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async renameTrip(tripId: string, newName: string): Promise<TripSummary> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      const uid = user.uid;
      const cleaned = stripControlAndBidiChars(typeof newName === 'string' ? newName : '');
      if (cleaned.length < 1 || cleaned.length > 80) {
        throw new SyncEngineError('INVALID_INPUT', 'Trip name must be 1 to 80 characters');
      }

      try {
        const tripRef = doc(rt.db, 'trips', tripId);
        return await runTransaction(rt.db, async (tx) => {
          const tripSnap = await tx.get(tripRef);
          if (!tripSnap.exists()) {
            throw new SyncEngineError('NOT_FOUND', 'Trip not found');
          }
          const rawTrip = tripSnap.data() as TripSummary;
          const allowedUids = Array.isArray(rawTrip.allowedUids) ? rawTrip.allowedUids : [];
          const adminUids = Array.isArray(rawTrip.adminUids) ? rawTrip.adminUids : [];
          if (!allowedUids.includes(uid)) {
            throw new SyncEngineError('PERMISSION_DENIED', 'Access denied to this trip');
          }
          if (!adminUids.includes(uid)) {
            throw new SyncEngineError(
              'PERMISSION_DENIED',
              'Trip administrator permission required',
            );
          }

          const nowIso = new Date().toISOString();
          emitOwnTripBump(tripId, nowIso);
          tx.update(tripRef, { name: cleaned, updatedAtIso: nowIso });
          return {
            ...rawTrip,
            id: tripSnap.id,
            name: cleaned,
            isSettled: Boolean(rawTrip.isSettled),
            adminUids,
            allowedUids,
            updatedAtIso: nowIso,
          };
        });
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async setMemberAdmin(
      tripId: string,
      memberId: string,
      makeAdmin: boolean,
    ): Promise<TripSummary> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      assertSafeFirestoreSegment(memberId, 'memberId');
      if (typeof makeAdmin !== 'boolean') {
        throw new SyncEngineError('INVALID_INPUT', 'makeAdmin must be a boolean');
      }

      const rt = getRuntime();
      await ensureAuthenticatedUser();

      const manageRpc = httpsCallable<
        { action: 'set-admin'; tripId: string; memberId: string; makeAdmin: boolean },
        { trip?: TripSummary; memberId?: string; targetUid?: string; isAdmin?: boolean }
      >(rt.functions, 'manageTripMembers');

      try {
        const res = await manageRpc({
          action: 'set-admin',
          tripId,
          memberId,
          makeAdmin,
        });
        tripLedgerCache.delete(tripId);
        const rawTrip = res.data?.trip;
        if (!rawTrip || typeof rawTrip.id !== 'string') {
          throw new SyncEngineError('NETWORK_ERROR', 'Invalid response from set-admin callable');
        }
        emitOwnTripBump(tripId, rawTrip.updatedAtIso);
        return {
          ...rawTrip,
          isSettled: Boolean(rawTrip.isSettled),
          adminUids: Array.isArray(rawTrip.adminUids) ? rawTrip.adminUids : [],
          allowedUids: Array.isArray(rawTrip.allowedUids) ? rawTrip.allowedUids : [],
        };
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async syncAccountClaims(
      pairs: SyncAccountClaimPair[],
      options?: { confirmAccountTakeover?: boolean },
    ): Promise<SyncAccountClaimResult> {
      if (!Array.isArray(pairs) || pairs.length === 0) {
        return { results: [] };
      }
      const boundedPairs: SyncAccountClaimPair[] = [];
      const seenTrips = new Set<string>();
      for (const pair of pairs) {
        if (boundedPairs.length >= 25) break;
        if (
          !pair ||
          !isSafeFirestoreSegment(pair.tripId) ||
          !isSafeFirestoreSegment(pair.memberId) ||
          seenTrips.has(pair.tripId)
        ) {
          continue;
        }
        seenTrips.add(pair.tripId);
        boundedPairs.push({ tripId: pair.tripId, memberId: pair.memberId });
      }
      if (boundedPairs.length === 0) {
        return { results: [] };
      }

      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      await user.getIdToken(true).catch(() => undefined);

      const manageRpc = httpsCallable<
        {
          action: 'sync-account-claim';
          pairs: SyncAccountClaimPair[];
          confirmAccountTakeover?: boolean;
        },
        SyncAccountClaimResult
      >(rt.functions, 'manageTripMembers');

      try {
        const res = await manageRpc({
          action: 'sync-account-claim',
          pairs: boundedPairs,
          ...(options?.confirmAccountTakeover ? { confirmAccountTakeover: true } : {}),
        });
        for (const pair of boundedPairs) {
          tripLedgerCache.delete(pair.tripId);
        }
        return {
          results: Array.isArray(res.data?.results) ? res.data.results : [],
        };
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async saveSubgroup(tripId: string, input: SaveSubgroupInput): Promise<TripSubgroup> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      if (input.id) {
        assertSafeFirestoreSegment(input.id, 'subgroupId');
      }
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      const uid = user.uid;
      const trimmed = stripControlAndBidiChars(typeof input.name === 'string' ? input.name : '');
      if (trimmed.length < 1 || trimmed.length > 40) {
        throw new SyncEngineError('INVALID_INPUT', 'Sub-group name must be 1 to 40 characters');
      }
      const dedupedIds = Array.from(new Set(input.memberIds.filter(Boolean)));
      for (const mId of dedupedIds) {
        assertSafeFirestoreSegment(mId, 'memberId');
      }
      if (dedupedIds.length === 0) {
        throw new SyncEngineError('INVALID_INPUT', 'Sub-group requires at least 1 member');
      }

      try {
        const nowIso = new Date().toISOString();
        const sgId = input.id || generateRandomId('sg');
        const subgroup: TripSubgroup = {
          id: sgId,
          name: trimmed,
          memberIds: dedupedIds,
          updatedAtIso: nowIso,
        };
        const actorMemberId = await resolveCallerClaimedMemberId(rt.db, tripId, uid);
        const batch = writeBatch(rt.db);
        batch.set(doc(rt.db, 'trips', tripId, 'subgroups', sgId), subgroup);
        if (actorMemberId) {
          const actId = generateRandomId('act');
          batch.set(doc(rt.db, 'trips', tripId, 'activity', actId), {
            id: actId,
            tripId,
            action: 'subgroup_saved',
            actorMemberId,
            actorUid: uid,
            summaryText: sanitizeActivitySummary(`${subgroup.name} (${subgroup.memberIds.length})`),
            createdAtIso: nowIso,
          } satisfies ActivityLogEntry);
        }
        emitOwnTripBump(tripId, nowIso);
        batch.update(doc(rt.db, 'trips', tripId), { updatedAtIso: nowIso });
        await batch.commit();
        tripLedgerCache.delete(tripId);
        return subgroup;
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async deleteSubgroup(tripId: string, subgroupId: string): Promise<void> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      assertSafeFirestoreSegment(subgroupId, 'subgroupId');
      const rt = getRuntime();
      await ensureAuthenticatedUser();
      try {
        await deleteDoc(doc(rt.db, 'trips', tripId, 'subgroups', subgroupId));
        const bumpIso = new Date().toISOString();
        emitOwnTripBump(tripId, bumpIso);
        await updateDoc(doc(rt.db, 'trips', tripId), {
          updatedAtIso: bumpIso,
        });
        tripLedgerCache.delete(tripId);
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async getSavedPaymentTemplate(): Promise<SavedPaymentTemplate> {
      const user = await ensureAuthenticatedUser();
      try {
        const profile = await getOrCreateUserProfileDoc(user.uid);
        return sanitizeStoredSavedPayments(profile.savedPayments);
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async saveSavedPaymentTemplate(input: SavedPaymentTemplate): Promise<SavedPaymentTemplate> {
      const normalized = validateAndNormalizePaymentTemplate(input);
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      if (user.isAnonymous && Object.keys(normalized).length > 0) {
        throw new SyncEngineError(
          'EMAIL_LINK_REQUIRED',
          'Link an email account to save reusable payment details across trips.',
        );
      }
      try {
        await mutateUserProfileTransaction(rt.db, user.uid, '', (userProfile, nowIsoTx) => ({
          ...userProfile,
          savedPayments: {
            ...(normalized.iban ? { iban: normalized.iban } : {}),
            ...(normalized.holderName ? { holderName: normalized.holderName } : {}),
            ...(normalized.bic ? { bic: normalized.bic } : {}),
            ...(normalized.revtag ? { revtag: normalized.revtag } : {}),
            ...(normalized.twintPhone ? { twintPhone: normalized.twintPhone } : {}),
          },
          updatedAtIso: nowIsoTx,
        }));
        return { ...normalized };
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async savePaymentProfile(
      tripId: string,
      memberId: string,
      input: SavedPaymentTemplate,
      saveOptions?: SavePaymentProfileOptions,
    ): Promise<PaymentProfile | null> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      assertSafeFirestoreSegment(memberId, 'memberId');

      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      const uid = user.uid;

      try {
        const [tripSnap, memberSnap] = await Promise.all([
          getDoc(doc(rt.db, 'trips', tripId)),
          getDoc(doc(rt.db, 'trips', tripId, 'members', memberId)),
        ]);

        if (!tripSnap.exists()) {
          throw new SyncEngineError('NOT_FOUND', 'Trip not found');
        }
        const rawTrip = tripSnap.data() as Partial<TripSummary>;
        const allowedUids = Array.isArray(rawTrip.allowedUids) ? rawTrip.allowedUids : [];
        if (!allowedUids.includes(uid)) {
          throw new SyncEngineError('PERMISSION_DENIED', 'Access denied to this trip');
        }
        if (!memberSnap.exists()) {
          throw new SyncEngineError('NOT_FOUND', 'Member not found in this trip');
        }

        const rawMember = memberSnap.data() as Partial<TripMember>;
        const claimedByUids = Array.isArray(rawMember.claimedByUids)
          ? rawMember.claimedByUids
          : [];
        const prot = normalizeLegacyMemberProtection(rawMember);
        if (!isMemberProtected(prot.protectionMode)) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Add a 4-digit PIN or link an account to save payment details on this profile.',
          );
        }
        const configuredByOwner = isEffectiveMemberOwner(
          {
            claimedByUids,
            protectionMode: prot.protectionMode,
            accountOwnerUid: prot.accountOwnerUid,
          },
          uid,
        );
        if (!configuredByOwner) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Only the claimed profile owner can modify their own payment profile',
          );
        }

        const normalized = validateAndNormalizePaymentTemplate(input);
        const nowIso = new Date().toISOString();
        const profileRef = doc(rt.db, 'trips', tripId, 'paymentProfiles', memberId);

        if (Object.keys(normalized).length === 0) {
          await deleteDoc(profileRef);
          emitOwnTripBump(tripId, nowIso);
          await updateDoc(doc(rt.db, 'trips', tripId), { updatedAtIso: nowIso });
          return null;
        }

        // Strict Firestore schema: ONLY allowed keys ['memberId', 'iban', 'holderName', 'bic', 'revtag', 'twintPhone', 'updatedAtIso', 'configuredByOwner'], zero undefined values
        const docPayload: PaymentProfile = {
          memberId,
          ...(normalized.iban ? { iban: normalized.iban } : {}),
          ...(normalized.holderName ? { holderName: normalized.holderName } : {}),
          ...(normalized.bic ? { bic: normalized.bic } : {}),
          ...(normalized.revtag ? { revtag: normalized.revtag } : {}),
          ...(normalized.twintPhone ? { twintPhone: normalized.twintPhone } : {}),
          updatedAtIso: nowIso,
          configuredByOwner,
        };

        await setDoc(profileRef, docPayload);

        const shouldUpdateGlobal = !user.isAnonymous && saveOptions?.updateGlobalTemplate !== false;
        if (configuredByOwner && shouldUpdateGlobal) {
          await mutateUserProfileTransaction(
            rt.db,
            uid,
            typeof rawMember.nickname === 'string' ? rawMember.nickname : '',
            (userProfile, nowIsoTx) => ({
              ...userProfile,
              savedPayments: {
                ...(normalized.iban ? { iban: normalized.iban } : {}),
                ...(normalized.holderName ? { holderName: normalized.holderName } : {}),
                ...(normalized.bic ? { bic: normalized.bic } : {}),
                ...(normalized.revtag ? { revtag: normalized.revtag } : {}),
                ...(normalized.twintPhone ? { twintPhone: normalized.twintPhone } : {}),
              },
              updatedAtIso: nowIsoTx,
            }),
          );
        }

        emitOwnTripBump(tripId, nowIso);
        await updateDoc(doc(rt.db, 'trips', tripId), { updatedAtIso: nowIso });
        return docPayload;
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async deletePaymentProfile(tripId: string, memberId: string): Promise<void> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      assertSafeFirestoreSegment(memberId, 'memberId');

      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      const uid = user.uid;

      try {
        const [tripSnap, memberSnap] = await Promise.all([
          getDoc(doc(rt.db, 'trips', tripId)),
          getDoc(doc(rt.db, 'trips', tripId, 'members', memberId)),
        ]);

        if (!tripSnap.exists()) {
          throw new SyncEngineError('NOT_FOUND', 'Trip not found');
        }
        const rawTrip = tripSnap.data() as Partial<TripSummary>;
        const allowedUids = Array.isArray(rawTrip.allowedUids) ? rawTrip.allowedUids : [];
        if (!allowedUids.includes(uid)) {
          throw new SyncEngineError('PERMISSION_DENIED', 'Access denied to this trip');
        }
        if (!memberSnap.exists()) {
          throw new SyncEngineError('NOT_FOUND', 'Member not found in this trip');
        }

        const rawMember = memberSnap.data() as Partial<TripMember>;
        const claimedByUids = Array.isArray(rawMember.claimedByUids)
          ? rawMember.claimedByUids
          : [];
        const prot = normalizeLegacyMemberProtection(rawMember);
        const canDelete =
          isMemberProtected(prot.protectionMode) &&
          isEffectiveMemberOwner(
            {
              claimedByUids,
              protectionMode: prot.protectionMode,
              accountOwnerUid: prot.accountOwnerUid,
            },
            uid,
          );
        if (!canDelete) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Only the claimed member owner can delete their own payment profile',
          );
        }

        await deleteDoc(doc(rt.db, 'trips', tripId, 'paymentProfiles', memberId));
        const bumpIso = new Date().toISOString();
        emitOwnTripBump(tripId, bumpIso);
        await updateDoc(doc(rt.db, 'trips', tripId), {
          updatedAtIso: bumpIso,
        });
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async getNotificationPreferences(): Promise<NotificationPreferences> {
      const user = await ensureAuthenticatedUser();
      try {
        const profile = await getOrCreateUserProfileDoc(user.uid);
        return sanitizeStoredNotificationPreferences(profile.notificationPrefs);
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async saveNotificationPreferences(
      prefs: NotificationPreferences,
    ): Promise<NotificationPreferences> {
      const normalized = validateAndNormalizeNotificationPreferences(prefs);
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      const activeLocale = readExplicitActiveClientLocale();
      try {
        await mutateUserProfileTransaction(rt.db, user.uid, '', (profile, nowIso) => ({
          ...profile,
          locale: activeLocale ?? profile.locale,
          notificationPrefs: normalized,
          updatedAtIso: nowIso,
        }));
        writeLocalNotificationPrefsCache(user.uid, normalized);
        return normalized;
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async registerPushToken(options?: {
      permissionAlreadyGranted?: boolean;
    }): Promise<RegisterPushTokenResult> {
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      const uid = user.uid;

      if (typeof globalThis.Notification === 'undefined') {
        clearLocalPushRegistrationState(uid);
        return { enabled: false };
      }
      if (globalThis.Notification.permission === 'denied') {
        clearLocalPushRegistrationState(uid);
        return { enabled: false };
      }

      const permission =
        options?.permissionAlreadyGranted || globalThis.Notification.permission === 'granted'
          ? 'granted'
          : typeof globalThis.Notification.requestPermission === 'function'
            ? await globalThis.Notification.requestPermission()
            : 'denied';
      if (permission !== 'granted') {
        clearLocalPushRegistrationState(uid);
        return { enabled: false };
      }

      const vapidKey =
        config.vapidKey ||
        (typeof import.meta.env.VITE_FIREBASE_VAPID_KEY === 'string'
          ? import.meta.env.VITE_FIREBASE_VAPID_KEY.trim()
          : '');
      if (!vapidKey && !config.useEmulator) {
        throw new SyncEngineError(
          'VALIDATION_ERROR',
          'Web Push VAPID key (VITE_FIREBASE_VAPID_KEY) is not configured.',
        );
      }

      try {
        const messagingMod = await import('firebase/messaging');
        if (!messagingMod || typeof messagingMod.isSupported !== 'function') {
          clearLocalPushRegistrationState(uid);
          return { enabled: false };
        }
        const supported = await messagingMod.isSupported().catch(() => false);
        if (!supported) {
          clearLocalPushRegistrationState(uid);
          return { enabled: false };
        }

        const swRegistration = await resolvePushServiceWorkerRegistration();
        const messaging = messagingMod.getMessaging(rt.app);
        const rawToken = await messagingMod.getToken(messaging, {
          ...(vapidKey ? { vapidKey } : {}),
          ...(swRegistration ? { serviceWorkerRegistration: swRegistration } : {}),
        });
        const trimmedToken = typeof rawToken === 'string' ? rawToken.trim() : '';
        if (!trimmedToken) {
          clearLocalPushRegistrationState(uid);
          return { enabled: false };
        }
        if (trimmedToken.length > MAX_FCM_TOKEN_LENGTH) {
          throw new SyncEngineError(
            'VALIDATION_ERROR',
            `FCM registration token exceeds ${MAX_FCM_TOKEN_LENGTH} characters`,
          );
        }

        const slotId = await deriveDevicePushSlotId(trimmedToken);
        const platform = detectPushPlatform();
        const activeLocale = readExplicitActiveClientLocale();

        await mutateUserProfileTransaction(rt.db, uid, '', (profile, nowIso) => ({
          ...profile,
          locale: activeLocale ?? profile.locale,
          fcmTokens: upsertBoundedFcmTokenSlot(profile.fcmTokens, slotId, {
            token: trimmedToken,
            platform,
            updatedAtIso: nowIso,
          }),
          updatedAtIso: nowIso,
        }));
        writeLocalPushRegistrationState(uid, slotId, trimmedToken);

        return {
          enabled: true,
          tokenId: slotId,
        };
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async unregisterPushToken(): Promise<void> {
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      const uid = user.uid;
      const prevState = readLocalPushRegistrationState(uid);
      clearLocalPushRegistrationState(uid);

      await revokeBrowserPushSubscription(rt.app, undefined, {
        hasStoredPushState: Boolean(prevState.slotId || prevState.token),
      });

      try {
        const userRef = doc(rt.db, 'users', uid);
        await runTransaction(rt.db, async (tx) => {
          const snap = await tx.get(userRef);
          if (!snap.exists()) {
            return;
          }
          const profile = normalizeUserProfile(uid, snap.data() as Partial<UserProfile>);
          const nextTokens = sanitizeStoredFcmTokens(profile.fcmTokens);
          let changed = false;
          if (prevState.slotId && prevState.slotId in nextTokens) {
            delete nextTokens[prevState.slotId];
            changed = true;
          }
          if (prevState.token) {
            for (const [k, v] of Object.entries(nextTokens)) {
              if (v.token === prevState.token) {
                delete nextTokens[k];
                changed = true;
              }
            }
          }

          if (changed) {
            tx.set(userRef, {
              ...profile,
              fcmTokens: nextTokens,
              updatedAtIso: new Date().toISOString(),
            });
          }
        });
        userProfileCache = null;
        inFlightUserProfile = null;
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async getPushStatus(): Promise<RegisterPushTokenResult> {
      const user = await ensureAuthenticatedUser();
      const uid = user.uid;
      const stored = readLocalPushRegistrationState(uid);
      if (!stored.enabled || !stored.slotId) {
        return { enabled: false };
      }
      try {
        const profile = await getOrCreateUserProfileDoc(uid);
        if (profile.fcmTokens[stored.slotId]) {
          return { enabled: true, tokenId: stored.slotId };
        }
        clearLocalPushRegistrationState(uid);
        return { enabled: false };
      } catch {
        return { enabled: stored.enabled, ...(stored.slotId ? { tokenId: stored.slotId } : {}) };
      }
    },

    async setOrVerifyMemberPin(
      input: SetOrVerifyMemberPinInput,
    ): Promise<SetOrVerifyMemberPinResult> {
      const rt = getRuntime();
      await ensureAuthenticatedUser();
      const rpc = httpsCallable<
        SetOrVerifyMemberPinInput,
        {
          ok?: boolean;
          isLocked?: boolean;
          protectionMode?: MemberProtectionMode;
          paymentProfileCleared?: boolean;
          remainingAttempts?: number;
          lockedUntilIso?: string;
        }
      >(rt.functions, 'verifyOrSetPin', MUTATION_CALLABLE_OPTIONS);

      try {
        const res = await rpc(input);
        tripLedgerCache.delete(input.tripId);
        const raw = res.data ?? {};
        return {
          ok: true,
          isLocked: Boolean(raw.isLocked),
          ...(raw.protectionMode ? { protectionMode: raw.protectionMode } : {}),
          ...(raw.paymentProfileCleared !== undefined
            ? { paymentProfileCleared: Boolean(raw.paymentProfileCleared) }
            : {}),
          ...(typeof raw.remainingAttempts === 'number'
            ? { remainingAttempts: raw.remainingAttempts }
            : {}),
          ...(typeof raw.lockedUntilIso === 'string'
            ? { lockedUntilIso: raw.lockedUntilIso }
            : {}),
        };
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async rotateInviteSecret(tripId: string): Promise<RotateInviteSecretResult> {
      const rt = getRuntime();
      await ensureAuthenticatedUser();
      const rpc = httpsCallable<{ tripId: string }, { inviteSecret: string }>(
        rt.functions,
        'rotateInviteSecret',
      );
      try {
        const res = await rpc({ tripId });
        const inviteSecret = res.data.inviteSecret;
        writeCachedInviteSecret(tripId, inviteSecret);
        return {
          inviteSecret,
          inviteUrl: buildInviteUrl(tripId, inviteSecret),
        };
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async mergeMembers(
      tripId: string,
      sourceMemberId: string,
      targetMemberId: string,
    ): Promise<MergeMembersResult> {
      const rt = getRuntime();
      await ensureAuthenticatedUser();
      const rpc = httpsCallable<
        { tripId: string; sourceMemberId: string; targetMemberId: string },
        {
          tripId?: string;
          sourceMemberId?: string;
          targetMemberId?: string;
          updatedExpenseCount?: number;
          touchedExpenseIds?: string[];
        }
      >(rt.functions, 'mergeMembers');

      try {
        const res = await rpc({ tripId, sourceMemberId, targetMemberId });
        tripLedgerCache.delete(tripId);
        const raw = res.data ?? {};
        const updatedExpenseCount =
          typeof raw.updatedExpenseCount === 'number'
            ? raw.updatedExpenseCount
            : Array.isArray(raw.touchedExpenseIds)
              ? raw.touchedExpenseIds.length
              : 0;
        return {
          tripId: raw.tripId ?? tripId,
          sourceMemberId: raw.sourceMemberId ?? sourceMemberId,
          targetMemberId: raw.targetMemberId ?? targetMemberId,
          updatedExpenseCount,
        };
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async setTripSettled(tripId: string, isSettled: boolean): Promise<TripSummary> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      const rt = getRuntime();
      await ensureAuthenticatedUser();
      try {
        const tripRef = doc(rt.db, 'trips', tripId);
        const updatedAtIso = new Date().toISOString();
        emitOwnTripBump(tripId, updatedAtIso);
        await updateDoc(tripRef, { isSettled, updatedAtIso });
        tripLedgerCache.delete(tripId);
        const snap = await getDoc(tripRef);
        const raw = snap.data() as TripSummary;
        return {
          ...raw,
          id: snap.id,
          isSettled: Boolean(raw.isSettled),
        };
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      }
    },

    async commitOutboxMutationTransaction(
      mutation: OutboxMutation,
    ): Promise<CommitOutboxResult> {
      assertSafeFirestoreSegment(mutation.tripId, 'tripId');
      assertSafeFirestoreSegment(mutation.expenseId, 'expenseId');
      const rt = getRuntime();
      const user = await ensureAuthenticatedUser();
      const uid = user.uid;
      const tripRef = doc(rt.db, 'trips', mutation.tripId);
      const expenseRef = doc(rt.db, 'trips', mutation.tripId, 'expenses', mutation.expenseId);
      const callerClaimedMemberId = await resolveCallerClaimedMemberId(rt.db, mutation.tripId, uid);
      const callerMemberId = callerClaimedMemberId ?? mutation.proposedExpense.updatedByMemberId;

      try {
        return await runTransaction(rt.db, async (tx) => {
          const [tripSnap, snap] = await Promise.all([tx.get(tripRef), tx.get(expenseRef)]);
          const nowIso = new Date().toISOString();

          if (mutation.opType === 'create') {
            if (snap.exists()) {
              const existingServer: Expense = {
                ...(snap.data() as Expense),
                id: snap.id,
                tripId: mutation.tripId,
              };
              if (existingServer.revision === 1 && existingServer.createdByUid === uid) {
                return { status: 'committed', expense: existingServer };
              }
              return {
                status: 'conflict',
                serverExpense: existingServer,
              };
            }

            const committed: Expense = {
              ...mutation.proposedExpense,
              id: mutation.expenseId,
              tripId: mutation.tripId,
              description: stripControlAndBidiChars(
                typeof mutation.proposedExpense.description === 'string'
                  ? mutation.proposedExpense.description
                  : '',
              ).slice(0, 160),
              isDeleted: false,
              revision: 1,
              createdAtIso:
                typeof mutation.proposedExpense.createdAtIso === 'string' &&
                mutation.proposedExpense.createdAtIso.length >= 10
                  ? mutation.proposedExpense.createdAtIso
                  : nowIso,
              updatedAtIso: nowIso,
              createdByUid: uid,
              createdByMemberId: callerMemberId || mutation.proposedExpense.createdByMemberId,
              updatedByUid: uid,
              updatedByMemberId: callerMemberId || mutation.proposedExpense.updatedByMemberId,
            };
            tx.set(expenseRef, committed);

            if (callerClaimedMemberId) {
              const actId = generateRandomId('act');
              const actRef = doc(rt.db, 'trips', mutation.tripId, 'activity', actId);
              tx.set(actRef, {
                id: actId,
                tripId: mutation.tripId,
                action: committed.type === 'settlement' ? 'settlement_recorded' : 'expense_created',
                actorMemberId: callerClaimedMemberId,
                actorUid: uid,
                targetExpenseId: committed.id,
                beforeSnapshot: null,
                afterSnapshot: committed,
                afterRevision: 1,
                summaryText: sanitizeActivitySummary(committed.description),
                createdAtIso: nowIso,
              } satisfies ActivityLogEntry);
            }

            if (tripSnap.exists()) {
              emitOwnTripBump(mutation.tripId, nowIso);
              tx.update(tripRef, { updatedAtIso: nowIso });
            }

            return { status: 'committed', expense: committed };
          }

          if (!snap.exists()) {
            throw new SyncEngineError(
              'NOT_FOUND',
              `Server expense "${mutation.expenseId}" does not exist`,
            );
          }

          const serverExpense: Expense = {
            ...(snap.data() as Expense),
            id: snap.id,
            tripId: mutation.tripId,
          };
          if (serverExpense.revision !== mutation.baseRevision) {
            return {
              status: 'conflict',
              serverExpense,
            };
          }

          const nextRevision = serverExpense.revision + 1;
          const nextIsDeleted =
            mutation.opType === 'soft-delete'
              ? true
              : mutation.opType === 'restore'
                ? false
                : Boolean(mutation.proposedExpense.isDeleted);

          const committed: Expense = {
            ...mutation.proposedExpense,
            id: serverExpense.id,
            tripId: serverExpense.tripId,
            description: stripControlAndBidiChars(
              typeof mutation.proposedExpense.description === 'string'
                ? mutation.proposedExpense.description
                : '',
            ).slice(0, 160),
            createdAtIso: serverExpense.createdAtIso,
            createdByMemberId: serverExpense.createdByMemberId,
            createdByUid: serverExpense.createdByUid,
            isDeleted: nextIsDeleted,
            revision: nextRevision,
            updatedAtIso: nowIso,
            updatedByUid: uid,
            updatedByMemberId: callerMemberId || mutation.proposedExpense.updatedByMemberId,
          };
          tx.set(expenseRef, committed);

          if (callerClaimedMemberId) {
            const actId = generateRandomId('act');
            const actRef = doc(rt.db, 'trips', mutation.tripId, 'activity', actId);
            const action =
              mutation.opType === 'soft-delete'
                ? 'expense_deleted'
                : mutation.opType === 'restore'
                  ? 'expense_restored'
                  : 'expense_updated';
            tx.set(actRef, {
              id: actId,
              tripId: mutation.tripId,
              action,
              actorMemberId: callerClaimedMemberId,
              actorUid: uid,
              targetExpenseId: committed.id,
              beforeSnapshot: serverExpense,
              afterSnapshot: committed,
              afterRevision: nextRevision,
              summaryText: sanitizeActivitySummary(committed.description),
              createdAtIso: nowIso,
            } satisfies ActivityLogEntry);
          }

          if (tripSnap.exists()) {
            emitOwnTripBump(mutation.tripId, nowIso);
            tx.update(tripRef, { updatedAtIso: nowIso });
          }

          return { status: 'committed', expense: committed };
        });
      } catch (err: unknown) {
        throw mapFirebaseCallableError(err);
      } finally {
        tripLedgerCache.delete(mutation.tripId);
      }
    },

    async seedServerExpenseForSync(expense: Expense): Promise<void> {
      if (!config.useEmulator) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'seedServerExpenseForSync is restricted to Firebase Emulator test runs',
        );
      }
      const rt = getRuntime();
      await ensureAuthenticatedUser();
      await setDoc(doc(rt.db, 'trips', expense.tripId, 'expenses', expense.id), expense);
      tripLedgerCache.delete(expense.tripId);
    },

    async recoverConnection(): Promise<boolean> {
      userProfileCache = null;
      inFlightUserProfile = null;
      tripLedgerCache.clear();
      const rt = activeRuntime;
      if (!rt) {
        inFlightRecoverPromise = null;
        return true;
      }
      const wipeEpochAtStart = externalWipeEpoch;
      if (
        inFlightRecoverPromise &&
        inFlightRecoverPromise.rt === rt &&
        inFlightRecoverPromise.wipeEpoch === wipeEpochAtStart
      ) {
        return inFlightRecoverPromise.promise;
      }
      const recoverStart = Date.now();
      const entry: {
        rt: FirebaseRuntime;
        wipeEpoch: number;
        promise: Promise<boolean>;
      } = {
        rt,
        wipeEpoch: wipeEpochAtStart,
        promise: Promise.resolve(false),
      };
      entry.promise = (async (): Promise<boolean> => {
        // Yield a microtask so `inFlightRecoverPromise` is always assigned before `finally` can run,
        // even if `disableNetwork(rt.db)` throws synchronously.
        await Promise.resolve();
        if (activeRuntime !== rt || externalWipeEpoch !== wipeEpochAtStart) {
          return false;
        }
        try {
          await withLocalTimeout(
            Promise.resolve()
              .then(() => disableNetwork(rt.db))
              .catch(() => undefined)
              .then(() =>
                activeRuntime === rt && externalWipeEpoch === wipeEpochAtStart
                  ? enableNetwork(rt.db)
                  : undefined,
              ),
            NETWORK_RECOVERY_TIMEOUT_MS,
            'Firestore network recovery timed out',
          );
          if (activeRuntime !== rt || externalWipeEpoch !== wipeEpochAtStart) {
            return false;
          }
          recordSyncStage('network_recover', 'ok', Date.now() - recoverStart);
          return true;
        } catch (err: unknown) {
          if (activeRuntime !== rt || externalWipeEpoch !== wipeEpochAtStart) {
            return false;
          }
          void Promise.resolve()
            .then(() => enableNetwork(rt.db))
            .catch(() => undefined);
          recordSyncStage(
            'network_recover',
            classifyDiagnosticOutcome(err),
            Date.now() - recoverStart,
            extractSafeDiagnosticErrorCode(err),
          );
          return false;
        } finally {
          if (inFlightRecoverPromise === entry) {
            inFlightRecoverPromise = null;
          }
        }
      })();
      inFlightRecoverPromise = entry;
      return entry.promise;
    },

    async wipeAndSignOut(options?: WipeAndSignOutOptions): Promise<WipeAllLocalDataResult> {
      const mode: SessionTeardownMode = options?.mode ?? 'device-reset';
      activeWipeCount += 1;
      try {
        externalWipeEpoch += 1;
        clearHadSignedInSession();
        detachAllActiveTripSnapshotListeners();
        detachActiveAuthUidListener();
        const rt = activeRuntime;
        activeRuntime = null;
        if (rt?.wipeChannel) {
          try {
            rt.wipeChannel.close();
          } catch {
            // Ignore BroadcastChannel close errors during wipe
          }
          rt.wipeChannel = null;
        }
        // Broadcast wipe to sibling tabs EARLY (before clearIndexedDbPersistence and wipeAllLocalData)
        // so sibling tabs release multi-tab Firestore/Auth handles in parallel with Tab 1 teardown.
        notifySiblingTabsToReleaseHandles(LOCAL_TAB_ID, mode);

        if (rt) {
          if (rt.inFlightAuthPromise) {
            await awaitBounded(rt.inFlightAuthPromise, 1_000);
          }
          const signedInUid = rt.auth.currentUser?.uid;
          if (signedInUid) {
            const prevPushState = readLocalPushRegistrationState(signedInUid);
            clearLocalPushRegistrationState(signedInUid);
            await awaitBounded(
              Promise.allSettled([
                (async () => {
                  if (!prevPushState.slotId && !prevPushState.token) {
                    return;
                  }
                  const userRef = doc(rt.db, 'users', signedInUid);
                  await runTransaction(rt.db, async (tx) => {
                    const snap = await tx.get(userRef);
                    if (!snap.exists()) {
                      return;
                    }
                    const profile = normalizeUserProfile(
                      signedInUid,
                      snap.data() as Partial<UserProfile>,
                    );
                    const nextTokens = sanitizeStoredFcmTokens(profile.fcmTokens);
                    let changed = false;
                    if (prevPushState.slotId && prevPushState.slotId in nextTokens) {
                      delete nextTokens[prevPushState.slotId];
                      changed = true;
                    }
                    if (prevPushState.token) {
                      for (const [k, v] of Object.entries(nextTokens)) {
                        if (v.token === prevPushState.token) {
                          delete nextTokens[k];
                          changed = true;
                        }
                      }
                    }
                    if (changed) {
                      tx.set(userRef, {
                        ...profile,
                        fcmTokens: nextTokens,
                        updatedAtIso: new Date().toISOString(),
                      });
                    }
                  });
                })(),
                revokeBrowserPushSubscription(rt.app, undefined, {
                  hasStoredPushState: Boolean(prevPushState.slotId || prevPushState.token),
                }),
              ]),
              TEARDOWN_STEP_TIMEOUT_MS,
            );
          }

          await awaitBounded(signOut(rt.auth), TEARDOWN_STEP_TIMEOUT_MS);
          await awaitBounded(terminate(rt.db), TEARDOWN_STEP_TIMEOUT_MS);
          if (typeof clearIndexedDbPersistence === 'function') {
            await awaitBounded(clearIndexedDbPersistence(rt.db), 1_500);
          }
          await awaitBounded(deleteApp(rt.app), TEARDOWN_STEP_TIMEOUT_MS);
        }
        removeStaleAppCheckContainers();
        adminCache = null;
        userProfileCache = null;
        inFlightUserProfile = null;
        inFlightRecoverPromise = null;
        authReadyRecordedRuntime = null;
        tripLedgerCache.clear();
        clearSyncStageDiagnostics();
        await closeLocalRepositoryDb();
        return await wipeAllLocalData({
          firebaseProjectId: config.projectId,
          mode,
          skipSiblingBroadcast: true,
        });
      } finally {
        activeWipeCount = Math.max(0, activeWipeCount - 1);
      }
    },
  };
}
