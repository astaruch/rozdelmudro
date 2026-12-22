import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  apportionSplitsMinorUnits,
  evaluateAmountExpressionToMinor,
  formatMinorUnits,
  getCurrencyDecimals,
  MAX_FX_RATE,
  minorToMajorNumber,
} from '../domain/math';
import type { Expense, OutboxMutation, SupportedCurrency, TripMember } from '../domain/types';
import { formatLocalizedError } from '../i18n/errorMessages';
import { useI18n } from '../i18n/I18nContext';
import type { ConflictResolutionChoice } from '../storage';
import { Button, Callout, ModalSheet } from './ui';

export interface ConflictReviewModalProps {
  mutation: OutboxMutation;
  baseCurrency: SupportedCurrency;
  members: readonly TripMember[];
  onResolve: (
    opId: string,
    choice: ConflictResolutionChoice,
    mergedExpense?: Expense,
  ) => Promise<void>;
  onClose: () => void;
}

export function ConflictReviewModal({
  mutation,
  baseCurrency,
  members,
  onResolve,
  onClose,
}: ConflictReviewModalProps) {
  const { locale, t } = useI18n();
  const mine = mutation.proposedExpense;
  const server = mutation.serverConflictSnapshot ?? mutation.proposedExpense;

  const [mergeEditing, setMergeEditing] = useState<boolean>(false);
  const [mergeDescription, setMergeDescription] = useState<string>(mine.description);
  const [mergeAmountText, setMergeAmountText] = useState<string>(() =>
    String(minorToMajorNumber(mine.baseAmountMinor, baseCurrency)),
  );
  const [pendingAction, setPendingAction] = useState<'keep-mine' | 'keep-server' | 'merge' | null>(
    null,
  );
  const submitting = pendingAction !== null;
  const actionInFlightRef = useRef<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const mergeDescInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!mergeEditing) return;
    const input = mergeDescInputRef.current;
    if (!input) return;
    input.focus();
    if (typeof input.scrollIntoView === 'function') {
      input.scrollIntoView({ block: 'nearest' });
    }
  }, [mergeEditing]);

  function resolveMemberName(memberId: string): string {
    return members.find((m) => m.id === memberId)?.nickname ?? memberId;
  }

  async function handleAction(choice: 'keep-mine' | 'keep-server') {
    if (actionInFlightRef.current || submitting) return;
    actionInFlightRef.current = true;
    setPendingAction(choice);
    setErrorMsg(null);
    try {
      await onResolve(mutation.opId, choice);
    } catch (err: unknown) {
      setErrorMsg(formatLocalizedError(err, locale, t.conflictErrorResolveFailed));
    } finally {
      actionInFlightRef.current = false;
      setPendingAction(null);
    }
  }

  async function handleMergeSubmit(e: FormEvent) {
    e.preventDefault();
    if (actionInFlightRef.current || submitting) return;
    const trimmedDesc = mergeDescription.trim();
    if (!trimmedDesc) {
      setErrorMsg(t.conflictErrorDescriptionRequired);
      return;
    }

    const parsedAmount = evaluateAmountExpressionToMinor(mergeAmountText, baseCurrency);
    if (!parsedAmount.ok || parsedAmount.amountMinor <= 0) {
      setErrorMsg(t.conflictErrorInvalidAmount);
      return;
    }

    const nextBaseAmountMinor = parsedAmount.amountMinor;
    const rawParticipantIds = Object.keys(mine.splitsBaseMinorUnits);
    const fallbackParticipantIds =
      rawParticipantIds.length > 0 ? rawParticipantIds : Object.keys(server.splitsBaseMinorUnits);
    const activeParticipantIds =
      fallbackParticipantIds.length > 0 ? fallbackParticipantIds : [mine.payerMemberId];

    let nextSplits: Record<string, number>;
    let nextInputs: Record<string, number> = { ...mine.splitInputs };

    if (mine.splitMode === 'equal') {
      nextSplits = apportionSplitsMinorUnits({
        expenseId: mine.id,
        baseAmountMinor: nextBaseAmountMinor,
        splitMode: 'equal',
        participantIds: activeParticipantIds,
      });
      nextInputs = {};
      for (const pId of activeParticipantIds) {
        nextInputs[pId] = 1;
      }
    } else if (mine.splitMode === 'shares' || mine.splitMode === 'percentage') {
      try {
        nextSplits = apportionSplitsMinorUnits({
          expenseId: mine.id,
          baseAmountMinor: nextBaseAmountMinor,
          splitMode: mine.splitMode,
          participantIds: activeParticipantIds,
          splitInputs: mine.splitInputs,
        });
        nextInputs = { ...mine.splitInputs };
      } catch {
        const fallbackWeights: Record<string, number> = {};
        for (const pId of activeParticipantIds) {
          const prior = mine.splitsBaseMinorUnits[pId] ?? 1;
          fallbackWeights[pId] = prior > 0 ? prior : 1;
        }
        nextSplits = apportionSplitsMinorUnits({
          expenseId: mine.id,
          baseAmountMinor: nextBaseAmountMinor,
          splitMode: 'shares',
          participantIds: activeParticipantIds,
          splitInputs: fallbackWeights,
        });
      }
    } else {
      // splitMode === 'exact'
      if (activeParticipantIds.length === 1) {
        const onlyId = activeParticipantIds[0]!;
        nextSplits = { [onlyId]: nextBaseAmountMinor };
        nextInputs = {
          [onlyId]:
            mine.originalCurrency === baseCurrency ? nextBaseAmountMinor : mine.originalAmountMinor,
        };
      } else {
        const weights: Record<string, number> = {};
        let hasPositiveWeight = false;
        for (const pId of activeParticipantIds) {
          const priorShare = mine.splitsBaseMinorUnits[pId] ?? 0;
          const cleanWeight = Number.isFinite(priorShare) && priorShare > 0 ? priorShare : 0;
          weights[pId] = cleanWeight;
          if (cleanWeight > 0) {
            hasPositiveWeight = true;
          }
        }
        if (!hasPositiveWeight) {
          for (const pId of activeParticipantIds) {
            weights[pId] = 1;
          }
        }
        nextSplits = apportionSplitsMinorUnits({
          expenseId: mine.id,
          baseAmountMinor: nextBaseAmountMinor,
          participantIds: activeParticipantIds,
          splitMode: 'shares',
          splitInputs: weights,
        });
        if (mine.originalCurrency === baseCurrency) {
          nextInputs = { ...nextSplits };
        } else {
          let existingExactSum = 0;
          let validExistingExact = true;
          for (const pId of activeParticipantIds) {
            const v = mine.splitInputs[pId];
            if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
              validExistingExact = false;
              break;
            }
            existingExactSum += v;
          }
          if (validExistingExact && existingExactSum === mine.originalAmountMinor) {
            nextInputs = { ...mine.splitInputs };
          } else {
            nextInputs = apportionSplitsMinorUnits({
              expenseId: mine.id,
              baseAmountMinor: mine.originalAmountMinor,
              participantIds: activeParticipantIds,
              splitMode: 'shares',
              splitInputs: weights,
            });
          }
        }
      }
    }

    let fxFields: Pick<Expense, 'originalAmountMinor' | 'fxRateToBase' | 'fxRateSource'>;
    if (mine.originalCurrency === baseCurrency) {
      fxFields = {
        originalAmountMinor: nextBaseAmountMinor,
        fxRateToBase: 1,
        fxRateSource: 'same-currency',
      };
    } else if (nextBaseAmountMinor !== mine.baseAmountMinor) {
      const baseDec = getCurrencyDecimals(baseCurrency);
      const origDec = getCurrencyDecimals(mine.originalCurrency);
      const baseMajor = nextBaseAmountMinor / 10 ** baseDec;
      const origMajor = mine.originalAmountMinor / 10 ** origDec;
      const rawRate = origMajor > 0 ? Number((baseMajor / origMajor).toFixed(8)) : mine.fxRateToBase;
      const safeRate = rawRate > 0 && rawRate < MAX_FX_RATE ? rawRate : mine.fxRateToBase;
      fxFields = {
        originalAmountMinor: mine.originalAmountMinor,
        fxRateToBase: safeRate,
        fxRateSource: 'manual-base-amount',
      };
    } else {
      fxFields = {
        originalAmountMinor: mine.originalAmountMinor,
        fxRateToBase: mine.fxRateToBase,
        fxRateSource: mine.fxRateSource,
      };
    }

    const mergedExpense: Expense = {
      ...mine,
      description: trimmedDesc,
      baseAmountMinor: nextBaseAmountMinor,
      ...fxFields,
      splitInputs: nextInputs,
      splitsBaseMinorUnits: nextSplits,
      isDeleted: false,
    };

    actionInFlightRef.current = true;
    setPendingAction('merge');
    setErrorMsg(null);
    try {
      await onResolve(mutation.opId, 'merge', mergedExpense);
    } catch (err: unknown) {
      setErrorMsg(formatLocalizedError(err, locale, t.conflictErrorMergeFailed));
    } finally {
      actionInFlightRef.current = false;
      setPendingAction(null);
    }
  }

  return (
    <ModalSheet
      title={t.conflictModalTitle}
      subtitle={t.conflictModalDesc}
      subtitleId="conflict-modal-subtitle"
      titleId="conflict-modal-title"
      closeLabel={t.conflictCloseBtn}
      closeButtonText={t.conflictCloseBtn}
      closeDisabled={submitting}
      closeOnBackdropClick={false}
      dialogTestId="conflict-review-modal"
      maxWidthClass="max-w-2xl"
      onClose={onClose}
      footer={
        <div className="flex flex-col sm:flex-row flex-wrap gap-2">
          <Button
            variant={mergeEditing ? 'secondary' : 'primary'}
            size="sm"
            busy={pendingAction === 'keep-mine'}
            disabled={pendingAction !== null && pendingAction !== 'keep-mine'}
            data-testid="conflict-keep-mine"
            onClick={() => void handleAction('keep-mine')}
          >
            {t.conflictKeepMineBtn}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            busy={pendingAction === 'keep-server'}
            disabled={pendingAction !== null && pendingAction !== 'keep-server'}
            data-testid="conflict-keep-server"
            onClick={() => void handleAction('keep-server')}
          >
            {t.conflictKeepServerBtn}
          </Button>
          <Button
            variant="soft"
            size="sm"
            disabled={submitting}
            aria-expanded={mergeEditing}
            aria-controls="conflict-merge-form"
            data-testid="conflict-merge"
            onClick={() => setMergeEditing((prev) => !prev)}
          >
            {t.conflictMergeBtn}
          </Button>
        </div>
      }
    >
      {errorMsg && (
        <Callout variant="danger" size="xs">
          {errorMsg}
        </Callout>
      )}

      {(() => {
        const descDiff = mine.description !== server.description;
        const amountDiff = mine.baseAmountMinor !== server.baseAmountMinor;
        const dateDiff = mine.expenseDate !== server.expenseDate;
        const payerDiff = mine.payerMemberId !== server.payerMemberId;
        const statusDiff = Boolean(mine.isDeleted) !== Boolean(server.isDeleted);

        const rowClass = (diff: boolean) =>
          diff
            ? 'flex items-center justify-between gap-2 px-2 py-1 rounded border border-l-4 border-[var(--rm-diff-border)] bg-[var(--rm-diff-bg)] text-[var(--rm-diff-fg)]'
            : 'flex justify-between gap-2 py-0.5';

        const renderLabel = (label: string, diff: boolean) => (
          <dt
            className={`shrink-0 inline-flex items-center gap-1.5 ${
              diff ? 'font-semibold text-[var(--rm-diff-fg)]' : 'text-[var(--rm-muted)]'
            }`}
          >
            {diff && (
              <span
                aria-hidden="true"
                className="px-1 rounded text-[11px] font-extrabold leading-tight bg-[var(--rm-diff-pill-bg)] text-[var(--rm-diff-pill-fg)]"
              >
                ≠
              </span>
            )}
            <span>{label}:</span>
          </dt>
        );

        return (
          <div className="grid grid-cols-1 min-[680px]:grid-cols-2 gap-3">
            {/* Mine */}
            <div
              data-testid="conflict-card-mine"
              className="min-w-0 rounded-lg border border-[var(--rm-diff-border)] bg-[var(--rm-surface)] p-3.5 space-y-2"
            >
              <h3 className="text-sm font-bold text-[var(--rm-diff-fg)]">
                {t.conflictMineHeading}
              </h3>
              <dl className="space-y-1 text-xs sm:text-sm">
                <div className={rowClass(descDiff)}>
                  {renderLabel(t.conflictFieldDescription, descDiff)}
                  <dd className="font-semibold text-right break-words [overflow-wrap:anywhere] min-w-0">
                    {mine.description}
                  </dd>
                </div>
                <div className={rowClass(amountDiff)}>
                  {renderLabel(t.conflictFieldAmount, amountDiff)}
                  <dd className="font-bold tabular-nums text-right">
                    {formatMinorUnits(mine.baseAmountMinor, baseCurrency, locale)}
                  </dd>
                </div>
                <div className={rowClass(dateDiff)}>
                  {renderLabel(t.conflictFieldDate, dateDiff)}
                  <dd className="tabular-nums text-right">{mine.expenseDate}</dd>
                </div>
                <div className={rowClass(payerDiff)}>
                  {renderLabel(t.conflictFieldPayer, payerDiff)}
                  <dd className="text-right break-words [overflow-wrap:anywhere] min-w-0">
                    {resolveMemberName(mine.payerMemberId)}
                  </dd>
                </div>
                <div className={rowClass(statusDiff)}>
                  {renderLabel(t.conflictFieldStatus, statusDiff)}
                  <dd className="text-right">
                    {mine.isDeleted ? t.conflictStatusDeleted : t.conflictStatusActive}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Server */}
            <div
              data-testid="conflict-card-server"
              className="min-w-0 rounded-lg border border-[var(--rm-diff-border)] bg-[var(--rm-surface)] p-3.5 space-y-2"
            >
              <h3 className="text-sm font-bold text-[var(--rm-diff-fg)]">
                {t.conflictServerHeading}
              </h3>
              <dl className="space-y-1 text-xs sm:text-sm">
                <div className={rowClass(descDiff)}>
                  {renderLabel(t.conflictFieldDescription, descDiff)}
                  <dd className="font-semibold text-right break-words [overflow-wrap:anywhere] min-w-0">
                    {server.description}
                  </dd>
                </div>
                <div className={rowClass(amountDiff)}>
                  {renderLabel(t.conflictFieldAmount, amountDiff)}
                  <dd className="font-bold tabular-nums text-right">
                    {formatMinorUnits(server.baseAmountMinor, baseCurrency, locale)}
                  </dd>
                </div>
                <div className={rowClass(dateDiff)}>
                  {renderLabel(t.conflictFieldDate, dateDiff)}
                  <dd className="tabular-nums text-right">{server.expenseDate}</dd>
                </div>
                <div className={rowClass(payerDiff)}>
                  {renderLabel(t.conflictFieldPayer, payerDiff)}
                  <dd className="text-right break-words [overflow-wrap:anywhere] min-w-0">
                    {resolveMemberName(server.payerMemberId)}
                  </dd>
                </div>
                <div className={rowClass(statusDiff)}>
                  {renderLabel(t.conflictFieldStatus, statusDiff)}
                  <dd className="text-right">
                    {server.isDeleted ? t.conflictStatusDeleted : t.conflictStatusActive}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        );
      })()}

      {mergeEditing && (
        <form
          id="conflict-merge-form"
          onSubmit={handleMergeSubmit}
          className="rounded-lg border border-[var(--rm-primary)] bg-[var(--rm-subtle)] p-3.5 space-y-3"
        >
          <div>
            <label
              htmlFor="conflict-merge-description"
              className="block text-xs sm:text-sm font-medium mb-1"
            >
              {t.conflictFieldDescription}
            </label>
            <input
              ref={mergeDescInputRef}
              id="conflict-merge-description"
              data-testid="conflict-merge-description"
              type="text"
              required
              value={mergeDescription}
              onChange={(e) => setMergeDescription(e.target.value)}
              className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
            />
          </div>
          <div>
            <label
              htmlFor="conflict-merge-amount"
              className="block text-xs sm:text-sm font-medium mb-1"
            >
              {t.conflictFieldAmount} ({baseCurrency})
            </label>
            <input
              id="conflict-merge-amount"
              data-testid="conflict-merge-amount"
              type="text"
              inputMode="decimal"
              required
              value={mergeAmountText}
              onChange={(e) => setMergeAmountText(e.target.value)}
              className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            size="md"
            fullWidth
            busy={pendingAction === 'merge'}
            busyLabel={t.busySavingLabel}
            disabled={pendingAction !== null && pendingAction !== 'merge'}
            data-testid="conflict-merge-submit"
          >
            {t.conflictMergeSubmitBtn}
          </Button>
        </form>
      )}
    </ModalSheet>
  );
}
