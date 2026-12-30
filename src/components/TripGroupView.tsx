import { useEffect, useMemo, useRef } from 'react';
import { computeTripBalances, isForbiddenObjectKey } from '../domain/math';
import { useI18n } from '../i18n/I18nContext';
import { getUxLayerStrings } from '../i18n/uxLayerStrings';
import { filterValidLedgerExpenses, useSync } from '../sync/SyncContext';
import type { AccountInitialSection } from './AccountSettingsView';
import { TripAdminCard } from './trip/TripAdminCard';
import { TripInviteCard } from './trip/TripInviteCard';
import { TripMembersCard } from './trip/TripMembersCard';
import { TripMySettingsCard } from './trip/TripMySettingsCard';
import { TripSubgroupsCard } from './trip/TripSubgroupsCard';
import { Badge, Button, Callout, Card } from './ui';

export interface TripGroupViewProps {
  onOpenAccount?: (opts?: { section?: AccountInitialSection }) => void;
  focusSection?: 'payments' | null;
  onFocusSectionHandled?: () => void;
  onBackToBalances?: () => void;
  onReloadApp?: () => void;
  isReloadDisabled?: boolean;
  hasUnsavedDraft?: () => boolean;
  hasPendingUnsavedNav?: boolean;
}

export function TripGroupView({
  onOpenAccount,
  focusSection = null,
  onFocusSectionHandled,
  onBackToBalances,
  onReloadApp,
  isReloadDisabled = false,
  hasUnsavedDraft,
  hasPendingUnsavedNav = false,
}: TripGroupViewProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);
  const {
    repository,
    account,
    isOnline,
    activeWorkspace,
    isReadOnlyDemo,
    activeExpenses,
    updateGlobalDisplayName,
    renameTripMember,
    addTripMembersBatch,
    renameTrip,
    setMemberAdmin,
    saveSubgroup,
    deleteSubgroup,
    savedPaymentTemplate,
    savePaymentProfile,
    deletePaymentProfile,
    notificationPrefs,
    saveNotificationPreferences,
    setOrVerifyMemberPin,
    rotateInviteSecret,
    mergeMembers,
    releaseMemberClaim,
    lockMyMemberToAccount,
    setTripSettled,
  } = useSync();

  const paymentSectionRef = useRef<HTMLDivElement | null>(null);

  const unsettledTransfersCount = useMemo(() => {
    if (!activeWorkspace) return 0;
    const validExpenses = filterValidLedgerExpenses(activeExpenses);
    const pool = activeWorkspace.allMembers ?? activeWorkspace.members;
    const report = computeTripBalances(
      validExpenses,
      pool.map((m) => m.id),
    );
    return report.transfers.length;
  }, [activeExpenses, activeWorkspace]);

  useEffect(() => {
    if (focusSection === 'payments') {
      const el = paymentSectionRef.current;
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      el?.focus?.({ preventScroll: true });
      onFocusSectionHandled?.();
    }
  }, [focusSection, onFocusSectionHandled]);

  if (!activeWorkspace) {
    return null;
  }

  const currentUid = account.uid || repository.getCurrentUid();
  const myMember = activeWorkspace.myMemberId
    ? (activeWorkspace.members.find((m) => m.id === activeWorkspace.myMemberId) ?? null)
    : (activeWorkspace.members.find((m) => m.claimedByUids.includes(currentUid)) ?? null);

  const rawMyServerPaymentProfile =
    myMember &&
    !isForbiddenObjectKey(myMember.id) &&
    Object.prototype.hasOwnProperty.call(activeWorkspace.paymentProfiles, myMember.id)
      ? activeWorkspace.paymentProfiles[myMember.id]
      : undefined;
  const myServerPaymentProfile =
    rawMyServerPaymentProfile?.configuredByOwner === true ? rawMyServerPaymentProfile : undefined;

  const { trip, isAdmin } = activeWorkspace;
  const isCloudMode = repository.mode === 'firebase' || Boolean(repository.isApprovalGateActive);
  const allKnownMembers = activeWorkspace.allMembers ?? activeWorkspace.members;
  const adminNames = allKnownMembers
    .filter((m) => !m.isArchived && m.claimedByUids.some((u) => trip.adminUids.includes(u)))
    .map((m) => m.nickname);

  return (
    <section data-testid="trip-group-view" className="w-full space-y-5">
      {/* 1. Trip Header Banner */}
      <Card data-testid="trip-group-banner" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex-1 min-w-0 flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 max-w-full text-lg sm:text-xl font-bold break-words [overflow-wrap:anywhere]">
              {trip.name}
            </h2>
            <Badge variant="primary">{trip.baseCurrency}</Badge>
            {trip.isSettled && <Badge variant="neutral">{t.tripSettledBadge}</Badge>}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Badge variant={isAdmin ? 'primary' : 'neutral'} data-testid="trip-role-badge">
              {isAdmin ? uxs.roleAdminBadge : uxs.roleMemberBadge}
            </Badge>
          </div>
        </div>

        {adminNames.length > 0 && (
          <p
            data-testid="trip-current-admins-list"
            className="text-xs sm:text-sm text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]"
          >
            {uxs.currentAdminsLabel(adminNames.join(', '))}
          </p>
        )}
      </Card>

      {isReadOnlyDemo && (
        <Callout
          variant="neutral"
          size="xs"
          role="status"
          data-testid="demo-group-readonly-note"
        >
          {uxs.demoGroupReadOnlyNote}
        </Callout>
      )}

      {/* W3 2-Column Desktop Grid (>= 1024px) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <div className="space-y-5 min-w-0">
          {!isReadOnlyDemo && (
            <TripInviteCard
              tripId={trip.id}
              tripName={trip.name}
              inviteUrl={activeWorkspace.inviteUrl}
              isAdmin={isAdmin}
              isOnline={isOnline}
              isReloadDisabled={isReloadDisabled}
              onRotateInviteSecret={rotateInviteSecret}
              onReloadApp={onReloadApp}
              hasUnsavedDraft={hasUnsavedDraft}
            />
          )}

          <TripMembersCard
            trip={trip}
            members={activeWorkspace.members}
            totalMembersCount={allKnownMembers.length}
            myMemberId={myMember?.id}
            currentUid={currentUid}
            isAdmin={isAdmin}
            isCloudMode={isCloudMode}
            isOnline={isOnline}
            isReadOnlyDemo={isReadOnlyDemo}
            hasPendingUnsavedNav={hasPendingUnsavedNav}
            onAddTripMembersBatch={addTripMembersBatch}
            onSetMemberAdmin={setMemberAdmin}
            onMergeMembers={mergeMembers}
            onAdminResetMemberPin={(tripId, memberId) =>
              setOrVerifyMemberPin({ tripId, memberId, mode: 'admin-reset' })
            }
            onReleaseMemberClaim={releaseMemberClaim}
          />

          <TripSubgroupsCard
            tripId={trip.id}
            members={activeWorkspace.members}
            subgroups={activeWorkspace.subgroups}
            isReadOnlyDemo={isReadOnlyDemo}
            onSaveSubgroup={saveSubgroup}
            onDeleteSubgroup={deleteSubgroup}
          />

          {isAdmin && !isReadOnlyDemo && (
            <TripAdminCard
              trip={trip}
              unsettledTransfersCount={unsettledTransfersCount}
              onRenameTrip={renameTrip}
              onSetTripSettled={setTripSettled}
            />
          )}
        </div>

        <div className="space-y-5 min-w-0">
          {!isReadOnlyDemo && (
            <TripMySettingsCard
              tripId={trip.id}
              myMember={myMember}
              currentUid={currentUid}
              isCloudMode={isCloudMode}
              isAnonymousAccount={account.isAnonymous}
              accountDisplayName={account.displayName}
              myServerPaymentProfile={myServerPaymentProfile}
              savedPaymentTemplate={savedPaymentTemplate}
              notificationPrefs={notificationPrefs}
              paymentSectionRef={paymentSectionRef}
              onBackToBalances={onBackToBalances}
              onOpenAccount={onOpenAccount}
              onRenameTripMember={renameTripMember}
              onUpdateGlobalDisplayName={updateGlobalDisplayName}
              onSavePaymentProfile={savePaymentProfile}
              onDeletePaymentProfile={deletePaymentProfile}
              onSetOrVerifyMemberPin={setOrVerifyMemberPin}
              onLockMyMemberToAccount={lockMyMemberToAccount}
              onSaveNotificationPreferences={saveNotificationPreferences}
            />
          )}

          {onOpenAccount && (
            <Card
              padding="sm"
              data-testid="trip-account-shortcut-card"
              className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
            >
              <div className="min-w-0 sm:flex-1 space-y-0.5">
                <h3 className="text-sm font-semibold text-[var(--rm-text)]">
                  {uxs.globalAccountShortcutTitle}
                </h3>
                <p className="text-xs text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
                  {uxs.globalAccountShortcutDesc}
                </p>
              </div>

              <Button
                variant="soft"
                size="sm"
                data-testid="open-global-account-btn"
                onClick={() => onOpenAccount()}
                className="self-start sm:self-auto sm:shrink-0"
              >
                {uxs.globalAccountShortcutBtn}
              </Button>
            </Card>
          )}
        </div>
      </div>
    </section>
  );
}
