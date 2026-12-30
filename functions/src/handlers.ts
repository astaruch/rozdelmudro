/**
 * functions/src/handlers.ts
 *
 * Pure, dependency-injected Cloud Functions v2 RPC handlers operating over an
 * atomic `BackendStoreAdapter` transaction boundary:
 * - `handleCreateTripInvite` (admin-only SHA-256 secret provisioning in `_secrets/invite`)
 * - `handlePreviewInvite` (constant-time check BEFORE member reads; returns ONLY safe metadata)
 * - `handleJoinTrip` (constant-time check FIRST; rejects unlocked claimed hijack; atomic `allowedUids` <= 50 + `claimedByUids` <= 5 + `joinedTripIds` + PIN lockout)
 * - `handleVerifyOrSetPin` (pre-checks 4-digit PIN; 5-attempt / 15-min lockout in `_secrets/pins`; `admin-reset` clears `paymentProfiles`)
 * - `handleRotateInviteSecret` (admin-only 128-bit URL-safe token rotation)
 * - `handleMergeMembers` (admin-only atomic member merge preserving exact `sum(splitsBaseMinorUnits) === baseAmountMinor`, `equal` splitInputs at `1`, and `createdByMemberId` lock inheritance)
 */

import {
  applyProtection,
  isAccountProtected,
  isEffectiveMemberOwner,
  isMemberProtected,
  MAX_OPEN_MEMBER_CLAIMED_UIDS,
  memberHasPin,
  parseProtectionMode,
  type MemberProtectionMode,
  type SyncAccountClaimSkipReason,
} from './accessPolicy.js';
import type {
  BackendFeatureFlagsRecord,
  FeatureFlagsAuditRecord,
} from './featureFlags.js';
import {
  cleanMemberNickname,
  formatMembersAddedSummary,
  hasBaseMemberNicknameChar,
  MAX_BATCH_MEMBER_NICKNAMES,
  MAX_MEMBER_NICKNAME_LENGTH,
  MAX_RAW_MEMBER_NICKNAME_LENGTH,
  normalizeMemberNicknameFolded,
  selectBestMatchingActiveMember,
} from './memberBatchCore.js';
import {
  generateEntityId,
  generateInviteSecret,
  hashInviteSecret,
  hashMemberPin,
  isValidMemberPin,
  verifyInviteSecretConstantTime,
  verifyMemberPinConstantTime,
} from './crypto.js';

export const MAX_TRIP_ALLOWED_UIDS = 50;
export const MAX_ACTIVE_TRIP_MEMBERS = 50;
export const MAX_TOTAL_TRIP_MEMBERS = 100;
export const MAX_MEMBER_CLAIMED_UIDS = 5;
export const SERVER_MERGE_ACTOR_UID = '__merge__';
export const MAX_USER_JOINED_TRIPS = 100;
export const MAX_PIN_FAILED_ATTEMPTS = 5;
export const MAX_PIN_CUMULATIVE_STRANGER_FAILURES = 10;
export const PIN_LOCKOUT_DURATION_MS = 15 * 60 * 1000;
export const MAX_INVITE_SECRET_LENGTH = 256;
export const MAX_PENDING_TRIP_REQUESTS_PER_USER = 2;
export const MAX_TRIP_REQUESTS_PER_24H = 3;
export const TRIP_REQUEST_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_MERGE_TRANSACTION_WRITES = 450;

const WEAK_FOUR_DIGIT_PINS = new Set([
  '0000',
  '1111',
  '2222',
  '3333',
  '4444',
  '5555',
  '6666',
  '7777',
  '8888',
  '9999',
  '0123',
  '1234',
  '2345',
  '3456',
  '4567',
  '5678',
  '6789',
  '9876',
  '8765',
  '7654',
  '6543',
  '5432',
  '4321',
  '3210',
  '1212',
  '1004',
  '6969',
  '1990',
  '1991',
  '1992',
  '1993',
  '1994',
  '1995',
  '1996',
  '1997',
  '1998',
  '1999',
  '2000',
  '2001',
  '2002',
  '2003',
  '2004',
  '2005',
  '2006',
  '2007',
  '2008',
  '2009',
  '2010',
  '2015',
  '2020',
  '2021',
  '2022',
  '2023',
  '2024',
  '2025',
  '2026',
  '2027',
  '2028',
  '2029',
]);

export function isWeakFourDigitPin(pin: string): boolean {
  return WEAK_FOUR_DIGIT_PINS.has(pin);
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
 * Lightweight bounded in-memory sliding-window rate limiter for Cloud Run v2 instances.
 * Checked strictly BEFORE any Firestore reads to blunt reusable App Check token floods (P2-2).
 */
export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, { count: number; windowStartMs: number }>();
  private readonly maxKeys: number;

  constructor(maxKeys = 2_000) {
    this.maxKeys = maxKeys;
  }

  check(key: string, limit: number, windowMs: number, nowMs: number = Date.now()): boolean {
    if (this.buckets.size > this.maxKeys) {
      for (const [k, entry] of this.buckets) {
        if (nowMs - entry.windowStartMs >= windowMs) {
          this.buckets.delete(k);
        }
      }
      if (this.buckets.size > this.maxKeys) {
        const firstKey = this.buckets.keys().next().value;
        if (firstKey !== undefined) {
          this.buckets.delete(firstKey);
        }
      }
    }

    const existing = this.buckets.get(key);
    if (!existing || nowMs - existing.windowStartMs >= windowMs) {
      this.buckets.set(key, { count: 1, windowStartMs: nowMs });
      return true;
    }
    if (existing.count >= limit) {
      return false;
    }
    existing.count += 1;
    return true;
  }

  reset(): void {
    this.buckets.clear();
  }
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_DOC_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

export type RpcErrorCode =
  | 'unauthenticated'
  | 'permission-denied'
  | 'invalid-argument'
  | 'not-found'
  | 'already-exists'
  | 'failed-precondition'
  | 'resource-exhausted'
  | 'internal';

export class RpcError extends Error {
  readonly code: RpcErrorCode;

  constructor(code: RpcErrorCode, message: string) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
  }
}

export type SupportedCurrencyCode =
  | 'EUR'
  | 'CHF'
  | 'CZK'
  | 'PLN'
  | 'HUF'
  | 'GBP'
  | 'USD'
  | 'JPY';

export interface BackendTripRecord {
  id: string;
  name: string;
  baseCurrency: SupportedCurrencyCode;
  adminUids: string[];
  allowedUids: string[];
  isSettled: boolean;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface BackendMemberRecord {
  id: string;
  nickname: string;
  claimedByUids: string[];
  protectionMode: MemberProtectionMode;
  accountOwnerUid: string | null;
  isLocked: boolean;
  isArchived: boolean;
  createdAtIso: string;
}

function requireValidMemberProtection(member: BackendMemberRecord): {
  protectionMode: MemberProtectionMode;
  accountOwnerUid: string | null;
} {
  const rawMode = (member as { protectionMode?: unknown }).protectionMode;
  // v0.4.0 legacy compatibility: absent protectionMode normalizes from isLocked
  // (`true` -> `'pin'`, `false` -> `'open'`) and is persisted on write via `applyProtection`.
  // Any present-but-invalid value (including null or unknown strings) still fails closed.
  if (rawMode === undefined) {
    return {
      protectionMode: member.isLocked === true ? 'pin' : 'open',
      accountOwnerUid: null,
    };
  }
  const mode = parseProtectionMode(rawMode);
  if (!mode) {
    throw new RpcError(
      'failed-precondition',
      'LEGACY_MEMBER_SCHEMA: Member record has invalid protectionMode metadata.',
    );
  }
  const owner =
    isAccountProtected(mode) &&
    typeof member.accountOwnerUid === 'string' &&
    member.accountOwnerUid.trim().length > 0
      ? member.accountOwnerUid.trim()
      : null;
  if (isAccountProtected(mode) && !owner) {
    throw new RpcError(
      'failed-precondition',
      'LEGACY_MEMBER_SCHEMA: Account-protected member is missing accountOwnerUid.',
    );
  }
  return { protectionMode: mode, accountOwnerUid: owner };
}

function resolveCurrentMemberProtection(member: {
  protectionMode?: unknown;
  accountOwnerUid?: unknown;
  isLocked: boolean;
}): { protectionMode: MemberProtectionMode; accountOwnerUid: string | null } {
  const parsed = parseProtectionMode(member.protectionMode);
  if (parsed) {
    const owner =
      isAccountProtected(parsed) &&
      typeof member.accountOwnerUid === 'string' &&
      member.accountOwnerUid.trim().length > 0
        ? member.accountOwnerUid.trim()
        : null;
    if (!isAccountProtected(parsed) || owner) {
      return { protectionMode: parsed, accountOwnerUid: owner };
    }
  }
  return {
    protectionMode: member.isLocked ? 'pin' : 'open',
    accountOwnerUid: null,
  };
}

/**
 * Shared eviction planner used across joinTrip, verifyOrSetPin, sync-account-claim,
 * transferAnonymousSession, and release-claim.
 *
 * Guarantees:
 * - Never evicts a UID that still claims another active member in the same trip.
 * - Prunes only effective evictees from `allowedUids` and `adminUids` (preserving
 *   `allowedUids.hasAll(adminUids)` and creator pin `adminUids[0]`).
 */
export function computeEffectiveTripEvictions(params: {
  readonly trip: BackendTripRecord;
  readonly allMembers: readonly BackendMemberRecord[];
  readonly excludedMemberId: string;
  readonly candidateEvictUids: readonly string[];
}): {
  readonly effectiveEvictedUids: string[];
  readonly nextAllowedUids: string[];
  readonly nextAdminUids: string[];
} {
  const { trip, allMembers, excludedMemberId, candidateEvictUids } = params;
  const creatorUid = trip.adminUids[0];
  const uidsClaimingOtherActive = new Set<string>();
  for (const m of allMembers) {
    if (!m.isArchived && m.id !== excludedMemberId) {
      for (const claimedUid of m.claimedByUids) {
        uidsClaimingOtherActive.add(claimedUid);
      }
    }
  }

  const effectiveEvictedUids = Array.from(new Set(candidateEvictUids)).filter(
    (candidateUid) =>
      candidateUid &&
      candidateUid !== creatorUid &&
      !uidsClaimingOtherActive.has(candidateUid),
  );
  const evictedSet = new Set(effectiveEvictedUids);
  const nextAllowedUids = trip.allowedUids.filter((u) => !evictedSet.has(u));
  const remainingAdmins = trip.adminUids.filter(
    (u) => !evictedSet.has(u) && nextAllowedUids.includes(u),
  );
  const nextAdminUids = remainingAdmins.length > 0 ? remainingAdmins : trip.adminUids;

  return {
    effectiveEvictedUids,
    nextAllowedUids,
    nextAdminUids,
  };
}

/**
 * Trims an `'open'` member's `claimedByUids` to `MAX_OPEN_MEMBER_CLAIMED_UIDS`
 * while always preserving `callerUid` if present (even when `callerUid` sits at
 * index `0` of a legacy v0.4.0 4–5 device unlocked slot).
 */
function trimOpenClaimantsPreservingCaller(
  claimants: readonly string[],
  callerUid: string,
): { keptClaimed: string[]; evictedUids: string[] } {
  if (claimants.length <= MAX_OPEN_MEMBER_CLAIMED_UIDS) {
    return { keptClaimed: [...claimants], evictedUids: [] };
  }
  if (claimants.includes(callerUid)) {
    const others = claimants.filter((u) => u !== callerUid);
    const keepOthersCount = Math.max(0, MAX_OPEN_MEMBER_CLAIMED_UIDS - 1);
    const overflow = Math.max(0, others.length - keepOthersCount);
    return {
      keptClaimed: [...others.slice(overflow), callerUid],
      evictedUids: others.slice(0, overflow),
    };
  }
  const overflow = claimants.length - MAX_OPEN_MEMBER_CLAIMED_UIDS;
  return {
    keptClaimed: claimants.slice(overflow),
    evictedUids: claimants.slice(0, overflow),
  };
}

export interface BackendSubgroupRecord {
  id: string;
  name: string;
  memberIds: string[];
  updatedAtIso: string;
}

export interface BackendPaymentProfileRecord {
  memberId: string;
  iban?: string;
  holderName?: string;
  bic?: string;
  revtag?: string;
  twintPhone?: string;
  updatedAtIso: string;
  configuredByOwner: boolean;
}

export interface BackendExpenseRecord {
  id: string;
  tripId: string;
  type: 'expense' | 'settlement';
  description: string;
  payerMemberId: string;
  originalAmountMinor: number;
  originalCurrency: SupportedCurrencyCode;
  fxRateToBase: number;
  fxRateSource: 'same-currency' | 'auto-ecb' | 'manual-rate' | 'manual-base-amount';
  baseAmountMinor: number;
  splitMode: 'equal' | 'exact' | 'shares' | 'percentage';
  splitInputs: Record<string, number>;
  splitsBaseMinorUnits: Record<string, number>;
  expenseDate: string;
  revision: number;
  createdAtIso: string;
  updatedAtIso: string;
  createdByMemberId: string;
  createdByUid: string;
  updatedByMemberId: string;
  updatedByUid: string;
  isDeleted: boolean;
}

export interface BackendActivityRecord {
  id: string;
  tripId: string;
  action:
    | 'expense_created'
    | 'expense_updated'
    | 'expense_deleted'
    | 'expense_restored'
    | 'settlement_recorded'
    | 'member_renamed'
    | 'members_added'
    | 'subgroup_saved';
  actorMemberId: string;
  actorUid: string;
  targetExpenseId?: string;
  beforeSnapshot?: BackendExpenseRecord | null;
  afterSnapshot?: BackendExpenseRecord | null;
  afterRevision?: number;
  summaryText: string;
  createdAtIso: string;
}

export interface InviteSecretRecord {
  inviteSecretHash: string;
  updatedAtIso: string;
  rotatedByUid: string;
}

export interface MemberPinSecretEntry {
  saltHex: string;
  hashHex: string;
  iterations: number;
  failedAttempts: number;
  lockedUntilMs: number;
  cumulativeStrangerFailures?: number;
  hardLockedStranger?: boolean;
  ownerFailedAttempts?: number;
  ownerLockedUntilMs?: number;
  /** UID that set the PIN on an anonymous 'pin' slot; gates 'pin' -> 'account_pin' ownership upgrade */
  pinSetByUid?: string;
  updatedAtIso: string;
}

export interface KillSwitchRecord {
  enabled: boolean;
  reason: string;
  triggeredAtIso: string;
  costAmount?: number;
  budgetAmount?: number;
  currencyCode?: string;
  budgetDisplayName?: string;
}

export interface TripPinSecretsRecord {
  pins: Record<string, MemberPinSecretEntry>;
}

export type TripCreationRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/**
 * Persisted `tripRequests/{requestId}` document in Cloud Firestore.
 * Strict Zero-Email-in-Firestore invariant: NEVER store raw `email` here!
 * Platform Admin email visibility is resolved live from Firebase Auth inside `adminList`.
 */
export interface BackendTripRequestRecord {
  id: string;
  requesterUid: string;
  requesterDisplayName: string;
  contextTripId: string;
  contextTripName: string;
  tripName: string;
  baseCurrency: SupportedCurrencyCode;
  creatorNickname: string;
  initialMemberNames: string[];
  status: TripCreationRequestStatus;
  createdAtIso: string;
  updatedAtIso: string;
  approvedTripId?: string;
  reviewedAtIso?: string;
  reviewedByUid?: string;
}

export interface AdminEnrichedTripRequestRecord extends BackendTripRequestRecord {
  requesterEmail: string | null;
  requesterEmailVerified: boolean;
}

export interface BackendUserSummary {
  exists: boolean;
  displayName: string;
  savedPayments: Record<string, string>;
  joinedTripIds: string[];
}

export interface CallerAuthContext {
  uid: string;
  hasPasswordProvider: boolean;
  emailVerified: boolean;
}

export type LookupAuthUserFn = (
  uid: string,
) => Promise<{ email: string | null; emailVerified: boolean }>;

export interface TripCreationHandlerOptions extends HandlerOptions {
  envAdminUidsRaw?: string;
}

/**
 * Transactional persistence contract. Every handler executes all reads before
 * any writes to satisfy Cloud Firestore's strict transaction read-before-write rule.
 */
export interface BackendTransaction {
  getTrip(tripId: string): Promise<BackendTripRecord | null>;
  setTrip(trip: BackendTripRecord): void;

  getInviteSecret(tripId: string): Promise<InviteSecretRecord | null>;
  setInviteSecret(tripId: string, secret: InviteSecretRecord): void;

  getPinSecrets(tripId: string): Promise<TripPinSecretsRecord>;
  setPinSecrets(tripId: string, secrets: TripPinSecretsRecord): void;

  getMember(tripId: string, memberId: string): Promise<BackendMemberRecord | null>;
  listMembers(tripId: string): Promise<BackendMemberRecord[]>;
  setMember(tripId: string, member: BackendMemberRecord): void;

  listSubgroups(tripId: string): Promise<BackendSubgroupRecord[]>;
  setSubgroup(tripId: string, subgroup: BackendSubgroupRecord): void;

  getPaymentProfile(tripId: string, memberId: string): Promise<BackendPaymentProfileRecord | null>;
  setPaymentProfile(tripId: string, profile: BackendPaymentProfileRecord): void;
  deletePaymentProfile(tripId: string, memberId: string): void;

  listExpenses(tripId: string): Promise<BackendExpenseRecord[]>;
  setExpense(tripId: string, expense: BackendExpenseRecord): void;

  appendActivity(tripId: string, entry: BackendActivityRecord): void;

  getUserJoinedTripIds(uid: string): Promise<string[]>;
  setUserJoinedTripIds(uid: string, joinedTripIds: string[], updatedAtIso: string): void;

  getPlatformAdminUids(options?: { bypassCache?: boolean }): Promise<string[]>;
  getFeatureFlags?(): Promise<BackendFeatureFlagsRecord | null>;
  setFeatureFlags?(record: BackendFeatureFlagsRecord): void;
  getFeatureFlagsAudit?(): Promise<FeatureFlagsAuditRecord | null>;
  setFeatureFlagsAudit?(record: FeatureFlagsAuditRecord): void;
  getUserSummary(uid: string): Promise<BackendUserSummary>;
  setUserProfileSummary(
    uid: string,
    joinedTripIds: string[],
    updatedAtIso: string,
    displayNameFallback?: string,
  ): void;

  getTripRequest(requestId: string): Promise<BackendTripRequestRecord | null>;
  listTripRequestsByRequester(requesterUid: string): Promise<BackendTripRequestRecord[]>;
  listPendingTripRequests(): Promise<BackendTripRequestRecord[]>;
  setTripRequest(request: BackendTripRequestRecord): void;
  deleteTripRequest(requestId: string): void;

