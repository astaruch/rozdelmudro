/**
 * functions/src/accessPolicy.ts
 *
 * Single Source of Truth for RozdelMúdro v3 access policies, member protection modes,
 * and declarative capability/RPC metadata.
 *
 * INVARIANT: This file MUST remain pure ES2022 TypeScript with ZERO imports (no Node,
 * Firebase, or relative imports) so both `functions/tsconfig.json` (NodeNext) and the
 * browser client (`src/domain/security/accessPolicy.ts` via Vite/Vitest/`tsc -b`) can
 * import it directly without pulling server modules into the PWA bundle.
 */

export const MEMBER_PROTECTION_MODES = ['open', 'pin', 'account', 'account_pin'] as const;

export type MemberProtectionMode = (typeof MEMBER_PROTECTION_MODES)[number];

export type MemberAccessLevel = 'guest' | 'pin_guest' | 'account';

/**
 * Mirrors `firestore.rules` `isNonAnonymousAuth()` cleanly across both Cloud
 * Functions and client/guardrail tests without importing `firebase-admin` or
 * `firebase-functions`: right after `linkWithCredential` + `getIdToken(true)`,
 * Firebase Auth can retain `sign_in_provider: 'anonymous'` while populating
 * `firebase.identities` (e.g. `{ email: [...] }`).
 */
export function isNonAnonymousAuthToken(token: unknown): boolean {
  if (!token || typeof token !== 'object' || Array.isArray(token)) {
    return false;
  }
  const firebaseClaim = (token as Record<string, unknown>)['firebase'];
  if (!firebaseClaim || typeof firebaseClaim !== 'object' || Array.isArray(firebaseClaim)) {
    return false;
  }
  const rawProvider = (firebaseClaim as Record<string, unknown>)['sign_in_provider'];
  const provider =
    typeof rawProvider === 'string' && rawProvider.trim().length > 0 ? rawProvider.trim() : null;
  if (provider && provider !== 'anonymous') {
    return true;
  }
  const identities = (firebaseClaim as Record<string, unknown>)['identities'];
  return Boolean(
    identities &&
      typeof identities === 'object' &&
      !Array.isArray(identities) &&
      Object.keys(identities as Record<string, unknown>).length > 0,
  );
}

/**
 * Canonical skip reasons returned by `manageTripMembers` (`sync-account-claim`)
 * across Cloud Functions, local emulator/demo repository, and client UI.
 */
export type SyncAccountClaimSkipReason =
  | 'not-joined'
  | 'not-member'
  | 'not-claimed'
  | 'owned-by-other'
  | 'confirm-takeover-required'
  | 'shared-pin-not-originator';

/**
 * Caller authentication floor enforced before handler execution:
 * - `signed_in`: any authenticated Firebase user (anonymous or Email/Password).
 * - `non_anonymous`: authenticated Email/Password user (never anonymous).
 * - `verified`: authenticated Email/Password user with `emailVerified === true`.
 */
export type CallerAuthRequirement = 'signed_in' | 'non_anonymous' | 'verified';

export type RequiredRole = 'TRIP_ADMIN' | 'PLATFORM_ADMIN';

/**
 * Relationship required between caller UID and a target member slot:
 * - `effective_owner`: `accountOwnerUid === uid` on `account`/`account_pin`,
 *   or `claimedByUids.includes(uid)` on `open`/`pin`.
 * - `claimant`: `claimedByUids.includes(uid)` (includes temporary PIN devices).
 * - `any`: any joined trip member (or unjoined caller during invite preview/join).
 */
export type MemberRelationRequirement = 'effective_owner' | 'claimant' | 'any';

export type AppCheckMode = 'standard' | 'limited_use';

export type AuthCheckMode = 'token' | 'live_account';

export interface ActionPolicyEntry {
  readonly id: string;
  readonly kind: 'rpc' | 'capability';
  readonly callableName?: string;
  readonly actionKey?: string;
  readonly callerAuth: CallerAuthRequirement;
  readonly requiredRole?: RequiredRole;
  readonly memberModes?: readonly MemberProtectionMode[];
  readonly memberRelation?: MemberRelationRequirement;
  readonly appCheckMode?: AppCheckMode;
  readonly authCheck?: AuthCheckMode;
  readonly rateLimitPerMin?: number;
  readonly description: string;
}

export interface MemberProtectionSnapshot {
  readonly protectionMode: MemberProtectionMode;
  readonly accountOwnerUid: string | null;
  readonly claimedByUids: readonly string[];
}

