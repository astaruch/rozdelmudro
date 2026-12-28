import { useEffect, useRef, useState, type RefObject } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { getPwaPushStrings } from '../i18n/pwaPushStrings';
import { getUxLayerStrings } from '../i18n/uxLayerStrings';
import { APP_VERSION, formatAppVersionDisplay, readRunningBuildId } from '../pwa/appVersion';
import { useSync } from '../sync/SyncContext';
import { AppearanceCard } from './account/AppearanceCard';
import { DeviceSafetyCard } from './account/DeviceSafetyCard';
import { GlobalPaymentCard } from './account/GlobalPaymentCard';
import { ProfileIdentityCard } from './account/ProfileIdentityCard';
import { PushAndInstallCard } from './account/PushAndInstallCard';
import { usePlatformAdminVisibility } from './admin/usePlatformAdminVisibility';
import { resolveInstallBrandName, usePwaInstallState } from './PwaInstallBanner';
import { PwaInstallGuideModal } from './PwaInstallGuideModal';
import { Button, Card, CopyButton, InlineDisclosure } from './ui';

export type AccountAuthOrigin =
  | 'profile-pill'
  | 'empty-home-cta'
  | 'invite-join'
  | 'new-trip-gate';

export type AccountInitialSection = 'admin-queue' | 'push' | 'payments' | null;

export interface AccountSettingsViewProps {
  /** Non-empty when opened while an active trip is loaded (standalone wrapper fallback) */
  returnTripName?: string | null;
  /** True when opened from InviteJoinView (standalone wrapper fallback) */
  hasPendingInvite?: boolean;
  /** Automatically expands and focuses the email-linking form when navigated from New Trip Stage 1/2a */
  autoOpenEmailLink?: boolean;
  /** True when Account was opened from the New Trip gate so a nearby Continue CTA can return to Home */
  openedFromTripGate?: boolean;
  /** Goal-driven origin used to scope auto-return after successful sign-in / verification */
  authOrigin?: AccountAuthOrigin;
  /** Pre-selected auth tab when opened from a Sign-In or Create-Account CTA */
  initialAuthTab?: 'signin' | 'create' | null;
  /** Optional card section to scroll/focus on mount (e.g. from NotificationInboxModal) */
  initialSection?: AccountInitialSection;
  onAutoOpenHandled?: () => void;
  onInitialSectionHandled?: () => void;
  onGoalAuthCompleted?: (origin: AccountAuthOrigin) => void;
  onContinueToTripRequest?: () => void;
  onBack?: () => void;
  onWiped?: () => void;
  checkHasUnsavedDraft?: () => boolean;
  isUpdatingApp?: boolean;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}

