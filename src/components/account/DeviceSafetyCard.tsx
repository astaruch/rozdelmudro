import { useEffect, useRef, useState } from 'react';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { APP_VERSION, formatAppVersionDisplay, readRunningBuildId } from '../../pwa/appVersion';
import {
  Button,
  Callout,
  Card,
  CheckIcon,
  CopyButton,
  InlineDisclosure,
} from '../ui';
import { WipeSessionConfirm } from './WipeSessionConfirm';

export interface DeviceSafetyCardProps {
  uid: string;
  isAnonymous: boolean;
  supportsAccountLinking: boolean;
  isOnline: boolean;
  isSyncing: boolean;
  isUpdatingApp?: boolean;
  totalQueuedCount: number;
  totalConflictsCount: number;
  onSyncNow: () => Promise<unknown>;
  onOpenConflictModal: () => void;
  onWipeDeviceAndSignOut: () => Promise<{ fullyCleared: boolean } | void>;
  onWipeAttempted: () => void;
  onWipeCompleted: () => void;
}

export function DeviceSafetyCard({
  uid,
  isAnonymous,
  supportsAccountLinking,
  isOnline,
  isSyncing,
  isUpdatingApp = false,
  totalQueuedCount,
  totalConflictsCount,
  onSyncNow,
  onOpenConflictModal,
  onWipeDeviceAndSignOut,
  onWipeAttempted,
  onWipeCompleted,
}: DeviceSafetyCardProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);

  const [confirmWipeOpen, setConfirmWipeOpen] = useState<boolean>(false);
  const [wipeBusy, setWipeBusy] = useState<boolean>(false);
  const [wipeNotice, setWipeNotice] = useState<string | null>(null);
  const [wipeError, setWipeError] = useState<string | null>(null);
  const [wipePartialWarning, setWipePartialWarning] = useState<string | null>(null);

  const wipeTriggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevConfirmWipeOpenRef = useRef<boolean>(false);

  useEffect(() => {
    const wasOpen = prevConfirmWipeOpenRef.current;
    prevConfirmWipeOpenRef.current = confirmWipeOpen;
    if (wasOpen && !confirmWipeOpen) {
      wipeTriggerBtnRef.current?.focus();
    }
  }, [confirmWipeOpen]);

  const isSignedInAccount = supportsAccountLinking && !isAnonymous;
  const versionDisplay = formatAppVersionDisplay(APP_VERSION, readRunningBuildId());

  async function handleConfirmWipeDevice() {
    if (wipeBusy || isUpdatingApp) return;
    setWipeBusy(true);
    setWipeError(null);
    try {
      const wipeResult = await onWipeDeviceAndSignOut();
      setConfirmWipeOpen(false);
      onWipeAttempted();
      if (wipeResult && !wipeResult.fullyCleared) {
        setWipeNotice(null);
        setWipePartialWarning(t.settingsWipePartialWarning);
        return;
      }
      setWipePartialWarning(null);
      setWipeNotice(t.settingsWipeDoneNotice);
      onWipeCompleted();
    } catch (err: unknown) {
      setWipeError(formatLocalizedError(err, locale, t.settingsWipePartialWarning));
    } finally {
      setWipeBusy(false);
    }
  }

  return (
    <Card
      id="account-sync-safety-card"
      data-testid="account-sync-safety-card"
      padding="md"
      className="space-y-3.5"
    >
      <div className="space-y-1">
        <h3 className="text-sm sm:text-base font-semibold">{uxs.accountSyncSafetyHeading}</h3>
        <p className="text-xs text-[var(--rm-muted)] break-words">{uxs.deviceSafetyIntroDesc}</p>
      </div>

      <InlineDisclosure
        summary={uxs.accountDiagnosticsSummary}
        testId="account-diagnostics-disclosure"
      >
        <div className="space-y-2.5 text-xs">
          <div data-testid="app-version-row" className="min-w-0 space-y-0.5">
            <span className="font-semibold text-[var(--rm-muted)]">
              {uxs.appVersionLabel}:
            </span>{' '}
            <code className="font-mono text-[var(--rm-text)] break-all">{versionDisplay}</code>
          </div>
          {supportsAccountLinking && uid && (
            <div data-testid="account-uid-row" className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <span className="font-semibold text-[var(--rm-muted)]">
                    {uxs.accountIdLabel}:
                  </span>{' '}
                  <code className="font-mono text-[var(--rm-text)] break-all">{uid}</code>
                </div>
                <CopyButton
                  text={uid}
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
        </div>
      </InlineDisclosure>

      <div className="space-y-2.5">
        {!confirmWipeOpen ? (
          <Button
            ref={wipeTriggerBtnRef}
            variant="danger"
            size="sm"
            disabled={isUpdatingApp}
            data-testid="wipe-device-cache"
            onClick={() => {
              setWipeNotice(null);
              setWipeError(null);
              setWipePartialWarning(null);
              setConfirmWipeOpen(true);
            }}
            className="text-left break-words [overflow-wrap:anywhere]"
          >
            {isSignedInAccount ? uxs.wipeSignedInBtn : uxs.wipeGuestBtn}
          </Button>
        ) : (
          <WipeSessionConfirm
            ariaLabel={uxs.accountSyncSafetyHeading}
            cleanPrompt={
              isSignedInAccount
                ? uxs.wipeConfirmSignedInCleanPrompt
                : uxs.wipeConfirmGuestCleanPrompt
            }
            dirtyConsequenceNote={
              isSignedInAccount
                ? uxs.wipeConfirmSignedInCleanPrompt
                : uxs.wipeConfirmGuestCleanPrompt
            }
            cleanConfirmLabel={uxs.wipeConfirmProceedCleanBtn}
            dirtyConfirmLabel={uxs.wipeConfirmForceDiscardBtn}
            isOnline={isOnline}
            isSyncing={isSyncing}
            wipeBusy={wipeBusy}
            isUpdatingApp={isUpdatingApp}
            totalQueuedCount={totalQueuedCount}
            totalConflictsCount={totalConflictsCount}
            onSyncNow={onSyncNow}
            onOpenConflictModal={onOpenConflictModal}
            onConfirm={handleConfirmWipeDevice}
            onCancel={() => setConfirmWipeOpen(false)}
          />
        )}

        {wipeError && (
          <Callout variant="danger" data-testid="wipe-error">
            {wipeError}
          </Callout>
        )}
        {wipePartialWarning && (
          <Callout variant="warning" role="alert" data-testid="wipe-partial-warning">
            {wipePartialWarning}
          </Callout>
        )}
        {wipeNotice && (
          <p
            role="status"
            className="text-xs font-semibold text-[var(--rm-pos)] flex items-center gap-1.5"
          >
            <CheckIcon className="w-3.5 h-3.5 shrink-0" />
            <span>{wipeNotice}</span>
          </p>
        )}
      </div>
    </Card>
  );
}