export function parseProtectionMode(raw: unknown): MemberProtectionMode | null {
  if (
    raw === 'open' ||
    raw === 'pin' ||
    raw === 'account' ||
    raw === 'account_pin'
  ) {
    return raw;
  }
  return null;
}

export function isMemberProtected(mode: MemberProtectionMode): boolean {
  return mode !== 'open';
}

export function memberHasPin(mode: MemberProtectionMode): boolean {
  return mode === 'pin' || mode === 'account_pin';
}

export function isAccountProtected(mode: MemberProtectionMode): boolean {
  return mode === 'account' || mode === 'account_pin';
}

export const MAX_OPEN_MEMBER_CLAIMED_UIDS = 3;
export const MAX_PROTECTED_MEMBER_CLAIMED_UIDS = 5;

/**
 * Pure invariant assertion run on every server/local member write before persistence.
 * Guarantees `protectionMode`, `accountOwnerUid`, derived `isLocked`, and `claimedByUids`
 * can never drift into an illegal combination.
 */
export function assertMemberProtectionInvariant(member: {
  readonly protectionMode: unknown;
  readonly accountOwnerUid: unknown;
  readonly isLocked: boolean;
  readonly claimedByUids: readonly string[];
}): void {
  const mode = parseProtectionMode(member.protectionMode);
  if (!mode) {
    throw new Error(`Invalid member protectionMode: "${String(member.protectionMode)}".`);
  }
  const expectedLocked = memberHasPin(mode);
  if (Boolean(member.isLocked) !== expectedLocked) {
    throw new Error(
      `Member invariant violation: protectionMode="${mode}" requires isLocked=${String(expectedLocked)}, got ${String(member.isLocked)}.`,
    );
  }
  const ownerUid = member.accountOwnerUid;
  const claimed = member.claimedByUids;
  if (!Array.isArray(claimed) || claimed.length > MAX_PROTECTED_MEMBER_CLAIMED_UIDS) {
    throw new Error(
      `Member invariant violation: claimedByUids length must be <= ${MAX_PROTECTED_MEMBER_CLAIMED_UIDS}.`,
    );
  }

  if (mode === 'open') {
    if (ownerUid !== null) {
      throw new Error('Member invariant violation: open mode must have accountOwnerUid === null.');
    }
    return;
  }

  if (mode === 'pin') {
    if (ownerUid !== null) {
      throw new Error('Member invariant violation: pin mode must have accountOwnerUid === null.');
    }
    if (claimed.length < 1) {
      throw new Error('Member invariant violation: pin mode requires at least 1 claimed UID.');
    }
    return;
  }

  if (typeof ownerUid !== 'string' || ownerUid.trim().length === 0) {
    throw new Error(
      `Member invariant violation: protectionMode="${mode}" requires a non-empty accountOwnerUid.`,
    );
  }
  if (mode === 'account') {
    if (claimed.length !== 1 || claimed[0] !== ownerUid) {
      throw new Error(
        'Member invariant violation: account mode requires exclusive claimedByUids === [accountOwnerUid].',
      );
    }
    return;
  }
  // mode === 'account_pin'
  if (!claimed.includes(ownerUid)) {
    throw new Error(
      'Member invariant violation: account_pin mode requires accountOwnerUid inside claimedByUids.',
    );
  }
}

/**
 * Central state-transition writer for member protection metadata.
 * Always derives `isLocked` from `mode` and validates the resulting invariant.
 */
export function applyProtection<
  T extends {
    protectionMode?: MemberProtectionMode;
    accountOwnerUid?: string | null;
    isLocked: boolean;
    claimedByUids: string[];
  },
>(
  member: T,
  mode: MemberProtectionMode,
  accountOwnerUid: string | null,
  claimedByUids?: readonly string[],
): T & { protectionMode: MemberProtectionMode; accountOwnerUid: string | null } {
  const nextClaimed = Array.from(new Set(claimedByUids ?? member.claimedByUids));
  const nextOwner = isAccountProtected(mode) ? accountOwnerUid : null;
  const updated = {
    ...member,
    protectionMode: mode,
    accountOwnerUid: nextOwner,
    isLocked: memberHasPin(mode),
    claimedByUids: nextClaimed,
  };
  assertMemberProtectionInvariant(updated);
  return updated;
}

/**
 * Read-only normalization for client deserialization (IndexedDB legacy store or pre-migration snapshots).
 * Server mutation handlers MUST fail closed via `parseProtectionMode()` instead of calling this.
 */
