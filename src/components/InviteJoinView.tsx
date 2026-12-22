import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { isMemberProtected, memberHasPin } from '../domain/security/accessPolicy';
import { useFeatureFlags } from '../flags';
import { ASYNC_BUSY_SHOW_DELAY_MS, useDelayedFlag } from '../hooks/useDelayedFlag';
import { formatLocalizedError } from '../i18n/errorMessages';
import { useI18n } from '../i18n/I18nContext';
import { getOnboardingStrings } from '../i18n/onboardingStrings';
import { getPwaPushStrings } from '../i18n/pwaPushStrings';
import { getUxLayerStrings } from '../i18n/uxLayerStrings';
import {
  buildInviteUrl,
  clearInviteGuestStep1Session,
  consumePendingExpenseDeepLink,
  readInviteGuestStep1TripId,
  saveInviteGuestStep1TripId,
} from '../sync/hashRouter';
import { useSync, type CompleteAnonymousTransferOptions } from '../sync/SyncContext';
import { getSyncErrorDiagnosticCode, SyncEngineError, type PreviewInviteMember } from '../sync/types';
import { AccountCompareDialog } from './AccountCompareDialog';
import { WipeSessionConfirm } from './account/WipeSessionConfirm';
import { InlineAuthForm, type InlineAuthSignInOutcome } from './auth/InlineAuthForm';
import { RecaptchaNotice } from './home/WelcomeLandingView';
import {
  isInAppWebview,
  isIosInstallGuideEligible,
  isIosSafariBrowser,
  openPwaInstallGuideModal,
  resolveInstallBrandName,
} from './PwaInstallBanner';
import {
  AlertTriangleIcon,
  Badge,
  Button,
  Callout,
  Card,
  CardSection,
  CheckIcon,
  CopyButton,
  copyTextWithFallback,
  DeviceIcon,
  InfoCircleIcon,
  InlineConfirm,
  LockIcon,
  PlusIcon,
  SpinnerIcon,
  UserIcon,
  type CopyActionResult,
} from './ui';

export interface InviteJoinViewProps {
  isUpdatingApp?: boolean;
  mergeAction?: 'merge' | 'discard' | null;
  mergeBusy?: boolean;
  mergeError?: string | null;
  onResolveMergeDecision?: (
    decision: 'merge' | 'discard',
    options?: CompleteAnonymousTransferOptions,
  ) => Promise<boolean>;
  onJoined: () => void;
  onOpenSettings?: () => void;
}

const NEW_MEMBER_VALUE = '__new__';
const INITIAL_TAKEN_VISIBLE_COUNT = 5;
const JUMP_TO_TAKEN_THRESHOLD = 8;

