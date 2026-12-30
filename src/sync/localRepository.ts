/**
 * src/sync/localRepository.ts
 *
 * Persistent IndexedDB (`rozdelmudro_local_store`) Local TripRepository for RozdelMúdro v3.
 * Note: Database name starts with `rozdelmudro_` so `wipeAllLocalData()` in `src/storage/index.ts`
 * automatically deletes it during Shared-PC "Sign Out & Wipe Device Cache".
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { scrubAccidentalPii } from '../domain/export';
import { isForbiddenObjectKey, isSupportedCurrency, MAX_FX_RATE, MAX_MINOR_AMOUNT } from '../domain/math';
import {
  cleanMemberNickname,
  formatMembersAddedSummary,
  hasBaseMemberNicknameChar,
  MAX_ACTIVE_TRIP_MEMBERS_CLIENT,
  MAX_BATCH_MEMBER_NICKNAMES,
  MAX_MEMBER_NICKNAME_LENGTH,
  MAX_TOTAL_TRIP_MEMBERS_CLIENT,
  normalizeMemberNicknameFolded,
  selectBestMatchingActiveMember,
} from '../domain/memberBatch';
import {
  applyProtection,
  isAccountProtected,
  isEffectiveMemberOwner,
  isMemberProtected,
  MAX_OPEN_MEMBER_CLAIMED_UIDS,
  memberHasPin,
  normalizeLegacyMemberProtection,
  type MemberProtectionMode,
} from '../domain/security/accessPolicy';
import {
  validateAndNormalizeBic,
  validateAndNormalizeIban,
  validateRevtag,
  validateTwintPhone,
} from '../domain/payments/validators';
import type {
  ActivityLogEntry,
  Expense,
  FcmDeviceToken,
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
import { wipeAllLocalData, type WipeAllLocalDataResult } from '../storage';
import {
  DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG,
  FEATURE_FLAG_NAMES,
  getLocalFeatureFlagsKey,
  normalizeRemoteFeatureFlagsConfig,
  type FeatureFlagValues,
  type FeatureFlagsFetchResult,
  type RemoteFeatureFlagsConfig,
} from '../flags';
import {
  constantTimeEqualHex,
  generateInviteSecret,
  generateRandomId,
  hashPinPBKDF2,
  isValidFourDigitPin,
  sha256Hex,
  verifyPinPBKDF2,
} from './cryptoClient';
import { buildInviteUrl } from './hashRouter';
import {
  SyncEngineError,
  type AdminTripCreationRequest,
  type AdminTripRequestsListResult,
  type CommitOutboxResult,
  type CreateTripInput,
  type CreateTripResult,
  type GetTripWorkspaceOptions,
  type JoinedTripOverview,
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
  type TripVersionProbeResult,
  type TripWorkspace,
  type WipeAndSignOutOptions,
} from './types';

export const LOCAL_STORE_DB_NAME = 'rozdelmudro_local_store';
const LOCAL_STORE_DB_VERSION = 1;

export const LOCAL_DEVICE_UID_KEY = 'rm_device_uid';
export const LOCAL_DISPLAY_NAME_KEY = 'rm_display_name';
export const LOCAL_SAVED_PAYMENTS_PREFIX = 'rm_saved_payments_';
export const LOCAL_PUSH_PREFS_PREFIX = 'rm_push_prefs_';
export const LOCAL_PUSH_ENABLED_PREFIX = 'rm_push_enabled_';
export const LOCAL_PUSH_SLOT_PREFIX = 'rm_push_slot_';
export const LOCAL_PUSH_TOKEN_PREFIX = 'rm_push_token_';
export const PIN_MAX_FAILED_ATTEMPTS = 5;
export const PIN_LOCKOUT_DURATION_MS = 15 * 60 * 1000;
export const MAX_CLAIMED_UIDS_PER_MEMBER = 5;
export const MAX_ADMIN_UIDS_PER_TRIP = 10;
export const MAX_ALLOWED_UIDS_PER_TRIP = 50;
export const MAX_MUTED_TRIP_IDS = 100;
export const MAX_MUTED_TRIP_IDS_JOINED_CHARS = 1600;
export const MAX_JOINED_TRIP_IDS = 100;
export const MAX_JOINED_TRIP_IDS_JOINED_CHARS = 2000;
export const MAX_FCM_TOKEN_SLOTS = 10;
export const MAX_FCM_KEYS_JOINED_CHARS = 320;
export const MAX_FCM_TOKEN_LENGTH = 350;

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  addedInvolvingMe: true,
  editedInvolvingMe: true,
  settledWithMe: true,
  allTripActivity: false,
  hideLockScreenAmounts: false,
  mutedTripIds: [],
};

interface StoredPinState {
  saltHex: string;
  hashHex: string;
  iterations: number;
  failedAttempts: number;
  lockedUntilMs: number;
}

interface StoredTripSecrets {
  tripId: string;
  inviteSecretHash: string;
  inviteSecretPlainLocal?: string;
  pins: Record<string, StoredPinState>;
}

interface ScopedRecord<T> {
  key: string;
  tripId: string;
  data: T;
}

interface LocalStoreDbSchema extends DBSchema {
  trips: {
    key: string;
    value: TripSummary;
  };
  secrets: {
    key: string;
    value: StoredTripSecrets;
  };
  members: {
    key: string;
    value: ScopedRecord<TripMember>;
    indexes: { 'by-trip': string };
  };
  subgroups: {
    key: string;
    value: ScopedRecord<TripSubgroup>;
    indexes: { 'by-trip': string };
  };
  paymentProfiles: {
    key: string;
    value: ScopedRecord<PaymentProfile>;
    indexes: { 'by-trip': string };
  };
  expenses: {
    key: string;
    value: ScopedRecord<Expense>;
    indexes: { 'by-trip': string };
  };
  activity: {
    key: string;
    value: ScopedRecord<ActivityLogEntry>;
    indexes: { 'by-trip': string };
  };
  userProfiles: {
    key: string;
    value: UserProfile;
  };
}

/**
 * In-memory fallback used ONLY when `typeof indexedDB === 'undefined'` (e.g. bare jsdom unit tests).
 */
interface FallbackMemoryState {
  trips: Map<string, TripSummary>;
  secrets: Map<string, StoredTripSecrets>;
  members: Map<string, ScopedRecord<TripMember>>;
  subgroups: Map<string, ScopedRecord<TripSubgroup>>;
  paymentProfiles: Map<string, ScopedRecord<PaymentProfile>>;
  expenses: Map<string, ScopedRecord<Expense>>;
  activity: Map<string, ScopedRecord<ActivityLogEntry>>;
  userProfiles: Map<string, UserProfile>;
}

function createEmptyMemoryState(): FallbackMemoryState {
  return {
    trips: new Map(),
    secrets: new Map(),
    members: new Map(),
    subgroups: new Map(),
    paymentProfiles: new Map(),
    expenses: new Map(),
    activity: new Map(),
    userProfiles: new Map(),
  };
}

let localDbPromise: Promise<IDBPDatabase<LocalStoreDbSchema>> | null = null;
let memoryFallback: FallbackMemoryState = createEmptyMemoryState();
let fallbackDeviceUid: string | null = null;

function hasIndexedDbSupport(): boolean {
  return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
}

function makeScopedKey(tripId: string, itemId: string): string {
  return `${tripId}::${itemId}`;
}

function cloneExpense(exp: Expense): Expense {
  return {
    ...exp,
    splitInputs: { ...exp.splitInputs },
    splitsBaseMinorUnits: { ...exp.splitsBaseMinorUnits },
  };
}

function sanitizeActivitySummary(text: string): string {
  return scrubAccidentalPii(text).trim().slice(0, 300) || 'Activity';
}

