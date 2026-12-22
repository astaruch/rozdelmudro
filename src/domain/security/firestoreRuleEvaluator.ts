/**
 * src/domain/security/firestoreRuleEvaluator.ts
 *
 * Deterministic programmatic evaluator and stateful simulator faithfully mirroring
 * every collection, subcollection, helper function, and field-level constraint in
 * `firestore.rules` (Zero-Leak Subcollection Model).
 */

import type { SupportedCurrency } from '../types';

export interface RuleAuthContext {
  uid: string;
  signInProvider?: string;
  identitiesCount?: number;
}

export type RuleOperation = 'read' | 'create' | 'update' | 'delete';

export interface RuleEvalRequest {
  auth: RuleAuthContext | null;
  op: RuleOperation;
  path: string;
  requestData?: Record<string, unknown>;
}

export interface RuleEvaluationResult {
  allowed: boolean;
  reason: string;
}

const SUPPORTED_CURRENCIES = new Set<SupportedCurrency>([
  'EUR',
  'CHF',
  'CZK',
  'PLN',
  'HUF',
  'GBP',
  'USD',
  'JPY',
]);

const VALID_LOCALES = new Set(['sk', 'cs', 'en']);
const VALID_THEMES = new Set(['light', 'dark', 'system']);
const VALID_EXPENSE_TYPES = new Set(['expense', 'settlement']);
const VALID_SPLIT_MODES = new Set(['equal', 'exact', 'shares', 'percentage']);
const VALID_FX_RATE_SOURCES = new Set([
  'same-currency',
  'auto-ecb',
  'manual-rate',
  'manual-base-amount',
]);
const VALID_ACTIVITY_ACTIONS = new Set([
  'expense_created',
  'expense_updated',
  'expense_deleted',
  'expense_restored',
  'settlement_recorded',
  'member_renamed',
  'subgroup_saved',
]);

const ALLOWED_TRIP_KEYS = new Set([
  'id',
  'name',
  'baseCurrency',
  'adminUids',
  'allowedUids',
  'isSettled',
  'createdAtIso',
  'updatedAtIso',
]);

const ALLOWED_MEMBER_KEYS = new Set([
  'id',
  'nickname',
  'claimedByUids',
  'protectionMode',
  'accountOwnerUid',
  'isLocked',
  'isArchived',
  'createdAtIso',
]);

const ALLOWED_SUBGROUP_KEYS = new Set(['id', 'name', 'memberIds', 'updatedAtIso']);

const ALLOWED_PAYMENT_PROFILE_KEYS = new Set([
  'memberId',
  'iban',
  'holderName',
  'bic',
  'revtag',
  'twintPhone',
  'updatedAtIso',
  'configuredByOwner',
]);

const ALLOWED_EXPENSE_KEYS = new Set([
  'id',
  'tripId',
  'type',
  'description',
  'payerMemberId',
  'originalAmountMinor',
  'originalCurrency',
  'fxRateToBase',
  'fxRateSource',
  'baseAmountMinor',
  'splitMode',
  'splitInputs',
  'splitsBaseMinorUnits',
  'expenseDate',
  'revision',
  'createdAtIso',
  'updatedAtIso',
  'createdByMemberId',
  'createdByUid',
  'updatedByMemberId',
  'updatedByUid',
  'isDeleted',
]);

const ALLOWED_ACTIVITY_KEYS = new Set([
  'id',
  'tripId',
  'action',
  'actorMemberId',
  'actorUid',
  'targetExpenseId',
  'beforeSnapshot',
  'afterSnapshot',
  'afterRevision',
  'summaryText',
  'createdAtIso',
]);

const FORBIDDEN_JS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const SAFE_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
const REVTAG_REGEX = /^[a-zA-Z0-9._-]{1,32}$/;
const TWINT_PHONE_REGEX = /^\+41[0-9]{9}$/;

function isSafeId(val: unknown): val is string {
  return typeof val === 'string' && SAFE_ID_REGEX.test(val) && !FORBIDDEN_JS_KEYS.has(val);
}

function isPlainMap(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val);
}

function isFiniteNumber(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val);
}

function isValidIsoTimestamp(val: unknown): val is string {
  return typeof val === 'string' && val.length >= 10 && val.length <= 40;
}

function hasKey(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) {
      return false;
    }
  }
  return true;
}

