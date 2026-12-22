import { useEffect, useRef } from 'react';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { AlertTriangleIcon, Button } from '../ui';

export interface WipeSessionConfirmProps {
  /** Accessible label for the confirmation region */
  ariaLabel: string;
  /** Primary prompt shown when there are no queued offline edits or conflicts */
  cleanPrompt: string;
  /** Optional supporting explanation shown beneath the clean prompt */
  cleanBody?: string;
  /** Consequence note shown beneath the dirty-outbox prompt */
  dirtyConsequenceNote: string;
  /** Confirm CTA label when local state is clean */
  cleanConfirmLabel: string;
  /** Confirm CTA label when unsynced edits or conflicts exist (defaults to shared force-discard copy) */
  dirtyConfirmLabel?: string;
  isOnline: boolean;
  isSyncing: boolean;
  wipeBusy: boolean;
  isUpdatingApp?: boolean;
  totalQueuedCount: number;
  totalConflictsCount: number;
  onSyncNow: () => Promise<unknown>;
  onOpenConflictModal: () => void;
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
  boxTestId?: string;
  dirtyNoteTestId?: string;
  offlineHintTestId?: string;
  syncFirstTestId?: string;
  reviewConflictsTestId?: string;
  confirmTestId?: string;
  cancelTestId?: string;
}

/**
 * Shared dirty-outbox-aware inline 2-step wipe confirmation reused by both
 * `DeviceSafetyCard` (Profil) and `InviteJoinView` (`D6-A` account/guest switch).
 *
 * Focuses the Cancel button on mount so rapid double-clicks or Enter-Enter
 * sequences never accidentally trigger a destructive wipe.
 */
export function WipeSessionConfirm({
  ariaLabel,
  cleanPrompt,
  cleanBody,
  dirtyConsequenceNote,
  cleanConfirmLabel,
  dirtyConfirmLabel,
  isOnline,
  isSyncing,
  wipeBusy,
  isUpdatingApp = false,
  totalQueuedCount,
  totalConflictsCount,
  onSyncNow,
  onOpenConflictModal,
  onConfirm,
  onCancel,
  boxTestId = 'wipe-confirm-box',
  dirtyNoteTestId = 'wipe-dirty-consequence-note',
  offlineHintTestId = 'wipe-offline-queued-hint',
  syncFirstTestId = 'wipe-sync-first-btn',
  reviewConflictsTestId = 'wipe-review-conflicts-btn',
  confirmTestId = 'confirm-wipe-device-btn',
  cancelTestId = 'cancel-wipe-device-btn',
}: WipeSessionConfirmProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    cancelBtnRef.current?.focus();
  }, []);

  const hasDirtyOutbox = totalQueuedCount > 0 || totalConflictsCount > 0;
  const resolvedDirtyConfirmLabel = dirtyConfirmLabel ?? uxs.wipeConfirmForceDiscardBtn;

  return (
    <div
      role="region"
      aria-label={ariaLabel}
      data-testid={boxTestId}
      className="p-3 rounded-lg border border-l-4 border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)] space-y-2.5"
    >
      <p className="text-xs sm:text-sm font-semibold flex items-start gap-2 break-words [overflow-wrap:anywhere]">
        <AlertTriangleIcon className="w-4 h-4 shrink-0 mt-0.5" />
        <span className="min-w-0 flex-1">
          {hasDirtyOutbox
            ? uxs.wipeConfirmDirtyOutboxPrompt(totalQueuedCount, totalConflictsCount)
            : cleanPrompt}
        </span>
      </p>

      {hasDirtyOutbox ? (
        <p
          data-testid={dirtyNoteTestId}
          className="text-xs text-[var(--rm-warn-fg)] break-words [overflow-wrap:anywhere]"
        >
          {dirtyConsequenceNote}
        </p>
      ) : cleanBody ? (
        <p className="text-xs text-[var(--rm-warn-fg)] break-words [overflow-wrap:anywhere]">
          {cleanBody}
        </p>
      ) : null}

      {totalQueuedCount > 0 && !isOnline && (
        <p
          data-testid={offlineHintTestId}
          className="text-xs text-[var(--rm-warn-fg)] break-words [overflow-wrap:anywhere]"
        >
          {t.statusOffline} — {t.statusQueuedSuffix}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {totalQueuedCount > 0 && isOnline && (
          <Button
            variant="primary"
            size="sm"
            busy={isSyncing}
            disabled={wipeBusy}
            data-testid={syncFirstTestId}
            onClick={() => void onSyncNow()}
          >
            {uxs.wipeSyncFirstBtn(totalQueuedCount)}
          </Button>
        )}

        {totalConflictsCount > 0 && (
          <Button
            variant="secondary"
            size="sm"
            disabled={wipeBusy}
            data-testid={reviewConflictsTestId}
            onClick={onOpenConflictModal}
          >
            {uxs.wipeReviewConflictsFirstBtn(totalConflictsCount)}
          </Button>
        )}

        <Button
          variant="dangerConfirm"
          size="sm"
          busy={wipeBusy}
          disabled={isUpdatingApp}
          data-testid={confirmTestId}
          onClick={() => void onConfirm()}
        >
          {hasDirtyOutbox ? resolvedDirtyConfirmLabel : cleanConfirmLabel}
        </Button>

        <Button
          ref={cancelBtnRef}
          variant="secondary"
          size="sm"
          disabled={wipeBusy}
          data-testid={cancelTestId}
          onClick={onCancel}
        >
          {t.homeCancel}
        </Button>
      </div>
    </div>
  );
}
