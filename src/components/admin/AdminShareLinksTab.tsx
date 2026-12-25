import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  FEATURE_FLAG_NAMES,
  FEATURE_FLAG_REGISTRY,
  buildSiteVariantUrl,
  formatFlagOverrideValue,
  useFeatureFlags,
  type FeatureFlagName,
  type FeatureFlagOverrides,
} from '../../flags';
import { useAsyncAction } from '../../hooks/useAsyncAction';
import { getAdminFlagsStrings } from '../../i18n/adminFlagsStrings';
import { resolveBrandName } from '../../i18n/brandName';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import {
  buildInviteUrl,
  extractKnownBrandBasePath,
  parsePastedInviteInput,
} from '../../sync/hashRouter';
import {
  Badge,
  Button,
  Callout,
  Card,
  CopyButton,
  copyTextWithFallback,
  ErrorCircleIcon,
  InfoCircleIcon,
  SegmentedControl,
  ShareIcon,
  SnowflakeIcon,
  type CopyActionResult,
} from '../ui';
import { ADMIN_FLAG_PRESENTATION } from './adminFlagPresentation';

export interface AdminShareLinksTabProps {
  onSwitchToFlagsTab: () => void;
}

type ShareLinkKind = 'site' | 'invite';
type FlagOverrideChoice = 'global' | 'on' | 'off';
type OverridesSource = 'none' | 'manual' | 'pasted';

interface PastedOverrideNotice {
  kind: 'loaded' | 'kept';
  flags: FeatureFlagOverrides;
  label: string;
}

function formatOverridesLabel(overrides: FeatureFlagOverrides): string {
  const parts: string[] = [];
  for (const name of FEATURE_FLAG_NAMES) {
    if (
      FEATURE_FLAG_REGISTRY[name].allowUrlOverride &&
      Object.prototype.hasOwnProperty.call(overrides, name) &&
      typeof overrides[name] === 'boolean'
    ) {
      parts.push(
        `${FEATURE_FLAG_REGISTRY[name].urlKey}=${formatFlagOverrideValue(overrides[name]!)}`,
      );
    }
  }
  return parts.join(', ');
}

function areOverridesEqual(a: FeatureFlagOverrides, b: FeatureFlagOverrides): boolean {
  for (const name of FEATURE_FLAG_NAMES) {
    const av = Object.prototype.hasOwnProperty.call(a, name) ? a[name] : undefined;
    const bv = Object.prototype.hasOwnProperty.call(b, name) ? b[name] : undefined;
    if (av !== bv) return false;
  }
  return true;
}

function isDeployedBrandBasePath(pathname: string | undefined): boolean {
  if (!pathname) return false;
  const normalized = pathname.endsWith('/') ? pathname : `${pathname}/`;
  return normalized === '/rozdelmudro/' || normalized === '/financesplit/';
}

