import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { useFeatureFlags } from '../../flags';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getOnboardingStrings } from '../../i18n/onboardingStrings';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import type {
  PendingAnonymousTransferState,
  SessionMode,
  UpdateDisplayNameResult,
} from '../../sync/SyncContext';
import type { SyncAccountStatus as AccountStatus } from '../../sync/types';
import { InlineAuthForm } from '../auth/InlineAuthForm';
import {
  AlertTriangleIcon,
  Button,
  Callout,
  Card,
  CardSection,
  CheckIcon,
  DeviceIcon,
  InfoCircleIcon,
  LogOutIcon,
} from '../ui';
import { WipeSessionConfirm } from './WipeSessionConfirm';

export interface ProfileIdentityCardProps {
  cardRef: RefObject<HTMLDivElement | null>;
  account: AccountStatus;
  sessionMode?: SessionMode;
  hasJoinedTrips?: boolean;
  supportsAccountLinking: boolean;
  installBrandName: string;
  openedFromTripGate: boolean;
  pendingAnonymousTransfer: PendingAnonymousTransferState | null;
  showEmailForm: boolean;
  authTab: 'signin' | 'create';
  wipeResetCount: number;
  onSetShowEmailForm: (open: boolean) => void;
  onSetAuthTab: (tab: 'signin' | 'create') => void;
  onUpdateGlobalDisplayName: (name: string) => Promise<UpdateDisplayNameResult | void>;
  onLinkEmailAccount: (
    email: string,
    password: string,
    options?: { strictCreateOnly?: boolean },
  ) => Promise<AccountStatus>;
  onSignInEmailAccount: (
    email: string,
    password: string,
  ) => Promise<{ account: AccountStatus; requiresMergeDecision: boolean }>;
  onCompleteAnonymousTransfer: (decision: 'merge' | 'discard') => Promise<unknown>;
  onSendEmailVerificationLink: () => Promise<unknown>;
  onRefreshAccountVerification: () => Promise<AccountStatus>;
  onSendPasswordReset: (email: string) => Promise<unknown>;
  onMaybeTriggerGoalAutoReturn: (isEmailVerified: boolean | undefined) => void;
  onContinueToTripRequest?: () => void;
  isNewTripGateOrigin: boolean;
  isOnline?: boolean;
  isSyncing?: boolean;
  isUpdatingApp?: boolean;
  isWiping?: boolean;
  pushEnabled?: boolean;
  totalQueuedCount?: number;
  totalConflictsCount?: number;
  checkHasUnsavedDraft?: () => boolean;
  onSyncNow?: () => Promise<unknown>;
  onOpenConflictModal?: () => void;
  onLogOut?: () => Promise<{ fullyCleared: boolean; remainingDbNames?: string[] } | void>;
  onLogOutAttempted?: () => void;
  onLogOutCompleted?: () => void;
}

