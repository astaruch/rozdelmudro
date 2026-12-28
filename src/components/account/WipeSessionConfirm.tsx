import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { AlertTriangleIcon, Button, LogOutIcon } from '../ui';

export interface WipeSessionConfirmProps {
  /** Optional fallback accessible label (unused when visible prompt `aria-labelledby` is active) */
  ariaLabel?: string;
  /** Visual tone when no warning conditions exist (defaults to `'warning'` for device wipe) */
  tone?: 'neutral' | 'warning';
  /** Primary prompt shown when there are no queued offline edits or conflicts */
  cleanPrompt: string;
  /** Optional supporting explanation shown beneath the clean prompt */
  cleanBody?: string;
  /** Optional secondary calm line (e.g. notifications on this device will turn off) */
  pushEnabledNote?: string | null;
  /** Consequence note shown beneath the dirty-outbox prompt */
  dirtyConsequenceNote: string;
  /** Confirm CTA label when local state is clean */
  cleanConfirmLabel: string;
  /** Confirm CTA label when unsynced edits, conflicts, drafts, or pending merge exist */
  dirtyConfirmLabel?: string;
  /** Localized busy label shown on the confirm CTA while teardown is in flight */
  confirmBusyLabel?: string;
  /** True when any open/hidden form in the app has unsaved draft edits */
  hasUnsavedDraft?: boolean;
  /** Count of unresolved anonymous guest trips waiting on merge consent */
  pendingMergeCount?: number;
  /** When true, warn that offline logout requires connectivity to log back in */
  showOfflineNoteWhenClean?: boolean;
  isOnline: boolean;
  isSyncing: boolean;
  wipeBusy: boolean;
  isUpdatingApp?: boolean;
  /** Disables the confirm CTA while a sibling critical action (e.g. anonymous merge) is in flight */
  confirmDisabled?: boolean;
  totalQueuedCount: number;
  totalConflictsCount: number;
  onSyncNow: () => Promise<unknown>;
  onOpenConflictModal: () => void;
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
  boxTestId?: string;
  dirtyNoteTestId?: string;
  offlineHintTestId?: string;
  draftNoteTestId?: string;
  mergeNoteTestId?: string;
  syncFirstTestId?: string;
  reviewConflictsTestId?: string;
  confirmTestId?: string;
  cancelTestId?: string;
}

/**
 * Shared dirty-outbox-aware inline 2-step confirmation reused by `ProfileIdentityCard`
 * (signed-in Log out), `DeviceSafetyCard` (guest/local clear), and `InviteJoinView` (`D6-A`).
 *
 * Focuses the Cancel button on mount so rapid double-clicks or Enter-Enter
 * sequences never accidentally trigger a session teardown.
 */
