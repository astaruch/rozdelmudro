/**
 * src/sync/types.ts
 *
 * Canonical types and repository contract for RozdelMúdro v3 Phase 2 Dual-Mode Sync Engine
 * (IndexedDB Local Store + Firebase Cloud `europe-west6`).
 */
import type { MemberProtectionMode, SyncAccountClaimSkipReason } from '../domain/security/accessPolicy';
import type { SessionTeardownMode, WipeAllLocalDataResult } from '../storage';
import type {
  FeatureFlagsFetchResult,
  FeatureFlagValues,
  RemoteFeatureFlagsConfig,
} from '../flags';
import type {
  ActivityLogEntry,
  Expense,
  Locale,
  NotificationPreferences,
  OutboxMutation,
  PaymentProfile,
  SavedPaymentTemplate,
  SupportedCurrency,
  TripMember,
  TripSubgroup,
  TripSummary,
} from '../domain/types';

export type SyncRepositoryMode = 'local' | 'firebase';

export type SyncErrorCode =
  | 'INVALID_INPUT'
  | 'VALIDATION_ERROR'
  | 'INVALID_INVITE'
  | 'INVALID_PIN'
  | 'PIN_LOCKED_OUT'
  | 'MEMBER_ALREADY_CLAIMED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'MAX_DEVICES_REACHED'
  | 'MAX_TRIP_MEMBERS_REACHED'
  | 'EMAIL_LINK_REQUIRED'
  | 'EMAIL_NOT_VERIFIED'
  | 'EMAIL_ALREADY_IN_USE'
  | 'INVALID_CREDENTIALS'
  | 'AUTH_RATE_LIMITED'
  | 'ACCOUNT_DISABLED'
  | 'INVITE_MEMBERSHIP_REQUIRED'
  | 'TOO_MANY_PENDING_REQUESTS'
  | 'TRANSFER_TOKEN_EXPIRED'
  | 'TRANSFER_CONSENT_REQUIRED'
  | 'GUEST_TRIPS_UNVERIFIED'
  | 'GUEST_TRANSFER_TOKEN_UNAVAILABLE'
  | 'OUTBOX_SYNCING'
  | 'FLAGS_REVISION_CONFLICT'
  | 'SERVER_UPDATE_PENDING'
  | 'CONFLICT'
  | 'AUTH_ERROR'
  | 'NETWORK_ERROR';

export class SyncEngineError extends Error {
  public readonly code: SyncErrorCode;
  public readonly lockedUntilIso?: string;
  public readonly remainingAttempts?: number;

  constructor(
    code: SyncErrorCode,
    message: string,
    meta?: { lockedUntilIso?: string; remainingAttempts?: number },
  ) {
    super(message);
    this.name = 'SyncEngineError';
    this.code = code;
    this.lockedUntilIso = meta?.lockedUntilIso;
    this.remainingAttempts = meta?.remainingAttempts;
  }
}

/**
 * Extracts a bounded, PII-free diagnostic error code for collapsed technical `<details>` views.
 */
export function getSyncErrorDiagnosticCode(err: unknown): string {
  if (err instanceof SyncEngineError) {
    return err.code;
  }
  if (err && typeof err === 'object' && 'code' in err) {
    const raw = (err as { code?: unknown }).code;
    if (typeof raw === 'string' && /^[A-Za-z0-9_./:-]{1,64}$/.test(raw.trim())) {
      return raw.trim();
    }
  }
  return 'UNKNOWN_ERROR';
}

/**
 * Returns true when an error represents a terminal trip-access failure
 * (`NOT_FOUND` / `PERMISSION_DENIED`) — matching both `SyncEngineError` and raw
 * Firestore/Firebase SDK error codes (`permission-denied`, `not-found`).
 */
export function isTerminalAccessError(err: unknown): boolean {
  if (err instanceof SyncEngineError) {
    return err.code === 'NOT_FOUND' || err.code === 'PERMISSION_DENIED';
  }
  if (err && typeof err === 'object' && 'code' in err) {
    const raw = (err as { code?: unknown }).code;
    if (typeof raw === 'string') {
      const normalized = raw.trim().toLowerCase();
      return (
        normalized === 'permission-denied' ||
        normalized === 'firestore/permission-denied' ||
        normalized === 'permission_denied' ||
        normalized === 'not-found' ||
        normalized === 'firestore/not-found' ||
        normalized === 'not_found'
      );
    }
  }
  return false;
}

