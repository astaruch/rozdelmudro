import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { TripMember, TripSummary } from '../../domain/types';
import { isAccountProtected, memberHasPin } from '../../domain/security/accessPolicy';
import { getAddMembersModalStrings } from '../../i18n/addMembersModalStrings';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import type { AddTripMembersBatchResult } from '../../sync/types';
import {
  Badge,
  Button,
  Callout,
  Card,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  InlineConfirm,
  LockIcon,
  ShieldCheckIcon,
  UserPlusIcon,
} from '../ui';
import { AddTripMembersModal } from './AddTripMembersModal';

export interface TripMembersCardProps {
  trip: TripSummary;
  members: readonly TripMember[];
  totalMembersCount?: number;
  myMemberId: string | undefined;
  currentUid: string;
  isAdmin: boolean;
  isCloudMode?: boolean;
  isOnline?: boolean;
  isReadOnlyDemo: boolean;
  hasPendingUnsavedNav?: boolean;
  onAddTripMembersBatch: (tripId: string, nicknames: string[]) => Promise<AddTripMembersBatchResult>;
  onSetMemberAdmin: (tripId: string, memberId: string, makeAdmin: boolean) => Promise<unknown>;
  onMergeMembers: (tripId: string, sourceMemberId: string, targetMemberId: string) => Promise<unknown>;
  onAdminResetMemberPin: (tripId: string, memberId: string) => Promise<unknown>;
  onReleaseMemberClaim: (tripId: string, memberId: string) => Promise<unknown>;
}