export function WipeSessionConfirm({
  tone = 'warning',
  cleanPrompt,
  cleanBody,
  pushEnabledNote = null,
  dirtyConsequenceNote,
  cleanConfirmLabel,
  dirtyConfirmLabel,
  confirmBusyLabel,
  hasUnsavedDraft = false,
  pendingMergeCount = 0,
  showOfflineNoteWhenClean = false,
  isOnline,
  isSyncing,
  wipeBusy,
  isUpdatingApp = false,
  confirmDisabled = false,
  totalQueuedCount,
  totalConflictsCount,
  onSyncNow,
  onOpenConflictModal,
  onConfirm,
  onCancel,
  boxTestId = 'wipe-confirm-box',
  dirtyNoteTestId = 'wipe-dirty-consequence-note',
  offlineHintTestId = 'wipe-offline-queued-hint',
  draftNoteTestId = 'wipe-unsaved-draft-note',
  mergeNoteTestId = 'wipe-pending-merge-note',
  syncFirstTestId = 'wipe-sync-first-btn',
  reviewConflictsTestId = 'wipe-review-conflicts-btn',
  confirmTestId = 'confirm-wipe-device-btn',
  cancelTestId = 'cancel-wipe-device-btn',
}: WipeSessionConfirmProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const uid = useId();
  const promptId = `${uid}-prompt`;
  const bodyId = `${uid}-body`;

  useEffect(() => {
    cancelBtnRef.current?.focus();
  }, []);

  const prevTotalQueuedCountRef = useRef<number>(totalQueuedCount);
  useEffect(() => {
    if (prevTotalQueuedCountRef.current > 0 && totalQueuedCount === 0) {
      cancelBtnRef.current?.focus();
    }
    prevTotalQueuedCountRef.current = totalQueuedCount;
  }, [totalQueuedCount]);

  const prevHasUnsavedDraftRef = useRef<boolean>(hasUnsavedDraft);
  useEffect(() => {
    if (!prevHasUnsavedDraftRef.current && hasUnsavedDraft) {
      cancelBtnRef.current?.focus();
    }
    prevHasUnsavedDraftRef.current = hasUnsavedDraft;
  }, [hasUnsavedDraft]);

  const hasDirtyOutbox = totalQueuedCount > 0 || totalConflictsCount > 0;
  const hasPendingMerge = pendingMergeCount > 0;
  const hasAnyDiscardRisk = hasDirtyOutbox || hasUnsavedDraft || hasPendingMerge;
  const showLogoutOfflineNote = !isOnline && showOfflineNoteWhenClean;
  const showQueuedOfflineHint = !isOnline && !showOfflineNoteWhenClean && totalQueuedCount > 0;
  const isWarningBox =
    tone === 'warning' || hasAnyDiscardRisk || showLogoutOfflineNote;
  const resolvedDirtyConfirmLabel = dirtyConfirmLabel ?? uxs.wipeConfirmForceDiscardBtn;
  const resolvedConfirmBusyLabel = confirmBusyLabel ?? uxs.busyClearingLabel;

  const hasBodyText = Boolean(
    hasDirtyOutbox ||
      cleanBody ||
      pushEnabledNote ||
      hasUnsavedDraft ||
      hasPendingMerge ||
      showQueuedOfflineHint ||
      showLogoutOfflineNote,
  );

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !wipeBusy) {
      event.stopPropagation();
      onCancel();
    }
  }

  return (
    <div
      role="region"
      aria-labelledby={promptId}
      data-testid={boxTestId}
      onKeyDown={handleKeyDown}
      className={
        isWarningBox
          ? 'p-3 rounded-lg border border-l-4 border-[var(--rm-warn-border)] bg-[var(--rm-warn-bg)] text-[var(--rm-warn-fg)] space-y-2.5'
          : 'p-3 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)] space-y-2.5'
      }
    >
      <p
        id={promptId}
        className="text-xs sm:text-sm font-semibold flex items-start gap-2 break-words [overflow-wrap:anywhere]"
      >
        {isWarningBox ? (
          <AlertTriangleIcon className="w-4 h-4 shrink-0 mt-0.5" />
        ) : (
          <LogOutIcon className="w-4 h-4 shrink-0 mt-0.5 text-[var(--rm-muted)]" />
        )}
        <span className="min-w-0 flex-1">
          {hasDirtyOutbox
            ? uxs.wipeConfirmDirtyOutboxPrompt(totalQueuedCount, totalConflictsCount)
            : cleanPrompt}
        </span>
      </p>

      {hasBodyText && (
        <div id={bodyId} className="space-y-1.5">
          {hasDirtyOutbox ? (
            <p
              data-testid={dirtyNoteTestId}
              className="text-xs break-words [overflow-wrap:anywhere]"
            >
              {dirtyConsequenceNote}
            </p>
          ) : cleanBody ? (
            <p
              className={`text-xs break-words [overflow-wrap:anywhere] ${
                isWarningBox ? '' : 'text-[var(--rm-muted)]'
              }`.trim()}
            >
              {cleanBody}
            </p>
          ) : null}

          {pushEnabledNote && (
            <p
              data-testid="wipe-push-off-note"
              className={`text-xs break-words [overflow-wrap:anywhere] ${
                isWarningBox ? '' : 'text-[var(--rm-muted)]'
              }`.trim()}
            >
              {pushEnabledNote}
            </p>
          )}

          {hasUnsavedDraft && (
            <p
              data-testid={draftNoteTestId}
              className="text-xs font-medium break-words [overflow-wrap:anywhere]"
            >
              {uxs.logoutUnsavedDraftNote}
            </p>
          )}

          {hasPendingMerge && (
            <p
              data-testid={mergeNoteTestId}
              className="text-xs font-medium break-words [overflow-wrap:anywhere]"
            >
              {uxs.logoutPendingMergeNote(pendingMergeCount)}
            </p>
          )}

          {showQueuedOfflineHint && (
            <p
              data-testid={offlineHintTestId}
              className="text-xs break-words [overflow-wrap:anywhere]"
            >
              {t.statusOffline} — {t.statusQueuedSuffix}
            </p>
          )}

          {showLogoutOfflineNote && (
            <p
              data-testid={offlineHintTestId}
              className="text-xs font-medium break-words [overflow-wrap:anywhere]"
            >
              {uxs.logoutOfflineNote}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {totalQueuedCount > 0 && isOnline && (
          <Button
            variant="primary"
            size="sm"
            busy={isSyncing}
            busyLabel={t.statusSyncingLabel}
            disabled={wipeBusy}
            data-testid={syncFirstTestId}
            onClick={() => void onSyncNow()}
            className="text-left break-words [overflow-wrap:anywhere]"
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
            className="text-left break-words [overflow-wrap:anywhere]"
          >
            {uxs.wipeReviewConflictsFirstBtn(totalConflictsCount)}
          </Button>
        )}

        <Button
          variant={isWarningBox ? 'dangerConfirm' : 'primary'}
          size="sm"
          busy={wipeBusy}
          busyLabel={resolvedConfirmBusyLabel}
          disabled={isUpdatingApp || confirmDisabled}
          data-testid={confirmTestId}
          onClick={() => void onConfirm()}
          className="text-left break-words [overflow-wrap:anywhere]"
        >
          {hasAnyDiscardRisk ? resolvedDirtyConfirmLabel : cleanConfirmLabel}
        </Button>

        <Button
          ref={cancelBtnRef}
          variant="secondary"
          size="sm"
          disabled={wipeBusy}
          aria-describedby={hasBodyText ? `${promptId} ${bodyId}` : promptId}
          data-testid={cancelTestId}
          onClick={onCancel}
        >
          {t.homeCancel}
        </Button>
      </div>
    </div>
  );
}