export interface SetDisplayNameOptions {
  /** When true, only writes the display name if the persisted profile displayName is currently blank. */
  onlyIfBlank?: boolean;
}

export interface SyncAccountStatus {
  uid: string;
  isAnonymous: boolean;
  linkedProvider: 'email' | null;
  displayName: string;
  /** Transient in-memory email from the active Auth session only (never written to Firestore) */
  email?: string | null;
  emailVerified?: boolean;
  isPlatformAdmin?: boolean;
}

export interface LinkEmailAccountOptions {
  /** When true (UI Create-Account mode), throws EMAIL_ALREADY_IN_USE instead of falling back to sign-in */
  strictCreateOnly?: boolean;
}

export interface AnonymousGuestTripPreview {
  tripId: string;
  tripName: string;
  myNickname?: string;
}

export type TripCreationRequestStatus = 'pending' | 'approved' | 'rejected';

export interface TripCreationRequest {
  id: string;
  requesterUid: string;
  requesterDisplayName: string;
  contextTripId: string;
  contextTripName: string;
  tripName: string;
  baseCurrency: SupportedCurrency;
  creatorNickname: string;
  initialMemberNames: string[];
  status: TripCreationRequestStatus;
  createdAtIso: string;
  updatedAtIso: string;
  approvedTripId?: string;
  reviewedAtIso?: string;
  reviewedByUid?: string;
}

export interface AdminTripCreationRequest extends TripCreationRequest {
  requesterEmail: string | null;
  requesterEmailVerified: boolean;
}

export type SubmitTripCreationOutcome =
  | { kind: 'created'; result: CreateTripResult }
  | { kind: 'pending'; request: TripCreationRequest };

export interface AdminTripRequestsListResult {
  isPlatformAdmin: boolean;
  requests: AdminTripCreationRequest[];
}

export interface JoinedTripOverview {
  trip: TripSummary;
  members: TripMember[];
  /** Includes both active and archived members for historical balance & nickname resolution */
  allMembers?: TripMember[];
  expenses: Expense[];
  myMemberId: string | null;
  isAdmin: boolean;
}

export type TripsReadSource = 'server' | 'cache' | 'error';

export interface JoinedTripsReadResult {
  trips: JoinedTripOverview[];
  source: 'server' | 'cache';
}

export interface TripVersionProbeResult {
  exists: boolean;
  updatedAtIso: string | null;
  fromCache: boolean;
}

export interface TripVersionSnapshotEvent {
  exists: boolean;
  updatedAtIso: string | null;
  fromCache: boolean;
}

export interface GetTripWorkspaceOptions {
  /**
   * When false, skips fetching the `activity` subcollection (saving up to 100 reads on
   * passive refreshes). Defaults to true.
   */
  includeActivity?: boolean;
  /** When true, bypasses any in-memory member/expense ledger cache for this trip. */
  bypassLedgerCache?: boolean;
}

export interface TripWorkspace {
  trip: TripSummary;
  members: TripMember[];
  /** Includes both active and archived members for PIN-lock checks, historical re-edits, and nicknames */
  allMembers?: TripMember[];
  subgroups: TripSubgroup[];
  paymentProfiles: Record<string, PaymentProfile>;
  expenses: Expense[];
  activity: ActivityLogEntry[];
  /** False when fetched with `{ includeActivity: false }` so ActivityLogPanel can load on demand */
  activityLoaded?: boolean;
  /** True when any backing Firestore snapshot fell back to local persistence cache instead of server */
  fromCache?: boolean;
  myMemberId: string | null;
  isAdmin: boolean;
  inviteSecret?: string;
  inviteUrl?: string;
}

export interface CreateTripInput {
  name: string;
  baseCurrency: SupportedCurrency;
  creatorNickname?: string;
  initialMemberNames?: string[];
}

export interface CreateTripResult {
  trip: TripSummary;
  myMemberId: string;
  inviteSecret: string;
  inviteUrl: string;
}

export interface PreviewInviteMember {
  id: string;
  nickname: string;
  isClaimed: boolean;
  isLocked: boolean;
  isClaimedByMe: boolean;
  protectionMode: MemberProtectionMode;
  /** True when at least one device currently claims this slot (zero UIDs leaked) */
  isInUse: boolean;
}

export interface PreviewInviteResult {
  tripId: string;
  tripName: string;
  baseCurrency: SupportedCurrency;
  isSettled: boolean;
  members: PreviewInviteMember[];
}

