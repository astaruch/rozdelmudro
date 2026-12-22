/**
 * src/domain/security/accessPolicy.ts
 *
 * Browser/client single-source bridge to `functions/src/accessPolicy.ts`.
 * Never re-exported from `src/domain/security/index.ts` (which stays test/evaluator-only).
 */

export {
  ACTION_ACCESS_POLICY,
  applyProtection,
  assertMemberPolicy,
  assertMemberProtectionInvariant,
  deriveMemberAccessLevel,
  getActionPolicy,
  isAccountProtected,
  isEffectiveMemberOwner,
  isMemberProtected,
  isNonAnonymousAuthToken,
  listCallablePolicyIds,
  listRpcPolicyEntries,
  MAX_OPEN_MEMBER_CLAIMED_UIDS,
  MAX_PROTECTED_MEMBER_CLAIMED_UIDS,
  MEMBER_PROTECTION_MODES,
  memberHasPin,
  normalizeLegacyMemberProtection,
  parseProtectionMode,
  type ActionPolicyEntry,
  type ActionPolicyId,
  type AppCheckMode,
  type AuthCheckMode,
  type CallerAuthRequirement,
  type MemberAccessLevel,
  type MemberPolicyCheckResult,
  type MemberProtectionMode,
  type MemberProtectionSnapshot,
  type MemberRelationRequirement,
  type RequiredRole,
  type SyncAccountClaimSkipReason,
} from '../../../functions/src/accessPolicy';

import {
  deriveMemberAccessLevel,
  isAccountProtected,
  isEffectiveMemberOwner,
  isMemberProtected,
  memberHasPin,
  type MemberAccessLevel,
  type MemberProtectionSnapshot,
} from '../../../functions/src/accessPolicy';

export interface MemberCapabilitiesInput {
  readonly uid: string | null;
  readonly isAnonymous: boolean;
  readonly emailVerified: boolean;
  readonly isTripAdmin?: boolean;
  readonly member?: MemberProtectionSnapshot | null;
  readonly hasAnyProtectedTrip?: boolean;
}

export interface ResolvedMemberCapabilities {
  readonly accessLevel: MemberAccessLevel;
  readonly canEditTripPaymentProfile: boolean;
  readonly canEditGlobalSavedPayments: boolean;
  readonly canReceiveTripPush: boolean;
  readonly canEnableProfilePush: boolean;
  readonly canRenameMember: boolean;
  readonly canManageMemberPin: boolean;
  readonly canDisablePinWithoutCurrent: boolean;
  readonly canPromoteTargetToAdmin: (targetMember: MemberProtectionSnapshot) => boolean;
  readonly canRequestNewTrip: boolean;
  readonly isEffectiveOwner: boolean;
  readonly isTempPinGuest: boolean;
}

/**
 * Pure capability resolver driven strictly from server-persisted `member.protectionMode`
 * and `member.accountOwnerUid` plus active Auth state.
 */
export function resolveMemberCapabilities(
  input: MemberCapabilitiesInput,
): ResolvedMemberCapabilities {
  const uid = typeof input.uid === 'string' ? input.uid.trim() : '';
  const member = input.member ?? null;
  const isSignedIn = uid.length > 0;
  const isNonAnonymous = isSignedIn && !input.isAnonymous;
  const isTripAdmin = Boolean(input.isTripAdmin && isSignedIn);

  const isEffectiveOwner = Boolean(member && isSignedIn && isEffectiveMemberOwner(member, uid));
  const isClaimant = Boolean(member && isSignedIn && member.claimedByUids.includes(uid));
  const isTempPinGuest = Boolean(
    member &&
      isSignedIn &&
      isAccountProtected(member.protectionMode) &&
      isClaimant &&
      member.accountOwnerUid !== uid,
  );

  const accessLevel = deriveMemberAccessLevel({
    isAnonymous: input.isAnonymous,
    member,
    uid: isSignedIn ? uid : null,
    hasAnyProtectedTrip: Boolean(input.hasAnyProtectedTrip),
  });

  const memberProtected = Boolean(member && isMemberProtected(member.protectionMode));

  const canEditTripPaymentProfile = Boolean(member && memberProtected && isEffectiveOwner);
  const canEditGlobalSavedPayments = isNonAnonymous;
  const canReceiveTripPush = Boolean(member && memberProtected && isClaimant);
  const canEnableProfilePush =
    isNonAnonymous || canReceiveTripPush || Boolean(input.hasAnyProtectedTrip);
  const canRenameMember = Boolean(member && (isEffectiveOwner || isTripAdmin));
  const canManageMemberPin = Boolean(member && isEffectiveOwner);
  const canDisablePinWithoutCurrent = Boolean(
    member &&
      isSignedIn &&
      memberHasPin(member.protectionMode) &&
      isAccountProtected(member.protectionMode) &&
      member.accountOwnerUid === uid,
  );
  const canRequestNewTrip = isNonAnonymous && Boolean(input.emailVerified);

  const canPromoteTargetToAdmin = (targetMember: MemberProtectionSnapshot): boolean =>
    Boolean(
      isTripAdmin &&
        isNonAnonymous &&
        isAccountProtected(targetMember.protectionMode) &&
        typeof targetMember.accountOwnerUid === 'string' &&
        targetMember.accountOwnerUid.trim().length > 0,
    );

  return {
    accessLevel,
    canEditTripPaymentProfile,
    canEditGlobalSavedPayments,
    canReceiveTripPush,
    canEnableProfilePush,
    canRenameMember,
    canManageMemberPin,
    canDisablePinWithoutCurrent,
    canPromoteTargetToAdmin,
    canRequestNewTrip,
    isEffectiveOwner,
    isTempPinGuest,
  };
}
