import { useEffect, useRef, useState } from 'react';
import { formatMinorUnits } from '../../domain/math';
import type { TripSummary } from '../../domain/types';
import { useI18n } from '../../i18n/I18nContext';
import { getOnboardingStrings } from '../../i18n/onboardingStrings';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import type { PendingAnonymousTransferState } from '../../sync/SyncContext';
import { Button, Callout, RefreshIcon, SnowflakeIcon } from '../ui';
import type { ActiveRoute } from './AppHeader';

/** Guard window preventing accidental double-click/Enter from immediately confirming draft loss. */
const DRAFT_CONFIRM_ARM_DELAY_MS = 400;

export interface AppStatusBannersProps {
  route: ActiveRoute;
  activeTrip: TripSummary | null;
  hasPendingInvite: boolean;
  isReadOnlyDemo: boolean;
  showAppUpdateBanner?: boolean;
  isUpdatingApp?: boolean;
  canReloadAppNow?: boolean;
  hasUnsavedExpenseDraft?: () => boolean;
  onApplyAppUpdate?: () => void;
  onDismissAppUpdate?: () => void;
  pendingSwDeepLink?: {
    destinationLabel: string;
    source?: 'sw-deeplink' | 'navigation';
  } | null;
  onStayPendingSwDeepLink?: () => void;
  onProceedPendingSwDeepLink?: () => void;
  showTopMissingPaymentBanner: boolean;
  showGuestWelcomeStrip: boolean;
  guestWelcomeName: string;
  owedToMeTotalMinor: number;
  pendingAnonymousTransfer: PendingAnonymousTransferState | null;
  /** Suppress duplicate global merge-consent banner while Invite Step 1b renders inline */
  suppressGlobalMergeBanner?: boolean;
  globalMergeAction?: 'merge' | 'discard' | null;
  globalMergeBusy?: boolean;
  globalMergeError: string | null;
  autoReturnBanner: string | null;
  /** True for 0-trip non-admins in cloud/approval-gate mode so Demo exit never baits with "+ Create your own trip" */
  isZeroTripNonAdminDemoExit?: boolean;
  onDemoCreateOwnTrip: () => void;
  onDemoExitToWelcome?: () => void;
  onDemoOpenPasteInvite?: () => void;
  onOpenMissingPaymentSetup: () => void;
  onDismissMissingPaymentBanner: () => void;
  onOpenProfileFromWelcome: () => void;
  onDismissGuestWelcome: () => void;
  onGlobalMergeDecision: (decision: 'merge' | 'discard') => Promise<unknown>;
  onDismissAutoReturnBanner: () => void;
  showChristmasSnowNotice?: boolean;
  onTurnOffSnow?: () => void;
  onKeepSnowOn?: () => void;
}

