import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { isForbiddenObjectKey } from '../../domain/math';
import { buildRevolutProfileUrl } from '../../domain/payments/validators';
import type { SavedPaymentTemplate } from '../../domain/types';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getPaymentStrings } from '../../i18n/paymentStrings';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { isTripEligibleForGlobalPaymentSync, type SessionMode } from '../../sync/SyncContext';
import type { TripWorkspace } from '../../sync/types';
import {
  arePaymentTemplatesEqual,
  formatIbanGroups,
  hasAnyPaymentField,
  PaymentFieldsForm,
  type PaymentFieldsValues,
} from '../shared/PaymentFieldsForm';
import {
  Button,
  Callout,
  Card,
  CheckIcon,
  CopyButton,
  ExternalLinkIcon,
  InlineConfirm,
} from '../ui';

export interface GlobalPaymentCardProps {
  cardRef?: RefObject<HTMLDivElement | null>;
  autoExpandEmpty?: boolean;
  savedPaymentTemplate: SavedPaymentTemplate;
  activeWorkspace: TripWorkspace | null;
  currentUid?: string;
  isAnonymous: boolean;
  sessionMode?: SessionMode;
  supportsAccountLinking: boolean;
  wipeResetCount: number;
  onSaveSavedPaymentTemplate: (tpl: SavedPaymentTemplate) => Promise<SavedPaymentTemplate>;
  onSyncGlobalPaymentsToActiveTrips: (
    nextTemplate: SavedPaymentTemplate,
    previousTemplate: SavedPaymentTemplate,
  ) => Promise<{
    updatedCount: number;
    preservedCustomCount: number;
    skippedUnprotectedCount?: number;
  }>;
  onApplySavedPaymentsToActiveTrips: (tpl: SavedPaymentTemplate) => Promise<number>;
  onOpenCreateAccount: () => void;
}

