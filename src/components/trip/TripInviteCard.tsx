import { useEffect, useRef, useState } from 'react';
import { ASYNC_BUSY_SHOW_DELAY_MS, useDelayedFlag } from '../../hooks/useDelayedFlag';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { loadLazyChunk } from '../../pwa/loadLazyChunk';
import {
  Button,
  Callout,
  Card,
  CopyButton,
  copyTextWithFallback,
  InlineConfirm,
  SpinnerIcon,
} from '../ui';

export interface TripInviteCardProps {
  tripId: string;
  tripName: string;
  inviteUrl: string | undefined;
  isAdmin: boolean;
  isOnline?: boolean;
  isReloadDisabled?: boolean;
  onRotateInviteSecret: (tripId: string) => Promise<unknown>;
  onReloadApp?: () => void;
  hasUnsavedDraft?: () => boolean;
}

const RELOAD_DRAFT_CONFIRM_ARM_DELAY_MS = 400;

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

export function TripInviteCard({
  tripId,
  tripName,
  inviteUrl,
  isAdmin,
  isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true,
  isReloadDisabled = false,
  onRotateInviteSecret,
  onReloadApp,
  hasUnsavedDraft,
}: TripInviteCardProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);

  const [showQr, setShowQr] = useState<boolean>(false);
  const [qrState, setQrState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrAttempt, setQrAttempt] = useState<number>(0);
  const [qrFailedCount, setQrFailedCount] = useState<number>(0);
  const [confirmReloadDraftOpen, setConfirmReloadDraftOpen] = useState<boolean>(false);
  const reloadBtnRef = useRef<HTMLButtonElement | null>(null);
  const cancelReloadDraftBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevConfirmReloadOpenRef = useRef<boolean>(false);
  const confirmReloadCloseReasonRef = useRef<'cancel' | 'confirm' | null>(null);
  const confirmReloadOpenedAtRef = useRef<number>(0);
  const isOnlineRef = useRef<boolean>(isOnline);
  isOnlineRef.current = isOnline;
  const wasOfflineQrErrorRef = useRef<boolean>(false);
  const [rotatingInviteLink, setRotatingInviteLink] = useState<boolean>(false);
  const rotateInFlightRef = useRef<boolean>(false);
  const [rotateLinkNotice, setRotateLinkNotice] = useState<string | null>(null);
  const [rotateLinkError, setRotateLinkError] = useState<string | null>(null);
  const showQrSpinner = useDelayedFlag(showQr && qrState === 'loading', ASYNC_BUSY_SHOW_DELAY_MS);

  useEffect(() => {
    setRotateLinkNotice(null);
    setRotateLinkError(null);
    setShowQr(false);
    setQrState('idle');
    setQrDataUrl(null);
    setQrAttempt(0);
    setQrFailedCount(0);
    confirmReloadCloseReasonRef.current = null;
    setConfirmReloadDraftOpen(false);
    wasOfflineQrErrorRef.current = false;
  }, [tripId]);

  useEffect(() => {
    if (!showQr || qrState !== 'error' || !isOnline) {
      confirmReloadCloseReasonRef.current = null;
      setConfirmReloadDraftOpen(false);
    }
  }, [isOnline, qrState, showQr]);

  useEffect(() => {
    const wasOpen = prevConfirmReloadOpenRef.current;
    prevConfirmReloadOpenRef.current = confirmReloadDraftOpen;
    if (!wasOpen && confirmReloadDraftOpen) {
      cancelReloadDraftBtnRef.current?.focus();
    } else if (wasOpen && !confirmReloadDraftOpen) {
      const reason = confirmReloadCloseReasonRef.current;
      confirmReloadCloseReasonRef.current = null;
      if (reason === 'cancel') {
        reloadBtnRef.current?.focus();
      }
    }
  }, [confirmReloadDraftOpen]);

  function handleClickReloadApp() {
    if (isReloadDisabled || !onReloadApp) return;
    if (hasUnsavedDraft?.()) {
      confirmReloadOpenedAtRef.current = Date.now();
      setConfirmReloadDraftOpen(true);
      return;
    }
    onReloadApp();
  }

  function handleConfirmReloadDraft() {
    if (isReloadDisabled || !onReloadApp) return;
    if (Date.now() - confirmReloadOpenedAtRef.current < RELOAD_DRAFT_CONFIRM_ARM_DELAY_MS) {
      return;
    }
    confirmReloadCloseReasonRef.current = 'confirm';
    setConfirmReloadDraftOpen(false);
    onReloadApp();
  }

  function handleCancelReloadDraft() {
    confirmReloadCloseReasonRef.current = 'cancel';
    setConfirmReloadDraftOpen(false);
  }

  useEffect(() => {
    let cancelled = false;
    if (!showQr || !inviteUrl) {
      setQrState('idle');
      setQrDataUrl(null);
      wasOfflineQrErrorRef.current = false;
      return;
    }
    const urlToEncode = inviteUrl;
    wasOfflineQrErrorRef.current = false;
    setQrDataUrl(null);
    setQrState('loading');

    void (async () => {
      try {
        const mod = await loadLazyChunk(
          () => import('../../domain/payments/encoders'),
          (m) => Boolean(m && typeof m.renderQrSvgDataUrl === 'function'),
        );
        const url = await mod.renderQrSvgDataUrl(urlToEncode);
        if (!cancelled) {
          setQrDataUrl(url);
          setQrState('ready');
          setQrFailedCount(0);
          wasOfflineQrErrorRef.current = false;
        }
      } catch {
        if (!cancelled) {
          setQrDataUrl(null);
          setQrState('error');
          if (!isOnlineRef.current) {
            wasOfflineQrErrorRef.current = true;
          } else {
            setQrFailedCount((prev) => prev + 1);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [inviteUrl, showQr, qrAttempt]);

  useEffect(() => {
    if (!isOnline && showQr && qrState === 'error') {
      wasOfflineQrErrorRef.current = true;
      return;
    }
    if (isOnline && showQr && qrState === 'error' && wasOfflineQrErrorRef.current) {
      wasOfflineQrErrorRef.current = false;
      setQrAttempt((prev) => prev + 1);
    }
  }, [isOnline, qrState, showQr]);

  async function handleShareInvite(): Promise<'copied' | 'failed' | 'cancelled'> {
    if (!inviteUrl) return 'failed';
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: tripName,
          url: inviteUrl,
        });
        return 'cancelled';
      } catch (err: unknown) {
        if (isAbortError(err)) {
          return 'cancelled';
        }
        // Non-cancel failure; fall back to clipboard copy below
      }
    }
    const copied = await copyTextWithFallback(inviteUrl);
    if (copied) {
      setRotateLinkNotice(null);
      return 'copied';
    }
    return 'failed';
  }

  async function handleRotateLink(rethrowOnError = false) {
    if (rotateInFlightRef.current || rotatingInviteLink) return;
    const wasInitialGeneration = !inviteUrl;
    rotateInFlightRef.current = true;
    setRotatingInviteLink(true);
    setRotateLinkError(null);
    try {
      await onRotateInviteSecret(tripId);
      setRotateLinkNotice(
        wasInitialGeneration ? uxs.initialInviteLinkReadyNotice : uxs.inviteLinkRotatedNotice,
      );
    } catch (err: unknown) {
      setRotateLinkError(formatLocalizedError(err, locale, t.expensesErrorFallback));
      if (rethrowOnError) {
        throw err;
      }
    } finally {
      rotateInFlightRef.current = false;
      setRotatingInviteLink(false);
    }
  }

  const inviteActionButtons = inviteUrl ? (
    <>
      <CopyButton
        variant="primary"
        size="sm"
        testId="copy-invite-link"
        text={inviteUrl}
        label={t.settingsCopyLinkBtn}
        copiedLabel={t.settingsCopiedNotice}
        failedLabel={uxs.copyFailedLabel}
      />

      <CopyButton
        variant="subtle"
        size="sm"
        testId="share-invite-link"
        label={uxs.shareInviteBtn}
        copiedLabel={t.settingsCopiedNotice}
        failedLabel={uxs.copyFailedLabel}
        onCopy={handleShareInvite}
      />

      <Button
        variant="subtle"
        size="sm"
        aria-expanded={showQr}
        data-testid="toggle-invite-qr"
        onClick={() => setShowQr((v) => !v)}
      >
        {showQr ? t.settingsHideQrBtn : t.settingsShowQrBtn}
      </Button>
    </>
  ) : null;

  return (
    <Card data-testid="trip-invite-card" className="space-y-3.5">
      <div>
        <h3 className="text-sm sm:text-base font-semibold">{uxs.inviteCardHeading}</h3>
        <p className="text-xs text-[var(--rm-muted)] mt-0.5 break-words">{uxs.inviteCardDesc}</p>
      </div>

      {inviteUrl && (
        <>
          <div>
            <label htmlFor="settings-invite-url" className="block text-sm font-medium mb-1">
              {t.settingsInviteUrlLabel}
            </label>
            <input
              id="settings-invite-url"
              data-testid="settings-invite-url"
              type="text"
              readOnly
              value={inviteUrl}
              className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)] text-base"
            />
          </div>

          {isAdmin ? (
            <InlineConfirm
              triggerLabel={t.settingsRotateLinkBtn}
              triggerVariant="secondary"
              triggerTestId="rotate-invite-link"
              confirmMessage={uxs.confirmRotateLinkPrompt}
              confirmLabel={uxs.confirmRotateLinkBtn}
              confirmTestId="confirm-rotate-invite-link"
              cancelLabel={t.homeCancel}
              cancelTestId="cancel-rotate-invite-link"
              tone="warning"
              busy={rotatingInviteLink}
              errorMessage={rotateLinkError}
              onConfirm={() => handleRotateLink(true)}
              extraTriggerSlot={inviteActionButtons}
            />
          ) : (
            <div className="flex flex-wrap gap-2">{inviteActionButtons}</div>
          )}

          {rotateLinkNotice && (
            <Callout
              variant="success"
              size="xs"
              live="polite"
              data-testid="rotate-invite-notice"
            >
              {rotateLinkNotice}
            </Callout>
          )}

          <div
            role="status"
            aria-live="polite"
            data-testid={showQr && qrState === 'loading' ? 'invite-qr-loading' : undefined}
            className={
              showQr && qrState === 'loading'
                ? 'p-3 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] text-xs text-[var(--rm-muted)] flex items-center justify-center gap-2'
                : 'sr-only'
            }
          >
            {showQr && qrState === 'loading' ? (
              <>
                {showQrSpinner ? (
                  <SpinnerIcon className="w-4 h-4 shrink-0 text-[var(--rm-primary-text)]" />
                ) : null}
                <span>{uxs.qrLoadingLabel}</span>
              </>
            ) : null}
          </div>

          {showQr && qrState === 'ready' && qrDataUrl && (
            <div className="pt-1 flex justify-center">
              <img
                src={qrDataUrl}
                alt={t.settingsQrAlt}
                data-testid="invite-qr-img"
                className="w-44 h-44 rounded bg-white p-2 border border-[var(--rm-border)]"
              />
            </div>
          )}

          {showQr && qrState === 'error' && !isOnline && (
            <Callout
              variant="warning"
              size="xs"
              role="status"
              data-testid="invite-qr-offline"
            >
              {uxs.qrOfflineHint}
            </Callout>
          )}

          {showQr && qrState === 'error' && isOnline && (
            <Callout
              variant={confirmReloadDraftOpen ? 'warning' : 'danger'}
              size="xs"
              role="region"
              aria-label={
                confirmReloadDraftOpen ? uxs.reloadAppDraftConfirmPrompt : uxs.qrLoadFailedError
              }
              data-testid="invite-qr-error"
              actions={
                confirmReloadDraftOpen ? (
                  <>
                    <Button
                      key="invite-qr-reload-confirm-draft"
                      variant="dangerConfirm"
                      size="xs"
                      disabled={isReloadDisabled}
                      data-testid="invite-qr-reload-confirm-draft-btn"
                      onClick={handleConfirmReloadDraft}
                    >
                      {uxs.reloadAppDraftConfirmBtn}
                    </Button>
                    <Button
                      key="invite-qr-reload-cancel-draft"
                      ref={cancelReloadDraftBtnRef}
                      variant="secondary"
                      size="xs"
                      data-testid="invite-qr-reload-cancel-draft-btn"
                      onClick={handleCancelReloadDraft}
                    >
                      {t.homeCancel}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      key="invite-qr-retry"
                      variant={qrFailedCount >= 2 && onReloadApp ? 'secondary' : 'primary'}
                      size="xs"
                      data-testid="invite-qr-retry-btn"
                      onClick={() => setQrAttempt((n) => n + 1)}
                    >
                      {uxs.retryActionBtn}
                    </Button>
                    {onReloadApp && (
                      <Button
                        key="invite-qr-reload"
                        ref={reloadBtnRef}
                        variant={qrFailedCount >= 2 ? 'primary' : 'secondary'}
                        size="xs"
                        disabled={isReloadDisabled}
                        data-testid="invite-qr-reload-btn"
                        onClick={handleClickReloadApp}
                      >
                        {uxs.reloadAppBtn}
                      </Button>
                    )}
                  </>
                )
              }
            >
              <p role="alert" aria-live="assertive" className="break-words">
                {confirmReloadDraftOpen ? uxs.reloadAppDraftConfirmPrompt : uxs.qrLoadFailedError}
              </p>
            </Callout>
          )}
        </>
      )}

      {!inviteUrl && isAdmin && (
        <div className="space-y-2.5 pt-0.5">
          <p className="text-xs text-[var(--rm-muted)] break-words">
            {uxs.generateInitialInviteDesc}
          </p>
          <Button
            variant="primary"
            busy={rotatingInviteLink}
            busyLabel={uxs.generatingInitialInviteBtn}
            data-testid="generate-initial-invite-link"
            onClick={() => void handleRotateLink(false)}
          >
            {uxs.generateInitialInviteBtn}
          </Button>
          {rotateLinkError && (
            <Callout variant="danger" size="xs" data-testid="rotate-invite-error">
              {rotateLinkError}
            </Callout>
          )}
        </div>
      )}

      {!inviteUrl && !isAdmin && (
        <p className="text-xs text-[var(--rm-muted)] break-words">{uxs.inviteAskAdminHint}</p>
      )}
    </Card>
  );
}