export function AppStatusBanners({
  route,
  activeTrip,
  hasPendingInvite,
  isReadOnlyDemo,
  showAppUpdateBanner = false,
  isUpdatingApp = false,
  canReloadAppNow = true,
  hasUnsavedExpenseDraft,
  onApplyAppUpdate,
  onDismissAppUpdate,
  pendingSwDeepLink = null,
  onStayPendingSwDeepLink,
  onProceedPendingSwDeepLink,
  showTopMissingPaymentBanner,
  showGuestWelcomeStrip,
  guestWelcomeName,
  owedToMeTotalMinor,
  pendingAnonymousTransfer,
  suppressGlobalMergeBanner = false,
  globalMergeAction = null,
  globalMergeBusy = false,
  globalMergeError,
  autoReturnBanner,
  isZeroTripNonAdminDemoExit = false,
  onDemoCreateOwnTrip,
  onDemoExitToWelcome,
  onDemoOpenPasteInvite,
  onOpenMissingPaymentSetup,
  onDismissMissingPaymentBanner,
  onOpenProfileFromWelcome,
  onDismissGuestWelcome,
  onGlobalMergeDecision,
  onDismissAutoReturnBanner,
  showChristmasSnowNotice = false,
  onTurnOffSnow,
  onKeepSnowOn,
}: AppStatusBannersProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);
  const obs = getOnboardingStrings(locale);
  const [confirmDraftUpdateOpen, setConfirmDraftUpdateOpen] = useState<boolean>(false);
  const applyBtnRef = useRef<HTMLButtonElement | null>(null);
  const cancelDraftBtnRef = useRef<HTMLButtonElement | null>(null);
  const swDeepLinkStayBtnRef = useRef<HTMLButtonElement | null>(null);
  const swDeepLinkBannerRef = useRef<HTMLDivElement | null>(null);
  const prevConfirmOpenRef = useRef<boolean>(false);
  const confirmCloseReasonRef = useRef<'cancel' | 'confirm' | null>(null);
  const confirmOpenedAtRef = useRef<number>(0);

  useEffect(() => {
    confirmCloseReasonRef.current = null;
    setConfirmDraftUpdateOpen(false);
  }, [showAppUpdateBanner, route]);

  useEffect(() => {
    if (pendingSwDeepLink) {
      swDeepLinkBannerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      swDeepLinkStayBtnRef.current?.focus();
    }
  }, [pendingSwDeepLink]);

  useEffect(() => {
    const wasOpen = prevConfirmOpenRef.current;
    prevConfirmOpenRef.current = confirmDraftUpdateOpen;
    if (!wasOpen && confirmDraftUpdateOpen) {
      cancelDraftBtnRef.current?.focus();
    } else if (wasOpen && !confirmDraftUpdateOpen) {
      const reason = confirmCloseReasonRef.current;
      confirmCloseReasonRef.current = null;
      if (reason === 'cancel') {
        applyBtnRef.current?.focus();
      }
    }
  }, [confirmDraftUpdateOpen]);

  function handleClickApplyUpdate() {
    if (!canReloadAppNow || isUpdatingApp || !onApplyAppUpdate) return;
    if (hasUnsavedExpenseDraft?.()) {
      confirmOpenedAtRef.current = Date.now();
      setConfirmDraftUpdateOpen(true);
      return;
    }
    onApplyAppUpdate();
  }

  function handleConfirmDraftUpdate() {
    if (!canReloadAppNow || isUpdatingApp || !onApplyAppUpdate) return;
    if (Date.now() - confirmOpenedAtRef.current < DRAFT_CONFIRM_ARM_DELAY_MS) {
      return;
    }
    confirmCloseReasonRef.current = 'confirm';
    setConfirmDraftUpdateOpen(false);
    onApplyAppUpdate();
  }

  function handleCancelDraftUpdate() {
    confirmCloseReasonRef.current = 'cancel';
    setConfirmDraftUpdateOpen(false);
  }

  return (
    <>
      {pendingSwDeepLink && onStayPendingSwDeepLink && onProceedPendingSwDeepLink && (
        <div ref={swDeepLinkBannerRef}>
          <Callout
            variant="warning"
            size="xs"
            role="alert"
            data-testid="sw-deeplink-draft-banner"
            className="mb-4"
            actions={
              <>
                <Button
                  ref={swDeepLinkStayBtnRef}
                  variant="secondary"
                  size="xs"
                  data-testid="sw-deeplink-stay-btn"
                  onClick={onStayPendingSwDeepLink}
                >
                  {uxs.swDeepLinkStayBtn}
                </Button>
                <Button
                  variant="dangerConfirm"
                  size="xs"
                  data-testid="sw-deeplink-proceed-btn"
                  onClick={onProceedPendingSwDeepLink}
                >
                  {uxs.swDeepLinkProceedBtn}
                </Button>
              </>
            }
          >
            <p className="break-words">
              {pendingSwDeepLink.source === 'navigation'
                ? uxs.unsavedNavDraftBannerPrompt(pendingSwDeepLink.destinationLabel)
                : uxs.swDeepLinkDraftBannerPrompt(pendingSwDeepLink.destinationLabel)}
            </p>
          </Callout>
        </div>
      )}

      {showAppUpdateBanner && onApplyAppUpdate && (
        <Callout
          variant={confirmDraftUpdateOpen ? 'warning' : 'neutral'}
          size="xs"
          role="region"
          aria-label={uxs.appUpdateReadyBanner}
          data-testid="app-update-banner"
          className="mb-4"
          icon={
            confirmDraftUpdateOpen ? undefined : (
              <RefreshIcon className="mt-0.5 h-4 w-4 shrink-0" />
            )
          }
          actions={
            confirmDraftUpdateOpen ? (
              <>
                <Button
                  key="app-update-confirm-draft"
                  variant="dangerConfirm"
                  size="xs"
                  busy={isUpdatingApp}
                  disabled={!canReloadAppNow}
                  data-testid="app-update-confirm-draft-btn"
                  onClick={handleConfirmDraftUpdate}
                >
                  {uxs.appUpdateDraftConfirmBtn}
                </Button>
                <Button
                  key="app-update-cancel-draft"
                  ref={cancelDraftBtnRef}
                  variant="secondary"
                  size="xs"
                  disabled={isUpdatingApp}
                  data-testid="app-update-cancel-draft-btn"
                  onClick={handleCancelDraftUpdate}
                >
                  {t.homeCancel}
                </Button>
              </>
            ) : (
              <>
                <Button
                  key="app-update-apply"
                  ref={applyBtnRef}
                  variant="primary"
                  size="xs"
                  busy={isUpdatingApp}
                  disabled={!canReloadAppNow}
                  data-testid="app-update-apply-btn"
                  onClick={handleClickApplyUpdate}
                >
                  {uxs.appUpdateActionBtn}
                </Button>
                {onDismissAppUpdate && (
                  <Button
                    key="app-update-dismiss"
                    variant="subtle"
                    size="xs"
                    disabled={isUpdatingApp}
                    data-testid="app-update-dismiss-btn"
                    onClick={() => {
                      confirmCloseReasonRef.current = null;
                      setConfirmDraftUpdateOpen(false);
                      onDismissAppUpdate();
                    }}
                  >
                    {uxs.appUpdateLaterBtn}
                  </Button>
                )}
              </>
            )
          }
        >
          <p
            role={confirmDraftUpdateOpen ? 'alert' : 'status'}
            aria-live={confirmDraftUpdateOpen ? 'assertive' : 'polite'}
            className="break-words"
          >
            {confirmDraftUpdateOpen ? uxs.appUpdateDraftConfirmPrompt : uxs.appUpdateReadyBanner}
          </p>
        </Callout>
      )}

      {isReadOnlyDemo && activeTrip && !hasPendingInvite && route !== 'account' && (
        <Callout
          variant="neutral"
          size="xs"
          role="region"
          aria-label={uxs.demoReadOnlyBannerTitle}
          data-testid="demo-readonly-banner"
          title={uxs.demoReadOnlyBannerTitle}
          className="mb-4"
          icon={
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0"
            >
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          }
          actions={
            isZeroTripNonAdminDemoExit ? (
              <>
                <Button
                  variant="primary"
                  size="xs"
                  data-testid="demo-exit-to-welcome-btn"
                  onClick={onDemoExitToWelcome ?? onDemoCreateOwnTrip}
                >
                  {obs.demoExitToWelcomeBtn}
                </Button>
                {onDemoOpenPasteInvite && (
                  <Button
                    variant="secondary"
                    size="xs"
                    data-testid="demo-open-paste-invite-btn"
                    onClick={onDemoOpenPasteInvite}
                  >
                    {obs.haveInviteLinkBtn}
                  </Button>
                )}
              </>
            ) : (
              <Button
                variant="primary"
                size="xs"
                data-testid="demo-create-own-trip-btn"
                onClick={onDemoCreateOwnTrip}
              >
                {uxs.demoCreateOwnTripBtn}
              </Button>
            )
          }
        >
          {uxs.demoReadOnlyBannerBody}
        </Callout>
      )}

      {showTopMissingPaymentBanner && activeTrip && (
        <Callout
          variant="primary"
          size="xs"
          role="region"
          aria-label={uxs.missingPaymentBannerTitle(
            formatMinorUnits(owedToMeTotalMinor, activeTrip.baseCurrency, locale),
          )}
          data-testid="trip-missing-payment-banner"
          title={uxs.missingPaymentBannerTitle(
            formatMinorUnits(owedToMeTotalMinor, activeTrip.baseCurrency, locale),
          )}
          className="mb-4"
          actions={
            <>
              <Button
                variant="primary"
                size="xs"
                data-testid="trip-missing-payment-cta"
                onClick={onOpenMissingPaymentSetup}
              >
                {uxs.missingPaymentBannerCta}
              </Button>
              <Button
                variant="secondary"
                size="xs"
                data-testid="trip-missing-payment-dismiss"
                onClick={onDismissMissingPaymentBanner}
              >
                {uxs.missingPaymentBannerDismissBtn}
              </Button>
            </>
          }
        >
          {uxs.missingPaymentBannerBody}
        </Callout>
      )}

      {showGuestWelcomeStrip && activeTrip && !showTopMissingPaymentBanner && (
        <Callout
          variant="neutral"
          data-testid="guest-welcome-strip"
          className="mb-4"
          actions={
            <>
              <Button
                variant="soft"
                size="sm"
                data-testid="guest-welcome-open-profile-btn"
                onClick={onOpenProfileFromWelcome}
              >
                {uxs.guestWelcomeStripOpenProfileBtn}
              </Button>
              <Button
                variant="subtle"
                size="sm"
                data-testid="guest-welcome-dismiss-btn"
                onClick={onDismissGuestWelcome}
              >
                {uxs.guestWelcomeStripLaterBtn}
              </Button>
            </>
          }
        >
          {uxs.guestWelcomeStripBody(guestWelcomeName)}
        </Callout>
      )}

      {pendingAnonymousTransfer && route !== 'account' && !suppressGlobalMergeBanner && (
        <Callout
          variant="warning"
          size="xs"
          role="region"
          aria-label={uxs.mergeConsentHeading(pendingAnonymousTransfer.guestTrips.length)}
          data-testid="global-merge-consent-banner"
          title={uxs.mergeConsentHeading(pendingAnonymousTransfer.guestTrips.length)}
          className="mb-4"
          actions={
            <>
              <Button
                variant="primary"
                size="xs"
                busy={globalMergeAction === 'merge' || (globalMergeAction === null && globalMergeBusy)}
                busyLabel={t.busyMergingLabel}
                disabled={
                  pendingAnonymousTransfer.isTokenExpired || globalMergeAction === 'discard'
                }
                data-testid="global-merge-consent-accept-btn"
                onClick={() => void onGlobalMergeDecision('merge')}
              >
                {uxs.mergeConsentAcceptBtn(pendingAnonymousTransfer.guestTrips.length)}
              </Button>
              <Button
                variant="secondary"
                size="xs"
                busy={globalMergeAction === 'discard'}
                busyLabel={t.busyDiscardingLabel}
                disabled={globalMergeAction === 'merge' || (globalMergeAction === null && globalMergeBusy)}
                data-testid="global-merge-consent-discard-btn"
                onClick={() => void onGlobalMergeDecision('discard')}
              >
                {uxs.mergeConsentDiscardBtn}
              </Button>
            </>
          }
        >
          <div className="space-y-2">
            <p className="break-words">{uxs.mergeConsentBody}</p>
            <ul className="flex flex-wrap gap-1.5 list-none p-0 m-0">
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

            {pendingAnonymousTransfer.isTokenExpired && !globalMergeError && (
              <Callout
                variant="danger"
                size="xs"
                data-testid="global-merge-consent-expired-notice"
              >
                {uxs.mergeConsentExpiredNotice}
              </Callout>
            )}

            {globalMergeError && (
              <Callout variant="danger" size="xs">
                {globalMergeError}
              </Callout>
            )}
          </div>
        </Callout>
      )}

      {autoReturnBanner && route !== 'account' && (
        <Callout
          variant="success"
          size="xs"
          live="polite"
          data-testid="auth-auto-return-banner"
          className="mb-4 font-semibold"
          actions={
            <Button variant="secondary" size="xs" onClick={onDismissAutoReturnBanner}>
              {uxs.stageCloseBtn}
            </Button>
          }
        >
          {autoReturnBanner}
        </Callout>
      )}

      {showChristmasSnowNotice && onTurnOffSnow && onKeepSnowOn && (
        <Callout
          variant="neutral"
          size="xs"
          role="region"
          aria-label={uxs.snowNoticeAriaLabel}
          data-testid="christmas-snow-notice"
          className="mb-4"
          icon={<SnowflakeIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--rm-muted)]" />}
          actions={
            <>
              <Button
                variant="secondary"
                size="xs"
                data-testid="snow-notice-turn-off-btn"
                onClick={onTurnOffSnow}
              >
                {uxs.snowNoticeTurnOffBtn}
              </Button>
              <Button
                variant="subtle"
                size="xs"
                data-testid="snow-notice-keep-on-btn"
                onClick={onKeepSnowOn}
              >
                {uxs.snowNoticeKeepOnBtn}
              </Button>
            </>
          }
        >
          <p className="break-words">{uxs.snowNoticeBody(uxs.appearanceHeading)}</p>
        </Callout>
      )}
    </>
  );
}
