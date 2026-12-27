import type { Expense, TripMember } from '../../domain/types';
import { getExpenseFormStrings } from '../../i18n/expenseFormStrings';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { Badge, Button, Callout } from '../ui';

export interface BatchSavedInfo {
  description: string;
  formattedAmount: string;
  prefillReset: boolean;
}

export interface ExpenseFormBannersProps {
  editingExpense: Expense | null;
  duplicateDraftExpense: Expense | null;
  batchSavedInfo: BatchSavedInfo | null;
  isPinLockedReadOnly: boolean;
  creatorMember: TripMember | null;
  hasUnresolvedConflict: boolean;
  hasRemoteUpdate?: boolean;
  onResetBatchDefaults: () => void;
  onOpenConflictModal: () => void;
  onReloadLatest?: () => void;
}

export function ExpenseFormBanners({
  editingExpense,
  duplicateDraftExpense,
  batchSavedInfo,
  isPinLockedReadOnly,
  creatorMember,
  hasUnresolvedConflict,
  hasRemoteUpdate = false,
  onResetBatchDefaults,
  onOpenConflictModal,
  onReloadLatest,
}: ExpenseFormBannersProps) {
  const { locale } = useI18n();
  const s = getExpenseFormStrings(locale);
  const uxs = getUxLayerStrings(locale);

  return (
    <>
      {batchSavedInfo && !editingExpense && (
        <Callout
          variant="success"
          live="polite"
          data-testid="expense-batch-saved-banner"
          title={s.batchSavedTitle(batchSavedInfo.description, batchSavedInfo.formattedAmount)}
          actions={
            !batchSavedInfo.prefillReset ? (
              <Button
                variant="secondary"
                size="sm"
                data-testid="expense-batch-reset-btn"
                onClick={onResetBatchDefaults}
              >
                {s.batchResetDefaultsBtn}
              </Button>
            ) : undefined
          }
        >
          {!batchSavedInfo.prefillReset ? (
            <span className="text-xs">{s.batchSavedPrefillNote}</span>
          ) : null}
        </Callout>
      )}

      {duplicateDraftExpense && !editingExpense && !batchSavedInfo && (
        <Callout variant="success" live="polite" data-testid="expense-duplicate-draft-banner">
          {uxs.expenseDuplicateDraftNotice}
        </Callout>
      )}

      {isPinLockedReadOnly && (
        <Callout
          variant="warning"
          role="alert"
          data-testid="expense-pin-lock-banner"
          title={s.pinLockReadOnlyTitle}
        >
          <span className="text-xs">{s.pinLockReadOnlyBody(creatorMember?.nickname ?? '—')}</span>
        </Callout>
      )}

      {hasUnresolvedConflict && (
        <Callout
          variant="info"
          role="alert"
          data-testid="expense-conflict-banner"
          icon={
            <Badge variant="conflict" aria-hidden="true" className="shrink-0">
              ≠
            </Badge>
          }
          title={s.conflictReadOnlyTitle}
          actions={
            <Button
              variant="primary"
              size="sm"
              data-testid="expense-open-conflict-modal-btn"
              onClick={onOpenConflictModal}
            >
              {s.conflictOpenModalBtn}
            </Button>
          }
        >
          <span className="text-xs">{s.conflictReadOnlyBody}</span>
        </Callout>
      )}

      <span
        role="status"
        aria-live="polite"
        data-testid="expense-remote-update-live-region"
        className="sr-only"
      >
        {hasRemoteUpdate && !hasUnresolvedConflict && !isPinLockedReadOnly
          ? `${s.remoteUpdatedTitle} ${s.remoteUpdatedBody}`
          : ''}
      </span>

      {hasRemoteUpdate && !hasUnresolvedConflict && !isPinLockedReadOnly && (
        <Callout
          variant="info"
          data-testid="expense-remote-updated-banner"
          icon={
            <Badge variant="conflict" aria-hidden="true" className="shrink-0">
              ≠
            </Badge>
          }
          title={s.remoteUpdatedTitle}
          actions={
            onReloadLatest ? (
              <Button
                variant="secondary"
                size="sm"
                data-testid="expense-reload-latest-btn"
                onClick={onReloadLatest}
              >
                {s.reloadLatestBtn}
              </Button>
            ) : undefined
          }
        >
          <span className="text-xs">{s.remoteUpdatedBody}</span>
        </Callout>
      )}
    </>
  );
}