  getKillSwitch?(): Promise<KillSwitchRecord | null>;
  setKillSwitch?(record: KillSwitchRecord): void;
}

export interface BackendStoreAdapter {
  runTransaction<T>(fn: (tx: BackendTransaction) => Promise<T>): Promise<T>;
}

export interface HandlerOptions {
  now?: () => number;
}

export function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * Builds a complete `users/{uid}` document payload (seeding all required `UserProfile`
 * defaults when creating or backfilling a partial profile) so subsequent client writes
 * always satisfy `firestore.rules`.
 */
export function buildSeededUserProfileRecord(
  uid: string,
  joinedTripIds: string[],
  updatedAtIso: string,
  existingData?: Record<string, unknown>,
  displayNameFallback?: string,
): Record<string, unknown> {
  const safeFallbackName =
    typeof displayNameFallback === 'string' ? displayNameFallback.trim().slice(0, 60) : '';
  const defaultNotificationPrefs = {
    addedInvolvingMe: true,
    editedInvolvingMe: true,
    settledWithMe: true,
    allTripActivity: false,
    hideLockScreenAmounts: false,
    mutedTripIds: [] as string[],
  };

  if (!existingData) {
    return {
      uid,
      displayName: safeFallbackName,
      locale: 'sk',
      theme: 'system',
      savedPayments: {},
      notificationPrefs: defaultNotificationPrefs,
      joinedTripIds,
      fcmTokens: {},
      updatedAtIso,
    };
  }

  const existingDisplayName =
    typeof existingData['displayName'] === 'string' ? existingData['displayName'].trim() : '';

  return {
    uid,
    ...(typeof existingData['displayName'] === 'string' && existingDisplayName.length > 0
      ? {}
      : { displayName: safeFallbackName }),
    ...(typeof existingData['locale'] === 'string' ? {} : { locale: 'sk' }),
    ...(typeof existingData['theme'] === 'string' ? {} : { theme: 'system' }),
    ...(isPlainObject(existingData['savedPayments']) ? {} : { savedPayments: {} }),
    ...(isPlainObject(existingData['notificationPrefs'])
      ? {}
      : { notificationPrefs: defaultNotificationPrefs }),
    ...(isPlainObject(existingData['fcmTokens']) ? {} : { fcmTokens: {} }),
    joinedTripIds,
    updatedAtIso,
  };
}

function assertInputObject(input: unknown): Record<string, unknown> {
  if (!isPlainObject(input)) {
    throw new RpcError('invalid-argument', 'Request payload must be a JSON object.');
  }
  return input;
}

function assertAuthenticatedUid(uid: unknown): string {
  if (typeof uid !== 'string' || uid.length > 128 || uid.trim().length === 0) {
    throw new RpcError('unauthenticated', 'Authenticated Firebase UID is required.');
  }
  const trimmed = uid.trim();
  if (FORBIDDEN_KEYS.has(trimmed) || trimmed.includes('/')) {
    throw new RpcError('invalid-argument', 'Invalid UID format.');
  }
  return trimmed;
}

function assertSafeDocId(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || value.length > 128 || value.trim().length === 0) {
    throw new RpcError('invalid-argument', `${fieldName} must be a non-empty identifier.`);
  }
  const trimmed = value.trim();
  if (FORBIDDEN_KEYS.has(trimmed) || !SAFE_DOC_ID_REGEX.test(trimmed)) {
    throw new RpcError('invalid-argument', `${fieldName} contains forbidden characters.`);
  }
  return trimmed;
}

function assertBoundedInviteSecret(value: unknown, minLength = 1): string {
  if (typeof value !== 'string') {
    throw new RpcError('invalid-argument', 'inviteSecret must be a string.');
  }
  if (value.length > MAX_INVITE_SECRET_LENGTH) {
    throw new RpcError(
      'invalid-argument',
      `inviteSecret must not exceed ${MAX_INVITE_SECRET_LENGTH} characters.`,
    );
  }
  const trimmed = value.trim();
  if (trimmed.length < minLength) {
    throw new RpcError(
      'invalid-argument',
      minLength > 1
        ? `Provided inviteSecret must be at least ${minLength} characters.`
        : 'inviteSecret is required.',
    );
  }
  if (minLength >= 16 && new Set(trimmed).size < 8) {
    throw new RpcError(
      'invalid-argument',
      'Provided inviteSecret has insufficient entropy (must contain at least 8 distinct characters).',
    );
  }
  return trimmed;
}

function nowMillis(options?: HandlerOptions): number {
  return options?.now ? options.now() : Date.now();
}

type TxOutcome<T> = { ok: true; value: T } | { ok: false; error: RpcError };

interface PinVerificationStepResult {
  ok: boolean;
  mutatedPinsDoc: boolean;
  error?: RpcError;
}

function checkPinLockoutState(
  pinsDoc: TripPinSecretsRecord,
  memberId: string,
  nowMs: number,
  scope: 'claim' | 'owner' = 'claim',
): RpcError | null {
  const entry = Object.prototype.hasOwnProperty.call(pinsDoc.pins, memberId)
    ? pinsDoc.pins[memberId]
    : undefined;

  if (!entry) {
    return new RpcError('failed-precondition', 'PIN secret is not configured for this member.');
  }

  const currentLockedUntilMs =
    scope === 'owner' ? (entry.ownerLockedUntilMs ?? 0) : entry.lockedUntilMs;
  const currentCumulativeStrangerFailures = entry.cumulativeStrangerFailures ?? 0;

  if (
    scope === 'claim' &&
    (entry.hardLockedStranger === true ||
      currentCumulativeStrangerFailures >= MAX_PIN_CUMULATIVE_STRANGER_FAILURES)
  ) {
    return new RpcError(
      'resource-exhausted',
      'PIN verification for new devices is permanently locked after too many failed attempts. Ask the profile owner or a Trip Admin to reset it.',
    );
  }

  if (currentLockedUntilMs > nowMs) {
    return new RpcError(
      'resource-exhausted',
      'Too many failed PIN attempts. Member PIN verification is temporarily locked for 15 minutes.',
    );
  }

  return null;
}

function evaluateAndRecordPinAttempt(
  pinsDoc: TripPinSecretsRecord,
  memberId: string,
  candidatePin: string | undefined,
  nowMs: number,
  nowIso: string,
  scope: 'claim' | 'owner' = 'claim',
): PinVerificationStepResult {
  const lockoutError = checkPinLockoutState(pinsDoc, memberId, nowMs, scope);
  if (lockoutError) {
    return {
      ok: false,
      mutatedPinsDoc: false,
      error: lockoutError,
    };
  }

  const entry = pinsDoc.pins[memberId]!;
  const currentFailedAttempts =
    scope === 'owner' ? (entry.ownerFailedAttempts ?? 0) : entry.failedAttempts;
  const currentLockedUntilMs =
    scope === 'owner' ? (entry.ownerLockedUntilMs ?? 0) : entry.lockedUntilMs;
  const currentCumulativeStrangerFailures = entry.cumulativeStrangerFailures ?? 0;

  const verified = verifyMemberPinConstantTime(
    candidatePin ?? '',
    entry.saltHex,
    entry.hashHex,
    entry.iterations,
  );
  if (!verified) {
    const priorAttempts =
      currentLockedUntilMs > 0 && nowMs >= currentLockedUntilMs ? 0 : currentFailedAttempts;
    const failedAttempts = priorAttempts + 1;
    const lockedUntilMs =
      failedAttempts >= MAX_PIN_FAILED_ATTEMPTS ? nowMs + PIN_LOCKOUT_DURATION_MS : 0;
    const nextCumulativeStranger =
      scope === 'claim' ? currentCumulativeStrangerFailures + 1 : currentCumulativeStrangerFailures;
    const nextHardLockedStranger =
      scope === 'claim'
        ? nextCumulativeStranger >= MAX_PIN_CUMULATIVE_STRANGER_FAILURES
        : Boolean(entry.hardLockedStranger);

    pinsDoc.pins[memberId] =
      scope === 'owner'
        ? {
            ...entry,
            ownerFailedAttempts: failedAttempts,
            ownerLockedUntilMs: lockedUntilMs,
            updatedAtIso: nowIso,
          }
        : {
            ...entry,
            failedAttempts,
            lockedUntilMs,
            cumulativeStrangerFailures: nextCumulativeStranger,
            hardLockedStranger: nextHardLockedStranger,
            updatedAtIso: nowIso,
          };

    const error =
      scope === 'claim' && nextHardLockedStranger
        ? new RpcError(
            'resource-exhausted',
            'PIN verification for new devices is permanently locked after 10 cumulative failed attempts. Ask the profile owner or a Trip Admin to reset it.',
          )
        : failedAttempts >= MAX_PIN_FAILED_ATTEMPTS
          ? new RpcError(
              'resource-exhausted',
              'PIN locked for 15 minutes after 5 failed attempts.',
            )
          : new RpcError('permission-denied', 'Invalid 4-digit PIN.');

    return {
      ok: false,
      mutatedPinsDoc: true,
      error,
    };
  }

  if (
    currentFailedAttempts !== 0 ||
    currentLockedUntilMs !== 0 ||
    (scope === 'claim' && (currentCumulativeStrangerFailures !== 0 || entry.hardLockedStranger))
  ) {
    pinsDoc.pins[memberId] =
      scope === 'owner'
        ? {
            ...entry,
            ownerFailedAttempts: 0,
            ownerLockedUntilMs: 0,
            updatedAtIso: nowIso,
          }
        : {
            ...entry,
            failedAttempts: 0,
            lockedUntilMs: 0,
            cumulativeStrangerFailures: 0,
            hardLockedStranger: false,
            updatedAtIso: nowIso,
          };
    return { ok: true, mutatedPinsDoc: true };
  }

  return { ok: true, mutatedPinsDoc: false };
}

// ---------------------------------------------------------------------------
// 1. handleCreateTripInvite
// ---------------------------------------------------------------------------

export interface CreateTripInviteInput {
  uid: string;
  tripId: string;
  inviteSecret?: string;
}

export interface CreateTripInviteOutput {
  tripId: string;
  inviteSecret: string;
}

export async function handleCreateTripInvite(
  store: BackendStoreAdapter,
  input: CreateTripInviteInput,
  options?: HandlerOptions,
): Promise<CreateTripInviteOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const tripId = assertSafeDocId(raw['tripId'], 'tripId');

  let secretToStore: string;
  if (raw['inviteSecret'] !== undefined) {
    secretToStore = assertBoundedInviteSecret(raw['inviteSecret'], 16);
  } else {
    secretToStore = generateInviteSecret(16);
  }

  const nowIso = new Date(nowMillis(options)).toISOString();
  const inviteSecretHash = hashInviteSecret(secretToStore);

  await store.runTransaction(async (tx) => {
    const trip = await tx.getTrip(tripId);
    if (!trip) {
      throw new RpcError('not-found', 'Trip not found.');
    }
    if (!trip.adminUids.includes(uid)) {
      throw new RpcError('permission-denied', 'Only a Trip Admin can initialize an invite secret.');
    }

    tx.setInviteSecret(tripId, {
      inviteSecretHash,
      updatedAtIso: nowIso,
      rotatedByUid: uid,
    });
  });

  return {
    tripId,
    inviteSecret: secretToStore,
  };
}

// ---------------------------------------------------------------------------
// 2. handlePreviewInvite
// ---------------------------------------------------------------------------

export interface PreviewInviteInput {
  uid: string;
  tripId: string;
  inviteSecret: string;
}

export interface PreviewInviteMemberSummary {
  id: string;
  nickname: string;
  isClaimed: boolean;
  isLocked: boolean;
  isClaimedByCaller: boolean;
  protectionMode: MemberProtectionMode;
  isInUse: boolean;
}

export interface PreviewInviteOutput {
  tripId: string;
  tripName: string;
  baseCurrency: SupportedCurrencyCode;
  isSettled: boolean;
  members: PreviewInviteMemberSummary[];
}

export async function handlePreviewInvite(
  store: BackendStoreAdapter,
  input: PreviewInviteInput,
): Promise<PreviewInviteOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const tripId = assertSafeDocId(raw['tripId'], 'tripId');
  const candidateSecret = assertBoundedInviteSecret(raw['inviteSecret'], 1);

  return store.runTransaction(async (tx) => {
    // Verify trip + inviteSecretHash FIRST before reading member documents (prevents read amplification)
    const trip = await tx.getTrip(tripId);
    const inviteDoc = await tx.getInviteSecret(tripId);

    if (
      !trip ||
      !inviteDoc ||
      !verifyInviteSecretConstantTime(candidateSecret, inviteDoc.inviteSecretHash)
    ) {
      throw new RpcError('permission-denied', 'Invalid or expired trip invite link.');
    }

    const allMembers = await tx.listMembers(tripId);

    const sanitizedMembers: PreviewInviteMemberSummary[] = allMembers
      .filter((m) => !m.isArchived)
      .map((m) => {
        const resolved = resolveCurrentMemberProtection(m);
        return {
          id: m.id,
          nickname: m.nickname,
          isClaimed: m.claimedByUids.length > 0,
          isLocked: Boolean(m.isLocked),
          isClaimedByCaller: m.claimedByUids.includes(uid),
          protectionMode: resolved.protectionMode,
          isInUse: m.claimedByUids.length > 0,
        };
      });

    return {
      tripId: trip.id,
      tripName: trip.name,
      baseCurrency: trip.baseCurrency,
      isSettled: Boolean(trip.isSettled),
      members: sanitizedMembers,
    };
  });
}

// ---------------------------------------------------------------------------
// 3. handleJoinTrip
// ---------------------------------------------------------------------------

export interface JoinTripInput {
  uid: string;
  tripId: string;
  inviteSecret: string;
  memberId?: string;
  newNickname?: string;
  pin?: string;
  /** Fail-closed token-derived flag: true strictly when caller has a non-anonymous auth provider */
  callerIsNonAnonymous?: boolean;
  /** Required when a non-anonymous Account locks an already-in-use 'open' slot and evicts other devices */
  confirmAccountTakeover?: boolean;
}

export interface JoinTripOutput {
  tripId: string;
  tripName: string;
  memberId: string;
  member: BackendMemberRecord;
  allowedUidsCount: number;
}

