import { useEffect, useRef, useState } from 'react';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { Button, Callout, Card, CheckIcon } from '../ui';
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
  checkHasUnsavedDraft?: () => boolean;
  onSyncNow: () => Promise<unknown>;
  onOpenConflictModal: () => void;
  onWipeDeviceAndSignOut: () => Promise<{
    fullyCleared: boolean;
    remainingDbNames?: string[];
  } | void>;
  onRemainingDbsChange?: (dbs: string[]) => void;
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
  checkHasUnsavedDraft,
  onSyncNow,
  onOpenConflictModal,
  onWipeDeviceAndSignOut,
  onRemainingDbsChange,
  onWipeAttempted,
  onWipeCompleted,
}: DeviceSafetyCardProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);

  const [confirmWipeOpen, setConfirmWipeOpen] = useState<boolean>(false);
  const [wipeBusy, setWipeBusy] = useState<boolean>(false);
  const [wipeHasDraft, setWipeHasDraft] = useState<boolean>(false);
  const [wipeNotice, setWipeNotice] = useState<string | null>(null);
  const [wipeError, setWipeError] = useState<string | null>(null);
  const [wipePartial, setWipePartial] = useState<boolean>(false);

  const wipeTriggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const wipeInFlightRef = useRef<boolean>(false);
  const prevConfirmWipeOpenRef = useRef<boolean>(false);
  const prevUidRef = useRef<string>(uid);

  const isSignedInAccount = supportsAccountLinking && !isAnonymous;
  const canRetryPartialWipe = !isSignedInAccount;

  useEffect(() => {
    const wasOpen = prevConfirmWipeOpenRef.current;
    prevConfirmWipeOpenRef.current = confirmWipeOpen;
    if (wasOpen && !confirmWipeOpen) {
      wipeTriggerBtnRef.current?.focus();
    }
  }, [confirmWipeOpen]);

  // Clear stale partial-wipe warnings & diagnostics whenever a new user signs in on Profile
  // so a leftover Retry button can never bypass WipeSessionConfirm and wipe User B in 1 tap.
  useEffect(() => {
    const prevUid = prevUidRef.current;
    prevUidRef.current = uid;
    if ((Boolean(uid) && uid !== prevUid) || isSignedInAccount) {
      setWipePartial(false);
      onRemainingDbsChange?.([]);
      setWipeError(null);
      setWipeNotice(null);
    }
  }, [uid, isSignedInAccount, onRemainingDbsChange]);

  async function handleConfirmWipeDevice() {
    if (wipeInFlightRef.current || wipeBusy || isUpdatingApp) return;
    if (confirmWipeOpen) {
      const dirtyNow = Boolean(checkHasUnsavedDraft?.());
      if (dirtyNow && !wipeHasDraft) {
        setWipeHasDraft(true);
        return;
      }
    }
    wipeInFlightRef.current = true;
    setWipeBusy(true);
    setWipeError(null);
    try {
      const wipeResult = await onWipeDeviceAndSignOut();
      setConfirmWipeOpen(false);
      onWipeAttempted();
      if (wipeResult && !wipeResult.fullyCleared) {
        setWipeNotice(null);
        setWipePartial(true);
        onRemainingDbsChange?.(
          Array.isArray(wipeResult.remainingDbNames) ? wipeResult.remainingDbNames : [],
        );
        return;
      }
      setWipePartial(false);
      onRemainingDbsChange?.([]);
      setWipeNotice(t.settingsWipeDoneNotice);
      onWipeCompleted();
    } catch (err: unknown) {
      setWipePartial(false);
      onRemainingDbsChange?.([]);
      setWipeError(formatLocalizedError(err, locale, t.settingsWipePartialWarning));
    } finally {
      wipeInFlightRef.current = false;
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

      <div className="space-y-2.5">
        {!confirmWipeOpen ? (
          <Button
            ref={wipeTriggerBtnRef}
            variant="danger"
            size="sm"
            disabled={isUpdatingApp || wipeBusy}
            data-testid="wipe-device-cache"
            onClick={() => {
              setWipeNotice(null);
              setWipeError(null);
              setWipePartial(false);
              onRemainingDbsChange?.([]);
              setWipeHasDraft(Boolean(checkHasUnsavedDraft?.()));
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
            hasUnsavedDraft={wipeHasDraft}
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
        {wipePartial && (
          <Callout variant="warning" data-testid="wipe-partial-warning">
            <div className="space-y-2">
              <p role="alert" className="break-words [overflow-wrap:anywhere]">
                {t.settingsWipePartialWarning}
              </p>
              {canRetryPartialWipe && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    busy={wipeBusy}
                    busyLabel={uxs.busyClearingLabel}
                    disabled={isUpdatingApp}
                    data-testid="wipe-partial-retry-btn"
                    onClick={() => void handleConfirmWipeDevice()}
                  >
                    {uxs.tripHydrationRetryBtn}
                  </Button>
                </div>
              )}
            </div>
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