export function normalizeLegacyMemberProtection(raw: {
  readonly protectionMode?: unknown;
  readonly accountOwnerUid?: unknown;
  readonly isLocked?: unknown;
}): {
  readonly protectionMode: MemberProtectionMode;
  readonly accountOwnerUid: string | null;
  readonly isLocked: boolean;
} {
  const parsed = parseProtectionMode(raw.protectionMode);
  if (parsed) {
    const owner =
      isAccountProtected(parsed) &&
      typeof raw.accountOwnerUid === 'string' &&
      raw.accountOwnerUid.trim().length > 0
        ? raw.accountOwnerUid.trim()
        : null;
    if (isAccountProtected(parsed) && !owner) {
      // Malformed legacy/partial record: degrade safely for read display
      const fallbackMode: MemberProtectionMode = memberHasPin(parsed) ? 'pin' : 'open';
      return {
        protectionMode: fallbackMode,
        accountOwnerUid: null,
        isLocked: memberHasPin(fallbackMode),
      };
    }
    return {
      protectionMode: parsed,
      accountOwnerUid: owner,
      isLocked: memberHasPin(parsed),
    };
  }
  const locked = Boolean(raw.isLocked);
  return {
    protectionMode: locked ? 'pin' : 'open',
    accountOwnerUid: null,
    isLocked: locked,
  };
}

/**
 * Canonical effective-owner check shared by handlers, client capability resolver,
 * and the Firestore rule evaluator:
 * - Account-owned slots (`account` / `account_pin`): strictly `accountOwnerUid === uid`.
 * - Guest slots (`open` / `pin`): any active claimant (`claimedByUids.includes(uid)`).
 */
export function isEffectiveMemberOwner(
  member: MemberProtectionSnapshot,
  uid: string,
): boolean {
  const normalizedUid = typeof uid === 'string' ? uid.trim() : '';
  if (!normalizedUid) return false;
  if (isAccountProtected(member.protectionMode)) {
    return member.accountOwnerUid === normalizedUid;
  }
  return member.claimedByUids.includes(normalizedUid);
}

export function deriveMemberAccessLevel(input: {
  readonly isAnonymous: boolean;
  readonly member?: MemberProtectionSnapshot | null;
  readonly uid?: string | null;
  readonly hasAnyProtectedTrip?: boolean;
}): MemberAccessLevel {
  if (!input.isAnonymous) {
    return 'account';
  }
  if (input.member && input.uid) {
    const mode = input.member.protectionMode;
    if (memberHasPin(mode) && input.member.claimedByUids.includes(input.uid)) {
      return 'pin_guest';
    }
  }
  if (input.hasAnyProtectedTrip) {
    return 'pin_guest';
  }
  return 'guest';
}

export type MemberPolicyCheckResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: 'permission-denied' | 'failed-precondition';
      readonly message: string;
    };

/**
 * Pure synchronous in-transaction member & role policy predicate.
 * Called by handlers strictly AFTER their authz reads (never inside the callable wrapper).
 */
export function assertMemberPolicy(
  policy: ActionPolicyEntry,
  context: {
    readonly uid: string;
    readonly isTripAdmin?: boolean;
    readonly member?: MemberProtectionSnapshot | null;
  },
): MemberPolicyCheckResult {
  if (policy.requiredRole === 'TRIP_ADMIN' && !context.isTripAdmin) {
    return {
      ok: false,
      code: 'permission-denied',
      message: 'Only a Trip Admin can perform this action.',
    };
  }

  if (policy.memberModes && policy.memberModes.length > 0) {
    if (!context.member) {
      return {
        ok: false,
        code: 'failed-precondition',
        message: 'Target member profile is required for this action.',
      };
    }
    if (!policy.memberModes.includes(context.member.protectionMode)) {
      return {
        ok: false,
        code: 'failed-precondition',
        message: `Action "${policy.id}" is not allowed for member protectionMode "${context.member.protectionMode}".`,
      };
    }
  }

  if (policy.memberRelation && policy.memberRelation !== 'any') {
    if (!context.member) {
      return {
        ok: false,
        code: 'permission-denied',
        message: 'Target member profile is required for this action.',
      };
    }
    if (
      policy.memberRelation === 'effective_owner' &&
      !isEffectiveMemberOwner(context.member, context.uid)
    ) {
      return {
        ok: false,
        code: 'permission-denied',
        message: 'Only the effective owner of this member profile can perform this action.',
      };
    }
    if (
      policy.memberRelation === 'claimant' &&
      !context.member.claimedByUids.includes(context.uid)
    ) {
      return {
        ok: false,
        code: 'permission-denied',
        message: 'Only a claimed member of this profile can perform this action.',
      };
    }
  }

  return { ok: true };
}