export function TripMembersCard({
  trip,
  members,
  totalMembersCount,
  myMemberId,
  currentUid,
  isAdmin,
  isCloudMode = false,
  isOnline = true,
  isReadOnlyDemo,
  hasPendingUnsavedNav = false,
  onAddTripMembersBatch,
  onSetMemberAdmin,
  onMergeMembers,
  onAdminResetMemberPin,
  onReleaseMemberClaim,
}: TripMembersCardProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);
  const ams = getAddMembersModalStrings(locale);

  const [addMembersOpen, setAddMembersOpen] = useState<boolean>(false);
  const [addMembersRawInput, setAddMembersRawInput] = useState<string>('');
  const [addMembersNotice, setAddMembersNotice] = useState<string | null>(null);
  const openAddMembersBtnRef = useRef<HTMLButtonElement | null>(null);
  const suppressAddModalFocusRef = useRef<boolean>(false);
  suppressAddModalFocusRef.current = hasPendingUnsavedNav;
  const [memberMgmtNotice, setMemberMgmtNotice] = useState<string | null>(null);
  const [memberMgmtError, setMemberMgmtError] = useState<string | null>(null);
  const [adminRoleBusyId, setAdminRoleBusyId] = useState<string | null>(null);
  const adminRoleInFlightRef = useRef(false);

  const [mergeSourceId, setMergeSourceId] = useState<string>('');
  const [mergeTargetId, setMergeTargetId] = useState<string>('');
  const [confirmMergeMembers, setConfirmMergeMembers] = useState<boolean>(false);
  const [mergingMembers, setMergingMembers] = useState<boolean>(false);
  const mergeInFlightRef = useRef<boolean>(false);
  const [resettingPinId, setResettingPinId] = useState<string | null>(null);
  const resetPinInFlightRef = useRef(false);
  const [releasingClaimId, setReleasingClaimId] = useState<string | null>(null);
  const releaseClaimInFlightRef = useRef(false);
  const [adminToolsNotice, setAdminToolsNotice] = useState<string | null>(null);
  const [adminToolsError, setAdminToolsError] = useState<string | null>(null);

  const creatorUid = trip.adminUids[0] ?? '';
  const lockedMembers = members.filter((m) => memberHasPin(m.protectionMode));
  const releasableMembers = members.filter(
    (m) =>
      m.claimedByUids.length > 0 &&
      m.id !== myMemberId &&
      (!currentUid || !m.claimedByUids.includes(currentUid)) &&
      (!creatorUid || (!m.claimedByUids.includes(creatorUid) && m.accountOwnerUid !== creatorUid)),
  );
  const showAdvancedAdminTools =
    isAdmin && (members.length >= 2 || lockedMembers.length > 0 || releasableMembers.length > 0);

  useEffect(() => {
    setConfirmMergeMembers(false);
    setReleasingClaimId(null);
    setResettingPinId(null);
    setAddMembersOpen(false);
    setAddMembersRawInput('');
    setAddMembersNotice(null);
  }, [trip.id]);

  useEffect(() => {
    if (members.length < 2) {
      setMergeSourceId('');
      setMergeTargetId('');
      return;
    }
    const validIds = new Set(members.map((m) => m.id));
    const currentSourceValid = mergeSourceId && validIds.has(mergeSourceId);
    const currentTargetValid =
      mergeTargetId && validIds.has(mergeTargetId) && mergeTargetId !== mergeSourceId;

    if (!currentSourceValid || !currentTargetValid) {
      const defaultTarget =
        (myMemberId && validIds.has(myMemberId) ? myMemberId : members[0]?.id) ?? '';
      const defaultSource =
        members.find((m) => m.id !== defaultTarget)?.id ?? members[1]?.id ?? '';
      setMergeTargetId(defaultTarget);
      setMergeSourceId(defaultSource);
    }
  }, [members, myMemberId, mergeSourceId, mergeTargetId]);

  const mergeSourceName = members.find((m) => m.id === mergeSourceId)?.nickname ?? mergeSourceId;
  const mergeTargetName = members.find((m) => m.id === mergeTargetId)?.nickname ?? mergeTargetId;

  function handleBatchMembersAdded(result: AddTripMembersBatchResult) {
    const addedNames = result.addedMembers.map((m) => m.nickname).join(', ');
    const matchedNames = result.existingMatchedMembers.map((m) => m.nickname).join(', ');
    if (result.addedMembers.length > 0 && result.existingMatchedMembers.length > 0) {
      setAddMembersNotice(ams.successAddedMixedNotice(addedNames, matchedNames));
    } else if (result.addedMembers.length > 0) {
      setAddMembersNotice(ams.successAddedTripOnlyNotice(addedNames));
    } else if (result.existingMatchedMembers.length > 0) {
      setAddMembersNotice(
        ams.successMatchedOnlyNotice(matchedNames, result.existingMatchedMembers.length),
      );
    }
    setAddMembersRawInput('');
    setAddMembersOpen(false);
  }

  async function handleSetMemberAdmin(
    memberId: string,
    memberName: string,
    makeAdmin: boolean,
    rethrowOnError = false,
  ) {
    if (adminRoleInFlightRef.current || adminRoleBusyId) return;
    adminRoleInFlightRef.current = true;
    setAdminRoleBusyId(memberId);
    setMemberMgmtError(null);
    setMemberMgmtNotice(null);
    try {
      await onSetMemberAdmin(trip.id, memberId, makeAdmin);
      setMemberMgmtNotice(
        makeAdmin ? uxs.adminPromotedNotice(memberName) : uxs.adminRemovedNotice(memberName),
      );
    } catch (err: unknown) {
      setMemberMgmtError(formatLocalizedError(err, locale, t.settingsAdminActionErrorFallback));
      if (rethrowOnError) {
        throw err;
      }
    } finally {
      adminRoleInFlightRef.current = false;
      setAdminRoleBusyId(null);
    }
  }

  function handleChangeMergeSource(nextSource: string) {
    setAdminToolsError(null);
    setAdminToolsNotice(null);
    setConfirmMergeMembers(false);
    setMergeSourceId(nextSource);
    if (nextSource === mergeTargetId) {
      const alt = members.find((m) => m.id !== nextSource)?.id ?? '';
      setMergeTargetId(alt);
    }
  }

  function handleChangeMergeTarget(nextTarget: string) {
    setAdminToolsError(null);
    setAdminToolsNotice(null);
    setConfirmMergeMembers(false);
    setMergeTargetId(nextTarget);
    if (nextTarget === mergeSourceId) {
      const alt = members.find((m) => m.id !== nextTarget)?.id ?? '';
      setMergeSourceId(alt);
    }
  }

  function handleRequestMergeMembers(e: FormEvent) {
    e.preventDefault();
    if (mergeInFlightRef.current || mergingMembers) return;
    setAdminToolsError(null);
    setAdminToolsNotice(null);
    if (!mergeSourceId || !mergeTargetId || mergeSourceId === mergeTargetId) {
      setAdminToolsError(t.settingsAdminMergeSameError);
      return;
    }
    setConfirmMergeMembers(true);
  }

  async function handleConfirmMergeMembers() {
    if (mergeInFlightRef.current || mergingMembers) return;
    setAdminToolsError(null);
    setAdminToolsNotice(null);
    if (!mergeSourceId || !mergeTargetId || mergeSourceId === mergeTargetId) {
      setAdminToolsError(t.settingsAdminMergeSameError);
      setConfirmMergeMembers(false);
      return;
    }
    mergeInFlightRef.current = true;
    setMergingMembers(true);
    try {
      await onMergeMembers(trip.id, mergeSourceId, mergeTargetId);
      setConfirmMergeMembers(false);
      setAdminToolsNotice(t.settingsAdminMergeDoneNotice);
    } catch (err: unknown) {
      setAdminToolsError(formatLocalizedError(err, locale, t.settingsAdminActionErrorFallback));
      throw err;
    } finally {
      mergeInFlightRef.current = false;
      setMergingMembers(false);
    }
  }

  async function handleAdminResetMemberPin(memberId: string) {
    if (resetPinInFlightRef.current || resettingPinId) return;
    resetPinInFlightRef.current = true;
    setResettingPinId(memberId);
    setAdminToolsError(null);
    setAdminToolsNotice(null);
    try {
      await onAdminResetMemberPin(trip.id, memberId);
      setAdminToolsNotice(t.settingsAdminResetPinDoneNotice);
    } catch (err: unknown) {
      setAdminToolsError(formatLocalizedError(err, locale, t.settingsAdminActionErrorFallback));
      throw err;
    } finally {
      resetPinInFlightRef.current = false;
      setResettingPinId(null);
    }
  }

  async function handleConfirmReleaseClaim(memberId: string, memberName: string) {
    if (releaseClaimInFlightRef.current || releasingClaimId) return;
    releaseClaimInFlightRef.current = true;
    setReleasingClaimId(memberId);
    setAdminToolsError(null);
    setAdminToolsNotice(null);
    try {
      await onReleaseMemberClaim(trip.id, memberId);
      setAdminToolsNotice(uxs.releaseClaimDoneNotice(memberName));
    } catch (err: unknown) {
      setAdminToolsError(formatLocalizedError(err, locale, t.settingsAdminActionErrorFallback));
      throw err;
    } finally {
      releaseClaimInFlightRef.current = false;
      setReleasingClaimId(null);
    }
  }

  return (
    <>
      <Card
        data-testid="trip-members-card"
        data-rm-unsaved-draft={addMembersRawInput.trim().length > 0 ? 'true' : undefined}
        className="space-y-4"
      >
      <div>
        <h3 className="text-sm sm:text-base font-semibold">{uxs.membersCardHeading}</h3>
        <p className="text-xs text-[var(--rm-muted)] mt-0.5">
          {uxs.membersCardDesc(members.length)}
        </p>
      </div>

      {memberMgmtError && (
        <Callout variant="danger" size="xs" data-testid="member-mgmt-error">
          {memberMgmtError}
        </Callout>
      )}
      {memberMgmtNotice && (
        <p
          role="status"
          aria-live="polite"
          data-testid="member-mgmt-notice"
          className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
        >
          <CheckIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="min-w-0">{memberMgmtNotice}</span>
        </p>
      )}

      <div className="divide-y divide-[var(--rm-border)] border border-[var(--rm-border)] rounded-lg">
        {members.map((member) => {
          const isMe =
            member.id === myMemberId ||
            (Boolean(currentUid) && member.claimedByUids.includes(currentUid));
          const isJoined = member.claimedByUids.length > 0;
          const isMemberAdmin = member.claimedByUids.some((u) => trip.adminUids.includes(u));
          const remainingAdmins = trip.adminUids.filter((u) => !member.claimedByUids.includes(u));
          const isSoleAdmin = isMemberAdmin && remainingAdmins.length === 0;
          const isProtectedCreator =
            !isMe &&
            Boolean(creatorUid) &&
            (member.claimedByUids.includes(creatorUid) || member.accountOwnerUid === creatorUid);
          const isMemberAccount = isAccountProtected(member.protectionMode);
          const isMemberPin = memberHasPin(member.protectionMode);
          const canBePromotedToAdmin = !isCloudMode || isMemberAccount;
          const showJoinedBadge = isJoined && !isMe && !isMemberAdmin;

          return (
            <div
              key={member.id}
              data-testid={`group-member-row-${member.id}`}
              className="p-3 sm:p-3.5 space-y-2"
            >
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 sm:gap-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="text-sm sm:text-base font-semibold break-words [overflow-wrap:anywhere]">
                      {member.nickname}
                    </span>

                    {isMe && <Badge variant="primary">{uxs.badgeYou}</Badge>}

                    {isMemberAdmin && (
                      <span
                        data-testid={`member-admin-badge-${member.id}`}
                        className="text-xs px-1.5 py-0.5 rounded bg-[var(--rm-primary)] text-[var(--rm-primary-fg)] font-semibold"
                      >
                        {uxs.badgeAdmin}
                      </span>
                    )}

                    {!isJoined && <Badge variant="neutral">{uxs.badgeUnjoined}</Badge>}

                    {showJoinedBadge && (
                      <Badge variant="neutral" data-testid={`member-joined-badge-${member.id}`}>
                        {uxs.badgeJoined}
                      </Badge>
                    )}

                    {isMemberAccount && !isMemberAdmin && (
                      <Badge
                        variant="neutral"
                        icon={<ShieldCheckIcon className="w-3 h-3 shrink-0" />}
                        data-testid={`member-account-badge-${member.id}`}
                      >
                        {uxs.badgeAccount}
                      </Badge>
                    )}

                    {isMemberPin && (
                      <Badge variant="neutral" icon={<LockIcon className="w-3 h-3 shrink-0" />}>
                        {uxs.badgePin}
                      </Badge>
                    )}
                  </div>

                  {isAdmin && !isJoined && (
                    <p
                      data-testid={`unjoined-admin-hint-${member.id}`}
                      className="text-xs text-[var(--rm-muted)] break-words"
                    >
                      {uxs.unjoinedAdminHint}
                    </p>
                  )}
                  {isAdmin && isJoined && !isMemberAdmin && !canBePromotedToAdmin && (
                    <p
                      data-testid={`guest-admin-hint-${member.id}`}
                      className="text-xs text-[var(--rm-muted)] break-words"
                    >
                      {uxs.guestAdminHint}
                    </p>
                  )}
                </div>

                {isAdmin && isJoined && !isSoleAdmin && !isProtectedCreator && (
                  !isMemberAdmin ? (
                    canBePromotedToAdmin ? (
                      <Button
                        variant="soft"
                        size="sm"
                        busy={adminRoleBusyId === member.id}
                        disabled={Boolean(adminRoleBusyId) && adminRoleBusyId !== member.id}
                        srContext={member.nickname}
                        data-testid={`make-admin-${member.id}`}
                        onClick={() => void handleSetMemberAdmin(member.id, member.nickname, true)}
                        className="self-start sm:self-auto shrink-0"
                      >
                        {uxs.makeAdminBtn}
                      </Button>
                    ) : null
                  ) : isMe ? (
                    <InlineConfirm
                      triggerLabel={uxs.removeAdminBtn}
                      triggerVariant="subtle"
                      triggerTestId={`remove-admin-${member.id}`}
                      triggerSrContext={member.nickname}
                      confirmMessage={uxs.confirmSelfDemotePrompt}
                      confirmLabel={uxs.confirmSelfDemoteBtn}
                      confirmTestId={`confirm-remove-admin-${member.id}`}
                      cancelLabel={t.homeCancel}
                      cancelTestId={`cancel-remove-admin-${member.id}`}
                      tone="warning"
                      busy={adminRoleBusyId === member.id}
                      disabled={Boolean(adminRoleBusyId) && adminRoleBusyId !== member.id}
                      onConfirm={() =>
                        handleSetMemberAdmin(member.id, member.nickname, false, true)
                      }
                      className="self-start sm:self-auto shrink-0"
                      openClassName="w-full sm:basis-full"
                    />
                  ) : (
                    <Button
                      variant="subtle"
                      size="sm"
                      busy={adminRoleBusyId === member.id}
                      disabled={Boolean(adminRoleBusyId) && adminRoleBusyId !== member.id}
                      srContext={member.nickname}
                      data-testid={`remove-admin-${member.id}`}
                      onClick={() => void handleSetMemberAdmin(member.id, member.nickname, false)}
                      className="self-start sm:self-auto shrink-0"
                    >
                      {uxs.removeAdminBtn}
                    </Button>
                  )
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Add Members Modal Trigger + Persistent Pre-Mounted Status Region */}
      {!isReadOnlyDemo && (
        <div className="space-y-1.5 pt-1">
          <Button
            ref={openAddMembersBtnRef}
            variant="soft"
            fullWidth
            leftIcon={<UserPlusIcon className="h-4 w-4 shrink-0" />}
            data-testid="open-add-trip-members-btn"
            onClick={(e) => {
              e.currentTarget.focus();
              setAddMembersOpen(true);
            }}
          >
            {ams.triggerTripSettingsBtn}
          </Button>
          <p className="text-xs text-[var(--rm-muted)]">{ams.tripSettingsHelperNote}</p>
          <div role="status" aria-live="polite" data-testid="trip-members-add-status">
            {addMembersNotice && (
              <div className="mt-1.5 rounded-lg border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] px-3 py-2 text-xs font-medium flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 min-w-0">
                  <CheckIcon className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                    {addMembersNotice}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={ams.dismissNoticeAriaLabel}
                  data-testid="trip-members-add-status-dismiss"
                  onClick={() => setAddMembersNotice(null)}
                  className="-my-2 -mr-2 shrink-0"
                >
                  <CloseIcon className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Collapsible Advanced Admin Tools */}
      {!isReadOnlyDemo && showAdvancedAdminTools && (
        <details
          data-testid="admin-member-management-card"
          className="group border border-[var(--rm-input-border)] rounded-lg bg-[var(--rm-subtle)]"
        >
          <summary
            data-testid="toggle-admin-tools-btn"
            className="min-h-[44px] min-w-[44px] px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-[var(--rm-text)] flex items-center justify-between gap-2 cursor-pointer list-none [&::-webkit-details-marker]:hidden"
          >
            <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
              {uxs.advancedAdminSummary}
            </span>
            <ChevronDownIcon className="w-4 h-4 text-[var(--rm-muted)] shrink-0 transition-transform group-open:rotate-180" />
          </summary>

          <div className="p-3.5 sm:p-4 border-t border-[var(--rm-border)] bg-[var(--rm-surface)] rounded-b-lg space-y-5">
            {adminToolsError && (
              <Callout variant="danger" size="xs">
                {adminToolsError}
              </Callout>
            )}
            {adminToolsNotice && (
              <p
                role="status"
                className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
              >
                <CheckIcon className="w-3.5 h-3.5 shrink-0" />
                <span className="min-w-0">{adminToolsNotice}</span>
              </p>
            )}

            {members.length >= 2 && (
              <form onSubmit={handleRequestMergeMembers} className="space-y-3">
                <div>
                  <h4 className="text-xs sm:text-sm font-semibold">
                    {t.settingsAdminMergeHeading}
                  </h4>
                  <p className="text-xs text-[var(--rm-muted)] mt-0.5 break-words">
                    {t.settingsAdminMergeDesc}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="admin-merge-source-select"
                      className="block text-sm font-medium mb-1"
                    >
                      {t.settingsAdminMergeSourceLabel}
                    </label>
                    <select
                      id="admin-merge-source-select"
                      data-testid="admin-merge-source-select"
                      value={mergeSourceId}
                      onChange={(e) => handleChangeMergeSource(e.target.value)}
                      className="w-full min-w-0 min-h-[44px] pl-3 pr-9 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
                    >
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.nickname}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="admin-merge-target-select"
                      className="block text-sm font-medium mb-1"
                    >
                      {t.settingsAdminMergeTargetLabel}
                    </label>
                    <select
                      id="admin-merge-target-select"
                      data-testid="admin-merge-target-select"
                      value={mergeTargetId}
                      onChange={(e) => handleChangeMergeTarget(e.target.value)}
                      className="w-full min-w-0 min-h-[44px] pl-3 pr-9 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
                    >
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.nickname}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <InlineConfirm
                  open={confirmMergeMembers}
                  onOpenChange={(next) => {
                    if (next) {
                      setAdminToolsError(null);
                      setAdminToolsNotice(null);
                      if (!mergeSourceId || !mergeTargetId || mergeSourceId === mergeTargetId) {
                        setAdminToolsError(t.settingsAdminMergeSameError);
                        return;
                      }
                    }
                    setConfirmMergeMembers(next);
                  }}
                  triggerLabel={t.settingsAdminMergeBtn}
                  triggerVariant="primary"
                  triggerTestId="admin-merge-members-btn"
                  confirmMessage={uxs.confirmMergeMembersPrompt(mergeSourceName, mergeTargetName)}
                  confirmLabel={uxs.confirmMergeMembersBtn}
                  confirmTestId="confirm-merge-members-btn"
                  cancelLabel={t.homeCancel}
                  cancelTestId="cancel-merge-members-btn"
                  tone="warning"
                  busy={mergingMembers}
                  onConfirm={handleConfirmMergeMembers}
                />
              </form>
            )}

            {lockedMembers.length > 0 && (
              <div className="border-t border-[var(--rm-border)] pt-3 space-y-2.5">
                <div>
                  <h4 className="text-xs sm:text-sm font-semibold">
                    {t.settingsAdminResetPinHeading}
                  </h4>
                  <p className="text-xs text-[var(--rm-muted)] mt-0.5 break-words">
                    {t.settingsAdminResetPinDesc}
                  </p>
                </div>
                <div className="space-y-2">
                  {lockedMembers.map((m) => (
                    <div
                      key={m.id}
                      className="p-2.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-medium min-w-0 break-words">
                          {m.nickname}
                        </span>
                        <InlineConfirm
                          triggerLabel={t.settingsAdminResetPinBtn}
                          triggerVariant="danger"
                          triggerTestId={`admin-reset-pin-${m.id}`}
                          triggerSrContext={m.nickname}
                          confirmMessage={
                            isAccountProtected(m.protectionMode)
                              ? uxs.adminConfirmResetPinAccountPrompt(m.nickname)
                              : uxs.adminConfirmResetPinPrompt(m.nickname)
                          }
                          confirmLabel={t.settingsAdminResetPinBtn}
                          confirmTestId={`confirm-admin-reset-pin-${m.id}`}
                          cancelLabel={t.homeCancel}
                          cancelTestId={`cancel-admin-reset-pin-${m.id}`}
                          tone="danger"
                          busy={resettingPinId === m.id}
                          disabled={Boolean(resettingPinId) && resettingPinId !== m.id}
                          onConfirm={() => handleAdminResetMemberPin(m.id)}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {releasableMembers.length > 0 && (
              <div className="border-t border-[var(--rm-border)] pt-3 space-y-2.5">
                <div>
                  <h4 className="text-xs sm:text-sm font-semibold">{uxs.releaseClaimHeading}</h4>
                  <p className="text-xs text-[var(--rm-muted)] mt-0.5 break-words">
                    {uxs.releaseClaimDesc}
                  </p>
                </div>
                <div className="space-y-2">
                  {releasableMembers.map((m) => (
                    <div
                      key={m.id}
                      className="p-2.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-medium min-w-0 break-words [overflow-wrap:anywhere]">
                          {m.nickname}
                        </span>
                        <InlineConfirm
                          triggerLabel={uxs.releaseClaimBtn}
                          triggerVariant="secondary"
                          triggerTestId={`admin-release-claim-${m.id}`}
                          triggerSrContext={m.nickname}
                          confirmMessage={uxs.confirmReleaseClaimPrompt(m.nickname)}
                          confirmLabel={uxs.confirmReleaseClaimBtn}
                          confirmTestId={`confirm-release-claim-${m.id}`}
                          cancelLabel={t.homeCancel}
                          cancelTestId={`cancel-release-claim-${m.id}`}
                          tone="warning"
                          busy={releasingClaimId === m.id}
                          disabled={Boolean(releasingClaimId) && releasingClaimId !== m.id}
                          onConfirm={() => handleConfirmReleaseClaim(m.id, m.nickname)}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </details>
      )}
      </Card>

      {addMembersOpen && !isReadOnlyDemo && !hasPendingUnsavedNav && (
        <AddTripMembersModal
          tripId={trip.id}
          members={members}
          totalMembersCount={totalMembersCount}
          mode="trip-settings"
          isOnline={isOnline}
          isCloudMode={isCloudMode}
          rawInput={addMembersRawInput}
          onRawInputChange={setAddMembersRawInput}
          returnFocusRef={openAddMembersBtnRef}
          suppressReturnFocusRef={suppressAddModalFocusRef}
          onSubmitBatch={onAddTripMembersBatch}
          onSuccess={handleBatchMembersAdded}
          onCancel={() => {
            setAddMembersRawInput('');
            setAddMembersOpen(false);
          }}
          onClose={() => setAddMembersOpen(false)}
        />
      )}
    </>
  );
}