export async function handleJoinTrip(
  store: BackendStoreAdapter,
  input: JoinTripInput,
  options?: HandlerOptions,
): Promise<JoinTripOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const tripId = assertSafeDocId(raw['tripId'], 'tripId');
  const candidateSecret = assertBoundedInviteSecret(raw['inviteSecret'], 1);

  const rawMemberId = raw['memberId'];
  const rawNewNickname = raw['newNickname'];
  const rawPin = raw['pin'];
  const callerIsNonAnonymous = raw['callerIsNonAnonymous'] === true;
  const confirmAccountTakeover = raw['confirmAccountTakeover'] === true;

  if (rawMemberId !== undefined && typeof rawMemberId !== 'string') {
    throw new RpcError('invalid-argument', 'memberId must be a string when provided.');
  }
  if (rawNewNickname !== undefined && typeof rawNewNickname !== 'string') {
    throw new RpcError('invalid-argument', 'newNickname must be a string when provided.');
  }
  if (rawPin !== undefined && typeof rawPin !== 'string') {
    throw new RpcError('invalid-argument', 'pin must be a 4-digit string when provided.');
  }
  if (typeof rawPin === 'string' && rawPin.length > 0 && !isValidMemberPin(rawPin)) {
    throw new RpcError('invalid-argument', 'PIN must be exactly 4 digits (0000-9999).');
  }

  const hasMemberId = typeof rawMemberId === 'string' && rawMemberId.trim().length > 0;
  const hasNewNickname = typeof rawNewNickname === 'string' && rawNewNickname.trim().length > 0;

  if (hasMemberId === hasNewNickname) {
    throw new RpcError(
      'invalid-argument',
      'Provide exactly one of memberId (to claim existing member) or newNickname (to add a new member).',
    );
  }

  const targetMemberId = hasMemberId ? assertSafeDocId(rawMemberId, 'memberId') : undefined;
  let trimmedNickname: string | undefined;
  if (hasNewNickname && typeof rawNewNickname === 'string') {
    if (rawNewNickname.length > 160) {
      throw new RpcError('invalid-argument', 'newNickname must be between 1 and 40 characters.');
    }
    trimmedNickname = stripControlAndBidiChars(rawNewNickname);
    if (trimmedNickname.length < 1 || trimmedNickname.length > 40) {
      throw new RpcError('invalid-argument', 'newNickname must be between 1 and 40 characters.');
    }
  }

  const nowMs = nowMillis(options);
  const nowIso = new Date(nowMs).toISOString();

  const outcome = await store.runTransaction<TxOutcome<JoinTripOutput>>(async (tx) => {
    // --- STEP 1: READ & VERIFY INVITE SECRET FIRST (prevent read amplification) ---
    const trip = await tx.getTrip(tripId);
    const inviteDoc = await tx.getInviteSecret(tripId);

    if (
      !trip ||
      !inviteDoc ||
      !verifyInviteSecretConstantTime(candidateSecret, inviteDoc.inviteSecretHash)
    ) {
      throw new RpcError('permission-denied', 'Invalid or expired trip invite link.');
    }

    const alreadyInAllowed = trip.allowedUids.includes(uid);
    // Cheap early cap check for newNickname path (no eviction possible); claim paths check post-eviction
    if (!targetMemberId && !alreadyInAllowed && trip.allowedUids.length >= MAX_TRIP_ALLOWED_UIDS) {
      throw new RpcError(
        'resource-exhausted',
        `Trip has reached the maximum of ${MAX_TRIP_ALLOWED_UIDS} allowed participants.`,
      );
    }

    // --- STEP 2: SECONDARY READS (all strictly before any writes) ---
    const allMembers = await tx.listMembers(tripId);
    const existingMember = targetMemberId
      ? (allMembers.find((m) => m.id === targetMemberId) ?? (await tx.getMember(tripId, targetMemberId)))
      : null;
    const existingProt = existingMember ? requireValidMemberProtection(existingMember) : null;
    const pinsDoc =
      targetMemberId && existingProt && memberHasPin(existingProt.protectionMode)
        ? await tx.getPinSecrets(tripId)
        : { pins: {} };
    const existingPaymentProfile =
      targetMemberId && existingMember && existingMember.claimedByUids.length === 0
        ? await tx.getPaymentProfile(tripId, targetMemberId)
        : null;
    const existingJoinedTrips = await tx.getUserJoinedTripIds(uid);

    // Prevent single-UID multi-slot squatting across active members in the same trip
    const otherClaimedActiveMember = allMembers.find(
      (m) =>
        !m.isArchived &&
        m.claimedByUids.includes(uid) &&
        (!targetMemberId || m.id !== targetMemberId),
    );
    if (otherClaimedActiveMember) {
      throw new RpcError(
        'failed-precondition',
        'You have already claimed a member profile in this trip.',
      );
    }

    // --- VALIDATIONS ---
    const alreadyJoinedInProfile = existingJoinedTrips.includes(tripId);
    if (!alreadyJoinedInProfile && existingJoinedTrips.length >= MAX_USER_JOINED_TRIPS) {
      throw new RpcError(
        'resource-exhausted',
        `User profile has reached the maximum of ${MAX_USER_JOINED_TRIPS} joined trips.`,
      );
    }

    let resolvedMember: BackendMemberRecord;
    let pinsMutated = false;
    let candidateEvictUids: string[] = [];
    let activitySummary: string | null = null;

    if (targetMemberId) {
      if (!existingMember || existingMember.isArchived || !existingProt) {
        throw new RpcError('not-found', 'Target trip member does not exist or is archived.');
      }

      const alreadyClaimedByCaller = existingMember.claimedByUids.includes(uid);
      const currentMode = existingProt.protectionMode;

      if (currentMode === 'account') {
        if (existingProt.accountOwnerUid !== uid) {
          throw new RpcError(
            'permission-denied',
            'ACCOUNT_LOCKED: This profile is linked to an account. Log in with that account to continue.',
          );
        }
        resolvedMember = applyProtection(existingMember, 'account', uid, [uid]);
      } else if (currentMode === 'open') {
        const otherOpenClaimants = existingMember.claimedByUids.filter((u) => u !== uid);
        if (callerIsNonAnonymous) {
          if (otherOpenClaimants.length > 0 && !confirmAccountTakeover) {
            throw new RpcError(
              'failed-precondition',
              'OPEN_SLOT_CONFIRM_TAKEOVER_REQUIRED: This name is currently in use on another device. Confirm locking it to your account.',
            );
          }
          candidateEvictUids = otherOpenClaimants;
          resolvedMember = applyProtection(existingMember, 'account', uid, [uid]);
          if (otherOpenClaimants.length > 0) {
            activitySummary = `${resolvedMember.nickname} (locked to account)`;
          }
        } else {
          // Open Guest re-entry: freely re-enterable with bounded FIFO rotation (<= 3 devices),
          // always preserving the calling UID even on legacy 4–5 claimant unlocked docs (R2-03).
          const rawNextClaimed = alreadyClaimedByCaller
            ? existingMember.claimedByUids
            : [...existingMember.claimedByUids, uid];
          const trimmed = trimOpenClaimantsPreservingCaller(rawNextClaimed, uid);
          candidateEvictUids = trimmed.evictedUids;
          resolvedMember = applyProtection(existingMember, 'open', null, trimmed.keptClaimed);
        }
      } else {
        // currentMode === 'pin' || currentMode === 'account_pin'
        if (!alreadyClaimedByCaller) {
          if (
            currentMode === 'pin' &&
            existingMember.claimedByUids.length >= MAX_MEMBER_CLAIMED_UIDS
          ) {
            throw new RpcError(
              'resource-exhausted',
              `Member profile has reached the maximum of ${MAX_MEMBER_CLAIMED_UIDS} linked devices.`,
            );
          }
          if (typeof rawPin !== 'string' || rawPin.trim().length === 0) {
            throw new RpcError(
              'failed-precondition',
              'PIN_REQUIRED: This member profile is protected by a 4-digit PIN. Enter the PIN to continue.',
            );
          }
          const pinStep = evaluateAndRecordPinAttempt(
            pinsDoc,
            targetMemberId,
            rawPin,
            nowMs,
            nowIso,
          );
          if (!pinStep.ok) {
            if (pinStep.mutatedPinsDoc) {
              tx.setPinSecrets(tripId, pinsDoc);
            }
            return {
              ok: false,
              error:
                pinStep.error ??
                new RpcError('permission-denied', 'Failed to verify member PIN.'),
            };
          }
          pinsMutated = pinStep.mutatedPinsDoc;
          activitySummary = `${existingMember.nickname} (new device linked via PIN)`;
        }

        let nextClaimedByUids = alreadyClaimedByCaller
          ? existingMember.claimedByUids
          : [...existingMember.claimedByUids, uid];

        if (
          currentMode === 'account_pin' &&
          nextClaimedByUids.length > MAX_MEMBER_CLAIMED_UIDS &&
          existingProt.accountOwnerUid
        ) {
          // Rotate out oldest non-owner temporary PIN device while preserving accountOwnerUid
          const ownerUid = existingProt.accountOwnerUid;
          const nonOwnerUids = nextClaimedByUids.filter((u) => u !== ownerUid);
          const maxNonOwners = MAX_MEMBER_CLAIMED_UIDS - 1;
          const overflow = nonOwnerUids.length - maxNonOwners;
          if (overflow > 0) {
            candidateEvictUids = nonOwnerUids.slice(0, overflow).filter((u) => u !== uid);
            const keptNonOwners = nonOwnerUids.slice(overflow);
            nextClaimedByUids = [ownerUid, ...keptNonOwners];
          }
        }

        // Rule 5: Non-anonymous caller joining a 'pin' slot via PIN stays a PIN claimant
        // without silently stealing accountOwnerUid.
        resolvedMember = applyProtection(
          existingMember,
          currentMode,
          existingProt.accountOwnerUid,
          nextClaimedByUids,
        );
      }
    } else {
      const activeMembersCount = allMembers.filter((m) => !m.isArchived).length;
      if (activeMembersCount >= MAX_ACTIVE_TRIP_MEMBERS) {
        throw new RpcError(
          'resource-exhausted',
          `Trip has reached the maximum of ${MAX_ACTIVE_TRIP_MEMBERS} active members.`,
        );
      }
      if (allMembers.length >= MAX_TOTAL_TRIP_MEMBERS) {
        throw new RpcError(
          'resource-exhausted',
          `Trip has reached the maximum of ${MAX_TOTAL_TRIP_MEMBERS} total member records.`,
        );
      }
      const createdMemberId = generateEntityId('member');
      const createdMode: MemberProtectionMode = callerIsNonAnonymous ? 'account' : 'open';
      resolvedMember = applyProtection(
        {
          id: createdMemberId,
          nickname: trimmedNickname ?? 'Member',
          claimedByUids: [uid],
          isLocked: false,
          isArchived: false,
          createdAtIso: nowIso,
        },
        createdMode,
        callerIsNonAnonymous ? uid : null,
        [uid],
      );
    }

    // Compute evictions & pre-read evicted users' joinedTripIds STRICTLY BEFORE any writes
    const evictionPlan =
      candidateEvictUids.length > 0 && targetMemberId
        ? computeEffectiveTripEvictions({
            trip,
            allMembers,
            excludedMemberId: targetMemberId,
            candidateEvictUids,
          })
        : {
            effectiveEvictedUids: [] as string[],
            nextAllowedUids: trip.allowedUids,
            nextAdminUids: trip.adminUids,
          };

    const nextAllowedUids = evictionPlan.nextAllowedUids.includes(uid)
      ? evictionPlan.nextAllowedUids
      : [...evictionPlan.nextAllowedUids, uid];
    if (nextAllowedUids.length > MAX_TRIP_ALLOWED_UIDS) {
      throw new RpcError(
        'resource-exhausted',
        `Trip has reached the maximum of ${MAX_TRIP_ALLOWED_UIDS} allowed participants.`,
      );
    }

    const evictedJoinedMap = new Map<string, string[]>();
    for (const evictedUid of evictionPlan.effectiveEvictedUids) {
      if (evictedUid === uid) continue;
      evictedJoinedMap.set(evictedUid, await tx.getUserJoinedTripIds(evictedUid));
    }

    // --- ALL WRITES ---
    if (pinsMutated) {
      tx.setPinSecrets(tripId, pinsDoc);
    }

    tx.setMember(tripId, resolvedMember);

    if (activitySummary) {
      tx.appendActivity(tripId, {
        id: generateEntityId('act'),
        tripId,
        action: 'member_renamed',
        actorMemberId: resolvedMember.id,
        actorUid: uid,
        summaryText: activitySummary,
        createdAtIso: nowIso,
      });
    }

    if (
      targetMemberId &&
      existingMember &&
      existingMember.claimedByUids.length === 0 &&
      existingPaymentProfile
    ) {
      // Defense-in-depth: an unclaimed member slot can never legitimately retain a prior payment profile
      tx.deletePaymentProfile(tripId, targetMemberId);
    }

    for (const evictedUid of evictionPlan.effectiveEvictedUids) {
      if (evictedUid === uid) continue;
      const prevJoined = evictedJoinedMap.get(evictedUid) ?? [];
      if (prevJoined.includes(tripId)) {
        tx.setUserJoinedTripIds(
          evictedUid,
          prevJoined.filter((id) => id !== tripId),
          nowIso,
        );
      }
    }

    const updatedTrip: BackendTripRecord = {
      ...trip,
      allowedUids: nextAllowedUids,
      adminUids: evictionPlan.nextAdminUids,
      updatedAtIso: nowIso,
    };
    tx.setTrip(updatedTrip);

    const nextJoinedTrips = alreadyJoinedInProfile
      ? existingJoinedTrips
      : [...existingJoinedTrips, tripId];
    tx.setUserJoinedTripIds(uid, nextJoinedTrips, nowIso);

    return {
      ok: true,
      value: {
        tripId,
        tripName: trip.name,
        memberId: resolvedMember.id,
        member: resolvedMember,
        allowedUidsCount: nextAllowedUids.length,
      },
    };
  });

  if (!outcome.ok) {
    throw outcome.error;
  }
  return outcome.value;
}

// ---------------------------------------------------------------------------
// 4. handleVerifyOrSetPin
// ---------------------------------------------------------------------------

export type PinOperationMode = 'set' | 'verify-claim' | 'disable' | 'admin-reset';

export interface VerifyOrSetPinInput {
  uid: string;
  tripId: string;
  memberId: string;
  mode: PinOperationMode;
  pin?: string;
  currentPin?: string;
  /** Required when locking an 'open' slot to 'pin' while other devices also claim the slot */
  confirmEvictOtherDevices?: boolean;
}

export interface VerifyOrSetPinOutput {
  tripId: string;
  memberId: string;
  isLocked: boolean;
  protectionMode: MemberProtectionMode;
  claimedByUids: string[];
  paymentProfileCleared: boolean;
}

export async function handleVerifyOrSetPin(
  store: BackendStoreAdapter,
  input: VerifyOrSetPinInput,
  options?: HandlerOptions,
): Promise<VerifyOrSetPinOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const tripId = assertSafeDocId(raw['tripId'], 'tripId');
  const memberId = assertSafeDocId(raw['memberId'], 'memberId');
  const mode = raw['mode'];
  const rawPin = raw['pin'];
  const rawCurrentPin = raw['currentPin'];
  const confirmEvictOtherDevices = raw['confirmEvictOtherDevices'] === true;

  if (
    mode !== 'set' &&
    mode !== 'verify-claim' &&
    mode !== 'disable' &&
    mode !== 'admin-reset'
  ) {
    throw new RpcError('invalid-argument', 'Invalid PIN operation mode.');
  }

  if (rawPin !== undefined && typeof rawPin !== 'string') {
    throw new RpcError('invalid-argument', 'PIN must be a 4-digit string.');
  }
  if (rawCurrentPin !== undefined && typeof rawCurrentPin !== 'string') {
    throw new RpcError('invalid-argument', 'currentPin must be a 4-digit string.');
  }

  // Pre-check 4-digit PIN format BEFORE opening any Firestore transaction.
  // For `disable`, allow omitted `currentPin` pre-TX so `accountOwnerUid` can waive it in-TX.
  if (mode === 'set' && !isValidMemberPin(rawPin)) {
    throw new RpcError('invalid-argument', 'New PIN must be exactly 4 digits (0000-9999).');
  }
  if (mode === 'set' && rawCurrentPin !== undefined && !isValidMemberPin(rawCurrentPin)) {
    throw new RpcError('invalid-argument', 'Current PIN must be exactly 4 digits (0000-9999).');
  }
  if (mode === 'verify-claim' && !isValidMemberPin(rawPin)) {
    throw new RpcError('invalid-argument', 'PIN must be exactly 4 digits (0000-9999).');
  }
  const disableCandidatePin = rawCurrentPin ?? rawPin;
  if (mode === 'disable' && disableCandidatePin !== undefined && !isValidMemberPin(disableCandidatePin)) {
    throw new RpcError('invalid-argument', 'Current PIN must be exactly 4 digits (0000-9999).');
  }

  const nowMs = nowMillis(options);
  const nowIso = new Date(nowMs).toISOString();

  const outcome = await store.runTransaction<TxOutcome<VerifyOrSetPinOutput>>(async (tx) => {
    // --- AUTHZ READ FIRST (Zero read amplification for non-members: P2-1) ---
    const trip = await tx.getTrip(tripId);
    if (!trip) {
      throw new RpcError('not-found', 'Trip not found.');
    }
    if (!trip.allowedUids.includes(uid)) {
      throw new RpcError('permission-denied', 'Caller is not a member of this trip.');
    }
    if (mode === 'admin-reset' && !trip.adminUids.includes(uid)) {
      throw new RpcError('permission-denied', 'Only a Trip Admin can perform admin-reset on a PIN.');
    }

    // --- SUBCOLLECTION READS STRICTLY AFTER AUTHZ ---
    const member = await tx.getMember(tripId, memberId);
    const pinsDoc = await tx.getPinSecrets(tripId);
    // Defer listMembers (up to 110 reads) until actually needed AFTER PIN lockout checks (P3-7).
    let cachedAllMembers: BackendMemberRecord[] | null = null;
    const getAllMembers = async (): Promise<BackendMemberRecord[]> => {
      if (!cachedAllMembers) {
        cachedAllMembers = await tx.listMembers(tripId);
      }
      return cachedAllMembers;
    };
    const existingPaymentProfile =
      mode === 'admin-reset' || mode === 'disable'
        ? await tx.getPaymentProfile(tripId, memberId)
        : null;

    if (!member || member.isArchived) {
      throw new RpcError('not-found', 'Member not found or archived.');
    }
    const currentProt = requireValidMemberProtection(member);
    const currentMode = currentProt.protectionMode;
    const isAccountOwnerCaller = Boolean(
      currentProt.accountOwnerUid && currentProt.accountOwnerUid === uid,
    );

    const readEvicteeJoinedMap = async (candidateEvictUids: string[]) => {
      if (candidateEvictUids.length === 0) {
        return {
          plan: {
            effectiveEvictedUids: [] as string[],
            nextAllowedUids: trip.allowedUids,
            nextAdminUids: trip.adminUids,
          },
          joinedMap: new Map<string, string[]>(),
        };
      }
      const allMembers = await getAllMembers();
      const plan = computeEffectiveTripEvictions({
        trip,
        allMembers,
        excludedMemberId: memberId,
        candidateEvictUids,
      });
      const joinedMap = new Map<string, string[]>();
      for (const evictedUid of plan.effectiveEvictedUids) {
        if (evictedUid === uid) continue;
        joinedMap.set(evictedUid, await tx.getUserJoinedTripIds(evictedUid));
      }
      return { plan, joinedMap };
    };

    const applyEvicteeJoinedWrites = (
      effectiveEvictedUids: readonly string[],
      joinedMap: Map<string, string[]>,
    ) => {
      for (const evictedUid of effectiveEvictedUids) {
        if (evictedUid === uid) continue;
        const prevJoined = joinedMap.get(evictedUid) ?? [];
        if (prevJoined.includes(tripId)) {
          tx.setUserJoinedTripIds(
            evictedUid,
            prevJoined.filter((id) => id !== tripId),
            nowIso,
          );
        }
      }
    };

    if (mode === 'set') {
      if (!isEffectiveMemberOwner(member, uid)) {
        throw new RpcError(
          'permission-denied',
          'Only the effective owner of this member profile can set its PIN.',
        );
      }

      // Account owner changing an existing 'account_pin' waives currentPin; anonymous 'pin' requires it
      if (
        memberHasPin(currentMode) &&
        !isAccountOwnerCaller &&
        Object.prototype.hasOwnProperty.call(pinsDoc.pins, memberId)
      ) {
        const verifyCurrent = evaluateAndRecordPinAttempt(
          pinsDoc,
          memberId,
          rawCurrentPin,
          nowMs,
          nowIso,
          'owner',
        );
        if (!verifyCurrent.ok) {
          if (verifyCurrent.mutatedPinsDoc) {
            tx.setPinSecrets(tripId, pinsDoc);
          }
          return {
            ok: false,
            error:
              verifyCurrent.error ??
              new RpcError('permission-denied', 'Current PIN verification failed.'),
          };
        }
      }

      if (isWeakFourDigitPin(rawPin!)) {
        throw new RpcError(
          'invalid-argument',
          'WEAK_PIN: Choose a less predictable 4-digit PIN (avoid 0000, 1111, 1234, sequences, or recent years).',
        );
      }

      let candidateEvictUids: string[] = [];
      let nextClaimed = member.claimedByUids;
      let activitySummary: string | null = null;
      if (currentMode === 'open') {
        const otherClaimants = member.claimedByUids.filter((u) => u !== uid);
        if (otherClaimants.length > 0 && !confirmEvictOtherDevices) {
          throw new RpcError(
            'failed-precondition',
            'OPEN_SLOT_CONFIRM_EVICT_REQUIRED: Other devices are using this name. Confirm locking it with a PIN and disconnecting them.',
          );
        }
        if (otherClaimants.length > 0) {
          candidateEvictUids = otherClaimants;
          nextClaimed = [uid];
          activitySummary = `${member.nickname} (locked with PIN)`;
        }
      } else if (currentMode === 'account_pin' && isAccountOwnerCaller) {
        const tempPinUids = member.claimedByUids.filter((u) => u !== uid);
        if (tempPinUids.length > 0) {
          candidateEvictUids = tempPinUids;
          nextClaimed = [uid];
        }
      }

      const { plan, joinedMap } = await readEvicteeJoinedMap(candidateEvictUids);

      const hashed = hashMemberPin(rawPin!);
      const nextMode: MemberProtectionMode = isAccountProtected(currentMode)
        ? 'account_pin'
        : 'pin';
      pinsDoc.pins[memberId] = {
        saltHex: hashed.saltHex,
        hashHex: hashed.hashHex,
        iterations: hashed.iterations,
        failedAttempts: 0,
        lockedUntilMs: 0,
        cumulativeStrangerFailures: 0,
        hardLockedStranger: false,
        ownerFailedAttempts: 0,
        ownerLockedUntilMs: 0,
        pinSetByUid: isAccountProtected(nextMode) ? (currentProt.accountOwnerUid ?? uid) : uid,
        updatedAtIso: nowIso,
      };

      const updatedMember: BackendMemberRecord = applyProtection(
        member,
        nextMode,
        currentProt.accountOwnerUid,
        nextClaimed,
      );

      tx.setPinSecrets(tripId, pinsDoc);
      tx.setMember(tripId, updatedMember);
      applyEvicteeJoinedWrites(plan.effectiveEvictedUids, joinedMap);
      if (activitySummary) {
        tx.appendActivity(tripId, {
          id: generateEntityId('act'),
          tripId,
          action: 'member_renamed',
          actorMemberId: updatedMember.id,
          actorUid: uid,
          summaryText: activitySummary,
          createdAtIso: nowIso,
        });
      }
      tx.setTrip({
        ...trip,
        allowedUids: plan.nextAllowedUids,
        adminUids: plan.nextAdminUids,
        updatedAtIso: nowIso,
      });

      return {
        ok: true,
        value: {
          tripId,
          memberId,
          isLocked: true,
          protectionMode: nextMode,
          claimedByUids: updatedMember.claimedByUids,
          paymentProfileCleared: false,
        },
      };
    }

    if (mode === 'verify-claim') {
      if (!memberHasPin(currentMode)) {
        throw new RpcError('failed-precondition', 'Member profile is not PIN-locked.');
      }

      const alreadyClaimed = member.claimedByUids.includes(uid);
      if (
        !alreadyClaimed &&
        currentMode === 'pin' &&
        member.claimedByUids.length >= MAX_MEMBER_CLAIMED_UIDS
      ) {
        throw new RpcError(
          'resource-exhausted',
          `Member profile has reached the maximum of ${MAX_MEMBER_CLAIMED_UIDS} linked devices.`,
        );
      }

      // Check lockout BEFORE listMembers (preserves locked-out read savings),
      // then check other-member claim BEFORE evaluating PIN so an existing trip member
      // cannot probe another member's PIN or burn their lockout counter (R2-07).
      const lockoutErr = checkPinLockoutState(pinsDoc, memberId, nowMs, 'claim');
      if (lockoutErr) {
        return { ok: false, error: lockoutErr };
      }

      if (!alreadyClaimed) {
        const allMembers = await getAllMembers();
        const otherClaimedActive = allMembers.find(
          (m) => !m.isArchived && m.id !== memberId && m.claimedByUids.includes(uid),
        );
        if (otherClaimedActive) {
          throw new RpcError(
            'failed-precondition',
            'This account has already claimed another active member profile in this trip.',
          );
        }
      }

      const verifyStep = evaluateAndRecordPinAttempt(pinsDoc, memberId, rawPin, nowMs, nowIso);
      if (!verifyStep.ok) {
        if (verifyStep.mutatedPinsDoc) {
          tx.setPinSecrets(tripId, pinsDoc);
        }
        return {
          ok: false,
          error: verifyStep.error ?? new RpcError('permission-denied', 'Invalid 4-digit PIN.'),
        };
      }

      let nextClaimedByUids = alreadyClaimed
        ? member.claimedByUids
        : [...member.claimedByUids, uid];
      let candidateEvictUids: string[] = [];

      if (
        currentMode === 'account_pin' &&
        nextClaimedByUids.length > MAX_MEMBER_CLAIMED_UIDS &&
        currentProt.accountOwnerUid
      ) {
        const ownerUid = currentProt.accountOwnerUid;
        const nonOwners = nextClaimedByUids.filter((u) => u !== ownerUid);
        const overflow = nonOwners.length - (MAX_MEMBER_CLAIMED_UIDS - 1);
        if (overflow > 0) {
          candidateEvictUids = nonOwners.slice(0, overflow).filter((u) => u !== uid);
          nextClaimedByUids = [ownerUid, ...nonOwners.slice(overflow)];
        }
      }

      const { plan, joinedMap } = await readEvicteeJoinedMap(candidateEvictUids);

      if (verifyStep.mutatedPinsDoc) {
        tx.setPinSecrets(tripId, pinsDoc);
      }
      const updatedMember: BackendMemberRecord = applyProtection(
        member,
        currentMode,
        currentProt.accountOwnerUid,
        nextClaimedByUids,
      );
      tx.setMember(tripId, updatedMember);
      applyEvicteeJoinedWrites(plan.effectiveEvictedUids, joinedMap);
      if (!alreadyClaimed) {
        tx.setTrip({
          ...trip,
          allowedUids: plan.nextAllowedUids,
          adminUids: plan.nextAdminUids,
          updatedAtIso: nowIso,
        });
      }

      return {
        ok: true,
        value: {
          tripId,
          memberId,
          isLocked: true,
          protectionMode: currentMode,
          claimedByUids: nextClaimedByUids,
          paymentProfileCleared: false,
        },
      };
    }

    if (mode === 'disable') {
      if (!isEffectiveMemberOwner(member, uid)) {
        throw new RpcError(
          'permission-denied',
          'Only the effective owner of this member profile can disable its PIN.',
        );
      }
      if (!memberHasPin(currentMode)) {
        throw new RpcError('failed-precondition', 'Member PIN lock is already disabled.');
      }

      // Account owner waives currentPin; anonymous 'pin' MUST verify currentPin
      if (!isAccountOwnerCaller) {
        if (!isValidMemberPin(disableCandidatePin)) {
          throw new RpcError('invalid-argument', 'Current PIN must be exactly 4 digits (0000-9999).');
        }
        const verifyStep = evaluateAndRecordPinAttempt(
          pinsDoc,
          memberId,
          disableCandidatePin,
          nowMs,
          nowIso,
          'owner',
        );
        if (!verifyStep.ok) {
          if (verifyStep.mutatedPinsDoc) {
            tx.setPinSecrets(tripId, pinsDoc);
          }
          return {
            ok: false,
            error: verifyStep.error ?? new RpcError('permission-denied', 'Invalid current PIN.'),
          };
        }
      }

      const nextMode: MemberProtectionMode = isAccountProtected(currentMode) ? 'account' : 'open';
      let nextClaimed: string[];
      let candidateEvictUids: string[] = [];

      if (nextMode === 'account' && currentProt.accountOwnerUid) {
        const ownerUid = currentProt.accountOwnerUid;
        candidateEvictUids = member.claimedByUids.filter((u) => u !== ownerUid);
        nextClaimed = [ownerUid];
      } else {
        if (member.claimedByUids.length > MAX_OPEN_MEMBER_CLAIMED_UIDS) {
          const others = member.claimedByUids.filter((u) => u !== uid);
          const keptOthers = others.slice(-(MAX_OPEN_MEMBER_CLAIMED_UIDS - 1));
          const keptSet = new Set([uid, ...keptOthers]);
          candidateEvictUids = member.claimedByUids.filter((u) => !keptSet.has(u));
          nextClaimed = member.claimedByUids.filter((u) => keptSet.has(u));
        } else {
          nextClaimed = member.claimedByUids;
        }
      }

      const { plan, joinedMap } = await readEvicteeJoinedMap(candidateEvictUids);

      delete pinsDoc.pins[memberId];
      const updatedMember: BackendMemberRecord = applyProtection(
        member,
        nextMode,
        currentProt.accountOwnerUid,
        nextClaimed,
      );

      tx.setPinSecrets(tripId, pinsDoc);
      tx.setMember(tripId, updatedMember);
      applyEvicteeJoinedWrites(plan.effectiveEvictedUids, joinedMap);

      let paymentProfileCleared = false;
      if (nextMode === 'open' && existingPaymentProfile !== null) {
        tx.deletePaymentProfile(tripId, memberId);
        paymentProfileCleared = true;
      }

      tx.setTrip({
        ...trip,
        allowedUids: plan.nextAllowedUids,
        adminUids: plan.nextAdminUids,
        updatedAtIso: nowIso,
      });

      return {
        ok: true,
        value: {
          tripId,
          memberId,
          isLocked: false,
          protectionMode: nextMode,
          claimedByUids: updatedMember.claimedByUids,
          paymentProfileCleared,
        },
      };
    }

    // mode === 'admin-reset'
    if (!trip.adminUids.includes(uid)) {
      throw new RpcError('permission-denied', 'Only a Trip Admin can perform an emergency PIN reset.');
    }
    // Protect original trip creator (adminUids[0]) from co-admin PIN/IBAN reset BEFORE checking PIN state (P3-2)
    const creatorUid = trip.adminUids[0];
    if (
      creatorUid &&
      (currentProt.accountOwnerUid === creatorUid || member.claimedByUids.includes(creatorUid)) &&
      uid !== creatorUid
    ) {
      throw new RpcError(
        'permission-denied',
        'Co-admins cannot perform an emergency PIN reset on the original trip creator.',
      );
    }
    if (!memberHasPin(currentMode)) {
      throw new RpcError(
        'failed-precondition',
        'Admin PIN reset is only allowed on PIN-locked member profiles.',
      );
    }

    const nextMode: MemberProtectionMode = isAccountProtected(currentMode) ? 'account' : 'open';
    let nextClaimed: string[];
    let candidateEvictUids: string[];

    if (nextMode === 'account' && currentProt.accountOwnerUid) {
      // On 'account_pin': strip PIN, evict temp PIN guests, PRESERVE Account owner & paymentProfiles!
      const ownerUid = currentProt.accountOwnerUid;
      candidateEvictUids = member.claimedByUids.filter((u) => u !== ownerUid);
      nextClaimed = [ownerUid];
    } else {
      // Never evict the calling Trip Admin if they are among the claimed UIDs.
      const trimmed = trimOpenClaimantsPreservingCaller(member.claimedByUids, uid);
      candidateEvictUids = trimmed.evictedUids;
      nextClaimed = trimmed.keptClaimed;
    }

    const { plan, joinedMap } = await readEvicteeJoinedMap(candidateEvictUids);

    delete pinsDoc.pins[memberId];
    const updatedMember: BackendMemberRecord = applyProtection(
      member,
      nextMode,
      currentProt.accountOwnerUid,
      nextClaimed,
    );

    tx.setPinSecrets(tripId, pinsDoc);
    tx.setMember(tripId, updatedMember);
    applyEvicteeJoinedWrites(plan.effectiveEvictedUids, joinedMap);
    tx.setTrip({
      ...trip,
      allowedUids: plan.nextAllowedUids,
      adminUids: plan.nextAdminUids,
      updatedAtIso: nowIso,
    });

    let paymentProfileCleared = false;
    if (nextMode === 'open' && existingPaymentProfile !== null) {
      tx.deletePaymentProfile(tripId, memberId);
      paymentProfileCleared = true;
    }

    return {
      ok: true,
      value: {
        tripId,
        memberId,
        isLocked: false,
        protectionMode: nextMode,
        claimedByUids: updatedMember.claimedByUids,
        paymentProfileCleared,
      },
    };
  });

  if (!outcome.ok) {
    throw outcome.error;
  }
  return outcome.value;
}