export const ACTION_ACCESS_POLICY = {
  // ---------------------------------------------------------------------------
  // Callable RPCs (1-to-1 with functions/src/index.ts exports & routers)
  // ---------------------------------------------------------------------------
  'rpc:createTripInvite': {
    id: 'rpc:createTripInvite',
    kind: 'rpc',
    callableName: 'createTripInvite',
    callerAuth: 'signed_in',
    requiredRole: 'TRIP_ADMIN',
    appCheckMode: 'standard',
    authCheck: 'token',
    description: 'Create or regenerate an invite secret for an existing trip (Trip Admin).',
  },
  'rpc:previewInvite': {
    id: 'rpc:previewInvite',
    kind: 'rpc',
    callableName: 'previewInvite',
    callerAuth: 'signed_in',
    appCheckMode: 'standard',
    authCheck: 'token',
    rateLimitPerMin: 20,
    description: 'Preview trip metadata and member list for an invite link (signed-in, zero PII).',
  },
  'rpc:joinTrip': {
    id: 'rpc:joinTrip',
    kind: 'rpc',
    callableName: 'joinTrip',
    callerAuth: 'signed_in',
    appCheckMode: 'limited_use',
    authCheck: 'token',
    rateLimitPerMin: 30,
    description: 'Join a trip via invite secret by claiming a slot or creating a new member.',
  },
  'rpc:verifyOrSetPin.set': {
    id: 'rpc:verifyOrSetPin.set',
    kind: 'rpc',
    callableName: 'verifyOrSetPin',
    actionKey: 'set',
    callerAuth: 'signed_in',
    memberModes: ['open', 'pin', 'account', 'account_pin'],
    memberRelation: 'effective_owner',
    appCheckMode: 'limited_use',
    authCheck: 'token',
    rateLimitPerMin: 30,
    description: 'Set or change the 4-digit per-trip PIN on a member profile.',
  },
  'rpc:verifyOrSetPin.verify-claim': {
    id: 'rpc:verifyOrSetPin.verify-claim',
    kind: 'rpc',
    callableName: 'verifyOrSetPin',
    actionKey: 'verify-claim',
    callerAuth: 'signed_in',
    memberModes: ['pin', 'account_pin'],
    memberRelation: 'any',
    appCheckMode: 'limited_use',
    authCheck: 'token',
    rateLimitPerMin: 30,
    description: 'Verify a 4-digit PIN to attach another device to a PIN-locked member profile.',
  },
  'rpc:verifyOrSetPin.disable': {
    id: 'rpc:verifyOrSetPin.disable',
    kind: 'rpc',
    callableName: 'verifyOrSetPin',
    actionKey: 'disable',
    callerAuth: 'signed_in',
    memberModes: ['pin', 'account_pin'],
    memberRelation: 'effective_owner',
    appCheckMode: 'limited_use',
    authCheck: 'token',
    rateLimitPerMin: 30,
    description: 'Disable a 4-digit PIN (accountOwnerUid waives currentPin; anonymous wipes IBAN).',
  },
  'rpc:verifyOrSetPin.admin-reset': {
    id: 'rpc:verifyOrSetPin.admin-reset',
    kind: 'rpc',
    callableName: 'verifyOrSetPin',
    actionKey: 'admin-reset',
    callerAuth: 'signed_in',
    requiredRole: 'TRIP_ADMIN',
    memberModes: ['pin', 'account_pin'],
    memberRelation: 'any',
    appCheckMode: 'limited_use',
    authCheck: 'token',
    rateLimitPerMin: 30,
    description: 'Trip Admin PIN reset (strips PIN on account_pin keeping IBAN; resets pin to open).',
  },
  'rpc:rotateInviteSecret': {
    id: 'rpc:rotateInviteSecret',
    kind: 'rpc',
    callableName: 'rotateInviteSecret',
    callerAuth: 'signed_in',
    requiredRole: 'TRIP_ADMIN',
    appCheckMode: 'standard',
    authCheck: 'token',
    description: 'Explicitly rotate the trip invite secret (Trip Admin).',
  },
  'rpc:mergeMembers.merge': {
    id: 'rpc:mergeMembers.merge',
    kind: 'rpc',
    callableName: 'mergeMembers',
    actionKey: 'merge',
    callerAuth: 'signed_in',
    requiredRole: 'TRIP_ADMIN',
    appCheckMode: 'standard',
    authCheck: 'token',
    description: 'Merge duplicate member profiles within a trip (Trip Admin).',
  },
  'rpc:mergeMembers.transfer-session': {
    id: 'rpc:mergeMembers.transfer-session',
    kind: 'rpc',
    callableName: 'mergeMembers',
    actionKey: 'transfer-session',
    callerAuth: 'non_anonymous',
    appCheckMode: 'standard',
    authCheck: 'token',
    description: 'Transfer signed anonymous session claims onto an Email/Password account.',
  },
  'rpc:manageTripMembers.add': {
    id: 'rpc:manageTripMembers.add',
    kind: 'rpc',
    callableName: 'manageTripMembers',
    actionKey: 'add',
    callerAuth: 'signed_in',
    appCheckMode: 'standard',
    authCheck: 'token',
    rateLimitPerMin: 15,
    description: 'Add a new unclaimed member slot to a trip (bounded <= 50 members).',
  },
  'rpc:manageTripMembers.add-batch': {
    id: 'rpc:manageTripMembers.add-batch',
    kind: 'rpc',
    callableName: 'manageTripMembers',
    actionKey: 'add-batch',
    callerAuth: 'signed_in',
    appCheckMode: 'standard',
    authCheck: 'token',
    rateLimitPerMin: 15,
    description:
      'Atomically add one or more unclaimed member slots to a trip while reusing live active matches (bounded <= 50 active / <= 100 total).',
  },
  'rpc:manageTripMembers.release-claim': {
    id: 'rpc:manageTripMembers.release-claim',
    kind: 'rpc',
    callableName: 'manageTripMembers',
    actionKey: 'release-claim',
    callerAuth: 'signed_in',
    requiredRole: 'TRIP_ADMIN',
    appCheckMode: 'standard',
    authCheck: 'token',
    description: 'Release a member claim back to open, clearing PIN and per-trip IBAN (Trip Admin).',
  },
  'rpc:manageTripMembers.set-admin': {
    id: 'rpc:manageTripMembers.set-admin',
    kind: 'rpc',
    callableName: 'manageTripMembers',
    actionKey: 'set-admin',
    callerAuth: 'non_anonymous',
    requiredRole: 'TRIP_ADMIN',
    appCheckMode: 'standard',
    authCheck: 'token',
    description: 'Promote or demote an Account-owned member as Trip Admin (adds only accountOwnerUid).',
  },
  'rpc:manageTripMembers.sync-account-claim': {
    id: 'rpc:manageTripMembers.sync-account-claim',
    kind: 'rpc',
    callableName: 'manageTripMembers',
    actionKey: 'sync-account-claim',
    callerAuth: 'non_anonymous',
    appCheckMode: 'standard',
    authCheck: 'live_account',
    rateLimitPerMin: 10,
    description: 'Upgrade caller’s own claimed open/pin slots to account/account_pin after Email linking.',
  },
  'rpc:tripCreationGateRead.adminList': {
    id: 'rpc:tripCreationGateRead.adminList',
    kind: 'rpc',
    callableName: 'tripCreationGateRead',
    actionKey: 'adminList',
    callerAuth: 'signed_in',
    requiredRole: 'PLATFORM_ADMIN',
    appCheckMode: 'standard',
    authCheck: 'token',
    rateLimitPerMin: 30,
    description: 'Read-only Platform Admin pending trip requests check using reusable App Check.',
  },
  'rpc:tripCreationGate.submit': {
    id: 'rpc:tripCreationGate.submit',
    kind: 'rpc',
    callableName: 'tripCreationGate',
    actionKey: 'submit',
    callerAuth: 'signed_in',
    appCheckMode: 'limited_use',
    authCheck: 'live_account',
    description: 'Create trip immediately (Platform Admin) or submit verified email trip request.',
  },
  'rpc:tripCreationGate.cancel': {
    id: 'rpc:tripCreationGate.cancel',
    kind: 'rpc',
    callableName: 'tripCreationGate',
    actionKey: 'cancel',
    callerAuth: 'signed_in',
    appCheckMode: 'limited_use',
    authCheck: 'token',
    description: 'Cancel the caller’s own pending trip creation request.',
  },
  'rpc:tripCreationGate.adminList': {
    id: 'rpc:tripCreationGate.adminList',
    kind: 'rpc',
    callableName: 'tripCreationGate',
    actionKey: 'adminList',
    callerAuth: 'signed_in',
    requiredRole: 'PLATFORM_ADMIN',
    appCheckMode: 'limited_use',
    authCheck: 'token',
    description: 'Platform Admin pending trip requests list (mutation router alias).',
  },
  'rpc:tripCreationGate.review': {
    id: 'rpc:tripCreationGate.review',
    kind: 'rpc',
    callableName: 'tripCreationGate',
    actionKey: 'review',
    callerAuth: 'signed_in',
    requiredRole: 'PLATFORM_ADMIN',
    appCheckMode: 'limited_use',
    authCheck: 'token',
    description: 'Approve or reject a pending trip creation request (Platform Admin).',
  },
  'rpc:tripCreationGate.setFeatureFlags': {
    id: 'rpc:tripCreationGate.setFeatureFlags',
    kind: 'rpc',
    callableName: 'tripCreationGate',
    actionKey: 'setFeatureFlags',
    callerAuth: 'verified',
    requiredRole: 'PLATFORM_ADMIN',
    appCheckMode: 'limited_use',
    authCheck: 'live_account',
    description: 'CAS-guarded global feature flags update (live verified Platform Admin).',
  },

  // ---------------------------------------------------------------------------
  // Client Capabilities (resolved via src/domain/security/accessPolicy.ts)
  // ---------------------------------------------------------------------------
  'cap:editTripPaymentProfile': {
    id: 'cap:editTripPaymentProfile',
    kind: 'capability',
    callerAuth: 'signed_in',
    memberModes: ['pin', 'account', 'account_pin'],
    memberRelation: 'effective_owner',
    description: 'Write or delete per-trip IBAN/Revolut/TWINT payment profile.',
  },
  'cap:editGlobalSavedPayments': {
    id: 'cap:editGlobalSavedPayments',
    kind: 'capability',
    callerAuth: 'non_anonymous',
    description: 'Save global default payment details in users/{uid}.savedPayments.',
  },
  'cap:receiveTripPush': {
    id: 'cap:receiveTripPush',
    kind: 'capability',
    callerAuth: 'signed_in',
    memberModes: ['pin', 'account', 'account_pin'],
    memberRelation: 'claimant',
    description: 'Receive trip Web Push notifications for a protected member slot.',
  },
  'cap:renameMember': {
    id: 'cap:renameMember',
    kind: 'capability',
    callerAuth: 'signed_in',
    memberModes: ['open', 'pin', 'account', 'account_pin'],
    memberRelation: 'effective_owner',
    description: 'Rename own claimed member profile (or any member as Trip Admin).',
  },
  'cap:manageMemberPin': {
    id: 'cap:manageMemberPin',
    kind: 'capability',
    callerAuth: 'signed_in',
    memberModes: ['open', 'pin', 'account', 'account_pin'],
    memberRelation: 'effective_owner',
    description: 'Set, change, or remove a 4-digit PIN on a member profile.',
  },
  'cap:promoteTripAdmin': {
    id: 'cap:promoteTripAdmin',
    kind: 'capability',
    callerAuth: 'non_anonymous',
    requiredRole: 'TRIP_ADMIN',
    memberModes: ['account', 'account_pin'],
    description: 'Promote an Account-owned member to Trip Admin.',
  },
  'cap:requestNewTrip': {
    id: 'cap:requestNewTrip',
    kind: 'capability',
    callerAuth: 'verified',
    description: 'Submit a new trip creation request (verified Email/Password account).',
  },
} as const satisfies Record<string, ActionPolicyEntry>;

export type ActionPolicyId = keyof typeof ACTION_ACCESS_POLICY;

export function getActionPolicy(id: ActionPolicyId): ActionPolicyEntry {
  return ACTION_ACCESS_POLICY[id];
}

export function listRpcPolicyEntries(): ActionPolicyEntry[] {
  return (Object.values(ACTION_ACCESS_POLICY) as ActionPolicyEntry[]).filter(
    (entry) => entry.kind === 'rpc',
  );
}

export function listCallablePolicyIds(callableName: string): ActionPolicyId[] {
  return (Object.values(ACTION_ACCESS_POLICY) as ActionPolicyEntry[])
    .filter((entry) => entry.kind === 'rpc' && entry.callableName === callableName)
    .map((entry) => entry.id as ActionPolicyId);
}