export function ProfileIdentityCard({
  cardRef,
  account,
  sessionMode,
  hasJoinedTrips = false,
  supportsAccountLinking,
  installBrandName,
  openedFromTripGate,
  pendingAnonymousTransfer,
  showEmailForm,
  authTab,
  wipeResetCount,
  onSetShowEmailForm,
  onSetAuthTab,
  onUpdateGlobalDisplayName,
  onLinkEmailAccount,
  onSignInEmailAccount,
  onCompleteAnonymousTransfer,
  onSendEmailVerificationLink,
  onRefreshAccountVerification,
  onSendPasswordReset,
  onMaybeTriggerGoalAutoReturn,
  onContinueToTripRequest,
  isNewTripGateOrigin,
  isOnline = true,
  isSyncing = false,
  isUpdatingApp = false,
  isWiping = false,
  pushEnabled = false,
  totalQueuedCount = 0,
  totalConflictsCount = 0,
  checkHasUnsavedDraft,
  onSyncNow,
  onOpenConflictModal,
  onLogOut,
  onLogOutAttempted,
  onLogOutCompleted,
}: ProfileIdentityCardProps) {
  const { locale, t } = useI18n();
  const obs = getOnboardingStrings(locale);
  const uxs = getUxLayerStrings(locale);
  const { flags: featureFlags } = useFeatureFlags();
  const isEphemeralNotLoggedIn = account.isAnonymous && !featureFlags.guestMode && !hasJoinedTrips;

  const [displayNameInput, setDisplayNameInput] = useState<string>(account.displayName || '');
  const [seededDisplayName, setSeededDisplayName] = useState<string>(account.displayName || '');
  const prevAccountUidRef = useRef<string>(account.uid);
  const isDisplayNameDirty = displayNameInput !== seededDisplayName;
  const isDisplayNameDirtyRef = useRef<boolean>(false);
  isDisplayNameDirtyRef.current = isDisplayNameDirty;
  const [displayNameBusy, setDisplayNameBusy] = useState<boolean>(false);
  const displayNameInFlightRef = useRef(false);
  const [displayNameNotice, setDisplayNameNotice] = useState<string | null>(null);
  const [displayNameError, setDisplayNameError] = useState<string | null>(null);
  const isNoSession = sessionMode === 'noSession';
  const [mergeDecisionAction, setMergeDecisionAction] = useState<'merge' | 'discard' | null>(null);
  const mergeDecisionInFlightRef = useRef(false);
  const [accountMessage, setAccountMessage] = useState<string | null>(null);
  const [accountSuccessNotice, setAccountSuccessNotice] = useState<string | null>(null);
  const [verificationAction, setVerificationAction] = useState<'check' | 'resend' | null>(null);
  const verificationInFlightRef = useRef(false);
  const [confirmLogOutOpen, setConfirmLogOutOpen] = useState<boolean>(false);
  const [logOutBusy, setLogOutBusy] = useState<boolean>(false);
  const [logOutHasDraft, setLogOutHasDraft] = useState<boolean>(false);
  const logOutInFlightRef = useRef<boolean>(false);
  const logOutTriggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const restoreLogOutFocusRef = useRef<boolean>(false);

  const mergeConsentCardRef = useRef<HTMLDivElement | null>(null);
  const isSignedInAccount = supportsAccountLinking && !account.isAnonymous && !isNoSession;

  useEffect(() => {
    if (!confirmLogOutOpen && restoreLogOutFocusRef.current) {
      restoreLogOutFocusRef.current = false;
      logOutTriggerBtnRef.current?.focus();
    }
  }, [confirmLogOutOpen]);

  useEffect(() => {
    if (confirmLogOutOpen && !isDisplayNameDirty && logOutHasDraft) {
      setLogOutHasDraft(Boolean(checkHasUnsavedDraft?.()));
    }
  }, [checkHasUnsavedDraft, confirmLogOutOpen, isDisplayNameDirty, logOutHasDraft]);

  useEffect(() => {
    const uidChanged = prevAccountUidRef.current !== account.uid;
    prevAccountUidRef.current = account.uid;
    if (uidChanged || !isDisplayNameDirtyRef.current) {
      const nextName = account.displayName || '';
      setDisplayNameInput(nextName);
      setSeededDisplayName(nextName);
    }
  }, [account.displayName, account.uid]);

  useEffect(() => {
    if (wipeResetCount === 0) return;
    setDisplayNameInput('');
    setSeededDisplayName('');
    setDisplayNameNotice(null);
    setDisplayNameError(null);
    setAccountMessage(null);
    setAccountSuccessNotice(null);
    setConfirmLogOutOpen(false);
    setLogOutHasDraft(false);
  }, [wipeResetCount]);

  const hasRemoteDisplayNameUpdate =
    !isNoSession && isDisplayNameDirty && (account.displayName || '') !== seededDisplayName;

  function handleLoadLatestDisplayName() {
    const nextName = account.displayName || '';
    setDisplayNameInput(nextName);
    setSeededDisplayName(nextName);
    setDisplayNameError(null);
  }

  async function handleSaveDefaultProfile(e: FormEvent) {
    e.preventDefault();
    if (displayNameInFlightRef.current || displayNameBusy || isNoSession) return;
    const trimmed = displayNameInput.trim();
    if (!trimmed) return;
    displayNameInFlightRef.current = true;
    setDisplayNameBusy(true);
    setDisplayNameNotice(null);
    setDisplayNameError(null);
    try {
      const result = await onUpdateGlobalDisplayName(trimmed);
      if (result === 'deferred') {
        return;
      }
      setDisplayNameInput(trimmed);
      setSeededDisplayName(trimmed);
      setDisplayNameNotice(uxs.defaultProfileSavedNotice);
    } catch (err: unknown) {
      setDisplayNameError(formatLocalizedError(err, locale, uxs.defaultProfileSaveErrorFallback));
    } finally {
      displayNameInFlightRef.current = false;
      setDisplayNameBusy(false);
    }
  }

  function handleAuthCreateSuccess(linked: AccountStatus) {
    onSetShowEmailForm(false);
    setAccountMessage(null);
    setAccountSuccessNotice(
      linked.emailVerified
        ? uxs.accountEmailSignedInVerifiedNotice
        : uxs.accountEmailLinkedSentNotice,
    );
    onMaybeTriggerGoalAutoReturn(linked.emailVerified);
  }

  function handleAuthSignInSuccess(outcome: {
    account: AccountStatus;
    requiresMergeDecision: boolean;
  }) {
    onSetShowEmailForm(false);
    setAccountMessage(null);
    if (outcome.requiresMergeDecision) {
      setTimeout(() => {
        mergeConsentCardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
        mergeConsentCardRef.current?.focus();
      }, 0);
    } else {
      setAccountSuccessNotice(
        outcome.account.emailVerified
          ? uxs.accountEmailSignedInVerifiedNotice
          : uxs.accountEmailSignedInUnverifiedNotice,
      );
      onMaybeTriggerGoalAutoReturn(outcome.account.emailVerified);
    }
  }

  async function handleCompleteMergeDecision(decision: 'merge' | 'discard') {
    if (
      mergeDecisionInFlightRef.current ||
      mergeDecisionAction !== null ||
      logOutInFlightRef.current ||
      logOutBusy ||
      isWiping
    ) {
      return;
    }
    mergeDecisionInFlightRef.current = true;
    setMergeDecisionAction(decision);
    setAccountMessage(null);
    setAccountSuccessNotice(null);
    try {
      await onCompleteAnonymousTransfer(decision);
      setAccountSuccessNotice(
        decision === 'merge' ? uxs.mergeConsentMergedNotice : uxs.mergeConsentDiscardedNotice,
      );
      onMaybeTriggerGoalAutoReturn(account.emailVerified);
    } catch (err: unknown) {
      setAccountMessage(formatLocalizedError(err, locale, t.settingsAccountLinkErrorFallback));
    } finally {
      mergeDecisionInFlightRef.current = false;
      setMergeDecisionAction(null);
    }
  }

  async function handleResendVerificationEmail() {
    if (verificationInFlightRef.current || verificationAction !== null) return;
    verificationInFlightRef.current = true;
    setVerificationAction('resend');
    setAccountMessage(null);
    setAccountSuccessNotice(null);
    try {
      await onSendEmailVerificationLink();
      setAccountSuccessNotice(uxs.verificationEmailSentNotice);
    } catch (err: unknown) {
      setAccountMessage(formatLocalizedError(err, locale, t.settingsAccountLinkErrorFallback));
    } finally {
      verificationInFlightRef.current = false;
      setVerificationAction(null);
    }
  }

  async function handleCheckEmailVerification() {
    if (verificationInFlightRef.current || verificationAction !== null) return;
    verificationInFlightRef.current = true;
    setVerificationAction('check');
    setAccountMessage(null);
    setAccountSuccessNotice(null);
    try {
      const updated = await onRefreshAccountVerification();
      if (updated.emailVerified) {
        setAccountSuccessNotice(uxs.emailVerifiedSuccessNotice);
        if (isNewTripGateOrigin && !pendingAnonymousTransfer) {
          onMaybeTriggerGoalAutoReturn(true);
        }
      } else {
        setAccountMessage(uxs.emailStillUnverifiedNotice);
      }
    } catch (err: unknown) {
      setAccountMessage(formatLocalizedError(err, locale, t.settingsAccountLinkErrorFallback));
    } finally {
      verificationInFlightRef.current = false;
      setVerificationAction(null);
    }
  }

  function handleOpenLogOutConfirm() {
    if (logOutInFlightRef.current || logOutBusy || isUpdatingApp || isWiping) return;
    setAccountMessage(null);
    setAccountSuccessNotice(null);
    setLogOutHasDraft(Boolean(checkHasUnsavedDraft?.() || isDisplayNameDirty));
    setConfirmLogOutOpen(true);
  }

  function handleCancelLogOutConfirm() {
    if (logOutBusy) return;
    restoreLogOutFocusRef.current = true;
    setConfirmLogOutOpen(false);
  }

  async function handleConfirmLogOut() {
    if (
      !onLogOut ||
      logOutInFlightRef.current ||
      logOutBusy ||
      isUpdatingApp ||
      isWiping ||
      mergeDecisionInFlightRef.current ||
      mergeDecisionAction !== null
    ) {
      return;
    }
    // Re-check for unsaved drafts at confirmation time in case the user edited a form
    // while the confirmation box was already open.
    const dirtyNow = Boolean(checkHasUnsavedDraft?.() || isDisplayNameDirty);
    if (dirtyNow && !logOutHasDraft) {
      setLogOutHasDraft(true);
      return;
    }
    logOutInFlightRef.current = true;
    setLogOutBusy(true);
    setAccountMessage(null);
    try {
      await onLogOut();
      setConfirmLogOutOpen(false);
      onLogOutAttempted?.();
      onLogOutCompleted?.();
    } catch {
      // Fail-closed teardown result & error are tracked in SyncContext.lastTeardown and surfaced on W1.
      setConfirmLogOutOpen(false);
      onLogOutAttempted?.();
      onLogOutCompleted?.();
    } finally {
      logOutInFlightRef.current = false;
      setLogOutBusy(false);
    }
  }

  return (
    <div ref={cardRef} className="outline-none">
      <Card data-testid="profile-hero-card" padding="md" className="space-y-4">
        {/* Top Identity Header */}
        <div className="space-y-3">
          <div className="flex flex-col min-[680px]:flex-row min-[680px]:items-start min-[680px]:justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div
                aria-hidden="true"
                className="w-11 h-11 rounded-full border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] flex items-center justify-center shrink-0"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="w-6 h-6"
                >
                  <circle cx="12" cy="12" r="9.5" />
                  <circle cx="12" cy="9.5" r="3" />
                  <path d="M6.75 18.25a6 6 0 0 1 10.5 0" />
                </svg>
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <h3 className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                  {account.displayName || uxs.profileUnnamedPlaceholder}
                </h3>

                {!supportsAccountLinking ? (
                  <p className="text-xs text-[var(--rm-muted)] break-words">
                    {t.settingsAccountLocalDesc}
                  </p>
                ) : account.isAnonymous ? (
                  <div className="space-y-1">
                    <span
                      data-testid="profile-guest-badge"
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-[var(--rm-border)] bg-[var(--rm-subtle)] text-xs font-semibold text-[var(--rm-text)]"
                    >
                      <DeviceIcon className="w-3.5 h-3.5 shrink-0 text-[var(--rm-muted)]" />
                      <span>
                        {isEphemeralNotLoggedIn ? obs.profileNotLoggedInBadge : uxs.profileHeroGuestBadge}
                      </span>
                    </span>
                    <p className="text-xs text-[var(--rm-muted)] break-words">
                      {isEphemeralNotLoggedIn ? obs.profileNotLoggedInDesc : uxs.profileHeroGuestDesc}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {account.email && (
                      <div
                        data-testid="account-transient-email"
                        className="text-xs sm:text-sm font-mono font-semibold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]"
                      >
                        {account.email}
                      </div>
                    )}
                    {account.emailVerified && (
                      <div
                        role="status"
                        data-testid="account-email-verified-badge"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[var(--rm-pos)] bg-[var(--rm-subtle)] text-xs font-semibold text-[var(--rm-pos)]"
                      >
                        <CheckIcon className="w-3.5 h-3.5 shrink-0" />
                        <span>{uxs.accountEmailVerifiedBadge}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {isSignedInAccount && onLogOut && !confirmLogOutOpen && (
              <div className="shrink-0">
                <Button
                  ref={logOutTriggerBtnRef}
                  variant="secondary"
                  size="sm"
                  leftIcon={<LogOutIcon className="w-4 h-4 shrink-0" />}
                  disabled={isUpdatingApp || isWiping || mergeDecisionAction !== null}
                  data-testid="profile-logout-btn"
                  onClick={handleOpenLogOutConfirm}
                >
                  {uxs.logOutBtn}
                </Button>
              </div>
            )}
          </div>

          {isSignedInAccount && onLogOut && confirmLogOutOpen && (
            <WipeSessionConfirm
              ariaLabel={uxs.logOutBtn}
              tone="neutral"
              cleanPrompt={
                account.email
                  ? uxs.logoutConfirmTitle(account.email)
                  : uxs.logoutConfirmTitleNoEmail
              }
              cleanBody={uxs.logoutConfirmBody}
              pushEnabledNote={pushEnabled ? uxs.logoutPushOffNote : null}
              dirtyConsequenceNote={uxs.logoutConfirmDirtyBody}
              cleanConfirmLabel={uxs.logOutBtn}
              dirtyConfirmLabel={uxs.logoutConfirmDiscardBtn}
              confirmBusyLabel={uxs.busyLoggingOutLabel}
              hasUnsavedDraft={logOutHasDraft}
              pendingMergeCount={pendingAnonymousTransfer?.guestTrips.length ?? 0}
              showOfflineNoteWhenClean
              isOnline={isOnline}
              isSyncing={isSyncing}
              wipeBusy={logOutBusy}
              isUpdatingApp={isUpdatingApp}
              confirmDisabled={mergeDecisionAction !== null}
              totalQueuedCount={totalQueuedCount}
              totalConflictsCount={totalConflictsCount}
              onSyncNow={onSyncNow ?? (async () => undefined)}
              onOpenConflictModal={onOpenConflictModal ?? (() => undefined)}
              onConfirm={handleConfirmLogOut}
              onCancel={handleCancelLogOutConfirm}
              boxTestId="profile-logout-confirm-box"
              confirmTestId="confirm-profile-logout-btn"
              cancelTestId="cancel-profile-logout-btn"
            />
          )}
        </div>

      {/* Inline Default Display Name Form */}
      <CardSection>
        <form
          onSubmit={handleSaveDefaultProfile}
          data-testid="default-profile-card"
          data-rm-unsaved-draft={!isNoSession && isDisplayNameDirty ? 'true' : undefined}
          className="space-y-2.5"
        >
        {hasRemoteDisplayNameUpdate && (
          <Callout
            variant="info"
            size="xs"
            live="polite"
            data-testid="profile-name-remote-updated"
            actions={
              <Button
                variant="secondary"
                size="xs"
                data-testid="profile-name-load-latest-btn"
                onClick={handleLoadLatestDisplayName}
              >
                {uxs.loadLatestBtn}
              </Button>
            }
          >
            {uxs.remoteFieldUpdatedNotice}
          </Callout>
        )}
        <div>
          <label htmlFor="global-display-name-input" className="block text-sm font-medium mb-1">
            {uxs.defaultProfileLabel}
          </label>
          <p className="text-xs text-[var(--rm-muted)] mb-2 break-words">
            {uxs.defaultProfileDesc}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="global-display-name-input"
              data-testid="global-display-name-input"
              type="text"
              maxLength={40}
              disabled={isNoSession || displayNameBusy}
              aria-describedby={isNoSession ? 'profile-no-session-hint' : undefined}
              value={displayNameInput}
              onChange={(e) => {
                setDisplayNameInput(e.target.value);
                setDisplayNameNotice(null);
                setDisplayNameError(null);
              }}
              placeholder={uxs.defaultProfilePlaceholder}
              className="flex-1 min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
            />
            <Button
              type="submit"
              variant="primary"
              busy={displayNameBusy}
              disabled={isNoSession || !displayNameInput.trim()}
              data-testid="save-global-display-name-btn"
              className="shrink-0"
            >
              {uxs.defaultProfileSaveBtn}
            </Button>
          </div>
        </div>
        {isNoSession && (
          <p
            id="profile-no-session-hint"
            data-testid="profile-no-session-hint"
            className="text-xs text-[var(--rm-muted)] break-words"
          >
            {uxs.profileNoSessionHint}
          </p>
        )}
        {displayNameError && (
          <Callout variant="danger" data-testid="display-name-error">
            {displayNameError}
          </Callout>
        )}
        {displayNameNotice && (
          <p
            role="status"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--rm-pos)]"
          >
            <CheckIcon className="w-3.5 h-3.5 shrink-0" />
            <span>{displayNameNotice}</span>
          </p>
        )}
        </form>
      </CardSection>

      {/* Post-Password Shared-PC Anonymous Merge Consent Card */}
      {pendingAnonymousTransfer && (
        <div
          ref={mergeConsentCardRef}
          tabIndex={-1}
          role="region"
          aria-label={uxs.mergeConsentHeading(pendingAnonymousTransfer.guestTrips.length)}
          data-testid="merge-consent-card"
          className="p-3.5 rounded border border-l-4 border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)] space-y-3 outline-none"
        >
          <div className="space-y-1">
            <div className="text-xs sm:text-sm font-bold flex items-start gap-2 break-words">
              <AlertTriangleIcon className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="min-w-0 flex-1">
                {uxs.mergeConsentHeading(pendingAnonymousTransfer.guestTrips.length)}
              </span>
            </div>
            <p className="text-xs break-words">{uxs.mergeConsentBody}</p>
          </div>

          <ul data-testid="merge-consent-trip-list" className="space-y-1.5">
            {pendingAnonymousTransfer.guestTrips.map((gt) => (
              <li
                key={gt.tripId}
                className="px-2.5 py-1.5 rounded border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-xs flex flex-wrap items-center justify-between gap-1.5"
              >
                <span className="font-semibold break-words [overflow-wrap:anywhere]">
                  {gt.tripName}
                </span>
                {gt.myNickname && (
                  <span className="text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
                    ({gt.myNickname})
                  </span>
                )}
              </li>
            ))}
          </ul>

          {pendingAnonymousTransfer.isTokenExpired && (
            <div
              role="alert"
              data-testid="merge-consent-expired-notice"
              className="p-2.5 rounded border border-l-4 border-[var(--rm-neg)] bg-[var(--rm-neg-bg)] text-[var(--rm-neg)] text-xs font-semibold flex items-start gap-2 break-words"
            >
              <InfoCircleIcon className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="min-w-0 flex-1">{uxs.mergeConsentExpiredNotice}</span>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="sm"
              busy={mergeDecisionAction === 'merge'}
              busyLabel={t.busyMergingLabel}
              disabled={
                pendingAnonymousTransfer.isTokenExpired ||
                mergeDecisionAction === 'discard' ||
                logOutBusy ||
                isWiping
              }
              data-testid="merge-consent-accept-btn"
              onClick={() => void handleCompleteMergeDecision('merge')}
            >
              {uxs.mergeConsentAcceptBtn(pendingAnonymousTransfer.guestTrips.length)}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              busy={mergeDecisionAction === 'discard'}
              busyLabel={t.busyDiscardingLabel}
              disabled={mergeDecisionAction === 'merge' || logOutBusy || isWiping}
              data-testid="merge-consent-discard-btn"
              onClick={() => void handleCompleteMergeDecision('discard')}
            >
              {uxs.mergeConsentDiscardBtn}
            </Button>
          </div>
        </div>
      )}

      {/* Signed-In Unverified Email Callout + Return-to-Trip-Gate CTA */}
      {supportsAccountLinking && !account.isAnonymous && (
        <div className="space-y-2.5">
          {!account.emailVerified && (
            <div
              role="region"
              aria-label={uxs.accountEmailUnverifiedBadge}
              data-testid="account-email-unverified-box"
              className="p-3 rounded border border-l-4 border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)] space-y-2.5"
            >
              <div className="text-xs sm:text-sm font-bold flex items-center gap-1.5 break-words">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="w-4 h-4 shrink-0"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </svg>
                <span>{uxs.accountEmailUnverifiedBadge}</span>
              </div>
              <p className="text-xs break-words">{uxs.requestGateVerifyDesc}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  busy={verificationAction === 'check'}
                  busyLabel={t.busyCheckingLabel}
                  disabled={verificationAction === 'resend'}
                  data-testid="account-check-verification-btn"
                  onClick={() => void handleCheckEmailVerification()}
                >
                  {uxs.checkEmailVerifiedBtn}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  busy={verificationAction === 'resend'}
                  busyLabel={t.busySendingLabel}
                  disabled={verificationAction === 'check'}
                  data-testid="account-resend-verification-btn"
                  onClick={() => void handleResendVerificationEmail()}
                >
                  {uxs.resendVerificationEmailBtn}
                </Button>
              </div>
            </div>
          )}

          {openedFromTripGate && onContinueToTripRequest && !pendingAnonymousTransfer && (
            <div>
              <Button
                variant="soft"
                size="sm"
                data-testid="account-continue-to-trip-request-btn"
                onClick={onContinueToTripRequest}
              >
                {uxs.continueToTripRequestBtn}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Optional Email + Password Auth */}
      {supportsAccountLinking && account.isAnonymous && !pendingAnonymousTransfer && (
        <CardSection>
          {!showEmailForm ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                data-testid="open-signin-form-btn"
                onClick={() => {
                  onSetAuthTab('signin');
                  onSetShowEmailForm(true);
                  setAccountMessage(null);
                  setAccountSuccessNotice(null);
                  setTimeout(() => {
                    document.getElementById('account-email-input')?.focus();
                  }, 0);
                }}
              >
                {uxs.authOpenSignInBtn}
              </Button>
              <Button
                variant="primary"
                size="sm"
                aria-expanded={showEmailForm}
                data-testid="toggle-email-link"
                onClick={() => {
                  onSetAuthTab('create');
                  onSetShowEmailForm(true);
                  setAccountMessage(null);
                  setAccountSuccessNotice(null);
                  setTimeout(() => {
                    document.getElementById('account-email-input')?.focus();
                  }, 0);
                }}
              >
                {uxs.authOpenCreateBtn}
              </Button>
            </div>
          ) : (
            <InlineAuthForm
              tab={authTab}
              onTabChange={onSetAuthTab}
              installBrandName={installBrandName}
              compatAccountIds
              hideWhenPendingTransfer={Boolean(pendingAnonymousTransfer)}
              resetTrigger={wipeResetCount}
              onLinkEmailAccount={onLinkEmailAccount}
              onSignInEmailAccount={onSignInEmailAccount}
              onSendPasswordReset={onSendPasswordReset}
              onCreateSuccess={handleAuthCreateSuccess}
              onSignInSuccess={handleAuthSignInSuccess}
              onInteractionStart={() => {
                setAccountMessage(null);
                setAccountSuccessNotice(null);
              }}
              onCancel={() => {
                onSetShowEmailForm(false);
                setAccountMessage(null);
              }}
            />
          )}
        </CardSection>
      )}

      {accountMessage && (
        <Callout variant="danger" data-testid="account-auth-error">
          {accountMessage}
        </Callout>
      )}
      {accountSuccessNotice && (
        <p
          role="status"
          data-testid="account-auth-notice"
          className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
        >
          <CheckIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="min-w-0">{accountSuccessNotice}</span>
        </p>
      )}
      </Card>
    </div>
  );
}
