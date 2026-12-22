/**
 * functions/src/pushTrigger.ts
 *
 * Pure, dependency-injected Cloud Functions v2 (`europe-west6` Zürich) Detailed Web Push
 * engine for `trips/{tripId}/expenses/{expenseId}` writes:
 * - Classifies `added` | `edited` | `deleted` | `restored` | `settled` (ignoring hard-deletes).
 * - Skips no-op edits and debounces rapid same-author edits within 15 seconds.
 * - Enforces Solo ("Len ja") expense zero-leak privacy (matching `src/domain/math` `isSoloExpense`,
 *   including the 2-person 1-cent `equal` split edge case via `splitInputs`).
 * - Verifies `recipientUid in trip.allowedUids` (`<= 50`, excluding actor), honors per-trip mute,
 *   per-category toggles, and `hideLockScreenAmounts` privacy mode.
 * - Scrubs C0/C1 controls, `\p{Cf}` bidi overrides, emails, IBANs, and phone numbers (`<= 80` chars).
 * - Formats `sk` / `cs` / `en` detailed lock-screen notifications (`CURRENCY_DECIMALS`: 0 for HUF/JPY,
 *   2 otherwise) and prunes dead FCM registration tokens (`registration-token-not-registered`,
 *   `invalid-registration-token`).
 */

import { isMemberProtected, parseProtectionMode } from './accessPolicy.js';
import {
  InMemoryRateLimiter,
  MAX_TRIP_ALLOWED_UIDS,
  SERVER_MERGE_ACTOR_UID,
  isPlainObject,
  type BackendExpenseRecord,
  type BackendMemberRecord,
  type BackendTripRecord,
  type SupportedCurrencyCode,
} from './handlers.js';

export interface PushMulticastMessage {
  tokens: string[];
  data?: Record<string, string>;
  notification?: {
    title?: string;
    body?: string;
    imageUrl?: string;
  };
  webpush?: {
    headers?: Record<string, string>;
    data?: Record<string, string>;
    notification?: {
      title?: string;
      body?: string;
      icon?: string;
      badge?: string;
      tag?: string;
      renotify?: boolean;
      data?: unknown;
    };
    fcmOptions?: {
      link?: string;
    };
  };
}

export interface PushSendResponse {
  readonly success: boolean;
  readonly messageId?: string;
  readonly error?: {
    readonly code: string;
    readonly message: string;
  };
}

export interface PushBatchResponse {
  readonly responses: PushSendResponse[];
  readonly successCount: number;
  readonly failureCount: number;
}

export const DEFAULT_PUSH_DEBOUNCE_MS = 15_000;
export const DEFAULT_MAX_TRIP_PUSHES_PER_MINUTE = 15;
export const MAX_FCM_TOKENS_PER_USER = 10;
export const MAX_FCM_TOKEN_LENGTH = 350;
export const MAX_PUSH_TEXT_CHARS = 80;

export type PushLocale = 'sk' | 'cs' | 'en';

export type ExpensePushEventKind = 'added' | 'edited' | 'deleted' | 'restored' | 'settled';

export type ExpensePushSkipReason =
  | 'hard-deleted'
  | 'invalid-identifiers'
  | 'invalid-expense'
  | 'created-deleted'
  | 'still-deleted'
  | 'server-merge'
  | 'rate-limited'
  | 'no-ledger-change'
  | 'debounced'
  | 'solo-expense'
  | 'trip-not-found'
  | 'no-recipients';

export const PUSH_CURRENCY_DECIMALS: Record<SupportedCurrencyCode, 0 | 2> = {
  EUR: 2,
  CHF: 2,
  CZK: 2,
  PLN: 2,
  HUF: 0,
  GBP: 2,
  USD: 2,
  JPY: 0,
};

const LOCALE_BCP47_MAP: Record<PushLocale, string> = {
  sk: 'sk-SK',
  cs: 'cs-CZ',
  en: 'en-US',
};

const SAFE_ENTITY_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

// Linear-time non-overlapping PII scrub patterns (mirrors src/domain/export & scripts/check-no-pii.mjs)
const INVITE_SECRET_PARAM_SCRUB_REGEX = /[?&]k=[A-Za-z0-9._~-]{6,}/g;

const EMAIL_SCRUB_REGEX =
  /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}\b/g;

const IBAN_SCRUB_REGEX =
  /\b[A-Za-z]{2}\d{2}(?:[ -]?[A-Za-z0-9]{4}){3,7}(?:[ -]?[A-Za-z0-9]{1,4})?\b/g;

const INTL_PHONE_SCRUB_REGEX =
  /(?:(?:\+|00)[1-9]\d{0,2})(?:\s*\(0\))?(?:[\s./\u00A0()-]?\d){7,13}\b/g;

const LOCAL_MOBILE_SCRUB_REGEX = /\b0(?:7[5-9]|9\d{2})(?:[\s./\u00A0-]?\d){6,7}\b/g;

const ISO_IBAN_PREFIXES = new Set([
  'AD', 'AE', 'AL', 'AT', 'AZ', 'BA', 'BE', 'BG', 'BH', 'BR', 'BY', 'CH', 'CR', 'CY', 'CZ',
  'DE', 'DK', 'DO', 'EE', 'EG', 'ES', 'FI', 'FO', 'FR', 'GB', 'GE', 'GI', 'GL', 'GR', 'GT',
  'HR', 'HU', 'IE', 'IL', 'IQ', 'IS', 'IT', 'JO', 'KW', 'KZ', 'LB', 'LC', 'LI', 'LT', 'LU',
  'LV', 'MC', 'MD', 'ME', 'MK', 'MR', 'MT', 'MU', 'NL', 'NO', 'PK', 'PL', 'PS', 'PT', 'QA',
  'RO', 'RS', 'SA', 'SC', 'SD', 'SE', 'SI', 'SK', 'SM', 'ST', 'SV', 'TL', 'TN', 'TR', 'UA',
  'VA', 'VG', 'XK',
]);

export interface PushNotificationPreferences {
  addedInvolvingMe?: boolean;
  editedInvolvingMe?: boolean;
  settledWithMe?: boolean;
  allTripActivity?: boolean;
  hideLockScreenAmounts?: boolean;
  mutedTripIds?: string[];
}

export interface NormalizedPushNotificationPreferences {
  addedInvolvingMe: boolean;
  editedInvolvingMe: boolean;
  settledWithMe: boolean;
  allTripActivity: boolean;
  hideLockScreenAmounts: boolean;
  mutedTripIds: string[];
}

export interface PushFcmDeviceSlot {
  token: string;
  platform?: 'android' | 'ios-pwa' | 'desktop' | string;
  updatedAtIso?: string;
}

export interface PushUserProfileRecord {
  uid?: string;
  displayName?: string;
  locale?: PushLocale | string;
  notificationPrefs?: PushNotificationPreferences;
  fcmTokens?: Record<string, PushFcmDeviceSlot>;
}

export interface PushBackendAdapter {
  getTrip(tripId: string): Promise<BackendTripRecord | null>;
  listMembers(tripId: string): Promise<BackendMemberRecord[]>;
  getUserProfile(uid: string): Promise<PushUserProfileRecord | null>;
  sendMulticast(message: PushMulticastMessage): Promise<PushBatchResponse>;
  pruneUserFcmTokens(uid: string, deadSlotKeys: string[], deadTokens: string[]): Promise<void>;
}

