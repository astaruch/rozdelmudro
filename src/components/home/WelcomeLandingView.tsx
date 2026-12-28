import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { getDemoTripName } from '../../domain/demoTrip';
import { useFeatureFlags } from '../../flags';
import { ASYNC_BUSY_SHOW_DELAY_MS, useDelayedFlag } from '../../hooks/useDelayedFlag';
import { useI18n } from '../../i18n/I18nContext';
import { getOnboardingStrings } from '../../i18n/onboardingStrings';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import type {
  AdminCheckStatus,
  DeniedDeepLinkState,
  LastTeardownState,
  PendingAnonymousTransferState,
} from '../../sync/SyncContext';
import type { SyncAccountStatus } from '../../sync/types';
import { AccountCompareDialog } from '../AccountCompareDialog';
import { InlineAuthForm, type InlineAuthSignInOutcome } from '../auth/InlineAuthForm';
import {
  isStandaloneDisplayMode,
  usePwaInstallState,
} from '../PwaInstallBanner';
import { SyncDiagnosticsDisclosure } from '../shared/SyncDiagnosticsDisclosure';
import {
  AlertTriangleIcon,
  Badge,
  Button,
  Callout,
  Card,
  CheckIcon,
  InlineDisclosure,
  RefreshIcon,
  SelectableRow,
  SpinnerIcon,
} from '../ui';
import { PasteInvitePanel } from './PasteInvitePanel';

export interface PasteInviteBindingProps {
  pasteInviteOpen: boolean;
  pasteInviteValue: string;
  pasteInviteError: string | null;
  isOpeningPastedInvite: boolean;
  pasteInviteInputRef: RefObject<HTMLInputElement | null>;
  pasteInviteToggleRef: RefObject<HTMLButtonElement | null>;
  onTogglePasteInvite: () => void;
  onChangePasteInviteValue: (value: string) => void;
  onSubmitPasteInvite: (e: FormEvent) => Promise<unknown>;
  onPasteInviteFromClipboard: () => Promise<unknown>;
  onClearPasteInvite: () => void;
  onCancelPasteInvite: () => void;
}

export function DemoTripEntryCard({ onOpenDemoTrip }: { onOpenDemoTrip: () => void }) {
  const { locale } = useI18n();
  const obs = getOnboardingStrings(locale);
  const uxs = getUxLayerStrings(locale);

  return (
    <div data-testid="demo-trip-home-section" className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--rm-muted)]">
        {obs.demoCardEyebrow}
      </p>
      <SelectableRow
        testId="open-demo-trip-card"
        title={getDemoTripName(locale)}
        badges={
          <>
            <Badge variant="primary">EUR</Badge>
            <Badge variant="neutral">{uxs.demoHomeBadge}</Badge>
          </>
        }
        subtitle={obs.demoCardSub}
        trailing={
          <span className="text-xs sm:text-sm font-semibold text-[var(--rm-primary-text)]">
            {obs.demoCardCta}
          </span>
        }
        showChevron
        onClick={onOpenDemoTrip}
      />
    </div>
  );
}

export function RecaptchaNotice() {
  const { t } = useI18n();

  return (
    <div
      data-testid="onboarding-recaptcha-notice"
      className="px-1 text-xs text-[var(--rm-muted)] space-y-1"
    >
      <p className="break-words">{t.aboutRecaptchaPrefix}</p>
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
  );
}

export function DeniedDeepLinkCallout({
  deniedDeepLink,
  isSignedIn,
  onDismiss,
}: {
  deniedDeepLink: DeniedDeepLinkState | null;
  isSignedIn: boolean;
  onDismiss: () => void;
}) {
  const { locale } = useI18n();
  const obs = getOnboardingStrings(locale);
  const uxs = getUxLayerStrings(locale);

  if (!deniedDeepLink) {
    return null;
  }

  return (
    <Callout
      variant="neutral"
      size="sm"
      live="polite"
      data-testid="denied-deep-link-callout"
      title={obs.deniedLinkTitle}
      actions={
        <Button
          variant="secondary"
          size="xs"
          data-testid="dismiss-denied-deep-link-btn"
          onClick={onDismiss}
        >
          {uxs.stageCloseBtn}
        </Button>
      }
    >
      {isSignedIn ? obs.deniedLinkBodySignedIn : obs.deniedLinkBodyGuest}
    </Callout>
  );
}