function normalizeMemberNameForMatch(raw: string): string {
  return raw
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function InviteJoinView({
  isUpdatingApp = false,
  mergeAction: sharedMergeAction,
  mergeBusy: sharedMergeBusy,
  mergeError: sharedMergeError,
  onResolveMergeDecision,
  onJoined,
  onOpenSettings,
}: InviteJoinViewProps) {
  const { locale, t } = useI18n();
  const obs = getOnboardingStrings(locale);
  const pws = getPwaPushStrings(locale);
  const uxs = getUxLayerStrings(locale);
  const {
    account,
    accountStatus,
    authRevokedNoSession,
    authTransition,
    isNoSession,
    wipeEventCount,
    signedInTripsConfirmed,
    sessionMode,
    supportsAccountLinking,
    trips,
    isOnline,
    isSyncing,
    totalQueuedCount,
    totalConflicts,
    syncNow,
    retryBoot,
    setConflictModalOpen,
    pendingInvite,
    pendingAnonymousTransfer,
    completeAnonymousTransfer,
    linkEmailAccount,
    signInEmailAccount,
    sendPasswordReset,
    acceptInvite,
    selectTrip,
    retryInviteHydration,
    retryPendingInviteAccountResolution,
    retryPendingInvitePreviewRefresh,
    clearPendingInviteSwitchError,
    wipeDeviceAndSignOut,
    openInviteFromLink,
    cancelInvite,
  } = useSync();

  const guestInfoId = useId();
  const webviewRawLinkId = useId();
  const [guestStep1CompletedTripId, setGuestStep1CompletedTripId] = useState<string | null>(() =>
    readInviteGuestStep1TripId(),
  );
  const [cameFromStep1TripId, setCameFromStep1TripId] = useState<string | null>(() =>
    readInviteGuestStep1TripId(),
  );
  const [pendingAutoEnterTripId, setPendingAutoEnterTripId] = useState<string | null>(null);
  const [guestInfoOpen, setGuestInfoOpen] = useState<boolean>(false);
  const [compareOpen, setCompareOpen] = useState<boolean>(false);
  const [takeoverConfirmed, setTakeoverConfirmed] = useState<boolean>(false);
  const [takeoverValidationError, setTakeoverValidationError] = useState<boolean>(false);
  const takeoverCheckboxRef = useRef<HTMLInputElement | null>(null);
  const [webviewGuideOpen, setWebviewGuideOpen] = useState<boolean>(false);
  const [webviewShowRawLink, setWebviewShowRawLink] = useState<boolean>(false);
  const [iosGuideOpen, setIosGuideOpen] = useState<boolean>(false);
  const [retryingAccountResolve, setRetryingAccountResolve] = useState<boolean>(false);
  const [retryingSignedInTrips, setRetryingSignedInTrips] = useState<boolean>(false);
  const [localMergeAction, setLocalMergeAction] = useState<'merge' | 'discard' | null>(null);
  const localMergeInFlightRef = useRef(false);
  const [localMergeError, setLocalMergeError] = useState<string | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [newNickname, setNewNickname] = useState<string>('');
  const [selectValidationError, setSelectValidationError] = useState<boolean>(false);
  const [openPinMemberId, setOpenPinMemberId] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState<string>('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [showAllTaken, setShowAllTaken] = useState<boolean>(false);
  const [confirmSwitchOpen, setConfirmSwitchOpen] = useState<boolean>(false);
  const [switchWipeBusy, setSwitchWipeBusy] = useState<boolean>(false);
  const switchWipeInFlightRef = useRef(false);
  const [submittingAction, setSubmittingAction] = useState<'claim' | 'pin' | 'other' | null>(null);
  const submitting = submittingAction !== null;
  const submitInFlightRef = useRef(false);
  const [retryingPreview, setRetryingPreview] = useState<boolean>(false);
  const retryPreviewInFlightRef = useRef(false);
  const retryAccountResolveInFlightRef = useRef(false);
  const retrySignedInTripsInFlightRef = useRef(false);
  const [retryingPreviewRefresh, setRetryingPreviewRefresh] = useState<boolean>(false);
  const retryPreviewRefreshInFlightRef = useRef(false);
  const [revokedAuthOriginTripId, setRevokedAuthOriginTripId] = useState<string | null>(null);
  const pendingGuestContinueTripIdRef = useRef<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const step1HeadingRef = useRef<HTMLHeadingElement | null>(null);
  const step1bHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const step2HeadingRef = useRef<HTMLHeadingElement | null>(null);
  const shouldFocusStepHeadingRef = useRef<'step1' | 'step1b' | 'step2' | 'post-auth' | null>(
    null,
  );
  const radioFieldsetRef = useRef<HTMLFieldSetElement | null>(null);
  const customNameInputRef = useRef<HTMLInputElement | null>(null);
  const focusNewMemberOnSelectRef = useRef<boolean>(false);
  const pinInputRef = useRef<HTMLInputElement | null>(null);
  const switchTriggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const restoreSwitchFocusRef = useRef<boolean>(false);
  const prevTripIdRef = useRef<string | null>(pendingInvite?.tripId ?? null);
  const prevWipeEventCountRef = useRef<number>(wipeEventCount);
  const autoEnterInFlightRef = useRef<boolean>(false);

  const activeTripInviteId = pendingInvite?.tripId ?? null;

  useEffect(() => {
    if (prevTripIdRef.current !== activeTripInviteId) {
      prevTripIdRef.current = activeTripInviteId;
      const storedStep1TripId = readInviteGuestStep1TripId();
      setGuestStep1CompletedTripId(storedStep1TripId);
      setCameFromStep1TripId(storedStep1TripId);
      setPendingAutoEnterTripId(null);
      setRevokedAuthOriginTripId(null);
      autoEnterInFlightRef.current = false;
      setGuestInfoOpen(false);
      setCompareOpen(false);
      setTakeoverConfirmed(false);
      setTakeoverValidationError(false);
      setWebviewGuideOpen(false);
      setWebviewShowRawLink(false);
      setIosGuideOpen(false);
      setSelectedMemberId(null);
      setNewNickname('');
      setSelectValidationError(false);
      setOpenPinMemberId(null);
      setPinInput('');
      setPinError(null);
      setShowAllTaken(false);
      setConfirmSwitchOpen(false);
      setActionError(null);
      setLocalMergeError(null);
    }
  }, [activeTripInviteId]);

  useEffect(() => {
    if (prevWipeEventCountRef.current !== wipeEventCount) {
      prevWipeEventCountRef.current = wipeEventCount;
      setGuestStep1CompletedTripId(null);
      setCameFromStep1TripId(null);
      setPendingAutoEnterTripId(null);
      setRevokedAuthOriginTripId(null);
      autoEnterInFlightRef.current = false;
      setGuestInfoOpen(false);
      setCompareOpen(false);
      setTakeoverConfirmed(false);
      setTakeoverValidationError(false);
      setWebviewGuideOpen(false);
      setWebviewShowRawLink(false);
      setIosGuideOpen(false);
      setSelectedMemberId(null);
      setNewNickname('');
      setSelectValidationError(false);
      setOpenPinMemberId(null);
      setPinInput('');
      setPinError(null);
      setConfirmSwitchOpen(false);
      setActionError(null);
      setLocalMergeError(null);
    }
  }, [wipeEventCount]);

  useEffect(() => {
    if (!confirmSwitchOpen && restoreSwitchFocusRef.current) {
      restoreSwitchFocusRef.current = false;
      switchTriggerBtnRef.current?.focus();
    }
  }, [confirmSwitchOpen]);

  const previewMembers = useMemo<readonly PreviewInviteMember[]>(
    () => pendingInvite?.preview?.members ?? [],
    [pendingInvite?.preview?.members],
  );

  const availableMembers = useMemo(
    () =>
      previewMembers
        .filter((m) => !m.isClaimedByMe && !isMemberProtected(m.protectionMode))
        .sort((a, b) => Number(Boolean(a.isInUse)) - Number(Boolean(b.isInUse))),
    [previewMembers],
  );

  const sortedTakenMembers = useMemo(
    () =>
      previewMembers
        .filter((m) => !m.isClaimedByMe && isMemberProtected(m.protectionMode))
        .sort((a, b) => Number(memberHasPin(b.protectionMode)) - Number(memberHasPin(a.protectionMode))),
    [previewMembers],
  );

  const joinedForSocialProof = useMemo(
    () => previewMembers.filter((m) => !m.isClaimedByMe && (Boolean(m.isInUse) || m.isClaimed)),
    [previewMembers],
  );

  const currentInvitePhase = pendingInvite?.phase;
  const currentInviteLoading = Boolean(pendingInvite?.loading);
  const currentInviteHasError = Boolean(pendingInvite?.error);
  const currentInviteHasAccountResolveError = Boolean(pendingInvite?.accountResolveError);
  const currentInviteHasPreviewRefreshError = Boolean(pendingInvite?.previewRefreshError);
  const currentInvitePreview = pendingInvite?.preview ?? null;
  const { flags: featureFlags, isColdFlagsPending } = useFeatureFlags();
  const guestModeEnabled = featureFlags.guestMode;
  const inviteGuestOverrideOpts =
    typeof pendingInvite?.guestOverride === 'boolean'
      ? { guestOverride: pendingInvite.guestOverride }
      : undefined;

  const isWaitingForAccountResolution = Boolean(
    pendingInvite &&
      supportsAccountLinking &&
      !isNoSession &&
      accountStatus === 'unresolved',
  );
  const isColdFlagsHoldActive = Boolean(
    pendingInvite &&
      isColdFlagsPending &&
      supportsAccountLinking &&
      !authTransition &&
      !currentInviteHasError &&
      currentInvitePhase !== 'hydrating' &&
      currentInvitePhase !== 'hydrate-failed' &&
      currentInvitePhase !== 'switching-account' &&
      guestStep1CompletedTripId !== pendingInvite.tripId &&
      (account.isAnonymous || isNoSession || currentInvitePhase === 'session-revoked'),
  );
  const isInviteLoadingVisual = Boolean(
    pendingInvite &&
      (currentInvitePhase === 'hydrating' ||
        currentInviteLoading ||
        !currentInvitePreview ||
        isWaitingForAccountResolution ||
        isColdFlagsHoldActive),
  );
  const showDelayedInviteSpinner = useDelayedFlag(isInviteLoadingVisual, ASYNC_BUSY_SHOW_DELAY_MS);
  const isSessionRevokedSurface = Boolean(
    pendingInvite &&
      (currentInvitePhase === 'session-revoked' ||
        (revokedAuthOriginTripId === pendingInvite.tripId && authTransition)),
  );
  const isStep1bActive = Boolean(
    pendingInvite &&
      !isSessionRevokedSurface &&
      currentInvitePhase !== 'switching-account' &&
      currentInvitePhase !== 'hydrating' &&
      currentInvitePhase !== 'hydrate-failed' &&
      !currentInviteHasError &&
      !currentInviteLoading &&
      currentInvitePreview &&
      !currentInviteHasAccountResolveError &&
      !isWaitingForAccountResolution &&
      pendingAnonymousTransfer,
  );
  const claimedMemberForEffect =
    currentInvitePreview && !currentInviteHasPreviewRefreshError
      ? (currentInvitePreview.members.find((m) => m.isClaimedByMe) ?? null)
      : null;
  const isAlreadySignedInSettled =
    !account.isAnonymous &&
    accountStatus === 'resolved' &&
    !authTransition &&
    !pendingAnonymousTransfer;
  const isStep1Active = Boolean(
    pendingInvite &&
      !isSessionRevokedSurface &&
      currentInvitePhase !== 'switching-account' &&
      currentInvitePhase !== 'hydrating' &&
      currentInvitePhase !== 'hydrate-failed' &&
      !currentInviteHasError &&
      !currentInviteLoading &&
      currentInvitePreview &&
      !currentInviteHasAccountResolveError &&
      !isWaitingForAccountResolution &&
      !pendingAnonymousTransfer &&
      !currentInviteHasPreviewRefreshError &&
      supportsAccountLinking &&
      !isAlreadySignedInSettled &&
      (!claimedMemberForEffect || authTransition) &&
      guestStep1CompletedTripId !== pendingInvite.tripId,
  );
  const currentVisualStep: 'step1' | 'step1b' | 'step2' | null =
    isColdFlagsHoldActive || isSessionRevokedSurface
      ? null
    : isStep1bActive
      ? 'step1b'
      : isStep1Active
        ? 'step1'
        : currentInvitePreview &&
            !currentInviteLoading &&
            !currentInviteHasError &&
            !currentInviteHasAccountResolveError &&
            !currentInviteHasPreviewRefreshError &&
            !isWaitingForAccountResolution
          ? 'step2'
          : null;

  useEffect(() => {
    if (authRevokedNoSession) {
      clearInviteGuestStep1Session();
      setGuestStep1CompletedTripId(null);
    }
  }, [authRevokedNoSession]);

  useEffect(() => {
    const targetTripId = pendingGuestContinueTripIdRef.current;
    if (!targetTripId || !pendingInvite || pendingInvite.tripId !== targetTripId) return;
    if (pendingInvite.loading || pendingInvite.phase === 'session-revoked') return;
    pendingGuestContinueTripIdRef.current = null;
    if (pendingInvite.error || !pendingInvite.preview) return;
    if (isInAppWebview()) {
      setIosGuideOpen(false);
      setWebviewGuideOpen(true);
      shouldFocusStepHeadingRef.current = 'step1';
    } else if (isIosInstallGuideEligible()) {
      setWebviewGuideOpen(false);
      setIosGuideOpen(true);
      shouldFocusStepHeadingRef.current = 'step1';
    } else {
      saveInviteGuestStep1TripId(targetTripId);
      setGuestStep1CompletedTripId(targetTripId);
      setCameFromStep1TripId(targetTripId);
      shouldFocusStepHeadingRef.current = 'step2';
    }
  }, [pendingInvite]);

  useEffect(() => {
    const requested = shouldFocusStepHeadingRef.current;
    if (!requested || !currentVisualStep) return;
    const targetStep: 'step1' | 'step1b' | 'step2' | null =
      requested === 'post-auth'
        ? currentVisualStep === 'step1b' || currentVisualStep === 'step2'
          ? currentVisualStep
          : null
        : requested === currentVisualStep
          ? requested
          : null;
    if (!targetStep) return;
    shouldFocusStepHeadingRef.current = null;
    if (targetStep === 'step1') {
      step1HeadingRef.current?.focus();
    } else if (targetStep === 'step1b') {
      step1bHeadingRef.current?.focus();
    } else if (targetStep === 'step2') {
      step2HeadingRef.current?.focus();
    }
  }, [currentVisualStep]);

  // Post-Step-1-login auto-enter: if the newly signed-in user already owns a member on this trip
  // (after any Step 1b merge consent settles), enter the trip immediately without an extra tap.
  useEffect(() => {
    if (
      !activeTripInviteId ||
      pendingAutoEnterTripId !== activeTripInviteId ||
      currentInvitePhase === 'switching-account' ||
      currentInvitePhase === 'hydrating' ||
      currentInvitePhase === 'hydrate-failed' ||
      currentInviteLoading ||
      currentInviteHasError ||
      currentInviteHasAccountResolveError ||
      currentInviteHasPreviewRefreshError ||
      !currentInvitePreview ||
      authTransition ||
      pendingAnonymousTransfer ||
      account.isAnonymous ||
      accountStatus !== 'resolved'
    ) {
      return;
    }

    const claimed = currentInvitePreview.members.find((m) => m.isClaimedByMe) ?? null;
    const alreadyInTrips = trips.some((tr) => tr.trip.id === activeTripInviteId);
    setPendingAutoEnterTripId(null);

    if (!claimed && !alreadyInTrips) {
      return;
    }
    if (autoEnterInFlightRef.current) {
      return;
    }
    autoEnterInFlightRef.current = true;

    if (alreadyInTrips) {
      const resumedExpenseId = consumePendingExpenseDeepLink(activeTripInviteId);
      setSubmittingAction('other');
      void selectTrip(activeTripInviteId, resumedExpenseId)
        .then(() => {
          onJoined();
        })
        .finally(() => {
          autoEnterInFlightRef.current = false;
          setSubmittingAction(null);
        });
      return;
    }

    if (claimed) {
      setSubmittingAction('other');
      void acceptInvite({ memberId: claimed.id })
        .then((joined) => {
          if (joined.hydrated !== false) {
            onJoined();
          }
        })
        .catch((err: unknown) => {
          setActionError(formatLocalizedError(err, locale, t.inviteInvalidError));
        })
        .finally(() => {
          autoEnterInFlightRef.current = false;
          setSubmittingAction(null);
        });
    } else {
      autoEnterInFlightRef.current = false;
    }
  }, [
    acceptInvite,
    account.isAnonymous,
    accountStatus,
    activeTripInviteId,
    authTransition,
    currentInviteHasAccountResolveError,
    currentInviteHasError,
    currentInviteHasPreviewRefreshError,
    currentInviteLoading,
    currentInvitePhase,
    currentInvitePreview,
    locale,
    onJoined,
    pendingAnonymousTransfer,
    pendingAutoEnterTripId,
    selectTrip,
    t.inviteInvalidError,
    trips,
  ]);

  if (!pendingInvite) {
    return null;
  }

  function resolveErrorMessage(err: unknown): string {
    if (err instanceof SyncEngineError) {
      switch (err.code) {
        case 'MEMBER_ALREADY_CLAIMED':
          return t.inviteMemberAlreadyClaimedError;
        case 'INVALID_PIN':
          return formatLocalizedError(err, locale, t.inviteInvalidPinError);
        case 'PIN_LOCKED_OUT':
          return t.invitePinLockedOutError;
        case 'MAX_DEVICES_REACHED':
          return t.inviteMaxDevicesError;
        case 'INVALID_INVITE':
          return t.inviteInvalidError;
        default:
          return formatLocalizedError(err, locale, t.inviteInvalidError);
      }
    }
    return formatLocalizedError(err, locale, t.inviteInvalidError);
  }

  function handleOpenSettings() {
    if (onOpenSettings) {
      onOpenSettings();
    } else {
      cancelInvite();
    }
  }

  // Dedicated busy screen while D6-A wipes Account A and prepares Step 1 cleanly
  if (pendingInvite.phase === 'switching-account') {
    return (
      <section data-testid="invite-switching-account-card" className="max-w-2xl mx-auto">
        <Card padding="lg">
          <div role="status" aria-live="polite" className="space-y-2">
            <h2 className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
              {pendingInvite.preview?.tripName || obs.inviteEyebrow}
            </h2>
            <p className="text-sm text-[var(--rm-muted)] flex items-center gap-2">
              <SpinnerIcon className="w-4 h-4 shrink-0 text-[var(--rm-primary-text)]" />
              <span>{obs.switchingAccountBody}</span>
            </p>
          </div>
        </Card>
      </section>
    );
  }

  if (pendingInvite.phase === 'hydrating') {
    return (
      <section data-testid="invite-hydrating-card" className="max-w-2xl mx-auto">
        <Card padding="lg">
          <div role="status" aria-live="polite" className="space-y-1.5">
            <h2 className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
              {pendingInvite.preview?.tripName || uxs.tripHydrationLoadingTitle()}
            </h2>
            <p className="text-sm text-[var(--rm-muted)] flex items-center gap-2">
              {showDelayedInviteSpinner ? (
                <SpinnerIcon className="w-4 h-4 shrink-0 text-[var(--rm-primary-text)]" />
              ) : null}
              <span>{uxs.inviteHydratingBody}</span>
            </p>
          </div>
        </Card>
      </section>
    );
  }

  if (pendingInvite.phase === 'hydrate-failed') {
    const diagnosticCode = getSyncErrorDiagnosticCode(pendingInvite.hydrateError);
    return (
      <section data-testid="invite-hydrate-failed-card" className="max-w-2xl mx-auto">
        <Card padding="lg" className="space-y-3">
          <h2 className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
            {pendingInvite.preview?.tripName || obs.inviteEyebrow}
          </h2>
          <Callout variant="danger">{uxs.inviteHydrateFailedBody}</Callout>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              busy={submitting}
              busyLabel={uxs.tripHydrationRetryingBtn}
              data-testid="invite-retry-hydrate-btn"
              onClick={() => {
                if (submitInFlightRef.current || submitting) return;
                submitInFlightRef.current = true;
                setSubmittingAction('other');
                void retryInviteHydration()
                  .then((ok) => {
                    if (ok) {
                      onJoined();
                    }
                  })
                  .finally(() => {
                    submitInFlightRef.current = false;
                    setSubmittingAction(null);
                  });
              }}
            >
              {uxs.tripHydrationRetryBtn}
            </Button>
            <Button
              variant="subtle"
              disabled={submitting}
              data-testid="invite-hydrate-back-home-btn"
              onClick={cancelInvite}
            >
              {t.inviteBackHome}
            </Button>
          </div>
          <details
            data-testid="invite-hydrate-diagnostic-details"
            className="border-t border-[var(--rm-border)] pt-2 text-xs text-[var(--rm-muted)]"
          >
            <summary className="cursor-pointer min-h-[44px] py-2 inline-flex items-center font-medium text-[var(--rm-text)]">
              {uxs.tripHydrationDiagnosticsSummary}
            </summary>
            <p className="pt-1 font-mono break-all">
              {uxs.tripHydrationErrorCodeLabel} {diagnosticCode}
            </p>
          </details>
        </Card>
      </section>
    );
  }

  // Scoped cold-boot flags hold (<= 1,800ms fail-open) before Step 1 / session-revoked renders
  if (isColdFlagsHoldActive) {
    return (
      <section data-testid="invite-join-view" className="max-w-2xl mx-auto">
        <Card padding="lg">
          <div
            role="status"
            aria-live="polite"
            className="space-y-1.5 text-sm text-[var(--rm-muted)]"
          >
            <h2 className="text-base sm:text-lg font-bold text-[var(--rm-text)]">
              {obs.inviteEyebrow}
            </h2>
            <p className="flex items-center gap-2 min-h-[20px]">
              {showDelayedInviteSpinner ? (
                <>
                  <SpinnerIcon className="w-4 h-4 shrink-0 text-[var(--rm-primary-text)]" />
                  <span>{obs.inviteAccountResolvingTitle}</span>
                </>
              ) : null}
            </p>
          </div>
        </Card>
      </section>
    );
  }

  // Dedicated recovery card when opening/pasting an invite while a prior signed-in session was revoked:
  // preserves R-02 outbox safety (zero silent anonymous creation) while allowing immediate login or explicit guest opt-in.
  if (isSessionRevokedSurface) {
    const revokedTripId = pendingInvite.tripId;
    const revokedInviteSecret = pendingInvite.inviteSecret;
    const revokedBrandName = resolveInstallBrandName(t.appName);
    const revokedIosInstallEligible = isIosInstallGuideEligible() && !isInAppWebview();
    return (
      <section data-testid="invite-join-view" className="max-w-2xl mx-auto space-y-4">
        <Card padding="lg" data-testid="invite-session-revoked-card" className="space-y-4">
          <div className="border-b border-[var(--rm-border)] pb-3 space-y-1">
            <p className="text-xs font-medium text-[var(--rm-muted)]">{obs.inviteEyebrow}</p>
            <h2
              tabIndex={-1}
              className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere] focus:outline-none"
            >
              {guestModeEnabled ? obs.inviteStep1Title : obs.inviteStep1TitleAccountOnly}
            </h2>
          </div>

          <Callout
            variant="warning"
            size="xs"
            live="polite"
            data-testid="invite-session-revoked-notice"
          >
            {obs.authRevokedNotice}
          </Callout>

          <InlineAuthForm
            defaultTab="signin"
            tabOrder="signin-first"
            fullWidthSubmit
            installBrandName={revokedBrandName}
            signInDescription={null}
            createDescription={null}
            hideWhenPendingTransfer={Boolean(pendingAnonymousTransfer)}
            resetTrigger={wipeEventCount}
            disabled={authTransition || retryingPreview}
            onLinkEmailAccount={async (email, password, options) => {
              setRevokedAuthOriginTripId(revokedTripId);
              shouldFocusStepHeadingRef.current = 'post-auth';
              try {
                return await linkEmailAccount(email, password, options);
              } catch (err) {
                shouldFocusStepHeadingRef.current = null;
                throw err;
              } finally {
                setRevokedAuthOriginTripId(null);
              }
            }}
            onSignInEmailAccount={async (email, password) => {
              setRevokedAuthOriginTripId(revokedTripId);
              shouldFocusStepHeadingRef.current = 'post-auth';
              try {
                return await signInEmailAccount(email, password);
              } catch (err) {
                shouldFocusStepHeadingRef.current = null;
                throw err;
              } finally {
                setRevokedAuthOriginTripId(null);
              }
            }}
            onSendPasswordReset={sendPasswordReset}
            onCreateSuccess={() => {
              clearInviteGuestStep1Session();
              setGuestStep1CompletedTripId(null);
              setCameFromStep1TripId(revokedTripId);
              setPendingAutoEnterTripId(revokedTripId);
            }}
            onSignInSuccess={() => {
              clearInviteGuestStep1Session();
              setGuestStep1CompletedTripId(null);
              setCameFromStep1TripId(revokedTripId);
              setPendingAutoEnterTripId(revokedTripId);
            }}
          />

          {guestModeEnabled && (
            <>
              <div
                className="flex items-center gap-3 text-xs font-semibold text-[var(--rm-muted)]"
                aria-hidden="true"
              >
                <span className="h-px flex-1 bg-[var(--rm-border)]" />
                <span>{obs.landingOrDivider}</span>
                <span className="h-px flex-1 bg-[var(--rm-border)]" />
              </div>

              <div className="space-y-2">
                <div className="flex items-stretch gap-2">
                  <Button
                    variant="secondary"
                    fullWidth
                    busy={retryingPreview}
                    busyLabel={uxs.tripHydrationRetryingBtn}
                    disabled={authTransition}
                    data-testid="invite-revoked-guest-btn"
                    onClick={() => {
                      if (retryPreviewInFlightRef.current || retryingPreview) return;
                      retryPreviewInFlightRef.current = true;
                      setRetryingPreview(true);
                      pendingGuestContinueTripIdRef.current = revokedTripId;
                      void openInviteFromLink(
                        buildInviteUrl(
                          revokedTripId,
                          revokedInviteSecret,
                          undefined,
                          inviteGuestOverrideOpts,
                        ),
                        {
                          allowAnonymousCreationAfterRevocation: true,
                          guestModeEnabled,
                        },
                      ).finally(() => {
                        retryPreviewInFlightRef.current = false;
                        setRetryingPreview(false);
                      });
                    }}
                    className="flex-1"
                  >
                    {obs.continueAsGuestBtn}
                  </Button>
                  <button
                    type="button"
                    data-testid="invite-revoked-guest-info-toggle-btn"
                    aria-expanded={guestInfoOpen}
                    aria-controls={guestInfoId}
                    aria-label={obs.guestInfoAriaLabel}
                    title={obs.guestInfoAriaLabel}
                    onClick={() => setGuestInfoOpen((prev) => !prev)}
                    className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] w-11 px-2.5 py-2 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] hover:bg-[var(--rm-subtle)] shrink-0 cursor-pointer"
                  >
                    <InfoCircleIcon className="w-[18px] h-[18px] shrink-0" />
                  </button>
                </div>
                {guestInfoOpen ? (
                  <Callout
                    id={guestInfoId}
                    variant="neutral"
                    size="xs"
                    data-testid="invite-revoked-guest-info-callout"
                  >
                    <div className="space-y-1">
                      <p>{obs.guestInfoBody}</p>
                      {revokedIosInstallEligible && (
                        <p className="font-semibold text-[var(--rm-text)]">
                          {obs.guestInfoIosSevenDayNote}
                        </p>
                      )}
                      <div>
                        <Button
                          type="button"
                          variant="subtle"
                          size="sm"
                          data-testid="invite-revoked-compare-options-btn"
                          onClick={() => setCompareOpen(true)}
                        >
                          {obs.compareOptionsBtn}
                        </Button>
                      </div>
                    </div>
                  </Callout>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <p className="text-xs text-[var(--rm-muted)] break-words">
                      {obs.inviteGuestHelper}
                    </p>
                    <Button
                      type="button"
                      variant="subtle"
                      size="sm"
                      data-testid="invite-revoked-compare-options-btn"
                      onClick={() => setCompareOpen(true)}
                      className="shrink-0"
                    >
                      {obs.compareOptionsBtn}
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </Card>
        <AccountCompareDialog
          open={compareOpen}
          showIosSevenDayNote={revokedIosInstallEligible}
          onClose={() => setCompareOpen(false)}
        />

        <RecaptchaNotice />
      </section>
    );
  }

  // Never block existing previewInvite error waiting on account resolution
  if (Boolean(pendingInvite.error) && !pendingInvite.loading) {
    return (
      <section data-testid="invite-join-view" className="max-w-2xl mx-auto">
        <Card padding="lg" className="space-y-3">
          <h2 className="text-base sm:text-lg font-bold text-[var(--rm-text)]">
            {obs.inviteEyebrow}
          </h2>
          <Callout variant="danger">
            {pendingInvite.error
              ? formatLocalizedError(pendingInvite.error, locale, t.inviteInvalidError)
              : t.inviteInvalidError}
          </Callout>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              busy={retryingPreview}
              busyLabel={uxs.tripHydrationRetryingBtn}
              data-testid="invite-retry-preview-btn"
              onClick={() => {
                if (retryPreviewInFlightRef.current || retryingPreview) return;
                retryPreviewInFlightRef.current = true;
                setRetryingPreview(true);
                void openInviteFromLink(
                  buildInviteUrl(
                    pendingInvite.tripId,
                    pendingInvite.inviteSecret,
                    undefined,
                    inviteGuestOverrideOpts,
                  ),
                  { guestModeEnabled },
                ).finally(() => {
                  retryPreviewInFlightRef.current = false;
                  setRetryingPreview(false);
                });
              }}
            >
              {uxs.tripHydrationRetryBtn}
            </Button>
            <Button variant="subtle" disabled={retryingPreview} onClick={cancelInvite}>
              {t.inviteBackHome}
            </Button>
            <Button
              variant="secondaryAccent"
              size="sm"
              disabled={retryingPreview}
              data-testid="invite-open-settings"
              onClick={handleOpenSettings}
            >
              {account.isAnonymous ? uxs.inviteSignInExistingBtn : uxs.profilePillDefaultLabel}
            </Button>
          </div>
        </Card>
      </section>
    );
  }

  if (pendingInvite.loading || !pendingInvite.preview) {
    return (
      <section data-testid="invite-join-view" className="max-w-2xl mx-auto">
        <Card padding="lg">
          <div
            role="status"
            aria-live="polite"
            className="space-y-1.5 text-sm text-[var(--rm-muted)]"
          >
            <h2 className="text-base sm:text-lg font-bold text-[var(--rm-text)]">
              {obs.inviteEyebrow}
            </h2>
            <p className="flex items-center gap-2">
              {showDelayedInviteSpinner ? (
                <SpinnerIcon className="w-4 h-4 shrink-0 text-[var(--rm-primary-text)]" />
              ) : null}
              <span>{obs.inviteAccountResolvingTitle}</span>
            </p>
          </div>
        </Card>
      </section>
    );
  }

  const { preview, tripId, inviteSecret } = pendingInvite;

  // Cold-invite account resolution failure / timeout blocks Step 1 until retried (never falls through)
  if (pendingInvite.accountResolveError) {
    return (
      <section data-testid="invite-join-view" className="max-w-2xl mx-auto">
        <Card padding="lg" data-testid="invite-account-resolve-error-card" className="space-y-4">
          <div className="border-b border-[var(--rm-border)] pb-3 space-y-1">
            <p className="text-xs font-medium text-[var(--rm-muted)]">{obs.inviteEyebrow}</p>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                {preview.tripName}
              </h2>
              <Badge variant="primary">{preview.baseCurrency}</Badge>
              {preview.isSettled && <Badge variant="neutral">{t.tripSettledBadge}</Badge>}
            </div>
          </div>

          <Callout variant="danger" data-testid="invite-account-resolve-error">
            {obs.inviteAccountResolvingFailedBody}
          </Callout>

          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              busy={retryingAccountResolve}
              busyLabel={uxs.tripHydrationRetryingBtn}
              data-testid="invite-retry-account-resolve-btn"
              onClick={() => {
                if (retryAccountResolveInFlightRef.current || retryingAccountResolve) return;
                retryAccountResolveInFlightRef.current = true;
                setRetryingAccountResolve(true);
                void retryPendingInviteAccountResolution().finally(() => {
                  retryAccountResolveInFlightRef.current = false;
                  setRetryingAccountResolve(false);
                });
              }}
            >
              {uxs.tripHydrationRetryBtn}
            </Button>
            <Button variant="subtle" disabled={retryingAccountResolve} onClick={cancelInvite}>
              {t.inviteBackHome}
            </Button>
            <Button
              variant="secondaryAccent"
              size="sm"
              disabled={retryingAccountResolve}
              data-testid="invite-open-settings"
              onClick={handleOpenSettings}
            >
              {account.isAnonymous ? uxs.inviteSignInExistingBtn : uxs.profilePillDefaultLabel}
            </Button>
          </div>
        </Card>
      </section>
    );
  }

  // Hold loading card until parallel account resolution & pending transfer recovery settle
  if (isWaitingForAccountResolution) {
    return (
      <section data-testid="invite-join-view" className="max-w-2xl mx-auto">
        <Card padding="lg" data-testid="invite-account-resolving-card">
          <div role="status" aria-live="polite" className="space-y-2">
            <h2 className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
              {preview.tripName}
            </h2>
            <p className="text-sm text-[var(--rm-muted)] flex items-center gap-2">
              {showDelayedInviteSpinner ? (
                <SpinnerIcon className="w-4 h-4 shrink-0 text-[var(--rm-primary-text)]" />
              ) : null}
              <span>{obs.inviteAccountResolvingTitle}</span>
            </p>
          </div>
        </Card>
      </section>
    );
  }

  const brandName = resolveInstallBrandName(t.appName);
  const inAppWebview = isInAppWebview();
  const iosInstallEligible = isIosInstallGuideEligible() && !inAppWebview;
  const iosSafariBrowser = isIosSafariBrowser();
  const isSignedInAccount = supportsAccountLinking && !account.isAnonymous;
  const accountIdentifier = account.email || account.displayName || uxs.profilePillDefaultLabel;
  const hasPreviewRefreshError = Boolean(pendingInvite.previewRefreshError);
  const claimedMember = !hasPreviewRefreshError
    ? (preview.members.find((m) => m.isClaimedByMe) ?? null)
    : null;
  const hasSwitchWarning = Boolean(
    pendingInvite.accountSwitchError || pendingInvite.accountSwitchPartialWipe,
  );
  const switchWarningText = pendingInvite.accountSwitchError
    ? formatLocalizedError(pendingInvite.accountSwitchError, locale, t.settingsWipePartialWarning)
    : t.settingsWipePartialWarning;
  const effectiveMergeAction =
    sharedMergeAction !== undefined ? sharedMergeAction : localMergeAction;
  const effectiveMergeBusy =
    effectiveMergeAction !== null || Boolean(sharedMergeBusy) || localMergeAction !== null;
  const effectiveMergeError = sharedMergeError ?? localMergeError;

  async function handleCopyInviteLink(): Promise<CopyActionResult> {
    const url = buildInviteUrl(tripId, inviteSecret, undefined, inviteGuestOverrideOpts);
    const ok = await copyTextWithFallback(url);
    if (!ok && inAppWebview) {
      setWebviewShowRawLink(true);
    }
    return ok ? 'copied' : 'failed';
  }

  async function handleStep1bMergeDecision(decision: 'merge' | 'discard'): Promise<boolean> {
    const options: CompleteAnonymousTransferOptions | undefined =
      decision === 'discard' ? { preserveActiveInvite: true } : undefined;
    if (onResolveMergeDecision) {
      shouldFocusStepHeadingRef.current = 'step2';
      const ok = await onResolveMergeDecision(decision, options);
      if (!ok) {
        shouldFocusStepHeadingRef.current = null;
      }
      return ok;
    }
    if (localMergeInFlightRef.current || localMergeAction !== null) return false;
    localMergeInFlightRef.current = true;
    setLocalMergeAction(decision);
    setLocalMergeError(null);
    shouldFocusStepHeadingRef.current = 'step2';
    try {
      await completeAnonymousTransfer(decision, options);
      return true;
    } catch (err: unknown) {
      shouldFocusStepHeadingRef.current = null;
      setLocalMergeError(formatLocalizedError(err, locale, t.settingsAccountLinkErrorFallback));
      return false;
    } finally {
      localMergeInFlightRef.current = false;
      setLocalMergeAction(null);
    }
  }

  function handleProceedGuestToStep2() {
    saveInviteGuestStep1TripId(tripId);
    setGuestStep1CompletedTripId(tripId);
    setCameFromStep1TripId(tripId);
    setWebviewGuideOpen(false);
    setWebviewShowRawLink(false);
    setIosGuideOpen(false);
    shouldFocusStepHeadingRef.current = 'step2';
  }

  function handleClickContinueAsGuest() {
    if (authTransition) return;
    if (inAppWebview) {
      setIosGuideOpen(false);
      setWebviewGuideOpen(true);
      return;
    }
    if (iosInstallEligible) {
      setWebviewGuideOpen(false);
      setIosGuideOpen(true);
      return;
    }
    handleProceedGuestToStep2();
  }

  function handleStep1AuthSuccess(outcome?: InlineAuthSignInOutcome) {
    clearInviteGuestStep1Session();
    setGuestStep1CompletedTripId(null);
    setCameFromStep1TripId(tripId);
    setPendingAutoEnterTripId(tripId);
    shouldFocusStepHeadingRef.current = outcome?.requiresMergeDecision ? 'step1b' : 'step2';
  }

  function handleReturnToStep1FromStep2() {
    clearInviteGuestStep1Session();
    setGuestStep1CompletedTripId(null);
    setCameFromStep1TripId(null);
    setSelectedMemberId(null);
    setSelectValidationError(false);
    setActionError(null);
    shouldFocusStepHeadingRef.current = 'step1';
  }

  async function handleConfirmSwitchAccount() {
    if (switchWipeInFlightRef.current || switchWipeBusy || isUpdatingApp) return;
    switchWipeInFlightRef.current = true;
    setSwitchWipeBusy(true);
    setActionError(null);
    try {
      await wipeDeviceAndSignOut({ preserveActiveInvite: true });
      clearInviteGuestStep1Session();
      setGuestStep1CompletedTripId(null);
      setCameFromStep1TripId(null);
      setPendingAutoEnterTripId(null);
      setRevokedAuthOriginTripId(null);
      autoEnterInFlightRef.current = false;
      setConfirmSwitchOpen(false);
      setSelectedMemberId(null);
      setNewNickname('');
      setSelectValidationError(false);
      setOpenPinMemberId(null);
      setPinInput('');
      setPinError(null);
      shouldFocusStepHeadingRef.current = 'step1';
    } catch (err: unknown) {
      setActionError(resolveErrorMessage(err));
    } finally {
      switchWipeInFlightRef.current = false;
      setSwitchWipeBusy(false);
    }
  }

  function handleCancelSwitchAccount() {
    restoreSwitchFocusRef.current = true;
    setConfirmSwitchOpen(false);
  }

  async function handleOpenClaimedTrip(memberId: string) {
    if (submitInFlightRef.current || submitting || switchWipeBusy) return;
    submitInFlightRef.current = true;
    setSubmittingAction('other');
    setActionError(null);
    try {
      if (trips.some((tr) => tr.trip.id === tripId)) {
        const resumedExpenseId = consumePendingExpenseDeepLink(tripId);
        await selectTrip(tripId, resumedExpenseId);
        onJoined();
        return;
      }
      const joined = await acceptInvite({ memberId });
      if (joined.hydrated !== false) {
        onJoined();
      }
    } catch (err: unknown) {
      setActionError(resolveErrorMessage(err));
    } finally {
      submitInFlightRef.current = false;
      setSubmittingAction(null);
    }
  }

  const renderSwitchWarningCallout = () =>
    hasSwitchWarning ? (
      <Callout variant="warning" role="alert" data-testid="invite-switch-account-warning">
        <div className="space-y-2">
          <p className="break-words [overflow-wrap:anywhere]">{switchWarningText}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              busy={switchWipeBusy}
              disabled={isUpdatingApp}
              data-testid="invite-switch-retry-btn"
              onClick={() => void handleConfirmSwitchAccount()}
            >
              {uxs.tripHydrationRetryBtn}
            </Button>
            <Button
              variant="subtle"
              size="sm"
              disabled={switchWipeBusy}
              data-testid="invite-switch-dismiss-btn"
              onClick={clearPendingInviteSwitchError}
            >
              {t.homeCancel}
            </Button>
          </div>
        </div>
      </Callout>
    ) : null;

  const renderAccountSwitchSection = (claimedGuestName?: string) => {
    const showGuestClaimSwitch = !isSignedInAccount && Boolean(claimedGuestName);
    if (!isSignedInAccount && !showGuestClaimSwitch) {
      return null;
    }

    if (confirmSwitchOpen) {
      const otherGuestTripsCount = isSignedInAccount
        ? 0
        : trips.filter((tr) => tr.trip.id !== pendingInvite.tripId).length;
      const switchConfirmBody = obs.switchAccountConfirmBody(
        preview.tripName,
        !isSignedInAccount,
        otherGuestTripsCount,
      );
      return (
        <WipeSessionConfirm
          ariaLabel={
            isSignedInAccount ? obs.switchAccountBtn : obs.switchGuestBtn(claimedGuestName ?? '')
          }
          cleanPrompt={obs.switchAccountConfirmTitle(isSignedInAccount ? accountIdentifier : null)}
          cleanBody={switchConfirmBody}
          dirtyConsequenceNote={switchConfirmBody}
          cleanConfirmLabel={
            isSignedInAccount ? obs.switchAccountConfirmBtn : obs.switchGuestConfirmBtn
          }
          dirtyConfirmLabel={uxs.wipeConfirmForceDiscardBtn}
          isOnline={isOnline}
          isSyncing={isSyncing}
          wipeBusy={switchWipeBusy}
          isUpdatingApp={isUpdatingApp}
          totalQueuedCount={totalQueuedCount}
          totalConflictsCount={totalConflicts.length}
          onSyncNow={syncNow}
          onOpenConflictModal={() => setConflictModalOpen(true)}
          onConfirm={handleConfirmSwitchAccount}
          onCancel={handleCancelSwitchAccount}
          boxTestId="invite-switch-confirm-box"
          dirtyNoteTestId="invite-switch-dirty-note"
          offlineHintTestId="invite-switch-offline-hint"
          syncFirstTestId="invite-switch-sync-first-btn"
          reviewConflictsTestId="invite-switch-review-conflicts-btn"
          confirmTestId="invite-switch-confirm-btn"
          cancelTestId="invite-switch-cancel-btn"
        />
      );
    }

    return (
      <div
        data-testid="invite-account-switch-bar"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] px-3 py-2"
      >
        <Badge
          variant={isSignedInAccount ? 'primary' : 'neutral'}
          className="max-w-full break-all"
        >
          {isSignedInAccount ? obs.accountLabel(accountIdentifier) : obs.guestModeBadge}
        </Badge>
        <Button
          ref={switchTriggerBtnRef}
          variant="secondary"
          size="sm"
          disabled={isUpdatingApp || submitting || switchWipeBusy}
          data-testid="invite-switch-account-btn"
          onClick={() => {
            setActionError(null);
            setConfirmSwitchOpen(true);
          }}
        >
          {isSignedInAccount ? obs.switchAccountBtn : obs.switchGuestBtn(claimedGuestName ?? '')}
        </Button>
      </div>
    );
  };

  // Step 1b: Reload-safe Merge Consent driven strictly from pendingAnonymousTransfer
  if (pendingAnonymousTransfer) {
    const guestCount = pendingAnonymousTransfer.guestTrips.length;
    const isTripsConfirmationChecking = isSyncing || authTransition || retryingSignedInTrips;
    return (
      <section data-testid="invite-join-view" className="max-w-2xl mx-auto">
        <Card padding="lg" data-testid="invite-step1b-merge-card" className="space-y-4">
          <div className="border-b border-[var(--rm-border)] pb-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--rm-muted)]">
                {obs.mergeStepTag}
              </span>
              <Badge variant="primary" className="max-w-full break-words [overflow-wrap:anywhere]">
                {preview.tripName}
              </Badge>
            </div>
            <h2
              ref={step1bHeadingRef}
              tabIndex={-1}
              className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words focus:outline-none"
            >
              {obs.mergeTitle(guestCount)}
            </h2>
          </div>

          {pendingAnonymousTransfer.isTokenExpired ? (
            <Callout variant="danger" role="alert" data-testid="invite-merge-expired-notice">
              <div className="space-y-2">
                <p className="break-words">{uxs.mergeConsentExpiredNotice}</p>
                {pendingAnonymousTransfer.guestTrips.length > 0 && (
                  <ul
                    data-testid="invite-merge-guest-trips-list"
                    className="flex flex-wrap gap-1.5 list-none p-0 m-0"
                  >
                    {pendingAnonymousTransfer.guestTrips.map((gt) => (
                      <li
                        key={gt.tripId}
                        className="text-xs px-2 py-0.5 rounded border border-[var(--rm-neg)] bg-[var(--rm-surface)] text-[var(--rm-text)] font-medium break-words [overflow-wrap:anywhere]"
                      >
                        {gt.tripName}
                        {gt.myNickname ? ` (${gt.myNickname})` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Callout>
          ) : (
            <Callout variant="warning" data-testid="invite-merge-summary-callout">
              <div className="space-y-2">
                <p className="break-words">
                  {obs.mergeBody(account.email || '', preview.tripName, guestCount)}
                </p>
                <ul
                  data-testid="invite-merge-guest-trips-list"
                  className="flex flex-wrap gap-1.5 list-none p-0 m-0"
                >
                  {pendingAnonymousTransfer.guestTrips.map((gt) => (
                    <li
                      key={gt.tripId}
                      className="text-xs px-2 py-0.5 rounded border border-[var(--rm-warn-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] font-medium break-words [overflow-wrap:anywhere]"
                    >
                      {gt.tripName}
                      {gt.myNickname ? ` (${gt.myNickname})` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            </Callout>
          )}

          {!signedInTripsConfirmed &&
            (isTripsConfirmationChecking ? (
              <div
                role="status"
                aria-live="polite"
                data-testid="invite-merge-trips-loading"
                className="flex items-center gap-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] px-3 py-2 text-xs text-[var(--rm-muted)]"
              >
                <SpinnerIcon className="w-4 h-4 shrink-0 text-[var(--rm-primary-text)]" />
                <span>{obs.mergeTripsLoadingHint}</span>
              </div>
            ) : (
              <Callout
                variant="warning"
                size="xs"
                data-testid="invite-merge-trips-confirm-error"
                actions={
                  <Button
                    variant="secondary"
                    size="xs"
                    busy={retryingSignedInTrips}
                    busyLabel={uxs.tripHydrationRetryingBtn}
                    data-testid="invite-merge-retry-trips-btn"
                    onClick={() => {
                      if (retrySignedInTripsInFlightRef.current || retryingSignedInTrips) return;
                      retrySignedInTripsInFlightRef.current = true;
                      setRetryingSignedInTrips(true);
                      void retryBoot().finally(() => {
                        retrySignedInTripsInFlightRef.current = false;
                        setRetryingSignedInTrips(false);
                      });
                    }}
                  >
                    {uxs.tripHydrationRetryBtn}
                  </Button>
                }
              >
                {obs.mergeTripsConfirmFailedBody}
              </Callout>
            ))}

          {effectiveMergeError && (
            <Callout variant="danger" data-testid="invite-merge-error">
              {effectiveMergeError}
            </Callout>
          )}

          <div className="space-y-2.5">
            <Button
              variant="primary"
              fullWidth
              busy={
                effectiveMergeAction === 'merge' ||
                (effectiveMergeAction === null && effectiveMergeBusy)
              }
              busyLabel={t.busyMergingLabel}
              disabled={
                effectiveMergeAction === 'discard' ||
                pendingAnonymousTransfer.isTokenExpired ||
                !signedInTripsConfirmed
              }
              data-testid="invite-merge-accept-btn"
              onClick={() => void handleStep1bMergeDecision('merge')}
            >
              {obs.mergeAcceptBtn(guestCount)}
            </Button>

            <InlineConfirm
              triggerLabel={obs.mergeDiscardBtn}
              triggerVariant="secondary"
              triggerTestId="invite-merge-discard-btn"
              confirmTitle={obs.mergeDiscardConfirmTitle}
              confirmMessage={obs.mergeDiscardConfirmBody(guestCount, preview.tripName)}
              confirmLabel={obs.mergeDiscardConfirmBtn}
              confirmVariant="dangerConfirm"
              confirmTestId="invite-merge-discard-confirm-btn"
              cancelLabel={t.homeCancel}
              cancelTestId="invite-merge-discard-cancel-btn"
              tone="warning"
              busy={effectiveMergeAction === 'discard'}
              disabled={
                effectiveMergeAction === 'merge' ||
                (effectiveMergeAction === null && effectiveMergeBusy) ||
                !signedInTripsConfirmed
              }
              className="w-full [&>button]:w-full"
              onConfirm={async () => {
                const ok = await handleStep1bMergeDecision('discard');
                if (!ok) {
                  throw new Error('Discard failed');
                }
              }}
            />
          </div>
        </Card>
      </section>
    );
  }

  // Non-destructive inline preview-refresh error blocks Step 2 & isClaimedByMe until refreshed
  if (hasPreviewRefreshError) {
    return (
      <section data-testid="invite-join-view" className="max-w-2xl mx-auto">
        <Card padding="lg" className="space-y-4">
          <div className="border-b border-[var(--rm-border)] pb-3 space-y-1">
            <p className="text-xs font-medium text-[var(--rm-muted)]">{obs.inviteEyebrow}</p>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                {preview.tripName}
              </h2>
              <Badge variant="primary">{preview.baseCurrency}</Badge>
              {preview.isSettled && <Badge variant="neutral">{t.tripSettledBadge}</Badge>}
            </div>
          </div>

          <Callout variant="danger" data-testid="invite-preview-refresh-error">
            {obs.invitePreviewRefreshFailedBody}
          </Callout>

          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              busy={retryingPreviewRefresh}
              busyLabel={uxs.tripHydrationRetryingBtn}
              data-testid="invite-retry-preview-refresh-btn"
              onClick={() => {
                if (retryPreviewRefreshInFlightRef.current || retryingPreviewRefresh) return;
                retryPreviewRefreshInFlightRef.current = true;
                setRetryingPreviewRefresh(true);
                void retryPendingInvitePreviewRefresh().finally(() => {
                  retryPreviewRefreshInFlightRef.current = false;
                  setRetryingPreviewRefresh(false);
                });
              }}
            >
              {uxs.tripHydrationRetryBtn}
            </Button>
            <Button variant="subtle" disabled={retryingPreviewRefresh} onClick={cancelInvite}>
              {t.inviteBackHome}
            </Button>
            <Button
              variant="secondaryAccent"
              size="sm"
              disabled={retryingPreviewRefresh}
              data-testid="invite-open-settings"
              onClick={handleOpenSettings}
            >
              {account.isAnonymous ? uxs.inviteSignInExistingBtn : uxs.profilePillDefaultLabel}
            </Button>
          </div>
        </Card>
      </section>
    );
  }

  // Step 1 (S1-B): Email-only Sign up | Log in -> optional Continue as guest when guestMode is ON
  if (isStep1Active) {
    const inviteUrlForFallback = buildInviteUrl(
      tripId,
      inviteSecret,
      undefined,
      inviteGuestOverrideOpts,
    );
    return (
      <section data-testid="invite-join-view" className="max-w-2xl mx-auto space-y-4">
        <Card padding="lg" data-testid="invite-step1-card" className="space-y-4">
          <div className="border-b border-[var(--rm-border)] pb-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[var(--rm-muted)]">
              <span>{obs.inviteEyebrow}</span>
              <span>{t.formatTripMembersCount(previewMembers.length)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <h2
                ref={step1HeadingRef}
                tabIndex={-1}
                className="text-lg sm:text-xl font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere] focus:outline-none"
              >
                {preview.tripName}
              </h2>
              <Badge variant="primary">{preview.baseCurrency}</Badge>
              {preview.isSettled && <Badge variant="neutral">{t.tripSettledBadge}</Badge>}
            </div>
          </div>

          {authRevokedNoSession && (
            <Callout
              variant="warning"
              size="xs"
              live="polite"
              data-testid="invite-step1-revoked-notice"
            >
              {obs.authRevokedNotice}
            </Callout>
          )}

          {renderSwitchWarningCallout()}

          <div className="space-y-2.5">
            <div className="space-y-1">
              <h3 className="text-base font-bold text-[var(--rm-text)] break-words">
                {guestModeEnabled ? obs.inviteStep1Title : obs.inviteStep1TitleAccountOnly}
              </h3>
              <p className="text-xs sm:text-sm text-[var(--rm-muted)] break-words">
                {obs.inviteAccountHelper}
              </p>
            </div>

            <InlineAuthForm
              defaultTab="create"
              tabOrder="create-first"
              fullWidthSubmit
              installBrandName={brandName}
              signInDescription={null}
              createDescription={null}
              hideWhenPendingTransfer={Boolean(pendingAnonymousTransfer)}
              resetTrigger={wipeEventCount}
              disabled={authTransition}
              onLinkEmailAccount={linkEmailAccount}
              onSignInEmailAccount={signInEmailAccount}
              onSendPasswordReset={sendPasswordReset}
              onCreateSuccess={() => handleStep1AuthSuccess()}
              onSignInSuccess={(outcome) => handleStep1AuthSuccess(outcome)}
            />
          </div>

          {guestModeEnabled && (
            <>
              <div
                className="flex items-center gap-3 text-xs font-semibold text-[var(--rm-muted)]"
                aria-hidden="true"
              >
                <span className="h-px flex-1 bg-[var(--rm-border)]" />
                <span>{obs.landingOrDivider}</span>
                <span className="h-px flex-1 bg-[var(--rm-border)]" />
              </div>

              <div className="space-y-2.5">
                <div className="flex items-stretch gap-2">
                  <Button
                    variant="secondary"
                    fullWidth
                    disabled={authTransition}
                    data-testid="invite-continue-as-guest-btn"
                    onClick={handleClickContinueAsGuest}
                    className="flex-1"
                  >
                    {obs.continueAsGuestBtn}
                  </Button>
                  <button
                    type="button"
                    data-testid="invite-guest-info-toggle-btn"
                    aria-expanded={guestInfoOpen}
                    aria-controls={guestInfoId}
                    aria-label={obs.guestInfoAriaLabel}
                    title={obs.guestInfoAriaLabel}
                    onClick={() => setGuestInfoOpen((prev) => !prev)}
                    className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] w-11 px-2.5 py-2 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] hover:bg-[var(--rm-subtle)] shrink-0 cursor-pointer"
                  >
                    <InfoCircleIcon className="w-[18px] h-[18px] shrink-0" />
                  </button>
                </div>

                {guestInfoOpen ? (
                  <Callout
                    id={guestInfoId}
                    variant="neutral"
                    size="xs"
                    data-testid="invite-guest-info-callout"
                  >
                    <div className="space-y-1">
                      <p>{obs.guestInfoBody}</p>
                      {iosInstallEligible && (
                        <p className="font-semibold text-[var(--rm-text)]">
                          {obs.guestInfoIosSevenDayNote}
                        </p>
                      )}
                      <div>
                        <Button
                          type="button"
                          variant="subtle"
                          size="sm"
                          data-testid="invite-compare-options-btn"
                          onClick={() => setCompareOpen(true)}
                        >
                          {obs.compareOptionsBtn}
                        </Button>
                      </div>
                    </div>
                  </Callout>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <p className="text-xs text-[var(--rm-muted)] break-words">
                      {obs.inviteGuestHelper}
                    </p>
                    <Button
                      type="button"
                      variant="subtle"
                      size="sm"
                      data-testid="invite-compare-options-btn"
                      onClick={() => setCompareOpen(true)}
                      className="shrink-0"
                    >
                      {obs.compareOptionsBtn}
                    </Button>
                  </div>
                )}

                {/* Mutually exclusive: single chat-webview guest guidance OR non-webview 3-step iOS guide */}
                {inAppWebview && webviewGuideOpen ? (
                  <Callout
                    variant="warning"
                    role="region"
                    aria-label={obs.webviewGuestTitle}
                    title={obs.webviewGuestTitle}
                    data-testid="invite-webview-guest-callout"
                  >
                    <div className="space-y-2.5">
                      <p className="break-words">{obs.webviewGuestBody}</p>
                      <div className="space-y-2">
                        <CopyButton
                          onCopy={handleCopyInviteLink}
                          label={pws.inviteCopyLinkBtn}
                          copiedLabel={pws.inviteLinkCopiedNotice}
                          failedLabel={uxs.copyFailedLabel}
                          variant="primary"
                          size="sm"
                          fullWidth
                          testId="invite-copy-link-btn"
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          fullWidth
                          aria-expanded={webviewShowRawLink}
                          aria-controls={webviewRawLinkId}
                          data-testid="invite-webview-show-link-btn"
                          onClick={() => setWebviewShowRawLink((prev) => !prev)}
                        >
                          {obs.webviewShowLinkBtn}
                        </Button>
                        {webviewShowRawLink && (
                          <input
                            id={webviewRawLinkId}
                            type="text"
                            readOnly
                            value={inviteUrlForFallback}
                            aria-label={pws.inviteCopyLinkBtn}
                            data-testid="invite-webview-raw-link-input"
                            onFocus={(e) => e.currentTarget.select()}
                            className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base font-mono"
                          />
                        )}
                        <Button
                          variant="subtle"
                          size="sm"
                          fullWidth
                          data-testid="invite-webview-continue-btn"
                          onClick={handleProceedGuestToStep2}
                        >
                          {obs.webviewContinueHereBtn}
                        </Button>
                      </div>
                    </div>
                  </Callout>
                ) : !inAppWebview && iosInstallEligible && iosGuideOpen ? (
                  <div
                    role="region"
                    aria-label={obs.iosGuideTitle}
                    data-testid="invite-ios-install-first-callout"
                    className="p-3.5 rounded-lg border border-l-4 border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] space-y-3"
                  >
                    <div className="space-y-1.5">
                      <div className="text-xs sm:text-sm font-bold flex items-start gap-2 break-words [overflow-wrap:anywhere]">
                        <DeviceIcon className="w-4 h-4 shrink-0 mt-0.5" />
                        <span className="min-w-0 flex-1">{obs.iosGuideTitle}</span>
                      </div>
                      <p className="text-xs break-words [overflow-wrap:anywhere]">
                        {iosSafariBrowser ? obs.iosGuideBodySafari : obs.iosGuideBodyOtherBrowser}
                      </p>
                      <ol className="list-decimal list-inside space-y-1 text-xs break-words">
                        <li>{obs.iosStep1}</li>
                        <li>{iosSafariBrowser ? obs.iosStep2Safari : obs.iosStep2OtherBrowser}</li>
                        <li>{obs.iosStep3}</li>
                      </ol>
                      <p className="text-xs font-semibold break-words">
                        {obs.guestInfoIosSevenDayNote}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <CopyButton
                          onCopy={handleCopyInviteLink}
                          label={pws.inviteCopyLinkBtn}
                          copiedLabel={pws.inviteLinkCopiedNotice}
                          failedLabel={uxs.copyFailedLabel}
                          variant="primary"
                          size="sm"
                          testId="invite-copy-link-btn"
                        />
                        <Button
                          variant="secondary"
                          size="sm"
                          data-testid="invite-ios-open-guide-btn"
                          onClick={() => openPwaInstallGuideModal('ios')}
                        >
                          {obs.iosOpenGuideBtn}
                        </Button>
                      </div>
                      <Button
                        variant="subtle"
                        size="sm"
                        fullWidth
                        data-testid="invite-ios-continue-browser-btn"
                        onClick={handleProceedGuestToStep2}
                      >
                        {iosSafariBrowser ? obs.iosContinueSafariBtn : obs.iosContinueBrowserBtn}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            </>
          )}
        </Card>
        <AccountCompareDialog
          open={compareOpen}
          showIosSevenDayNote={iosInstallEligible}
          onClose={() => setCompareOpen(false)}
        />

        <RecaptchaNotice />
      </section>
    );
  }

  // Standalone 1-tap Open Trip card when already claimed on this trip (hides C1/M2 name lists)
  if (claimedMember) {
    return (
      <section data-testid="invite-join-view" className="max-w-2xl mx-auto">
        <Card padding="lg" data-testid="invite-already-joined-card" className="space-y-4">
          <div className="border-b border-[var(--rm-border)] pb-3 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-[var(--rm-muted)]">{obs.inviteEyebrow}</p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="primary">{preview.baseCurrency}</Badge>
                {preview.isSettled && <Badge variant="neutral">{t.tripSettledBadge}</Badge>}
              </div>
            </div>
            <h2
              ref={step2HeadingRef}
              tabIndex={-1}
              className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere] focus:outline-none"
            >
              {preview.tripName}
            </h2>
          </div>

          {renderAccountSwitchSection(claimedMember.nickname)}

          {renderSwitchWarningCallout()}

          <Callout variant="success" data-testid="invite-already-joined-callout">
            <span className="font-semibold break-words [overflow-wrap:anywhere]">
              {obs.alreadyJoinedCardTitle(claimedMember.nickname)}
            </span>
          </Callout>

          {actionError && (
            <Callout variant="danger" data-testid="invite-action-error">
              {actionError}
            </Callout>
          )}

          <Button
            variant="primary"
            fullWidth
            busy={submitting}
            busyLabel={obs.joiningTripBtn}
            disabled={switchWipeBusy}
            data-testid="invite-open-trip-btn"
            onClick={() => void handleOpenClaimedTrip(claimedMember.id)}
          >
            {obs.alreadyJoinedCardBtn}
          </Button>
        </Card>
      </section>
    );
  }

  // Step 2: M1 social proof + Hardened C1 full-row radio + D2-A M2 taken list
  const cameFromStep1 = cameFromStep1TripId === tripId;

  const effectiveSelectedValue =
    availableMembers.length === 0
      ? NEW_MEMBER_VALUE
      : selectedMemberId &&
          (selectedMemberId === NEW_MEMBER_VALUE ||
            availableMembers.some((m) => m.id === selectedMemberId))
        ? selectedMemberId
        : null;

  const isNewSelected = effectiveSelectedValue === NEW_MEMBER_VALUE;
  const trimmedNewNickname = newNickname.trim();
  const selectedAvailableMember =
    effectiveSelectedValue && effectiveSelectedValue !== NEW_MEMBER_VALUE
      ? (availableMembers.find((m) => m.id === effectiveSelectedValue) ?? null)
      : null;

  const normCustomName = trimmedNewNickname ? normalizeMemberNameForMatch(trimmedNewNickname) : '';
  const dupAvailableMatch =
    isNewSelected && normCustomName
      ? (availableMembers.find(
          (m) => normalizeMemberNameForMatch(m.nickname) === normCustomName,
        ) ?? null)
      : null;
  const dupTakenMatch =
    isNewSelected && normCustomName && !dupAvailableMatch
      ? (sortedTakenMembers.find(
          (m) => normalizeMemberNameForMatch(m.nickname) === normCustomName,
        ) ?? null)
      : null;

  const socialProofText =
    joinedForSocialProof.length > 0
      ? obs.socialProof(
          joinedForSocialProof.slice(0, 2).map((m) => m.nickname),
          Math.max(0, joinedForSocialProof.length - 2),
        )
      : '';

  const needsAccountTakeoverConfirm = Boolean(
    isSignedInAccount &&
      selectedAvailableMember &&
      !isMemberProtected(selectedAvailableMember.protectionMode) &&
      selectedAvailableMember.isInUse,
  );

  const ctaLabel = !effectiveSelectedValue
    ? obs.selectYourNameCta
    : isNewSelected
      ? trimmedNewNickname
        ? obs.continueAsNewBtn(trimmedNewNickname)
        : obs.selectYourNameCta
      : selectedAvailableMember
        ? obs.continueAsBtn(selectedAvailableMember.nickname)
        : obs.selectYourNameCta;

  const visibleTakenMembers = showAllTaken
    ? sortedTakenMembers
    : sortedTakenMembers.slice(0, INITIAL_TAKEN_VISIBLE_COUNT);
  const hasAccountLockedTaken = sortedTakenMembers.some((m) => !memberHasPin(m.protectionMode));
  const showJumpToTaken =
    availableMembers.length > JUMP_TO_TAKEN_THRESHOLD && sortedTakenMembers.length > 0;

  async function handleStep2Submit(e: FormEvent) {
    e.preventDefault();
    if (submitInFlightRef.current || submitting || switchWipeBusy) return;

    if (!effectiveSelectedValue) {
      setSelectValidationError(true);
      const firstRadio =
        radioFieldsetRef.current?.querySelector<HTMLInputElement>('input[type="radio"]');
      firstRadio?.focus();
      return;
    }

    if (effectiveSelectedValue === NEW_MEMBER_VALUE) {
      if (!trimmedNewNickname) {
        setSelectValidationError(true);
        customNameInputRef.current?.focus();
        return;
      }
      submitInFlightRef.current = true;
      setSubmittingAction('claim');
      setActionError(null);
      setSelectValidationError(false);
      try {
        const joined = await acceptInvite({ newNickname: trimmedNewNickname });
        if (joined.hydrated !== false) {
          onJoined();
        }
      } catch (err: unknown) {
        setActionError(resolveErrorMessage(err));
      } finally {
        submitInFlightRef.current = false;
        setSubmittingAction(null);
      }
      return;
    }

    if (needsAccountTakeoverConfirm && !takeoverConfirmed) {
      setTakeoverValidationError(true);
      takeoverCheckboxRef.current?.focus();
      return;
    }

    submitInFlightRef.current = true;
    setSubmittingAction('claim');
    setActionError(null);
    setSelectValidationError(false);
    setTakeoverValidationError(false);
    try {
      const joined = await acceptInvite({
        memberId: effectiveSelectedValue,
        ...(needsAccountTakeoverConfirm ? { confirmAccountTakeover: true } : {}),
      });
      if (joined.hydrated !== false) {
        onJoined();
      }
    } catch (err: unknown) {
      setActionError(resolveErrorMessage(err));
      const rawMsgLower = (err instanceof Error ? err.message : '').toLowerCase();
      if (rawMsgLower.includes('open_slot_confirm_takeover_required')) {
        // Race: another guest opened this slot while preview was open — refresh preview so
        // the takeover confirmation checkbox renders while preserving the chosen name.
        void retryPendingInvitePreviewRefresh();
      } else if (
        (err instanceof SyncEngineError &&
          (err.code === 'MEMBER_ALREADY_CLAIMED' || err.code === 'INVALID_PIN')) ||
        rawMsgLower.includes('account_locked') ||
        rawMsgLower.includes('pin_required')
      ) {
        setSelectedMemberId(null);
        void retryPendingInvitePreviewRefresh();
      }
    } finally {
      submitInFlightRef.current = false;
      setSubmittingAction(null);
    }
  }

  function handleTogglePinRow(memberId: string) {
    setActionError(null);
    setPinError(null);
    setPinInput('');
    setOpenPinMemberId((prev) => {
      const next = prev === memberId ? null : memberId;
      if (next) {
        setTimeout(() => pinInputRef.current?.focus(), 0);
      }
      return next;
    });
  }

  async function handleLockedPinSubmit(e: FormEvent, memberId: string) {
    e.preventDefault();
    if (submitInFlightRef.current || submitting || switchWipeBusy) return;
    submitInFlightRef.current = true;
    setSubmittingAction('pin');
    setPinError(null);
    setActionError(null);
    try {
      const joined = await acceptInvite({ memberId, pin: pinInput.trim() });
      if (joined.hydrated !== false) {
        onJoined();
      }
    } catch (err: unknown) {
      const resolvedMsg = resolveErrorMessage(err);
      const rawMsgLower = (err instanceof Error ? err.message : '').toLowerCase();
      if (
        rawMsgLower.includes('open_slot_confirm_takeover_required') ||
        rawMsgLower.includes('account_locked')
      ) {
        setOpenPinMemberId(null);
        setPinInput('');
        setPinError(null);
        setActionError(resolvedMsg);
        if (rawMsgLower.includes('open_slot_confirm_takeover_required')) {
          setSelectedMemberId(memberId);
        } else {
          setSelectedMemberId(null);
        }
        void retryPendingInvitePreviewRefresh();
      } else {
        setPinError(resolvedMsg);
        setTimeout(() => pinInputRef.current?.focus(), 0);
      }
    } finally {
      submitInFlightRef.current = false;
      setSubmittingAction(null);
    }
  }

  function renderDuplicateNameWarning() {
    if (dupAvailableMatch) {
      return (
        <Callout variant="warning" live="polite" data-testid="invite-dup-available-warning">
          <div className="space-y-2">
            <p className="break-words [overflow-wrap:anywhere]">
              {obs.dupAvailableWarn(dupAvailableMatch.nickname)}
            </p>
            <Button
              variant="secondary"
              size="sm"
              data-testid="invite-dup-select-btn"
              onClick={() => {
                setSelectedMemberId(dupAvailableMatch.id);
                setNewNickname('');
                setSelectValidationError(false);
                setActionError(null);
              }}
            >
              {obs.dupAvailableSelectBtn(dupAvailableMatch.nickname)}
            </Button>
          </div>
        </Callout>
      );
    }
    if (dupTakenMatch) {
      return (
        <Callout variant="warning" live="polite" data-testid="invite-dup-taken-warning">
          <p className="break-words [overflow-wrap:anywhere]">
            {obs.dupTakenWarn(dupTakenMatch.nickname)}
          </p>
        </Callout>
      );
    }
    return null;
  }

  return (
    <section data-testid="invite-join-view" className="max-w-2xl mx-auto">
      <Card padding="lg" className="space-y-4">
        {/* Trip context & Step 2 heading */}
        <div className="border-b border-[var(--rm-border)] pb-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex flex-wrap items-center gap-2">
              <span
                data-testid={cameFromStep1 ? 'invite-step2-eyebrow-tag' : undefined}
                className="text-xs font-medium text-[var(--rm-muted)]"
              >
                {cameFromStep1 ? `${obs.step2Tag} · ` : `${obs.inviteEyebrow} · `}
              </span>
              <span className="text-xs font-semibold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                {preview.tripName}
              </span>
              <Badge variant="primary">{preview.baseCurrency}</Badge>
              {preview.isSettled && <Badge variant="neutral">{t.tripSettledBadge}</Badge>}
            </div>
            {!isSignedInAccount && (sessionMode === 'guest' || sessionMode === 'noSession') && (
              <Badge variant="neutral" className="shrink-0">
                {obs.guestModeBadge}
              </Badge>
            )}
          </div>

          {renderAccountSwitchSection()}

          {renderSwitchWarningCallout()}

          <h2
            ref={step2HeadingRef}
            tabIndex={-1}
            className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere] focus:outline-none"
          >
            {obs.step2Title}
          </h2>

          {socialProofText && (
            <p
              data-testid="invite-social-proof"
              className="text-xs sm:text-sm text-[var(--rm-muted)] flex items-start gap-1.5 break-words [overflow-wrap:anywhere]"
            >
              <UserIcon className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="min-w-0 flex-1">{socialProofText}</span>
            </p>
          )}
        </div>

        {actionError && (
          <Callout variant="danger" data-testid="invite-action-error">
            {actionError}
          </Callout>
        )}

        {/* Section 1: Hardened C1 full-row radio selection + sibling custom name input + sticky CTA */}
        <form
          onSubmit={handleStep2Submit}
          data-testid="invite-step2-member-form"
          className="space-y-3"
        >
          {availableMembers.length > 0 ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  data-testid="invite-available-heading"
                  className="text-xs font-bold uppercase tracking-wider text-[var(--rm-muted)]"
                >
                  {obs.availableHeading(availableMembers.length)}
                </span>
                {showJumpToTaken && (
                  <a
                    href="#invite-taken-members-section"
                    data-testid="invite-jump-to-taken-link"
                    onClick={(e) => {
                      e.preventDefault();
                      const target = document.getElementById('invite-taken-members-section');
                      target?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
                      target?.focus();
                    }}
                    className="inline-flex items-center min-h-[44px] min-w-[44px] py-2 text-xs font-semibold text-[var(--rm-primary-text)] underline underline-offset-4 cursor-pointer"
                  >
                    {obs.jumpToTakenLink}
                  </a>
                )}
              </div>

              <fieldset
                ref={radioFieldsetRef}
                data-testid="invite-roster-list"
                onKeyDown={() => {
                  focusNewMemberOnSelectRef.current = false;
                }}
                className="space-y-2 border-0 p-0 m-0"
              >
                <legend className="sr-only">{obs.step2Title}</legend>

                {availableMembers.map((member) => {
                  const isSelected = effectiveSelectedValue === member.id;
                  return (
                    <div
                      key={member.id}
                      className={`rounded-xl border ${
                        isSelected
                          ? 'border-2 border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)]'
                          : 'border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] hover:bg-[var(--rm-subtle)]'
                      }`}
                    >
                      <label
                        data-testid={`invite-member-${member.id}`}
                        className="relative flex min-h-[48px] w-full items-center gap-3 px-3.5 py-2.5 cursor-pointer rounded-xl has-[>input:focus-visible]:outline-2 has-[>input:focus-visible]:outline-[var(--rm-focus-ring)] has-[>input:focus-visible]:outline-offset-2"
                      >
                        <input
                          type="radio"
                          name="invite-trip-member"
                          value={member.id}
                          checked={isSelected}
                          disabled={submitting}
                          data-testid={`c1-member-radio-${member.id}`}
                          onChange={() => {
                            focusNewMemberOnSelectRef.current = false;
                            setSelectedMemberId(member.id);
                            setSelectValidationError(false);
                            setTakeoverConfirmed(false);
                            setTakeoverValidationError(false);
                            setActionError(null);
                            setOpenPinMemberId(null);
                            setPinError(null);
                          }}
                          className="appearance-none peer absolute inset-0 m-0 p-0 border-0 h-full w-full opacity-0 cursor-pointer focus-visible:outline-none"
                        />
                        <span
                          aria-hidden="true"
                          className={`h-5 w-5 shrink-0 rounded-full border-2 flex items-center justify-center ${
                            isSelected
                              ? 'border-[var(--rm-primary)] bg-[var(--rm-primary)]'
                              : 'border-[var(--rm-input-border)] bg-[var(--rm-surface)]'
                          }`}
                        >
                          {isSelected && (
                            <span className="h-2 w-2 rounded-full bg-[var(--rm-primary-fg)]" />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 text-sm sm:text-base font-semibold break-words [overflow-wrap:anywhere]">
                          {member.nickname}
                        </span>
                        {member.isInUse && (
                          <Badge
                            variant="neutral"
                            data-testid={`invite-member-in-use-badge-${member.id}`}
                            className="shrink-0"
                          >
                            {obs.inUseBadge}
                          </Badge>
                        )}
                        {isSelected && <CheckIcon className="w-4 h-4 shrink-0" />}
                      </label>
                    </div>
                  );
                })}

                {/* + I'm not on the list radio option + sibling input */}
                <div
                  className={`rounded-xl border ${
                    isNewSelected
                      ? 'border-2 border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)]'
                      : 'border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] hover:bg-[var(--rm-subtle)]'
                  }`}
                >
                  <label
                    data-testid="invite-new-member-toggle"
                    onPointerDown={() => {
                      if (!isNewSelected) {
                        focusNewMemberOnSelectRef.current = true;
                      }
                    }}
                    className="relative flex min-h-[48px] w-full items-center gap-3 px-3.5 py-2.5 cursor-pointer rounded-xl has-[>input:focus-visible]:outline-2 has-[>input:focus-visible]:outline-[var(--rm-focus-ring)] has-[>input:focus-visible]:outline-offset-2"
                  >
                    <input
                      type="radio"
                      name="invite-trip-member"
                      value={NEW_MEMBER_VALUE}
                      checked={isNewSelected}
                      disabled={submitting}
                      data-testid="c1-new-member-radio"
                      onChange={() => {
                        setSelectedMemberId(NEW_MEMBER_VALUE);
                        setSelectValidationError(false);
                        setTakeoverConfirmed(false);
                        setTakeoverValidationError(false);
                        setActionError(null);
                        setOpenPinMemberId(null);
                        setPinError(null);
                        if (focusNewMemberOnSelectRef.current) {
                          focusNewMemberOnSelectRef.current = false;
                          setTimeout(() => customNameInputRef.current?.focus(), 0);
                        }
                      }}
                      className="appearance-none peer absolute inset-0 m-0 p-0 border-0 h-full w-full opacity-0 cursor-pointer focus-visible:outline-none"
                    />
                    <span
                      aria-hidden="true"
                      className={`h-5 w-5 shrink-0 rounded-full border-2 flex items-center justify-center ${
                        isNewSelected
                          ? 'border-[var(--rm-primary)] bg-[var(--rm-primary)]'
                          : 'border-[var(--rm-input-border)] bg-[var(--rm-surface)]'
                      }`}
                    >
                      {isNewSelected && (
                        <span className="h-2 w-2 rounded-full bg-[var(--rm-primary-fg)]" />
                      )}
                    </span>
                    <PlusIcon className="w-4 h-4 shrink-0" />
                    <span className="min-w-0 flex-1 text-sm sm:text-base font-semibold break-words [overflow-wrap:anywhere]">
                      {obs.notOnListLabel}
                    </span>
                  </label>

                  {isNewSelected && (
                    <div className="border-t border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] rounded-b-xl px-3.5 py-3 space-y-2.5">
                      <div>
                        <label
                          htmlFor="invite-new-member-input"
                          className="block text-sm font-medium text-[var(--rm-text)] mb-1"
                        >
                          {obs.customNameLabel}
                        </label>
                        <input
                          ref={customNameInputRef}
                          id="invite-new-member-input"
                          data-testid="invite-new-member-input"
                          type="text"
                          maxLength={40}
                          disabled={submitting}
                          data-rm-unsaved-draft={trimmedNewNickname.length > 0 ? 'true' : undefined}
                          value={newNickname}
                          onChange={(e) => {
                            setNewNickname(e.target.value);
                            setSelectValidationError(false);
                            setActionError(null);
                          }}
                          placeholder={obs.customNamePlaceholder}
                          className="w-full min-w-0 min-h-[44px] px-3 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base break-words [overflow-wrap:anywhere]"
                        />
                      </div>
                      {renderDuplicateNameWarning()}
                    </div>
                  )}
                </div>
              </fieldset>
            </>
          ) : (
            /* Zero available names: auto-open custom name input directly without "Voľné mená (0)" */
            <div data-testid="invite-empty-available-new-member" className="space-y-2.5">
              <div>
                <label
                  htmlFor="invite-new-member-input"
                  className="block text-sm font-medium text-[var(--rm-text)] mb-1"
                >
                  {obs.customNameLabel}
                </label>
                <input
                  ref={customNameInputRef}
                  id="invite-new-member-input"
                  data-testid="invite-new-member-input"
                  type="text"
                  maxLength={40}
                  disabled={submitting}
                  data-rm-unsaved-draft={trimmedNewNickname.length > 0 ? 'true' : undefined}
                  value={newNickname}
                  onChange={(e) => {
                    setNewNickname(e.target.value);
                    setSelectValidationError(false);
                    setActionError(null);
                  }}
                  placeholder={obs.customNamePlaceholder}
                  className="w-full min-w-0 min-h-[44px] px-3 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base break-words [overflow-wrap:anywhere]"
                />
              </div>
              {renderDuplicateNameWarning()}
            </div>
          )}

          {/* Focusable safe-area sticky CTA */}
          <div
            data-testid="invite-sticky-cta-bar"
            className="sticky bottom-0 z-10 -mx-5 sm:-mx-6 px-5 sm:px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-[var(--rm-surface)] border-t border-[var(--rm-border)] space-y-2"
          >
            {needsAccountTakeoverConfirm && selectedAvailableMember && (
              <Callout
                variant="warning"
                size="xs"
                title={obs.confirmTakeoverTitle(selectedAvailableMember.nickname)}
                data-testid="invite-confirm-takeover-callout"
              >
                <div className="space-y-2">
                  <p className="break-words [overflow-wrap:anywhere]">{obs.confirmTakeoverBody}</p>
                  <label className="flex items-start gap-2.5 min-h-[44px] py-2 cursor-pointer">
                    <input
                      ref={takeoverCheckboxRef}
                      type="checkbox"
                      checked={takeoverConfirmed}
                      disabled={submitting}
                      data-testid="invite-confirm-takeover-checkbox"
                      onChange={(e) => {
                        setTakeoverConfirmed(e.target.checked);
                        if (e.target.checked) {
                          setTakeoverValidationError(false);
                        }
                      }}
                      className="h-5 w-5 mt-0.5 shrink-0 accent-[var(--rm-primary)] cursor-pointer"
                    />
                    <span className="text-xs sm:text-sm font-semibold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                      {obs.confirmTakeoverCheckboxLabel}
                    </span>
                  </label>
                  {takeoverValidationError && (
                    <p
                      role="alert"
                      data-testid="invite-confirm-takeover-error"
                      className="flex items-start gap-1.5 text-xs font-semibold text-[var(--rm-neg)]"
                    >
                      <AlertTriangleIcon className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{obs.confirmTakeoverRequiredErr}</span>
                    </p>
                  )}
                </div>
              </Callout>
            )}
            {selectValidationError && (
              <Callout variant="warning" live="polite" data-testid="invite-select-required-error">
                {obs.selectRequiredErr}
              </Callout>
            )}
            <Button
              type="submit"
              variant="primary"
              fullWidth
              busy={submittingAction === 'claim'}
              busyLabel={obs.joiningTripBtn}
              disabled={switchWipeBusy || (submitting && submittingAction !== 'claim')}
              data-testid="invite-step2-submit-btn"
            >
              {ctaLabel}
            </Button>
          </div>
        </form>

        {/* Section 2: D2-A M2 Taken list (locked first, single admin hint above, plain unlocked rows, top-5 + Show all, zero inner scroll) */}
        {sortedTakenMembers.length > 0 && (
          <div
            id="invite-taken-members-section"
            tabIndex={-1}
            data-testid="invite-taken-members-section"
            className="border-t border-[var(--rm-border)] pt-4 space-y-2.5 focus:outline-none"
          >
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--rm-muted)]">
              {obs.takenHeading(sortedTakenMembers.length)}
            </h3>

            {hasAccountLockedTaken && (
              <p
                data-testid="invite-taken-admin-hint"
                className="text-xs text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]"
              >
                {obs.takenAdminHint}
              </p>
            )}

            <ul data-testid="invite-taken-list" className="space-y-2">
              {visibleTakenMembers.map((member) => {
                if (memberHasPin(member.protectionMode)) {
                  const isPinOpen = openPinMemberId === member.id;
                  return (
                    <li
                      key={member.id}
                      className="rounded-xl border border-[var(--rm-input-border)] bg-[var(--rm-surface)]"
                    >
                      <button
                        type="button"
                        data-testid={`invite-member-${member.id}`}
                        aria-expanded={isPinOpen}
                        aria-controls={`invite-pin-panel-${member.id}`}
                        disabled={submitting}
                        onClick={() => handleTogglePinRow(member.id)}
                        className="w-full min-h-[48px] min-w-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left text-sm sm:text-base font-medium text-[var(--rm-text)] hover:bg-[var(--rm-subtle)] rounded-xl cursor-pointer"
                      >
                        <span className="min-w-0 flex-1 flex items-center gap-2">
                          <LockIcon className="w-4 h-4 shrink-0 text-[var(--rm-muted)]" />
                          <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                            {member.nickname}
                          </span>
                        </span>
                        <Badge variant="neutral" className="shrink-0">
                          {t.inviteLockedSuffix}
                        </Badge>
                      </button>

                      {isPinOpen && (
                        <form
                          key={member.id}
                          id={`invite-pin-panel-${member.id}`}
                          onSubmit={(e) => void handleLockedPinSubmit(e, member.id)}
                          data-testid="invite-pin-form"
                          className="border-t border-[var(--rm-border)] px-3.5 py-3 space-y-2.5"
                        >
                          <p className="text-xs text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
                            {obs.pinHint}
                          </p>
                          <div>
                            <label
                              htmlFor={`invite-pin-${member.id}`}
                              className="block text-xs font-semibold text-[var(--rm-text)] mb-1 break-words [overflow-wrap:anywhere]"
                            >
                              {obs.pinLabel} ({member.nickname})
                            </label>
                            <input
                              ref={pinInputRef}
                              id={`invite-pin-${member.id}`}
                              data-testid="invite-pin-input"
                              type="password"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              maxLength={4}
                              required
                              disabled={submitting}
                              value={pinInput}
                              onChange={(e) => {
                                setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                                setPinError(null);
                              }}
                              placeholder="0000"
                              className="w-full min-w-0 min-h-[44px] px-3 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
                            />
                          </div>
                          {pinError && (
                            <Callout variant="danger" data-testid="invite-pin-error">
                              {pinError}
                            </Callout>
                          )}
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="submit"
                              variant="primary"
                              size="sm"
                              busy={submittingAction === 'pin'}
                              busyLabel={obs.joiningTripBtn}
                              disabled={switchWipeBusy || (submitting && submittingAction !== 'pin')}
                              data-testid="invite-submit-pin"
                            >
                              {obs.pinConfirmBtn}
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={submitting}
                              data-testid="invite-pin-cancel-btn"
                              onClick={() => {
                                setOpenPinMemberId(null);
                                setPinInput('');
                                setPinError(null);
                              }}
                            >
                              {t.homeCancel}
                            </Button>
                          </div>
                        </form>
                      )}
                    </li>
                  );
                }

                return (
                  <li
                    key={member.id}
                    data-testid={`invite-member-${member.id}`}
                    className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-subtle)] px-3.5 py-2.5 min-h-[48px] flex items-center justify-between gap-2 text-sm sm:text-base text-[var(--rm-text)]"
                  >
                    <span className="min-w-0 flex-1 flex items-center gap-2 font-medium">
                      <LockIcon className="w-4 h-4 shrink-0 text-[var(--rm-muted)]" />
                      <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                        {member.nickname}
                      </span>
                    </span>
                    <Badge variant="neutral" className="shrink-0">
                      {obs.accountLockedBadge}
                    </Badge>
                  </li>
                );
              })}
            </ul>

            {sortedTakenMembers.length > INITIAL_TAKEN_VISIBLE_COUNT && (
              <Button
                variant="subtle"
                size="sm"
                fullWidth
                data-testid="invite-taken-toggle-all-btn"
                aria-expanded={showAllTaken}
                onClick={() => {
                  setShowAllTaken((prev) => {
                    const next = !prev;
                    if (!next && openPinMemberId) {
                      const stillVisible = sortedTakenMembers
                        .slice(0, INITIAL_TAKEN_VISIBLE_COUNT)
                        .some((m) => m.id === openPinMemberId);
                      if (!stillVisible) {
                        setOpenPinMemberId(null);
                        setPinInput('');
                        setPinError(null);
                      }
                    }
                    return next;
                  });
                }}
              >
                {showAllTaken
                  ? obs.showLessTakenBtn
                  : obs.showAllTakenBtn(sortedTakenMembers.length)}
              </Button>
            )}
          </div>
        )}

        {supportsAccountLinking && !isSignedInAccount && guestStep1CompletedTripId === tripId && (
          <CardSection>
            <Button
              variant="subtle"
              size="sm"
              data-testid="invite-step2-back-to-step1-btn"
              onClick={handleReturnToStep1FromStep2}
            >
              {obs.guestHomeBackToLoginBtn}
            </Button>
          </CardSection>
        )}
      </Card>
    </section>
  );
}