// ---------------------------------------------------------------------------
// 5. handleRotateInviteSecret
// ---------------------------------------------------------------------------

export interface RotateInviteSecretInput {
  uid: string;
  tripId: string;
}

export interface RotateInviteSecretOutput {
  tripId: string;
  inviteSecret: string;
}

export async function handleRotateInviteSecret(
  store: BackendStoreAdapter,
  input: RotateInviteSecretInput,
  options?: HandlerOptions,
): Promise<RotateInviteSecretOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const tripId = assertSafeDocId(raw['tripId'], 'tripId');

  const freshSecret = generateInviteSecret(16);
  const freshHash = hashInviteSecret(freshSecret);
  const nowIso = new Date(nowMillis(options)).toISOString();

  await store.runTransaction(async (tx) => {
    const trip = await tx.getTrip(tripId);
    if (!trip) {
      throw new RpcError('not-found', 'Trip not found.');
    }
    if (!trip.adminUids.includes(uid)) {
      throw new RpcError('permission-denied', 'Only a Trip Admin can rotate the invite link.');
    }

    tx.setInviteSecret(tripId, {
      inviteSecretHash: freshHash,
      updatedAtIso: nowIso,
      rotatedByUid: uid,
    });
    tx.setTrip({
      ...trip,
      updatedAtIso: nowIso,
    });
  });

  return {
    tripId,
    inviteSecret: freshSecret,
  };
}

// ---------------------------------------------------------------------------
// 6. handleMergeMembers
// ---------------------------------------------------------------------------

export interface MergeMembersInput {
  uid: string;
  tripId: string;
  sourceMemberId: string;
  targetMemberId: string;
}

export interface MergeMembersOutput {
  tripId: string;
  sourceMemberId: string;
  targetMemberId: string;
  mergedClaimedByUids: string[];
  touchedExpenseIds: string[];
}

function hasValidExpenseSplitMap(
  splitsBase: unknown,
  baseAmountMinor: unknown,
): splitsBase is Record<string, number> {
  if (!isPlainObject(splitsBase)) return false;
  if (typeof baseAmountMinor !== 'number' || !Number.isInteger(baseAmountMinor) || baseAmountMinor <= 0) {
    return false;
  }
  const entries = Object.entries(splitsBase);
  if (entries.length === 0 || entries.length > 50) return false;
  let sum = 0;
  for (const [, val] of entries) {
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0) {
      return false;
    }
    sum += val;
  }
  return sum === baseAmountMinor;
}

export async function handleMergeMembers(
  store: BackendStoreAdapter,
  input: MergeMembersInput,
  options?: HandlerOptions,
): Promise<MergeMembersOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const tripId = assertSafeDocId(raw['tripId'], 'tripId');
  const sourceMemberId = assertSafeDocId(raw['sourceMemberId'], 'sourceMemberId');
  const targetMemberId = assertSafeDocId(raw['targetMemberId'], 'targetMemberId');

  if (sourceMemberId === targetMemberId) {
    throw new RpcError('invalid-argument', 'Cannot merge a member into itself.');
  }

  const nowIso = new Date(nowMillis(options)).toISOString();

  return store.runTransaction(async (tx) => {
    // --- AUTHZ READ FIRST (Zero read amplification / lock contention for non-admins: P2-1) ---
    const trip = await tx.getTrip(tripId);
    if (!trip) {
      throw new RpcError('not-found', 'Trip not found.');
    }
    if (!trip.adminUids.includes(uid)) {
      throw new RpcError('permission-denied', 'Only a Trip Admin can merge members.');
    }

    // --- SUBCOLLECTION READS STRICTLY AFTER ADMIN AUTHZ ---
    const members = await tx.listMembers(tripId);
    const pinsDoc = await tx.getPinSecrets(tripId);
    const sourcePaymentProfile = await tx.getPaymentProfile(tripId, sourceMemberId);
    const targetPaymentProfile = await tx.getPaymentProfile(tripId, targetMemberId);
    const subgroups = await tx.listSubgroups(tripId);
    const expenses = await tx.listExpenses(tripId);

    // Fail closed if trip exceeds single-transaction merge read caps instead of silently stranding balances (P2-2 / P2-6)
    if (expenses.length > 500) {
      throw new RpcError(
        'failed-precondition',
        'LEDGER_TOO_LARGE_FOR_MERGE: Trip exceeds 500 expenses and cannot be merged in a single atomic transaction.',
      );
    }
    if (subgroups.length > 100) {
      throw new RpcError(
        'failed-precondition',
        'SUBGROUPS_TOO_LARGE_FOR_MERGE: Trip exceeds 100 subgroups and cannot be merged in a single atomic transaction.',
      );
    }

    const sourceMember = members.find((m) => m.id === sourceMemberId);
    const targetMember = members.find((m) => m.id === targetMemberId);

    if (!sourceMember || !targetMember) {
      throw new RpcError('not-found', 'Source or target member does not exist.');
    }
    if (sourceMember.isArchived || targetMember.isArchived) {
      throw new RpcError('failed-precondition', 'Cannot merge an already archived member.');
    }
    // Protect original trip creator (adminUids[0]) from being archived/merged away by a co-admin (P3-2)
    const creatorUid = trip.adminUids[0];
    const sourceProt = requireValidMemberProtection(sourceMember);
    const targetProt = requireValidMemberProtection(targetMember);

    if (
      creatorUid &&
      (sourceProt.accountOwnerUid === creatorUid || sourceMember.claimedByUids.includes(creatorUid)) &&
      uid !== creatorUid
    ) {
      throw new RpcError(
        'permission-denied',
        'Co-admins cannot merge or archive the original trip creator.',
      );
    }

    const sourceUids = sourceMember.claimedByUids;
    const targetUids = targetMember.claimedByUids;
    const sourceHasNewUidsForTarget = sourceUids.some((u) => !targetUids.includes(u));
    const targetHasNewUidsForSource = targetUids.some((u) => !sourceUids.includes(u));

    if (
      sourceUids.length > 0 &&
      targetUids.length > 0 &&
      sourceHasNewUidsForTarget &&
      targetHasNewUidsForSource
    ) {
      throw new RpcError(
        'failed-precondition',
        'Cannot merge two members claimed by different user accounts.',
      );
    }

    if (isMemberProtected(targetProt.protectionMode) && sourceHasNewUidsForTarget) {
      throw new RpcError(
        'failed-precondition',
        'Cannot inject additional account UIDs into a protected member via merge.',
      );
    }

    if (isMemberProtected(sourceProt.protectionMode)) {
      if (isAccountProtected(sourceProt.protectionMode)) {
        if (
          !isAccountProtected(targetProt.protectionMode) ||
          targetProt.accountOwnerUid !== sourceProt.accountOwnerUid
        ) {
          throw new RpcError(
            'failed-precondition',
            'Cannot merge an account-owned source member into an unowned or differently owned member.',
          );
        }
      } else if (!isMemberProtected(targetProt.protectionMode) || targetHasNewUidsForSource) {
        throw new RpcError(
          'failed-precondition',
          'Cannot merge a PIN-locked source member into an unlocked or differently claimed member.',
        );
      }
    }

    const mergedClaimedByUids = Array.from(new Set([...targetUids, ...sourceUids]));
    const maxMergedClaimants =
      targetProt.protectionMode === 'open'
        ? MAX_OPEN_MEMBER_CLAIMED_UIDS
        : MAX_MEMBER_CLAIMED_UIDS;
    if (mergedClaimedByUids.length > maxMergedClaimants) {
      throw new RpcError(
        'resource-exhausted',
        `Merged member would exceed the maximum of ${maxMergedClaimants} linked devices.`,
      );
    }

    const actorMember =
      members.find((m) => m.id !== sourceMemberId && m.claimedByUids.includes(uid)) ?? targetMember;

    const updatedExpenses: BackendExpenseRecord[] = [];
    for (const exp of expenses) {
      if (!isPlainObject(exp)) {
        continue;
      }

      // Quarantine corrupted/malformed expense split records without crashing the merge
      if (!hasValidExpenseSplitMap(exp.splitsBaseMinorUnits, exp.baseAmountMinor)) {
        continue;
      }

      const rawSplitInputs = isPlainObject(exp.splitInputs) ? exp.splitInputs : {};

      const payerMatches = exp.payerMemberId === sourceMemberId;
      const createdByMatches = exp.createdByMemberId === sourceMemberId;
      const updatedByMatches = exp.updatedByMemberId === sourceMemberId;
      const inSplitsBase = Object.prototype.hasOwnProperty.call(
        exp.splitsBaseMinorUnits,
        sourceMemberId,
      );
      const inSplitInputs = Object.prototype.hasOwnProperty.call(rawSplitInputs, sourceMemberId);

      if (
        !payerMatches &&
        !createdByMatches &&
        !updatedByMatches &&
        !inSplitsBase &&
        !inSplitInputs
      ) {
        continue;
      }

      const nextSplitsBase: Record<string, number> = {};
      for (const [mId, amount] of Object.entries(exp.splitsBaseMinorUnits)) {
        if (mId === sourceMemberId) continue;
        nextSplitsBase[mId] = amount;
      }
      if (inSplitsBase) {
        const sourceShare = exp.splitsBaseMinorUnits[sourceMemberId] ?? 0;
        const existingTargetShare = nextSplitsBase[targetMemberId] ?? 0;
        nextSplitsBase[targetMemberId] = existingTargetShare + sourceShare;
      }

      const splitSum = Object.values(nextSplitsBase).reduce((acc, v) => acc + v, 0);
      if (splitSum !== exp.baseAmountMinor) {
        throw new RpcError(
          'internal',
          `Split sum invariant violated on expense ${exp.id}: expected ${exp.baseAmountMinor}, got ${splitSum}.`,
        );
      }

      const nextSplitInputs: Record<string, number> = {};
      for (const [mId, val] of Object.entries(rawSplitInputs)) {
        if (mId === sourceMemberId) continue;
        if (typeof val === 'number' && Number.isFinite(val)) {
          nextSplitInputs[mId] = val;
        }
      }
      if (inSplitInputs) {
        if (exp.splitMode === 'equal') {
          nextSplitInputs[targetMemberId] = 1;
        } else {
          const rawSourceVal = rawSplitInputs[sourceMemberId];
          const sourceInput =
            typeof rawSourceVal === 'number' && Number.isFinite(rawSourceVal) ? rawSourceVal : 0;
          const existingTargetInput = nextSplitInputs[targetMemberId] ?? 0;
          nextSplitInputs[targetMemberId] = existingTargetInput + sourceInput;
        }
      }

      const baseRevision =
        typeof exp.revision === 'number' && Number.isInteger(exp.revision) ? exp.revision : 1;

      const nextPayerMemberId = payerMatches ? targetMemberId : exp.payerMemberId;
      const nextSplitKeys = Object.keys(nextSplitsBase);
      const isIntraPairSelfSettlement =
        exp.type === 'settlement' &&
        nextPayerMemberId === targetMemberId &&
        nextSplitKeys.length === 1 &&
        nextSplitKeys[0] === targetMemberId;

      if (isIntraPairSelfSettlement) {
        // Soft-delete redundant intra-pair settlement while keeping valid distinct payer != recipient
        // Tag updatedByUid with SERVER_MERGE_ACTOR_UID so onExpenseWritten skips push storms (P2-4)
        updatedExpenses.push({
          ...exp,
          isDeleted: true,
          revision: baseRevision + 1,
          updatedAtIso: nowIso,
          updatedByMemberId: actorMember.id,
          updatedByUid: SERVER_MERGE_ACTOR_UID,
        });
      } else {
        updatedExpenses.push({
          ...exp,
          payerMemberId: nextPayerMemberId,
          createdByMemberId: createdByMatches ? targetMemberId : exp.createdByMemberId,
          splitsBaseMinorUnits: nextSplitsBase,
          splitInputs: nextSplitInputs,
          revision: baseRevision + 1,
          updatedAtIso: nowIso,
          updatedByMemberId: actorMember.id,
          updatedByUid: SERVER_MERGE_ACTOR_UID,
        });
      }
    }

    const updatedSubgroups: BackendSubgroupRecord[] = [];
    for (const sg of subgroups) {
      if (!isPlainObject(sg) || !Array.isArray(sg.memberIds)) continue;
      if (!sg.memberIds.includes(sourceMemberId)) continue;
      const remapped = Array.from(
        new Set(sg.memberIds.map((mId) => (mId === sourceMemberId ? targetMemberId : mId))),
      );
      updatedSubgroups.push({
        ...sg,
        memberIds: remapped,
        updatedAtIso: nowIso,
      });
    }

    const estimatedWrites =
      2 +
      (Object.prototype.hasOwnProperty.call(pinsDoc.pins, sourceMemberId) ? 1 : 0) +
      (sourcePaymentProfile !== null ? 1 : 0) +
      (targetPaymentProfile !== null ? 1 : 0) +
      updatedSubgroups.length +
      updatedExpenses.length +
      2;
    if (estimatedWrites > MAX_MERGE_TRANSACTION_WRITES) {
      throw new RpcError(
        'failed-precondition',
        `Merge touches ${estimatedWrites} documents, exceeding the ${MAX_MERGE_TRANSACTION_WRITES}-write single-transaction safety cap.`,
      );
    }

    // --- ALL WRITES ---
    tx.setMember(
      tripId,
      applyProtection(
        targetMember,
        targetProt.protectionMode,
        targetProt.accountOwnerUid,
        mergedClaimedByUids,
      ),
    );

    tx.setMember(
      tripId,
      applyProtection(
        {
          ...sourceMember,
          isArchived: true,
        },
        'open',
        null,
        [],
      ),
    );

    if (Object.prototype.hasOwnProperty.call(pinsDoc.pins, sourceMemberId)) {
      delete pinsDoc.pins[sourceMemberId];
      tx.setPinSecrets(tripId, pinsDoc);
    }

    if (sourcePaymentProfile !== null) {
      tx.deletePaymentProfile(tripId, sourceMemberId);
    }

    if (
      targetPaymentProfile !== null &&
      ((!targetPaymentProfile.configuredByOwner && mergedClaimedByUids.length > 0) ||
        sourceMember.claimedByUids.some((u) => !targetMember.claimedByUids.includes(u)))
    ) {
      tx.deletePaymentProfile(tripId, targetMemberId);
    }

    for (const sg of updatedSubgroups) {
      tx.setSubgroup(tripId, sg);
    }

    for (const exp of updatedExpenses) {
      tx.setExpense(tripId, exp);
    }

    const summaryText = `Merged duplicate member "${sourceMember.nickname}" into "${targetMember.nickname}" (${updatedExpenses.length} expenses updated).`.slice(
      0,
      300,
    );

    tx.appendActivity(tripId, {
      id: generateEntityId('act'),
      tripId,
      action: 'member_renamed',
      actorMemberId: actorMember.id,
      actorUid: uid,
      summaryText,
      createdAtIso: nowIso,
    });

    tx.setTrip({
      ...trip,
      updatedAtIso: nowIso,
    });

    return {
      tripId,
      sourceMemberId,
      targetMemberId,
      mergedClaimedByUids,
      touchedExpenseIds: updatedExpenses.map((e) => e.id),
    };
  });
}