export function BootingView({ brandTitle }: { brandTitle: string }) {
  const { locale } = useI18n();
  const obs = getOnboardingStrings(locale);

  return (
    <section data-testid="app-booting-view" className="max-w-2xl mx-auto">
      <Card padding="lg">
        <div role="status" aria-live="polite" className="space-y-2">
          <h2 className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words">
            {obs.bootingTitle(brandTitle)}
          </h2>
          <p className="text-sm text-[var(--rm-muted)] flex items-center gap-2">
            <SpinnerIcon className="w-4 h-4 shrink-0" />
            <span>{obs.bootingBody}</span>
          </p>
        </div>
      </Card>
    </section>
  );
}

export interface WelcomeLandingViewProps extends PasteInviteBindingProps {
  brandTitle: string;
  authRevokedNoSession: boolean;
  authTransition: boolean;
  isWiping?: boolean;
  isUpdatingApp?: boolean;
  wipeEventCount: number;
  lastTeardown?: LastTeardownState | null;
  pendingAnonymousTransfer: PendingAnonymousTransferState | null;
  deniedDeepLink: DeniedDeepLinkState | null;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onDismissDeniedDeepLink: () => void;
  onClearLastTeardown?: () => void;
  onRetryTeardown?: () => Promise<unknown>;
  onLinkEmailAccount: (
    email: string,
    password: string,
    options?: { strictCreateOnly?: boolean },
  ) => Promise<SyncAccountStatus>;
  onSignInEmailAccount: (email: string, password: string) => Promise<InlineAuthSignInOutcome>;
  onSendPasswordReset: (email: string) => Promise<unknown>;
  onAuthCompleted: () => void;
  onContinueAsGuest: () => void;
  onOpenDemoTrip: () => void;
}