export interface JoinTripInput {
  tripId: string;
  inviteSecret: string;
  memberId?: string;
  newNickname?: string;
  pin?: string;
  confirmAccountTakeover?: boolean;
}

export interface JoinTripResult {
  tripId: string;
  memberId: string;
  tripName: string;
  member?: TripMember;
  /** Set by SyncContext two-phase acceptInvite: false when Phase 2 workspace hydration failed */
  hydrated?: boolean;
}

export interface SaveSubgroupInput {
  id?: string;
  name: string;
  memberIds: string[];
}

export interface SavePaymentProfileOptions {
  updateGlobalTemplate?: boolean;
}

export type PinOperationMode = 'set' | 'verify-claim' | 'disable' | 'admin-reset';

export interface SetOrVerifyMemberPinInput {
  tripId: string;
  memberId: string;
  mode: PinOperationMode;
  pin?: string;
  currentPin?: string;
  confirmEvictOtherDevices?: boolean;
}

export interface SetOrVerifyMemberPinResult {
  ok: boolean;
  isLocked: boolean;
  protectionMode?: MemberProtectionMode;
  paymentProfileCleared?: boolean;
  remainingAttempts?: number;
  lockedUntilIso?: string;
}

export interface SyncAccountClaimPair {
  tripId: string;
  memberId: string;
}

export interface SyncAccountClaimPairOutcome {
  tripId: string;
  memberId: string;
  status: 'upgraded' | 'already-owned' | 'skipped';
  protectionMode?: MemberProtectionMode;
  reason?: SyncAccountClaimSkipReason;
}

export interface SyncAccountClaimResult {
  results: SyncAccountClaimPairOutcome[];
}

export interface RotateInviteSecretResult {
  inviteSecret: string;
  inviteUrl: string;
}

export interface MergeMembersResult {
  tripId: string;
  sourceMemberId: string;
  targetMemberId: string;
  updatedExpenseCount: number;
}

export interface AddTripMembersBatchResult {
  addedMembers: TripMember[];
  existingMatchedMembers: TripMember[];
  updatedAtIso: string;
}

export interface ReleaseMemberClaimResult {
  member: TripMember;
  clearedPaymentProfile: boolean;
  clearedPin: boolean;
  evictedUids?: string[];
  rotatedInviteSecret?: string;
}

export type CommitOutboxResult =
  | { status: 'committed'; expense: Expense }
  | { status: 'conflict'; serverExpense: Expense };

export interface RegisterPushTokenResult {
  enabled: boolean;
  tokenId?: string;
}

export interface SetFeatureFlagsMutationInput {
  expectedRevision: number;
  allowUrlOverrides: boolean;
  flags: FeatureFlagValues;
}

export interface WipeAndSignOutOptions {
  /** Teardown mode (`'logout'` preserves valid device UI preferences; default `'device-reset'`). */
  mode?: SessionTeardownMode;
}

