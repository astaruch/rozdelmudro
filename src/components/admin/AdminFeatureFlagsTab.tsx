import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG,
  useFeatureFlags,
  type RemoteFeatureFlagsConfig,
} from '../../flags';
import { useAsyncAction } from '../../hooks/useAsyncAction';
import { ASYNC_BUSY_SHOW_DELAY_MS, useDelayedFlag } from '../../hooks/useDelayedFlag';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { getAdminFlagsStrings } from '../../i18n/adminFlagsStrings';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { useSync } from '../../sync/SyncContext';
import { SyncEngineError } from '../../sync/types';
import {
  Badge,
  Button,
  Callout,
  Card,
  CheckIcon,
  CloseIcon,
  InlineConfirm,
  SpinnerIcon,
  SwitchRow,
} from '../ui';

export interface AdminFeatureFlagsTabProps {
  onDirtyChange?: (dirty: boolean) => void;
}

export function AdminFeatureFlagsTab({ onDirtyChange }: AdminFeatureFlagsTabProps) {
  const { locale, t } = useI18n();
  const s = getAdminFlagsStrings(locale);
  const uxs = getUxLayerStrings(locale);
  const { repository, isOnline, trackAsyncOp } = useSync();
  const {
    remoteConfig,
    refreshFlags,
    applySavedRemoteConfig,
  } = useFeatureFlags();

  const loadAction = useAsyncAction();
  const saveAction = useAsyncAction();
  const reloadConflictBtnRef = useRef<HTMLButtonElement | null>(null);

  const initialSeed: RemoteFeatureFlagsConfig = remoteConfig ?? {
    ...DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG,
    flags: { ...DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG.flags },
  };

  const [seededConfig, setSeededConfig] = useState<RemoteFeatureFlagsConfig>(initialSeed);
  const [hasSeededRemote, setHasSeededRemote] = useState<boolean>(
    remoteConfig !== null || typeof repository.getFeatureFlags !== 'function',
  );
  const [initialFetchSettled, setInitialFetchSettled] = useState<boolean>(
    remoteConfig !== null || typeof repository.getFeatureFlags !== 'function',
  );
  const [draftGuestMode, setDraftGuestMode] = useState<boolean>(initialSeed.flags.guestMode);
  const [draftAllowUrlOverrides, setDraftAllowUrlOverrides] = useState<boolean>(
    initialSeed.allowUrlOverrides,
  );
  const [confirmOpen, setConfirmOpen] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [casConflict, setCasConflict] = useState<boolean>(false);
  const [savedRevisionNotice, setSavedRevisionNotice] = useState<number | null>(null);
  const [remoteUpdatedRevision, setRemoteUpdatedRevision] = useState<number | null>(null);

  const isDirty =
    hasSeededRemote &&
    (draftGuestMode !== seededConfig.flags.guestMode ||
      draftAllowUrlOverrides !== seededConfig.allowUrlOverrides);

  const isDirtyRef = useRef<boolean>(isDirty);
  isDirtyRef.current = isDirty;

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  // Trigger a TTL-checked remote read on Admin Flags mount so stale/empty caches refresh cleanly
  useEffect(() => {
    if (typeof repository.getFeatureFlags !== 'function') return;
    let active = true;
    void refreshFlags({ force: false }).finally(() => {
      if (active) {
        setInitialFetchSettled(true);
      }
    });
    return () => {
      active = false;
    };
  }, [refreshFlags, repository]);

  // Keep seededSnapshot vs draft cleanly separated (Branch 3 ProfileIdentityCard pattern):
  // never clobber a dirty draft if a newer remote revision arrives; reseed silently when clean.
  useEffect(() => {
    if (!remoteConfig) return;
    if (!hasSeededRemote) {
      setSeededConfig(remoteConfig);
      setHasSeededRemote(true);
      setDraftGuestMode(remoteConfig.flags.guestMode);
      setDraftAllowUrlOverrides(remoteConfig.allowUrlOverrides);
      setRemoteUpdatedRevision(null);
      return;
    }
    if (
      remoteConfig.revision !== seededConfig.revision ||
      remoteConfig.flags.guestMode !== seededConfig.flags.guestMode ||
      remoteConfig.allowUrlOverrides !== seededConfig.allowUrlOverrides
    ) {
      if (isDirtyRef.current) {
        if (remoteConfig.revision > seededConfig.revision) {
          setRemoteUpdatedRevision(remoteConfig.revision);
        }
      } else {
        setSeededConfig(remoteConfig);
        setDraftGuestMode(remoteConfig.flags.guestMode);
        setDraftAllowUrlOverrides(remoteConfig.allowUrlOverrides);
        setRemoteUpdatedRevision(null);
      }
    }
  }, [hasSeededRemote, remoteConfig, seededConfig]);

  const hasSnapshot = hasSeededRemote || remoteConfig !== null;
  const isInitialLoading = !hasSnapshot && !initialFetchSettled;
  const showDelayedInitialSpinner = useDelayedFlag(isInitialLoading, ASYNC_BUSY_SHOW_DELAY_MS);
  const showInitialLoadError = !hasSnapshot && initialFetchSettled;
  const switchesDisabled =
    !hasSeededRemote || saveAction.isBusy || loadAction.isBusy || isInitialLoading;

  async function handleReloadLatest() {
    await loadAction.run(async ({ isCurrent }) => {
      const latest = await refreshFlags({ force: true });
      if (!isCurrent()) return;
      if (latest) {
        setSeededConfig(latest);
        setHasSeededRemote(true);
        setDraftGuestMode(latest.flags.guestMode);
        setDraftAllowUrlOverrides(latest.allowUrlOverrides);
        setCasConflict(false);
        setRemoteUpdatedRevision(null);
        setConfirmOpen(false);
        setSaveError(null);
      }
    });
  }

  function handleResetDraft() {
    if (saveAction.isBusy || loadAction.isBusy) return;
    setDraftGuestMode(seededConfig.flags.guestMode);
    setDraftAllowUrlOverrides(seededConfig.allowUrlOverrides);
    setConfirmOpen(false);
    setSaveError(null);
    setCasConflict(false);
  }

  async function handleConfirmSave(): Promise<void> {
    if (typeof repository.setFeatureFlags !== 'function') {
      return;
    }
    setSaveError(null);
    setCasConflict(false);
    setSavedRevisionNotice(null);

    let thrownErr: unknown = null;
    await saveAction.run(async ({ isCurrent }) => {
      try {
        const updated = await trackAsyncOp(() =>
          repository.setFeatureFlags!({
            expectedRevision: seededConfig.revision,
            allowUrlOverrides: draftAllowUrlOverrides,
            flags: {
              ...seededConfig.flags,
              guestMode: draftGuestMode,
            },
          }),
        );
        if (!isCurrent()) return;
        applySavedRemoteConfig(updated);
        setSeededConfig(updated);
        setHasSeededRemote(true);
        setDraftGuestMode(updated.flags.guestMode);
        setDraftAllowUrlOverrides(updated.allowUrlOverrides);
        setRemoteUpdatedRevision(null);
        setCasConflict(false);
        setSaveError(null);
        setSavedRevisionNotice(updated.revision);
      } catch (err: unknown) {
        if (!isCurrent()) return;
        if (err instanceof SyncEngineError && err.code === 'FLAGS_REVISION_CONFLICT') {
          // Resolve cleanly so InlineConfirm closes and moves focus to "Reload latest settings"
          setCasConflict(true);
          setSaveError(null);
          return;
        }
        setSaveError(formatLocalizedError(err, locale, s.flagsLoadErrorText));
        thrownErr = err;
      }
    });

    if (thrownErr !== null) {
      throw thrownErr;
    }
  }

  const guestChanged = draftGuestMode !== seededConfig.flags.guestMode;
  const urlChanged = draftAllowUrlOverrides !== seededConfig.allowUrlOverrides;

  const confirmMessage =
    guestChanged && urlChanged ? (
      <div className="space-y-1.5">
        <p className="font-semibold">{s.confirmBothTitle}</p>
        <ul className="list-disc list-inside space-y-0.5 text-xs">
          <li>
            {s.guestFlagTitle}:{' '}
            <strong>{draftGuestMode ? s.badgeOn : s.badgeOff}</strong>
          </li>
          <li>
            {s.allowUrlTitle}:{' '}
            <strong>{draftAllowUrlOverrides ? s.badgeOn : s.badgeOff}</strong>
          </li>
        </ul>
      </div>
    ) : guestChanged ? (
      <p className="font-semibold">{s.confirmGuestOnly(draftGuestMode)}</p>
    ) : (
      <p className="font-semibold">{s.confirmUrlOnly(draftAllowUrlOverrides)}</p>
    );

  return (
    <Card
      padding="md"
      data-testid="admin-feature-flags-panel"
      data-rm-unsaved-draft={isDirty ? 'true' : undefined}
      className="space-y-4"
    >
      {/* Pre-mounted polite status region for delayed initial loader (non-interactive) */}
      <div role="status" aria-live="polite" className={isInitialLoading ? 'min-h-[20px]' : 'sr-only'}>
        {showDelayedInitialSpinner ? (
          <p
            data-testid="admin-flags-loading"
            className="flex items-center gap-2 text-xs text-[var(--rm-muted)]"
          >
            <SpinnerIcon className="h-4 w-4 shrink-0 text-[var(--rm-primary-text)]" />
            <span>{s.flagsLoadingText}</span>
          </p>
        ) : null}
      </div>

      {/* Sibling alert if initial remote fetch failed or returned null without seeding */}
      {showInitialLoadError && (
        <Callout
          variant="danger"
          size="xs"
          role="alert"
          data-testid="admin-flags-load-error"
          actions={
            <Button
              variant="secondary"
              size="xs"
              busy={loadAction.isBusy}
              busyLabel={t.busyRefreshingLabel}
              data-testid="admin-flags-retry-load-btn"
              onClick={() => void handleReloadLatest()}
            >
              {s.flagsRetryBtn}
            </Button>
          }
        >
          {s.flagsLoadErrorText}
        </Callout>
      )}

      {/* Branch 3 Ocean Blue non-clobbering remote update notice */}
      {remoteUpdatedRevision !== null && !casConflict && (
        <Callout
          variant="info"
          size="xs"
          live="polite"
          data-testid="admin-flags-remote-updated-callout"
          actions={
            <Button
              variant="secondary"
              size="xs"
              busy={loadAction.isBusy}
              busyLabel={t.busyRefreshingLabel}
              data-testid="admin-flags-load-latest-btn"
              onClick={() => void handleReloadLatest()}
            >
              {uxs.loadLatestBtn}
            </Button>
          }
        >
          {uxs.remoteFieldUpdatedNotice}
        </Callout>
      )}

      {/* CAS revision conflict recovery callout */}
      {casConflict && (
        <Callout
          variant="warning"
          size="xs"
          role="alert"
          data-testid="admin-flags-cas-conflict-callout"
          actions={
            <Button
              ref={reloadConflictBtnRef}
              variant="secondary"
              size="xs"
              busy={loadAction.isBusy}
              busyLabel={t.busyRefreshingLabel}
              data-testid="admin-flags-reload-conflict-btn"
              onClick={() => void handleReloadLatest()}
            >
              {s.reloadLatestBtn}
            </Button>
          }
        >
          {s.casConflictNotice}
        </Callout>
      )}

      <div className="space-y-3">
        <SwitchRow
          testId="admin-flag-guest-mode-switch"
          checked={draftGuestMode}
          disabled={switchesDisabled}
          onChange={(next) => {
            setDraftGuestMode(next);
            setConfirmOpen(false);
            setSavedRevisionNotice(null);
            setSaveError(null);
          }}
          label={
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span>{s.guestFlagTitle}</span>
              <Badge
                variant={draftGuestMode ? 'primary' : 'neutral'}
                data-testid="admin-flag-guest-mode-badge"
              >
                {draftGuestMode ? (
                  <CheckIcon className="h-3 w-3 shrink-0" />
                ) : (
                  <CloseIcon className="h-3 w-3 shrink-0" />
                )}
                <span>{draftGuestMode ? s.badgeOn : s.badgeOff}</span>
              </Badge>
            </span>
          }
          description={s.guestFlagDesc}
        />

        <SwitchRow
          testId="admin-flag-allow-url-switch"
          checked={draftAllowUrlOverrides}
          disabled={switchesDisabled}
          onChange={(next) => {
            setDraftAllowUrlOverrides(next);
            setConfirmOpen(false);
            setSavedRevisionNotice(null);
            setSaveError(null);
          }}
          label={
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span>{s.allowUrlTitle}</span>
              <Badge
                variant={draftAllowUrlOverrides ? 'primary' : 'neutral'}
                data-testid="admin-flag-allow-url-badge"
              >
                {draftAllowUrlOverrides ? (
                  <CheckIcon className="h-3 w-3 shrink-0" />
                ) : (
                  <CloseIcon className="h-3 w-3 shrink-0" />
                )}
                <span>{draftAllowUrlOverrides ? s.badgeOn : s.badgeOff}</span>
              </Badge>
            </span>
          }
          description={s.allowUrlDesc}
        />
      </div>

      {!isOnline && (
        <p className="text-xs font-medium text-[var(--rm-warn-fg)] break-words">
          {s.offlineSaveHint}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--rm-border)] pt-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div role="status" aria-live="polite" data-testid="admin-flags-status-meta">
            {savedRevisionNotice !== null ? (
              <span className="inline-flex items-center gap-1 font-semibold text-[var(--rm-pos)]">
                <CheckIcon className="h-3.5 w-3.5 shrink-0" />
                <span>{s.savedRevNotice(savedRevisionNotice)}</span>
              </span>
            ) : (
              <span className="text-[var(--rm-muted)]">
                {s.versionMeta(seededConfig.revision)}
              </span>
            )}
          </div>
          {isDirty && (
            <Badge variant="warning" data-testid="admin-flags-unsaved-badge">
              {s.unsavedBadge}
            </Badge>
          )}
        </div>

        <InlineConfirm
          triggerLabel={s.saveGlobalBtn}
          triggerVariant="primary"
          triggerTestId="admin-flags-save-btn"
          confirmMessage={confirmMessage}
          confirmLabel={s.confirmSaveBtn}
          confirmBusyLabel={t.busySavingLabel}
          confirmVariant="primary"
          confirmTestId="admin-flags-confirm-save-btn"
          cancelLabel={s.cancelBtn}
          cancelTestId="admin-flags-cancel-save-btn"
          tone="warning"
          open={confirmOpen}
          onOpenChange={(next) => {
            setConfirmOpen(next);
            if (!next) setSaveError(null);
          }}
          busy={saveAction.isBusy}
          disabled={!isDirty || loadAction.isBusy || !isOnline || !hasSeededRemote}
          onConfirm={handleConfirmSave}
          errorMessage={saveError}
          focusAfterConfirmRef={casConflict ? reloadConflictBtnRef : undefined}
          openClassName="w-full"
          extraTriggerSlot={
            isDirty ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={saveAction.isBusy || loadAction.isBusy}
                data-testid="admin-flags-reset-btn"
                onClick={handleResetDraft}
              >
                {s.resetDraftBtn}
              </Button>
            ) : null
          }
        />
      </div>
    </Card>
  );
}