export function AccountSettingsView({
  returnTripName = null,
  hasPendingInvite = false,
  autoOpenEmailLink = false,
  openedFromTripGate = false,
  authOrigin = 'profile-pill',
  initialAuthTab = null,
  initialSection = null,
  onAutoOpenHandled,
  onInitialSectionHandled,
  onGoalAuthCompleted,
  onContinueToTripRequest,
  onBack,
  onWiped,
  checkHasUnsavedDraft,
  isUpdatingApp = false,
  headingRef,
}: AccountSettingsViewProps) {
  const { locale, t } = useI18n();
  const {
    standalone: pwaStandalone,
    installing: pwaInstalling,
    guideModalOpen: pwaGuideModalOpen,
    guideInitialPlatform: pwaGuideInitialPlatform,
    hasModalHost: pwaHasModalHost,
    canInstallPrompt: pwaCanInstallPrompt,
    iosEligible: pwaIosEligible,
    inAppWebview: pwaInAppWebview,
    triggerInstallPrompt: triggerPwaInstall,
    openInstallGuide: openPwaGuide,
    closeInstallGuide: closePwaGuide,
  } = usePwaInstallState();
  const installBrandName = resolveInstallBrandName(t.appName);
  const pws = getPwaPushStrings(locale);
  const uxs = getUxLayerStrings(locale);
  const {
    isOnline,
    isSyncing,
    syncNow,
    account,
    sessionMode,
    trips,
    activeWorkspace,
    totalQueuedCount,
    totalConflicts,
    setConflictModalOpen,
    sendEmailVerificationLink,
    refreshAccountVerification,
    updateGlobalDisplayName,
    savedPaymentTemplate,
    saveSavedPaymentTemplate,
    applySavedPaymentsToActiveTrips,
    syncGlobalPaymentsToActiveTrips,
    notificationPrefs,
    pushEnabled,
    saveNotificationPreferences,
    enablePushNotifications,
    disablePushNotifications,
    linkEmailAccount,
    signInEmailAccount,
    pendingAnonymousTransfer,
    completeAnonymousTransfer,
    sendPasswordReset,
    isWiping,
    lastTeardown,
    wipeDeviceAndSignOut,
    wipeEventCount,
  } = useSync();

  const [pushDetailsOpen, setPushDetailsOpen] = useState<boolean>(initialSection === 'push');
  const [autoExpandPayments, setAutoExpandPayments] = useState<boolean>(
    initialSection === 'payments',
  );
  const [showEmailForm, setShowEmailForm] = useState<boolean>(
    Boolean(autoOpenEmailLink || initialAuthTab),
  );
  const [authTab, setAuthTab] = useState<'signin' | 'create'>(
    initialAuthTab ?? (openedFromTripGate ? 'create' : 'signin'),
  );
  const [wipeResetCount, setWipeResetCount] = useState<number>(0);
  const [wipeRemainingDbs, setWipeRemainingDbs] = useState<string[]>([]);
  const initialWipeEventCountRef = useRef<number>(wipeEventCount);
  const effectiveWipeResetCount =
    wipeResetCount + Math.max(0, wipeEventCount - initialWipeEventCountRef.current);

  const profileHeroCardRef = useRef<HTMLDivElement | null>(null);
  const paymentsCardRef = useRef<HTMLDivElement | null>(null);
  const pushSettingsCardRef = useRef<HTMLDivElement | null>(null);

  const { supportsAccountLinking } = usePlatformAdminVisibility();
  const isSignedInAccount = supportsAccountLinking && !account.isAnonymous;
  const versionDisplay = formatAppVersionDisplay(APP_VERSION, readRunningBuildId());
  const diagnosticRemainingDbs =
    wipeRemainingDbs.length > 0 ? wipeRemainingDbs : (lastTeardown?.remainingDbNames ?? []);

  function maybeTriggerGoalAutoReturn(isEmailVerified: boolean | undefined) {
    if (!onGoalAuthCompleted || authOrigin === 'profile-pill') {
      return;
    }
    if (authOrigin === 'new-trip-gate' && !isEmailVerified) {
      return;
    }
    onGoalAuthCompleted(authOrigin);
  }

  useEffect(() => {
    if (initialAuthTab) {
      setAuthTab(initialAuthTab);
      setShowEmailForm(true);
    }
  }, [initialAuthTab]);

  useEffect(() => {
    if (!autoOpenEmailLink) return;
    if (initialAuthTab) {
      setAuthTab(initialAuthTab);
    } else if (openedFromTripGate) {
      setAuthTab('create');
    }
    setShowEmailForm(true);
    const timer = setTimeout(() => {
      profileHeroCardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      document.getElementById('account-email-input')?.focus();
      onAutoOpenHandled?.();
    }, 0);
    return () => clearTimeout(timer);
  }, [autoOpenEmailLink, initialAuthTab, onAutoOpenHandled, openedFromTripGate]);

  useEffect(() => {
    if (!initialSection) return;
    if (initialSection === 'push') {
      setPushDetailsOpen(true);
    } else if (initialSection === 'payments') {
      setAutoExpandPayments(true);
    }
    const timer = setTimeout(() => {
      if (initialSection === 'push') {
        pushSettingsCardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        pushSettingsCardRef.current?.focus();
      } else if (initialSection === 'payments') {
        paymentsCardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        const ibanEl = document.getElementById('global-payment-iban-input');
        if (ibanEl) {
          ibanEl.focus();
        } else {
          paymentsCardRef.current?.focus();
        }
      }
      onInitialSectionHandled?.();
    }, 0);
    return () => clearTimeout(timer);
  }, [initialSection, onInitialSectionHandled]);

  function handleOpenCreateAccountFromPayments() {
    setAuthTab('create');
    setShowEmailForm(true);
    setTimeout(() => {
      profileHeroCardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      document.getElementById('account-email-input')?.focus();
    }, 0);
  }

  return (
    <section data-testid="account-settings-view" className="w-full space-y-5">
      {/* Page Heading (+ standalone wrapper back button when rendered outside AppShell) */}
      <div className="space-y-3 border-b border-[var(--rm-border)] pb-3">
        {onBack && (
          <div>
            <Button
              variant="soft"
              size="sm"
              data-testid="account-back-btn"
              onClick={onBack}
              className="max-w-full text-left break-words [overflow-wrap:anywhere]"
            >
              {hasPendingInvite
                ? uxs.backToInviteBtn
                : returnTripName
                  ? uxs.backToTripBtn(returnTripName)
                  : uxs.backToTripsHomeBtn}
            </Button>
          </div>
        )}
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-lg sm:text-xl font-bold focus:outline-none"
          >
            {uxs.accountPageTitle}
          </h2>
          <p className="text-xs sm:text-sm text-[var(--rm-muted)] mt-0.5">{uxs.accountPageDesc}</p>
        </div>
      </div>

      {/* 2-Column Desktop Grid (>= 1024px) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <div className="space-y-5 min-w-0">
          <ProfileIdentityCard
            cardRef={profileHeroCardRef}
            account={account}
            sessionMode={sessionMode}
            hasJoinedTrips={trips.length > 0}
            supportsAccountLinking={supportsAccountLinking}
            installBrandName={installBrandName}
            openedFromTripGate={openedFromTripGate}
            pendingAnonymousTransfer={pendingAnonymousTransfer}
            showEmailForm={showEmailForm}
            authTab={authTab}
            wipeResetCount={effectiveWipeResetCount}
            onSetShowEmailForm={setShowEmailForm}
            onSetAuthTab={setAuthTab}
            onUpdateGlobalDisplayName={updateGlobalDisplayName}
            onLinkEmailAccount={linkEmailAccount}
            onSignInEmailAccount={signInEmailAccount}
            onCompleteAnonymousTransfer={completeAnonymousTransfer}
            onSendEmailVerificationLink={sendEmailVerificationLink}
            onRefreshAccountVerification={refreshAccountVerification}
            onSendPasswordReset={sendPasswordReset}
            onMaybeTriggerGoalAutoReturn={maybeTriggerGoalAutoReturn}
            onContinueToTripRequest={onContinueToTripRequest}
            isNewTripGateOrigin={authOrigin === 'new-trip-gate'}
            isOnline={isOnline}
            isSyncing={isSyncing}
            isUpdatingApp={isUpdatingApp}
            isWiping={isWiping}
            pushEnabled={pushEnabled}
            totalQueuedCount={totalQueuedCount}
            totalConflictsCount={totalConflicts.length}
            checkHasUnsavedDraft={checkHasUnsavedDraft}
            onSyncNow={syncNow}
            onOpenConflictModal={() => setConflictModalOpen(true)}
            onLogOut={() =>
              wipeDeviceAndSignOut({
                mode: 'logout',
                preserveActiveInvite: hasPendingInvite,
              })
            }
            onLogOutAttempted={() => {
              setWipeResetCount((n) => n + 1);
            }}
            onLogOutCompleted={() => {
              onWiped?.();
            }}
          />

          <GlobalPaymentCard
            cardRef={paymentsCardRef}
            autoExpandEmpty={autoExpandPayments}
            savedPaymentTemplate={savedPaymentTemplate}
            activeWorkspace={activeWorkspace}
            currentUid={account.uid}
            isAnonymous={account.isAnonymous}
            sessionMode={sessionMode}
            supportsAccountLinking={supportsAccountLinking}
            wipeResetCount={effectiveWipeResetCount}
            onSaveSavedPaymentTemplate={saveSavedPaymentTemplate}
            onSyncGlobalPaymentsToActiveTrips={syncGlobalPaymentsToActiveTrips}
            onApplySavedPaymentsToActiveTrips={applySavedPaymentsToActiveTrips}
            onOpenCreateAccount={handleOpenCreateAccountFromPayments}
          />
        </div>

        <div className="space-y-5 min-w-0">
          <PushAndInstallCard
            cardRef={pushSettingsCardRef}
            sessionMode={sessionMode}
            trips={trips}
            currentUid={account.uid}
            isAnonymous={account.isAnonymous}
            supportsAccountLinking={supportsAccountLinking}
            pushEnabled={pushEnabled}
            notificationPrefs={notificationPrefs}
            activeTripName={activeWorkspace?.trip.name}
            installBrandName={installBrandName}
            pwaStandalone={pwaStandalone}
            pwaInstalling={pwaInstalling}
            pwaCanInstallPrompt={pwaCanInstallPrompt}
            pwaIosEligible={pwaIosEligible}
            detailsOpen={pushDetailsOpen}
            wipeResetCount={effectiveWipeResetCount}
            onSetDetailsOpen={setPushDetailsOpen}
            onEnablePush={enablePushNotifications}
            onDisablePush={disablePushNotifications}
            onSaveNotificationPreferences={saveNotificationPreferences}
            onTriggerPwaInstall={triggerPwaInstall}
            onOpenPwaGuide={openPwaGuide}
            onOpenCreateAccount={handleOpenCreateAccountFromPayments}
          />

          <AppearanceCard />

          {!isSignedInAccount && (
            <DeviceSafetyCard
              uid={account.uid}
              isAnonymous={account.isAnonymous}
              supportsAccountLinking={supportsAccountLinking}
              isOnline={isOnline}
              isSyncing={isSyncing}
              isUpdatingApp={isUpdatingApp}
              totalQueuedCount={totalQueuedCount}
              totalConflictsCount={totalConflicts.length}
              checkHasUnsavedDraft={checkHasUnsavedDraft}
              onSyncNow={syncNow}
              onOpenConflictModal={() => setConflictModalOpen(true)}
              onWipeDeviceAndSignOut={wipeDeviceAndSignOut}
              onRemainingDbsChange={setWipeRemainingDbs}
              onWipeAttempted={() => {
                setWipeResetCount((n) => n + 1);
              }}
              onWipeCompleted={() => {
                onWiped?.();
              }}
            />
          )}

          {/* Subtle Credits, Technical Diagnostics, Offline/Fair-Use Summary & Privacy Footer */}
          <Card as="div" padding="md" className="space-y-3 text-xs text-[var(--rm-muted)]">
            <footer aria-label={t.aboutHeading} className="space-y-3">
              <h3 className="text-sm font-semibold text-[var(--rm-text)]">{t.aboutHeading}</h3>

              <InlineDisclosure
                summary={uxs.accountDiagnosticsSummary}
                testId="account-diagnostics-disclosure"
              >
                <div className="space-y-2.5 text-xs">
                  <div data-testid="app-version-row" className="min-w-0 space-y-0.5">
                    <span className="font-semibold text-[var(--rm-muted)]">
                      {uxs.appVersionLabel}:
                    </span>{' '}
                    <code className="font-mono text-[var(--rm-text)] break-all">
                      {versionDisplay}
                    </code>
                  </div>
                  {supportsAccountLinking && account.uid && (
                    <div data-testid="account-uid-row" className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <span className="font-semibold text-[var(--rm-muted)]">
                            {uxs.accountIdLabel}:
                          </span>{' '}
                          <code className="font-mono text-[var(--rm-text)] break-all">
                            {account.uid}
                          </code>
                        </div>
                        <CopyButton
                          text={account.uid}
                          label={uxs.copyAccountIdBtn}
                          copiedLabel={uxs.accountIdCopiedNotice}
                          failedLabel={uxs.copyFailedLabel}
                          variant="subtle"
                          size="sm"
                          testId="copy-account-uid-btn"
                          className="shrink-0"
                        />
                      </div>
                    </div>
                  )}
                  {diagnosticRemainingDbs.length > 0 && (
                    <div data-testid="wipe-remaining-dbs-row" className="min-w-0 space-y-0.5">
                      <span className="font-semibold text-[var(--rm-muted)]">
                        {uxs.wipeBlockedDbsLabel}:
                      </span>{' '}
                      <code className="font-mono text-[var(--rm-text)] break-all">
                        {diagnosticRemainingDbs.join(', ')}
                      </code>
                    </div>
                  )}
                </div>
              </InlineDisclosure>

              <InlineDisclosure
                summary={pws.fairUseSummaryHeading}
                testId="account-fair-use-disclosure"
              >
                <ul className="space-y-2 list-disc list-inside text-xs text-[var(--rm-text)] break-words">
                  <li>{pws.fairUseBulletOffline}</li>
                  <li>{pws.fairUseBulletInviteGate}</li>
                  <li>{pws.fairUseBulletCaps}</li>
                  <li>{pws.fairUseBulletPrivacy}</li>
                </ul>
              </InlineDisclosure>

              <div className="space-y-1">
                <p>{t.aboutV2CreditPrefix}</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <a
                    href="https://github.com/m-krajcovic/RozdelMudro"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center min-h-[44px] min-w-[44px] py-2 font-medium text-[var(--rm-primary-text)] underline underline-offset-4 cursor-pointer"
                  >
                    {t.aboutV2LinkLabel}
                  </a>
                  <a
                    href="https://github.com/astaruch/rozdelmudro"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center min-h-[44px] min-w-[44px] py-2 font-medium text-[var(--rm-primary-text)] underline underline-offset-4 cursor-pointer"
                  >
                    {t.aboutV3SourceLabel}
                  </a>
                </div>
              </div>

              <div className="pt-2 border-t border-[var(--rm-border)] space-y-1">
                <p>{t.aboutRecaptchaPrefix}</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <a
                    href="https://policies.google.com/privacy"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center min-h-[44px] min-w-[44px] py-2 font-medium text-[var(--rm-primary-text)] underline underline-offset-4 cursor-pointer"
                  >
                    {t.aboutRecaptchaPrivacyLabel}
                  </a>
                  <a
                    href="https://policies.google.com/terms"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center min-h-[44px] min-w-[44px] py-2 font-medium text-[var(--rm-primary-text)] underline underline-offset-4 cursor-pointer"
                  >
                    {t.aboutRecaptchaTermsLabel}
                  </a>
                </div>
              </div>
            </footer>
          </Card>
        </div>
      </div>

      {pwaGuideModalOpen && !pwaHasModalHost && (
        <PwaInstallGuideModal
          open={pwaGuideModalOpen}
          initialPlatform={pwaGuideInitialPlatform}
          brandName={installBrandName}
          inAppWebview={pwaInAppWebview}
          canInstallPrompt={pwaCanInstallPrompt}
          installing={pwaInstalling}
          onTriggerInstallPrompt={triggerPwaInstall}
          onClose={closePwaGuide}
        />
      )}
    </section>
  );
}
