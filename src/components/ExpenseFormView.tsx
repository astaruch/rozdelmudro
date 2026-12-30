/**
 * src/components/ExpenseFormView.tsx
 *
 * Stacked Create / Edit Expense Form (`docs/SPEC.md` §3.1, §3.2, §3.3, §3.6):
 *  1. Meno / Platil (`#expense-payer-select`)
 *  2. Za čo / Účel (`#expense-description-input`)
 *  3. Suma + Mena (`#expense-amount-input`, `#expense-currency-select`) + Inline Math Bar
 *  4. Dátum (`#expense-date-input`) + Historical Frankfurter FX & Revolut Card Override Box
 *  5. Pre koho / Zahrnutí ľudia (ALL active members preselected by default, `Len ja` solo chip,
 *     saved subgroup chips, inline `+ Nová skupina` creator, and 4 Split Modes:
 *     `Rovnako` / `Suma` / `Podiely` / `Percentá %`)
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { resolveHistoricalFxRate } from '../domain/fx';
import { isValidUtcCalendarDate } from '../domain/fx/frankfurterClient';
import {
  convertMinorUnitsWithFx,
  evaluateAmountExpressionToMinor,
  evaluateExpression,
  formatMinorUnits,
  isSoloExpense,
  minorToMajorNumber,
  tryApportionSplitsMinorUnits,
} from '../domain/math';
import { getMaxExpenseParticipants } from '../domain/memberBatch';
import { isMemberProtected } from '../domain/security/accessPolicy';
import type {
  Expense,
  FxRateSource,
  SplitMode,
  SupportedCurrency,
  TripMember,
} from '../domain/types';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { getAddMembersModalStrings } from '../i18n/addMembersModalStrings';
import { formatLocalizedError } from '../i18n/errorMessages';
import { getExpenseFormStrings } from '../i18n/expenseFormStrings';
import { useI18n } from '../i18n/I18nContext';
import { isSaneFxRate } from '../storage';
import { generateRandomId } from '../sync/cryptoClient';
import { stripControlAndBidiChars } from '../sync/localRepository';
import { isOwnCommittedExpense, subscribeOwnCommits } from '../sync/outboxDrainer';
import { useSync } from '../sync/SyncContext';
import { SyncEngineError, type AddTripMembersBatchResult, type TripWorkspace } from '../sync/types';
import { ExpenseFormBanners } from './expense/ExpenseFormBanners';
import {
  buildEvenPercentageStrings,
  evaluateExactSplitStringToMinor,
  formatCleanPercentageSum,
  formatMinorForInput,
  getArchivedDisambiguationIds,
  getDisplayedMembersForForm,
  getTodayLocalIsoDate,
  ISO_DATE_REGEX,
  MATH_OPERATORS,
  parseNonNegativeDecimalInput,
  SUPPORTED_CURRENCIES_LIST,
  type AutoFxFetchState,
  type FxOverrideMode,
  type MathFocusTarget,
} from './expense/expenseFormHelpers';
import { FxOverridePanel } from './expense/FxOverridePanel';
import { ParticipantsSplitSection } from './expense/ParticipantsSplitSection';
import {
  AddTripMembersModal,
  type AddTripMembersModalMode,
  type AddTripMembersSuccessMeta,
} from './trip/AddTripMembersModal';
import { Button, Callout, Card, CheckIcon, CloseIcon, UserPlusIcon } from './ui';

export interface ExpenseFormViewProps {
  /** Non-null when editing an existing expense; null/undefined when creating a new expense */
  editingExpense?: Expense | null;
  /** Non-null when pre-filling a new draft copied from an existing expense */
  duplicateDraftExpense?: Expense | null;
  /** True when ExpenseFormView stays mounted inside `<div hidden>` while Profile is open */
  isHidden?: boolean;
  /** True when an app-level unsaved-navigation banner needs visibility above modals */
  hasPendingUnsavedNav?: boolean;
  /** Called after the expense is saved/enqueued so App can navigate back to Expenses list */
  onSaved: () => void;
  /** Called when the user cancels creating/editing */
  onCancel: () => void;
}

export function ExpenseFormView({
  editingExpense = null,
  duplicateDraftExpense = null,
  isHidden = false,
  hasPendingUnsavedNav = false,
  onSaved,
  onCancel,
}: ExpenseFormViewProps) {
  const { locale } = useI18n();
  const s = getExpenseFormStrings(locale);
  const { activeWorkspace } = useSync();

  if (!activeWorkspace) {
    return (
      <section data-testid="expense-form-view" className="max-w-2xl mx-auto">
        <Card padding="md" className="space-y-3">
          <p className="text-sm text-[var(--rm-muted)]">{s.noActiveTripNotice}</p>
          <Button variant="subtle" data-testid="cancel-expense-btn" onClick={onCancel}>
            {s.cancelBtn}
          </Button>
        </Card>
      </section>
    );
  }

  return (
    <ExpenseFormInner
      key={`${activeWorkspace.trip.id}:${editingExpense?.id ?? (duplicateDraftExpense ? `dup:${duplicateDraftExpense.id}` : 'create')}`}
      workspace={activeWorkspace}
      editingExpense={editingExpense}
      duplicateDraftExpense={duplicateDraftExpense}
      isHidden={isHidden}
      hasPendingUnsavedNav={hasPendingUnsavedNav}
      onSaved={onSaved}
      onCancel={onCancel}
    />
  );
}

interface ExpenseFormInnerProps {
  workspace: TripWorkspace;
  editingExpense: Expense | null;
  duplicateDraftExpense: Expense | null;
  isHidden: boolean;
  hasPendingUnsavedNav: boolean;
  onSaved: () => void;
  onCancel: () => void;
}