// ---------------------------------------------------------------------------
// 7. handleTransferAnonymousSession (Signed prevIdToken JWT Verification)
// ---------------------------------------------------------------------------

export const MAX_PREV_ID_TOKEN_LENGTH = 8_192;
export const MAX_ANONYMOUS_TOKEN_AGE_SECONDS = 900; // 15 minutes

export interface DecodedPrevIdTokenClaims {
  readonly uid: string;
  readonly iat: number;
  readonly exp: number;
  readonly firebase?: {
    readonly sign_in_provider?: string;
    readonly identities?: Record<string, unknown>;
  };
}

export type VerifyIdTokenFn = (
  idToken: string,
  checkRevoked?: boolean,
) => Promise<DecodedPrevIdTokenClaims>;

export interface TransferAnonymousSessionInput {
  uid: string;
  prevIdToken: string;
  tripIds?: string[];
  /** Fail-closed caller auth assertion (defaults true for legacy unit tests; production always passes isNonAnonymousRequest) */
  callerIsNonAnonymous?: boolean;
}

export interface TransferAnonymousSessionOutput {
  previousAnonymousUid: string;
  targetUid: string;
  transferredTripIds: string[];
  updatedExpenseCount: number;
  touchedExpenseIds: string[];
}

export async function handleTransferAnonymousSession(
  store: BackendStoreAdapter,
  input: TransferAnonymousSessionInput,
  verifyIdTokenFn: VerifyIdTokenFn,
  options?: HandlerOptions,
): Promise<TransferAnonymousSessionOutput> {
  const raw = assertInputObject(input);
  if ('prevUid' in raw || 'rawPrevUid' in raw || 'sourceUid' in raw) {
    throw new RpcError(
      'invalid-argument',
      'Raw UID strings are untrusted; pass a signed prevIdToken JWT.',
    );
  }

  const uid = assertAuthenticatedUid(raw['uid']);
  if (raw['callerIsNonAnonymous'] === false) {
    throw new RpcError(
      'failed-precondition',
      'EMAIL_LINK_REQUIRED: Only a linked email/password account can receive transferred guest trips.',
    );
  }
  const rawToken = raw['prevIdToken'];
  if (
    typeof rawToken !== 'string' ||
    rawToken.trim().length < 20 ||
    rawToken.length > MAX_PREV_ID_TOKEN_LENGTH
  ) {
    throw new RpcError('invalid-argument', 'prevIdToken must be a bounded non-empty JWT string.');
  }

  let hintedTripIds: string[] = [];
  if (raw['tripIds'] !== undefined) {
    if (!Array.isArray(raw['tripIds']) || raw['tripIds'].length > 25) {
      throw new RpcError('invalid-argument', 'tripIds hint must be an array of at most 25 IDs.');
    }
    hintedTripIds = raw['tripIds'].map((item, idx) => assertSafeDocId(item, `tripIds[${idx}]`));
  }

  let decoded: DecodedPrevIdTokenClaims;
  try {
    decoded = await verifyIdTokenFn(rawToken.trim(), true);
  } catch {
    throw new RpcError(
      'unauthenticated',
      'Failed to verify signed prevIdToken (expired, revoked, or forged).',
    );
  }

  const prevUid = assertAuthenticatedUid(decoded?.uid);
  if (prevUid === uid) {
    throw new RpcError('invalid-argument', 'prevIdToken belongs to the same UID as caller.');
  }

  const provider = decoded?.firebase?.sign_in_provider;
  if (provider !== 'anonymous') {
    throw new RpcError(
      'permission-denied',
      'prevIdToken must belong to an anonymous Firebase Auth session (sign_in_provider === "anonymous").',
    );
  }

  const identities = decoded?.firebase?.identities;
  if (
    identities !== undefined &&
    identities !== null &&
    typeof identities === 'object' &&
    !Array.isArray(identities) &&
    Object.keys(identities).length > 0
  ) {
    throw new RpcError(
      'permission-denied',
      'prevIdToken must belong to an anonymous Firebase Auth session with no linked identities.',
    );
  }

  const nowMs = nowMillis(options);
  const nowSec = Math.floor(nowMs / 1000);
  if (
    typeof decoded.iat !== 'number' ||
    !Number.isFinite(decoded.iat) ||
    decoded.iat > nowSec + 60 ||
    nowSec - decoded.iat > MAX_ANONYMOUS_TOKEN_AGE_SECONDS
  ) {
    throw new RpcError(
      'permission-denied',
      'prevIdToken iat is stale (> 15 minutes old); obtain a fresh token before signing in.',
    );
  }

  const nowIso = new Date(nowMs).toISOString();

  return store.runTransaction(async (tx) => {
    // --- PHASE 1: ALL READS FIRST (including deduplicated evictees across all trips) ---
    const prevJoined = await tx.getUserJoinedTripIds(prevUid);
    const callerJoined = await tx.getUserJoinedTripIds(uid);

    const candidateTripIds = Array.from(new Set([...prevJoined, ...hintedTripIds])).slice(0, 25);

    interface PlannedMemberWrite {
      member: BackendMemberRecord;
      wipeOrphanedAssets: boolean;
      deletePinKey: boolean;
    }
    interface PlannedTripTransfer {
      trip: BackendTripRecord;
      pinsDoc: TripPinSecretsRecord;
      pinsDirty: boolean;
      memberWrites: PlannedMemberWrite[];
      nextAllowedUids: string[];
      nextAdminUids: string[];
      callerHoldsActiveMember: boolean;
      effectiveEvictedUids: string[];
    }

    const plannedTrips: PlannedTripTransfer[] = [];
    const allEvicteeUids = new Set<string>();

    for (const tId of candidateTripIds) {
      const trip = await tx.getTrip(tId);
      if (!trip || !trip.allowedUids.includes(prevUid)) {
        continue;
      }
      const members = await tx.listMembers(tId);
      const pinsDoc = await tx.getPinSecrets(tId);

      const callerAlreadyClaimsActive = members.some(
        (m) => !m.isArchived && m.claimedByUids.includes(uid) && !m.claimedByUids.includes(prevUid),
      );
      let transferredActiveSlot = callerAlreadyClaimsActive;
      let callerHoldsActiveMember = callerAlreadyClaimsActive;
      let pinsDirty = false;
      const memberWrites: PlannedMemberWrite[] = [];
      const tripCandidateEvictees = new Set<string>();
      const updatedMemberById = new Map<string, BackendMemberRecord>();

      for (const member of members) {
        if (!member.claimedByUids.includes(prevUid)) {
          continue;
        }
        // Never transfer prevUid -> uid onto archived members (R2-3)
        if (member.isArchived) {
          const strippedClaimed = member.claimedByUids.filter((id) => id !== prevUid);
          const archProt = resolveCurrentMemberProtection(member);
          const archMode: MemberProtectionMode =
            isAccountProtected(archProt.protectionMode) &&
            archProt.accountOwnerUid &&
            archProt.accountOwnerUid !== prevUid &&
            strippedClaimed.includes(archProt.accountOwnerUid)
              ? archProt.protectionMode
              : 'open';
          const updatedArch = applyProtection(
            member,
            archMode,
            isAccountProtected(archMode) ? archProt.accountOwnerUid : null,
            strippedClaimed,
          );
          updatedMemberById.set(member.id, updatedArch);
          memberWrites.push({
            member: updatedArch,
            wipeOrphanedAssets: false,
            deletePinKey: false,
          });
          continue;
        }

        const prot = requireValidMemberProtection(member);
        const mode = prot.protectionMode;

        // Hard A1 invariant: NEVER overwrite a foreign accountOwnerUid — drop prevUid instead!
        if (prot.accountOwnerUid !== null && prot.accountOwnerUid !== uid) {
          const strippedClaimed = member.claimedByUids.filter((id) => id !== prevUid);
          const updatedForeign = applyProtection(
            member,
            mode,
            prot.accountOwnerUid,
            strippedClaimed,
          );
          updatedMemberById.set(member.id, updatedForeign);
          memberWrites.push({
            member: updatedForeign,
            wipeOrphanedAssets: false,
            deletePinKey: false,
          });
          continue;
        }

        const allowUidTransfer = member.claimedByUids.includes(uid) || !transferredActiveSlot;
        if (!allowUidTransfer) {
          const strippedClaimed = member.claimedByUids.filter((id) => id !== prevUid);
          const becameUnclaimed = strippedClaimed.length === 0;
          const nextMode: MemberProtectionMode = becameUnclaimed
            ? 'open'
            : isAccountProtected(mode) &&
                prot.accountOwnerUid &&
                strippedClaimed.includes(prot.accountOwnerUid)
              ? mode
              : memberHasPin(mode)
                ? 'pin'
                : 'open';
          const updatedDropped = applyProtection(
            member,
            nextMode,
            isAccountProtected(nextMode) ? prot.accountOwnerUid : null,
            strippedClaimed,
          );
          updatedMemberById.set(member.id, updatedDropped);
          const deletePinKey =
            becameUnclaimed && Object.prototype.hasOwnProperty.call(pinsDoc.pins, member.id);
          if (deletePinKey) {
            pinsDirty = true;
          }
          memberWrites.push({
            member: updatedDropped,
            wipeOrphanedAssets: becameUnclaimed,
            deletePinKey,
          });
          continue;
        }

        transferredActiveSlot = true;
        callerHoldsActiveMember = true;
        const mappedClaimed = Array.from(
          new Set(member.claimedByUids.map((id) => (id === prevUid ? uid : id))),
        );
        const otherClaimants = mappedClaimed.filter((id) => id !== uid);

        let updatedMember: BackendMemberRecord;
        if (prot.accountOwnerUid === uid) {
          updatedMember = applyProtection(member, mode, uid, mappedClaimed);
        } else if (mode === 'open') {
          if (otherClaimants.length === 0) {
            // Sole claimant on 'open': upgrade cleanly to 'account'
            updatedMember = applyProtection(member, 'account', uid, [uid]);
          } else {
            // Multi-claimant 'open': do not silently evict other devices during background transfer,
            // while preserving the caller on legacy 4–5 device docs and evicting trimmed overflow UIDs (R2-03).
            const trimmed = trimOpenClaimantsPreservingCaller(mappedClaimed, uid);
            for (const evictedUid of trimmed.evictedUids) {
              tripCandidateEvictees.add(evictedUid);
            }
            updatedMember = applyProtection(member, 'open', null, trimmed.keptClaimed);
          }
        } else {
          // mode === 'pin' (accountOwnerUid === null):
          // Upgrade to 'account_pin' ONLY if prevUid set the PIN or was sole claimant (R2-2!)
          const pinEntry = pinsDoc.pins[member.id];
          const canUpgradePinOwner =
            otherClaimants.length === 0 || pinEntry?.pinSetByUid === prevUid;
          if (canUpgradePinOwner) {
            updatedMember = applyProtection(member, 'account_pin', uid, mappedClaimed);
            if (pinEntry) {
              pinEntry.pinSetByUid = uid;
              pinsDirty = true;
            }
          } else {
            updatedMember = applyProtection(member, 'pin', null, mappedClaimed);
          }
        }

        updatedMemberById.set(member.id, updatedMember);
        memberWrites.push({
          member: updatedMember,
          wipeOrphanedAssets: false,
          deletePinKey: false,
        });
      }

      // Compute final members view for this trip to determine effective evictions cleanly
      const finalMembers = members.map((m) => updatedMemberById.get(m.id) ?? m);
      const baseAllowed = callerHoldsActiveMember
        ? Array.from(new Set(trip.allowedUids.map((id) => (id === prevUid ? uid : id))))
        : trip.allowedUids.filter((id) => id !== prevUid);
      const baseAdmins = callerHoldsActiveMember
        ? Array.from(new Set(trip.adminUids.map((id) => (id === prevUid ? uid : id))))
        : trip.adminUids.filter((id) => id !== prevUid);

      const evictPlan = computeEffectiveTripEvictions({
        trip: { ...trip, allowedUids: baseAllowed, adminUids: baseAdmins },
        allMembers: finalMembers,
        excludedMemberId: '',
        candidateEvictUids: Array.from(tripCandidateEvictees),
      });

      if (evictPlan.nextAllowedUids.length > MAX_TRIP_ALLOWED_UIDS) {
        continue;
      }

      for (const eUid of evictPlan.effectiveEvictedUids) {
        if (eUid !== uid && eUid !== prevUid) {
          allEvicteeUids.add(eUid);
        }
      }

      plannedTrips.push({
        trip,
        pinsDoc,
        pinsDirty,
        memberWrites,
        nextAllowedUids: evictPlan.nextAllowedUids,
        nextAdminUids: evictPlan.nextAdminUids,
        callerHoldsActiveMember,
        effectiveEvictedUids: evictPlan.effectiveEvictedUids,
      });
    }

    // Pre-read ALL deduplicated evictee joinedTripIds ONCE before ANY write (R2-3!)
    const evicteeJoinedBase = new Map<string, string[]>();
    for (const eUid of allEvicteeUids) {
      evicteeJoinedBase.set(eUid, await tx.getUserJoinedTripIds(eUid));
    }

    // --- PHASE 2: ALL WRITES AFTER ---
    const transferredTripIds: string[] = [];
    const evicteeRemovedTrips = new Map<string, Set<string>>();

    for (const plan of plannedTrips) {
      for (const mw of plan.memberWrites) {
        tx.setMember(plan.trip.id, mw.member);
        if (mw.wipeOrphanedAssets) {
          tx.deletePaymentProfile(plan.trip.id, mw.member.id);
        }
        if (mw.deletePinKey) {
          delete plan.pinsDoc.pins[mw.member.id];
        }
      }
      if (plan.pinsDirty) {
        tx.setPinSecrets(plan.trip.id, plan.pinsDoc);
      }

      tx.setTrip({
        ...plan.trip,
        allowedUids: plan.nextAllowedUids,
        adminUids: plan.nextAdminUids,
        updatedAtIso: nowIso,
      });

      if (plan.callerHoldsActiveMember) {
        transferredTripIds.push(plan.trip.id);
      }

      for (const eUid of plan.effectiveEvictedUids) {
        if (eUid === uid || eUid === prevUid) continue;
        const set = evicteeRemovedTrips.get(eUid) ?? new Set<string>();
        set.add(plan.trip.id);
        evicteeRemovedTrips.set(eUid, set);
      }
    }

    // Write each evicted user doc ONCE with ALL evicted tripIds removed (R2-3!)
    for (const [eUid, removedSet] of evicteeRemovedTrips.entries()) {
      const baseJoined = evicteeJoinedBase.get(eUid) ?? [];
      const nextJoined = baseJoined.filter((tId) => !removedSet.has(tId));
      if (nextJoined.length !== baseJoined.length) {
        tx.setUserJoinedTripIds(eUid, nextJoined, nowIso);
      }
    }

    const mergedCallerTrips = Array.from(new Set([...callerJoined, ...transferredTripIds])).slice(
      0,
      MAX_USER_JOINED_TRIPS,
    );
    tx.setUserJoinedTripIds(uid, mergedCallerTrips, nowIso);
    tx.setUserJoinedTripIds(prevUid, [], nowIso);

    return {
      previousAnonymousUid: prevUid,
      targetUid: uid,
      transferredTripIds,
      updatedExpenseCount: 0,
      touchedExpenseIds: [],
    };
  });
}

// ---------------------------------------------------------------------------
// 7. Invite-Only Trust Chain + Platform Admin Trip Creation Gate
// ---------------------------------------------------------------------------

const SUPPORTED_CURRENCIES_SET = new Set<SupportedCurrencyCode>([
  'EUR',
  'CHF',
  'CZK',
  'PLN',
  'HUF',
  'GBP',
  'USD',
  'JPY',
]);

const SERVER_REVTAG_REGEX = /^[a-zA-Z0-9._-]{1,32}$/;
const SERVER_TWINT_REGEX = /^\+41[0-9]{9}$/;