export function stripControlAndBidiChars(raw: string): string {
  return (
    raw
      .replace(/[\t\r\n]+/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001F\u007F-\u009F\p{Cf}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * Validates that a Firestore document/collection segment is a single non-empty,
 * bounded identifier free of path traversal (`/`, `\`, `.`, `..`) and prototype keys.
 */
export function isSafeFirestoreSegment(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length >= 1 &&
    id.length <= 128 &&
    id.trim().length >= 1 &&
    !id.includes('/') &&
    !id.includes('\\') &&
    id !== '.' &&
    id !== '..' &&
    !isForbiddenObjectKey(id) &&
    !isForbiddenObjectKey(id.trim())
  );
}

export function assertSafeFirestoreSegment(id: unknown, label: string): asserts id is string {
  if (!isSafeFirestoreSegment(id)) {
    throw new SyncEngineError('INVALID_INPUT', `Invalid ${label}`);
  }
}

/**
 * Validates and normalizes all non-empty fields of a `SavedPaymentTemplate`.
 * Throws `SyncEngineError('VALIDATION_ERROR', ...)` on any malformed field,
 * strips bidi/control characters from `holderName` (`<= 70` chars), and omits
 * empty/`undefined` keys so Firestore `setDoc` never receives `undefined`.
 */
export function validateAndNormalizePaymentTemplate(
  input: SavedPaymentTemplate,
): SavedPaymentTemplate {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SyncEngineError('VALIDATION_ERROR', 'Payment profile input must be an object');
  }

  for (const field of ['iban', 'holderName', 'bic', 'revtag', 'twintPhone'] as const) {
    const val = input[field];
    if (val !== undefined && typeof val !== 'string') {
      throw new SyncEngineError('VALIDATION_ERROR', `Payment field "${field}" must be a string`);
    }
  }

  let iban: string | undefined;
  if (input.iban !== undefined && input.iban.trim().length > 0) {
    const res = validateAndNormalizeIban(input.iban);
    if (!res.ok) {
      throw new SyncEngineError('VALIDATION_ERROR', res.error ?? 'Invalid IBAN');
    }
    iban = res.iban;
  }

  let holderName: string | undefined;
  if (input.holderName !== undefined && input.holderName.trim().length > 0) {
    const cleaned = stripControlAndBidiChars(input.holderName);
    if (cleaned.length === 0) {
      throw new SyncEngineError(
        'VALIDATION_ERROR',
        'Account holder name cannot consist only of control characters',
      );
    }
    if (cleaned.length > 70) {
      throw new SyncEngineError(
        'VALIDATION_ERROR',
        'Account holder name must be 70 characters or fewer',
      );
    }
    holderName = cleaned;
  }

  let bic: string | undefined;
  if (input.bic !== undefined && input.bic.trim().length > 0) {
    const res = validateAndNormalizeBic(input.bic);
    if (!res.ok) {
      throw new SyncEngineError('VALIDATION_ERROR', res.error ?? 'Invalid BIC / SWIFT code');
    }
    bic = res.bic;
  }

  let revtag: string | undefined;
  if (input.revtag !== undefined && input.revtag.trim().length > 0) {
    const res = validateRevtag(input.revtag);
    if (!res.ok) {
      throw new SyncEngineError('VALIDATION_ERROR', res.error ?? 'Invalid Revolut tag');
    }
    revtag = res.revtag;
  }

  let twintPhone: string | undefined;
  if (input.twintPhone !== undefined && input.twintPhone.trim().length > 0) {
    const res = validateTwintPhone(input.twintPhone);
    if (!res.ok) {
      throw new SyncEngineError('VALIDATION_ERROR', res.error ?? 'Invalid Swiss TWINT phone');
    }
    twintPhone = res.phone;
  }

  return {
    ...(iban ? { iban } : {}),
    ...(holderName ? { holderName } : {}),
    ...(bic ? { bic } : {}),
    ...(revtag ? { revtag } : {}),
    ...(twintPhone ? { twintPhone } : {}),
  };
}

/**
 * Safely sanitizes stored `savedPayments` on read so tampered/legacy records
 * never crash callers or violate Firestore `users/{uid}` schema constraints.
 */
export function sanitizeStoredSavedPayments(raw: unknown): SavedPaymentTemplate {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const rec = raw as Record<string, unknown>;
  const out: SavedPaymentTemplate = {};

  if (typeof rec.iban === 'string' && rec.iban.trim()) {
    const res = validateAndNormalizeIban(rec.iban);
    if (res.ok) out.iban = res.iban;
  }
  if (typeof rec.holderName === 'string' && rec.holderName.trim()) {
    const cleaned = stripControlAndBidiChars(rec.holderName).slice(0, 70);
    if (cleaned) out.holderName = cleaned;
  }
  if (typeof rec.bic === 'string' && rec.bic.trim()) {
    const res = validateAndNormalizeBic(rec.bic);
    if (res.ok) out.bic = res.bic;
  }
  if (typeof rec.revtag === 'string' && rec.revtag.trim()) {
    const res = validateRevtag(rec.revtag);
    if (res.ok) out.revtag = res.revtag;
  }
  if (typeof rec.twintPhone === 'string' && rec.twintPhone.trim()) {
    const res = validateTwintPhone(rec.twintPhone);
    if (res.ok) out.twintPhone = res.phone;
  }
  return out;
}

/**
 * Builds a strict 8-key `PaymentProfile` (`firestore.rules:304-313` / `346-355`) from a user's
 * global `savedPayments` template when claiming/creating their own member, or returns `null` when empty.
 */
export function buildOwnerPaymentProfileFromTemplate(
  memberId: string,
  rawTemplate: SavedPaymentTemplate | undefined,
  updatedAtIso: string,
): PaymentProfile | null {
  if (!isSafeFirestoreSegment(memberId)) {
    return null;
  }
  const sanitized = sanitizeStoredSavedPayments(rawTemplate);
  if (Object.keys(sanitized).length === 0) {
    return null;
  }
  return {
    memberId,
    ...(sanitized.iban ? { iban: sanitized.iban } : {}),
    ...(sanitized.holderName ? { holderName: sanitized.holderName } : {}),
    ...(sanitized.bic ? { bic: sanitized.bic } : {}),
    ...(sanitized.revtag ? { revtag: sanitized.revtag } : {}),
    ...(sanitized.twintPhone ? { twintPhone: sanitized.twintPhone } : {}),
    updatedAtIso,
    configuredByOwner: true,
  };
}

const ALLOWED_NOTIFICATION_PREF_KEYS = new Set([
  'addedInvolvingMe',
  'editedInvolvingMe',
  'settledWithMe',
  'allTripActivity',
  'hideLockScreenAmounts',
  'mutedTripIds',
]);

const NOTIFICATION_BOOL_KEYS = [
  'addedInvolvingMe',
  'editedInvolvingMe',
  'settledWithMe',
  'allTripActivity',
  'hideLockScreenAmounts',
] as const;

/**
 * Validates and normalizes `NotificationPreferences` strictly against `firestore.rules`
 * (`users/{uid}.notificationPrefs` schema bounds: 5 strict booleans, `mutedTripIds <= 100`
 * safe string IDs & `<= 1600` joined chars, zero extra keys).
 */
export function validateAndNormalizeNotificationPreferences(
  input: NotificationPreferences,
): NotificationPreferences {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SyncEngineError('VALIDATION_ERROR', 'Notification preferences must be an object');
  }

  const rawRec = input as unknown as Record<string, unknown>;
  for (const key of Object.keys(rawRec)) {
    if (!ALLOWED_NOTIFICATION_PREF_KEYS.has(key)) {
      throw new SyncEngineError(
        'VALIDATION_ERROR',
        `Unexpected field "${key}" in notification preferences`,
      );
    }
  }

  for (const boolKey of NOTIFICATION_BOOL_KEYS) {
    if (typeof rawRec[boolKey] !== 'boolean') {
      throw new SyncEngineError(
        'VALIDATION_ERROR',
        `Notification preference "${boolKey}" must be a boolean`,
      );
    }
  }

  if (!Array.isArray(rawRec.mutedTripIds)) {
    throw new SyncEngineError('VALIDATION_ERROR', 'mutedTripIds must be an array');
  }

  const dedupedMuted: string[] = [];
  const seen = new Set<string>();
  for (const rawId of rawRec.mutedTripIds) {
    if (!isSafeFirestoreSegment(rawId)) {
      throw new SyncEngineError('VALIDATION_ERROR', 'Invalid tripId in mutedTripIds');
    }
    const trimmed = rawId.trim();
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      dedupedMuted.push(trimmed);
    }
  }

  if (
    dedupedMuted.length > MAX_MUTED_TRIP_IDS ||
    dedupedMuted.join('').length > MAX_MUTED_TRIP_IDS_JOINED_CHARS
  ) {
    throw new SyncEngineError(
      'VALIDATION_ERROR',
      'mutedTripIds exceeds maximum limit (100 trips / 1600 characters)',
    );
  }

  return {
    addedInvolvingMe: rawRec.addedInvolvingMe as boolean,
    editedInvolvingMe: rawRec.editedInvolvingMe as boolean,
    settledWithMe: rawRec.settledWithMe as boolean,
    allTripActivity: rawRec.allTripActivity as boolean,
    hideLockScreenAmounts: rawRec.hideLockScreenAmounts as boolean,
    mutedTripIds: dedupedMuted,
  };
}

/**
 * Safely normalizes stored `notificationPrefs` on read so legacy/corrupt records
 * never crash callers or fail subsequent `users/{uid}` writes.
 */
export function sanitizeStoredNotificationPreferences(raw: unknown): NotificationPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_NOTIFICATION_PREFERENCES, mutedTripIds: [] };
  }
  const rec = raw as Record<string, unknown>;
  const mutedTripIds: string[] = [];
  const seen = new Set<string>();
  let totalChars = 0;

  if (Array.isArray(rec.mutedTripIds)) {
    for (const item of rec.mutedTripIds) {
      if (!isSafeFirestoreSegment(item)) continue;
      const clean = item.trim();
      if (seen.has(clean)) continue;
      if (mutedTripIds.length >= MAX_MUTED_TRIP_IDS) break;
      if (totalChars + clean.length > MAX_MUTED_TRIP_IDS_JOINED_CHARS) break;
      seen.add(clean);
      mutedTripIds.push(clean);
      totalChars += clean.length;
    }
  }

  return {
    addedInvolvingMe:
      typeof rec.addedInvolvingMe === 'boolean'
        ? rec.addedInvolvingMe
        : DEFAULT_NOTIFICATION_PREFERENCES.addedInvolvingMe,
    editedInvolvingMe:
      typeof rec.editedInvolvingMe === 'boolean'
        ? rec.editedInvolvingMe
        : DEFAULT_NOTIFICATION_PREFERENCES.editedInvolvingMe,
    settledWithMe:
      typeof rec.settledWithMe === 'boolean'
        ? rec.settledWithMe
        : DEFAULT_NOTIFICATION_PREFERENCES.settledWithMe,
    allTripActivity:
      typeof rec.allTripActivity === 'boolean'
        ? rec.allTripActivity
        : DEFAULT_NOTIFICATION_PREFERENCES.allTripActivity,
    hideLockScreenAmounts:
      typeof rec.hideLockScreenAmounts === 'boolean'
        ? rec.hideLockScreenAmounts
        : DEFAULT_NOTIFICATION_PREFERENCES.hideLockScreenAmounts,
    mutedTripIds,
  };
}

const SAFE_FCM_SLOT_KEY_REGEX = /^[A-Za-z0-9_-]{1,32}$/;

function isValidFcmDeviceTokenEntry(raw: unknown): raw is FcmDeviceToken {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const rec = raw as Record<string, unknown>;
  const token = rec.token;
  const platform = rec.platform;
  const updatedAtIso = rec.updatedAtIso;
  return (
    typeof token === 'string' &&
    token.length >= 1 &&
    token.length <= MAX_FCM_TOKEN_LENGTH &&
    (platform === 'android' || platform === 'ios-pwa' || platform === 'desktop') &&
    typeof updatedAtIso === 'string' &&
    updatedAtIso.length >= 10 &&
    updatedAtIso.length <= 40
  );
}

/**
 * Sanitizes stored `users/{uid}.fcmTokens` map against `firestore.rules` bounds
 * (`<= 10` slots, `<= 320` joined key chars, valid `token` `1..350` chars, valid `platform`, valid ISO timestamp).
 */
export function sanitizeStoredFcmTokens(raw: unknown): Record<string, FcmDeviceToken> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const entries: Array<[string, FcmDeviceToken]> = [];
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!SAFE_FCM_SLOT_KEY_REGEX.test(key) || isForbiddenObjectKey(key)) continue;
    if (!isValidFcmDeviceTokenEntry(val)) continue;
    entries.push([
      key,
      {
        token: val.token,
        platform: val.platform,
        updatedAtIso: val.updatedAtIso,
      },
    ]);
  }

  // Keep newest entries first if stored object exceeded bounds
  entries.sort((a, b) => b[1].updatedAtIso.localeCompare(a[1].updatedAtIso) || a[0].localeCompare(b[0]));

  const out: Record<string, FcmDeviceToken> = {};
  let keyChars = 0;
  let count = 0;
  for (const [key, entry] of entries) {
    if (count >= MAX_FCM_TOKEN_SLOTS) break;
    if (keyChars + key.length > MAX_FCM_KEYS_JOINED_CHARS) continue;
    out[key] = entry;
    keyChars += key.length;
    count += 1;
  }
  return out;
}

/**
 * Classifies browser platform into `'android' | 'ios-pwa' | 'desktop'` for `FcmDeviceToken.platform`.
 */
export function detectPushPlatform(
  nav: Partial<Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'>> | undefined =
    typeof navigator !== 'undefined' ? navigator : undefined,
): FcmDeviceToken['platform'] {
  const ua = nav?.userAgent ?? '';
  const platform = nav?.platform ?? '';
  const maxTouchPoints = nav?.maxTouchPoints ?? 0;

  if (/\b(iPad|iPhone|iPod)\b/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1)) {
    return 'ios-pwa';
  }
  if (/Android/i.test(ua)) {
    return 'android';
  }
  return 'desktop';
}

/**
 * Derives a short deterministic device slot ID (`dev_<12hex>`, 16 chars) from an FCM token or seed.
 */
export async function deriveDevicePushSlotId(tokenOrSeed: string): Promise<string> {
  const digest = await sha256Hex(tokenOrSeed);
  return `dev_${digest.slice(0, 12)}`;
}

/**
 * Upserts a validated `FcmDeviceToken` into `fcmTokens`, deduplicating identical tokens
 * and evicting the oldest slot (`updatedAtIso` ascending) when already at `10` slots.
 */
export function upsertBoundedFcmTokenSlot(
  existing: unknown,
  slotId: string,
  entry: FcmDeviceToken,
): Record<string, FcmDeviceToken> {
  if (!SAFE_FCM_SLOT_KEY_REGEX.test(slotId) || isForbiddenObjectKey(slotId)) {
    throw new SyncEngineError('VALIDATION_ERROR', 'Invalid FCM device slot ID');
  }
  const trimmedToken = typeof entry?.token === 'string' ? entry.token.trim() : '';
  if (trimmedToken.length < 1 || trimmedToken.length > MAX_FCM_TOKEN_LENGTH) {
    throw new SyncEngineError(
      'VALIDATION_ERROR',
      `FCM token must be between 1 and ${MAX_FCM_TOKEN_LENGTH} characters`,
    );
  }
  if (
    entry.platform !== 'android' &&
    entry.platform !== 'ios-pwa' &&
    entry.platform !== 'desktop'
  ) {
    throw new SyncEngineError('VALIDATION_ERROR', 'Invalid FCM token platform');
  }
  if (
    typeof entry.updatedAtIso !== 'string' ||
    entry.updatedAtIso.length < 10 ||
    entry.updatedAtIso.length > 40
  ) {
    throw new SyncEngineError('VALIDATION_ERROR', 'Invalid FCM updatedAtIso timestamp');
  }

  const sanitized = sanitizeStoredFcmTokens(existing);
  const next: Record<string, FcmDeviceToken> = {};

  for (const [k, v] of Object.entries(sanitized)) {
    if (k === slotId || v.token === trimmedToken) continue;
    next[k] = v;
  }

  // Evict oldest slot(s) until room exists for `slotId` within <= 10 keys and <= 320 joined key chars
  while (
    Object.keys(next).length >= MAX_FCM_TOKEN_SLOTS ||
    Object.keys(next).join('').length + slotId.length > MAX_FCM_KEYS_JOINED_CHARS
  ) {
    const keys = Object.keys(next);
    if (keys.length === 0) break;
    keys.sort(
      (a, b) =>
        (next[a]?.updatedAtIso ?? '').localeCompare(next[b]?.updatedAtIso ?? '') ||
        a.localeCompare(b),
    );
    const oldestKey = keys[0];
    if (!oldestKey) break;
    delete next[oldestKey];
  }

  next[slotId] = {
    token: trimmedToken,
    platform: entry.platform,
    updatedAtIso: entry.updatedAtIso,
  };
  return next;
}

function assertValidExpenseInvariants(expense: Expense): void {
  if (!expense.id || isForbiddenObjectKey(expense.id)) {
    throw new SyncEngineError('INVALID_INPUT', 'Invalid expense ID');
  }
  if (!expense.payerMemberId || isForbiddenObjectKey(expense.payerMemberId)) {
    throw new SyncEngineError('INVALID_INPUT', 'Invalid payerMemberId');
  }
  if (!isSupportedCurrency(expense.originalCurrency)) {
    throw new SyncEngineError('INVALID_INPUT', 'Unsupported originalCurrency');
  }
  if (
    !Number.isSafeInteger(expense.originalAmountMinor) ||
    expense.originalAmountMinor <= 0 ||
    expense.originalAmountMinor > MAX_MINOR_AMOUNT
  ) {
    throw new SyncEngineError('INVALID_INPUT', 'originalAmountMinor must be > 0');
  }
  if (
    !Number.isSafeInteger(expense.baseAmountMinor) ||
    expense.baseAmountMinor <= 0 ||
    expense.baseAmountMinor > MAX_MINOR_AMOUNT
  ) {
    throw new SyncEngineError('INVALID_INPUT', 'baseAmountMinor must be > 0');
  }
  if (
    typeof expense.fxRateToBase !== 'number' ||
    !Number.isFinite(expense.fxRateToBase) ||
    expense.fxRateToBase <= 0 ||
    expense.fxRateToBase >= MAX_FX_RATE
  ) {
    throw new SyncEngineError('INVALID_INPUT', 'fxRateToBase must satisfy 0 < rate < 1e6');
  }

  const splitEntries = Object.entries(expense.splitsBaseMinorUnits ?? {});
  if (splitEntries.length === 0) {
    throw new SyncEngineError('INVALID_INPUT', 'splitsBaseMinorUnits cannot be empty');
  }
  let sum = 0;
  for (const [memberId, share] of splitEntries) {
    if (!memberId || isForbiddenObjectKey(memberId)) {
      throw new SyncEngineError('INVALID_INPUT', 'Invalid split participant ID');
    }
    if (!Number.isSafeInteger(share) || share < 0) {
      throw new SyncEngineError('INVALID_INPUT', 'Every split share must be an integer >= 0');
    }
    sum += share;
  }
  if (sum !== expense.baseAmountMinor) {
    throw new SyncEngineError(
      'INVALID_INPUT',
      `sum(splitsBaseMinorUnits) (${sum}) must equal baseAmountMinor (${expense.baseAmountMinor})`,
    );
  }
}

function getLocalStoreDb(): Promise<IDBPDatabase<LocalStoreDbSchema>> {
  if (!localDbPromise) {
    let openedInstance: IDBPDatabase<LocalStoreDbSchema> | null = null;
    localDbPromise = openDB<LocalStoreDbSchema>(LOCAL_STORE_DB_NAME, LOCAL_STORE_DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('trips')) {
          db.createObjectStore('trips', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('secrets')) {
          db.createObjectStore('secrets', { keyPath: 'tripId' });
        }
        for (const storeName of [
          'members',
          'subgroups',
          'paymentProfiles',
          'expenses',
          'activity',
        ] as const) {
          if (!db.objectStoreNames.contains(storeName)) {
            const store = db.createObjectStore(storeName, { keyPath: 'key' });
            store.createIndex('by-trip', 'tripId', { unique: false });
          }
        }
        if (!db.objectStoreNames.contains('userProfiles')) {
          db.createObjectStore('userProfiles', { keyPath: 'uid' });
        }
      },
      blocking() {
        openedInstance?.close();
        localDbPromise = null;
      },
      terminated() {
        localDbPromise = null;
      },
    }).then(
      (db) => {
        openedInstance = db;
        return db;
      },
      (err: unknown) => {
        localDbPromise = null;
        throw err;
      },
    );
  }
  return localDbPromise;
}

/**
 * Closes any open `rozdelmudro_local_store` IndexedDB connection so `wipeAllLocalData()`
 * can delete all `rozdelmudro_*` databases without blocked handles.
 */
export async function closeLocalRepositoryDb(opts?: {
  preserveSimulatedCloudAuth?: boolean;
}): Promise<void> {
  memoryFallback = createEmptyMemoryState();
  memoryAuthSimByUid.clear();
  if (!opts?.preserveSimulatedCloudAuth) {
    memorySimCloudAccountsByEmail.clear();
    memoryLocalFeatureFlags = null;
  }
  memoryTripRequests = [];
  fallbackDeviceUid = null;
  if (localDbPromise) {
    try {
      const db = await localDbPromise;
      db.close();
    } catch {
      // Ignore close errors
    } finally {
      localDbPromise = null;
    }
  }
}

/**
 * Reads or generates the persistent local device UID (`localStorage` `rm_device_uid`),
 * regenerating cleanly after `wipeAllLocalData()`.
 */
export function getOrCreateLocalDeviceUid(): string {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      const existing = globalThis.localStorage.getItem(LOCAL_DEVICE_UID_KEY);
      if (existing && /^[A-Za-z0-9_-]{8,96}$/.test(existing)) {
        return existing;
      }
      const created = generateRandomId('uid');
      globalThis.localStorage.setItem(LOCAL_DEVICE_UID_KEY, created);
      return created;
    }
  } catch {
    // Fall back to in-memory UID when localStorage is blocked
  }
  if (!fallbackDeviceUid) {
    fallbackDeviceUid = generateRandomId('uid');
  }
  return fallbackDeviceUid;
}

function readStoredDisplayName(): string {
  try {
    return globalThis.localStorage?.getItem(LOCAL_DISPLAY_NAME_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

function writeStoredDisplayName(name: string): void {
  try {
    if (name.trim()) {
      globalThis.localStorage?.setItem(LOCAL_DISPLAY_NAME_KEY, name.trim());
    } else {
      globalThis.localStorage?.removeItem(LOCAL_DISPLAY_NAME_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

function writeLocalSavedPaymentsCache(uid: string, template: SavedPaymentTemplate): void {
  try {
    globalThis.localStorage?.setItem(
      `${LOCAL_SAVED_PAYMENTS_PREFIX}${uid}`,
      JSON.stringify(template),
    );
  } catch {
    // Ignore storage access errors
  }
}

function readLocalSavedPaymentsCache(uid: string): SavedPaymentTemplate | null {
  try {
    if (!globalThis.localStorage) return null;
    const raw = globalThis.localStorage.getItem(`${LOCAL_SAVED_PAYMENTS_PREFIX}${uid}`);
    if (!raw) return null;
    return sanitizeStoredSavedPayments(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeLocalNotificationPrefsCache(
  uid: string,
  prefs: NotificationPreferences,
): void {
  try {
    globalThis.localStorage?.setItem(`${LOCAL_PUSH_PREFS_PREFIX}${uid}`, JSON.stringify(prefs));
  } catch {
    // Ignore storage access errors
  }
}

export function readLocalNotificationPrefsCache(uid: string): NotificationPreferences | null {
  try {
    if (!globalThis.localStorage) return null;
    const raw = globalThis.localStorage.getItem(`${LOCAL_PUSH_PREFS_PREFIX}${uid}`);
    if (!raw) return null;
    return sanitizeStoredNotificationPreferences(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeLocalPushRegistrationState(
  uid: string,
  slotId: string,
  token?: string,
): void {
  try {
    globalThis.localStorage?.setItem(`${LOCAL_PUSH_ENABLED_PREFIX}${uid}`, '1');
    globalThis.localStorage?.setItem(`${LOCAL_PUSH_SLOT_PREFIX}${uid}`, slotId);
    if (token) {
      globalThis.localStorage?.setItem(`${LOCAL_PUSH_TOKEN_PREFIX}${uid}`, token);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function readLocalPushRegistrationState(uid: string): {
  enabled: boolean;
  slotId?: string;
  token?: string;
} {
  try {
    if (!globalThis.localStorage) {
      return { enabled: false };
    }
    const enabled = globalThis.localStorage.getItem(`${LOCAL_PUSH_ENABLED_PREFIX}${uid}`) === '1';
    const rawSlot = globalThis.localStorage.getItem(`${LOCAL_PUSH_SLOT_PREFIX}${uid}`)?.trim();
    const rawToken = globalThis.localStorage.getItem(`${LOCAL_PUSH_TOKEN_PREFIX}${uid}`)?.trim();
    return {
      enabled,
      ...(rawSlot ? { slotId: rawSlot } : {}),
      ...(rawToken ? { token: rawToken } : {}),
    };
  } catch {
    return { enabled: false };
  }
}

export function clearLocalPushRegistrationState(uid: string): void {
  try {
    globalThis.localStorage?.removeItem(`${LOCAL_PUSH_ENABLED_PREFIX}${uid}`);
    globalThis.localStorage?.removeItem(`${LOCAL_PUSH_SLOT_PREFIX}${uid}`);
    globalThis.localStorage?.removeItem(`${LOCAL_PUSH_TOKEN_PREFIX}${uid}`);
  } catch {
    // Ignore storage access errors
  }
}

export function sanitizeJoinedTripIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  let totalChars = 0;
  for (const item of raw) {
    if (!isSafeFirestoreSegment(item)) continue;
    const clean = item.trim();
    if (seen.has(clean)) continue;
    if (out.length >= MAX_JOINED_TRIP_IDS) break;
    if (totalChars + clean.length > MAX_JOINED_TRIP_IDS_JOINED_CHARS) break;
    seen.add(clean);
    out.push(clean);
    totalChars += clean.length;
  }
  return out;
}

export function readExplicitActiveClientLocale(): Locale | null {
  try {
    if (typeof globalThis.location !== 'undefined') {
      const searchLang = new URLSearchParams(globalThis.location.search ?? '').get('lang');
      if (searchLang === 'sk' || searchLang === 'cs' || searchLang === 'en') {
        return searchLang;
      }
      const hash = globalThis.location.hash ?? '';
      const hashQueryIdx = hash.indexOf('?');
      if (hashQueryIdx !== -1) {
        const hashLang = new URLSearchParams(hash.slice(hashQueryIdx + 1)).get('lang');
        if (hashLang === 'sk' || hashLang === 'cs' || hashLang === 'en') {
          return hashLang;
        }
      }
    }
  } catch {
    // Ignore URL parsing errors
  }

  try {
    const stored = globalThis.localStorage?.getItem('rm_locale');
    if (stored === 'sk' || stored === 'cs' || stored === 'en') {
      return stored;
    }
  } catch {
    // Ignore storage access errors
  }

  try {
    if (
      typeof globalThis.location !== 'undefined' &&
      typeof globalThis.location.pathname === 'string' &&
      globalThis.location.pathname.toLowerCase().includes('/financesplit')
    ) {
      return 'en';
    }
  } catch {
    // Ignore location access errors
  }

  const baseUrl = import.meta.env?.BASE_URL;
  if (typeof baseUrl === 'string' && baseUrl.toLowerCase().includes('financesplit')) {
    return 'en';
  }

  const envLocale = import.meta.env?.VITE_DEFAULT_LOCALE;
  if (envLocale === 'sk' || envLocale === 'cs' || envLocale === 'en') {
    return envLocale;
  }

  return null;
}

export function resolveActiveClientLocale(): Locale {
  return readExplicitActiveClientLocale() ?? 'sk';
}

function buildDefaultUserProfile(uid: string, displayName: string, nowIso: string): UserProfile {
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
    updatedAtIso: nowIso,
  };
}

export interface LocalApprovalAuthSimState {
  email: string;
  emailVerified: boolean;
  emailClicked?: boolean;
  verificationSentCount?: number;
}

export interface LocalRepositoryOptions {
  uidOverride?: string;
  getUid?: () => string;
  onSimulatedUidSwitch?: (newUid: string) => void;
  nowMs?: () => number;
  enforceApprovalGate?: boolean;
  platformAdminUids?: string[];
}

export const LOCAL_APPROVAL_GATE_CONFIG_KEY = 'rm_local_approval_gate_v1';
export const LOCAL_TRIP_REQUESTS_STORAGE_KEY = 'rm_local_trip_requests_v1';
export const LOCAL_AUTH_SIM_PREFIX = 'rm_local_auth_sim_';
const SIM_ANON_ID_TOKEN_PREFIX = 'sim-anon-id-token::';

export interface SimulatedCloudAuthAccount {
  uid: string;
  email: string;
  password: string;
  emailVerified: boolean;
  emailClicked: boolean;
  displayName: string;
}

const memoryAuthSimByUid = new Map<string, LocalApprovalAuthSimState>();
const memorySimCloudAccountsByEmail = new Map<string, SimulatedCloudAuthAccount>();
let memoryTripRequests: TripCreationRequest[] = [];
let memoryLocalFeatureFlags: RemoteFeatureFlagsConfig | null = null;

function readLocalFeatureFlagsConfig(): RemoteFeatureFlagsConfig {
  try {
    const raw = globalThis.localStorage?.getItem(getLocalFeatureFlagsKey());
    if (raw) {
      const normalized = normalizeRemoteFeatureFlagsConfig(JSON.parse(raw));
      if (normalized) {
        memoryLocalFeatureFlags = normalized;
        return { ...normalized, flags: { ...normalized.flags } };
      }
    }
  } catch {
    // Ignore storage read errors
  }
  if (memoryLocalFeatureFlags) {
    return {
      ...memoryLocalFeatureFlags,
      flags: { ...memoryLocalFeatureFlags.flags },
    };
  }
  return {
    ...DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG,
    flags: { ...DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG.flags },
  };
}

function writeLocalFeatureFlagsConfig(config: RemoteFeatureFlagsConfig): RemoteFeatureFlagsConfig {
  const serializedFlags = {} as FeatureFlagValues;
  for (const name of FEATURE_FLAG_NAMES) {
    serializedFlags[name] = config.flags[name] === true;
  }
  const cloned: RemoteFeatureFlagsConfig = {
    revision: config.revision,
    updatedAtIso: config.updatedAtIso,
    allowUrlOverrides: config.allowUrlOverrides === true,
    flags: serializedFlags,
  };
  memoryLocalFeatureFlags = cloned;
  try {
    globalThis.localStorage?.setItem(getLocalFeatureFlagsKey(), JSON.stringify(cloned));
  } catch {
    // Ignore storage write errors
  }
  return { ...cloned, flags: { ...cloned.flags } };
}

export function seedSimulatedCloudAuthAccount(input: {
  uid: string;
  email: string;
  password: string;
  emailVerified?: boolean;
  displayName?: string;
}): void {
  const trimmedEmail = input.email.trim();
  if (!trimmedEmail || !input.uid) return;
  memorySimCloudAccountsByEmail.set(trimmedEmail.toLowerCase(), {
    uid: input.uid,
    email: trimmedEmail,
    password: input.password,
    emailVerified: Boolean(input.emailVerified),
    emailClicked: Boolean(input.emailVerified),
    displayName: (input.displayName ?? '').trim().slice(0, 60),
  });
}

function readLocalApprovalGateConfig(options: LocalRepositoryOptions): {
  enabled: boolean;
  platformAdminUids: string[];
} {
  if (options.enforceApprovalGate !== undefined) {
    return {
      enabled: Boolean(options.enforceApprovalGate),
      platformAdminUids: options.platformAdminUids ? [...options.platformAdminUids] : [],
    };
  }
  try {
    const raw = globalThis.localStorage?.getItem(LOCAL_APPROVAL_GATE_CONFIG_KEY);
    if (!raw) {
      return { enabled: false, platformAdminUids: [] };
    }
    const parsed = JSON.parse(raw) as { enabled?: unknown; platformAdminUids?: unknown };
    return {
      enabled: Boolean(parsed?.enabled),
      platformAdminUids: Array.isArray(parsed?.platformAdminUids)
        ? parsed.platformAdminUids.filter((u): u is string => typeof u === 'string')
        : [],
    };
  } catch {
    return { enabled: false, platformAdminUids: [] };
  }
}

function readLocalAuthSimState(uid: string): LocalApprovalAuthSimState | null {
  try {
    const raw = globalThis.localStorage?.getItem(`${LOCAL_AUTH_SIM_PREFIX}${uid}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalApprovalAuthSimState>;
      if (typeof parsed.email === 'string' && parsed.email.trim()) {
        return {
          email: parsed.email.trim(),
          emailVerified: Boolean(parsed.emailVerified),
          emailClicked: Boolean(parsed.emailClicked),
          verificationSentCount:
            typeof parsed.verificationSentCount === 'number' ? parsed.verificationSentCount : 1,
        };
      }
    }
  } catch {
    // Fall back to in-memory map
  }
  const mem = memoryAuthSimByUid.get(uid);
  return mem ? { ...mem } : null;
}

function writeLocalAuthSimState(uid: string, state: LocalApprovalAuthSimState): void {
  memoryAuthSimByUid.set(uid, { ...state });
  try {
    globalThis.localStorage?.setItem(`${LOCAL_AUTH_SIM_PREFIX}${uid}`, JSON.stringify(state));
  } catch {
    // Ignore storage access errors
  }
}

export function markLocalAuthSimEmailClicked(uid: string): void {
  const current = readLocalAuthSimState(uid);
  if (!current) return;
  writeLocalAuthSimState(uid, {
    ...current,
    emailClicked: true,
  });
  const cloudEntry = memorySimCloudAccountsByEmail.get(current.email.toLowerCase());
  if (cloudEntry && cloudEntry.uid === uid) {
    memorySimCloudAccountsByEmail.set(current.email.toLowerCase(), {
      ...cloudEntry,
      emailClicked: true,
    });
  }
}

function readLocalTripRequests(): TripCreationRequest[] {
  try {
    const raw = globalThis.localStorage?.getItem(LOCAL_TRIP_REQUESTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed as TripCreationRequest[];
      }
    }
  } catch {
    // Fall back to memory
  }
  return memoryTripRequests.map((r) => ({ ...r, initialMemberNames: [...r.initialMemberNames] }));
}