export function WelcomeLandingView({
  brandTitle,
  authRevokedNoSession,
  authTransition,
  isWiping = false,
  isUpdatingApp = false,
  wipeEventCount,
  lastTeardown = null,
  pendingAnonymousTransfer,
  deniedDeepLink,
  headingRef,
  pasteInviteOpen,
  pasteInviteValue,
  pasteInviteError,
  isOpeningPastedInvite,
  pasteInviteInputRef,
  pasteInviteToggleRef,
  onTogglePasteInvite,
  onChangePasteInviteValue,
  onSubmitPasteInvite,
  onPasteInviteFromClipboard,
  onClearPasteInvite,
  onCancelPasteInvite,
  onDismissDeniedDeepLink,
  onClearLastTeardown,
  onRetryTeardown,
  onLinkEmailAccount,
  onSignInEmailAccount,
  onSendPasswordReset,
  onAuthCompleted,
  onContinueAsGuest,
  onOpenDemoTrip,
}: WelcomeLandingViewProps) {
  const { locale } = useI18n();
  const obs = getOnboardingStrings(locale);
  const uxs = getUxLayerStrings(locale);
  const { flags: featureFlags, isColdFlagsPending } = useFeatureFlags();
  const guestModeEnabled = featureFlags.guestMode;
  const showDelayedColdFlagsSpinner = useDelayedFlag(
    isColdFlagsPending,
    ASYNC_BUSY_SHOW_DELAY_MS,
  );
  const pwaInstall = usePwaInstallState();
  const isStandaloneMode = pwaInstall.standalone || isStandaloneDisplayMode();

  const [compareOpen, setCompareOpen] = useState<boolean>(false);
  const [retryBusy, setRetryBusy] = useState<boolean>(false);
  const retryInFlightRef = useRef<boolean>(false);
  const loggedOutNoticeId = useId();
  const [noticeDismissed, setNoticeDismissed] = useState<boolean>(false);
  const [standalonePasteBelowLatched, setStandalonePasteBelowLatched] = useState<boolean>(
    () => Boolean(lastTeardown && lastTeardown.mode === 'logout'),
  );

  useEffect(() => {
    setNoticeDismissed(false);
    if (lastTeardown?.mode === 'logout') {
      setStandalonePasteBelowLatched(true);
    } else if (lastTeardown?.mode === 'device-reset') {
      setStandalonePasteBelowLatched(false);
    }
  }, [lastTeardown?.mode, wipeEventCount]);

  const isPostLogoutLanding = Boolean(lastTeardown && lastTeardown.mode === 'logout');
  const showPostLogoutSuccess = Boolean(
    isPostLogoutLanding && lastTeardown?.fullyCleared && !lastTeardown?.error && !noticeDismissed,
  );
  const showPostLogoutPartial = Boolean(
    isPostLogoutLanding && (!lastTeardown?.fullyCleared || lastTeardown?.error),
  );
  const prevShowPostLogoutPartialRef = useRef<boolean>(showPostLogoutPartial);
  useEffect(() => {
    if (prevShowPostLogoutPartialRef.current && !showPostLogoutPartial && showPostLogoutSuccess) {
      headingRef?.current?.focus();
    }
    prevShowPostLogoutPartialRef.current = showPostLogoutPartial;
  }, [headingRef, showPostLogoutPartial, showPostLogoutSuccess]);
  const isAuthDbStillBlocked = Boolean(
    lastTeardown?.error || lastTeardown?.remainingDbNames.includes('firebaseLocalStorageDb'),
  );
  const keepStandalonePasteBelow = isPostLogoutLanding || standalonePasteBelowLatched;
  const showStandalonePasteAbove = isStandaloneMode && !keepStandalonePasteBelow;
  const showStandalonePasteBelow = isStandaloneMode && keepStandalonePasteBelow;
  const formDisabled = authTransition || isWiping || retryBusy;

  async function handleRetryTeardown() {
    if (!onRetryTeardown || retryInFlightRef.current || retryBusy || isUpdatingApp || isWiping) {
      return;
    }
    retryInFlightRef.current = true;
    setRetryBusy(true);
    try {
      await onRetryTeardown();
    } catch {
      // Failure state is tracked in SyncContext.lastTeardown
    } finally {
      retryInFlightRef.current = false;
      setRetryBusy(false);
    }
  }

  if (isColdFlagsPending) {
    return (
      <section data-testid="welcome-landing-view" className="max-w-2xl mx-auto">
        <Card padding="lg">
          <div role="status" aria-live="polite" className="space-y-2">
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="text-base sm:text-lg font-bold text-[var(--rm-text)] break-words focus:outline-none"
            >
              {obs.bootingTitle(brandTitle)}
            </h2>
            <p className="text-sm text-[var(--rm-muted)] flex items-center gap-2 min-h-[20px]">
              {showDelayedColdFlagsSpinner ? (
                <>
                  <SpinnerIcon className="w-4 h-4 shrink-0" />
                  <span>{obs.bootingBody}</span>
                </>
              ) : null}
            </p>
          </div>
        </Card>
      </section>
    );
  }

  return (
    <section data-testid="welcome-landing-view" className="max-w-2xl mx-auto space-y-5">
      <DeniedDeepLinkCallout
        deniedDeepLink={deniedDeepLink}
        isSignedIn={false}
        onDismiss={onDismissDeniedDeepLink}
      />

      {authRevokedNoSession && (
        <Callout variant="warning" size="xs" live="polite" data-testid="auth-revoked-notice">
          {obs.authRevokedNotice}
        </Callout>
      )}

      {showStandalonePasteAbove && (
        <Card padding="lg" data-testid="standalone-paste-invite-card">
          <PasteInvitePanel
            alwaysOpen
            embedded
            headingAs="h2"
            headingRef={headingRef}
            title={obs.standalonePasteTitle}
            inputRef={pasteInviteInputRef}
            value={pasteInviteValue}
            error={pasteInviteError}
            isOpening={isOpeningPastedInvite}
            onChange={onChangePasteInviteValue}
            onSubmit={onSubmitPasteInvite}
            onPasteFromClipboard={onPasteInviteFromClipboard}
            onClear={onClearPasteInvite}
          />
        </Card>
      )}

      {showPostLogoutPartial && (
        <Callout variant="warning" size="xs" data-testid="landing-partial-teardown-warning">
          <div className="space-y-2.5">
            <p role="alert" className="break-words [overflow-wrap:anywhere]">
              {isAuthDbStillBlocked ? obs.logoutNotFinishedNotice : obs.logoutPartialNotice}
            </p>
            {lastTeardown && lastTeardown.remainingDbNames.length > 0 && (
              <InlineDisclosure
                summary={uxs.accountDiagnosticsSummary}
                testId="landing-partial-teardown-diagnostics"
              >
                <div className="text-xs min-w-0 space-y-0.5">
                  <span className="font-semibold text-[var(--rm-muted)]">
                    {uxs.wipeBlockedDbsLabel}:
                  </span>{' '}
                  <code className="font-mono text-[var(--rm-text)] break-all">
                    {lastTeardown.remainingDbNames.join(', ')}
                  </code>
                </div>
              </InlineDisclosure>
            )}
            {onRetryTeardown && (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  busy={retryBusy}
                  busyLabel={uxs.busyClearingLabel}
                  disabled={isUpdatingApp || (isWiping && !retryBusy)}
                  data-testid="landing-partial-teardown-retry-btn"
                  onClick={() => void handleRetryTeardown()}
                >
                  {uxs.tripHydrationRetryBtn}
                </Button>
              </div>
            )}
          </div>
        </Callout>
      )}

      <Card padding="lg" className="space-y-4">
        <div>
          <div role="status" aria-live="polite">
            {showPostLogoutSuccess && (
              <div
                id={loggedOutNoticeId}
                data-testid="landing-logged-out-notice"
                className="mb-4 px-3 py-2 rounded border border-[var(--rm-pos)] bg-[var(--rm-subtle)] text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5 break-words"
              >
                <CheckIcon className="w-3.5 h-3.5 shrink-0" />
                <span>{obs.loggedOutNotice}</span>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <h2
              ref={showStandalonePasteAbove ? undefined : headingRef}
              tabIndex={-1}
              aria-describedby={showPostLogoutSuccess ? loggedOutNoticeId : undefined}
              className="text-lg sm:text-xl font-bold text-[var(--rm-text)] break-words focus:outline-none"
            >
              {obs.landingTagline}
            </h2>
            <p className="text-sm text-[var(--rm-muted)] break-words">
              {guestModeEnabled ? obs.landingSubtitle : obs.landingSubtitleAccountOnly}
            </p>
          </div>
        </div>

        <InlineAuthForm
          defaultTab="signin"
          tabOrder="signin-first"
          fullWidthSubmit
          installBrandName={brandTitle}
          signInDescription={null}
          createDescription={null}
          hideWhenPendingTransfer={Boolean(pendingAnonymousTransfer)}
          resetTrigger={wipeEventCount}
          disabled={formDisabled}
          onLinkEmailAccount={onLinkEmailAccount}
          onSignInEmailAccount={onSignInEmailAccount}
          onSendPasswordReset={onSendPasswordReset}
          onCreateSuccess={onAuthCompleted}
          onSignInSuccess={onAuthCompleted}
          onInteractionStart={() => {
            if (showPostLogoutSuccess) {
              setNoticeDismissed(true);
            }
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
              <Button
                variant="secondary"
                fullWidth
                disabled={formDisabled}
                data-testid="continue-as-guest-btn"
                onClick={() => {
                  onClearLastTeardown?.();
                  onContinueAsGuest();
                }}
              >
                {obs.continueAsGuestBtn}
              </Button>

              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <p className="text-xs text-[var(--rm-muted)] break-words">{obs.inviteGuestHelper}</p>
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  data-testid="welcome-compare-options-btn"
                  onClick={() => setCompareOpen(true)}
                  className="shrink-0"
                >
                  {obs.compareOptionsBtn}
                </Button>
              </div>
              <AccountCompareDialog
                open={compareOpen}
                onClose={() => setCompareOpen(false)}
              />
            </div>
          </>
        )}

        <div className="pt-3 border-t border-[var(--rm-border)] space-y-2.5">
          {!isStandaloneMode &&
            (pasteInviteOpen ? (
              <PasteInvitePanel
                embedded
                inputRef={pasteInviteInputRef}
                value={pasteInviteValue}
                error={pasteInviteError}
                isOpening={isOpeningPastedInvite}
                onChange={onChangePasteInviteValue}
                onSubmit={onSubmitPasteInvite}
                onPasteFromClipboard={onPasteInviteFromClipboard}
                onCancel={onCancelPasteInvite}
              />
            ) : (
              <Button
                ref={pasteInviteToggleRef}
                variant="subtle"
                size="sm"
                aria-expanded={false}
                data-testid="toggle-paste-invite"
                onClick={onTogglePasteInvite}
              >
                {obs.haveInviteLinkBtn}
              </Button>
            ))}
          <p className="text-xs text-[var(--rm-muted)] break-words" data-testid="landing-invite-only-note">
            {obs.landingInviteOnlyNote}
          </p>
        </div>
      </Card>

      {showStandalonePasteBelow && (
        <Card padding="lg" data-testid="standalone-paste-invite-card">
          <PasteInvitePanel
            alwaysOpen
            embedded
            headingAs="h2"
            title={obs.standalonePasteTitle}
            inputRef={pasteInviteInputRef}
            value={pasteInviteValue}
            error={pasteInviteError}
            isOpening={isOpeningPastedInvite}
            onChange={onChangePasteInviteValue}
            onSubmit={onSubmitPasteInvite}
            onPasteFromClipboard={onPasteInviteFromClipboard}
            onClear={onClearPasteInvite}
          />
        </Card>
      )}

      <DemoTripEntryCard
        onOpenDemoTrip={() => {
          onClearLastTeardown?.();
          onOpenDemoTrip();
        }}
      />
      <RecaptchaNotice />
    </section>
  );
}

export interface GuestHomeViewProps extends PasteInviteBindingProps {
  deniedDeepLink: DeniedDeepLinkState | null;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onDismissDeniedDeepLink: () => void;
  onBackToLanding: () => void;
  onOpenDemoTrip: () => void;
}

export function GuestHomeView({
  deniedDeepLink,
  headingRef,
  pasteInviteOpen,
  pasteInviteValue,
  pasteInviteError,
  isOpeningPastedInvite,
  pasteInviteInputRef,
  pasteInviteToggleRef,
  onTogglePasteInvite,
  onChangePasteInviteValue,
  onSubmitPasteInvite,
  onPasteInviteFromClipboard,
  onCancelPasteInvite,
  onDismissDeniedDeepLink,
  onBackToLanding,
  onOpenDemoTrip,
}: GuestHomeViewProps) {
  const { locale } = useI18n();
  const obs = getOnboardingStrings(locale);

  return (
    <section data-testid="guest-home-view" className="max-w-2xl mx-auto space-y-5">
      <DeniedDeepLinkCallout
        deniedDeepLink={deniedDeepLink}
        isSignedIn={false}
        onDismiss={onDismissDeniedDeepLink}
      />

      <Card padding="lg" className="space-y-4">
        <div className="space-y-1.5">
          <div>
            <Badge variant="neutral" data-testid="guest-mode-badge">
              {obs.guestModeBadge}
            </Badge>
          </div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-lg sm:text-xl font-bold text-[var(--rm-text)] break-words focus:outline-none"
          >
            {obs.guestHomeTitle}
          </h2>
          <p className="text-sm text-[var(--rm-muted)] break-words">{obs.guestHomeSub}</p>
        </div>

        {pasteInviteOpen ? (
          <PasteInvitePanel
            embedded
            inputRef={pasteInviteInputRef}
            value={pasteInviteValue}
            error={pasteInviteError}
            isOpening={isOpeningPastedInvite}
            onChange={onChangePasteInviteValue}
            onSubmit={onSubmitPasteInvite}
            onPasteFromClipboard={onPasteInviteFromClipboard}
            onCancel={onCancelPasteInvite}
          />
        ) : (
          <div>
            <Button
              ref={pasteInviteToggleRef}
              variant="primary"
              size="sm"
              aria-expanded={false}
              data-testid="toggle-paste-invite"
              onClick={onTogglePasteInvite}
            >
              {obs.haveInviteLinkBtn}
            </Button>
          </div>
        )}

        <div className="pt-3 border-t border-[var(--rm-border)] space-y-2">
          <p className="text-xs text-[var(--rm-muted)] break-words">{obs.landingInviteOnlyNote}</p>
          <Button
            variant="subtle"
            size="sm"
            data-testid="guest-home-back-to-login-btn"
            onClick={onBackToLanding}
          >
            {obs.guestHomeBackToLoginBtn}
          </Button>
        </div>
      </Card>

      <DemoTripEntryCard onOpenDemoTrip={onOpenDemoTrip} />
    </section>
  );
}

export interface SignedEmptyViewProps extends PasteInviteBindingProps {
  account: SyncAccountStatus;
  adminCheckStatus: AdminCheckStatus;
  deniedDeepLink: DeniedDeepLinkState | null;
  stageVerifyAction: 'check' | 'resend' | null;
  stageVerifyNotice: string | null;
  stageVerifyError: string | null;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onDismissDeniedDeepLink: () => void;
  onCheckVerified: () => Promise<unknown>;
  onResendVerification: () => Promise<unknown>;
  onRetryAdminCheck: () => Promise<unknown>;
  onOpenDemoTrip: () => void;
}

export function SignedEmptyView({
  account,
  adminCheckStatus,
  deniedDeepLink,
  stageVerifyAction,
  stageVerifyNotice,
  stageVerifyError,
  headingRef,
  pasteInviteValue,
  pasteInviteError,
  isOpeningPastedInvite,
  pasteInviteInputRef,
  onChangePasteInviteValue,
  onSubmitPasteInvite,
  onPasteInviteFromClipboard,
  onClearPasteInvite,
  onDismissDeniedDeepLink,
  onCheckVerified,
  onResendVerification,
  onRetryAdminCheck,
  onOpenDemoTrip,
}: SignedEmptyViewProps) {
  const { locale, t } = useI18n();
  const obs = getOnboardingStrings(locale);
  const uxs = getUxLayerStrings(locale);
  const [retryingAdmin, setRetryingAdmin] = useState<boolean>(false);
  const retryAdminInFlightRef = useRef<boolean>(false);

  const isEmailUnverified =
    !account.isAnonymous && account.linkedProvider === 'email' && !account.emailVerified;

  async function handleRetryAdminCheck() {
    if (retryAdminInFlightRef.current || retryingAdmin) return;
    retryAdminInFlightRef.current = true;
    setRetryingAdmin(true);
    try {
      await onRetryAdminCheck();
    } finally {
      retryAdminInFlightRef.current = false;
      setRetryingAdmin(false);
    }
  }

  return (
    <section data-testid="signed-empty-view" className="max-w-2xl mx-auto space-y-5">
      <DeniedDeepLinkCallout
        deniedDeepLink={deniedDeepLink}
        isSignedIn={true}
        onDismiss={onDismissDeniedDeepLink}
      />

      <Card padding="lg" className="space-y-4">
        <div className="space-y-1.5">
          {account.email && (
            <div>
              <Badge variant="neutral" data-testid="signed-empty-account-badge">
                {obs.accountLabel(account.email)}
              </Badge>
            </div>
          )}
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-lg sm:text-xl font-bold text-[var(--rm-text)] break-words focus:outline-none"
          >
            {obs.signedEmptyTitle}
          </h2>
          <p className="text-sm text-[var(--rm-muted)] break-words">{obs.signedEmptySub}</p>
        </div>

        {isEmailUnverified && (
          <Callout
            variant="warning"
            size="xs"
            data-testid="w2-unverified-email-callout"
            title={uxs.accountEmailUnverifiedBadge}
            actions={
              <>
                <Button
                  variant="soft"
                  size="xs"
                  busy={stageVerifyAction === 'check'}
                  busyLabel={t.busyCheckingLabel}
                  disabled={stageVerifyAction === 'resend'}
                  data-testid="w2-check-verified-btn"
                  onClick={() => void onCheckVerified()}
                >
                  {obs.w2CheckVerifiedBtn}
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  busy={stageVerifyAction === 'resend'}
                  busyLabel={t.busySendingLabel}
                  disabled={stageVerifyAction === 'check'}
                  data-testid="w2-resend-verify-btn"
                  onClick={() => void onResendVerification()}
                >
                  {obs.w2ResendVerifyBtn}
                </Button>
              </>
            }
          >
            <div className="space-y-2">
              <p>{obs.w2UnverifiedBody}</p>
              {stageVerifyNotice && (
                <p
                  role="status"
                  aria-live="polite"
                  data-testid="w2-verify-notice"
                  className="flex items-start gap-1.5 font-semibold text-[var(--rm-pos)]"
                >
                  <CheckIcon className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="min-w-0 flex-1 break-words">{stageVerifyNotice}</span>
                </p>
              )}
              {stageVerifyError && (
                <p
                  role="alert"
                  data-testid="w2-verify-error"
                  className="flex items-start gap-1.5 font-semibold text-[var(--rm-neg)]"
                >
                  <AlertTriangleIcon className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="min-w-0 flex-1 break-words">{stageVerifyError}</span>
                </p>
              )}
            </div>
          </Callout>
        )}

        {adminCheckStatus === 'failed' && (
          <div
            data-testid="w2-admin-check-failed"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] px-3 py-2 text-xs text-[var(--rm-muted)]"
          >
            <span className="min-w-0 flex-1 break-words">{obs.w2AdminCheckFailedNote}</span>
            <Button
              variant="subtle"
              size="xs"
              busy={retryingAdmin}
              busyLabel={uxs.tripHydrationRetryingBtn}
              data-testid="w2-retry-admin-check-btn"
              onClick={() => void handleRetryAdminCheck()}
            >
              {uxs.tripHydrationRetryBtn}
            </Button>
          </div>
        )}

        <PasteInvitePanel
          alwaysOpen
          embedded
          hideHeader
          inputRef={pasteInviteInputRef}
          value={pasteInviteValue}
          error={pasteInviteError}
          isOpening={isOpeningPastedInvite}
          onChange={onChangePasteInviteValue}
          onSubmit={onSubmitPasteInvite}
          onPasteFromClipboard={onPasteInviteFromClipboard}
          onClear={onClearPasteInvite}
        />

        <p className="pt-2 border-t border-[var(--rm-border)] text-xs text-[var(--rm-muted)] break-words">
          {obs.signedEmptyNote}
        </p>
      </Card>

      <DemoTripEntryCard onOpenDemoTrip={onOpenDemoTrip} />
    </section>
  );
}

export interface DegradedHomeViewProps extends PasteInviteBindingProps {
  headingRef: RefObject<HTMLHeadingElement | null>;
  onRetryBoot: () => Promise<void>;
  onOpenDemoTrip: () => void;
}

export function DegradedHomeView({
  headingRef,
  pasteInviteOpen,
  pasteInviteValue,
  pasteInviteError,
  isOpeningPastedInvite,
  pasteInviteInputRef,
  pasteInviteToggleRef,
  onTogglePasteInvite,
  onChangePasteInviteValue,
  onSubmitPasteInvite,
  onPasteInviteFromClipboard,
  onCancelPasteInvite,
  onRetryBoot,
  onOpenDemoTrip,
}: DegradedHomeViewProps) {
  const { locale } = useI18n();
  const obs = getOnboardingStrings(locale);
  const uxs = getUxLayerStrings(locale);
  const [retrying, setRetrying] = useState<boolean>(false);
  const retryInFlightRef = useRef<boolean>(false);

  async function handleRetry() {
    if (retryInFlightRef.current || retrying) return;
    retryInFlightRef.current = true;
    setRetrying(true);
    try {
      await onRetryBoot();
    } finally {
      retryInFlightRef.current = false;
      setRetrying(false);
    }
  }

  return (
    <section data-testid="degraded-home-view" className="max-w-2xl mx-auto space-y-5">
      <Card padding="lg" className="space-y-4">
        <Callout
          variant="warning"
          size="sm"
          data-testid="degraded-home-callout"
          title={
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="text-base font-bold text-[var(--rm-warn-fg)] break-words focus:outline-none"
            >
              {obs.degradedTitle}
            </h2>
          }
          actions={
            <Button
              variant="primary"
              size="sm"
              busy={retrying}
              busyLabel={uxs.tripHydrationRetryingBtn}
              data-testid="degraded-retry-boot-btn"
              onClick={() => void handleRetry()}
            >
              <RefreshIcon className="w-4 h-4 shrink-0" />
              <span>{uxs.tripHydrationRetryBtn}</span>
            </Button>
          }
        >
          {obs.degradedBody}
        </Callout>

        <div className="pt-2 border-t border-[var(--rm-border)]">
          {pasteInviteOpen ? (
            <PasteInvitePanel
              embedded
              inputRef={pasteInviteInputRef}
              value={pasteInviteValue}
              error={pasteInviteError}
              isOpening={isOpeningPastedInvite}
              onChange={onChangePasteInviteValue}
              onSubmit={onSubmitPasteInvite}
              onPasteFromClipboard={onPasteInviteFromClipboard}
              onCancel={onCancelPasteInvite}
            />
          ) : (
            <Button
              ref={pasteInviteToggleRef}
              variant="secondary"
              size="sm"
              aria-expanded={false}
              data-testid="toggle-paste-invite"
              onClick={onTogglePasteInvite}
            >
              {obs.haveInviteLinkBtn}
            </Button>
          )}
        </div>
        <SyncDiagnosticsDisclosure
          detailsTestId="degraded-home-diagnostic-details"
          stagesTestId="degraded-home-stage-diagnostics"
          copyBtnTestId="copy-degraded-diagnostics-btn"
        />
      </Card>

      <DemoTripEntryCard onOpenDemoTrip={onOpenDemoTrip} />
    </section>
  );
}