function assertSupportedCurrencyCode(value: unknown): SupportedCurrencyCode {
  if (typeof value !== 'string' || !SUPPORTED_CURRENCIES_SET.has(value as SupportedCurrencyCode)) {
    throw new RpcError('invalid-argument', 'Unsupported trip baseCurrency.');
  }
  return value as SupportedCurrencyCode;
}

export function resolvePlatformAdminUids(
  storeAdminUids: readonly string[],
  envRaw?: string,
): string[] {
  const combined: string[] = [];
  if (typeof envRaw === 'string' && envRaw.trim().length > 0) {
    for (const part of envRaw.split(/[,\s]+/)) {
      const trimmed = part.trim();
      if (trimmed.length > 0 && trimmed.length <= 128 && !FORBIDDEN_KEYS.has(trimmed) && !trimmed.includes('/')) {
        combined.push(trimmed);
      }
    }
  }
  if (Array.isArray(storeAdminUids)) {
    for (const item of storeAdminUids) {
      if (typeof item === 'string') {
        const trimmed = item.trim();
        if (trimmed.length > 0 && trimmed.length <= 128 && !FORBIDDEN_KEYS.has(trimmed) && !trimmed.includes('/')) {
          combined.push(trimmed);
        }
      }
    }
  }
  return Array.from(new Set(combined)).slice(0, 20);
}

function buildOwnerPaymentProfileFromSavedMap(
  memberId: string,
  savedPayments: Record<string, string> | undefined,
  updatedAtIso: string,
): BackendPaymentProfileRecord | null {
  if (!savedPayments || !isPlainObject(savedPayments)) {
    return null;
  }
  const iban =
    typeof savedPayments['iban'] === 'string' &&
    savedPayments['iban'].trim().length > 0 &&
    savedPayments['iban'].trim().length <= 34
      ? savedPayments['iban'].trim()
      : undefined;
  const holderName =
    typeof savedPayments['holderName'] === 'string' &&
    savedPayments['holderName'].trim().length > 0 &&
    savedPayments['holderName'].trim().length <= 70
      ? savedPayments['holderName'].trim()
      : undefined;
  const bic =
    typeof savedPayments['bic'] === 'string' &&
    savedPayments['bic'].trim().length > 0 &&
    savedPayments['bic'].trim().length <= 11
      ? savedPayments['bic'].trim()
      : undefined;
  const revtag =
    typeof savedPayments['revtag'] === 'string' &&
    SERVER_REVTAG_REGEX.test(savedPayments['revtag'].trim())
      ? savedPayments['revtag'].trim()
      : undefined;
  const twintPhone =
    typeof savedPayments['twintPhone'] === 'string' &&
    SERVER_TWINT_REGEX.test(savedPayments['twintPhone'].trim())
      ? savedPayments['twintPhone'].trim()
      : undefined;

  if (!iban && !revtag && !twintPhone) {
    return null;
  }

  return {
    memberId,
    ...(iban ? { iban } : {}),
    ...(holderName ? { holderName } : {}),
    ...(bic ? { bic } : {}),
    ...(revtag ? { revtag } : {}),
    ...(twintPhone ? { twintPhone } : {}),
    updatedAtIso,
    configuredByOwner: true,
  };
}

function normalizeCreatorAndExtraMembers(
  rawCreatorNickname: unknown,
  rawInitialMemberNames: unknown,
  fallbackDisplayName: string,
): { creatorNickname: string; extraMemberNames: string[] } {
  if (rawCreatorNickname !== undefined && typeof rawCreatorNickname !== 'string') {
    throw new RpcError('invalid-argument', 'creatorNickname must be a string when provided.');
  }
  if (rawInitialMemberNames !== undefined && !Array.isArray(rawInitialMemberNames)) {
    throw new RpcError('invalid-argument', 'initialMemberNames must be an array of strings.');
  }
  const initialArr = Array.isArray(rawInitialMemberNames) ? rawInitialMemberNames : [];
  if (initialArr.length > 49) {
    throw new RpcError(
      'invalid-argument',
      'initialMemberNames cannot exceed 49 extra participants (50 total trip members max).',
    );
  }

  const cleanedInitial: string[] = [];
  for (const item of initialArr) {
    if (typeof item !== 'string') {
      throw new RpcError('invalid-argument', 'Every initialMemberNames entry must be a string.');
    }
    const trimmed = stripControlAndBidiChars(item).slice(0, 40);
    if (trimmed.length > 0) {
      cleanedInitial.push(trimmed);
    }
  }

  const explicitCreator =
    typeof rawCreatorNickname === 'string'
      ? stripControlAndBidiChars(rawCreatorNickname).slice(0, 40)
      : '';

  let creatorNickname: string;
  let candidateExtras: string[];

  if (explicitCreator.length > 0) {
    creatorNickname = explicitCreator;
    candidateExtras = cleanedInitial;
  } else if (cleanedInitial.length > 0) {
    creatorNickname = cleanedInitial[0]!;
    candidateExtras = cleanedInitial.slice(1);
  } else {
    creatorNickname = stripControlAndBidiChars(fallbackDisplayName).slice(0, 40) || 'Creator';
    candidateExtras = [];
  }

  const seenLower = new Set<string>([creatorNickname.toLowerCase()]);
  const extraMemberNames: string[] = [];
  for (const name of candidateExtras) {
    const lower = name.toLowerCase();
    if (!seenLower.has(lower)) {
      seenLower.add(lower);
      extraMemberNames.push(name);
    }
  }

  return {
    creatorNickname,
    extraMemberNames: extraMemberNames.slice(0, 49),
  };
}

