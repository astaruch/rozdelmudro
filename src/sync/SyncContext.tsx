/**
 * src/sync/SyncContext.tsx
 *
 * React state & sync coordinator bridging Dual-Mode `TripRepository` (`local` / `firebase`),
 * URL hash routing (`?k=` immediate secret stripping + deep links), Offline Outbox overlay,
 * transactional Outbox draining, and Conflict Review workflow.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { buildDemoTripWorkspace, isDemoTripId } from '../domain/demoTrip';
import { isForbiddenObjectKey, isSoloExpense, MAX_MINOR_AMOUNT } from '../domain/math';
import { isEffectiveMemberOwner, isMemberProtected } from '../domain/security/accessPolicy';
import {
  clearSessionFlagOverrides,
  readSessionFlagOverrides,
  writeSessionFlagOverrides,
  type FeatureFlagsSessionGuard,
} from '../flags';
import { ASYNC_BUSY_MIN_VISIBLE_MS, ASYNC_BUSY_SHOW_DELAY_MS } from '../hooks/useDelayedFlag';
import { useI18n } from '../i18n/I18nContext';
import { normalizeBaseScope } from '../pwa/appUpdateManager';
import {
  isTrustedServiceWorkerMessageEvent,
  parseServiceWorkerInboxUpdatedMessage,
} from '../pwa/swMessageGuard';
import type {
  Expense,
  Locale,
  NotificationPreferences,
  OutboxMutation,
  PaymentProfile,
  SavedPaymentTemplate,
  SettlementTransfer,
  SupportedCurrency,
  TripMember,
  TripSubgroup,
  TripSummary,
} from '../domain/types';
import {
  applyOutboxOverlay,
  clearAllInboxPointers,
  clearMatchingWebStorage,
  enqueueOutboxMutation,
  getAllOutboxMutations,
  getOutboxMutation,
  isOutboxSyncingRaceError,
  listInboxPointers,
  LOCAL_TAB_ID,
  markAllInboxPointersRead,
  markInboxPointerRead,
  purgeGuestAndPushInboxPointers,
  removeOutboxMutation,
  resolveOutboxConflict,
  upsertInboxPointers,
  reassignOutboxMutationAuthorForTrips,
  WIPE_BROADCAST_CHANNEL_NAME,
  type ConflictResolutionChoice,
  type EnqueueOutboxMutationInput,
  type InboxActivityAction,
  type SessionTeardownMode,
  type StoredInboxPointer,
  type UpsertInboxPointerInput,
  type WipeAllLocalDataResult,
} from '../storage';
import { generateRandomId } from './cryptoClient';
import {
  createFirebaseRepository,
  isFirebaseConfigured,
  PENDING_SYNC_ACCOUNT_CLAIM_STORAGE_KEY,
} from './firebaseRepository';
import {
  classifyDiagnosticOutcome,
  clearSyncStageDiagnostics,
  extractSafeDiagnosticErrorCode,
  markSyncStagePending,
  recordSyncStage,
} from './syncDiagnostics';
import {
  ForegroundRefreshCoordinator,
  type PassiveRefreshOutcome,
} from './foregroundRefreshCoordinator';
import {
  clearConsumedAccountHashGuard,
  clearInviteGuestStep1Session,
  clearPendingInviteSession,
  consumeAccountHashStripEcho,
  consumeLocationRoute,
  consumePendingExpenseDeepLink,
  parsePastedInviteInput,
  readPendingExpenseDeepLink,
  readPendingInviteSession,
  savePendingExpenseDeepLink,
  savePendingInviteSession,
  setBrowserTripHash,
} from './hashRouter';
import {
  createLocalRepository,
  DEFAULT_NOTIFICATION_PREFERENCES,
  markLocalAuthSimEmailClicked,
  seedSimulatedCloudAuthAccount,
  validateAndNormalizeNotificationPreferences,
} from './localRepository';
import {
  clearOwnCommittedRecords,
  drainTripOutbox,
  getLatestOwnCommittedRecord,
  hasInFlightTripDrain,
  recordOwnCommittedExpense,
  registerLocalTabEnqueuedOpId,
  safeGetOutboxMutationsForTrip,
  subscribeOwnCommits,
  waitForInFlightTripDrain,
} from './outboxDrainer';
import {
  isTerminalAccessError,
  SyncEngineError,
  type AddTripMembersBatchResult,
  type AdminTripCreationRequest,
  type AnonymousGuestTripPreview,
  type CreateTripInput,
  type CreateTripResult,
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
  type TripsReadSource,
  type TripWorkspace,
} from './types';

/**
 * Quarantines corrupted or tampered expense documents per-item before `computeTripBalances`
 * so a single malformed document can never DoS or zero out healthy ledger balances.
 */
export function filterValidLedgerExpenses(expenses: readonly Expense[]): Expense[] {
  const valid: Expense[] = [];
  for (const exp of expenses) {
    if (!exp || typeof exp !== 'object') continue;
    if (exp.isDeleted === true) {
      valid.push(exp);
      continue;
    }
    if (exp.type !== 'expense' && exp.type !== 'settlement') continue;
    if (
      typeof exp.payerMemberId !== 'string' ||
      exp.payerMemberId.trim().length === 0 ||
      isForbiddenObjectKey(exp.payerMemberId)
    ) {
      continue;
    }
    if (
      typeof exp.baseAmountMinor !== 'number' ||
      !Number.isSafeInteger(exp.baseAmountMinor) ||
      exp.baseAmountMinor <= 0 ||
      exp.baseAmountMinor > MAX_MINOR_AMOUNT
    ) {
      continue;
    }
    if (
      !exp.splitsBaseMinorUnits ||
      typeof exp.splitsBaseMinorUnits !== 'object' ||
      Array.isArray(exp.splitsBaseMinorUnits)
    ) {
      continue;
    }

    const entries = Object.entries(exp.splitsBaseMinorUnits);
    if (entries.length === 0) continue;

    let sum = 0;
    let sharesOk = true;
    for (const [participantId, share] of entries) {
      if (
        typeof participantId !== 'string' ||
        participantId.trim().length === 0 ||
        isForbiddenObjectKey(participantId) ||
        typeof share !== 'number' ||
        !Number.isSafeInteger(share) ||
        share < 0
      ) {
        sharesOk = false;
        break;
      }
      sum += share;
    }
    if (!sharesOk || !Number.isSafeInteger(sum) || sum !== exp.baseAmountMinor) {
      continue;
    }
    valid.push(exp);
  }
  return valid;
}

/**
 * Returns `true` when `expense` was created by a PIN-locked (or missing) member and the caller (`uid`)
 * is neither one of that member's `claimedByUids` nor a Trip Admin.
 */
export function isExpensePinLockedForUser(
  expense: Pick<Expense, 'createdByMemberId'>,
  workspace: Pick<TripWorkspace, 'members' | 'allMembers' | 'isAdmin'> | null | undefined,
  uid: string,
): boolean {
  if (!workspace) return false;
  const creator = (workspace.allMembers ?? workspace.members).find(
    (m) => m.id === expense.createdByMemberId,
  );
  if (!creator) return !workspace.isAdmin;
  return isMemberProtected(creator.protectionMode) && !creator.claimedByUids.includes(uid) && !workspace.isAdmin;
}

/**
 * Returns `true` when the caller (`uid`) is authorized to record, undo, or restore a `settlement`
 * (`isAdmin`, or claimed Payer, or claimed Recipient). Always returns `true` for regular `expense` items.
 */
export function canUserManageSettlement(
  expense: Pick<Expense, 'type' | 'payerMemberId' | 'splitsBaseMinorUnits'>,
  workspace: Pick<TripWorkspace, 'members' | 'allMembers' | 'isAdmin'> | null | undefined,
  uid: string,
): boolean {
  if (expense.type !== 'settlement') return true;
  if (!workspace) return false;
  if (workspace.isAdmin) return true;
  if (!uid) return false;

  const pool = workspace.allMembers ?? workspace.members;
  const payer = pool.find((m) => m.id === expense.payerMemberId);
  if (payer?.claimedByUids.includes(uid)) {
    return true;
  }

  const splitKeys = Object.keys(expense.splitsBaseMinorUnits).filter(
    (k) => !isForbiddenObjectKey(k),
  );
  const recipientId =
    splitKeys.find((k) => (expense.splitsBaseMinorUnits[k] ?? 0) > 0) ?? splitKeys[0];
  if (!recipientId) return false;

  const recipient = pool.find((m) => m.id === recipientId);
  return Boolean(recipient?.claimedByUids.includes(uid));
}

export function hasPayableOwnerPaymentProfile(
  profile: PaymentProfile | undefined,
): boolean {
  if (!profile || profile.configuredByOwner !== true) {
    return false;
  }
  return Boolean(
    profile.iban?.trim() || profile.revtag?.trim() || profile.twintPhone?.trim(),
  );
}

export function getTodayLocalIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const LAST_SYNC_STORAGE_KEY = 'rm_last_sync_hhmm';
export const MANUAL_SYNC_COOLDOWN_MS = 10_000;
export const MERGE_CONSENT_SAFE_WINDOW_MS = 13 * 60_000;
// Keep all cloud boot/invite/auth timeouts strictly above Firestore SDK's 10_000 ms ONLINE_STATE_TIMEOUT_MS
// so offline cache fallback settles cleanly before the UI degrades or surfaces retry errors.
export const BOOT_TIMEOUT_MS = 12_000;
export const INVITE_ACCOUNT_TIMEOUT_MS = 12_000;
export const AUTH_TRANSITION_REFRESH_TIMEOUT_MS = 12_000;
export const POST_SAVE_DRAIN_TIMEOUT_MS = 12_000;
export const TRIP_SCOPED_REFRESH_TIMEOUT_MS = 12_000;
export const POST_MUTATION_REFRESH_TIMEOUT_MS = 12_000;
export const POST_PIN_REFRESH_TIMEOUT_MS = 5_000;
export const JOIN_TRIP_TIMEOUT_MS = 30_000;
export const INVITE_HYDRATE_TIMEOUT_MS = 12_000;
export const INBOX_IDB_TIMEOUT_MS = 4_000;
export const GUEST_HOME_ENTERED_SESSION_KEY = 'rm_guest_home_entered_v1';

export function getManualSyncStorageKey(basePath?: string): string {
  const scope = normalizeBaseScope(
    basePath ??
      (typeof import.meta !== 'undefined' && typeof import.meta.env?.BASE_URL === 'string'
        ? import.meta.env.BASE_URL
        : '/'),
  );
  return `rm_manual_sync_cooldown_ms:${scope}`;
}

export function getManualSyncChannelName(basePath?: string): string {
  const scope = normalizeBaseScope(
    basePath ??
      (typeof import.meta !== 'undefined' && typeof import.meta.env?.BASE_URL === 'string'
        ? import.meta.env.BASE_URL
        : '/'),
  );
  return `rm-sync-cooldown:${scope}`;
}

const PENDING_GUEST_TRIPS_STORAGE_KEY = 'rm_pending_guest_trips_v1';
const PENDING_GUEST_TRIPS_CHANNEL_NAME = 'rm-auth-transfer';
const INBOX_SEEN_STORAGE_KEY = 'rm_inbox_seen_v1';
const MAX_INBOX_SEEN_CURSORS = 120;