export interface TripRepository {
  readonly mode: SyncRepositoryMode;
  readonly isApprovalGateActive?: boolean;
  getCurrentUid(): string;
  hasPersistedSignedInSession?(): boolean;
  subscribeToAuthChanges?(listener: () => void): () => void;
  subscribeAuthUid?(listener: (uid: string | null) => void): () => void;
  getFeatureFlags?(): Promise<FeatureFlagsFetchResult | null>;
  setFeatureFlags?(input: SetFeatureFlagsMutationInput): Promise<RemoteFeatureFlagsConfig>;
  getAccountStatus(): Promise<SyncAccountStatus>;
  getDisplayName(): Promise<string>;
  setDisplayName(displayName: string, options?: SetDisplayNameOptions): Promise<void>;
  syncUserLocale?(locale: Locale): Promise<void>;
  linkEmailAccount(
    email: string,
    password: string,
    options?: LinkEmailAccountOptions,
  ): Promise<SyncAccountStatus>;
  signInEmailAccount?(email: string, password: string): Promise<SyncAccountStatus>;
  captureAnonymousIdTokenForTransfer?(): Promise<string | null>;
  transferAnonymousSessionClaims?(prevIdToken: string, tripIds: string[]): Promise<string[]>;
  clearLocalGuestArtifactsOnDiscard?(
    prevAnonymousUid?: string,
    discardedTripIds?: readonly string[],
  ): void | Promise<void>;
  sendPasswordReset?(email: string): Promise<void>;
  sendEmailVerificationLink?(): Promise<void>;
  refreshAccountVerification?(): Promise<SyncAccountStatus>;
  /**
   * Lightweight Auth-only verification check (`reload(user)` with 0 Firestore reads while still
   * unverified). Returns true only when `emailVerified` is now true (after refreshing ID token).
   */
  checkEmailVerifiedFast?(): Promise<boolean>;
  listJoinedTrips(options?: { bypassLedgerCache?: boolean }): Promise<JoinedTripOverview[]>;
  listJoinedTripsWithMeta?(options?: {
    bypassLedgerCache?: boolean;
  }): Promise<JoinedTripsReadResult>;
  probeTripVersion?(tripId: string): Promise<TripVersionProbeResult>;
  subscribeTripVersion?(
    tripId: string,
    onVersion: (event: TripVersionSnapshotEvent) => void,
    onError?: (err: SyncEngineError) => void,
  ): () => void;
  subscribeOwnTripVersionBumps?(
    listener: (bump: { tripId: string; updatedAtIso: string }) => void,
  ): () => void;
  getTripWorkspace(tripId: string, options?: GetTripWorkspaceOptions): Promise<TripWorkspace>;
  createTrip(input: CreateTripInput): Promise<CreateTripResult>;
  submitTripCreation?(input: CreateTripInput): Promise<SubmitTripCreationOutcome>;
  listMyTripRequests?(): Promise<TripCreationRequest[]>;
  cancelTripRequest?(requestId: string): Promise<void>;
  listAdminTripRequests?(options?: { force?: boolean }): Promise<AdminTripRequestsListResult>;
  reviewTripRequest?(
    requestId: string,
    decision: 'approve' | 'reject',
  ): Promise<TripCreationRequest>;
  previewInvite(
    tripId: string,
    inviteSecret: string,
    options?: { allowAnonymousCreationAfterRevocation?: boolean },
  ): Promise<PreviewInviteResult>;
  joinTrip(input: JoinTripInput): Promise<JoinTripResult>;
  renameMember(tripId: string, memberId: string, newNickname: string): Promise<TripMember>;
  addTripMember(tripId: string, nickname: string): Promise<TripMember>;
  addTripMembersBatch(tripId: string, nicknames: string[]): Promise<AddTripMembersBatchResult>;
  releaseMemberClaim?(tripId: string, memberId: string): Promise<ReleaseMemberClaimResult>;
  syncAccountClaims?(
    pairs: SyncAccountClaimPair[],
    options?: { confirmAccountTakeover?: boolean },
  ): Promise<SyncAccountClaimResult>;
  renameTrip(tripId: string, newName: string): Promise<TripSummary>;
  setMemberAdmin(tripId: string, memberId: string, makeAdmin: boolean): Promise<TripSummary>;
  saveSubgroup(tripId: string, input: SaveSubgroupInput): Promise<TripSubgroup>;
  deleteSubgroup(tripId: string, subgroupId: string): Promise<void>;
  getSavedPaymentTemplate(): Promise<SavedPaymentTemplate>;
  saveSavedPaymentTemplate(input: SavedPaymentTemplate): Promise<SavedPaymentTemplate>;
  savePaymentProfile(
    tripId: string,
    memberId: string,
    input: SavedPaymentTemplate,
    options?: SavePaymentProfileOptions,
  ): Promise<PaymentProfile | null>;
  deletePaymentProfile(tripId: string, memberId: string): Promise<void>;
  getNotificationPreferences(): Promise<NotificationPreferences>;
  saveNotificationPreferences(prefs: NotificationPreferences): Promise<NotificationPreferences>;
  registerPushToken(options?: { permissionAlreadyGranted?: boolean }): Promise<RegisterPushTokenResult>;
  unregisterPushToken(): Promise<void>;
  getPushStatus?(): Promise<RegisterPushTokenResult>;
  setOrVerifyMemberPin(input: SetOrVerifyMemberPinInput): Promise<SetOrVerifyMemberPinResult>;
  rotateInviteSecret(tripId: string): Promise<RotateInviteSecretResult>;
  mergeMembers(
    tripId: string,
    sourceMemberId: string,
    targetMemberId: string,
  ): Promise<MergeMembersResult>;
  setTripSettled(tripId: string, isSettled: boolean): Promise<TripSummary>;
  commitOutboxMutationTransaction(mutation: OutboxMutation): Promise<CommitOutboxResult>;
  seedServerExpenseForSync(expense: Expense): Promise<void>;
  recoverConnection?(): Promise<boolean>;
  wipeAndSignOut(options?: WipeAndSignOutOptions): Promise<WipeAllLocalDataResult>;
}