function provisionTripWritesInTx(
  tx: BackendTransaction,
  params: {
    ownerUid: string;
    tripName: string;
    baseCurrency: SupportedCurrencyCode;
    creatorNickname: string;
    extraMemberNames: string[];
    userSummary: BackendUserSummary;
    nowMs: number;
    preferredInviteSecret?: string;
  },
): { trip: BackendTripRecord; myMemberId: string; inviteSecret: string } {
  const {
    ownerUid,
    tripName,
    baseCurrency,
    creatorNickname,
    extraMemberNames,
    userSummary,
    nowMs,
    preferredInviteSecret,
  } = params;

  if (userSummary.joinedTripIds.length >= MAX_USER_JOINED_TRIPS) {
    throw new RpcError(
      'resource-exhausted',
      `User profile has reached the maximum of ${MAX_USER_JOINED_TRIPS} joined trips.`,
    );
  }

  const nowIso = new Date(nowMs).toISOString();
  const tripId = generateEntityId('trip');
  const inviteSecret = preferredInviteSecret ?? generateInviteSecret(16);
  const inviteSecretHash = hashInviteSecret(inviteSecret);

  const trip: BackendTripRecord = {
    id: tripId,
    name: tripName,
    baseCurrency,
    adminUids: [ownerUid],
    allowedUids: [ownerUid],
    isSettled: false,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };
  tx.setTrip(trip);

  const myMemberId = generateEntityId('member');
  tx.setMember(
    tripId,
    applyProtection(
      {
        id: myMemberId,
        nickname: creatorNickname,
        claimedByUids: [ownerUid],
        isLocked: false,
        isArchived: false,
        createdAtIso: nowIso,
      },
      'account',
      ownerUid,
      [ownerUid],
    ),
  );

  for (let i = 0; i < extraMemberNames.length; i += 1) {
    const extraName = extraMemberNames[i]!;
    tx.setMember(
      tripId,
      applyProtection(
        {
          id: generateEntityId('member'),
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

  tx.setInviteSecret(tripId, {
    inviteSecretHash,
    updatedAtIso: nowIso,
    rotatedByUid: ownerUid,
  });

  const ownerProfile = buildOwnerPaymentProfileFromSavedMap(
    myMemberId,
    userSummary.savedPayments,
    nowIso,
  );
  if (ownerProfile) {
    tx.setPaymentProfile(tripId, ownerProfile);
  }

  const nextJoinedTrips = Array.from(new Set([tripId, ...userSummary.joinedTripIds])).slice(
    0,
    MAX_USER_JOINED_TRIPS,
  );
  tx.setUserProfileSummary(ownerUid, nextJoinedTrips, nowIso, creatorNickname);

  return {
    trip,
    myMemberId,
    inviteSecret,
  };
}

export interface SubmitTripCreationInput {
  uid: string;
  callerAuth: CallerAuthContext;
  name: string;
  baseCurrency: SupportedCurrencyCode;
  creatorNickname?: string;
  initialMemberNames?: string[];
  inviteSecret?: string;
}

export type SubmitTripCreationOutput =
  | {
      status: 'created';
      trip: BackendTripRecord;
      myMemberId: string;
      inviteSecret: string;
    }
  | {
      status: 'pending';
      request: BackendTripRequestRecord;
      adminUidsToNotify: string[];
    };

export async function handleSubmitTripCreation(
  store: BackendStoreAdapter,
  input: SubmitTripCreationInput,
  options?: TripCreationHandlerOptions,
): Promise<SubmitTripCreationOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const rawCallerAuth = assertInputObject(raw['callerAuth']);
  const callerAuth: CallerAuthContext = {
    uid,
    hasPasswordProvider: Boolean(rawCallerAuth['hasPasswordProvider']),
    emailVerified: Boolean(rawCallerAuth['emailVerified']),
  };

  if (typeof raw['name'] !== 'string') {
    throw new RpcError('invalid-argument', 'Trip name must be a string.');
  }
  const trimmedName = stripControlAndBidiChars(raw['name']);
  if (trimmedName.length < 1 || trimmedName.length > 80) {
    throw new RpcError('invalid-argument', 'Trip name must be between 1 and 80 characters.');
  }
  const baseCurrency = assertSupportedCurrencyCode(raw['baseCurrency']);
  const preferredInviteSecret =
    raw['inviteSecret'] !== undefined ? assertBoundedInviteSecret(raw['inviteSecret'], 16) : undefined;

  const nowMs = nowMillis(options);
  const nowIso = new Date(nowMs).toISOString();

  return store.runTransaction(async (tx) => {
    // --- ALL READS FIRST ---
    const storeAdminUids = await tx.getPlatformAdminUids();
    const adminUids = resolvePlatformAdminUids(storeAdminUids, options?.envAdminUidsRaw);
    const isPlatformAdmin = adminUids.includes(uid);
    const userSummary = await tx.getUserSummary(uid);

    const { creatorNickname, extraMemberNames } = normalizeCreatorAndExtraMembers(
      raw['creatorNickname'],
      raw['initialMemberNames'],
      userSummary.displayName,
    );

    if (isPlatformAdmin) {
      // --- PLATFORM ADMIN WRITES: CREATE IMMEDIATELY ---
      const provisioned = provisionTripWritesInTx(tx, {
        ownerUid: uid,
        tripName: trimmedName,
        baseCurrency,
        creatorNickname,
        extraMemberNames,
        userSummary,
        nowMs,
        ...(preferredInviteSecret ? { preferredInviteSecret } : {}),
      });

      return {
        status: 'created',
        trip: provisioned.trip,
        myMemberId: provisioned.myMemberId,
        inviteSecret: provisioned.inviteSecret,
      };
    }

    // --- NON-ADMIN ELIGIBILITY READS & TRUST CHAIN CHECKS ---
    if (!callerAuth.hasPasswordProvider) {
      throw new RpcError(
        'failed-precondition',
        'EMAIL_LINK_REQUIRED: Link your account with email and password before requesting a new trip.',
      );
    }
    if (!callerAuth.emailVerified) {
      throw new RpcError(
        'failed-precondition',
        'EMAIL_NOT_VERIFIED: Verify your email address via the confirmation link before requesting a new trip.',
      );
    }

    let verifiedContextTrip: BackendTripRecord | null = null;
    for (const candidateTripId of userSummary.joinedTripIds.slice(0, 25)) {
      const candidateTrip = await tx.getTrip(candidateTripId);
      if (candidateTrip && candidateTrip.allowedUids.includes(uid)) {
        verifiedContextTrip = candidateTrip;
        break;
      }
    }

    if (!verifiedContextTrip) {
      throw new RpcError(
        'permission-denied',
        'INVITE_MEMBERSHIP_REQUIRED: Only verified members of an existing trip can request creating a new trip.',
      );
    }

    const existingRequests = await tx.listTripRequestsByRequester(uid);
    const openPendingCount = existingRequests.filter((r) => r.status === 'pending').length;
    if (openPendingCount >= MAX_PENDING_TRIP_REQUESTS_PER_USER) {
      throw new RpcError(
        'resource-exhausted',
        `TOO_MANY_PENDING_TRIP_REQUESTS: You already have ${MAX_PENDING_TRIP_REQUESTS_PER_USER} pending trip requests.`,
      );
    }

    // Rolling 24h cap across ALL requests (including cancelled ones) blocks submit->cancel admin push spam (P3-1)
    const recentRequestsCount = existingRequests.filter((r) => {
      const createdMs = Date.parse(r.createdAtIso);
      return Number.isFinite(createdMs) && nowMs - createdMs < TRIP_REQUEST_WINDOW_MS;
    }).length;
    if (recentRequestsCount >= MAX_TRIP_REQUESTS_PER_24H) {
      throw new RpcError(
        'resource-exhausted',
        `TRIP_REQUEST_RATE_LIMIT: Maximum ${MAX_TRIP_REQUESTS_PER_24H} trip requests per 24 hours reached.`,
      );
    }

    // --- NON-ADMIN WRITES: ENQUEUE PENDING REQUEST (ZERO EMAIL IN FIRESTORE!) ---
    const requestRecord: BackendTripRequestRecord = {
      id: generateEntityId('treq'),
      requesterUid: uid,
      requesterDisplayName: (userSummary.displayName.trim() || creatorNickname).slice(0, 60),
      contextTripId: verifiedContextTrip.id,
      contextTripName: verifiedContextTrip.name,
      tripName: trimmedName,
      baseCurrency,
      creatorNickname,
      initialMemberNames: extraMemberNames,
      status: 'pending',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    tx.setTripRequest(requestRecord);

    return {
      status: 'pending',
      request: requestRecord,
      adminUidsToNotify: adminUids,
    };
  });
}

export interface CancelTripRequestInput {
  uid: string;
  requestId: string;
}

export interface CancelTripRequestOutput {
  requestId: string;
  deleted: boolean;
}

export async function handleCancelTripRequest(
  store: BackendStoreAdapter,
  input: CancelTripRequestInput,
  options?: HandlerOptions,
): Promise<CancelTripRequestOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const requestId = assertSafeDocId(raw['requestId'], 'requestId');
  const nowIso = new Date(nowMillis(options)).toISOString();

  return store.runTransaction(async (tx) => {
    const existing = await tx.getTripRequest(requestId);
    if (!existing) {
      throw new RpcError('not-found', 'Trip request not found.');
    }
    if (existing.requesterUid !== uid) {
      throw new RpcError(
        'permission-denied',
        'You can only cancel or dismiss your own trip creation request.',
      );
    }
    if (existing.status === 'approved') {
      throw new RpcError(
        'failed-precondition',
        'Approved trip creation requests cannot be cancelled.',
      );
    }

    if (existing.status === 'pending') {
      // Soft-cancel pending requests so rolling 24h anti-spam counter cannot be reset by submit->cancel loops (P3-1)
      tx.setTripRequest({
        ...existing,
        status: 'cancelled',
        updatedAtIso: nowIso,
      });
    } else {
      tx.deleteTripRequest(requestId);
    }
    return {
      requestId,
      deleted: true,
    };
  });
}

// ---------------------------------------------------------------------------
// 8. handleAddTripMember (P1-1: Option A server-enforced <= 50 total members)
// ---------------------------------------------------------------------------

export interface AddTripMemberInput {
  uid: string;
  tripId: string;
  nickname: string;
}

export interface AddTripMemberOutput {
  member: BackendMemberRecord;
}

export async function handleAddTripMember(
  store: BackendStoreAdapter,
  input: AddTripMemberInput,
  options?: HandlerOptions,
): Promise<AddTripMemberOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const tripId = assertSafeDocId(raw['tripId'], 'tripId');
  const rawNickname = raw['nickname'];
  if (typeof rawNickname !== 'string') {
    throw new RpcError('invalid-argument', 'Member nickname must be a string.');
  }
  const nickname = stripControlAndBidiChars(rawNickname);
  if (nickname.length < 1 || nickname.length > 40) {
    throw new RpcError('invalid-argument', 'Member nickname must be 1 to 40 characters.');
  }

  const nowIso = new Date(nowMillis(options)).toISOString();

  return store.runTransaction(async (tx) => {
    const trip = await tx.getTrip(tripId);
    if (!trip) {
      throw new RpcError('not-found', 'Trip not found.');
    }
    if (!trip.allowedUids.includes(uid)) {
      throw new RpcError('permission-denied', 'Caller is not a member of this trip.');
    }

    const existingMembers = await tx.listMembers(tripId);
    const activeMembersCount = existingMembers.filter((m) => !m.isArchived).length;
    if (activeMembersCount >= MAX_ACTIVE_TRIP_MEMBERS) {
      throw new RpcError(
        'resource-exhausted',
        `Trip has reached the maximum of ${MAX_ACTIVE_TRIP_MEMBERS} active members.`,
      );
    }
    if (existingMembers.length >= MAX_TOTAL_TRIP_MEMBERS) {
      throw new RpcError(
        'resource-exhausted',
        `Trip has reached the maximum of ${MAX_TOTAL_TRIP_MEMBERS} total member records.`,
      );
    }

    const member: BackendMemberRecord = applyProtection(
      {
        id: generateEntityId('member'),
        nickname,
        claimedByUids: [],
        isLocked: false,
        isArchived: false,
        createdAtIso: nowIso,
      },
      'open',
      null,
      [],
    );

    tx.setMember(tripId, member);
    tx.setTrip({ ...trip, updatedAtIso: nowIso });

    return { member };
  });
}

export interface AddTripMembersBatchInput {
  uid: string;
  tripId: string;
  nicknames: string[];
}

export interface AddTripMembersBatchOutput {
  addedMembers: BackendMemberRecord[];
  existingMatchedMembers: BackendMemberRecord[];
  updatedAtIso: string;
}

export function validateAddTripMembersBatchPayload(payload: Record<string, unknown>): {
  tripId: string;
  nicknames: string[];
} {
  const tripId = assertSafeDocId(payload['tripId'], 'tripId');
  const rawNicknames = payload['nicknames'];
  if (
    !Array.isArray(rawNicknames) ||
    rawNicknames.length < 1 ||
    rawNicknames.length > MAX_BATCH_MEMBER_NICKNAMES
  ) {
    throw new RpcError(
      'invalid-argument',
      `nicknames must be an array of 1 to ${MAX_BATCH_MEMBER_NICKNAMES} strings.`,
    );
  }
  const nicknames: string[] = [];
  for (const item of rawNicknames) {
    if (typeof item !== 'string' || item.length > MAX_RAW_MEMBER_NICKNAME_LENGTH) {
      throw new RpcError(
        'invalid-argument',
        `Each member nickname must be a string of at most ${MAX_RAW_MEMBER_NICKNAME_LENGTH} raw characters.`,
      );
    }
    nicknames.push(item);
  }
  return { tripId, nicknames };
}

export async function handleAddTripMembersBatch(
  store: BackendStoreAdapter,
  input: AddTripMembersBatchInput,
  options?: HandlerOptions,
): Promise<AddTripMembersBatchOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const { tripId, nicknames: rawNicknames } = validateAddTripMembersBatchPayload(raw);

  // Pre-transaction clean, validate, and deduplicate (zero Firestore reads on invalid input)
  const dedupedIncoming: string[] = [];
  const seenFolded = new Set<string>();
  for (const entry of rawNicknames) {
    const cleaned = cleanMemberNickname(entry);
    if (
      cleaned.length < 1 ||
      cleaned.length > MAX_MEMBER_NICKNAME_LENGTH ||
      !hasBaseMemberNicknameChar(cleaned)
    ) {
      throw new RpcError(
        'invalid-argument',
        `Each member nickname must be 1 to ${MAX_MEMBER_NICKNAME_LENGTH} valid characters.`,
      );
    }
    const folded = normalizeMemberNicknameFolded(cleaned);
    if (!seenFolded.has(folded)) {
      seenFolded.add(folded);
      dedupedIncoming.push(cleaned);
    }
  }

  return store.runTransaction(async (tx) => {
    const trip = await tx.getTrip(tripId);
    if (!trip) {
      throw new RpcError('not-found', 'Trip not found.');
    }
    if (!trip.allowedUids.includes(uid)) {
      throw new RpcError('permission-denied', 'Caller is not a member of this trip.');
    }

    const existingMembers = await tx.listMembers(tripId);
    const activeMembersCount = existingMembers.filter((m) => !m.isArchived).length;

    const existingMatchedMembers: BackendMemberRecord[] = [];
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

    if (activeMembersCount + namesToCreate.length > MAX_ACTIVE_TRIP_MEMBERS) {
      throw new RpcError(
        'resource-exhausted',
        `MAX_TRIP_MEMBERS_REACHED: Trip has reached the maximum of ${MAX_ACTIVE_TRIP_MEMBERS} active members.`,
      );
    }
    if (existingMembers.length + namesToCreate.length > MAX_TOTAL_TRIP_MEMBERS) {
      throw new RpcError(
        'resource-exhausted',
        `MAX_TRIP_MEMBERS_REACHED: Trip has reached the maximum of ${MAX_TOTAL_TRIP_MEMBERS} total member records.`,
      );
    }

    const prevMs = Date.parse(trip.updatedAtIso);
    const currentMs = nowMillis(options);
    const baseMs = Number.isFinite(prevMs) ? Math.max(currentMs, prevMs + 1) : currentMs;

    const addedMembers: BackendMemberRecord[] = namesToCreate.map((nickname, idx) =>
      applyProtection(
        {
          id: generateEntityId('member'),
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
      tx.setMember(tripId, member);
    }
    tx.setTrip({ ...trip, updatedAtIso: finalUpdatedAtIso });

    const actorMember =
      existingMembers.find((m) => !m.isArchived && m.claimedByUids.includes(uid)) ??
      existingMembers.find((m) => m.claimedByUids.includes(uid)) ??
      null;
    if (actorMember) {
      const summaryText = formatMembersAddedSummary(addedMembers.map((m) => m.nickname), 300);
      if (summaryText.length > 0) {
        tx.appendActivity(tripId, {
          id: generateEntityId('act'),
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
  });
}

// ---------------------------------------------------------------------------
// 9. handleReleaseMemberClaim (P2-3: Trip Admin squatter eviction)
// ---------------------------------------------------------------------------

export interface ReleaseMemberClaimInput {
  uid: string;
  tripId: string;
  memberId: string;
}

export interface ReleaseMemberClaimOutput {
  member: BackendMemberRecord;
  clearedPaymentProfile: boolean;
  clearedPin: boolean;
  evictedUids: string[];
  rotatedInviteSecret?: string;
}

export async function handleReleaseMemberClaim(
  store: BackendStoreAdapter,
  input: ReleaseMemberClaimInput,
  options?: HandlerOptions,
): Promise<ReleaseMemberClaimOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const tripId = assertSafeDocId(raw['tripId'], 'tripId');
  const memberId = assertSafeDocId(raw['memberId'], 'memberId');
  const nowIso = new Date(nowMillis(options)).toISOString();

  return store.runTransaction(async (tx) => {
    const trip = await tx.getTrip(tripId);
    if (!trip) {
      throw new RpcError('not-found', 'Trip not found.');
    }
    if (!trip.adminUids.includes(uid)) {
      throw new RpcError('permission-denied', 'Only a Trip Admin can release a member claim.');
    }

    const member = await tx.getMember(tripId, memberId);
    if (!member || member.isArchived) {
      throw new RpcError('not-found', 'Member not found or archived.');
    }

    // Unconditionally protect original trip creator (adminUids[0]) so adminUids[0] can never be lost (R2-12)
    const creatorUid = trip.adminUids[0];
    const currentProt = requireValidMemberProtection(member);
    if (
      creatorUid &&
      (currentProt.accountOwnerUid === creatorUid || member.claimedByUids.includes(creatorUid))
    ) {
      throw new RpcError(
        'permission-denied',
        'Cannot release the original trip creator claim.',
      );
    }

    // --- ALL READS BEFORE WRITES (P2-2: check other claims & read evictee joinedTripIds) ---
    const allMembers = await tx.listMembers(tripId);
    const pinsDoc = await tx.getPinSecrets(tripId);
    const existingPaymentProfile = await tx.getPaymentProfile(tripId, memberId);

    const evictionPlan = computeEffectiveTripEvictions({
      trip,
      allMembers,
      excludedMemberId: memberId,
      candidateEvictUids: member.claimedByUids.filter((evictedUid) => evictedUid !== uid),
    });
    const effectiveEvictedUids =
      evictionPlan.nextAllowedUids.length > 0 ? evictionPlan.effectiveEvictedUids : [];
    const nextAllowedUids =
      evictionPlan.nextAllowedUids.length > 0 ? evictionPlan.nextAllowedUids : trip.allowedUids;
    const nextAdminUids =
      evictionPlan.nextAllowedUids.length > 0 ? evictionPlan.nextAdminUids : trip.adminUids;

    const evictedUserJoinedMap = new Map<string, string[]>();
    for (const evictedUid of effectiveEvictedUids) {
      const joined = await tx.getUserJoinedTripIds(evictedUid);
      evictedUserJoinedMap.set(evictedUid, joined);
    }

    // --- ALL WRITES ---
    const updatedMember: BackendMemberRecord = applyProtection(
      member,
      'open',
      null,
      [],
    );

    let clearedPin = false;
    if (Object.prototype.hasOwnProperty.call(pinsDoc.pins, memberId)) {
      delete pinsDoc.pins[memberId];
      tx.setPinSecrets(tripId, pinsDoc);
      clearedPin = true;
    }

    let clearedPaymentProfile = false;
    if (existingPaymentProfile) {
      tx.deletePaymentProfile(tripId, memberId);
      clearedPaymentProfile = true;
    }

    for (const evictedUid of effectiveEvictedUids) {
      const prevJoined = evictedUserJoinedMap.get(evictedUid) ?? [];
      if (prevJoined.includes(tripId)) {
        tx.setUserJoinedTripIds(
          evictedUid,
          prevJoined.filter((id) => id !== tripId),
          nowIso,
        );
      }
    }

    // A8: Do NOT auto-rotate _secrets/invite on release-claim so helping one member never breaks
    // re-entry links for other Open Guests. Rotate invite link remains an explicit Trip Admin action.
    tx.setMember(tripId, updatedMember);
    tx.setTrip({
      ...trip,
      allowedUids: nextAllowedUids,
      adminUids: nextAdminUids,
      updatedAtIso: nowIso,
    });

    return {
      member: updatedMember,
      clearedPaymentProfile,
      clearedPin,
      evictedUids: effectiveEvictedUids,
    };
  });
}

// ---------------------------------------------------------------------------
// 9b. handleSetTripMemberAdmin (Server-enforced Account-only Trip Admin promotion)
// ---------------------------------------------------------------------------

export const MAX_ADMIN_UIDS_PER_TRIP = 10;

export interface SetTripMemberAdminInput {
  uid: string;
  tripId: string;
  memberId: string;
  makeAdmin: boolean;
}

export interface SetTripMemberAdminOutput {
  trip: BackendTripRecord;
  memberId: string;
  targetUid: string;
  isAdmin: boolean;
}

export async function handleSetTripMemberAdmin(
  store: BackendStoreAdapter,
  input: SetTripMemberAdminInput,
  options?: HandlerOptions,
): Promise<SetTripMemberAdminOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const tripId = assertSafeDocId(raw['tripId'], 'tripId');
  const memberId = assertSafeDocId(raw['memberId'], 'memberId');
  const makeAdmin = raw['makeAdmin'];
  if (typeof makeAdmin !== 'boolean') {
    throw new RpcError('invalid-argument', 'makeAdmin must be a boolean.');
  }

  const nowIso = new Date(nowMillis(options)).toISOString();

  return store.runTransaction(async (tx) => {
    const trip = await tx.getTrip(tripId);
    if (!trip) {
      throw new RpcError('not-found', 'Trip not found.');
    }
    if (!trip.adminUids.includes(uid)) {
      throw new RpcError('permission-denied', 'Only a Trip Admin can manage Trip Admin roles.');
    }

    const member = await tx.getMember(tripId, memberId);
    if (!member || member.isArchived) {
      throw new RpcError('not-found', 'Member not found or archived.');
    }

    const prot = requireValidMemberProtection(member);
    const creatorUid = trip.adminUids[0];
    let targetUid = prot.accountOwnerUid ?? member.claimedByUids[0] ?? '';
    let nextAdminUids: string[];
    if (makeAdmin) {
      if (!isAccountProtected(prot.protectionMode) || !prot.accountOwnerUid) {
        throw new RpcError(
          'failed-precondition',
          'ACCOUNT_REQUIRED_FOR_ADMIN: Only members with a linked account can become Trip Admins.',
        );
      }
      targetUid = prot.accountOwnerUid;
      if (!trip.allowedUids.includes(targetUid)) {
        throw new RpcError(
          'failed-precondition',
          'Target member account is not currently joined to this trip.',
        );
      }
      nextAdminUids = Array.from(new Set([...trip.adminUids, targetUid]));
      if (nextAdminUids.length > MAX_ADMIN_UIDS_PER_TRIP) {
        throw new RpcError(
          'resource-exhausted',
          `Trip cannot exceed ${MAX_ADMIN_UIDS_PER_TRIP} administrators.`,
        );
      }
    } else {
      const removeSet = new Set<string>(member.claimedByUids);
      if (prot.accountOwnerUid) {
        removeSet.add(prot.accountOwnerUid);
      }
      if (removeSet.size === 0) {
        throw new RpcError(
          'failed-precondition',
          'Target member has no claimed accounts to demote.',
        );
      }
      if (creatorUid && removeSet.has(creatorUid) && uid !== creatorUid) {
        throw new RpcError(
          'permission-denied',
          'Co-admins cannot demote the original trip creator.',
        );
      }
      nextAdminUids = trip.adminUids.filter((u) => !removeSet.has(u));
      if (nextAdminUids.length < 1) {
        throw new RpcError(
          'failed-precondition',
          'Cannot remove the last trip administrator.',
        );
      }
    }

    const updatedTrip: BackendTripRecord = {
      ...trip,
      adminUids: nextAdminUids,
      updatedAtIso: nowIso,
    };
    tx.setTrip(updatedTrip);

    return {
      trip: updatedTrip,
      memberId,
      targetUid,
      isAdmin: nextAdminUids.includes(targetUid),
    };
  });
}

// ---------------------------------------------------------------------------
// 9c. handleSyncAccountClaim (Per-trip bounded ownership upgrade after Email linking)
// ---------------------------------------------------------------------------

export const MAX_SYNC_ACCOUNT_CLAIM_PAIRS = 25;

export interface SyncAccountClaimPair {
  tripId: string;
  memberId: string;
}

export interface SyncAccountClaimInput {
  uid: string;
  callerAuth: CallerAuthContext;
  pairs: SyncAccountClaimPair[];
  confirmAccountTakeover?: boolean;
}

export interface SyncAccountClaimPairOutcome {
  tripId: string;
  memberId: string;
  status: 'upgraded' | 'already-owned' | 'skipped';
  protectionMode?: MemberProtectionMode;
  reason?: SyncAccountClaimSkipReason;
}

export interface SyncAccountClaimOutput {
  results: SyncAccountClaimPairOutcome[];
}

export async function handleSyncAccountClaim(
  store: BackendStoreAdapter,
  input: SyncAccountClaimInput,
  options?: HandlerOptions,
): Promise<SyncAccountClaimOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const callerAuth = raw['callerAuth'] as CallerAuthContext | undefined;
  if (!callerAuth || callerAuth.uid !== uid || !callerAuth.hasPasswordProvider) {
    throw new RpcError(
      'failed-precondition',
      'EMAIL_LINK_REQUIRED: Link your account with email and password first.',
    );
  }
  const rawPairs = raw['pairs'];
  if (!Array.isArray(rawPairs) || rawPairs.length > MAX_SYNC_ACCOUNT_CLAIM_PAIRS) {
    throw new RpcError(
      'invalid-argument',
      `pairs must be an array of at most ${MAX_SYNC_ACCOUNT_CLAIM_PAIRS} entries.`,
    );
  }
  const confirmAccountTakeover = raw['confirmAccountTakeover'] === true;

  // Deduplicate pairs by tripId BEFORE opening any Firestore reads (R2-2 / P2-5)
  const dedupedByTrip = new Map<string, string>();
  for (let i = 0; i < rawPairs.length; i += 1) {
    const pair = rawPairs[i];
    if (!isPlainObject(pair)) {
      throw new RpcError('invalid-argument', `pairs[${i}] must be an object.`);
    }
    const tId = assertSafeDocId(pair['tripId'], `pairs[${i}].tripId`);
    const mId = assertSafeDocId(pair['memberId'], `pairs[${i}].memberId`);
    if (!dedupedByTrip.has(tId)) {
      dedupedByTrip.set(tId, mId);
    }
  }

  if (dedupedByTrip.size === 0) {
    return { results: [] };
  }

  // Intersect candidate tripIds with caller's users/{uid}.joinedTripIds in 1 read
  const joinedTripSet = new Set(
    await store.runTransaction(async (tx) => tx.getUserJoinedTripIds(uid)),
  );
  const nowIso = new Date(nowMillis(options)).toISOString();
  const results: SyncAccountClaimPairOutcome[] = [];

  for (const [tripId, memberId] of dedupedByTrip.entries()) {
    if (!joinedTripSet.has(tripId)) {
      results.push({ tripId, memberId, status: 'skipped', reason: 'not-joined' });
      continue;
    }

    const pairResult = await store.runTransaction<SyncAccountClaimPairOutcome>(async (tx) => {
      const trip = await tx.getTrip(tripId);
      if (!trip || !trip.allowedUids.includes(uid)) {
        return { tripId, memberId, status: 'skipped', reason: 'not-member' };
      }
      const member = await tx.getMember(tripId, memberId);
      if (!member || member.isArchived || !member.claimedByUids.includes(uid)) {
        return { tripId, memberId, status: 'skipped', reason: 'not-claimed' };
      }

      const prot = requireValidMemberProtection(member);
      if (prot.accountOwnerUid === uid) {
        return {
          tripId,
          memberId,
          status: 'already-owned',
          protectionMode: prot.protectionMode,
        };
      }
      if (prot.accountOwnerUid !== null && prot.accountOwnerUid !== uid) {
        return {
          tripId,
          memberId,
          status: 'skipped',
          protectionMode: prot.protectionMode,
          reason: 'owned-by-other',
        };
      }

      const otherClaimants = member.claimedByUids.filter((u) => u !== uid);

      if (prot.protectionMode === 'open') {
        if (otherClaimants.length > 0 && !confirmAccountTakeover) {
          return {
            tripId,
            memberId,
            status: 'skipped',
            protectionMode: 'open',
            reason: 'confirm-takeover-required',
          };
        }

        // Lazy listMembers ONLY when an eviction is actually needed (R2-2 / P2-5)
        let evictionPlan = {
          effectiveEvictedUids: [] as string[],
          nextAllowedUids: trip.allowedUids,
          nextAdminUids: trip.adminUids,
        };
        const evictedJoinedMap = new Map<string, string[]>();
        if (otherClaimants.length > 0) {
          const allMembers = await tx.listMembers(tripId);
          evictionPlan = computeEffectiveTripEvictions({
            trip,
            allMembers,
            excludedMemberId: memberId,
            candidateEvictUids: otherClaimants,
          });
          for (const eUid of evictionPlan.effectiveEvictedUids) {
            if (eUid === uid) continue;
            evictedJoinedMap.set(eUid, await tx.getUserJoinedTripIds(eUid));
          }
        }

        const updatedMember = applyProtection(member, 'account', uid, [uid]);
        tx.setMember(tripId, updatedMember);
        for (const eUid of evictionPlan.effectiveEvictedUids) {
          if (eUid === uid) continue;
          const prevJoined = evictedJoinedMap.get(eUid) ?? [];
          if (prevJoined.includes(tripId)) {
            tx.setUserJoinedTripIds(
              eUid,
              prevJoined.filter((id) => id !== tripId),
              nowIso,
            );
          }
        }
        if (otherClaimants.length > 0) {
          tx.appendActivity(tripId, {
            id: generateEntityId('act'),
            tripId,
            action: 'member_renamed',
            actorMemberId: member.id,
            actorUid: uid,
            summaryText: `${member.nickname} (locked to account)`,
            createdAtIso: nowIso,
          });
        }
        tx.setTrip({
          ...trip,
          allowedUids: evictionPlan.nextAllowedUids,
          adminUids: evictionPlan.nextAdminUids,
          updatedAtIso: nowIso,
        });

        return {
          tripId,
          memberId,
          status: 'upgraded',
          protectionMode: 'account',
        };
      }

      // prot.protectionMode === 'pin' (accountOwnerUid === null):
      // Upgrade to 'account_pin' ONLY when uid set the PIN OR is the sole claimant (R2-2!)
      const pinsDoc = await tx.getPinSecrets(tripId);
      const pinEntry = pinsDoc.pins[memberId];
      const canUpgradePinOwner =
        otherClaimants.length === 0 || pinEntry?.pinSetByUid === uid;
      if (!canUpgradePinOwner) {
        return {
          tripId,
          memberId,
          status: 'skipped',
          protectionMode: 'pin',
          reason: 'shared-pin-not-originator',
        };
      }

      const updatedMember = applyProtection(member, 'account_pin', uid, member.claimedByUids);
      if (pinEntry && pinEntry.pinSetByUid !== uid) {
        pinEntry.pinSetByUid = uid;
        tx.setPinSecrets(tripId, pinsDoc);
      }
      tx.setMember(tripId, updatedMember);
      tx.setTrip({
        ...trip,
        updatedAtIso: nowIso,
      });

      return {
        tripId,
        memberId,
        status: 'upgraded',
        protectionMode: 'account_pin',
      };
    });

    results.push(pairResult);
  }

  return { results };
}

// ---------------------------------------------------------------------------
// 10. handleBillingBudgetAlert (P1-2: Automatic GCP Billing Kill Switch)
// ---------------------------------------------------------------------------

export interface BillingBudgetPubSubPayload {
  budgetDisplayName?: string;
  alertThresholdExceeded?: number;
  costAmount?: number;
  budgetAmount?: number;
  currencyCode?: string;
}

export interface BillingBudgetAlertOutput {
  killSwitchTriggered: boolean;
  record: KillSwitchRecord | null;
}

export async function handleBillingBudgetAlert(
  store: BackendStoreAdapter,
  payload: BillingBudgetPubSubPayload,
  options?: HandlerOptions & { hardStopThresholdRatio?: number },
): Promise<BillingBudgetAlertOutput> {
  const nowIso = new Date(nowMillis(options)).toISOString();
  const thresholdRatio = options?.hardStopThresholdRatio ?? 1.0;
  const costAmount = typeof payload.costAmount === 'number' ? payload.costAmount : 0;
  const budgetAmount = typeof payload.budgetAmount === 'number' ? payload.budgetAmount : 0;
  const exceededRatio =
    typeof payload.alertThresholdExceeded === 'number'
      ? payload.alertThresholdExceeded
      : budgetAmount > 0
        ? costAmount / budgetAmount
        : 0;

  if (exceededRatio < thresholdRatio && !(budgetAmount > 0 && costAmount >= budgetAmount)) {
    return { killSwitchTriggered: false, record: null };
  }

  const record: KillSwitchRecord = {
    enabled: true,
    reason: 'Cloud Billing budget hard-stop threshold exceeded.',
    triggeredAtIso: nowIso,
    costAmount,
    budgetAmount,
    ...(typeof payload.currencyCode === 'string' ? { currencyCode: payload.currencyCode } : {}),
    ...(typeof payload.budgetDisplayName === 'string'
      ? { budgetDisplayName: payload.budgetDisplayName.slice(0, 120) }
      : {}),
  };

  await store.runTransaction(async (tx) => {
    tx.setKillSwitch?.(record);
  });

  return { killSwitchTriggered: true, record };
}

export interface ListAdminTripRequestsInput {
  uid: string;
}

export interface ListAdminTripRequestsOutput {
  isPlatformAdmin: boolean;
  requests: AdminEnrichedTripRequestRecord[];
}

export async function handleListAdminTripRequests(
  store: BackendStoreAdapter,
  input: ListAdminTripRequestsInput,
  lookupAuthUser: LookupAuthUserFn,
  options?: TripCreationHandlerOptions,
): Promise<ListAdminTripRequestsOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);

  const txResult = await store.runTransaction(async (tx) => {
    const storeAdminUids = await tx.getPlatformAdminUids();
    const adminUids = resolvePlatformAdminUids(storeAdminUids, options?.envAdminUidsRaw);
    if (!adminUids.includes(uid)) {
      return {
        isPlatformAdmin: false,
        pending: [] as BackendTripRequestRecord[],
      };
    }

    const pending = await tx.listPendingTripRequests();
    pending.sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso));
    return {
      isPlatformAdmin: true,
      pending,
    };
  });

  if (!txResult.isPlatformAdmin) {
    return {
      isPlatformAdmin: false,
      requests: [],
    };
  }

  const enriched: AdminEnrichedTripRequestRecord[] = [];
  for (const req of txResult.pending) {
    let requesterEmail: string | null;
    let requesterEmailVerified: boolean;
    try {
      const authInfo = await lookupAuthUser(req.requesterUid);
      requesterEmail =
        typeof authInfo.email === 'string' && authInfo.email.trim().length > 0
          ? authInfo.email.trim()
          : null;
      requesterEmailVerified = Boolean(authInfo.emailVerified);
    } catch {
      requesterEmail = null;
      requesterEmailVerified = false;
    }
    enriched.push({
      ...req,
      requesterEmail,
      requesterEmailVerified,
    });
  }

  return {
    isPlatformAdmin: true,
    requests: enriched,
  };
}

