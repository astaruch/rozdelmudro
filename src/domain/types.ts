/**
 * src/domain/types.ts
 *
 * Audited canonical TypeScript domain types for RozdelMúdro v3 (see docs/SPEC.md).
 */

import type { MemberProtectionMode } from './security/accessPolicy';

export type Locale = 'sk' | 'cs' | 'en';
export type ThemePreference = 'light' | 'dark' | 'system';

export type SupportedCurrency = 'EUR' | 'CHF' | 'CZK' | 'PLN' | 'HUF' | 'GBP' | 'USD' | 'JPY';

export const CURRENCY_DECIMALS: Record<SupportedCurrency, 0 | 2> = {
  EUR: 2,
  CHF: 2,
  CZK: 2,
  PLN: 2,
  HUF: 0,
  GBP: 2,
  USD: 2,
  JPY: 0,
};

export type SplitMode = 'equal' | 'exact' | 'shares' | 'percentage';
export type ExpenseType = 'expense' | 'settlement';
export type FxRateSource = 'same-currency' | 'auto-ecb' | 'manual-rate' | 'manual-base-amount';

export interface NotificationPreferences {
  addedInvolvingMe: boolean;
  editedInvolvingMe: boolean;
  settledWithMe: boolean;
  allTripActivity: boolean;
  hideLockScreenAmounts: boolean;
  mutedTripIds: string[];
}

export interface FcmDeviceToken {
  token: string;
  platform: 'android' | 'ios-pwa' | 'desktop';
  updatedAtIso: string;
}

export interface SavedPaymentTemplate {
  iban?: string;
  holderName?: string;
  bic?: string;
  revtag?: string;
  twintPhone?: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  locale: Locale;
  theme: ThemePreference;
  savedPayments: SavedPaymentTemplate;
  notificationPrefs: NotificationPreferences;
  joinedTripIds: string[];
  fcmTokens: Record<string, FcmDeviceToken>;
  updatedAtIso: string;
}

export interface PaymentProfile extends SavedPaymentTemplate {
  memberId: string;
  updatedAtIso: string;
  configuredByOwner: boolean;
}

export interface TripMember {
  id: string;
  nickname: string;
  /** Bounded array (<= 5 UIDs) supporting phone + tablet + desktop without self-lockout */
  claimedByUids: string[];
  /** Server-authoritative 4-mode protection state ('open' | 'pin' | 'account' | 'account_pin') */
  protectionMode: MemberProtectionMode;
  /** Permanent account owner UID for 'account' / 'account_pin' slots; strictly null for 'open' / 'pin' */
  accountOwnerUid: string | null;
  /** Derived & persisted boolean (`protectionMode === 'pin' || protectionMode === 'account_pin'`) */
  isLocked: boolean;
  isArchived: boolean;
  createdAtIso: string;
}

export interface TripSubgroup {
  id: string;
  name: string;
  memberIds: string[];
  updatedAtIso: string;
}

export interface TripSummary {
  id: string;
  name: string;
  baseCurrency: SupportedCurrency;
  adminUids: string[];
  allowedUids: string[];
  isSettled: boolean;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface Expense {
  id: string;
  tripId: string;
  type: ExpenseType;
  description: string;
  payerMemberId: string;
  /** Strictly > 0, expressed in originalCurrency minor units (CURRENCY_DECIMALS) */
  originalAmountMinor: number;
  originalCurrency: SupportedCurrency;
  /** Major-to-major conversion rate (> 0) */
  fxRateToBase: number;
  fxRateSource: FxRateSource;
  /** Strictly > 0, expressed in trip.baseCurrency minor units */
  baseAmountMinor: number;
  splitMode: SplitMode;
  /** Raw user inputs per member (original minor units for exact, weights for shares, % for percentage) */
  splitInputs: Record<string, number>;
  /** Computed integer minor units per member in trip.baseCurrency; each >= 0, sum === baseAmountMinor */
  splitsBaseMinorUnits: Record<string, number>;
  /** ISO date YYYY-MM-DD of purchase */
  expenseDate: string;
  /** Monotonic optimistic concurrency counter (1, 2, 3...) */
  revision: number;
  createdAtIso: string;
  updatedAtIso: string;
  createdByMemberId: string;
  createdByUid: string;
  updatedByMemberId: string;
  updatedByUid: string;
  isDeleted: boolean;
}

export type ActivityActionType =
  | 'expense_created'
  | 'expense_updated'
  | 'expense_deleted'
  | 'expense_restored'
  | 'settlement_recorded'
  | 'member_renamed'
  | 'members_added'
  | 'subgroup_saved';

export interface ActivityLogEntry {
  id: string;
  tripId: string;
  action: ActivityActionType;
  actorMemberId: string;
  actorUid: string;
  targetExpenseId?: string;
  beforeSnapshot?: Expense | null;
  afterSnapshot?: Expense | null;
  afterRevision?: number;
  summaryText: string;
  createdAtIso: string;
}

export type OutboxOperationStatus = 'queued' | 'syncing' | 'conflict';

export interface OutboxMutation {
  opId: string;
  tripId: string;
  expenseId: string;
  /** Optional auth UID that queued this mutation (prevents revoked/mismatched sessions from evicting edits) */
  authorUid?: string;
  opType: 'create' | 'update' | 'soft-delete' | 'restore';
  baseRevision: number;
  baseSnapshot: Expense | null;
  proposedExpense: Expense;
  serverConflictSnapshot?: Expense;
  status: OutboxOperationStatus;
  /** Epoch ms timestamp when status transitioned to 'syncing' (for crash/reload stale recovery) */
  syncingSinceMs?: number;
  /** Unique per-attempt token stamped by markOutboxSyncing so late commits never delete newer edits */
  syncingAttemptToken?: string;
  retryCount: number;
  lastError?: string;
  queuedAtIso: string;
}

export interface SettlementTransfer {
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
}