function withTimeout<T>(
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

function readGuestHomeEnteredSession(): boolean {
  try {
    return globalThis.sessionStorage?.getItem(GUEST_HOME_ENTERED_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function writeGuestHomeEnteredSession(entered: boolean): void {
  try {
    if (entered) {
      globalThis.sessionStorage?.setItem(GUEST_HOME_ENTERED_SESSION_KEY, '1');
    } else {
      globalThis.sessionStorage?.removeItem(GUEST_HOME_ENTERED_SESSION_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

export type ManualSyncFeedback = 'updated' | 'cooldown' | 'failed' | null;

export interface RefreshStateOutcome {
  committed: boolean;
  tripsSource: 'server' | 'cache' | 'error' | 'skipped';
  bootPhase: BootPhase;
  workspaceStatus: 'not_requested' | 'server' | 'cache' | 'error';
  workspaceErrorCode?: string;
}

export interface ResolvedInboxItem {
  id: string;
  kind: 'expense' | 'trip_approved';
  tripId?: string;
  expenseId?: string;
  requestId?: string;
  actionHint?: InboxActivityAction;
  deepLink: string;
  receivedAtIso: string;
  read: boolean;
  /** Resolved live in memory from JoinedTripOverview (never persisted in IndexedDB) */
  tripName?: string;
  actorNickname?: string;
  expenseDescription?: string;
  amountMinor?: number;
  currency?: SupportedCurrency;
  isSettlement?: boolean;
  isDeletedExpense?: boolean;
  isTripUnavailable?: boolean;
  hideAmounts: boolean;
}

export interface PendingAnonymousTransferState {
  /** Null when hydrated from Zero-Secret reload/tab recovery marker (JWT is never persisted to Web Storage) */
  prevIdToken: string | null;
  prevUid?: string;
  capturedAtMs: number;
  isTokenExpired: boolean;
  guestTrips: AnonymousGuestTripPreview[];
}

export interface SignInEmailOutcome {
  account: SyncAccountStatus;
  requiresMergeDecision: boolean;
}

export type PendingInvitePhase =
  | 'preview'
  | 'session-revoked'
  | 'switching-account'
  | 'hydrating'
  | 'hydrate-failed';

export interface OpenInviteFromLinkOptions {
  /** Explicitly allows creating a guest session after prior signed-in session revocation */
  allowAnonymousCreationAfterRevocation?: boolean;
  /** Effective guestMode flag; when false, stale guestHomeEnteredRef cannot unlock guest creation */
  guestModeEnabled?: boolean;
  /** Whether global URL flag overrides are currently allowed (defaults to true) */
  allowUrlOverrides?: boolean;
}
export type TripHydrationStatus = 'ready' | 'loading' | 'failed';
export type SessionMode = 'guest' | 'signedIn' | 'noSession' | 'localOnly';
export type UpdateDisplayNameResult = 'saved' | 'deferred';
export type BootPhase = 'booting' | 'ready' | 'degraded';
export type AccountResolutionStatus = 'unresolved' | 'resolved' | 'failed';
export type AdminCheckStatus = 'pending' | 'resolved' | 'failed';

export interface DeniedDeepLinkState {
  tripId: string;
  expenseId?: string;
}

export interface CompleteAnonymousTransferOptions {
  /** When true (Invite Step 1b Discard), keeps the active invite + `#/t/<tripId>` hash alive */
  preserveActiveInvite?: boolean;
}

export interface WipeDeviceAndSignOutOptions {
  /**
   * When true (Invite Step 2 / claimed-card D6-A account switch), performs a full wipe of
   * Account A while preserving `{ tripId, inviteSecret, preview, pendingExpenseId }` in memory
   * and re-opening the invite directly on Step 1 with zero orphan anonymous session.
   */
  preserveActiveInvite?: boolean;
  /**
   * Teardown mode (`'logout'` preserves valid device UI preferences; default `'device-reset'`).
   */
  mode?: SessionTeardownMode;
}

export interface LastTeardownState {
  mode: SessionTeardownMode;
  fullyCleared: boolean;
  remainingDbNames: string[];
  error: unknown | null;
  source: 'local' | 'sibling';
}

export interface PendingInviteState {
  tripId: string;
  inviteSecret: string;
  preview: PreviewInviteResult | null;
  loading: boolean;
  error: unknown;
  /** Non-destructive refresh error after sign-in / merge consent (blocks Step 2 & isClaimedByMe until retried) */
  previewRefreshError?: unknown;
  /** Cold-invite account resolution error/timeout (blocks Step 1 until retried) */
  accountResolveError?: unknown;
  /** Non-fatal error surfaced after D6-A invite account switch */
  accountSwitchError?: unknown;
  /** True when D6-A wipe finished with blocked IndexedDB handles (`fullyCleared: false`) */
  accountSwitchPartialWipe?: boolean;
  phase?: PendingInvitePhase;
  joinedTripId?: string;
  joinedMemberId?: string;
  hydrateError?: unknown;
}

export interface SyncGlobalPaymentsResult {
  updatedCount: number;
  preservedCustomCount: number;
  skippedUnprotectedCount: number;
}

export interface SyncContextValue {
  repository: TripRepository;
  supportsAccountLinking: boolean;
  bootPhase: BootPhase;
  accountStatus: AccountResolutionStatus;
  adminCheckStatus: AdminCheckStatus;
  authTransition: boolean;
  isWipedSession: boolean;
  authRevokedNoSession: boolean;
  isNoSession: boolean;
  wipeEventCount: number;
  /** Increments only on `'device-reset'` teardowns (never on `'logout'`), gating UI preference resets. */
  fullResetEventCount: number;
  /** Increments only when a sibling tab triggers an `rm-wipe` broadcast. */
  siblingWipeEventCount: number;
  /** Most recent local or sibling teardown outcome (cleared automatically when a signed-in user authenticates). */
  lastTeardown: LastTeardownState | null;
  clearLastTeardown: () => void;
  /** Sticky flag keeping zero-PII remote feature flags active across logout teardown until reset or next auth. */
  preserveRemoteConfigOnNoSession: boolean;
  signedInTripsConfirmed: boolean;
  isTripsDegradedOrCached: boolean;
  guestHomeEntered: boolean;
  enterGuestHome: () => void;
  leaveGuestHome: () => void;
  deniedDeepLink: DeniedDeepLinkState | null;
  dismissDeniedDeepLink: () => void;
  retryBoot: () => Promise<void>;
  retryPendingInviteAccountResolution: () => Promise<void>;
  retryPendingInvitePreviewRefresh: () => Promise<boolean>;
  clearPendingInviteSwitchError: () => void;
  isOnline: boolean;
  isSyncing: boolean;
  /** Strictly read-only background refresh state — isolated from isSyncing, HeaderAsyncProgressBar, and canReloadSafelyNow(). */
  isPassiveRefreshing: boolean;
  /** True briefly (2.5s) after a passive refresh commits actual remote changes, for the calm D5-A sr-only cue. */
  passiveUpdateAnnouncementActive: boolean;
  isAsyncBusy: boolean;
  trackAsyncOp: <T>(task: () => Promise<T>, options?: { kind?: 'read' | 'write' }) => Promise<T>;
  lastSyncLabel: string;
  manualSyncFeedback: ManualSyncFeedback;
  manualSyncNow: () => Promise<void>;
  account: SyncAccountStatus;
  sessionMode: SessionMode;
  trips: JoinedTripOverview[];
  activeTripId: string | null;
  activeWorkspace: TripWorkspace | null;
  tripHydration: TripHydrationStatus;
  workspaceError: unknown;
  retryTripHydration: () => Promise<boolean>;
  isReadOnlyDemo: boolean;
  activeExpenses: Expense[];
  focusedExpenseId: string | null;
  pendingInvite: PendingInviteState | null;
  outboxMutations: OutboxMutation[];
  queuedCount: number;
  conflicts: OutboxMutation[];
  totalQueuedCount: number;
  totalConflicts: OutboxMutation[];
  conflictModalOpen: boolean;
  setConflictModalOpen: (open: boolean) => void;
  setPaymentModalOpen: (open: boolean) => void;
  focusExpense: (expenseId: string | null) => void;
  clearFocusedExpense: () => void;
  submitExpenseMutation: (input: EnqueueOutboxMutationInput) => Promise<OutboxMutation | null>;
  softDeleteExpense: (expense: Expense) => Promise<void>;
  restoreExpense: (expense: Expense) => Promise<void>;
  recordSettlementTransfer: (
    transfer: SettlementTransfer,
    descriptionOverride?: string,
  ) => Promise<Expense>;
  refreshAll: () => Promise<void>;
  refreshActiveTripActivity: () => Promise<void>;
  passiveRefreshActiveTrip: (options?: {
    includeActivity?: boolean;
    bypassLedgerCache?: boolean;
  }) => Promise<boolean>;
  passiveRefreshHomeTrips: () => Promise<boolean>;
  selectTrip: (tripId: string | null, expenseId?: string | null) => Promise<void>;
  createTrip: (input: CreateTripInput) => Promise<CreateTripResult>;
  submitTripCreation: (input: CreateTripInput) => Promise<SubmitTripCreationOutcome>;
  myTripRequests: TripCreationRequest[];
  adminPendingRequests: AdminTripCreationRequest[];
  cancelTripRequest: (requestId: string) => Promise<void>;
  reviewTripRequest: (
    requestId: string,
    decision: 'approve' | 'reject',
  ) => Promise<TripCreationRequest>;
  refreshAdminRequests: () => Promise<void>;
  sendEmailVerificationLink: () => Promise<void>;
  refreshAccountVerification: () => Promise<SyncAccountStatus>;
  acceptInvite: (
    input: Omit<JoinTripInput, 'tripId' | 'inviteSecret'>,
  ) => Promise<JoinTripResult>;
  retryInviteHydration: () => Promise<boolean>;
  openInviteFromLink: (
    rawInviteInput: string,
    options?: OpenInviteFromLinkOptions,
  ) => Promise<boolean>;
  cancelInvite: () => void;
  updateGlobalDisplayName: (newName: string) => Promise<UpdateDisplayNameResult>;
  updateProfileAndMemberName: (newName: string) => Promise<void>;
  renameTripMember: (tripId: string, memberId: string, newNickname: string) => Promise<void>;
  addTripMember: (tripId: string, nickname: string) => Promise<TripMember>;
  addTripMembersBatch: (tripId: string, nicknames: string[]) => Promise<AddTripMembersBatchResult>;
  releaseMemberClaim: (tripId: string, memberId: string) => Promise<ReleaseMemberClaimResult>;
  lockMyMemberToAccount: (
    tripId: string,
    memberId: string,
    options?: { confirmAccountTakeover?: boolean },
  ) => Promise<SyncAccountClaimResult>;
  renameTrip: (tripId: string, newName: string) => Promise<TripSummary>;
  setMemberAdmin: (tripId: string, memberId: string, makeAdmin: boolean) => Promise<TripSummary>;
  saveSubgroup: (tripId: string, input: SaveSubgroupInput) => Promise<TripSubgroup>;
  deleteSubgroup: (tripId: string, subgroupId: string) => Promise<void>;
  savedPaymentTemplate: SavedPaymentTemplate;
  saveSavedPaymentTemplate: (input: SavedPaymentTemplate) => Promise<SavedPaymentTemplate>;
  applySavedPaymentsToActiveTrips: (templateOverride?: SavedPaymentTemplate) => Promise<number>;
  syncGlobalPaymentsToActiveTrips: (
    nextTemplate: SavedPaymentTemplate,
    previousTemplate: SavedPaymentTemplate,
  ) => Promise<SyncGlobalPaymentsResult>;
  savePaymentProfile: (
    tripId: string,
    memberId: string,
    input: SavedPaymentTemplate,
    options?: SavePaymentProfileOptions,
  ) => Promise<PaymentProfile | null>;
  deletePaymentProfile: (tripId: string, memberId: string) => Promise<void>;
  notificationPrefs: NotificationPreferences;
  pushEnabled: boolean;
  inboxItems: ResolvedInboxItem[];
  unreadInboxCount: number;
  markInboxItemRead: (id: string) => Promise<void>;
  markAllInboxRead: () => Promise<void>;
  clearInboxHistory: () => Promise<void>;
  saveNotificationPreferences: (
    prefs: NotificationPreferences,
  ) => Promise<NotificationPreferences>;
  enablePushNotifications: () => Promise<RegisterPushTokenResult>;
  disablePushNotifications: () => Promise<void>;
  syncUserLocale: (locale: Locale) => Promise<void>;
  setOrVerifyMemberPin: (
    input: SetOrVerifyMemberPinInput,
  ) => Promise<SetOrVerifyMemberPinResult>;
  rotateInviteSecret: (tripId: string) => Promise<RotateInviteSecretResult>;
  mergeMembers: (
    tripId: string,
    sourceMemberId: string,
    targetMemberId: string,
  ) => Promise<MergeMembersResult>;
  setTripSettled: (tripId: string, isSettled: boolean) => Promise<void>;
  linkEmailAccount: (
    email: string,
    password: string,
    options?: LinkEmailAccountOptions,
  ) => Promise<SyncAccountStatus>;
  signInEmailAccount: (email: string, password: string) => Promise<SignInEmailOutcome>;
  pendingAnonymousTransfer: PendingAnonymousTransferState | null;
  completeAnonymousTransfer: (
    decision: 'merge' | 'discard',
    options?: CompleteAnonymousTransferOptions,
  ) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  syncNow: () => Promise<void>;
  resolveConflict: (
    opId: string,
    choice: ConflictResolutionChoice,
    mergedExpense?: Expense,
  ) => Promise<void>;
  isWiping: boolean;
  authSubEpoch: number;
  getSessionGuard: () => FeatureFlagsSessionGuard;
  canReloadSafelyNow: () => boolean;
  wipeDeviceAndSignOut: (
    options?: WipeDeviceAndSignOutOptions,
  ) => Promise<WipeAllLocalDataResult>;
}

export interface LocalSyncTestBridge {
  getActiveMemberId: () => string | null;
  seedServerExpenseForSync: (expense: Expense) => Promise<void>;
  enqueueOutboxMutation: (input: EnqueueOutboxMutationInput) => Promise<OutboxMutation | null>;
  simulateEmailVerificationClick?: () => Promise<void>;
  seedSimulatedCloudAccount?: (input: {
    uid: string;
    email: string;
    password: string;
    emailVerified?: boolean;
    displayName?: string;
  }) => void;
  pushInboxPointerForTest?: (input: UpsertInboxPointerInput) => Promise<void>;
  syncNow: () => Promise<void>;
  refreshAll: () => Promise<void>;
}

declare global {
  interface Window {
    __RM_LOCAL_SYNC_BRIDGE__?: LocalSyncTestBridge;
  }
}

const SyncContext = createContext<SyncContextValue | null>(null);

function formatCurrentTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function readInitialLastSync(): string {
  try {
    return window.localStorage.getItem(LAST_SYNC_STORAGE_KEY) || '—';
  } catch {
    return '—';
  }
}

function createDefaultTripRepository(): TripRepository {
  if (isFirebaseConfigured()) {
    return createFirebaseRepository();
  }
  return createLocalRepository();
}

function hasAnySavedPaymentField(tpl: SavedPaymentTemplate | undefined): boolean {
  if (!tpl) return false;
  return Boolean(
    tpl.iban?.trim() ||
      tpl.holderName?.trim() ||
      tpl.bic?.trim() ||
      tpl.revtag?.trim() ||
      tpl.twintPhone?.trim(),
  );
}

function areSavedPaymentTemplatesEqual(
  a: SavedPaymentTemplate | undefined,
  b: SavedPaymentTemplate | undefined,
): boolean {
  return (
    (a?.iban ?? '') === (b?.iban ?? '') &&
    (a?.holderName ?? '') === (b?.holderName ?? '') &&
    (a?.bic ?? '') === (b?.bic ?? '') &&
    (a?.revtag ?? '') === (b?.revtag ?? '') &&
    (a?.twintPhone ?? '') === (b?.twintPhone ?? '')
  );
}

interface StoredPendingGuestTripsMarker {
  targetUid: string;
  prevUid?: string;
  capturedAtMs: number;
  guestTrips: AnonymousGuestTripPreview[];
}

const SAFE_MARKER_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

function sanitizeGuestTripsPreviewList(raw: unknown): AnonymousGuestTripPreview[] {
  if (!Array.isArray(raw)) return [];
  const out: AnonymousGuestTripPreview[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<AnonymousGuestTripPreview>;
    if (
      typeof rec.tripId !== 'string' ||
      !SAFE_MARKER_ID_REGEX.test(rec.tripId) ||
      isForbiddenObjectKey(rec.tripId)
    ) {
      continue;
    }
    const tripName =
      typeof rec.tripName === 'string' && rec.tripName.trim()
        ? rec.tripName.trim().slice(0, 80)
        : rec.tripId;
    const myNickname =
      typeof rec.myNickname === 'string' && rec.myNickname.trim()
        ? rec.myNickname.trim().slice(0, 40)
        : undefined;
    out.push({
      tripId: rec.tripId,
      tripName,
      ...(myNickname ? { myNickname } : {}),
    });
    if (out.length >= 25) break;
  }
  return out;
}

function readPendingGuestTripsMarker(targetUid: string): StoredPendingGuestTripsMarker | null {
  if (!targetUid) return null;
  try {
    const raw = globalThis.sessionStorage?.getItem(PENDING_GUEST_TRIPS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPendingGuestTripsMarker> | null;
    if (!parsed || typeof parsed !== 'object' || parsed.targetUid !== targetUid) {
      return null;
    }
    const guestTrips = sanitizeGuestTripsPreviewList(parsed.guestTrips);
    if (guestTrips.length === 0) {
      return null;
    }
    const prevUid =
      typeof parsed.prevUid === 'string' && SAFE_MARKER_ID_REGEX.test(parsed.prevUid)
        ? parsed.prevUid
        : undefined;
    const capturedAtMs =
      typeof parsed.capturedAtMs === 'number' && Number.isFinite(parsed.capturedAtMs)
        ? parsed.capturedAtMs
        : 0;
    return {
      targetUid,
      ...(prevUid ? { prevUid } : {}),
      capturedAtMs,
      guestTrips,
    };
  } catch {
    return null;
  }
}

function writePendingGuestTripsMarker(marker: StoredPendingGuestTripsMarker): void {
  try {
    // Strictly Zero-Secret: stores only trip IDs/names/timestamps — NEVER `prevIdToken`!
    globalThis.sessionStorage?.setItem(
      PENDING_GUEST_TRIPS_STORAGE_KEY,
      JSON.stringify({
        targetUid: marker.targetUid,
        ...(marker.prevUid ? { prevUid: marker.prevUid } : {}),
        capturedAtMs: marker.capturedAtMs,
        guestTrips: marker.guestTrips,
      }),
    );
  } catch {
    // Ignore sessionStorage errors in restricted contexts
  }
}

function clearPendingGuestTripsMarker(): void {
  try {
    globalThis.sessionStorage?.removeItem(PENDING_GUEST_TRIPS_STORAGE_KEY);
  } catch {
    // Ignore sessionStorage errors in restricted contexts
  }
}

function readPendingSyncAccountClaimUid(): string | null {
  try {
    const val = globalThis.localStorage?.getItem(PENDING_SYNC_ACCOUNT_CLAIM_STORAGE_KEY);
    return typeof val === 'string' && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function clearPendingSyncAccountClaimMarker(): void {
  try {
    globalThis.localStorage?.removeItem(PENDING_SYNC_ACCOUNT_CLAIM_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Determines whether an active joined trip can receive Global Wallet payment profile syncs
 * without hitting Firestore `paymentProfiles` authorization denials on open or temp-PIN slots.
 */
export function isTripEligibleForGlobalPaymentSync(
  tr: Pick<JoinedTripOverview, 'trip' | 'myMemberId' | 'members'>,
  currentUid: string,
  isCloudMode: boolean,
): boolean {
  if (tr.trip.isSettled || !tr.myMemberId) return false;
  if (!isCloudMode) return true;
  if (!currentUid) return false;
  const myMember = tr.members.find((m) => m.id === tr.myMemberId && !m.isArchived);
  if (!myMember) return false;
  return isMemberProtected(myMember.protectionMode) && isEffectiveMemberOwner(myMember, currentUid);
}

function collectPendingSyncAccountClaimPairs(
  uid: string,
  trips: readonly JoinedTripOverview[],
): { pairs: SyncAccountClaimPair[]; hasMore: boolean } {
  const pairs: SyncAccountClaimPair[] = [];
  let hasMore = false;
  for (const item of trips) {
    const myMember = item.members.find(
      (m) => !m.isArchived && m.claimedByUids.includes(uid) && m.accountOwnerUid === null,
    );
    if (myMember) {
      if (pairs.length >= 25) {
        hasMore = true;
        break;
      }
      pairs.push({ tripId: item.trip.id, memberId: myMember.id });
    }
  }
  return { pairs, hasMore };
}

function broadcastPendingGuestTripsEvent(
  payload:
    | ({ type: 'pending' } & StoredPendingGuestTripsMarker)
    | { type: 'resolved'; targetUid?: string },
): void {
  if (typeof globalThis === 'undefined' || typeof globalThis.BroadcastChannel !== 'function') {
    return;
  }
  try {
    const channel = new globalThis.BroadcastChannel(PENDING_GUEST_TRIPS_CHANNEL_NAME);
    channel.postMessage({ ...payload, senderTabId: LOCAL_TAB_ID });
    channel.close();
  } catch {
    // Ignore BroadcastChannel errors in restricted contexts
  }
}

function readInboxSeenCursorMap(): Record<string, string> {
  try {
    const raw = globalThis.localStorage?.getItem(INBOX_SEEN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!isForbiddenObjectKey(k) && typeof v === 'string' && v.length >= 10 && v.length <= 40) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeInboxSeenCursorMap(map: Record<string, string>): void {
  try {
    const entries = Object.entries(map).filter(([k]) => !isForbiddenObjectKey(k));
    if (entries.length > MAX_INBOX_SEEN_CURSORS) {
      entries.sort((a, b) => b[1].localeCompare(a[1]));
      entries.length = MAX_INBOX_SEEN_CURSORS;
    }
    const bounded: Record<string, string> = {};
    for (const [k, v] of entries) {
      bounded[k] = v;
    }
    globalThis.localStorage?.setItem(INBOX_SEEN_STORAGE_KEY, JSON.stringify(bounded));
  } catch {
    // Ignore Web Storage errors in restricted contexts
  }
}

function isAnyMemberInvolvedInExpense(
  memberIds: ReadonlySet<string>,
  exp: Expense | null | undefined,
): boolean {
  if (!exp || memberIds.size === 0) return false;
  if (memberIds.has(exp.payerMemberId)) {
    return true;
  }
  const splits = exp.splitsBaseMinorUnits ?? {};
  for (const [k, v] of Object.entries(splits)) {
    if (!isForbiddenObjectKey(k) && memberIds.has(k) && typeof v === 'number' && v > 0) {
      return true;
    }
  }
  if (exp.splitMode === 'equal') {
    const inputs = exp.splitInputs ?? {};
    const inputKeys = Object.keys(inputs).filter((k) => !isForbiddenObjectKey(k));
    if (inputKeys.length > 0) {
      for (const mId of memberIds) {
        if ((inputs[mId] ?? 0) > 0) {
          return true;
        }
      }
      return false;
    }
    for (const mId of memberIds) {
      if (Object.prototype.hasOwnProperty.call(splits, mId)) {
        return true;
      }
    }
  }
  return false;
}

const INBOX_ELIGIBLE_ACTIVITY_ACTIONS = new Set<InboxActivityAction>([
  'expense_created',
  'expense_updated',
  'expense_deleted',
  'expense_restored',
  'settlement_recorded',
]);

function matchesNotificationCategoryPrefs(
  action: InboxActivityAction,
  isSettlement: boolean,
  involved: boolean,
  prefs: NotificationPreferences,
): boolean {
  if (prefs.allTripActivity) {
    return true;
  }
  if (!involved) {
    return false;
  }
  if (isSettlement || action === 'settlement_recorded') {
    return prefs.settledWithMe;
  }
  if (action === 'expense_created') {
    return prefs.addedInvolvingMe;
  }
  return prefs.editedInvolvingMe;
}

function mergeCommittedExpenses(
  existingExpenses: readonly Expense[],
  committed: readonly Expense[],
): Expense[] {
  const byId = new Map<string, Expense>();
  for (const exp of existingExpenses) {
    byId.set(exp.id, exp);
  }
  for (const exp of committed) {
    const existing = byId.get(exp.id);
    if (!existing || exp.revision >= existing.revision) {
      byId.set(exp.id, exp);
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const dateDiff = (b.expenseDate || '').localeCompare(a.expenseDate || '');
    if (dateDiff !== 0) return dateDiff;
    return (b.createdAtIso || '').localeCompare(a.createdAtIso || '');
  });
}

function applyCommittedExpensesToWorkspace(
  ws: TripWorkspace,
  committed: readonly Expense[],
): TripWorkspace {
  if (committed.length === 0) {
    return ws;
  }
  // Never advance `ws.trip.updatedAtIso` locally: probeTripVersion compares it against the
  // server's trip version, so bumping it locally without a full server read would hide unseen
  // expenses added by other members.
  return {
    ...ws,
    expenses: mergeCommittedExpenses(ws.expenses, committed),
  };
}

function applyCommittedExpensesToOverview(
  overview: JoinedTripOverview,
  committed: readonly Expense[],
): JoinedTripOverview {
  if (committed.length === 0) {
    return overview;
  }
  return {
    ...overview,
    expenses: mergeCommittedExpenses(overview.expenses, committed),
  };
}

function buildOverviewFromWorkspace(ws: TripWorkspace): JoinedTripOverview {
  return {
    trip: ws.trip,
    members: ws.members,
    allMembers: ws.allMembers,
    expenses: ws.expenses,
    myMemberId: ws.myMemberId,
    isAdmin: ws.isAdmin,
  };
}

function spliceTripOverviewList(
  existing: readonly JoinedTripOverview[],
  updated: JoinedTripOverview,
): JoinedTripOverview[] {
  let found = false;
  const next = existing.map((item) => {
    if (item.trip.id === updated.trip.id) {
      found = true;
      return updated;
    }
    return item;
  });
  if (!found) {
    next.push(updated);
  }
  return next.sort((a, b) => (b.trip.updatedAtIso || '').localeCompare(a.trip.updatedAtIso || ''));
}

function preserveActivityIfSkipped(
  nextWs: TripWorkspace,
  prevWs: TripWorkspace | null,
): TripWorkspace {
  if (nextWs.activityLoaded !== false) {
    return nextWs;
  }
  if (prevWs && prevWs.trip.id === nextWs.trip.id && prevWs.activity.length > 0) {
    return {
      ...nextWs,
      activity: prevWs.activity,
      activityLoaded: false,
    };
  }
  return nextWs;
}

function hasWorkspaceMeaningfulChange(
  prev: TripWorkspace | null,
  next: TripWorkspace,
): boolean {
  if (!prev || prev.trip.id !== next.trip.id) {
    return true;
  }
  if (
    prev.trip.updatedAtIso !== next.trip.updatedAtIso ||
    prev.trip.name !== next.trip.name ||
    prev.trip.isSettled !== next.trip.isSettled ||
    prev.myMemberId !== next.myMemberId ||
    prev.isAdmin !== next.isAdmin ||
    prev.expenses.length !== next.expenses.length ||
    prev.members.length !== next.members.length ||
    prev.subgroups.length !== next.subgroups.length
  ) {
    return true;
  }
  const prevExpMap = new Map<string, Expense>();
  for (const e of prev.expenses) {
    prevExpMap.set(e.id, e);
  }
  for (const e of next.expenses) {
    const pe = prevExpMap.get(e.id);
    if (
      !pe ||
      pe.revision !== e.revision ||
      pe.updatedAtIso !== e.updatedAtIso ||
      pe.isDeleted !== e.isDeleted
    ) {
      return true;
    }
  }
  const prevMemberMap = new Map<string, TripMember>();
  for (const m of prev.allMembers ?? prev.members) {
    prevMemberMap.set(m.id, m);
  }
  const nextAllMembers = next.allMembers ?? next.members;
  if (prevMemberMap.size !== nextAllMembers.length) {
    return true;
  }
  for (const m of nextAllMembers) {
    const pm = prevMemberMap.get(m.id);
    if (
      !pm ||
      pm.nickname !== m.nickname ||
      pm.isLocked !== m.isLocked ||
      pm.protectionMode !== m.protectionMode ||
      pm.accountOwnerUid !== m.accountOwnerUid ||
      Boolean(pm.isArchived) !== Boolean(m.isArchived) ||
      pm.claimedByUids.length !== m.claimedByUids.length ||
      pm.claimedByUids.some((uidVal, idx) => uidVal !== m.claimedByUids[idx])
    ) {
      return true;
    }
  }
  const prevProfileKeys = Object.keys(prev.paymentProfiles);
  const nextProfileKeys = Object.keys(next.paymentProfiles);
  if (prevProfileKeys.length !== nextProfileKeys.length) {
    return true;
  }
  for (const key of nextProfileKeys) {
    const pp = prev.paymentProfiles[key];
    const np = next.paymentProfiles[key];
    if (
      !pp ||
      !np ||
      pp.updatedAtIso !== np.updatedAtIso ||
      Boolean(pp.configuredByOwner) !== Boolean(np.configuredByOwner)
    ) {
      return true;
    }
  }
  return false;
}

function hasJoinedTripsMeaningfulChange(
  prev: readonly JoinedTripOverview[],
  next: readonly JoinedTripOverview[],
): boolean {
  if (prev.length !== next.length) {
    return true;
  }
  const prevMap = new Map<string, JoinedTripOverview>();
  for (const item of prev) {
    prevMap.set(item.trip.id, item);
  }
  for (const item of next) {
    const p = prevMap.get(item.trip.id);
    if (
      !p ||
      p.trip.updatedAtIso !== item.trip.updatedAtIso ||
      p.trip.name !== item.trip.name ||
      p.trip.isSettled !== item.trip.isSettled ||
      p.expenses.length !== item.expenses.length ||
      p.members.length !== item.members.length ||
      p.myMemberId !== item.myMemberId ||
      p.isAdmin !== item.isAdmin
    ) {
      return true;
    }
  }
  return false;
}

function synthesizeInboxCandidatesFromTrips(params: {
  uid: string;
  trips: readonly JoinedTripOverview[];
  workspace: TripWorkspace | null;
  prefs: NotificationPreferences;
}): UpsertInboxPointerInput[] {
  const { uid, trips, workspace, prefs } = params;
  if (!uid) return [];

  const mutedSet = new Set(prefs.mutedTripIds);
  const seenMap = readInboxSeenCursorMap();
  let seenChanged = false;
  const candidates: UpsertInboxPointerInput[] = [];

  for (const overview of trips) {
    const tripId = overview.trip.id;
    if (isDemoTripId(tripId) || mutedSet.has(tripId)) {
      continue;
    }

    const cursorKey = `${uid}::${tripId}`;
    const prevCursor = seenMap[cursorKey];

    const myClaimedMemberIds = new Set<string>();
    if (overview.myMemberId) {
      myClaimedMemberIds.add(overview.myMemberId);
    }
    for (const m of overview.allMembers ?? overview.members) {
      if (m.claimedByUids.includes(uid)) {
        myClaimedMemberIds.add(m.id);
      }
    }

    let maxIso = overview.trip.updatedAtIso || overview.trip.createdAtIso || '';
    for (const exp of overview.expenses) {
      const expIso = exp.updatedAtIso || exp.createdAtIso || '';
      if (expIso > maxIso) {
        maxIso = expIso;
      }
    }
    const matchingWorkspace = workspace && workspace.trip.id === tripId ? workspace : null;
    if (matchingWorkspace) {
      for (const act of matchingWorkspace.activity) {
        if (act.createdAtIso > maxIso) {
          maxIso = act.createdAtIso;
        }
      }
    }

    if (prevCursor === undefined) {
      seenMap[cursorKey] = maxIso || new Date().toISOString();
      seenChanged = true;
      continue;
    }

    const synthesizedExpenseIds = new Set<string>();

    if (matchingWorkspace) {
      for (const act of matchingWorkspace.activity) {
        if (!act.createdAtIso || act.createdAtIso <= prevCursor) continue;
        if (!INBOX_ELIGIBLE_ACTIVITY_ACTIONS.has(act.action as InboxActivityAction)) continue;
        const action = act.action as InboxActivityAction;
        if (!act.targetExpenseId) continue;
        if (act.actorUid === '__merge__' || act.actorUid === uid) continue;
        if (act.actorMemberId && myClaimedMemberIds.has(act.actorMemberId)) continue;

        const exp =
          matchingWorkspace.expenses.find((e) => e.id === act.targetExpenseId) ??
          act.afterSnapshot ??
          act.beforeSnapshot;
        if (!exp) continue;
        if (isSoloExpense(exp)) continue;
        if (act.beforeSnapshot && !act.afterSnapshot && isSoloExpense(act.beforeSnapshot)) {
          continue;
        }

        const involved =
          isAnyMemberInvolvedInExpense(myClaimedMemberIds, exp) ||
          isAnyMemberInvolvedInExpense(myClaimedMemberIds, act.beforeSnapshot);
        const isSettlement = exp.type === 'settlement' || action === 'settlement_recorded';
        if (!matchesNotificationCategoryPrefs(action, isSettlement, involved, prefs)) {
          continue;
        }

        synthesizedExpenseIds.add(act.targetExpenseId);
        candidates.push({
          kind: 'expense',
          tripId,
          expenseId: act.targetExpenseId,
          actionHint: action,
          deepLink: `#/t/${tripId}/e/${act.targetExpenseId}`,
          receivedAtIso: act.createdAtIso,
          seenRevision: Math.max(1, act.afterRevision ?? exp.revision ?? 1),
          scope: uid,
        });
      }
    }

    for (const exp of overview.expenses) {
      const expIso = exp.updatedAtIso || exp.createdAtIso || '';
      if (!expIso || expIso <= prevCursor || synthesizedExpenseIds.has(exp.id)) {
        continue;
      }
      const actorUid = exp.updatedByUid || exp.createdByUid;
      const actorMemberId = exp.updatedByMemberId || exp.createdByMemberId;
      if (actorUid === '__merge__' || actorUid === uid) continue;
      if (actorMemberId && myClaimedMemberIds.has(actorMemberId)) continue;
      if (isSoloExpense(exp)) continue;

      const involved = isAnyMemberInvolvedInExpense(myClaimedMemberIds, exp);
      const isSettlement = exp.type === 'settlement';
      const actionHint: InboxActivityAction = exp.isDeleted
        ? 'expense_deleted'
        : isSettlement
          ? 'settlement_recorded'
          : exp.revision > 1
            ? 'expense_updated'
            : 'expense_created';
      if (!matchesNotificationCategoryPrefs(actionHint, isSettlement, involved, prefs)) {
        continue;
      }

      candidates.push({
        kind: 'expense',
        tripId,
        expenseId: exp.id,
        actionHint,
        deepLink: `#/t/${tripId}/e/${exp.id}`,
        receivedAtIso: expIso,
        seenRevision: Math.max(1, exp.revision || 1),
        scope: uid,
      });
    }

    if (maxIso > prevCursor) {
      seenMap[cursorKey] = maxIso;
      seenChanged = true;
    }
  }

  if (seenChanged) {
    writeInboxSeenCursorMap(seenMap);
  }

  return candidates;
}

export function SyncProvider({
  children,
  repository: injectedRepository,
}: {
  children: ReactNode;
  repository?: TripRepository;
}) {
  const { locale } = useI18n();
  const localeRef = useRef<Locale>(locale);
  localeRef.current = locale;

  const [repository] = useState<TripRepository>(
    () => injectedRepository ?? createDefaultTripRepository(),
  );
  const supportsAccountLinking =
    repository.mode === 'firebase' || Boolean(repository.isApprovalGateActive);

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isAsyncBusy, setIsAsyncBusy] = useState<boolean>(false);
  const [lastSyncLabel, setLastSyncLabel] = useState<string>(() => readInitialLastSync());
  const [manualSyncFeedback, setManualSyncFeedback] = useState<ManualSyncFeedback>(null);

  const [account, setAccount] = useState<SyncAccountStatus>(() => ({
    uid: repository.getCurrentUid(),
    isAnonymous: true,
    linkedProvider: null,
    displayName: '',
    email: null,
    emailVerified: false,
    ...(repository.mode === 'local' && !repository.isApprovalGateActive
      ? { isPlatformAdmin: true }
      : {}),
  }));
  const [pendingAnonymousTransfer, setPendingAnonymousTransfer] =
    useState<PendingAnonymousTransferState | null>(null);

  const [rawTrips, setRawTrips] = useState<JoinedTripOverview[]>([]);
  const [myTripRequests, setMyTripRequests] = useState<TripCreationRequest[]>([]);
  const myTripRequestsRef = useRef<TripCreationRequest[]>([]);
  const [adminPendingRequests, setAdminPendingRequests] = useState<AdminTripCreationRequest[]>([]);
  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [activeWorkspace, setActiveWorkspace] = useState<TripWorkspace | null>(null);
  const [workspaceError, setWorkspaceError] = useState<unknown>(null);
  const [focusedExpenseId, setFocusedExpenseId] = useState<string | null>(null);
  const [pendingInvite, setPendingInvite] = useState<PendingInviteState | null>(null);
  const [outboxByTrip, setOutboxByTrip] = useState<Record<string, OutboxMutation[]>>({});
  const [conflictModalOpen, setConflictModalOpen] = useState<boolean>(false);
  const conflictModalOpenRef = useRef<boolean>(conflictModalOpen);
  conflictModalOpenRef.current = conflictModalOpen;
  const [paymentModalOpen, setPaymentModalOpen] = useState<boolean>(false);
  const paymentModalOpenRef = useRef<boolean>(paymentModalOpen);
  paymentModalOpenRef.current = paymentModalOpen;
  const foregroundCoordinatorRef = useRef<ForegroundRefreshCoordinator | null>(null);
  const [savedPaymentTemplate, setSavedPaymentTemplate] = useState<SavedPaymentTemplate>({});
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPreferences>(() => ({
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    mutedTripIds: [],
  }));
  const [pushEnabled, setPushEnabled] = useState<boolean>(false);
  const [storedInboxPointers, setStoredInboxPointers] = useState<StoredInboxPointer[]>([]);
  const notificationPrefsRef = useRef<NotificationPreferences>(notificationPrefs);
  notificationPrefsRef.current = notificationPrefs;
  const prefsSaveSeqRef = useRef<number>(0);
  const prefsSaveQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  const [bootPhase, setBootPhase] = useState<BootPhase>(() =>
    supportsAccountLinking ? 'booting' : 'ready',
  );
  const bootPhaseRef = useRef<BootPhase>(bootPhase);
  bootPhaseRef.current = bootPhase;
  const [bootTimerEpoch, setBootTimerEpoch] = useState<number>(0);

  const [accountStatus, setAccountStatus] = useState<AccountResolutionStatus>(() =>
    supportsAccountLinking ? 'unresolved' : 'resolved',
  );
  const accountStatusRef = useRef<AccountResolutionStatus>(accountStatus);
  accountStatusRef.current = accountStatus;

  const [adminCheckStatus, setAdminCheckStatus] = useState<AdminCheckStatus>(() =>
    repository.mode === 'local' && !repository.isApprovalGateActive ? 'resolved' : 'pending',
  );
  const adminCheckUidRef = useRef<string>(repository.getCurrentUid());

  const [tripsReadState, setTripsReadState] = useState<{
    uid: string;
    source: TripsReadSource;
  }>(() => ({
    uid: supportsAccountLinking ? '' : repository.getCurrentUid(),
    source: supportsAccountLinking ? 'error' : 'server',
  }));
  const tripsReadRef = useRef<{ uid: string; source: TripsReadSource }>(tripsReadState);
  tripsReadRef.current = tripsReadState;

  const [authTransition, setAuthTransition] = useState<boolean>(false);
  const authTransitionInFlightRef = useRef<boolean>(false);
  const [guestHomeEntered, setGuestHomeEntered] = useState<boolean>(() =>
    readGuestHomeEnteredSession(),
  );
  const guestHomeEnteredRef = useRef<boolean>(guestHomeEntered);
  guestHomeEnteredRef.current = guestHomeEntered;
  const [deniedDeepLink, setDeniedDeepLink] = useState<DeniedDeepLinkState | null>(null);
  const deniedDeepLinkRef = useRef<DeniedDeepLinkState | null>(deniedDeepLink);
  deniedDeepLinkRef.current = deniedDeepLink;

  const accountRef = useRef<SyncAccountStatus>(account);
  accountRef.current = account;
  const rawTripsRef = useRef<JoinedTripOverview[]>(rawTrips);
  rawTripsRef.current = rawTrips;
  const pendingAnonymousTransferRef = useRef<PendingAnonymousTransferState | null>(
    pendingAnonymousTransfer,
  );
  const activeTripIdRef = useRef<string | null>(null);
  activeTripIdRef.current = activeTripId;
  const activeWorkspaceRef = useRef<TripWorkspace | null>(null);
  activeWorkspaceRef.current = activeWorkspace;
  const pendingInviteRef = useRef<PendingInviteState | null>(null);
  pendingInviteRef.current = pendingInvite;
  const inviteJoinInFlightRef = useRef<boolean>(false);
  const refreshPendingInvitePreviewRef = useRef<() => Promise<boolean>>(async () => false);
  const isOnlineRef = useRef<boolean>(isOnline);
  isOnlineRef.current = isOnline;
  const isSyncingRef = useRef<boolean>(false);
  const passiveRefreshCountRef = useRef<number>(0);
  const [isPassiveRefreshing, setIsPassiveRefreshing] = useState<boolean>(false);
  const [passiveUpdateAnnouncementActive, setPassiveUpdateAnnouncementActive] =
    useState<boolean>(false);
  const passiveCueTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncNowRef = useRef<((opts?: { bypassLedgerCache?: boolean }) => Promise<void>) | null>(
    null,
  );
  const isMountedRef = useRef<boolean>(true);
  const refreshSeqRef = useRef<number>(0);
  const workspaceGenRef = useRef<number>(0);
  const lastCommittedWorkspaceGenRef = useRef<number>(0);
  const tripsGenRef = useRef<number>(0);
  const lastCommittedTripsGenRef = useRef<number>(0);
  const outboxReadSeqByTripRef = useRef<Map<string, number>>(new Map());
  const routeSeqRef = useRef<number>(0);
  const hydrateAttemptSeqRef = useRef<number>(0);
  const previewRefreshSeqRef = useRef<number>(0);
  const wipeSeqRef = useRef<number>(0);
  const authEpochRef = useRef<number>(0);
  const [authSubEpoch, setAuthSubEpoch] = useState<number>(0);
  const authSubEpochRef = useRef<number>(0);
  authSubEpochRef.current = authSubEpoch;
  const hadPriorSessionRef = useRef<boolean>(
    Boolean(
      repository.getCurrentUid() ||
        (typeof repository.hasPersistedSignedInSession === 'function' &&
          repository.hasPersistedSignedInSession()),
    ),
  );
  const wipedSessionRef = useRef<boolean>(false);
  const [isWipedSession, setIsWipedSession] = useState<boolean>(false);
  const isWipingRef = useRef<boolean>(false);
  const [isWiping, setIsWiping] = useState<boolean>(false);
  const authRevokedNoSessionRef = useRef<boolean>(false);
  const [authRevokedNoSession, setAuthRevokedNoSession] = useState<boolean>(false);
  const [wipeEventCount, setWipeEventCount] = useState<number>(0);
  const [fullResetEventCount, setFullResetEventCount] = useState<number>(0);
  const [siblingWipeEventCount, setSiblingWipeEventCount] = useState<number>(0);
  const [lastTeardown, setLastTeardown] = useState<LastTeardownState | null>(null);
  const clearLastTeardown = useCallback(() => {
    setLastTeardown(null);
  }, []);
  const preserveRemoteConfigOnNoSessionRef = useRef<boolean>(false);
  const [preserveRemoteConfigOnNoSession, setPreserveRemoteConfigOnNoSession] =
    useState<boolean>(false);
  const updatePreserveRemoteConfigOnNoSession = useCallback((next: boolean) => {
    preserveRemoteConfigOnNoSessionRef.current = next;
    if (isMountedRef.current) {
      setPreserveRemoteConfigOnNoSession((prev) => (prev === next ? prev : next));
    }
  }, []);
  const inFlightRefreshRef = useRef<Promise<RefreshStateOutcome> | null>(null);
  const inFlightWipePromiseRef = useRef<Promise<WipeAllLocalDataResult> | null>(null);
  const syncAccountClaimInFlightRef = useRef(false);
  const syncAccountClaimAttemptedAuthEpochRef = useRef(-1);
  const inFlightRetryBootRef = useRef<Promise<void> | null>(null);
  const activityLoadInFlightRef = useRef<{ tripId: string; promise: Promise<void> } | null>(null);

  const updateWipedSession = useCallback((next: boolean) => {
    wipedSessionRef.current = next;
    if (isMountedRef.current) {
      setIsWipedSession((prev) => (prev === next ? prev : next));
    }
  }, []);

  const clearLastSyncTimestamp = useCallback(() => {
    if (isMountedRef.current) {
      setLastSyncLabel('—');
    }
    try {
      window.localStorage.removeItem(LAST_SYNC_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const updateAuthRevokedNoSession = useCallback(
    (next: boolean) => {
      authRevokedNoSessionRef.current = next;
      if (isMountedRef.current) {
        setAuthRevokedNoSession((prev) => (prev === next ? prev : next));
      }
      if (next) {
        updatePreserveRemoteConfigOnNoSession(false);
        clearLastSyncTimestamp();
      }
    },
    [clearLastSyncTimestamp, updatePreserveRemoteConfigOnNoSession],
  );

  const markAccountStatusResolved = useCallback(() => {
    accountStatusRef.current = 'resolved';
    if (isMountedRef.current) {
      setAccountStatus('resolved');
      setPendingInvite((cur) =>
        cur && cur.accountResolveError ? { ...cur, accountResolveError: null } : cur,
      );
    }
  }, []);

  const setAuthTransitionActive = useCallback((next: boolean) => {
    authTransitionInFlightRef.current = next;
    if (isMountedRef.current) {
      setAuthTransition((prev) => (prev === next ? prev : next));
    }
  }, []);

  const enterGuestHome = useCallback(() => {
    writeGuestHomeEnteredSession(true);
    guestHomeEnteredRef.current = true;
    if (isMountedRef.current) {
      setGuestHomeEntered(true);
    }
  }, []);

  const leaveGuestHome = useCallback(() => {
    writeGuestHomeEnteredSession(false);
    guestHomeEnteredRef.current = false;
    if (isMountedRef.current) {
      setGuestHomeEntered(false);
    }
  }, []);

  const dismissDeniedDeepLink = useCallback(() => {
    deniedDeepLinkRef.current = null;
    if (isMountedRef.current) {
      setDeniedDeepLink(null);
    }
  }, []);

  const isWipedNoSession = useCallback(
    (): boolean =>
      repository.mode === 'firebase' &&
      wipedSessionRef.current &&
      !repository.getCurrentUid(),
    [repository],
  );

  const isNoSessionNow = useCallback(
    (): boolean =>
      isWipingRef.current ||
      isWipedNoSession() ||
      (repository.mode === 'firebase' && authRevokedNoSessionRef.current),
    [isWipedNoSession, repository],
  );

  const getSessionGuard = useCallback(
    (): FeatureFlagsSessionGuard => ({
      isNoSessionNow,
      shouldPreserveRemoteConfig: () => preserveRemoteConfigOnNoSessionRef.current,
      wipeSeq: wipeSeqRef.current,
      authEpoch: authEpochRef.current,
      authSubEpoch: authSubEpochRef.current,
    }),
    [isNoSessionNow],
  );

  const readJoinedTripsWithMeta = useCallback(
    async (options?: { bypassLedgerCache?: boolean }): Promise<JoinedTripsReadResult> => {
      if (typeof repository.listJoinedTripsWithMeta === 'function') {
        return repository.listJoinedTripsWithMeta(options);
      }
      const trips = await repository.listJoinedTrips(options);
      return { trips, source: 'server' };
    },
    [repository],
  );
  const adminReqSeqRef = useRef<number>(0);
  const mutationChainRef = useRef<Promise<void>>(Promise.resolve());
  const lastManualSyncMsRef = useRef<number>(0);
  const manualSyncFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const asyncOpCountRef = useRef<number>(0);
  const activeWriteTokensRef = useRef<Set<{ startedAtMs: number }>>(new Set());
  const busyVisibleRef = useRef<boolean>(false);
  const busyShownAtMsRef = useRef<number>(0);
  const busyShowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busyHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hasFreshActiveWrite = useCallback((): boolean => {
    const now = Date.now();
    for (const token of activeWriteTokensRef.current) {
      if (now - token.startedAtMs < POST_SAVE_DRAIN_TIMEOUT_MS) {
        return true;
      }
    }
    return false;
  }, []);

  const trackAsyncOp = useCallback(
    <T,>(task: () => Promise<T>, options?: { kind?: 'read' | 'write' }): Promise<T> => {
      const isWrite = options?.kind !== 'read';
      const writeToken = isWrite ? { startedAtMs: Date.now() } : null;
      if (writeToken) {
        activeWriteTokensRef.current.add(writeToken);
      }
      asyncOpCountRef.current += 1;
      if (busyHideTimerRef.current !== null) {
        clearTimeout(busyHideTimerRef.current);
        busyHideTimerRef.current = null;
      }
      if (asyncOpCountRef.current === 1 && !busyVisibleRef.current && busyShowTimerRef.current === null) {
        busyShowTimerRef.current = setTimeout(() => {
          busyShowTimerRef.current = null;
          if (!isMountedRef.current || asyncOpCountRef.current <= 0) return;
          busyVisibleRef.current = true;
          busyShownAtMsRef.current = Date.now();
          setIsAsyncBusy(true);
        }, ASYNC_BUSY_SHOW_DELAY_MS);
      }

      const finalize = () => {
        if (writeToken) {
          activeWriteTokensRef.current.delete(writeToken);
        }
        asyncOpCountRef.current = Math.max(0, asyncOpCountRef.current - 1);
        if (asyncOpCountRef.current > 0) {
          return;
        }
        if (busyShowTimerRef.current !== null) {
          clearTimeout(busyShowTimerRef.current);
          busyShowTimerRef.current = null;
        }
        if (!busyVisibleRef.current) {
          return;
        }
        const elapsed = Date.now() - busyShownAtMsRef.current;
        const remaining = Math.max(0, ASYNC_BUSY_MIN_VISIBLE_MS - elapsed);
        if (remaining === 0) {
          busyVisibleRef.current = false;
          if (isMountedRef.current) {
            setIsAsyncBusy(false);
          }
        } else {
          busyHideTimerRef.current = setTimeout(() => {
            busyHideTimerRef.current = null;
            if (asyncOpCountRef.current > 0) return;
            busyVisibleRef.current = false;
            if (isMountedRef.current) {
              setIsAsyncBusy(false);
            }
          }, remaining);
        }
      };

      let promise: Promise<T>;
      try {
        promise = task();
      } catch (err) {
        finalize();
        throw err;
      }
      return promise.finally(finalize);
    },
    [],
  );

  const canReloadSafelyNow = useCallback((): boolean => {
    if (isWipingRef.current) return false;
    if (isSyncingRef.current) return false;
    if (asyncOpCountRef.current > 0) return false;
    if (authTransitionInFlightRef.current) return false;
    const pending = pendingAnonymousTransferRef.current;
    if (pending && !pending.isTokenExpired) return false;
    return true;
  }, []);

  const showManualSyncFeedback = useCallback((kind: Exclude<ManualSyncFeedback, null>) => {
    if (!isMountedRef.current) return;
    if (manualSyncFeedbackTimerRef.current !== null) {
      clearTimeout(manualSyncFeedbackTimerRef.current);
    }
    setManualSyncFeedback(kind);
    manualSyncFeedbackTimerRef.current = setTimeout(() => {
      manualSyncFeedbackTimerRef.current = null;
      if (isMountedRef.current) {
        setManualSyncFeedback(null);
      }
    }, 2_500);
  }, []);

  const assertNotWiping = useCallback(() => {
    if (isWipingRef.current) {
      throw new SyncEngineError('NETWORK_ERROR', 'Session teardown is in progress.');
    }
  }, []);

  const runSerializedMutation = useCallback(
    <T,>(task: () => Promise<T>): Promise<T> => {
      assertNotWiping();
      const queuedWipeSeq = wipeSeqRef.current;
      return trackAsyncOp(() => {
        const guardedTask = async (): Promise<T> => {
          if (isWipingRef.current || queuedWipeSeq !== wipeSeqRef.current) {
            throw new SyncEngineError('NETWORK_ERROR', 'Session teardown is in progress.');
          }
          return task();
        };
        const next = mutationChainRef.current.then(guardedTask, guardedTask);
        mutationChainRef.current = next.then(
          () => undefined,
          () => undefined,
        );
        return next;
      });
    },
    [assertNotWiping, trackAsyncOp],
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (manualSyncFeedbackTimerRef.current !== null) {
        clearTimeout(manualSyncFeedbackTimerRef.current);
      }
      if (busyShowTimerRef.current !== null) {
        clearTimeout(busyShowTimerRef.current);
      }
      if (busyHideTimerRef.current !== null) {
        clearTimeout(busyHideTimerRef.current);
      }
      if (passiveCueTimerRef.current !== null) {
        clearTimeout(passiveCueTimerRef.current);
      }
    };
  }, []);

  const triggerPassiveUpdatedCue = useCallback(() => {
    if (!isMountedRef.current) return;
    setPassiveUpdateAnnouncementActive(true);
    if (passiveCueTimerRef.current !== null) {
      clearTimeout(passiveCueTimerRef.current);
    }
    passiveCueTimerRef.current = setTimeout(() => {
      passiveCueTimerRef.current = null;
      if (isMountedRef.current) {
        setPassiveUpdateAnnouncementActive(false);
      }
    }, 2_500);
  }, []);

  const updateLastSyncTimestamp = useCallback(() => {
    const current = formatCurrentTimeHHMM();
    setLastSyncLabel(current);
    try {
      window.localStorage.setItem(LAST_SYNC_STORAGE_KEY, current);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const runBackgroundAdminCheck = useCallback(
    (
      expectedUid: string,
      isAnonymousUser: boolean,
      wipeSeq: number,
      authEpoch: number,
      force = false,
    ) => {
      if (!expectedUid || (repository.mode === 'firebase' && isAnonymousUser)) {
        adminCheckUidRef.current = expectedUid;
        setAdminCheckStatus('resolved');
        setAdminPendingRequests((prev) => (prev.length === 0 ? prev : []));
        return;
      }
      if (typeof repository.listAdminTripRequests !== 'function') {
        adminCheckUidRef.current = expectedUid;
        setAdminCheckStatus('resolved');
        return;
      }
      const uidChanged = adminCheckUidRef.current !== expectedUid;
      if (uidChanged) {
        adminCheckUidRef.current = expectedUid;
        setAdminPendingRequests((prev) => (prev.length === 0 ? prev : []));
        setAdminCheckStatus('pending');
      } else if (force) {
        setAdminCheckStatus((prev) => (prev === 'failed' ? 'pending' : prev));
      }
      const reqSeq = ++adminReqSeqRef.current;
      void repository
        .listAdminTripRequests(force ? { force: true } : undefined)
        .then((nextAdminList) => {
          if (
            !isMountedRef.current ||
            wipeSeq !== wipeSeqRef.current ||
            authEpoch !== authEpochRef.current ||
            reqSeq !== adminReqSeqRef.current ||
            adminCheckUidRef.current !== expectedUid
          ) {
            return;
          }
          const isAdmin = nextAdminList.isPlatformAdmin === true;
          const nextAdminReqs = isAdmin ? nextAdminList.requests : [];
          setAccount((prev) => {
            if (prev.uid !== expectedUid) return prev;
            if (prev.isPlatformAdmin === isAdmin) return prev;
            return { ...prev, isPlatformAdmin: isAdmin };
          });
          setAdminCheckStatus('resolved');
          setAdminPendingRequests((prev) =>
            prev.length === 0 && nextAdminReqs.length === 0 ? prev : nextAdminReqs,
          );
        })
        .catch(() => {
          if (
            !isMountedRef.current ||
            wipeSeq !== wipeSeqRef.current ||
            authEpoch !== authEpochRef.current ||
            reqSeq !== adminReqSeqRef.current ||
            adminCheckUidRef.current !== expectedUid
          ) {
            return;
          }
          setAdminCheckStatus('failed');
        });
    },
    [repository],
  );

  const runBackgroundSecondaryReads = useCallback(
    (expectedUid: string, wipeSeq: number, authEpoch: number, prefsSeqAtStart: number) => {
      if (!expectedUid) return;
      if (typeof repository.getSavedPaymentTemplate === 'function') {
        void repository
          .getSavedPaymentTemplate()
          .then((nextSavedPayments) => {
            if (
              !isMountedRef.current ||
              wipeSeq !== wipeSeqRef.current ||
              authEpoch !== authEpochRef.current ||
              accountRef.current.uid !== expectedUid
            ) {
              return;
            }
            setSavedPaymentTemplate((prev) =>
              prev.iban === nextSavedPayments.iban &&
              prev.holderName === nextSavedPayments.holderName &&
              prev.bic === nextSavedPayments.bic &&
              prev.revtag === nextSavedPayments.revtag &&
              prev.twintPhone === nextSavedPayments.twintPhone
                ? prev
                : nextSavedPayments,
            );
          })
          .catch(() => undefined);
      }
      if (typeof repository.getNotificationPreferences === 'function') {
        void repository
          .getNotificationPreferences()
          .then((nextNotificationPrefs) => {
            if (
              !isMountedRef.current ||
              wipeSeq !== wipeSeqRef.current ||
              authEpoch !== authEpochRef.current ||
              accountRef.current.uid !== expectedUid ||
              prefsSeqAtStart !== prefsSaveSeqRef.current
            ) {
              return;
            }
            notificationPrefsRef.current = nextNotificationPrefs;
            setNotificationPrefs((prev) =>
              prev.addedInvolvingMe === nextNotificationPrefs.addedInvolvingMe &&
              prev.editedInvolvingMe === nextNotificationPrefs.editedInvolvingMe &&
              prev.settledWithMe === nextNotificationPrefs.settledWithMe &&
              prev.allTripActivity === nextNotificationPrefs.allTripActivity &&
              prev.hideLockScreenAmounts === nextNotificationPrefs.hideLockScreenAmounts &&
              prev.mutedTripIds.length === nextNotificationPrefs.mutedTripIds.length &&
              prev.mutedTripIds.every((id, idx) => id === nextNotificationPrefs.mutedTripIds[idx])
                ? prev
                : nextNotificationPrefs,
            );
          })
          .catch(() => undefined);
      }
      if (typeof repository.getPushStatus === 'function') {
        void repository
          .getPushStatus()
          .then((nextPushStatus) => {
            if (
              !isMountedRef.current ||
              wipeSeq !== wipeSeqRef.current ||
              authEpoch !== authEpochRef.current ||
              accountRef.current.uid !== expectedUid ||
              prefsSeqAtStart !== prefsSaveSeqRef.current
            ) {
              return;
            }
            setPushEnabled(Boolean(nextPushStatus.enabled));
          })
          .catch(() => undefined);
      }
    },
    [repository],
  );

  const readTripOutboxOrNull = useCallback(
    async (tripId: string): Promise<OutboxMutation[] | null> => {
      try {
        return await withTimeout(
          safeGetOutboxMutationsForTrip(tripId),
          INBOX_IDB_TIMEOUT_MS,
          'Outbox read timed out',
        );
      } catch {
        return null;
      }
    },
    [],
  );

  const readAllOutboxOrNull = useCallback(async (): Promise<OutboxMutation[] | null> => {
    try {
      return await withTimeout(
        getAllOutboxMutations({ throwOnError: true }),
        INBOX_IDB_TIMEOUT_MS,
        'Outbox read timed out',
      );
    } catch {
      return null;
    }
  }, []);

  const commitTripOutboxRead = useCallback(
    async (tripId: string, wipeSeq: number, authEpoch: number): Promise<void> => {
      const nextOutboxSeq = (outboxReadSeqByTripRef.current.get(tripId) ?? 0) + 1;
      outboxReadSeqByTripRef.current.set(tripId, nextOutboxSeq);
      const tripOutbox = await readTripOutboxOrNull(tripId);
      if (
        tripOutbox === null ||
        !isMountedRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        authEpoch !== authEpochRef.current ||
        isNoSessionNow() ||
        outboxReadSeqByTripRef.current.get(tripId) !== nextOutboxSeq
      ) {
        return;
      }
      setOutboxByTrip((prev) => ({
        ...prev,
        [tripId]: tripOutbox,
      }));
    },
    [isNoSessionNow, readTripOutboxOrNull],
  );

  const commitGroupedOutboxSnapshot = useCallback(
    (
      grouped: Record<string, OutboxMutation[]>,
      seqSnapshot: Map<string, number>,
      wipeSeq: number,
      authEpoch: number,
    ): void => {
      if (
        !isMountedRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        authEpoch !== authEpochRef.current ||
        isNoSessionNow()
      ) {
        return;
      }
      const allowedEntries: Array<[string, OutboxMutation[]]> = [];
      for (const [tId, list] of Object.entries(grouped)) {
        const expectedSeq = seqSnapshot.get(tId) ?? 0;
        const currentSeq = outboxReadSeqByTripRef.current.get(tId) ?? 0;
        if (currentSeq !== expectedSeq) {
          continue;
        }
        outboxReadSeqByTripRef.current.set(tId, currentSeq + 1);
        allowedEntries.push([tId, list]);
      }
      if (allowedEntries.length === 0) {
        return;
      }
      setOutboxByTrip((prev) => {
        const next = { ...prev };
        for (const [tId, list] of allowedEntries) {
          next[tId] = list;
        }
        return next;
      });
    },
    [isNoSessionNow],
  );

  const commitAllTripsOutboxRead = useCallback(
    async (
      tripIds: Iterable<string>,
      wipeSeq: number,
      authEpoch: number,
      options?: { replaceAll?: boolean },
    ): Promise<void> => {
      const seqSnapshot = new Map<string, number>(outboxReadSeqByTripRef.current);
      const knownTripIds = new Set<string>();
      for (const tId of tripIds) {
        if (!tId || isDemoTripId(tId)) continue;
        knownTripIds.add(tId);
        const nextSeq = (seqSnapshot.get(tId) ?? 0) + 1;
        outboxReadSeqByTripRef.current.set(tId, nextSeq);
        seqSnapshot.set(tId, nextSeq);
      }

      const allOutbox = await readAllOutboxOrNull();
      if (
        allOutbox === null ||
        !isMountedRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        authEpoch !== authEpochRef.current ||
        isNoSessionNow()
      ) {
        return;
      }

      const nextOutboxByTrip: Record<string, OutboxMutation[]> = {};
      for (const tId of knownTripIds) {
        nextOutboxByTrip[tId] = [];
      }
      for (const mut of allOutbox) {
        if (isDemoTripId(mut.tripId)) continue;
        const bucket = nextOutboxByTrip[mut.tripId];
        if (bucket) {
          bucket.push(mut);
        } else {
          nextOutboxByTrip[mut.tripId] = [mut];
        }
      }

      const allowedUpdates: Record<string, OutboxMutation[]> = {};
      for (const [tId, list] of Object.entries(nextOutboxByTrip)) {
        const expectedSeq = seqSnapshot.get(tId) ?? 0;
        const currentSeq = outboxReadSeqByTripRef.current.get(tId) ?? 0;
        if (currentSeq !== expectedSeq) {
          continue;
        }
        if (!seqSnapshot.has(tId)) {
          outboxReadSeqByTripRef.current.set(tId, 1);
        }
        allowedUpdates[tId] = list;
      }

      setOutboxByTrip((prev) => {
        const next: Record<string, OutboxMutation[]> = options?.replaceAll ? {} : { ...prev };
        if (options?.replaceAll) {
          // Preserve any trip entry whose outbox was concurrently updated by a newer per-trip read
          for (const [prevTripId, prevList] of Object.entries(prev)) {
            if (Object.prototype.hasOwnProperty.call(allowedUpdates, prevTripId)) {
              continue;
            }
            const expectedSeq = seqSnapshot.get(prevTripId) ?? 0;
            const currentSeq = outboxReadSeqByTripRef.current.get(prevTripId) ?? 0;
            if (currentSeq !== expectedSeq) {
              next[prevTripId] = prevList;
            }
          }
        }
        for (const [tId, list] of Object.entries(allowedUpdates)) {
          next[tId] = list;
        }
        if (Object.keys(prev).length === 0 && Object.keys(next).length === 0) {
          return prev;
        }
        return next;
      });
    },
    [isNoSessionNow, readAllOutboxOrNull],
  );

  const refreshStateForTripIds = useCallback(
    async (
      explicitActiveTripId?: string | null,
      refreshOptions?: { bypassLedgerCache?: boolean; forceAdminCheck?: boolean },
    ): Promise<RefreshStateOutcome> => {
      const skippedOutcome = (): RefreshStateOutcome => ({
        committed: false,
        tripsSource: 'skipped',
        bootPhase: bootPhaseRef.current,
        workspaceStatus: 'not_requested',
      });
      const seq = ++refreshSeqRef.current;
      const tripsGen = ++tripsGenRef.current;
      const workspaceGen = ++workspaceGenRef.current;
      const wipeSeq = wipeSeqRef.current;
      foregroundCoordinatorRef.current?.markActiveRefreshReset();
      const authEpoch = authEpochRef.current;
      const prefsSeqAtStart = prefsSaveSeqRef.current;
      const targetTripId =
        explicitActiveTripId !== undefined ? explicitActiveTripId : activeTripIdRef.current;

      // Shared-PC post-wipe & revoked-session invariant: never silently call
      // getAccountStatus() / signInAnonymously() while session is wiped or revoked.
      if (isNoSessionNow()) {
        if (isDemoTripId(targetTripId)) {
          const demoWs = buildDemoTripWorkspace(localeRef.current, '');
          activeWorkspaceRef.current = demoWs;
          setActiveWorkspace(demoWs);
          setWorkspaceError(null);
        } else if (!targetTripId) {
          activeWorkspaceRef.current = null;
          setActiveWorkspace(null);
          setWorkspaceError(null);
        }
        return skippedOutcome();
      }

      const run = (async (): Promise<RefreshStateOutcome> => {
        const hadPriorSessionAtStart =
          hadPriorSessionRef.current ||
          Boolean(
            accountRef.current.uid ||
              repository.getCurrentUid() ||
              repository.hasPersistedSignedInSession?.(),
          );

        type AccountOutcome =
          | { ok: true; status: SyncAccountStatus }
          | { ok: false; authRevoked: boolean; error: unknown };
        type TripsOutcome =
          | { ok: true; trips: JoinedTripOverview[]; source: 'server' | 'cache' }
          | { ok: false; error: unknown };
        type RequestsOutcome =
          | { ok: true; requests: TripCreationRequest[] }
          | { ok: false; error: unknown };

        const accountStart = Date.now();
        const tripsStart = Date.now();
        markSyncStagePending('account_status');
        markSyncStagePending('trips_read');
        const [accountOutcome, tripsOutcome, myRequestsOutcome] = await Promise.all([
          repository
            .getAccountStatus()
            .then((status): AccountOutcome => {
              recordSyncStage('account_status', 'ok', Date.now() - accountStart);
              return { ok: true, status };
            })
            .catch((err: unknown): AccountOutcome => {
              recordSyncStage(
                'account_status',
                classifyDiagnosticOutcome(err),
                Date.now() - accountStart,
                extractSafeDiagnosticErrorCode(err),
              );
              const isRevocationError =
                err instanceof SyncEngineError &&
                (err.code === 'AUTH_ERROR' || err.code === 'ACCOUNT_DISABLED');
              return {
                ok: false,
                authRevoked: isRevocationError && hadPriorSessionAtStart,
                error: err,
              };
            }),
          readJoinedTripsWithMeta(refreshOptions)
            .then((res): TripsOutcome => {
              recordSyncStage(
                'trips_read',
                res.source === 'cache' ? 'cache' : 'ok',
                Date.now() - tripsStart,
              );
              return { ok: true, trips: res.trips, source: res.source };
            })
            .catch((err: unknown): TripsOutcome => {
              recordSyncStage(
                'trips_read',
                classifyDiagnosticOutcome(err),
                Date.now() - tripsStart,
                extractSafeDiagnosticErrorCode(err),
              );
              return { ok: false, error: err };
            }),
          typeof repository.listMyTripRequests === 'function'
            ? repository
                .listMyTripRequests()
                .then((requests): RequestsOutcome => ({ ok: true, requests }))
                .catch((err: unknown): RequestsOutcome => ({ ok: false, error: err }))
            : Promise.resolve<RequestsOutcome>({ ok: true, requests: [] }),
        ]);

        if (
          !isMountedRef.current ||
          wipeSeq !== wipeSeqRef.current ||
          isNoSessionNow() ||
          authEpoch !== authEpochRef.current
        ) {
          return skippedOutcome();
        }

        // Handle revoked prior session: clear stale trips/workspace and route to Row 4 (W1 notice)
        if (!accountOutcome.ok && accountOutcome.authRevoked) {
          if (seq !== refreshSeqRef.current) {
            return skippedOutcome();
          }
          authEpochRef.current += 1;
          updateAuthRevokedNoSession(true);
          const emptyAccount: SyncAccountStatus = {
            uid: '',
            isAnonymous: true,
            linkedProvider: null,
            displayName: '',
            email: null,
          };
          accountRef.current = emptyAccount;
          setAccount(emptyAccount);
          markAccountStatusResolved();
          bootPhaseRef.current = 'ready';
          setBootPhase('ready');
          adminCheckUidRef.current = '';
          setAdminCheckStatus('resolved');
          tripsReadRef.current = { uid: '', source: 'error' };
          setTripsReadState({ uid: '', source: 'error' });
          lastCommittedTripsGenRef.current = ++tripsGenRef.current;
          rawTripsRef.current = [];
          setRawTrips([]);
          myTripRequestsRef.current = [];
          setMyTripRequests([]);
          setAdminPendingRequests([]);
          setSavedPaymentTemplate({});
          const resetRevokedPrefs: NotificationPreferences = {
            ...DEFAULT_NOTIFICATION_PREFERENCES,
            mutedTripIds: [],
          };
          notificationPrefsRef.current = resetRevokedPrefs;
          setNotificationPrefs(resetRevokedPrefs);
          setPushEnabled(false);
          setStoredInboxPointers([]);
          if (!isDemoTripId(activeTripIdRef.current)) {
            activeTripIdRef.current = null;
            setActiveTripId(null);
            lastCommittedWorkspaceGenRef.current = ++workspaceGenRef.current;
            activeWorkspaceRef.current = null;
            setActiveWorkspace(null);
            setWorkspaceError(null);
            setFocusedExpenseId(null);
            if (
              !pendingInviteRef.current &&
              typeof window !== 'undefined' &&
              window.location.hash.startsWith('#/t/')
            ) {
              setBrowserTripHash(null);
            }
          }
          setPendingInvite((cur) => {
            if (!cur) return cur;
            if (cur.preview) {
              return {
                ...cur,
                preview: {
                  ...cur.preview,
                  members: cur.preview.members.map((m) => ({ ...m, isClaimedByMe: false })),
                },
                previewRefreshError: null,
                accountResolveError: null,
                phase: 'preview',
              };
            }
            return {
              ...cur,
              loading: false,
              error: null,
              previewRefreshError: null,
              accountResolveError: null,
              phase: 'session-revoked',
            };
          });
          return {
            committed: true,
            tripsSource: 'error' as const,
            bootPhase: bootPhaseRef.current,
            workspaceStatus: 'not_requested' as const,
          };
        }

        // First-visit or transient account resolution failure -> Degraded Home (Row 8)
        if (!accountOutcome.ok) {
          if (seq === refreshSeqRef.current && authEpoch === authEpochRef.current) {
            accountStatusRef.current = 'failed';
            setAccountStatus('failed');
            bootPhaseRef.current = 'degraded';
            setBootPhase('degraded');
            tripsReadRef.current = { uid: accountRef.current.uid, source: 'error' };
            setTripsReadState({ uid: accountRef.current.uid, source: 'error' });
          }
          return {
            committed: seq === refreshSeqRef.current && authEpoch === authEpochRef.current,
            tripsSource: 'error' as const,
            bootPhase: bootPhaseRef.current,
            workspaceStatus: 'not_requested' as const,
          };
        }

        const nextAccount = accountOutcome.status;
        if (nextAccount.uid) {
          hadPriorSessionRef.current = true;
          updateAuthRevokedNoSession(false);
        }
        const prevAccount = accountRef.current;
        const uidChanged = Boolean(prevAccount.uid) && prevAccount.uid !== nextAccount.uid;
        if (uidChanged && seq !== refreshSeqRef.current) {
          // A newer refresh is already in flight; avoid bumping authEpochRef or committing
          // another UID's trips when this stale refresh is not allowed to commit account state.
          return skippedOutcome();
        }
        const tripsBelongToOtherUid =
          Boolean(tripsReadRef.current.uid) && tripsReadRef.current.uid !== nextAccount.uid;
        const shouldDropCachedTripsOnError = uidChanged || tripsBelongToOtherUid;
        if (uidChanged) {
          authEpochRef.current += 1;
        }
        const effectiveAuthEpoch = authEpochRef.current;

        const preserveServerTripsOverCache =
          tripsOutcome.ok &&
          tripsOutcome.source === 'cache' &&
          !uidChanged &&
          tripsReadRef.current.uid === nextAccount.uid &&
          tripsReadRef.current.source === 'server';
        const nextTrips: JoinedTripOverview[] = preserveServerTripsOverCache
          ? rawTripsRef.current
          : tripsOutcome.ok
            ? tripsOutcome.trips
            : shouldDropCachedTripsOnError
              ? []
              : rawTripsRef.current;
        const nextMyRequests: TripCreationRequest[] = myRequestsOutcome.ok
          ? myRequestsOutcome.requests
          : shouldDropCachedTripsOnError
            ? []
            : myTripRequestsRef.current;

        const tripsReady =
          tripsOutcome.ok &&
          (tripsOutcome.source === 'server' ||
            tripsOutcome.trips.length > 0 ||
            preserveServerTripsOverCache);
        const requestsReady = nextAccount.isAnonymous || myRequestsOutcome.ok;
        const nextBootPhase: BootPhase =
          !supportsAccountLinking || (tripsReady && requestsReady) ? 'ready' : 'degraded';

        // Update bootPhase / accountStatus independently of refreshSeqRef on success so a
        // superseding refresh can never strand bootPhase in 'booting'. Always keep rawTripsRef
        // and tripsReadRef atomically in lockstep so signInEmailAccount can never observe
        // `source === 'server'` while rawTripsRef still holds a stale/empty list.
        if (authEpoch === effectiveAuthEpoch || uidChanged) {
          markAccountStatusResolved();
          if (tripsOutcome.ok && !preserveServerTripsOverCache) {
            if (
              tripsGen > lastCommittedTripsGenRef.current &&
              (seq === refreshSeqRef.current || rawTripsRef.current.length === 0)
            ) {
              lastCommittedTripsGenRef.current = tripsGen;
              const nextRead = { uid: nextAccount.uid, source: tripsOutcome.source };
              rawTripsRef.current = nextTrips;
              setRawTrips((prev) =>
                prev.length === 0 && nextTrips.length === 0 ? prev : nextTrips,
              );
              tripsReadRef.current = nextRead;
              setTripsReadState((prev) =>
                prev.uid === nextRead.uid && prev.source === nextRead.source ? prev : nextRead,
              );
            }
          } else if (!tripsOutcome.ok && seq === refreshSeqRef.current) {
            if (shouldDropCachedTripsOnError && tripsGen >= lastCommittedTripsGenRef.current) {
              lastCommittedTripsGenRef.current = tripsGen;
              rawTripsRef.current = [];
              setRawTrips((prev) => (prev.length === 0 ? prev : []));
            }
            const errRead = { uid: nextAccount.uid, source: 'error' as const };
            tripsReadRef.current = errRead;
            setTripsReadState((prev) =>
              prev.uid === errRead.uid && prev.source === errRead.source ? prev : errRead,
            );
          }
          if (nextBootPhase === 'ready' || seq === refreshSeqRef.current) {
            bootPhaseRef.current = nextBootPhase;
            setBootPhase((prev) => (prev === nextBootPhase ? prev : nextBootPhase));
          }
        }

        // Preserve any already-resolved isPlatformAdmin for the same UID when getAccountStatus() has cold adminCache
        const resolvedAccount: SyncAccountStatus = {
          ...nextAccount,
          email: nextAccount.email ?? null,
          ...(nextAccount.isPlatformAdmin !== undefined
            ? { isPlatformAdmin: nextAccount.isPlatformAdmin }
            : !uidChanged &&
                prevAccount.uid === nextAccount.uid &&
                prevAccount.isPlatformAdmin !== undefined
              ? { isPlatformAdmin: prevAccount.isPlatformAdmin }
              : {}),
        };

        // Kick off slow secondary tasks (admin check, payment template, notification prefs, push status)
        // in background right after account identity is known — never blocking fast boot!
        if (seq === refreshSeqRef.current) {
          accountRef.current = resolvedAccount;
          setAccount((prev) =>
            prev.uid === resolvedAccount.uid &&
            prev.isAnonymous === resolvedAccount.isAnonymous &&
            prev.linkedProvider === resolvedAccount.linkedProvider &&
            prev.displayName === resolvedAccount.displayName &&
            (prev.email ?? null) === (resolvedAccount.email ?? null) &&
            Boolean(prev.emailVerified) === Boolean(resolvedAccount.emailVerified) &&
            prev.isPlatformAdmin === resolvedAccount.isPlatformAdmin
              ? prev
              : resolvedAccount,
          );
          if (resolvedAccount.isPlatformAdmin === false && !refreshOptions?.forceAdminCheck) {
            adminCheckUidRef.current = resolvedAccount.uid;
            setAdminCheckStatus('resolved');
            setAdminPendingRequests((prev) => (prev.length === 0 ? prev : []));
          } else {
            runBackgroundAdminCheck(
              resolvedAccount.uid,
              resolvedAccount.isAnonymous,
              wipeSeq,
              effectiveAuthEpoch,
              Boolean(refreshOptions?.forceAdminCheck),
            );
          }
          if (uidChanged) {
            // Reset per-account sync timestamp, manual-sync cooldown, and caches synchronously
            // before this refresh commits its fresh timestamp so a passive effect never clobbers it.
            clearLastSyncTimestamp();
            lastManualSyncMsRef.current = 0;
            try {
              window.sessionStorage.removeItem(getManualSyncStorageKey());
            } catch {
              // Ignore sessionStorage access errors
            }
            clearOwnCommittedRecords();
            inFlightPassiveTripRefreshRef.current.clear();
            foregroundCoordinatorRef.current?.reset();
            setSavedPaymentTemplate({});
            const resetSwitchedPrefs: NotificationPreferences = {
              ...DEFAULT_NOTIFICATION_PREFERENCES,
              mutedTripIds: [],
            };
            notificationPrefsRef.current = resetSwitchedPrefs;
            setNotificationPrefs(resetSwitchedPrefs);
            setPushEnabled(false);
            setStoredInboxPointers([]);
            if (explicitActiveTripId === undefined && !isDemoTripId(activeTripIdRef.current)) {
              activeTripIdRef.current = null;
              setActiveTripId(null);
              activeWorkspaceRef.current = null;
              setActiveWorkspace(null);
              setWorkspaceError(null);
              setFocusedExpenseId(null);
              if (
                !pendingInviteRef.current &&
                typeof window !== 'undefined' &&
                window.location.hash.startsWith('#/t/')
              ) {
                setBrowserTripHash(null);
              }
            }
          }
          runBackgroundSecondaryReads(
            resolvedAccount.uid,
            wipeSeq,
            effectiveAuthEpoch,
            prefsSeqAtStart,
          );
        }

        const effectiveTargetTripId =
          uidChanged && explicitActiveTripId === undefined && !isDemoTripId(targetTripId)
            ? null
            : targetTripId;
        const tripIds = new Set<string>(nextTrips.map((t) => t.trip.id));
        if (effectiveTargetTripId && !isDemoTripId(effectiveTargetTripId)) {
          tripIds.add(effectiveTargetTripId);
        }

        let nextWorkspace: TripWorkspace | null = null;
        let nextWorkspaceError: unknown = null;
        let workspaceStatus: 'not_requested' | 'server' | 'cache' | 'error' = 'not_requested';
        let workspaceErrorCode: string | undefined;
        if (isDemoTripId(effectiveTargetTripId)) {
          nextWorkspace = buildDemoTripWorkspace(localeRef.current, resolvedAccount.uid);
          workspaceStatus = 'server';
        } else if (effectiveTargetTripId) {
          try {
            const refreshedTargetInTripsPass =
              tripsOutcome.ok && nextTrips.some((t) => t.trip.id === effectiveTargetTripId);
            const fetchedWs = await withTimeout(
              repository.getTripWorkspace(effectiveTargetTripId, {
                bypassLedgerCache:
                  Boolean(refreshOptions?.bypassLedgerCache) && !refreshedTargetInTripsPass,
              }),
              POST_MUTATION_REFRESH_TIMEOUT_MS,
              'Trip workspace load timed out',
            );
            workspaceStatus = fetchedWs.fromCache ? 'cache' : 'server';
            if (
              fetchedWs.fromCache &&
              !uidChanged &&
              activeWorkspaceRef.current?.trip.id === effectiveTargetTripId
            ) {
              // Never overwrite an already-loaded workspace (which may hold spliced committed
              // expenses or PIN state) with a stale local Firestore cache snapshot.
              nextWorkspace = activeWorkspaceRef.current;
            } else {
              nextWorkspace = preserveActivityIfSkipped(fetchedWs, activeWorkspaceRef.current);
            }
          } catch (err: unknown) {
            workspaceStatus = 'error';
            workspaceErrorCode = extractSafeDiagnosticErrorCode(err);
            const terminalAccess = isTerminalAccessError(err);
            if (!terminalAccess && activeWorkspaceRef.current?.trip.id === effectiveTargetTripId) {
              // Stale-while-error: preserve the already-loaded workspace on transient fetch failures
              nextWorkspace = activeWorkspaceRef.current;
              nextWorkspaceError = null;
            } else {
              nextWorkspace = null;
              nextWorkspaceError = err;
            }
          }
        }

        if (
          !isMountedRef.current ||
          seq !== refreshSeqRef.current ||
          wipeSeq !== wipeSeqRef.current ||
          effectiveAuthEpoch !== authEpochRef.current
        ) {
          return skippedOutcome();
        }

        if (
          pendingAnonymousTransferRef.current === null &&
          resolvedAccount.uid &&
          !resolvedAccount.isAnonymous
        ) {
          const storedMarker = readPendingGuestTripsMarker(resolvedAccount.uid);
          if (storedMarker) {
            const joinedTripIds = new Set<string>(nextTrips.map((t) => t.trip.id));
            const remainingGuestTrips = tripsOutcome.ok
              ? storedMarker.guestTrips.filter((gt) => !joinedTripIds.has(gt.tripId))
              : storedMarker.guestTrips;
            if (remainingGuestTrips.length > 0) {
              const recoveredState: PendingAnonymousTransferState = {
                prevIdToken: null,
                ...(storedMarker.prevUid ? { prevUid: storedMarker.prevUid } : {}),
                capturedAtMs: storedMarker.capturedAtMs,
                isTokenExpired: true,
                guestTrips: remainingGuestTrips,
              };
              pendingAnonymousTransferRef.current = recoveredState;
              setPendingAnonymousTransfer(recoveredState);
            } else if (tripsOutcome.ok) {
              clearPendingGuestTripsMarker();
            }
          }
        }

        // R1-04 / P3-2: Run post-link claim sync non-blocking (once per auth epoch) only after a
        // server-sourced trips read so it never blocks or times out the primary workspace refresh.
        if (
          resolvedAccount.uid &&
          !resolvedAccount.isAnonymous &&
          tripsOutcome.ok &&
          tripsOutcome.source === 'server' &&
          typeof repository.syncAccountClaims === 'function' &&
          !syncAccountClaimInFlightRef.current &&
          syncAccountClaimAttemptedAuthEpochRef.current !== effectiveAuthEpoch &&
          readPendingSyncAccountClaimUid() === resolvedAccount.uid
        ) {
          const { pairs: candidatePairs, hasMore } = collectPendingSyncAccountClaimPairs(
            resolvedAccount.uid,
            nextTrips,
          );
          if (candidatePairs.length === 0) {
            clearPendingSyncAccountClaimMarker();
          } else {
            syncAccountClaimInFlightRef.current = true;
            syncAccountClaimAttemptedAuthEpochRef.current = effectiveAuthEpoch;
            const runSyncClaims = repository.syncAccountClaims;
            void (async () => {
              try {
                const syncRes = await runSyncClaims(candidatePairs);
                if (!hasMore) {
                  clearPendingSyncAccountClaimMarker();
                } else {
                  syncAccountClaimAttemptedAuthEpochRef.current = -1;
                }
                if (
                  isMountedRef.current &&
                  wipeSeq === wipeSeqRef.current &&
                  effectiveAuthEpoch === authEpochRef.current &&
                  syncRes.results.some((r) => r.status === 'upgraded')
                ) {
                  void refreshStateForTripIds().catch(() => undefined);
                }
              } catch {
                // Keep marker for bounded retry on next session boot
              } finally {
                syncAccountClaimInFlightRef.current = false;
              }
            })();
          }
        }

        let nextInboxPointers: StoredInboxPointer[] = [];
        if (resolvedAccount.uid && wipeSeq === wipeSeqRef.current) {
          const effectivePrefs = notificationPrefsRef.current;
          const synthesized = synthesizeInboxCandidatesFromTrips({
            uid: resolvedAccount.uid,
            trips: nextTrips,
            workspace: nextWorkspace,
            prefs: effectivePrefs,
          });
          nextInboxPointers =
            synthesized.length > 0
              ? await upsertInboxPointers(synthesized).catch((): StoredInboxPointer[] => [])
              : await listInboxPointers().catch((): StoredInboxPointer[] => []);
        }

        if (
          !isMountedRef.current ||
          seq !== refreshSeqRef.current ||
          wipeSeq !== wipeSeqRef.current ||
          effectiveAuthEpoch !== authEpochRef.current
        ) {
          return skippedOutcome();
        }

        myTripRequestsRef.current = nextMyRequests;
        setMyTripRequests((prev) =>
          prev.length === 0 && nextMyRequests.length === 0 ? prev : nextMyRequests,
        );
        if (
          pendingAnonymousTransferRef.current === null &&
          !authTransitionInFlightRef.current &&
          deniedDeepLinkRef.current &&
          nextTrips.some((t) => t.trip.id === deniedDeepLinkRef.current?.tripId)
        ) {
          dismissDeniedDeepLink();
        }
        setStoredInboxPointers((prev) =>
          prev.length === 0 && nextInboxPointers.length === 0 ? prev : nextInboxPointers,
        );
        // Read and commit outbox AFTER getTripWorkspace settles, serialized via
        // outboxReadSeqByTripRef so an in-flight refresh can never erase a newly queued edit.
        await commitAllTripsOutboxRead(tripIds, wipeSeq, effectiveAuthEpoch, { replaceAll: true });
        if (
          !isMountedRef.current ||
          seq !== refreshSeqRef.current ||
          wipeSeq !== wipeSeqRef.current ||
          effectiveAuthEpoch !== authEpochRef.current
        ) {
          return skippedOutcome();
        }
        if (workspaceGen > lastCommittedWorkspaceGenRef.current) {
          lastCommittedWorkspaceGenRef.current = workspaceGen;
          if (effectiveTargetTripId) {
            activeWorkspaceRef.current = nextWorkspace;
            setActiveWorkspace(nextWorkspace);
            setWorkspaceError(nextWorkspace ? null : nextWorkspaceError);
          } else {
            activeWorkspaceRef.current = null;
            setActiveWorkspace((prev) => (prev === null ? prev : null));
            setWorkspaceError(null);
          }
        }
        if (
          tripsOutcome.ok &&
          tripsOutcome.source === 'server' &&
          (workspaceStatus === 'not_requested' || workspaceStatus === 'server')
        ) {
          updateLastSyncTimestamp();
        }
        foregroundCoordinatorRef.current?.markFreshSync();
        return {
          committed: true,
          tripsSource: tripsOutcome.ok ? tripsOutcome.source : ('error' as const),
          bootPhase: nextBootPhase,
          workspaceStatus,
          ...(workspaceErrorCode ? { workspaceErrorCode } : {}),
        };
      })();

      inFlightRefreshRef.current = run;
      try {
        return await run;
      } finally {
        if (inFlightRefreshRef.current === run) {
          inFlightRefreshRef.current = null;
        }
      }
    },
    [
      clearLastSyncTimestamp,
      commitAllTripsOutboxRead,
      dismissDeniedDeepLink,
      isNoSessionNow,
      readJoinedTripsWithMeta,
      repository,
      runBackgroundAdminCheck,
      runBackgroundSecondaryReads,
      supportsAccountLinking,
      updateAuthRevokedNoSession,
      updateLastSyncTimestamp,
    ],
  );

  const refreshAll = useCallback(async () => {
    await refreshStateForTripIds();
  }, [refreshStateForTripIds]);

  const refreshActiveTripActivity = useCallback(async () => {
    const tripId = activeTripIdRef.current;
    if (!tripId || isDemoTripId(tripId) || isNoSessionNow()) {
      return;
    }
    const existing = activityLoadInFlightRef.current;
    if (existing && existing.tripId === tripId) {
      await existing.promise;
      return;
    }
    const wipeSeq = wipeSeqRef.current;
    const authEpoch = authEpochRef.current;
    const run = (async () => {
      try {
        const fetchedWs = await repository.getTripWorkspace(tripId, { includeActivity: true });
        if (
          !isMountedRef.current ||
          wipeSeq !== wipeSeqRef.current ||
          authEpoch !== authEpochRef.current ||
          isNoSessionNow() ||
          activeTripIdRef.current !== tripId
        ) {
          return;
        }
        const currentWs = activeWorkspaceRef.current;
        if (!currentWs || currentWs.trip.id !== tripId) {
          return;
        }
        const nextWs: TripWorkspace =
          (fetchedWs.trip.updatedAtIso || '') >= (currentWs.trip.updatedAtIso || '')
            ? { ...fetchedWs, activityLoaded: true }
            : { ...currentWs, activity: fetchedWs.activity, activityLoaded: true };
        activeWorkspaceRef.current = nextWs;
        setActiveWorkspace(nextWs);
      } catch {
        // On-demand activity load is best-effort and never blanks the active workspace.
      }
    })();
    activityLoadInFlightRef.current = { tripId, promise: run };
    try {
      await run;
    } finally {
      if (activityLoadInFlightRef.current?.promise === run) {
        activityLoadInFlightRef.current = null;
      }
    }
  }, [isNoSessionNow, repository]);

  const patchCommittedExpensesLocally = useCallback(
    (tripId: string, committedExpenses: readonly Expense[]) => {
      if (
        !tripId ||
        isDemoTripId(tripId) ||
        committedExpenses.length === 0 ||
        !isMountedRef.current ||
        isNoSessionNow()
      ) {
        return;
      }
      // Patch activeWorkspace ONLY when this trip is still the active trip, and never advance
      // workspaceGenRef / tripsGenRef from a local splice so an in-flight read for another trip
      // (or a fresher full refresh) is never discarded.
      if (activeTripIdRef.current === tripId && activeWorkspaceRef.current?.trip.id === tripId) {
        const patchedWs = applyCommittedExpensesToWorkspace(
          activeWorkspaceRef.current,
          committedExpenses,
        );
        activeWorkspaceRef.current = patchedWs;
        setActiveWorkspace(patchedWs);
      }
      const existingOverview = rawTripsRef.current.find((item) => item.trip.id === tripId);
      if (existingOverview) {
        const patchedOverview = applyCommittedExpensesToOverview(
          existingOverview,
          committedExpenses,
        );
        const nextTrips = spliceTripOverviewList(rawTripsRef.current, patchedOverview);
        rawTripsRef.current = nextTrips;
        setRawTrips(nextTrips);
      }
    },
    [isNoSessionNow],
  );

  const refreshTripScopedAfterSave = useCallback(
    async (
      tripId: string,
      options: { drainedOnline: boolean; timeoutMs?: number },
    ): Promise<{
      status: 'ok' | 'cache' | 'timeout' | 'error' | 'skipped';
      errorCode?: string;
    }> => {
      if (!tripId || isDemoTripId(tripId) || isNoSessionNow()) {
        return { status: 'skipped' };
      }
      const wipeSeq = wipeSeqRef.current;
      const authEpoch = authEpochRef.current;

      if (!options.drainedOnline) {
        await commitTripOutboxRead(tripId, wipeSeq, authEpoch);
        return { status: 'ok' };
      }

      const startedForActiveTrip = activeTripIdRef.current === tripId;
      const seq = startedForActiveTrip ? ++refreshSeqRef.current : refreshSeqRef.current;
      const tripsGen = ++tripsGenRef.current;
      const workspaceGen = ++workspaceGenRef.current;
      const workspaceOutcome = await withTimeout(
        repository.getTripWorkspace(tripId, { includeActivity: true }),
        options.timeoutMs ?? TRIP_SCOPED_REFRESH_TIMEOUT_MS,
        'Trip refresh timed out',
      )
        .then((ws) => ({ ok: true as const, ws }))
        .catch((err: unknown) => ({ ok: false as const, err }));

      if (
        !isMountedRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        authEpoch !== authEpochRef.current ||
        isNoSessionNow()
      ) {
        return { status: 'skipped' };
      }

      // Read outbox ONLY after getTripWorkspace settles so a slow refresh can never overwrite
      // a newer queued offline edit or conflict with a stale pre-stall snapshot.
      await commitTripOutboxRead(tripId, wipeSeq, authEpoch);

      if (
        !isMountedRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        authEpoch !== authEpochRef.current ||
        isNoSessionNow()
      ) {
        return { status: 'skipped' };
      }

      if (!workspaceOutcome.ok) {
        if (startedForActiveTrip && seq === refreshSeqRef.current && activeTripIdRef.current === tripId) {
          if (isTerminalAccessError(workspaceOutcome.err)) {
            activeWorkspaceRef.current = null;
            setActiveWorkspace(null);
            setWorkspaceError(workspaceOutcome.err);
          }
        }
        return {
          status: classifyDiagnosticOutcome(workspaceOutcome.err),
          errorCode: extractSafeDiagnosticErrorCode(workspaceOutcome.err),
        };
      }

      // Never let a stale local-cache snapshot overwrite authoritative local PIN patches
      // or freshly committed online expenses, and never mark a cached read as fresh.
      if (workspaceOutcome.ws.fromCache === true) {
        return { status: 'cache' };
      }

      if (startedForActiveTrip && seq !== refreshSeqRef.current) {
        return { status: 'ok' };
      }

      const nextWs = preserveActivityIfSkipped(workspaceOutcome.ws, activeWorkspaceRef.current);
      const updatedOverview = buildOverviewFromWorkspace(nextWs);
      const nextTrips = spliceTripOverviewList(rawTripsRef.current, updatedOverview);

      const resolvedUid = accountRef.current.uid || repository.getCurrentUid();
      let nextInboxPointers: StoredInboxPointer[] | null = null;
      if (resolvedUid && wipeSeq === wipeSeqRef.current) {
        const synthesized = synthesizeInboxCandidatesFromTrips({
          uid: resolvedUid,
          trips: [updatedOverview],
          workspace: nextWs,
          prefs: notificationPrefsRef.current,
        });
        nextInboxPointers =
          synthesized.length > 0
            ? await withTimeout(
                upsertInboxPointers(synthesized),
                INBOX_IDB_TIMEOUT_MS,
                'Inbox upsert timed out',
              ).catch((): StoredInboxPointer[] => [])
            : await withTimeout(
                listInboxPointers(),
                INBOX_IDB_TIMEOUT_MS,
                'Inbox read timed out',
              ).catch((): StoredInboxPointer[] => []);
      }

      if (
        !isMountedRef.current ||
        (startedForActiveTrip && seq !== refreshSeqRef.current) ||
        wipeSeq !== wipeSeqRef.current ||
        authEpoch !== authEpochRef.current ||
        isNoSessionNow()
      ) {
        return { status: 'skipped' };
      }

      if (tripsGen > lastCommittedTripsGenRef.current) {
        lastCommittedTripsGenRef.current = tripsGen;
        rawTripsRef.current = nextTrips;
        setRawTrips(nextTrips);
      }
      if (nextInboxPointers !== null) {
        const resolvedPointers = nextInboxPointers;
        setStoredInboxPointers((prev) =>
          prev.length === 0 && resolvedPointers.length === 0 ? prev : resolvedPointers,
        );
      }
      if (
        startedForActiveTrip &&
        seq === refreshSeqRef.current &&
        activeTripIdRef.current === tripId &&
        workspaceGen > lastCommittedWorkspaceGenRef.current
      ) {
        lastCommittedWorkspaceGenRef.current = workspaceGen;
        activeWorkspaceRef.current = nextWs;
        setActiveWorkspace(nextWs);
        setWorkspaceError(null);
        foregroundCoordinatorRef.current?.markFreshSync();
      }
      return { status: 'ok' };
    },
    [commitTripOutboxRead, isNoSessionNow, repository],
  );

  // Never turn an already-committed server write into a thrown UI error when the follow-up read stalls.
  const refreshAfterCommittedMutation = useCallback(
    async (options: {
      tripId?: string | null;
      targetTripId?: string | null;
      scope: 'trip' | 'full';
      timeoutMs?: number;
      drainedOnline?: boolean;
    }): Promise<{ timedOut: boolean; superseded: boolean }> => {
      if (isNoSessionNow()) {
        return { timedOut: false, superseded: false };
      }
      const effectiveTimeoutMs = options.timeoutMs ?? POST_MUTATION_REFRESH_TIMEOUT_MS;
      const refreshStart = Date.now();
      try {
        if (options.scope === 'trip' && options.tripId && !isDemoTripId(options.tripId)) {
          const tripRefreshOutcome = await refreshTripScopedAfterSave(options.tripId, {
            drainedOnline: options.drainedOnline ?? true,
            timeoutMs: effectiveTimeoutMs,
          });
          if (tripRefreshOutcome.status !== 'skipped') {
            recordSyncStage(
              'mutation_refresh',
              tripRefreshOutcome.status,
              Date.now() - refreshStart,
              tripRefreshOutcome.errorCode,
            );
          }
          return {
            timedOut: tripRefreshOutcome.status === 'timeout',
            superseded: tripRefreshOutcome.status === 'skipped',
          };
        }
        const fullRefreshOutcome = await withTimeout(
          refreshStateForTripIds(options.targetTripId),
          effectiveTimeoutMs,
          'Post-mutation refresh timed out',
        );
        if (!fullRefreshOutcome.committed) {
          return { timedOut: false, superseded: true };
        }
        const fullOutcome =
          fullRefreshOutcome.tripsSource === 'error' ||
          fullRefreshOutcome.workspaceStatus === 'error'
            ? 'error'
            : fullRefreshOutcome.tripsSource === 'cache' ||
                fullRefreshOutcome.workspaceStatus === 'cache'
              ? 'cache'
              : 'ok';
        recordSyncStage(
          'mutation_refresh',
          fullOutcome,
          Date.now() - refreshStart,
          fullRefreshOutcome.workspaceErrorCode,
        );
        return { timedOut: false, superseded: false };
      } catch (err: unknown) {
        const outcome = classifyDiagnosticOutcome(err);
        recordSyncStage(
          'mutation_refresh',
          outcome,
          Date.now() - refreshStart,
          extractSafeDiagnosticErrorCode(err),
        );
        // Non-fatal: the authoritative write already succeeded on the server
        return { timedOut: outcome === 'timeout', superseded: false };
      }
    },
    [isNoSessionNow, refreshStateForTripIds, refreshTripScopedAfterSave],
  );

  const inFlightPassiveTripRefreshRef = useRef<
    Map<
      string,
      {
        promise: Promise<PassiveRefreshOutcome>;
        refreshSeq: number;
        routeSeq: number;
        wipeSeq: number;
        authEpoch: number;
      }
    >
  >(new Map());

  const passiveRefreshActiveTripDetailed = useCallback(
    async (options?: {
      includeActivity?: boolean;
      bypassLedgerCache?: boolean;
      rethrowOnError?: boolean;
    }): Promise<PassiveRefreshOutcome> => {
      const tripId = activeTripIdRef.current;
      if (
        !tripId ||
        isDemoTripId(tripId) ||
        isNoSessionNow() ||
        authTransitionInFlightRef.current
      ) {
        return { committed: false, completedFreshRead: false };
      }

      const refreshSeqAtStart = refreshSeqRef.current;
      const routeSeqAtStart = routeSeqRef.current;
      const wipeSeqAtStart = wipeSeqRef.current;
      const authEpochAtStart = authEpochRef.current;

      // Deduplicate concurrent passive refreshes for the same trip (e.g. probe + live listener / broadcast)
      // when standard cached/activity-skipped options and session/route/wipe epochs all match. Callers joining
      // an older in-flight run receive `completedFreshRead: false` so Trigger 3 / broadcast / probe know the
      // read may predate their event.
      const dedupeAllowed = !options?.includeActivity && !options?.bypassLedgerCache;
      if (dedupeAllowed) {
        const existing = inFlightPassiveTripRefreshRef.current.get(tripId);
        if (
          existing &&
          existing.refreshSeq === refreshSeqAtStart &&
          existing.routeSeq === routeSeqAtStart &&
          existing.wipeSeq === wipeSeqAtStart &&
          existing.authEpoch === authEpochAtStart
        ) {
          const joined = existing.promise.then((res) => ({
            committed: res.committed,
            completedFreshRead: false,
          }));
          return options?.rethrowOnError
            ? joined
            : joined.catch(() => ({ committed: false, completedFreshRead: false }));
        }
      }

      const workspaceGen = ++workspaceGenRef.current;
      const tripsGen = ++tripsGenRef.current;

      const run = (async (): Promise<PassiveRefreshOutcome> => {
        passiveRefreshCountRef.current += 1;
        setIsPassiveRefreshing(true);
        try {
          const fetchedWs = await repository.getTripWorkspace(tripId, {
            includeActivity: Boolean(options?.includeActivity),
            bypassLedgerCache: Boolean(options?.bypassLedgerCache),
          });

          if (
            !isMountedRef.current ||
            isNoSessionNow() ||
            authTransitionInFlightRef.current ||
            refreshSeqRef.current !== refreshSeqAtStart ||
            routeSeqRef.current !== routeSeqAtStart ||
            wipeSeqRef.current !== wipeSeqAtStart ||
            authEpochRef.current !== authEpochAtStart ||
            activeTripIdRef.current !== tripId ||
            workspaceGen <= lastCommittedWorkspaceGenRef.current
          ) {
            return { committed: false, completedFreshRead: false };
          }

          if (fetchedWs.fromCache === true) {
            return { committed: false, completedFreshRead: false };
          }

          const prevWs = activeWorkspaceRef.current;
          const nextWs = preserveActivityIfSkipped(fetchedWs, prevWs);
          if (!hasWorkspaceMeaningfulChange(prevWs, nextWs)) {
            return { committed: false, completedFreshRead: true };
          }

          const updatedOverview = buildOverviewFromWorkspace(nextWs);
          const nextTrips = spliceTripOverviewList(rawTripsRef.current, updatedOverview);
          const resolvedUid = accountRef.current.uid || repository.getCurrentUid();
          let nextInboxPointers: StoredInboxPointer[] | null = null;
          if (resolvedUid && wipeSeqAtStart === wipeSeqRef.current) {
            const synthesized = synthesizeInboxCandidatesFromTrips({
              uid: resolvedUid,
              trips: [updatedOverview],
              workspace: nextWs,
              prefs: notificationPrefsRef.current,
            });
            nextInboxPointers =
              synthesized.length > 0
                ? await upsertInboxPointers(synthesized).catch((): StoredInboxPointer[] => [])
                : await listInboxPointers().catch((): StoredInboxPointer[] => []);
          }

          await commitTripOutboxRead(tripId, wipeSeqAtStart, authEpochAtStart);

          if (
            !isMountedRef.current ||
            isNoSessionNow() ||
            authTransitionInFlightRef.current ||
            refreshSeqRef.current !== refreshSeqAtStart ||
            routeSeqRef.current !== routeSeqAtStart ||
            wipeSeqRef.current !== wipeSeqAtStart ||
            authEpochRef.current !== authEpochAtStart ||
            activeTripIdRef.current !== tripId ||
            workspaceGen <= lastCommittedWorkspaceGenRef.current
          ) {
            return { committed: false, completedFreshRead: false };
          }

          lastCommittedWorkspaceGenRef.current = workspaceGen;
          activeWorkspaceRef.current = nextWs;
          setActiveWorkspace(nextWs);
          if (tripsGen > lastCommittedTripsGenRef.current) {
            lastCommittedTripsGenRef.current = tripsGen;
            rawTripsRef.current = nextTrips;
            setRawTrips(nextTrips);
          }
          if (nextInboxPointers !== null) {
            const resolvedPointers = nextInboxPointers;
            setStoredInboxPointers((prev) =>
              prev.length === 0 && resolvedPointers.length === 0 ? prev : resolvedPointers,
            );
          }
          updateLastSyncTimestamp();
          triggerPassiveUpdatedCue();
          return { committed: true, completedFreshRead: true };
          // R2-07 / R2-3 invariant: passive errors NEVER null activeWorkspace or set workspaceError;
          // letting the shared internal promise reject lets each deduplicated caller apply its own
          // `rethrowOnError` policy independently.
        } finally {
          passiveRefreshCountRef.current = Math.max(0, passiveRefreshCountRef.current - 1);
          if (isMountedRef.current) {
            setIsPassiveRefreshing(passiveRefreshCountRef.current > 0);
          }
        }
      })();

      if (dedupeAllowed) {
        inFlightPassiveTripRefreshRef.current.set(tripId, {
          promise: run,
          refreshSeq: refreshSeqAtStart,
          routeSeq: routeSeqAtStart,
          wipeSeq: wipeSeqAtStart,
          authEpoch: authEpochAtStart,
        });
      }
      const callerPromise = options?.rethrowOnError
        ? run
        : run.catch(() => ({ committed: false, completedFreshRead: false }));
      try {
        return await callerPromise;
      } finally {
        if (dedupeAllowed && inFlightPassiveTripRefreshRef.current.get(tripId)?.promise === run) {
          inFlightPassiveTripRefreshRef.current.delete(tripId);
        }
      }
    },
    [commitTripOutboxRead, isNoSessionNow, repository, triggerPassiveUpdatedCue, updateLastSyncTimestamp],
  );

  const passiveRefreshActiveTrip = useCallback(
    async (options?: {
      includeActivity?: boolean;
      bypassLedgerCache?: boolean;
      rethrowOnError?: boolean;
    }): Promise<boolean> => {
      const outcome = await passiveRefreshActiveTripDetailed(options);
      return outcome.committed;
    },
    [passiveRefreshActiveTripDetailed],
  );

  const passiveRefreshHomeTrips = useCallback(
    async (options?: { rethrowOnError?: boolean }): Promise<boolean> => {
    if (isNoSessionNow() || authTransitionInFlightRef.current) {
      return false;
    }
    const uidNow = accountRef.current.uid || repository.getCurrentUid();
    if (!uidNow) {
      return false;
    }
    const refreshSeqAtStart = refreshSeqRef.current;
    const wipeSeqAtStart = wipeSeqRef.current;
    const authEpochAtStart = authEpochRef.current;
    const tripsGen = ++tripsGenRef.current;
    const shouldCheckRequests =
      typeof repository.listMyTripRequests === 'function' &&
      !accountRef.current.isAnonymous &&
      myTripRequestsRef.current.some((r) => r.status === 'pending');

    passiveRefreshCountRef.current += 1;
    setIsPassiveRefreshing(true);
    try {
      const [tripsRead, nextRequests] = await Promise.all([
        readJoinedTripsWithMeta(),
        shouldCheckRequests && repository.listMyTripRequests
          ? repository.listMyTripRequests().catch(() => null)
          : Promise.resolve(null),
      ]);

      if (
        !isMountedRef.current ||
        isNoSessionNow() ||
        authTransitionInFlightRef.current ||
        refreshSeqRef.current !== refreshSeqAtStart ||
        wipeSeqRef.current !== wipeSeqAtStart ||
        authEpochRef.current !== authEpochAtStart ||
        tripsGen <= lastCommittedTripsGenRef.current
      ) {
        return false;
      }

      const preserveServerTripsOverCache =
        tripsRead.source === 'cache' &&
        tripsReadRef.current.uid === uidNow &&
        tripsReadRef.current.source === 'server';
      const tripsChanged =
        !preserveServerTripsOverCache &&
        hasJoinedTripsMeaningfulChange(rawTripsRef.current, tripsRead.trips);
      const requestsChanged =
        nextRequests !== null &&
        (nextRequests.length !== myTripRequestsRef.current.length ||
          nextRequests.some(
            (r, idx) =>
              r.id !== myTripRequestsRef.current[idx]?.id ||
              r.status !== myTripRequestsRef.current[idx]?.status ||
              r.updatedAtIso !== myTripRequestsRef.current[idx]?.updatedAtIso,
          ));

      if (!tripsChanged && !requestsChanged) {
        // Even when trip contents are unchanged, a confirmed server read clears a prior
        // cached/error tripsReadState so SyncStatusBar exits the degraded state cleanly.
        if (
          tripsRead.source === 'server' &&
          (tripsReadRef.current.uid !== uidNow || tripsReadRef.current.source !== 'server')
        ) {
          const confirmedRead = { uid: uidNow, source: 'server' as const };
          tripsReadRef.current = confirmedRead;
          setTripsReadState((prev) =>
            prev.uid === confirmedRead.uid && prev.source === confirmedRead.source
              ? prev
              : confirmedRead,
          );
          updateLastSyncTimestamp();
        }
        return false;
      }

      let nextInboxPointers: StoredInboxPointer[] | null = null;
      if (tripsChanged && uidNow && wipeSeqAtStart === wipeSeqRef.current) {
        const synthesized = synthesizeInboxCandidatesFromTrips({
          uid: uidNow,
          trips: tripsRead.trips,
          workspace: activeWorkspaceRef.current,
          prefs: notificationPrefsRef.current,
        });
        nextInboxPointers =
          synthesized.length > 0
            ? await withTimeout(
                upsertInboxPointers(synthesized),
                INBOX_IDB_TIMEOUT_MS,
                'Inbox upsert timed out',
              ).catch((): StoredInboxPointer[] => [])
            : await withTimeout(
                listInboxPointers(),
                INBOX_IDB_TIMEOUT_MS,
                'Inbox read timed out',
              ).catch((): StoredInboxPointer[] => []);
      }

      if (
        !isMountedRef.current ||
        isNoSessionNow() ||
        authTransitionInFlightRef.current ||
        refreshSeqRef.current !== refreshSeqAtStart ||
        wipeSeqRef.current !== wipeSeqAtStart ||
        authEpochRef.current !== authEpochAtStart ||
        tripsGen <= lastCommittedTripsGenRef.current
      ) {
        return false;
      }

      if (tripsChanged) {
        lastCommittedTripsGenRef.current = tripsGen;
        rawTripsRef.current = tripsRead.trips;
        setRawTrips(tripsRead.trips);
        const nextRead = { uid: uidNow, source: tripsRead.source };
        tripsReadRef.current = nextRead;
        setTripsReadState((prev) =>
          prev.uid === nextRead.uid && prev.source === nextRead.source ? prev : nextRead,
        );
      }
      if (requestsChanged && nextRequests !== null) {
        myTripRequestsRef.current = nextRequests;
        setMyTripRequests(nextRequests);
      }
      if (nextInboxPointers !== null) {
        const resolvedPointers = nextInboxPointers;
        setStoredInboxPointers((prev) =>
          prev.length === 0 && resolvedPointers.length === 0 ? prev : resolvedPointers,
        );
      }
      if (tripsRead.source === 'server') {
        updateLastSyncTimestamp();
      }
      const hasServerChange = (tripsChanged && tripsRead.source === 'server') || requestsChanged;
      if (!hasServerChange) {
        return false;
      }
      triggerPassiveUpdatedCue();
      return true;
    } catch (err: unknown) {
      if (options?.rethrowOnError) {
        throw err;
      }
      return false;
    } finally {
      passiveRefreshCountRef.current = Math.max(0, passiveRefreshCountRef.current - 1);
      if (isMountedRef.current) {
        setIsPassiveRefreshing(passiveRefreshCountRef.current > 0);
      }
    }
  }, [
    isNoSessionNow,
    readJoinedTripsWithMeta,
    repository,
    triggerPassiveUpdatedCue,
    updateLastSyncTimestamp,
  ]);

  const retryBoot = useCallback(async () => {
    if (isNoSessionNow()) {
      return;
    }
    if (inFlightRetryBootRef.current) {
      await inFlightRetryBootRef.current;
      return;
    }
    if (bootPhaseRef.current === 'booting' && inFlightRefreshRef.current) {
      await inFlightRefreshRef.current;
      return;
    }
    const wasDegraded = bootPhaseRef.current === 'degraded';
    const retryPromise = (async () => {
      if (
        isMountedRef.current &&
        bootPhaseRef.current !== 'ready' &&
        rawTripsRef.current.length === 0 &&
        myTripRequestsRef.current.length === 0 &&
        accountRef.current.isPlatformAdmin !== true
      ) {
        bootPhaseRef.current = 'booting';
        setBootPhase('booting');
      }
      if (!hasFreshActiveWrite() && !isSyncingRef.current) {
        // Invalidate any stale pre-retry cold-boot refresh before resetting the network
        refreshSeqRef.current += 1;
        await repository.recoverConnection?.().catch(() => false);
        if (!isMountedRef.current || isNoSessionNow()) {
          return;
        }
        setBootTimerEpoch((n) => n + 1);
      }
      try {
        await withTimeout(
          refreshStateForTripIds(undefined, {
            bypassLedgerCache: true,
            forceAdminCheck: true,
          }),
          BOOT_TIMEOUT_MS,
          'Boot retry timed out',
        );
      } catch (err: unknown) {
        const retryErrOutcome = classifyDiagnosticOutcome(err);
        if (retryErrOutcome === 'timeout') {
          recordSyncStage(
            'boot_timeout',
            'timeout',
            BOOT_TIMEOUT_MS,
            extractSafeDiagnosticErrorCode(err),
          );
        }
        if (isMountedRef.current && bootPhaseRef.current === 'booting' && !isNoSessionNow()) {
          if (accountStatusRef.current === 'unresolved') {
            accountStatusRef.current = 'failed';
            setAccountStatus('failed');
          }
          bootPhaseRef.current = 'degraded';
          setBootPhase('degraded');
        }
        return;
      }
      if (
        wasDegraded &&
        isMountedRef.current &&
        !isNoSessionNow() &&
        bootPhaseRef.current === 'ready'
      ) {
        const pending = await getAllOutboxMutations().catch((): OutboxMutation[] => []);
        if (!isMountedRef.current || isNoSessionNow()) {
          return;
        }
        if (pending.some((m) => m.status === 'queued' || m.status === 'syncing')) {
          void syncNowRef.current?.();
        }
      }
    })();
    inFlightRetryBootRef.current = retryPromise;
    try {
      await retryPromise;
    } finally {
      if (inFlightRetryBootRef.current === retryPromise) {
        inFlightRetryBootRef.current = null;
      }
    }
  }, [hasFreshActiveWrite, isNoSessionNow, refreshStateForTripIds, repository]);

  // Bound cold boot by BOOT_TIMEOUT_MS (~12s) so hung cloud/network boot transitions to Degraded Home
  useEffect(() => {
    if (
      !supportsAccountLinking ||
      bootPhase !== 'booting' ||
      isWipedSession ||
      authRevokedNoSession ||
      isWiping ||
      authTransition
    ) {
      return;
    }
    const timer = setTimeout(() => {
      if (!isMountedRef.current || bootPhaseRef.current !== 'booting' || isNoSessionNow()) {
        return;
      }
      if (accountStatusRef.current === 'unresolved') {
        accountStatusRef.current = 'failed';
        setAccountStatus('failed');
      }
      recordSyncStage('boot_timeout', 'timeout', BOOT_TIMEOUT_MS);
      bootPhaseRef.current = 'degraded';
      setBootPhase('degraded');
    }, BOOT_TIMEOUT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [
    authRevokedNoSession,
    authTransition,
    bootPhase,
    bootTimerEpoch,
    isNoSessionNow,
    isWipedSession,
    isWiping,
    supportsAccountLinking,
  ]);

  const resolveInviteAccountContext = useCallback(
    async (
      wipeSeq: number,
      routeSeq: number,
    ): Promise<{ ok: true } | { ok: false; error: unknown }> => {
      if (!supportsAccountLinking || isWipedNoSession()) {
        accountStatusRef.current = 'resolved';
        setAccountStatus('resolved');
        return { ok: true };
      }
      if (
        accountStatusRef.current === 'resolved' &&
        !isNoSessionNow() &&
        Boolean(accountRef.current.uid)
      ) {
        void refreshStateForTripIds().catch(() => undefined);
        return { ok: true };
      }

      const hadPriorSessionAtStart =
        hadPriorSessionRef.current ||
        Boolean(
          accountRef.current.uid ||
            repository.getCurrentUid() ||
            repository.hasPersistedSignedInSession?.(),
        );
      try {
        const status = await withTimeout(
          repository.getAccountStatus(),
          INVITE_ACCOUNT_TIMEOUT_MS,
          'Invite account resolution timed out',
        );
        if (
          !isMountedRef.current ||
          wipeSeq !== wipeSeqRef.current ||
          routeSeq !== routeSeqRef.current
        ) {
          return { ok: true };
        }
        if (status.uid) {
          hadPriorSessionRef.current = true;
          updateAuthRevokedNoSession(false);
        }
        const resolvedAccount: SyncAccountStatus = {
          ...status,
          email: status.email ?? null,
        };
        accountRef.current = resolvedAccount;
        setAccount(resolvedAccount);
        accountStatusRef.current = 'resolved';
        setAccountStatus('resolved');

        const pendingMarker =
          status.uid && !status.isAnonymous ? readPendingGuestTripsMarker(status.uid) : null;
        if (pendingMarker) {
          await withTimeout(
            refreshStateForTripIds(),
            INVITE_ACCOUNT_TIMEOUT_MS,
            'Pending guest transfer recovery timed out',
          );
        } else {
          void refreshStateForTripIds().catch(() => undefined);
        }
        return { ok: true };
      } catch (err: unknown) {
        if (
          !isMountedRef.current ||
          wipeSeq !== wipeSeqRef.current ||
          routeSeq !== routeSeqRef.current
        ) {
          return { ok: true };
        }
        const isRevocationError =
          err instanceof SyncEngineError &&
          (err.code === 'AUTH_ERROR' || err.code === 'ACCOUNT_DISABLED');
        if (isRevocationError && hadPriorSessionAtStart) {
          updateAuthRevokedNoSession(true);
          const emptyAccount: SyncAccountStatus = {
            uid: '',
            isAnonymous: true,
            linkedProvider: null,
            displayName: '',
            email: null,
          };
          accountRef.current = emptyAccount;
          setAccount(emptyAccount);
          accountStatusRef.current = 'resolved';
          setAccountStatus('resolved');
          return { ok: true };
        }
        accountStatusRef.current = 'failed';
        setAccountStatus('failed');
        return { ok: false, error: err };
      }
    },
    [
      isNoSessionNow,
      isWipedNoSession,
      refreshStateForTripIds,
      repository,
      supportsAccountLinking,
      updateAuthRevokedNoSession,
    ],
  );

  const retryPendingInviteAccountResolution = useCallback(async () => {
    const activeInv = pendingInviteRef.current;
    if (!activeInv) return;
    const wipeSeq = wipeSeqRef.current;
    const routeSeq = routeSeqRef.current;
    setPendingInvite((cur) =>
      cur && cur.tripId === activeInv.tripId
        ? { ...cur, loading: true, accountResolveError: null }
        : cur,
    );
    const outcome = await resolveInviteAccountContext(wipeSeq, routeSeq);
    if (
      !isMountedRef.current ||
      wipeSeq !== wipeSeqRef.current ||
      routeSeq !== routeSeqRef.current
    ) {
      return;
    }
    setPendingInvite((cur) =>
      cur && cur.tripId === activeInv.tripId
        ? {
            ...cur,
            loading: false,
            accountResolveError: outcome.ok ? null : outcome.error,
          }
        : cur,
    );
  }, [resolveInviteAccountContext]);

  const handleParsedLocation = useCallback(async (fromHashChange = false) => {
    if (typeof window === 'undefined') return;
    const seq = ++routeSeqRef.current;
    const parsed = consumeLocationRoute(window);
    const stashedInvite =
      parsed.kind === 'trip' && !isDemoTripId(parsed.tripId)
        ? readPendingInviteSession(parsed.tripId)
        : null;
    const effectiveRoute = stashedInvite
      ? {
          kind: 'invite' as const,
          tripId: stashedInvite.tripId,
          inviteSecret: stashedInvite.inviteSecret,
        }
      : parsed;

    if (effectiveRoute.kind === 'invite') {
      const wasWiped = wipedSessionRef.current;
      const wasRevoked = authRevokedNoSessionRef.current;
      const hadPriorSessionAtInvite =
        wasRevoked ||
        hadPriorSessionRef.current ||
        Boolean(
          accountRef.current.uid ||
            repository.getCurrentUid() ||
            repository.hasPersistedSignedInSession?.(),
        );
      updateWipedSession(false);
      updateAuthRevokedNoSession(false);
      if (wasWiped || wasRevoked) {
        setAuthSubEpoch((n) => n + 1);
      }
      const { tripId, inviteSecret } = effectiveRoute;
      const wipeSeq = wipeSeqRef.current;
      const existingInvite = pendingInviteRef.current;
      const nextLoadingInvite: PendingInviteState =
        existingInvite &&
        existingInvite.tripId === tripId &&
        existingInvite.inviteSecret === inviteSecret &&
        existingInvite.preview
          ? existingInvite
          : {
              tripId,
              inviteSecret,
              preview: null,
              loading: true,
              error: null,
              previewRefreshError: null,
              accountResolveError: null,
              accountSwitchError: null,
              accountSwitchPartialWipe: false,
              phase: 'preview',
            };
      pendingInviteRef.current = nextLoadingInvite;
      setPendingInvite(nextLoadingInvite);
      const previewPromise = repository.previewInvite(tripId, inviteSecret);
      const accountPromise = resolveInviteAccountContext(wipeSeq, seq);
      const inviteAuthEpoch = authEpochRef.current;
      const inviteOutboxSeqSnapshot = new Map<string, number>(outboxReadSeqByTripRef.current);
      const localOutboxPromise = readAllOutboxOrNull();
      try {
        const preview = await previewPromise;
        if (!isMountedRef.current || seq !== routeSeqRef.current || wipeSeq !== wipeSeqRef.current) return;
        const [accountOutcome, localOutbox] = await Promise.all([
          accountPromise,
          localOutboxPromise,
        ]);
        if (!isMountedRef.current || seq !== routeSeqRef.current || wipeSeq !== wipeSeqRef.current) return;
        if (localOutbox && localOutbox.length > 0 && !isNoSessionNow()) {
          const grouped: Record<string, OutboxMutation[]> = {};
          for (const mut of localOutbox) {
            if (isDemoTripId(mut.tripId)) continue;
            const bucket = grouped[mut.tripId] ?? [];
            bucket.push(mut);
            grouped[mut.tripId] = bucket;
          }
          if (Object.keys(grouped).length > 0) {
            commitGroupedOutboxSnapshot(grouped, inviteOutboxSeqSnapshot, wipeSeq, inviteAuthEpoch);
          }
        }
        setPendingInvite({
          tripId,
          inviteSecret,
          preview,
          loading: false,
          error: null,
          previewRefreshError: null,
          accountResolveError: accountOutcome.ok ? null : accountOutcome.error,
          accountSwitchError: null,
          accountSwitchPartialWipe: false,
          phase: 'preview',
        });
      } catch (err: unknown) {
        // Never block existing previewInvite error waiting on account resolution
        void accountPromise.catch(() => undefined);
        if (!isMountedRef.current || seq !== routeSeqRef.current || wipeSeq !== wipeSeqRef.current) return;
        const isRevocationError =
          err instanceof SyncEngineError &&
          (err.code === 'AUTH_ERROR' || err.code === 'ACCOUNT_DISABLED');
        if (isRevocationError && hadPriorSessionAtInvite) {
          updateAuthRevokedNoSession(true);
          const emptyAccount: SyncAccountStatus = {
            uid: '',
            isAnonymous: true,
            linkedProvider: null,
            displayName: '',
            email: null,
          };
          accountRef.current = emptyAccount;
          setAccount(emptyAccount);
          markAccountStatusResolved();
          setPendingInvite({
            tripId,
            inviteSecret,
            preview: null,
            loading: false,
            error: null,
            previewRefreshError: null,
            accountResolveError: null,
            accountSwitchError: null,
            accountSwitchPartialWipe: false,
            phase: 'session-revoked',
          });
          return;
        }
        setPendingInvite({
          tripId,
          inviteSecret,
          preview: null,
          loading: false,
          error: err ?? 'Invalid invite link',
          previewRefreshError: null,
          accountResolveError: null,
          phase: 'preview',
        });
      }
      return;
    }

    if (effectiveRoute.kind === 'expense') {
      if (isDemoTripId(effectiveRoute.tripId)) {
        const ws = buildDemoTripWorkspace(localeRef.current, repository.getCurrentUid());
        activeTripIdRef.current = effectiveRoute.tripId;
        setActiveTripId(effectiveRoute.tripId);
        activeWorkspaceRef.current = ws;
        setActiveWorkspace(ws);
        setWorkspaceError(null);
        setFocusedExpenseId(effectiveRoute.expenseId);
        await refreshStateForTripIds(effectiveRoute.tripId);
        return;
      }
      if (isNoSessionNow()) {
        const denied: DeniedDeepLinkState = {
          tripId: effectiveRoute.tripId,
          expenseId: effectiveRoute.expenseId,
        };
        deniedDeepLinkRef.current = denied;
        setDeniedDeepLink(denied);
        activeTripIdRef.current = null;
        setActiveTripId(null);
        activeWorkspaceRef.current = null;
        setActiveWorkspace(null);
        setWorkspaceError(null);
        setFocusedExpenseId(null);
        setBrowserTripHash(null);
        return;
      }
      activeTripIdRef.current = effectiveRoute.tripId;
      setActiveTripId(effectiveRoute.tripId);
      setWorkspaceError(null);
      const routeWipeSeq = wipeSeqRef.current;
      try {
        const ws = await withTimeout(
          repository.getTripWorkspace(effectiveRoute.tripId),
          POST_MUTATION_REFRESH_TIMEOUT_MS,
          'Trip workspace load timed out',
        );
        if (!isMountedRef.current || seq !== routeSeqRef.current || routeWipeSeq !== wipeSeqRef.current) return;
        await commitTripOutboxRead(effectiveRoute.tripId, routeWipeSeq, authEpochRef.current);
        if (!isMountedRef.current || seq !== routeSeqRef.current || routeWipeSeq !== wipeSeqRef.current) return;
        const pendingId =
          consumePendingExpenseDeepLink(effectiveRoute.tripId) ?? effectiveRoute.expenseId;
        activeTripIdRef.current = effectiveRoute.tripId;
        setActiveTripId(effectiveRoute.tripId);
        activeWorkspaceRef.current = ws;
        setActiveWorkspace(ws);
        setWorkspaceError(null);
        setFocusedExpenseId(pendingId);
        dismissDeniedDeepLink();
        await refreshStateForTripIds(effectiveRoute.tripId);
      } catch (err: unknown) {
        if (!isMountedRef.current || seq !== routeSeqRef.current) return;
        const isRevokedAuthError =
          err instanceof SyncEngineError &&
          (err.code === 'AUTH_ERROR' || err.code === 'ACCOUNT_DISABLED') &&
          (hadPriorSessionRef.current ||
            Boolean(
              accountRef.current.uid ||
                repository.getCurrentUid() ||
                repository.hasPersistedSignedInSession?.(),
            ));
        if (isTerminalAccessError(err) || isRevokedAuthError) {
          const denied: DeniedDeepLinkState = {
            tripId: effectiveRoute.tripId,
            expenseId: effectiveRoute.expenseId,
          };
          deniedDeepLinkRef.current = denied;
          setDeniedDeepLink(denied);
          activeTripIdRef.current = null;
          setActiveTripId(null);
          activeWorkspaceRef.current = null;
          setActiveWorkspace(null);
          setWorkspaceError(null);
          setFocusedExpenseId(null);
          setBrowserTripHash(null);
          await refreshStateForTripIds(null);
        } else {
          // Persist pendingExpenseId only on transient errors so retry restores the deep link
          savePendingExpenseDeepLink(effectiveRoute.tripId, effectiveRoute.expenseId);
          activeTripIdRef.current = effectiveRoute.tripId;
          setActiveTripId(effectiveRoute.tripId);
          setWorkspaceError(err);
        }
      }
      return;
    }

    if (effectiveRoute.kind === 'trip') {
      if (isDemoTripId(effectiveRoute.tripId)) {
        const ws = buildDemoTripWorkspace(localeRef.current, repository.getCurrentUid());
        activeTripIdRef.current = effectiveRoute.tripId;
        setActiveTripId(effectiveRoute.tripId);
        activeWorkspaceRef.current = ws;
        setActiveWorkspace(ws);
        setWorkspaceError(null);
        await refreshStateForTripIds(effectiveRoute.tripId);
        return;
      }
      if (isNoSessionNow()) {
        const denied: DeniedDeepLinkState = { tripId: effectiveRoute.tripId };
        deniedDeepLinkRef.current = denied;
        setDeniedDeepLink(denied);
        activeTripIdRef.current = null;
        setActiveTripId(null);
        activeWorkspaceRef.current = null;
        setActiveWorkspace(null);
        setWorkspaceError(null);
        setFocusedExpenseId(null);
        setBrowserTripHash(null);
        return;
      }
      activeTripIdRef.current = effectiveRoute.tripId;
      setActiveTripId(effectiveRoute.tripId);
      setWorkspaceError(null);
      const routeWipeSeq = wipeSeqRef.current;
      try {
        const ws = await withTimeout(
          repository.getTripWorkspace(effectiveRoute.tripId),
          POST_MUTATION_REFRESH_TIMEOUT_MS,
          'Trip workspace load timed out',
        );
        if (!isMountedRef.current || seq !== routeSeqRef.current || routeWipeSeq !== wipeSeqRef.current) return;
        await commitTripOutboxRead(effectiveRoute.tripId, routeWipeSeq, authEpochRef.current);
        if (!isMountedRef.current || seq !== routeSeqRef.current || routeWipeSeq !== wipeSeqRef.current) return;
        const resumedExpenseId = consumePendingExpenseDeepLink(effectiveRoute.tripId);
        activeTripIdRef.current = effectiveRoute.tripId;
        setActiveTripId(effectiveRoute.tripId);
        activeWorkspaceRef.current = ws;
        setActiveWorkspace(ws);
        setWorkspaceError(null);
        if (resumedExpenseId) {
          setFocusedExpenseId(resumedExpenseId);
        }
        dismissDeniedDeepLink();
        await refreshStateForTripIds(effectiveRoute.tripId);
      } catch (err: unknown) {
        if (!isMountedRef.current || seq !== routeSeqRef.current) return;
        const isRevokedAuthError =
          err instanceof SyncEngineError &&
          (err.code === 'AUTH_ERROR' || err.code === 'ACCOUNT_DISABLED') &&
          (hadPriorSessionRef.current ||
            Boolean(
              accountRef.current.uid ||
                repository.getCurrentUid() ||
                repository.hasPersistedSignedInSession?.(),
            ));
        if (isTerminalAccessError(err) || isRevokedAuthError) {
          const denied: DeniedDeepLinkState = { tripId: effectiveRoute.tripId };
          deniedDeepLinkRef.current = denied;
          setDeniedDeepLink(denied);
          activeTripIdRef.current = null;
          setActiveTripId(null);
          activeWorkspaceRef.current = null;
          setActiveWorkspace(null);
          setWorkspaceError(null);
          setBrowserTripHash(null);
          await refreshStateForTripIds(null);
        } else {
          activeTripIdRef.current = effectiveRoute.tripId;
          setActiveTripId(effectiveRoute.tripId);
          setWorkspaceError(err);
        }
      }
      return;
    }

    clearPendingInviteSession();
    setPendingInvite((prev) => (prev === null ? prev : null));
    if (fromHashChange && window.location.hash !== '#/account') {
      activeTripIdRef.current = null;
      setActiveTripId(null);
      activeWorkspaceRef.current = null;
      setActiveWorkspace(null);
      setFocusedExpenseId(null);
      await refreshStateForTripIds(null);
      return;
    }
    await refreshStateForTripIds();
  }, [
    commitGroupedOutboxSnapshot,
    commitTripOutboxRead,
    dismissDeniedDeepLink,
    isNoSessionNow,
    markAccountStatusResolved,
    readAllOutboxOrNull,
    refreshStateForTripIds,
    repository,
    resolveInviteAccountContext,
    updateAuthRevokedNoSession,
    updateWipedSession,
  ]);

  useEffect(() => {
    void handleParsedLocation(false);

    const onHashChange = (event: HashChangeEvent) => {
      if (window.location.hash === '#/account') {
        return;
      }
      if (event.newURL) {
        try {
          const parsedHash = new URL(event.newURL, window.location.href).hash;
          if (parsedHash === '#/account' || parsedHash.startsWith('#/account?')) {
            return;
          }
        } catch {
          // Malformed URL falls through to normal location parsing
        }
      }
      if (window.location.hash === '' && consumeAccountHashStripEcho()) {
        return;
      }
      clearConsumedAccountHashGuard();
      void handleParsedLocation(true);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [handleParsedLocation]);

  const runSyncNowInternal = useCallback(
    async (syncOptions?: {
      bypassLedgerCache?: boolean;
      ignoreUnrelatedTripDrainErrors?: boolean;
    }): Promise<'ok' | 'failed' | 'busy' | 'skipped'> => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return 'skipped';
      }
      if (isNoSessionNow()) {
        return 'skipped';
      }
      if (
        repository.mode === 'firebase' &&
        accountRef.current.uid === '' &&
        !repository.getCurrentUid()
      ) {
        return 'skipped';
      }
      if (authTransitionInFlightRef.current) {
        return 'skipped';
      }
      if (isSyncingRef.current) {
        return 'busy';
      }
      const syncWipeSeq = wipeSeqRef.current;
      const syncAuthEpoch = authEpochRef.current;
      const activeTripAtStart = activeTripIdRef.current;
      let resultStatus: 'ok' | 'failed' | 'skipped' = 'failed';
      let drainedTripIdsForFallback: Set<string> = new Set();
      isSyncingRef.current = true;
      setIsSyncing(true);
      try {
        await trackAsyncOp(
          async () => {
            const signedInTripIdSet = new Set(rawTripsRef.current.map((t) => t.trip.id));
            const activePendingSource =
              pendingAnonymousTransferRef.current ??
              readPendingGuestTripsMarker(accountRef.current.uid || repository.getCurrentUid());
            const unmergedGuestOnlyIds = new Set<string>(
              activePendingSource
                ? activePendingSource.guestTrips
                    .map((g) => g.tripId)
                    .filter((tId) => !signedInTripIdSet.has(tId))
                : [],
            );
            const allOutbox = await readAllOutboxOrNull();
            const idsToDrain = new Set<string>();
            if (allOutbox !== null) {
              for (const mut of allOutbox) {
                if (!isDemoTripId(mut.tripId) && !unmergedGuestOnlyIds.has(mut.tripId)) {
                  idsToDrain.add(mut.tripId);
                }
              }
            } else {
              for (const j of rawTripsRef.current) {
                if (!isDemoTripId(j.trip.id) && !unmergedGuestOnlyIds.has(j.trip.id)) {
                  idsToDrain.add(j.trip.id);
                }
              }
              if (
                activeTripIdRef.current &&
                !isDemoTripId(activeTripIdRef.current) &&
                !unmergedGuestOnlyIds.has(activeTripIdRef.current)
              ) {
                idsToDrain.add(activeTripIdRef.current);
              }
            }
            drainedTripIdsForFallback = idsToDrain;

            let relevantDrainFailed = false;
            if (idsToDrain.size > 0) {
              const drainToken = { startedAtMs: Date.now() };
              activeWriteTokensRef.current.add(drainToken);
              try {
                for (const tId of idsToDrain) {
                  const drainPromise = drainTripOutbox(tId, repository);
                  try {
                    const drainReport = await withTimeout(
                      drainPromise,
                      POST_SAVE_DRAIN_TIMEOUT_MS,
                      'Sync drain timed out',
                    );
                    if (
                      isMountedRef.current &&
                      syncWipeSeq === wipeSeqRef.current &&
                      syncAuthEpoch === authEpochRef.current &&
                      !isNoSessionNow() &&
                      drainReport.committedExpenses.length > 0
                    ) {
                      patchCommittedExpensesLocally(tId, drainReport.committedExpenses);
                    }
                    if (drainReport.errors.length > 0) {
                      if (
                        !syncOptions?.ignoreUnrelatedTripDrainErrors ||
                        !activeTripAtStart ||
                        activeTripAtStart === tId
                      ) {
                        relevantDrainFailed = true;
                      }
                    }
                  } catch (err: unknown) {
                    if (
                      !syncOptions?.ignoreUnrelatedTripDrainErrors ||
                      !activeTripAtStart ||
                      activeTripAtStart === tId
                    ) {
                      relevantDrainFailed = true;
                    }
                    if (classifyDiagnosticOutcome(err) === 'timeout') {
                      void drainPromise
                        .then((lateReport) => {
                          if (
                            !isMountedRef.current ||
                            syncWipeSeq !== wipeSeqRef.current ||
                            syncAuthEpoch !== authEpochRef.current ||
                            isNoSessionNow()
                          ) {
                            return;
                          }
                          if (lateReport.committedExpenses.length > 0) {
                            patchCommittedExpensesLocally(tId, lateReport.committedExpenses);
                          }
                          void refreshTripScopedAfterSave(tId, {
                            drainedOnline:
                              lateReport.committedCount > 0 || lateReport.conflictCount > 0,
                          }).catch(() => undefined);
                        })
                        .catch(() => undefined);
                    }
                    break;
                  }
                }
              } finally {
                activeWriteTokensRef.current.delete(drainToken);
              }
            }

            // Always run the bounded refresh after draining (even on partial/item-scoped drain errors)
            // so outbox counts, newly detected conflicts, evicted edits, and remote changes stay accurate.
            const refreshOutcome = await withTimeout(
              refreshStateForTripIds(
                undefined,
                syncOptions?.bypassLedgerCache !== undefined
                  ? { bypassLedgerCache: syncOptions.bypassLedgerCache }
                  : undefined,
              ),
              BOOT_TIMEOUT_MS,
              'Sync refresh timed out',
            );
            if (!refreshOutcome.committed) {
              // Superseded by a newer navigation or refresh: treat as neutral rather than failed.
              resultStatus = 'skipped';
              return;
            }
            const activeWorkspaceConfirmed =
              refreshOutcome.workspaceStatus === 'not_requested' ||
              refreshOutcome.workspaceStatus === 'server';
            const serverRefreshed =
              refreshOutcome.tripsSource === 'server' &&
              refreshOutcome.bootPhase !== 'degraded' &&
              activeWorkspaceConfirmed;
            if (
              serverRefreshed &&
              !isNoSessionNow() &&
              syncWipeSeq === wipeSeqRef.current &&
              syncAuthEpoch === authEpochRef.current
            ) {
              updateLastSyncTimestamp();
            }
            resultStatus = serverRefreshed && !relevantDrainFailed ? 'ok' : 'failed';
          },
          { kind: 'read' },
        );
      } catch {
        if (drainedTripIdsForFallback.size > 0) {
          void commitAllTripsOutboxRead(
            drainedTripIdsForFallback,
            syncWipeSeq,
            syncAuthEpoch,
          ).catch(() => undefined);
        }
        return 'failed';
      } finally {
        isSyncingRef.current = false;
        if (isMountedRef.current) {
          setIsSyncing(false);
        }
      }
      return resultStatus;
    },
    [
      commitAllTripsOutboxRead,
      isNoSessionNow,
      patchCommittedExpensesLocally,
      readAllOutboxOrNull,
      refreshStateForTripIds,
      refreshTripScopedAfterSave,
      repository,
      trackAsyncOp,
      updateLastSyncTimestamp,
    ],
  );

  const syncNow = useCallback(
    async (syncOptions?: { bypassLedgerCache?: boolean }): Promise<void> => {
      const outcome = await runSyncNowInternal(syncOptions);
      if (outcome === 'failed') {
        showManualSyncFeedback('failed');
      } else if (outcome === 'ok' && isMountedRef.current) {
        setManualSyncFeedback((prev) => (prev === 'failed' ? null : prev));
      }
    },
    [runSyncNowInternal, showManualSyncFeedback],
  );
  syncNowRef.current = useCallback(async () => {
    await runSyncNowInternal();
  }, [runSyncNowInternal]);

  // Keep the BASE_URL-scoped own-commit BroadcastChannel active for the lifetime of SyncProvider
  // so sibling-tab outbox drains register immediately for safe re-anchoring and Trigger 3 echo suppression.
  useEffect(
    () =>
      subscribeOwnCommits((record) => {
        foregroundCoordinatorRef.current?.recordOwnTripBump(record.tripId, record.updatedAtIso);
      }),
    [],
  );

  // Clear in-memory own-commit records whenever the authenticated UID switches across accounts.
  // (lastSyncLabel & localStorage reset runs synchronously inside refreshStateForTripIds on uidChanged
  // so a passive post-render effect never clobbers the newly switched account's fresh timestamp.)
  const prevOwnCommitUidRef = useRef<string>(account.uid);
  useEffect(() => {
    if (prevOwnCommitUidRef.current && prevOwnCommitUidRef.current !== account.uid) {
      clearOwnCommittedRecords();
      inFlightPassiveTripRefreshRef.current.clear();
      foregroundCoordinatorRef.current?.reset();
    }
    prevOwnCommitUidRef.current = account.uid;
  }, [account.uid]);

  // Cross-tab manual sync cooldown listener (BASE_URL-scoped BroadcastChannel)
  useEffect(() => {
    if (typeof globalThis === 'undefined' || typeof globalThis.BroadcastChannel !== 'function') {
      return;
    }
    const manualSyncStorageKey = getManualSyncStorageKey();
    const manualSyncChannelName = getManualSyncChannelName();
    let channel: BroadcastChannel | null = null;
    try {
      channel = new globalThis.BroadcastChannel(manualSyncChannelName);
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as { type?: string; atMs?: number } | null;
        if (data?.type === 'manual-sync' && typeof data.atMs === 'number' && Number.isFinite(data.atMs)) {
          lastManualSyncMsRef.current = Math.max(lastManualSyncMsRef.current, data.atMs);
          try {
            window.sessionStorage.setItem(manualSyncStorageKey, String(lastManualSyncMsRef.current));
          } catch {
            // Ignore sessionStorage access errors
          }
        }
      };
    } catch {
      return;
    }
    return () => {
      try {
        channel?.close();
      } catch {
        // Ignore close errors
      }
    };
  }, []);

  const manualSyncNow = useCallback(async () => {
    if (isNoSessionNow()) {
      return;
    }
    if (!isOnlineRef.current || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return;
    }
    if (
      repository.mode === 'firebase' &&
      accountRef.current.uid === '' &&
      !repository.getCurrentUid()
    ) {
      return;
    }
    if (isSyncingRef.current || authTransitionInFlightRef.current) {
      return;
    }

    const manualSyncStorageKey = getManualSyncStorageKey();
    const manualSyncChannelName = getManualSyncChannelName();
    let lastAtMs = lastManualSyncMsRef.current;
    try {
      const storedMs = Number(window.sessionStorage.getItem(manualSyncStorageKey) || '0');
      if (Number.isFinite(storedMs) && storedMs > lastAtMs) {
        lastAtMs = storedMs;
      }
    } catch {
      // Ignore sessionStorage access errors
    }

    const nowMs = Date.now();
    const isDegradedOrHydrationUnconfirmed =
      bootPhaseRef.current === 'degraded' ||
      tripsReadRef.current.source !== 'server' ||
      (activeTripIdRef.current !== null &&
        activeWorkspaceRef.current?.trip.id !== activeTripIdRef.current) ||
      Boolean(activeWorkspaceRef.current?.fromCache);
    if (
      !isDegradedOrHydrationUnconfirmed &&
      lastAtMs > 0 &&
      nowMs - lastAtMs < MANUAL_SYNC_COOLDOWN_MS
    ) {
      showManualSyncFeedback('cooldown');
      return;
    }

    const syncOutcome = await runSyncNowInternal({
      bypassLedgerCache: true,
      ignoreUnrelatedTripDrainErrors: true,
    });
    if (syncOutcome === 'skipped' || syncOutcome === 'busy') {
      return;
    }
    if (syncOutcome !== 'ok') {
      showManualSyncFeedback('failed');
      return;
    }

    lastManualSyncMsRef.current = nowMs;
    try {
      window.sessionStorage.setItem(manualSyncStorageKey, String(nowMs));
    } catch {
      // Ignore sessionStorage access errors
    }
    if (typeof globalThis !== 'undefined' && typeof globalThis.BroadcastChannel === 'function') {
      try {
        const bc = new globalThis.BroadcastChannel(manualSyncChannelName);
        bc.postMessage({ type: 'manual-sync', atMs: nowMs });
        bc.close();
      } catch {
        // Ignore BroadcastChannel errors
      }
    }

    showManualSyncFeedback('updated');
  }, [isNoSessionNow, repository, runSyncNowInternal, showManualSyncFeedback]);

  const isNoSessionNowRef = useRef(isNoSessionNow);
  isNoSessionNowRef.current = isNoSessionNow;
  const retryBootRef = useRef(retryBoot);
  retryBootRef.current = retryBoot;
  const passiveRefreshActiveTripDetailedRef = useRef(passiveRefreshActiveTripDetailed);
  passiveRefreshActiveTripDetailedRef.current = passiveRefreshActiveTripDetailed;
  const passiveRefreshHomeTripsRef = useRef(passiveRefreshHomeTrips);
  passiveRefreshHomeTripsRef.current = passiveRefreshHomeTrips;
  const refreshAdminRequestsRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    const coordinator = new ForegroundRefreshCoordinator({
      isOnline: () =>
        isOnlineRef.current && (typeof navigator === 'undefined' || navigator.onLine),
      isVisible: () =>
        typeof document === 'undefined' || document.visibilityState !== 'hidden',
      isDegradedBoot: () => bootPhaseRef.current === 'degraded',
      canRunSession: () => {
        const pending = pendingAnonymousTransferRef.current;
        const hasLivePendingTransfer = Boolean(pending && !pending.isTokenExpired);
        const uid = accountRef.current.uid || repository.getCurrentUid();
        return (
          !isNoSessionNowRef.current() &&
          !authTransitionInFlightRef.current &&
          !hasLivePendingTransfer &&
          Boolean(uid)
        );
      },
      isCommitDeferred: () => conflictModalOpenRef.current || paymentModalOpenRef.current,
      getActiveTripId: () => activeTripIdRef.current,
      isDemoTrip: (tripId) => isDemoTripId(tripId),
      getActiveTripUpdatedAtIso: (tripId) => {
        const ws = activeWorkspaceRef.current;
        if (!ws || ws.trip.id !== tripId) return null;
        return ws.trip.updatedAtIso || null;
      },
      hasQueuedOutbox: async () => {
        const checkWipeSeq = wipeSeqRef.current;
        const checkAuthEpoch = authEpochRef.current;
        const seqSnapshot = new Map<string, number>(outboxReadSeqByTripRef.current);
        const allOutbox = (await readAllOutboxOrNull()) ?? [];
        if (allOutbox.length === 0) return false;
        const signedInTripIdSet = new Set(rawTripsRef.current.map((t) => t.trip.id));
        const activePendingSource =
          pendingAnonymousTransferRef.current ??
          readPendingGuestTripsMarker(accountRef.current.uid || repository.getCurrentUid());
        const unmergedGuestOnlyIds = new Set<string>(
          activePendingSource
            ? activePendingSource.guestTrips
                .map((g) => g.tripId)
                .filter((tId) => !signedInTripIdSet.has(tId))
            : [],
        );
        const eligible = allOutbox.filter(
          (mut) => !isDemoTripId(mut.tripId) && !unmergedGuestOnlyIds.has(mut.tripId),
        );
        const hasDrainable = eligible.some(
          (mut) => mut.status === 'queued' || mut.status === 'syncing',
        );
        if (hasDrainable) {
          return true;
        }
        // Reconcile any out-of-band/sibling-tab conflict markers from IndexedDB into React state
        // with zero Firestore reads so ConflictReviewModal stays reachable without active syncNow().
        if (eligible.some((mut) => mut.status === 'conflict') && isMountedRef.current) {
          const grouped: Record<string, OutboxMutation[]> = {};
          for (const mut of eligible) {
            const bucket = grouped[mut.tripId];
            if (bucket) {
              bucket.push(mut);
            } else {
              grouped[mut.tripId] = [mut];
            }
          }
          commitGroupedOutboxSnapshot(grouped, seqSnapshot, checkWipeSeq, checkAuthEpoch);
        }
        return false;
      },
      retryBoot: () => retryBootRef.current(),
      syncNow: async () => {
        if (syncNowRef.current) {
          await syncNowRef.current();
        }
      },
      probeTripVersion: async (tripId) => {
        if (typeof repository.probeTripVersion !== 'function') {
          return null;
        }
        return repository.probeTripVersion(tripId);
      },
      subscribeTripVersion:
        typeof repository.subscribeTripVersion === 'function'
          ? (tripId, onVersion, onError) =>
              repository.subscribeTripVersion!(tripId, onVersion, onError)
          : undefined,
      passiveRefreshActiveTrip: (opts) =>
        passiveRefreshActiveTripDetailedRef.current({ ...opts, rethrowOnError: true }),
      passiveRefreshHomeTrips: () =>
        passiveRefreshHomeTripsRef.current({ rethrowOnError: true }),
      refreshAdminQueue: async () => {
        if (refreshAdminRequestsRef.current) {
          await refreshAdminRequestsRef.current();
        }
      },
    });
    foregroundCoordinatorRef.current = coordinator;

    const handleOnline = () => {
      isOnlineRef.current = true;
      setIsOnline(true);
      void coordinator.onOnline();
    };
    const handleOffline = () => {
      isOnlineRef.current = false;
      setIsOnline(false);
      coordinator.onOffline();
    };
    const handleFocus = () => {
      void coordinator.onFocus();
    };
    const handleVisibilityChange = () => {
      void coordinator.onVisibilityChange();
    };
    const handleUserActivity = () => {
      coordinator.onUserActivity();
    };

    const unsubOwnBumps =
      typeof repository.subscribeOwnTripVersionBumps === 'function'
        ? repository.subscribeOwnTripVersionBumps(({ tripId, updatedAtIso }) => {
            coordinator.recordOwnTripBump(tripId, updatedAtIso);
          })
        : null;

    const activityEvents = [
      'pointerdown',
      'keydown',
      'touchstart',
      'wheel',
      'focusin',
      'scroll',
    ] as const;
    const attachActivityListeners = typeof repository.subscribeTripVersion === 'function';
    if (attachActivityListeners) {
      for (const evt of activityEvents) {
        window.addEventListener(evt, handleUserActivity, { capture: true, passive: true });
      }
    }

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    coordinator.syncLiveListener();
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (attachActivityListeners) {
        for (const evt of activityEvents) {
          window.removeEventListener(evt, handleUserActivity, true);
        }
      }
      unsubOwnBumps?.();
      coordinator.dispose();
      if (foregroundCoordinatorRef.current === coordinator) {
        foregroundCoordinatorRef.current = null;
      }
    };
  }, [commitGroupedOutboxSnapshot, readAllOutboxOrNull, repository]);

  useEffect(() => {
    foregroundCoordinatorRef.current?.syncLiveListener();
  }, [
    activeTripId,
    isOnline,
    isWipedSession,
    authRevokedNoSession,
    authTransition,
    account.uid,
    pendingAnonymousTransfer?.isTokenExpired,
    wipeEventCount,
  ]);

  useEffect(() => {
    if (!conflictModalOpen && !paymentModalOpen) {
      void foregroundCoordinatorRef.current?.flushDeferred();
    }
  }, [conflictModalOpen, paymentModalOpen]);

  useEffect(() => {
    const allowLocalTestBridge =
      repository.mode === 'local' &&
      (import.meta.env.DEV ||
        import.meta.env.MODE === 'test' ||
        import.meta.env.VITE_ENABLE_E2E_BRIDGE === 'true' ||
        (!isFirebaseConfigured() &&
          typeof navigator !== 'undefined' &&
          navigator.webdriver === true));

    if (typeof window === 'undefined' || !allowLocalTestBridge) {
      return;
    }
    window.__RM_LOCAL_SYNC_BRIDGE__ = {
      getActiveMemberId: () =>
        activeWorkspaceRef.current?.myMemberId ?? activeWorkspaceRef.current?.members[0]?.id ?? null,
      seedServerExpenseForSync: async (expense: Expense) => {
        await repository.seedServerExpenseForSync(expense);
        await refreshStateForTripIds();
      },
      enqueueOutboxMutation: async (input: EnqueueOutboxMutationInput) => {
        const res = await enqueueOutboxMutation(input);
        if (res) {
          registerLocalTabEnqueuedOpId(res.opId);
        }
        await refreshStateForTripIds();
        return res;
      },
      simulateEmailVerificationClick: async () => {
        markLocalAuthSimEmailClicked(repository.getCurrentUid());
      },
      seedSimulatedCloudAccount: (input) => {
        seedSimulatedCloudAuthAccount(input);
      },
      pushInboxPointerForTest: async (input) => {
        const updated = await upsertInboxPointers([input]);
        if (isMountedRef.current) {
          setStoredInboxPointers(updated);
        }
      },
      syncNow,
      refreshAll,
    };
    return () => {
      delete window.__RM_LOCAL_SYNC_BRIDGE__;
    };
  }, [refreshAll, refreshStateForTripIds, repository, syncNow]);

  const selectTrip = useCallback(
    async (tripId: string | null, expenseId?: string | null) => {
      routeSeqRef.current += 1;
      refreshSeqRef.current += 1;
      clearPendingInviteSession();
      clearInviteGuestStep1Session();
      setPendingInvite(null);
      setWorkspaceError(null);
      const resolvedExpenseId =
        expenseId !== undefined
          ? expenseId
          : tripId && !isDemoTripId(tripId)
            ? consumePendingExpenseDeepLink(tripId)
            : null;
      activeTripIdRef.current = tripId;
      setActiveTripId(tripId);
      setFocusedExpenseId(resolvedExpenseId ?? null);
      setBrowserTripHash(tripId, resolvedExpenseId);
      if (isDemoTripId(tripId)) {
        const demoWs = buildDemoTripWorkspace(localeRef.current, account.uid);
        activeWorkspaceRef.current = demoWs;
        setActiveWorkspace(demoWs);
        return;
      }
      if (tripId && isNoSessionNow()) {
        activeTripIdRef.current = null;
        setActiveTripId(null);
        activeWorkspaceRef.current = null;
        setActiveWorkspace(null);
        setFocusedExpenseId(null);
        setBrowserTripHash(null);
        return;
      }
      if (tripId) {
        dismissDeniedDeepLink();
      } else {
        activeWorkspaceRef.current = null;
        setActiveWorkspace(null);
      }
      const selectRouteSeq = routeSeqRef.current;
      const selectWipeSeq = wipeSeqRef.current;
      await trackAsyncOp(
        async () => {
          try {
            const outcome = await withTimeout(
              refreshStateForTripIds(tripId),
              POST_MUTATION_REFRESH_TIMEOUT_MS,
              'Trip workspace load timed out',
            );
            if (
              tripId &&
              outcome.committed &&
              isMountedRef.current &&
              selectRouteSeq === routeSeqRef.current &&
              selectWipeSeq === wipeSeqRef.current &&
              activeTripIdRef.current === tripId &&
              activeWorkspaceRef.current?.trip.id !== tripId
            ) {
              setWorkspaceError(
                (prev: unknown) =>
                  prev ?? new SyncEngineError('NETWORK_ERROR', 'Trip workspace load timed out'),
              );
            }
          } catch (err: unknown) {
            if (
              tripId &&
              isMountedRef.current &&
              selectRouteSeq === routeSeqRef.current &&
              selectWipeSeq === wipeSeqRef.current &&
              activeTripIdRef.current === tripId &&
              activeWorkspaceRef.current?.trip.id !== tripId
            ) {
              setWorkspaceError((prev: unknown) => prev ?? err);
            }
          }
        },
        { kind: 'read' },
      );
    },
    [account.uid, dismissDeniedDeepLink, isNoSessionNow, refreshStateForTripIds, trackAsyncOp],
  );

  const retryTripHydration = useCallback(async (): Promise<boolean> => {
    const targetTripId = activeTripIdRef.current;
    if (!targetTripId) {
      return false;
    }
    if (isDemoTripId(targetTripId)) {
      const demoWs = buildDemoTripWorkspace(localeRef.current, accountRef.current.uid);
      activeWorkspaceRef.current = demoWs;
      setActiveWorkspace(demoWs);
      setWorkspaceError(null);
      return true;
    }
    if (isNoSessionNow()) {
      activeTripIdRef.current = null;
      setActiveTripId(null);
      activeWorkspaceRef.current = null;
      setActiveWorkspace(null);
      setWorkspaceError(null);
      setFocusedExpenseId(null);
      setBrowserTripHash(null);
      return false;
    }
    const seq = ++routeSeqRef.current;
    const wipeSeq = wipeSeqRef.current;
    setWorkspaceError(null);
    try {
      if (!hasFreshActiveWrite() && !isSyncingRef.current) {
        await repository.recoverConnection?.().catch(() => false);
        if (
          !isMountedRef.current ||
          seq !== routeSeqRef.current ||
          wipeSeq !== wipeSeqRef.current ||
          activeTripIdRef.current !== targetTripId
        ) {
          return false;
        }
      }
      const ws = await withTimeout(
        repository.getTripWorkspace(targetTripId, { bypassLedgerCache: true }),
        POST_MUTATION_REFRESH_TIMEOUT_MS,
        'Trip workspace load timed out',
      );
      if (
        !isMountedRef.current ||
        seq !== routeSeqRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        activeTripIdRef.current !== targetTripId
      ) {
        return false;
      }
      if (ws.fromCache && ws.members.length === 0) {
        throw new SyncEngineError('NETWORK_ERROR', 'Cached trip workspace is incomplete');
      }
      await commitTripOutboxRead(targetTripId, wipeSeq, authEpochRef.current);
      if (
        !isMountedRef.current ||
        seq !== routeSeqRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        activeTripIdRef.current !== targetTripId
      ) {
        return false;
      }
      const resumedExpense = consumePendingExpenseDeepLink(targetTripId);
      lastCommittedWorkspaceGenRef.current = ++workspaceGenRef.current;
      activeWorkspaceRef.current = ws;
      setActiveWorkspace(ws);
      setWorkspaceError(null);
      if (resumedExpense) {
        setFocusedExpenseId(resumedExpense);
        setBrowserTripHash(targetTripId, resumedExpense);
      }
      void refreshStateForTripIds(targetTripId).catch(() => undefined);
      return true;
    } catch (err: unknown) {
      if (
        !isMountedRef.current ||
        seq !== routeSeqRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        activeTripIdRef.current !== targetTripId
      ) {
        return false;
      }
      setWorkspaceError(err);
      return false;
    }
  }, [commitTripOutboxRead, hasFreshActiveWrite, isNoSessionNow, refreshStateForTripIds, repository]);

  // Keep in-memory Demo Trip workspace localized when user switches SK / CS / EN
  useEffect(() => {
    if (!isDemoTripId(activeTripId)) return;
    const demoWs = buildDemoTripWorkspace(locale, account.uid);
    activeWorkspaceRef.current = demoWs;
    setActiveWorkspace(demoWs);
  }, [account.uid, activeTripId, locale]);

  const spliceCreatedTripLocally = useCallback(
    (created: CreateTripResult, creatorNickname?: string) => {
      const uid = accountRef.current.uid || repository.getCurrentUid() || '';
      const syntheticMember: TripMember = {
        id: created.myMemberId,
        nickname: creatorNickname?.trim() || accountRef.current.displayName || 'Creator',
        claimedByUids: uid ? [uid] : [],
        protectionMode: 'open',
        accountOwnerUid: null,
        isLocked: false,
        isArchived: false,
        createdAtIso: created.trip.createdAtIso,
      };
      const overview: JoinedTripOverview = {
        trip: created.trip,
        members: [syntheticMember],
        allMembers: [syntheticMember],
        expenses: [],
        myMemberId: created.myMemberId,
        isAdmin: true,
      };
      const nextTrips = spliceTripOverviewList(rawTripsRef.current, overview);
      rawTripsRef.current = nextTrips;
      setRawTrips(nextTrips);
    },
    [repository],
  );

  const submitTripCreation = useCallback(
    async (input: CreateTripInput): Promise<SubmitTripCreationOutcome> =>
      trackAsyncOp(async () => {
        assertNotWiping();
        const wipeSeq = wipeSeqRef.current;
        if (typeof repository.submitTripCreation === 'function') {
          const outcome = await repository.submitTripCreation(input);
          if (!isMountedRef.current || wipeSeq !== wipeSeqRef.current) {
            return outcome;
          }
          updateWipedSession(false);
          updateAuthRevokedNoSession(false);
          leaveGuestHome();
          routeSeqRef.current += 1;
          clearPendingInviteSession();
          setPendingInvite(null);
          if (outcome.kind === 'created') {
            spliceCreatedTripLocally(outcome.result, input.creatorNickname);
            activeTripIdRef.current = outcome.result.trip.id;
            setActiveTripId(outcome.result.trip.id);
            setFocusedExpenseId(null);
            setBrowserTripHash(outcome.result.trip.id);
            const refreshRes = await refreshAfterCommittedMutation({
              scope: 'full',
              targetTripId: outcome.result.trip.id,
            });
            if (
              !refreshRes.superseded &&
              isMountedRef.current &&
              activeTripIdRef.current === outcome.result.trip.id &&
              activeWorkspaceRef.current?.trip.id !== outcome.result.trip.id
            ) {
              setWorkspaceError(
                (prev: unknown) =>
                  prev ?? new SyncEngineError('NETWORK_ERROR', 'Trip workspace load timed out'),
              );
            }
          } else {
            await refreshAfterCommittedMutation({ scope: 'full' });
          }
          return outcome;
        }

        const created = await repository.createTrip(input);
        if (!isMountedRef.current || wipeSeq !== wipeSeqRef.current) {
          return { kind: 'created', result: created };
        }
        updateWipedSession(false);
        updateAuthRevokedNoSession(false);
        leaveGuestHome();
        routeSeqRef.current += 1;
        clearPendingInviteSession();
        setPendingInvite(null);
        spliceCreatedTripLocally(created, input.creatorNickname);
        activeTripIdRef.current = created.trip.id;
        setActiveTripId(created.trip.id);
        setFocusedExpenseId(null);
        setBrowserTripHash(created.trip.id);
        const refreshRes = await refreshAfterCommittedMutation({
          scope: 'full',
          targetTripId: created.trip.id,
        });
        if (
          !refreshRes.superseded &&
          isMountedRef.current &&
          activeTripIdRef.current === created.trip.id &&
          activeWorkspaceRef.current?.trip.id !== created.trip.id
        ) {
          setWorkspaceError(
            (prev: unknown) =>
              prev ?? new SyncEngineError('NETWORK_ERROR', 'Trip workspace load timed out'),
          );
        }
        return { kind: 'created', result: created };
      }),
    [
      assertNotWiping,
      leaveGuestHome,
      refreshAfterCommittedMutation,
      repository,
      spliceCreatedTripLocally,
      trackAsyncOp,
      updateAuthRevokedNoSession,
      updateWipedSession,
    ],
  );

  const createTrip = useCallback(
    async (input: CreateTripInput): Promise<CreateTripResult> =>
      trackAsyncOp(async () => {
        assertNotWiping();
        const wipeSeq = wipeSeqRef.current;
        const created = await repository.createTrip(input);
        if (!isMountedRef.current || wipeSeq !== wipeSeqRef.current) {
          return created;
        }
        updateWipedSession(false);
        updateAuthRevokedNoSession(false);
        leaveGuestHome();
        routeSeqRef.current += 1;
        clearPendingInviteSession();
        setPendingInvite(null);
        spliceCreatedTripLocally(created, input.creatorNickname);
        activeTripIdRef.current = created.trip.id;
        setActiveTripId(created.trip.id);
        setFocusedExpenseId(null);
        setBrowserTripHash(created.trip.id);
        const refreshRes = await refreshAfterCommittedMutation({
          scope: 'full',
          targetTripId: created.trip.id,
        });
        if (
          !refreshRes.superseded &&
          isMountedRef.current &&
          activeTripIdRef.current === created.trip.id &&
          activeWorkspaceRef.current?.trip.id !== created.trip.id
        ) {
          setWorkspaceError(
            (prev: unknown) =>
              prev ?? new SyncEngineError('NETWORK_ERROR', 'Trip workspace load timed out'),
          );
        }
        return created;
      }),
    [
      assertNotWiping,
      leaveGuestHome,
      refreshAfterCommittedMutation,
      repository,
      spliceCreatedTripLocally,
      trackAsyncOp,
      updateAuthRevokedNoSession,
      updateWipedSession,
    ],
  );

  const cancelTripRequest = useCallback(
    (requestId: string): Promise<void> =>
      trackAsyncOp(async () => {
        assertNotWiping();
        if (typeof repository.cancelTripRequest === 'function') {
          await repository.cancelTripRequest(requestId);
          await refreshAfterCommittedMutation({ scope: 'full' });
        }
      }),
    [assertNotWiping, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const reviewTripRequest = useCallback(
    (
      requestId: string,
      decision: 'approve' | 'reject',
    ): Promise<TripCreationRequest> =>
      trackAsyncOp(async () => {
        assertNotWiping();
        if (typeof repository.reviewTripRequest !== 'function') {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Platform Admin trip review is not supported by this repository.',
          );
        }
        const reviewed = await repository.reviewTripRequest(requestId, decision);
        await refreshAfterCommittedMutation({ scope: 'full' });
        return reviewed;
      }),
    [assertNotWiping, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const sendEmailVerificationLink = useCallback(
    (): Promise<void> =>
      trackAsyncOp(async () => {
        assertNotWiping();
        if (typeof repository.sendEmailVerificationLink === 'function') {
          await repository.sendEmailVerificationLink();
          await refreshAfterCommittedMutation({ scope: 'full' });
        }
      }),
    [assertNotWiping, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const refreshAdminRequests = useCallback(async (): Promise<void> => {
    if (isNoSessionNow()) {
      return;
    }
    if (typeof repository.listAdminTripRequests === 'function') {
      const wipeSeq = wipeSeqRef.current;
      const authEpoch = authEpochRef.current;
      const expectedUid = accountRef.current.uid || repository.getCurrentUid();
      const reqSeq = ++adminReqSeqRef.current;
      setAdminCheckStatus((prev) => (prev === 'failed' ? 'pending' : prev));
      try {
        const nextAdminList = await repository.listAdminTripRequests({ force: true });
        if (
          isMountedRef.current &&
          wipeSeq === wipeSeqRef.current &&
          authEpoch === authEpochRef.current &&
          reqSeq === adminReqSeqRef.current
        ) {
          const isAdmin = nextAdminList.isPlatformAdmin === true;
          setAccount((prev) =>
            expectedUid && prev.uid !== expectedUid
              ? prev
              : prev.isPlatformAdmin === isAdmin
                ? prev
                : { ...prev, isPlatformAdmin: isAdmin },
          );
          setAdminCheckStatus('resolved');
          setAdminPendingRequests(isAdmin ? nextAdminList.requests : []);
        }
      } catch {
        if (
          isMountedRef.current &&
          wipeSeq === wipeSeqRef.current &&
          authEpoch === authEpochRef.current &&
          reqSeq === adminReqSeqRef.current
        ) {
          setAdminCheckStatus('failed');
        }
      }
    }
  }, [isNoSessionNow, repository]);
  refreshAdminRequestsRef.current = refreshAdminRequests;

  const refreshAccountVerification = useCallback(async (): Promise<SyncAccountStatus> => {
    if (typeof repository.refreshAccountVerification === 'function') {
      const updated = await repository.refreshAccountVerification();
      await refreshAfterCommittedMutation({ scope: 'full' });
      return updated;
    }
    const current = await repository.getAccountStatus();
    await refreshAfterCommittedMutation({ scope: 'full' });
    return current;
  }, [refreshAfterCommittedMutation, repository]);

  // Auto-check email verification when user returns from their Mail app to the browser/PWA tab.
  // Calls `checkEmailVerifiedFast()` (`reload(user)` -> 0 Firestore reads while still unverified)
  // and runs a full refresh + `forceAdminCheck` ONLY on the `false -> true` flip.
  const lastAutoVerifyMsRef = useRef<number>(0);
  useEffect(() => {
    if (typeof window === 'undefined' || account.isAnonymous || account.emailVerified) {
      return;
    }
    const maybeAutoVerify = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return;
      }
      const pending = pendingAnonymousTransferRef.current;
      const hasLivePendingTransfer = Boolean(pending && !pending.isTokenExpired);
      if (
        isNoSessionNow() ||
        authTransitionInFlightRef.current ||
        hasLivePendingTransfer ||
        !accountRef.current.uid
      ) {
        return;
      }
      const now = Date.now();
      if (now - lastAutoVerifyMsRef.current < 4_000) {
        return;
      }
      lastAutoVerifyMsRef.current = now;
      if (typeof repository.checkEmailVerifiedFast === 'function') {
        void repository
          .checkEmailVerifiedFast()
          .then((verifiedNow) => {
            if (verifiedNow && isMountedRef.current && !isNoSessionNow()) {
              return refreshStateForTripIds(undefined, { forceAdminCheck: true });
            }
            return undefined;
          })
          .catch(() => undefined);
      } else if (typeof repository.refreshAccountVerification === 'function') {
        void repository
          .refreshAccountVerification()
          .then((updated) => {
            if (updated.emailVerified && isMountedRef.current && !isNoSessionNow()) {
              return refreshStateForTripIds(undefined, { forceAdminCheck: true });
            }
            return undefined;
          })
          .catch(() => undefined);
      }
    };
    window.addEventListener('focus', maybeAutoVerify);
    document.addEventListener('visibilitychange', maybeAutoVerify);
    return () => {
      window.removeEventListener('focus', maybeAutoVerify);
      document.removeEventListener('visibilitychange', maybeAutoVerify);
    };
  }, [
    account.emailVerified,
    account.isAnonymous,
    isNoSessionNow,
    refreshStateForTripIds,
    repository,
  ]);

  const hydrateJoinedTrip = useCallback(
    async (tripId: string, wipeSeq: number, routeSeq: number): Promise<boolean> => {
      const hydrateAttemptSeq = ++hydrateAttemptSeqRef.current;
      const hydrateStart = Date.now();
      const hydrateAuthEpoch = authEpochRef.current;
      let ws: TripWorkspace;
      try {
        ws = await withTimeout(
          repository.getTripWorkspace(tripId),
          INVITE_HYDRATE_TIMEOUT_MS,
          'Trip workspace hydration timed out',
        );
        recordSyncStage(
          'workspace_hydrate',
          ws.fromCache ? 'cache' : 'ok',
          Date.now() - hydrateStart,
        );
      } catch (err: unknown) {
        recordSyncStage(
          'workspace_hydrate',
          classifyDiagnosticOutcome(err),
          Date.now() - hydrateStart,
          extractSafeDiagnosticErrorCode(err),
        );
        if (hydrateAttemptSeq === hydrateAttemptSeqRef.current) {
          hydrateAttemptSeqRef.current += 1;
        }
        throw err;
      }
      if (
        !isMountedRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        routeSeq !== routeSeqRef.current ||
        hydrateAttemptSeq !== hydrateAttemptSeqRef.current
      ) {
        return false;
      }
      // Reject incomplete empty cached snapshots after network recovery so a joined trip
      // never renders with zero members.
      if (ws.fromCache && ws.members.length === 0) {
        hydrateAttemptSeqRef.current += 1;
        throw new SyncEngineError('NETWORK_ERROR', 'Cached trip workspace is incomplete');
      }
      await commitTripOutboxRead(tripId, wipeSeq, hydrateAuthEpoch);
      if (
        !isMountedRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        routeSeq !== routeSeqRef.current ||
        hydrateAttemptSeq !== hydrateAttemptSeqRef.current
      ) {
        return false;
      }
      // Consume pendingExpenseDeepLink ONLY after workspace hydration succeeds
      const resumedExpense = consumePendingExpenseDeepLink(tripId);
      if (deniedDeepLinkRef.current?.tripId === tripId) {
        dismissDeniedDeepLink();
      }
      clearPendingInviteSession();
      setPendingInvite(null);
      setWorkspaceError(null);
      activeTripIdRef.current = tripId;
      setActiveTripId(tripId);
      lastCommittedWorkspaceGenRef.current = ++workspaceGenRef.current;
      activeWorkspaceRef.current = ws;
      setActiveWorkspace(ws);
      setFocusedExpenseId(resumedExpense);
      setBrowserTripHash(tripId, resumedExpense);
      if (!ws.fromCache) {
        updateLastSyncTimestamp();
      }
      // Background overview/account refresh never fails or blocks a completed join
      void refreshStateForTripIds(tripId).catch(() => undefined);
      return true;
    },
    [
      commitTripOutboxRead,
      dismissDeniedDeepLink,
      refreshStateForTripIds,
      repository,
      updateLastSyncTimestamp,
    ],
  );

  const retryInviteHydration = useCallback(async (): Promise<boolean> => {
    const currentInvite = pendingInviteRef.current;
    const joinedTripId = currentInvite?.joinedTripId;
    if (!currentInvite || !joinedTripId) {
      return false;
    }
    updateWipedSession(false);
    const wipeSeq = wipeSeqRef.current;
    const routeSeq = ++routeSeqRef.current;
    setPendingInvite((prev) =>
      prev ? { ...prev, phase: 'hydrating', hydrateError: null } : null,
    );
    try {
      await repository.recoverConnection?.().catch(() => false);
      if (
        !isMountedRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        routeSeq !== routeSeqRef.current
      ) {
        return false;
      }
      return await hydrateJoinedTrip(joinedTripId, wipeSeq, routeSeq);
    } catch (hydrateErr: unknown) {
      if (
        !isMountedRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        routeSeq !== routeSeqRef.current
      ) {
        return false;
      }
      setPendingInvite((prev) =>
        prev ? { ...prev, phase: 'hydrate-failed', hydrateError: hydrateErr } : null,
      );
      return false;
    }
  }, [hydrateJoinedTrip, repository, updateWipedSession]);

  const acceptInvite = useCallback(
    async (
      input: Omit<JoinTripInput, 'tripId' | 'inviteSecret'>,
    ): Promise<JoinTripResult> => {
      assertNotWiping();
      if (pendingAnonymousTransferRef.current !== null) {
        throw new SyncEngineError(
          'TRANSFER_CONSENT_REQUIRED',
          'Resolve pending guest trips (merge or discard) before joining an invite.',
        );
      }
      const currentInvite = pendingInviteRef.current ?? pendingInvite;
      if (!currentInvite) {
        throw new Error('No active invite to join');
      }
      // Guard: if Phase 1 join already succeeded, never re-call joinTrip (prevents failed-precondition on newNickname)
      if (
        (currentInvite.phase === 'hydrating' || currentInvite.phase === 'hydrate-failed') &&
        currentInvite.joinedTripId
      ) {
        const hydrated = await retryInviteHydration();
        return {
          tripId: currentInvite.joinedTripId,
          memberId: currentInvite.joinedMemberId ?? '',
          tripName: currentInvite.preview?.tripName ?? '',
          hydrated,
        };
      }
      const wipeSeq = wipeSeqRef.current;
      const routeSeq = ++routeSeqRef.current;
      // Phase 1: joinTrip callable (errors propagate directly to InviteJoinView Phase 1 error mapping)
      return await trackAsyncOp(async () => {
        inviteJoinInFlightRef.current = true;
        try {
          const wasWiped = wipedSessionRef.current;
          const wasRevoked = authRevokedNoSessionRef.current;
          const joinStart = Date.now();
          let joined: JoinTripResult;
          const rawJoinPromise = repository.joinTrip({
            tripId: currentInvite.tripId,
            inviteSecret: currentInvite.inviteSecret,
            ...input,
          });
          try {
            joined = await withTimeout(
              rawJoinPromise,
              JOIN_TRIP_TIMEOUT_MS,
              'Joining trip timed out',
            );
            recordSyncStage('join_rpc', 'ok', Date.now() - joinStart);
          } catch (err: unknown) {
            const outcome = classifyDiagnosticOutcome(err);
            recordSyncStage(
              'join_rpc',
              outcome,
              Date.now() - joinStart,
              extractSafeDiagnosticErrorCode(err),
            );
            if (outcome === 'timeout') {
              // If the server commits late after client timeout, reconcile the invite preview
              // automatically so the user flips to the 1-tap "Open Trip" card instead of hitting a dead end.
              void rawJoinPromise.then(
                () => {
                  if (
                    isMountedRef.current &&
                    wipeSeq === wipeSeqRef.current &&
                    routeSeq === routeSeqRef.current
                  ) {
                    void refreshPendingInvitePreviewRef.current().catch(() => undefined);
                  }
                },
                () => undefined,
              );
            }
            throw err;
          }
          if (
            !isMountedRef.current ||
            wipeSeq !== wipeSeqRef.current ||
            routeSeq !== routeSeqRef.current
          ) {
            return { ...joined, hydrated: false };
          }
          updateWipedSession(false);
          updateAuthRevokedNoSession(false);
          leaveGuestHome();
          clearInviteGuestStep1Session();
          if (wasWiped || wasRevoked) {
            setAuthSubEpoch((n) => n + 1);
          }
          setPendingInvite((prev) =>
            prev
              ? {
                  ...prev,
                  phase: 'hydrating',
                  joinedTripId: joined.tripId,
                  joinedMemberId: joined.memberId,
                  accountSwitchError: null,
                  accountSwitchPartialWipe: false,
                  hydrateError: null,
                }
              : null,
          );

          // Auto-seed global displayName ONLY from self-typed newNickname when current displayName is blank
          // (enforced transactionally on the server via `{ onlyIfBlank: true }`). Run non-blocking so a
          // stalled Firestore transaction never keeps InviteJoinView spinning after joinTrip succeeds.
          const selfTypedNickname = input.newNickname?.trim() ?? '';
          if (selfTypedNickname && !accountRef.current.displayName.trim()) {
            const authEpochAtSeed = authEpochRef.current;
            const joinedUid = repository.getCurrentUid() || accountRef.current.uid;
            void (async () => {
              if (
                !isMountedRef.current ||
                wipeSeq !== wipeSeqRef.current ||
                authEpochAtSeed !== authEpochRef.current ||
                isNoSessionNow() ||
                (joinedUid &&
                  (repository.getCurrentUid() || accountRef.current.uid) !== joinedUid)
              ) {
                return;
              }
              const seedStart = Date.now();
              try {
                await repository.setDisplayName(selfTypedNickname, { onlyIfBlank: true });
                recordSyncStage('display_name_seed', 'ok', Date.now() - seedStart);
                if (
                  !isMountedRef.current ||
                  wipeSeq !== wipeSeqRef.current ||
                  authEpochAtSeed !== authEpochRef.current ||
                  isNoSessionNow() ||
                  (joinedUid &&
                    (repository.getCurrentUid() || accountRef.current.uid) !== joinedUid)
                ) {
                  return;
                }
                if (!accountRef.current.displayName.trim()) {
                  accountRef.current = {
                    ...accountRef.current,
                    displayName: selfTypedNickname,
                  };
                }
                setAccount((prev) =>
                  prev.displayName.trim() ? prev : { ...prev, displayName: selfTypedNickname },
                );
              } catch (err: unknown) {
                recordSyncStage(
                  'display_name_seed',
                  classifyDiagnosticOutcome(err),
                  Date.now() - seedStart,
                  extractSafeDiagnosticErrorCode(err),
                );
                // Optional displayName auto-seed must never block or fail trip entry
              }
            })();
          }

          if (
            !isMountedRef.current ||
            wipeSeq !== wipeSeqRef.current ||
            routeSeq !== routeSeqRef.current
          ) {
            return { ...joined, hydrated: false };
          }

          // Phase 2: hydrate TripWorkspace atomically before leaving InviteJoinView
          try {
            const hydrated = await hydrateJoinedTrip(joined.tripId, wipeSeq, routeSeq);
            return { ...joined, hydrated };
          } catch (hydrateErr: unknown) {
            if (
              !isMountedRef.current ||
              wipeSeq !== wipeSeqRef.current ||
              routeSeq !== routeSeqRef.current
            ) {
              return { ...joined, hydrated: false };
            }
            setPendingInvite((prev) =>
              prev
                ? {
                    ...prev,
                    phase: 'hydrate-failed',
                    joinedTripId: joined.tripId,
                    joinedMemberId: joined.memberId,
                    hydrateError: hydrateErr,
                  }
                : null,
            );
            return { ...joined, hydrated: false };
          }
        } finally {
          inviteJoinInFlightRef.current = false;
        }
      });
    },
    [
      hydrateJoinedTrip,
      isNoSessionNow,
      leaveGuestHome,
      pendingInvite,
      repository,
      retryInviteHydration,
      trackAsyncOp,
      updateAuthRevokedNoSession,
      updateWipedSession,
    ],
  );

  const openInviteFromLink = useCallback(
    async (rawInviteInput: string, options?: OpenInviteFromLinkOptions): Promise<boolean> => {
      const parsed = parsePastedInviteInput(rawInviteInput);
      if (!parsed) {
        return false;
      }
      const wasWiped = wipedSessionRef.current;
      const wasRevoked = authRevokedNoSessionRef.current;
      const hadPriorSessionAtInvite =
        wasRevoked ||
        hadPriorSessionRef.current ||
        Boolean(
          accountRef.current.uid ||
            repository.getCurrentUid() ||
            repository.hasPersistedSignedInSession?.(),
        );
      const { tripId, inviteSecret, pendingExpenseId, flagOverrides } = parsed;
      const effectiveGuestModeEnabled =
        options?.allowUrlOverrides !== false && typeof flagOverrides?.guestMode === 'boolean'
          ? flagOverrides.guestMode
          : options?.guestModeEnabled !== false;
      const canReuseGuestHome = effectiveGuestModeEnabled && guestHomeEnteredRef.current;
      const allowGuestCreation = Boolean(
        options?.allowAnonymousCreationAfterRevocation || canReuseGuestHome,
      );
      updateWipedSession(false);
      updateAuthRevokedNoSession(false);
      if (flagOverrides && Object.keys(flagOverrides).length > 0) {
        writeSessionFlagOverrides(flagOverrides);
      }
      if (wasWiped || wasRevoked) {
        setAuthSubEpoch((n) => n + 1);
      }
      const seq = ++routeSeqRef.current;
      const wipeSeq = wipeSeqRef.current;
      savePendingInviteSession(tripId, inviteSecret);
      if (pendingExpenseId) {
        savePendingExpenseDeepLink(tripId, pendingExpenseId);
      }
      setBrowserTripHash(tripId);
      const nextLoadingInvite: PendingInviteState = {
        tripId,
        inviteSecret,
        preview: null,
        loading: true,
        error: null,
        previewRefreshError: null,
        accountResolveError: null,
        accountSwitchError: null,
        accountSwitchPartialWipe: false,
        phase: 'preview',
      };
      pendingInviteRef.current = nextLoadingInvite;
      setPendingInvite(nextLoadingInvite);
      // When the user explicitly opted into Guest mode (from W1b or the revoked-session invite card),
      // await previewInvite first so signInAnonymously completes and clears the persisted revocation
      // flag before resolveInviteAccountContext calls getAccountStatus().
      const previewPromise = allowGuestCreation
        ? repository.previewInvite(tripId, inviteSecret, {
            allowAnonymousCreationAfterRevocation: true,
          })
        : repository.previewInvite(tripId, inviteSecret);
      const accountPromise = allowGuestCreation
        ? null
        : resolveInviteAccountContext(wipeSeq, seq);
      try {
        const preview = await previewPromise;
        if (
          !isMountedRef.current ||
          seq !== routeSeqRef.current ||
          wipeSeq !== wipeSeqRef.current
        ) {
          return true;
        }
        const accountOutcome = accountPromise
          ? await accountPromise
          : await resolveInviteAccountContext(wipeSeq, seq);
        if (
          !isMountedRef.current ||
          seq !== routeSeqRef.current ||
          wipeSeq !== wipeSeqRef.current
        ) {
          return true;
        }
        setPendingInvite({
          tripId,
          inviteSecret,
          preview,
          loading: false,
          error: null,
          previewRefreshError: null,
          accountResolveError: accountOutcome.ok ? null : accountOutcome.error,
          accountSwitchError: null,
          accountSwitchPartialWipe: false,
          phase: 'preview',
        });
      } catch (err: unknown) {
        void accountPromise?.catch(() => undefined);
        if (
          !isMountedRef.current ||
          seq !== routeSeqRef.current ||
          wipeSeq !== wipeSeqRef.current
        ) {
          return true;
        }
        const isRevocationError =
          err instanceof SyncEngineError &&
          (err.code === 'AUTH_ERROR' || err.code === 'ACCOUNT_DISABLED');
        if (isRevocationError && hadPriorSessionAtInvite && !allowGuestCreation) {
          updateAuthRevokedNoSession(true);
          const emptyAccount: SyncAccountStatus = {
            uid: '',
            isAnonymous: true,
            linkedProvider: null,
            displayName: '',
            email: null,
          };
          accountRef.current = emptyAccount;
          setAccount(emptyAccount);
          markAccountStatusResolved();
          setPendingInvite({
            tripId,
            inviteSecret,
            preview: null,
            loading: false,
            error: null,
            previewRefreshError: null,
            accountResolveError: null,
            accountSwitchError: null,
            accountSwitchPartialWipe: false,
            phase: 'session-revoked',
          });
          return true;
        }
        if (wasRevoked && !repository.getCurrentUid()) {
          updateAuthRevokedNoSession(true);
        }
        setPendingInvite({
          tripId,
          inviteSecret,
          preview: null,
          loading: false,
          error: err ?? 'Invalid invite link',
          previewRefreshError: null,
          accountResolveError: null,
          phase: 'preview',
        });
      }
      return true;
    },
    [
      markAccountStatusResolved,
      repository,
      resolveInviteAccountContext,
      updateAuthRevokedNoSession,
      updateWipedSession,
    ],
  );

  const cancelInvite = useCallback(() => {
    const hadJoinedTrip = Boolean(pendingInviteRef.current?.joinedTripId);
    routeSeqRef.current += 1;
    clearPendingInviteSession();
    clearInviteGuestStep1Session();
    setPendingInvite(null);
    setBrowserTripHash(activeTripIdRef.current);
    if (hadJoinedTrip) {
      // Refresh joined trip list in background so a trip that finished Phase 1 join appears on Home
      void refreshStateForTripIds(activeTripIdRef.current).catch(() => undefined);
    }
  }, [refreshStateForTripIds]);

  const hasNoFirebaseSession = useCallback((): boolean => {
    return (
      repository.mode === 'firebase' &&
      (isNoSessionNow() || (accountRef.current.uid === '' && !repository.getCurrentUid()))
    );
  }, [isNoSessionNow, repository]);

  const updateGlobalDisplayName = useCallback(
    (newName: string): Promise<UpdateDisplayNameResult> =>
      trackAsyncOp(async () => {
        assertNotWiping();
        if (hasNoFirebaseSession()) {
          return 'deferred';
        }
        const wipeSeq = wipeSeqRef.current;
        const trimmed = newName.trim();
        await repository.setDisplayName(trimmed);
        if (!isMountedRef.current || wipeSeq !== wipeSeqRef.current) {
          return 'saved';
        }
        accountRef.current = { ...accountRef.current, displayName: trimmed };
        setAccount((prev) => (prev.displayName === trimmed ? prev : { ...prev, displayName: trimmed }));
        await refreshAfterCommittedMutation({ scope: 'full' });
        return 'saved';
      }),
    [assertNotWiping, hasNoFirebaseSession, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const assertTripWritable = useCallback(
    (tripId: string | null | undefined) => {
      assertNotWiping();
      if (isDemoTripId(tripId)) {
        throw new SyncEngineError('PERMISSION_DENIED', 'The example trip is read-only.');
      }
    },
    [assertNotWiping],
  );

  const updateProfileAndMemberName = useCallback(
    (newName: string) =>
      trackAsyncOp(async () => {
        const tripId = activeTripIdRef.current;
        assertTripWritable(tripId);
        const trimmed = newName.trim();
        if (!trimmed) return;
        await repository.setDisplayName(trimmed);
        accountRef.current = { ...accountRef.current, displayName: trimmed };
        setAccount((prev) => (prev.displayName === trimmed ? prev : { ...prev, displayName: trimmed }));
        if (tripId && activeWorkspace?.myMemberId) {
          await repository.renameMember(tripId, activeWorkspace.myMemberId, trimmed);
        }
        await refreshAfterCommittedMutation({
          tripId,
          scope: tripId ? 'trip' : 'full',
        });
      }),
    [
      activeWorkspace?.myMemberId,
      assertTripWritable,
      refreshAfterCommittedMutation,
      repository,
      trackAsyncOp,
    ],
  );

  const renameTripMember = useCallback(
    (tripId: string, memberId: string, newNickname: string) =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        await repository.renameMember(tripId, memberId, newNickname);
        await refreshAfterCommittedMutation({ tripId, scope: 'trip' });
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const addTripMember = useCallback(
    (tripId: string, nickname: string): Promise<TripMember> =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        const added = await repository.addTripMember(tripId, nickname);
        await refreshAfterCommittedMutation({ tripId, scope: 'trip' });
        return added;
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const addTripMembersBatch = useCallback(
    (tripId: string, nicknames: string[]): Promise<AddTripMembersBatchResult> =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        const wipeSeq = wipeSeqRef.current;
        const authEpoch = authEpochRef.current;
        const res = await repository.addTripMembersBatch(tripId, nicknames);
        const stillValid =
          isMountedRef.current &&
          !isNoSessionNow() &&
          wipeSeq === wipeSeqRef.current &&
          authEpoch === authEpochRef.current;

        const resolvedIncoming = [...res.addedMembers, ...res.existingMatchedMembers];
        if (stillValid && resolvedIncoming.length > 0) {
          const mergeMembersList = (existing: readonly TripMember[]): TripMember[] => {
            const byId = new Map<string, TripMember>();
            for (const m of existing) byId.set(m.id, m);
            for (const m of resolvedIncoming) byId.set(m.id, m);
            return Array.from(byId.values()).sort((a, b) =>
              a.createdAtIso !== b.createdAtIso
                ? a.createdAtIso < b.createdAtIso
                  ? -1
                  : 1
                : a.id.localeCompare(b.id),
            );
          };

          const curWs = activeWorkspaceRef.current;
          if (activeTripIdRef.current === tripId && curWs && curWs.trip.id === tripId) {
            const nextAllMembers = mergeMembersList(curWs.allMembers ?? curWs.members);
            const nextActiveMembers = nextAllMembers.filter((m) => !m.isArchived);
            // Never advance `ws.trip.updatedAtIso` locally (preserves `probeTripVersion` for unseen remote edits).
            const patchedWs: TripWorkspace = {
              ...curWs,
              members: nextActiveMembers,
              allMembers: nextAllMembers,
            };
            lastCommittedWorkspaceGenRef.current = ++workspaceGenRef.current;
            activeWorkspaceRef.current = patchedWs;
            setActiveWorkspace(patchedWs);
          }

          if (rawTripsRef.current.some((t) => t.trip.id === tripId)) {
            const patchedTrips = rawTripsRef.current.map((t) => {
              if (t.trip.id !== tripId) return t;
              const nextAllMembers = mergeMembersList(t.allMembers ?? t.members);
              const nextActiveMembers = nextAllMembers.filter((m) => !m.isArchived);
              return {
                ...t,
                members: nextActiveMembers,
                allMembers: nextAllMembers,
              };
            });
            lastCommittedTripsGenRef.current = ++tripsGenRef.current;
            rawTripsRef.current = patchedTrips;
            setRawTrips(patchedTrips);
          }
        }

        await refreshAfterCommittedMutation({ tripId, scope: 'trip' });
        return res;
      }),
    [assertTripWritable, isNoSessionNow, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const releaseMemberClaim = useCallback(
    (tripId: string, memberId: string): Promise<ReleaseMemberClaimResult> =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        if (!repository.releaseMemberClaim) {
          throw new SyncEngineError('PERMISSION_DENIED', 'Releasing member claims is unavailable.');
        }
        const res = await repository.releaseMemberClaim(tripId, memberId);
        await refreshAfterCommittedMutation({ scope: 'full' });
        return res;
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const lockMyMemberToAccount = useCallback(
    (
      tripId: string,
      memberId: string,
      options?: { confirmAccountTakeover?: boolean },
    ): Promise<SyncAccountClaimResult> =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        if (!repository.syncAccountClaims) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Locking a member profile to an account is unavailable.',
          );
        }
        const res = await repository.syncAccountClaims([{ tripId, memberId }], options);
        if (
          res.results.some(
            (r) =>
              r.status === 'upgraded' ||
              r.status === 'already-owned' ||
              r.reason === 'confirm-takeover-required' ||
              r.reason === 'owned-by-other' ||
              r.reason === 'not-joined' ||
              r.reason === 'not-member' ||
              r.reason === 'not-claimed',
          )
        ) {
          await refreshAfterCommittedMutation({ scope: 'full' });
        }
        return res;
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const renameTrip = useCallback(
    (tripId: string, newName: string): Promise<TripSummary> =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        const updated = await repository.renameTrip(tripId, newName);
        await refreshAfterCommittedMutation({ tripId, scope: 'trip' });
        return updated;
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const setMemberAdmin = useCallback(
    (tripId: string, memberId: string, makeAdmin: boolean): Promise<TripSummary> =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        const updated = await repository.setMemberAdmin(tripId, memberId, makeAdmin);
        await refreshAfterCommittedMutation({ tripId, scope: 'trip' });
        return updated;
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const saveSubgroup = useCallback(
    (tripId: string, input: SaveSubgroupInput) =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        const saved = await repository.saveSubgroup(tripId, input);
        await refreshAfterCommittedMutation({ tripId, scope: 'trip' });
        return saved;
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const deleteSubgroup = useCallback(
    (tripId: string, subgroupId: string) =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        await repository.deleteSubgroup(tripId, subgroupId);
        await refreshAfterCommittedMutation({ tripId, scope: 'trip' });
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const saveSavedPaymentTemplate = useCallback(
    (input: SavedPaymentTemplate): Promise<SavedPaymentTemplate> =>
      trackAsyncOp(async () => {
        assertNotWiping();
        if (hasNoFirebaseSession()) {
          throw new SyncEngineError(
            'AUTH_ERROR',
            'No active session — create or join a trip, or sign in first.',
          );
        }
        const wipeSeq = wipeSeqRef.current;
        const saved = await repository.saveSavedPaymentTemplate(input);
        if (!isMountedRef.current || wipeSeq !== wipeSeqRef.current) {
          return saved;
        }
        setSavedPaymentTemplate(saved);
        await refreshAfterCommittedMutation({ scope: 'full' });
        return saved;
      }),
    [assertNotWiping, hasNoFirebaseSession, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const applySavedPaymentsToActiveTrips = useCallback(
    (templateOverride?: SavedPaymentTemplate): Promise<number> =>
      trackAsyncOp(async () => {
        assertNotWiping();
        const wipeSeq = wipeSeqRef.current;
        const tpl = templateOverride ?? savedPaymentTemplate;
        const isCloud = repository.mode === 'firebase';
        const uid = account.uid;
        const activeJoined = rawTrips.filter((tr) =>
          isTripEligibleForGlobalPaymentSync(tr, uid, isCloud),
        );
        let updatedCount = 0;
        for (const item of activeJoined) {
          if (wipeSeq !== wipeSeqRef.current || isWipingRef.current) {
            break;
          }
          if (!item.myMemberId) continue;
          await repository.savePaymentProfile(item.trip.id, item.myMemberId, tpl, {
            updateGlobalTemplate: false,
          });
          updatedCount += 1;
        }
        if (wipeSeq === wipeSeqRef.current && !isWipingRef.current) {
          await refreshAfterCommittedMutation({ scope: 'full' });
        }
        return updatedCount;
      }),
    [
      account.uid,
      assertNotWiping,
      rawTrips,
      refreshAfterCommittedMutation,
      repository,
      savedPaymentTemplate,
      trackAsyncOp,
    ],
  );

  const syncGlobalPaymentsToActiveTrips = useCallback(
    (
      nextTemplate: SavedPaymentTemplate,
      previousTemplate: SavedPaymentTemplate,
    ): Promise<SyncGlobalPaymentsResult> =>
      trackAsyncOp(async () => {
        assertNotWiping();
        const wipeSeq = wipeSeqRef.current;
        const isCloud = repository.mode === 'firebase';
        const uid = account.uid;
        const activeJoined = rawTrips.filter((tr) =>
          isTripEligibleForGlobalPaymentSync(tr, uid, isCloud),
        );
        const skippedUnprotectedCount = isCloud
          ? rawTrips.filter((tr) => {
              if (tr.trip.isSettled || !tr.myMemberId) return false;
              const myMember = tr.members.find((m) => m.id === tr.myMemberId && !m.isArchived);
              return Boolean(myMember && !isMemberProtected(myMember.protectionMode));
            }).length
          : 0;
        if (!hasAnySavedPaymentField(nextTemplate)) {
          return { updatedCount: 0, preservedCustomCount: 0, skippedUnprotectedCount: 0 };
        }
        if (activeJoined.length === 0) {
          return { updatedCount: 0, preservedCustomCount: 0, skippedUnprotectedCount };
        }

        let updatedCount = 0;
        let preservedCustomCount = 0;
        const hadPreviousGlobal = hasAnySavedPaymentField(previousTemplate);

        for (const item of activeJoined) {
          if (wipeSeq !== wipeSeqRef.current || isWipingRef.current) {
            break;
          }
          const myMemberId = item.myMemberId;
          if (!myMemberId) continue;

          let existingOwnerProfile: PaymentProfile | undefined;
          try {
            const ws = await repository.getTripWorkspace(item.trip.id);
            const rawExisting =
              !isForbiddenObjectKey(myMemberId) &&
              Object.prototype.hasOwnProperty.call(ws.paymentProfiles, myMemberId)
                ? ws.paymentProfiles[myMemberId]
                : undefined;
            existingOwnerProfile =
              rawExisting?.configuredByOwner === true ? rawExisting : undefined;
          } catch {
            existingOwnerProfile = undefined;
          }

          if (wipeSeq !== wipeSeqRef.current || isWipingRef.current) {
            break;
          }

          const hasExistingOwnerProfile = hasAnySavedPaymentField(existingOwnerProfile);
          const matchedPreviousGlobal =
            hadPreviousGlobal &&
            areSavedPaymentTemplatesEqual(existingOwnerProfile, previousTemplate);
          const alreadyMatchesNextGlobal =
            hasExistingOwnerProfile &&
            areSavedPaymentTemplatesEqual(existingOwnerProfile, nextTemplate);

          if (alreadyMatchesNextGlobal) {
            continue;
          }

          if (!hasExistingOwnerProfile || matchedPreviousGlobal) {
            await repository.savePaymentProfile(item.trip.id, myMemberId, nextTemplate, {
              updateGlobalTemplate: false,
            });
            updatedCount += 1;
          } else {
            preservedCustomCount += 1;
          }
        }

        if (updatedCount > 0 && wipeSeq === wipeSeqRef.current && !isWipingRef.current) {
          await refreshAfterCommittedMutation({ scope: 'full' });
        }

        return { updatedCount, preservedCustomCount, skippedUnprotectedCount };
      }),
    [account.uid, assertNotWiping, rawTrips, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const savePaymentProfile = useCallback(
    (
      tripId: string,
      memberId: string,
      input: SavedPaymentTemplate,
      options?: SavePaymentProfileOptions,
    ): Promise<PaymentProfile | null> =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        const saved = await repository.savePaymentProfile(tripId, memberId, input, options);
        await refreshAfterCommittedMutation({
          tripId,
          scope: options?.updateGlobalTemplate !== false ? 'full' : 'trip',
        });
        return saved;
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const deletePaymentProfile = useCallback(
    (tripId: string, memberId: string): Promise<void> =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        await repository.deletePaymentProfile(tripId, memberId);
        await refreshAfterCommittedMutation({ tripId, scope: 'trip' });
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const saveNotificationPreferences = useCallback(
    (prefs: NotificationPreferences): Promise<NotificationPreferences> => {
      if (isWipingRef.current) {
        return Promise.reject(
          new SyncEngineError('NETWORK_ERROR', 'Session teardown is in progress.'),
        );
      }
      if (hasNoFirebaseSession()) {
        return Promise.reject(
          new SyncEngineError(
            'AUTH_ERROR',
            'No active session — create or join a trip, or sign in first.',
          ),
        );
      }
      const wipeSeq = wipeSeqRef.current;
      const normalized = validateAndNormalizeNotificationPreferences(prefs);
      const prevSnapshot = notificationPrefsRef.current;
      const seq = ++prefsSaveSeqRef.current;
      notificationPrefsRef.current = normalized;
      setNotificationPrefs(normalized);

      const runSave = async (): Promise<NotificationPreferences> => {
        if (isWipingRef.current || wipeSeq !== wipeSeqRef.current) {
          throw new SyncEngineError('NETWORK_ERROR', 'Session teardown is in progress.');
        }
        try {
          if (typeof repository.saveNotificationPreferences === 'function') {
            const saved = await repository.saveNotificationPreferences(normalized);
            if (seq === prefsSaveSeqRef.current && wipeSeq === wipeSeqRef.current) {
              notificationPrefsRef.current = saved;
              setNotificationPrefs(saved);
            }
            return saved;
          }
          return normalized;
        } catch (err: unknown) {
          if (seq === prefsSaveSeqRef.current && wipeSeq === wipeSeqRef.current) {
            notificationPrefsRef.current = prevSnapshot;
            setNotificationPrefs(prevSnapshot);
          }
          throw err;
        }
      };

      const chained = prefsSaveQueueRef.current.catch(() => undefined).then(runSave);
      prefsSaveQueueRef.current = chained;
      return trackAsyncOp(() => chained);
    },
    [hasNoFirebaseSession, repository, trackAsyncOp],
  );

  const enablePushNotifications = useCallback(async (): Promise<RegisterPushTokenResult> => {
    if (isWipingRef.current || hasNoFirebaseSession()) {
      throw new SyncEngineError(
        'AUTH_ERROR',
        'No active session — create or join a trip, or sign in first.',
      );
    }
    if (typeof repository.registerPushToken !== 'function') {
      return { enabled: false };
    }
    const wipeSeq = wipeSeqRef.current;
    const isAbortedByWipe = () =>
      !isMountedRef.current ||
      wipeSeq !== wipeSeqRef.current ||
      isWipingRef.current ||
      hasNoFirebaseSession();

    let permissionAlreadyGranted = false;
    if (typeof globalThis.Notification !== 'undefined') {
      if (
        globalThis.Notification.permission !== 'granted' &&
        globalThis.Notification.permission !== 'denied' &&
        typeof globalThis.Notification.requestPermission === 'function'
      ) {
        const permission = await globalThis.Notification.requestPermission();
        if (isAbortedByWipe()) {
          return { enabled: false };
        }
        if (permission !== 'granted') {
          if (isMountedRef.current) {
            setPushEnabled(false);
          }
          return { enabled: false };
        }
        permissionAlreadyGranted = true;
      }
    }
    if (isAbortedByWipe()) {
      return { enabled: false };
    }
    prefsSaveSeqRef.current += 1;
    const runEnable = async (): Promise<RegisterPushTokenResult> => {
      if (isAbortedByWipe()) {
        return { enabled: false };
      }
      const result = await repository.registerPushToken(
        permissionAlreadyGranted ? { permissionAlreadyGranted: true } : undefined,
      );
      if (!isAbortedByWipe()) {
        setPushEnabled(Boolean(result.enabled));
      }
      return result;
    };
    const chained = prefsSaveQueueRef.current.catch(() => undefined).then(runEnable);
    prefsSaveQueueRef.current = chained;
    return trackAsyncOp(() => chained);
  }, [hasNoFirebaseSession, repository, trackAsyncOp]);

  const disablePushNotifications = useCallback((): Promise<void> => {
    if (isWipingRef.current) {
      return Promise.reject(
        new SyncEngineError('NETWORK_ERROR', 'Session teardown is in progress.'),
      );
    }
    const wipeSeq = wipeSeqRef.current;
    prefsSaveSeqRef.current += 1;
    const runDisable = async (): Promise<void> => {
      if (isWipingRef.current || wipeSeq !== wipeSeqRef.current) {
        return;
      }
      if (typeof repository.unregisterPushToken === 'function') {
        await repository.unregisterPushToken();
      }
      if (isMountedRef.current && wipeSeq === wipeSeqRef.current) {
        setPushEnabled(false);
      }
    };
    const chained = prefsSaveQueueRef.current.catch(() => undefined).then(runDisable);
    prefsSaveQueueRef.current = chained;
    return trackAsyncOp(() => chained);
  }, [repository, trackAsyncOp]);

  const syncUserLocale = useCallback(
    (locale: Locale): Promise<void> => {
      if (isWipingRef.current || hasNoFirebaseSession()) {
        return Promise.resolve();
      }
      const wipeSeq = wipeSeqRef.current;
      const runSyncLocale = async (): Promise<void> => {
        if (isWipingRef.current || wipeSeq !== wipeSeqRef.current || hasNoFirebaseSession()) {
          return;
        }
        if (typeof repository.syncUserLocale === 'function') {
          await repository.syncUserLocale(locale);
        }
      };
      const chained = prefsSaveQueueRef.current.catch(() => undefined).then(runSyncLocale);
      prefsSaveQueueRef.current = chained;
      return trackAsyncOp(() => chained);
    },
    [hasNoFirebaseSession, repository, trackAsyncOp],
  );

  const setOrVerifyMemberPin = useCallback(
    (input: SetOrVerifyMemberPinInput) =>
      trackAsyncOp(async () => {
        assertTripWritable(input.tripId);
        const pinStart = Date.now();
        let res: SetOrVerifyMemberPinResult;
        try {
          res = await repository.setOrVerifyMemberPin(input);
          recordSyncStage('pin_rpc', 'ok', Date.now() - pinStart);
        } catch (err: unknown) {
          recordSyncStage(
            'pin_rpc',
            classifyDiagnosticOutcome(err),
            Date.now() - pinStart,
            extractSafeDiagnosticErrorCode(err),
          );
          throw err;
        }
        // Immediately patch authoritative PIN state into memory so even if the post-RPC refresh
        // stalls or times out, the UI transitions to the saved state (never rejecting a 200 OK
        // and never inviting retries that trigger a 15-minute guest PIN lockout).
        const patchMember = (m: TripMember): TripMember =>
          m.id === input.memberId
            ? {
                ...m,
                isLocked: res.isLocked,
                ...(res.protectionMode ? { protectionMode: res.protectionMode } : {}),
              }
            : m;
        const curWs = activeWorkspaceRef.current;
        if (curWs && curWs.trip.id === input.tripId) {
          const nextProfiles =
            res.paymentProfileCleared &&
            Object.prototype.hasOwnProperty.call(curWs.paymentProfiles, input.memberId)
              ? Object.fromEntries(
                  Object.entries(curWs.paymentProfiles).filter(([k]) => k !== input.memberId),
                )
              : curWs.paymentProfiles;
          const patchedWs: TripWorkspace = {
            ...curWs,
            members: curWs.members.map(patchMember),
            ...(curWs.allMembers ? { allMembers: curWs.allMembers.map(patchMember) } : {}),
            paymentProfiles: nextProfiles,
          };
          lastCommittedWorkspaceGenRef.current = ++workspaceGenRef.current;
          activeWorkspaceRef.current = patchedWs;
          setActiveWorkspace(patchedWs);
        }
        if (rawTripsRef.current.some((t) => t.trip.id === input.tripId)) {
          const patchedTrips = rawTripsRef.current.map((t) =>
            t.trip.id === input.tripId
              ? {
                  ...t,
                  members: t.members.map(patchMember),
                  ...(t.allMembers ? { allMembers: t.allMembers.map(patchMember) } : {}),
                }
              : t,
          );
          lastCommittedTripsGenRef.current = ++tripsGenRef.current;
          rawTripsRef.current = patchedTrips;
          setRawTrips(patchedTrips);
        }
        // Refresh in the background without blocking button release so the UI transitions
        // immediately from the authoritative RPC result even if Firestore stalls on iOS.
        void refreshAfterCommittedMutation({
          tripId: input.tripId,
          scope: 'trip',
          timeoutMs: POST_PIN_REFRESH_TIMEOUT_MS,
        });
        return res;
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const rotateInviteSecret = useCallback(
    (tripId: string) =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        const res = await repository.rotateInviteSecret(tripId);
        await refreshAfterCommittedMutation({ tripId, scope: 'trip' });
        return res;
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const mergeMembers = useCallback(
    (tripId: string, sourceMemberId: string, targetMemberId: string) =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        const res = await repository.mergeMembers(tripId, sourceMemberId, targetMemberId);
        await refreshAfterCommittedMutation({ tripId, scope: 'trip' });
        return res;
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const setTripSettled = useCallback(
    (tripId: string, isSettled: boolean) =>
      trackAsyncOp(async () => {
        assertTripWritable(tripId);
        await repository.setTripSettled(tripId, isSettled);
        await refreshAfterCommittedMutation({ tripId, scope: 'trip' });
      }),
    [assertTripWritable, refreshAfterCommittedMutation, repository, trackAsyncOp],
  );

  const refreshPendingInvitePreviewIfAny = useCallback(async (): Promise<boolean> => {
    const activeInv = pendingInviteRef.current;
    if (
      !activeInv ||
      inviteJoinInFlightRef.current ||
      activeInv.loading ||
      activeInv.phase === 'hydrating' ||
      activeInv.phase === 'hydrate-failed' ||
      activeInv.phase === 'switching-account'
    ) {
      return true;
    }
    const rSeq = routeSeqRef.current;
    const wipeSeq = wipeSeqRef.current;
    const previewSeq = ++previewRefreshSeqRef.current;
    try {
      const preview = await withTimeout(
        repository.previewInvite(activeInv.tripId, activeInv.inviteSecret),
        AUTH_TRANSITION_REFRESH_TIMEOUT_MS,
        'Invite preview refresh timed out',
      );
      if (
        !isMountedRef.current ||
        rSeq !== routeSeqRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        previewSeq !== previewRefreshSeqRef.current
      ) {
        return false;
      }
      setPendingInvite((cur) =>
        cur && cur.tripId === activeInv.tripId && cur.inviteSecret === activeInv.inviteSecret
          ? {
              ...cur,
              preview,
              loading: false,
              error: null,
              previewRefreshError: null,
              phase: cur.phase === 'session-revoked' ? 'preview' : cur.phase,
              ...(accountStatusRef.current === 'resolved' ? { accountResolveError: null } : {}),
              ...(Boolean(accountRef.current.uid) && !wipedSessionRef.current
                ? { accountSwitchError: null, accountSwitchPartialWipe: false }
                : {}),
            }
          : cur,
      );
      return true;
    } catch (err: unknown) {
      if (
        !isMountedRef.current ||
        rSeq !== routeSeqRef.current ||
        wipeSeq !== wipeSeqRef.current ||
        previewSeq !== previewRefreshSeqRef.current
      ) {
        return false;
      }
      // Keep existing pendingInvite non-destructively while surfacing refresh/timeout error to block stale Step 2 / isClaimedByMe.
      // When no preview existed yet (e.g. post-login refresh from a session-revoked card), surface the error directly so the error/retry card renders.
      setPendingInvite((cur) =>
        cur && cur.tripId === activeInv.tripId && cur.inviteSecret === activeInv.inviteSecret
          ? cur.preview
            ? {
                ...cur,
                previewRefreshError:
                  err ?? new SyncEngineError('NETWORK_ERROR', 'Preview refresh failed'),
              }
            : {
                ...cur,
                loading: false,
                error: err ?? 'Invalid invite link',
                previewRefreshError: null,
                phase: 'preview',
              }
          : cur,
      );
      return false;
    }
  }, [repository]);

  const retryPendingInvitePreviewRefresh = useCallback(async (): Promise<boolean> => {
    return refreshPendingInvitePreviewIfAny();
  }, [refreshPendingInvitePreviewIfAny]);
  refreshPendingInvitePreviewRef.current = refreshPendingInvitePreviewIfAny;

  const clearPendingInviteSwitchError = useCallback(() => {
    setPendingInvite((cur) =>
      cur ? { ...cur, accountSwitchError: null, accountSwitchPartialWipe: false } : cur,
    );
  }, []);

  const resetAccountScopedStateForUidSwitch = useCallback(
    (nextUid: string) => {
      clearLastSyncTimestamp();
      lastManualSyncMsRef.current = 0;
      try {
        window.sessionStorage.removeItem(getManualSyncStorageKey());
      } catch {
        // Ignore sessionStorage access errors
      }
      clearOwnCommittedRecords();
      inFlightPassiveTripRefreshRef.current.clear();
      foregroundCoordinatorRef.current?.reset();
      setStoredInboxPointers([]);
      rawTripsRef.current = [];
      setRawTrips([]);
      myTripRequestsRef.current = [];
      setMyTripRequests([]);
      setAdminPendingRequests([]);
      adminCheckUidRef.current = '';
      setAdminCheckStatus('pending');
      setSavedPaymentTemplate({});
      const resetPrefs: NotificationPreferences = {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        mutedTripIds: [],
      };
      notificationPrefsRef.current = resetPrefs;
      setNotificationPrefs(resetPrefs);
      setPushEnabled(false);
      const errRead = { uid: nextUid, source: 'error' as const };
      tripsReadRef.current = errRead;
      setTripsReadState(errRead);
      if (!isDemoTripId(activeTripIdRef.current)) {
        activeTripIdRef.current = null;
        setActiveTripId(null);
        activeWorkspaceRef.current = null;
        setActiveWorkspace(null);
        setWorkspaceError(null);
        setFocusedExpenseId(null);
        if (
          !pendingInviteRef.current &&
          typeof window !== 'undefined' &&
          window.location.hash.startsWith('#/t/')
        ) {
          setBrowserTripHash(null);
        }
      }
    },
    [clearLastSyncTimestamp],
  );

  const linkEmailAccount = useCallback(
    async (
      email: string,
      password: string,
      linkOptions?: LinkEmailAccountOptions,
    ): Promise<SyncAccountStatus> =>
      trackAsyncOp(async () => {
        const wipeSeq = wipeSeqRef.current;
        const wasWiped = wipedSessionRef.current;
        const wasRevoked = authRevokedNoSessionRef.current;
        setAuthTransitionActive(true);
        try {
          const next = await repository.linkEmailAccount(email, password, linkOptions);
          if (!isMountedRef.current || wipeSeq !== wipeSeqRef.current) {
            return next;
          }
          authEpochRef.current += 1;
          if (next.uid) {
            hadPriorSessionRef.current = true;
          }
          updateWipedSession(false);
          updateAuthRevokedNoSession(false);
          leaveGuestHome();
          clearInviteGuestStep1Session();
          if (wasWiped || wasRevoked) {
            setAuthSubEpoch((n) => n + 1);
          }
          if (accountRef.current.uid !== next.uid) {
            resetAccountScopedStateForUidSwitch(next.uid);
          }
          accountRef.current = next;
          setAccount(next);
          markAccountStatusResolved();
          clearPendingInviteSwitchError();
          clearPendingGuestTripsMarker();
          pendingAnonymousTransferRef.current = null;
          setPendingAnonymousTransfer(null);
          let postLinkRefreshTimedOut = false;
          try {
            await withTimeout(
              refreshStateForTripIds(),
              AUTH_TRANSITION_REFRESH_TIMEOUT_MS,
              'Post-link refresh timed out',
            );
          } catch {
            postLinkRefreshTimedOut = true;
          }
          if (!isMountedRef.current || wipeSeq !== wipeSeqRef.current) {
            return next;
          }
          if (postLinkRefreshTimedOut) {
            const errRead = { uid: next.uid, source: 'error' as const };
            tripsReadRef.current = errRead;
            setTripsReadState(errRead);
            if (rawTripsRef.current.length === 0) {
              bootPhaseRef.current = 'degraded';
              setBootPhase('degraded');
            }
          }
          await refreshPendingInvitePreviewIfAny();
          return next;
        } finally {
          setAuthTransitionActive(false);
        }
      }),
    [
      clearPendingInviteSwitchError,
      leaveGuestHome,
      refreshPendingInvitePreviewIfAny,
      refreshStateForTripIds,
      repository,
      resetAccountScopedStateForUidSwitch,
      setAuthTransitionActive,
      trackAsyncOp,
      updateAuthRevokedNoSession,
      updateWipedSession,
    ],
  );

  const signInEmailAccount = useCallback(
    async (email: string, password: string): Promise<SignInEmailOutcome> =>
      trackAsyncOp(async () => {
        if (typeof repository.signInEmailAccount !== 'function') {
          throw new SyncEngineError(
            'AUTH_ERROR',
            'Email sign-in is not supported in this repository mode.',
          );
        }

        const wipeSeq = wipeSeqRef.current;
        const wasWiped = wipedSessionRef.current;
        const wasRevoked = authRevokedNoSessionRef.current;
        const activeUidNow = accountRef.current.uid || repository.getCurrentUid();
        const hasActiveAnonymousSession =
          Boolean(activeUidNow) &&
          !isNoSessionNow() &&
          accountRef.current.isAnonymous &&
          !accountRef.current.linkedProvider;

        let anonTripsForTransfer: JoinedTripOverview[] = [];
        if (hasActiveAnonymousSession) {
          const alreadyConfirmedForAnon =
            tripsReadRef.current.uid === activeUidNow &&
            tripsReadRef.current.source === 'server';
          if (alreadyConfirmedForAnon) {
            anonTripsForTransfer = rawTripsRef.current;
          } else {
            let freshRead: JoinedTripsReadResult;
            try {
              freshRead = await readJoinedTripsWithMeta({ bypassLedgerCache: true });
            } catch {
              throw new SyncEngineError(
                'GUEST_TRIPS_UNVERIFIED',
                'Could not verify local guest trips with the server before signing in.',
              );
            }
            if (freshRead.source !== 'server') {
              throw new SyncEngineError(
                'GUEST_TRIPS_UNVERIFIED',
                'Local guest trips were only available from cache and could not be server-verified before signing in.',
              );
            }
            tripsReadRef.current = { uid: activeUidNow, source: 'server' };
            setTripsReadState({ uid: activeUidNow, source: 'server' });
            rawTripsRef.current = freshRead.trips;
            setRawTrips(freshRead.trips);
            anonTripsForTransfer = freshRead.trips;
          }
        }

        const guestTrips: AnonymousGuestTripPreview[] = hasActiveAnonymousSession
          ? anonTripsForTransfer
              .filter((t) => !isDemoTripId(t.trip.id))
              .map((t) => {
                const myMember = t.myMemberId
                  ? (t.allMembers ?? t.members).find((m) => m.id === t.myMemberId)
                  : undefined;
                return {
                  tripId: t.trip.id,
                  tripName: t.trip.name,
                  ...(myMember?.nickname ? { myNickname: myMember.nickname } : {}),
                };
              })
          : [];

        const onlineNow =
          isOnlineRef.current && (typeof navigator === 'undefined' || navigator.onLine);
        if (guestTrips.length > 0 && onlineNow) {
          for (const gt of guestTrips) {
            await drainTripOutbox(gt.tripId, repository).catch(() => undefined);
          }
        }

        const prevUid = activeUidNow;
        const capturedAtMs = Date.now();
        let prevIdToken: string | null = null;
        if (
          guestTrips.length > 0 &&
          typeof repository.captureAnonymousIdTokenForTransfer === 'function'
        ) {
          prevIdToken = await repository.captureAnonymousIdTokenForTransfer();
          if (!prevIdToken) {
            throw new SyncEngineError(
              'GUEST_TRANSFER_TOKEN_UNAVAILABLE',
              'Could not capture the guest transfer token before signing in.',
            );
          }
        }

        setAuthTransitionActive(true);
        try {
          const signedInAccount = await repository.signInEmailAccount(email, password);
          if (!isMountedRef.current || wipeSeq !== wipeSeqRef.current) {
            return { account: signedInAccount, requiresMergeDecision: false };
          }
          authEpochRef.current += 1;
          if (signedInAccount.uid) {
            hadPriorSessionRef.current = true;
          }
          updateWipedSession(false);
          updateAuthRevokedNoSession(false);
          leaveGuestHome();
          clearInviteGuestStep1Session();
          if (wasWiped || wasRevoked) {
            setAuthSubEpoch((n) => n + 1);
          }
          if (accountRef.current.uid !== signedInAccount.uid) {
            resetAccountScopedStateForUidSwitch(signedInAccount.uid);
          }
          accountRef.current = signedInAccount;
          setAccount(signedInAccount);
          markAccountStatusResolved();
          clearPendingInviteSwitchError();

          const requiresMergeDecision = Boolean(
            prevIdToken && guestTrips.length > 0 && signedInAccount.uid !== prevUid,
          );
          let pendingStateToCommit: PendingAnonymousTransferState | null = null;
          if (requiresMergeDecision && prevIdToken) {
            pendingStateToCommit = {
              prevIdToken,
              ...(prevUid ? { prevUid } : {}),
              capturedAtMs,
              isTokenExpired: false,
              guestTrips,
            };
            // Populate ref & marker BEFORE refreshStateForTripIds so refresh does not
            // hydrate an expired recovery marker, while deferring React state commit until
            // post-signin refresh completes so Merge Consent renders with confirmed trips & unlocked sync.
            pendingAnonymousTransferRef.current = pendingStateToCommit;
            const marker: StoredPendingGuestTripsMarker = {
              targetUid: signedInAccount.uid,
              ...(prevUid ? { prevUid } : {}),
              capturedAtMs,
              guestTrips,
            };
            writePendingGuestTripsMarker(marker);
            broadcastPendingGuestTripsEvent({ type: 'pending', ...marker });
          } else {
            clearPendingGuestTripsMarker();
            pendingAnonymousTransferRef.current = null;
            setPendingAnonymousTransfer(null);
          }

          let postSignInRefreshTimedOut = false;
          try {
            await withTimeout(
              refreshStateForTripIds(undefined, { bypassLedgerCache: true }),
              AUTH_TRANSITION_REFRESH_TIMEOUT_MS,
              'Post-signin refresh timed out',
            );
          } catch {
            postSignInRefreshTimedOut = true;
          }
          if (!isMountedRef.current || wipeSeq !== wipeSeqRef.current) {
            return { account: signedInAccount, requiresMergeDecision };
          }
          if (postSignInRefreshTimedOut) {
            const errRead = { uid: signedInAccount.uid, source: 'error' as const };
            tripsReadRef.current = errRead;
            setTripsReadState(errRead);
            if (rawTripsRef.current.length === 0) {
              bootPhaseRef.current = 'degraded';
              setBootPhase('degraded');
            }
          }
          await refreshPendingInvitePreviewIfAny();

          if (pendingStateToCommit) {
            setPendingAnonymousTransfer(pendingStateToCommit);
          }

          // If user arrived via a cold denied trip/expense link and this account IS authorized, auto-open it now
          const pendingDenied = deniedDeepLinkRef.current;
          if (
            !requiresMergeDecision &&
            !pendingInviteRef.current &&
            pendingDenied &&
            rawTripsRef.current.some((t) => t.trip.id === pendingDenied.tripId)
          ) {
            dismissDeniedDeepLink();
            await selectTrip(pendingDenied.tripId, pendingDenied.expenseId ?? null);
          }

          return { account: signedInAccount, requiresMergeDecision };
        } finally {
          setAuthTransitionActive(false);
        }
      }),
    [
      clearPendingInviteSwitchError,
      dismissDeniedDeepLink,
      isNoSessionNow,
      leaveGuestHome,
      readJoinedTripsWithMeta,
      refreshPendingInvitePreviewIfAny,
      refreshStateForTripIds,
      repository,
      resetAccountScopedStateForUidSwitch,
      selectTrip,
      setAuthTransitionActive,
      trackAsyncOp,
      updateAuthRevokedNoSession,
      updateWipedSession,
    ],
  );

  const completeAnonymousTransfer = useCallback(
    async (
      decision: 'merge' | 'discard',
      options?: CompleteAnonymousTransferOptions,
    ): Promise<void> =>
      trackAsyncOp(async () => {
        assertNotWiping();
        const pending = pendingAnonymousTransferRef.current;
        if (!pending) {
          setAuthTransitionActive(false);
          return;
        }

        if (decision === 'merge') {
          if (
            !pending.prevIdToken ||
            pending.isTokenExpired ||
            Date.now() - pending.capturedAtMs >= MERGE_CONSENT_SAFE_WINDOW_MS
          ) {
            const expiredState: PendingAnonymousTransferState = {
              ...pending,
              isTokenExpired: true,
            };
            pendingAnonymousTransferRef.current = expiredState;
            setPendingAnonymousTransfer(expiredState);
            throw new SyncEngineError(
              'TRANSFER_TOKEN_EXPIRED',
              'prevIdToken merge window expired (> 15 minutes)',
            );
          }

          let transferredTripIds: string[] = pending.guestTrips.map((g) => g.tripId);
          if (typeof repository.transferAnonymousSessionClaims === 'function') {
            try {
              const serverTransferred = await repository.transferAnonymousSessionClaims(
                pending.prevIdToken,
                pending.guestTrips.map((g) => g.tripId),
              );
              transferredTripIds = Array.isArray(serverTransferred)
                ? Array.from(new Set(serverTransferred))
                : [];
            } catch (err: unknown) {
              if (err instanceof SyncEngineError && err.code === 'TRANSFER_TOKEN_EXPIRED') {
                const expiredState: PendingAnonymousTransferState = {
                  ...pending,
                  isTokenExpired: true,
                };
                pendingAnonymousTransferRef.current = expiredState;
                setPendingAnonymousTransfer(expiredState);
              }
              throw err;
            }
          }
          clearPendingGuestTripsMarker();
          broadcastPendingGuestTripsEvent({ type: 'resolved', targetUid: accountRef.current.uid });
          pendingAnonymousTransferRef.current = null;
          setPendingAnonymousTransfer(null);
          setAuthTransitionActive(false);

          const mergedTargetUid = repository.getCurrentUid() || accountRef.current.uid;
          if (
            transferredTripIds.length > 0 &&
            pending.prevUid &&
            mergedTargetUid &&
            pending.prevUid !== mergedTargetUid
          ) {
            await reassignOutboxMutationAuthorForTrips(
              transferredTripIds,
              pending.prevUid,
              mergedTargetUid,
            ).catch(() => undefined);
          }

          const onlineNow =
            isOnlineRef.current && (typeof navigator === 'undefined' || navigator.onLine);
          if (onlineNow) {
            const mergeWipeSeq = wipeSeqRef.current;
            const mergeAuthEpoch = authEpochRef.current;
            for (const tripId of transferredTripIds) {
              const mergeReport = await withTimeout(
                drainTripOutbox(tripId, repository),
                POST_SAVE_DRAIN_TIMEOUT_MS,
                'Post-merge outbox drain timed out',
              ).catch(() => null);
              if (
                mergeReport &&
                mergeReport.committedExpenses.length > 0 &&
                isMountedRef.current &&
                mergeWipeSeq === wipeSeqRef.current &&
                mergeAuthEpoch === authEpochRef.current &&
                !isNoSessionNow()
              ) {
                patchCommittedExpensesLocally(tripId, mergeReport.committedExpenses);
              }
            }
          }
          const pendingDeniedBeforeMergeRefresh = deniedDeepLinkRef.current;
          await refreshAfterCommittedMutation({ scope: 'full' });
          await refreshPendingInvitePreviewIfAny();
          if (
            !pendingInviteRef.current &&
            pendingDeniedBeforeMergeRefresh &&
            rawTripsRef.current.some((t) => t.trip.id === pendingDeniedBeforeMergeRefresh.tripId)
          ) {
            dismissDeniedDeepLink();
            await selectTrip(
              pendingDeniedBeforeMergeRefresh.tripId,
              pendingDeniedBeforeMergeRefresh.expenseId ?? null,
            );
          }
          return;
        }

        // Discard anonymous guest trips on a shared device without touching anonymous Firestore claims
        const retainedUid = repository.getCurrentUid() || accountRef.current.uid;
        let confirmedSignedInTrips = rawTripsRef.current;
        const alreadyConfirmed =
          Boolean(retainedUid) &&
          tripsReadRef.current.uid === retainedUid &&
          tripsReadRef.current.source === 'server';
        if (!alreadyConfirmed && repository.mode === 'firebase') {
          const fresh = await readJoinedTripsWithMeta({ bypassLedgerCache: true });
          if (fresh.source !== 'server') {
            throw new SyncEngineError(
              'NETWORK_ERROR',
              'Could not verify signed-in trips with the server before discarding local guest data.',
            );
          }
          confirmedSignedInTrips = fresh.trips;
          tripsReadRef.current = { uid: retainedUid, source: 'server' };
          setTripsReadState({ uid: retainedUid, source: 'server' });
          rawTripsRef.current = fresh.trips;
          setRawTrips(fresh.trips);
        }

        const signedInTripIds = new Set(confirmedSignedInTrips.map((t) => t.trip.id));
        const discardedTripIds = new Set(
          pending.guestTrips
            .map((g) => g.tripId)
            .filter((tId) => !signedInTripIds.has(tId)),
        );
        const allOutbox = await getAllOutboxMutations().catch((): OutboxMutation[] => []);
        for (const mut of allOutbox) {
          if (
            discardedTripIds.has(mut.tripId) ||
            Boolean(pending.prevUid && mut.authorUid === pending.prevUid)
          ) {
            await removeOutboxMutation(mut.opId).catch(() => undefined);
          }
        }
        await Promise.resolve(
          repository.clearLocalGuestArtifactsOnDiscard?.(
            pending.prevUid,
            Array.from(discardedTripIds),
          ),
        ).catch(() => undefined);

        const keptPointers = await purgeGuestAndPushInboxPointers({
          retainedScopeUid: retainedUid,
          retainedTripIds: signedInTripIds,
        }).catch((): StoredInboxPointer[] => []);
        setStoredInboxPointers(keptPointers);

        const keepActiveInvite = Boolean(options?.preserveActiveInvite && pendingInviteRef.current);
        if (!pendingInviteRef.current) {
          clearPendingInviteSession();
        } else if (keepActiveInvite) {
          savePendingInviteSession(
            pendingInviteRef.current.tripId,
            pendingInviteRef.current.inviteSecret,
          );
          setBrowserTripHash(pendingInviteRef.current.tripId);
        } else if (discardedTripIds.has(pendingInviteRef.current.tripId)) {
          clearPendingInviteSession();
          setPendingInvite(null);
        }

        // Unconditionally unsubscribe any browser SW PushManager subscription on Discard so a shared
        // endpoint registered on `users/{anonUid}.fcmTokens` stops delivering guest pushes (P2-1).
        if (
          typeof navigator !== 'undefined' &&
          'serviceWorker' in navigator &&
          navigator.serviceWorker
        ) {
          if (typeof navigator.serviceWorker.getRegistrations === 'function') {
            const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
            await Promise.allSettled(
              regs.map((reg) =>
                reg.pushManager
                  ?.getSubscription?.()
                  .then((sub) => sub?.unsubscribe?.())
                  .catch(() => false),
              ),
            );
          } else if (typeof navigator.serviceWorker.getRegistration === 'function') {
            const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
            await reg?.pushManager
              ?.getSubscription?.()
              .then((sub) => sub?.unsubscribe?.())
              .catch(() => false);
          }
        }
        if (pushEnabled && typeof repository.registerPushToken === 'function') {
          const rotated = await repository
            .registerPushToken()
            .catch((): RegisterPushTokenResult => ({ enabled: false }));
          if (isMountedRef.current) {
            setPushEnabled(Boolean(rotated.enabled));
          }
        }

        if (activeTripIdRef.current && discardedTripIds.has(activeTripIdRef.current)) {
          activeTripIdRef.current = null;
          activeWorkspaceRef.current = null;
          setActiveTripId(null);
          setActiveWorkspace(null);
          setFocusedExpenseId(null);
          if (keepActiveInvite && pendingInviteRef.current) {
            setBrowserTripHash(pendingInviteRef.current.tripId);
          } else {
            setBrowserTripHash(null);
          }
        }

        clearPendingGuestTripsMarker();
        broadcastPendingGuestTripsEvent({ type: 'resolved', targetUid: retainedUid });
        pendingAnonymousTransferRef.current = null;
        setPendingAnonymousTransfer(null);
        setAuthTransitionActive(false);
        const pendingDeniedBeforeDiscardRefresh = deniedDeepLinkRef.current;
        await refreshAfterCommittedMutation({ scope: 'full' });
        await refreshPendingInvitePreviewIfAny();
        if (
          !pendingInviteRef.current &&
          pendingDeniedBeforeDiscardRefresh &&
          rawTripsRef.current.some((t) => t.trip.id === pendingDeniedBeforeDiscardRefresh.tripId)
        ) {
          dismissDeniedDeepLink();
          await selectTrip(
            pendingDeniedBeforeDiscardRefresh.tripId,
            pendingDeniedBeforeDiscardRefresh.expenseId ?? null,
          );
        }
      }),
    [
      dismissDeniedDeepLink,
      isNoSessionNow,
      patchCommittedExpensesLocally,
      pushEnabled,
      readJoinedTripsWithMeta,
      refreshAfterCommittedMutation,
      refreshPendingInvitePreviewIfAny,
      repository,
      selectTrip,
      setAuthTransitionActive,
      trackAsyncOp,
    ],
  );

  // Track 15-minute `prevIdToken` merge window expiry (`13m` safe client threshold) + `beforeunload` warning
  useEffect(() => {
    if (!pendingAnonymousTransfer || pendingAnonymousTransfer.isTokenExpired) {
      return;
    }
    const checkExpiry = () => {
      const cur = pendingAnonymousTransferRef.current;
      if (!cur || cur.isTokenExpired) return;
      if (!cur.prevIdToken || Date.now() - cur.capturedAtMs >= MERGE_CONSENT_SAFE_WINDOW_MS) {
        const expired: PendingAnonymousTransferState = {
          ...cur,
          isTokenExpired: true,
        };
        pendingAnonymousTransferRef.current = expired;
        setPendingAnonymousTransfer(expired);
      }
    };
    checkExpiry();
    const timer = setInterval(checkExpiry, 15_000);
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      const cur = pendingAnonymousTransferRef.current;
      if (cur && !cur.isTokenExpired) {
        ev.preventDefault();
        ev.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      clearInterval(timer);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [pendingAnonymousTransfer]);

  // Synchronize Zero-Secret pending guest transfer recovery state across sibling tabs (`rm-auth-transfer`)
  useEffect(() => {
    if (typeof globalThis === 'undefined' || typeof globalThis.BroadcastChannel !== 'function') {
      return;
    }
    let channel: BroadcastChannel | null = null;
    try {
      channel = new globalThis.BroadcastChannel(PENDING_GUEST_TRIPS_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as
          | ({ type?: 'pending'; senderTabId?: string } & Partial<StoredPendingGuestTripsMarker>)
          | { type?: 'resolved'; targetUid?: string; senderTabId?: string }
          | null;
        if (!data) return;
        if (typeof data.senderTabId === 'string' && data.senderTabId === LOCAL_TAB_ID) {
          return;
        }
        if (data.type === 'resolved') {
          clearPendingGuestTripsMarker();
          pendingAnonymousTransferRef.current = null;
          setPendingAnonymousTransfer(null);
          void refreshStateForTripIds().catch(() => undefined);
          void refreshPendingInvitePreviewIfAny().catch(() => undefined);
          return;
        }
        if (
          data.type === 'pending' &&
          typeof data.targetUid === 'string' &&
          data.targetUid === accountRef.current.uid &&
          pendingAnonymousTransferRef.current === null
        ) {
          const guestTrips = sanitizeGuestTripsPreviewList(data.guestTrips);
          if (guestTrips.length > 0) {
            const prevUid =
              typeof data.prevUid === 'string' && SAFE_MARKER_ID_REGEX.test(data.prevUid)
                ? data.prevUid
                : undefined;
            const capturedAtMs =
              typeof data.capturedAtMs === 'number' && Number.isFinite(data.capturedAtMs)
                ? data.capturedAtMs
                : 0;
            const marker: StoredPendingGuestTripsMarker = {
              targetUid: data.targetUid,
              ...(prevUid ? { prevUid } : {}),
              capturedAtMs,
              guestTrips,
            };
            writePendingGuestTripsMarker(marker);
            const siblingState: PendingAnonymousTransferState = {
              prevIdToken: null,
              ...(prevUid ? { prevUid } : {}),
              capturedAtMs,
              isTokenExpired: true,
              guestTrips,
            };
            pendingAnonymousTransferRef.current = siblingState;
            setPendingAnonymousTransfer(siblingState);
          }
        }
      };
    } catch {
      return;
    }
    return () => {
      try {
        channel?.close();
      } catch {
        // Ignore close errors
      }
    };
  }, [refreshPendingInvitePreviewIfAny, refreshStateForTripIds]);

  useEffect(() => {
    if (typeof repository.subscribeToAuthChanges !== 'function') {
      return;
    }
    return repository.subscribeToAuthChanges(() => {
      if (authTransitionInFlightRef.current) {
        return;
      }
      const hasActiveUid = Boolean(repository.getCurrentUid());
      if (hasActiveUid) {
        updateWipedSession(false);
        updateAuthRevokedNoSession(false);
        clearPendingInviteSwitchError();
      }
      void refreshStateForTripIds().catch(() => undefined);
      if (hasActiveUid) {
        void refreshPendingInvitePreviewIfAny().catch(() => undefined);
      }
    });
  }, [
    authSubEpoch,
    clearPendingInviteSwitchError,
    refreshPendingInvitePreviewIfAny,
    refreshStateForTripIds,
    repository,
    updateAuthRevokedNoSession,
    updateWipedSession,
  ]);

  const sendPasswordReset = useCallback(
    (email: string) =>
      trackAsyncOp(async () => {
        if (!repository.sendPasswordReset) {
          throw new SyncEngineError(
            'AUTH_ERROR',
            'Password reset is not supported in this repository mode.',
          );
        }
        await repository.sendPasswordReset(email);
      }),
    [repository, trackAsyncOp],
  );

  const resolveConflict = useCallback(
    (opId: string, choice: ConflictResolutionChoice, mergedExpense?: Expense) =>
      trackAsyncOp(async () => {
        assertNotWiping();
        const startWipeSeq = wipeSeqRef.current;
        // Invalidate any earlier background refresh so ConflictReviewModal only closes after drain completes
        refreshSeqRef.current += 1;
        const uid = repository.getCurrentUid() || account.uid;
        const ws = activeWorkspaceRef.current;
        const existingMut = await getOutboxMutation(opId);
        if (isWipingRef.current || startWipeSeq !== wipeSeqRef.current) {
          throw new SyncEngineError('NETWORK_ERROR', 'Session teardown is in progress.');
        }
        const matchingWs =
          ws && existingMut && ws.trip.id === existingMut.tripId ? ws : null;
        const matchingActiveWs =
          activeWorkspace && existingMut && activeWorkspace.trip.id === existingMut.tripId
            ? activeWorkspace
            : null;
        const matchingOverview = existingMut
          ? (rawTrips.find((tr) => tr.trip.id === existingMut.tripId) ?? null)
          : null;
        const targetWorkspace = matchingWs ?? matchingActiveWs ?? matchingOverview;

        if (choice === 'keep-mine' || choice === 'merge') {
          const serverSnap = existingMut?.serverConflictSnapshot ?? null;

          if (
            targetWorkspace &&
            serverSnap &&
            isExpensePinLockedForUser(serverSnap, targetWorkspace, uid)
          ) {
            throw new SyncEngineError(
              'PERMISSION_DENIED',
              'This expense belongs to a PIN-locked member profile and can only be modified by its owner or a trip admin',
            );
          }
        }

        const actorMemberId =
          targetWorkspace?.myMemberId ??
          (targetWorkspace?.allMembers ?? targetWorkspace?.members)?.find((m) =>
            m.claimedByUids.includes(uid),
          )?.id;

        const stampedMerged =
          choice === 'merge' && mergedExpense
            ? {
                ...mergedExpense,
                updatedByUid: uid,
                ...(actorMemberId ? { updatedByMemberId: actorMemberId } : {}),
              }
            : mergedExpense;

        const rebased = await resolveOutboxConflict(opId, choice, stampedMerged, {
          actorUid: uid,
          ...(actorMemberId ? { actorMemberId } : {}),
        });
        if (isWipingRef.current || startWipeSeq !== wipeSeqRef.current) {
          throw new SyncEngineError('NETWORK_ERROR', 'Session teardown is in progress.');
        }
        if (rebased) {
          registerLocalTabEnqueuedOpId(rebased.opId);
        }
        const onlineNow =
          isOnlineRef.current && (typeof navigator === 'undefined' || navigator.onLine);
        let conflictDrainedOnline = onlineNow && !rebased;
        if (rebased && onlineNow) {
          const drainWipeSeq = wipeSeqRef.current;
          const drainAuthEpoch = authEpochRef.current;
          const drainTripId = rebased.tripId;
          const drainPromise = drainTripOutbox(drainTripId, repository, {
            expectedOpId: rebased.opId,
          });
          try {
            const drainReport = await withTimeout(
              drainPromise,
              POST_SAVE_DRAIN_TIMEOUT_MS,
              'Conflict resolution drain timed out',
            );
            conflictDrainedOnline =
              drainReport.committedCount > 0 ||
              drainReport.conflictCount > 0 ||
              drainReport.errors.length === 0;
            if (
              isMountedRef.current &&
              drainWipeSeq === wipeSeqRef.current &&
              drainAuthEpoch === authEpochRef.current &&
              !isNoSessionNow()
            ) {
              if (drainReport.committedExpenses.length > 0) {
                patchCommittedExpensesLocally(drainTripId, drainReport.committedExpenses);
              }
              if (drainReport.errors.length === 0 && drainReport.conflictCount === 0) {
                updateLastSyncTimestamp();
              }
            }
          } catch (err: unknown) {
            conflictDrainedOnline = false;
            if (classifyDiagnosticOutcome(err) === 'timeout') {
              void drainPromise
                .then((lateReport) => {
                  if (
                    !isMountedRef.current ||
                    drainWipeSeq !== wipeSeqRef.current ||
                    drainAuthEpoch !== authEpochRef.current ||
                    isNoSessionNow()
                  ) {
                    return;
                  }
                  if (lateReport.committedExpenses.length > 0) {
                    patchCommittedExpensesLocally(drainTripId, lateReport.committedExpenses);
                  }
                  if (lateReport.errors.length === 0 && lateReport.conflictCount === 0) {
                    updateLastSyncTimestamp();
                  }
                  void refreshTripScopedAfterSave(drainTripId, {
                    drainedOnline:
                      lateReport.committedCount > 0 || lateReport.conflictCount > 0,
                  }).catch(() => undefined);
                })
                .catch(() => undefined);
            }
          }
        }
        const conflictTripId = rebased?.tripId ?? existingMut?.tripId;
        if (conflictTripId) {
          await refreshAfterCommittedMutation({
            scope: 'trip',
            tripId: conflictTripId,
            drainedOnline: conflictDrainedOnline,
          });
        } else {
          await refreshAfterCommittedMutation({ scope: 'full' });
        }
      }),
    [
      account.uid,
      activeWorkspace,
      isNoSessionNow,
      patchCommittedExpensesLocally,
      rawTrips,
      refreshAfterCommittedMutation,
      refreshTripScopedAfterSave,
      repository,
      trackAsyncOp,
      updateLastSyncTimestamp,
    ],
  );

  const wipeDeviceAndSignOut = useCallback(
    (options?: WipeDeviceAndSignOutOptions): Promise<WipeAllLocalDataResult> => {
      if (inFlightWipePromiseRef.current) {
        return inFlightWipePromiseRef.current;
      }
      const mode: SessionTeardownMode = options?.mode ?? 'device-reset';
      const inviteSnap =
        options?.preserveActiveInvite &&
        pendingInviteRef.current &&
        pendingInviteRef.current.preview &&
        !pendingInviteRef.current.error
          ? {
              tripId: pendingInviteRef.current.tripId,
              inviteSecret: pendingInviteRef.current.inviteSecret,
              flagOverrides: readSessionFlagOverrides(),
              preview: {
                ...pendingInviteRef.current.preview,
                members: pendingInviteRef.current.preview.members.map((m) => ({
                  ...m,
                  isClaimedByMe: false,
                })),
              },
              pendingExpenseId:
                readPendingExpenseDeepLink(pendingInviteRef.current.tripId)?.expenseId ?? null,
            }
          : null;

      // Cross-tab safety (F-02): if this tab is already in post-wipe no-session state (e.g. a
      // stale Retry / Clear button — including on an invite-preserving account switch) and
      // another tab has since signed in as a new account, abort without broadcasting `rm-wipe`
      // and adopt the live session instead of wiping the other tab.
      if (
        wipedSessionRef.current &&
        repository.mode === 'firebase' &&
        typeof repository.hasPersistedSignedInSession === 'function' &&
        repository.hasPersistedSignedInSession()
      ) {
        setLastTeardown(null);
        updatePreserveRemoteConfigOnNoSession(false);
        updateWipedSession(false);
        if (inviteSnap) {
          setPendingInvite((prev) =>
            prev
              ? {
                  ...prev,
                  accountSwitchError: null,
                  accountSwitchPartialWipe: false,
                }
              : null,
          );
        }
        setAuthSubEpoch((n) => n + 1);
        void refreshAll().catch(() => undefined);
        return Promise.resolve({ fullyCleared: false, remainingDbNames: [] });
      }

      // Latch remote-config preservation BEFORE flipping isWiping so FeatureFlagsProvider's
      // mid-wipe `noSession` effect and `subscribeAuthUid(null)` callback both observe the mode.
      updatePreserveRemoteConfigOnNoSession(mode === 'logout');
      isWipingRef.current = true;
      setIsWiping(true);
      if (inviteSnap) {
        setPendingInvite((prev) =>
          prev
            ? {
                ...prev,
                phase: 'switching-account',
                loading: true,
                previewRefreshError: null,
                accountResolveError: null,
                accountSwitchError: null,
                accountSwitchPartialWipe: false,
              }
            : null,
        );
      }

      const runTeardown = async (): Promise<WipeAllLocalDataResult> => {
        try {
        wipeSeqRef.current += 1;
        const switchRouteSeq = ++routeSeqRef.current;
        refreshSeqRef.current += 1;
        authEpochRef.current += 1;
        lastCommittedWorkspaceGenRef.current = ++workspaceGenRef.current;
        lastCommittedTripsGenRef.current = ++tripsGenRef.current;
        inFlightPassiveTripRefreshRef.current.clear();
        foregroundCoordinatorRef.current?.reset();
        clearPendingInviteSession();
        clearPendingGuestTripsMarker();
        clearOwnCommittedRecords();
        clearSyncStageDiagnostics();

        let wipeResult: WipeAllLocalDataResult = { fullyCleared: false, remainingDbNames: [] };
        let teardownErr: unknown = null;
        try {
          wipeResult = await repository.wipeAndSignOut({ mode });
        } catch (err: unknown) {
          teardownErr = err;
        }

        const shouldRestoreInvite = Boolean(inviteSnap && routeSeqRef.current === switchRouteSeq);
        wipeSeqRef.current += 1;
        routeSeqRef.current += 1;
        refreshSeqRef.current += 1;
        authEpochRef.current += 1;
        lastCommittedWorkspaceGenRef.current = ++workspaceGenRef.current;
        lastCommittedTripsGenRef.current = ++tripsGenRef.current;
        activeTripIdRef.current = null;
        activeWorkspaceRef.current = null;
        setAuthTransitionActive(false);
        pendingAnonymousTransferRef.current = null;
        setPendingAnonymousTransfer(null);
        setManualSyncFeedback(null);
        lastManualSyncMsRef.current = 0;
        clearLastSyncTimestamp();
        rawTripsRef.current = [];
        setRawTrips([]);
        myTripRequestsRef.current = [];
        setMyTripRequests([]);
        setAdminPendingRequests([]);
        setActiveTripId(null);
        setActiveWorkspace(null);
        setWorkspaceError(null);
        setFocusedExpenseId(null);
        setOutboxByTrip({});
        outboxReadSeqByTripRef.current.clear();
        setConflictModalOpen(false);
        setSavedPaymentTemplate({});
        const resetPrefs: NotificationPreferences = {
          ...DEFAULT_NOTIFICATION_PREFERENCES,
          mutedTripIds: [],
        };
        prefsSaveSeqRef.current += 1;
        notificationPrefsRef.current = resetPrefs;
        setNotificationPrefs(resetPrefs);
        setPushEnabled(false);
        setStoredInboxPointers([]);
        leaveGuestHome();
        dismissDeniedDeepLink();
        tripsReadRef.current = { uid: '', source: 'error' };
        setTripsReadState({ uid: '', source: 'error' });
        adminCheckUidRef.current = '';
        setAdminCheckStatus('resolved');
        hadPriorSessionRef.current = false;
        updateAuthRevokedNoSession(false);
        setLastTeardown({
          mode,
          fullyCleared: teardownErr ? false : wipeResult.fullyCleared,
          remainingDbNames: teardownErr ? [] : wipeResult.remainingDbNames,
          error: teardownErr,
          source: 'local',
        });
        setWipeEventCount((n) => n + 1);
        if (mode === 'device-reset') {
          setFullResetEventCount((n) => n + 1);
        }

        if (repository.mode === 'firebase') {
          // Do NOT call getAccountStatus() in Firebase mode after wipe: that would silently
          // call signInAnonymously() and repopulate IndexedDB + users/{uid} on a shared PC!
          updateWipedSession(true);
          const emptyAccount: SyncAccountStatus = {
            uid: '',
            isAnonymous: true,
            linkedProvider: null,
            displayName: '',
            email: null,
          };
          accountRef.current = emptyAccount;
          setAccount(emptyAccount);
          markAccountStatusResolved();
          bootPhaseRef.current = 'ready';
          setBootPhase('ready');
          if (shouldRestoreInvite) {
            setAuthSubEpoch((n) => n + 1);
          }
        } else {
          const freshAccount = await repository.getAccountStatus();
          accountRef.current = freshAccount;
          setAccount(freshAccount);
          accountStatusRef.current = 'resolved';
          setAccountStatus('resolved');
          bootPhaseRef.current = 'ready';
          setBootPhase('ready');
          if (shouldRestoreInvite) {
            setAuthSubEpoch((n) => n + 1);
          }
        }

        if (shouldRestoreInvite && inviteSnap) {
          savePendingInviteSession(inviteSnap.tripId, inviteSnap.inviteSecret);
          if (Object.keys(inviteSnap.flagOverrides).length > 0) {
            writeSessionFlagOverrides(inviteSnap.flagOverrides);
          } else {
            clearSessionFlagOverrides();
          }
          if (inviteSnap.pendingExpenseId) {
            savePendingExpenseDeepLink(inviteSnap.tripId, inviteSnap.pendingExpenseId);
          }
          setBrowserTripHash(inviteSnap.tripId);
          setPendingInvite({
            tripId: inviteSnap.tripId,
            inviteSecret: inviteSnap.inviteSecret,
            preview: inviteSnap.preview,
            loading: false,
            error: null,
            previewRefreshError: null,
            accountResolveError: null,
            accountSwitchError: teardownErr,
            accountSwitchPartialWipe: teardownErr ? true : !wipeResult.fullyCleared,
            phase: 'preview',
          });
        } else {
          clearSessionFlagOverrides();
          setPendingInvite(null);
          setBrowserTripHash(null);
          if (teardownErr) {
            throw teardownErr;
          }
        }

        return wipeResult;
        } finally {
          inFlightWipePromiseRef.current = null;
          isWipingRef.current = false;
          setIsWiping(false);
        }
      };

      const teardownPromise = runTeardown();
      inFlightWipePromiseRef.current = teardownPromise;
      return teardownPromise;
    },
    [
      dismissDeniedDeepLink,
      leaveGuestHome,
      refreshAll,
      repository,
      setAuthTransitionActive,
      updateAuthRevokedNoSession,
      updatePreserveRemoteConfigOnNoSession,
      updateWipedSession,
    ],
  );

  // Clear stale teardown banners & Retry buttons automatically as soon as any email account signs in,
  // and release sticky logout remote-config preservation once any authenticated UID attaches.
  useEffect(() => {
    if (account.uid) {
      updatePreserveRemoteConfigOnNoSession(false);
    }
    if (account.uid && !account.isAnonymous) {
      setLastTeardown(null);
    }
  }, [account.isAnonymous, account.uid, updatePreserveRemoteConfigOnNoSession]);

  // Listen for Service Worker push inbox updates (`RM_INBOX_UPDATED`) & OS notification clicks (`RM_NAVIGATE_DEEP_LINK`)
  useEffect(() => {
    if (
      typeof navigator === 'undefined' ||
      !('serviceWorker' in navigator) ||
      !navigator.serviceWorker ||
      typeof navigator.serviceWorker.addEventListener !== 'function'
    ) {
      return;
    }
    const onSwMessage = (event: MessageEvent) => {
      if (!isTrustedServiceWorkerMessageEvent(event)) {
        return;
      }
      const rawData = event.data as { type?: unknown } | null;
      if (!rawData || typeof rawData !== 'object') {
        return;
      }
      const parsedInbox = parseServiceWorkerInboxUpdatedMessage(rawData);
      const isDeepLinkMsg = rawData.type === 'RM_NAVIGATE_DEEP_LINK';
      if (!parsedInbox && !isDeepLinkMsg) {
        return;
      }
      if (isNoSessionNow() || !accountRef.current.uid) {
        return;
      }
      const wipeSeq = wipeSeqRef.current;
      void listInboxPointers()
        .then((rows) => {
          if (
            isMountedRef.current &&
            wipeSeq === wipeSeqRef.current &&
            !isNoSessionNow() &&
            accountRef.current.uid
          ) {
            setStoredInboxPointers(rows);
          }
        })
        .catch(() => undefined);
      if (parsedInbox) {
        foregroundCoordinatorRef.current?.onPushHint({
          tripId: parsedInbox.tripId,
          refreshAdmin: parsedInbox.refreshAdmin,
        });
      }
    };
    const sw = navigator.serviceWorker;
    sw.addEventListener('message', onSwMessage);
    return () => {
      sw.removeEventListener?.('message', onSwMessage);
    };
  }, [isNoSessionNow]);

  const markInboxItemRead = useCallback(async (id: string): Promise<void> => {
    setStoredInboxPointers((prev) =>
      prev.map((item) => (item.id === id && !item.read ? { ...item, read: true } : item)),
    );
    await markInboxPointerRead(id).catch(() => undefined);
  }, []);

  const markAllInboxRead = useCallback(async (): Promise<void> => {
    const uid = accountRef.current.uid;
    setStoredInboxPointers((prev) =>
      prev.map((item) =>
        !item.read && (!uid || item.scope === 'push' || item.scope === uid)
          ? { ...item, read: true }
          : item,
      ),
    );
    await markAllInboxPointersRead(uid || undefined).catch(() => undefined);
  }, []);

  const clearInboxHistory = useCallback(async (): Promise<void> => {
    setStoredInboxPointers([]);
    await clearAllInboxPointers().catch(() => undefined);
  }, []);

  // Clear in-memory workspace, IBANs, and trip state immediately in sibling tabs when
  // another tab invokes a shared-PC wipe via BroadcastChannel('rm-wipe') (F-015).
  useEffect(() => {
    if (typeof globalThis === 'undefined' || typeof globalThis.BroadcastChannel !== 'function') {
      return;
    }
    let channel: BroadcastChannel | null = null;
    try {
      channel = new globalThis.BroadcastChannel(WIPE_BROADCAST_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as {
          type?: string;
          senderTabId?: string;
          mode?: SessionTeardownMode;
        } | null;
        if (data?.type !== 'wipe-requested') {
          return;
        }
        // Ignore self-echo from this tab so D6-A invite-preserving switches never clear their own invite
        if (typeof data.senderTabId === 'string' && data.senderTabId === LOCAL_TAB_ID) {
          return;
        }
        const siblingMode: SessionTeardownMode =
          data.mode === 'logout' ? 'logout' : 'device-reset';
        updatePreserveRemoteConfigOnNoSession(siblingMode === 'logout');
        wipeSeqRef.current += 1;
        routeSeqRef.current += 1;
        refreshSeqRef.current += 1;
        authEpochRef.current += 1;
        lastCommittedWorkspaceGenRef.current = ++workspaceGenRef.current;
        lastCommittedTripsGenRef.current = ++tripsGenRef.current;
        inFlightPassiveTripRefreshRef.current.clear();
        foregroundCoordinatorRef.current?.reset();
        prefsSaveSeqRef.current += 1;
        clearOwnCommittedRecords();
        clearSyncStageDiagnostics();
        clearPendingInviteSession();
        if (typeof globalThis !== 'undefined') {
          clearMatchingWebStorage(globalThis.sessionStorage);
        }
        clearSessionFlagOverrides();
        activeTripIdRef.current = null;
        activeWorkspaceRef.current = null;
        setAuthTransitionActive(false);
        pendingAnonymousTransferRef.current = null;
        setPendingAnonymousTransfer(null);
        setManualSyncFeedback(null);
        lastManualSyncMsRef.current = 0;
        clearLastSyncTimestamp();
        rawTripsRef.current = [];
        setRawTrips([]);
        myTripRequestsRef.current = [];
        setMyTripRequests([]);
        setAdminPendingRequests([]);
        setActiveTripId(null);
        setActiveWorkspace(null);
        setWorkspaceError(null);
        setFocusedExpenseId(null);
        setPendingInvite(null);
        setOutboxByTrip({});
        outboxReadSeqByTripRef.current.clear();
        setConflictModalOpen(false);
        setSavedPaymentTemplate({});
        const resetPrefs: NotificationPreferences = {
          ...DEFAULT_NOTIFICATION_PREFERENCES,
          mutedTripIds: [],
        };
        notificationPrefsRef.current = resetPrefs;
        setNotificationPrefs(resetPrefs);
        setPushEnabled(false);
        setStoredInboxPointers([]);
        leaveGuestHome();
        dismissDeniedDeepLink();
        tripsReadRef.current = { uid: '', source: 'error' };
        setTripsReadState({ uid: '', source: 'error' });
        adminCheckUidRef.current = '';
        setAdminCheckStatus('resolved');
        hadPriorSessionRef.current = false;
        updateAuthRevokedNoSession(false);
        setLastTeardown({
          mode: siblingMode,
          fullyCleared: true,
          remainingDbNames: [],
          error: null,
          source: 'sibling',
        });
        setWipeEventCount((n) => n + 1);
        setSiblingWipeEventCount((n) => n + 1);
        if (siblingMode === 'device-reset') {
          setFullResetEventCount((n) => n + 1);
        }
        setBrowserTripHash(null);
        if (repository.mode === 'firebase') {
          updateWipedSession(true);
        }
        const emptyAccount: SyncAccountStatus = {
          uid: '',
          isAnonymous: true,
          linkedProvider: null,
          displayName: '',
          email: null,
        };
        accountRef.current = emptyAccount;
        setAccount(emptyAccount);
        accountStatusRef.current = 'resolved';
        setAccountStatus('resolved');
        bootPhaseRef.current = 'ready';
        setBootPhase('ready');
      };
    } catch {
      return;
    }
    return () => {
      try {
        channel?.close();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [
    dismissDeniedDeepLink,
    leaveGuestHome,
    repository.mode,
    setAuthTransitionActive,
    updateAuthRevokedNoSession,
    updatePreserveRemoteConfigOnNoSession,
    updateWipedSession,
  ]);

  const tripsWithOverlay = useMemo<JoinedTripOverview[]>(() => {
    return rawTrips.map((item) => {
      const muts = outboxByTrip[item.trip.id] ?? [];
      return {
        ...item,
        expenses: muts.length > 0 ? applyOutboxOverlay(item.expenses, muts) : item.expenses,
      };
    });
  }, [outboxByTrip, rawTrips]);

  const inboxItems = useMemo<ResolvedInboxItem[]>(() => {
    if (!account.uid) {
      return [];
    }
    const hideAmounts = Boolean(notificationPrefs.hideLockScreenAmounts);
    const tripMap = new Map<string, JoinedTripOverview>();
    for (const tr of tripsWithOverlay) {
      tripMap.set(tr.trip.id, tr);
    }

    return storedInboxPointers
      .filter((ptr) =>
        pendingAnonymousTransfer !== null
          ? ptr.scope === account.uid
          : ptr.scope === 'push' || ptr.scope === account.uid,
      )
      .map((ptr): ResolvedInboxItem | null => {
        const overview = ptr.tripId ? tripMap.get(ptr.tripId) : undefined;
        const tripName = overview?.trip.name;
        const isTripUnavailable = Boolean(ptr.tripId && !overview);

        if (ptr.kind === 'trip_approved') {
          return {
            id: ptr.id,
            kind: 'trip_approved',
            ...(ptr.tripId ? { tripId: ptr.tripId } : {}),
            ...(ptr.requestId ? { requestId: ptr.requestId } : {}),
            deepLink: ptr.deepLink,
            receivedAtIso: ptr.receivedAtIso,
            read: ptr.read,
            ...(tripName ? { tripName } : {}),
            isTripUnavailable,
            hideAmounts,
          };
        }

        const expense =
          ptr.expenseId && overview
            ? overview.expenses.find((e) => e.id === ptr.expenseId)
            : undefined;
        if (expense && overview && isSoloExpense(expense)) {
          const viewerMemberIds = new Set<string>();
          if (overview.myMemberId) {
            viewerMemberIds.add(overview.myMemberId);
          }
          for (const m of overview.allMembers ?? overview.members) {
            if (m.claimedByUids.includes(account.uid)) {
              viewerMemberIds.add(m.id);
            }
          }
          if (!viewerMemberIds.has(expense.payerMemberId)) {
            return null;
          }
        }
        const isDeletedExpense = Boolean(overview && (!expense || expense.isDeleted));
        const actorMemberId = expense?.updatedByMemberId || expense?.createdByMemberId;
        const actorNickname =
          actorMemberId && overview
            ? (overview.allMembers ?? overview.members).find((m) => m.id === actorMemberId)
                ?.nickname
            : undefined;

        return {
          id: ptr.id,
          kind: 'expense',
          ...(ptr.tripId ? { tripId: ptr.tripId } : {}),
          ...(ptr.expenseId ? { expenseId: ptr.expenseId } : {}),
          ...(ptr.actionHint ? { actionHint: ptr.actionHint } : {}),
          deepLink: ptr.deepLink,
          receivedAtIso: ptr.receivedAtIso,
          read: ptr.read,
          ...(tripName ? { tripName } : {}),
          ...(actorNickname ? { actorNickname } : {}),
          ...(expense?.description ? { expenseDescription: expense.description } : {}),
          ...(typeof expense?.baseAmountMinor === 'number'
            ? { amountMinor: expense.baseAmountMinor }
            : {}),
          ...(overview?.trip.baseCurrency ? { currency: overview.trip.baseCurrency } : {}),
          ...(expense ? { isSettlement: expense.type === 'settlement' } : {}),
          isDeletedExpense,
          isTripUnavailable,
          hideAmounts,
        };
      })
      .filter((item): item is ResolvedInboxItem => item !== null);
  }, [
    account.uid,
    notificationPrefs.hideLockScreenAmounts,
    pendingAnonymousTransfer,
    storedInboxPointers,
    tripsWithOverlay,
  ]);

  const unreadInboxCount = useMemo(
    () => inboxItems.filter((item) => !item.read).length,
    [inboxItems],
  );

  const activeExpenses = useMemo<Expense[]>(() => {
    if (!activeWorkspace) return [];
    const muts = outboxByTrip[activeWorkspace.trip.id] ?? [];
    return muts.length > 0
      ? applyOutboxOverlay(activeWorkspace.expenses, muts)
      : activeWorkspace.expenses;
  }, [activeWorkspace, outboxByTrip]);

  const allOutboxMutations = useMemo<OutboxMutation[]>(() => {
    const all: OutboxMutation[] = [];
    for (const list of Object.values(outboxByTrip)) {
      all.push(...list);
    }
    return all;
  }, [outboxByTrip]);

  const outboxMutations = useMemo<OutboxMutation[]>(() => {
    if (activeTripId && outboxByTrip[activeTripId]) {
      return outboxByTrip[activeTripId] ?? [];
    }
    return allOutboxMutations;
  }, [activeTripId, allOutboxMutations, outboxByTrip]);

  const queuedCount = useMemo(
    () =>
      outboxMutations.filter((m) => m.status === 'queued' || m.status === 'syncing').length,
    [outboxMutations],
  );

  const conflicts = useMemo(
    () => outboxMutations.filter((m) => m.status === 'conflict'),
    [outboxMutations],
  );

  const totalQueuedCount = useMemo(
    () =>
      allOutboxMutations.filter((m) => m.status === 'queued' || m.status === 'syncing').length,
    [allOutboxMutations],
  );

  const totalConflicts = useMemo(
    () => allOutboxMutations.filter((m) => m.status === 'conflict'),
    [allOutboxMutations],
  );

  useEffect(() => {
    if (totalConflicts.length === 0 && conflictModalOpen) {
      setConflictModalOpen(false);
    }
  }, [conflictModalOpen, totalConflicts.length]);

  const focusExpense = useCallback((expenseId: string | null) => {
    setFocusedExpenseId(expenseId);
    if (activeTripIdRef.current) {
      setBrowserTripHash(activeTripIdRef.current, expenseId);
    }
  }, []);

  const clearFocusedExpense = useCallback(() => {
    focusExpense(null);
  }, [focusExpense]);

  const executeExpenseMutationImmediate = useCallback(
    async (
      input: EnqueueOutboxMutationInput,
    ): Promise<{
      mutation: OutboxMutation | null;
      tripId: string;
      drainedOnline: boolean;
      evictedError: SyncEngineError | null;
    }> => {
      assertTripWritable(input.tripId);
      const startWipeSeq = wipeSeqRef.current;
      const ws = activeWorkspaceRef.current;
      const uid = repository.getCurrentUid() || account.uid;
      if (ws && ws.trip.id === input.tripId) {
        if (input.opType === 'create') {
          if (isExpensePinLockedForUser(input.proposedExpense, ws, uid)) {
            throw new SyncEngineError(
              'PERMISSION_DENIED',
              'Cannot create an expense attributed to a PIN-locked member profile owned by another user',
            );
          }
          if (!canUserManageSettlement(input.proposedExpense, ws, uid)) {
            throw new SyncEngineError(
              'PERMISSION_DENIED',
              'Only the payer, recipient, or a trip admin can record a settlement',
            );
          }
        } else {
          const target =
            ws.expenses.find((e) => e.id === input.expenseId) ??
            input.baseSnapshot ??
            input.proposedExpense;
          if (isExpensePinLockedForUser(target, ws, uid)) {
            throw new SyncEngineError(
              'PERMISSION_DENIED',
              'This expense belongs to a PIN-locked member profile and can only be modified by its owner or a trip admin',
            );
          }
          if (!canUserManageSettlement(target, ws, uid)) {
            throw new SyncEngineError(
              'PERMISSION_DENIED',
              'Only the payer, recipient, or a trip admin can modify or undo a settlement',
            );
          }
        }
      }

      if (typeof indexedDB === 'undefined' || typeof indexedDB.open !== 'function') {
        const fallbackMutation: OutboxMutation = {
          opId: input.opId ?? generateRandomId('op'),
          tripId: input.tripId,
          expenseId: input.expenseId,
          opType: input.opType,
          baseRevision: input.opType === 'create' ? 0 : input.baseRevision,
          baseSnapshot: input.opType === 'create' ? null : input.baseSnapshot,
          proposedExpense: {
            ...input.proposedExpense,
            id: input.expenseId,
            tripId: input.tripId,
            isDeleted:
              input.opType === 'soft-delete'
                ? true
                : input.opType === 'create' || input.opType === 'restore'
                  ? false
                  : input.proposedExpense.isDeleted,
            revision: (input.opType === 'create' ? 0 : input.baseRevision) + 1,
          },
          status: 'queued',
          retryCount: 0,
          queuedAtIso: input.queuedAtIso ?? new Date().toISOString(),
        };
        const fallbackOutcome = await repository.commitOutboxMutationTransaction(fallbackMutation);
        if (fallbackOutcome.status === 'committed') {
          recordOwnCommittedExpense(fallbackOutcome.expense, fallbackMutation.opId);
        }
        updateLastSyncTimestamp();
        return {
          mutation: fallbackMutation,
          tripId: input.tripId,
          drainedOnline: true,
          evictedError: null,
        };
      }

      // Only re-anchor non-create baseRevision/baseSnapshot when the newer revision is a
      // verified own commit from this browser/session (never remote edits or another device).
      const buildNormalizedInput = (): EnqueueOutboxMutationInput => {
        const liveWs = activeWorkspaceRef.current;
        const latestServer =
          input.opType !== 'create' && liveWs && liveWs.trip.id === input.tripId
            ? (liveWs.expenses.find((e) => e.id === input.expenseId) ?? null)
            : null;
        const ownCommit =
          input.opType !== 'create'
            ? getLatestOwnCommittedRecord(input.tripId, input.expenseId)
            : null;
        const shouldReanchorToOwnCommit =
          ownCommit !== null &&
          ownCommit.revision > input.baseRevision &&
          ((latestServer !== null &&
            latestServer.revision === ownCommit.revision &&
            latestServer.updatedAtIso === ownCommit.updatedAtIso) ||
            (!latestServer || latestServer.revision < ownCommit.revision));
        const currentAuthorUid =
          input.authorUid || accountRef.current.uid || repository.getCurrentUid() || undefined;
        return {
          ...(shouldReanchorToOwnCommit && ownCommit
            ? {
                ...input,
                baseRevision: ownCommit.revision,
                baseSnapshot: ownCommit.expense,
              }
            : input),
          ...(currentAuthorUid ? { authorUid: currentAuthorUid } : {}),
        };
      };

      let normalizedInput = buildNormalizedInput();
      let queued: OutboxMutation | null;
      try {
        queued = await enqueueOutboxMutation(normalizedInput, {
          skipStaleSyncingRecovery: hasInFlightTripDrain(normalizedInput.tripId),
        });
        if (queued) {
          registerLocalTabEnqueuedOpId(queued.opId);
        }
      } catch (enqueueErr: unknown) {
        if (!isOutboxSyncingRaceError(enqueueErr)) {
          throw enqueueErr;
        }
        const hadLocalDrain = await withTimeout(
          waitForInFlightTripDrain(normalizedInput.tripId),
          POST_SAVE_DRAIN_TIMEOUT_MS,
          'In-flight drain wait timed out',
        ).catch(() => true);
        if (!hadLocalDrain) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 150);
          });
        }
        if (isWipingRef.current || startWipeSeq !== wipeSeqRef.current) {
          throw new SyncEngineError('NETWORK_ERROR', 'Session teardown is in progress.');
        }
        normalizedInput = buildNormalizedInput();
        try {
          queued = await enqueueOutboxMutation(normalizedInput, {
            skipStaleSyncingRecovery: hasInFlightTripDrain(normalizedInput.tripId),
          });
          if (queued) {
            registerLocalTabEnqueuedOpId(queued.opId);
          }
        } catch (retryErr: unknown) {
          if (isOutboxSyncingRaceError(retryErr)) {
            throw new SyncEngineError(
              'OUTBOX_SYNCING',
              retryErr instanceof Error ? retryErr.message : 'Outbox mutation is currently syncing',
            );
          }
          throw retryErr;
        }
      }
      if (isWipingRef.current || startWipeSeq !== wipeSeqRef.current) {
        throw new SyncEngineError('NETWORK_ERROR', 'Session teardown is in progress.');
      }
      const onlineNow =
        isOnlineRef.current && (typeof navigator === 'undefined' || navigator.onLine);
      let drainedOnline = false;
      let evictedError: SyncEngineError | null = null;
      if (queued !== null && onlineNow) {
        const drainStart = Date.now();
        const drainWipeSeq = wipeSeqRef.current;
        const drainAuthEpoch = authEpochRef.current;
        const drainTripId = normalizedInput.tripId;
        const drainPromise = drainTripOutbox(drainTripId, repository, {
          expectedOpId: queued.opId,
        });
        try {
          const drainReport = await withTimeout(
            drainPromise,
            POST_SAVE_DRAIN_TIMEOUT_MS,
            'Outbox drain timed out',
          );
          recordSyncStage(
            'outbox_drain',
            drainReport.errors.length === 0 ? 'ok' : 'error',
            Date.now() - drainStart,
          );
          const drainStillValid =
            isMountedRef.current &&
            drainWipeSeq === wipeSeqRef.current &&
            drainAuthEpoch === authEpochRef.current &&
            !isNoSessionNow();
          if (drainStillValid && drainReport.committedExpenses.length > 0) {
            patchCommittedExpensesLocally(drainTripId, drainReport.committedExpenses);
          }
          const ownEvicted = drainReport.evictedOps.find((entry) => entry.opId === queued.opId);
          if (ownEvicted) {
            evictedError = new SyncEngineError(ownEvicted.code, ownEvicted.message);
          }
          drainedOnline =
            drainReport.committedCount > 0 ||
            drainReport.conflictCount > 0 ||
            drainReport.evictedOps.length > 0 ||
            drainReport.errors.length === 0;
          if (drainStillValid && drainReport.errors.length === 0) {
            updateLastSyncTimestamp();
          }
        } catch (err: unknown) {
          const outcome = classifyDiagnosticOutcome(err);
          recordSyncStage(
            'outbox_drain',
            outcome,
            Date.now() - drainStart,
            extractSafeDiagnosticErrorCode(err),
          );
          if (outcome === 'timeout') {
            // If the timed-out drain finishes later on the server, splice committed expenses and
            // refresh the trip outbox so the UI does not stay stuck on "queued" after IDB clears.
            void drainPromise
              .then((lateReport) => {
                if (
                  !isMountedRef.current ||
                  drainWipeSeq !== wipeSeqRef.current ||
                  drainAuthEpoch !== authEpochRef.current ||
                  isNoSessionNow()
                ) {
                  return;
                }
                if (lateReport.committedExpenses.length > 0) {
                  patchCommittedExpensesLocally(drainTripId, lateReport.committedExpenses);
                }
                if (lateReport.errors.length === 0) {
                  updateLastSyncTimestamp();
                }
                void refreshTripScopedAfterSave(drainTripId, {
                  drainedOnline:
                    lateReport.committedCount > 0 ||
                    lateReport.conflictCount > 0 ||
                    lateReport.evictedOps.length > 0,
                }).catch(() => undefined);
              })
              .catch(() => undefined);
          }
          // Outbox mutation is already durably queued; keep drainedOnline = false so
          // mutationChainRef releases promptly and refresh surfaces the queued edit.
          drainedOnline = false;
        }
      }
      return { mutation: queued, tripId: normalizedInput.tripId, drainedOnline, evictedError };
    },
    [
      account.uid,
      assertTripWritable,
      isNoSessionNow,
      patchCommittedExpensesLocally,
      refreshTripScopedAfterSave,
      repository,
      updateLastSyncTimestamp,
    ],
  );

  const submitExpenseMutation = useCallback(
    async (input: EnqueueOutboxMutationInput): Promise<OutboxMutation | null> => {
      const result = await runSerializedMutation(() => executeExpenseMutationImmediate(input));
      // Keep post-save refresh outside mutationChainRef so a stalled read after Expense A
      // can never block Expense B from reaching IndexedDB outbox.
      await refreshTripScopedAfterSave(result.tripId, { drainedOnline: result.drainedOnline });
      if (result.evictedError) {
        throw result.evictedError;
      }
      return result.mutation;
    },
    [executeExpenseMutationImmediate, refreshTripScopedAfterSave, runSerializedMutation],
  );

  const softDeleteExpense = useCallback(
    async (expense: Expense): Promise<void> => {
      const result = await runSerializedMutation(async () => {
        const ws = activeWorkspaceRef.current;
        const uid = repository.getCurrentUid() || account.uid;
        const serverExpense =
          ws && ws.trip.id === expense.tripId
            ? (ws.expenses.find((e) => e.id === expense.id) ?? null)
            : null;
        const authoritative = serverExpense ?? expense;

        if (
          ws &&
          ws.trip.id === expense.tripId &&
          isExpensePinLockedForUser(authoritative, ws, uid)
        ) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'This expense belongs to a PIN-locked member profile and can only be deleted by its owner or a trip admin',
          );
        }

        const nowIso = new Date().toISOString();
        const pool = ws ? (ws.allMembers ?? ws.members) : [];
        const claimedMember = pool.find((m) => m.claimedByUids.includes(uid));
        const actorMemberId = ws?.myMemberId ?? claimedMember?.id ?? uid;

        return executeExpenseMutationImmediate({
          tripId: expense.tripId,
          expenseId: expense.id,
          opType: 'soft-delete',
          baseRevision: Math.max(1, serverExpense?.revision ?? expense.revision),
          baseSnapshot: authoritative,
          proposedExpense: {
            ...expense,
            createdByMemberId: authoritative.createdByMemberId,
            createdByUid: authoritative.createdByUid,
            createdAtIso: authoritative.createdAtIso,
            isDeleted: true,
            updatedAtIso: nowIso,
            updatedByMemberId: actorMemberId,
            updatedByUid: uid,
          },
        });
      });
      await refreshTripScopedAfterSave(result.tripId, { drainedOnline: result.drainedOnline });
      if (result.evictedError) {
        throw result.evictedError;
      }
    },
    [
      account.uid,
      executeExpenseMutationImmediate,
      refreshTripScopedAfterSave,
      repository,
      runSerializedMutation,
    ],
  );

  const restoreExpense = useCallback(
    async (expense: Expense): Promise<void> => {
      const result = await runSerializedMutation(async () => {
        const ws = activeWorkspaceRef.current;
        const uid = repository.getCurrentUid() || account.uid;
        const serverExpense =
          ws && ws.trip.id === expense.tripId
            ? (ws.expenses.find((e) => e.id === expense.id) ?? expense)
            : expense;

        if (
          ws &&
          ws.trip.id === expense.tripId &&
          isExpensePinLockedForUser(serverExpense, ws, uid)
        ) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'This expense belongs to a PIN-locked member profile and can only be restored by its owner or a trip admin',
          );
        }

        const nowIso = new Date().toISOString();
        const pool = ws ? (ws.allMembers ?? ws.members) : [];
        const claimedMember = pool.find((m) => m.claimedByUids.includes(uid));
        const actorMemberId = ws?.myMemberId ?? claimedMember?.id ?? uid;

        return executeExpenseMutationImmediate({
          tripId: expense.tripId,
          expenseId: expense.id,
          opType: 'restore',
          baseRevision: Math.max(1, serverExpense.revision),
          baseSnapshot: serverExpense,
          proposedExpense: {
            ...expense,
            createdByMemberId: serverExpense.createdByMemberId,
            createdByUid: serverExpense.createdByUid,
            createdAtIso: serverExpense.createdAtIso,
            isDeleted: false,
            updatedAtIso: nowIso,
            updatedByMemberId: actorMemberId,
            updatedByUid: uid,
          },
        });
      });
      await refreshTripScopedAfterSave(result.tripId, { drainedOnline: result.drainedOnline });
      if (result.evictedError) {
        throw result.evictedError;
      }
    },
    [
      account.uid,
      executeExpenseMutationImmediate,
      refreshTripScopedAfterSave,
      repository,
      runSerializedMutation,
    ],
  );

  const recordSettlementTransfer = useCallback(
    async (transfer: SettlementTransfer, descriptionOverride?: string): Promise<Expense> => {
      const { settlementExpense, result } = await runSerializedMutation(async () => {
        const ws = activeWorkspaceRef.current;
        if (!ws) {
          throw new SyncEngineError('INVALID_INPUT', 'No active trip workspace');
        }
        assertTripWritable(ws.trip.id);
        if (
          !transfer.fromMemberId ||
          !transfer.toMemberId ||
          transfer.fromMemberId === transfer.toMemberId ||
          !Number.isSafeInteger(transfer.amountMinor) ||
          transfer.amountMinor <= 0
        ) {
          throw new SyncEngineError('INVALID_INPUT', 'Invalid settlement transfer');
        }

        const uid = repository.getCurrentUid() || account.uid;
        const now = new Date();
        const nowIso = now.toISOString();
        const todayDate = getTodayLocalIsoDate(now);
        const expenseId = generateRandomId('stl');
        const pool = ws.allMembers ?? ws.members;

        const claimedMember = pool.find((m) => m.claimedByUids.includes(uid));
        const fromCandidate = pool.find((m) => m.id === transfer.fromMemberId);
        const toCandidate = pool.find((m) => m.id === transfer.toMemberId);
        const isAllowedPartyOrAdmin = Boolean(
          ws.isAdmin ||
            fromCandidate?.claimedByUids.includes(uid) ||
            toCandidate?.claimedByUids.includes(uid),
        );
        if (!isAllowedPartyOrAdmin) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Only the payer, recipient, or a trip admin can record a settlement transfer',
          );
        }

        const adminFallback = ws.isAdmin
          ? (pool.find((m) => m.claimedByUids.includes(uid)) ??
              pool.find((m) => m.claimedByUids.length === 0) ??
              fromCandidate ??
              pool[0])
          : undefined;
        const actorMemberId = ws.myMemberId ?? claimedMember?.id ?? adminFallback?.id;

        if (!actorMemberId) {
          throw new SyncEngineError(
            'PERMISSION_DENIED',
            'Claim your member profile before recording a settlement transfer',
          );
        }

        const fromName =
          pool.find((m) => m.id === transfer.fromMemberId)?.nickname ?? transfer.fromMemberId;
        const toName =
          pool.find((m) => m.id === transfer.toMemberId)?.nickname ?? transfer.toMemberId;
        const description = (
          descriptionOverride?.trim() || `Vyrovnanie: ${fromName} → ${toName}`
        ).slice(0, 160);

        const settlementExpense: Expense = {
          id: expenseId,
          tripId: ws.trip.id,
          type: 'settlement',
          description,
          payerMemberId: transfer.fromMemberId,
          originalAmountMinor: transfer.amountMinor,
          originalCurrency: ws.trip.baseCurrency,
          fxRateToBase: 1,
          fxRateSource: 'same-currency',
          baseAmountMinor: transfer.amountMinor,
          splitMode: 'exact',
          splitInputs: { [transfer.toMemberId]: transfer.amountMinor },
          splitsBaseMinorUnits: { [transfer.toMemberId]: transfer.amountMinor },
          expenseDate: todayDate,
          revision: 1,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
          createdByMemberId: actorMemberId,
          createdByUid: uid,
          updatedByMemberId: actorMemberId,
          updatedByUid: uid,
          isDeleted: false,
        };

        const result = await executeExpenseMutationImmediate({
          tripId: ws.trip.id,
          expenseId,
          opType: 'create',
          baseRevision: 0,
          baseSnapshot: null,
          proposedExpense: settlementExpense,
        });

        return { settlementExpense, result };
      });
      await refreshTripScopedAfterSave(result.tripId, { drainedOnline: result.drainedOnline });
      if (result.evictedError) {
        throw result.evictedError;
      }
      return settlementExpense;
    },
    [
      account.uid,
      executeExpenseMutationImmediate,
      refreshTripScopedAfterSave,
      repository,
      runSerializedMutation,
    ],
  );

  const isReadOnlyDemo = isDemoTripId(activeTripId) || isDemoTripId(activeWorkspace?.trip.id);

  const isNoSession = isWiping || isWipedSession || authRevokedNoSession;
  const signedInTripsConfirmed =
    Boolean(account.uid) &&
    !account.isAnonymous &&
    tripsReadState.uid === account.uid &&
    tripsReadState.source === 'server';
  const isTripsDegradedOrCached =
    tripsReadState.source === 'cache' || tripsReadState.source === 'error';

  const sessionMode: SessionMode =
    repository.mode === 'firebase'
      ? account.uid === '' &&
        (!repository.getCurrentUid() || authRevokedNoSession || isWipedSession)
        ? 'noSession'
        : account.isAnonymous
          ? 'guest'
          : 'signedIn'
      : !account.isAnonymous
        ? 'signedIn'
        : repository.isApprovalGateActive
          ? 'guest'
          : 'localOnly';

  const tripHydration: TripHydrationStatus =
    activeTripId && activeWorkspace?.trip.id !== activeTripId
      ? workspaceError
        ? 'failed'
        : 'loading'
      : 'ready';

  const value = useMemo<SyncContextValue>(
    () => ({
      repository,
      supportsAccountLinking,
      bootPhase,
      accountStatus,
      adminCheckStatus,
      authTransition,
      isWipedSession,
      authRevokedNoSession,
      isNoSession,
      wipeEventCount,
      fullResetEventCount,
      siblingWipeEventCount,
      lastTeardown,
      clearLastTeardown,
      preserveRemoteConfigOnNoSession,
      signedInTripsConfirmed,
      isTripsDegradedOrCached,
      guestHomeEntered,
      enterGuestHome,
      leaveGuestHome,
      deniedDeepLink,
      dismissDeniedDeepLink,
      retryBoot,
      retryPendingInviteAccountResolution,
      retryPendingInvitePreviewRefresh,
      clearPendingInviteSwitchError,
      isOnline,
      isSyncing,
      isPassiveRefreshing,
      passiveUpdateAnnouncementActive,
      isAsyncBusy,
      trackAsyncOp,
      lastSyncLabel,
      manualSyncFeedback,
      manualSyncNow,
      account,
      sessionMode,
      trips: tripsWithOverlay,
      activeTripId,
      activeWorkspace,
      tripHydration,
      workspaceError,
      retryTripHydration,
      isReadOnlyDemo,
      activeExpenses,
      focusedExpenseId,
      pendingInvite,
      outboxMutations,
      queuedCount,
      conflicts,
      totalQueuedCount,
      totalConflicts,
      conflictModalOpen,
      setConflictModalOpen,
      setPaymentModalOpen,
      focusExpense,
      clearFocusedExpense,
      submitExpenseMutation,
      softDeleteExpense,
      restoreExpense,
      recordSettlementTransfer,
      refreshAll,
      refreshActiveTripActivity,
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips,
      selectTrip,
      createTrip,
      submitTripCreation,
      myTripRequests,
      adminPendingRequests,
      cancelTripRequest,
      reviewTripRequest,
      refreshAdminRequests,
      sendEmailVerificationLink,
      refreshAccountVerification,
      acceptInvite,
      retryInviteHydration,
      openInviteFromLink,
      cancelInvite,
      updateGlobalDisplayName,
      updateProfileAndMemberName,
      renameTripMember,
      addTripMember,
      addTripMembersBatch,
      releaseMemberClaim,
      lockMyMemberToAccount,
      renameTrip,
      setMemberAdmin,
      saveSubgroup,
      deleteSubgroup,
      savedPaymentTemplate,
      saveSavedPaymentTemplate,
      applySavedPaymentsToActiveTrips,
      syncGlobalPaymentsToActiveTrips,
      savePaymentProfile,
      deletePaymentProfile,
      notificationPrefs,
      pushEnabled,
      inboxItems,
      unreadInboxCount,
      markInboxItemRead,
      markAllInboxRead,
      clearInboxHistory,
      saveNotificationPreferences,
      enablePushNotifications,
      disablePushNotifications,
      syncUserLocale,
      setOrVerifyMemberPin,
      rotateInviteSecret,
      mergeMembers,
      setTripSettled,
      linkEmailAccount,
      signInEmailAccount,
      pendingAnonymousTransfer,
      completeAnonymousTransfer,
      sendPasswordReset,
      syncNow,
      resolveConflict,
      isWiping,
      authSubEpoch,
      getSessionGuard,
      canReloadSafelyNow,
      wipeDeviceAndSignOut,
    }),
    [
      acceptInvite,
      account,
      accountStatus,
      activeExpenses,
      activeTripId,
      activeWorkspace,
      addTripMember,
      addTripMembersBatch,
      adminCheckStatus,
      authRevokedNoSession,
      authSubEpoch,
      authTransition,
      bootPhase,
      clearPendingInviteSwitchError,
      deniedDeepLink,
      dismissDeniedDeepLink,
      enterGuestHome,
      getSessionGuard,
      guestHomeEntered,
      isNoSession,
      isWipedSession,
      leaveGuestHome,
      retryBoot,
      retryPendingInviteAccountResolution,
      retryPendingInvitePreviewRefresh,
      signedInTripsConfirmed,
      supportsAccountLinking,
      wipeEventCount,
      fullResetEventCount,
      siblingWipeEventCount,
      lastTeardown,
      clearLastTeardown,
      preserveRemoteConfigOnNoSession,
      releaseMemberClaim,
      lockMyMemberToAccount,
      applySavedPaymentsToActiveTrips,
      syncGlobalPaymentsToActiveTrips,
      cancelInvite,
      canReloadSafelyNow,
      clearFocusedExpense,
      clearInboxHistory,
      completeAnonymousTransfer,
      conflictModalOpen,
      conflicts,
      createTrip,
      submitTripCreation,
      myTripRequests,
      adminPendingRequests,
      cancelTripRequest,
      reviewTripRequest,
      refreshAdminRequests,
      sendEmailVerificationLink,
      refreshAccountVerification,
      deletePaymentProfile,
      deleteSubgroup,
      disablePushNotifications,
      enablePushNotifications,
      focusExpense,
      focusedExpenseId,
      inboxItems,
      isAsyncBusy,
      isOnline,
      isPassiveRefreshing,
      isReadOnlyDemo,
      isSyncing,
      isTripsDegradedOrCached,
      isWiping,
      lastSyncLabel,
      linkEmailAccount,
      manualSyncFeedback,
      manualSyncNow,
      markAllInboxRead,
      markInboxItemRead,
      mergeMembers,
      notificationPrefs,
      openInviteFromLink,
      outboxMutations,
      passiveRefreshActiveTrip,
      passiveRefreshHomeTrips,
      passiveUpdateAnnouncementActive,
      pendingAnonymousTransfer,
      pendingInvite,
      pushEnabled,
      queuedCount,
      recordSettlementTransfer,
      refreshAll,
      refreshActiveTripActivity,
      renameTrip,
      renameTripMember,
      repository,
      resolveConflict,
      restoreExpense,
      retryInviteHydration,
      retryTripHydration,
      rotateInviteSecret,
      saveNotificationPreferences,
      savePaymentProfile,
      saveSavedPaymentTemplate,
      saveSubgroup,
      savedPaymentTemplate,
      selectTrip,
      sendPasswordReset,
      sessionMode,
      setMemberAdmin,
      setOrVerifyMemberPin,
      setTripSettled,
      signInEmailAccount,
      softDeleteExpense,
      submitExpenseMutation,
      syncNow,
      syncUserLocale,
      totalConflicts,
      totalQueuedCount,
      trackAsyncOp,
      tripHydration,
      tripsWithOverlay,
      unreadInboxCount,
      updateGlobalDisplayName,
      updateProfileAndMemberName,
      wipeDeviceAndSignOut,
      workspaceError,
    ],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useOptionalSync(): SyncContextValue | null {
  return useContext(SyncContext);
}

export function useSync(): SyncContextValue {
  const ctx = useContext(SyncContext);
  if (!ctx) {
    throw new Error('useSync must be used inside SyncProvider');
  }
  return ctx;
}