export type ReviewTripRequestDecision = 'approve' | 'reject';

export interface ReviewTripRequestInput {
  uid: string;
  requestId: string;
  decision: ReviewTripRequestDecision;
}

export interface ReviewTripRequestOutput {
  request: BackendTripRequestRecord;
  trip?: BackendTripRecord;
  myMemberId?: string;
}

export async function handleReviewTripRequest(
  store: BackendStoreAdapter,
  input: ReviewTripRequestInput,
  options?: TripCreationHandlerOptions,
): Promise<ReviewTripRequestOutput> {
  const raw = assertInputObject(input);
  const uid = assertAuthenticatedUid(raw['uid']);
  const requestId = assertSafeDocId(raw['requestId'], 'requestId');
  const decision = raw['decision'];

  if (decision !== 'approve' && decision !== 'reject') {
    throw new RpcError('invalid-argument', 'decision must be either "approve" or "reject".');
  }

  const nowMs = nowMillis(options);
  const nowIso = new Date(nowMs).toISOString();

  return store.runTransaction(async (tx) => {
    // --- ALL READS FIRST ---
    const storeAdminUids = await tx.getPlatformAdminUids();
    const adminUids = resolvePlatformAdminUids(storeAdminUids, options?.envAdminUidsRaw);
    if (!adminUids.includes(uid)) {
      throw new RpcError(
        'permission-denied',
        'Only a Platform Admin can approve or reject trip creation requests.',
      );
    }

    const existingReq = await tx.getTripRequest(requestId);
    if (!existingReq) {
      throw new RpcError('not-found', 'Trip creation request not found.');
    }
    if (existingReq.status !== 'pending') {
      throw new RpcError(
        'failed-precondition',
        `Trip creation request has already been reviewed (${existingReq.status}).`,
      );
    }

    const requesterSummary =
      decision === 'approve' ? await tx.getUserSummary(existingReq.requesterUid) : null;

    // --- ALL WRITES AFTER ---
    if (decision === 'reject') {
      const rejectedReq: BackendTripRequestRecord = {
        ...existingReq,
        status: 'rejected',
        updatedAtIso: nowIso,
        reviewedAtIso: nowIso,
        reviewedByUid: uid,
      };
      tx.setTripRequest(rejectedReq);
      return {
        request: rejectedReq,
      };
    }

    const provisioned = provisionTripWritesInTx(tx, {
      ownerUid: existingReq.requesterUid,
      tripName: existingReq.tripName,
      baseCurrency: existingReq.baseCurrency,
      creatorNickname: existingReq.creatorNickname,
      extraMemberNames: existingReq.initialMemberNames,
      userSummary: requesterSummary ?? {
        exists: false,
        displayName: existingReq.requesterDisplayName,
        savedPayments: {},
        joinedTripIds: [],
      },
      nowMs,
    });

    const approvedReq: BackendTripRequestRecord = {
      ...existingReq,
      status: 'approved',
      approvedTripId: provisioned.trip.id,
      updatedAtIso: nowIso,
      reviewedAtIso: nowIso,
      reviewedByUid: uid,
    };
    tx.setTripRequest(approvedReq);

    return {
      request: approvedReq,
      trip: provisioned.trip,
      myMemberId: provisioned.myMemberId,
    };
  });
}

// ---------------------------------------------------------------------------
// Transactional In-Memory Store Adapter (for deterministic adversarial testing)
// ---------------------------------------------------------------------------

interface StoreSnapshot {
  trips: Map<string, BackendTripRecord>;
  inviteSecrets: Map<string, InviteSecretRecord>;
  pinSecrets: Map<string, TripPinSecretsRecord>;
  members: Map<string, Map<string, BackendMemberRecord>>;
  subgroups: Map<string, Map<string, BackendSubgroupRecord>>;
  paymentProfiles: Map<string, Map<string, BackendPaymentProfileRecord>>;
  expenses: Map<string, Map<string, BackendExpenseRecord>>;
  activity: Map<string, BackendActivityRecord[]>;
  userJoinedTrips: Map<string, string[]>;
  userDisplayNames: Map<string, string>;
  userSavedPayments: Map<string, Record<string, string>>;
  platformAdminUids: string[];
  tripRequests: Map<string, BackendTripRequestRecord>;
  killSwitch: KillSwitchRecord | null;
  featureFlags: BackendFeatureFlagsRecord | null;
  featureFlagsAudit: FeatureFlagsAuditRecord | null;
}

function cloneValue<T>(val: T): T {
  return structuredClone(val);
}

export class InMemoryBackendStore implements BackendStoreAdapter {
  private state: StoreSnapshot = {
    trips: new Map(),
    inviteSecrets: new Map(),
    pinSecrets: new Map(),
    members: new Map(),
    subgroups: new Map(),
    paymentProfiles: new Map(),
    expenses: new Map(),
    activity: new Map(),
    userJoinedTrips: new Map(),
    userDisplayNames: new Map(),
    userSavedPayments: new Map(),
    platformAdminUids: [],
    tripRequests: new Map(),
    killSwitch: null,
    featureFlags: null,
    featureFlagsAudit: null,
  };

  peekKillSwitch(): KillSwitchRecord | null {
    return this.state.killSwitch ? cloneValue(this.state.killSwitch) : null;
  }

  peekFeatureFlags(): BackendFeatureFlagsRecord | null {
    return this.state.featureFlags ? cloneValue(this.state.featureFlags) : null;
  }

  peekFeatureFlagsAudit(): FeatureFlagsAuditRecord | null {
    return this.state.featureFlagsAudit ? cloneValue(this.state.featureFlagsAudit) : null;
  }

  seedFeatureFlags(record: BackendFeatureFlagsRecord | null): void {
    this.state.featureFlags = record ? cloneValue(record) : null;
  }

  seedPlatformAdminUids(uids: readonly string[]): void {
    this.state.platformAdminUids = cloneValue([...uids]);
  }

  seedUserSummary(
    uid: string,
    summary: {
      displayName?: string;
      savedPayments?: Record<string, string>;
      joinedTripIds?: string[];
    },
  ): void {
    if (summary.displayName !== undefined) {
      this.state.userDisplayNames.set(uid, summary.displayName);
    }
    if (summary.savedPayments !== undefined) {
      this.state.userSavedPayments.set(uid, cloneValue(summary.savedPayments));
    }
    if (summary.joinedTripIds !== undefined) {
      this.state.userJoinedTrips.set(uid, cloneValue(summary.joinedTripIds));
    }
  }

  seedTripRequest(request: BackendTripRequestRecord): void {
    this.state.tripRequests.set(request.id, cloneValue(request));
  }

  peekTripRequest(requestId: string): BackendTripRequestRecord | null {
    const req = this.state.tripRequests.get(requestId);
    return req ? cloneValue(req) : null;
  }

  peekAllTripRequests(): BackendTripRequestRecord[] {
    return cloneValue(Array.from(this.state.tripRequests.values()));
  }

  seedTrip(trip: BackendTripRecord): void {
    this.state.trips.set(trip.id, cloneValue(trip));
  }

  seedMember(tripId: string, member: BackendMemberRecord): void {
    let map = this.state.members.get(tripId);
    if (!map) {
      map = new Map();
      this.state.members.set(tripId, map);
    }
    map.set(member.id, cloneValue(member));
  }

  seedSubgroup(tripId: string, subgroup: BackendSubgroupRecord): void {
    let map = this.state.subgroups.get(tripId);
    if (!map) {
      map = new Map();
      this.state.subgroups.set(tripId, map);
    }
    map.set(subgroup.id, cloneValue(subgroup));
  }

  seedPaymentProfile(tripId: string, profile: BackendPaymentProfileRecord): void {
    let map = this.state.paymentProfiles.get(tripId);
    if (!map) {
      map = new Map();
      this.state.paymentProfiles.set(tripId, map);
    }
    map.set(profile.memberId, cloneValue(profile));
  }

  seedExpense(tripId: string, expense: BackendExpenseRecord): void {
    let map = this.state.expenses.get(tripId);
    if (!map) {
      map = new Map();
      this.state.expenses.set(tripId, map);
    }
    map.set(expense.id, cloneValue(expense));
  }

  seedPinSecrets(tripId: string, secrets: TripPinSecretsRecord): void {
    this.state.pinSecrets.set(tripId, cloneValue(secrets));
  }

  peekTrip(tripId: string): BackendTripRecord | null {
    const t = this.state.trips.get(tripId);
    return t ? cloneValue(t) : null;
  }

  peekMember(tripId: string, memberId: string): BackendMemberRecord | null {
    const m = this.state.members.get(tripId)?.get(memberId);
    return m ? cloneValue(m) : null;
  }

  peekPaymentProfile(tripId: string, memberId: string): BackendPaymentProfileRecord | null {
    const p = this.state.paymentProfiles.get(tripId)?.get(memberId);
    return p ? cloneValue(p) : null;
  }

  peekExpense(tripId: string, expenseId: string): BackendExpenseRecord | null {
    const e = this.state.expenses.get(tripId)?.get(expenseId);
    return e ? cloneValue(e) : null;
  }

  peekActivities(tripId: string): BackendActivityRecord[] {
    return cloneValue(this.state.activity.get(tripId) ?? []);
  }

  peekPinSecrets(tripId: string): TripPinSecretsRecord {
    return cloneValue(this.state.pinSecrets.get(tripId) ?? { pins: {} });
  }

  peekInviteSecret(tripId: string): InviteSecretRecord | null {
    const inv = this.state.inviteSecrets.get(tripId);
    return inv ? cloneValue(inv) : null;
  }

  peekUserJoinedTrips(uid: string): string[] {
    return cloneValue(this.state.userJoinedTrips.get(uid) ?? []);
  }

  async runTransaction<T>(fn: (tx: BackendTransaction) => Promise<T>): Promise<T> {
    const working = cloneValue(this.state);
    let hasWritten = false;
    const readUserUids = new Set<string>();

    const assertCanRead = () => {
      if (hasWritten) {
        throw new Error(
          'Firestore transaction invariant violation: all reads must execute before any writes.',
        );
      }
    };

    const tx: BackendTransaction = {
      async getTrip(tripId) {
        assertCanRead();
        const t = working.trips.get(tripId);
        return t ? cloneValue(t) : null;
      },
      setTrip(trip) {
        hasWritten = true;
        working.trips.set(trip.id, cloneValue(trip));
      },
      async getInviteSecret(tripId) {
        assertCanRead();
        const s = working.inviteSecrets.get(tripId);
        return s ? cloneValue(s) : null;
      },
      setInviteSecret(tripId, secret) {
        hasWritten = true;
        working.inviteSecrets.set(tripId, cloneValue(secret));
      },
      async getPinSecrets(tripId) {
        assertCanRead();
        return cloneValue(working.pinSecrets.get(tripId) ?? { pins: {} });
      },
      setPinSecrets(tripId, secrets) {
        hasWritten = true;
        working.pinSecrets.set(tripId, cloneValue(secrets));
      },
      async getMember(tripId, memberId) {
        assertCanRead();
        const m = working.members.get(tripId)?.get(memberId);
        return m ? cloneValue(m) : null;
      },
      async listMembers(tripId) {
        assertCanRead();
        const map = working.members.get(tripId);
        return map ? cloneValue(Array.from(map.values())) : [];
      },
      setMember(tripId, member) {
        hasWritten = true;
        let map = working.members.get(tripId);
        if (!map) {
          map = new Map();
          working.members.set(tripId, map);
        }
        map.set(member.id, cloneValue(member));
      },
      async listSubgroups(tripId) {
        assertCanRead();
        const map = working.subgroups.get(tripId);
        return map ? cloneValue(Array.from(map.values())) : [];
      },
      setSubgroup(tripId, subgroup) {
        hasWritten = true;
        let map = working.subgroups.get(tripId);
        if (!map) {
          map = new Map();
          working.subgroups.set(tripId, map);
        }
        map.set(subgroup.id, cloneValue(subgroup));
      },
      async getPaymentProfile(tripId, memberId) {
        assertCanRead();
        const p = working.paymentProfiles.get(tripId)?.get(memberId);
        return p ? cloneValue(p) : null;
      },
      setPaymentProfile(tripId, profile) {
        hasWritten = true;
        let map = working.paymentProfiles.get(tripId);
        if (!map) {
          map = new Map();
          working.paymentProfiles.set(tripId, map);
        }
        map.set(profile.memberId, cloneValue(profile));
      },
      deletePaymentProfile(tripId, memberId) {
        hasWritten = true;
        working.paymentProfiles.get(tripId)?.delete(memberId);
      },
      async listExpenses(tripId) {
        assertCanRead();
        const map = working.expenses.get(tripId);
        return map ? cloneValue(Array.from(map.values())) : [];
      },
      setExpense(tripId, expense) {
        hasWritten = true;
        let map = working.expenses.get(tripId);
        if (!map) {
          map = new Map();
          working.expenses.set(tripId, map);
        }
        map.set(expense.id, cloneValue(expense));
      },
      appendActivity(tripId, entry) {
        hasWritten = true;
        const list = working.activity.get(tripId) ?? [];
        list.push(cloneValue(entry));
        working.activity.set(tripId, list);
      },
      async getUserJoinedTripIds(uid) {
        assertCanRead();
        readUserUids.add(uid);
        return cloneValue(working.userJoinedTrips.get(uid) ?? []);
      },
      setUserJoinedTripIds(uid, joinedTripIds) {
        if (!readUserUids.has(uid)) {
          throw new Error(
            `Transaction invariant violation: setUserJoinedTripIds("${uid}") called before reading users/${uid}.`,
          );
        }
        hasWritten = true;
        working.userJoinedTrips.set(uid, cloneValue(joinedTripIds));
      },
      async getPlatformAdminUids(_options?: { bypassCache?: boolean }) {
        assertCanRead();
        return cloneValue(working.platformAdminUids);
      },
      async getFeatureFlags() {
        assertCanRead();
        return working.featureFlags ? cloneValue(working.featureFlags) : null;
      },
      setFeatureFlags(record) {
        hasWritten = true;
        working.featureFlags = cloneValue(record);
      },
      async getFeatureFlagsAudit() {
        assertCanRead();
        return working.featureFlagsAudit ? cloneValue(working.featureFlagsAudit) : null;
      },
      setFeatureFlagsAudit(record) {
        hasWritten = true;
        working.featureFlagsAudit = cloneValue(record);
      },
      async getUserSummary(uid) {
        assertCanRead();
        readUserUids.add(uid);
        const hasJoined = working.userJoinedTrips.has(uid);
        const hasName = working.userDisplayNames.has(uid);
        const hasPayments = working.userSavedPayments.has(uid);
        return {
          exists: hasJoined || hasName || hasPayments,
          displayName: working.userDisplayNames.get(uid) ?? '',
          savedPayments: cloneValue(working.userSavedPayments.get(uid) ?? {}),
          joinedTripIds: cloneValue(working.userJoinedTrips.get(uid) ?? []),
        };
      },
      setUserProfileSummary(uid, joinedTripIds, _updatedAtIso, displayNameFallback) {
        hasWritten = true;
        working.userJoinedTrips.set(uid, cloneValue(joinedTripIds));
        const currentName = working.userDisplayNames.get(uid) ?? '';
        if (!currentName.trim() && displayNameFallback && displayNameFallback.trim()) {
          working.userDisplayNames.set(uid, displayNameFallback.trim().slice(0, 60));
        }
      },
      async getTripRequest(requestId) {
        assertCanRead();
        const found = working.tripRequests.get(requestId);
        return found ? cloneValue(found) : null;
      },
      async listTripRequestsByRequester(requesterUid) {
        assertCanRead();
        const list: BackendTripRequestRecord[] = [];
        for (const req of working.tripRequests.values()) {
          if (req.requesterUid === requesterUid) {
            list.push(cloneValue(req));
          }
        }
        return list;
      },
      async listPendingTripRequests() {
        assertCanRead();
        const list: BackendTripRequestRecord[] = [];
        for (const req of working.tripRequests.values()) {
          if (req.status === 'pending') {
            list.push(cloneValue(req));
          }
        }
        return list;
      },
      setTripRequest(request) {
        hasWritten = true;
        working.tripRequests.set(request.id, cloneValue(request));
      },
      deleteTripRequest(requestId) {
        hasWritten = true;
        working.tripRequests.delete(requestId);
      },
      async getKillSwitch() {
        assertCanRead();
        return working.killSwitch ? cloneValue(working.killSwitch) : null;
      },
      setKillSwitch(record) {
        hasWritten = true;
        working.killSwitch = cloneValue(record);
      },
    };

    const result = await fn(tx);
    this.state = working;
    return result;
  }
}