function writeLocalTripRequests(requests: TripCreationRequest[]): void {
  memoryTripRequests = requests.map((r) => ({
    ...r,
    initialMemberNames: [...r.initialMemberNames],
  }));
  try {
    globalThis.localStorage?.setItem(LOCAL_TRIP_REQUESTS_STORAGE_KEY, JSON.stringify(requests));
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Storage adapter wrapping IndexedDB (`rozdelmudro_local_store`) with transparent fallback to
 * memory when `indexedDB` is absent.
 */
class LocalBackingStore {
  async getAllTrips(): Promise<TripSummary[]> {
    if (!hasIndexedDbSupport()) {
      return Array.from(memoryFallback.trips.values());
    }
    const db = await getLocalStoreDb();
    return db.getAll('trips');
  }

  async getTrip(tripId: string): Promise<TripSummary | null> {
    if (!hasIndexedDbSupport()) {
      return memoryFallback.trips.get(tripId) ?? null;
    }
    const db = await getLocalStoreDb();
    return (await db.get('trips', tripId)) ?? null;
  }

  async putTrip(trip: TripSummary): Promise<void> {
    if (!hasIndexedDbSupport()) {
      memoryFallback.trips.set(trip.id, { ...trip, adminUids: [...trip.adminUids], allowedUids: [...trip.allowedUids] });
      return;
    }
    const db = await getLocalStoreDb();
    await db.put('trips', trip);
  }

  async getSecrets(tripId: string): Promise<StoredTripSecrets | null> {
    if (!hasIndexedDbSupport()) {
      return memoryFallback.secrets.get(tripId) ?? null;
    }
    const db = await getLocalStoreDb();
    return (await db.get('secrets', tripId)) ?? null;
  }

  async putSecrets(secrets: StoredTripSecrets): Promise<void> {
    if (!hasIndexedDbSupport()) {
      memoryFallback.secrets.set(secrets.tripId, {
        ...secrets,
        pins: { ...secrets.pins },
      });
      return;
    }
    const db = await getLocalStoreDb();
    await db.put('secrets', secrets);
  }

  async getMembers(tripId: string): Promise<TripMember[]> {
    const hydrateMember = (raw: TripMember): TripMember => {
      const norm = normalizeLegacyMemberProtection(raw);
      return {
        ...raw,
        claimedByUids: Array.isArray(raw.claimedByUids) ? [...raw.claimedByUids] : [],
        protectionMode: norm.protectionMode,
        accountOwnerUid: norm.accountOwnerUid,
        isLocked: norm.isLocked,
      };
    };
    if (!hasIndexedDbSupport()) {
      return Array.from(memoryFallback.members.values())
        .filter((r) => r.tripId === tripId)
        .map((r) => hydrateMember(r.data));
    }
    const db = await getLocalStoreDb();
    const rows = await db.getAllFromIndex('members', 'by-trip', tripId);
    return rows.map((r) => hydrateMember(r.data));
  }

  async putMember(tripId: string, member: TripMember): Promise<void> {
    const norm = normalizeLegacyMemberProtection(member);
    const rec: ScopedRecord<TripMember> = {
      key: makeScopedKey(tripId, member.id),
      tripId,
      data: {
        ...member,
        claimedByUids: [...member.claimedByUids],
        protectionMode: norm.protectionMode,
        accountOwnerUid: norm.accountOwnerUid,
        isLocked: norm.isLocked,
      },
    };
    if (!hasIndexedDbSupport()) {
      memoryFallback.members.set(rec.key, rec);
      return;
    }
    const db = await getLocalStoreDb();
    await db.put('members', rec);
  }

  async getSubgroups(tripId: string): Promise<TripSubgroup[]> {
    if (!hasIndexedDbSupport()) {
      return Array.from(memoryFallback.subgroups.values())
        .filter((r) => r.tripId === tripId)
        .map((r) => ({ ...r.data, memberIds: [...r.data.memberIds] }));
    }
    const db = await getLocalStoreDb();
    const rows = await db.getAllFromIndex('subgroups', 'by-trip', tripId);
    return rows.map((r) => r.data);
  }

  async putSubgroup(tripId: string, subgroup: TripSubgroup): Promise<void> {
    const rec: ScopedRecord<TripSubgroup> = {
      key: makeScopedKey(tripId, subgroup.id),
      tripId,
      data: { ...subgroup, memberIds: [...subgroup.memberIds] },
    };
    if (!hasIndexedDbSupport()) {
      memoryFallback.subgroups.set(rec.key, rec);
      return;
    }
    const db = await getLocalStoreDb();
    await db.put('subgroups', rec);
  }

  async deleteSubgroup(tripId: string, subgroupId: string): Promise<void> {
    const key = makeScopedKey(tripId, subgroupId);
    if (!hasIndexedDbSupport()) {
      memoryFallback.subgroups.delete(key);
      return;
    }
    const db = await getLocalStoreDb();
    await db.delete('subgroups', key);
  }

  async getPaymentProfile(tripId: string, memberId: string): Promise<PaymentProfile | null> {
    if (!isSafeFirestoreSegment(tripId) || !isSafeFirestoreSegment(memberId)) {
      return null;
    }
    const key = makeScopedKey(tripId, memberId);
    if (!hasIndexedDbSupport()) {
      const found = memoryFallback.paymentProfiles.get(key);
      return found ? { ...found.data } : null;
    }
    const db = await getLocalStoreDb();
    const found = await db.get('paymentProfiles', key);
    return found ? { ...found.data } : null;
  }

  async getPaymentProfiles(tripId: string): Promise<Record<string, PaymentProfile>> {
    const out: Record<string, PaymentProfile> = Object.create(null) as Record<
      string,
      PaymentProfile
    >;
    const rows = !hasIndexedDbSupport()
      ? Array.from(memoryFallback.paymentProfiles.values()).filter((r) => r.tripId === tripId)
      : await (await getLocalStoreDb()).getAllFromIndex('paymentProfiles', 'by-trip', tripId);

    for (const r of rows) {
      const raw = r?.data;
      if (!raw || typeof raw !== 'object') continue;
      const memberId = raw.memberId;
      if (!isSafeFirestoreSegment(memberId)) continue;
      const sanitizedFields = sanitizeStoredSavedPayments(raw);
      out[memberId] = {
        memberId,
        ...sanitizedFields,
        configuredByOwner: Boolean(raw.configuredByOwner),
        updatedAtIso: typeof raw.updatedAtIso === 'string' ? raw.updatedAtIso : '',
      };
    }
    return out;
  }

  async putPaymentProfile(tripId: string, profile: PaymentProfile): Promise<void> {
    const rec: ScopedRecord<PaymentProfile> = {
      key: makeScopedKey(tripId, profile.memberId),
      tripId,
      data: { ...profile },
    };
    if (!hasIndexedDbSupport()) {
      memoryFallback.paymentProfiles.set(rec.key, rec);
      return;
    }
    const db = await getLocalStoreDb();
    await db.put('paymentProfiles', rec);
  }

  async deletePaymentProfile(tripId: string, memberId: string): Promise<void> {
    const key = makeScopedKey(tripId, memberId);
    if (!hasIndexedDbSupport()) {
      memoryFallback.paymentProfiles.delete(key);
      return;
    }
    const db = await getLocalStoreDb();
    await db.delete('paymentProfiles', key);
  }

  async getExpenses(tripId: string): Promise<Expense[]> {
    if (!hasIndexedDbSupport()) {
      return Array.from(memoryFallback.expenses.values())
        .filter((r) => r.tripId === tripId)
        .map((r) => cloneExpense(r.data));
    }
    const db = await getLocalStoreDb();
    const rows = await db.getAllFromIndex('expenses', 'by-trip', tripId);
    return rows.map((r) => cloneExpense(r.data));
  }

  async getExpense(tripId: string, expenseId: string): Promise<Expense | null> {
    const key = makeScopedKey(tripId, expenseId);
    if (!hasIndexedDbSupport()) {
      const found = memoryFallback.expenses.get(key);
      return found ? cloneExpense(found.data) : null;
    }
    const db = await getLocalStoreDb();
    const found = await db.get('expenses', key);
    return found ? cloneExpense(found.data) : null;
  }

  async putExpense(tripId: string, expense: Expense): Promise<void> {
    const rec: ScopedRecord<Expense> = {
      key: makeScopedKey(tripId, expense.id),
      tripId,
      data: cloneExpense(expense),
    };
    if (!hasIndexedDbSupport()) {
      memoryFallback.expenses.set(rec.key, rec);
      return;
    }
    const db = await getLocalStoreDb();
    await db.put('expenses', rec);
  }

  async getActivity(tripId: string): Promise<ActivityLogEntry[]> {
    if (!hasIndexedDbSupport()) {
      return Array.from(memoryFallback.activity.values())
        .filter((r) => r.tripId === tripId)
        .map((r) => ({ ...r.data }));
    }
    const db = await getLocalStoreDb();
    const rows = await db.getAllFromIndex('activity', 'by-trip', tripId);
    return rows.map((r) => r.data);
  }

  async putActivity(tripId: string, entry: ActivityLogEntry): Promise<void> {
    const rec: ScopedRecord<ActivityLogEntry> = {
      key: makeScopedKey(tripId, entry.id),
      tripId,
      data: { ...entry },
    };
    if (!hasIndexedDbSupport()) {
      memoryFallback.activity.set(rec.key, rec);
      return;
    }
    const db = await getLocalStoreDb();
    await db.put('activity', rec);
  }

  async getUserProfile(uid: string): Promise<UserProfile | null> {
    if (!hasIndexedDbSupport()) {
      return memoryFallback.userProfiles.get(uid) ?? null;
    }
    const db = await getLocalStoreDb();
    return (await db.get('userProfiles', uid)) ?? null;
  }

  async putUserProfile(profile: UserProfile): Promise<void> {
    if (!hasIndexedDbSupport()) {
      memoryFallback.userProfiles.set(profile.uid, {
        ...profile,
        notificationPrefs: {
          ...profile.notificationPrefs,
          mutedTripIds: [...profile.notificationPrefs.mutedTripIds],
        },
        fcmTokens: { ...profile.fcmTokens },
        joinedTripIds: [...profile.joinedTripIds],
      });
      return;
    }
    const db = await getLocalStoreDb();
    await db.put('userProfiles', profile);
  }
}

export function createLocalRepository(options: LocalRepositoryOptions = {}): TripRepository {
  const store = new LocalBackingStore();
  const resolveUid = (): string => {
    if (options.uidOverride) return options.uidOverride;
    if (options.getUid) return options.getUid();
    return getOrCreateLocalDeviceUid();
  };
  const resolveNowMs = (): number => (options.nowMs ? options.nowMs() : Date.now());
  const resolveNowIso = (): string => new Date(resolveNowMs()).toISOString();

  async function verifyPinWithLockout(
    secrets: StoredTripSecrets,
    memberId: string,
    candidatePin: string | undefined,
  ): Promise<void> {
    const now = resolveNowMs();
    const pinRecord = secrets.pins[memberId];
    if (!pinRecord) {
      throw new SyncEngineError('INVALID_PIN', 'PIN record is missing for locked member');
    }

    if (pinRecord.lockedUntilMs > now) {
      throw new SyncEngineError(
        'PIN_LOCKED_OUT',
        'Too many failed PIN attempts. Please wait 15 minutes.',
        {
          lockedUntilIso: new Date(pinRecord.lockedUntilMs).toISOString(),
          remainingAttempts: 0,
        },
      );
    }

    // Reset expired cooldown window before evaluating new attempt
    let priorFailures = pinRecord.lockedUntilMs > 0 ? 0 : pinRecord.failedAttempts;

    if (!isValidFourDigitPin(candidatePin)) {
      priorFailures += 1;
      const lockedOut = priorFailures >= PIN_MAX_FAILED_ATTEMPTS;
      const nextState: StoredPinState = {
        ...pinRecord,
        failedAttempts: lockedOut ? PIN_MAX_FAILED_ATTEMPTS : priorFailures,
        lockedUntilMs: lockedOut ? now + PIN_LOCKOUT_DURATION_MS : 0,
      };
      secrets.pins[memberId] = nextState;
      await store.putSecrets(secrets);
      throw new SyncEngineError(
        lockedOut ? 'PIN_LOCKED_OUT' : 'INVALID_PIN',
        lockedOut ? 'PIN locked for 15 minutes after 5 failed attempts' : 'Invalid 4-digit PIN',
        {
          remainingAttempts: Math.max(0, PIN_MAX_FAILED_ATTEMPTS - priorFailures),
          ...(lockedOut ? { lockedUntilIso: new Date(nextState.lockedUntilMs).toISOString() } : {}),
        },
      );
    }

    const valid = await verifyPinPBKDF2(candidatePin, pinRecord);
    if (!valid) {
      priorFailures += 1;
      const lockedOut = priorFailures >= PIN_MAX_FAILED_ATTEMPTS;
      const nextState: StoredPinState = {
        ...pinRecord,
        failedAttempts: lockedOut ? PIN_MAX_FAILED_ATTEMPTS : priorFailures,
        lockedUntilMs: lockedOut ? now + PIN_LOCKOUT_DURATION_MS : 0,
      };
      secrets.pins[memberId] = nextState;
      await store.putSecrets(secrets);
      throw new SyncEngineError(
        lockedOut ? 'PIN_LOCKED_OUT' : 'INVALID_PIN',
        lockedOut ? 'PIN locked for 15 minutes after 5 failed attempts' : 'Incorrect 4-digit PIN',
        {
          remainingAttempts: Math.max(0, PIN_MAX_FAILED_ATTEMPTS - priorFailures),
          ...(lockedOut ? { lockedUntilIso: new Date(nextState.lockedUntilMs).toISOString() } : {}),
        },
      );
    }

    secrets.pins[memberId] = {
      ...pinRecord,
      failedAttempts: 0,
      lockedUntilMs: 0,
    };
    await store.putSecrets(secrets);
  }

  async function requireTripMemberAccess(tripId: string, uid: string): Promise<TripSummary> {
    const trip = await store.getTrip(tripId);
    if (!trip || !trip.allowedUids.includes(uid)) {
      throw new SyncEngineError('PERMISSION_DENIED', 'Access denied to this trip');
    }
    return trip;
  }

  async function requireTripAdminAccess(tripId: string, uid: string): Promise<TripSummary> {
    const trip = await requireTripMemberAccess(tripId, uid);
    if (!trip.adminUids.includes(uid)) {
      throw new SyncEngineError('PERMISSION_DENIED', 'Trip administrator permission required');
    }
    return trip;
  }

  return {
    mode: 'local',
    get isApprovalGateActive(): boolean {
      return readLocalApprovalGateConfig(options).enabled;
    },

    getCurrentUid(): string {
      return resolveUid();
    },

    subscribeAuthUid(listener: (uid: string | null) => void): () => void {
      listener(resolveUid());
      return () => undefined;
    },

    async getFeatureFlags(): Promise<FeatureFlagsFetchResult> {
      return {
        config: readLocalFeatureFlagsConfig(),
        fromCache: false,
      };
    },

    async setFeatureFlags(input): Promise<RemoteFeatureFlagsConfig> {
      const uid = resolveUid();
      const gate = readLocalApprovalGateConfig(options);
      if (gate.enabled && !gate.platformAdminUids.includes(uid)) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'Only a Platform Admin can update feature flags.',
        );
      }
      const allFlagsBoolean =
        Boolean(input.flags) &&
        FEATURE_FLAG_NAMES.every((name) => typeof input.flags[name] === 'boolean');
      if (
        !Number.isSafeInteger(input.expectedRevision) ||
        input.expectedRevision < 0 ||
        typeof input.allowUrlOverrides !== 'boolean' ||
        !allFlagsBoolean
      ) {
        throw new SyncEngineError('VALIDATION_ERROR', 'Invalid feature flags payload.');
      }
      const current = readLocalFeatureFlagsConfig();
      if (current.revision !== input.expectedRevision) {
        throw new SyncEngineError('FLAGS_REVISION_CONFLICT', 'feature_flags_revision_conflict');
      }
      const nowIso = new Date(resolveNowMs()).toISOString();
      const nextFlags = {} as FeatureFlagValues;
      for (const name of FEATURE_FLAG_NAMES) {
        nextFlags[name] = input.flags[name] === true;
      }
      return writeLocalFeatureFlagsConfig({
        revision: current.revision + 1,
        updatedAtIso: nowIso,
        allowUrlOverrides: input.allowUrlOverrides,
        flags: nextFlags,
      });
    },

    async getAccountStatus(): Promise<SyncAccountStatus> {
      const uid = resolveUid();
      const profile = await store.getUserProfile(uid);
      const displayName = profile?.displayName || readStoredDisplayName();
      const gate = readLocalApprovalGateConfig(options);
      if (!gate.enabled) {
        return {
          uid,
          isAnonymous: true,
          linkedProvider: null,
          displayName,
          email: null,
          emailVerified: false,
          isPlatformAdmin: true,
        };
      }

      const authSim = readLocalAuthSimState(uid);
      const isPlatformAdmin = gate.platformAdminUids.includes(uid);
      return {
        uid,
        isAnonymous: !authSim,
        linkedProvider: authSim ? 'email' : null,
        displayName,
        email: authSim ? authSim.email : null,
        emailVerified: Boolean(authSim?.emailVerified),
        isPlatformAdmin,
      };
    },

    async getDisplayName(): Promise<string> {
      const uid = resolveUid();
      const profile = await store.getUserProfile(uid);
      return profile?.displayName || readStoredDisplayName();
    },

    async setDisplayName(
      displayName: string,
      setOptions?: { onlyIfBlank?: boolean },
    ): Promise<void> {
      const uid = resolveUid();
      const trimmed = displayName.trim().slice(0, 40);
      const nowIso = resolveNowIso();
      const storedProfile = await store.getUserProfile(uid);
      if (setOptions?.onlyIfBlank && storedProfile?.displayName.trim()) {
        return;
      }
      if (!options.uidOverride && !options.getUid) {
        writeStoredDisplayName(trimmed);
      }
      const existing = storedProfile ?? buildDefaultUserProfile(uid, trimmed, nowIso);
      await store.putUserProfile({
        ...existing,
        displayName: trimmed,
        updatedAtIso: nowIso,
      });
    },

    async syncUserLocale(locale: Locale): Promise<void> {
      if (locale !== 'sk' && locale !== 'cs' && locale !== 'en') {
        throw new SyncEngineError('VALIDATION_ERROR', 'Unsupported locale');
      }
      const uid = resolveUid();
      const nowIso = resolveNowIso();
      const existing =
        (await store.getUserProfile(uid)) ??
        buildDefaultUserProfile(uid, readStoredDisplayName(), nowIso);
      if (existing.locale === locale) {
        return;
      }
      await store.putUserProfile({
        ...existing,
        locale,
        updatedAtIso: nowIso,
      });
    },

    async linkEmailAccount(
      email: string,
      password: string,
      linkOptions?: LinkEmailAccountOptions,
    ): Promise<SyncAccountStatus> {
      const gate = readLocalApprovalGateConfig(options);
      if (!gate.enabled) {
        throw new SyncEngineError(
          'AUTH_ERROR',
          'Cloud account linking requires Firebase configuration (VITE_FIREBASE_API_KEY & VITE_FIREBASE_PROJECT_ID).',
        );
      }
      const trimmedEmail = email.trim();
      if (!trimmedEmail || !trimmedEmail.includes('@')) {
        throw new SyncEngineError('VALIDATION_ERROR', 'Email address is required.');
      }
      if (password.length < 14 || password.length > 4096) {
        throw new SyncEngineError(
          'VALIDATION_ERROR',
          'Password must be between 14 and 4096 characters.',
        );
      }
      const uid = resolveUid();
      const emailKey = trimmedEmail.toLowerCase();
      const existingCloud = memorySimCloudAccountsByEmail.get(emailKey);
      if (existingCloud && existingCloud.uid !== uid) {
        if (linkOptions?.strictCreateOnly) {
          throw new SyncEngineError('EMAIL_ALREADY_IN_USE', 'Email address is already in use.');
        }
        if (existingCloud.password !== password) {
          throw new SyncEngineError('INVALID_CREDENTIALS', 'Incorrect email or password.');
        }
        if (!options.uidOverride && !options.getUid) {
          try {
            globalThis.localStorage?.setItem(LOCAL_DEVICE_UID_KEY, existingCloud.uid);
          } catch {
            // Ignore storage access errors
          }
          fallbackDeviceUid = existingCloud.uid;
        }
        options.onSimulatedUidSwitch?.(existingCloud.uid);
        writeLocalAuthSimState(existingCloud.uid, {
          email: existingCloud.email,
          emailVerified: existingCloud.emailVerified,
          emailClicked: existingCloud.emailClicked,
          verificationSentCount: 1,
        });
        return this.getAccountStatus();
      }

      const profile = await store.getUserProfile(uid);
      const displayName = profile?.displayName || readStoredDisplayName();
      memorySimCloudAccountsByEmail.set(emailKey, {
        uid,
        email: trimmedEmail,
        password,
        emailVerified: false,
        emailClicked: false,
        displayName,
      });
      writeLocalAuthSimState(uid, {
        email: trimmedEmail,
        emailVerified: false,
        emailClicked: false,
        verificationSentCount: 1,
      });
      return this.getAccountStatus();
    },

    async captureAnonymousIdTokenForTransfer(): Promise<string | null> {
      const gate = readLocalApprovalGateConfig(options);
      if (!gate.enabled) {
        return null;
      }
      const uid = resolveUid();
      const authSim = readLocalAuthSimState(uid);
      if (authSim) {
        return null;
      }
      return `${SIM_ANON_ID_TOKEN_PREFIX}${uid}`;
    },

    async signInEmailAccount(email: string, password: string): Promise<SyncAccountStatus> {
      const gate = readLocalApprovalGateConfig(options);
      if (!gate.enabled) {
        throw new SyncEngineError(
          'AUTH_ERROR',
          'Cloud account sign-in requires Firebase configuration (VITE_FIREBASE_API_KEY & VITE_FIREBASE_PROJECT_ID).',
        );
      }
      const trimmedEmail = email.trim();
      if (!trimmedEmail || !trimmedEmail.includes('@')) {
        throw new SyncEngineError('VALIDATION_ERROR', 'Email address is required.');
      }
      if (!password || password.length > 4096) {
        throw new SyncEngineError('VALIDATION_ERROR', 'Password is required.');
      }
      const currentUid = resolveUid();
      const currentAuth = readLocalAuthSimState(currentUid);
      if (currentAuth) {
        throw new SyncEngineError(
          'AUTH_ERROR',
          'Sign out before signing in with a different account.',
        );
      }
      const existingCloud = memorySimCloudAccountsByEmail.get(trimmedEmail.toLowerCase());
      if (!existingCloud || existingCloud.password !== password) {
        throw new SyncEngineError('INVALID_CREDENTIALS', 'Incorrect email or password.');
      }
      if (!options.uidOverride && !options.getUid) {
        try {
          globalThis.localStorage?.setItem(LOCAL_DEVICE_UID_KEY, existingCloud.uid);
        } catch {
          // Ignore storage access errors
        }
        fallbackDeviceUid = existingCloud.uid;
        if (existingCloud.displayName) {
          writeStoredDisplayName(existingCloud.displayName);
        }
      }
      options.onSimulatedUidSwitch?.(existingCloud.uid);
      const existingProfile = await store.getUserProfile(existingCloud.uid);
      if (!existingProfile && existingCloud.displayName) {
        await store.putUserProfile(
          buildDefaultUserProfile(existingCloud.uid, existingCloud.displayName, resolveNowIso()),
        );
      }
      writeLocalAuthSimState(existingCloud.uid, {
        email: existingCloud.email,
        emailVerified: existingCloud.emailVerified,
        emailClicked: existingCloud.emailClicked,
        verificationSentCount: 1,
      });
      return this.getAccountStatus();
    },

    async transferAnonymousSessionClaims(
      prevIdToken: string,
      tripIds: string[],
    ): Promise<string[]> {
      if (!prevIdToken.startsWith(SIM_ANON_ID_TOKEN_PREFIX)) {
        throw new SyncEngineError('VALIDATION_ERROR', 'Invalid prevIdToken.');
      }
      const prevUid = prevIdToken.slice(SIM_ANON_ID_TOKEN_PREFIX.length);
      const targetUid = resolveUid();
      if (!prevUid || prevUid === targetUid) {
        throw new SyncEngineError('VALIDATION_ERROR', 'prevIdToken matches current caller.');
      }
      const nowIso = resolveNowIso();
      const candidateIds = Array.from(new Set(tripIds.filter(Boolean))).slice(0, 25);
      const transferred: string[] = [];

      for (const tripId of candidateIds) {
        const trip = await store.getTrip(tripId);
        if (!trip || !trip.allowedUids.includes(prevUid)) {
          continue;
        }
        const members = await store.getMembers(tripId);
        const callerAlreadyClaims = members.some(
          (m) => !m.isArchived && m.claimedByUids.includes(targetUid) && !m.claimedByUids.includes(prevUid),
        );
        for (const member of members) {
          if (!member.claimedByUids.includes(prevUid)) continue;
          const nextClaimed = callerAlreadyClaims
            ? member.claimedByUids.filter((u) => u !== prevUid)
            : Array.from(new Set(member.claimedByUids.map((u) => (u === prevUid ? targetUid : u))));
          const nextOwner =
            member.accountOwnerUid === prevUid ? targetUid : member.accountOwnerUid;
          const nextMode: MemberProtectionMode =
            nextClaimed.length === 0
              ? 'open'
              : isAccountProtected(member.protectionMode) &&
                  nextOwner &&
                  nextClaimed.includes(nextOwner)
                ? member.protectionMode === 'account' && nextClaimed.length > 1
                  ? 'open'
                  : member.protectionMode
                : member.isLocked
                  ? 'pin'
                  : 'open';
          await store.putMember(
            tripId,
            applyProtection(
              member,
              nextMode,
              isAccountProtected(nextMode) ? nextOwner : null,
              nextClaimed,
            ),
          );
        }
        const nextAllowed = Array.from(
          new Set(trip.allowedUids.map((u) => (u === prevUid ? targetUid : u))),
        );
        const nextAdmins = Array.from(
          new Set(trip.adminUids.map((u) => (u === prevUid ? targetUid : u))),
        );
        await store.putTrip({
          ...trip,
          allowedUids: nextAllowed,
          adminUids: nextAdmins,
          updatedAtIso: nowIso,
        });
        transferred.push(tripId);
      }

      if (transferred.length > 0) {
        const targetProfile =
          (await store.getUserProfile(targetUid)) ??
          buildDefaultUserProfile(targetUid, readStoredDisplayName(), nowIso);
        await store.putUserProfile({
          ...targetProfile,
          joinedTripIds: sanitizeJoinedTripIds([...targetProfile.joinedTripIds, ...transferred]),
          updatedAtIso: nowIso,
        });
      }
      return transferred;
    },

    clearLocalGuestArtifactsOnDiscard(): void {
      // Local mode stores trip secrets inside IndexedDB per tripId; nothing extra to clear in localStorage.
    },

    async sendEmailVerificationLink(): Promise<void> {
      const gate = readLocalApprovalGateConfig(options);
      if (!gate.enabled) {
        return;
      }
      const uid = resolveUid();
      const current = readLocalAuthSimState(uid);
      if (!current) {
        throw new SyncEngineError(
          'EMAIL_LINK_REQUIRED',
          'Link an email and password account before sending a verification email.',
        );
      }
      writeLocalAuthSimState(uid, {
        ...current,
        verificationSentCount: (current.verificationSentCount ?? 1) + 1,
      });
    },

    async refreshAccountVerification(): Promise<SyncAccountStatus> {
      const gate = readLocalApprovalGateConfig(options);
      if (gate.enabled) {
        const uid = resolveUid();
        const current = readLocalAuthSimState(uid);
        if (current && current.emailClicked && !current.emailVerified) {
          writeLocalAuthSimState(uid, {
            ...current,
            emailVerified: true,
          });
          const cloudEntry = memorySimCloudAccountsByEmail.get(current.email.toLowerCase());
          if (cloudEntry && cloudEntry.uid === uid) {
            memorySimCloudAccountsByEmail.set(current.email.toLowerCase(), {
              ...cloudEntry,
              emailClicked: true,
              emailVerified: true,
            });
          }
        }
      }
      return this.getAccountStatus();
    },

    async checkEmailVerifiedFast(): Promise<boolean> {
      const gate = readLocalApprovalGateConfig(options);
      if (!gate.enabled) {
        return true;
      }
      const uid = resolveUid();
      const current = readLocalAuthSimState(uid);
      if (!current) {
        return false;
      }
      if (current.emailClicked && !current.emailVerified) {
        writeLocalAuthSimState(uid, {
          ...current,
          emailVerified: true,
        });
        const cloudEntry = memorySimCloudAccountsByEmail.get(current.email.toLowerCase());
        if (cloudEntry && cloudEntry.uid === uid) {
          memorySimCloudAccountsByEmail.set(current.email.toLowerCase(), {
            ...cloudEntry,
            emailClicked: true,
            emailVerified: true,
          });
        }
        return true;
      }
      return Boolean(current.emailVerified);
    },

    async sendPasswordReset(): Promise<void> {
      throw new SyncEngineError(
        'AUTH_ERROR',
        'Password reset requires Firebase configuration (VITE_FIREBASE_API_KEY & VITE_FIREBASE_PROJECT_ID).',
      );
    },

    async listJoinedTrips(_listOptions?: {
      bypassLedgerCache?: boolean;
    }): Promise<JoinedTripOverview[]> {
      const uid = resolveUid();
      const allTrips = await store.getAllTrips();
      const joined = allTrips
        .filter((t) => t.allowedUids.includes(uid))
        .sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));

      const results: JoinedTripOverview[] = [];
      for (const trip of joined) {
        const rawMembers = await store.getMembers(trip.id);
        const sortedAllMembers = rawMembers
          .slice()
          .sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso));
        const activeMembers = sortedAllMembers.filter((m) => !m.isArchived);
        const expenses = await store.getExpenses(trip.id);
        const myMember = activeMembers.find((m) => m.claimedByUids.includes(uid)) ?? null;
        results.push({
          trip,
          members: activeMembers,
          allMembers: sortedAllMembers,
          expenses,
          myMemberId: myMember?.id ?? null,
          isAdmin: trip.adminUids.includes(uid),
        });
      }
      return results;
    },

    async probeTripVersion(tripId: string): Promise<TripVersionProbeResult> {
      const uid = resolveUid();
      if (!uid) {
        throw new SyncEngineError('AUTH_ERROR', 'No authenticated user for trip version probe');
      }
      const trip = await store.getTrip(tripId);
      if (!trip) {
        return { exists: false, updatedAtIso: null, fromCache: false };
      }
      if (!trip.allowedUids.includes(uid)) {
        throw new SyncEngineError('PERMISSION_DENIED', 'Not authorized to access this trip');
      }
      return {
        exists: true,
        updatedAtIso:
          typeof trip.updatedAtIso === 'string' && trip.updatedAtIso.length > 0
            ? trip.updatedAtIso
            : null,
        fromCache: false,
      };
    },

    async getTripWorkspace(
      tripId: string,
      options?: GetTripWorkspaceOptions,
    ): Promise<TripWorkspace> {
      const uid = resolveUid();
      const trip = await requireTripMemberAccess(tripId, uid);
      const includeActivity = options?.includeActivity !== false;
      const [allMembers, subgroups, paymentProfiles, expenses, activity, secrets] =
        await Promise.all([
          store.getMembers(tripId),
          store.getSubgroups(tripId),
          store.getPaymentProfiles(tripId),
          store.getExpenses(tripId),
          includeActivity ? store.getActivity(tripId) : Promise.resolve<ActivityLogEntry[]>([]),
          store.getSecrets(tripId),
        ]);

      const sortedAllMembers = allMembers
        .slice()
        .sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso));
      const activeMembers = sortedAllMembers.filter((m) => !m.isArchived);
      const sortedSubgroups = subgroups
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name));
      const sortedActivity = activity
        .slice()
        .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));

      const myMember = activeMembers.find((m) => m.claimedByUids.includes(uid)) ?? null;
      const inviteSecret = secrets?.inviteSecretPlainLocal;
      const inviteUrl = inviteSecret ? buildInviteUrl(tripId, inviteSecret) : undefined;

      return {
        trip,
        members: activeMembers,
        allMembers: sortedAllMembers,
        subgroups: sortedSubgroups,
        paymentProfiles,
        expenses,
        activity: sortedActivity,
        activityLoaded: includeActivity,
        myMemberId: myMember?.id ?? null,
        isAdmin: trip.adminUids.includes(uid),
        ...(inviteSecret ? { inviteSecret } : {}),
        ...(inviteUrl ? { inviteUrl } : {}),
      };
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

    async submitTripCreation(input: CreateTripInput): Promise<SubmitTripCreationOutcome> {
      const uid = resolveUid();
      const trimmedName = stripControlAndBidiChars(input.name);
      if (trimmedName.length < 1 || trimmedName.length > 80) {
        throw new SyncEngineError('INVALID_INPUT', 'Trip name must be 1 to 80 characters');
      }
      if (!isSupportedCurrency(input.baseCurrency)) {
        throw new SyncEngineError('INVALID_INPUT', 'Unsupported base currency');
      }

      const provisionForOwner = async (
        ownerUid: string,
        tripNameToCreate: string,
        baseCurrencyToCreate: CreateTripInput['baseCurrency'],
        creatorNicknameRaw: string | undefined,
        initialNamesRaw: string[] | undefined,
        cachePlainInviteSecretLocally: boolean,
      ): Promise<CreateTripResult> => {
        const nowMs = resolveNowMs();
        const nowIso = new Date(nowMs).toISOString();
        const tripId = generateRandomId('trip');
        const inviteSecret = generateInviteSecret();
        const inviteSecretHash = await sha256Hex(inviteSecret);

        const trip: TripSummary = {
          id: tripId,
          name: tripNameToCreate,
          baseCurrency: baseCurrencyToCreate,
          adminUids: [ownerUid],
          allowedUids: [ownerUid],
          isSettled: false,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
        };

        const cleanedInitial = (initialNamesRaw ?? [])
          .map((n) => n.trim().slice(0, 40))
          .filter((n) => n.length > 0);
        const explicitCreator = creatorNicknameRaw?.trim().slice(0, 40) || '';
        const ownerExistingProfile = await store.getUserProfile(ownerUid);

        interface PlannedMember {
          nickname: string;
          claimForCreator: boolean;
        }
        const planned: PlannedMember[] = [];
        const seenLower = new Set<string>();

        if (explicitCreator) {
          planned.push({ nickname: explicitCreator, claimForCreator: true });
          seenLower.add(explicitCreator.toLowerCase());
          for (const name of cleanedInitial) {
            if (!seenLower.has(name.toLowerCase())) {
              seenLower.add(name.toLowerCase());
              planned.push({ nickname: name, claimForCreator: false });
            }
          }
        } else if (cleanedInitial.length > 0) {
          cleanedInitial.forEach((name, idx) => {
            if (!seenLower.has(name.toLowerCase())) {
              seenLower.add(name.toLowerCase());
              planned.push({ nickname: name, claimForCreator: idx === 0 });
            }
          });
        } else {
          const savedName =
            ownerExistingProfile?.displayName ||
            (ownerUid === uid ? readStoredDisplayName() : '') ||
            'Creator';
          planned.push({ nickname: savedName.slice(0, 40), claimForCreator: true });
        }

        let myMemberId = '';
        for (let i = 0; i < planned.length; i++) {
          const item = planned[i]!;
          const memberId = generateRandomId('m');
          const createdAtIso = new Date(nowMs + i).toISOString();
          const member: TripMember = applyProtection(
            {
              id: memberId,
              nickname: item.nickname,
              claimedByUids: item.claimForCreator ? [ownerUid] : [],
              isLocked: false,
              isArchived: false,
              createdAtIso,
            },
            item.claimForCreator ? 'account' : 'open',
            item.claimForCreator ? ownerUid : null,
            item.claimForCreator ? [ownerUid] : [],
          );
          if (item.claimForCreator) {
            myMemberId = memberId;
          }
          await store.putMember(tripId, member);
        }

        await store.putTrip(trip);
        await store.putSecrets({
          tripId,
          inviteSecretHash,
          ...(cachePlainInviteSecretLocally ? { inviteSecretPlainLocal: inviteSecret } : {}),
          pins: {},
        });

        if (
          ownerUid === uid &&
          explicitCreator &&
          !options.uidOverride &&
          !options.getUid &&
          !readStoredDisplayName()
        ) {
          writeStoredDisplayName(explicitCreator);
        }

        const baseProfile =
          ownerExistingProfile ??
          buildDefaultUserProfile(
            ownerUid,
            explicitCreator || (ownerUid === uid ? readStoredDisplayName() : ''),
            nowIso,
          );
        const nextJoined = sanitizeJoinedTripIds([tripId, ...baseProfile.joinedTripIds]);
        await store.putUserProfile({
          ...baseProfile,
          ...(explicitCreator && !baseProfile.displayName ? { displayName: explicitCreator } : {}),
          joinedTripIds: nextJoined,
          updatedAtIso: nowIso,
        });

        if (myMemberId) {
          const existingMemberPayment = await store.getPaymentProfile(tripId, myMemberId);
          if (!existingMemberPayment) {
            const ownerSavedTemplate =
              baseProfile.savedPayments && Object.keys(baseProfile.savedPayments).length > 0
                ? sanitizeStoredSavedPayments(baseProfile.savedPayments)
                : readLocalSavedPaymentsCache(ownerUid) ?? {};
            const autoProfile = buildOwnerPaymentProfileFromTemplate(
              myMemberId,
              ownerSavedTemplate,
              nowIso,
            );
            if (autoProfile) {
              await store.putPaymentProfile(tripId, autoProfile);
            }
          }
        }

        const inviteUrl = buildInviteUrl(tripId, inviteSecret);
        return {
          trip,
          myMemberId,
          inviteSecret,
          inviteUrl,
        };
      };

      const gate = readLocalApprovalGateConfig(options);
      const isPlatformAdmin = !gate.enabled || gate.platformAdminUids.includes(uid);

      if (isPlatformAdmin) {
        const result = await provisionForOwner(
          uid,
          trimmedName,
          input.baseCurrency,
          input.creatorNickname,
          input.initialMemberNames,
          true,
        );
        return { kind: 'created', result };
      }

      const authSim = readLocalAuthSimState(uid);
      if (!authSim) {
        throw new SyncEngineError(
          'EMAIL_LINK_REQUIRED',
          'Link your account with email and password before requesting a new trip.',
        );
      }
      if (!authSim.emailVerified) {
        throw new SyncEngineError(
          'EMAIL_NOT_VERIFIED',
          'Verify your email address via the confirmation link before requesting a new trip.',
        );
      }

      const allTrips = await store.getAllTrips();
      const contextTrip = allTrips.find((t) => t.allowedUids.includes(uid)) ?? null;
      if (!contextTrip) {
        throw new SyncEngineError(
          'INVITE_MEMBERSHIP_REQUIRED',
          'Only verified members of an existing trip can request creating a new trip.',
        );
      }

      const existingRequests = readLocalTripRequests();
      const myOpenPendingCount = existingRequests.filter(
        (r) => r.requesterUid === uid && r.status === 'pending',
      ).length;
      if (myOpenPendingCount >= 2) {
        throw new SyncEngineError(
          'TOO_MANY_PENDING_REQUESTS',
          'You already have 2 pending trip creation requests.',
        );
      }

      const cleanedInitial = (input.initialMemberNames ?? [])
        .map((n) => n.trim().slice(0, 40))
        .filter((n) => n.length > 0);
      const userProfile = await store.getUserProfile(uid);
      const explicitCreator = input.creatorNickname?.trim().slice(0, 40) || '';
      const resolvedCreatorNickname =
        explicitCreator ||
        cleanedInitial[0] ||
        (userProfile?.displayName || readStoredDisplayName() || 'Creator').slice(0, 40);
      const seenLower = new Set([resolvedCreatorNickname.toLowerCase()]);
      const extraMemberNames: string[] = [];
      const candidateExtras = explicitCreator ? cleanedInitial : cleanedInitial.slice(1);
      for (const name of candidateExtras) {
        if (!seenLower.has(name.toLowerCase())) {
          seenLower.add(name.toLowerCase());
          extraMemberNames.push(name);
        }
      }

      const nowIso = resolveNowIso();
      const requestRecord: TripCreationRequest = {
        id: generateRandomId('treq'),
        requesterUid: uid,
        requesterDisplayName: (
          userProfile?.displayName?.trim() ||
          resolvedCreatorNickname
        ).slice(0, 60),
        contextTripId: contextTrip.id,
        contextTripName: contextTrip.name,
        tripName: trimmedName,
        baseCurrency: input.baseCurrency,
        creatorNickname: resolvedCreatorNickname,
        initialMemberNames: extraMemberNames.slice(0, 49),
        status: 'pending',
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };

      writeLocalTripRequests([...existingRequests, requestRecord]);
      return { kind: 'pending', request: requestRecord };
    },

    async listMyTripRequests(): Promise<TripCreationRequest[]> {
      const gate = readLocalApprovalGateConfig(options);
      if (!gate.enabled) {
        return [];
      }
      const uid = resolveUid();
      return readLocalTripRequests()
        .filter(
          (r) => r.requesterUid === uid && (r.status === 'pending' || r.status === 'rejected'),
        )
        .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
    },

    async cancelTripRequest(requestId: string): Promise<void> {
      const uid = resolveUid();
      const all = readLocalTripRequests();
      const target = all.find((r) => r.id === requestId);
      if (!target) {
        throw new SyncEngineError('NOT_FOUND', 'Trip request not found.');
      }
      if (target.requesterUid !== uid) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'You can only cancel or dismiss your own trip request.',
        );
      }
      if (target.status === 'approved') {
        throw new SyncEngineError(
          'VALIDATION_ERROR',
          'Approved trip requests cannot be cancelled.',
        );
      }
      writeLocalTripRequests(all.filter((r) => r.id !== requestId));
    },

    async listAdminTripRequests(): Promise<AdminTripRequestsListResult> {
      const uid = resolveUid();
      const gate = readLocalApprovalGateConfig(options);
      if (!gate.enabled) {
        return { isPlatformAdmin: true, requests: [] };
      }
      if (!gate.platformAdminUids.includes(uid)) {
        return { isPlatformAdmin: false, requests: [] };
      }
      const pending = readLocalTripRequests()
        .filter((r) => r.status === 'pending')
        .sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso));
      const enriched: AdminTripCreationRequest[] = pending.map((req) => {
        const authSim = readLocalAuthSimState(req.requesterUid);
        return {
          ...req,
          requesterEmail: authSim?.email ?? null,
          requesterEmailVerified: Boolean(authSim?.emailVerified),
        };
      });
      return { isPlatformAdmin: true, requests: enriched };
    },

    async reviewTripRequest(
      requestId: string,
      decision: 'approve' | 'reject',
    ): Promise<TripCreationRequest> {
      const uid = resolveUid();
      const gate = readLocalApprovalGateConfig(options);
      if (gate.enabled && !gate.platformAdminUids.includes(uid)) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'Only a Platform Admin can review trip creation requests.',
        );
      }
      const all = readLocalTripRequests();
      const idx = all.findIndex((r) => r.id === requestId);
      if (idx === -1) {
        throw new SyncEngineError('NOT_FOUND', 'Trip creation request not found.');
      }
      const existing = all[idx]!;
      if (existing.status !== 'pending') {
        throw new SyncEngineError(
          'VALIDATION_ERROR',
          'Trip creation request has already been reviewed.',
        );
      }

      const nowMs = resolveNowMs();
      const nowIso = new Date(nowMs).toISOString();

      if (decision === 'reject') {
        const rejected: TripCreationRequest = {
          ...existing,
          status: 'rejected',
          updatedAtIso: nowIso,
          reviewedAtIso: nowIso,
          reviewedByUid: uid,
        };
        const next = [...all];
        next[idx] = rejected;
        writeLocalTripRequests(next);
        return rejected;
      }

      // Provision approved trip for `existing.requesterUid` (without local plaintext secret cache
      // when approved by another admin UID, mirroring cloud approval behavior!)
      const tripId = generateRandomId('trip');
      const inviteSecret = generateInviteSecret();
      const inviteSecretHash = await sha256Hex(inviteSecret);
      const trip: TripSummary = {
        id: tripId,
        name: existing.tripName,
        baseCurrency: existing.baseCurrency,
        adminUids: [existing.requesterUid],
        allowedUids: [existing.requesterUid],
        isSettled: false,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };

      const myMemberId = generateRandomId('m');
      await store.putMember(
        tripId,
        applyProtection(
          {
            id: myMemberId,
            nickname: existing.creatorNickname,
            claimedByUids: [existing.requesterUid],
            isLocked: false,
            isArchived: false,
            createdAtIso: nowIso,
          },
          'account',
          existing.requesterUid,
          [existing.requesterUid],
        ),
      );

      for (let i = 0; i < existing.initialMemberNames.length; i += 1) {
        const extraName = existing.initialMemberNames[i]!;
        await store.putMember(
          tripId,
          applyProtection(
            {
              id: generateRandomId('m'),
              nickname: extraName,
              claimedByUids: [],
              isLocked: false,
              isArchived: false,
              createdAtIso: new Date(nowMs + i + 1).toISOString(),
            },
            'open',
            null,
            [],
          ),
        );
      }

      await store.putTrip(trip);
      await store.putSecrets({
        tripId,
        inviteSecretHash,
        ...(existing.requesterUid === uid ? { inviteSecretPlainLocal: inviteSecret } : {}),
        pins: {},
      });

      const requesterProfile =
        (await store.getUserProfile(existing.requesterUid)) ??
        buildDefaultUserProfile(existing.requesterUid, existing.creatorNickname, nowIso);
      const nextJoined = sanitizeJoinedTripIds([tripId, ...requesterProfile.joinedTripIds]);
      await store.putUserProfile({
        ...requesterProfile,
        ...(existing.creatorNickname && !requesterProfile.displayName
          ? { displayName: existing.creatorNickname }
          : {}),
        joinedTripIds: nextJoined,
        updatedAtIso: nowIso,
      });

      const requesterSavedPayments =
        requesterProfile.savedPayments && Object.keys(requesterProfile.savedPayments).length > 0
          ? sanitizeStoredSavedPayments(requesterProfile.savedPayments)
          : readLocalSavedPaymentsCache(existing.requesterUid) ?? {};
      const autoProfile = buildOwnerPaymentProfileFromTemplate(
        myMemberId,
        requesterSavedPayments,
        nowIso,
      );
      if (autoProfile) {
        await store.putPaymentProfile(tripId, autoProfile);
      }

      const approved: TripCreationRequest = {
        ...existing,
        status: 'approved',
        approvedTripId: tripId,
        updatedAtIso: nowIso,
        reviewedAtIso: nowIso,
        reviewedByUid: uid,
      };
      const next = [...all];
      next[idx] = approved;
      writeLocalTripRequests(next);
      return approved;
    },

    async previewInvite(tripId: string, inviteSecret: string): Promise<PreviewInviteResult> {
      const uid = resolveUid();
      const trimmedSecret = inviteSecret.trim();
      if (!tripId || !trimmedSecret) {
        throw new SyncEngineError('INVALID_INVITE', 'Invalid or expired invite link');
      }

      const [trip, secrets] = await Promise.all([
        store.getTrip(tripId),
        store.getSecrets(tripId),
      ]);
      const candidateHash = await sha256Hex(trimmedSecret);

      if (!trip || !secrets || !constantTimeEqualHex(candidateHash, secrets.inviteSecretHash)) {
        throw new SyncEngineError('INVALID_INVITE', 'Invalid or expired invite link');
      }

      const members = (await store.getMembers(tripId))
        .filter((m) => !m.isArchived)
        .sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso));

      // Zero expenses, zero IBANs, zero raw UIDs exposed in previewInvite
      return {
        tripId: trip.id,
        tripName: trip.name,
        baseCurrency: trip.baseCurrency,
        isSettled: trip.isSettled,
        members: members.map((m) => ({
          id: m.id,
          nickname: m.nickname,
          isClaimed: m.claimedByUids.length > 0,
          isLocked: m.isLocked,
          isClaimedByMe: m.claimedByUids.includes(uid),
          protectionMode: m.protectionMode,
          isInUse: m.claimedByUids.length > 0,
        })),
      };
    },

    async joinTrip(input: JoinTripInput): Promise<JoinTripResult> {
      const uid = resolveUid();
      const trimmedSecret = input.inviteSecret.trim();
      if (!input.tripId || !trimmedSecret) {
        throw new SyncEngineError('INVALID_INVITE', 'Invalid or expired invite link');
      }

      const [trip, secrets] = await Promise.all([
        store.getTrip(input.tripId),
        store.getSecrets(input.tripId),
      ]);
      const candidateHash = await sha256Hex(trimmedSecret);

      if (!trip || !secrets || !constantTimeEqualHex(candidateHash, secrets.inviteSecretHash)) {
        throw new SyncEngineError('INVALID_INVITE', 'Invalid or expired invite link');
      }

      if (
        !trip.allowedUids.includes(uid) &&
        trip.allowedUids.length >= MAX_ALLOWED_UIDS_PER_TRIP
      ) {
        throw new SyncEngineError(
          'MAX_TRIP_MEMBERS_REACHED',
          'Trip has reached the maximum of 50 connected user accounts',
        );
      }

      const nowIso = resolveNowIso();
      const allMembers = await store.getMembers(input.tripId);
      const otherClaimedActive = allMembers.find(
        (m) =>
          !m.isArchived &&
          m.claimedByUids.includes(uid) &&
          (!input.memberId || m.id !== input.memberId),
      );
      if (otherClaimedActive) {
        throw new SyncEngineError(
          'VALIDATION_ERROR',
          'You have already claimed a member profile in this trip',
        );
      }
      let targetMember: TripMember;

      if (input.memberId) {
        const existing = allMembers.find((m) => m.id === input.memberId && !m.isArchived);
        if (!existing) {
          throw new SyncEngineError('NOT_FOUND', 'Selected member was not found in this trip');
        }

        if (!existing.claimedByUids.includes(uid)) {
          if (existing.claimedByUids.length > 0 && !existing.isLocked) {
            throw new SyncEngineError(
              'MEMBER_ALREADY_CLAIMED',
              'Member profile is already claimed. Enable a 4-digit PIN lock or link an account to connect another device.',
            );
          }
          if (existing.claimedByUids.length >= MAX_CLAIMED_UIDS_PER_MEMBER) {
            throw new SyncEngineError(
              'MAX_DEVICES_REACHED',
              'Member profile already has the maximum of 5 linked devices',
            );
          }

          if (existing.isLocked) {
            await verifyPinWithLockout(secrets, existing.id, input.pin);
          }

          const wasUnclaimed = existing.claimedByUids.length === 0;
          const existingPaymentProfile = wasUnclaimed
            ? await store.getPaymentProfile(input.tripId, existing.id)
            : null;

          targetMember = applyProtection(
            existing,
            existing.protectionMode,
            existing.accountOwnerUid,
            [...existing.claimedByUids, uid],
          );
          await store.putMember(input.tripId, targetMember);

          if (wasUnclaimed && existingPaymentProfile && !existingPaymentProfile.configuredByOwner) {
            await store.deletePaymentProfile(input.tripId, existing.id);
          }
        } else {
          targetMember = existing;
        }
      } else {
        const trimmedNick = input.newNickname?.trim() ?? '';
        if (trimmedNick.length < 1 || trimmedNick.length > 40) {
          throw new SyncEngineError('INVALID_INPUT', 'Nickname must be 1 to 40 characters');
        }
        targetMember = applyProtection(
          {
            id: generateRandomId('m'),
            nickname: trimmedNick,
            claimedByUids: [uid],
            isLocked: false,
            isArchived: false,
            createdAtIso: nowIso,
          },
          'open',
          null,
          [uid],
        );
        await store.putMember(input.tripId, targetMember);
      }

      const updatedAllowedUids = trip.allowedUids.includes(uid)
        ? trip.allowedUids
        : [...trip.allowedUids, uid];
      await store.putTrip({
        ...trip,
        allowedUids: updatedAllowedUids,
        updatedAtIso: nowIso,
      });

      if (!secrets.inviteSecretPlainLocal) {
        await store.putSecrets({
          ...secrets,
          inviteSecretPlainLocal: trimmedSecret,
        });
      }

      const existingProfile =
        (await store.getUserProfile(uid)) ??
        buildDefaultUserProfile(uid, targetMember.nickname, nowIso);
      if (
        !existingProfile.displayName &&
        !options.uidOverride &&
        !options.getUid &&
        !readStoredDisplayName()
      ) {
        writeStoredDisplayName(targetMember.nickname);
      }
      const nextJoined = sanitizeJoinedTripIds([trip.id, ...existingProfile.joinedTripIds]);
      await store.putUserProfile({
        ...existingProfile,
        ...(existingProfile.displayName ? {} : { displayName: targetMember.nickname }),
        joinedTripIds: nextJoined,
        updatedAtIso: nowIso,
      });

      if (targetMember.claimedByUids.includes(uid)) {
        const existingMemberPayment = await store.getPaymentProfile(trip.id, targetMember.id);
        if (!existingMemberPayment) {
          const savedTemplate = await this.getSavedPaymentTemplate();
          const autoProfile = buildOwnerPaymentProfileFromTemplate(
            targetMember.id,
            savedTemplate,
            nowIso,
          );
          if (autoProfile) {
            await store.putPaymentProfile(trip.id, autoProfile);
          }
        }
      }

      return {
        tripId: trip.id,
        memberId: targetMember.id,
        tripName: trip.name,
      };
    },

    async renameMember(
      tripId: string,
      memberId: string,
      newNickname: string,
    ): Promise<TripMember> {
      const uid = resolveUid();
      const trimmed = stripControlAndBidiChars(newNickname);
      if (trimmed.length < 1 || trimmed.length > 40) {
        throw new SyncEngineError('INVALID_INPUT', 'Nickname must be 1 to 40 characters');
      }

      const trip = await requireTripMemberAccess(tripId, uid);
      const members = await store.getMembers(tripId);
      const target = members.find((m) => m.id === memberId && !m.isArchived);
      if (!target) {
        throw new SyncEngineError('NOT_FOUND', 'Member not found');
      }

      const isAdmin = trip.adminUids.includes(uid);
      const isClaimedOwner = target.claimedByUids.includes(uid);
      if (!isClaimedOwner && !isAdmin) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'Only the claimed member owner or a trip admin can rename this member',
        );
      }

      const previousNickname = target.nickname;
      const updatedMember: TripMember = {
        ...target,
        nickname: trimmed,
      };
      await store.putMember(tripId, updatedMember);

      const nowIso = resolveNowIso();
      const actorMember = members.find((m) => m.claimedByUids.includes(uid)) ?? updatedMember;
      await store.putActivity(tripId, {
        id: generateRandomId('act'),
        tripId,
        action: 'member_renamed',
        actorMemberId: actorMember.id,
        actorUid: uid,
        summaryText: sanitizeActivitySummary(`${previousNickname} -> ${trimmed}`),
        createdAtIso: nowIso,
      });

      await store.putTrip({
        ...trip,
        updatedAtIso: nowIso,
      });

      return updatedMember;
    },

    async addTripMember(tripId: string, nickname: string): Promise<TripMember> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      const uid = resolveUid();
      const trip = await requireTripMemberAccess(tripId, uid);
      const cleaned = stripControlAndBidiChars(typeof nickname === 'string' ? nickname : '');
      if (cleaned.length < 1 || cleaned.length > 40) {
        throw new SyncEngineError('INVALID_INPUT', 'Nickname must be 1 to 40 characters');
      }

      const existingMembers = await store.getMembers(tripId);
      const activeMemberCount = existingMembers.filter((m) => !m.isArchived).length;
      if (activeMemberCount >= MAX_ALLOWED_UIDS_PER_TRIP) {
        throw new SyncEngineError(
          'VALIDATION_ERROR',
          `Trip cannot have more than ${MAX_ALLOWED_UIDS_PER_TRIP} active members`,
        );
      }

      const nowIso = resolveNowIso();
      const member: TripMember = applyProtection(
        {
          id: generateRandomId('m'),
          nickname: cleaned,
          claimedByUids: [],
          isLocked: false,
          isArchived: false,
          createdAtIso: nowIso,
        },
        'open',
        null,
        [],
      );

      await store.putMember(tripId, member);
      await store.putTrip({
        ...trip,
        updatedAtIso: nowIso,
      });

      return member;
    },

    async addTripMembersBatch(tripId: string, nicknames: string[]) {
      assertSafeFirestoreSegment(tripId, 'tripId');
      const uid = resolveUid();
      const trip = await requireTripMemberAccess(tripId, uid);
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

      const dedupedIncoming: string[] = [];
      const seenFolded = new Set<string>();
      for (const rawName of nicknames) {
        const cleaned = cleanMemberNickname(typeof rawName === 'string' ? rawName : '');
        if (
          cleaned.length < 1 ||
          cleaned.length > MAX_MEMBER_NICKNAME_LENGTH ||
          !hasBaseMemberNicknameChar(cleaned)
        ) {
          throw new SyncEngineError('INVALID_INPUT', 'Nickname must be 1 to 40 valid characters');
        }
        const folded = normalizeMemberNicknameFolded(cleaned);
        if (!seenFolded.has(folded)) {
          seenFolded.add(folded);
          dedupedIncoming.push(cleaned);
        }
      }

      const existingMembers = await store.getMembers(tripId);
      const activeMemberCount = existingMembers.filter((m) => !m.isArchived).length;
      const existingMatchedMembers: TripMember[] = [];
      const matchedIds = new Set<string>();
      const namesToCreate: string[] = [];

      for (const nickname of dedupedIncoming) {
        const match = selectBestMatchingActiveMember(nickname, existingMembers);
        if (match) {
          if (!matchedIds.has(match.id)) {
            matchedIds.add(match.id);
            existingMatchedMembers.push(match);
          }
        } else {
          namesToCreate.push(nickname);
        }
      }

      if (namesToCreate.length === 0) {
        return {
          addedMembers: [],
          existingMatchedMembers,
          updatedAtIso: trip.updatedAtIso,
        };
      }

      if (activeMemberCount + namesToCreate.length > MAX_ACTIVE_TRIP_MEMBERS_CLIENT) {
        throw new SyncEngineError(
          'MAX_TRIP_MEMBERS_REACHED',
          `MAX_TRIP_MEMBERS_REACHED: Trip has reached the maximum of ${MAX_ACTIVE_TRIP_MEMBERS_CLIENT} active members.`,
        );
      }
      if (existingMembers.length + namesToCreate.length > MAX_TOTAL_TRIP_MEMBERS_CLIENT) {
        throw new SyncEngineError(
          'MAX_TRIP_MEMBERS_REACHED',
          `MAX_TRIP_MEMBERS_REACHED: Trip has reached the maximum of ${MAX_TOTAL_TRIP_MEMBERS_CLIENT} total member records.`,
        );
      }

      const prevMs = Date.parse(trip.updatedAtIso);
      const rawNowMs = Date.parse(resolveNowIso()) || Date.now();
      const baseMs = Number.isFinite(prevMs) ? Math.max(rawNowMs, prevMs + 1) : rawNowMs;
      const addedMembers: TripMember[] = namesToCreate.map((nickname, idx) =>
        applyProtection(
          {
            id: generateRandomId('m'),
            nickname,
            claimedByUids: [],
            isLocked: false,
            isArchived: false,
            createdAtIso: new Date(baseMs + idx).toISOString(),
          },
          'open',
          null,
          [],
        ),
      );
      const finalUpdatedAtIso = new Date(baseMs + Math.max(0, addedMembers.length - 1)).toISOString();

      for (const member of addedMembers) {
        await store.putMember(tripId, member);
      }
      await store.putTrip({
        ...trip,
        updatedAtIso: finalUpdatedAtIso,
      });

      const actorMember =
        existingMembers.find((m) => !m.isArchived && m.claimedByUids.includes(uid)) ??
        existingMembers.find((m) => m.claimedByUids.includes(uid)) ??
        null;
      if (actorMember) {
        const summaryText = formatMembersAddedSummary(
          addedMembers.map((m) => m.nickname),
          300,
        );
        if (summaryText.length > 0) {
          await store.putActivity(tripId, {
            id: generateRandomId('act'),
            tripId,
            action: 'members_added',
            actorMemberId: actorMember.id,
            actorUid: uid,
            summaryText,
            createdAtIso: finalUpdatedAtIso,
          });
        }
      }

      return {
        addedMembers,
        existingMatchedMembers,
        updatedAtIso: finalUpdatedAtIso,
      };
    },

    async renameTrip(tripId: string, newName: string): Promise<TripSummary> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      const uid = resolveUid();
      const trip = await requireTripAdminAccess(tripId, uid);
      const cleaned = stripControlAndBidiChars(typeof newName === 'string' ? newName : '');
      if (cleaned.length < 1 || cleaned.length > 80) {
        throw new SyncEngineError('INVALID_INPUT', 'Trip name must be 1 to 80 characters');
      }

      const nowIso = resolveNowIso();
      const updated: TripSummary = {
        ...trip,
        name: cleaned,
        updatedAtIso: nowIso,
      };
      await store.putTrip(updated);
      return updated;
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

      const uid = resolveUid();
      const trip = await requireTripAdminAccess(tripId, uid);
      const members = await store.getMembers(tripId);
      const target = members.find((m) => m.id === memberId && !m.isArchived);
      if (!target) {
        throw new SyncEngineError('NOT_FOUND', 'Member not found in this trip');
      }
      if (target.claimedByUids.length === 0) {
        throw new SyncEngineError(
          'VALIDATION_ERROR',
          'Cannot promote an unclaimed member before they join via invite link',
        );
      }

      let nextAdminUids: string[];
      const creatorUid = trip.adminUids[0];
      const gateEnabled = readLocalApprovalGateConfig(options).enabled;
      if (makeAdmin) {
        if (gateEnabled && (!isAccountProtected(target.protectionMode) || !target.accountOwnerUid)) {
          throw new SyncEngineError(
            'VALIDATION_ERROR',
            'ACCOUNT_REQUIRED_FOR_ADMIN: Only members with a linked account can become Trip Admins.',
          );
        }
        const allowedSet = new Set(trip.allowedUids);
        const eligibleUids =
          isAccountProtected(target.protectionMode) && target.accountOwnerUid
            ? allowedSet.has(target.accountOwnerUid)
              ? [target.accountOwnerUid]
              : []
            : target.claimedByUids.filter((u) => allowedSet.has(u));
        if (eligibleUids.length === 0) {
          throw new SyncEngineError(
            'VALIDATION_ERROR',
            'Member has no joined user account in this trip',
          );
        }
        nextAdminUids = Array.from(new Set([...trip.adminUids, ...eligibleUids]));
        if (nextAdminUids.length > MAX_ADMIN_UIDS_PER_TRIP) {
          throw new SyncEngineError(
            'VALIDATION_ERROR',
            `Trip cannot exceed ${MAX_ADMIN_UIDS_PER_TRIP} administrators`,
          );
        }
      } else {
        const removeSet = new Set(target.claimedByUids);
        if (target.accountOwnerUid) {
          removeSet.add(target.accountOwnerUid);
        }
        if (creatorUid && removeSet.has(creatorUid) && uid !== creatorUid) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Co-admins cannot demote the original trip creator',
          );
        }
        nextAdminUids = trip.adminUids.filter((u) => !removeSet.has(u));
        if (nextAdminUids.length < 1) {
          throw new SyncEngineError(
            'VALIDATION_ERROR',
            'Cannot remove the last trip administrator',
          );
        }
      }

      const nowIso = resolveNowIso();
      const updated: TripSummary = {
        ...trip,
        adminUids: nextAdminUids,
        updatedAtIso: nowIso,
      };
      await store.putTrip(updated);
      return updated;
    },

    async saveSubgroup(tripId: string, input: SaveSubgroupInput): Promise<TripSubgroup> {
      const uid = resolveUid();
      const trip = await requireTripMemberAccess(tripId, uid);
      const trimmedName = stripControlAndBidiChars(input.name);
      if (trimmedName.length < 1 || trimmedName.length > 40) {
        throw new SyncEngineError('INVALID_INPUT', 'Sub-group name must be 1 to 40 characters');
      }

      const activeMembers = (await store.getMembers(tripId)).filter((m) => !m.isArchived);
      const validIds = new Set(activeMembers.map((m) => m.id));
      const dedupedMemberIds = Array.from(
        new Set(input.memberIds.filter((id) => validIds.has(id))),
      );
      if (dedupedMemberIds.length === 0) {
        throw new SyncEngineError(
          'INVALID_INPUT',
          'Sub-group must contain at least 1 active trip member',
        );
      }

      const nowIso = resolveNowIso();
      const subgroup: TripSubgroup = {
        id: input.id && !isForbiddenObjectKey(input.id) ? input.id : generateRandomId('sg'),
        name: trimmedName,
        memberIds: dedupedMemberIds,
        updatedAtIso: nowIso,
      };

      await store.putSubgroup(tripId, subgroup);

      const actorMember = activeMembers.find((m) => m.claimedByUids.includes(uid));
      await store.putActivity(tripId, {
        id: generateRandomId('act'),
        tripId,
        action: 'subgroup_saved',
        actorMemberId: actorMember?.id ?? dedupedMemberIds[0]!,
        actorUid: uid,
        summaryText: sanitizeActivitySummary(`${subgroup.name} (${subgroup.memberIds.length})`),
        createdAtIso: nowIso,
      });

      await store.putTrip({
        ...trip,
        updatedAtIso: nowIso,
      });

      return subgroup;
    },

    async deleteSubgroup(tripId: string, subgroupId: string): Promise<void> {
      const uid = resolveUid();
      const trip = await requireTripMemberAccess(tripId, uid);
      await store.deleteSubgroup(tripId, subgroupId);
      await store.putTrip({
        ...trip,
        updatedAtIso: resolveNowIso(),
      });
    },

    async getSavedPaymentTemplate(): Promise<SavedPaymentTemplate> {
      const uid = resolveUid();
      const cached = readLocalSavedPaymentsCache(uid);
      if (cached) {
        return cached;
      }
      if (!hasIndexedDbSupport() && Boolean(globalThis.localStorage)) {
        // When `wipeAllLocalData()` clears `rm_*` keys in bare jsdom environments, avoid stale memoryFallback
        return {};
      }
      const profile = await store.getUserProfile(uid);
      return sanitizeStoredSavedPayments(profile?.savedPayments);
    },

    async saveSavedPaymentTemplate(input: SavedPaymentTemplate): Promise<SavedPaymentTemplate> {
      const normalized = validateAndNormalizePaymentTemplate(input);
      const uid = resolveUid();
      const nowIso = resolveNowIso();
      writeLocalSavedPaymentsCache(uid, normalized);
      const existingUser =
        (await store.getUserProfile(uid)) ??
        buildDefaultUserProfile(uid, readStoredDisplayName(), nowIso);
      await store.putUserProfile({
        ...existingUser,
        savedPayments: { ...normalized },
        updatedAtIso: nowIso,
      });
      return { ...normalized };
    },

    async savePaymentProfile(
      tripId: string,
      memberId: string,
      input: SavedPaymentTemplate,
      saveOptions?: SavePaymentProfileOptions,
    ): Promise<PaymentProfile | null> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      assertSafeFirestoreSegment(memberId, 'memberId');

      const uid = resolveUid();
      const trip = await requireTripMemberAccess(tripId, uid);
      const members = await store.getMembers(tripId);
      const member = members.find((m) => m.id === memberId);
      if (!member) {
        throw new SyncEngineError('NOT_FOUND', 'Member not found in this trip');
      }

      const configuredByOwner = member.claimedByUids.includes(uid);
      if (!configuredByOwner) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'Only the claimed member owner can modify their own payment profile',
        );
      }

      const normalized = validateAndNormalizePaymentTemplate(input);
      const nowIso = resolveNowIso();

      if (Object.keys(normalized).length === 0) {
        await store.deletePaymentProfile(tripId, memberId);
        await store.putTrip({
          ...trip,
          updatedAtIso: nowIso,
        });
        return null;
      }

      const savedProfile: PaymentProfile = {
        memberId,
        ...(normalized.iban ? { iban: normalized.iban } : {}),
        ...(normalized.holderName ? { holderName: normalized.holderName } : {}),
        ...(normalized.bic ? { bic: normalized.bic } : {}),
        ...(normalized.revtag ? { revtag: normalized.revtag } : {}),
        ...(normalized.twintPhone ? { twintPhone: normalized.twintPhone } : {}),
        updatedAtIso: nowIso,
        configuredByOwner,
      };

      await store.putPaymentProfile(tripId, savedProfile);

      const shouldUpdateGlobal = saveOptions?.updateGlobalTemplate !== false;
      if (configuredByOwner && shouldUpdateGlobal) {
        writeLocalSavedPaymentsCache(uid, normalized);
        const existingUser =
          (await store.getUserProfile(uid)) ??
          buildDefaultUserProfile(uid, member.nickname || readStoredDisplayName(), nowIso);
        await store.putUserProfile({
          ...existingUser,
          savedPayments: { ...normalized },
          updatedAtIso: nowIso,
        });
      }

      await store.putTrip({
        ...trip,
        updatedAtIso: nowIso,
      });

      return savedProfile;
    },

    async deletePaymentProfile(tripId: string, memberId: string): Promise<void> {
      assertSafeFirestoreSegment(tripId, 'tripId');
      assertSafeFirestoreSegment(memberId, 'memberId');

      const uid = resolveUid();
      const trip = await requireTripMemberAccess(tripId, uid);
      const members = await store.getMembers(tripId);
      const member = members.find((m) => m.id === memberId);
      if (!member) {
        throw new SyncEngineError('NOT_FOUND', 'Member not found in this trip');
      }

      const canDelete = member.claimedByUids.includes(uid);
      if (!canDelete) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'Only the claimed member owner can delete their own payment profile',
        );
      }

      await store.deletePaymentProfile(tripId, memberId);
      await store.putTrip({
        ...trip,
        updatedAtIso: resolveNowIso(),
      });
    },

    async getNotificationPreferences(): Promise<NotificationPreferences> {
      const uid = resolveUid();
      const cached = readLocalNotificationPrefsCache(uid);
      if (cached) {
        return cached;
      }
      if (
        !hasIndexedDbSupport() &&
        Boolean(globalThis.localStorage) &&
        !options.uidOverride &&
        !options.getUid
      ) {
        return { ...DEFAULT_NOTIFICATION_PREFERENCES, mutedTripIds: [] };
      }
      const profile = await store.getUserProfile(uid);
      return sanitizeStoredNotificationPreferences(profile?.notificationPrefs);
    },

    async saveNotificationPreferences(
      prefs: NotificationPreferences,
    ): Promise<NotificationPreferences> {
      const normalized = validateAndNormalizeNotificationPreferences(prefs);
      const uid = resolveUid();
      const nowIso = resolveNowIso();
      const activeLocale = readExplicitActiveClientLocale();
      writeLocalNotificationPrefsCache(uid, normalized);
      const existingUser =
        (await store.getUserProfile(uid)) ??
        buildDefaultUserProfile(uid, readStoredDisplayName(), nowIso);
      await store.putUserProfile({
        ...existingUser,
        locale: activeLocale ?? existingUser.locale,
        notificationPrefs: normalized,
        updatedAtIso: nowIso,
      });
      return normalized;
    },

    async registerPushToken(options?: {
      permissionAlreadyGranted?: boolean;
    }): Promise<RegisterPushTokenResult> {
      const uid = resolveUid();
      if (typeof globalThis.Notification !== 'undefined') {
        if (globalThis.Notification.permission === 'denied') {
          clearLocalPushRegistrationState(uid);
          return { enabled: false };
        }
        if (
          !options?.permissionAlreadyGranted &&
          globalThis.Notification.permission !== 'granted' &&
          typeof globalThis.Notification.requestPermission === 'function'
        ) {
          const perm = await globalThis.Notification.requestPermission();
          if (perm !== 'granted') {
            clearLocalPushRegistrationState(uid);
            return { enabled: false };
          }
        }
      }

      const prevState = readLocalPushRegistrationState(uid);
      const simulatedToken = prevState.token || `fcm_local_${generateRandomId('tok', 12)}`;
      const slotId = await deriveDevicePushSlotId(simulatedToken);
      const nowIso = resolveNowIso();
      const activeLocale = readExplicitActiveClientLocale();
      const existingUser =
        (await store.getUserProfile(uid)) ??
        buildDefaultUserProfile(uid, readStoredDisplayName(), nowIso);
      const nextTokens = upsertBoundedFcmTokenSlot(existingUser.fcmTokens, slotId, {
        token: simulatedToken,
        platform: detectPushPlatform(),
        updatedAtIso: nowIso,
      });

      await store.putUserProfile({
        ...existingUser,
        locale: activeLocale ?? existingUser.locale,
        fcmTokens: nextTokens,
        updatedAtIso: nowIso,
      });
      writeLocalPushRegistrationState(uid, slotId, simulatedToken);

      return {
        enabled: true,
        tokenId: slotId,
      };
    },

    async unregisterPushToken(): Promise<void> {
      const uid = resolveUid();
      const prevState = readLocalPushRegistrationState(uid);
      clearLocalPushRegistrationState(uid);

      const existingUser = await store.getUserProfile(uid);
      if (!existingUser) {
        return;
      }

      const nextTokens = sanitizeStoredFcmTokens(existingUser.fcmTokens);
      if (prevState.slotId && prevState.slotId in nextTokens) {
        delete nextTokens[prevState.slotId];
      }
      if (prevState.token) {
        for (const [k, v] of Object.entries(nextTokens)) {
          if (v.token === prevState.token) {
            delete nextTokens[k];
          }
        }
      }

      await store.putUserProfile({
        ...existingUser,
        fcmTokens: nextTokens,
        updatedAtIso: resolveNowIso(),
      });
    },

    async getPushStatus(): Promise<RegisterPushTokenResult> {
      const uid = resolveUid();
      const stored = readLocalPushRegistrationState(uid);
      if (stored.enabled && stored.slotId) {
        return { enabled: true, tokenId: stored.slotId };
      }
      if (
        !hasIndexedDbSupport() &&
        Boolean(globalThis.localStorage) &&
        !options.uidOverride &&
        !options.getUid
      ) {
        return { enabled: false };
      }
      const profile = await store.getUserProfile(uid);
      const tokens = sanitizeStoredFcmTokens(profile?.fcmTokens);
      if (stored.slotId && tokens[stored.slotId]) {
        return { enabled: true, tokenId: stored.slotId };
      }
      return { enabled: false };
    },

    async setOrVerifyMemberPin(
      input: SetOrVerifyMemberPinInput,
    ): Promise<SetOrVerifyMemberPinResult> {
      const uid = resolveUid();
      const trip = await requireTripMemberAccess(input.tripId, uid);
      const [members, existingSecrets] = await Promise.all([
        store.getMembers(input.tripId),
        store.getSecrets(input.tripId),
      ]);

      const member = members.find((m) => m.id === input.memberId && !m.isArchived);
      if (!member) {
        throw new SyncEngineError('NOT_FOUND', 'Member not found');
      }
      if (!existingSecrets) {
        throw new SyncEngineError('NOT_FOUND', 'Trip secrets record not found');
      }

      const secrets: StoredTripSecrets = {
        ...existingSecrets,
        pins: { ...existingSecrets.pins },
      };

      if (input.mode === 'set') {
        if (!isEffectiveMemberOwner(member, uid)) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Only the linked account owner or claimed owner of this member can set its PIN',
          );
        }
        const isAccountOwner =
          isAccountProtected(member.protectionMode) && member.accountOwnerUid === uid;
        if (memberHasPin(member.protectionMode) && secrets.pins[member.id] && !isAccountOwner) {
          await verifyPinWithLockout(secrets, member.id, input.currentPin);
        }
        if (!isValidFourDigitPin(input.pin)) {
          throw new SyncEngineError('INVALID_INPUT', 'PIN must be exactly 4 digits (0000-9999)');
        }
        const otherOpenClaimants =
          member.protectionMode === 'open'
            ? member.claimedByUids.filter((u) => u !== uid)
            : [];
        if (otherOpenClaimants.length > 0 && !input.confirmEvictOtherDevices) {
          throw new SyncEngineError(
            'VALIDATION_ERROR',
            'OPEN_SLOT_CONFIRM_EVICT_REQUIRED: Other devices are currently using this profile.',
          );
        }
        const hashed = await hashPinPBKDF2(input.pin);
        secrets.pins[member.id] = {
          saltHex: hashed.saltHex,
          hashHex: hashed.hashHex,
          iterations: hashed.iterations,
          failedAttempts: 0,
          lockedUntilMs: 0,
        };
        await store.putSecrets(secrets);
        const setNextMode: MemberProtectionMode = isAccountProtected(member.protectionMode)
          ? 'account_pin'
          : 'pin';
        const setNextClaimed =
          member.protectionMode === 'open'
            ? [uid]
            : isAccountOwner
              ? [uid]
              : member.claimedByUids;
        await store.putMember(
          input.tripId,
          applyProtection(member, setNextMode, member.accountOwnerUid, setNextClaimed),
        );
        await store.putTrip({
          ...trip,
          updatedAtIso: resolveNowIso(),
        });
        return {
          ok: true,
          isLocked: true,
          protectionMode: setNextMode,
          remainingAttempts: PIN_MAX_FAILED_ATTEMPTS,
        };
      }

      if (input.mode === 'verify-claim') {
        if (!memberHasPin(member.protectionMode)) {
          throw new SyncEngineError('INVALID_INPUT', 'Member does not have Entry PIN Lock enabled');
        }
        await verifyPinWithLockout(secrets, member.id, input.pin);
        const verifyNextMode: MemberProtectionMode = isAccountProtected(member.protectionMode)
          ? 'account_pin'
          : 'pin';
        if (!member.claimedByUids.includes(uid)) {
          const allMembers = await store.getMembers(input.tripId);
          const otherClaimedActive = allMembers.find(
            (m) => !m.isArchived && m.id !== member.id && m.claimedByUids.includes(uid),
          );
          if (otherClaimedActive) {
            throw new SyncEngineError(
              'PERMISSION_DENIED',
              'This account has already claimed another active member profile in this trip.',
            );
          }
          if (member.claimedByUids.length >= MAX_CLAIMED_UIDS_PER_MEMBER) {
            throw new SyncEngineError(
              'MAX_DEVICES_REACHED',
              'Member profile already has the maximum of 5 linked devices',
            );
          }
          await store.putMember(
            input.tripId,
            applyProtection(member, verifyNextMode, member.accountOwnerUid, [
              ...member.claimedByUids,
              uid,
            ]),
          );
          await store.putTrip({
            ...trip,
            updatedAtIso: resolveNowIso(),
          });
        }
        return {
          ok: true,
          isLocked: true,
          protectionMode: verifyNextMode,
          remainingAttempts: PIN_MAX_FAILED_ATTEMPTS,
        };
      }

      if (input.mode === 'disable') {
        if (!isEffectiveMemberOwner(member, uid)) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Only the linked account owner or claimed owner of this member can disable its PIN',
          );
        }
        const isAccountOwner =
          isAccountProtected(member.protectionMode) && member.accountOwnerUid === uid;
        if (memberHasPin(member.protectionMode) && secrets.pins[member.id] && !isAccountOwner) {
          await verifyPinWithLockout(secrets, member.id, input.currentPin ?? input.pin);
        }
        delete secrets.pins[member.id];
        await store.putSecrets(secrets);
        const disableNextMode: MemberProtectionMode = isAccountProtected(member.protectionMode)
          ? 'account'
          : 'open';
        const disableNextClaimed =
          disableNextMode === 'account' && member.accountOwnerUid
            ? [member.accountOwnerUid]
            : member.claimedByUids.slice(-MAX_OPEN_MEMBER_CLAIMED_UIDS);
        await store.putMember(
          input.tripId,
          applyProtection(member, disableNextMode, member.accountOwnerUid, disableNextClaimed),
        );
        let paymentProfileCleared = false;
        if (disableNextMode === 'open') {
          const existingProfile = await store.getPaymentProfile(input.tripId, member.id);
          paymentProfileCleared = Boolean(existingProfile);
          await store.deletePaymentProfile(input.tripId, member.id);
        }
        await store.putTrip({
          ...trip,
          updatedAtIso: resolveNowIso(),
        });
        return {
          ok: true,
          isLocked: false,
          protectionMode: disableNextMode,
          ...(paymentProfileCleared ? { paymentProfileCleared: true } : {}),
        };
      }

      if (input.mode === 'admin-reset') {
        if (!trip.adminUids.includes(uid)) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Only a trip administrator can reset a member PIN',
          );
        }
        if (!memberHasPin(member.protectionMode)) {
          throw new SyncEngineError(
            'VALIDATION_ERROR',
            'Member does not have an active PIN to reset',
          );
        }
        delete secrets.pins[member.id];
        await store.putSecrets(secrets);
        const resetNextMode: MemberProtectionMode = isAccountProtected(member.protectionMode)
          ? 'account'
          : 'open';
        const resetNextClaimed =
          resetNextMode === 'account' && member.accountOwnerUid
            ? [member.accountOwnerUid]
            : member.claimedByUids.slice(-MAX_OPEN_MEMBER_CLAIMED_UIDS);
        await store.putMember(
          input.tripId,
          applyProtection(member, resetNextMode, member.accountOwnerUid, resetNextClaimed),
        );
        // Preserve IBAN on 'account_pin' -> 'account'; wipe IBAN on anonymous 'pin' -> 'open'
        let paymentProfileCleared = false;
        if (resetNextMode === 'open') {
          const existingProfile = await store.getPaymentProfile(input.tripId, member.id);
          paymentProfileCleared = Boolean(existingProfile);
          await store.deletePaymentProfile(input.tripId, member.id);
        }
        await store.putTrip({
          ...trip,
          updatedAtIso: resolveNowIso(),
        });
        return {
          ok: true,
          isLocked: false,
          protectionMode: resetNextMode,
          paymentProfileCleared,
        };
      }

      throw new SyncEngineError('INVALID_INPUT', 'Unsupported PIN operation mode');
    },

    async rotateInviteSecret(tripId: string): Promise<RotateInviteSecretResult> {
      const uid = resolveUid();
      const trip = await requireTripAdminAccess(tripId, uid);
      const existingSecrets = await store.getSecrets(tripId);
      const inviteSecret = generateInviteSecret();
      const inviteSecretHash = await sha256Hex(inviteSecret);

      await store.putSecrets({
        tripId,
        inviteSecretHash,
        inviteSecretPlainLocal: inviteSecret,
        pins: existingSecrets?.pins ? { ...existingSecrets.pins } : {},
      });
      await store.putTrip({
        ...trip,
        updatedAtIso: resolveNowIso(),
      });

      return {
        inviteSecret,
        inviteUrl: buildInviteUrl(tripId, inviteSecret),
      };
    },

    async mergeMembers(
      tripId: string,
      sourceMemberId: string,
      targetMemberId: string,
    ): Promise<MergeMembersResult> {
      const uid = resolveUid();
      if (!sourceMemberId || !targetMemberId || sourceMemberId === targetMemberId) {
        throw new SyncEngineError(
          'INVALID_INPUT',
          'sourceMemberId and targetMemberId must be distinct member IDs',
        );
      }

      const trip = await requireTripAdminAccess(tripId, uid);
      const [members, subgroups, expenses, secrets, targetPaymentProfile] = await Promise.all([
        store.getMembers(tripId),
        store.getSubgroups(tripId),
        store.getExpenses(tripId),
        store.getSecrets(tripId),
        store.getPaymentProfile(tripId, targetMemberId),
      ]);

      const source = members.find((m) => m.id === sourceMemberId && !m.isArchived);
      const target = members.find((m) => m.id === targetMemberId && !m.isArchived);
      if (!source || !target) {
        throw new SyncEngineError('NOT_FOUND', 'Source or target member not found');
      }

      const nowIso = resolveNowIso();
      const creatorUid = trip.adminUids[0];
      if (
        creatorUid &&
        (source.accountOwnerUid === creatorUid || source.claimedByUids.includes(creatorUid))
      ) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'Cannot merge the original trip creator into another member',
        );
      }
      const sourceHasNewUidsForTarget = source.claimedByUids.some(
        (u) => !target.claimedByUids.includes(u),
      );
      const targetHasNewUidsForSource = target.claimedByUids.some(
        (u) => !source.claimedByUids.includes(u),
      );
      if (
        source.claimedByUids.length > 0 &&
        target.claimedByUids.length > 0 &&
        sourceHasNewUidsForTarget &&
        targetHasNewUidsForSource
      ) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'Cannot merge two members claimed by different user accounts',
        );
      }
      if (isMemberProtected(target.protectionMode) && sourceHasNewUidsForTarget) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'Cannot inject additional account UIDs into a protected member via merge',
        );
      }
      if (
        isMemberProtected(source.protectionMode) &&
        (!isMemberProtected(target.protectionMode) ||
          target.protectionMode !== source.protectionMode ||
          target.accountOwnerUid !== source.accountOwnerUid ||
          targetHasNewUidsForSource)
      ) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'Cannot merge a protected source member into an unlocked or differently owned member',
        );
      }
      const mergedClaimedUids = Array.from(
        new Set([...target.claimedByUids, ...source.claimedByUids]),
      );
      const maxDevicesForTarget =
        target.protectionMode === 'open'
          ? MAX_OPEN_MEMBER_CLAIMED_UIDS
          : MAX_CLAIMED_UIDS_PER_MEMBER;
      if (mergedClaimedUids.length > maxDevicesForTarget) {
        throw new SyncEngineError(
          'MAX_DEVICES_REACHED',
          `Merged member would exceed the maximum of ${maxDevicesForTarget} linked devices`,
        );
      }

      await store.putMember(
        tripId,
        applyProtection(
          target,
          target.protectionMode,
          target.accountOwnerUid,
          mergedClaimedUids,
        ),
      );
      await store.putMember(
        tripId,
        applyProtection(
          {
            ...source,
            isArchived: true,
          },
          'open',
          null,
          [],
        ),
      );

      if (secrets && secrets.pins[sourceMemberId]) {
        const nextPins = { ...secrets.pins };
        delete nextPins[sourceMemberId];
        await store.putSecrets({ ...secrets, pins: nextPins });
      }
      await store.deletePaymentProfile(tripId, sourceMemberId);
      if (
        targetPaymentProfile &&
        ((!targetPaymentProfile.configuredByOwner && mergedClaimedUids.length > 0) ||
          source.claimedByUids.some((u) => !target.claimedByUids.includes(u)))
      ) {
        await store.deletePaymentProfile(tripId, targetMemberId);
      }

      // Update any subgroups referencing sourceMemberId
      for (const sg of subgroups) {
        if (sg.memberIds.includes(sourceMemberId)) {
          const updatedIds = Array.from(
            new Set(sg.memberIds.map((id) => (id === sourceMemberId ? targetMemberId : id))),
          );
          await store.putSubgroup(tripId, {
            ...sg,
            memberIds: updatedIds,
            updatedAtIso: nowIso,
          });
        }
      }

      // Rewrite expenses preserving sum(splitsBaseMinorUnits) === baseAmountMinor
      let updatedExpenseCount = 0;
      for (const exp of expenses) {
        const hasSourceSplit = Object.prototype.hasOwnProperty.call(
          exp.splitsBaseMinorUnits,
          sourceMemberId,
        );
        const hasSourceInput = Object.prototype.hasOwnProperty.call(
          exp.splitInputs,
          sourceMemberId,
        );
        const touchesMeta =
          exp.payerMemberId === sourceMemberId ||
          exp.createdByMemberId === sourceMemberId ||
          exp.updatedByMemberId === sourceMemberId;

        if (!hasSourceSplit && !hasSourceInput && !touchesMeta) {
          continue;
        }

        const nextSplits = { ...exp.splitsBaseMinorUnits };
        if (hasSourceSplit) {
          const sourceShare = nextSplits[sourceMemberId] ?? 0;
          delete nextSplits[sourceMemberId];
          nextSplits[targetMemberId] = (nextSplits[targetMemberId] ?? 0) + sourceShare;
        }

        const nextInputs = { ...exp.splitInputs };
        if (hasSourceInput) {
          const sourceInput = nextInputs[sourceMemberId] ?? 0;
          delete nextInputs[sourceMemberId];
          if (exp.splitMode === 'equal') {
            nextInputs[targetMemberId] = 1;
          } else {
            nextInputs[targetMemberId] = (nextInputs[targetMemberId] ?? 0) + sourceInput;
          }
        }

        const mergedExpense: Expense = {
          ...exp,
          payerMemberId:
            exp.payerMemberId === sourceMemberId ? targetMemberId : exp.payerMemberId,
          createdByMemberId:
            exp.createdByMemberId === sourceMemberId ? targetMemberId : exp.createdByMemberId,
          updatedByMemberId: targetMemberId,
          updatedByUid: uid,
          splitInputs: nextInputs,
          splitsBaseMinorUnits: nextSplits,
          revision: exp.revision + 1,
          updatedAtIso: nowIso,
        };

        assertValidExpenseInvariants(mergedExpense);
        await store.putExpense(tripId, mergedExpense);
        updatedExpenseCount += 1;
      }

      const actorMember = members.find((m) => m.claimedByUids.includes(uid)) ?? target;
      await store.putActivity(tripId, {
        id: generateRandomId('act'),
        tripId,
        action: 'member_renamed',
        actorMemberId: actorMember.id,
        actorUid: uid,
        summaryText: sanitizeActivitySummary(`Merged ${source.nickname} -> ${target.nickname}`),
        createdAtIso: nowIso,
      });

      await store.putTrip({
        ...trip,
        updatedAtIso: nowIso,
      });

      return {
        tripId,
        sourceMemberId,
        targetMemberId,
        updatedExpenseCount,
      };
    },

    async setTripSettled(tripId: string, isSettled: boolean): Promise<TripSummary> {
      const uid = resolveUid();
      const trip = await requireTripAdminAccess(tripId, uid);
      const updated: TripSummary = {
        ...trip,
        isSettled,
        updatedAtIso: resolveNowIso(),
      };
      await store.putTrip(updated);
      return updated;
    },

    async commitOutboxMutationTransaction(
      mutation: OutboxMutation,
    ): Promise<CommitOutboxResult> {
      const uid = resolveUid();
      const trip = await requireTripMemberAccess(mutation.tripId, uid);
      const isAdmin = trip.adminUids.includes(uid);
      const members = await store.getMembers(mutation.tripId);
      const memberById = new Map(members.map((m) => [m.id, m]));
      const serverExpense = await store.getExpense(mutation.tripId, mutation.expenseId);
      const nowIso = resolveNowIso();
      const actorMember = members.find((m) => !m.isArchived && m.claimedByUids.includes(uid));

      if (mutation.opType === 'create') {
        if (serverExpense !== null) {
          if (serverExpense.revision === 1 && serverExpense.createdByUid === uid) {
            return { status: 'committed', expense: serverExpense };
          }
          return { status: 'conflict', serverExpense };
        }

        const committed: Expense = {
          ...cloneExpense(mutation.proposedExpense),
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
          createdByMemberId: actorMember?.id ?? mutation.proposedExpense.createdByMemberId,
          updatedByUid: uid,
          updatedByMemberId: actorMember?.id ?? mutation.proposedExpense.updatedByMemberId,
        };
        assertValidExpenseInvariants(committed);

        // Mirror firestore.rules:304-307 (memberExists + creator PIN anti-framing)
        if (
          !memberById.has(committed.payerMemberId) ||
          !memberById.has(committed.updatedByMemberId)
        ) {
          throw new SyncEngineError(
            'VALIDATION_ERROR',
            'Expense references a payer or updater member ID that does not exist in this trip',
          );
        }
        const creatorOnCreate = memberById.get(committed.createdByMemberId);
        if (!creatorOnCreate) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Expense creator member profile does not exist in this trip',
          );
        }
        if (
          isMemberProtected(creatorOnCreate.protectionMode) &&
          !creatorOnCreate.claimedByUids.includes(uid) &&
          !isAdmin
        ) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Cannot create an expense attributed to a PIN-locked member profile owned by another user',
          );
        }
        const updaterOnCreate = memberById.get(committed.updatedByMemberId);
        if (
          updaterOnCreate &&
          isMemberProtected(updaterOnCreate.protectionMode) &&
          !updaterOnCreate.claimedByUids.includes(uid) &&
          !isAdmin
        ) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Cannot attribute updatedByMemberId to a PIN-locked member profile owned by another user',
          );
        }

        if (committed.type === 'settlement') {
          const splitKeys = Object.keys(committed.splitsBaseMinorUnits);
          const recipientId = splitKeys[0];
          const recipientMember = recipientId ? memberById.get(recipientId) : undefined;
          const payerMember = memberById.get(committed.payerMemberId);
          if (
            committed.splitMode !== 'exact' ||
            splitKeys.length !== 1 ||
            Object.keys(committed.splitInputs).length !== 1 ||
            !recipientId ||
            recipientId === committed.payerMemberId ||
            committed.splitsBaseMinorUnits[recipientId] !== committed.baseAmountMinor ||
            !recipientMember
          ) {
            throw new SyncEngineError(
              'VALIDATION_ERROR',
              'Settlement must specify a single valid recipient distinct from the payer',
            );
          }
          if (
            !isAdmin &&
            !payerMember?.claimedByUids.includes(uid) &&
            !recipientMember.claimedByUids.includes(uid)
          ) {
            throw new SyncEngineError(
              'PERMISSION_DENIED',
              'Only the settlement payer, settlement recipient, or a trip admin can record a settlement',
            );
          }
        }

        await store.putExpense(mutation.tripId, committed);

        await store.putActivity(mutation.tripId, {
          id: generateRandomId('act'),
          tripId: mutation.tripId,
          action: committed.type === 'settlement' ? 'settlement_recorded' : 'expense_created',
          actorMemberId: committed.updatedByMemberId,
          actorUid: uid,
          targetExpenseId: committed.id,
          beforeSnapshot: null,
          afterSnapshot: cloneExpense(committed),
          afterRevision: 1,
          summaryText: sanitizeActivitySummary(committed.description),
          createdAtIso: nowIso,
        });

        await store.putTrip({
          ...trip,
          updatedAtIso: nowIso,
        });

        return { status: 'committed', expense: committed };
      }

      if (!serverExpense) {
        throw new SyncEngineError(
          'NOT_FOUND',
          `Cannot update missing server expense "${mutation.expenseId}"`,
        );
      }

      if (mutation.proposedExpense.type !== serverExpense.type) {
        throw new SyncEngineError('VALIDATION_ERROR', 'Expense type cannot be changed on update');
      }

      if (serverExpense.type === 'settlement') {
        const prevKeys = Object.keys(serverExpense.splitsBaseMinorUnits);
        const nextKeys = Object.keys(mutation.proposedExpense.splitsBaseMinorUnits);
        const recipientId = prevKeys[0];
        const recipientMember = recipientId ? memberById.get(recipientId) : undefined;
        const payerMember = memberById.get(serverExpense.payerMemberId);
        const splitsUnchanged =
          prevKeys.length === 1 &&
          nextKeys.length === 1 &&
          prevKeys[0] === nextKeys[0] &&
          recipientId !== undefined &&
          serverExpense.splitsBaseMinorUnits[recipientId] ===
            mutation.proposedExpense.splitsBaseMinorUnits[recipientId];

        if (
          mutation.proposedExpense.payerMemberId !== serverExpense.payerMemberId ||
          mutation.proposedExpense.baseAmountMinor !== serverExpense.baseAmountMinor ||
          !splitsUnchanged ||
          !recipientMember
        ) {
          throw new SyncEngineError(
            'VALIDATION_ERROR',
            'Settlement parties and amount cannot be modified on update',
          );
        }
        if (
          !isAdmin &&
          !payerMember?.claimedByUids.includes(uid) &&
          !recipientMember.claimedByUids.includes(uid)
        ) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Only the settlement payer, settlement recipient, or a trip admin can modify or undo a settlement',
          );
        }
      }

      // Mirror firestore.rules:320-321: fail-closed when creatorMember is missing + enforce Entry PIN Lock
      const creatorMember = memberById.get(serverExpense.createdByMemberId);
      if (!creatorMember) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'Expense creator member profile is missing in this trip',
        );
      }
      if (
        isMemberProtected(creatorMember.protectionMode) &&
        !creatorMember.claimedByUids.includes(uid) &&
        !isAdmin
      ) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'This expense belongs to a PIN-locked member profile and can only be edited by its owner or a trip admin',
        );
      }

      // Optimistic concurrency check: `server.revision === mutation.baseRevision`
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
            : mutation.proposedExpense.isDeleted;

      const committed: Expense = {
        ...cloneExpense(mutation.proposedExpense),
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
        updatedByMemberId: actorMember?.id ?? mutation.proposedExpense.updatedByMemberId,
      };
      assertValidExpenseInvariants(committed);
      if (
        !memberById.has(committed.payerMemberId) ||
        !memberById.has(committed.updatedByMemberId)
      ) {
        throw new SyncEngineError(
          'VALIDATION_ERROR',
          'Expense references a payer or updater member ID that does not exist in this trip',
        );
      }
      const updaterOnUpdate = memberById.get(committed.updatedByMemberId);
      if (
        updaterOnUpdate &&
        isMemberProtected(updaterOnUpdate.protectionMode) &&
        !updaterOnUpdate.claimedByUids.includes(uid) &&
        !isAdmin
      ) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'Cannot attribute updatedByMemberId to a PIN-locked member profile owned by another user',
        );
      }
      await store.putExpense(mutation.tripId, committed);

      const action =
        mutation.opType === 'soft-delete'
          ? 'expense_deleted'
          : mutation.opType === 'restore'
            ? 'expense_restored'
            : 'expense_updated';

      await store.putActivity(mutation.tripId, {
        id: generateRandomId('act'),
        tripId: mutation.tripId,
        action,
        actorMemberId: committed.updatedByMemberId,
        actorUid: uid,
        targetExpenseId: committed.id,
        beforeSnapshot: cloneExpense(serverExpense),
        afterSnapshot: cloneExpense(committed),
        afterRevision: nextRevision,
        summaryText: sanitizeActivitySummary(committed.description),
        createdAtIso: nowIso,
      });

      await store.putTrip({
        ...trip,
        updatedAtIso: nowIso,
      });

      return { status: 'committed', expense: committed };
    },

    async seedServerExpenseForSync(expense: Expense): Promise<void> {
      assertValidExpenseInvariants(expense);
      await store.putExpense(expense.tripId, cloneExpense(expense));
    },

    async releaseMemberClaim(tripId: string, memberId: string): Promise<ReleaseMemberClaimResult> {
      const uid = resolveUid();
      const trip = await requireTripMemberAccess(tripId, uid);
      if (!trip.adminUids.includes(uid)) {
        throw new SyncEngineError('PERMISSION_DENIED', 'Only a Trip Admin can release a member claim');
      }
      const members = await store.getMembers(tripId);
      const target = members.find((m) => m.id === memberId && !m.isArchived);
      if (!target) {
        throw new SyncEngineError('NOT_FOUND', 'Member not found');
      }
      const creatorUid = trip.adminUids[0];
      if (
        creatorUid &&
        (target.accountOwnerUid === creatorUid || target.claimedByUids.includes(creatorUid))
      ) {
        throw new SyncEngineError(
          'PERMISSION_DENIED',
          'Cannot release the original trip creator claim',
        );
      }

      const nowIso = resolveNowIso();
      const updatedMember: TripMember = applyProtection(target, 'open', null, []);
      await store.putMember(tripId, updatedMember);

      let clearedPaymentProfile = false;
      const existingProfile = await store.getPaymentProfile(tripId, memberId);
      if (existingProfile) {
        await store.deletePaymentProfile(tripId, memberId);
        clearedPaymentProfile = true;
      }

      let clearedPin = false;
      const secrets = await store.getSecrets(tripId);
      if (secrets && Object.prototype.hasOwnProperty.call(secrets.pins, memberId)) {
        delete secrets.pins[memberId];
        await store.putSecrets(secrets);
        clearedPin = true;
      }

      await store.putTrip({ ...trip, updatedAtIso: nowIso });
      return { member: updatedMember, clearedPaymentProfile, clearedPin };
    },

    async syncAccountClaims(
      pairs: SyncAccountClaimPair[],
      syncOptions?: { confirmAccountTakeover?: boolean },
    ): Promise<SyncAccountClaimResult> {
      const uid = resolveUid();
      const gate = readLocalApprovalGateConfig(options);
      if (gate.enabled && !readLocalAuthSimState(uid)) {
        throw new SyncEngineError('PERMISSION_DENIED', 'Non-anonymous account required');
      }
      const results: SyncAccountClaimResult['results'] = [];
      const seenTrips = new Set<string>();
      for (const pair of pairs.slice(0, 25)) {
        if (!pair || seenTrips.has(pair.tripId)) continue;
        seenTrips.add(pair.tripId);
        const members = await store.getMembers(pair.tripId);
        const member = members.find((m) => m.id === pair.memberId && !m.isArchived);
        if (!member || !member.claimedByUids.includes(uid)) {
          results.push({ tripId: pair.tripId, memberId: pair.memberId, status: 'skipped', reason: 'not-claimed' });
          continue;
        }
        if (isAccountProtected(member.protectionMode)) {
          results.push({
            tripId: pair.tripId,
            memberId: pair.memberId,
            status: member.accountOwnerUid === uid ? 'already-owned' : 'skipped',
            protectionMode: member.protectionMode,
            ...(member.accountOwnerUid === uid ? {} : { reason: 'owned-by-other' as const }),
          });
          continue;
        }
        const others = member.claimedByUids.filter((u) => u !== uid);
        if (member.protectionMode === 'open') {
          if (others.length > 0 && !syncOptions?.confirmAccountTakeover) {
            results.push({
              tripId: pair.tripId,
              memberId: pair.memberId,
              status: 'skipped',
              protectionMode: 'open',
              reason: 'confirm-takeover-required',
            });
            continue;
          }
          await store.putMember(pair.tripId, applyProtection(member, 'account', uid, [uid]));
          results.push({
            tripId: pair.tripId,
            memberId: pair.memberId,
            status: 'upgraded',
            protectionMode: 'account',
          });
        } else {
          if (others.length > 0) {
            results.push({
              tripId: pair.tripId,
              memberId: pair.memberId,
              status: 'skipped',
              protectionMode: 'pin',
              reason: 'shared-pin-not-originator',
            });
            continue;
          }
          await store.putMember(
            pair.tripId,
            applyProtection(member, 'account_pin', uid, member.claimedByUids),
          );
          results.push({
            tripId: pair.tripId,
            memberId: pair.memberId,
            status: 'upgraded',
            protectionMode: 'account_pin',
          });
        }
      }
      return { results };
    },

    async wipeAndSignOut(options?: WipeAndSignOutOptions): Promise<WipeAllLocalDataResult> {
      await closeLocalRepositoryDb({ preserveSimulatedCloudAuth: true });
      return wipeAllLocalData(options?.mode ? { mode: options.mode } : undefined);
    },
  };
}