export function GlobalPaymentCard({
  cardRef,
  autoExpandEmpty = false,
  savedPaymentTemplate,
  activeWorkspace,
  currentUid,
  isAnonymous,
  sessionMode,
  supportsAccountLinking,
  wipeResetCount,
  onSaveSavedPaymentTemplate,
  onSyncGlobalPaymentsToActiveTrips,
  onApplySavedPaymentsToActiveTrips,
  onOpenCreateAccount,
}: GlobalPaymentCardProps) {
  const { locale, t } = useI18n();
  const ps = getPaymentStrings(locale);
  const uxs = getUxLayerStrings(locale);

  const isNoSession = sessionMode === 'noSession';
  const hasSavedPayments = hasAnyPaymentField(savedPaymentTemplate);

  const [isEditingPayments, setIsEditingPayments] = useState<boolean>(() => Boolean(autoExpandEmpty));
  const userTouchedPaymentFormRef = useRef<boolean>(false);
  const editPaymentsBtnRef = useRef<HTMLButtonElement | null>(null);
  const setupPaymentsBtnRef = useRef<HTMLButtonElement | null>(null);

  const [fields, setFields] = useState<PaymentFieldsValues>({
    iban: savedPaymentTemplate.iban ?? '',
    holderName: savedPaymentTemplate.holderName ?? '',
    bic: savedPaymentTemplate.bic ?? '',
    revtag: savedPaymentTemplate.revtag ?? '',
    twintPhone: savedPaymentTemplate.twintPhone ?? '',
  });
  const [seededTemplate, setSeededTemplate] = useState<PaymentFieldsValues>(() => ({
    iban: savedPaymentTemplate.iban ?? '',
    holderName: savedPaymentTemplate.holderName ?? '',
    bic: savedPaymentTemplate.bic ?? '',
    revtag: savedPaymentTemplate.revtag ?? '',
    twintPhone: savedPaymentTemplate.twintPhone ?? '',
  }));
  const [globalPaymentAction, setGlobalPaymentAction] = useState<'save' | 'clear' | null>(null);
  const globalPaymentBusy = globalPaymentAction !== null;
  const globalPaymentInFlightRef = useRef(false);
  const [applyingAllTrips, setApplyingAllTrips] = useState<boolean>(false);
  const applyingAllTripsInFlightRef = useRef(false);
  const [preservedCustomTripsCount, setPreservedCustomTripsCount] = useState<number>(0);
  const [skippedUnprotectedTripsCount, setSkippedUnprotectedTripsCount] = useState<number>(0);
  const [globalPaymentNotice, setGlobalPaymentNotice] = useState<string | null>(null);
  const [globalPaymentError, setGlobalPaymentError] = useState<string | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState<boolean>(false);
  const [applyAllConfirmOpen, setApplyAllConfirmOpen] = useState<boolean>(false);
  const [showPaymentSyncNudge, setShowPaymentSyncNudge] = useState<boolean>(false);

  const savedPaymentsSyncKey = [
    savedPaymentTemplate.iban ?? '',
    savedPaymentTemplate.holderName ?? '',
    savedPaymentTemplate.bic ?? '',
    savedPaymentTemplate.revtag ?? '',
    savedPaymentTemplate.twintPhone ?? '',
  ].join('::');

  useEffect(() => {
    if (autoExpandEmpty && !isNoSession) {
      setIsEditingPayments(true);
    }
  }, [autoExpandEmpty, isNoSession]);

  const isDraftDirtyRef = useRef<boolean>(false);
  const isDraftDirty = isEditingPayments && !arePaymentTemplatesEqual(fields, seededTemplate);
  isDraftDirtyRef.current = isDraftDirty;

  useEffect(() => {
    if (isDraftDirtyRef.current) {
      return;
    }
    const nextFields: PaymentFieldsValues = {
      iban: savedPaymentTemplate.iban ?? '',
      holderName: savedPaymentTemplate.holderName ?? '',
      bic: savedPaymentTemplate.bic ?? '',
      revtag: savedPaymentTemplate.revtag ?? '',
      twintPhone: savedPaymentTemplate.twintPhone ?? '',
    };
    setFields(nextFields);
    setSeededTemplate(nextFields);
    if (!userTouchedPaymentFormRef.current && !autoExpandEmpty) {
      setIsEditingPayments(false);
    }
  }, [
    autoExpandEmpty,
    hasSavedPayments,
    savedPaymentsSyncKey,
    savedPaymentTemplate.bic,
    savedPaymentTemplate.holderName,
    savedPaymentTemplate.iban,
    savedPaymentTemplate.revtag,
    savedPaymentTemplate.twintPhone,
  ]);

  useEffect(() => {
    if (wipeResetCount === 0) return;
    const emptyFields: PaymentFieldsValues = {
      iban: '',
      holderName: '',
      bic: '',
      revtag: '',
      twintPhone: '',
    };
    setFields(emptyFields);
    setSeededTemplate(emptyFields);
    setGlobalPaymentNotice(null);
    setGlobalPaymentError(null);
    setPreservedCustomTripsCount(0);
    setSkippedUnprotectedTripsCount(0);
    setClearConfirmOpen(false);
    setApplyAllConfirmOpen(false);
    setShowPaymentSyncNudge(false);
    userTouchedPaymentFormRef.current = false;
    setIsEditingPayments(false);
  }, [wipeResetCount]);

  useEffect(() => {
    if (!isEditingPayments) {
      setClearConfirmOpen(false);
    }
  }, [isEditingPayments]);

  const activeWsEligibleForSync = Boolean(
    activeWorkspace &&
      (!supportsAccountLinking ||
        !currentUid ||
        isTripEligibleForGlobalPaymentSync(activeWorkspace, currentUid, true)),
  );
  const activeWsMyProfile =
    activeWorkspace &&
    activeWsEligibleForSync &&
    !activeWorkspace.trip.isSettled &&
    activeWorkspace.myMemberId &&
    !isForbiddenObjectKey(activeWorkspace.myMemberId) &&
    Object.prototype.hasOwnProperty.call(
      activeWorkspace.paymentProfiles,
      activeWorkspace.myMemberId,
    )
      ? activeWorkspace.paymentProfiles[activeWorkspace.myMemberId]
      : undefined;

  const activeWsHasCustomOverride = Boolean(
    activeWsMyProfile?.configuredByOwner === true &&
      (activeWsMyProfile.iban ||
        activeWsMyProfile.holderName ||
        activeWsMyProfile.bic ||
        activeWsMyProfile.revtag ||
        activeWsMyProfile.twintPhone) &&
      ((activeWsMyProfile.iban ?? '') !== (savedPaymentTemplate.iban ?? '') ||
        (activeWsMyProfile.holderName ?? '') !== (savedPaymentTemplate.holderName ?? '') ||
        (activeWsMyProfile.bic ?? '') !== (savedPaymentTemplate.bic ?? '') ||
        (activeWsMyProfile.revtag ?? '') !== (savedPaymentTemplate.revtag ?? '') ||
        (activeWsMyProfile.twintPhone ?? '') !== (savedPaymentTemplate.twintPhone ?? '')),
  );

  const effectiveCustomTripsCount = Math.max(
    preservedCustomTripsCount,
    activeWsHasCustomOverride ? 1 : 0,
  );

  const hasFormOrSavedGlobalPayments = Boolean(
    fields.iban.trim() ||
      fields.holderName.trim() ||
      fields.bic.trim() ||
      fields.revtag.trim() ||
      fields.twintPhone.trim() ||
      hasSavedPayments,
  );

  const canShowApplyAllConfirm = effectiveCustomTripsCount > 0 && hasFormOrSavedGlobalPayments;

  useEffect(() => {
    if (!canShowApplyAllConfirm) {
      setApplyAllConfirmOpen(false);
    }
  }, [canShowApplyAllConfirm]);

  const cleanSavedIban = (savedPaymentTemplate.iban ?? '').replace(/[\s-]+/g, '').toUpperCase();
  const isPaymentFormDirty =
    isEditingPayments &&
    (!arePaymentTemplatesEqual(fields, savedPaymentTemplate) || isDraftDirty);
  const hasRemoteTemplateUpdate =
    isEditingPayments && isDraftDirty && !arePaymentTemplatesEqual(savedPaymentTemplate, seededTemplate);

  function handleLoadLatestGlobalPayments() {
    const latestFields: PaymentFieldsValues = {
      iban: savedPaymentTemplate.iban ?? '',
      holderName: savedPaymentTemplate.holderName ?? '',
      bic: savedPaymentTemplate.bic ?? '',
      revtag: savedPaymentTemplate.revtag ?? '',
      twintPhone: savedPaymentTemplate.twintPhone ?? '',
    };
    setFields(latestFields);
    setSeededTemplate(latestFields);
    setGlobalPaymentError(null);
  }

  function handleFieldsChange(patch: Partial<PaymentFieldsValues>) {
    userTouchedPaymentFormRef.current = true;
    setFields((prev) => ({ ...prev, ...patch }));
    setGlobalPaymentError(null);
  }

  async function handleSaveGlobalPayments(e: FormEvent) {
    e.preventDefault();
    if (
      globalPaymentInFlightRef.current ||
      applyingAllTripsInFlightRef.current ||
      globalPaymentBusy ||
      applyingAllTrips ||
      isNoSession
    ) {
      return;
    }
    const previousTemplate = savedPaymentTemplate;
    globalPaymentInFlightRef.current = true;
    setGlobalPaymentAction('save');
    setApplyAllConfirmOpen(false);
    setGlobalPaymentError(null);
    setGlobalPaymentNotice(null);
    try {
      const saved = await onSaveSavedPaymentTemplate(fields);
      const savedFields: PaymentFieldsValues = {
        iban: saved.iban ?? '',
        holderName: saved.holderName ?? '',
        bic: saved.bic ?? '',
        revtag: saved.revtag ?? '',
        twintPhone: saved.twintPhone ?? '',
      };
      setFields(savedFields);
      setSeededTemplate(savedFields);
      if (Object.keys(saved).length === 0) {
        setPreservedCustomTripsCount(0);
        setSkippedUnprotectedTripsCount(0);
        setGlobalPaymentNotice(uxs.globalPaymentsClearedNotice);
        setShowPaymentSyncNudge(false);
        userTouchedPaymentFormRef.current = false;
        setIsEditingPayments(false);
        setTimeout(() => {
          setupPaymentsBtnRef.current?.focus();
        }, 0);
      } else {
        const syncRes = await onSyncGlobalPaymentsToActiveTrips(saved, previousTemplate);
        setPreservedCustomTripsCount(syncRes.preservedCustomCount);
        setSkippedUnprotectedTripsCount(syncRes.skippedUnprotectedCount ?? 0);
        const baseNotice =
          syncRes.preservedCustomCount > 0
            ? uxs.globalPaymentsPreservedCustomNotice(
                syncRes.updatedCount,
                syncRes.preservedCustomCount,
              )
            : syncRes.updatedCount > 0
              ? uxs.globalPaymentsSavedAndSyncedNotice(syncRes.updatedCount)
              : uxs.globalPaymentsSavedNotice;
        setGlobalPaymentNotice(baseNotice);
        setShowPaymentSyncNudge(isAnonymous);
        userTouchedPaymentFormRef.current = false;
        setIsEditingPayments(false);
        setTimeout(() => {
          editPaymentsBtnRef.current?.focus();
        }, 0);
      }
    } catch (err: unknown) {
      setGlobalPaymentError(formatLocalizedError(err, locale, ps.paymentErrorFallback));
    } finally {
      globalPaymentInFlightRef.current = false;
      setGlobalPaymentAction(null);
    }
  }

  async function handleClearGlobalPayments() {
    if (
      globalPaymentInFlightRef.current ||
      applyingAllTripsInFlightRef.current ||
      globalPaymentBusy ||
      applyingAllTrips ||
      !hasFormOrSavedGlobalPayments ||
      isNoSession
    ) {
      return;
    }
    globalPaymentInFlightRef.current = true;
    setGlobalPaymentAction('clear');
    setGlobalPaymentError(null);
    setGlobalPaymentNotice(null);
    try {
      await onSaveSavedPaymentTemplate({});
      const emptyFields: PaymentFieldsValues = {
        iban: '',
        holderName: '',
        bic: '',
        revtag: '',
        twintPhone: '',
      };
      setFields(emptyFields);
      setSeededTemplate(emptyFields);
      setPreservedCustomTripsCount(0);
      setSkippedUnprotectedTripsCount(0);
      setShowPaymentSyncNudge(false);
      userTouchedPaymentFormRef.current = false;
      setIsEditingPayments(false);
      setGlobalPaymentNotice(uxs.globalPaymentsClearedNotice);
      setTimeout(() => {
        setupPaymentsBtnRef.current?.focus();
      }, 0);
    } catch (err: unknown) {
      setGlobalPaymentError(formatLocalizedError(err, locale, ps.paymentErrorFallback));
      throw err;
    } finally {
      globalPaymentInFlightRef.current = false;
      setGlobalPaymentAction(null);
    }
  }

  function handleCancelEditGlobalPayments() {
    const latestFields: PaymentFieldsValues = {
      iban: savedPaymentTemplate.iban ?? '',
      holderName: savedPaymentTemplate.holderName ?? '',
      bic: savedPaymentTemplate.bic ?? '',
      revtag: savedPaymentTemplate.revtag ?? '',
      twintPhone: savedPaymentTemplate.twintPhone ?? '',
    };
    setFields(latestFields);
    setSeededTemplate(latestFields);
    setGlobalPaymentError(null);
    userTouchedPaymentFormRef.current = false;
    setIsEditingPayments(false);
    setTimeout(() => {
      if (hasSavedPayments) {
        editPaymentsBtnRef.current?.focus();
      } else {
        setupPaymentsBtnRef.current?.focus();
      }
    }, 0);
  }

  async function handleApplyGlobalPaymentsToAllActiveTrips() {
    if (
      globalPaymentInFlightRef.current ||
      applyingAllTripsInFlightRef.current ||
      globalPaymentBusy ||
      applyingAllTrips ||
      isNoSession
    ) {
      return;
    }
    applyingAllTripsInFlightRef.current = true;
    setApplyingAllTrips(true);
    setGlobalPaymentError(null);
    setGlobalPaymentNotice(null);
    try {
      const saved = isEditingPayments
        ? await onSaveSavedPaymentTemplate(fields)
        : savedPaymentTemplate;
      const savedFields: PaymentFieldsValues = {
        iban: saved.iban ?? '',
        holderName: saved.holderName ?? '',
        bic: saved.bic ?? '',
        revtag: saved.revtag ?? '',
        twintPhone: saved.twintPhone ?? '',
      };
      setFields(savedFields);
      setSeededTemplate(savedFields);
      if (Object.keys(saved).length === 0) {
        setPreservedCustomTripsCount(0);
        setGlobalPaymentNotice(uxs.globalPaymentsClearedNotice);
        setIsEditingPayments(false);
        return;
      }
      const count = await onApplySavedPaymentsToActiveTrips(saved);
      setPreservedCustomTripsCount(0);
      setGlobalPaymentNotice(uxs.appliedToActiveTripsNotice(count));
      setShowPaymentSyncNudge(isAnonymous);
      if (isEditingPayments) {
        userTouchedPaymentFormRef.current = false;
        setIsEditingPayments(false);
      }
    } catch (err: unknown) {
      setGlobalPaymentError(formatLocalizedError(err, locale, ps.paymentErrorFallback));
      throw err;
    } finally {
      applyingAllTripsInFlightRef.current = false;
      setApplyingAllTrips(false);
    }
  }

  return (
    <div ref={cardRef} tabIndex={-1} className="outline-none">
      <Card data-testid="global-payment-settings-card" padding="md" className="space-y-3.5">
        <div>
          <h3 className="text-sm sm:text-base font-semibold">{uxs.globalPaymentsHeading}</h3>
          <p className="text-xs text-[var(--rm-muted)] mt-0.5 break-words">
            {uxs.globalPaymentsDesc}
          </p>
        </div>

        {supportsAccountLinking && isAnonymous && !isNoSession && !hasSavedPayments ? (
          <Callout
            variant="info"
            size="xs"
            title={uxs.walletAccountRequiredTitle}
            data-testid="wallet-account-required-callout"
            actions={
              <Button
                type="button"
                variant="primary"
                size="xs"
                data-testid="wallet-account-required-signup-btn"
                onClick={onOpenCreateAccount}
              >
                {uxs.authTabCreateAccount}
              </Button>
            }
          >
            {uxs.walletAccountRequiredBody}
          </Callout>
        ) : !isEditingPayments && !hasSavedPayments ? (
          <div data-testid="wallet-empty-state" className="space-y-2.5">
            <div>
              <Button
                ref={setupPaymentsBtnRef}
                variant="soft"
                size="sm"
                disabled={isNoSession}
                data-testid="wallet-setup-payments-btn"
                onClick={() => {
                  userTouchedPaymentFormRef.current = true;
                  setGlobalPaymentError(null);
                  setIsEditingPayments(true);
                  setTimeout(() => {
                    document.getElementById('global-payment-iban-input')?.focus();
                  }, 0);
                }}
              >
                {uxs.walletSetupPaymentsBtn}
              </Button>
            </div>
            {isNoSession && (
              <p className="text-xs text-[var(--rm-muted)] break-words">
                {uxs.profileNoSessionHint}
              </p>
            )}
          </div>
        ) : !isEditingPayments && hasSavedPayments ? (
          <div
            data-testid="wallet-payment-summary"
            className="p-3.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] text-xs font-semibold">
                <CheckIcon className="w-3.5 h-3.5 shrink-0" />
                <span>{uxs.walletSummaryReadyBadge}</span>
              </span>

              {savedPaymentTemplate.holderName && (
                <span className="text-xs sm:text-sm font-semibold text-[var(--rm-text)] break-words [overflow-wrap:anywhere]">
                  {savedPaymentTemplate.holderName}
                </span>
              )}
            </div>

            {savedPaymentTemplate.iban && (
              <div className="space-y-0.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--rm-muted)]">
                  {ps.ibanFieldLabel}
                </div>
                <div
                  data-testid="wallet-formatted-iban"
                  className="font-mono text-xs sm:text-sm font-bold text-[var(--rm-text)] tabular-nums break-words [overflow-wrap:anywhere]"
                >
                  {formatIbanGroups(savedPaymentTemplate.iban)}
                </div>
              </div>
            )}

            {(savedPaymentTemplate.bic ||
              savedPaymentTemplate.revtag ||
              savedPaymentTemplate.twintPhone) && (
              <div className="flex flex-wrap gap-1.5 text-xs">
                {savedPaymentTemplate.bic && (
                  <span className="px-2 py-0.5 rounded border border-[var(--rm-border)] bg-[var(--rm-surface)] font-mono font-semibold text-[var(--rm-text)]">
                    BIC: {savedPaymentTemplate.bic}
                  </span>
                )}
                {savedPaymentTemplate.revtag && (
                  <span className="px-2 py-0.5 rounded border border-[var(--rm-border)] bg-[var(--rm-surface)] font-mono font-semibold text-[var(--rm-text)] break-all">
                    Revolut: @{savedPaymentTemplate.revtag.replace(/^@/, '')}
                  </span>
                )}
                {savedPaymentTemplate.twintPhone && (
                  <span className="px-2 py-0.5 rounded border border-[var(--rm-border)] bg-[var(--rm-surface)] font-mono font-semibold text-[var(--rm-text)]">
                    TWINT: {savedPaymentTemplate.twintPhone}
                  </span>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-0.5">
              {cleanSavedIban && (
                <CopyButton
                  text={cleanSavedIban}
                  label={uxs.walletCopyIbanBtn}
                  copiedLabel={uxs.walletIbanCopiedNotice}
                  failedLabel={uxs.copyFailedLabel}
                  variant="secondary"
                  size="sm"
                  testId="copy-saved-iban-btn"
                />
              )}
              {savedPaymentTemplate.revtag &&
                (() => {
                  const revolutProfileUrl = buildRevolutProfileUrl(savedPaymentTemplate.revtag);
                  if (!revolutProfileUrl) return null;
                  return (
                    <a
                      href={revolutProfileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="wallet-test-revolut-link"
                      className="max-w-full min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] hover:bg-[var(--rm-subtle)] text-[var(--rm-text)] text-sm leading-snug font-medium inline-flex items-center justify-center gap-1.5 text-center break-words [overflow-wrap:anywhere]"
                    >
                      <span>{ps.revolutTestMyLinkBtn}</span>
                      <ExternalLinkIcon className="w-3.5 h-3.5 shrink-0" />
                      <span className="sr-only">{ps.opensInNewTabSrOnly}</span>
                    </a>
                  );
                })()}
              <Button
                ref={editPaymentsBtnRef}
                variant="secondary"
                size="sm"
                disabled={isNoSession}
                data-testid="wallet-edit-payments-btn"
                onClick={() => {
                  userTouchedPaymentFormRef.current = true;
                  setIsEditingPayments(true);
                  setTimeout(() => {
                    document.getElementById('global-payment-iban-input')?.focus();
                  }, 0);
                }}
              >
                {uxs.walletEditPaymentsBtn}
              </Button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleSaveGlobalPayments}
            data-rm-unsaved-draft={isPaymentFormDirty ? 'true' : undefined}
            className="space-y-3.5"
          >
            {hasRemoteTemplateUpdate && (
              <Callout
                variant="info"
                size="xs"
                live="polite"
                data-testid="global-payment-remote-updated"
                actions={
                  <Button
                    variant="secondary"
                    size="xs"
                    data-testid="global-payment-load-latest-btn"
                    onClick={handleLoadLatestGlobalPayments}
                  >
                    {uxs.loadLatestBtn}
                  </Button>
                }
              >
                {uxs.remoteFieldUpdatedNotice}
              </Callout>
            )}

            <PaymentFieldsForm
              locale={locale}
              values={fields}
              onChange={handleFieldsChange}
              idPrefix="global-payment"
              testIdPrefix="global-payment"
            />

            <div className="pt-0.5">
              <InlineConfirm
                triggerLabel={uxs.clearGlobalPaymentsBtn}
                triggerVariant="subtle"
                triggerTestId="clear-global-payments-btn"
                confirmMessage={uxs.walletConfirmClearPrompt}
                confirmLabel={uxs.walletConfirmClearBtn}
                confirmVariant="dangerConfirm"
                confirmTestId="confirm-clear-global-payments-btn"
                cancelLabel={t.homeCancel}
                cancelTestId="cancel-clear-global-payments-btn"
                tone="warning"
                busy={globalPaymentAction === 'clear'}
                disabled={
                  isNoSession ||
                  globalPaymentAction === 'save' ||
                  applyingAllTrips ||
                  !hasFormOrSavedGlobalPayments
                }
                open={clearConfirmOpen}
                onOpenChange={(next) => {
                  setClearConfirmOpen(next);
                  setGlobalPaymentError(null);
                  if (next) setApplyAllConfirmOpen(false);
                }}
                errorMessage={globalPaymentError}
                focusAfterConfirmRef={setupPaymentsBtnRef}
                onConfirm={handleClearGlobalPayments}
                extraTriggerSlot={
                  <>
                    <Button
                      type="submit"
                      variant="primary"
                      busy={globalPaymentAction === 'save'}
                      busyLabel={uxs.savingGlobalPaymentsBtn}
                      disabled={isNoSession || globalPaymentAction === 'clear' || applyingAllTrips}
                      data-testid="save-global-payments-btn"
                    >
                      {uxs.saveGlobalPaymentsBtn}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={globalPaymentBusy || applyingAllTrips}
                      data-testid="cancel-edit-global-payments-btn"
                      onClick={handleCancelEditGlobalPayments}
                    >
                      {t.homeCancel}
                    </Button>
                  </>
                }
              />
            </div>
          </form>
        )}

        {globalPaymentError && !clearConfirmOpen && !applyAllConfirmOpen && (
          <Callout variant="danger" data-testid="global-payment-error">
            {globalPaymentError}
          </Callout>
        )}

        {globalPaymentNotice && (
          <p
            role="status"
            aria-live="polite"
            data-testid="global-payment-notice"
            className="text-xs font-semibold text-[var(--rm-pos)] flex items-start gap-1.5 break-words"
          >
            <CheckIcon className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span className="min-w-0">{globalPaymentNotice}</span>
          </p>
        )}

        {skippedUnprotectedTripsCount > 0 && (
          <Callout
            variant="warning"
            size="xs"
            live="polite"
            data-testid="global-payment-skipped-unprotected-warning"
          >
            {uxs.globalPaymentsSkippedUnprotectedSuffix(skippedUnprotectedTripsCount)}
          </Callout>
        )}

        {canShowApplyAllConfirm && (
          <div>
            <InlineConfirm
              triggerLabel={
                applyingAllTrips
                  ? uxs.applyingToActiveTripsBtn
                  : uxs.overwriteCustomTripsBtn(effectiveCustomTripsCount)
              }
              triggerVariant="soft"
              triggerTestId="apply-global-payments-all-trips-btn"
              confirmMessage={uxs.overwriteCustomTripsConfirmPrompt(effectiveCustomTripsCount)}
              confirmLabel={uxs.overwriteCustomTripsBtn(effectiveCustomTripsCount)}
              confirmVariant="primary"
              confirmTestId="confirm-apply-global-payments-all-trips-btn"
              cancelLabel={t.homeCancel}
              cancelTestId="cancel-apply-global-payments-all-trips-btn"
              tone="warning"
              busy={applyingAllTrips}
              disabled={isNoSession || globalPaymentBusy}
              open={applyAllConfirmOpen}
              onOpenChange={(next) => {
                setApplyAllConfirmOpen(next);
                setGlobalPaymentError(null);
                if (next) setClearConfirmOpen(false);
              }}
              errorMessage={globalPaymentError}
              focusAfterConfirmRef={editPaymentsBtnRef}
              onConfirm={handleApplyGlobalPaymentsToAllActiveTrips}
            />
          </div>
        )}

        {showPaymentSyncNudge && isAnonymous && (
          <Callout
            variant="neutral"
            live="polite"
            data-testid="payment-sync-nudge"
            title={ps.syncNudgeTitle}
            actions={
              <div className="flex flex-wrap gap-2">
                {supportsAccountLinking && (
                  <Button
                    variant="primary"
                    size="sm"
                    data-testid="payment-sync-nudge-link-btn"
                    onClick={onOpenCreateAccount}
                  >
                    {ps.syncNudgeLinkActionBtn}
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="payment-sync-nudge-dismiss-btn"
                  onClick={() => setShowPaymentSyncNudge(false)}
                >
                  {ps.syncNudgeDismissBtn}
                </Button>
              </div>
            }
          >
            {ps.syncNudgeBody}
          </Callout>
        )}
      </Card>
    </div>
  );
}
