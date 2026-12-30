import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  parseMemberNamesBatch,
  type ParsedMemberBatchItem,
} from '../../domain/memberBatch';
import type { TripMember } from '../../domain/types';
import { useAsyncAction } from '../../hooks/useAsyncAction';
import { getAddMembersModalStrings } from '../../i18n/addMembersModalStrings';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import type { AddTripMembersBatchResult } from '../../sync/types';
import {
  AlertTriangleIcon,
  Badge,
  Button,
  Callout,
  CheckIcon,
  ErrorCircleIcon,
  ModalSheet,
  PlusIcon,
  UserPlusIcon,
  WifiOffIcon,
} from '../ui';

export type AddTripMembersModalMode = 'expense-participants' | 'expense-payer' | 'trip-settings';

export interface AddTripMembersSuccessMeta {
  includeInExpense: boolean;
  setAsPayer: boolean;
  wasLocalOnly: boolean;
}

export interface AddTripMembersModalProps {
  tripId: string;
  members: readonly TripMember[];
  /** Total member records including archived ones (used for the 100-record server ceiling). */
  totalMembersCount?: number;
  mode: AddTripMembersModalMode;
  isOnline: boolean;
  isCloudMode?: boolean;
  /** Current number of checked participants in the open expense (used for 30/20 split-cap checks). */
  currentExpenseCheckedCount?: number;
  /** Currently checked member IDs in the open expense (to avoid double-counting already-checked matched members). */
  currentExpenseCheckedIds?: readonly string[];
  /** Max allowed participants for the active expense split mode (30 for equal/same-currency exact; 20 otherwise). */
  maxExpenseParticipants?: number;
  /** Optional controlled input draft held by the host component so Escape/route-hide never loses pasted names. */
  rawInput?: string;
  onRawInputChange?: (next: string) => void;
  /** Ref of the button that opened the modal for single-owner focus restoration on close. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** Optional parent-owned ref checked on unmount so conditional unmount during hidden/unsaved-nav transitions never restores focus. */
  suppressReturnFocusRef?: RefObject<boolean>;
  /** When true (e.g. parent route hidden), suppresses restoring focus into a hidden DOM subtree. */
  suppressReturnFocus?: boolean;
  onSubmitBatch: (tripId: string, nicknames: string[]) => Promise<AddTripMembersBatchResult>;
  onSuccess: (result: AddTripMembersBatchResult, meta: AddTripMembersSuccessMeta) => void;
  onCancel?: () => void;
  onClose: () => void;
}

const INITIAL_ROSTER_PILLS = 6;