export interface ExpenseWrittenEventInput {
  tripId: string;
  expenseId: string;
  before?: Partial<BackendExpenseRecord> | Record<string, unknown> | null;
  after?: Partial<BackendExpenseRecord> | Record<string, unknown> | null;
  beforeUpdatedAtServerMs?: number;
  afterUpdatedAtServerMs?: number;
}

export interface ExpensePushOptions {
  debounceWindowMs?: number;
  rateLimiter?: InMemoryRateLimiter;
  maxPushesPerMinute?: number;
  nowMs?: number;
}

export interface RecipientDispatchSummary {
  uid: string;
  locale: PushLocale;
  hideLockScreenAmounts: boolean;
  title: string;
  body: string;
  deepLink: string;
  tokensAttempted: number;
  tokensDelivered: number;
  prunedSlotKeys: string[];
}

export interface ExpensePushResult {
  status: 'sent' | 'skipped';
  eventKind?: ExpensePushEventKind;
  skippedReason?: ExpensePushSkipReason;
  recipientsNotified: number;
  notificationsSent: number;
  prunedTokenCount: number;
  dispatches: RecipientDispatchSummary[];
}

function isForbiddenObjectKey(key: string): boolean {
  return key === '__proto__' || key === 'prototype' || key === 'constructor' || key in Object.prototype;
}

function isSafeEntityId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_ENTITY_ID_REGEX.test(id) && !isForbiddenObjectKey(id);
}

function isSupportedCurrencyCode(ccy: unknown): ccy is SupportedCurrencyCode {
  return typeof ccy === 'string' && Object.prototype.hasOwnProperty.call(PUSH_CURRENCY_DECIMALS, ccy);
}

function normalizePushLocale(rawLocale: unknown): PushLocale {
  if (rawLocale === 'sk' || rawLocale === 'cs' || rawLocale === 'en') {
    return rawLocale;
  }
  return 'sk';
}

function normalizeNotificationPrefs(
  rawPrefs: unknown,
): NormalizedPushNotificationPreferences {
  const obj = isPlainObject(rawPrefs) ? rawPrefs : {};
  const rawMuted = obj['mutedTripIds'];
  const mutedTripIds = Array.isArray(rawMuted)
    ? rawMuted.filter((id): id is string => typeof id === 'string' && id.length <= 128)
    : [];

  return {
    addedInvolvingMe:
      typeof obj['addedInvolvingMe'] === 'boolean' ? obj['addedInvolvingMe'] : true,
    editedInvolvingMe:
      typeof obj['editedInvolvingMe'] === 'boolean' ? obj['editedInvolvingMe'] : true,
    settledWithMe: typeof obj['settledWithMe'] === 'boolean' ? obj['settledWithMe'] : true,
    allTripActivity:
      typeof obj['allTripActivity'] === 'boolean' ? obj['allTripActivity'] : false,
    hideLockScreenAmounts:
      typeof obj['hideLockScreenAmounts'] === 'boolean' ? obj['hideLockScreenAmounts'] : false,
    mutedTripIds,
  };
}

/**
 * Scrubs C0/C1 control chars, Unicode `\p{Cf}` bidi/format overrides, line breaks,
 * email addresses, IBANs, and phone numbers (incl. `+41` TWINT) from free-text push fields,
 * capping output at `maxChars` code points (`<= 80`).
 */
