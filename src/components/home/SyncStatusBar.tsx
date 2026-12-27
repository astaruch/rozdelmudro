import { useI18n } from '../../i18n/I18nContext';
import { Badge, Button } from '../ui';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import type { ManualSyncFeedback } from '../../sync/SyncContext';

function RefreshSyncIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="w-3.5 h-3.5 shrink-0"
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

export interface SyncStatusBarProps {
  conflictsCount: number;
  isOnline: boolean;
  isSyncing: boolean;
  isDegraded?: boolean;
  queuedCount: number;
  lastSyncLabel: string;
  manualSyncFeedback: ManualSyncFeedback;
  passiveUpdateAnnouncementActive?: boolean;
  hasAccountUid: boolean;
  onOpenConflictModal: () => void;
  onSyncNow: () => Promise<unknown>;
  onManualSyncNow: () => Promise<unknown>;
}

export function SyncStatusBar({
  conflictsCount,
  isOnline,
  isSyncing,
  isDegraded = false,
  queuedCount,
  lastSyncLabel,
  manualSyncFeedback,
  passiveUpdateAnnouncementActive = false,
  hasAccountUid,
  onOpenConflictModal,
  onSyncNow,
  onManualSyncNow,
}: SyncStatusBarProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);
  const isConflictStatus = conflictsCount > 0;
  const isOfflineStatus = !isOnline;
  const hasSyncedTimestamp = lastSyncLabel.trim() !== '' && lastSyncLabel !== '—';
  const offlinePrefix = hasSyncedTimestamp
    ? `${t.statusOffline} ${lastSyncLabel}`
    : uxs.statusOfflineUnsynced;
  const queuedFailed = !isSyncing && manualSyncFeedback === 'failed';
  const queuedStatusText = queuedFailed
    ? `${uxs.manualSyncFailed} · ${t.formatQueuedCount(queuedCount)}`
    : !hasSyncedTimestamp
      ? `${uxs.statusNotSyncedYet} · ${t.formatQueuedCount(queuedCount)}`
      : isDegraded
        ? `${uxs.statusLastSyncedAt(lastSyncLabel)} · ${t.formatQueuedCount(queuedCount)}`
        : `${t.statusOnline} ${lastSyncLabel} · ${t.formatQueuedCount(queuedCount)}`;
  const liveAnnouncement = isConflictStatus
    ? `${t.statusConflictPrefix} (${conflictsCount})`
    : isOfflineStatus
      ? `${offlinePrefix} — ${t.statusQueuedSuffix}${
          queuedCount > 0 ? ` (${t.formatQueuedCount(queuedCount)})` : ''
        }`
      : isSyncing
        ? t.statusSyncingLabel
        : queuedCount > 0
          ? queuedStatusText
          : manualSyncFeedback === 'failed'
            ? uxs.manualSyncFailed
            : manualSyncFeedback === 'cooldown' && hasSyncedTimestamp && !isDegraded
              ? uxs.manualSyncJustUpdated
              : manualSyncFeedback === 'updated' && hasSyncedTimestamp
                ? uxs.manualSyncUpdatedAt(lastSyncLabel)
                : passiveUpdateAnnouncementActive
                  ? uxs.passiveSyncUpdatedCue
                  : '';

  return (
    <div
      className={`rm-safe-x py-1.5 text-xs border-b ${
        isConflictStatus
          ? 'bg-[var(--rm-diff-bg)] border-[var(--rm-diff-border)] border-l-4 text-[var(--rm-diff-fg)] font-medium'
          : isOfflineStatus
            ? 'bg-[var(--rm-warn-bg)] border-[var(--rm-warn-border)] border-l-4 text-[var(--rm-warn-fg)] font-medium'
            : 'bg-[var(--rm-subtle)] border-[var(--rm-border)] text-[var(--rm-muted)]'
      }`}
    >
      <div
        className={`max-w-6xl mx-auto flex gap-1 sm:gap-2 ${
          conflictsCount === 0 && isOnline && queuedCount === 0
            ? 'items-center justify-between'
            : 'flex-col sm:flex-row sm:items-center sm:justify-between'
        }`}
      >
        {/* D5-A: Keep visible idle timestamp strictly outside aria-live; route all non-idle status transitions and passive update cues through one persistent pre-mounted polite sr-only region */}
        <span
          role="status"
          aria-live="polite"
          data-testid="status-bar-live-region"
          className="sr-only"
        >
          {liveAnnouncement}
        </span>
        <span
          data-testid="status-bar-visible-label"
          className={`min-w-0 flex-1 tabular-nums py-1 inline-flex items-center gap-1.5 ${
            conflictsCount > 0 ? 'font-semibold break-words' : !isOnline || queuedCount > 0 ? 'break-words' : ''
          }`.trim()}
        >
          {conflictsCount > 0 ? (
            <>
              <Badge variant="conflict" aria-hidden="true" className="shrink-0">
                ≠
              </Badge>
              <span>
                {t.statusConflictPrefix} ({conflictsCount})
              </span>
            </>
          ) : !isOnline ? (
            <>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="w-3.5 h-3.5 shrink-0"
              >
                <path d="M12 6v6l4 2" />
                <circle cx="12" cy="12" r="9" />
              </svg>
              <span>
                {offlinePrefix} — {t.statusQueuedSuffix}
                {queuedCount > 0 ? ` (${t.formatQueuedCount(queuedCount)})` : ''}
              </span>
            </>
          ) : queuedCount > 0 ? (
            <>
              {queuedFailed ? (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="w-3.5 h-3.5 shrink-0 text-[var(--rm-warn-fg)]"
                >
                  <path d="M12 9v4" />
                  <path d="M12 17h.01" />
                  <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
                </svg>
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="w-3.5 h-3.5 shrink-0"
                >
                  <path d="M12 6v6l4 2" />
                  <circle cx="12" cy="12" r="9" />
                </svg>
              )}
              <span>{queuedStatusText}</span>
            </>
          ) : (
            <>
              {!isSyncing &&
                (manualSyncFeedback === 'failed' ? (
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="w-3.5 h-3.5 shrink-0 text-[var(--rm-warn-fg)]"
                  >
                    <path d="M12 9v4" />
                    <path d="M12 17h.01" />
                    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
                  </svg>
                ) : manualSyncFeedback === 'updated' && hasSyncedTimestamp ? (
                  <svg
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="w-3.5 h-3.5 shrink-0 text-[var(--rm-pos)]"
                  >
                    <path d="m4.5 10.5 3.5 3.5 7.5-8" />
                  </svg>
                ) : manualSyncFeedback === 'cooldown' && hasSyncedTimestamp && !isDegraded ? (
                  <svg
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="w-3.5 h-3.5 shrink-0 text-[var(--rm-pos)]"
                  >
                    <path d="m4.5 10.5 3.5 3.5 7.5-8" />
                  </svg>
                ) : isDegraded || !hasSyncedTimestamp ? (
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="w-3.5 h-3.5 shrink-0 text-[var(--rm-muted)]"
                  >
                    <path d="M12 6v6l4 2" />
                    <circle cx="12" cy="12" r="9" />
                  </svg>
                ) : (
                  <svg
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="w-3.5 h-3.5 shrink-0 text-[var(--rm-pos)]"
                  >
                    <path d="m4.5 10.5 3.5 3.5 7.5-8" />
                  </svg>
                ))}
              <span data-testid="status-bar-online-label" className="min-w-0 truncate">
                {isSyncing ? (
                  t.statusSyncingLabel
                ) : manualSyncFeedback === 'failed' ? (
                  uxs.manualSyncFailed
                ) : manualSyncFeedback === 'cooldown' && hasSyncedTimestamp && !isDegraded ? (
                  uxs.manualSyncJustUpdated
                ) : manualSyncFeedback === 'updated' && hasSyncedTimestamp ? (
                  uxs.manualSyncUpdatedAt(lastSyncLabel)
                ) : !hasSyncedTimestamp ? (
                  uxs.statusNotSyncedYet
                ) : isDegraded ? (
                  uxs.statusLastSyncedAt(lastSyncLabel)
                ) : (
                  <>
                    <span className="sm:hidden">{uxs.statusOnlineCompact(lastSyncLabel)}</span>
                    <span className="hidden sm:inline">
                      {t.statusOnline} {lastSyncLabel}
                    </span>
                  </>
                )}
              </span>
            </>
          )}
        </span>

        {conflictsCount > 0 ? (
          <button
            type="button"
            data-testid="open-conflict-review"
            onClick={onOpenConflictModal}
            className="inline-flex items-center self-start sm:self-auto min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-[var(--rm-diff-border)] bg-[var(--rm-surface)] text-[var(--rm-diff-fg)] font-semibold shrink-0 cursor-pointer"
          >
            {t.statusConflictAction} ({conflictsCount})
          </button>
        ) : !isOnline ? null : queuedCount > 0 ? (
          <Button
            variant="primary"
            size="xs"
            busy={isSyncing}
            busyLabel={t.statusSyncingLabel}
            data-testid="sync-now-btn"
            onClick={() => void onSyncNow()}
            className="self-start sm:self-auto shrink-0"
          >
            {t.statusSyncNowBtn}
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="xs"
            busy={isSyncing}
            busyLabel={t.busyRefreshingLabel}
            disabled={!isOnline || !hasAccountUid}
            leftIcon={<RefreshSyncIcon />}
            data-testid="manual-sync-btn"
            aria-label={isSyncing ? t.busyRefreshingLabel : uxs.manualSyncBtnAriaLabel}
            title={uxs.manualSyncBtnAriaLabel}
            onClick={() => void onManualSyncNow()}
            className="shrink-0 !px-2.5 !gap-1.5"
          >
            <span className="hidden min-[390px]:inline">{uxs.manualSyncBtnLabel}</span>
          </Button>
        )}
      </div>
    </div>
  );
}