function hasBoundedStringList(
  listVal: unknown,
  minLen: number,
  maxLen: number,
  maxChars: number,
): listVal is string[] {
  if (!Array.isArray(listVal) || listVal.length < minLen || listVal.length > maxLen) {
    return false;
  }
  let totalChars = 0;
  for (const item of listVal) {
    if (typeof item !== 'string') {
      return false;
    }
    totalChars += item.length;
    if (totalChars > maxChars) {
      return false;
    }
  }
  return true;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainMap(a) && isPlainMap(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (!hasKey(b, k) || !deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

function affectedKeysBetween(
  nextData: Record<string, unknown>,
  prevData: Record<string, unknown>,
): string[] {
  const allKeys = new Set([...Object.keys(nextData), ...Object.keys(prevData)]);
  const affected: string[] = [];
  for (const k of allKeys) {
    if (!hasKey(nextData, k) || !hasKey(prevData, k) || !deepEqual(nextData[k], prevData[k])) {
      affected.push(k);
    }
  }
  return affected;
}

function isOptionalStringMax(
  data: Record<string, unknown>,
  field: string,
  maxLen: number,
): boolean {
  if (!hasKey(data, field)) return true;
  const val = data[field];
  if (val === null || val === undefined) return true;
  return typeof val === 'string' && val.length <= maxLen;
}

function isOptionalRegexOrEmpty(
  data: Record<string, unknown>,
  field: string,
  regex: RegExp,
): boolean {
  if (!hasKey(data, field)) return true;
  const val = data[field];
  if (val === null || val === undefined) return true;
  return typeof val === 'string' && (val.length === 0 || regex.test(val));
}

function hasValidExpenseBounds(data: Record<string, unknown>): boolean {
  if (!isPlainMap(data) || hasKey(data, 'email') || !hasOnlyKeys(data, ALLOWED_EXPENSE_KEYS)) {
    return false;
  }

  const splitsBase = data['splitsBaseMinorUnits'];
  const splitInputs = data['splitInputs'];
  if (!isPlainMap(splitsBase) || !isPlainMap(splitInputs)) {
    return false;
  }

  const splitsBaseKeys = Object.keys(splitsBase);
  const splitInputKeys = Object.keys(splitInputs);
  const maxSplitInputs =
    data['splitMode'] === 'equal' ||
    (data['splitMode'] === 'exact' && deepEqual(splitInputs, splitsBase))
      ? 30
      : 20;
  if (
    splitsBaseKeys.length < 1 ||
    splitsBaseKeys.length > 30 ||
    splitsBaseKeys.join('').length > 2_000 ||
    splitInputKeys.length > maxSplitInputs ||
    splitInputKeys.join('').length > 2_000
  ) {
    return false;
  }

  let splitsSum = 0;
  for (const k of splitsBaseKeys) {
    const v = splitsBase[k];
    if (!isInt(v) || v < 0 || v > 1_000_000_000) {
      return false;
    }
    splitsSum += v;
  }
  if (splitsSum !== data['baseAmountMinor']) {
    return false;
  }
  for (const k of splitInputKeys) {
    const v = splitInputs[k];
    if (!isFiniteNumber(v) || v < 0 || v > 1_000_000_000) {
      return false;
    }
  }

  if (
    hasKey(data, 'fxRateSource') &&
    (typeof data['fxRateSource'] !== 'string' || !VALID_FX_RATE_SOURCES.has(data['fxRateSource']))
  ) {
    return false;
  }

  return (
    isSafeId(data['id']) &&
    isSafeId(data['tripId']) &&
    isSafeId(data['payerMemberId']) &&
    isSafeId(data['createdByMemberId']) &&
    isSafeId(data['updatedByMemberId']) &&
    typeof data['createdByUid'] === 'string' &&
    data['createdByUid'].length >= 1 &&
    data['createdByUid'].length <= 128 &&
    typeof data['updatedByUid'] === 'string' &&
    data['updatedByUid'].length >= 1 &&
    data['updatedByUid'].length <= 128 &&
    isInt(data['revision']) &&
    data['revision'] >= 1 &&
    data['revision'] <= 1_000_000 &&
    typeof data['type'] === 'string' &&
    VALID_EXPENSE_TYPES.has(data['type']) &&
    typeof data['splitMode'] === 'string' &&
    VALID_SPLIT_MODES.has(data['splitMode']) &&
    typeof data['originalCurrency'] === 'string' &&
    SUPPORTED_CURRENCIES.has(data['originalCurrency'] as SupportedCurrency) &&
    isInt(data['originalAmountMinor']) &&
    data['originalAmountMinor'] > 0 &&
    data['originalAmountMinor'] <= 1_000_000_000 &&
    isInt(data['baseAmountMinor']) &&
    data['baseAmountMinor'] > 0 &&
    data['baseAmountMinor'] <= 1_000_000_000 &&
    isFiniteNumber(data['fxRateToBase']) &&
    data['fxRateToBase'] > 0 &&
    data['fxRateToBase'] < 1_000_000 &&
    typeof data['description'] === 'string' &&
    data['description'].length <= 160 &&
    typeof data['isDeleted'] === 'boolean' &&
    typeof data['expenseDate'] === 'string' &&
    data['expenseDate'].length === 10 &&
    isValidIsoTimestamp(data['createdAtIso']) &&
    isValidIsoTimestamp(data['updatedAtIso'])
  );
}

function hasValidActivitySnapshot(snap: unknown, tripId: string): boolean {
  if (snap === null || snap === undefined) {
    return true;
  }
  return isPlainMap(snap) && hasValidExpenseBounds(snap) && snap['tripId'] === tripId;
}

export function normalizeFirestoreDocPath(rawPath: string): string[] | null {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.replace(/^\/+|\/+$/g, '');
  if (!trimmed) return null;
  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return null;
    }
  }
  if (segments.length % 2 !== 0) {
    return null;
  }
  return segments;
}

function deny(reason: string): RuleEvaluationResult {
  return { allowed: false, reason };
}

function allow(reason = 'Allowed by firestore.rules'): RuleEvaluationResult {
  return { allowed: true, reason };
}

/**
 * Evaluates a single read/create/update/delete operation against `firestore.rules`
 * given a snapshot of existing documents keyed by normalized path (e.g. `'trips/t1'`).
 */
export function evaluateFirestoreRule(
  documents: ReadonlyMap<string, Record<string, unknown>>,
  req: RuleEvalRequest,
): RuleEvaluationResult {
  const segments = normalizeFirestoreDocPath(req.path);
  if (!segments) {
    return deny('Invalid document path (must have non-empty collection/doc pairs).');
  }

  const canonicalPath = segments.join('/');
  const existing = documents.get(canonicalPath);
  const auth = req.auth;
  const isSignedIn = auth !== null && typeof auth.uid === 'string' && auth.uid.length > 0;

  if ((req.op === 'create' || req.op === 'update') && !isPlainMap(req.requestData)) {
    return deny('Write operation requires a valid request.resource.data map.');
  }

  if (req.op === 'create' && existing !== undefined) {
    return deny('Cannot create document that already exists.');
  }
  if (req.op === 'update' && existing === undefined) {
    return deny('Cannot update non-existent document.');
  }

  if (documents.has('_secrets/killSwitch')) {
    return deny('Emergency billing killSwitch (_secrets/killSwitch) is active; all client access frozen.');
  }

  const getTrip = (tripId: string): Record<string, unknown> | undefined =>
    isSafeId(tripId) ? documents.get(`trips/${tripId}`) : undefined;

  const isTripMember = (tripId: string): boolean => {
    if (!isSignedIn || !auth || !isSafeId(tripId)) return false;
    const trip = getTrip(tripId);
    if (!trip) return false;
    const allowedUids = trip['allowedUids'];
    return Array.isArray(allowedUids) && allowedUids.includes(auth.uid);
  };

  const isTripAdmin = (tripId: string): boolean => {
    if (!isSignedIn || !auth || !isSafeId(tripId)) return false;
    const trip = getTrip(tripId);
    if (!trip) return false;
    const adminUids = trip['adminUids'];
    return Array.isArray(adminUids) && adminUids.includes(auth.uid);
  };

  const getMember = (tripId: string, memberId: unknown): Record<string, unknown> | undefined => {
    if (!isSafeId(tripId) || !isSafeId(memberId)) {
      return undefined;
    }
    return documents.get(`trips/${tripId}/members/${memberId}`);
  };

  const memberExists = (tripId: string, memberId: unknown): boolean =>
    getMember(tripId, memberId) !== undefined;

  const isNonAnonymousAuth = (): boolean => {
    if (!isSignedIn || !auth) return false;
    if (typeof auth.signInProvider === 'string' && auth.signInProvider !== 'anonymous') {
      return true;
    }
    if (typeof auth.identitiesCount === 'number' && auth.identitiesCount > 0) {
      return true;
    }
    return false;
  };

  const isOpenMemberData = (member: Record<string, unknown>): boolean => {
    if (hasKey(member, 'protectionMode')) {
      return member['protectionMode'] === 'open';
    }
    return member['isLocked'] !== true;
  };

  const isProtectedMemberData = (member: Record<string, unknown>): boolean => {
    if (hasKey(member, 'protectionMode')) {
      return (
        member['protectionMode'] === 'pin' ||
        member['protectionMode'] === 'account' ||
        member['protectionMode'] === 'account_pin'
      );
    }
    return member['isLocked'] === true;
  };

  const isEffectivePaymentOwner = (member: Record<string, unknown>): boolean => {
    if (!auth || !isProtectedMemberData(member)) return false;
    const mode = member['protectionMode'];
    if (mode === 'account' || mode === 'account_pin') {
      return typeof member['accountOwnerUid'] === 'string' && auth.uid === member['accountOwnerUid'];
    }
    const claimed = Array.isArray(member['claimedByUids'])
      ? (member['claimedByUids'] as unknown[])
      : [];
    return claimed.includes(auth.uid);
  };

  const canActAsMember = (tripId: string, memberId: unknown): boolean => {
    if (!auth) return false;
    const member = getMember(tripId, memberId);
    if (!member) return false;
    const claimed = Array.isArray(member['claimedByUids'])
      ? (member['claimedByUids'] as unknown[])
      : [];
    return claimed.includes(auth.uid) || (isOpenMemberData(member) && claimed.length === 0);
  };

  // 1. match /users/{uid}
  if (segments.length === 2 && segments[0] === 'users') {
    const targetUid = segments[1]!;
    if (!isSignedIn || !auth || auth.uid !== targetUid) {
      return deny('users/{uid} is strictly owner-only (request.auth.uid == uid).');
    }

    if (req.op === 'read' || req.op === 'delete') {
      return allow('Owner read/delete on users/{uid}.');
    }

    const data = req.requestData!;
    if (hasKey(data, 'email')) {
      return deny('Storing raw email inside users/{uid} is forbidden.');
    }
    const allowedUserKeys = new Set([
      'uid',
      'displayName',
      'locale',
      'theme',
      'savedPayments',
      'notificationPrefs',
      'joinedTripIds',
      'fcmTokens',
      'updatedAtIso',
    ]);
    for (const k of Object.keys(data)) {
      if (!allowedUserKeys.has(k)) {
        return deny(`Unexpected field "${k}" in users/{uid} (strict < 8 KB schema allowlist).`);
      }
    }
    if (JSON.stringify(data).length > 8_192) {
      return deny('users/{uid} payload exceeds < 8 KB size ceiling.');
    }
    if (hasKey(data, 'uid') && data['uid'] !== targetUid) {
      return deny('users/{uid}.uid must match document path uid.');
    }
    if (
      hasKey(data, 'displayName') &&
      (typeof data['displayName'] !== 'string' || data['displayName'].length > 60)
    ) {
      return deny('users/{uid}.displayName must be a string <= 60 chars.');
    }
    if (hasKey(data, 'updatedAtIso') && !isValidIsoTimestamp(data['updatedAtIso'])) {
      return deny('users/{uid}.updatedAtIso must be a valid ISO timestamp string (10..40 chars).');
    }
    if (hasKey(data, 'savedPayments')) {
      if (!isPlainMap(data['savedPayments'])) {
        return deny('users/{uid}.savedPayments must be a map.');
      }
      const sp = data['savedPayments'];
      const allowedSpKeys = new Set(['iban', 'holderName', 'bic', 'revtag', 'twintPhone']);
      for (const k of Object.keys(sp)) {
        if (!allowedSpKeys.has(k)) {
          return deny(`Unexpected key "${k}" in users/{uid}.savedPayments.`);
        }
      }
      if (
        !isOptionalStringMax(sp, 'iban', 34) ||
        !isOptionalStringMax(sp, 'holderName', 70) ||
        !isOptionalStringMax(sp, 'bic', 11) ||
        !isOptionalStringMax(sp, 'revtag', 32) ||
        !isOptionalStringMax(sp, 'twintPhone', 12)
      ) {
        return deny('users/{uid}.savedPayments field exceeds length limit.');
      }
      const spEmpty = Object.keys(sp).length === 0;
      const unchangedLegacySavedPayments =
        existing !== undefined &&
        hasKey(existing, 'savedPayments') &&
        deepEqual(sp, existing['savedPayments']);
      if (!isNonAnonymousAuth() && !spEmpty && !unchangedLegacySavedPayments) {
        return deny('Anonymous users cannot write non-empty users/{uid}.savedPayments.');
      }
    }
    if (hasKey(data, 'notificationPrefs')) {
      if (!isPlainMap(data['notificationPrefs'])) {
        return deny('users/{uid}.notificationPrefs must be a map.');
      }
      const np = data['notificationPrefs'];
      const allowedNpKeys = new Set([
        'addedInvolvingMe',
        'editedInvolvingMe',
        'settledWithMe',
        'allTripActivity',
        'hideLockScreenAmounts',
        'mutedTripIds',
      ]);
      for (const k of Object.keys(np)) {
        if (!allowedNpKeys.has(k)) {
          return deny(`Unexpected key "${k}" in users/{uid}.notificationPrefs.`);
        }
      }
      for (const boolKey of [
        'addedInvolvingMe',
        'editedInvolvingMe',
        'settledWithMe',
        'allTripActivity',
        'hideLockScreenAmounts',
      ]) {
        if (hasKey(np, boolKey) && typeof np[boolKey] !== 'boolean') {
          return deny(`users/{uid}.notificationPrefs.${boolKey} must be a boolean.`);
        }
      }
      if (hasKey(np, 'mutedTripIds') && !hasBoundedStringList(np['mutedTripIds'], 0, 100, 1_200)) {
        return deny(
          'users/{uid}.notificationPrefs.mutedTripIds must be a string list (<= 100 items, <= 1200 total chars).',
        );
      }
    }
    if (!hasBoundedStringList(data['joinedTripIds'], 0, 100, 1_400)) {
      return deny(
        'users/{uid}.joinedTripIds must be a string list (<= 100 items, <= 1400 total chars).',
      );
    }
    if (!isPlainMap(data['fcmTokens'])) {
      return deny('users/{uid}.fcmTokens must be a map.');
    }
    const fcmMap = data['fcmTokens'];
    const fcmKeys = Object.keys(fcmMap);
    if (fcmKeys.length > 10 || fcmKeys.join('').length > 320) {
      return deny('users/{uid}.fcmTokens must have <= 10 keys (<= 320 total key chars).');
    }
    const validPlatforms = new Set(['android', 'ios-pwa', 'desktop']);
    for (const devKey of fcmKeys) {
      const entry = fcmMap[devKey];
      if (!isPlainMap(entry)) {
        return deny(`users/{uid}.fcmTokens.${devKey} must be a map.`);
      }
      const entryKeys = Object.keys(entry);
      if (
        entryKeys.some((k) => k !== 'token' && k !== 'platform' && k !== 'updatedAtIso') ||
        typeof entry['token'] !== 'string' ||
        entry['token'].length < 1 ||
        entry['token'].length > 350 ||
        typeof entry['platform'] !== 'string' ||
        !validPlatforms.has(entry['platform']) ||
        !isValidIsoTimestamp(entry['updatedAtIso'])
      ) {
        return deny(`users/{uid}.fcmTokens.${devKey} failed FcmDeviceToken schema bounds.`);
      }
    }
    if (typeof data['locale'] !== 'string' || !VALID_LOCALES.has(data['locale'])) {
      return deny("users/{uid}.locale must be in ['sk', 'cs', 'en'].");
    }
    if (typeof data['theme'] !== 'string' || !VALID_THEMES.has(data['theme'])) {
      return deny("users/{uid}.theme must be in ['light', 'dark', 'system'].");
    }

    return allow('Valid owner write on users/{uid}.');
  }

  // 1b. match /_secrets/{docId} (root server-private platform config)
  if (segments.length === 2 && segments[0] === '_secrets') {
    return deny('_secrets/{docId} denies all client reads and writes (Admin SDK only).');
  }

  // 1b-2. match /appConfig/{docId} (authenticated get on featureFlags only; Admin SDK writes only)
  if (segments.length === 2 && segments[0] === 'appConfig') {
    if (req.op === 'read') {
      if (!isSignedIn || !auth) {
        return deny('Unauthenticated read on appConfig/{docId}.');
      }
      if (segments[1] !== 'featureFlags') {
        return deny('Only appConfig/featureFlags may be read by signed-in clients.');
      }
      return allow('Authenticated get on appConfig/featureFlags.');
    }
    return deny('appConfig/{docId} denies all direct client writes (Admin SDK only).');
  }

  // 1c. match /tripRequests/{requestId} (requester-read-only, Admin SDK writes only, zero email stored)
  if (segments.length === 2 && segments[0] === 'tripRequests') {
    if (req.op === 'read') {
      if (!isSignedIn || !auth || !existing) {
        return deny('Unauthenticated or missing tripRequest document.');
      }
      if (existing['requesterUid'] !== auth.uid) {
        return deny('tripRequests/{requestId} can only be read by its requesterUid.');
      }
      return allow('Requester read on tripRequests/{requestId}.');
    }
    return deny(
      'tripRequests/{requestId} denies all direct client writes (managed via tripCreationGate RPC).',
    );
  }

  // 2. match /trips/{tripId}
  if (segments.length === 2 && segments[0] === 'trips') {
    const tripId = segments[1]!;

    if (req.op === 'read') {
      if (!isSignedIn || !auth || !existing) {
        return deny('Unauthenticated or missing trip document.');
      }
      const allowedUids = existing['allowedUids'];
      if (!Array.isArray(allowedUids) || !allowedUids.includes(auth.uid)) {
        return deny('Caller uid is not in trip.allowedUids.');
      }
      return allow('Trip member read on trips/{tripId}.');
    }

    if (req.op === 'create') {
      return deny(
        'Direct client creation on trips/{tripId} is forbidden (all trips are created via tripCreationGate RPC).',
      );
    }

    if (req.op === 'update') {
      if (!isSignedIn || !auth) {
        return deny('Only authenticated trip members can update trips/{tripId}.');
      }
      if (!isSafeId(tripId)) {
        return deny('Invalid tripId path parameter.');
      }
      const res = existing!;
      const data = req.requestData!;

      if (hasKey(data, 'email') || !hasOnlyKeys(data, ALLOWED_TRIP_KEYS)) {
        return deny('trips/{tripId} contains unexpected fields or forbidden email key.');
      }
      if (data['id'] !== tripId || data['id'] !== res['id']) {
        return deny('trip.id must match tripId path parameter.');
      }
      if (
        data['baseCurrency'] !== res['baseCurrency'] ||
        typeof data['baseCurrency'] !== 'string' ||
        !SUPPORTED_CURRENCIES.has(data['baseCurrency'] as SupportedCurrency)
      ) {
        return deny('trip.baseCurrency is immutable after creation.');
      }
      if (data['createdAtIso'] !== res['createdAtIso']) {
        return deny('trip.createdAtIso is immutable.');
      }
      if (!isValidIsoTimestamp(data['createdAtIso']) || !isValidIsoTimestamp(data['updatedAtIso'])) {
        return deny('trip.createdAtIso and trip.updatedAtIso must be ISO strings (10..40 chars).');
      }
      if (typeof data['isSettled'] !== 'boolean') {
        return deny('trip.isSettled must be a boolean.');
      }
      const name = data['name'];
      if (typeof name !== 'string' || name.length < 1 || name.length > 80) {
        return deny('Trip name must be 1..80 chars.');
      }
      const allowedUids = data['allowedUids'];
      const adminUids = data['adminUids'];
      if (!deepEqual(allowedUids, res['allowedUids'])) {
        return deny('trip.allowedUids cannot be mutated directly by clients (Admin SDK RPCs only).');
      }
      if (!deepEqual(adminUids, res['adminUids'])) {
        return deny('trip.adminUids cannot be mutated directly by clients (manageTripMembers set-admin RPC only).');
      }
      if (
        !hasBoundedStringList(allowedUids, 1, 50, 2_000) ||
        !hasBoundedStringList(adminUids, 1, 10, 400)
      ) {
        return deny('Trip allowedUids (1..50) or adminUids (1..10) bounds violated.');
      }
      if (!adminUids.every((u) => allowedUids.includes(u))) {
        return deny('Every trip adminUid must be present in allowedUids.');
      }
      const prevAllowed = Array.isArray(res['allowedUids']) ? (res['allowedUids'] as unknown[]) : [];
      const prevAdmins = Array.isArray(res['adminUids']) ? (res['adminUids'] as unknown[]) : [];
      if (!prevAllowed.includes(auth.uid)) {
        return deny('Only trip members can update trips/{tripId}.');
      }

      if (!prevAdmins.includes(auth.uid)) {
        const affected = affectedKeysBetween(data, res);
        const onlyUpdatedAtTouched =
          data['name'] === res['name'] &&
          data['isSettled'] === res['isSettled'] &&
          affected.every((k) => k === 'updatedAtIso');
        if (!onlyUpdatedAtTouched) {
          return deny(
            'Only Trip Admins can modify name or isSettled on trips/{tripId}.',
          );
        }
      }

      return allow('Valid update on trips/{tripId}.');
    }

    return deny('Deleting trips/{tripId} is forbidden.');
  }

  // 3. Trip subcollections: /trips/{tripId}/<subcollection>/{docId}
  if (segments.length === 4 && segments[0] === 'trips') {
    const tripId = segments[1]!;
    const subcol = segments[2]!;
    const childId = segments[3]!;

    // 3a. _secrets/{secretId}
    if (subcol === '_secrets') {
      return deny('trips/{tripId}/_secrets/{secretId} denies all client reads and writes.');
    }

    // 3b. members/{memberId}
    if (subcol === 'members') {
      if (req.op === 'read') {
        return isSafeId(tripId) && isTripMember(tripId)
          ? allow('Trip member read on members/{memberId}.')
          : deny('Non-member cannot read members/{memberId}.');
      }

      if (req.op === 'create') {
        return deny(
          'Direct client creation on members/{memberId} is forbidden (use manageTripMembers / joinTrip Admin SDK RPC to enforce <= 50 cap).',
        );
      }

      if (req.op === 'update') {
        if (!isSignedIn || !auth) {
          return deny('Only trip members can update members/{memberId}.');
        }
        if (!isSafeId(tripId) || !isSafeId(childId)) {
          return deny('Invalid tripId or memberId identifier.');
        }
        const res = existing!;
        const data = req.requestData!;
        if (hasKey(data, 'email') || !hasOnlyKeys(data, ALLOWED_MEMBER_KEYS)) {
          return deny('members/{memberId} contains unexpected fields or forbidden email key.');
        }
        const nickname = data['nickname'];
        const claimedByUids = data['claimedByUids'];
        const prevClaimed = Array.isArray(res['claimedByUids'])
          ? (res['claimedByUids'] as unknown[])
          : [];

        if (
          data['id'] !== res['id'] ||
          data['id'] !== childId ||
          data['createdAtIso'] !== res['createdAtIso']
        ) {
          return deny('member.id and member.createdAtIso are immutable.');
        }
        if (!isValidIsoTimestamp(data['createdAtIso'])) {
          return deny('member.createdAtIso must be an ISO string (10..40 chars).');
        }
        if (typeof nickname !== 'string' || nickname.length < 1 || nickname.length > 40) {
          return deny('member.nickname must be 1..40 chars.');
        }
        if (!hasBoundedStringList(claimedByUids, 0, 5, 400)) {
          return deny('member.claimedByUids size/bounds violated.');
        }
        if (!deepEqual(claimedByUids, prevClaimed)) {
          return deny(
            'member.claimedByUids cannot be mutated directly by clients (Admin SDK RPCs only).',
          );
        }
        if (data['isLocked'] !== res['isLocked']) {
          return deny(
            'member.isLocked cannot be mutated directly by clients (use verifyOrSetPin Admin SDK RPC).',
          );
        }
        if (
          hasKey(data, 'protectionMode') !== hasKey(res, 'protectionMode') ||
          (data['protectionMode'] ?? null) !== (res['protectionMode'] ?? null)
        ) {
          return deny(
            'member.protectionMode cannot be mutated or null-injected directly by clients (Admin SDK RPCs only).',
          );
        }
        if (
          hasKey(data, 'accountOwnerUid') !== hasKey(res, 'accountOwnerUid') ||
          (data['accountOwnerUid'] ?? null) !== (res['accountOwnerUid'] ?? null)
        ) {
          return deny(
            'member.accountOwnerUid cannot be mutated or null-injected directly by clients (Admin SDK RPCs only).',
          );
        }
        if (typeof data['isArchived'] !== 'boolean') {
          return deny('member.isArchived must be a boolean.');
        }
        if (!isTripMember(tripId)) {
          return deny('Only trip members can update members/{memberId}.');
        }

        const tripForArchive = getTrip(tripId);
        const creatorUidForArchive =
          tripForArchive && Array.isArray(tripForArchive['adminUids']) && tripForArchive['adminUids'].length > 0
            ? (tripForArchive['adminUids'][0] as string)
            : null;
        const unarchiveWithStaleClaims =
          res['isArchived'] === true && data['isArchived'] === false && prevClaimed.length > 0;
        const archiveTransitionOk =
          data['isArchived'] === res['isArchived'] ||
          (isTripAdmin(tripId) &&
            !unarchiveWithStaleClaims &&
            (!creatorUidForArchive ||
              (!prevClaimed.includes(creatorUidForArchive) &&
                res['accountOwnerUid'] !== creatorUidForArchive) ||
              auth.uid === creatorUidForArchive));
        if (!archiveTransitionOk) {
          return deny(
            'Only Trip Admins can modify member.isArchived, unarchiving requires 0 claimedByUids, and co-admins cannot archive the original trip creator.',
          );
        }

        const resMode = res['protectionMode'];
        const isAccountOwnedSlot = resMode === 'account' || resMode === 'account_pin';
        const nicknameTransitionOk =
          nickname === res['nickname'] ||
          (prevClaimed.length === 0 && isTripAdmin(tripId)) ||
          (prevClaimed.length > 0 &&
            (isAccountOwnedSlot
              ? auth.uid === (res['accountOwnerUid'] ?? null) || isTripAdmin(tripId)
              : prevClaimed.includes(auth.uid) || isTripAdmin(tripId)));
        if (!nicknameTransitionOk) {
          return deny(
            'Unclaimed member nicknames can only be edited by Trip Admins; account-owned nicknames only by accountOwnerUid or Trip Admin; guest nicknames by claimed owner or Trip Admin.',
          );
        }

        const isProtectedMember = res['isLocked'] === true || prevClaimed.length > 0;
        if (
          isProtectedMember &&
          !prevClaimed.includes(auth.uid) &&
          !isTripAdmin(tripId)
        ) {
          return deny(
            'Only claimedByUids owner or Trip Admin can update a claimed or PIN-locked member.',
          );
        }

        return allow('Valid update on members/{memberId}.');
      }

      return deny('Members cannot be hard-deleted (archive only).');
    }

    // 3c. subgroups/{subgroupId}
    if (subcol === 'subgroups') {
      if (req.op === 'read') {
        return isSafeId(tripId) && isTripMember(tripId)
          ? allow('Trip member read on subgroups/{subgroupId}.')
          : deny('Only trip members can access subgroups/{subgroupId}.');
      }
      if (req.op === 'delete') {
        if (!isSignedIn || !isSafeId(tripId) || !isSafeId(childId) || !isTripMember(tripId)) {
          return deny('Only trip members can delete subgroups/{subgroupId}.');
        }
        return existing
          ? allow('Trip member delete on subgroups/{subgroupId}.')
          : deny('Subgroup does not exist.');
      }

      if (!isSignedIn || !isSafeId(tripId) || !isSafeId(childId)) {
        return deny('Invalid auth or path identifiers on subgroups/{subgroupId}.');
      }
      const data = req.requestData!;
      if (hasKey(data, 'email') || !hasOnlyKeys(data, ALLOWED_SUBGROUP_KEYS)) {
        return deny('subgroups/{subgroupId} contains unexpected fields or forbidden email key.');
      }
      if (hasKey(data, 'id') && data['id'] !== childId) {
        return deny('subgroup.id must match subgroupId.');
      }
      const name = data['name'];
      const memberIds = data['memberIds'];
      if (typeof name !== 'string' || name.length < 1 || name.length > 40) {
        return deny('subgroup.name must be 1..40 chars.');
      }
      if (!hasBoundedStringList(memberIds, 1, 50, 2_000)) {
        return deny('subgroup.memberIds must be a bounded string list of 1..50 member IDs.');
      }
      if (hasKey(data, 'updatedAtIso') && !isValidIsoTimestamp(data['updatedAtIso'])) {
        return deny('subgroup.updatedAtIso must be an ISO string (10..40 chars).');
      }
      if (!isTripMember(tripId)) {
        return deny('Only trip members can access subgroups/{subgroupId}.');
      }
      return allow('Valid create/update on subgroups/{subgroupId}.');
    }

    // 3d. paymentProfiles/{memberId}
    if (subcol === 'paymentProfiles') {
      if (req.op === 'read') {
        return isSafeId(tripId) && isTripMember(tripId)
          ? allow('Trip member read on paymentProfiles/{memberId}.')
          : deny('Non-member cannot read paymentProfiles/{memberId}.');
      }

      if (!isSignedIn || !auth || !isSafeId(tripId) || !isSafeId(childId)) {
        return deny('Invalid auth or path identifiers on paymentProfiles/{memberId}.');
      }

      if (req.op === 'delete') {
        if (!isTripMember(tripId)) {
          return deny('Only trip members can delete paymentProfiles/{memberId}.');
        }
        const member = getMember(tripId, childId);
        if (!member) {
          return deny('Target member does not exist for paymentProfile.');
        }
        if (!isEffectivePaymentOwner(member)) {
          return deny(
            'paymentProfiles/{memberId} is deletable only by the protected member owner (accountOwnerUid for account/account_pin, claimedByUids for pin).',
          );
        }
        return existing
          ? allow('Authorized delete on paymentProfiles/{memberId}.')
          : deny('Payment profile does not exist.');
      }

      const data = req.requestData!;
      if (hasKey(data, 'email') || !hasOnlyKeys(data, ALLOWED_PAYMENT_PROFILE_KEYS)) {
        return deny('paymentProfile contains unexpected fields outside allowed schema.');
      }
      if (data['memberId'] !== childId) {
        return deny('paymentProfile.memberId is required and must match path memberId.');
      }
      if (!isValidIsoTimestamp(data['updatedAtIso'])) {
        return deny('paymentProfile.updatedAtIso must be an ISO string (10..40 chars).');
      }
      if (data['configuredByOwner'] !== true) {
        return deny('paymentProfile.configuredByOwner must strictly equal true.');
      }
      if (
        !isOptionalStringMax(data, 'iban', 34) ||
        !isOptionalStringMax(data, 'holderName', 70) ||
        !isOptionalStringMax(data, 'bic', 11) ||
        !isOptionalRegexOrEmpty(data, 'revtag', REVTAG_REGEX) ||
        !isOptionalRegexOrEmpty(data, 'twintPhone', TWINT_PHONE_REGEX)
      ) {
        return deny('paymentProfile field length or format bounds violated.');
      }

      if (!isTripMember(tripId)) {
        return deny('Only trip members can modify paymentProfiles/{memberId}.');
      }
      const member = getMember(tripId, childId);
      if (!member) {
        return deny('Target member does not exist for paymentProfile.');
      }
      if (!isEffectivePaymentOwner(member)) {
        return deny(
          'paymentProfiles/{memberId} is writable only by the protected member owner (accountOwnerUid for account/account_pin, claimedByUids for pin).',
        );
      }

      return allow('Valid create/update on paymentProfiles/{memberId}.');
    }

    // 3e. expenses/{expenseId}
    if (subcol === 'expenses') {
      if (req.op === 'read') {
        return isSafeId(tripId) && isTripMember(tripId)
          ? allow('Trip member read on expenses/{expenseId}.')
          : deny('Non-member cannot read expenses/{expenseId}.');
      }

      const validateSettlementPartyAndShape = (
        data: Record<string, unknown>,
      ): RuleEvaluationResult | null => {
        const splitsMap = data['splitsBaseMinorUnits'] as Record<string, unknown>;
        const inputsMap = data['splitInputs'] as Record<string, unknown>;
        const splitKeys = Object.keys(splitsMap);
        const inputKeys = Object.keys(inputsMap);
        const recipientId = splitKeys[0];
        if (
          data['splitMode'] !== 'exact' ||
          splitKeys.length !== 1 ||
          inputKeys.length !== 1 ||
          !recipientId ||
          inputKeys[0] !== recipientId ||
          !isSafeId(recipientId) ||
          recipientId === data['payerMemberId'] ||
          splitsMap[recipientId] !== data['baseAmountMinor'] ||
          inputsMap[recipientId] !== data['originalAmountMinor'] ||
          !memberExists(tripId, recipientId)
        ) {
          return deny(
            'Settlement must use exact splitMode with a single valid recipient != payerMemberId and matching amounts.',
          );
        }
        const payerMember = getMember(tripId, data['payerMemberId'])!;
        const recipientMember = getMember(tripId, recipientId)!;
        const payerUids = Array.isArray(payerMember['claimedByUids'])
          ? (payerMember['claimedByUids'] as unknown[])
          : [];
        const recipientUids = Array.isArray(recipientMember['claimedByUids'])
          ? (recipientMember['claimedByUids'] as unknown[])
          : [];
        if (
          !auth ||
          (!isTripAdmin(tripId) &&
            !payerUids.includes(auth.uid) &&
            !recipientUids.includes(auth.uid))
        ) {
          return deny(
            'Only the settlement payer, settlement recipient, or a Trip Admin can record or update a settlement.',
          );
        }
        return null;
      };

      if (req.op === 'create') {
        if (!isSignedIn || !auth) {
          return deny('Only trip members can create expenses.');
        }
        if (!isSafeId(tripId) || !isSafeId(childId)) {
          return deny('Invalid tripId or expenseId identifier.');
        }
        const data = req.requestData!;
        if (data['id'] !== childId || data['tripId'] !== tripId) {
          return deny('expense.id and expense.tripId must match path parameters.');
        }
        if (!isInt(data['revision']) || data['revision'] !== 1) {
          return deny('New expense must start at integer revision == 1.');
        }
        if (data['createdByUid'] !== auth.uid || data['updatedByUid'] !== auth.uid) {
          return deny('createdByUid and updatedByUid must equal request.auth.uid on create.');
        }
        if (!hasValidExpenseBounds(data)) {
          return deny('Expense schema, bounds, currency, ISO dates, or split maps invalid.');
        }
        if (!isTripMember(tripId)) {
          return deny('Only trip members can create expenses.');
        }
        if (
          !memberExists(tripId, data['payerMemberId']) ||
          !memberExists(tripId, data['createdByMemberId']) ||
          !memberExists(tripId, data['updatedByMemberId'])
        ) {
          return deny(
            'payerMemberId, createdByMemberId, and updatedByMemberId must reference existing trip members.',
          );
        }
        if (!canActAsMember(tripId, data['createdByMemberId'])) {
          return deny(
            'Actor anti-framing enforced: cannot create an expense attributed to another claimed member.',
          );
        }
        if (!canActAsMember(tripId, data['updatedByMemberId'])) {
          return deny(
            'Actor anti-framing enforced: cannot create an expense with updatedByMemberId attributed to another claimed member.',
          );
        }
        if (data['type'] === 'settlement') {
          const err = validateSettlementPartyAndShape(data);
          if (err) return err;
        }

        return allow('Valid expense create.');
      }

      if (req.op === 'update') {
        if (!isSignedIn || !auth) {
          return deny('Only trip members can update expenses.');
        }
        if (!isSafeId(tripId) || !isSafeId(childId)) {
          return deny('Invalid tripId or expenseId identifier.');
        }
        const res = existing!;
        const data = req.requestData!;

        if (!isInt(res['revision']) || !isInt(data['revision']) || data['revision'] !== res['revision'] + 1) {
          return deny('Expense update must increment integer revision by +1.');
        }
        if (
          data['id'] !== res['id'] ||
          data['id'] !== childId ||
          data['tripId'] !== res['tripId'] ||
          data['tripId'] !== tripId ||
          data['type'] !== res['type'] ||
          data['createdByMemberId'] !== res['createdByMemberId'] ||
          data['createdByUid'] !== res['createdByUid'] ||
          data['createdAtIso'] !== res['createdAtIso']
        ) {
          return deny(
            'Immutable expense metadata (id, tripId, type, createdBy*, createdAtIso) changed.',
          );
        }
        if (data['updatedByUid'] !== auth.uid) {
          return deny('updatedByUid must equal request.auth.uid on update.');
        }
        if (!hasValidExpenseBounds(data)) {
          return deny('Expense update failed schema/amount/FX/description/mode/split bounds.');
        }
        if (!isTripMember(tripId)) {
          return deny('Only trip members can update expenses.');
        }
        if (
          !memberExists(tripId, data['payerMemberId']) ||
          !memberExists(tripId, data['updatedByMemberId']) ||
          !memberExists(tripId, res['createdByMemberId'])
        ) {
          return deny('payerMemberId, createdByMemberId, and updatedByMemberId must reference existing trip members.');
        }

        const creatorMember = getMember(tripId, res['createdByMemberId'])!;
        const creatorOpen = isOpenMemberData(creatorMember);
        const creatorClaimedUids = Array.isArray(creatorMember['claimedByUids'])
          ? (creatorMember['claimedByUids'] as unknown[])
          : [];
        if (
          !creatorOpen &&
          !creatorClaimedUids.includes(auth.uid) &&
          !isTripAdmin(tripId)
        ) {
          return deny(
            'Protected member expense lock enforced: only claimed owner or Trip Admin can edit/delete a protected member expense.',
          );
        }

        if (!canActAsMember(tripId, data['updatedByMemberId'])) {
          return deny(
            'Actor anti-framing enforced: cannot update an expense with updatedByMemberId attributed to another claimed member.',
          );
        }

        if (res['type'] === 'settlement') {
          if (
            data['payerMemberId'] !== res['payerMemberId'] ||
            !deepEqual(data['splitsBaseMinorUnits'], res['splitsBaseMinorUnits']) ||
            !deepEqual(data['splitInputs'], res['splitInputs']) ||
            data['baseAmountMinor'] !== res['baseAmountMinor'] ||
            data['originalAmountMinor'] !== res['originalAmountMinor'] ||
            data['originalCurrency'] !== res['originalCurrency'] ||
            data['fxRateToBase'] !== res['fxRateToBase']
          ) {
            return deny(
              'Settlement payerMemberId, recipient, splitInputs, amounts, currency, and fxRateToBase are immutable on client updates.',
            );
          }
          const err = validateSettlementPartyAndShape(data);
          if (err) return err;
        }

        return allow('Valid expense update.');
      }

      return deny('Hard-deleting expenses is forbidden (use soft-delete isDeleted: true).');
    }

    // 3f. activity/{logId}
    if (subcol === 'activity') {
      if (req.op === 'read') {
        return isSafeId(tripId) && isSafeId(childId) && isTripMember(tripId)
          ? allow('Trip member read on activity/{logId}.')
          : deny('Non-member cannot read activity/{logId}.');
      }

      if (req.op === 'create') {
        if (!isSignedIn || !auth) {
          return deny('Only trip members can append activity logs.');
        }
        if (!isSafeId(tripId) || !isSafeId(childId)) {
          return deny('Invalid tripId or logId identifier.');
        }
        const data = req.requestData!;
        if (hasKey(data, 'email') || !hasOnlyKeys(data, ALLOWED_ACTIVITY_KEYS)) {
          return deny('activity/{logId} contains unexpected fields or forbidden email key.');
        }
        if (data['id'] !== childId) {
          return deny('activity.id must match logId path parameter.');
        }
        if (data['tripId'] !== tripId) {
          return deny('activity.tripId is required and must match path tripId.');
        }
        if (typeof data['action'] !== 'string' || !VALID_ACTIVITY_ACTIONS.has(data['action'])) {
          return deny('activity.action must be a valid ActivityActionType.');
        }
        if (!isSafeId(data['actorMemberId'])) {
          return deny('activity.actorMemberId must be a valid member identifier.');
        }
        if (data['actorUid'] !== auth.uid) {
          return deny('activity.actorUid must match request.auth.uid.');
        }
        if (
          hasKey(data, 'targetExpenseId') &&
          data['targetExpenseId'] !== null &&
          data['targetExpenseId'] !== undefined &&
          !isSafeId(data['targetExpenseId'])
        ) {
          return deny('activity.targetExpenseId must be a valid expense identifier.');
        }
        if (
          hasKey(data, 'afterRevision') &&
          data['afterRevision'] !== null &&
          data['afterRevision'] !== undefined &&
          (!isInt(data['afterRevision']) || data['afterRevision'] < 1 || data['afterRevision'] > 1_000_000)
        ) {
          return deny('activity.afterRevision must be an integer in 1..1000000.');
        }
        if (hasKey(data, 'beforeSnapshot') && !hasValidActivitySnapshot(data['beforeSnapshot'], tripId)) {
          return deny('activity.beforeSnapshot failed strict expense snapshot schema bounds.');
        }
        if (hasKey(data, 'afterSnapshot') && !hasValidActivitySnapshot(data['afterSnapshot'], tripId)) {
          return deny('activity.afterSnapshot failed strict expense snapshot schema bounds.');
        }
        if (!isValidIsoTimestamp(data['createdAtIso'])) {
          return deny('activity.createdAtIso must be an ISO string (10..40 chars).');
        }
        if (
          typeof data['summaryText'] !== 'string' ||
          data['summaryText'].length < 1 ||
          data['summaryText'].length > 300
        ) {
          return deny('activity.summaryText must be a string of 1..300 chars.');
        }
        if (!isTripMember(tripId)) {
          return deny('Only trip members can append activity logs.');
        }
        const actorMember = getMember(tripId, data['actorMemberId']);
        const actorClaimed =
          actorMember && Array.isArray(actorMember['claimedByUids'])
            ? (actorMember['claimedByUids'] as unknown[])
            : [];
        if (!actorMember || !actorClaimed.includes(auth.uid)) {
          return deny('activity.actorMemberId must reference a member profile claimed by the caller.');
        }
        return allow('Valid append on activity/{logId}.');
      }

      return deny('Activity log is strictly append-only (update and delete forbidden).');
    }
  }

  return deny('Default deny rule matched.');
}

/**
 * Stateful Firestore Security Rule simulator supporting admin seeding and
 * rule-enforced client reads/creates/updates/deletes.
 */
export class FirestoreRuleSimulator {
  private readonly docs = new Map<string, Record<string, unknown>>();

  seedAdminDoc(path: string, data: Record<string, unknown>): void {
    const segs = normalizeFirestoreDocPath(path);
    if (!segs) {
      throw new Error(`Invalid Firestore document path: ${path}`);
    }
    this.docs.set(segs.join('/'), structuredClone(data));
  }

  deleteAdminDoc(path: string): void {
    const segs = normalizeFirestoreDocPath(path);
    if (segs) {
      this.docs.delete(segs.join('/'));
    }
  }

  peekAdminDoc(path: string): Record<string, unknown> | null {
    const segs = normalizeFirestoreDocPath(path);
    if (!segs) return null;
    const found = this.docs.get(segs.join('/'));
    return found ? structuredClone(found) : null;
  }

  evaluate(req: RuleEvalRequest): RuleEvaluationResult {
    return evaluateFirestoreRule(this.docs, req);
  }

  readDoc(
    auth: RuleAuthContext | null,
    path: string,
  ): RuleEvaluationResult & { data: Record<string, unknown> | null } {
    const res = this.evaluate({ auth, op: 'read', path });
    if (!res.allowed) {
      return { ...res, data: null };
    }
    return { ...res, data: this.peekAdminDoc(path) };
  }

  createDoc(
    auth: RuleAuthContext | null,
    path: string,
    data: Record<string, unknown>,
  ): RuleEvaluationResult {
    const res = this.evaluate({ auth, op: 'create', path, requestData: data });
    if (res.allowed) {
      const segs = normalizeFirestoreDocPath(path)!;
      this.docs.set(segs.join('/'), structuredClone(data));
    }
    return res;
  }

  updateDoc(
    auth: RuleAuthContext | null,
    path: string,
    patch: Record<string, unknown>,
    mode: 'merge' | 'replace' = 'merge',
  ): RuleEvaluationResult {
    const segs = normalizeFirestoreDocPath(path);
    const existing = segs ? this.docs.get(segs.join('/')) : undefined;
    const nextData =
      mode === 'merge' && existing ? { ...structuredClone(existing), ...patch } : patch;

    const res = this.evaluate({ auth, op: 'update', path, requestData: nextData });
    if (res.allowed && segs) {
      this.docs.set(segs.join('/'), structuredClone(nextData));
    }
    return res;
  }

  deleteDoc(auth: RuleAuthContext | null, path: string): RuleEvaluationResult {
    const res = this.evaluate({ auth, op: 'delete', path });
    if (res.allowed) {
      const segs = normalizeFirestoreDocPath(path)!;
      this.docs.delete(segs.join('/'));
    }
    return res;
  }
}

export interface RulesStructuralAuditResult {
  valid: boolean;
  missingInvariants: string[];
}

const REQUIRED_FIRESTORE_RULE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: 'rules_version_2',
    regex: /rules_version\s*=\s*'2'\s*;/,
  },
  {
    label: 'safe_id_regex_anti_traversal',
    regex: /function\s+isSafeId\(val\)\s*\{\s*return\s+val\s+is\s+string\s*&&\s*val\.matches\('\^\[A-Za-z0-9_-\]\{1,128\}\$'\)\s*;\s*\}/,
  },
  {
    label: 'default_deny_catch_all',
    regex: /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false\s*;\s*\}/,
  },
  {
    label: 'secrets_subcollection_deny',
    regex: /match\s+\/_secrets\/\{secretId\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false\s*;\s*\}/,
  },
  {
    label: 'forbid_raw_email_in_users',
    regex: /!\(\s*'email'\s+in\s+request\.resource\.data\s*\)/,
  },
  {
    label: 'immutable_base_currency',
    regex: /request\.resource\.data\.baseCurrency\s*==\s*resource\.data\.baseCurrency/,
  },
  {
    label: 'trip_id_matches_path',
    regex: /request\.resource\.data\.id\s*==\s*tripId/,
  },
  {
    label: 'trip_is_settled_bool_and_admin_guard',
    regex:
      /request\.resource\.data\.isSettled\s+is\s+bool[\s\S]*?request\.resource\.data\.isSettled\s*==\s*resource\.data\.isSettled/,
  },
  {
    label: 'trip_allowed_uids_locked_and_bounded',
    regex:
      /request\.resource\.data\.allowedUids\s*==\s*resource\.data\.allowedUids[\s\S]*?hasBoundedStringList\(request\.resource\.data\.allowedUids,\s*1,\s*50,\s*2000\)/,
  },
  {
    label: 'member_claimed_uids_locked_admin_sdk_only',
    regex:
      /request\.resource\.data\.claimedByUids\s*==\s*resource\.data\.claimedByUids[\s\S]*?request\.resource\.data\.isLocked\s*==\s*resource\.data\.isLocked/,
  },
  {
    label: 'billing_kill_switch_guard',
    regex: /function\s+isKillSwitchActive\(\)\s*\{\s*return\s+exists\(\/databases\/\$\(database\)\/documents\/_secrets\/killSwitch\)\s*;\s*\}/,
  },
  {
    label: 'trip_admin_uids_locked_admin_sdk_only',
    regex: /request\.resource\.data\.adminUids\s*==\s*resource\.data\.adminUids/,
  },
  {
    label: 'member_direct_client_create_denied_and_bounded_list',
    regex:
      /match\s+\/members\/\{memberId\}[\s\S]*?allow\s+list:\s*if[\s\S]*?request\.query\.limit\s*<=\s*110[\s\S]*?allow\s+create:\s*if\s+false\s*;/,
  },
  {
    label: 'expenses_bounded_list',
    regex: /match\s+\/expenses\/\{expenseId\}[\s\S]*?allow\s+list:\s*if[\s\S]*?request\.query\.limit\s*<=\s*500/,
  },
  {
    label: 'member_archive_admin_only',
    regex: /request\.resource\.data\.isArchived\s*==\s*resource\.data\.isArchived[\s\S]*?isTripAdmin\(tripId\)/,
  },
  {
    label: 'expense_monotonic_int_revision_increment',
    regex:
      /prev\.revision\s+is\s+int[\s\S]*?d\.revision\s+is\s+int[\s\S]*?d\.revision\s*==\s*prev\.revision\s*\+\s*1/,
  },
  {
    label: 'expense_splits_map_bounds',
    regex:
      /d\.splitsBaseMinorUnits\s+is\s+map[\s\S]*?areAll30IntsSum\(d\.splitsBaseMinorUnits,\s*z10,\s*d\.baseAmountMinor\)/,
  },
  {
    label: 'actor_anti_framing_guard',
    regex:
      /isValidMemberActor\(tripId,\s*d\.createdByMemberId\)[\s\S]*?isValidMemberActor\(tripId,\s*d\.updatedByMemberId\)/,
  },
  {
    label: 'locked_member_expense_edit_guard',
    regex:
      /isOpenMemberData\(m\)\s*\|\|\s*request\.auth\.uid\s+in\s+m\.claimedByUids\s*\|\|\s*isTripAdmin\(tripId\)/,
  },
  {
    label: 'payment_profiles_claimed_owner_guard',
    regex:
      /request\.resource\.data\.configuredByOwner\s*==\s*true[\s\S]*?canManagePaymentProfile\(tripId,\s*memberId\)/,
  },
  {
    label: 'users_saved_payments_non_anonymous_guard',
    regex:
      /isNonAnonymousAuth\(\)\s*\|\|\s*request\.resource\.data\.savedPayments\.size\(\)\s*==\s*0/,
  },
  {
    label: 'settlement_party_and_shape_on_request_data',
    regex: /isValidSettlementPartyAndShape\(d\)/,
  },
  {
    label: 'payment_profiles_strict_schema_and_regex',
    regex:
      /request\.resource\.data\.keys\(\)\.hasOnly\([\s\S]*?'configuredByOwner'[\s\S]*?request\.resource\.data\.memberId\s*==\s*memberId/,
  },
  {
    label: 'activity_bounded_list_and_append_only',
    regex:
      /match\s+\/activity\/\{logId\}[\s\S]*?allow\s+list:\s*if[\s\S]*?request\.query\.limit\s*<=\s*200[\s\S]*?request\.resource\.data\.id\s*==\s*logId[\s\S]*?request\.resource\.data\.tripId\s*==\s*tripId[\s\S]*?allow\s+update,\s*delete:\s*if\s+false\s*;/,
  },
  {
    label: 'root_secrets_collection_deny',
    regex: /match\s+\/_secrets\/\{docId\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false\s*;\s*\}/,
  },
  {
    label: 'app_config_feature_flags_auth_get_only',
    regex:
      /match\s+\/appConfig\/\{docId\}\s*\{\s*allow\s+get:\s*if\s+isSignedIn\(\)\s*&&\s*docId\s*==\s*'featureFlags'\s*&&\s*!isKillSwitchActive\(\)\s*;\s*allow\s+list,\s*create,\s*update,\s*delete:\s*if\s+false\s*;\s*\}/,
  },
  {
    label: 'trip_requests_requester_read_only_no_client_writes',
    regex:
      /match\s+\/tripRequests\/\{requestId\}[\s\S]*?allow\s+get:\s*if[\s\S]*?resource\.data\.requesterUid\s*==\s*request\.auth\.uid[\s\S]*?allow\s+list:\s*if[\s\S]*?request\.query\.limit\s*<=\s*20[\s\S]*?allow\s+create,\s*update,\s*delete:\s*if\s+false\s*;/,
  },
  {
    label: 'trips_direct_client_create_denied',
    regex: /match\s+\/trips\/\{tripId\}[\s\S]*?allow\s+create:\s*if\s+false\s*;/,
  },
];

/**
 * Parses `firestore.rules` text and verifies that every critical security invariant
 * required by `docs/SPEC.md` §5 is structurally present.
 */
export function verifyFirestoreRulesTextInvariants(rulesText: string): RulesStructuralAuditResult {
  const missingInvariants: string[] = [];
  for (const item of REQUIRED_FIRESTORE_RULE_PATTERNS) {
    if (!item.regex.test(rulesText)) {
      missingInvariants.push(item.label);
    }
  }
  return {
    valid: missingInvariants.length === 0,
    missingInvariants,
  };
}