export function AddTripMembersModal({
  tripId,
  members,
  totalMembersCount,
  mode,
  isOnline,
  isCloudMode = false,
  currentExpenseCheckedCount = 0,
  currentExpenseCheckedIds,
  maxExpenseParticipants,
  rawInput: controlledRawInput,
  onRawInputChange,
  returnFocusRef,
  suppressReturnFocusRef: externalSuppressReturnFocusRef,
  suppressReturnFocus = false,
  onSubmitBatch,
  onSuccess,
  onCancel,
  onClose,
}: AddTripMembersModalProps) {
  const { locale } = useI18n();
  const s = getAddMembersModalStrings(locale);

  const [internalRawInput, setInternalRawInput] = useState<string>('');
  const rawInput = controlledRawInput !== undefined ? controlledRawInput : internalRawInput;
  const setRawInput = (next: string) => {
    if (onRawInputChange) {
      onRawInputChange(next);
    } else {
      setInternalRawInput(next);
    }
  };

  const [rosterExpanded, setRosterExpanded] = useState<boolean>(false);
  const [includeInExpense, setIncludeInExpense] = useState<boolean>(true);
  const [setAsPayer, setSetAsPayer] = useState<boolean>(mode === 'expense-payer');
  const [confirmingLargeBatch, setConfirmingLargeBatch] = useState<boolean>(false);
  const [lockedLargeBatchCount, setLockedLargeBatchCount] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const submitAction = useAsyncAction({ scopeKey: tripId });
  const isSubmitting = submitAction.isBusy;

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const editListBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevConfirmingLargeBatchRef = useRef<boolean>(false);
  const suppressModalSheetRestoreRef = useRef<boolean>(true);
  const suppressReturnFocusRef = useRef<boolean>(suppressReturnFocus);
  suppressReturnFocusRef.current = suppressReturnFocus;
  const externalSuppressRefHolder = useRef(externalSuppressReturnFocusRef);
  externalSuppressRefHolder.current = externalSuppressReturnFocusRef;
  const returnFocusRefHolder = useRef(returnFocusRef);
  returnFocusRefHolder.current = returnFocusRef;

  const isExpenseMode = mode !== 'trip-settings';
  const activeMembers = useMemo(() => members.filter((m) => !m.isArchived), [members]);

  const parsed = useMemo(
    () => parseMemberNamesBatch(rawInput, activeMembers, totalMembersCount),
    [rawInput, activeMembers, totalMembersCount],
  );

  // Reset large-batch confirmation & stale errors whenever the typed list changes
  useEffect(() => {
    setConfirmingLargeBatch(false);
    setLockedLargeBatchCount(null);
    setSubmitError(null);
  }, [rawInput]);

  // Focus secondary "Edit list" button when entering > 10 confirmation, and restore
  // focus to the textarea when stepping back out (Escape, Edit list, or submit error).
  useEffect(() => {
    const wasConfirming = prevConfirmingLargeBatchRef.current;
    prevConfirmingLargeBatchRef.current = confirmingLargeBatch;
    if (confirmingLargeBatch) {
      editListBtnRef.current?.focus();
    } else if (wasConfirming) {
      textareaRef.current?.focus();
    }
  }, [confirmingLargeBatch]);

  // Escape during large-batch confirm steps back to normal footer instead of closing the modal
  useEffect(() => {
    if (!confirmingLargeBatch) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setConfirmingLargeBatch(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [confirmingLargeBatch, isSubmitting]);

  // Single-owner focus restoration on unmount (guards iOS Safari body focus + hidden route subtrees)
  useEffect(() => {
    return () => {
      if (suppressReturnFocusRef.current || externalSuppressRefHolder.current?.current) return;
      const target = returnFocusRefHolder.current?.current;
      if (
        target &&
        target.isConnected &&
        !target.closest('[hidden], [aria-hidden="true"], [inert]')
      ) {
        queueMicrotask(() => {
          if (
            target.isConnected &&
            !target.closest('[hidden], [aria-hidden="true"], [inert]')
          ) {
            target.focus();
          }
        });
      }
    };
  }, []);

  const checkedSet = useMemo(
    () => new Set(currentExpenseCheckedIds ?? []),
    [currentExpenseCheckedIds],
  );
  const additionalCheckedIfIncluded = useMemo(() => {
    if (!isExpenseMode) return 0;
    const newlyMatchedNotYetChecked = parsed.existingMatches.filter(
      (m) => !checkedSet.has(m.id),
    ).length;
    return parsed.newNames.length + newlyMatchedNotYetChecked;
  }, [isExpenseMode, parsed.existingMatches, parsed.newNames.length, checkedSet]);

  const includeBlockedByParticipantCap =
    isExpenseMode &&
    typeof maxExpenseParticipants === 'number' &&
    additionalCheckedIfIncluded > 0 &&
    currentExpenseCheckedCount + additionalCheckedIfIncluded > maxExpenseParticipants;

  const effectiveIncludeInExpense =
    isExpenseMode && includeInExpense && !includeBlockedByParticipantCap;

  const singleResolvedName = useMemo(() => {
    if (parsed.uniqueResolvedCount !== 1) return null;
    if (parsed.newNames.length === 1) return parsed.newNames[0] ?? null;
    return parsed.existingMatches[0]?.nickname ?? null;
  }, [parsed.existingMatches, parsed.newNames, parsed.uniqueResolvedCount]);

  const showPayerOption = mode === 'expense-payer' && singleResolvedName !== null;
  const effectiveSetAsPayer = showPayerOption && setAsPayer;

  const isLocalOnlySelection =
    isExpenseMode && parsed.newNames.length === 0 && parsed.existingMatches.length > 0;
  const offlineBlocksSubmit =
    !isOnline && isCloudMode && !isLocalOnlySelection && (mode === 'trip-settings' || parsed.newNames.length > 0);
  const showOfflineCallout =
    !isOnline && isCloudMode && (mode === 'trip-settings' || parsed.newNames.length > 0);

  const hasValidAction = isLocalOnlySelection
    ? effectiveIncludeInExpense || effectiveSetAsPayer
    : parsed.newNames.length > 0;

  const canSubmit =
    hasValidAction &&
    parsed.tooLongCount === 0 &&
    !parsed.exceedsCap &&
    !offlineBlocksSubmit;

  const submitLabel = isLocalOnlySelection
    ? s.submitUseExistingBtn
    : s.submitBtn(parsed.newNames.length);

  async function executeSubmit(bypassLargeConfirm = false): Promise<void> {
    if (submitAction.isBusyRef.current || !canSubmit) return;

    if (isLocalOnlySelection) {
      setSubmitError(null);
      onSuccess(
        {
          addedMembers: [],
          existingMatchedMembers: parsed.existingMatches,
          updatedAtIso: '',
        },
        {
          includeInExpense: effectiveIncludeInExpense,
          setAsPayer: effectiveSetAsPayer,
          wasLocalOnly: true,
        },
      );
      return;
    }

    if (parsed.needsLargeBatchConfirm && !bypassLargeConfirm) {
      setLockedLargeBatchCount(parsed.newNames.length);
      setConfirmingLargeBatch(true);
      return;
    }

    if (confirmingLargeBatch) {
      setLockedLargeBatchCount((prev) => prev ?? parsed.newNames.length);
    }

    await submitAction.run(async ({ isCurrent }) => {
      setSubmitError(null);
      try {
        // Send both new names and expense-mode existing matches? No — only send names needing
        // server resolution/creation; locally matched members are already known active records,
        // and the server transaction also returns any concurrent remote matches for newNames.
        const serverResult = await onSubmitBatch(tripId, parsed.newNames);
        if (!isCurrent()) return;

        // Merge any locally matched existing members with server-returned concurrent matches (deduped by id)
        const existingById = new Map<string, TripMember>();
        for (const m of parsed.existingMatches) existingById.set(m.id, m);
        for (const m of serverResult.existingMatchedMembers) existingById.set(m.id, m);

        const combinedResult: AddTripMembersBatchResult = {
          addedMembers: serverResult.addedMembers,
          existingMatchedMembers: Array.from(existingById.values()),
          updatedAtIso: serverResult.updatedAtIso,
        };

        setConfirmingLargeBatch(false);
        setLockedLargeBatchCount(null);
        onSuccess(combinedResult, {
          includeInExpense: effectiveIncludeInExpense,
          setAsPayer: effectiveSetAsPayer,
          wasLocalOnly: false,
        });
      } catch (err: unknown) {
        if (isCurrent()) {
          setConfirmingLargeBatch(false);
          setLockedLargeBatchCount(null);
          setSubmitError(formatLocalizedError(err, locale, s.submitErrorFallback));
        }
      }
    });
  }

  function handleTextareaKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.nativeEvent.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      if (isSubmitting || submitAction.isBusyRef.current || !canSubmit) return;
      void executeSubmit(confirmingLargeBatch);
    }
  }

  function renderPreviewChip(item: ParsedMemberBatchItem, index: number) {
    const key = `${item.status}-${item.name}-${index}`;
    const simpleChipClass = 'max-w-full [&>span]:min-w-0 [&>span]:truncate';
    const splitChipClass = 'max-w-full [&>span]:flex [&>span]:min-w-0 [&>span]:items-center [&>span]:gap-1';
    if (item.status === 'new') {
      return (
        <Badge
          key={key}
          variant="primary"
          icon={<PlusIcon className="h-3 w-3 shrink-0" />}
          className={simpleChipClass}
        >
          {item.name}
        </Badge>
      );
    }
    if (item.status === 'existing') {
      if (isExpenseMode) {
        return (
          <Badge
            key={key}
            variant="neutral"
            icon={<CheckIcon className="h-3 w-3 shrink-0" />}
            className={splitChipClass}
          >
            <span className="min-w-0 truncate">{item.name}</span>
            <span className="shrink-0">{`· ${s.chipAlreadyInTripExpense}`}</span>
          </Badge>
        );
      }
      return (
        <Badge
          key={key}
          variant="warning"
          icon={<AlertTriangleIcon className="h-3 w-3 shrink-0" />}
          className={splitChipClass}
        >
          <span className="min-w-0 truncate">{item.name}</span>
          <span className="shrink-0">{`· ${s.chipAlreadyInTripSettings}`}</span>
        </Badge>
      );
    }
    if (item.status === 'duplicate-batch') {
      return (
        <Badge
          key={key}
          variant="warning"
          icon={<AlertTriangleIcon className="h-3 w-3 shrink-0" />}
          className={splitChipClass}
        >
          <span className="min-w-0 truncate">{item.name}</span>
          <span className="shrink-0">{`· ${s.chipDuplicateInput}`}</span>
        </Badge>
      );
    }
    return (
      <Badge
        key={key}
        variant="danger"
        icon={<ErrorCircleIcon className="h-3 w-3 shrink-0" />}
        className={splitChipClass}
      >
        <span className="min-w-0 truncate">{item.name}</span>
        <span className="shrink-0">{`· ${s.chipTooLong}`}</span>
      </Badge>
    );
  }

  const visibleRoster = rosterExpanded
    ? activeMembers
    : activeMembers.slice(0, INITIAL_ROSTER_PILLS);
  const hiddenRosterCount = Math.max(0, activeMembers.length - INITIAL_ROSTER_PILLS);

  const hintId = 'add-trip-members-input-hint';
  const tooLongWarningId = 'add-trip-members-too-long-warning';
  const capWarningId = 'add-trip-members-cap-warning';
  const describedByIds = [
    hintId,
    parsed.tooLongCount > 0 ? tooLongWarningId : null,
    parsed.exceedsCap ? capWarningId : null,
  ]
    .filter(Boolean)
    .join(' ');

  const displayedLargeBatchCount =
    isSubmitting && lockedLargeBatchCount !== null
      ? lockedLargeBatchCount
      : (lockedLargeBatchCount ?? parsed.newNames.length);

  const modalFooter = confirmingLargeBatch ? (
    <div className="space-y-3" data-testid="add-members-large-batch-confirm">
      <Callout
        variant="warning"
        size="xs"
        role="alert"
        title={s.largeBatchConfirmTitle(displayedLargeBatchCount)}
      >
        {s.largeBatchConfirmBody}
      </Callout>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          busy={isSubmitting}
          busyLabel={s.submitBusyLabel}
          disabled={!canSubmit}
          data-testid="add-members-confirm-large-btn"
          onClick={() => void executeSubmit(true)}
          className="flex-1"
        >
          {s.largeBatchConfirmBtn(displayedLargeBatchCount)}
        </Button>
        <Button
          ref={editListBtnRef}
          variant="secondary"
          disabled={isSubmitting}
          data-testid="add-members-back-to-list-btn"
          onClick={() => {
            setConfirmingLargeBatch(false);
            setLockedLargeBatchCount(null);
          }}
        >
          {s.largeBatchEditListBtn}
        </Button>
      </div>
    </div>
  ) : (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="primary"
        busy={isSubmitting}
        busyLabel={s.submitBusyLabel}
        disabled={!canSubmit}
        data-testid="add-members-submit-btn"
        onClick={() => void executeSubmit(false)}
        className="flex-1"
      >
        {submitLabel}
      </Button>
      <Button
        variant="secondary"
        disabled={isSubmitting}
        data-testid="add-members-cancel-btn"
        onClick={() => {
          if (onCancel) {
            onCancel();
          } else {
            onClose();
          }
        }}
      >
        {s.cancelBtn}
      </Button>
    </div>
  );

  return (
    <ModalSheet
      title={s.modalTitle}
      titleIcon={<UserPlusIcon className="h-5 w-5 shrink-0 text-[var(--rm-primary-text)]" />}
      titleId="add-trip-members-modal-title"
      subtitle={isExpenseMode ? s.modalSubtitleExpense : s.modalSubtitleTripSettings}
      subtitleId="add-trip-members-modal-subtitle"
      closeLabel={s.closeModalAriaLabel}
      closeDisabled={isSubmitting}
      closeTestId="add-members-close-btn"
      dialogTestId="add-trip-members-modal"
      backdropTestId="add-trip-members-backdrop"
      closeOnBackdropClick={rawInput.trim().length === 0 && !isSubmitting}
      initialFocusRef={textareaRef}
      suppressFocusRestoreRef={suppressModalSheetRestoreRef}
      onClose={onClose}
      footer={modalFooter}
    >
      {/* 1. Multi-name textarea (placed first so it stays above the mobile virtual keyboard at 344px) */}
      <div
        className="space-y-1.5"
        data-rm-unsaved-draft={rawInput.trim().length > 0 ? 'true' : undefined}
      >
        <label htmlFor="add-trip-members-textarea" className="block text-sm font-medium">
          {s.namesInputLabel}
        </label>
        <textarea
          ref={textareaRef}
          id="add-trip-members-textarea"
          data-testid="add-trip-members-textarea"
          rows={3}
          readOnly={isSubmitting}
          autoCapitalize="words"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={parsed.tooLongCount > 0 || parsed.exceedsCap ? true : undefined}
          aria-describedby={describedByIds || undefined}
          value={rawInput}
          onChange={(e) => setRawInput(e.target.value)}
          onKeyDown={handleTextareaKeyDown}
          placeholder={s.namesInputPlaceholder}
          className="w-full min-w-0 min-h-[88px] px-3 py-2 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base leading-snug resize-y"
        />
        <p id={hintId} className="text-xs text-[var(--rm-muted)]">
          {s.namesInputHint}
        </p>
      </div>

      {/* 2. Live parsed preview chips (passive badges — no aria-live keystroke churn) */}
      {parsed.items.length > 0 && (
        <div
          data-testid="add-members-preview-chips"
          className="flex flex-wrap gap-1.5"
        >
          {parsed.items.map((item, idx) => renderPreviewChip(item, idx))}
        </div>
      )}

      {/* 3. Expense-context options */}
      {isExpenseMode && (
        <div className="space-y-1 pt-0.5">
          <label className="min-h-[44px] py-2 flex items-center gap-2.5 cursor-pointer has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 text-sm">
            <input
              type="checkbox"
              data-testid="add-members-include-checkbox"
              checked={effectiveIncludeInExpense}
              disabled={isSubmitting || includeBlockedByParticipantCap}
              onChange={(e) => setIncludeInExpense(e.target.checked)}
              className="h-4 w-4 shrink-0 rounded accent-[var(--rm-primary)]"
            />
            <span className="min-w-0 break-words [overflow-wrap:anywhere]">
              {s.includeInExpenseLabel}
            </span>
          </label>

          {showPayerOption && singleResolvedName && (
            <label className="min-h-[44px] py-2 flex items-center gap-2.5 cursor-pointer has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 text-sm">
              <input
                type="checkbox"
                data-testid="add-members-set-payer-checkbox"
                checked={setAsPayer}
                disabled={isSubmitting}
                onChange={(e) => setSetAsPayer(e.target.checked)}
                className="h-4 w-4 shrink-0 rounded accent-[var(--rm-primary)]"
              />
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                {s.setAsPayerLabel(singleResolvedName)}
              </span>
            </label>
          )}
        </div>
      )}

      {/* 4. Persistent pre-mounted polite live region for dynamic validation/offline/cap warnings */}
      <div role="status" aria-live="polite" className="space-y-2 empty:hidden">
        {includeBlockedByParticipantCap && typeof maxExpenseParticipants === 'number' && (
          <Callout
            variant="warning"
            size="xs"
            data-testid="add-members-participant-cap-warning"
          >
            {isLocalOnlySelection
              ? s.participantCapLocalOnlyBlockedWarning(maxExpenseParticipants)
              : s.participantCapIncludeBlockedWarning(maxExpenseParticipants)}
          </Callout>
        )}

        {parsed.tooLongCount > 0 && (
          <Callout
            id={tooLongWarningId}
            variant="danger"
            size="xs"
            data-testid="add-members-too-long-warning"
          >
            {s.tooLongWarning(parsed.tooLongCount)}
          </Callout>
        )}

        {parsed.exceedsCap && (
          <Callout
            id={capWarningId}
            variant="warning"
            size="xs"
            data-testid="add-members-cap-warning"
          >
            {parsed.remainingSlots === 0
              ? s.capReachedWarning
              : s.capExceededWarning(parsed.remainingSlots, parsed.newNames.length)}
          </Callout>
        )}

        {showOfflineCallout && (
          <Callout
            variant="warning"
            size="xs"
            title={s.offlineTitle}
            icon={<WifiOffIcon className="mt-0.5 h-4 w-4 shrink-0" />}
            data-testid="add-members-offline-callout"
          >
            {isExpenseMode ? s.offlineBodyExpense : s.offlineBodyTripSettings}
          </Callout>
        )}
      </div>

      {submitError && (
        <Callout
          variant="danger"
          size="xs"
          data-testid="add-members-error-callout"
        >
          {submitError}
        </Callout>
      )}

      {/* 5. Collapsed existing roster (capped at 6 pills so 45-member trips never push textarea off-screen) */}
      <div className="space-y-1.5 pt-2 border-t border-[var(--rm-border)]">
        <div className="text-xs font-semibold text-[var(--rm-muted)]">
          {s.existingRosterHeading(activeMembers.length)}
        </div>
        <div data-testid="add-members-existing-roster" className="flex flex-wrap items-center gap-1.5">
          {visibleRoster.map((member) => (
            <Badge
              key={member.id}
              variant="neutral"
              className="max-w-full [&>span]:min-w-0 [&>span]:truncate"
            >
              {member.nickname}
            </Badge>
          ))}
          {hiddenRosterCount > 0 && (
            <Button
              variant="subtle"
              size="xs"
              aria-expanded={rosterExpanded}
              data-testid="add-members-roster-toggle-btn"
              onClick={() => setRosterExpanded((prev) => !prev)}
            >
              {rosterExpanded ? s.showLessMembersBtn : s.showMoreMembersBtn(hiddenRosterCount)}
            </Button>
          )}
        </div>
      </div>
    </ModalSheet>
  );
}
