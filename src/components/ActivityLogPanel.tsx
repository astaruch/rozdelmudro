import { useEffect, useMemo, useRef, useState } from 'react';
import { formatMinorUnits } from '../domain/math';
import type { ActivityActionType, ActivityLogEntry } from '../domain/types';
import { useI18n } from '../i18n/I18nContext';
import { formatLocalizedError } from '../i18n/errorMessages';
import type { Dictionary } from '../i18n/translations';
import {
  canUserManageSettlement,
  isExpensePinLockedForUser,
  useSync,
} from '../sync/SyncContext';
import { Button, Callout, Card, CheckIcon } from './ui';

function formatActivityTimestamp(iso: string): string {
  if (!iso || iso.length < 16) return iso;
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

function getActionLabel(action: ActivityActionType, t: Dictionary): string {
  switch (action) {
    case 'expense_created':
      return t.activityActionCreated;
    case 'expense_updated':
      return t.activityActionUpdated;
    case 'expense_deleted':
      return t.activityActionDeleted;
    case 'expense_restored':
      return t.activityActionRestored;
    case 'settlement_recorded':
      return t.activityActionSettlement;
    case 'member_renamed':
      return t.activityActionMemberRenamed;
    case 'members_added':
      return t.activityActionMembersAdded;
    case 'subgroup_saved':
      return t.activityActionSubgroupSaved;
    default:
      return t.activityActionUpdated;
  }
}

export function ActivityLogPanel() {
  const { locale, t } = useI18n();
  const {
    account,
    activeWorkspace,
    isReadOnlyDemo,
    activeExpenses,
    outboxMutations,
    setConflictModalOpen,
    submitExpenseMutation,
    softDeleteExpense,
    refreshActiveTripActivity,
  } = useSync();

  useEffect(() => {
    if (!activeWorkspace || isReadOnlyDemo || activeWorkspace.activityLoaded !== false) {
      return;
    }
    void refreshActiveTripActivity();
  }, [
    activeWorkspace,
    activeWorkspace?.activityLoaded,
    activeWorkspace?.trip.id,
    activeWorkspace?.trip.updatedAtIso,
    isReadOnlyDemo,
    refreshActiveTripActivity,
  ]);

  const [confirmingEntryId, setConfirmingEntryId] = useState<string | null>(null);
  const [busyEntryId, setBusyEntryId] = useState<string | null>(null);
  const undoInFlightRef = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sortedActivity = useMemo<ActivityLogEntry[]>(() => {
    if (!activeWorkspace) return [];
    return activeWorkspace.activity
      .slice()
      .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
  }, [activeWorkspace]);

  const conflictedExpenseIds = useMemo(() => {
    const set = new Set<string>();
    for (const mut of outboxMutations) {
      if (mut.status === 'conflict') {
        set.add(mut.expenseId);
      }
    }
    return set;
  }, [outboxMutations]);

  if (!activeWorkspace) {
    return null;
  }

  const { trip } = activeWorkspace;
  const fullMembers = activeWorkspace.allMembers ?? activeWorkspace.members;

  function resolveMemberNickname(memberId: string): string {
    return fullMembers.find((m) => m.id === memberId)?.nickname ?? memberId;
  }

  async function executeUndo(entry: ActivityLogEntry) {
    if (undoInFlightRef.current || busyEntryId !== null) return;
    if (!activeWorkspace || !entry.targetExpenseId) return;
    if (conflictedExpenseIds.has(entry.targetExpenseId)) {
      setConfirmingEntryId(null);
      setConflictModalOpen(true);
      return;
    }

    const currentExpense =
      activeExpenses.find((e) => e.id === entry.targetExpenseId) ?? null;
    if (!currentExpense) return;

    const serverExpense =
      activeWorkspace.expenses.find((e) => e.id === entry.targetExpenseId) ?? currentExpense;

    if (isExpensePinLockedForUser(serverExpense, activeWorkspace, account.uid)) {
      setConfirmingEntryId(null);
      setErrorMsg(t.expensesLockedHint);
      return;
    }

    undoInFlightRef.current = true;
    setBusyEntryId(entry.id);
    setErrorMsg(null);
    setNotice(null);
    try {
      if (!entry.beforeSnapshot) {
        await softDeleteExpense({
          ...currentExpense,
          createdByMemberId: serverExpense.createdByMemberId,
          createdByUid: serverExpense.createdByUid,
          createdAtIso: serverExpense.createdAtIso,
        });
      } else {
        const nowIso = new Date().toISOString();
        const myClaimedMember = fullMembers.find((m) => m.claimedByUids.includes(account.uid));
        const actorMemberId = activeWorkspace.myMemberId ?? myClaimedMember?.id ?? account.uid;

        if (entry.beforeSnapshot.isDeleted) {
          await submitExpenseMutation({
            tripId: trip.id,
            expenseId: currentExpense.id,
            opType: 'soft-delete',
            baseRevision: Math.max(1, serverExpense.revision),
            baseSnapshot: serverExpense,
            proposedExpense: {
              ...entry.beforeSnapshot,
              id: currentExpense.id,
              tripId: trip.id,
              createdByMemberId: serverExpense.createdByMemberId,
              createdByUid: serverExpense.createdByUid,
              createdAtIso: serverExpense.createdAtIso,
              isDeleted: true,
              updatedAtIso: nowIso,
              updatedByMemberId: actorMemberId,
              updatedByUid: account.uid,
            },
          });
        } else {
          const opType = serverExpense.isDeleted ? 'restore' : 'update';
          await submitExpenseMutation({
            tripId: trip.id,
            expenseId: currentExpense.id,
            opType,
            baseRevision: Math.max(1, serverExpense.revision),
            baseSnapshot: serverExpense,
            proposedExpense: {
              ...entry.beforeSnapshot,
              id: currentExpense.id,
              tripId: trip.id,
              createdByMemberId: serverExpense.createdByMemberId,
              createdByUid: serverExpense.createdByUid,
              createdAtIso: serverExpense.createdAtIso,
              isDeleted: false,
              updatedAtIso: nowIso,
              updatedByMemberId: actorMemberId,
              updatedByUid: account.uid,
            },
          });
        }
      }
      setConfirmingEntryId(null);
      setNotice(t.activityUndoDoneNotice);
    } catch (err: unknown) {
      setErrorMsg(formatLocalizedError(err, locale, t.expensesErrorFallback));
    } finally {
      undoInFlightRef.current = false;
      setBusyEntryId(null);
    }
  }

  function handleUndoClick(entry: ActivityLogEntry) {
    if (!activeWorkspace || !entry.targetExpenseId) return;
    if (conflictedExpenseIds.has(entry.targetExpenseId)) {
      setConflictModalOpen(true);
      return;
    }

    const currentExpense =
      activeExpenses.find((e) => e.id === entry.targetExpenseId) ?? null;
    if (!currentExpense) return;

    const serverExpense =
      activeWorkspace.expenses.find((e) => e.id === entry.targetExpenseId) ?? currentExpense;
    if (isExpensePinLockedForUser(serverExpense, activeWorkspace, account.uid)) {
      setErrorMsg(t.expensesLockedHint);
      return;
    }

    const hasNewerEdits = Boolean(
      entry.afterRevision && currentExpense.revision > entry.afterRevision,
    );

    if (hasNewerEdits) {
      setConfirmingEntryId(entry.id);
      setNotice(null);
      setErrorMsg(null);
      return;
    }

    void executeUndo(entry);
  }

  return (
    <Card
      as="section"
      padding="sm"
      data-testid="activity-log-panel"
      aria-labelledby="activity-log-heading"
      className="space-y-3"
    >
      <div>
        <h3 id="activity-log-heading" className="text-sm sm:text-base font-semibold">
          {t.activityHeading}
        </h3>
        <p className="text-xs text-[var(--rm-muted)]">{t.activityDesc}</p>
      </div>

      {notice && (
        <Callout
          variant="success"
          size="xs"
          live="polite"
          data-testid="activity-undo-notice"
          icon={<CheckIcon className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={2.5} />}
          className="font-medium"
        >
          {notice}
        </Callout>
      )}

      {errorMsg && (
        <Callout variant="danger" size="xs" className="font-medium">
          {errorMsg}
        </Callout>
      )}

      {sortedActivity.length === 0 ? (
        <p className="text-xs sm:text-sm text-[var(--rm-muted)]">{t.activityEmpty}</p>
      ) : (
        <div className="divide-y divide-[var(--rm-border)] border border-[var(--rm-border)] rounded">
          {sortedActivity.map((entry) => {
            const actorName = resolveMemberNickname(entry.actorMemberId);
            const isExpenseEntry = Boolean(
              entry.targetExpenseId &&
                (entry.beforeSnapshot !== undefined || entry.afterSnapshot !== undefined),
            );
            const currentExpense = entry.targetExpenseId
              ? (activeExpenses.find((e) => e.id === entry.targetExpenseId) ?? null)
              : null;

            const serverExpenseForEntry = entry.targetExpenseId
              ? (activeWorkspace.expenses.find((e) => e.id === entry.targetExpenseId) ?? null)
              : null;

            const creatorId =
              serverExpenseForEntry?.createdByMemberId ??
              currentExpense?.createdByMemberId ??
              entry.afterSnapshot?.createdByMemberId ??
              entry.beforeSnapshot?.createdByMemberId ??
              '';
            const lockedForCaller = creatorId
              ? isExpensePinLockedForUser(
                  { createdByMemberId: creatorId },
                  activeWorkspace,
                  account.uid,
                )
              : false;
            const hasConflict = Boolean(
              entry.targetExpenseId && conflictedExpenseIds.has(entry.targetExpenseId),
            );

            const alreadyDeletedCreate =
              !entry.beforeSnapshot && Boolean(currentExpense?.isDeleted);
            const allowedSettlementParty = currentExpense
              ? canUserManageSettlement(currentExpense, activeWorkspace, account.uid)
              : true;
            const canUndo =
              isExpenseEntry &&
              currentExpense !== null &&
              !lockedForCaller &&
              allowedSettlementParty &&
              !hasConflict &&
              !alreadyDeletedCreate;

            const displaySnap = entry.afterSnapshot ?? entry.beforeSnapshot ?? null;
            const isConfirming = confirmingEntryId === entry.id && currentExpense !== null;

            return (
              <div
                key={entry.id}
                data-testid={`activity-entry-${entry.id}`}
                className="p-3 space-y-2 bg-[var(--rm-surface)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex-1 min-w-0 space-y-0.5">
                    <div className="text-xs sm:text-sm font-medium break-words [overflow-wrap:anywhere]">
                      <span className="font-semibold">{actorName}</span> ·{' '}
                      <span>{getActionLabel(entry.action, t)}</span>:{' '}
                      <span className="font-semibold">{entry.summaryText}</span>
                      {displaySnap && (
                        <span className="ml-1.5 tabular-nums font-semibold">
                          ({formatMinorUnits(displaySnap.baseAmountMinor, trip.baseCurrency, locale)})
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--rm-muted)] tabular-nums">
                      {formatActivityTimestamp(entry.createdAtIso)}
                      {lockedForCaller ? ` · ${t.expensesLockedHint}` : ''}
                      {hasConflict ? ` · ${t.statusConflictPrefix}` : ''}
                    </div>
                  </div>

                  {isExpenseEntry && !isReadOnlyDemo && (
                    <Button
                      variant="subtle"
                      size="xs"
                      srContext={entry.summaryText}
                      data-testid={`undo-activity-${entry.id}`}
                      busy={busyEntryId === entry.id}
                      busyLabel={t.busyUndoingLabel}
                      disabled={!canUndo || (busyEntryId !== null && busyEntryId !== entry.id)}
                      title={
                        hasConflict
                          ? t.statusConflictPrefix
                          : lockedForCaller
                            ? t.expensesLockedHint
                            : undefined
                      }
                      onClick={() => handleUndoClick(entry)}
                      className="shrink-0"
                    >
                      {t.activityUndoBtn}
                    </Button>
                  )}
                </div>

                {isConfirming && currentExpense && (
                  <Callout
                    variant="warning"
                    size="xs"
                    role="alert"
                    data-testid={`undo-confirm-banner-${entry.id}`}
                    actions={
                      <>
                        <Button
                          variant="primary"
                          size="xs"
                          busy={busyEntryId === entry.id}
                          busyLabel={t.busyUndoingLabel}
                          data-testid={`confirm-undo-activity-${entry.id}`}
                          disabled={
                            !canUndo ||
                            hasConflict ||
                            (busyEntryId !== null && busyEntryId !== entry.id)
                          }
                          onClick={() => void executeUndo(entry)}
                        >
                          {t.activityUndoConfirmBtn}
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          data-testid={`cancel-undo-activity-${entry.id}`}
                          disabled={busyEntryId === entry.id}
                          onClick={() => setConfirmingEntryId(null)}
                        >
                          {t.activityUndoCancelBtn}
                        </Button>
                      </>
                    }
                  >
                    {t.activityUndoNewerWarningPrefix}. {t.activityUndoNewerWarningQuestion}
                  </Callout>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