export function AdminShareLinksTab({ onSwitchToFlagsTab }: AdminShareLinksTabProps) {
  const { locale, t } = useI18n();
  const s = getAdminFlagsStrings(locale);
  const uxs = getUxLayerStrings(locale);
  const { allowUrlOverrides, remoteConfig, isFetchingFlags, refreshFlags } = useFeatureFlags();

  const overridableFlags = useMemo(
    () => FEATURE_FLAG_NAMES.filter((name) => FEATURE_FLAG_REGISTRY[name].allowUrlOverride),
    [],
  );

  const [linkKind, setLinkKind] = useState<ShareLinkKind>('site');
  const [overrides, setOverrides] = useState<FeatureFlagOverrides>({});
  const [pastedInvite, setPastedInvite] = useState<string>('');
  const [showInvalidInviteError, setShowInvalidInviteError] = useState<boolean>(false);
  const [clipboardError, setClipboardError] = useState<string | null>(null);
  const [pasteNotice, setPasteNotice] = useState<PastedOverrideNotice | null>(null);
  const [retryFailedNotice, setRetryFailedNotice] = useState<string>('');
  const [lastShareUsedNative, setLastShareUsedNative] = useState<boolean>(false);
  const pasteAction = useAsyncAction();
  const retryFlagsAction = useAsyncAction();
  const inviteInputRef = useRef<HTMLInputElement | null>(null);
  const overridesRef = useRef<FeatureFlagOverrides>({});
  const overridesSourceRef = useRef<OverridesSource>('none');
  const lastPastedFlagsKeyRef = useRef<string>('');
  const pendingFocusIdRef = useRef<string | null>(null);
  const baseId = useId();
  const inviteInputId = `${baseId}-invite-input`;
  const inviteErrorId = `${baseId}-invite-error`;
  const firstFlagGlobalRadioId = overridableFlags[0]
    ? `${baseId}-flag-${overridableFlags[0]}-global`
    : undefined;

  // Focus target radio after React commits updated aria-checked / tabIndex / callout unmount state
  useEffect(() => {
    const targetId = pendingFocusIdRef.current;
    if (targetId && typeof document !== 'undefined') {
      pendingFocusIdRef.current = null;
      document.getElementById(targetId)?.focus();
    }
  }, [overrides, pasteNotice, remoteConfig]);

  const overrideCount = useMemo(
    () =>
      overridableFlags.filter(
        (name) =>
          Object.prototype.hasOwnProperty.call(overrides, name) &&
          typeof overrides[name] === 'boolean',
      ).length,
    [overridableFlags, overrides],
  );

  const parsedInvite = useMemo(() => {
    const trimmed = pastedInvite.trim();
    if (!trimmed) return null;
    return parsePastedInviteInput(trimmed);
  }, [pastedInvite]);

  const generated = useMemo(() => {
    const loc = typeof window !== 'undefined' ? window.location : undefined;
    if (linkKind === 'site') {
      return {
        valid: true,
        empty: false,
        url: buildSiteVariantUrl(overrides, loc),
      };
    }
    const trimmed = pastedInvite.trim();
    if (!trimmed) {
      return { valid: false, empty: true, url: '' };
    }
    if (!parsedInvite) {
      return { valid: false, empty: false, url: '' };
    }
    const matchedBasePath = extractKnownBrandBasePath(trimmed);
    const shouldPreserveMatchedBasePath =
      matchedBasePath !== null && isDeployedBrandBasePath(loc?.pathname);
    const effectiveLoc =
      shouldPreserveMatchedBasePath && loc
        ? { origin: loc.origin, pathname: matchedBasePath }
        : loc;
    return {
      valid: true,
      empty: false,
      url: buildInviteUrl(parsedInvite.tripId, parsedInvite.inviteSecret, effectiveLoc, {
        flagOverrides: overrides,
        expenseId: parsedInvite.pendingExpenseId,
      }),
    };
  }, [linkKind, overrides, parsedInvite, pastedInvite]);

  const isInviteInvalidVisible =
    linkKind === 'invite' && !generated.valid && !generated.empty && showInvalidInviteError;

  function commitOverrides(nextOverrides: FeatureFlagOverrides, nextSource: OverridesSource) {
    overridesRef.current = nextOverrides;
    overridesSourceRef.current = nextSource;
    setOverrides(nextOverrides);
  }

  function applyInviteInput(rawValue: string, isExplicitPaste: boolean) {
    // Collapse multi-line chat pastes to spaces so single-line <input> edits never glue trailing text onto ?k=
    const nextValue = rawValue.replace(/\s*[\r\n]+\s*/g, ' ');
    setPastedInvite(nextValue);
    setClipboardError(null);
    const trimmed = nextValue.trim();
    if (!trimmed) {
      setShowInvalidInviteError(false);
      setPasteNotice(null);
      lastPastedFlagsKeyRef.current = '';
      if (overridesSourceRef.current === 'pasted') {
        commitOverrides({}, 'none');
      }
      return;
    }

    const parsed = parsePastedInviteInput(trimmed);
    if (!parsed) {
      setPasteNotice(null);
      lastPastedFlagsKeyRef.current = '';
      if (isExplicitPaste) {
        setShowInvalidInviteError(true);
      }
      return;
    }

    setShowInvalidInviteError(false);
    const pastedOverrides = parsed.flagOverrides;
    if (!pastedOverrides || Object.keys(pastedOverrides).length === 0) {
      setPasteNotice(null);
      lastPastedFlagsKeyRef.current = '';
      if (overridesSourceRef.current === 'pasted') {
        commitOverrides({}, 'none');
      }
      return;
    }

    const label = formatOverridesLabel(pastedOverrides);
    const dedupeKey = `${parsed.tripId}:${label}`;
    if (!label || (!isExplicitPaste && dedupeKey === lastPastedFlagsKeyRef.current)) {
      return;
    }
    lastPastedFlagsKeyRef.current = dedupeKey;

    if (overridesSourceRef.current !== 'manual') {
      commitOverrides({ ...pastedOverrides }, 'pasted');
      setPasteNotice({ kind: 'loaded', flags: { ...pastedOverrides }, label });
    } else if (!areOverridesEqual(overridesRef.current, pastedOverrides)) {
      setPasteNotice({ kind: 'kept', flags: { ...pastedOverrides }, label });
    } else {
      setPasteNotice(null);
    }
  }

  function handleFlagChoiceChange(name: FeatureFlagName, next: FlagOverrideChoice) {
    const prev = overridesRef.current[name];
    const prevChoice: FlagOverrideChoice =
      typeof prev === 'boolean' ? (prev ? 'on' : 'off') : 'global';
    if (prevChoice === next) return;

    const updated: FeatureFlagOverrides = { ...overridesRef.current };
    if (next === 'global') {
      delete updated[name];
    } else {
      updated[name] = next === 'on';
    }
    const nextCount = Object.keys(updated).length;
    commitOverrides(updated, nextCount > 0 ? 'manual' : 'none');
    setPasteNotice(null);
  }

  function handleResetOverrides() {
    if (firstFlagGlobalRadioId) {
      pendingFocusIdRef.current = firstFlagGlobalRadioId;
    }
    commitOverrides({}, 'none');
    setPasteNotice(null);
  }

  function handleReplaceWithPastedOverrides() {
    if (!pasteNotice) return;
    const nextFlags = { ...pasteNotice.flags };
    const firstOverriddenFlag = overridableFlags.find(
      (name) =>
        Object.prototype.hasOwnProperty.call(nextFlags, name) &&
        typeof nextFlags[name] === 'boolean',
    );
    if (firstOverriddenFlag) {
      pendingFocusIdRef.current = `${baseId}-flag-${firstOverriddenFlag}-${
        nextFlags[firstOverriddenFlag] ? 'on' : 'off'
      }`;
    } else if (firstFlagGlobalRadioId) {
      pendingFocusIdRef.current = firstFlagGlobalRadioId;
    }
    commitOverrides(nextFlags, 'pasted');
    setPasteNotice({ ...pasteNotice, kind: 'loaded' });
  }

  async function handleRetryFlags() {
    setRetryFailedNotice('');
    await retryFlagsAction.run(async ({ isCurrent }) => {
      const latest = await refreshFlags({ force: true });
      if (!isCurrent()) return;
      if (latest) {
        if (firstFlagGlobalRadioId && typeof document !== 'undefined') {
          document.getElementById(firstFlagGlobalRadioId)?.focus();
        }
      } else {
        setRetryFailedNotice(s.flagsLoadErrorText);
      }
    });
  }

  async function handlePasteClipboard() {
    setClipboardError(null);
    await pasteAction.run(async ({ isCurrent }) => {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
          const text = await navigator.clipboard.readText();
          if (!isCurrent()) return;
          if (text && text.trim()) {
            applyInviteInput(text.trim(), true);
            return;
          }
          setClipboardError(s.clipboardEmptyErr);
          return;
        }
        if (isCurrent()) {
          setClipboardError(s.clipboardFailedErr);
        }
      } catch {
        if (isCurrent()) {
          setClipboardError(s.clipboardFailedErr);
        }
      }
    });
  }

  async function handleCopyGenerated(): Promise<CopyActionResult> {
    if (!generated.valid || !generated.url) return 'failed';
    const ok = await copyTextWithFallback(generated.url);
    return ok ? 'copied' : 'failed';
  }

  async function handleShareGenerated(): Promise<CopyActionResult> {
    if (!generated.valid || !generated.url) return 'failed';
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: resolveBrandName(t.appName),
          url: generated.url,
        });
        setLastShareUsedNative(true);
        return 'copied';
      } catch (err: unknown) {
        if (
          typeof err === 'object' &&
          err !== null &&
          (err as { name?: unknown }).name === 'AbortError'
        ) {
          return 'cancelled';
        }
      }
    }
    setLastShareUsedNative(false);
    const ok = await copyTextWithFallback(generated.url);
    return ok ? 'copied' : 'failed';
  }

  const summaryText =
    overrideCount === 0
      ? s.noOverridesSummary
      : allowUrlOverrides
        ? s.overridesCountSummary(overrideCount)
        : s.overridesCountDisabledSummary(overrideCount);

  const showTestingHint = generated.valid && overrideCount > 0 && allowUrlOverrides;
  const inviteOnExtraHints =
    showTestingHint && linkKind === 'invite'
      ? overridableFlags
          .map((name) => {
            const hintKey = ADMIN_FLAG_PRESENTATION[name].inviteOnHintKey;
            return hintKey && overrides[name] === true ? s[hintKey] : null;
          })
          .filter((hint): hint is string => hint !== null)
      : [];

  return (
    <Card padding="md" data-testid="admin-share-links-panel" className="space-y-4">
      <h3 className="text-sm sm:text-base font-bold text-[var(--rm-text)]">{s.linksHeading}</h3>

      <div role="status" aria-live="polite" className="sr-only">
        {retryFailedNotice}
      </div>

      {remoteConfig === null && (!isFetchingFlags || retryFlagsAction.isBusy) && (
        <Callout
          variant="neutral"
          size="xs"
          data-testid="admin-links-not-loaded-callout"
          actions={
            <Button
              variant="secondary"
              size="xs"
              busy={retryFlagsAction.isBusy}
              data-testid="admin-links-retry-flags-btn"
              onClick={() => void handleRetryFlags()}
            >
              {s.flagsRetryBtn}
            </Button>
          }
        >
          {s.flagsLoadErrorText}
        </Callout>
      )}

      {!allowUrlOverrides && (
        <Callout
          variant={overrideCount > 0 ? 'warning' : 'neutral'}
          size="xs"
          data-testid="admin-links-overrides-disabled-callout"
          actions={
            <Button
              variant="secondary"
              size="xs"
              data-testid="admin-links-enable-flags-btn"
              onClick={onSwitchToFlagsTab}
            >
              {s.enableInFlagsBtn}
            </Button>
          }
        >
          {s.urlDisabledWarn}
        </Callout>
      )}

      <div className="space-y-1.5">
        <div className="text-xs font-bold text-[var(--rm-text)]">{s.fieldLinkType}</div>
        <SegmentedControl<ShareLinkKind>
          role="radiogroup"
          columns={2}
          size="sm"
          ariaLabel={s.fieldLinkType}
          testId="admin-links-kind-control"
          value={linkKind}
          onChange={(next) => {
            setLinkKind(next);
            setClipboardError(null);
          }}
          options={[
            { value: 'site', label: s.linkSiteOption, testId: 'admin-links-kind-site' },
            { value: 'invite', label: s.linkInviteOption, testId: 'admin-links-kind-invite' },
          ]}
        />
      </div>

      {linkKind === 'invite' && (
        <div className="space-y-2">
          <label
            htmlFor={inviteInputId}
            className="block text-xs font-bold text-[var(--rm-text)]"
          >
            {s.fieldInviteInput}
          </label>
          <input
            ref={inviteInputRef}
            id={inviteInputId}
            type="text"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={isInviteInvalidVisible || undefined}
            aria-describedby={clipboardError || isInviteInvalidVisible ? inviteErrorId : undefined}
            value={pastedInvite}
            onChange={(e) => applyInviteInput(e.target.value, false)}
            onPaste={(e) => {
              const pasted = e.clipboardData?.getData('text');
              if (typeof pasted !== 'string' || pasted.length === 0) return;
              const target = e.currentTarget;
              const isEmptyOrFullySelected =
                pastedInvite.length === 0 ||
                (target.selectionStart === 0 && target.selectionEnd === pastedInvite.length);
              if (isEmptyOrFullySelected || parsePastedInviteInput(pasted) !== null) {
                e.preventDefault();
                applyInviteInput(pasted, true);
              }
            }}
            onBlur={() => {
              if (pastedInvite.trim().length > 0 && !parsedInvite) {
                setShowInvalidInviteError(true);
              }
            }}
            placeholder={s.invitePlaceholder}
            data-testid="admin-links-invite-input"
            className="w-full min-w-0 min-h-[44px] px-3 py-2 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base font-mono"
          />
          {/* Permanently reserved error slot prevents blur-time layout shifts from swallowing clicks */}
          <div className="min-h-[2.75rem] flex items-start">
            {clipboardError ? (
              <p
                id={inviteErrorId}
                role="alert"
                data-testid="admin-links-clipboard-error"
                className="inline-flex items-start gap-1.5 text-xs font-medium text-[var(--rm-neg)] leading-snug break-words"
              >
                <ErrorCircleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{clipboardError}</span>
              </p>
            ) : isInviteInvalidVisible ? (
              <p
                id={inviteErrorId}
                role="alert"
                data-testid="admin-links-invalid-error"
                className="inline-flex items-start gap-1.5 text-xs font-medium text-[var(--rm-neg)] leading-snug break-words"
              >
                <ErrorCircleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{s.invalidInviteErr}</span>
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              busy={pasteAction.isBusy}
              busyLabel={s.busyPastingLabel}
              data-testid="admin-links-paste-btn"
              onClick={() => void handlePasteClipboard()}
            >
              {s.pasteFromClipboardBtn}
            </Button>
            {pastedInvite.length > 0 && (
              <Button
                variant="subtle"
                size="sm"
                disabled={pasteAction.isBusy}
                data-testid="admin-links-clear-btn"
                onClick={() => {
                  setPastedInvite('');
                  setShowInvalidInviteError(false);
                  setClipboardError(null);
                  setPasteNotice(null);
                  lastPastedFlagsKeyRef.current = '';
                  if (overridesSourceRef.current === 'pasted') {
                    commitOverrides({}, 'none');
                  }
                  inviteInputRef.current?.focus();
                }}
              >
                {s.clearInputBtn}
              </Button>
            )}
          </div>
          {/* Pre-mounted polite live region keeps screen-reader announcements reliable while keeping action button outside role="status" */}
          <div
            className={
              pasteNotice
                ? 'rounded-lg border border-[var(--rm-diff-border)] bg-[var(--rm-diff-bg)] text-[var(--rm-diff-fg)] px-3 py-2 text-xs space-y-2'
                : 'sr-only'
            }
          >
            <div
              role="status"
              aria-live="polite"
              data-testid={pasteNotice ? 'admin-links-pasted-overrides-notice' : undefined}
              className="flex items-start gap-2"
            >
              {pasteNotice && <InfoCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />}
              <span className="min-w-0 flex-1 break-words">
                {pasteNotice
                  ? pasteNotice.kind === 'loaded'
                    ? s.pastedOverridesLoadedNotice(pasteNotice.label)
                    : s.pastedOverridesKeptNotice(pasteNotice.label)
                  : ''}
              </span>
            </div>
            {pasteNotice?.kind === 'kept' && (
              <div>
                <Button
                  variant="secondary"
                  size="xs"
                  data-testid="admin-links-load-pasted-btn"
                  onClick={handleReplaceWithPastedOverrides}
                >
                  {s.loadPastedOverridesBtn}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {overridableFlags.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-xs font-bold text-[var(--rm-text)]">{s.fieldFlagOverrides}</div>
          <div className="divide-y divide-[var(--rm-border)] border-y border-[var(--rm-border)]">
            {overridableFlags.map((name) => {
              const def = FEATURE_FLAG_REGISTRY[name];
              const pres = ADMIN_FLAG_PRESENTATION[name];
              const current: FlagOverrideChoice =
                Object.prototype.hasOwnProperty.call(overrides, name) &&
                typeof overrides[name] === 'boolean'
                  ? overrides[name]
                    ? 'on'
                    : 'off'
                  : 'global';
              const isOverridden = current !== 'global';
              const liveGlobalOn: boolean | null =
                remoteConfig !== null ? remoteConfig.flags[name] === true : null;
              const liveGlobalLine =
                liveGlobalOn === null
                  ? s.globalNotLoadedText
                  : liveGlobalOn
                    ? s.globalIsOnText
                    : s.globalIsOffText;

              const titleId = `${baseId}-flag-${name}-title`;
              const metaId = `${baseId}-flag-${name}-meta`;

              return (
                <div
                  key={name}
                  data-testid={`admin-links-flag-row-${name}`}
                  className="py-3 flex flex-col gap-2 min-[680px]:grid min-[680px]:grid-cols-[minmax(0,1fr)_20rem] min-[680px]:items-center min-[680px]:gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span
                        id={titleId}
                        className="text-sm font-semibold text-[var(--rm-text)] inline-flex items-center gap-1.5 break-words"
                      >
                        {pres.iconKind === 'snowflake' && (
                          <SnowflakeIcon className="h-4 w-4 shrink-0 text-[var(--rm-muted)]" />
                        )}
                        <span>{s[pres.shortTitleKey]}</span>
                      </span>
                      {isOverridden ? (
                        <Badge
                          variant="info"
                          className="font-mono"
                          data-testid={`admin-links-flag-${name}-active-chip`}
                        >
                          {`${def.urlKey}=${current}`}
                        </Badge>
                      ) : (
                        <code className="font-mono text-[11px] text-[var(--rm-muted)]">
                          {def.urlKey}
                        </code>
                      )}
                    </div>
                    <p
                      id={metaId}
                      className="text-xs text-[var(--rm-muted)] leading-snug break-words"
                    >
                      <span className="font-medium text-[var(--rm-text)]">{liveGlobalLine}</span>{' '}
                      {s[pres.linkCaveatKey]}
                    </p>
                  </div>

                  <SegmentedControl<FlagOverrideChoice>
                    role="radiogroup"
                    columns={3}
                    size="sm"
                    ariaLabelledBy={titleId}
                    ariaDescribedBy={metaId}
                    testId={`admin-links-flag-${name}-control`}
                    value={current}
                    onChange={(next) => handleFlagChoiceChange(name, next)}
                    options={[
                      {
                        value: 'global',
                        id: `${baseId}-flag-${name}-global`,
                        label: s.overrideGlobalOption,
                        ariaLabel: s.overrideGlobalOptionAria(liveGlobalOn),
                        testId: `admin-links-flag-${name}-global`,
                      },
                      {
                        value: 'on',
                        id: `${baseId}-flag-${name}-on`,
                        label: s.badgeOn,
                        testId: `admin-links-flag-${name}-on`,
                      },
                      {
                        value: 'off',
                        id: `${baseId}-flag-${name}-off`,
                        label: s.badgeOff,
                        testId: `admin-links-flag-${name}-off`,
                      },
                    ]}
                  />
                </div>
              );
            })}
          </div>

          <div className="mt-1.5 min-h-[44px] flex flex-wrap items-center justify-between gap-2">
            <p
              role="status"
              aria-live="polite"
              data-testid="admin-links-overrides-summary"
              className="text-xs text-[var(--rm-muted)]"
            >
              {summaryText}
            </p>
            {overrideCount > 0 && (
              <Button
                variant="subtle"
                size="xs"
                data-testid="admin-links-reset-overrides-btn"
                onClick={handleResetOverrides}
              >
                {s.resetOverridesBtn}
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="text-xs font-bold text-[var(--rm-text)]">{s.fieldOutput}</div>
        <div className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] p-3 space-y-2.5">
          {generated.valid ? (
            <code
              data-testid="admin-links-generated-url"
              className="block text-xs font-mono text-[var(--rm-text)] break-all"
            >
              {generated.url}
            </code>
          ) : (
            <p
              data-testid="admin-links-generated-url"
              className="text-xs text-[var(--rm-muted)]"
            >
              {generated.empty ? s.emptyInviteOutputHint : s.invalidInviteOutputHint}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <CopyButton
              onCopy={handleCopyGenerated}
              label={s.copyLinkBtn}
              copiedLabel={s.copiedLinkBtn}
              failedLabel={uxs.copyFailedLabel}
              variant="primary"
              size="sm"
              disabled={!generated.valid}
              testId="admin-links-copy-btn"
            />
            <CopyButton
              onCopy={handleShareGenerated}
              label={s.shareLinkBtn}
              copiedLabel={lastShareUsedNative ? s.sharedLinkBtn : s.copiedLinkBtn}
              failedLabel={uxs.copyFailedLabel}
              variant="secondary"
              size="sm"
              disabled={!generated.valid}
              idleIcon={<ShareIcon className="h-4 w-4 shrink-0" />}
              testId="admin-links-share-btn"
            />
          </div>
          {showTestingHint && (
            <p
              data-testid="admin-links-testing-hint"
              className="text-xs text-[var(--rm-muted)] leading-snug"
            >
              {inviteOnExtraHints.length > 0
                ? `${s.testingHint} ${inviteOnExtraHints.join(' ')}`
                : s.testingHint}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
