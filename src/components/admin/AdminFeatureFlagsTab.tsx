import { useEffect, useId, useRef, useState } from 'react';
import {
  DEFAULT_REMOTE_FEATURE_FLAGS_CONFIG,
  FEATURE_FLAG_NAMES,
  useFeatureFlags,
  type FeatureFlagValues,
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
  SnowflakeIcon,
  SpinnerIcon,
  SwitchRow,
} from '../ui';
import { ADMIN_FLAG_PRESENTATION } from './adminFlagPresentation';

function areFlagsEqual(a: FeatureFlagValues, b: FeatureFlagValues): boolean {
  return FEATURE_FLAG_NAMES.every((name) => a[name] === b[name]);
}

function cloneFlags(flags: FeatureFlagValues): FeatureFlagValues {
  const copy = {} as FeatureFlagValues;
  for (const name of FEATURE_FLAG_NAMES) {
    copy[name] = flags[name] === true;
  }
  return copy;
}

export interface AdminFeatureFlagsTabProps {
  onDirtyChange?: (dirty: boolean) => void;
  onSwitchToLinksTab?: () => void;
}

export function AdminFeatureFlagsTab({
  onDirtyChange,
  onSwitchToLinksTab,
}: AdminFeatureFlagsTabProps) {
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
  const firstSwitchBtnRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocusFirstSwitchRef = useRef<boolean>(false);
  const firstFlagSwitchId = `${useId()}-first-flag-switch`;

  useEffect(() => {
    if (typeof document !== 'undefined') {
      firstSwitchBtnRef.current = document.getElementById(
        firstFlagSwitchId,
      ) as HTMLButtonElement | null;
    }
  }, [firstFlagSwitchId]);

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
  const [draftFlags, setDraftFlags] = useState<FeatureFlagValues>(() =>
    cloneFlags(initialSeed.flags),
  );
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
    (!areFlagsEqual(draftFlags, seededConfig.flags) ||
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
      setDraftFlags(cloneFlags(remoteConfig.flags));
      setDraftAllowUrlOverrides(remoteConfig.allowUrlOverrides);
      setRemoteUpdatedRevision(null);
      return;
    }
    if (
      remoteConfig.revision !== seededConfig.revision ||
      !areFlagsEqual(remoteConfig.flags, seededConfig.flags) ||
      remoteConfig.allowUrlOverrides !== seededConfig.allowUrlOverrides
    ) {
      if (isDirtyRef.current) {
        if (remoteConfig.revision > seededConfig.revision) {
          setRemoteUpdatedRevision(remoteConfig.revision);
        }
      } else {
        setSeededConfig(remoteConfig);
        setDraftFlags(cloneFlags(remoteConfig.flags));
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

  useEffect(() => {
    if (pendingFocusFirstSwitchRef.current && !switchesDisabled) {
      pendingFocusFirstSwitchRef.current = false;
      firstSwitchBtnRef.current?.focus();
    }
  }, [switchesDisabled]);

  async function handleReloadLatest() {
    await loadAction.run(async ({ isCurrent }) => {
      const latest = await refreshFlags({ force: true });
      if (!isCurrent()) return;
      if (latest) {
        pendingFocusFirstSwitchRef.current = true;
        setSeededConfig(latest);
        setHasSeededRemote(true);
        setDraftFlags(cloneFlags(latest.flags));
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
    setDraftFlags(cloneFlags(seededConfig.flags));
    setDraftAllowUrlOverrides(seededConfig.allowUrlOverrides);
    setConfirmOpen(false);
    setSaveError(null);
    setCasConflict(false);
    firstSwitchBtnRef.current?.focus();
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
            flags: cloneFlags(draftFlags),
          }),
        );
        if (!isCurrent()) return;
        applySavedRemoteConfig(updated);
        setSeededConfig(updated);
        setHasSeededRemote(true);
        setDraftFlags(cloneFlags(updated.flags));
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

  const changedItems: Array<{
    key: string;
    label: string;
    nextOn: boolean;
    singlePrompt: string;
  }> = [];
  for (const name of FEATURE_FLAG_NAMES) {
    if (draftFlags[name] !== seededConfig.flags[name]) {
      const pres = ADMIN_FLAG_PRESENTATION[name];
      changedItems.push({
        key: name,
        label: s[pres.flagsTitleKey],
        nextOn: draftFlags[name],
        singlePrompt: s[pres.confirmKey](draftFlags[name]),
      });
    }
  }
  if (draftAllowUrlOverrides !== seededConfig.allowUrlOverrides) {
    changedItems.push({
      key: 'allowUrlOverrides',
      label: s.allowUrlTitle,
      nextOn: draftAllowUrlOverrides,
      singlePrompt: s.confirmUrlOnly(draftAllowUrlOverrides),
    });
  }

  const confirmMessage =
    changedItems.length > 1 ? (
      <div className="space-y-1.5">
        <p className="font-semibold">{s.confirmBothTitle}</p>
        <ul className="list-disc list-inside space-y-0.5 text-xs">
          {changedItems.map((item) => (
            <li key={item.key}>
              {item.label}: <strong>{item.nextOn ? s.badgeOn : s.badgeOff}</strong>
            </li>
          ))}
        </ul>
      </div>
    ) : changedItems.length === 1 ? (
      <p className="font-semibold">{changedItems[0]!.singlePrompt}</p>
    ) : (
      <p className="font-semibold">{s.confirmBothTitle}</p>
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
        {FEATURE_FLAG_NAMES.map((name, idx) => {
          const pres = ADMIN_FLAG_PRESENTATION[name];
          const checked = draftFlags[name];
          return (
            <SwitchRow
              key={name}
              id={idx === 0 ? firstFlagSwitchId : undefined}
              testId={pres.switchTestId}
              checked={checked}
              disabled={switchesDisabled}
              onChange={(next) => {
                setDraftFlags((prev) => ({ ...prev, [name]: next }));
                setConfirmOpen(false);
                setSavedRevisionNotice(null);
                setSaveError(null);
              }}
              label={
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  {pres.iconKind === 'snowflake' && (
                    <SnowflakeIcon className="h-4 w-4 shrink-0 text-[var(--rm-muted)]" />
                  )}
                  <span>{s[pres.flagsTitleKey]}</span>
                  <Badge
                    variant={checked ? 'primary' : 'neutral'}
                    icon={
                      checked ? (
                        <CheckIcon className="h-3 w-3 shrink-0" />
                      ) : (
                        <CloseIcon className="h-3 w-3 shrink-0" />
                      )
                    }
                    data-testid={pres.badgeTestId}
                  >
                    {checked ? s.badgeOn : s.badgeOff}
                  </Badge>
                </span>
              }
              description={s[pres.flagsDescKey]}
            />
          );
        })}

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
                icon={
                  draftAllowUrlOverrides ? (
                    <CheckIcon className="h-3 w-3 shrink-0" />
                  ) : (
                    <CloseIcon className="h-3 w-3 shrink-0" />
                  )
                }
                data-testid="admin-flag-allow-url-badge"
              >
                {draftAllowUrlOverrides ? s.badgeOn : s.badgeOff}
              </Badge>
            </span>
          }
          description={s.allowUrlDesc}
        />

        {onSwitchToLinksTab && (
          <div className="pt-0.5">
            <Button
              variant="secondary"
              size="xs"
              data-testid="admin-flags-open-links-btn"
              onClick={onSwitchToLinksTab}
            >
              {s.createInLinksBtn}
            </Button>
          </div>
        )}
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
          focusAfterConfirmRef={casConflict ? reloadConflictBtnRef : firstSwitchBtnRef}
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