export function scrubPushText(raw: unknown, maxChars: number = MAX_PUSH_TEXT_CHARS): string {
  if (typeof raw !== 'string' || raw.length === 0) {
    return '';
  }

  const normalized = raw
    .replace(/[\t\r\n\v\f\u0085\u2028\u2029]+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F-\u009F\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .replace(INVITE_SECRET_PARAM_SCRUB_REGEX, '[REDACTED]')
    .replace(EMAIL_SCRUB_REGEX, '[REDACTED]')
    .replace(IBAN_SCRUB_REGEX, (candidate) => {
      const compact = candidate.replace(/[\s-]+/g, '').toUpperCase();
      const country = compact.slice(0, 2);
      if (
        ISO_IBAN_PREFIXES.has(country) &&
        compact.length >= 15 &&
        compact.length <= 34 &&
        /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact)
      ) {
        return '[REDACTED]';
      }
      return candidate;
    })
    .replace(INTL_PHONE_SCRUB_REGEX, '[REDACTED]')
    .replace(LOCAL_MOBILE_SCRUB_REGEX, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();

  if (maxChars <= 0) {
    return '';
  }

  const codePoints = Array.from(normalized);
  if (codePoints.length <= maxChars) {
    return normalized;
  }
  if (maxChars === 1) {
    return '…';
  }
  return `${codePoints.slice(0, maxChars - 1).join('').trimEnd()}…`;
}

/**
 * Formats integer minor units according to `PUSH_CURRENCY_DECIMALS` (`0` decimals for `HUF`/`JPY`,
 * `2` decimals otherwise), normalizing narrow/non-breaking spaces to regular ASCII spaces for
 * consistent lock-screen rendering across Android, iOS, and desktop OSes.
 */
export function formatPushCurrency(
  minor: number,
  currency: SupportedCurrencyCode,
  locale: PushLocale = 'sk',
): string {
  const safeCurrency: SupportedCurrencyCode = isSupportedCurrencyCode(currency) ? currency : 'EUR';
  const decimals = PUSH_CURRENCY_DECIMALS[safeCurrency];
  const safeMinor = typeof minor === 'number' && Number.isFinite(minor) ? Math.trunc(minor) : 0;
  const major = decimals === 0 ? safeMinor : safeMinor / Math.pow(10, decimals);
  const resolvedMajor = major === 0 ? 0 : major;
  const bcp47 = LOCALE_BCP47_MAP[locale] ?? 'sk-SK';

  let formatter: Intl.NumberFormat;
  try {
    formatter = new Intl.NumberFormat(bcp47, {
      style: 'currency',
      currency: safeCurrency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  } catch {
    formatter = new Intl.NumberFormat('sk-SK', {
      style: 'currency',
      currency: safeCurrency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  return formatter.format(resolvedMajor).replace(/[\u00A0\u202F]/g, ' ');
}

/**
 * Strictly checks whether an expense record is a personal Solo ("Len ja" / "Just me") expense,
 * matching `src/domain/math/splits.ts` `isSoloExpense` (including the 2-person 1-cent `equal`
 * split edge case via `splitInputs`).
 */
export function isSoloExpenseRecord(
  rawExp: Partial<BackendExpenseRecord> | Record<string, unknown> | null | undefined,
): boolean {
  if (!isPlainObject(rawExp) || rawExp['type'] !== 'expense') {
    return false;
  }

  const payerMemberId = rawExp['payerMemberId'];
  if (
    typeof payerMemberId !== 'string' ||
    payerMemberId.length === 0 ||
    isForbiddenObjectKey(payerMemberId)
  ) {
    return false;
  }

  const rawSplits = rawExp['splitsBaseMinorUnits'];
  if (!isPlainObject(rawSplits)) {
    return false;
  }

  const splitEntries = Object.entries(rawSplits);
  if (splitEntries.length === 0) {
    return false;
  }

  for (const [key, val] of splitEntries) {
    if (isForbiddenObjectKey(key) || typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
      return false;
    }
  }

  let recipientIds: string[];

  if (rawExp['splitMode'] === 'equal') {
    const rawInputs = rawExp['splitInputs'];
    if (isPlainObject(rawInputs) && Object.keys(rawInputs).length > 0) {
      const inputEntries = Object.entries(rawInputs);
      for (const [key, val] of inputEntries) {
        if (
          isForbiddenObjectKey(key) ||
          typeof val !== 'number' ||
          !Number.isFinite(val) ||
          val < 0
        ) {
          return false;
        }
      }
      const positiveInputIds = inputEntries
        .filter(([, val]) => (val as number) > 0)
        .map(([key]) => key);
      if (positiveInputIds.length > 0) {
        const union = new Set<string>(positiveInputIds);
        for (const [key, val] of splitEntries) {
          if ((val as number) > 0) {
            union.add(key);
          }
        }
        recipientIds = Array.from(union);
      } else {
        recipientIds = splitEntries.map(([key]) => key);
      }
    } else {
      recipientIds = splitEntries.map(([key]) => key);
    }
  } else {
    recipientIds = splitEntries
      .filter(([, val]) => (val as number) > 0)
      .map(([key]) => key);
  }

  return recipientIds.length === 1 && recipientIds[0] === payerMemberId;
}

export { isSoloExpenseRecord as isSolo };

function getOwnNonNegativeMinor(
  mapObj: unknown,
  memberId: string,
): number {
  if (
    !isPlainObject(mapObj) ||
    isForbiddenObjectKey(memberId) ||
    !Object.prototype.hasOwnProperty.call(mapObj, memberId)
  ) {
    return 0;
  }
  const val = mapObj[memberId];
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? Math.trunc(val) : 0;
}

function getOwnPositiveWeight(mapObj: unknown, memberId: string): boolean {
  if (
    !isPlainObject(mapObj) ||
    isForbiddenObjectKey(memberId) ||
    !Object.prototype.hasOwnProperty.call(mapObj, memberId)
  ) {
    return false;
  }
  const val = mapObj[memberId];
  return typeof val === 'number' && Number.isFinite(val) && val > 0;
}

function isMemberInvolvedInExpense(
  memberId: string,
  exp: Record<string, unknown>,
): boolean {
  if (isForbiddenObjectKey(memberId)) {
    return false;
  }
  if (exp['payerMemberId'] === memberId) {
    return true;
  }

  const splits = exp['splitsBaseMinorUnits'];
  if (getOwnNonNegativeMinor(splits, memberId) > 0) {
    return true;
  }

  if (exp['splitMode'] === 'equal') {
    const inputs = exp['splitInputs'];
    if (isPlainObject(inputs) && Object.keys(inputs).length > 0) {
      return getOwnPositiveWeight(inputs, memberId);
    }
    return (
      isPlainObject(splits) &&
      Object.prototype.hasOwnProperty.call(splits, memberId) &&
      typeof splits[memberId] === 'number' &&
      Number.isFinite(splits[memberId] as number) &&
      (splits[memberId] as number) >= 0
    );
  }

  return false;
}

function areSplitMapsEqual(aRaw: unknown, bRaw: unknown): boolean {
  const a = isPlainObject(aRaw) ? aRaw : {};
  const b = isPlainObject(bRaw) ? bRaw : {};
  const aKeys = Object.keys(a).filter((k) => !isForbiddenObjectKey(k));
  const bKeys = Object.keys(b).filter((k) => !isForbiddenObjectKey(k));
  if (aKeys.length !== bKeys.length) {
    return false;
  }
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) {
      return false;
    }
    if (a[key] !== b[key]) {
      return false;
    }
  }
  return true;
}

function hasLedgerFieldChanged(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): boolean {
  if ((before['type'] ?? '') !== (after['type'] ?? '')) return true;
  if ((before['description'] ?? '') !== (after['description'] ?? '')) return true;
  if (before['baseAmountMinor'] !== after['baseAmountMinor']) return true;
  if (before['originalAmountMinor'] !== after['originalAmountMinor']) return true;
  if (before['originalCurrency'] !== after['originalCurrency']) return true;
  if (before['payerMemberId'] !== after['payerMemberId']) return true;
  if (!areSplitMapsEqual(before['splitsBaseMinorUnits'], after['splitsBaseMinorUnits'])) {
    return true;
  }
  return false;
}

function isRapidSameActorEdit(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  debounceWindowMs: number,
  beforeUpdatedAtServerMs?: number,
  afterUpdatedAtServerMs?: number,
): boolean {
  if (debounceWindowMs <= 0) {
    return false;
  }
  const beforeUid =
    typeof before['updatedByUid'] === 'string' && before['updatedByUid'].length > 0
      ? before['updatedByUid']
      : typeof before['createdByUid'] === 'string'
        ? before['createdByUid']
        : '';
  const afterUid =
    typeof after['updatedByUid'] === 'string' && after['updatedByUid'].length > 0
      ? after['updatedByUid']
      : typeof after['createdByUid'] === 'string'
        ? after['createdByUid']
        : '';

  if (beforeUid.length === 0 || beforeUid !== afterUid) {
    return false;
  }

  const hasValidServerTimes =
    typeof beforeUpdatedAtServerMs === 'number' &&
    Number.isFinite(beforeUpdatedAtServerMs) &&
    typeof afterUpdatedAtServerMs === 'number' &&
    Number.isFinite(afterUpdatedAtServerMs);

  if (hasValidServerTimes) {
    return Math.abs(afterUpdatedAtServerMs - beforeUpdatedAtServerMs) < debounceWindowMs;
  }

  const beforeMs =
    typeof before['updatedAtIso'] === 'string' ? Date.parse(before['updatedAtIso']) : Number.NaN;
  const afterMs =
    typeof after['updatedAtIso'] === 'string' ? Date.parse(after['updatedAtIso']) : Number.NaN;

  if (!Number.isFinite(beforeMs) || !Number.isFinite(afterMs)) {
    return true;
  }

  return Math.abs(afterMs - beforeMs) < debounceWindowMs;
}

function defaultTripFallbackName(locale: PushLocale): string {
  return locale === 'en' ? 'Trip' : 'Výlet';
}

function defaultActorFallbackName(locale: PushLocale): string {
  return locale === 'en' ? 'Member' : 'Člen';
}

function defaultDescriptionFallback(
  locale: PushLocale,
  isSettlement: boolean,
): string {
  if (isSettlement) {
    if (locale === 'en') return 'Settlement';
    if (locale === 'cs') return 'Vyrovnání';
    return 'Vyrovnanie';
  }
  if (locale === 'en') return 'Expense';
  if (locale === 'cs') return 'Výdaj';
  return 'Výdavok';
}

export interface BuildPushCopyParams {
  locale: PushLocale;
  eventKind: ExpensePushEventKind;
  hideLockScreenAmounts: boolean;
  tripName: string;
  actorNickname: string;
  description: string;
  isSettlement: boolean;
  baseCurrency: SupportedCurrencyCode;
  baseAmountMinor: number;
  originalCurrency: SupportedCurrencyCode;
  originalAmountMinor: number;
  myShareMinor: number;
}

export function buildExpensePushCopy(params: BuildPushCopyParams): {
  title: string;
  body: string;
} {
  const { locale, eventKind, hideLockScreenAmounts } = params;
  const safeTripName =
    scrubPushText(params.tripName, MAX_PUSH_TEXT_CHARS) || defaultTripFallbackName(locale);
  const title = `RozdelMúdro · ${safeTripName}`;

  if (hideLockScreenAmounts) {
    let body: string;
    switch (eventKind) {
      case 'added':
        body =
          locale === 'en'
            ? 'A new expense was added to your trip. Open the app to view details.'
            : locale === 'cs'
              ? 'Ve skupině přibyl nový výdaj. Otevřete aplikaci pro detaily.'
              : 'V skupine pribudol nový výdavok. Otvorte aplikáciu pre detaily.';
        break;
      case 'edited':
        body =
          locale === 'en'
            ? 'A trip expense was edited. Open the app to view details.'
            : locale === 'cs'
              ? 'Výdaj ve skupině byl upraven. Otevřete aplikaci pro detaily.'
              : 'Výdavok v skupine bol upravený. Otvorte aplikáciu pre detaily.';
        break;
      case 'deleted':
        body =
          locale === 'en'
            ? 'A trip expense was deleted. Open the app to view details.'
            : locale === 'cs'
              ? 'Výdaj ve skupině byl smazán. Otevřete aplikaci pro detaily.'
              : 'Výdavok v skupine bol vymazaný. Otvorte aplikáciu pre detaily.';
        break;
      case 'restored':
        body =
          locale === 'en'
            ? 'A trip expense was restored. Open the app to view details.'
            : locale === 'cs'
              ? 'Výdaj ve skupině byl obnoven. Otevřete aplikaci pro detaily.'
              : 'Výdavok v skupine bol obnovený. Otevorte aplikáciu pre detaily.';
        break;
      case 'settled':
        body =
          locale === 'en'
            ? 'A settlement was recorded in your trip. Open the app to view details.'
            : locale === 'cs'
              ? 'Ve skupině bylo zaznamenáno vyrovnání. Otevřete aplikaci pro detaily.'
              : 'V skupine bolo zaznamenané vyrovnanie. Otvorte aplikáciu pre detaily.';
        break;
    }
    return { title, body };
  }

  const safeActor =
    scrubPushText(params.actorNickname, MAX_PUSH_TEXT_CHARS) || defaultActorFallbackName(locale);
  const safeDesc =
    scrubPushText(params.description, MAX_PUSH_TEXT_CHARS).replace(/'/g, '’') ||
    defaultDescriptionFallback(locale, params.isSettlement);

  const baseFormatted = formatPushCurrency(params.baseAmountMinor, params.baseCurrency, locale);
  const totalText =
    params.originalCurrency !== params.baseCurrency && params.originalAmountMinor > 0
      ? `${formatPushCurrency(params.originalAmountMinor, params.originalCurrency, locale)} / ${baseFormatted}`
      : baseFormatted;
  const shareText = formatPushCurrency(params.myShareMinor, params.baseCurrency, locale);

  let body: string;
  switch (eventKind) {
    case 'added':
      body =
        locale === 'en'
          ? `${safeActor} added '${safeDesc}' (${totalText}) — your share: ${shareText}`
          : locale === 'cs'
            ? `${safeActor} přidal '${safeDesc}' (${totalText}) — váš podíl: ${shareText}`
            : `${safeActor} pridal '${safeDesc}' (${totalText}) — váš podiel: ${shareText}`;
      break;
    case 'edited':
      body =
        locale === 'en'
          ? `${safeActor} edited '${safeDesc}' (${totalText}) — your share: ${shareText}`
          : locale === 'cs'
            ? `${safeActor} upravil '${safeDesc}' (${totalText}) — váš podíl: ${shareText}`
            : `${safeActor} upravil '${safeDesc}' (${totalText}) — váš podiel: ${shareText}`;
      break;
    case 'deleted':
      body =
        locale === 'en'
          ? `${safeActor} deleted '${safeDesc}' (${totalText}) — your share: ${shareText}`
          : locale === 'cs'
            ? `${safeActor} smazal '${safeDesc}' (${totalText}) — váš podíl: ${shareText}`
            : `${safeActor} vymazal '${safeDesc}' (${totalText}) — váš podiel: ${shareText}`;
      break;
    case 'restored':
      body =
        locale === 'en'
          ? `${safeActor} restored '${safeDesc}' (${totalText}) — your share: ${shareText}`
          : locale === 'cs'
            ? `${safeActor} obnovil '${safeDesc}' (${totalText}) — váš podíl: ${shareText}`
            : `${safeActor} obnovil '${safeDesc}' (${totalText}) — váš podiel: ${shareText}`;
      break;
    case 'settled':
      body =
        locale === 'en'
          ? `${safeActor} settled '${safeDesc}' (${totalText})`
          : locale === 'cs'
            ? `${safeActor} zaznamenal vyrovnání '${safeDesc}' (${totalText})`
            : `${safeActor} zaznamenal vyrovnanie '${safeDesc}' (${totalText})`;
      break;
  }

  return { title, body };
}

interface ExtractedTokenBatch {
  token: string;
  slotKeys: string[];
  latestIso: string;
}

function extractBoundedRecipientTokenEntries(
  rawFcmTokens: unknown,
): ExtractedTokenBatch[] {
  if (!isPlainObject(rawFcmTokens)) {
    return [];
  }

  const validSlots: Array<{ slotKey: string; token: string; updatedAtIso: string }> = [];
  for (const [slotKey, rawSlot] of Object.entries(rawFcmTokens)) {
    if (isForbiddenObjectKey(slotKey) || slotKey.length === 0 || slotKey.length > 64) {
      continue;
    }
    if (!isPlainObject(rawSlot) || typeof rawSlot['token'] !== 'string') {
      continue;
    }
    const token = rawSlot['token'].trim();
    if (token.length < 1 || token.length > MAX_FCM_TOKEN_LENGTH) {
      continue;
    }
    const updatedAtIso =
      typeof rawSlot['updatedAtIso'] === 'string' ? rawSlot['updatedAtIso'] : '';
    validSlots.push({ slotKey, token, updatedAtIso });
  }

  if (validSlots.length === 0) {
    return [];
  }

  if (validSlots.length > MAX_FCM_TOKENS_PER_USER) {
    validSlots.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
  }
  const cappedSlots = validSlots.slice(0, MAX_FCM_TOKENS_PER_USER);

  const byToken = new Map<string, ExtractedTokenBatch>();
  for (const slot of cappedSlots) {
    const existing = byToken.get(slot.token);
    if (existing) {
      existing.slotKeys.push(slot.slotKey);
      if (slot.updatedAtIso > existing.latestIso) {
        existing.latestIso = slot.updatedAtIso;
      }
    } else {
      byToken.set(slot.token, {
        token: slot.token,
        slotKeys: [slot.slotKey],
        latestIso: slot.updatedAtIso,
      });
    }
  }

  return Array.from(byToken.values());
}

export function isDeadFcmTokenErrorCode(rawErrorCode: unknown): boolean {
  if (typeof rawErrorCode !== 'string' || rawErrorCode.trim().length === 0) {
    return false;
  }
  const normalized = rawErrorCode.trim().toLowerCase();
  const stripped = normalized.startsWith('messaging/')
    ? normalized.slice('messaging/'.length)
    : normalized;
  return (
    stripped === 'registration-token-not-registered' ||
    stripped === 'invalid-registration-token'
  );
}

function makeSkippedResult(
  skippedReason: ExpensePushSkipReason,
  eventKind?: ExpensePushEventKind,
): ExpensePushResult {
  return {
    status: 'skipped',
    ...(eventKind ? { eventKind } : {}),
    skippedReason,
    recipientsNotified: 0,
    notificationsSent: 0,
    prunedTokenCount: 0,
    dispatches: [],
  };
}

function resolveActorNickname(
  members: readonly BackendMemberRecord[],
  after: Record<string, unknown>,
  actorUid: string,
): string {
  if (actorUid) {
    const activeClaim = members.find(
      (m) => !m.isArchived && Array.isArray(m.claimedByUids) && m.claimedByUids.includes(actorUid),
    );
    if (
      activeClaim &&
      typeof activeClaim.nickname === 'string' &&
      activeClaim.nickname.trim().length > 0
    ) {
      return activeClaim.nickname;
    }

    const anyClaim = members.find(
      (m) => Array.isArray(m.claimedByUids) && m.claimedByUids.includes(actorUid),
    );
    if (anyClaim && typeof anyClaim.nickname === 'string' && anyClaim.nickname.trim().length > 0) {
      return anyClaim.nickname;
    }
  }

  const actorMemberId =
    typeof after['updatedByMemberId'] === 'string' && after['updatedByMemberId'].length > 0
      ? after['updatedByMemberId']
      : typeof after['createdByMemberId'] === 'string'
        ? after['createdByMemberId']
        : '';

  if (actorMemberId) {
    const byId = members.find((m) => m.id === actorMemberId);
    if (byId) {
      const claimedUids = Array.isArray(byId.claimedByUids) ? byId.claimedByUids : [];
      const claimedBySomeoneElse =
        claimedUids.length > 0 && (!actorUid || !claimedUids.includes(actorUid));
      if (
        !claimedBySomeoneElse &&
        typeof byId.nickname === 'string' &&
        byId.nickname.trim().length > 0
      ) {
        return byId.nickname;
      }
    }
  }

  if (!actorMemberId && typeof after['payerMemberId'] === 'string') {
    const byPayer = members.find((m) => m.id === after['payerMemberId']);
    if (byPayer) {
      const payerClaimedUids = Array.isArray(byPayer.claimedByUids) ? byPayer.claimedByUids : [];
      const claimedBySomeoneElse =
        payerClaimedUids.length > 0 && (!actorUid || !payerClaimedUids.includes(actorUid));
      if (
        !claimedBySomeoneElse &&
        typeof byPayer.nickname === 'string' &&
        byPayer.nickname.trim().length > 0
      ) {
        return byPayer.nickname;
      }
    }
  }

  return '';
}

/**
 * Pure, dependency-injected Cloud Function v2 handler for `trips/{tripId}/expenses/{expenseId}`.
 */
export async function handleExpenseWrittenPush(
  adapter: PushBackendAdapter,
  eventInput: ExpenseWrittenEventInput,
  options?: ExpensePushOptions,
): Promise<ExpensePushResult> {
  if (!isPlainObject(eventInput)) {
    return makeSkippedResult('invalid-identifiers');
  }

  const { tripId, expenseId } = eventInput;
  if (!isSafeEntityId(tripId) || !isSafeEntityId(expenseId)) {
    return makeSkippedResult('invalid-identifiers');
  }

  const after = isPlainObject(eventInput.after) ? eventInput.after : null;
  if (!after) {
    return makeSkippedResult('hard-deleted');
  }

  const before = isPlainObject(eventInput.before) ? eventInput.before : null;
  const afterDeleted = Boolean(after['isDeleted']);
  const beforeDeleted = before ? Boolean(before['isDeleted']) : false;
  const afterType = after['type'];

  if (afterType !== 'expense' && afterType !== 'settlement') {
    return makeSkippedResult('invalid-expense');
  }

  if (!before && afterDeleted) {
    return makeSkippedResult('created-deleted');
  }
  if (before && beforeDeleted && afterDeleted) {
    return makeSkippedResult('still-deleted');
  }

  let eventKind: ExpensePushEventKind;
  if (!before && !afterDeleted) {
    eventKind = afterType === 'settlement' ? 'settled' : 'added';
  } else if (before && !beforeDeleted && afterDeleted) {
    eventKind = 'deleted';
  } else if (before && beforeDeleted && !afterDeleted) {
    eventKind = 'restored';
  } else {
    eventKind = 'edited';
  }

  if (after['updatedByUid'] === SERVER_MERGE_ACTOR_UID) {
    // Skip push storm during server-side handleMergeMembers batch expense rewrites (P2-4)
    return makeSkippedResult('server-merge', eventKind);
  }

  // Zero-leak Solo ("Len ja") expense guard BEFORE debounce or touching Firestore trip/member/user docs
  const afterIsSolo = isSoloExpenseRecord(after);
  const beforeIsSolo = before ? isSoloExpenseRecord(before) : true;
  if (afterIsSolo && beforeIsSolo) {
    return makeSkippedResult('solo-expense', eventKind);
  }

  // Per-trip push broadcast rate cap BEFORE reading trip/member/user docs (P2-4 read-amplification defense)
  if (options?.rateLimiter) {
    const maxPerMin = options.maxPushesPerMinute ?? DEFAULT_MAX_TRIP_PUSHES_PER_MINUTE;
    const nowMs = options.nowMs ?? Date.now();
    if (!options.rateLimiter.check(`trip-push:${tripId}`, maxPerMin, 60_000, nowMs)) {
      return makeSkippedResult('rate-limited', eventKind);
    }
  }

  const debounceWindowMs = options?.debounceWindowMs ?? DEFAULT_PUSH_DEBOUNCE_MS;

  // Debounce rapid same-actor delete/restore toggle loops (P1-1 billing-DoS & push flood defense)
  if ((eventKind === 'deleted' || eventKind === 'restored') && before) {
    if (
      isRapidSameActorEdit(
        before,
        after,
        debounceWindowMs,
        eventInput.beforeUpdatedAtServerMs,
        eventInput.afterUpdatedAtServerMs,
      )
    ) {
      return makeSkippedResult('debounced', eventKind);
    }
  }

  if (eventKind === 'edited' && before) {
    if (!hasLedgerFieldChanged(before, after)) {
      return makeSkippedResult('no-ledger-change', eventKind);
    }

    // Never debounce stealth-evasion or financially-increasing participant edits:
    //  1) Solo -> Shared visibility flip (initial Solo create sent zero push!)
    //  2) Payer change or newly added non-zero split participants
    //  3) Amount or per-participant share increase (blocks €0.02 -> €10,000 <15s bait-and-switch)
    const convertedFromSoloToShared = beforeIsSolo && !afterIsSolo;
    const payerChanged = before['payerMemberId'] !== after['payerMemberId'];
    const beforeSplitsMap = isPlainObject(before['splitsBaseMinorUnits'])
      ? (before['splitsBaseMinorUnits'] as Record<string, unknown>)
      : {};
    const afterSplitsMap = isPlainObject(after['splitsBaseMinorUnits'])
      ? (after['splitsBaseMinorUnits'] as Record<string, unknown>)
      : {};
    const amountOrShareIncreased =
      getOwnNonNegativeMinor(after, 'baseAmountMinor') >
        getOwnNonNegativeMinor(before, 'baseAmountMinor') ||
      Object.keys(afterSplitsMap).some(
        (mId) =>
          getOwnNonNegativeMinor(afterSplitsMap, mId) >
          getOwnNonNegativeMinor(beforeSplitsMap, mId),
      );

    if (
      !convertedFromSoloToShared &&
      !payerChanged &&
      !amountOrShareIncreased &&
      isRapidSameActorEdit(
        before,
        after,
        debounceWindowMs,
        eventInput.beforeUpdatedAtServerMs,
        eventInput.afterUpdatedAtServerMs,
      )
    ) {
      return makeSkippedResult('debounced', eventKind);
    }
  }

  const trip = await adapter.getTrip(tripId);
  if (!trip || !Array.isArray(trip.allowedUids) || trip.allowedUids.length === 0) {
    return makeSkippedResult('trip-not-found', eventKind);
  }

  const members = await adapter.listMembers(tripId);

  const actorUid =
    typeof after['updatedByUid'] === 'string' && after['updatedByUid'].trim().length > 0
      ? after['updatedByUid'].trim()
      : typeof after['createdByUid'] === 'string' && after['createdByUid'].trim().length > 0
        ? after['createdByUid'].trim()
        : '';

  // Pre-filter strictly to UIDs claiming at least one active member with valid protected
  // protectionMode ('pin' | 'account' | 'account_pin') BEFORE getUserProfile reads.
  // Absent protectionMode (v0.4.0 legacy doc) derives from `isLocked === true` -> 'pin';
  // present-but-invalid values still fail closed.
  const protectedClaimantUids = new Set<string>();
  for (const member of members) {
    if (!member || member.isArchived || !Array.isArray(member.claimedByUids)) {
      continue;
    }
    const rawMode = (member as { protectionMode?: unknown }).protectionMode;
    const mode =
      rawMode === undefined
        ? member.isLocked === true
          ? 'pin'
          : 'open'
        : parseProtectionMode(rawMode);
    if (!mode || !isMemberProtected(mode)) {
      continue;
    }
    for (const claimedUid of member.claimedByUids) {
      if (typeof claimedUid === 'string' && claimedUid.trim().length > 0) {
        protectedClaimantUids.add(claimedUid.trim());
      }
    }
  }

  // Strictly enforce `recipientUid in trip.allowedUids` (bounded <= 50), excluding actorUid
  const candidateRecipientUids: string[] = [];
  const seenUids = new Set<string>();
  for (const rawUid of trip.allowedUids.slice(0, MAX_TRIP_ALLOWED_UIDS)) {
    if (
      typeof rawUid !== 'string' ||
      rawUid.trim().length === 0 ||
      rawUid.length > 128 ||
      isForbiddenObjectKey(rawUid)
    ) {
      continue;
    }
    const uid = rawUid.trim();
    if (uid === actorUid || seenUids.has(uid) || !protectedClaimantUids.has(uid)) {
      continue;
    }
    seenUids.add(uid);
    candidateRecipientUids.push(uid);
  }

  if (candidateRecipientUids.length === 0) {
    return makeSkippedResult('no-recipients', eventKind);
  }

  const baseCurrency: SupportedCurrencyCode = isSupportedCurrencyCode(trip.baseCurrency)
    ? trip.baseCurrency
    : 'EUR';
  const originalCurrency: SupportedCurrencyCode = isSupportedCurrencyCode(after['originalCurrency'])
    ? after['originalCurrency']
    : baseCurrency;
  const baseAmountMinor =
    typeof after['baseAmountMinor'] === 'number' && Number.isFinite(after['baseAmountMinor'])
      ? Math.max(0, Math.trunc(after['baseAmountMinor']))
      : 0;
  const originalAmountMinor =
    typeof after['originalAmountMinor'] === 'number' &&
    Number.isFinite(after['originalAmountMinor'])
      ? Math.max(0, Math.trunc(after['originalAmountMinor']))
      : baseAmountMinor;

  const actorNickname = resolveActorNickname(members, after, actorUid);
  const rawDescription = typeof after['description'] === 'string' ? after['description'] : '';
  const deepLink = `#/t/${tripId}/e/${expenseId}`;
  const notificationTag = `rm-${tripId}-${expenseId}`;

  const dispatches: RecipientDispatchSummary[] = [];
  let notificationsSent = 0;
  let recipientsNotified = 0;
  let prunedTokenCount = 0;

  // Bounded parallel batching (chunk size 10) avoids sequential N+1 timeout under 10s Cloud Run cap
  const PUSH_BATCH_CONCURRENCY = 10;
  for (let offset = 0; offset < candidateRecipientUids.length; offset += PUSH_BATCH_CONCURRENCY) {
    const uidChunk = candidateRecipientUids.slice(offset, offset + PUSH_BATCH_CONCURRENCY);
    const profiles = await Promise.all(
      uidChunk.map((recipientUid) => adapter.getUserProfile(recipientUid).catch(() => null)),
    );

    const chunkResults = await Promise.all(
      uidChunk.map(async (recipientUid, chunkIdx) => {
        const userProfile = profiles[chunkIdx];
        if (!userProfile) {
          return null;
        }

        const tokenBatches = extractBoundedRecipientTokenEntries(userProfile.fcmTokens);
        if (tokenBatches.length === 0) {
          return null;
        }

        const prefs = normalizeNotificationPrefs(userProfile.notificationPrefs);
        if (prefs.mutedTripIds.includes(tripId)) {
          return null;
        }

        // Active claimed members + any archived claimed member involved in historical edit/delete
        const claimedMemberIds: string[] = [];
        for (const member of members) {
          if (
            !member ||
            typeof member.id !== 'string' ||
            isForbiddenObjectKey(member.id) ||
            !Array.isArray(member.claimedByUids) ||
            !member.claimedByUids.includes(recipientUid)
          ) {
            continue;
          }
          const involvedInAfter = isMemberInvolvedInExpense(member.id, after);
          const involvedInBefore = before ? isMemberInvolvedInExpense(member.id, before) : false;
          if (!member.isArchived || involvedInAfter || involvedInBefore) {
            claimedMemberIds.push(member.id);
          }
        }

        const checkHistoricalBefore =
          before !== null &&
          (eventKind === 'edited' || eventKind === 'deleted' || eventKind === 'restored');

        const involved = claimedMemberIds.some(
          (mId) =>
            isMemberInvolvedInExpense(mId, after) ||
            (checkHistoricalBefore && before !== null && isMemberInvolvedInExpense(mId, before)),
        );

        // If an expense was edited from Shared -> Solo, never notify uninvolved bystanders
        if (!involved && afterIsSolo) {
          return null;
        }

        let categoryEnabled: boolean;
        switch (eventKind) {
          case 'added':
            categoryEnabled = prefs.addedInvolvingMe;
            break;
          case 'edited':
          case 'deleted':
          case 'restored':
            categoryEnabled = prefs.editedInvolvingMe;
            break;
          case 'settled':
            categoryEnabled = prefs.settledWithMe;
            break;
        }

        const shouldNotify = involved ? categoryEnabled : prefs.allTripActivity;
        if (!shouldNotify) {
          return null;
        }

        let myShareMinor = 0;
        for (const mId of claimedMemberIds) {
          myShareMinor += getOwnNonNegativeMinor(after['splitsBaseMinorUnits'], mId);
        }
        if (myShareMinor === 0 && eventKind === 'deleted' && before) {
          for (const mId of claimedMemberIds) {
            myShareMinor += getOwnNonNegativeMinor(before['splitsBaseMinorUnits'], mId);
          }
        }

        const locale = normalizePushLocale(userProfile.locale);
        const { title, body } = buildExpensePushCopy({
          locale,
          eventKind,
          hideLockScreenAmounts: prefs.hideLockScreenAmounts,
          tripName: trip.name,
          actorNickname,
          description: rawDescription,
          isSettlement: afterType === 'settlement',
          baseCurrency,
          baseAmountMinor,
          originalCurrency,
          originalAmountMinor,
          myShareMinor,
        });

        const tokens = tokenBatches.map((entry) => entry.token);
        const multicastMessage: PushMulticastMessage = {
          tokens,
          notification: {
            title,
            body,
          },
          data: {
            tripId,
            expenseId,
            deepLink,
          },
          webpush: {
            headers: {
              Urgency: 'high',
            },
            notification: {
              title,
              body,
              tag: notificationTag,
            },
          },
        };

        let batchResponse: PushBatchResponse;
        try {
          batchResponse = await adapter.sendMulticast(multicastMessage);
        } catch {
          return null;
        }

        const deadSlotKeySet = new Set<string>();
        const deadTokenSet = new Set<string>();
        const responses = Array.isArray(batchResponse.responses) ? batchResponse.responses : [];

        for (let idx = 0; idx < Math.min(responses.length, tokenBatches.length); idx += 1) {
          const resp = responses[idx];
          const batchEntry = tokenBatches[idx];
          if (!resp || !batchEntry) {
            continue;
          }
          if (!resp.success && isDeadFcmTokenErrorCode(resp.error?.code)) {
            deadTokenSet.add(batchEntry.token);
            for (const slotKey of batchEntry.slotKeys) {
              deadSlotKeySet.add(slotKey);
            }
          }
        }

        const prunedSlotKeys = Array.from(deadSlotKeySet);
        let localPrunedCount = 0;
        if (prunedSlotKeys.length > 0) {
          try {
            await adapter.pruneUserFcmTokens(
              recipientUid,
              prunedSlotKeys,
              Array.from(deadTokenSet),
            );
            localPrunedCount = prunedSlotKeys.length;
          } catch {
            // Non-fatal: failure to prune dead slot should not abort remaining recipients
          }
        }

        const deliveredCount =
          typeof batchResponse.successCount === 'number' &&
          Number.isFinite(batchResponse.successCount)
            ? Math.max(0, Math.trunc(batchResponse.successCount))
            : responses.filter((r) => Boolean(r?.success)).length;

        return {
          deliveredCount,
          localPrunedCount,
          summary: {
            uid: recipientUid,
            locale,
            hideLockScreenAmounts: prefs.hideLockScreenAmounts,
            title,
            body,
            deepLink,
            tokensAttempted: tokens.length,
            tokensDelivered: deliveredCount,
            prunedSlotKeys,
          } satisfies RecipientDispatchSummary,
        };
      }),
    );

    for (const item of chunkResults) {
      if (!item) continue;
      notificationsSent += item.deliveredCount;
      if (item.deliveredCount > 0) {
        recipientsNotified += 1;
      }
      prunedTokenCount += item.localPrunedCount;
      dispatches.push(item.summary);
    }
  }

  if (dispatches.length === 0) {
    return makeSkippedResult('no-recipients', eventKind);
  }

  return {
    status: 'sent',
    eventKind,
    recipientsNotified,
    notificationsSent,
    prunedTokenCount,
    dispatches,
  };
}

// ---------------------------------------------------------------------------
// Trip Request & Approval Push Notifications (Platform Admin + Requester)
// ---------------------------------------------------------------------------

export interface TripApprovalPushInput {
  kind: 'request_submitted' | 'request_approved';
  recipientUids: readonly string[];
  tripName: string;
  requesterDisplayName?: string;
  approvedTripId?: string;
  requestId: string;
}

export function buildTripApprovalPushCopy(params: {
  locale: PushLocale;
  kind: 'request_submitted' | 'request_approved';
  tripName: string;
  requesterDisplayName?: string;
  hideLockScreenAmounts?: boolean;
}): { title: string; body: string } {
  if (params.hideLockScreenAmounts) {
    if (params.kind === 'request_submitted') {
      return {
        title: 'RozdelMúdro',
        body:
          params.locale === 'en'
            ? 'New trip approval request waiting in your account.'
            : params.locale === 'cs'
              ? 'Nová žádost o schválení výletu čeká ve vašem účtu.'
              : 'Nová žiadosť o schválenie výletu čaká vo vašom účte.',
      };
    }
    return {
      title: 'RozdelMúdro',
      body:
        params.locale === 'en'
          ? 'Your trip request was approved. Open the app to view it.'
          : params.locale === 'cs'
            ? 'Vaše žádost o výlet byla schválena. Otevřete aplikaci.'
            : 'Vaša žiadosť o výlet bola schválená. Otvorte aplikáciu.',
    };
  }

  const safeTripName =
    scrubPushText(params.tripName, MAX_PUSH_TEXT_CHARS).replace(/'/g, '’') ||
    defaultTripFallbackName(params.locale);

  if (params.kind === 'request_submitted') {
    const safeRequester =
      scrubPushText(params.requesterDisplayName ?? '', MAX_PUSH_TEXT_CHARS) ||
      defaultActorFallbackName(params.locale);
    const title = 'RozdelMúdro · Admin';
    const body =
      params.locale === 'en'
        ? `${safeRequester} requested a new trip '${safeTripName}'.`
        : params.locale === 'cs'
          ? `${safeRequester} žádá o vytvoření výletu '${safeTripName}'.`
          : `${safeRequester} žiada o vytvorenie výletu '${safeTripName}'.`;
    return { title, body };
  }

  const title = `RozdelMúdro · ${safeTripName}`;
  const body =
    params.locale === 'en'
      ? `Your trip '${safeTripName}' was approved. Open the app to share the invite link.`
      : params.locale === 'cs'
        ? `Váš výlet '${safeTripName}' byl schválen. Otevřete aplikaci a sdílejte pozvánku.`
        : `Váš výlet '${safeTripName}' bol schválený. Otvorte aplikáciu a zdieľajte pozvánku.`;
  return { title, body };
}

export async function dispatchTripApprovalPush(
  adapter: PushBackendAdapter,
  input: TripApprovalPushInput,
): Promise<{ recipientsNotified: number; notificationsSent: number }> {
  const uniqueRecipients = Array.from(
    new Set(input.recipientUids.filter((uid) => isSafeEntityId(uid))),
  ).slice(0, 20);
  if (uniqueRecipients.length === 0) {
    return { recipientsNotified: 0, notificationsSent: 0 };
  }

  const hasApprovedTrip =
    input.kind === 'request_approved' && isSafeEntityId(input.approvedTripId);
  const deepLink = hasApprovedTrip ? `#/t/${input.approvedTripId}` : '#/account';
  const notificationTag = `rm:treq:${isSafeEntityId(input.requestId) ? input.requestId : 'pending'}:${input.kind}`;

  let recipientsNotified = 0;
  let notificationsSent = 0;

  for (const recipientUid of uniqueRecipients) {
    const userProfile = await adapter.getUserProfile(recipientUid);
    if (!userProfile) {
      continue;
    }
    const tokenBatches = extractBoundedRecipientTokenEntries(userProfile.fcmTokens);
    if (tokenBatches.length === 0) {
      continue;
    }
    const prefs = normalizeNotificationPrefs(userProfile.notificationPrefs);
    const locale = normalizePushLocale(userProfile.locale);
    const { title, body } = buildTripApprovalPushCopy({
      locale,
      kind: input.kind,
      tripName: input.tripName,
      requesterDisplayName: input.requesterDisplayName,
      hideLockScreenAmounts: prefs.hideLockScreenAmounts,
    });

    const tokens = tokenBatches.map((entry) => entry.token);
    let batchResponse: PushBatchResponse;
    try {
      batchResponse = await adapter.sendMulticast({
        tokens,
        notification: { title, body },
        data: {
          deepLink,
          requestId: input.requestId,
          ...(hasApprovedTrip && input.approvedTripId ? { tripId: input.approvedTripId } : {}),
        },
        webpush: {
          headers: { Urgency: 'high' },
          notification: { title, body, tag: notificationTag },
        },
      });
    } catch {
      continue;
    }

    const deadSlotKeySet = new Set<string>();
    const deadTokenSet = new Set<string>();
    const responses = Array.isArray(batchResponse.responses) ? batchResponse.responses : [];
    for (let idx = 0; idx < Math.min(responses.length, tokenBatches.length); idx += 1) {
      const resp = responses[idx];
      const batchEntry = tokenBatches[idx];
      if (resp && batchEntry && !resp.success && isDeadFcmTokenErrorCode(resp.error?.code)) {
        deadTokenSet.add(batchEntry.token);
        for (const slotKey of batchEntry.slotKeys) {
          deadSlotKeySet.add(slotKey);
        }
      }
    }

    if (deadSlotKeySet.size > 0) {
      await adapter
        .pruneUserFcmTokens(recipientUid, Array.from(deadSlotKeySet), Array.from(deadTokenSet))
        .catch(() => undefined);
    }

    const delivered =
      typeof batchResponse.successCount === 'number' && Number.isFinite(batchResponse.successCount)
        ? Math.max(0, Math.trunc(batchResponse.successCount))
        : responses.filter((r) => Boolean(r?.success)).length;

    notificationsSent += delivered;
    if (delivered > 0) {
      recipientsNotified += 1;
    }
  }

  return { recipientsNotified, notificationsSent };
}

// ---------------------------------------------------------------------------
// Deterministic In-Memory Adapter for Unit & Adversarial Verification
// ---------------------------------------------------------------------------

export class InMemoryPushAdapter implements PushBackendAdapter {
  private readonly trips = new Map<string, BackendTripRecord>();
  private readonly members = new Map<string, Map<string, BackendMemberRecord>>();
  private readonly users = new Map<string, PushUserProfileRecord>();
  private sendHandler: (message: PushMulticastMessage) => PushBatchResponse | Promise<PushBatchResponse>;

  public readonly sentMessages: PushMulticastMessage[] = [];
  public readonly prunedHistory: Array<{
    uid: string;
    deadSlotKeys: string[];
    deadTokens: string[];
  }> = [];

  constructor(
    customSendHandler?: (message: PushMulticastMessage) => PushBatchResponse | Promise<PushBatchResponse>,
  ) {
    this.sendHandler =
      customSendHandler ??
      ((message) => ({
        successCount: message.tokens.length,
        failureCount: 0,
        responses: message.tokens.map((_, idx) => ({
          success: true,
          messageId: `fcm_msg_${idx + 1}`,
        })),
      }));
  }

  setSendHandler(
    fn: (message: PushMulticastMessage) => PushBatchResponse | Promise<PushBatchResponse>,
  ): void {
    this.sendHandler = fn;
  }

  seedTrip(trip: BackendTripRecord): void {
    this.trips.set(trip.id, structuredClone(trip));
  }

  seedMember(tripId: string, member: BackendMemberRecord): void {
    let map = this.members.get(tripId);
    if (!map) {
      map = new Map();
      this.members.set(tripId, map);
    }
    map.set(member.id, structuredClone(member));
  }

  seedMembers(tripId: string, list: readonly BackendMemberRecord[]): void {
    for (const member of list) {
      this.seedMember(tripId, member);
    }
  }

  seedUserProfile(uid: string, profile: PushUserProfileRecord): void {
    this.users.set(uid, structuredClone({ uid, ...profile }));
  }

  peekUserProfile(uid: string): PushUserProfileRecord | null {
    const found = this.users.get(uid);
    return found ? structuredClone(found) : null;
  }

  async getTrip(tripId: string): Promise<BackendTripRecord | null> {
    const found = this.trips.get(tripId);
    return found ? structuredClone(found) : null;
  }

  async listMembers(tripId: string): Promise<BackendMemberRecord[]> {
    const map = this.members.get(tripId);
    return map ? structuredClone(Array.from(map.values())) : [];
  }

  async getUserProfile(uid: string): Promise<PushUserProfileRecord | null> {
    const found = this.users.get(uid);
    return found ? structuredClone(found) : null;
  }

  async sendMulticast(message: PushMulticastMessage): Promise<PushBatchResponse> {
    this.sentMessages.push(structuredClone(message));
    return await this.sendHandler(message);
  }

  async pruneUserFcmTokens(
    uid: string,
    deadSlotKeys: string[],
    deadTokens: string[],
  ): Promise<void> {
    this.prunedHistory.push({
      uid,
      deadSlotKeys: [...deadSlotKeys],
      deadTokens: [...deadTokens],
    });
    const existing = this.users.get(uid);
    if (!existing || !isPlainObject(existing.fcmTokens)) {
      return;
    }
    const deadSlotSet = new Set(deadSlotKeys);
    const deadTokenSet = new Set(deadTokens);
    const nextTokens: Record<string, PushFcmDeviceSlot> = {};
    for (const [slotKey, slotVal] of Object.entries(existing.fcmTokens)) {
      if (isForbiddenObjectKey(slotKey)) continue;
      const matchesDeadToken =
        deadTokenSet.size > 0 &&
        isPlainObject(slotVal) &&
        typeof slotVal.token === 'string' &&
        deadTokenSet.has(slotVal.token.trim());
      const matchesDeadSlot =
        deadSlotSet.has(slotKey) && (deadTokenSet.size === 0 || matchesDeadToken);
      if (matchesDeadSlot || matchesDeadToken) {
        continue;
      }
      nextTokens[slotKey] = slotVal;
    }
    this.users.set(uid, {
      ...existing,
      fcmTokens: nextTokens,
    });
  }
}