function ExpenseFormInner({
  workspace,
  editingExpense,
  duplicateDraftExpense,
  isHidden,
  hasPendingUnsavedNav,
  onSaved,
  onCancel,
}: ExpenseFormInnerProps) {
  const { locale } = useI18n();
  const s = getExpenseFormStrings(locale);
  const ams = getAddMembersModalStrings(locale);
  const {
    account,
    addTripMembersBatch,
    isOnline,
    isReadOnlyDemo,
    outboxMutations,
    repository,
    saveSubgroup,
    setConflictModalOpen,
    submitExpenseMutation,
  } = useSync();

  const isCloudMode = repository.mode === 'firebase';
  const seedExpense = editingExpense ?? duplicateDraftExpense;
  const trip = workspace.trip;
  const fullMembers = useMemo(
    () => workspace.allMembers ?? workspace.members,
    [workspace.allMembers, workspace.members],
  );
  const activeNonArchivedMembers = useMemo(() => {
    const active = fullMembers.filter((m) => !m.isArchived);
    return active.length > 0 ? active : fullMembers;
  }, [fullMembers]);

  const serverExpense = useMemo(
    () =>
      editingExpense
        ? (workspace.expenses.find((e) => e.id === editingExpense.id) ?? null)
        : null,
    [editingExpense, workspace.expenses],
  );

  // Freeze the edit anchor strictly from `serverExpense ?? editingExpense` at mount so
  // background workspace refreshes never silently advance `baseRevision` and overwrite
  // concurrent remote edits (P0-1 / R2-04).
  const [anchorExpense, setAnchorExpense] = useState<Expense | null>(() =>
    editingExpense ? (serverExpense ?? editingExpense) : null,
  );
  const displayedMembers = useMemo(
    () => getDisplayedMembersForForm(fullMembers, anchorExpense ?? editingExpense),
    [anchorExpense, editingExpense, fullMembers],
  );
  const archivedDisambiguationIds = useMemo(
    () => getArchivedDisambiguationIds(displayedMembers),
    [displayedMembers],
  );
  const [addMembersModalMode, setAddMembersModalMode] = useState<
    Exclude<AddTripMembersModalMode, 'trip-settings'> | null
  >(null);
  const [addMembersRawInput, setAddMembersRawInput] = useState<string>('');
  const [payerAddNotice, setPayerAddNotice] = useState<string | null>(null);
  const [participantsAddNotice, setParticipantsAddNotice] = useState<string | null>(null);
  const payerAddTriggerRef = useRef<HTMLButtonElement | null>(null);
  const participantsAddTriggerRef = useRef<HTMLButtonElement | null>(null);
  const activeAddTriggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isHidden && addMembersModalMode !== null) {
      setAddMembersModalMode(null);
    }
  }, [addMembersModalMode, isHidden]);
  const [seededAutoEcbSource, setSeededAutoEcbSource] = useState<Expense | null>(
    () => editingExpense,
  );
  const [, setOwnCommitVersion] = useState<number>(0);

  useEffect(() => {
    if (!editingExpense) return;
    return subscribeOwnCommits((record) => {
      if (record.tripId === trip.id && record.expenseId === editingExpense.id) {
        setOwnCommitVersion((v) => v + 1);
      }
    });
  }, [editingExpense, trip.id]);

  // Entry PIN Lock Guard (`docs/SPEC.md` §2) — fail-closed if creator is missing from `fullMembers`
  const effectiveCreatorId =
    serverExpense?.createdByMemberId ??
    anchorExpense?.createdByMemberId ??
    editingExpense?.createdByMemberId ??
    null;
  const creatorMember = effectiveCreatorId
    ? (fullMembers.find((m) => m.id === effectiveCreatorId) ?? null)
    : null;
  const isPinLockedReadOnly = Boolean(
    editingExpense &&
      !workspace.isAdmin &&
      (!creatorMember ||
        (isMemberProtected(creatorMember.protectionMode) &&
          !creatorMember.claimedByUids.includes(account.uid))),
  );

  const hasUnresolvedConflict = Boolean(
    editingExpense &&
      outboxMutations.some(
        (m) =>
          m.tripId === trip.id &&
          m.expenseId === editingExpense.id &&
          m.status === 'conflict',
      ),
  );
  const hasRemoteUpdate = Boolean(
    editingExpense &&
      anchorExpense &&
      serverExpense &&
      serverExpense.revision > anchorExpense.revision &&
      !isOwnCommittedExpense(
        trip.id,
        serverExpense.id,
        serverExpense.revision,
        serverExpense.updatedAtIso,
      ),
  );
  const isFormReadOnly = isPinLockedReadOnly || hasUnresolvedConflict;

  // Stable expenseId so live Hamilton tie-breaking preview matches saved `splitsBaseMinorUnits`
  const [draftExpenseId, setDraftExpenseId] = useState<string>(
    () => editingExpense?.id ?? generateRandomId('exp'),
  );

  const [payerMemberId, setPayerMemberId] = useState<string>(() => {
    if (
      seedExpense &&
      (editingExpense || activeNonArchivedMembers.some((m) => m.id === seedExpense.payerMemberId))
    ) {
      return seedExpense.payerMemberId;
    }
    if (workspace.myMemberId && activeNonArchivedMembers.some((m) => m.id === workspace.myMemberId)) {
      return workspace.myMemberId;
    }
    return activeNonArchivedMembers[0]?.id ?? '';
  });

  const [description, setDescription] = useState<string>(() => seedExpense?.description ?? '');

  const [originalCurrency, setOriginalCurrency] = useState<SupportedCurrency>(
    () => seedExpense?.originalCurrency ?? trip.baseCurrency,
  );

  const [amountExpr, setAmountExpr] = useState<string>(() =>
    seedExpense
      ? formatMinorForInput(seedExpense.originalAmountMinor, seedExpense.originalCurrency)
      : '',
  );

  const [expenseDate, setExpenseDate] = useState<string>(
    () => editingExpense?.expenseDate ?? getTodayLocalIsoDate(),
  );

  // Multi-currency FX state
  const [fxOverrideMode, setFxOverrideMode] = useState<FxOverrideMode>(() => {
    if (!seedExpense || seedExpense.originalCurrency === trip.baseCurrency) {
      return 'auto-ecb';
    }
    if (seedExpense.fxRateSource === 'manual-rate') return 'manual-rate';
    if (seedExpense.fxRateSource === 'manual-base-amount') return 'manual-base-amount';
    return 'auto-ecb';
  });

  const [manualRateInput, setManualRateInput] = useState<string>(() => {
    if (
      seedExpense &&
      seedExpense.originalCurrency !== trip.baseCurrency &&
      seedExpense.fxRateToBase > 0
    ) {
      return String(seedExpense.fxRateToBase);
    }
    return '';
  });

  const [manualBaseAmountInput, setManualBaseAmountInput] = useState<string>(() => {
    if (seedExpense && seedExpense.originalCurrency !== trip.baseCurrency) {
      return formatMinorForInput(seedExpense.baseAmountMinor, trip.baseCurrency);
    }
    return '';
  });

  const initialSeededAutoEcbCurrency =
    seededAutoEcbSource &&
    seededAutoEcbSource.originalCurrency !== trip.baseCurrency &&
    seededAutoEcbSource.fxRateSource === 'auto-ecb' &&
    isSaneFxRate(seededAutoEcbSource.fxRateToBase)
      ? seededAutoEcbSource.originalCurrency
      : !editingExpense &&
          duplicateDraftExpense &&
          duplicateDraftExpense.originalCurrency !== trip.baseCurrency &&
          duplicateDraftExpense.fxRateSource === 'auto-ecb' &&
          isSaneFxRate(duplicateDraftExpense.fxRateToBase)
        ? duplicateDraftExpense.originalCurrency
        : null;
  const initialSeededAutoEcbDate =
    initialSeededAutoEcbCurrency !== null && seededAutoEcbSource
      ? seededAutoEcbSource.expenseDate
      : null;

  const [useSeededAutoFx, setUseSeededAutoFx] = useState<boolean>(
    initialSeededAutoEcbCurrency !== null && Boolean(seededAutoEcbSource),
  );

  const [autoFxState, setAutoFxState] = useState<AutoFxFetchState>(() => {
    if (
      editingExpense &&
      editingExpense.originalCurrency !== trip.baseCurrency &&
      editingExpense.fxRateSource === 'auto-ecb' &&
      isSaneFxRate(editingExpense.fxRateToBase)
    ) {
      return {
        status: 'ready',
        rate: editingExpense.fxRateToBase,
        rateDate: editingExpense.expenseDate,
        fromCache: true,
        isApproximateOfflineFallback: false,
      };
    }
    return { status: 'idle' };
  });

  // Participants & Split Modes
  const [checkedMemberIds, setCheckedMemberIds] = useState<string[]>(() => {
    if (seedExpense) {
      const allowedSet = new Set(displayedMembers.map((m) => m.id));
      const splitKeys = Object.keys(seedExpense.splitsBaseMinorUnits).filter((k) =>
        allowedSet.has(k),
      );
      const inputPositiveKeys = Object.entries(seedExpense.splitInputs)
        .filter(([k, v]) => allowedSet.has(k) && typeof v === 'number' && v > 0)
        .map(([k]) => k);
      if (inputPositiveKeys.length > 0) {
        return inputPositiveKeys;
      }
      const positiveSplitKeys = Object.entries(seedExpense.splitsBaseMinorUnits)
        .filter(([k, v]) => allowedSet.has(k) && typeof v === 'number' && v > 0)
        .map(([k]) => k);
      const resolved = positiveSplitKeys.length > 0 ? positiveSplitKeys : splitKeys;
      if (resolved.length > 0) {
        return resolved;
      }
    }
    // Strict default on new expense: ALL non-archived active members checked!
    return activeNonArchivedMembers.map((m) => m.id);
  });

  const [splitMode, setSplitMode] = useState<SplitMode>(() => seedExpense?.splitMode ?? 'equal');

  const [exactInputMap, setExactInputMap] = useState<Record<string, string>>(() => {
    if (seedExpense && seedExpense.splitMode === 'exact') {
      const init: Record<string, string> = {};
      for (const [mId, val] of Object.entries(seedExpense.splitInputs)) {
        init[mId] = formatMinorForInput(val, seedExpense.originalCurrency);
      }
      return init;
    }
    return {};
  });

  const [sharesInputMap, setSharesInputMap] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const m of displayedMembers) {
      init[m.id] = '1';
    }
    if (seedExpense && seedExpense.splitMode === 'shares') {
      for (const [mId, val] of Object.entries(seedExpense.splitInputs)) {
        init[mId] = String(val);
      }
    }
    return init;
  });

  const [percentageInputMap, setPercentageInputMap] = useState<Record<string, string>>(() => {
    if (seedExpense && seedExpense.splitMode === 'percentage') {
      const init: Record<string, string> = {};
      for (const [mId, val] of Object.entries(seedExpense.splitInputs)) {
        init[mId] = String(val);
      }
      return init;
    }
    return buildEvenPercentageStrings(activeNonArchivedMembers.map((m) => m.id));
  });

  const reseedFormFromExpense = useCallback(
    (nextExpense: Expense, nextAnchorExpense: Expense = nextExpense) => {
      const nextDisplayed = getDisplayedMembersForForm(fullMembers, nextAnchorExpense);
      const allowedSet = new Set(nextDisplayed.map((m) => m.id));
      const splitKeys = Object.keys(nextExpense.splitsBaseMinorUnits).filter((k) =>
        allowedSet.has(k),
      );
      const inputPositiveKeys = Object.entries(nextExpense.splitInputs)
        .filter(([k, v]) => allowedSet.has(k) && typeof v === 'number' && v > 0)
        .map(([k]) => k);
      const positiveSplitKeys = Object.entries(nextExpense.splitsBaseMinorUnits)
        .filter(([k, v]) => allowedSet.has(k) && typeof v === 'number' && v > 0)
        .map(([k]) => k);
      const resolvedChecked =
        inputPositiveKeys.length > 0
          ? inputPositiveKeys
          : positiveSplitKeys.length > 0
            ? positiveSplitKeys
            : splitKeys.length > 0
              ? splitKeys
              : activeNonArchivedMembers.map((m) => m.id);

      setAnchorExpense(nextAnchorExpense);
      setSeededAutoEcbSource(nextExpense);
      setPayerMemberId(nextExpense.payerMemberId);
      setDescription(nextExpense.description);
      setOriginalCurrency(nextExpense.originalCurrency);
      setAmountExpr(
        formatMinorForInput(nextExpense.originalAmountMinor, nextExpense.originalCurrency),
      );
      setExpenseDate(nextExpense.expenseDate);

      if (nextExpense.originalCurrency === trip.baseCurrency) {
        setFxOverrideMode('auto-ecb');
        setManualRateInput('');
        setManualBaseAmountInput('');
        setUseSeededAutoFx(false);
        setAutoFxState({ status: 'idle' });
      } else {
        const nextFxMode: FxOverrideMode =
          nextExpense.fxRateSource === 'manual-rate'
            ? 'manual-rate'
            : nextExpense.fxRateSource === 'manual-base-amount'
              ? 'manual-base-amount'
              : 'auto-ecb';
        setFxOverrideMode(nextFxMode);
        setManualRateInput(nextExpense.fxRateToBase > 0 ? String(nextExpense.fxRateToBase) : '');
        setManualBaseAmountInput(
          formatMinorForInput(nextExpense.baseAmountMinor, trip.baseCurrency),
        );
        const hasValidSeededAuto =
          nextExpense.fxRateSource === 'auto-ecb' && isSaneFxRate(nextExpense.fxRateToBase);
        setUseSeededAutoFx(hasValidSeededAuto);
        setAutoFxState(
          hasValidSeededAuto
            ? {
                status: 'ready',
                rate: nextExpense.fxRateToBase,
                rateDate: nextExpense.expenseDate,
                fromCache: true,
                isApproximateOfflineFallback: false,
              }
            : { status: 'idle' },
        );
      }

      setCheckedMemberIds(resolvedChecked);
      setSplitMode(nextExpense.splitMode);

      if (nextExpense.splitMode === 'exact') {
        const nextExact: Record<string, string> = {};
        for (const [mId, val] of Object.entries(nextExpense.splitInputs)) {
          nextExact[mId] = formatMinorForInput(val, nextExpense.originalCurrency);
        }
        setExactInputMap(nextExact);
      } else {
        setExactInputMap({});
      }

      const nextShares: Record<string, string> = {};
      for (const m of nextDisplayed) {
        nextShares[m.id] = '1';
      }
      if (nextExpense.splitMode === 'shares') {
        for (const [mId, val] of Object.entries(nextExpense.splitInputs)) {
          nextShares[mId] = String(val);
        }
      }
      setSharesInputMap(nextShares);

      if (nextExpense.splitMode === 'percentage') {
        const nextPct: Record<string, string> = {};
        for (const [mId, val] of Object.entries(nextExpense.splitInputs)) {
          nextPct[mId] = String(val);
        }
        setPercentageInputMap(nextPct);
      } else {
        setPercentageInputMap(buildEvenPercentageStrings(resolvedChecked));
      }

      setFormError(null);
    },
    [activeNonArchivedMembers, fullMembers, trip.baseCurrency],
  );

  // Auto-reseed if an unresolved conflict on this expense transitions true -> false
  // while ExpenseFormView remains mounted behind ConflictReviewModal.
  // When resolved offline (or when online drain transiently fails), prefer the rebased
  // queued proposal for form inputs while anchoring `baseRevision` to `serverExpense`.
  const prevHasUnresolvedConflictRef = useRef<boolean>(hasUnresolvedConflict);
  useEffect(() => {
    const wasConflicted = prevHasUnresolvedConflictRef.current;
    prevHasUnresolvedConflictRef.current = hasUnresolvedConflict;
    if (wasConflicted && !hasUnresolvedConflict) {
      const rebasedPending = editingExpense
        ? (outboxMutations.find(
            (m) =>
              m.tripId === trip.id &&
              m.expenseId === editingExpense.id &&
              (m.status === 'queued' || m.status === 'syncing'),
          ) ?? null)
        : null;
      if (rebasedPending) {
        reseedFormFromExpense(
          rebasedPending.proposedExpense,
          serverExpense ?? rebasedPending.baseSnapshot ?? rebasedPending.proposedExpense,
        );
      } else if (serverExpense) {
        reseedFormFromExpense(serverExpense);
      }
    }
  }, [editingExpense, hasUnresolvedConflict, outboxMutations, reseedFormFromExpense, serverExpense, trip.id]);

  const handleReloadLatest = useCallback(() => {
    if (serverExpense) {
      reseedFormFromExpense(serverExpense);
    }
  }, [reseedFormFromExpense, serverExpense]);

  // Inline Subgroup Creator state
  const [showInlineSubgroupCreator, setShowInlineSubgroupCreator] = useState<boolean>(false);
  const [inlineSubgroupName, setInlineSubgroupName] = useState<string>('');
  const [inlineSubgroupError, setInlineSubgroupError] = useState<string | null>(null);
  const inlineSubgroupAction = useAsyncAction({ scopeKey: trip.id });
  const isSavingSubgroup = inlineSubgroupAction.isBusy;

  // Form submission & validation state
  const [formError, setFormError] = useState<string | null>(null);
  const [submittingAction, setSubmittingAction] = useState<'close' | 'add-next' | null>(null);
  const submitInFlightRef = useRef<boolean>(false);
  const isSubmitting = submittingAction !== null;
  const [batchSavedInfo, setBatchSavedInfo] = useState<{
    description: string;
    formattedAmount: string;
    count: number;
    prefillReset: boolean;
  } | null>(null);

  // Math bar focus, form scroll & synchronous caret restoration refs
  const formSectionRef = useRef<HTMLElement | null>(null);
  const descriptionInputRef = useRef<HTMLInputElement | null>(null);
  const [mathTarget, setMathTarget] = useState<MathFocusTarget>({ kind: 'main' });
  const mainAmountInputRef = useRef<HTMLInputElement | null>(null);
  const fxBaseInputRef = useRef<HTMLInputElement | null>(null);
  const exactSplitInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingCaretRef = useRef<{ el: HTMLInputElement; pos: number } | null>(null);

  useLayoutEffect(() => {
    const pending = pendingCaretRef.current;
    if (!pending) return;
    pendingCaretRef.current = null;
    try {
      pending.el.focus();
      pending.el.setSelectionRange(pending.pos, pending.pos);
    } catch {
      // Ignore selection errors in environments without setSelectionRange
    }
  });

  // Historical ECB FX auto-fetcher whenever originalCurrency !== baseCurrency & mode === 'auto-ecb'
  useEffect(() => {
    if (originalCurrency === trip.baseCurrency) {
      setAutoFxState({ status: 'idle' });
      return;
    }
    if (fxOverrideMode !== 'auto-ecb') {
      return;
    }
    if (!ISO_DATE_REGEX.test(expenseDate) || !isValidUtcCalendarDate(expenseDate)) {
      return;
    }

    // Preserve seeded auto-ECB rate on initial mount (StrictMode-safe: zero ref mutation in effect)
    if (
      useSeededAutoFx &&
      initialSeededAutoEcbCurrency !== null &&
      initialSeededAutoEcbDate !== null &&
      originalCurrency === initialSeededAutoEcbCurrency &&
      expenseDate === initialSeededAutoEcbDate
    ) {
      return;
    }

    let cancelled = false;
    setAutoFxState({ status: 'loading' });

    void resolveHistoricalFxRate({
      fromCurrency: originalCurrency,
      toCurrency: trip.baseCurrency,
      expenseDate,
    }).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setAutoFxState({
          status: 'ready',
          rate: result.rate,
          rateDate: result.rateDate,
          fromCache: result.fromCache,
          isApproximateOfflineFallback: Boolean(result.isApproximateOfflineFallback),
        });
      } else {
        setAutoFxState({
          status: 'error',
          error: result.error,
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    expenseDate,
    fxOverrideMode,
    initialSeededAutoEcbCurrency,
    initialSeededAutoEcbDate,
    originalCurrency,
    trip.baseCurrency,
    useSeededAutoFx,
  ]);

  // Canonical ordered checked participant IDs
  const orderedCheckedIds = useMemo(() => {
    const checkedSet = new Set(checkedMemberIds);
    return displayedMembers.filter((m) => checkedSet.has(m.id)).map((m) => m.id);
  }, [checkedMemberIds, displayedMembers]);

  // Reset math target to main amount if its target input is no longer visible
  useEffect(() => {
    if (
      mathTarget.kind === 'exact-split' &&
      (splitMode !== 'exact' || !orderedCheckedIds.includes(mathTarget.memberId))
    ) {
      setMathTarget({ kind: 'main' });
    } else if (
      mathTarget.kind === 'fx-base' &&
      (originalCurrency === trip.baseCurrency || fxOverrideMode !== 'manual-base-amount')
    ) {
      setMathTarget({ kind: 'main' });
    }
  }, [fxOverrideMode, mathTarget, orderedCheckedIds, originalCurrency, splitMode]);

  // 1. Evaluate main original amount expression
  const mainAmountEval = useMemo(
    () => evaluateAmountExpressionToMinor(amountExpr, originalCurrency),
    [amountExpr, originalCurrency],
  );

  // 2. Resolve FX conversion & baseAmountMinor
  const resolvedConversion = useMemo(():
    | {
        ok: true;
        fxRateToBase: number;
        fxRateSource: FxRateSource;
        baseAmountMinor: number;
      }
    | { ok: false; errorKey: 'amount' | 'fx-rate' | 'fx-base' | 'fx-offline' } => {
    if (!mainAmountEval.ok) {
      // Even before mainAmount is entered, check if manual-base-amount has a valid preview
      return { ok: false, errorKey: 'amount' };
    }

    const origMinor = mainAmountEval.amountMinor;

    if (originalCurrency === trip.baseCurrency) {
      return {
        ok: true,
        fxRateToBase: 1,
        fxRateSource: 'same-currency',
        baseAmountMinor: origMinor,
      };
    }

    if (fxOverrideMode === 'manual-base-amount') {
      const baseEval = evaluateAmountExpressionToMinor(manualBaseAmountInput, trip.baseCurrency);
      if (!baseEval.ok) {
        return { ok: false, errorKey: 'fx-base' };
      }
      const origMajor = minorToMajorNumber(origMinor, originalCurrency);
      const baseMajor = minorToMajorNumber(baseEval.amountMinor, trip.baseCurrency);
      const derivedRate = origMajor > 0 ? baseMajor / origMajor : 0;
      if (!isSaneFxRate(derivedRate)) {
        return { ok: false, errorKey: 'fx-base' };
      }
      return {
        ok: true,
        fxRateToBase: derivedRate,
        fxRateSource: 'manual-base-amount',
        baseAmountMinor: baseEval.amountMinor,
      };
    }

    if (fxOverrideMode === 'manual-rate') {
      const rateEval = evaluateExpression(manualRateInput);
      if (!rateEval.ok || !isSaneFxRate(rateEval.value)) {
        return { ok: false, errorKey: 'fx-rate' };
      }
      try {
        const converted = convertMinorUnitsWithFx(
          origMinor,
          originalCurrency,
          trip.baseCurrency,
          rateEval.value,
        );
        return {
          ok: true,
          fxRateToBase: rateEval.value,
          fxRateSource: 'manual-rate',
          baseAmountMinor: converted,
        };
      } catch {
        return { ok: false, errorKey: 'fx-rate' };
      }
    }

    // auto-ecb mode
    if (autoFxState.status !== 'ready' || !isSaneFxRate(autoFxState.rate)) {
      return { ok: false, errorKey: 'fx-offline' };
    }
    try {
      const converted = convertMinorUnitsWithFx(
        origMinor,
        originalCurrency,
        trip.baseCurrency,
        autoFxState.rate,
      );
      return {
        ok: true,
        fxRateToBase: autoFxState.rate,
        fxRateSource: 'auto-ecb',
        baseAmountMinor: converted,
      };
    } catch {
      return { ok: false, errorKey: 'fx-rate' };
    }
  }, [
    autoFxState,
    fxOverrideMode,
    mainAmountEval,
    manualBaseAmountInput,
    manualRateInput,
    originalCurrency,
    trip.baseCurrency,
  ]);

  // 3. Evaluate split inputs & Hamilton apportionment preview
  const splitEvaluation = useMemo(() => {
    const builtInputs: Record<string, number> = {};
    const exactPerMemberEval: Record<
      string,
      { ok: true; minor: number; hasOperator: boolean } | { ok: false; reason: 'negative' | 'invalid' }
    > = {};
    let exactEnteredMinorSum = 0;
    let percentageSum = 0;
    let hasNegativeInput = false;
    let hasInvalidSyntaxInput = false;

    if (splitMode === 'equal') {
      for (const id of orderedCheckedIds) {
        builtInputs[id] = 1;
      }
    } else if (splitMode === 'exact') {
      for (const id of orderedCheckedIds) {
        const raw = exactInputMap[id] ?? '';
        const ev = evaluateExactSplitStringToMinor(raw, originalCurrency);
        exactPerMemberEval[id] = ev;
        if (ev.ok) {
          builtInputs[id] = ev.minor;
          exactEnteredMinorSum += ev.minor;
        } else {
          if (ev.reason === 'negative') hasNegativeInput = true;
          else hasInvalidSyntaxInput = true;
        }
      }
    } else if (splitMode === 'shares') {
      for (const id of orderedCheckedIds) {
        const raw = sharesInputMap[id] ?? '1';
        const parsed = parseNonNegativeDecimalInput(raw);
        if (parsed.ok) {
          builtInputs[id] = parsed.value;
        } else {
          if (parsed.reason === 'negative') hasNegativeInput = true;
          else hasInvalidSyntaxInput = true;
        }
      }
    } else if (splitMode === 'percentage') {
      for (const id of orderedCheckedIds) {
        const raw = percentageInputMap[id] ?? '0';
        const parsed = parseNonNegativeDecimalInput(raw);
        if (parsed.ok) {
          builtInputs[id] = parsed.value;
          percentageSum += parsed.value;
        } else {
          if (parsed.reason === 'negative') hasNegativeInput = true;
          else hasInvalidSyntaxInput = true;
        }
      }
    }

    if (
      !resolvedConversion.ok ||
      orderedCheckedIds.length === 0 ||
      hasNegativeInput ||
      hasInvalidSyntaxInput
    ) {
      return {
        apportion: null,
        builtInputs,
        exactPerMemberEval,
        exactEnteredMinorSum,
        percentageSum,
        hasNegativeInput,
        hasInvalidSyntaxInput,
      };
    }

    const apportion = tryApportionSplitsMinorUnits({
      expenseId: draftExpenseId,
      baseAmountMinor: resolvedConversion.baseAmountMinor,
      originalAmountMinor: mainAmountEval.ok ? mainAmountEval.amountMinor : undefined,
      splitMode,
      participantIds: orderedCheckedIds,
      splitInputs: builtInputs,
    });

    return {
      apportion,
      builtInputs,
      exactPerMemberEval,
      exactEnteredMinorSum,
      percentageSum,
      hasNegativeInput,
      hasInvalidSyntaxInput,
    };
  }, [
    draftExpenseId,
    exactInputMap,
    mainAmountEval,
    orderedCheckedIds,
    originalCurrency,
    percentageInputMap,
    resolvedConversion,
    sharesInputMap,
    splitMode,
  ]);

  const isSolo = useMemo(() => {
    const splitsReady =
      splitEvaluation.apportion && splitEvaluation.apportion.ok
        ? splitEvaluation.apportion.splitsBaseMinorUnits
        : undefined;
    return isSoloExpense({
      type: editingExpense?.type ?? 'expense',
      payerMemberId,
      splitMode,
      participantIds: orderedCheckedIds,
      ...(splitsReady
        ? {
            splitInputs: splitEvaluation.builtInputs,
            splitsBaseMinorUnits: splitsReady,
          }
        : {}),
    });
  }, [
    editingExpense?.type,
    orderedCheckedIds,
    payerMemberId,
    splitEvaluation.apportion,
    splitEvaluation.builtInputs,
    splitMode,
  ]);

  function applyParticipantSelection(nextIds: string[], nextMode?: SplitMode) {
    setFormError(null);
    const nextSet = new Set(nextIds);
    const orderedNext = displayedMembers.filter((m) => nextSet.has(m.id)).map((m) => m.id);
    setCheckedMemberIds(orderedNext);
    const effectiveMode = nextMode ?? splitMode;
    if (nextMode) {
      setSplitMode(nextMode);
    }
    if (effectiveMode === 'percentage' && orderedNext.length > 0) {
      setPercentageInputMap((prev) => ({
        ...prev,
        ...buildEvenPercentageStrings(orderedNext),
      }));
    }
  }

  function handleToggleMemberChecked(memberId: string) {
    if (checkedMemberIds.includes(memberId)) {
      applyParticipantSelection(checkedMemberIds.filter((id) => id !== memberId));
    } else {
      applyParticipantSelection([...checkedMemberIds, memberId]);
    }
  }

  function handleSwitchSplitMode(nextMode: SplitMode) {
    setFormError(null);
    setSplitMode(nextMode);
    if (nextMode === 'percentage' && orderedCheckedIds.length > 0) {
      // Preserve existing percentages if they already sum to 100 ± 0.01%; otherwise distribute evenly
      let currentSum = 0;
      let allValid = true;
      for (const id of orderedCheckedIds) {
        const raw = percentageInputMap[id];
        if (raw === undefined || raw.trim() === '') {
          allValid = false;
          break;
        }
        const parsed = parseNonNegativeDecimalInput(raw);
        if (!parsed.ok) {
          allValid = false;
          break;
        }
        currentSum += parsed.value;
      }
      if (!allValid || Math.abs(currentSum - 100) > 0.01) {
        setPercentageInputMap((prev) => ({
          ...prev,
          ...buildEvenPercentageStrings(orderedCheckedIds),
        }));
      }
    } else if (nextMode === 'shares') {
      setSharesInputMap((prev) => {
        const next = { ...prev };
        for (const id of orderedCheckedIds) {
          if (!next[id] || next[id]!.trim() === '') {
            next[id] = '1';
          }
        }
        return next;
      });
    }
  }

  function handleInsertMathOperator(symbol: string) {
    setFormError(null);

    let targetInputEl: HTMLInputElement | null = mainAmountInputRef.current;
    let currentValue = amountExpr;
    let updateValue: (next: string) => void = setAmountExpr;

    if (
      mathTarget.kind === 'exact-split' &&
      splitMode === 'exact' &&
      orderedCheckedIds.includes(mathTarget.memberId)
    ) {
      const mId = mathTarget.memberId;
      targetInputEl = exactSplitInputRefs.current[mId] ?? null;
      currentValue = exactInputMap[mId] ?? '';
      updateValue = (next: string) => {
        setExactInputMap((prev) => ({ ...prev, [mId]: next }));
      };
    } else if (
      mathTarget.kind === 'fx-base' &&
      originalCurrency !== trip.baseCurrency &&
      fxOverrideMode === 'manual-base-amount'
    ) {
      targetInputEl = fxBaseInputRef.current;
      currentValue = manualBaseAmountInput;
      updateValue = setManualBaseAmountInput;
    }

    let selStart = currentValue.length;
    let selEnd = currentValue.length;

    if (
      targetInputEl &&
      typeof document !== 'undefined' &&
      document.activeElement === targetInputEl &&
      typeof targetInputEl.selectionStart === 'number' &&
      typeof targetInputEl.selectionEnd === 'number'
    ) {
      selStart = targetInputEl.selectionStart;
      selEnd = targetInputEl.selectionEnd;
    }

    const nextValue =
      currentValue.slice(0, selStart) + symbol + currentValue.slice(selEnd);
    const nextCaretPos = selStart + symbol.length;

    if (targetInputEl) {
      pendingCaretRef.current = { el: targetInputEl, pos: nextCaretPos };
    }
    updateValue(nextValue);
  }

  async function handleSaveInlineSubgroup() {
    if (inlineSubgroupAction.isBusyRef.current) return;
    const trimmed = inlineSubgroupName.trim();
    if (!trimmed || trimmed.length > 40) {
      setInlineSubgroupError(s.inlineSubgroupErrEmptyName);
      return;
    }
    if (orderedCheckedIds.length === 0) {
      setInlineSubgroupError(s.inlineSubgroupErrNoMembers);
      return;
    }
    await inlineSubgroupAction.run(async ({ isCurrent }) => {
      setInlineSubgroupError(null);
      try {
        await saveSubgroup(trip.id, {
          name: trimmed,
          memberIds: orderedCheckedIds,
        });
        if (isCurrent()) {
          setInlineSubgroupName('');
          setShowInlineSubgroupCreator(false);
        }
      } catch (err: unknown) {
        if (isCurrent()) {
          setInlineSubgroupError(
            formatLocalizedError(err, locale, s.inlineSubgroupErrEmptyName),
          );
        }
      }
    });
  }

  function handleSubgroupInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void handleSaveInlineSubgroup();
    }
  }

  function handleResetBatchDefaults() {
    const defaultPayerId =
      workspace.myMemberId && activeNonArchivedMembers.some((m) => m.id === workspace.myMemberId)
        ? workspace.myMemberId
        : (activeNonArchivedMembers[0]?.id ?? '');
    const allActiveIds = activeNonArchivedMembers.map((m) => m.id);
    const defaultShares: Record<string, string> = {};
    for (const m of displayedMembers) {
      defaultShares[m.id] = '1';
    }

    setPayerMemberId(defaultPayerId);
    setExpenseDate(getTodayLocalIsoDate());
    setOriginalCurrency(trip.baseCurrency);
    setFxOverrideMode('auto-ecb');
    setManualRateInput('');
    setManualBaseAmountInput('');
    setUseSeededAutoFx(false);
    setAutoFxState({ status: 'idle' });
    setCheckedMemberIds(allActiveIds);
    setSplitMode('equal');
    setExactInputMap({});
    setSharesInputMap(defaultShares);
    setPercentageInputMap(buildEvenPercentageStrings(allActiveIds));
    setFormError(null);
    setBatchSavedInfo((prev) => (prev ? { ...prev, prefillReset: true } : null));
    descriptionInputRef.current?.focus();
  }

  async function performSave(afterSaveMode: 'close' | 'add-next') {
    if (isFormReadOnly || submitInFlightRef.current || isSubmitting) return;
    setFormError(null);

    if (!payerMemberId || !displayedMembers.some((m) => m.id === payerMemberId)) {
      setFormError(s.errPayerRequired);
      return;
    }

    const trimmedDesc = stripControlAndBidiChars(description);
    if (trimmedDesc.length === 0) {
      setFormError(s.errDescriptionRequired);
      return;
    }
    if (trimmedDesc.length > 160) {
      setFormError(s.errDescriptionTooLong);
      return;
    }

    if (!ISO_DATE_REGEX.test(expenseDate) || !isValidUtcCalendarDate(expenseDate)) {
      setFormError(s.errDateInvalid);
      return;
    }

    if (!mainAmountEval.ok) {
      setFormError(
        amountExpr.trim().length === 0
          ? s.errAmountRequired
          : s.errExpressionByCode(mainAmountEval.code),
      );
      return;
    }

    if (!resolvedConversion.ok) {
      if (resolvedConversion.errorKey === 'fx-offline') {
        setFormError(s.errFxUnavailableOffline);
      } else if (resolvedConversion.errorKey === 'fx-base') {
        setFormError(s.errFxBaseAmountInvalid);
      } else {
        setFormError(s.errFxRateInvalid);
      }
      return;
    }

    if (orderedCheckedIds.length === 0) {
      setFormError(s.errNoParticipants);
      return;
    }

    const maxAllowedParticipants = getMaxExpenseParticipants(
      splitMode,
      originalCurrency === trip.baseCurrency,
    );
    if (orderedCheckedIds.length > maxAllowedParticipants) {
      setFormError(
        ams.expenseParticipantCapError(orderedCheckedIds.length, maxAllowedParticipants),
      );
      return;
    }

    if (splitEvaluation.hasNegativeInput) {
      setFormError(s.errNegativeSplitInput);
      return;
    }

    if (splitEvaluation.hasInvalidSyntaxInput) {
      setFormError(s.errInvalidSplitInput);
      return;
    }

    const apportionResult = tryApportionSplitsMinorUnits({
      expenseId: draftExpenseId,
      baseAmountMinor: resolvedConversion.baseAmountMinor,
      originalAmountMinor: mainAmountEval.amountMinor,
      splitMode,
      participantIds: orderedCheckedIds,
      splitInputs: splitEvaluation.builtInputs,
    });

    if (!apportionResult.ok) {
      switch (apportionResult.code) {
        case 'NO_PARTICIPANTS':
          setFormError(s.errNoParticipants);
          break;
        case 'NEGATIVE_SPLIT_INPUT':
          setFormError(s.errNegativeSplitInput);
          break;
        case 'EXACT_SUM_MISMATCH':
          setFormError(
            s.errExactSumMismatch(
              formatMinorUnits(splitEvaluation.exactEnteredMinorSum, originalCurrency, locale),
              formatMinorUnits(mainAmountEval.amountMinor, originalCurrency, locale),
            ),
          );
          break;
        case 'ZERO_TOTAL_SHARES':
          setFormError(s.errZeroTotalShares);
          break;
        case 'PERCENTAGE_SUM_MISMATCH':
          setFormError(
            s.errPercentageSumMismatch(formatCleanPercentageSum(splitEvaluation.percentageSum)),
          );
          break;
        default:
          setFormError(s.errGenericSplitInvalid);
          break;
      }
      return;
    }

    const splitsMap = apportionResult.splitsBaseMinorUnits;
    let verifiedSum = 0;
    for (const share of Object.values(splitsMap)) {
      if (!Number.isSafeInteger(share) || share < 0) {
        setFormError(s.errGenericSplitInvalid);
        return;
      }
      verifiedSum += share;
    }
    if (verifiedSum !== resolvedConversion.baseAmountMinor) {
      setFormError(s.errGenericSplitInvalid);
      return;
    }

    const canActAsMember = (member: TripMember | undefined): member is TripMember =>
      Boolean(
        member &&
          (workspace.isAdmin ||
            member.claimedByUids.includes(account.uid) ||
            (!isMemberProtected(member.protectionMode) && member.claimedByUids.length === 0)),
      );

    const myMember = workspace.myMemberId
      ? fullMembers.find((m) => m.id === workspace.myMemberId)
      : undefined;
    const claimedActive = fullMembers.find(
      (m) => !m.isArchived && m.claimedByUids.includes(account.uid),
    );
    const claimedAny = fullMembers.find((m) => m.claimedByUids.includes(account.uid));
    const unlockedActive = fullMembers.find(
      (m) =>
        !m.isArchived && !isMemberProtected(m.protectionMode) && m.claimedByUids.length === 0,
    );
    const unlockedAny = fullMembers.find(
      (m) => !isMemberProtected(m.protectionMode) && m.claimedByUids.length === 0,
    );
    const payerCandidate = fullMembers.find((m) => m.id === payerMemberId);
    const adminFallback = workspace.isAdmin ? fullMembers[0] : undefined;

    const resolvedActorMember =
      (canActAsMember(myMember) ? myMember : undefined) ??
      claimedActive ??
      claimedAny ??
      unlockedActive ??
      unlockedAny ??
      (canActAsMember(payerCandidate) ? payerCandidate : undefined) ??
      adminFallback;

    if (!resolvedActorMember) {
      setFormError(s.errActorProfileRequired);
      return;
    }

    const actorMemberId = resolvedActorMember.id;
    const nowIso = new Date().toISOString();

    submitInFlightRef.current = true;
    setSubmittingAction(afterSaveMode);
    try {
      if (editingExpense) {
        const anchorSnapshot = anchorExpense ?? editingExpense;
        const anchorRevision = anchorSnapshot.revision;
        const proposedExpense: Expense = {
          id: editingExpense.id,
          tripId: editingExpense.tripId,
          type: editingExpense.type,
          description: trimmedDesc,
          payerMemberId,
          originalAmountMinor: mainAmountEval.amountMinor,
          originalCurrency,
          fxRateToBase: resolvedConversion.fxRateToBase,
          fxRateSource: resolvedConversion.fxRateSource,
          baseAmountMinor: resolvedConversion.baseAmountMinor,
          splitMode,
          splitInputs: { ...splitEvaluation.builtInputs },
          splitsBaseMinorUnits: { ...splitsMap },
          expenseDate,
          revision: anchorRevision + 1,
          createdAtIso: anchorSnapshot.createdAtIso,
          updatedAtIso: nowIso,
          createdByMemberId: anchorSnapshot.createdByMemberId,
          createdByUid: anchorSnapshot.createdByUid,
          updatedByMemberId: actorMemberId,
          updatedByUid: account.uid,
          isDeleted: false,
        };

        await submitExpenseMutation({
          tripId: trip.id,
          expenseId: editingExpense.id,
          opType: 'update',
          baseRevision: anchorRevision,
          baseSnapshot: anchorSnapshot,
          proposedExpense,
        });
      } else {
        const proposedExpense: Expense = {
          id: draftExpenseId,
          tripId: trip.id,
          type: 'expense',
          description: trimmedDesc,
          payerMemberId,
          originalAmountMinor: mainAmountEval.amountMinor,
          originalCurrency,
          fxRateToBase: resolvedConversion.fxRateToBase,
          fxRateSource: resolvedConversion.fxRateSource,
          baseAmountMinor: resolvedConversion.baseAmountMinor,
          splitMode,
          splitInputs: { ...splitEvaluation.builtInputs },
          splitsBaseMinorUnits: { ...splitsMap },
          expenseDate,
          revision: 1,
          createdAtIso: nowIso,
          updatedAtIso: nowIso,
          createdByMemberId: actorMemberId,
          createdByUid: account.uid,
          updatedByMemberId: actorMemberId,
          updatedByUid: account.uid,
          isDeleted: false,
        };

        await submitExpenseMutation({
          tripId: trip.id,
          expenseId: draftExpenseId,
          opType: 'create',
          baseRevision: 0,
          baseSnapshot: null,
          proposedExpense,
        });
      }

      if (!editingExpense && afterSaveMode === 'add-next') {
        const formattedSavedAmount = formatMinorUnits(
          mainAmountEval.amountMinor,
          originalCurrency,
          locale,
        );
        setDraftExpenseId(generateRandomId('exp'));
        setDescription('');
        setAmountExpr('');
        setFormError(null);
        setMathTarget({ kind: 'main' });
        if (fxOverrideMode === 'manual-base-amount') {
          setManualBaseAmountInput('');
        }
        if (splitMode === 'exact') {
          setExactInputMap({});
        }
        setBatchSavedInfo((prev) => ({
          description: trimmedDesc,
          formattedAmount: formattedSavedAmount,
          count: (prev?.count ?? 0) + 1,
          prefillReset: false,
        }));
        setAddMembersRawInput('');
        setAddMembersModalMode(null);
        setPayerAddNotice(null);
        setParticipantsAddNotice(null);
        if (typeof formSectionRef.current?.scrollIntoView === 'function') {
          formSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        descriptionInputRef.current?.focus({ preventScroll: true });
      } else {
        setAddMembersRawInput('');
        setAddMembersModalMode(null);
        onSaved();
      }
    } catch (err: unknown) {
      if (editingExpense && err instanceof SyncEngineError && err.code === 'PERMISSION_DENIED') {
        setFormError(s.pinLockReadOnlyTitle);
      } else if (
        (err instanceof SyncEngineError && err.code === 'CONFLICT') ||
        (err instanceof Error && err.message.includes('resolveOutboxConflict'))
      ) {
        setFormError(s.conflictReadOnlyTitle);
      } else {
        setFormError(formatLocalizedError(err, locale, s.errGenericSplitInvalid));
      }
    } finally {
      submitInFlightRef.current = false;
      setSubmittingAction(null);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void performSave('close');
  }

  const mathTargetMemberName =
    mathTarget.kind === 'exact-split'
      ? displayedMembers.find((m) => m.id === mathTarget.memberId)?.nickname ?? ''
      : '';

  const percentageSumFormatted = formatCleanPercentageSum(splitEvaluation.percentageSum);
  const isPercentageBalanced =
    orderedCheckedIds.length > 0 &&
    !splitEvaluation.hasNegativeInput &&
    !splitEvaluation.hasInvalidSyntaxInput &&
    Math.abs(splitEvaluation.percentageSum - 100) <= 0.01;

  const exactRemainingMinor = mainAmountEval.ok
    ? mainAmountEval.amountMinor - splitEvaluation.exactEnteredMinorSum
    : null;

  const splitModeRef = useRef<SplitMode>(splitMode);
  splitModeRef.current = splitMode;
  const orderedCheckedIdsRef = useRef<readonly string[]>(orderedCheckedIds);
  orderedCheckedIdsRef.current = orderedCheckedIds;
  const percentageInputMapRef = useRef<Record<string, string>>(percentageInputMap);
  percentageInputMapRef.current = percentageInputMap;

  const maxExpenseParticipants = getMaxExpenseParticipants(
    splitMode,
    originalCurrency === trip.baseCurrency,
  );

  function openAddMembersModal(
    mode: Exclude<AddTripMembersModalMode, 'trip-settings'>,
    triggerEl: HTMLButtonElement,
  ) {
    activeAddTriggerRef.current = triggerEl;
    setFormError(null);
    setAddMembersModalMode(mode);
  }

  function handleAddMembersSuccess(
    result: AddTripMembersBatchResult,
    meta: AddTripMembersSuccessMeta,
  ) {
    const resolvedById = new Map<string, TripMember>();
    for (const m of result.addedMembers) resolvedById.set(m.id, m);
    for (const m of result.existingMatchedMembers) resolvedById.set(m.id, m);
    const resolvedMembers = Array.from(resolvedById.values());
    const resolvedIds = resolvedMembers.map((m) => m.id);

    const prevCheckedIds = orderedCheckedIdsRef.current;
    const prevCheckedSet = new Set(prevCheckedIds);
    const newlyCheckedMembers = resolvedMembers.filter((m) => !prevCheckedSet.has(m.id));
    const newlyCheckedIds = newlyCheckedMembers.map((m) => m.id);
    const currentMode = splitModeRef.current;
    let zeroShareHint = '';

    if (meta.includeInExpense && resolvedIds.length > 0) {
      setCheckedMemberIds((prev) => Array.from(new Set([...prev, ...resolvedIds])));

      if (newlyCheckedIds.length > 0) {
        if (currentMode === 'shares') {
          setSharesInputMap((prev) => {
            const next = { ...prev };
            for (const id of newlyCheckedIds) {
              if (!next[id]) next[id] = '1';
            }
            return next;
          });
        } else if (currentMode === 'percentage') {
          const prevEven = buildEvenPercentageStrings(prevCheckedIds);
          const wasPreviouslyEven =
            prevCheckedIds.length > 0 &&
            prevCheckedIds.every(
              (id) => (percentageInputMapRef.current[id] ?? '').trim() === (prevEven[id] ?? ''),
            );
          if (wasPreviouslyEven) {
            const mergedOrder = [...prevCheckedIds, ...newlyCheckedIds];
            setPercentageInputMap((prev) => ({
              ...prev,
              ...buildEvenPercentageStrings(mergedOrder),
            }));
          } else {
            setPercentageInputMap((prev) => {
              const next = { ...prev };
              for (const id of newlyCheckedIds) {
                if (next[id] === undefined) next[id] = '0';
              }
              return next;
            });
            zeroShareHint = ams.zeroSharePercentageHint(
              newlyCheckedMembers.map((m) => m.nickname).join(', '),
            );
          }
        } else if (currentMode === 'exact') {
          zeroShareHint = ams.zeroShareExactHint(
            newlyCheckedMembers.map((m) => m.nickname).join(', '),
          );
        }
      }
    }

    if (meta.setAsPayer && resolvedMembers.length === 1) {
      setPayerMemberId(resolvedMembers[0]!.id);
    }

    const addedNamesStr = result.addedMembers.map((m) => m.nickname).join(', ');
    const matchedNamesStr = result.existingMatchedMembers.map((m) => m.nickname).join(', ');
    let noticeText = '';
    if (result.addedMembers.length > 0 && result.existingMatchedMembers.length > 0) {
      noticeText = ams.successAddedMixedNotice(addedNamesStr, matchedNamesStr);
    } else if (result.addedMembers.length > 0) {
      noticeText = meta.includeInExpense
        ? ams.successAddedIncludedNotice(addedNamesStr)
        : ams.successAddedTripOnlyNotice(addedNamesStr);
    } else if (result.existingMatchedMembers.length > 0) {
      noticeText =
        meta.setAsPayer && resolvedMembers.length === 1
          ? ams.successPayerSetNotice(resolvedMembers[0]!.nickname)
          : ams.successMatchedOnlyNotice(matchedNamesStr, result.existingMatchedMembers.length);
    }
    if (zeroShareHint) {
      noticeText = noticeText ? `${noticeText} ${zeroShareHint}` : zeroShareHint;
    }

    const openedMode = addMembersModalMode;
    setAddMembersRawInput('');
    setAddMembersModalMode(null);
    setFormError(null);
    if (openedMode === 'expense-payer') {
      setPayerAddNotice(noticeText || null);
      setParticipantsAddNotice(null);
    } else {
      setParticipantsAddNotice(noticeText || null);
      setPayerAddNotice(null);
    }
  }

  return (
    <section
      ref={formSectionRef}
      data-testid="expense-form-view"
      data-rm-unsaved-draft={addMembersRawInput.trim().length > 0 ? 'true' : undefined}
      className="max-w-2xl mx-auto space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rm-border)] pb-2">
        <h2 className="text-lg font-semibold">
          {editingExpense ? s.headingEdit : s.headingCreate}
        </h2>
      </div>

      <ExpenseFormBanners
        editingExpense={editingExpense}
        duplicateDraftExpense={duplicateDraftExpense}
        batchSavedInfo={batchSavedInfo}
        isPinLockedReadOnly={isPinLockedReadOnly}
        creatorMember={creatorMember}
        hasUnresolvedConflict={hasUnresolvedConflict}
        hasRemoteUpdate={hasRemoteUpdate}
        onResetBatchDefaults={handleResetBatchDefaults}
        onOpenConflictModal={() => setConflictModalOpen(true)}
        onReloadLatest={handleReloadLatest}
      />

      <form
        onSubmit={handleSubmit}
        noValidate
        className="border border-[var(--rm-border)] rounded-xl bg-[var(--rm-surface)] p-3.5 sm:p-5 space-y-4 [&_input]:scroll-mb-52 [&_select]:scroll-mb-52"
      >
        {/* 1. Meno / Platil (Full-width line + optional Add Member trigger) */}
        <div>
          <div className="flex flex-wrap items-end justify-between gap-2 mb-1">
            <label htmlFor="expense-payer-select" className="text-sm font-medium">
              {s.payerLabel}
            </label>
            {!isReadOnlyDemo && (
              <Button
                ref={payerAddTriggerRef}
                variant="subtle"
                size="xs"
                disabled={isFormReadOnly}
                leftIcon={<UserPlusIcon className="h-4 w-4 shrink-0" />}
                data-testid="expense-payer-add-member-btn"
                onClick={(e) => {
                  e.currentTarget.focus();
                  openAddMembersModal('expense-payer', e.currentTarget);
                }}
              >
                {ams.triggerExpensePayerBtn}
              </Button>
            )}
          </div>
          <select
            id="expense-payer-select"
            data-testid="expense-payer-select"
            value={payerMemberId}
            disabled={isFormReadOnly}
            onChange={(e) => {
              setPayerMemberId(e.target.value);
              setFormError(null);
            }}
            className="w-full min-w-0 min-h-[44px] pl-3 pr-9 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
          >
            {displayedMembers.map((m) => (
              <option key={m.id} value={m.id}>
                {archivedDisambiguationIds.has(m.id)
                  ? `${m.nickname} (${ams.archivedMemberSuffix})`
                  : m.nickname}
              </option>
            ))}
          </select>
          <div role="status" aria-live="polite" data-testid="expense-payer-add-status">
            {payerAddNotice && (
              <div className="mt-1.5 rounded-lg border border-[var(--rm-primary)] bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] px-3 py-2 text-xs font-medium flex items-start justify-between gap-2">
                <span className="flex items-start gap-1.5 min-w-0">
                  <CheckIcon className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                    {payerAddNotice}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={ams.dismissNoticeAriaLabel}
                  data-testid="expense-payer-add-status-dismiss"
                  onClick={() => setPayerAddNotice(null)}
                  className="-my-2 -mr-2 shrink-0"
                >
                  <CloseIcon className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* 2. Za čo / Účel (Full-width line) */}
        <div>
          <label htmlFor="expense-description-input" className="block text-sm font-medium mb-1">
            {s.descriptionLabel}
          </label>
          <input
            ref={descriptionInputRef}
            id="expense-description-input"
            data-testid="expense-description-input"
            type="text"
            maxLength={160}
            disabled={isFormReadOnly}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              setFormError(null);
            }}
            placeholder={s.descriptionPlaceholder}
            className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
          />
        </div>

        {/* 3. Suma + Mena + Inline Math Bar directly below */}
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_6.25rem] gap-2">
            <div className="min-w-0">
              <label htmlFor="expense-amount-input" className="block text-sm font-medium mb-1">
                {s.amountLabel}
              </label>
              <input
                ref={mainAmountInputRef}
                id="expense-amount-input"
                data-testid="expense-amount-input"
                type="text"
                inputMode="decimal"
                maxLength={120}
                disabled={isFormReadOnly}
                value={amountExpr}
                onFocus={() => setMathTarget({ kind: 'main' })}
                onChange={(e) => {
                  setMathTarget({ kind: 'main' });
                  setAmountExpr(e.target.value);
                  setFormError(null);
                }}
                placeholder={s.amountPlaceholder}
                className="w-full min-w-[44px] min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base tabular-nums"
              />
            </div>

            <div className="min-w-0">
              <label htmlFor="expense-currency-select" className="block text-sm font-medium mb-1">
                {s.currencyLabel}
              </label>
              <select
                id="expense-currency-select"
                data-testid="expense-currency-select"
                disabled={isFormReadOnly}
                value={originalCurrency}
                onChange={(e) => {
                  const nextCurr = e.target.value as SupportedCurrency;
                  if (nextCurr !== originalCurrency) {
                    setUseSeededAutoFx(false);
                    setAutoFxState({ status: 'idle' });
                  }
                  setOriginalCurrency(nextCurr);
                  setFormError(null);
                }}
                className="w-full min-w-[44px] min-h-[44px] pl-2.5 pr-9 py-2 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base font-medium"
              >
                {SUPPORTED_CURRENCIES_LIST.map((ccy) => (
                  <option key={ccy} value={ccy}>
                    {ccy}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Inline Math Bar directly below Amount input (never covered by virtual keyboard) */}
          <div
            role="group"
            aria-label={s.mathBarAriaLabel}
            data-testid="inline-math-bar"
            className="space-y-1.5"
          >
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
              {MATH_OPERATORS.map((op) => (
                <button
                  key={op.id}
                  type="button"
                  data-testid={`math-op-${op.id}`}
                  disabled={isFormReadOnly}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleInsertMathOperator(op.symbol)}
                  className="min-h-[44px] min-w-[44px] px-2 py-2 rounded-lg border border-[var(--rm-input-border)] bg-[var(--rm-subtle)] text-[var(--rm-text)] text-base font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {op.symbol}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="min-w-0 text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
                {mathTarget.kind === 'exact-split' && mathTargetMemberName
                  ? s.mathTargetSplitHint(mathTargetMemberName)
                  : mathTarget.kind === 'fx-base'
                    ? s.mathTargetFxBaseHint
                    : s.mathTargetMainHint}
              </span>

              {amountExpr.trim().length > 0 && (
                <span
                  aria-live="polite"
                  data-testid="amount-math-preview"
                  className={`font-semibold tabular-nums break-words ${
                    mainAmountEval.ok
                      ? 'text-[var(--rm-pos)]'
                      : 'text-[var(--rm-neg)] inline-flex items-center gap-1'
                  }`}
                >
                  {!mainAmountEval.ok && (
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.25"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      className="w-3.5 h-3.5 shrink-0"
                    >
                      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                      <path d="M12 9v4" />
                      <path d="M12 17h.01" />
                    </svg>
                  )}
                  <span>
                    {mainAmountEval.ok
                      ? `= ${formatMinorUnits(mainAmountEval.amountMinor, originalCurrency, locale)}`
                      : s.errExpressionByCode(mainAmountEval.code)}
                  </span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* 4. Dátum + Multi-Currency Historical FX & Revolut Card Override Box */}
        <div className="space-y-3">
          <div>
            <label htmlFor="expense-date-input" className="block text-sm font-medium mb-1">
              {s.dateLabel}
            </label>
            <input
              id="expense-date-input"
              data-testid="expense-date-input"
              type="date"
              disabled={isFormReadOnly}
              value={expenseDate}
              onChange={(e) => {
                const nextDate = e.target.value;
                if (nextDate !== expenseDate) {
                  setUseSeededAutoFx(false);
                  setAutoFxState({ status: 'idle' });
                }
                setExpenseDate(nextDate);
                setFormError(null);
              }}
              className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
            />
          </div>

          {originalCurrency !== trip.baseCurrency && (
            <FxOverridePanel
              originalCurrency={originalCurrency}
              baseCurrency={trip.baseCurrency}
              fxOverrideMode={fxOverrideMode}
              autoFxState={autoFxState}
              manualRateInput={manualRateInput}
              manualBaseAmountInput={manualBaseAmountInput}
              convertedBaseAmountMinor={
                resolvedConversion.ok ? resolvedConversion.baseAmountMinor : null
              }
              isFormReadOnly={isFormReadOnly}
              fxBaseInputRef={fxBaseInputRef}
              onSelectMode={(modeKey) => {
                if (modeKey !== fxOverrideMode) {
                  setUseSeededAutoFx(false);
                }
                setFxOverrideMode(modeKey);
                setFormError(null);
              }}
              onManualRateChange={(val) => {
                setManualRateInput(val);
                setFormError(null);
              }}
              onManualBaseFocus={() => setMathTarget({ kind: 'fx-base' })}
              onManualBaseChange={(val) => {
                setMathTarget({ kind: 'fx-base' });
                setManualBaseAmountInput(val);
                setFormError(null);
              }}
            />
          )}
        </div>

        <ParticipantsSplitSection
          baseCurrency={trip.baseCurrency}
          originalCurrency={originalCurrency}
          displayedMembers={displayedMembers}
          activeNonArchivedMembers={activeNonArchivedMembers}
          subgroups={workspace.subgroups}
          orderedCheckedIds={orderedCheckedIds}
          payerMemberId={payerMemberId}
          isSolo={isSolo}
          splitMode={splitMode}
          isFormReadOnly={isFormReadOnly}
          exactInputMap={exactInputMap}
          sharesInputMap={sharesInputMap}
          percentageInputMap={percentageInputMap}
          exactPerMemberEval={splitEvaluation.exactPerMemberEval}
          apportionSplits={
            splitEvaluation.apportion?.ok ? splitEvaluation.apportion.splitsBaseMinorUnits : null
          }
          hasNegativeInput={splitEvaluation.hasNegativeInput}
          hasInvalidSyntaxInput={splitEvaluation.hasInvalidSyntaxInput}
          exactRemainingMinor={exactRemainingMinor}
          isPercentageBalanced={isPercentageBalanced}
          percentageSumFormatted={percentageSumFormatted}
          showInlineSubgroupCreator={showInlineSubgroupCreator}
          inlineSubgroupName={inlineSubgroupName}
          inlineSubgroupError={inlineSubgroupError}
          isSavingSubgroup={isSavingSubgroup}
          exactSplitInputRefs={exactSplitInputRefs}
          onApplyParticipantSelection={applyParticipantSelection}
          onToggleMemberChecked={handleToggleMemberChecked}
          onSwitchSplitMode={handleSwitchSplitMode}
          onToggleInlineSubgroupCreator={() => {
            setInlineSubgroupError(null);
            setShowInlineSubgroupCreator((prev) => !prev);
          }}
          onInlineSubgroupNameChange={(val) => {
            setInlineSubgroupName(val);
            setInlineSubgroupError(null);
          }}
          onSubgroupInputKeyDown={handleSubgroupInputKeyDown}
          onSaveInlineSubgroup={() => void handleSaveInlineSubgroup()}
          onCancelInlineSubgroup={() => {
            setShowInlineSubgroupCreator(false);
            setInlineSubgroupError(null);
          }}
          onExactSplitFocus={(memberId) => setMathTarget({ kind: 'exact-split', memberId })}
          onSplitInputChange={(memberId, val) => {
            setFormError(null);
            if (splitMode === 'exact') {
              setMathTarget({ kind: 'exact-split', memberId });
              setExactInputMap((prev) => ({ ...prev, [memberId]: val }));
            } else if (splitMode === 'shares') {
              setSharesInputMap((prev) => ({ ...prev, [memberId]: val }));
            } else {
              setPercentageInputMap((prev) => ({ ...prev, [memberId]: val }));
            }
          }}
          archivedDisambiguationIds={archivedDisambiguationIds}
          canAddMembers={!isReadOnlyDemo}
          addMembersTriggerRef={participantsAddTriggerRef}
          addMembersNotice={participantsAddNotice}
          onOpenAddMembers={(triggerEl) => openAddMembersModal('expense-participants', triggerEl)}
          onDismissAddMembersNotice={() => setParticipantsAddNotice(null)}
        />

        {/* Unified In-Flow Save Footer (consistent Create & Edit action structure, preserving batch Done) */}
        <div
          data-testid="expense-sticky-footer"
          className="-mx-3.5 sm:-mx-5 -mb-3.5 sm:-mb-5 px-3.5 sm:px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] rounded-b-xl border-t border-[var(--rm-border)] bg-[var(--rm-surface)] space-y-2"
        >
          {formError && (
            <Callout variant="danger" data-testid="expense-form-error">
              {formError}
            </Callout>
          )}

          {!isOnline && (
            <p data-testid="expense-offline-save-hint" className="text-xs text-[var(--rm-muted)]">
              {s.offlineSaveHint}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              variant="primary"
              busy={submittingAction === 'close'}
              busyLabel={s.savingBtn}
              disabled={isFormReadOnly || submittingAction === 'add-next'}
              data-testid="submit-expense-btn"
              className="flex-1"
            >
              {editingExpense ? s.saveEditBtn : s.saveCreateBtn}
            </Button>

            {!editingExpense && (
              <Button
                type="button"
                variant="soft"
                busy={submittingAction === 'add-next'}
                busyLabel={s.savingBtn}
                disabled={isFormReadOnly || submittingAction === 'close'}
                data-testid="submit-and-next-expense-btn"
                onClick={() => {
                  void performSave('add-next');
                }}
              >
                {s.saveAndNextBtn}
              </Button>
            )}

            <Button
              type="button"
              variant="secondary"
              disabled={isSubmitting}
              data-testid="cancel-expense-btn"
              onClick={onCancel}
            >
              {!editingExpense &&
              batchSavedInfo &&
              description.trim() === '' &&
              amountExpr.trim() === ''
                ? s.doneBatchBtn
                : s.cancelBtn}
            </Button>
          </div>
        </div>
      </form>

      {/* Shared AddTripMembersModal rendered OUTSIDE </form> to avoid nested-form submit hazards */}
      {addMembersModalMode !== null && !isHidden && !hasPendingUnsavedNav && (
        <AddTripMembersModal
          tripId={trip.id}
          members={activeNonArchivedMembers}
          totalMembersCount={fullMembers.length}
          mode={addMembersModalMode}
          isOnline={isOnline}
          isCloudMode={isCloudMode}
          currentExpenseCheckedCount={orderedCheckedIds.length}
          currentExpenseCheckedIds={orderedCheckedIds}
          maxExpenseParticipants={maxExpenseParticipants}
          rawInput={addMembersRawInput}
          onRawInputChange={setAddMembersRawInput}
          returnFocusRef={activeAddTriggerRef}
          suppressReturnFocus={isHidden || hasPendingUnsavedNav}
          onSubmitBatch={addTripMembersBatch}
          onSuccess={handleAddMembersSuccess}
          onCancel={() => {
            setAddMembersRawInput('');
            setAddMembersModalMode(null);
          }}
          onClose={() => setAddMembersModalMode(null)}
        />
      )}
    </section>
  );
}
